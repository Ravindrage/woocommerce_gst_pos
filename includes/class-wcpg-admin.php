<?php
defined( 'ABSPATH' ) || exit;

class WCPG_Admin {

	public static function init() {
		add_action( 'admin_menu', array( __CLASS__, 'menu' ) );
		add_action( 'admin_init', array( __CLASS__, 'register_settings' ) );
		add_action( 'admin_bar_menu', array( __CLASS__, 'admin_bar' ), 90 );
		add_filter( 'plugin_action_links_' . plugin_basename( WCPG_FILE ), array( __CLASS__, 'action_links' ) );
		add_action( 'woocommerce_product_options_general_product_data', array( __CLASS__, 'product_fields' ) );
		add_action( 'woocommerce_process_product_meta', array( __CLASS__, 'save_product_fields' ) );
		add_action( 'template_redirect', array( __CLASS__, 'maybe_render_pos' ), 1 );
	}

	public static function pos_url() {
		return home_url( '/?wcpg_pos=1' );
	}

	public static function menu() {
		add_menu_page( 'POS', 'POS', 'manage_woocommerce', 'wcpg', array( __CLASS__, 'settings_page' ), 'dashicons-store', 56 );
	}

	public static function action_links( $links ) {
		array_unshift( $links, '<a href="' . esc_url( self::pos_url() ) . '" target="_blank">Open POS</a>' );
		array_unshift( $links, '<a href="' . esc_url( admin_url( 'admin.php?page=wcpg' ) ) . '">Settings</a>' );
		return $links;
	}

	public static function admin_bar( $bar ) {
		if ( ! WCPG_REST::can_pos() || ! is_admin_bar_showing() ) {
			return;
		}
		$bar->add_node( array( 'id' => 'wcpg-pos', 'title' => 'Open POS', 'href' => self::pos_url(), 'meta' => array( 'target' => '_blank' ) ) );
	}

	public static function register_settings() {
		register_setting( 'wcpg_group', WCPG_Settings::OPT, array( 'sanitize_callback' => array( 'WCPG_Settings', 'sanitize' ) ) );
	}

	public static function settings_page() {
		if ( ! current_user_can( 'manage_woocommerce' ) ) {
			return;
		}
		$s = WCPG_Settings::get();
		$o = WCPG_Settings::OPT;
		?>
		<div class="wrap">
			<h1>WC POS GST</h1>
			<p>
				<a class="button button-primary button-hero" href="<?php echo esc_url( self::pos_url() ); ?>" target="_blank">Open POS</a>
				&nbsp; Bookmark <code><?php echo esc_html( self::pos_url() ); ?></code> on the counter PC. Add cashiers with the <strong>POS Cashier</strong> role (Users &rarr; Add New).
			</p>
			<?php settings_errors( $o ); ?>
			<form method="post" action="options.php">
				<?php settings_fields( 'wcpg_group' ); ?>
				<h2>Store &amp; receipt</h2>
				<table class="form-table" role="presentation">
					<tr><th><label>Store name</label></th><td><input class="regular-text" name="<?php echo esc_attr( $o ); ?>[store_name]" value="<?php echo esc_attr( $s['store_name'] ); ?>"></td></tr>
					<tr><th><label>Address</label></th><td><textarea class="large-text" rows="3" name="<?php echo esc_attr( $o ); ?>[address]"><?php echo esc_textarea( $s['address'] ); ?></textarea></td></tr>
					<tr><th><label>Phone</label></th><td><input class="regular-text" name="<?php echo esc_attr( $o ); ?>[phone]" value="<?php echo esc_attr( $s['phone'] ); ?>"></td></tr>
					<tr><th><label>Receipt footer</label></th><td><input class="large-text" name="<?php echo esc_attr( $o ); ?>[receipt_footer]" value="<?php echo esc_attr( $s['receipt_footer'] ); ?>"></td></tr>
				</table>
				<h2>GST</h2>
				<table class="form-table" role="presentation">
					<tr><th>Enable GST invoices</th><td><label><input type="checkbox" name="<?php echo esc_attr( $o ); ?>[gst_enabled]" value="1" <?php checked( $s['gst_enabled'] ); ?>> Print CGST/SGST/IGST on receipts and invoices</label></td></tr>
					<tr><th><label>Your GSTIN</label></th><td><input class="regular-text" name="<?php echo esc_attr( $o ); ?>[gstin]" value="<?php echo esc_attr( $s['gstin'] ); ?>" maxlength="15"><p class="description">The first two digits (state code) decide CGST+SGST versus IGST.</p></td></tr>
					<tr><th>Product prices are</th><td>
						<label><input type="radio" name="<?php echo esc_attr( $o ); ?>[price_mode]" value="inclusive" <?php checked( $s['price_mode'], 'inclusive' ); ?>> Inclusive of GST (MRP style)</label><br>
						<label><input type="radio" name="<?php echo esc_attr( $o ); ?>[price_mode]" value="exclusive" <?php checked( $s['price_mode'], 'exclusive' ); ?>> Exclusive of GST (tax added on top)</label>
					</td></tr>
					<tr><th><label>Default GST %</label></th><td><input type="number" step="0.01" min="0" max="100" name="<?php echo esc_attr( $o ); ?>[default_rate]" value="<?php echo esc_attr( $s['default_rate'] ); ?>"><p class="description">Used when a product has no GST rate of its own. Set a product's rate and HSN in its <em>General</em> tab, or use tax classes named like "GST 5" / "GST 18".</p></td></tr>
					<tr><th><label>Invoice prefix</label></th><td><input class="small-text" name="<?php echo esc_attr( $o ); ?>[invoice_prefix]" value="<?php echo esc_attr( $s['invoice_prefix'] ); ?>"><p class="description">Invoices are numbered consecutively per financial year, e.g. <code>INV/26-27/00001</code>.</p></td></tr>
				</table>
				<h2>Inventory</h2>
				<table class="form-table" role="presentation">
					<tr><th><label>Low-stock threshold</label></th><td><input type="number" min="0" name="<?php echo esc_attr( $o ); ?>[low_stock]" value="<?php echo esc_attr( $s['low_stock'] ); ?>"></td></tr>
					<tr><th><label>Live sync every (seconds)</label></th><td><input type="number" min="10" name="<?php echo esc_attr( $o ); ?>[sync_seconds]" value="<?php echo esc_attr( $s['sync_seconds'] ); ?>"></td></tr>
				</table>
				<?php submit_button(); ?>
			</form>
			<p class="description">POS sales are created as completed WooCommerce orders (so stock reduces). WooCommerce's own tax calculation is switched off for those orders; GST is calculated by this plugin and stored with each order.</p>
		</div>
		<?php
	}

