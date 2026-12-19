/* TBT Swipe — frontend deck (design v1.1).
   Vanilla JS, Pointer Events, no dependencies.
   Stateless: everything lives in memory; refreshing restarts the deck.

   Gesture axis is vertical: swipe up = "I know it", swipe down = "Not yet".
   The card translates on Y and recedes with a subtle scale; there is no
   card tint — the zone labels give all the feedback. */
( function () {
	'use strict';

	var cfg = window.tbtsDeck || {};
	var i18n = cfg.i18n || {};
	var reducedMotion = window.matchMedia && window.matchMedia( '(prefers-reduced-motion: reduce)' ).matches;

	var THRESHOLD_RATIO = 0.25;   // fraction of card height to commit a swipe
	var FLICK_VELOCITY = 0.5;     // px/ms — a fast flick commits below threshold
	var SCALE_MIN = 0.94;         // card scale at threshold (recedes)

	/* Desktop: the card becomes a fixed 720x405 (16:9) landscape card on a
	   table, with a stack of backs beneath it — the same card as TBT
	   Flashcards 2.3.0 (Card style contract v1). Deliberately width-only — a Surface or an
	   iPad in landscape should get the table, so no `pointer: fine`. These two
	   constants must match the width/height in the min-width:900px block. */
	var DESKTOP_MQ = window.matchMedia ? window.matchMedia( '( min-width: 900px )' ) : null;
	var CARD_W = 720;
	var CARD_H = 405;
	/* The tile type unit, in table pixels: what one em on a tile face is
	   worth once the scale() has been cancelled out. */
	var TILE_UNIT_BIG   = 16;
	var TILE_UNIT_SMALL = 13.5;
	var TILE_UNIT_FLOOR = 0.7;    // the fit pass will not go below this share
	var STACK_MAX = 4;            // card backs drawn under the live card
	var ZONE_ARM = 40;            // px of drag before a desktop zone lights up
	var HEAP_SHOW = 130;          // px of a heaped card left showing above the edge
	var FIT_STEP = 0.05;          // long-text fit: --fit steps down by this...
	var FIT_MIN = 0.7;            // ...and never below this share
	var FIT_DEBOUNCE = 100;       // ms of quiet after a resize before refitting

	var root, stage, progressEl, stackEl;
	var zones = null;    // { up: {el,label,arrow}, down: {el,label,arrow} }
	var fullDeck = [];   // original loaded cards
	var queue = [];      // cards still to review this round
	var unknown = [];    // cards swiped down (not yet) this round
	var seenCount = 0;   // cards shown this round (for progress)
	var roundTotal = 0;
	var current = null;  // active card DOM state
	var heap = [];       // desktop only: { el, idx, card } left on the table
	var heapZ = 0;       // later cards lie on top of earlier ones
	var frontFace = 'term'; // which face the deck leads with: 'term' or 'translation'

	/* Reporting state. deckTitle and deckStartedAt are captured once, when the
	   deck loads, because both have to survive every round the learner plays.
	   completionSent is the once-per-page-load guard. */
	var deckTitle = '';
	var deckStartedAt = 0;
	var completionSent = false;
	var presenceTimer = null;
	var fitTimer = null;
	var PRESENCE_EVERY = 20000;   // ms between heartbeats while a deck is open

	document.addEventListener( 'DOMContentLoaded', init );

	function init() {
		root = document.getElementById( 'tbts-deck-root' );
		if ( ! root ) {
			return;
		}

		// The deck is a fixed full-viewport overlay; lock the page behind it
		// so nothing scrolls under it (iOS keeps scrolling the body otherwise).
		document.body.classList.add( 'tbts-deck-open' );

		// One document-level key handler for the whole session; it consults
		// `current`, so it is inert on the loading and summary screens.
		document.addEventListener( 'keydown', onKeydown );
		window.addEventListener( 'resize', onResize );
		window.addEventListener( 'resize', scheduleFit );
		// Roboto Slab arrives with font-display: swap, so a card measured on
		// the fallback face is refitted once the real one is in.
		if ( document.fonts && document.fonts.ready ) {
			document.fonts.ready.then( fitFaces );
		}

		var slug = getSlug();
		if ( ! slug ) {
			renderMessage( i18n.noSet );
			return;
		}
		load( slug, isPreview() );
	}

	/* A teacher's "Preview as a student" link: the deck link plus
	   &preview=1. Only then does the player ask the owner-only route, which
	   also serves drafts. A plain deck link behaves exactly as before. */
	function isPreview() {
		try {
			return '1' === new URLSearchParams( window.location.search ).get( 'preview' );
		} catch ( e ) {
			return false;
		}
	}

	function getSlug() {
		try {
			var params = new URLSearchParams( window.location.search );
			// 'deck' is our slug param. 's' is reserved by WordPress for
			// site search, so we must not use it. Accept 's' only as a
			// fallback for any old QR codes still in circulation.
			var slug = params.get( 'deck' ) || params.get( 's' );
			if ( slug && /^[A-Za-z0-9]{12}$/.test( slug ) ) {
				return slug;
			}
		} catch ( e ) {}
		return null;
	}

	var recordReview = null;

	function attemptRequest( action, body ) {
		var headers = { 'Content-Type': 'application/json' };
		if ( cfg.attemptNonce ) headers['X-WP-Nonce'] = cfg.attemptNonce;
		var controller = new AbortController();
		var timeout = setTimeout( function () { controller.abort(); }, 15000 );
		return fetch( cfg.attemptBase + action, {
			method: 'POST', credentials: 'same-origin', cache: 'no-store',
			headers: headers, body: JSON.stringify( body ), signal: controller.signal
		} ).finally( function () { clearTimeout( timeout ); } );
	}

	// Freeze the current choice on network failure. A retry sends the identical
	// sequence and answer, including when only the original response was lost.
	function recorder( data, slug ) {
		var sequence = 0;
		return function ( index, choice ) {
			var body = data.attempt
				? { attempt: data.attempt, sequence: sequence + 1, index: index, choice: choice }
				: { slug: slug, revision: data.revision, index: index, choice: choice };
			function send() {
				return attemptRequest( data.attempt ? 'answer' : 'practice', body )
					.then( function ( r ) {
						if ( ! r.ok ) throw { status: r.status };
						return r.json();
					} ).then( function ( receipt ) {
						sequence++;
						return receipt;
					} ).catch( function ( error ) {
						return new Promise( function ( resolve ) {
							var panel = document.createElement( 'div' );
							panel.style.cssText = 'position:fixed;inset:0;z-index:100001;background:#fff;display:grid;place-content:center;text-align:center;padding:24px;color:#183866';
							panel.setAttribute( 'role', 'alert' );
							var stale = [400,401,403,404,409].includes( error.status );
							panel.textContent = stale ? 'This session is no longer available.' : 'Connection interrupted. Your answer is waiting.';
							var retry = document.createElement( 'button' );
							retry.textContent = stale ? 'Reload deck' : 'Retry answer';
							retry.onclick = function () {
								panel.remove();
								if ( stale ) window.location.reload();
								else resolve( send() );
							};
							panel.appendChild( retry );
							root.appendChild( panel );
							retry.focus();
						} );
					} );
			}
			return send();
		};
	}

	function load( slug, preview ) {
		var request;

		if ( preview ) {
			// A preview is the teacher looking, not a student studying, so
			// nothing is reported to the progress panel.
			cfg.activityBase = '';

			// Signed out, not the owner, no such deck: all of it reads as
			// "not found". A preview never falls back to the public data.
			if ( ! cfg.previewBase || ! cfg.previewNonce ) {
				renderMessage( i18n.notFound );
				return;
			}
			request = fetch( cfg.previewBase + encodeURIComponent( slug ), {
				headers: { 'Accept': 'application/json', 'X-WP-Nonce': cfg.previewNonce },
				credentials: 'same-origin',
				cache: 'no-store'
			} );
		} else if ( cfg.attemptNonce ) {
			request = attemptRequest( 'start', { slug: slug } );
		} else {
			request = fetch( cfg.restBase + encodeURIComponent( slug ), {
				headers: { 'Accept': 'application/json' },
				cache: 'no-store'
			} );
		}

		request
			.then( function ( r ) {
				if ( r.status === 404 || ( preview && ! r.ok ) ) {
					throw { notFound: true };
				}
				if ( ! r.ok ) {
					throw { load: true };
				}
				return r.json();
			} )
			.then( function ( data ) {
				if ( ! data || ! data.cards || ! data.cards.length ) {
					renderMessage( i18n.empty );
					return;
				}
				// This response came back with cache: 'no-store', so it knows
				// the server's true version. If the page around it does not,
				// the page is stale and there is nothing on it that can say so.
				if ( reloadIfStale( data.plugin_version ) ) {
					return;
				}
				if ( ! preview && cfg.attemptNonce && ! data.attempt ) throw { load: true };
				if ( data.play_mode === 'categories' ) {
					return import( cfg.categoriesUrl ).then( function ( player ) {
						return player.mount( root, data, preview ? null : recorder( data, slug ) );
					} );
				}
				// A deck the server saved before this option existed answers
				// 'term', which is how it has always played.
				frontFace = 'translation' === data.front_face ? 'translation' : 'term';
				fullDeck = data.cards.slice();
				recordReview = data.attempt ? recorder( data, slug ) : null;

				// The clock starts when the deck is about to show its first
				// card, not when the page loaded: a slow fetch is not study
				// time. It runs across every round, so a learner who goes
				// again is timed for the whole sitting rather than the last
				// pass through what they did not know.
				deckTitle = typeof data.title === 'string' ? data.title : '';
				deckStartedAt = Date.now();
				startPresence();

				startRound( fullDeck.slice() );
			} )
			.catch( function ( err ) {
				renderMessage( err && err.notFound ? i18n.notFound : i18n.loadError );
			} );
	}

	/* Refetch the page when the HTML we are running in predates the plugin on
	   the server. Returns true when a navigation has been started, in which
	   case the caller must not carry on.

	   Reloading is always the second choice: a student on a misconfigured
	   host must end up with a working game, never a reload loop. So every
	   uncertainty here — no versions to compare, no sessionStorage to record
	   the attempt with, an unparseable URL — resolves to "play on". */
	function reloadIfStale( serverVersion ) {
		if ( ! serverVersion || ! cfg.version || serverVersion === cfg.version ) {
			return false;
		}

		// Keyed on the server version so a later release gets its own single
		// attempt. Private browsing on iOS throws on both read and write.
		var key = 'tbts-reloaded-' + serverVersion;
		try {
			if ( window.sessionStorage.getItem( key ) ) {
				return false;
			}
			window.sessionStorage.setItem( key, '1' );
		} catch ( e ) {
			// No way to record the attempt means no way to stop a loop.
			return false;
		}

		var url;
		try {
			url = new URL( window.location.href );
		} catch ( e ) {
			return false;
		}
		// A changed URL defeats an HTTP, plugin or CDN cache; a plain reload
		// can be answered from the very entry we are trying to escape. Every
		// existing parameter survives — deck=<slug> above all, or the student
		// lands on an empty player.
		url.searchParams.set( 'tbtsv', serverVersion );
		window.location.replace( url.toString() );
		return true;
	}

	function renderMessage( msg ) {
		root.innerHTML = '';
		var div = document.createElement( 'div' );
		div.className = 'tbts-message';
		div.textContent = msg;
		root.appendChild( div );
	}

	/* ---- Round lifecycle ---- */
	function startRound( cards ) {
		queue = cards.slice();
		unknown = [];
		seenCount = 0;
		roundTotal = queue.length;
		current = null;
		// A heap card from the previous round must never survive into this
		// one; root.innerHTML below drops the elements, this drops the refs.
		heap = [];
		heapZ = 0;

		root.innerHTML = '';
		// A previous deal may have grown the table into a scroll canvas. The
		// stage element is rebuilt below, so its height goes with it, but the
		// state class lives on the root and would strand the new stage out of
		// the flex flow with no height at all.
		root.classList.remove( 'is-scroll' );
		root.scrollTop = 0;

		var up = buildZone( 'up' );
		stage = el( 'div', 'tbts-stage' );
		var down = buildZone( 'down' );

		// The undealt remainder, drawn beneath the live card at every width.
		// Presentational only.
		stackEl = el( 'div', 'tbts-stack' );
		stackEl.setAttribute( 'aria-hidden', 'true' );
		stage.appendChild( stackEl );

		root.appendChild( up.el );
		root.appendChild( stage );
		root.appendChild( down.el );

		zones = { up: up, down: down };

		nextCard();
	}

	function buildZone( dir ) {
		var isUp = dir === 'up';
		var btn = el( 'button', 'tbts-zone ' + ( isUp ? 'tbts-zone-up' : 'tbts-zone-down' ) );
		btn.type = 'button';
		btn.setAttribute( 'aria-label', isUp ? i18n.knowIt : i18n.notYet );

		if ( isUp ) {
			progressEl = el( 'span', 'tbts-progress' );
			btn.appendChild( progressEl );
		}

		var arrow = el( 'span', 'tbts-zone-arrow' );
		arrow.textContent = isUp ? '↑' : '↓';
		var label = el( 'span', 'tbts-zone-label' );
		label.textContent = isUp ? i18n.knowIt : i18n.notYet;

		// Arrow points away from the card on both faces.
		if ( isUp ) {
			btn.appendChild( arrow );
			btn.appendChild( label );
		} else {
			btn.appendChild( label );
			btn.appendChild( arrow );
		}

		btn.addEventListener( 'click', function ( e ) {
			// e.detail is 0 for keyboard activation and >0 for a real pointer
			// click. A mouse user never wanted focus here; a keyboard user
			// needs to keep it.
			if ( e.detail > 0 ) {
				btn.blur();
			}
			commit( dir );
		} );

		return { el: btn, label: label, arrow: arrow };
	}

	function nextCard() {
		if ( ! queue.length ) {
			endRound();
			return;
		}
		var card = queue.shift();
		seenCount++;
		updateProgress();
		renderStack();
		renderCard( card );
	}

	function updateProgress() {
		if ( progressEl ) {
			progressEl.textContent = seenCount + ' / ' + roundTotal;
		}
	}

	/* The stack of backs under the live card: one per undealt card, up to
	   four, so the deck visibly thins as it is played and vanishes on the
	   last card. No pointer events, no content. */
	function renderStack() {
		if ( ! stackEl ) {
			return;
		}
		stackEl.innerHTML = '';
		var n = Math.min( STACK_MAX, queue.length );
		for ( var i = 0; i < n; i++ ) {
			var back = el( 'div', 'tbts-stack-card' );
			var depth = i + 1;
			var rot = ( depth % 2 ? 1 : -1 ) * 0.5 * depth;
			back.style.transform = 'translate(' + ( depth * 2 ) + 'px,' + ( depth * 3 ) + 'px) rotate(' + rot + 'deg)';
			back.style.opacity = ( 1 - depth * 0.08 ).toFixed( 2 );
			// Deeper cards paint behind, so the faded ones never wash over
			// the card immediately under the live one.
			back.style.zIndex = String( STACK_MAX - depth );
			stackEl.appendChild( back );
		}
	}

	/* ---- Card rendering ---- */

	/* One line on a face. The class names what the line holds, never where it
	   sits, so the stylesheet decides how a term reads on the front and how it
	   reads on the back. An empty field simply has no line — the same as
	   before the faces became configurable. */
	function addLine( face, className, text ) {
		if ( ! text ) {
			return;
		}
		var line = el( 'div', className );
		/* A slash-joined pair such as "przewodniczący/przewodnicząca" is a
		   single unbreakable word to the line breaker, so a long one runs
		   past the edge of the face. Marking the slash as a break
		   opportunity lets it wrap there instead of mid-word. */
		String( text ).split( '/' ).forEach( function ( part, i ) {
			if ( i > 0 ) {
				line.appendChild( document.createTextNode( '/' ) );
				line.appendChild( document.createElement( 'wbr' ) );
			}
			line.appendChild( document.createTextNode( part ) );
		} );
		face.appendChild( line );
	}

	/* The WORD / MEANING tag, top-left. Always the first child of a face. */
	function addTag( face, text ) {
		if ( ! text ) {
			return;
		}
		var tag = el( 'span', 'tbts-face-tag' );
		tag.textContent = text;
		face.appendChild( tag );
	}

	/* The thin rule between the answer and the example: only when there is
	   an example to separate. */
	function addRule( face, example ) {
		if ( example ) {
			face.appendChild( el( 'div', 'tbts-rule' ) );
		}
	}

	function renderCard( card ) {
		var cardEl = el( 'div', 'tbts-card' );
		var inner = el( 'div', 'tbts-card-inner' );

		var front = el( 'div', 'tbts-face tbts-face-front' );
		var back = el( 'div', 'tbts-face tbts-face-back' );

		/* The tag names what a face holds, so it swaps with frontFace: the
		   face with the term says WORD, the face with the translation says
		   MEANING. */
		var termFirst = 'translation' !== frontFace;
		addTag( front, termFirst ? i18n.faceWord : i18n.faceMeaning );
		addTag( back, termFirst ? i18n.faceMeaning : i18n.faceWord );

		/* Pronunciation and the example sentence both travel with the term:
		   each of them names the term outright, so on the opposite face they
		   would hand over the answer before the card is flipped. That is why
		   translation-first decks keep all three on the back. */
		if ( 'translation' === frontFace ) {
			addLine( front, 'tbts-translation', card.translation );
			addLine( back, 'tbts-term', card.term );
			addLine( back, 'tbts-ipa', card.ipa );
			addRule( back, card.example );
			addLine( back, 'tbts-example', card.example );
		} else {
			addLine( front, 'tbts-term', card.term );
			addLine( front, 'tbts-ipa', card.ipa );
			addLine( back, 'tbts-translation', card.translation );
			addRule( back, card.example );
			addLine( back, 'tbts-example', card.example );
		}

		// Written once per card render. A resize across the breakpoint
		// mid-card leaves this hint stale until the next card, which is
		// cheaper than keeping a resize hook alive for the whole deck.
		var hintText = isDesktop() ? i18n.clickToFlip : i18n.tapToFlip;
		[ front, back ].forEach( function ( face ) {
			var hint = el( 'div', 'tbts-flip-hint' );
			hint.textContent = hintText;
			face.appendChild( hint );
		} );

		inner.appendChild( front );
		inner.appendChild( back );
		cardEl.appendChild( inner );

		current = { card: card, el: cardEl, inner: inner, flipped: false, locked: false };

		stage.appendChild( cardEl );
		attachPointer( cardEl );
		fitFaces();
		// Fonts this card is the first to use start loading on that measure;
		// refit once they are in, or the fallback's metrics would stand.
		if ( document.fonts && document.fonts.ready && 'loaded' !== document.fonts.status ) {
			document.fonts.ready.then( fitFaces );
		}
	}

	/* ---- Long-text fit (card style contract v2) ----
	   Every font size on a live face is calc( size * var(--fit, 1) ), so one
	   number shrinks the whole face together. JS only ever sets --fit: from 1
	   down in FIT_STEP steps to FIT_MIN, never above 1, so a short card is
	   never enlarged. Kept apart from fitTileFace(), which works on the
	   tile's em unit instead. */
	function fitFaces() {
		if ( ! current || ! current.el ) {
			return;
		}
		var faces = current.el.querySelectorAll( '.tbts-face-front, .tbts-face-back' );
		for ( var i = 0; i < faces.length; i++ ) {
			fitFace( faces[ i ] );
		}
	}

	function fitFace( face ) {
		var fit = 1;
		face.style.setProperty( '--fit', '1' );
		while ( faceOverflows( face ) && fit > FIT_MIN ) {
			fit = Math.max( FIT_MIN, Math.round( ( fit - FIT_STEP ) * 100 ) / 100 );
			face.style.setProperty( '--fit', String( fit ) );
		}
	}

	/* The face centres its content and clips it, so scrollHeight would miss
	   whatever spills over the top. Measure the content itself instead: the
	   in-flow lines and the gaps between them, against the face's height
	   less the bands the tag (top) and the hint (bottom) occupy. Centred
	   content grows both ways, so the larger band is reserved on both sides. */
	function faceOverflows( face ) {
		var cs = window.getComputedStyle( face );
		var faceH = face.clientHeight;
		if ( ! faceH ) {
			return false;
		}
		var top = parseFloat( cs.paddingTop ) || 0;
		var bottom = parseFloat( cs.paddingBottom ) || 0;
		var gap = parseFloat( cs.rowGap ) || 0;
		var used = 0;
		var lines = 0;

		for ( var i = 0; i < face.children.length; i++ ) {
			var child = face.children[ i ];
			if ( child.classList.contains( 'tbts-face-tag' ) ) {
				top = Math.max( top, child.offsetTop + child.offsetHeight );
			} else if ( child.classList.contains( 'tbts-flip-hint' ) ) {
				bottom = Math.max( bottom, faceH - child.offsetTop );
			} else {
				used += child.offsetHeight;
				lines++;
			}
		}
		if ( lines > 1 ) {
			used += gap * ( lines - 1 );
		}
		return used > faceH - 2 * Math.max( top, bottom );
	}

	function scheduleFit() {
		if ( fitTimer ) {
			window.clearTimeout( fitTimer );
		}
		fitTimer = window.setTimeout( function () {
			fitTimer = null;
			fitFaces();
		}, FIT_DEBOUNCE );
	}

	/* ---- Pointer / drag handling ---- */
	function attachPointer( cardEl ) {
		var startX = 0, startY = 0, startT = 0;
		var dragging = false;
		var moved = false;
		var height = cardEl.offsetHeight || 360;

		cardEl.addEventListener( 'pointerdown', function ( e ) {
			// `current` is null once a card has been committed; a heaped card
			// keeps its listeners, so every guard here has to tolerate that.
			if ( ! current || current.locked ) {
				return;
			}
			dragging = true;
			moved = false;
			height = cardEl.offsetHeight || height;
			startX = e.clientX;
			startY = e.clientY;
			startT = now();
			cardEl.classList.add( 'tbts-dragging' );
			try { cardEl.setPointerCapture( e.pointerId ); } catch ( err ) {}
		} );

		cardEl.addEventListener( 'pointermove', function ( e ) {
			if ( ! dragging || ! current || current.locked ) {
				return;
			}
			var dx = e.clientX - startX;
			var dy = e.clientY - startY;

			if ( ! moved && Math.abs( dy ) < 4 && Math.abs( dx ) < 4 ) {
				return;
			}
			moved = true;
			applyDrag( dx, dy, height );
		} );

		function endDrag( e ) {
			if ( ! dragging ) {
				return;
			}
			dragging = false;
			cardEl.classList.remove( 'tbts-dragging' );
			try { cardEl.releasePointerCapture( e.pointerId ); } catch ( err ) {}

			if ( ! current || current.locked ) {
				return;
			}

			var dy = e.clientY - startY;
			var dt = Math.max( now() - startT, 1 );
			var velocity = dy / dt; // px/ms on Y
			var pastThreshold = Math.abs( dy ) > height * THRESHOLD_RATIO;
			var flick = Math.abs( velocity ) > FLICK_VELOCITY && Math.abs( dy ) > 24;

			if ( ! moved ) {
				// A tap: flip.
				flip();
				return;
			}

			if ( pastThreshold || flick ) {
				commit( dy < 0 ? 'up' : 'down' );
			} else {
				springBack();
			}
		}

		cardEl.addEventListener( 'pointerup', endDrag );
		cardEl.addEventListener( 'pointercancel', endDrag );
	}

	function applyDrag( dx, dy, height ) {
		var progress = Math.min( 1, Math.abs( dy ) / ( height * THRESHOLD_RATIO ) );

		current.el.style.transition = 'none';

		if ( isDesktop() ) {
			// The card sits under the cursor: both axes, unattenuated. It is
			// being placed on a table, not dismissed, so it does not shrink.
			// Rotation follows X, not Y — a card pulled sideways pivots, a
			// card pulled straight down does not spin. That is what sells
			// the weight.
			var rot = Math.max( -15, Math.min( 15, dx * 0.06 ) );
			current.el.style.transform =
				'translate(' + Math.round( dx ) + 'px,' + Math.round( dy ) + 'px) rotate(' + rot.toFixed( 2 ) + 'deg)';
			// Remembered so the card can settle where it was let go.
			current.dragX = dx;
			current.dragRot = rot;
		} else {
			// On a phone the gesture is a flick, not a placement, and the
			// recede reads correctly there. Unchanged.
			var scale = 1 - ( 1 - SCALE_MIN ) * progress;
			current.el.style.transform = 'translateY(' + dy + 'px) scale(' + scale.toFixed( 3 ) + ')';
		}

		if ( dy < 0 ) {
			zoneFeedback( zones.up, zones.down, progress, dy );
		} else if ( dy > 0 ) {
			zoneFeedback( zones.down, zones.up, progress, dy );
		} else {
			resetZones();
		}
	}

	// Light the zone the card is heading toward, dim the opposite one. The
	// zone arms once the drag passes 40px, and the armed zone turns blue (a
	// class). On the table the dim is a class too; on a phone it ramps the
	// opacity with the drag instead.
	function zoneFeedback( active, dim, progress, dy ) {
		var armed = Math.abs( dy ) > ZONE_ARM;
		active.el.classList.toggle( 'is-active', armed );
		if ( isDesktop() ) {
			dim.el.classList.toggle( 'is-dim', armed );
			return;
		}
		var d = ( 1 - 0.6 * progress ).toFixed( 3 );
		active.label.style.opacity = '';
		active.arrow.style.opacity = '';
		dim.el.classList.remove( 'is-active' );
		dim.label.style.opacity = d;
		dim.arrow.style.opacity = d;
	}

	function resetZones() {
		if ( ! zones ) {
			return;
		}
		[ zones.up, zones.down ].forEach( function ( z ) {
			z.label.style.opacity = '';
			z.arrow.style.opacity = '';
			z.el.classList.remove( 'is-active', 'is-dim' );
		} );
	}

	function springBack() {
		current.el.style.transition = 'transform 250ms ease-out';
		// Clears translation and rotation together, so nothing is left leaning.
		current.el.style.transform = '';
		// The card is back on the pile; a later keyboard or zone commit must
		// fall back to a seeded slot, not to where this drag happened to end.
		current.dragX = null;
		current.dragRot = null;
		resetZones();
	}

	function flip() {
		if ( ! current || current.locked ) {
			return;
		}
		current.flipped = ! current.flipped;
		current.el.classList.toggle( 'tbts-flipped', current.flipped );
	}

	/* ---- Commit a decision ---- */
	async function commit( dir ) {
		if ( ! current || current.locked ) {
			return;
		}
		current.locked = true;
		resetZones();

		var card = current.card;
		var cardEl = current.el;
		if ( recordReview ) await recordReview( fullDeck.indexOf( card ), dir );
		// null on the keyboard and zone-button paths, which is the signal to
		// fall back to a seeded slot.
		var dragX = typeof current.dragX === 'number' ? current.dragX : null;
		var dragRot = typeof current.dragRot === 'number' ? current.dragRot : null;

		if ( dir === 'up' ) {
			// Known → flick away along the gesture axis.
			if ( reducedMotion ) {
				fadeOut( cardEl, 150, afterCommit );
			} else {
				flickOut( cardEl, afterCommit );
			}
		} else {
			// Not yet → keep for the next round.
			unknown.push( card );
			if ( isDesktop() ) {
				// On the table the card stays put as a record of the round.
				// The next card arrives at 300ms, before the flop finishes:
				// the learner never waits for an animation.
				toHeap( cardEl, card, dragX, dragRot );
				setTimeout( afterCommit, reducedMotion ? 0 : 300 );
			} else if ( reducedMotion ) {
				fadeOut( cardEl, 150, afterCommit );
			} else {
				slideDown( cardEl, afterCommit );
			}
		}
	}

	function afterCommit() {
		current = null;
		nextCard();
	}

	/* ---- Up: the flick (known) ---- */
	/* A fast, decisive exit: the card accelerates off the top of the screen on a
	   slight arc and is gone in about a fifth of a second. The next card is
	   dealt at 210ms — the learner never waits on the animation. */
	function flickOut( cardEl, done ) {
		var rect = cardEl.getBoundingClientRect();
		// Past the top of the viewport plus a margin, so the card clears any
		// screen height before it is removed.
		var ty = -( rect.bottom + 300 );
		// ±10–18deg, with a matching horizontal drift so the card leaves on a
		// believable arc rather than straight up.
		var rot = ( 10 + Math.random() * 8 ) * ( Math.random() < 0.5 ? -1 : 1 );
		var tx = rot * 4;

		cardEl.style.willChange = 'transform, opacity';
		cardEl.style.transition =
			'transform 200ms cubic-bezier(.4,0,.9,.5), ' +
			// The fade trails the movement instead of pre-empting it.
			'opacity 200ms linear 60ms';
		cardEl.style.transform = 'translate(' + tx.toFixed( 1 ) + 'px,' + ty.toFixed( 1 ) + 'px) rotate(' + rot.toFixed( 1 ) + 'deg)';
		cardEl.style.opacity = '0';

		setTimeout( function () {
			removeEl( cardEl );
			done();
		}, 210 );
	}

	/* ---- Down: the heap (desktop) ----
	   A "not yet" card lands at the bottom edge of the table and stays there
	   for the rest of the round, so the learner can see the pile growing. */
	function toHeap( cardEl, card, releaseX, releaseRot ) {
		var idx = fullDeck.indexOf( card );
		if ( idx < 0 ) {
			idx = heap.length;
		}
		// Resolved once, here, and kept: where a card lands should be a
		// consequence of what the learner did with it, and storing the
		// answer is what keeps a resize from reshuffling the heap.
		var slot = heapSlot( idx, releaseX, releaseRot );

		heapZ++;
		// Cards lie face up on the table, whichever side was showing — but
		// the turn must not animate. .tbts-card-inner carries a 350ms
		// transition, so simply dropping the class would rotate the card from
		// 180 back to 0 during the flight, through the 90 where
		// backface-visibility hides both faces: the card appears to flicker
		// out mid-air and land wrong-side-up. Suppressing the transition for
		// one frame makes it front-side before it launches. This bites hardest
		// from round two on, when every card has been flipped to read it.
		if ( cardEl.classList.contains( 'tbts-flipped' ) ) {
			var inner = cardEl.querySelector( '.tbts-card-inner' );
			if ( inner ) {
				inner.style.transition = 'none';
				cardEl.classList.remove( 'tbts-flipped' );
				void inner.offsetHeight;   // force the reflow before restoring
				inner.style.transition = '';
			} else {
				cardEl.classList.remove( 'tbts-flipped' );
			}
		}
		cardEl.classList.add( 'tbts-heap-card' );
		cardEl.style.zIndex = String( heapZ );
		cardEl.style.opacity = '';
		// Decelerating, so the card settles rather than snaps.
		cardEl.style.transition = reducedMotion ? 'none' : 'transform 420ms cubic-bezier(.25,.9,.3,1)';
		cardEl.style.transform = heapTransform( idx, slot.x, slot.rot );

		heap.push( { el: cardEl, idx: idx, card: card, x: slot.x, rot: slot.rot } );
	}

	/* A cheap seeded hash: deterministic per card, cheap enough to call on
	   every resize. */
	function seeded( i, salt ) {
		var x = Math.sin( ( i + 1 ) * 12.9898 + salt * 78.233 ) * 43758.5453;
		return x - Math.floor( x );   // 0..1
	}

	/* Where the card lands. A drag answers it: the card settles near where it
	   was let go, with a little seeded variation so the pile stays untidy.
	   The keyboard, the zone buttons and onResize() have no release position,
	   and fall back to the seeded scatter. */
	function heapSlot( idx, releaseX, releaseRot ) {
		var stageW = ( stage && stage.offsetWidth ) || window.innerWidth;
		// A card dropped near an edge still has to stay on the table: it
		// never hangs more than ~70px off the side, whatever its width.
		var limit = Math.max( 0, stageW / 2 - CARD_W / 2 + 70 );
		var x = typeof releaseX === 'number' ? releaseX : ( seeded( idx, 1 ) - 0.5 ) * 520;
		return {
			x: Math.max( -limit, Math.min( limit, x ) ),
			rot: typeof releaseRot === 'number'
				? releaseRot + ( seeded( idx, 2 ) - 0.5 ) * 16   // ±8deg
				: ( seeded( idx, 2 ) - 0.5 ) * 38
		};
	}

	function heapTransform( idx, x, rot ) {
		var stageH = ( stage && stage.offsetHeight ) || window.innerHeight;
		// Depth into the edge stays seeded whichever way the card got here.
		var depth = seeded( idx, 3 ) * 26;
		// The card rests centred, so translate from there to a position that
		// leaves ~130px showing above the table edge. Derived from the table
		// height rather than hard-coded, so it survives any viewport.
		var restTop = ( stageH - CARD_H ) / 2;
		var y = ( stageH - HEAP_SHOW + depth ) - restTop;
		return 'translate(' + x.toFixed( 1 ) + 'px,' + y.toFixed( 1 ) + 'px) rotate(' + rot.toFixed( 2 ) + 'deg)';
	}

	// Keep the heap pinned to the bottom edge, without animating while the
	// window is being dragged.
	function onResize() {
		// Once the heap has been dealt into the summary grid it is no longer
		// a heap; re-pinning it to the bottom edge would yank the tiles back.
		if ( heap.length && heap[ 0 ].el.classList.contains( 'tbts-tile' ) ) {
			return;
		}
		for ( var i = 0; i < heap.length; i++ ) {
			// Only the vertical is recomputed: each card keeps the horizontal
			// position and angle it was left at, so nothing twitches sideways
			// while the window is being dragged.
			heap[ i ].el.style.transition = 'none';
			heap[ i ].el.style.transform = heapTransform( heap[ i ].idx, heap[ i ].x, heap[ i ].rot );
		}
	}

	/* ---- Down: plain exit ---- */
	function slideDown( cardEl, done ) {
		var h = stage.offsetHeight || cardEl.offsetHeight || 500;
		cardEl.style.transition = 'transform 300ms ease-in, opacity 300ms ease-in';
		cardEl.style.transform = 'translateY(' + ( h + 120 ) + 'px)';
		cardEl.style.opacity = '0';
		whenDone( cardEl, 320, function () {
			removeEl( cardEl );
			done();
		} );
	}

	function fadeOut( cardEl, dur, done ) {
		cardEl.style.transition = 'opacity ' + dur + 'ms ease';
		cardEl.style.opacity = '0';
		whenDone( cardEl, dur + 40, function () {
			removeEl( cardEl );
			done();
		} );
	}

	/* ---- Keyboard ---- */
	function onKeydown( e ) {
		if ( ! current || current.locked ) {
			return;
		}
		if ( e.key === 'ArrowUp' ) {
			e.preventDefault();
			commit( 'up' );
		} else if ( e.key === 'ArrowDown' ) {
			e.preventDefault();
			commit( 'down' );
		} else if ( e.key === ' ' || e.key === 'Spacebar' ) {
			// Space is the browser's own activator for a focused control, and a
			// keyboard user who has tabbed to a zone button is entitled to it.
			// Only the arrows are unconditional — they have never activated a
			// button, so they need no such deference.
			var active = document.activeElement;
			if ( active && /^(BUTTON|A|INPUT|TEXTAREA|SELECT)$/.test( active.tagName ) ) {
				return;
			}
			// The deck is a fixed overlay, but Space still scrolls in some
			// contexts.
			e.preventDefault();
			flip();
		}
	}

	/* ---- Summary screen ----
	   Scoring is per deck, not per round: the number of cards known is
	   fullDeck.length - unknown.length, so there is no counter to keep in
	   sync. The in-round progress pill stays per round — that one is about
	   position, not achievement. */
	var BEAT_HOLD = 900;   // ms the score holds before anything moves

	function endRound() {
		// On the table the heap is the material for the deal, so the stage
		// survives; everywhere else the round is torn down as before.
		var dealing = isDesktop() && heap.length > 0;

		if ( dealing ) {
			removeEl( zones.up.el );
			removeEl( zones.down.el );
			removeEl( stackEl );
			stackEl = null;
		} else {
			root.innerHTML = '';
			heap = [];
			heapZ = 0;
		}
		zones = null;
		progressEl = null;

		if ( ! unknown.length ) {
			renderAllKnown();
			return;
		}

		var known = fullDeck.length - unknown.length;
		var end = el( 'div', 'tbts-end' + ( dealing ? ' tbts-end-table' : '' ) );
		end.appendChild( buildBeat(
			i18n.wellDone,
			fmt( i18n.knewLine, [ known, fullDeck.length, plural( fullDeck.length ) ] ),
			fmt( i18n.toWorkOn, [ unknown.length, plural( unknown.length ) ] )
		) );

		// The reading matter arrives after the beat. "Go again" is appended
		// now and stays put: the choice to skip the reading exists without a
		// gate in front of it.
		var slot = el( 'div', 'tbts-end-slot' );
		end.appendChild( slot );

		var again = el( 'button', 'tbts-again' );
		again.type = 'button';
		again.textContent = i18n.goAgain;
		again.addEventListener( 'click', function () {
			startRound( shuffle( unknown.slice() ) );
		} );

		var actions = el( 'div', 'tbts-end-actions' );
		actions.appendChild( again );
		end.appendChild( actions );

		root.appendChild( end );

		setTimeout( function () {
			if ( dealing ) {
				dealHeap( end );
			} else {
				slot.appendChild( buildWordList() );
			}
		}, BEAT_HOLD );
	}

	/* Well done! / You knew 12 of 15 words. / 3 WORDS TO WORK ON */
	function buildBeat( heading, line, sub ) {
		var beat = el( 'div', 'tbts-beat' );

		// A string for every beat but the celebration, which builds its own
		// <h2> so the learner's name can be split into per-character spans.
		var h;
		if ( heading && heading.nodeType ) {
			h = heading;
		} else {
			h = el( 'h2', 'tbts-beat-head' );
			h.textContent = heading;
		}
		beat.appendChild( h );

		var l = el( 'div', 'tbts-beat-line' );
		l.textContent = line;
		beat.appendChild( l );

		var s = el( 'div', 'tbts-beat-sub' );
		s.textContent = sub;
		beat.appendChild( s );

		return beat;
	}

	// <div>s, not <ul>/<li>: the list is presentational (each item is a
	// self-contained card), and divs sidestep the bullet markers Divi and
	// WP core inject into content lists.
	function buildWordList() {
		var list = el( 'div', 'tbts-end-list' );
		unknown.forEach( function ( card ) {
			var item = el( 'div', 'tbts-end-item' );

			var term = el( 'span', 'tbts-end-term' );
			term.textContent = card.term;
			item.appendChild( term );
			if ( card.ipa ) {
				var ipa = el( 'span', 'tbts-end-ipa' );
				ipa.textContent = card.ipa;
				item.appendChild( ipa );
			}
			if ( card.translation ) {
				var tr = el( 'div', 'tbts-end-tr' );
				tr.textContent = card.translation;
				item.appendChild( tr );
			}
			if ( card.example ) {
				var ex = el( 'div', 'tbts-end-ex' );
				ex.textContent = card.example;
				item.appendChild( ex );
			}
			list.appendChild( item );
		} );
		return list;
	}

	/* Every card known: the one screen in the deck that is purely a reward.
	   A medal, a rotating word of praise, the learner's own name arriving a
	   letter at a time, what they have just done, and fireworks over it. The
	   name comes from the WordPress account — learners are always signed in —
	   and an account with neither a first nor a display name simply gets the
	   greeting without one. */
	function renderAllKnown() {
		// Reported from here and nowhere else. endRound() runs at the end of
		// every round, and "Go again" restarts on what was not known, so an
		// emitter there would fire several times for one sitting. This screen
		// is the only state that means the deck is finished.
		reportCompletion();

		var name = typeof cfg.learnerName === 'string' ? cfg.learnerName : '';

		var end = el( 'div', 'tbts-end tbts-celebrate' );
		if ( ! reducedMotion ) {
			end.classList.add( 'is-entrance' );
		}

		var beat = buildBeat(
			buildPraiseHead( pickPraise(), name ),
			fmt( i18n.allLine, [ fullDeck.length, plural( fullDeck.length ) ] ),
			i18n.allSub
		);
		beat.insertBefore( buildMedal(), beat.firstChild );
		end.appendChild( beat );

		var restart = el( 'button', 'tbts-again' );
		restart.type = 'button';
		restart.textContent = i18n.restart;
		restart.addEventListener( 'click', function () {
			if ( recordReview ) { window.location.reload(); return; }
			startRound( fullDeck.slice() );
		} );

		var actions = el( 'div', 'tbts-end-actions' );
		actions.appendChild( restart );
		end.appendChild( actions );

		root.appendChild( end );

		// Reduced motion gets the same celebration, held still.
		if ( ! reducedMotion ) {
			fireFireworks();
		}
	}

	/* ---- The praise heading ----
	   The phrase rotates, and the name arrives a character at a time under
	   it. Only the name is split: the phrase and the punctuation around it
	   stay ordinary text, so a reworded template needs nothing from here. */

	// The index used last, so the same phrase does not land twice running.
	// Deliberately not persisted: the player is stateless by design, and a
	// repeated word of praise is not the thing to break that for.
	var lastPraise = -1;

	// The name starts arriving just after the heading itself has risen.
	var NAME_DELAY = 340;      // ms before the first character
	var NAME_STEP = 55;        // ms between characters
	var NAME_STEP_LONG = 40;   // ...and for a name that would otherwise run
	var NAME_LONG = 12;        //    past the fireworks

	function pickPraise() {
		var list = i18n.praise;
		if ( ! list || ! list.length ) {
			// Nothing to rotate through: the heading falls back to the name
			// alone, and to nothing at all for an account without one.
			return '';
		}
		var i = Math.floor( Math.random() * list.length );
		// One re-roll, not a loop: it cannot repeat twice in a row, and a
		// one-entry list would spin forever on anything stricter.
		if ( i === lastPraise ) {
			i = Math.floor( Math.random() * list.length );
		}
		lastPraise = i;
		return list[ i ] || list[ 0 ] || '';
	}

	/* The name as one span per character.

	   The wrapper carries the plain name as its aria-label and every
	   character is aria-hidden, so the name is still announced as one word
	   and still selects as one. */
	function buildName( name ) {
		var wrap = el( 'span', 'tbts-name' );
		wrap.setAttribute( 'aria-label', name );

		var chars = name.split( '' );
		var step = chars.length > NAME_LONG ? NAME_STEP_LONG : NAME_STEP;

		chars.forEach( function ( ch, i ) {
			var c = el( 'span', 'tbts-name-ch' );
			c.setAttribute( 'aria-hidden', 'true' );
			// An ordinary space collapses to nothing between inline-blocks,
			// so a two-part name needs a non-breaking one to keep its gap.
			c.textContent = ' ' === ch ? '\u00A0' : ch;
			c.style.animationDelay = ( NAME_DELAY + i * step ) + 'ms';
			wrap.appendChild( c );
		} );

		return wrap;
	}

	/* fmt(), but a value may be a node: the text around it becomes text
	   nodes, so the name can carry its own spans inside a template a site
	   owner is free to reword. */
	function fillNodes( parent, tpl, vals ) {
		var text = String( tpl || '' );
		var re = /%(?:(\d+)\$)?[ds]/g;
		var next = 0;
		var last = 0;
		var m;

		while ( ( m = re.exec( text ) ) !== null ) {
			if ( m.index > last ) {
				parent.appendChild( document.createTextNode( text.slice( last, m.index ) ) );
			}
			var v = vals[ m[ 1 ] ? m[ 1 ] - 1 : next++ ];
			parent.appendChild( v && v.nodeType ? v : document.createTextNode( String( v ) ) );
			last = m.index + m[ 0 ].length;
		}
		if ( last < text.length ) {
			parent.appendChild( document.createTextNode( text.slice( last ) ) );
		}
	}

	function buildPraiseHead( phrase, name ) {
		var head = el( 'h2', 'tbts-beat-head' );

		// Under reduced motion the name is not split at all: one plain text
		// node, exactly as this worked before. Simpler and safer than
		// splitting it and then suppressing what the split was for.
		var nameNode = ( name && ! reducedMotion ) ? buildName( name ) : name;

		if ( phrase && name ) {
			fillNodes( head, i18n.praiseName, [ phrase, nameNode ] );
		} else if ( phrase ) {
			fillNodes( head, i18n.praiseNoName, [ phrase ] );
		} else if ( name ) {
			// No phrase to be had, so the name greets on its own.
			head.appendChild( nameNode && nameNode.nodeType ? nameNode : document.createTextNode( name ) );
		}

		return head;
	}

	/* A medal: a disc on a ribbon, with the tick the learner just earned.
	   Drawn inline rather than fetched — the player self-hosts everything —
	   and stroked in currentColor so the disc sets its colour. */
	function buildMedal() {
		var SVG_NS = 'http://www.w3.org/2000/svg';
		var wrap = el( 'div', 'tbts-medal' );
		wrap.setAttribute( 'aria-hidden', 'true' );

		var svg = document.createElementNS( SVG_NS, 'svg' );
		svg.setAttribute( 'viewBox', '0 0 24 24' );
		svg.setAttribute( 'fill', 'none' );
		svg.setAttribute( 'stroke', 'currentColor' );
		svg.setAttribute( 'stroke-width', '1.6' );
		svg.setAttribute( 'stroke-linecap', 'round' );
		svg.setAttribute( 'stroke-linejoin', 'round' );
		svg.setAttribute( 'focusable', 'false' );

		// Painted in order: the ribbon first, then the disc over it, then
		// the tick on the disc.
		svg.appendChild( path( SVG_NS, 'M8.4 14.4 7.1 22.2 12 19.3 16.9 22.2 15.6 14.4' ) );

		var disc = document.createElementNS( SVG_NS, 'circle' );
		disc.setAttribute( 'cx', '12' );
		disc.setAttribute( 'cy', '9' );
		disc.setAttribute( 'r', '6.2' );
		svg.appendChild( disc );

		svg.appendChild( path( SVG_NS, 'M9.1 9 11.1 11 14.9 7.2' ) );

		wrap.appendChild( svg );
		return wrap;
	}

	/* ---- Fireworks ----
	   One canvas over the whole deck, ~5.8s, then gone. No library: shells
	   that rise and burst are a few dozen lines of physics, and the player
	   has no CDN to fetch one from. The caller gates this on reduced motion. */
	var FX_MS     = 5800;      // total run, after which the canvas is removed
	var FX_FADE   = 500;       // ms of fade at the tail of each spark
	var FX_OUT    = 600;       // ms of global fade at the tail of the run
	var FX_GRAV   = 0.00042;   // px/ms²
	var FX_DRAG   = 0.9945;    // velocity multiplier per ms
	var FX_TAIL   = 50;        // ms of streak drawn behind each spark
	var FX_SHELLS = 15;
	var FX_SPARKS = 110;
	var FX_SPREAD = 3.4;       // burst size multiplier on the base speed range
	var FX_LIFE   = 1.5;       // spark lifetime multiplier

	// A spark travels roughly speed ÷ −ln(drag) px before drag stops it, so
	// the drag and the speed range set the burst diameter together: these two
	// give ~55–190px. Gravity is low enough that the sphere opens before it
	// droops rather than drooping as it opens.
	// Hues at a weight that reads on the white table, which is every width
	// since 1.18.0: a pale set is close to invisible on white at this size.
	var FX_PALETTE = [
		'#0856C9', '#E8A317', '#2FAE6A', '#5B8DEF', '#D9469B', '#C87A12'
	];

	function fireFireworks() {
		if ( ! root || ! window.requestAnimationFrame ) {
			return;
		}

		var canvas = el( 'canvas', 'tbts-fx' );
		var ctx = canvas.getContext ? canvas.getContext( '2d' ) : null;
		if ( ! ctx ) {
			return;
		}

		var w = root.clientWidth || window.innerWidth;
		var h = root.clientHeight || window.innerHeight;
		// Capped: a 3x buffer on a phone costs more than the sharpness buys.
		var dpr = Math.min( window.devicePixelRatio || 1, 2 );
		canvas.width = Math.round( w * dpr );
		canvas.height = Math.round( h * dpr );
		canvas.style.width = w + 'px';
		canvas.style.height = h + 'px';
		canvas.setAttribute( 'aria-hidden', 'true' );
		ctx.scale( dpr, dpr );
		ctx.lineCap = 'round';
		root.appendChild( canvas );

		var colors = FX_PALETTE;
		// Additive blending would bleach every spark to white on the white
		// table, so it is off. Kept as a flag so the draw loop reads as before.
		var glow = false;

		// 'rgba(r,g,b,' prefixes for the flash gradient stops: parsing hex
		// inside the draw loop would be string work at frame rate.
		var rgb = [];
		for ( var c = 0; c < colors.length; c++ ) {
			rgb.push(
				'rgba(' + parseInt( colors[ c ].slice( 1, 3 ), 16 ) + ',' +
				parseInt( colors[ c ].slice( 3, 5 ), 16 ) + ',' +
				parseInt( colors[ c ].slice( 5, 7 ), 16 ) + ','
			);
		}

		// 15 shells of 110 sparks is 1,650 sparks. One beginPath()/stroke()
		// each is 1,650 draw calls a frame and drops frames on a mid-range
		// phone, so sparks are bucketed by colour × alpha × width and each
		// bucket strokes as a single path. Quantising alpha into eight steps
		// and width into three is invisible at this speed and takes the frame
		// under 50 stroke calls.
		var ALPHA_STEPS = 8;
		var WIDTH_STEPS = 3;
		var buckets = [];
		var bucketCount = colors.length * ALPHA_STEPS * WIDTH_STEPS;
		for ( var b = 0; b < bucketCount; b++ ) {
			// Allocated once per run and truncated per frame, never replaced.
			buckets.push( [] );
		}

		var below = h + 12;   // just off the bottom edge, where a shell starts
		var shells = [];
		var sparks = [];
		var flashes = [];

		// The finale is a stacked volley rather than a trickle, and the first
		// two shells go up immediately so the screen is loud from the start.
		var launchWindow = FX_MS * 0.60;
		var finaleCount = Math.max( 3, Math.round( FX_SHELLS * 0.22 ) );
		var mainCount = FX_SHELLS - finaleCount;

		for ( var i = 0; i < FX_SHELLS; i++ ) {
			var at;
			if ( i >= mainCount ) {
				at = launchWindow + Math.random() * 260;
			} else if ( i === 0 ) {
				at = 0;
			} else if ( i === 1 ) {
				at = 90;
			} else {
				at = ( i / ( mainCount - 1 ) ) * launchWindow * 0.86;
			}
			at = Math.max( 0, at + ( Math.random() * 2 - 1 ) * 130 );

			var burstY = h * ( 0.16 + Math.random() * 0.30 );
			// Constant velocity: the shell covers the climb in `rise` ms
			// however far it has to go, so a high burst simply travels faster.
			var rise = 520 + Math.random() * 220;
			shells.push( {
				x: w * ( 0.12 + Math.random() * 0.76 ),
				y: below,
				burstY: burstY,
				vy: - ( below - burstY ) / rise,
				at: at,
				// One colour per shell, shared by all of its sparks: that is
				// what makes a burst read as a firework rather than as
				// scattered confetti.
				ci: i % colors.length,
				live: false,
				done: false
			} );
		}

		function burst( shell ) {
			// An even angular spread, jittered per spark so the ring does not
			// read as a wheel of spokes.
			var base = Math.random() * Math.PI * 2;
			var slice = ( Math.PI * 2 ) / FX_SPARKS;
			var sMin = 0.10 * FX_SPREAD;
			var sMax = 0.34 * FX_SPREAD;
			var wSpan = 0.9 + FX_SPREAD * 0.32;
			for ( var s = 0; s < FX_SPARKS; s++ ) {
				var ang = base + s * slice + ( Math.random() - 0.5 ) * slice;
				// A uniform random radius crowds the sparks at the rim and
				// leaves the centre hollow; the square root fills the sphere.
				var speed = sMin + ( sMax - sMin ) * Math.sqrt( Math.random() );
				var width = 1.5 + Math.random() * wSpan;
				sparks.push( {
					x: shell.x,
					y: shell.y,
					vx: Math.cos( ang ) * speed,
					vy: Math.sin( ang ) * speed,
					// Every spark keeps the shell's colour, which it needs to
					// stay legible on white.
					ci: shell.ci,
					// Width never changes, so its bucket is settled here.
					wb: Math.min( WIDTH_STEPS - 1, ( ( width - 1.5 ) / wSpan * WIDTH_STEPS ) | 0 ),
					ttl: ( 1000 + Math.random() * 700 ) * FX_LIFE,
					crackle: Math.random() < 0.45,
					age: 0
				} );
			}

			flashes.push( {
				x: shell.x,
				y: shell.y,
				ci: shell.ci,
				age: 0,
				ttl: 260,
				r: 26 + FX_SPREAD * 26
			} );
		}

		var last = now();
		var elapsed = 0;

		function frame() {
			var t = now();
			var dt = Math.min( 34, t - last );   // a backgrounded tab must not jump
			last = t;
			elapsed += dt;

			// The canvas goes with root.innerHTML when a new round starts;
			// that is also this loop's stop signal.
			if ( ! canvas.parentNode ) {
				return;
			}
			if ( elapsed > FX_MS ) {
				removeEl( canvas );
				return;
			}

			// A full clear every frame, and the trails come from each spark
			// drawing a streak back along its own velocity. A translucent
			// full-canvas fill would smear them instead.
			ctx.clearRect( 0, 0, w, h );
			ctx.globalCompositeOperation = glow ? 'lighter' : 'source-over';

			// At 1.5x spark life the longest sparks outlive FX_MS, so the run
			// fades out rather than being switched off mid-flight.
			var out = elapsed > FX_MS - FX_OUT ? ( FX_MS - elapsed ) / FX_OUT : 1;
			var drag = Math.pow( FX_DRAG, dt );
			var i, p;

			// Flashes first: the burst punch sits under its own sparks.
			for ( i = flashes.length - 1; i >= 0; i-- ) {
				var fl = flashes[ i ];
				fl.age += dt;
				if ( fl.age >= fl.ttl ) {
					flashes.splice( i, 1 );
					continue;
				}
				var k = fl.age / fl.ttl;
				var f = ( 1 - k ) * ( 1 - k );
				var rad = fl.r * ( 0.4 + 1.9 * k );
				var pre = rgb[ fl.ci ];
				var grad = ctx.createRadialGradient( fl.x, fl.y, 0, fl.x, fl.y, rad );
				grad.addColorStop( 0, glow
					? 'rgba(255,255,255,' + ( 0.85 * f * out ) + ')'
					: pre + ( 0.85 * f * out ) + ')' );
				grad.addColorStop( 0.4, pre + ( 0.35 * f * out ) + ')' );
				grad.addColorStop( 1, pre + '0)' );
				ctx.globalAlpha = 1;
				ctx.fillStyle = grad;
				ctx.beginPath();
				ctx.arc( fl.x, fl.y, rad, 0, Math.PI * 2 );
				ctx.fill();
			}

			for ( i = 0; i < shells.length; i++ ) {
				var sh = shells[ i ];
				if ( sh.done ) {
					continue;
				}
				if ( ! sh.live ) {
					if ( elapsed < sh.at ) {
						continue;
					}
					sh.live = true;
				}

				sh.y += sh.vy * dt;
				if ( sh.y <= sh.burstY ) {
					sh.y = sh.burstY;
					sh.done = true;
					burst( sh );
					continue;
				}

				// A short bright streak, not a dot: it is what makes the
				// climb read as a climb.
				ctx.globalAlpha = 1;
				ctx.strokeStyle = colors[ sh.ci ];
				ctx.lineWidth = 2;
				ctx.beginPath();
				ctx.moveTo( sh.x, Math.min( sh.y + 14, below ) );
				ctx.lineTo( sh.x, sh.y );
				ctx.stroke();
			}

			for ( i = 0; i < bucketCount; i++ ) {
				buckets[ i ].length = 0;
			}

			for ( i = 0; i < sparks.length; i++ ) {
				p = sparks[ i ];
				p.age += dt;
				var leftMs = p.ttl - p.age;
				if ( leftMs <= 0 ) {
					continue;
				}

				p.vy += FX_GRAV * dt;
				p.vx *= drag;
				p.vy *= drag;
				p.x += p.vx * dt;
				p.y += p.vy * dt;

				var a = leftMs < FX_FADE ? leftMs / FX_FADE : 1;
				// Past half its life a crackling spark drops out on roughly
				// half the frames, which is what reads as a twinkle.
				if ( p.crackle && p.age > p.ttl * 0.5 && Math.random() < 0.45 ) {
					a *= 0.18;
				}
				if ( a < 0.02 ) {
					continue;
				}

				// Where the spark would have been FX_TAIL ms ago, derived
				// from its current velocity: a real streak with no position
				// history to carry per spark.
				var ab = Math.min( ALPHA_STEPS - 1, ( a * ALPHA_STEPS ) | 0 );
				var q = buckets[ ( p.ci * ALPHA_STEPS + ab ) * WIDTH_STEPS + p.wb ];
				q.push( p.x - p.vx * FX_TAIL, p.y - p.vy * FX_TAIL, p.x, p.y );
			}

			for ( i = 0; i < bucketCount; i++ ) {
				var quads = buckets[ i ];
				if ( ! quads.length ) {
					continue;
				}
				var wb = i % WIDTH_STEPS;
				var rest = ( i - wb ) / WIDTH_STEPS;
				var abi = rest % ALPHA_STEPS;
				// The run's tail fade rides on the stroke alpha rather than
				// on the bucketed value, so it stays smooth instead of
				// stepping down the eight quantised levels.
				ctx.globalAlpha = ( abi + 1 ) / ALPHA_STEPS * out;
				ctx.strokeStyle = colors[ ( rest - abi ) / ALPHA_STEPS ];
				ctx.lineWidth = 1.8 + wb * 1.2;
				ctx.beginPath();
				for ( var v = 0; v < quads.length; v += 4 ) {
					ctx.moveTo( quads[ v ], quads[ v + 1 ] );
					ctx.lineTo( quads[ v + 2 ], quads[ v + 3 ] );
				}
				ctx.stroke();
			}

			window.requestAnimationFrame( frame );
		}

		window.requestAnimationFrame( frame );
	}

	/* ---- The deal (desktop) ----
	   The heap gathers itself and lays out as a grid of word tiles: each card
	   animates from where it landed to its slot, FLIP-style. */
	function dealHeap( end ) {
		var n = heap.length;
		// Four landscape tiles is the widest row, and the remainder spreads
		// across the rows instead of stranding one tile on a line of its
		// own: eight cards deal 4 + 4, seven deal 4 + 3.
		var rows = Math.ceil( n / 4 );
		var perRow = Math.ceil( n / rows );
		var gapX = 26, gapY = 22;
		// The header tightens when the grid is deep, to buy back the room.
		var headH = rows > 2 ? 150 : 210;
		var footH = 110;   // room for "Go again"

		var tableW = stage.offsetWidth || window.innerWidth;
		var tableH = stage.offsetHeight || window.innerHeight;
		var availW = tableW * 0.92;
		var availH = tableH - headH - footH;

		var scaleW = ( availW - ( perRow - 1 ) * gapX ) / ( perRow * CARD_W );
		var scaleH = ( availH - ( rows - 1 ) * gapY ) / ( rows * CARD_H );
		// The 0.40 floor is deliberate: a large heap runs slightly long
		// rather than shrinking the type into illegibility.
		var scale = Math.max( 0.40, Math.min( 0.65, Math.min( scaleW, scaleH ) ) );
		var blockH = rows * CARD_H * scale + ( rows - 1 ) * gapY;

		// What the deal actually needs at that scale: header, grid, and the
		// band the "Go again" button sits in.
		var neededH = headH + blockH + footH;

		// …and when it runs long, the table grows to meet it rather than the
		// type shrinking to fit the table. The stage takes the deal's natural
		// height, the deck becomes a scroll region, and every height that
		// feeds the positioning below is re-read off the taller canvas — the
		// per-tile formula, the gaps, the scale and the row assignment are
		// untouched. footH stays reserved at the foot of the canvas, so the
		// last row clears the button, which CSS pins to the viewport.
		if ( neededH > tableH ) {
			root.classList.add( 'is-scroll' );
			root.scrollTop = 0;
			stage.style.height = Math.round( neededH ) + 'px';

			tableH = Math.round( neededH );
			availH = tableH - headH - footH;
			// A vertical scrollbar takes width off the stage; re-read it so
			// the rows centre on what is really left.
			tableW = stage.offsetWidth || tableW;
		}

		if ( rows > 2 ) {
			end.classList.add( 'is-compact' );
		}

		var tileW = CARD_W * scale;
		var tileH = CARD_H * scale;
		var top = headH + Math.max( 0, ( availH - blockH ) / 2 );

		var tiles = [];
		heap.forEach( function ( h, i ) {
			var row = Math.floor( i / perRow );
			var inRow = i % perRow;
			// A short final row centres on its own.
			var rowCount = Math.min( perRow, n - row * perRow );
			var rowW = rowCount * tileW + ( rowCount - 1 ) * gapX;
			var x = ( tableW - rowW ) / 2 + inRow * ( tileW + gapX );
			var y = top + row * ( tileH + gapY );

			var face = buildTileFace( h.card, scale );
			h.el.appendChild( face );
			h.el.classList.add( 'tbts-tile' );
			h.el.style.zIndex = String( 10 + i );
			tiles.push( face );

			// The card rests centred on the table, and scales about its own
			// centre, so the translation is centre-to-centre.
			var dx = x + tileW / 2 - tableW / 2;
			var dy = y + tileH / 2 - tableH / 2;
			var to = 'translate(' + dx.toFixed( 1 ) + 'px,' + dy.toFixed( 1 ) + 'px) scale(' + scale.toFixed( 4 ) + ')';

			if ( reducedMotion ) {
				h.el.style.transition = 'none';
				h.el.style.transform = to;
				return;
			}
			h.el.style.transition = 'transform 620ms cubic-bezier(.22,.9,.25,1) ' + ( i * 45 ) + 'ms';
			h.el.style.transform = to;
		} );

		// One measure-and-adjust pass, after every face is in the DOM, so
		// the reads happen against a settled layout instead of interleaving
		// with the writes above.
		tiles.forEach( fitTileFace );
	}

	/* A fourth face, shown only in the summary. Not the card back: a screen
	   titled "words to work on" that omits the words is the wrong screen,
	   and the card back has never carried the term.

	   The tile sits inside a scale(), so the type unit is divided by the
	   scale to cancel the transform — the learner reads the size intended
	   rather than a thinner, greyer one. Everything else is an em of that
	   unit, set in CSS. */
	function buildTileFace( card, scale ) {
		var big = scale > 0.55;
		function px( v ) {
			return Math.round( v / scale ) + 'px';
		}

		var face = el( 'div', 'tbts-face tbts-face-tile' );
		face.style.borderRadius = px( 14 );
		// The front's v2 surface (see .tbts-face-tile), scale-compensated
		// like the radius so it survives the scale() the tile sits in.
		face.style.borderWidth = px( 1 );
		face.style.boxShadow = '0 ' + px( 12 ) + ' ' + px( 32 ) + ' rgba(8,86,201,.14)';
		face.style.fontSize = ( ( big ? TILE_UNIT_BIG : TILE_UNIT_SMALL ) / scale ).toFixed( 2 ) + 'px';

		var body = el( 'div', 'tbts-tile-body' );

		var term = el( 'div', 'tbts-tile-term' );
		term.textContent = card.term;
		body.appendChild( term );

		if ( card.ipa ) {
			var ipa = el( 'div', 'tbts-tile-ipa' );
			ipa.textContent = card.ipa;
			body.appendChild( ipa );
		}

		body.appendChild( el( 'div', 'tbts-tile-rule' ) );

		if ( card.translation ) {
			var tr = el( 'div', 'tbts-tile-tr' );
			tr.textContent = card.translation;
			body.appendChild( tr );
		}

		if ( card.example ) {
			var ex = el( 'div', 'tbts-tile-ex' );
			ex.textContent = card.example;
			body.appendChild( ex );
		}

		face.appendChild( body );
		return face;
	}

	/* A tile is a fixed box holding whatever the teacher wrote. Its type is
	   scale-compensated, so it does not shrink with the box — which means a
	   long example can outgrow its card and be clipped. This gives the unit
	   back a little at a time until the content fits, and stops at a floor:
	   past that point a slightly clipped tile beats an unreadable one. */
	function fitTileFace( face ) {
		var body = face.querySelector( '.tbts-tile-body' );
		if ( ! body ) {
			return;
		}
		var unit = parseFloat( face.style.fontSize );
		var min = unit * TILE_UNIT_FLOOR;
		var guard = 0;

		while ( body.offsetHeight > face.clientHeight && unit > min && guard++ < 12 ) {
			unit = Math.max( min, unit * 0.94 );
			face.style.fontSize = unit.toFixed( 2 ) + 'px';
		}

		if ( body.offsetHeight > face.clientHeight ) {
			// Bottomed out. Clip from the bottom only: losing the tail of
			// an example is survivable, losing the term is not.
			face.style.justifyContent = 'flex-start';
		}
	}

	/* ---- Reporting to the teacher's live panel ----

	   Optional in every direction. TBT Notes owns the activity routes, and
	   Swipe must keep working when Notes is not there, so the whole surface is
	   gated on a base URL the server only supplies when Notes is active. With
	   no base, nothing here does anything and the deck plays exactly as it did
	   before.

	   Nothing sent from here identifies anybody. The server takes the learner
	   from the session and resolves their class and teacher itself, so a
	   forged payload buys nothing; the slug and the title are all the browser
	   is trusted with. */

	function postActivity( path, body ) {
		if ( ! cfg.activityBase || ! cfg.activityNonce ) {
			return;
		}

		// Reporting is a side effect of studying, never a gate on it: a failed
		// request is swallowed rather than shown. A student mid-lesson cannot
		// act on "could not reach the progress panel", and the teacher can see
		// the work was done by looking at the screen next to them.
		fetch( cfg.activityBase + path, {
			method: 'POST',
			credentials: 'same-origin',
			cache: 'no-store',
			headers: {
				'Content-Type': 'application/json',
				'X-WP-Nonce': cfg.activityNonce
			},
			body: JSON.stringify( body || {} ),
			// The completion fires as the celebration starts, and a learner
			// who closes the tab on the fireworks should still be recorded.
			keepalive: true
		} ).catch( function () {} );
	}

	/* Seconds since the first card, or null when the clock never started.
	   Null rather than zero: "not timed" and "finished instantly" are
	   different claims, and the column is nullable so both can be told. */
	function elapsedSeconds() {
		if ( ! deckStartedAt ) {
			return null;
		}
		return Math.max( 0, Math.round( ( Date.now() - deckStartedAt ) / 1000 ) );
	}

	function reportCompletion() {
		if ( completionSent ) {
			return;
		}
		completionSent = true;
		stopPresence();

		var slug = getSlug();
		if ( ! slug ) {
			return;
		}

		// No score. Reaching this screen means every card was known, so n of n
		// carries no information the event itself does not already give.
		postActivity( '', {
			tool: 'swipe',
			object_ref: slug,
			object_title: deckTitle,
			post_id: 0,
			duration_seconds: elapsedSeconds()
		} );
	}

	/* The heartbeat says "still working" and writes no history — the server
	   keeps it in a short-lived transient. It starts with the first card
	   rather than after the first interval, or a learner would read as not
	   started for their first twenty seconds. */
	function startPresence() {
		if ( presenceTimer || ! cfg.activityBase ) {
			return;
		}
		postActivity( '/presence', {} );
		presenceTimer = window.setInterval( function () {
			postActivity( '/presence', {} );
		}, PRESENCE_EVERY );
	}

	function stopPresence() {
		if ( presenceTimer ) {
			window.clearInterval( presenceTimer );
			presenceTimer = null;
		}
	}

	/* ---- Helpers ---- */
	function plural( n ) {
		return n === 1 ? i18n.wordOne : i18n.wordMany;
	}
	// Positional placeholders, so a translation can reorder the counts and
	// the inflected noun. Matches the %1$d / %2$s the PHP side ships. A bare
	// %s / %d is filled in order, for a single-argument string where
	// numbering would only be noise — a translator is still free to number it.
	function fmt( tpl, vals ) {
		var next = 0;
		return String( tpl || '' ).replace( /%(?:(\d+)\$)?[ds]/g, function ( m, n ) {
			return vals[ n ? n - 1 : next++ ];
		} );
	}
	function isDesktop() {
		return !! ( DESKTOP_MQ && DESKTOP_MQ.matches );
	}
	function path( ns, d ) {
		var node = document.createElementNS( ns, 'path' );
		node.setAttribute( 'd', d );
		return node;
	}
	function el( tag, cls ) {
		var e = document.createElement( tag );
		if ( cls ) { e.className = cls; }
		return e;
	}
	function removeEl( node ) {
		if ( node && node.parentNode ) { node.parentNode.removeChild( node ); }
	}
	function now() {
		return window.performance && performance.now ? performance.now() : Date.now();
	}
	function shuffle( arr ) {
		for ( var i = arr.length - 1; i > 0; i-- ) {
			var j = Math.floor( Math.random() * ( i + 1 ) );
			var t = arr[ i ]; arr[ i ] = arr[ j ]; arr[ j ] = t;
		}
		return arr;
	}
	// Run cb on transitionend, with a timeout fallback so we never stall.
	function whenDone( node, timeout, cb ) {
		var called = false;
		function fire() {
			if ( called ) { return; }
			called = true;
			node.removeEventListener( 'transitionend', fire );
			node.removeEventListener( 'animationend', fire );
			cb();
		}
		node.addEventListener( 'transitionend', fire );
		node.addEventListener( 'animationend', fire );
		setTimeout( fire, timeout + 60 );
	}
} )();
