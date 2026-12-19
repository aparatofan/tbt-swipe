<?php
/** Server-owned Swipe practice sessions. Report verified completions to Notes. */
defined( 'ABSPATH' ) || exit;

class TBTS_Attempts {
	public function __construct() {
		add_filter( 'rest_request_before_callbacks', array( $this, 'protect_swipe' ), 10, 3 );
		add_action( 'rest_api_init', array( $this, 'routes' ) );
	}

	// Notes accepts browser activity for other tools. Swipe completions come
	// exclusively from the verified transition below, including Review. Notes
	// before 1.22.0 has no tbt_notes_record_activity(), so there the browser
	// route stays open for pages still running the 1.21 deck script. This
	// player does not post completions, so it needs Notes 1.22.0 to record.
	public function protect_swipe( $response, $handler, $request ) {
		if ( function_exists( 'tbt_notes_record_activity' )
			&& defined( 'TBT_NOTES_REST_NAMESPACE' ) && 'POST' === $request->get_method()
			&& 0 === strcasecmp( trim( $request->get_route(), '/' ), trim( TBT_NOTES_REST_NAMESPACE, '/' ) . '/activity' )
			&& class_exists( 'TBT_Notes_Activity_REST' ) ) {
			$clean = TBT_Notes_Activity_REST::sanitize_payload( (array) $request->get_params() );
			if ( 'swipe' === $clean['tool'] ) return self::error( 403 );
		}
		return $response;
	}

	private static $recording = null;

	// Available only while Notes synchronously announces this exact completion.
	public static function verified_size( $user, $slug ) {
		$row = self::$recording;
		return $row && (int) $row->user_id === (int) $user && $row->slug === $slug ? (int) $row->total : 0;
	}

	public function routes() {
		foreach ( array( 'start', 'answer', 'practice' ) as $action ) {
			register_rest_route( TBTS_Rest::NS, '/attempts/' . $action, array(
				'methods'             => WP_REST_Server::CREATABLE,
				'permission_callback' => 'practice' === $action ? '__return_true' : 'is_user_logged_in',
				'callback'            => array( $this, $action ),
			) );
		}
	}

	private static function error( $status = 400 ) {
		return new WP_Error( 'tbts_attempt', 'This answer could not be recorded. Reload the deck to start again.', array( 'status' => $status ) );
	}

	private static function published( $slug ) {
		if ( ! is_string( $slug ) || ! preg_match( '/^[a-zA-Z0-9]{12}$/D', $slug ) ) return null;
		$set = TBTS_DB::get_set_by_slug( $slug );
		return $set && 'published' === $set->status ? $set : null;
	}

	// Only the owner preview may read the entire answer key.
	public static function student_view( $deck ) {
		if ( 'categories' === ( $deck['play_mode'] ?? '' ) ) {
			$deck['revision'] = hash_hmac( 'sha256', wp_json_encode( $deck ), wp_salt() );
			foreach ( $deck['cards'] as $i => $card ) {
				$deck['cards'][ $i ] = array( 'term' => $card['term'] );
			}
		}
		return $deck;
	}

	/** Stateless feedback for a public practice link. No access to saved attempts. */
	public function practice( $request ) {
		TBTS_Rest::no_cache_headers();
		$in = $request->get_json_params();
		$set = self::published( $in['slug'] ?? null );
		if ( ! $set || 'categories' !== ( $set->play_mode ?? '' ) ) return self::error( 404 );
		$deck = TBTS_Rest::deck_payload( $set );
		if ( self::student_view( $deck )['revision'] !== ( $in['revision'] ?? '' ) ) return self::error( 409 );
		return self::evaluate( $deck, $in['index'] ?? null, $in['choice'] ?? null );
	}

