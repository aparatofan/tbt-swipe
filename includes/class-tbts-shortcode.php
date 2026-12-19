<?php
/**
 * [tbt_swipe] shortcode. Assets enqueue only when the shortcode is present.
 */

defined( 'ABSPATH' ) || exit;

class TBTS_Shortcode {

	private static $deck_done     = false;
	private static $frontend_done = false;

	public function __construct() {
		add_shortcode( 'tbt_swipe', array( $this, 'render' ) );
		// Detect the shortcode early so we can enqueue only when needed.
		add_action( 'wp_enqueue_scripts', array( $this, 'maybe_enqueue' ) );
		// Late enough to be on a real page load, early enough to send headers.
		add_action( 'template_redirect', array( $this, 'maybe_nocache' ) );
	}

	/**
	 * Is this request the deck player page?
	 *
	 * One definition, used by both the enqueue and the no-cache pass: a
	 * second, differently worded detection is how the two drift apart.
	 *
	 * @return bool
	 */
	private function is_deck_page() {
		if ( ! is_singular() ) {
			return false;
		}
		$post = get_post();
		if ( ! $post ) {
			return false;
		}
		return has_shortcode( $post->post_content, 'tbt_swipe' );
	}

	/**
	 * Keep the deck page out of every cache between the server and the phone.
	 *
	 * The assets are versioned, so a stale browser cannot serve stale JS — but
	 * it can serve a stale *page*, whose HTML still points at the old ?ver=,
	 * and a student has no way to know or to fix that. "Clear your cache" is
	 * not an instruction a fourteen-year-old can act on mid-lesson.
	 *
	 * Only pages carrying the shortcode are affected; the rest of the site
	 * keeps whatever caching it has.
	 */
	public function maybe_nocache() {
		if ( headers_sent() || ! $this->is_deck_page() ) {
			return;
		}
		nocache_headers();
		// LiteSpeed's page cache decides for itself and ignores Cache-Control
		// on a page it has already claimed; this is its documented opt-out,
		// and the same one TBTS_Rest uses on the deck endpoint.
		header( 'X-LiteSpeed-Cache-Control: no-cache' );
	}

	/**
	 * The player and the management UI are separate surfaces: deck.css and
	 * deck.js load only where [tbt_swipe] itself is, never on a page that
	 * merely holds the two management shortcodes.
	 */
	public function maybe_enqueue() {
		if ( $this->is_deck_page() ) {
			$this->enqueue();
		}

		if ( ! is_singular() ) {
			return;
		}
		$post = get_post();
		if ( ! $post ) {
			return;
		}

		$has_generator = has_shortcode( $post->post_content, TBTS_Frontend::GENERATOR_SHORTCODE );
		$has_sets      = has_shortcode( $post->post_content, TBTS_Frontend::SETS_SHORTCODE );

		// Nothing to enqueue for a visitor who cannot see either shortcode.
		if ( ( $has_generator || $has_sets ) && TBTS_Capabilities::user_can_manage() ) {
			self::enqueue_frontend( TBTS_Generator::max_cards_per_generation() );
		}
	}

