<?php
defined( 'ABSPATH' ) || exit;

class WCPG_REST {
	const NS = 'wcpg/v1';

	public static function init() {
		add_action( 'rest_api_init', array( __CLASS__, 'routes' ) );
	}

	public static function can_pos() {
		return current_user_can( 'wcpg_use_pos' ) || current_user_can( 'manage_woocommerce' );
	}

	public static function can_manage() {
		return current_user_can( 'manage_woocommerce' );
	}

	private static function err( $msg, $status = 400, $code = 'wcpg_error' ) {
		return new WP_Error( $code, $msg, array( 'status' => $status ) );
	}

	public static function routes() {
		$pos = array( __CLASS__, 'can_pos' );
		$man = array( __CLASS__, 'can_manage' );
		$id  = array( 'id' => array( 'validate_callback' => 'is_numeric' ) );

		$routes = array(
			array( '/bootstrap', 'GET', 'bootstrap', $pos ),
			array( '/products', 'GET', 'products', $pos ),
			array( '/products/(?P<id>\d+)/variations', 'GET', 'variations', $pos, $id ),
			array( '/lookup', 'GET', 'lookup', $pos ),
			array( '/stock/(?P<id>\d+)', 'POST', 'set_stock', $man, $id ),
			array( '/coupon', 'GET', 'coupon', $pos ),
			array( '/orders', 'POST', 'create_order', $pos ),
			array( '/orders/recent', 'GET', 'recent_orders', $pos ),
			array( '/orders/(?P<id>\d+)/invoice', 'GET', 'order_invoice', $pos, $id ),
			array( '/khata/customers', 'GET', 'khata_customers', $pos ),
			array( '/khata/customers', 'POST', 'khata_save', $pos ),
			array( '/khata/customers/(?P<id>\d+)', 'POST', 'khata_save', $pos, $id ),
			array( '/khata/customers/(?P<id>\d+)/ledger', 'GET', 'khata_ledger', $pos, $id ),
			array( '/khata/customers/(?P<id>\d+)/payment', 'POST', 'khata_payment', $pos, $id ),
			array( '/khata/export', 'GET', 'khata_export', $man ),
			array( '/reports/gst', 'GET', 'gst_report', $man ),
		);
		foreach ( $routes as $r ) {
			register_rest_route(
				self::NS,
				$r[0],
				array(
					'methods'             => $r[1],
					'callback'            => array( __CLASS__, $r[2] ),
					'permission_callback' => $r[3],
					'args'                => isset( $r[4] ) ? $r[4] : array(),
				)
			);
		}
	}

	// ---- Helpers -------------------------------------------------------------

	private static function symbol() {
		return html_entity_decode( get_woocommerce_currency_symbol(), ENT_QUOTES, 'UTF-8' );
	}

	public static function format_product( $p ) {
		$img_id = $p->get_image_id();
		if ( ! $img_id && $p->get_parent_id() ) {
			$parent = wc_get_product( $p->get_parent_id() );
			$img_id = $parent ? $parent->get_image_id() : 0;
		}
		$manage = (bool) $p->managing_stock();
		return array(
			'id'            => $p->get_id(),
			'parent_id'     => $p->get_parent_id(),
			'type'          => $p->get_type(),
			'name'          => wp_strip_all_tags( $p->get_name() ),
			'sku'           => $p->get_sku(),
			'price'         => (float) $p->get_price(),
			'regular_price' => (float) $p->get_regular_price(),
			'on_sale'       => (bool) $p->is_on_sale(),
			'status'        => $p->get_status(),
			'in_stock'      => (bool) $p->is_in_stock(),
			'manage_stock'  => $manage,
			'stock'         => $manage ? (int) $p->get_stock_quantity() : null,
			'backorders'    => (bool) $p->backorders_allowed(),
			'image'         => $img_id ? (string) wp_get_attachment_image_url( $img_id, 'woocommerce_thumbnail' ) : '',
			'categories'    => $p->get_parent_id() ? array() : array_map( 'intval', $p->get_category_ids() ),
			'hsn'           => WCPG_GST::hsn_for( $p ),
			'gst_rate'      => WCPG_GST::rate_for( $p ),
		);
	}

