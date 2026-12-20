/**
 * TBT Swipe — a deck's launch card in a lesson, [tbt_swipe deck="…"].
 *
 * Start plays the deck inside the lesson: the deck page (with
 * &tbts_embed=1) loads in an iframe on a panel under the card's header,
 * where the player hides its own hero. The player itself is the standalone
 * deck page, unchanged, so its attempt recording, stale-page reload and
 * summary all work as they do there. Several decks on one lesson each get
 * their own iframe.
 */
( function () {
	'use strict';

	document.addEventListener( 'click', function ( e ) {
		var start = e.target.closest && e.target.closest( '.tbts-launch__start' );
		if ( ! start ) return;
		var card = start.closest( '.tbts-launch' );
		if ( card && card.dataset.src && ! card.classList.contains( 'is-playing' ) ) play( card );
	} );

	function play( card ) {
		var panel = document.createElement( 'div' );
		panel.className = 'tbts-launch__play';

		var frame = document.createElement( 'iframe' );
		frame.className = 'tbts-launch__frame';
		frame.title = card.dataset.title || '';
		frame.setAttribute( 'allow', 'fullscreen' );
		frame.src = card.dataset.src;

		frame.addEventListener( 'load', function () {
			try {
				// Keys (number keys, arrows, Space, Enter) go to the game
				// straight away, without a click into it first.
				frame.contentWindow.focus( { preventScroll: true } );
			} catch ( err ) {}
		} );

		panel.appendChild( frame );
		card.appendChild( panel );
		card.classList.add( 'is-playing' );
		panel.scrollIntoView( { behavior: 'smooth', block: 'nearest' } );
	}
}() );