	/**
	 * Assets for the frontend management page.
	 *
	 * Public and idempotent because the shortcodes also call it: a cached page
	 * can render them after wp_enqueue_scripts has already run.
	 *
	 * @param int $max_terms Configured per-generation cap, for the client-side
	 *                       pre-check (UX only — the server re-checks).
	 */
	public static function enqueue_frontend( $max_terms ) {
		if ( self::$frontend_done ) {
			return;
		}
		self::$frontend_done = true;

		// Tokens first, and declared as a dependency rather than merely queued
		// earlier, so the variables exist whatever order WordPress prints in.
		// Swipe's token file is not interchangeable with the Hub's. Besides a
		// spacing/radius/font vocabulary the Hub file does not define, it
		// carries the self-hosted @font-face rules, the .tbt reset and the
		// [hidden] guard that keeps closed panels closed under Divi. Own the
		// handle outright so no other plugin can substitute a file that
		// frontend.css was never written against.
		wp_enqueue_style( 'tbts-tokens', TBTS_URL . 'assets/css/tbt-tokens.css', array(), TBTS_VERSION );
		wp_enqueue_style( 'tbts-frontend', TBTS_URL . 'assets/css/frontend.css', array( 'tbts-tokens' ), TBTS_VERSION );
		wp_enqueue_script( 'tbts-qrcode', TBTS_URL . 'assets/js/lib/qrcode.min.js', array(), TBTS_VERSION, true );
		wp_enqueue_script( 'tbts-frontend', TBTS_URL . 'assets/js/frontend.js', array( 'tbts-qrcode' ), TBTS_VERSION, true );

		wp_localize_script(
			'tbts-frontend',
			'tbtsFe',
			array(
				'restBase' => esc_url_raw( rest_url( TBTS_Manage_Rest::NS . '/manage/' ) ),
				'nonce'    => wp_create_nonce( 'wp_rest' ),
				'maxTerms' => (int) $max_terms,
				// Administrators see why a generation failed (timeout, model,
				// key) after the friendly message. Teachers see the message only.
				'showErrorDetail' => current_user_can( 'manage_options' ),
				'i18n'     => array(
					'cardOne'       => __( 'card', 'tbt-swipe' ),
					'cardMany'      => __( 'cards', 'tbt-swipe' ),
					// The library filter's dynamic strings — the counts and
					// labels it rewrites as the teacher types. Its static
					// strings are rendered in PHP with the rest of the markup.
					'deckOne'       => __( 'deck', 'tbt-swipe' ),
					'deckMany'      => __( 'decks', 'tbt-swipe' ),
					/* translators: 1: decks shown, 2: decks in the group, 3: "deck" or "decks" */
					'filterOf'      => __( '%1$d of %2$d %3$s', 'tbt-swipe' ),
					/* translators: 1: decks shown, 2: total decks, 3: "deck" or "decks" */
					'filterShowing' => __( 'Showing %1$d of %2$d %3$s', 'tbt-swipe' ),
					// The unfiltered group count. It has to read the same as
					// deck_count_label(), which renders the count in PHP.
					/* translators: 1: number of decks, 2: "deck" or "decks" */
					'filterAll'     => __( '%1$d %2$s', 'tbt-swipe' ),
					/* translators: 1: class or group name, 2: number of decks */
					'optionLabel'   => __( '%1$s (%2$d)', 'tbt-swipe' ),
					'tooMany'       => sprintf(
						/* translators: %d: maximum number of terms per generation */
						__( 'Too many words — the maximum is %d.', 'tbt-swipe' ),
						(int) $max_terms
					),
					'noTerms'       => __( 'Add at least one word.', 'tbt-swipe' ),
					'needTitle'     => __( 'Give the deck a title.', 'tbt-swipe' ),
					'generating'    => __( 'Generating cards — this can take up to a minute.', 'tbt-swipe' ),
					'saving'        => __( 'Saving…', 'tbt-swipe' ),
					'saveChanges'   => __( 'Save changes', 'tbt-swipe' ),
					// Stage 3, "Approve and share" (docs/APPROVE-AND-SHARE-STANDARD.md).
					'approvePublish' => __( 'Approve and publish', 'tbt-swipe' ),
					'stateNew'       => __( 'Not saved yet.', 'tbt-swipe' ),
					'stateDraft'     => __( 'Draft — students cannot open it yet.', 'tbt-swipe' ),
					'statePublished' => __( 'Published — students with the link can practise.', 'tbt-swipe' ),
					'savedDraft'     => __( 'Draft saved.', 'tbt-swipe' ),
					'savedPublished' => __( 'Published. Share the link or the QR code with your students.', 'tbt-swipe' ),
					'savedLive'      => __( 'Saved. Students see the changes straight away.', 'tbt-swipe' ),
					'confirmUnpublish' => __( 'Move this deck back to drafts? Students will no longer be able to open it.', 'tbt-swipe' ),
					'noCards'       => __( 'Nothing to save yet — generate cards first.', 'tbt-swipe' ),
					'copied'        => __( 'Copied!', 'tbt-swipe' ),
					'confirmDelete' => __( 'Delete this deck and all of its cards? This cannot be undone.', 'tbt-swipe' ),
					'creating'      => __( 'Creating…', 'tbt-swipe' ),
					'createFailed'  => __( 'Couldn\'t create the deck. Try again.', 'tbt-swipe' ),
					// A draft usually holds no cards, so confirmDelete would
					// overstate what discarding one costs.
					'confirmDiscard' => __( 'Discard this draft? This cannot be undone.', 'tbt-swipe' ),
					'quota'         => __( 'You\'ve used today\'s generation limit.', 'tbt-swipe' ),
					'apiError'      => __( 'Couldn\'t generate the cards. Try again.', 'tbt-swipe' ),
					'staleNonce'    => __( 'Your session has expired. Refresh the page.', 'tbt-swipe' ),
					'networkError'  => __( 'Something went wrong. Check your connection and try again.', 'tbt-swipe' ),
					'noDeckPage'    => __( 'Deck saved, but an administrator has not chosen the deck page yet, so the link is not ready.', 'tbt-swipe' ),
					'classNoLessons' => __( 'That class has no lessons yet. Add one in Notes, or save the deck with no class.', 'tbt-swipe' ),
					'noLessonsSuffix' => __( '(no lessons)', 'tbt-swipe' ),
					// The two chips the deck list can gain when a deck is
					// edited. Same wording as TBTS_Frontend renders them with.
					'openDeck'      => __( 'OPEN DECK', 'tbt-swipe' ),
					'unattached'    => __( 'Unattached', 'tbt-swipe' ),
					'removeRow'     => __( 'Remove row', 'tbt-swipe' ),
					'stackEmpty'    => __( 'Your first card lands here', 'tbt-swipe' ),
					// The button's own label while the pre-flight spelling
					// check runs. The panel's wording is rendered with the rest
					// of the markup, so it needs nothing here; and a clean list
					// is announced nowhere at all, by design.
					'checking'      => __( 'Checking…', 'tbt-swipe' ),
				),
			)
		);
	}