	// ---- Bootstrap & catalogue ---------------------------------------------

	public static function bootstrap() {
		$cats = array();
		$terms = get_terms( array( 'taxonomy' => 'product_cat', 'hide_empty' => true, 'number' => 300 ) );
		if ( ! is_wp_error( $terms ) ) {
			foreach ( $terms as $t ) {
				$cats[] = array( 'id' => (int) $t->term_id, 'name' => wp_specialchars_decode( $t->name ), 'slug' => $t->slug, 'parent' => (int) $t->parent );
			}
		}
		return rest_ensure_response(
			array(
				'settings'    => WCPG_Settings::get(),
				'currency'    => self::symbol(),
				'can_manage'  => self::can_manage(),
				'user'        => wp_get_current_user()->display_name,
				'categories'  => $cats,
				'server_time' => time(),
			)
		);
	}

	public static function products( WP_REST_Request $r ) {
		$since = (int) $r->get_param( 'since' );

		// Incremental sync: only products touched since the last poll.
		if ( $since > 0 ) {
			$items = array();
			foreach ( WCPG_Sync::changed_ids( $since ) as $pid ) {
				$p = wc_get_product( $pid );
				if ( $p && ! $p->is_type( 'variation' ) ) {
					$items[] = self::format_product( $p );
				}
			}
			return rest_ensure_response( array( 'items' => $items, 'total_pages' => 1, 'server_time' => time() ) );
		}

		$page = max( 1, (int) $r->get_param( 'page' ) );
		$per  = min( 100, max( 1, (int) ( $r->get_param( 'per_page' ) ? $r->get_param( 'per_page' ) : 40 ) ) );
		$args = array( 'status' => 'publish', 'orderby' => 'title', 'order' => 'ASC' );

		$cat = sanitize_title( (string) $r->get_param( 'category' ) );
		if ( '' !== $cat ) {
			$args['category'] = array( $cat );
		}

		$search = trim( wc_clean( (string) $r->get_param( 'search' ) ) );
		if ( '' !== $search ) {
			$ids = WC_Data_Store::load( 'product' )->search_products( $search, '', false, false, 300 );
			$ids = array_values( array_filter( array_map( 'intval', (array) $ids ) ) );
			if ( ! $ids ) {
				return rest_ensure_response( array( 'items' => array(), 'total_pages' => 1, 'server_time' => time() ) );
			}
			$total_pages     = (int) ceil( count( $ids ) / $per );
			$args['include'] = array_slice( $ids, ( $page - 1 ) * $per, $per );
			$args['limit']   = -1;
			$products        = wc_get_products( $args );
		} else {
			$args['limit']    = $per;
			$args['page']     = $page;
			$args['paginate'] = true;
			$res              = wc_get_products( $args );
			$products         = $res->products;
			$total_pages      = (int) $res->max_num_pages;
		}

		$items = array();
		foreach ( $products as $p ) {
			$items[] = self::format_product( $p );
		}
		return rest_ensure_response( array( 'items' => $items, 'total_pages' => max( 1, $total_pages ), 'server_time' => time() ) );
	}

	public static function variations( WP_REST_Request $r ) {
		$parent = wc_get_product( (int) $r['id'] );
		if ( ! $parent || ! $parent->is_type( 'variable' ) ) {
			return self::err( 'Not a variable product.', 404 );
		}
		$out = array();
		foreach ( $parent->get_children() as $vid ) {
			$v = wc_get_product( $vid );
			if ( $v && 'publish' === $v->get_status() ) {
				$out[] = self::format_product( $v );
			}
		}
		return rest_ensure_response( $out );
	}

	/** Barcode / SKU lookup. */
	public static function lookup( WP_REST_Request $r ) {
		$code = trim( wc_clean( (string) $r->get_param( 'code' ) ) );
		$id   = $code !== '' ? wc_get_product_id_by_sku( $code ) : 0;
		if ( ! $id ) {
			return self::err( 'No product with that SKU.', 404, 'wcpg_not_found' );
		}
		$p = wc_get_product( $id );
		if ( ! $p || 'publish' !== $p->get_status() ) {
			return self::err( 'No product with that SKU.', 404, 'wcpg_not_found' );
		}
		return rest_ensure_response( self::format_product( $p ) );
	}