	public function start( $request ) {
		global $wpdb;
		TBTS_Rest::no_cache_headers();
		$user = get_current_user_id();
		if ( ! $user ) return self::error( 401 );
		$set = self::published( $request->get_param( 'slug' ) );
		if ( ! $set ) return self::error( 404 );
		$deck = TBTS_Rest::deck_payload( $set );
		$view = self::student_view( $deck );
		if ( ! $deck['cards'] ) return $view;
		$now = time();
		$token = wp_generate_uuid4();
		$state = array(
			'class_id' => (int) ( $set->class_id ?? 0 ), 'deck' => $deck, 'round' => 1, 'pending' => array_keys( $deck['cards'] ),
			'missed' => array(), 'history' => array(), 'first' => null,
		);
		$table = $wpdb->prefix . 'tbts_attempts';
		// Expire abandoned work only. First-round Categories results survive revision.
		$wpdb->query( $wpdb->prepare( "DELETE FROM {$table} WHERE completed_at IS NULL AND updated_at < %d LIMIT 50", $now - DAY_IN_SECONDS ) );
		$ok = $wpdb->insert( $table, array(
			'token' => $token, 'user_id' => $user, 'set_id' => $set->id, 'slug' => $set->slug,
			'play_mode' => $deck['play_mode'] ?? 'review', 'total' => count( $deck['cards'] ),
			'started_at' => $now, 'updated_at' => $now, 'answer_count' => 0,
			'state' => wp_json_encode( $state ),
		) );
		if ( ! $ok ) return self::error( 503 );
		$view['attempt'] = $token;
		return $view;
	}

	private static function evaluate( $deck, $index, $choice ) {
		if ( ! is_int( $index ) || ! isset( $deck['cards'][ $index ] ) || ! is_string( $choice ) ) return self::error();
		if ( 'categories' !== ( $deck['play_mode'] ?? '' ) ) {
			if ( ! in_array( $choice, array( 'up', 'down' ), true ) ) return self::error();
			return array( 'known' => 'up' === $choice );
		}
		$card = $deck['cards'][ $index ];
		if ( ! isset( $deck['categories'][ $choice ], $deck['categories'][ $card['category_key'] ] ) ) return self::error();
		return array(
			'correct' => $card['category_key'] === $choice,
			'category_key' => $card['category_key'], 'explanation' => $card['explanation'],
		);
	}

	public function answer( $request ) {
		global $wpdb;
		TBTS_Rest::no_cache_headers();
		$user = get_current_user_id();
		if ( ! $user ) return self::error( 401 );
		$in = $request->get_json_params();
		$token = $in['attempt'] ?? '';
		$index = $in['index'] ?? null;
		$choice = $in['choice'] ?? null;
		$seq = $in['sequence'] ?? null;
		if ( ! is_string( $token ) || ! wp_is_uuid( $token ) || ! is_int( $seq ) ) return self::error();
		$table = $wpdb->prefix . 'tbts_attempts';
		$row = $wpdb->get_row( $wpdb->prepare( "SELECT * FROM {$table} WHERE token = %s AND user_id = %d", $token, $user ) );
		$now = time();
		if ( ! $row || (int) $row->updated_at < $now - DAY_IN_SECONDS ) return self::error( 404 );
		$state = json_decode( $row->state, true );
		if ( ! isset( $state['deck'] ) ) return self::error( 500 );
		// A lost response can be replayed, never scored twice.
		$last = $state['history'][ $seq - 1 ] ?? null;
		if ( $last && $seq === (int) $row->answer_count && $last['index'] === $index && $last['choice'] === $choice ) {
			return $state['receipt'];
		}
		if ( $seq !== (int) $row->answer_count + 1 || ! in_array( $index, $state['pending'], true ) ) return self::error( 409 );
		$feedback = self::evaluate( $state['deck'], $index, $choice );
		if ( is_wp_error( $feedback ) ) return $feedback;
		$hit = $feedback['correct'] ?? $feedback['known'];
		$round = $state['round'];
		$state['history'][] = array( 'round' => $round, 'index' => $index, 'choice' => $choice, 'hit' => $hit, 'time' => $now );
		$state['pending'] = array_values( array_diff( $state['pending'], array( $index ) ) );
		if ( ! $hit ) $state['missed'][] = $index;
		$changes = array( 'answer_count' => $seq, 'updated_at' => $now );
		$graded = 'categories' === $row->play_mode;
		if ( ! $state['pending'] ) {
			if ( 1 === $round ) {
				$state['first'] = (int) $row->total - count( $state['missed'] );
				if ( $graded ) {
					$changes['score'] = $state['first'];
					$changes['completed_at'] = $now;
				}
			}
			if ( $state['missed'] ) {
				$state['pending'] = $state['missed'];
				$state['missed'] = array();
				$state['round']++;
			} else {
				if ( ! $graded ) $changes['completed_at'] = $now;
				$changes['finished_at'] = $now;
			}
		}
		$feedback['score'] = $graded ? $state['first'] : null;
		$feedback['total'] = (int) $row->total;
		$feedback['seconds'] = max( 0, $now - (int) $row->started_at );
		$feedback['round'] = $round;
		$feedback['finished'] = ! $state['pending'];
		$state['receipt'] = $feedback;
		$changes['state'] = wp_json_encode( $state );
		// Only one concurrent writer may advance this exact sequence.
		$boundary = isset( $changes['completed_at'] ) || isset( $changes['finished_at'] );
		if ( $boundary && function_exists( 'tbt_notes_record_activity' ) ) {
			return self::commit_result( $table, $row, $changes, $state, $feedback );
		}
		$updated = $wpdb->update( $table, $changes, array( 'token' => $token, 'user_id' => $user, 'answer_count' => $seq - 1 ) );
		return 1 === $updated ? $feedback : self::error( false === $updated ? 503 : 409 );
	}

