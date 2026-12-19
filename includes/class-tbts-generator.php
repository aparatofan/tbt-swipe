<?php
/**
 * The one generation path. Both the wp-admin editor and the frontend page call
 * generate() — nothing calls TBTS_API::generate() directly. If the two surfaces
 * ever diverged, a prompt or quota fix would land in only one of them.
 *
 * All limits are enforced here, server side, before the API call. The clients
 * pre-check the line count for UX only and are never the gate.
 */

defined( 'ABSPATH' ) || exit;

class TBTS_Generator {

	/** Terms allowed in one generation, out of the box. */
	const DEFAULT_MAX_CARDS = 20;

	/** Ceiling on the configurable per-generation cap, to protect the token budget. */
	const HARD_MAX_CARDS = 100;

	/** Generations per user per day, out of the box. 0 means unlimited. */
	const DEFAULT_MAX_GENERATIONS = 20;

	/** Prefix for the per-day counter user meta key. */
	const COUNT_META_PREFIX = 'tbt_swipe_gen_count_';

	/** User meta that overrides the global daily limit for one user. */
	const LIMIT_META = 'tbt_swipe_max_generations_per_day';

	/**
	 * Configured maximum terms per generation.
	 *
	 * @return int
	 */
	public static function max_cards_per_generation() {
		$max = (int) get_option( 'tbt_swipe_max_cards_per_generation', self::DEFAULT_MAX_CARDS );
		if ( $max < 1 ) {
			$max = self::DEFAULT_MAX_CARDS;
		}
		return min( $max, self::HARD_MAX_CARDS );
	}

	/**
	 * The site-wide daily generation limit. 0 means unlimited.
	 *
	 * @return int
	 */
	public static function default_max_generations_per_day() {
		return max( 0, (int) get_option( 'tbt_swipe_max_generations_per_day', self::DEFAULT_MAX_GENERATIONS ) );
	}

	/**
	 * The daily generation limit for one user. A numeric per-user meta value
	 * wins over the global option; anything else falls back to the global.
	 *
	 * Nothing writes this meta yet. It exists now because retrofitting per-user
	 * limits once there are paying subscribers means rewriting the settings.
	 *
	 * @param int $user_id User ID.
	 * @return int 0 means unlimited.
	 */
	public static function max_generations_per_day( $user_id ) {
		$override = get_user_meta( (int) $user_id, self::LIMIT_META, true );
		if ( '' !== $override && is_numeric( $override ) ) {
			return max( 0, (int) $override );
		}
		return self::default_max_generations_per_day();
	}

	/**
	 * Meta key holding today's counter, in site time so a teacher's "day"
	 * matches their own timezone rather than UTC.
	 *
	 * @return string
	 */
	public static function count_meta_key() {
		return self::COUNT_META_PREFIX . current_time( 'Y-m-d' );
	}

	/**
	 * How many successful generations this user has made today.
	 *
	 * @param int $user_id User ID.
	 * @return int
	 */
	public static function generations_today( $user_id ) {
		return (int) get_user_meta( (int) $user_id, self::count_meta_key(), true );
	}

	/**
	 * How many generations this user has left today. Null means unlimited.
	 *
	 * @param int $user_id User ID.
	 * @return int|null
	 */
	public static function generations_remaining( $user_id ) {
		$limit = self::max_generations_per_day( $user_id );
		if ( 0 === $limit ) {
			return null;
		}
		return max( 0, $limit - self::generations_today( $user_id ) );
	}

	/**
	 * Record one successful generation.
	 *
	 * @param int $user_id User ID.
	 */
	private static function increment_count( $user_id ) {
		$key = self::count_meta_key();
		update_user_meta( (int) $user_id, $key, self::generations_today( $user_id ) + 1 );
	}

	/**
	 * Split a pasted block into terms: one per line, trimmed, blanks dropped.
	 *
	 * @param string $raw Raw textarea content.
	 * @return string[]
	 */
	public static function parse_terms( $raw ) {
		$raw   = sanitize_textarea_field( (string) $raw );
		$lines = preg_split( '/\R/', $raw );
		return array_values( array_filter( array_map( 'trim', (array) $lines ), 'strlen' ) );
	}