	public static function set_stock( WP_REST_Request $r ) {
		$p = wc_get_product( (int) $r['id'] );
		if ( ! $p ) {
			return self::err( 'Product not found.', 404 );
		}
		$qty = (int) $r->get_param( 'qty' );
		$p->set_manage_stock( true );
		$p->set_stock_quantity( $qty );
		$p->save();
		return rest_ensure_response( self::format_product( wc_get_product( $p->get_id() ) ) );
	}

	public static function coupon( WP_REST_Request $r ) {
		$code = wc_format_coupon_code( wc_clean( (string) $r->get_param( 'code' ) ) );
		$c    = new WC_Coupon( $code );
		if ( ! $c->get_id() || 'publish' !== get_post_status( $c->get_id() ) ) {
			return self::err( 'Coupon not found.', 404 );
		}
		$exp = $c->get_date_expires();
		if ( $exp && $exp->getTimestamp() < time() ) {
			return self::err( 'This coupon has expired.' );
		}
		if ( $c->get_usage_limit() > 0 && $c->get_usage_count() >= $c->get_usage_limit() ) {
			return self::err( 'This coupon has reached its usage limit.' );
		}
		return rest_ensure_response(
			array(
				'code'   => $c->get_code(),
				'type'   => $c->get_discount_type(),
				'amount' => (float) $c->get_amount(),
			)
		);
	}

	// ---- Orders --------------------------------------------------------------

	private static function fy_label() {
		$y     = (int) current_time( 'Y' );
		$m     = (int) current_time( 'n' );
		$start = $m >= 4 ? $y : $y - 1;
		return sprintf( '%02d-%02d', $start % 100, ( $start + 1 ) % 100 );
	}

