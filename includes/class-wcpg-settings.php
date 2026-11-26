<?php
defined( 'ABSPATH' ) || exit;

class WCPG_Settings {
	const OPT = 'wcpg_settings';

	public static function defaults() {
		return array(
			'store_name'     => get_bloginfo( 'name' ),
			'address'        => '',
			'phone'          => '',
			'gst_enabled'    => 1,
			'gstin'          => '',
			'price_mode'     => 'inclusive', // inclusive | exclusive
			'default_rate'   => 18,
			'invoice_prefix' => 'INV',
			'receipt_footer' => 'Thank you! Visit again.',
			'low_stock'      => 5,
			'sync_seconds'   => 30,
		);
	}

	public static function get() {
		$o = wp_parse_args( (array) get_option( self::OPT, array() ), self::defaults() );
		$o['gst_enabled']  = (bool) $o['gst_enabled'];
		$o['default_rate'] = (float) $o['default_rate'];
		$o['low_stock']    = (int) $o['low_stock'];
		$o['sync_seconds'] = max( 10, (int) $o['sync_seconds'] );
		$o['price_mode']   = 'exclusive' === $o['price_mode'] ? 'exclusive' : 'inclusive';
		return $o;
	}

	public static function sanitize( $in ) {
		$in  = is_array( $in ) ? $in : array();
		$out = array(
			'store_name'     => sanitize_text_field( $in['store_name'] ?? '' ),
			'address'        => sanitize_textarea_field( $in['address'] ?? '' ),
			'phone'          => sanitize_text_field( $in['phone'] ?? '' ),
			'gst_enabled'    => empty( $in['gst_enabled'] ) ? 0 : 1,
			'gstin'          => strtoupper( sanitize_text_field( $in['gstin'] ?? '' ) ),
			'price_mode'     => ( $in['price_mode'] ?? '' ) === 'exclusive' ? 'exclusive' : 'inclusive',
			'default_rate'   => max( 0, min( 100, (float) ( $in['default_rate'] ?? 18 ) ) ),
			'invoice_prefix' => preg_replace( '/[^A-Za-z0-9\-]/', '', (string) ( $in['invoice_prefix'] ?? 'INV' ) ),
			'receipt_footer' => sanitize_text_field( $in['receipt_footer'] ?? '' ),
			'low_stock'      => max( 0, (int) ( $in['low_stock'] ?? 5 ) ),
			'sync_seconds'   => max( 10, (int) ( $in['sync_seconds'] ?? 30 ) ),
		);
		if ( '' !== $out['gstin'] && ! WCPG_GST::valid_gstin( $out['gstin'] ) ) {
			add_settings_error( self::OPT, 'wcpg_gstin', 'The GSTIN you entered does not look valid, so it was not saved.' );
			$out['gstin'] = '';
		}
		if ( '' === $out['invoice_prefix'] ) {
			$out['invoice_prefix'] = 'INV';
		}
		return $out;
	}
}