	/**
	 * Spell-check a block of pasted terms, before anything is generated from
	 * them.
	 *
	 * Order matters here too: capability, then term count, then the API call.
	 * What is deliberately absent is the quota — no check against it and no
	 * increment. The check is a courtesy pass, not a generation: a teacher
	 * must not lose one of the day's generations to a spell check, and must
	 * not be refused a check because they are out of them.
	 *
	 * parse_terms() is reused unchanged so the indices the model returns line
	 * up with the array generate() would build from the same textarea.
	 *
	 * @param string $raw_terms Raw textarea content.
	 * @param int    $user_id   User to check the capability of.
	 * @return array|WP_Error List of ['index','suggestion'], empty if all clear.
	 */
	public static function check( $raw_terms, $user_id ) {
		$user_id = (int) $user_id;

		if ( ! TBTS_Capabilities::user_can_manage( $user_id ) ) {
			return new WP_Error(
				'tbts_forbidden',
				__( 'You don\'t have permission to create decks.', 'tbt-swipe' ),
				array( 'status' => 403 )
			);
		}

		$terms = self::parse_terms( $raw_terms );

		if ( empty( $terms ) ) {
			return new WP_Error(
				'tbts_no_terms',
				__( 'Add at least one word.', 'tbt-swipe' ),
				array( 'status' => 400 )
			);
		}

		$max = self::max_cards_per_generation();
		if ( count( $terms ) > $max ) {
			return new WP_Error(
				'tbts_too_many_cards',
				sprintf(
					/* translators: %d: maximum number of terms per generation */
					__( 'Too many words — the maximum is %d.', 'tbt-swipe' ),
					$max
				),
				array(
					'status' => 400,
					'max'    => $max,
				)
			);
		}

		$flags = TBTS_API::check_terms( $terms );

		if ( is_wp_error( $flags ) ) {
			// Collapsed exactly as generate() collapses its own failures, so
			// the client reads one code either way. Nothing to undo: no quota
			// was consulted and none was spent.
			return new WP_Error(
				'tbts_api_error',
				$flags->get_error_message(),
				array(
					'status' => 502,
					'source' => $flags->get_error_code(),
				)
			);
		}

		return $flags;
	}

	/**
	 * Generate cards for a block of pasted terms.
	 *
	 * Order matters: capability, then term count, then quota, and only then the
	 * API call. The counter moves after a successful response, so a failed call
	 * never consumes quota.
	 *
	 * @param string $raw_terms Raw textarea content.
	 * @param int    $user_id   User the generation is billed to.
	 * @param string $level     CEFR band for the example sentences. Anything
	 *                          outside the six bands falls back to B1 silently:
	 *                          a bad level is never worth losing a generation
	 *                          over, and B1 is what every deck was generated at
	 *                          before the picker existed.
	 * @param string $type      Type of English for the example sentences.
	 *                          Falls back to Mix on the same reasoning, and for
	 *                          the extra one that Mix is the only value that is
	 *                          never simply wrong for a deck nobody chose for.
	 * @param int    $class_id  Class the deck is being attached to, or 0. Used
	 *                          only to look up a one-to-one student's profile,
	 *                          and only after this user's ownership of the class
	 *                          is confirmed. The profile itself is never a
	 *                          parameter: see where it is resolved below.
	 * @return array|WP_Error List of ['term','ipa','translation','example'].
	 */
	public static function generate( $raw_terms, $user_id, $level = TBTS_Levels::DEFAULT_BAND, $type = TBTS_Register::DEFAULT_TYPE, $class_id = 0 ) {
		$user_id = (int) $user_id;
		$level   = TBTS_Levels::sanitize( $level );
		$type    = TBTS_Register::sanitize( $type );

		if ( ! TBTS_Capabilities::user_can_manage( $user_id ) ) {
			return new WP_Error(
				'tbts_forbidden',
				__( 'You don\'t have permission to create decks.', 'tbt-swipe' ),
				array( 'status' => 403 )
			);
		}

		$terms = self::parse_terms( $raw_terms );

		if ( empty( $terms ) ) {
			return new WP_Error(
				'tbts_no_terms',
				__( 'Add at least one word.', 'tbt-swipe' ),
				array( 'status' => 400 )
			);
		}

		$max = self::max_cards_per_generation();
		if ( count( $terms ) > $max ) {
			return new WP_Error(
				'tbts_too_many_cards',
				sprintf(
					/* translators: %d: maximum number of terms per generation */
					__( 'Too many words — the maximum is %d.', 'tbt-swipe' ),
					$max
				),
				array(
					'status' => 400,
					'max'    => $max,
				)
			);
		}

		$remaining = self::generations_remaining( $user_id );
		if ( null !== $remaining && $remaining < 1 ) {
			return new WP_Error(
				'tbts_quota_exceeded',
				__( 'You\'ve used today\'s generation limit.', 'tbt-swipe' ),
				array( 'status' => 429 )
			);
		}

		// Resolved here, never taken from the request: a profile arriving in a
		// request body would be unvalidated free text going straight into a
		// prompt with no ownership check behind it. A class this teacher does
		// not own resolves to '' silently rather than erroring — refusing it
		// out loud would confirm a guessed class id to whoever guessed it.
		$profile  = '';
		$class_id = (int) $class_id;
		if ( $class_id > 0 && TBTS_Classes::user_owns_class( $user_id, $class_id ) ) {
			$profile = TBTS_Levels::profile_for_class( $class_id );
		}

		$cards = TBTS_API::generate( $terms, $level, $type, $profile );

		if ( is_wp_error( $cards ) ) {
			// Quota is untouched: nothing usable came back. The many ways the
			// API can fail collapse to one code for the client, with the
			// original code and message kept for the admin screen and logs.
			return new WP_Error(
				'tbts_api_error',
				$cards->get_error_message(),
				array(
					'status' => 502,
					'source' => $cards->get_error_code(),
				)
			);
		}

		self::increment_count( $user_id );

		// The picker opens on this next time, when no class suggests one.
		// The type of English has no such memory on purpose: it always opens
		// on Mix, so there is nothing to remember.
		TBTS_Levels::remember( $user_id, $level );

		return $cards;
	}