	/*
	 * TBT Hub's animated tree for the Categories header, through Hub's public
	 * [tbt_tree] shortcode. Categories renders in a shadow root that the
	 * page's copy of Hub's stylesheet cannot reach, so the stylesheet URL goes
	 * along with the markup. Hub is optional: without it this is empty and the
	 * game shows its static tree.
	 */
	private static function hub_tree() {
		if ( ! shortcode_exists( 'tbt_tree' ) ) return array();
		$styles = wp_styles();
		if ( empty( $styles->registered['tbt-tree'] ) || ! $styles->registered['tbt-tree']->src ) return array();
		$style  = $styles->registered['tbt-tree'];
		$markup = do_shortcode( '[tbt_tree animate="yes"]' );
		if ( '' === $markup ) return array();
		$css = $style->ver ? add_query_arg( 'ver', $style->ver, $style->src ) : $style->src;
		return array(
			'markup' => $markup,
			'css'    => esc_url_raw( $css ),
		);
	}

	private static function student_url( $tag ) {
		global $wpdb;
		$url = apply_filters( 'tbts_' . $tag . '_url', '' );
		if ( $url ) return esc_url_raw( $url );
		if ( ! shortcode_exists( $tag ) ) return '';
		$ids = $wpdb->get_col( $wpdb->prepare(
			"SELECT ID FROM {$wpdb->posts} WHERE post_type = 'page' AND post_status = 'publish' AND post_password = '' AND post_content LIKE %s ORDER BY ID",
			'%' . $wpdb->esc_like( '[' . $tag ) . '%'
		) );
		foreach ( $ids as $id ) {
			if ( has_shortcode( get_post_field( 'post_content', $id ), $tag ) ) return esc_url_raw( get_permalink( $id ) );
		}
		return '';
	}