	public static function create_order( WP_REST_Request $r ) {
		$s   = WCPG_Settings::get();
		$raw = $r->get_param( 'items' );
		if ( ! is_array( $raw ) || ! $raw ) {
			return self::err( 'The cart is empty.' );
		}
		$want = array();
		foreach ( $raw as $it ) {
			$pid = absint( $it['id'] ?? 0 );
			$qty = absint( $it['qty'] ?? 0 );
			if ( $pid && $qty ) {
				$want[ $pid ] = ( $want[ $pid ] ?? 0 ) + $qty;
			}
		}
		if ( ! $want ) {
			return self::err( 'The cart is empty.' );
		}

		$titles = array( 'cash' => 'Cash', 'card' => 'Card', 'upi' => 'UPI', 'khata' => 'Khata (Credit)' );
		$method = sanitize_key( (string) $r->get_param( 'payment_method' ) );
		if ( ! isset( $titles[ $method ] ) ) {
			$method = 'cash';
		}

		$customer = null;
		$cid      = absint( $r->get_param( 'customer_id' ) );
		if ( $cid ) {
			$customer = WCPG_DB::customer( $cid );
			if ( ! $customer ) {
				return self::err( 'Customer not found.', 404 );
			}
		}
		if ( 'khata' === $method && ! $customer ) {
			return self::err( 'Select a khata customer first.' );
		}

		$cg = strtoupper( trim( sanitize_text_field( (string) $r->get_param( 'customer_gstin' ) ) ) );
		if ( ! $s['gst_enabled'] ) {
			$cg = '';
		}
		if ( '' !== $cg && ! WCPG_GST::valid_gstin( $cg ) ) {
			return self::err( 'The customer GSTIN is not valid.' );
		}
		$inter = false;
		if ( '' !== $cg && WCPG_GST::valid_gstin( $s['gstin'] ) ) {
			$inter = substr( $cg, 0, 2 ) !== substr( $s['gstin'], 0, 2 );
		} elseif ( '' === $cg ) {
			$inter = (bool) $r->get_param( 'inter_state' );
		}
		if ( ! $s['gst_enabled'] ) {
			$inter = false;
		}

		// Validate products and stock.
		$products = array();
		foreach ( $want as $pid => $qty ) {
			$p = wc_get_product( $pid );
			if ( ! $p || ! $p->is_purchasable() ) {
				return self::err( 'Product #' . $pid . ' is not available for sale.' );
			}
			if ( ! $p->backorders_allowed() ) {
				if ( ! $p->is_in_stock() ) {
					return self::err( $p->get_name() . ' is out of stock.', 409, 'wcpg_stock' );
				}
				if ( $p->managing_stock() && $qty > (int) $p->get_stock_quantity() ) {
					return self::err( 'Only ' . (int) $p->get_stock_quantity() . ' of ' . $p->get_name() . ' left in stock.', 409, 'wcpg_stock' );
				}
			}
			$products[] = array( $p, $qty );
		}

		$tendered_raw = $r->get_param( 'tendered' );
		$tendered     = ( null !== $tendered_raw && '' !== $tendered_raw ) ? (float) $tendered_raw : null;
		$paid_now     = max( 0, (float) $r->get_param( 'paid_now' ) );
		$note         = sanitize_text_field( (string) $r->get_param( 'note' ) );
		$coupon_code  = wc_format_coupon_code( wc_clean( (string) $r->get_param( 'coupon' ) ) );
		$disc_in      = $r->get_param( 'discount' );

		$order = null;
		// POS taxes are computed by this plugin (GST), so stop WooCommerce adding its own.
		add_filter( 'wc_tax_enabled', '__return_false' );
		try {
			$order = wc_create_order( array( 'status' => 'pending', 'created_via' => 'wcpg_pos' ) );
			if ( is_wp_error( $order ) ) {
				throw new Exception( $order->get_error_message() );
			}
			foreach ( $products as $pair ) {
				$order->add_product( $pair[0], $pair[1] );
			}
			if ( $customer ) {
				$order->set_billing_first_name( $customer['name'] );
				$order->set_billing_phone( $customer['phone'] );
				$order->set_billing_address_1( (string) $customer['address'] );
			}
			$order->calculate_totals( false );

			if ( '' !== $coupon_code ) {
				$res = $order->apply_coupon( $coupon_code );
				if ( is_wp_error( $res ) ) {
					throw new Exception( $res->get_error_message() );
				}
				$order->calculate_totals( false );
			}

			// Manual discount (percent or fixed), spread over the lines so GST is correct.
			if ( is_array( $disc_in ) && ! empty( $disc_in['value'] ) ) {
				$sum = 0.0;
				foreach ( $order->get_items() as $item ) {
					$sum += (float) $item->get_total();
				}
				$val    = (float) $disc_in['value'];
				$amount = 'percent' === ( $disc_in['type'] ?? '' ) ? $sum * min( 100, $val ) / 100 : min( $sum, $val );
				if ( $sum > 0 && $amount > 0 ) {
					foreach ( $order->get_items() as $item ) {
						$t = (float) $item->get_total();
						$item->set_total( wc_format_decimal( $t - ( $amount * $t / $sum ), 4 ) );
						$item->save();
					}
					$order->calculate_totals( false );
				}
			}

			$gst = WCPG_GST::compute_order( $order, $inter );

			if ( 'exclusive' === $s['price_mode'] && $s['gst_enabled'] ) {
				$tax = $gst['totals']['cgst'] + $gst['totals']['sgst'] + $gst['totals']['igst'];
				if ( $tax > 0 ) {
					$fee = new WC_Order_Item_Fee();
					$fee->set_name( 'GST' );
					$fee->set_tax_status( 'none' );
					$fee->set_total( wc_format_decimal( $tax, 2 ) );
					$order->add_item( $fee );
					$order->calculate_totals( false );
				}
			}

			$total = round( (float) $order->get_total(), 2 );

			if ( 'cash' === $method && null !== $tendered && $tendered + 0.005 < $total ) {
				throw new Exception( 'Cash tendered is less than the total.' );
			}
			if ( 'khata' === $method ) {
				if ( $paid_now > $total + 0.005 ) {
					throw new Exception( 'The part-payment is more than the total.' );
				}
				$new_bal = $customer['balance'] + $total - $paid_now;
				if ( $customer['credit_limit'] > 0 && $new_bal > $customer['credit_limit'] + 0.005 ) {
					throw new Exception( sprintf( 'Credit limit exceeded: balance would be %s (limit %s).', number_format( $new_bal, 2 ), number_format( $customer['credit_limit'], 2 ) ) );
				}
			} else {
				$paid_now = 0;
			}

			// Consecutive GST invoice number.
			$fy         = self::fy_label();
			$prefix     = $s['invoice_prefix'];
			$seq        = WCPG_DB::next_number( 'inv_' . $prefix . '_' . $fy );
			$invoice_no = $prefix . '/' . $fy . '/' . str_pad( (string) $seq, 5, '0', STR_PAD_LEFT );

			$order->set_payment_method( 'pos_' . $method );
			$order->set_payment_method_title( $titles[ $method ] );
			if ( '' !== $note ) {
				$order->set_customer_note( $note );
			}
			$order->update_meta_data( '_wcpg_pos', 'yes' );
			$order->update_meta_data( '_wcpg_invoice_no', $invoice_no );
			$order->update_meta_data( '_wcpg_inter_state', $inter ? 'yes' : 'no' );
			$order->update_meta_data( '_wcpg_cashier', get_current_user_id() );
			if ( '' !== $cg ) {
				$order->update_meta_data( '_wcpg_customer_gstin', $cg );
			}
			$order->save();

			$user = wp_get_current_user();
			$order->add_order_note( sprintf( 'POS sale %s by %s (%s).', $invoice_no, $user->display_name, $titles[ $method ] ) );

			if ( 'khata' === $method ) {
				$order->update_status( 'completed', 'Khata sale - payment pending in ledger. ' );
			} else {
				$order->payment_complete();
				$order->update_status( 'completed' );
			}

			$ts      = $order->get_date_created() ? $order->get_date_created()->getTimestamp() : time();
			$balance = null;
			if ( 'khata' === $method ) {
				WCPG_DB::add_entry( $customer['id'], 'sale', $total, $invoice_no, '', '', $order->get_id() );
				if ( $paid_now > 0 ) {
					WCPG_DB::add_entry( $customer['id'], 'payment', -$paid_now, $invoice_no, 'cash', 'Paid at sale', $order->get_id() );
				}
				$balance = WCPG_DB::balance( $customer['id'] );
			}

			$invoice = array(
				'order_id'     => $order->get_id(),
				'order_number' => (string) $order->get_order_number(),
				'invoice_no'   => $invoice_no,
				'timestamp'    => $ts,
				'date'         => wp_date( 'd M Y, h:i A', $ts ),
				'currency'     => self::symbol(),
				'gst_enabled'  => (bool) $s['gst_enabled'],
				'price_mode'   => $s['price_mode'],
				'inter_state'  => $inter,
				'store'        => array(
					'name'    => $s['store_name'],
					'address' => $s['address'],
					'phone'   => $s['phone'],
					'gstin'   => $s['gstin'],
					'state'   => WCPG_GST::state_name( $s['gstin'] ),
				),
				'customer'     => array(
					'name'    => $customer ? $customer['name'] : '',
					'phone'   => $customer ? $customer['phone'] : '',
					'address' => $customer ? (string) $customer['address'] : '',
					'gstin'   => $cg,
					'state'   => WCPG_GST::state_name( $cg ),
				),
				'lines'        => $gst['lines'],
				'totals'       => array(
					'subtotal' => $gst['totals']['subtotal'],
					'discount' => $gst['totals']['discount'],
					'taxable'  => $gst['totals']['taxable'],
					'cgst'     => $gst['totals']['cgst'],
					'sgst'     => $gst['totals']['sgst'],
					'igst'     => $gst['totals']['igst'],
					'total'    => $total,
				),
				'payment'      => array(
					'method'       => $method,
					'title'        => $titles[ $method ],
					'tendered'     => $tendered,
					'change'       => ( 'cash' === $method && null !== $tendered ) ? round( max( 0, $tendered - $total ), 2 ) : null,
					'paid_now'     => 'khata' === $method ? $paid_now : null,
					'khata_balance' => $balance,
				),
				'footer'       => $s['receipt_footer'],
				'cashier'      => $user->display_name,
			);
			$order->update_meta_data( '_wcpg_invoice', wp_json_encode( $invoice ) );
			$order->save();

			remove_filter( 'wc_tax_enabled', '__return_false' );
			return rest_ensure_response( array( 'invoice' => $invoice ) );
		} catch ( Exception $e ) {
			remove_filter( 'wc_tax_enabled', '__return_false' );
			if ( $order instanceof WC_Order && 'pending' === $order->get_status() ) {
				$order->delete( true );
			}
			return self::err( $e->getMessage() );
		}
	}