	public static function product_fields() {
		echo '<div class="options_group">';
		woocommerce_wp_text_input(
			array(
				'id'          => '_wcpg_gst_rate',
				'label'       => 'GST rate (%)',
				'desc_tip'    => true,
				'description' => 'POS: GST percentage for this product, e.g. 5, 12, 18, 28. Leave empty to use the tax class or the default rate.',
				'type'        => 'number',
				'custom_attributes' => array( 'step' => 'any', 'min' => '0', 'max' => '100' ),
			)
		);
		woocommerce_wp_text_input(
			array(
				'id'          => '_wcpg_hsn',
				'label'       => 'HSN / SAC code',
				'desc_tip'    => true,
				'description' => 'POS: printed on GST invoices.',
			)
		);
		echo '</div>';
	}

	public static function save_product_fields( $post_id ) {
		// phpcs:disable WordPress.Security.NonceVerification.Missing -- WooCommerce verifies the nonce for this hook.
		if ( isset( $_POST['_wcpg_gst_rate'] ) ) {
			$v = trim( wc_clean( wp_unslash( $_POST['_wcpg_gst_rate'] ) ) );
			update_post_meta( $post_id, '_wcpg_gst_rate', is_numeric( $v ) ? (float) $v : '' );
		}
		if ( isset( $_POST['_wcpg_hsn'] ) ) {
			update_post_meta( $post_id, '_wcpg_hsn', sanitize_text_field( wp_unslash( $_POST['_wcpg_hsn'] ) ) );
		}
		// phpcs:enable
	}

	/** Serves the stand-alone POS page at /?wcpg_pos=1 */
	public static function maybe_render_pos() {
		if ( ! isset( $_GET['wcpg_pos'] ) ) { // phpcs:ignore WordPress.Security.NonceVerification
			return;
		}
		if ( ! is_user_logged_in() ) {
			wp_safe_redirect( wp_login_url( self::pos_url() ) );
			exit;
		}
		if ( ! WCPG_REST::can_pos() ) {
			wp_die( 'You do not have permission to use the POS. Ask an administrator to give you the POS Cashier role.', 'POS', array( 'response' => 403 ) );
		}
		nocache_headers();
		header( 'Content-Type: text/html; charset=utf-8' );

		$cfg = array(
			'restUrl' => esc_url_raw( rest_url( WCPG_REST::NS . '/' ) ),
			'nonce'   => wp_create_nonce( 'wp_rest' ),
			'ajaxUrl' => admin_url( 'admin-ajax.php' ),
			'adminUrl' => admin_url(),
			'version' => WCPG_VERSION,
		);
		$v = rawurlencode( WCPG_VERSION . '.' . filemtime( WCPG_DIR . 'assets/pos.js' ) );
		?>
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>POS - <?php echo esc_html( get_bloginfo( 'name' ) ); ?></title>
<link rel="stylesheet" href="<?php echo esc_url( WCPG_URL . 'assets/pos.css?ver=' . $v ); ?>">
</head>
<body>
<div id="app"></div>
<div id="modals"></div>
<div id="toasts" aria-live="polite"></div>
<div id="print-root"></div>
<noscript>This POS needs JavaScript.</noscript>
<script>window.WCPG = <?php echo wp_json_encode( $cfg, JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT ); ?>;</script>
<script src="<?php echo esc_url( WCPG_URL . 'assets/pos-util.js?ver=' . $v ); ?>"></script>
<script src="<?php echo esc_url( WCPG_URL . 'assets/pos.js?ver=' . $v ); ?>"></script>
</body>
</html>
		<?php
		exit;
	}
}
