<?php
/**
 * Plugin Name:       WC POS GST
 * Description:       Point of sale for WooCommerce with GST tax invoices (CGST/SGST/IGST), customer khata (credit ledger), live inventory sync and barcode scanning. Open it at yoursite.com/?wcpg_pos=1
 * Version:           1.0.0
 * Requires at least: 6.0
 * Requires PHP:      7.4
 * Requires Plugins:  woocommerce
 * WC requires at least: 7.0
 * Author:            Your Name
 * License:           GPL-2.0-or-later
 * License URI:       https://www.gnu.org/licenses/gpl-2.0.html
 * Text Domain:       wc-pos-gst
 */

defined( 'ABSPATH' ) || exit;

define( 'WCPG_VERSION', '1.0.0' );
define( 'WCPG_FILE', __FILE__ );
define( 'WCPG_DIR', plugin_dir_path( __FILE__ ) );
define( 'WCPG_URL', plugin_dir_url( __FILE__ ) );

require_once WCPG_DIR . 'includes/class-wcpg-settings.php';
require_once WCPG_DIR . 'includes/class-wcpg-db.php';
require_once WCPG_DIR . 'includes/class-wcpg-gst.php';
require_once WCPG_DIR . 'includes/class-wcpg-sync.php';
require_once WCPG_DIR . 'includes/class-wcpg-rest.php';
require_once WCPG_DIR . 'includes/class-wcpg-admin.php';

register_activation_hook( __FILE__, array( 'WCPG_DB', 'activate' ) );

add_action(
	'before_woocommerce_init',
	function () {
		if ( class_exists( '\Automattic\WooCommerce\Utilities\FeaturesUtil' ) ) {
			\Automattic\WooCommerce\Utilities\FeaturesUtil::declare_compatibility( 'custom_order_tables', WCPG_FILE, true );
		}
	}
);

add_action(
	'plugins_loaded',
	function () {
		if ( ! class_exists( 'WooCommerce' ) ) {
			add_action(
				'admin_notices',
				function () {
					echo '<div class="notice notice-error"><p><strong>WC POS GST</strong> needs WooCommerce to be installed and active.</p></div>';
				}
			);
			return;
		}
		WCPG_DB::maybe_upgrade();
		WCPG_Sync::init();
		WCPG_REST::init();
		WCPG_Admin::init();
	}
);