	public static function recent_orders() {
		$orders = wc_get_orders(
			array(
				'limit'      => 40,
				'orderby'    => 'date',
				'order'      => 'DESC',
				'meta_key'   => '_wcpg_pos', // phpcs:ignore
				'meta_value' => 'yes', // phpcs:ignore
			)
		);
		$out = array();
		foreach ( $orders as $o ) {
			$ts    = $o->get_date_created() ? $o->get_date_created()->getTimestamp() : 0;
			$out[] = array(
				'id'         => $o->get_id(),
				'number'     => (string) $o->get_order_number(),
				'invoice_no' => (string) $o->get_meta( '_wcpg_invoice_no' ),
				'date'       => wp_date( 'd M Y, h:i A', $ts ),
				'total'      => (float) $o->get_total(),
				'payment'    => $o->get_payment_method_title(),
				'customer'   => trim( $o->get_billing_first_name() ),
				'status'     => $o->get_status(),
			);
		}
		return rest_ensure_response( $out );
	}

	public static function order_invoice( WP_REST_Request $r ) {
		$o = wc_get_order( (int) $r['id'] );
		if ( ! $o || 'yes' !== $o->get_meta( '_wcpg_pos' ) ) {
			return self::err( 'POS order not found.', 404 );
		}
		$inv = json_decode( (string) $o->get_meta( '_wcpg_invoice' ), true );
		if ( ! is_array( $inv ) ) {
			return self::err( 'This order has no stored invoice.', 404 );
		}
		return rest_ensure_response( $inv );
	}