	private function enqueue() {
		if ( self::$deck_done ) {
			return;
		}
		self::$deck_done = true;

		wp_enqueue_style( 'tbts-deck', TBTS_URL . 'assets/css/deck.css', array(), TBTS_VERSION );
		wp_enqueue_script( 'tbts-deck', TBTS_URL . 'assets/js/deck.js', array(), TBTS_VERSION, true );

		/**
		 * Filter the strings the deck player renders.
		 *
		 * The player is a closed surface — a student never sees wp-admin — so
		 * every word it shows is exposed here for a site to reword.
		 *
		 * The placeholders in 'knewLine', 'allLine' and 'toWorkOn' are
		 * positional so a translation can reorder them: %1$d / %2$d are
		 * counts, %s is the already-inflected 'wordOne' or 'wordMany'.
		 *
		 * 'praise' is an array of interchangeable celebration phrases, one of
		 * which is chosen at random per screen. They carry no terminal
		 * punctuation: 'praiseName' adds it, taking %1$s the phrase and %2$s
		 * the learner's first name, and 'praiseNoName' does the same for an
		 * account with no name to greet. Rewording 'praise' is safe at any
		 * length; the two templates are what decide how a phrase is finished.
		 *
		 * @param array $strings Key => string, as passed to the player.
		 */
		$i18n = apply_filters(
			'tbt_swipe_deck_i18n',
			array(
				'noSet'      => __( 'No deck selected. Please scan the QR code from your teacher.', 'tbt-swipe' ),
				'notFound'   => __( 'This deck is not available. Please check with your teacher.', 'tbt-swipe' ),
				'loadError'  => __( 'Could not load the deck. Please try again.', 'tbt-swipe' ),
				'empty'      => __( 'This deck has no cards yet.', 'tbt-swipe' ),
				'loading'    => __( 'Loading…', 'tbt-swipe' ),
				'knowIt'     => __( 'Know it', 'tbt-swipe' ),
				'notYet'     => __( 'Not yet', 'tbt-swipe' ),
				'tapToFlip'  => __( 'Tap to flip', 'tbt-swipe' ),
				// The desktop wording of the same hint: there Space flips too,
				// and the key is invisible unless the card names it.
				'clickToFlip' => __( 'Click or press Space to flip', 'tbt-swipe' ),
				// The tags on the card faces: the face with the term, and the
				// face with the translation.
				'faceWord'    => __( 'Word', 'tbt-swipe' ),
				'faceMeaning' => __( 'Meaning', 'tbt-swipe' ),
				'stillLearn' => __( 'Words to work on', 'tbt-swipe' ),
				'goAgain'    => __( 'Go again', 'tbt-swipe' ),
				'allKnown'   => __( 'All done — you knew every card!', 'tbt-swipe' ),
				'restart'    => __( 'Start over', 'tbt-swipe' ),
				// The end-of-round beat.
				'wellDone'   => __( 'Well done!', 'tbt-swipe' ),
				/* translators: 1: cards known, 2: cards in the deck, 3: the word "word" or "words" */
				'knewLine'   => __( 'You knew %1$d of %2$d %3$s.', 'tbt-swipe' ),
				/* translators: 1: number of cards still to learn, 2: the word "word" or "words" */
				'toWorkOn'   => __( '%1$d %2$s to work on', 'tbt-swipe' ),
				// The celebration, shown when every card in the deck is known.
				// Ten phrases, rotated so a learner who clears several decks
				// in a lesson is not congratulated in the same words each
				// time. Stored without terminal punctuation — the two
				// templates below add it.
				'praise'     => array(
					__( 'Well done', 'tbt-swipe' ),
					__( 'Nice work', 'tbt-swipe' ),
					__( 'You rock', 'tbt-swipe' ),
					__( 'Way to go', 'tbt-swipe' ),
					__( 'Brilliant', 'tbt-swipe' ),
					__( 'Keep it up', 'tbt-swipe' ),
					__( 'Outstanding', 'tbt-swipe' ),
					__( 'Superb', 'tbt-swipe' ),
					__( 'That\'s the way', 'tbt-swipe' ),
					__( 'You did it', 'tbt-swipe' ),
				),
				/* translators: 1: a praise phrase, 2: the learner's first name */
				'praiseName' => __( '%1$s, %2$s!', 'tbt-swipe' ),
				/* translators: %1$s: a praise phrase */
				'praiseNoName' => __( '%1$s!', 'tbt-swipe' ),
				/* translators: 1: cards in the deck, 2: the word "word" or "words" */
				'allLine'    => __( 'You have just learnt %1$d new %2$s!', 'tbt-swipe' ),
				// The factual stamp under the line, matching 'toWorkOn' on the
				// sibling screen. The heading does the praising now, and
				// praising twice on one screen is weaker than praising once.
				'allSub'     => __( 'Deck complete', 'tbt-swipe' ),
				'wordOne'    => __( 'word', 'tbt-swipe' ),
				'wordMany'   => __( 'words', 'tbt-swipe' ),
			)
		);

		// The learner is always signed in, so the celebration can greet them
		// by name: their first name, their display name if the account has
		// no first name, and an empty string if it has neither — the player
		// keeps a greeting that needs no name.
		$user = wp_get_current_user();
		$name = $user ? trim( $user->first_name ) : '';
		if ( '' === $name && $user ) {
			$name = trim( $user->display_name );
		}

		/*
		 * The live-progress routes belong to TBT Notes, which is an optional
		 * integration: checked by class, not by plugin file, the same way
		 * TBTS_Classes checks it. With Notes inactive these keys are absent
		 * and the player reports nothing, which is the deck's behaviour up to
		 * and including 1.10.0.
		 *
		 * This is the first REST nonce the deck player has ever carried. It is
		 * scoped to the student's own completion — the routes take the user
		 * from the session and resolve their class server-side — so the token
		 * on a learner's page cannot be turned into a write about anyone else.
		 */
		$activity = array();
		if ( is_user_logged_in() && class_exists( 'TBT_Notes_Activity_REST' ) && defined( 'TBT_NOTES_REST_NAMESPACE' ) ) {
			$activity = array(
				'activityBase'  => esc_url_raw( rest_url( TBT_NOTES_REST_NAMESPACE . '/activity' ) ),
				'activityNonce' => wp_create_nonce( 'wp_rest' ),
			);
		}

		/*
		 * The owner-only preview route, for a deck link opened with
		 * &preview=1. A standard wp_rest nonce for whoever is signed in; it
		 * grants nothing by itself — the route checks capability and
		 * ownership. Without &preview=1, deck.js never uses either key.
		 */
		$preview = array();
		if ( is_user_logged_in() ) {
			$preview = array(
				'myResults'    => self::student_url( 'tbt_my_results' ),
				'myPoints'     => self::student_url( 'tbt_my_points' ),
				'previewBase'  => esc_url_raw( rest_url( TBTS_Manage_Rest::NS . '/manage/preview/' ) ),
				'previewNonce' => wp_create_nonce( 'wp_rest' ),
			);
		}

		wp_localize_script(
			'tbts-deck',
			'tbtsDeck',
			$activity + $preview + array(
				'attemptBase' => esc_url_raw( rest_url( TBTS_Rest::NS . '/attempts/' ) ),
				'attemptNonce' => is_user_logged_in() ? wp_create_nonce( 'wp_rest' ) : '',
				'summaryUrl' => esc_url_raw( TBTS_URL . 'assets/js/results.js?ver=' . TBTS_VERSION ),
				'categoriesUrl' => esc_url_raw( TBTS_URL . 'assets/js/categories.js?ver=' . TBTS_VERSION ),
				'restBase' => esc_url_raw( rest_url( TBTS_Rest::NS . '/set/' ) ),
				'learnerName' => $name,
				'logo'     => esc_url_raw( TBTS_URL . 'assets/img/tbt-logo.png' ),
				'tree'     => self::hub_tree(),
				// Baked into the page HTML, so on a stale page this is the
				// *old* version — which is what makes the handshake in
				// deck.js's load() work.
				'version'  => TBTS_VERSION,
				'i18n'     => $i18n,
			)
		);
	}

	public function render( $atts ) {
		// If a cache served the page before maybe_enqueue ran, make sure assets load.
		$this->enqueue();

		return '<div class="tbts-deck" id="tbts-deck-root">'
			. '<div class="tbts-deck-loading">' . esc_html__( 'Loading…', 'tbt-swipe' ) . '</div>'
			. '</div>';
	}
}
