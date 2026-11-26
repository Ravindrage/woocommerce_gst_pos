<?php
defined( 'ABSPATH' ) || exit;

class WCPG_GST {

	const STATES = array(
		'01' => 'Jammu & Kashmir', '02' => 'Himachal Pradesh', '03' => 'Punjab', '04' => 'Chandigarh',
		'05' => 'Uttarakhand', '06' => 'Haryana', '07' => 'Delhi', '08' => 'Rajasthan', '09' => 'Uttar Pradesh',
		'10' => 'Bihar', '11' => 'Sikkim', '12' => 'Arunachal Pradesh', '13' => 'Nagaland', '14' => 'Manipur',
		'15' => 'Mizoram', '16' => 'Tripura', '17' => 'Meghalaya', '18' => 'Assam', '19' => 'West Bengal',
		'20' => 'Jharkhand', '21' => 'Odisha', '22' => 'Chhattisgarh', '23' => 'Madhya Pradesh', '24' => 'Gujarat',
		'26' => 'Dadra & Nagar Haveli and Daman & Diu', '27' => 'Maharashtra', '29' => 'Karnataka', '30' => 'Goa',
		'31' => 'Lakshadweep', '32' => 'Kerala', '33' => 'Tamil Nadu', '34' => 'Puducherry',
		'35' => 'Andaman & Nicobar Islands', '36' => 'Telangana', '37' => 'Andhra Pradesh', '38' => 'Ladakh',
	);

	public static function valid_gstin( $g ) {
		return (bool) preg_match( '/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/', strtoupper( trim( (string) $g ) ) );
	}

	public static function state_name( $gstin ) {
		$code = substr( trim( (string) $gstin ), 0, 2 );
		return self::STATES[ $code ] ?? '';
	}

	private static function meta( $product, $keys ) {
		$ids = array( $product->get_id() );
		if ( $product->get_parent_id() ) {
			$ids[] = $product->get_parent_id();
		}
		foreach ( $ids as $id ) {
			foreach ( $keys as $k ) {
				$v = get_post_meta( $id, $k, true );
				if ( '' !== $v && null !== $v ) {
					return $v;
				}
			}
		}
		return '';
	}

	/** GST % for a product: own field -> tax status none -> number in tax class -> default. */
	public static function rate_for( $product ) {
		$s = WCPG_Settings::get();
		if ( ! $s['gst_enabled'] ) {
			return 0.0;
		}
		$v = self::meta( $product, array( '_wcpg_gst_rate', '_gst_rate', 'gst_rate' ) );
		if ( '' !== $v && is_numeric( str_replace( '%', '', (string) $v ) ) ) {
			return (float) str_replace( '%', '', (string) $v );
		}
		$base = $product->get_parent_id() ? wc_get_product( $product->get_parent_id() ) : $product;
		if ( $base && 'none' === $base->get_tax_status() ) {
			return 0.0;
		}
		$class = (string) $product->get_tax_class();
		if ( 'parent' === $class && $base ) {
			$class = (string) $base->get_tax_class();
		}
		if ( '' !== $class ) {
			if ( false !== strpos( $class, 'zero' ) ) {
				return 0.0;
			}
			if ( preg_match( '/(\d+(?:\.\d+)?)/', $class, $m ) ) {
				return (float) $m[1];
			}
		}
		return (float) $s['default_rate'];
	}

	public static function hsn_for( $product ) {
		return (string) self::meta( $product, array( '_wcpg_hsn', '_hsn_code', 'hsn_code', '_hsn' ) );
	}

	/**
	 * Builds GST lines from the order's product items (after coupons / discounts).
	 * inclusive: item totals already contain GST. exclusive: GST is added on top.
	 */
	public static function compute_order( $order, $inter_state ) {
		$s     = WCPG_Settings::get();
		$lines = array();
		$tot   = array( 'subtotal' => 0, 'discount' => 0, 'taxable' => 0, 'cgst' => 0, 'sgst' => 0, 'igst' => 0, 'gross' => 0 );

		foreach ( $order->get_items() as $item ) {
			$product  = $item->get_product();
			$qty      = max( 1, (int) $item->get_quantity() );
			$subtotal = (float) $item->get_subtotal();
			$line     = (float) $item->get_total();
			$rate     = $product ? self::rate_for( $product ) : ( $s['gst_enabled'] ? (float) $s['default_rate'] : 0.0 );

			if ( 'exclusive' === $s['price_mode'] ) {
				$taxable = round( $line, 2 );
				$tax     = round( $taxable * $rate / 100, 2 );
				$gross   = round( $taxable + $tax, 2 );
			} else {
				$gross   = round( $line, 2 );
				$taxable = round( $gross / ( 1 + $rate / 100 ), 2 );
				$tax     = round( $gross - $taxable, 2 );
			}
			if ( $inter_state ) {
				$igst = $tax;
				$cgst = 0.0;
				$sgst = 0.0;
			} else {
				$cgst = round( $tax / 2, 2 );
				$sgst = round( $tax - $cgst, 2 );
				$igst = 0.0;
			}
			$disc = round( $subtotal - $line, 2 );

			$lines[] = array(
				'name'       => $item->get_name(),
				'sku'        => $product ? $product->get_sku() : '',
				'hsn'        => $product ? self::hsn_for( $product ) : '',
				'qty'        => $qty,
				'unit_price' => round( $subtotal / $qty, 2 ),
				'subtotal'   => round( $subtotal, 2 ),
				'discount'   => $disc,
				'rate'       => $rate,
				'taxable'    => $taxable,
				'cgst'       => $cgst,
				'sgst'       => $sgst,
				'igst'       => $igst,
				'gross'      => $gross,
			);
			$tot['subtotal'] += $subtotal;
			$tot['discount'] += $disc;
			$tot['taxable']  += $taxable;
			$tot['cgst']     += $cgst;
			$tot['sgst']     += $sgst;
			$tot['igst']     += $igst;
			$tot['gross']    += $gross;
		}
		foreach ( $tot as $k => $v ) {
			$tot[ $k ] = round( $v, 2 );
		}
		return array( 'lines' => $lines, 'totals' => $tot );
	}
}