	// Claim the answer before emitting any events. Serialize completions for
	// this learner so two tabs cannot both earn first-deck credit.
	private static function commit_result( $table, $row, $changes, $state, $feedback ) {
		global $wpdb;
		$user = (int) $row->user_id;
		$lock = 'tbts_' . md5( $table . ':' . $user );
		if ( 1 !== (int) $wpdb->get_var( $wpdb->prepare( 'SELECT GET_LOCK(%s, 4)', $lock ) ) ) return self::error( 503 );
		$open = false;
		try {
			$open = false !== $wpdb->query( 'START TRANSACTION' );
			if ( ! $open ) return self::error( 503 );
			$where = array( 'token' => $row->token, 'user_id' => $user, 'answer_count' => (int) $row->answer_count );
			if ( 1 !== $wpdb->update( $table, $changes, $where ) ) return self::error( 503 );

			$title = $state['deck']['title'] . ( 'categories' === $row->play_mode ? ' · Categories' : ' · Review' );
			if ( isset( $changes['completed_at'] ) ) {
				$graded = 'categories' === $row->play_mode;
				self::$recording = $row;
				$id = tbt_notes_record_activity( array(
					'user_id' => $user, 'class_id' => (int) ( $state['class_id'] ?? 0 ),
					'tool' => 'swipe', 'object_ref' => $row->slug, 'object_title' => $title,
					'score' => $graded ? $state['first'] : null,
					'score_max' => $graded ? (int) $row->total : null,
					'duration_seconds' => max( 0, $changes['completed_at'] - (int) $row->started_at ),
				) );
				self::$recording = null;
				if ( is_wp_error( $id ) ) {
					if ( 'tbt_notes_no_class' !== $id->get_error_code() ) return self::error( 503 );
					$id = 0;
				}
				$state['activity_id'] = (int) $id;
			}
			$id = (int) ( $state['activity_id'] ?? 0 );
			if ( $id && 'categories' === $row->play_mode && isset( $changes['finished_at'] ) ) {
				do_action( 'tbts_categories_mastered', $id, $user, $row->slug, $title, (int) $row->total );
			}
			$feedback['recorded'] = $id > 0;
			$feedback['points'] = $id && function_exists( 'tbtp_points_for_activity' ) ? (int) tbtp_points_for_activity( $id ) : null;
			if ( $id && function_exists( 'tbtp_swipe_receipt' ) ) {
				try {
					$feedback['reward'] = tbtp_swipe_receipt( $id, $user );
				} catch ( Throwable $ignored ) {
					$feedback['reward'] = null;
				}
			}
			$state['receipt'] = $feedback;
			if ( false === $wpdb->update( $table, array( 'state' => wp_json_encode( $state ) ), array( 'token' => $row->token ) ) ) return self::error( 503 );
			if ( false === $wpdb->query( 'COMMIT' ) ) return self::error( 503 );
			$open = false;
			return $feedback;
		} catch ( Throwable $e ) {
			return self::error( 503 );
		} finally {
			self::$recording = null;
			if ( $open ) $wpdb->query( 'ROLLBACK' );
			$wpdb->get_var( $wpdb->prepare( 'SELECT RELEASE_LOCK(%s)', $lock ) );
		}
	}
}