	// ---- Khata ---------------------------------------------------------------

	public static function khata_customers( WP_REST_Request $r ) {
		$rows = WCPG_DB::customers( trim( sanitize_text_field( (string) $r->get_param( 'search' ) ) ) );
		$out  = 0.0;
		foreach ( $rows as $c ) {
			if ( $c['balance'] > 0 ) {
				$out += $c['balance'];
			}
		}
		return rest_ensure_response( array( 'items' => $rows, 'outstanding' => round( $out, 2 ) ) );
	}

	public static function khata_save( WP_REST_Request $r ) {
		$id   = (int) $r['id'];
		$name = trim( sanitize_text_field( (string) $r->get_param( 'name' ) ) );
		if ( '' === $name ) {
			return self::err( 'Name is required.' );
		}
		$gstin = strtoupper( trim( sanitize_text_field( (string) $r->get_param( 'gstin' ) ) ) );
		if ( '' !== $gstin && ! WCPG_GST::valid_gstin( $gstin ) ) {
			return self::err( 'GSTIN is not valid.' );
		}
		if ( $id && ! WCPG_DB::customer( $id ) ) {
			return self::err( 'Customer not found.', 404 );
		}
		$new_id = WCPG_DB::save_customer(
			array(
				'name'         => $name,
				'phone'        => sanitize_text_field( (string) $r->get_param( 'phone' ) ),
				'gstin'        => $gstin,
				'address'      => sanitize_textarea_field( (string) $r->get_param( 'address' ) ),
				'credit_limit' => max( 0, (float) $r->get_param( 'credit_limit' ) ),
			),
			$id
		);
		return rest_ensure_response( WCPG_DB::customer( $new_id ) );
	}

	public static function khata_ledger( WP_REST_Request $r ) {
		$c = WCPG_DB::customer( (int) $r['id'] );
		if ( ! $c ) {
			return self::err( 'Customer not found.', 404 );
		}
		return rest_ensure_response( array( 'customer' => $c, 'entries' => WCPG_DB::ledger( $c['id'] ) ) );
	}

