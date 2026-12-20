/**
 * TBT Swipe — a deck's launch card in a lesson, [tbt_swipe deck="…"].
 *
 * Start opens the deck page (with &tbts_embed=1) in a full-screen iframe over the
 * lesson, under a slim "Back to the lesson" bar. The player itself is the
 * standalone deck page, unchanged: one deck at a time, a fresh round each
 * time Start is pressed, and nothing of the lesson page is touched.
 */
( function () {
	'use strict';

	var cfg = window.tbtsLaunch || {};
	var open = null; // { overlay, frame, start, onKey }

	var BACK_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M19 12H5M11 18l-6-6 6-6"/></svg>';

	document.addEventListener( 'click', function ( e ) {
		var start = e.target.closest && e.target.closest( '.tbts-launch__start' );
		if ( ! start ) return;
		var card = start.closest( '.tbts-launch' );
		if ( card && card.dataset.src ) launch( card, start );
	} );

	function launch( card, start ) {
		if ( open ) return;
		var title = card.dataset.title || '';

		var overlay = document.createElement( 'div' );
		overlay.className = 'tbts-launch-overlay';
		overlay.setAttribute( 'role', 'dialog' );
		overlay.setAttribute( 'aria-modal', 'true' );
		overlay.setAttribute( 'aria-label', title );

		var bar = document.createElement( 'div' );
		bar.className = 'tbts-launch-overlay__bar';

		var back = document.createElement( 'button' );
		back.type = 'button';
		back.className = 'tbts-launch-overlay__back';
		back.innerHTML = BACK_ICON;
		back.appendChild( document.createTextNode( cfg.back || 'Back to the lesson' ) );
		back.addEventListener( 'click', close );

		var name = document.createElement( 'span' );
		name.className = 'tbts-launch-overlay__title';
		name.textContent = title;

		bar.appendChild( back );
		bar.appendChild( name );

		var frame = document.createElement( 'iframe' );
		frame.className = 'tbts-launch-overlay__frame';
		frame.title = title;
		frame.setAttribute( 'allow', 'fullscreen' );
		frame.src = card.dataset.src;

		overlay.appendChild( bar );
		overlay.appendChild( frame );

		var onKey = function ( e ) {
			if ( 'Escape' === e.key && ! e.defaultPrevented ) close();
		};

		// Every load, the stale-page reload and "Play again" included, gets a
		// fresh window, so the Esc listener is attached each time.
		frame.addEventListener( 'load', function () {
			var win;
			try {
				win = frame.contentWindow;
				// Capture phase: this runs before the player's own Esc
				// handling, so its state is still as the student sees it.
				win.addEventListener( 'keydown', function ( e ) {
					if ( 'Escape' === e.key && ! e.defaultPrevented && ! playerUsesEsc( win.document ) ) close();
				}, true );
				win.focus();
			} catch ( err ) {
				// Not same-origin after all: the Back button still works.
			}
		} );

		document.addEventListener( 'keydown', onKey );
		document.documentElement.classList.add( 'tbts-launch-open' );
		document.body.appendChild( overlay );
		back.focus();

		open = { overlay: overlay, start: start, onKey: onKey };
	}

	/* Esc is the player's own key while a menu, a drag or a dialog is open
	   (Categories' options menu and drag, the summary's details popup), so
	   it must not also close the player then. They all live in open shadow
	   roots under the deck root. */
	function playerUsesEsc( doc ) {
		var root = doc.getElementById( 'tbts-deck-root' );
		if ( ! root ) return false;
		var busy = '#options.open, #card.drag, dialog[open]';
		if ( root.querySelector( busy ) ) return true;
		var nodes = root.querySelectorAll( '*' );
		for ( var i = 0; i < nodes.length; i++ ) {
			if ( nodes[ i ].shadowRoot && nodes[ i ].shadowRoot.querySelector( busy ) ) return true;
		}
		return false;
	}

	function close() {
		if ( ! open ) return;
		var current = open;
		open = null;
		document.removeEventListener( 'keydown', current.onKey );
		// Removing the iframe ends the round; the next Start loads a new one.
		current.overlay.remove();
		document.documentElement.classList.remove( 'tbts-launch-open' );
		current.start.focus();
	}
}() );
