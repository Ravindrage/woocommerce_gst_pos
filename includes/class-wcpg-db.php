<?php
defined( 'ABSPATH' ) || exit;

/** Khata (credit ledger) tables and gap-free invoice counters. */
class WCPG_DB {
	const DB_VERSION = '1';

	public static function t( $name ) {
		global $wpdb;
		return $wpdb->prefix . 'wcpg_' . $name;
	}

	public static function activate() {
		self::create_tables();
		add_role( 'wcpg_cashier', 'POS Cashier', array( 'read' => true, 'wcpg_use_pos' => true ) );
		foreach ( array( 'administrator', 'shop_manager' ) as $r ) {
			$role = get_role( $r );
			if ( $role ) {
				$role->add_cap( 'wcpg_use_pos' );
			}
		}
		update_option( 'wcpg_db_version', self::DB_VERSION );
	}

	public static function maybe_upgrade() {
		if ( get_option( 'wcpg_db_version' ) !== self::DB_VERSION ) {
			self::activate();
		}
	}

	private static function create_tables() {
		global $wpdb;
		require_once ABSPATH . 'wp-admin/includes/upgrade.php';
		$charset = $wpdb->get_charset_collate();

		dbDelta(
			'CREATE TABLE ' . self::t( 'customers' ) . " (
  id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  name varchar(190) NOT NULL,
  phone varchar(32) NOT NULL DEFAULT '',
  gstin varchar(20) NOT NULL DEFAULT '',
  address text NULL,
  credit_limit decimal(14,2) NOT NULL DEFAULT 0,
  created_at datetime NOT NULL,
  PRIMARY KEY  (id),
  KEY phone (phone)
) $charset;"
		);

		dbDelta(
			'CREATE TABLE ' . self::t( 'entries' ) . " (
  id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  customer_id bigint(20) unsigned NOT NULL,
  entry_date datetime NOT NULL,
  type varchar(16) NOT NULL,
  amount decimal(14,2) NOT NULL,
  reference varchar(64) NOT NULL DEFAULT '',
  mode varchar(16) NOT NULL DEFAULT '',
  note text NULL,
  order_id bigint(20) unsigned NOT NULL DEFAULT 0,
  user_id bigint(20) unsigned NOT NULL DEFAULT 0,
  PRIMARY KEY  (id),
  KEY customer_id (customer_id)
) $charset;"
		);

		dbDelta(
			'CREATE TABLE ' . self::t( 'counters' ) . " (
  name varchar(64) NOT NULL,
  value bigint(20) unsigned NOT NULL DEFAULT 0,
  PRIMARY KEY  (name)
) $charset;"
		);
	}

	/** Atomic, consecutive counter (used for the GST invoice series). */
	public static function next_number( $name ) {
		global $wpdb;
		$t = self::t( 'counters' );
		$wpdb->query( $wpdb->prepare( "INSERT IGNORE INTO $t (name, value) VALUES (%s, 0)", $name ) ); // phpcs:ignore
		$wpdb->query( $wpdb->prepare( "UPDATE $t SET value = LAST_INSERT_ID(value + 1) WHERE name = %s", $name ) ); // phpcs:ignore
		return (int) $wpdb->get_var( 'SELECT LAST_INSERT_ID()' );
	}

	// ---- Khata ---------------------------------------------------------------

	private static function cast_customer( $row ) {
		if ( ! $row ) {
			return null;
		}
		$row['id']           = (int) $row['id'];
		$row['credit_limit'] = (float) $row['credit_limit'];
		$row['balance']      = isset( $row['balance'] ) ? round( (float) $row['balance'], 2 ) : 0.0;
		return $row;
	}

	public static function customers( $search = '' ) {
		global $wpdb;
		$c   = self::t( 'customers' );
		$e   = self::t( 'entries' );
		$sql = "SELECT c.*, COALESCE(b.bal, 0) AS balance FROM $c c LEFT JOIN (SELECT customer_id, SUM(amount) AS bal FROM $e GROUP BY customer_id) b ON b.customer_id = c.id";
		if ( '' !== $search ) {
			$like = '%' . $wpdb->esc_like( $search ) . '%';
			$sql .= $wpdb->prepare( ' WHERE c.name LIKE %s OR c.phone LIKE %s', $like, $like ); // phpcs:ignore
		}
		$sql .= ' ORDER BY balance DESC, c.name ASC LIMIT 1000';
		$rows = $wpdb->get_results( $sql, ARRAY_A ); // phpcs:ignore
		return array_map( array( __CLASS__, 'cast_customer' ), (array) $rows );
	}

	public static function customer( $id ) {
		global $wpdb;
		$c   = self::t( 'customers' );
		$e   = self::t( 'entries' );
		$row = $wpdb->get_row( $wpdb->prepare( "SELECT c.*, COALESCE((SELECT SUM(amount) FROM $e WHERE customer_id = c.id), 0) AS balance FROM $c c WHERE c.id = %d", $id ), ARRAY_A ); // phpcs:ignore
		return self::cast_customer( $row );
	}

	public static function balance( $id ) {
		global $wpdb;
		$e = self::t( 'entries' );
		return round( (float) $wpdb->get_var( $wpdb->prepare( "SELECT COALESCE(SUM(amount),0) FROM $e WHERE customer_id = %d", $id ) ), 2 ); // phpcs:ignore
	}

	public static function save_customer( $data, $id = 0 ) {
		global $wpdb;
		$row = array(
			'name'         => $data['name'],
			'phone'        => $data['phone'],
			'gstin'        => $data['gstin'],
			'address'      => $data['address'],
			'credit_limit' => $data['credit_limit'],
		);
		if ( $id ) {
			$wpdb->update( self::t( 'customers' ), $row, array( 'id' => $id ) );
			return $id;
		}
		$row['created_at'] = current_time( 'mysql' );
		$wpdb->insert( self::t( 'customers' ), $row );
		return (int) $wpdb->insert_id;
	}

	public static function add_entry( $customer_id, $type, $amount, $ref = '', $mode = '', $note = '', $order_id = 0 ) {
		global $wpdb;
		$wpdb->insert(
			self::t( 'entries' ),
			array(
				'customer_id' => $customer_id,
				'entry_date'  => current_time( 'mysql' ),
				'type'        => $type,
				'amount'      => $amount,
				'reference'   => $ref,
				'mode'        => $mode,
				'note'        => $note,
				'order_id'    => $order_id,
				'user_id'     => get_current_user_id(),
			)
		);
	}

	public static function ledger( $customer_id ) {
		global $wpdb;
		$e    = self::t( 'entries' );
		$rows = $wpdb->get_results( $wpdb->prepare( "SELECT * FROM $e WHERE customer_id = %d ORDER BY entry_date ASC, id ASC", $customer_id ), ARRAY_A ); // phpcs:ignore
		foreach ( (array) $rows as &$r ) {
			$r['id']       = (int) $r['id'];
			$r['amount']   = (float) $r['amount'];
			$r['order_id'] = (int) $r['order_id'];
			$r['ts']       = strtotime( $r['entry_date'] );
		}
		return (array) $rows;
	}

	public static function all_entries() {
		global $wpdb;
		$e = self::t( 'entries' );
		$c = self::t( 'customers' );
		return (array) $wpdb->get_results( "SELECT e.*, c.name AS customer_name, c.phone AS customer_phone FROM $e e LEFT JOIN $c c ON c.id = e.customer_id ORDER BY e.entry_date ASC, e.id ASC", ARRAY_A ); // phpcs:ignore
	}
}