	public static function khata_payment( WP_REST_Request $r ) {
		$c = WCPG_DB::customer( (int) $r['id'] );
		if ( ! $c ) {
			return self::err( 'Customer not found.', 404 );
		}
		$amount = round( (float) $r->get_param( 'amount' ), 2 );
		if ( $amount <= 0 ) {
			return self::err( 'Enter an amount greater than zero.' );
		}
		$mode = sanitize_key( (string) $r->get_param( 'mode' ) );
		if ( ! in_array( $mode, array( 'cash', 'upi', 'card', 'bank' ), true ) ) {
			$mode = 'cash';
		}
		WCPG_DB::add_entry( $c['id'], 'payment', -$amount, '', $mode, sanitize_text_field( (string) $r->get_param( 'note' ) ) );
		return rest_ensure_response( array( 'customer' => WCPG_DB::customer( $c['id'] ), 'entries' => WCPG_DB::ledger( $c['id'] ) ) );
	}

	public static function khata_export() {
		return rest_ensure_response( WCPG_DB::all_entries() );
	}

	// ---- GST report ----------------------------------------------------------

	public static function gst_report( WP_REST_Request $r ) {
		$tz   = wp_timezone();
		$from = preg_match( '/^\d{4}-\d{2}-\d{2}$/', (string) $r->get_param( 'from' ) ) ? $r->get_param( 'from' ) : gmdate( 'Y-m-01' );
		$to   = preg_match( '/^\d{4}-\d{2}-\d{2}$/', (string) $r->get_param( 'to' ) ) ? $r->get_param( 'to' ) : gmdate( 'Y-m-d' );
		$a    = ( new DateTime( $from . ' 00:00:00', $tz ) )->getTimestamp();
		$b    = ( new DateTime( $to . ' 23:59:59', $tz ) )->getTimestamp();

		$orders = wc_get_orders(
			array(
				'limit'        => -1,
				'status'       => array( 'completed' ),
				'meta_key'     => '_wcpg_pos', // phpcs:ignore
				'meta_value'   => 'yes', // phpcs:ignore
				'date_created' => $a . '...' . $b,
			)
		);

		$by_rate = array();
		$b2b     = array();
		$sales   = 0.0;
		foreach ( $orders as $o ) {
			$inv = json_decode( (string) $o->get_meta( '_wcpg_invoice' ), true );
			if ( ! is_array( $inv ) ) {
				continue;
			}
			$sales += (float) $inv['totals']['total'];
			foreach ( $inv['lines'] as $l ) {
				$k = (string) $l['rate'];
				if ( ! isset( $by_rate[ $k ] ) ) {
					$by_rate[ $k ] = array( 'rate' => (float) $l['rate'], 'taxable' => 0, 'cgst' => 0, 'sgst' => 0, 'igst' => 0, 'total' => 0 );
				}
				$by_rate[ $k ]['taxable'] += $l['taxable'];
				$by_rate[ $k ]['cgst']    += $l['cgst'];
				$by_rate[ $k ]['sgst']    += $l['sgst'];
				$by_rate[ $k ]['igst']    += $l['igst'];
				$by_rate[ $k ]['total']   += $l['gross'];
			}
			if ( ! empty( $inv['customer']['gstin'] ) ) {
				$b2b[] = array(
					'invoice_no' => $inv['invoice_no'],
					'date'       => $inv['date'],
					'gstin'      => $inv['customer']['gstin'],
					'name'       => $inv['customer']['name'],
					'taxable'    => $inv['totals']['taxable'],
					'tax'        => round( $inv['totals']['cgst'] + $inv['totals']['sgst'] + $inv['totals']['igst'], 2 ),
					'total'      => $inv['totals']['total'],
				);
			}
		}
		ksort( $by_rate, SORT_NUMERIC );
		$rows = array();
		foreach ( $by_rate as $row ) {
			foreach ( array( 'taxable', 'cgst', 'sgst', 'igst', 'total' ) as $f ) {
				$row[ $f ] = round( $row[ $f ], 2 );
			}
			$rows[] = $row;
		}
		return rest_ensure_response(
			array(
				'from'     => $from,
				'to'       => $to,
				'invoices' => count( $orders ),
				'sales'    => round( $sales, 2 ),
				'summary'  => $rows,
				'b2b'      => $b2b,
			)
		);
	}
}
