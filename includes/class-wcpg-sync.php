<?php
defined( 'ABSPATH' ) || exit;

/**
 * Marks products as "touched" whenever price, stock or status changes - including
 * stock reductions from website orders - so POS terminals can pull just the changes.
 */
class WCPG_Sync {

	public static function init() {
		add_action( 'woocommerce_new_product', array( __CLASS__, 'touch' ), 10, 1 );
		add_action( 'woocommerce_update_product', array( __CLASS__, 'touch' ), 10, 1 );
		add_action( 'woocommerce_update_product_variation', array( __CLASS__, 'touch' ), 10, 1 );
		add_action( 'woocommerce_product_set_stock', array( __CLASS__, 'touch_product' ), 10, 1 );
		add_action( 'woocommerce_variation_set_stock', array( __CLASS__, 'touch_product' ), 10, 1 );
	}

	public static function touch( $id ) {
		$id = (int) $id;
		if ( ! $id ) {
			return;
		}
		update_post_meta( $id, '_wcpg_touched', time() );
		$parent = (int) wp_get_post_parent_id( $id );
		if ( $parent ) {
			update_post_meta( $parent, '_wcpg_touched', time() );
		}
	}

	public static function touch_product( $product ) {
		if ( is_object( $product ) && method_exists( $product, 'get_id' ) ) {
			self::touch( $product->get_id() );
		}
	}

	/** Parent product IDs changed at or after $since (unix time). */
	public static function changed_ids( $since ) {
		global $wpdb;
		$ids = $wpdb->get_col( $wpdb->prepare( "SELECT DISTINCT post_id FROM {$wpdb->postmeta} WHERE meta_key = '_wcpg_touched' AND meta_value >= %d LIMIT 500", (int) $since ) ); // phpcs:ignore
		$out = array();
		foreach ( (array) $ids as $id ) {
			$parent = (int) wp_get_post_parent_id( (int) $id );
			$out[ $parent ? $parent : (int) $id ] = true;
		}
		return array_keys( $out );
	}
}