	/** Validate teacher input before spending a generation. No class records are sent. */
	public static function generate_categories( array $input, $user_id ) {
		if ( ! TBTS_Capabilities::user_can_manage( $user_id ) ) {
			return new WP_Error( 'tbts_forbidden', 'You cannot generate decks.', array( 'status' => 403 ) );
		}
		$invalid = new WP_Error( 'tbts_invalid_categories', 'Check the topic, category names and card count.', array( 'status' => 400 ) );
		$mode = $input['task'] ?? '';
		if ( ! in_array( $mode, array( 'topic', 'fill', 'sort' ), true ) ) {
			return $invalid;
		}
		foreach ( array( 'topic', 'labels', 'items', 'level', 'english_type' ) as $field ) {
			if ( isset( $input[ $field ] ) && ! is_string( $input[ $field ] ) ) {
				return $invalid;
			}
		}
		$topic = sanitize_textarea_field( $input['topic'] ?? '' );
		$labels = 'topic' === $mode ? array() : self::parse_terms( $input['labels'] ?? '' );
		$items = 'sort' === $mode ? self::parse_terms( $input['items'] ?? '' ) : array();
		$n = $labels ? count( $labels ) : ( $input['groups'] ?? 0 );
		$count = 'sort' === $mode ? count( $items ) : ( $input['count'] ?? 0 );
		if ( ! is_int( $n ) || $n < 3 || $n > 8 || ! is_int( $count ) || $count < 1 ||
			( 'topic' === $mode && '' === $topic ) || ( 'fill' === $mode && ! $labels ) ||
			( 'sort' !== $mode && $count < $n ) || ( ! $labels && $count < $n ) ||
			strlen( $topic ) > 4000 || $count > self::max_cards_per_generation() ) {
			return $invalid;
		}
		foreach ( array( 60 => $labels, 190 => $items ) as $length => $values ) {
			$seen = array();
			foreach ( $values as $value ) {
				$key = strtolower( $value );
				if ( isset( $seen[ $key ] ) || sanitize_text_field( $value ) !== $value ||
					preg_match( '/^.{1,' . $length . '}$/uD', $value ) !== 1 || ( 60 === $length && strlen( $value ) > 190 ) ) {
					return new WP_Error( 'tbts_invalid_input', 'Use distinct plain-text lines. Labels can have 60 characters and items 190.', array( 'status' => 400 ) );
				}
				$seen[ $key ] = true;
			}
		}
		$remaining = self::generations_remaining( $user_id );
		if ( null !== $remaining && $remaining < 1 ) {
			return new WP_Error( 'tbts_quota_exceeded', 'Daily generation limit reached.', array( 'status' => 429 ) );
		}
		$level = TBTS_Levels::sanitize( $input['level'] ?? '' );
		$spec = array(
			'task' => $mode, 'topic' => $topic, 'labels' => $labels, 'items' => $items,
			'groups' => $n, 'count' => $count, 'CEFR' => $level,
			'english_type' => TBTS_Register::sanitize( $input['english_type'] ?? '' ),
		);
		$cards = TBTS_API::category_cards( $spec );
		if ( is_wp_error( $cards ) ) {
			return $cards;
		}
		self::increment_count( $user_id );
		TBTS_Levels::remember( $user_id, $level );
		return $cards;
	}
}
