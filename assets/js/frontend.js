/* TBT Swipe — frontend management page. Vanilla JS, no jQuery. */
( function () {
	'use strict';

	var cfg = window.tbtsFe || {};
	var i18n = cfg.i18n || {};
	/* Set by initSets() when the library rendered a filter bar. Deleting or
	   editing a deck changes what the filter is counting, and both of those
	   happen outside initSets — refreshDeckRow() is module-level, and the
	   generator can edit a deck on a page the library also lives on. */
	var libraryRefresh = null;

	document.addEventListener( 'DOMContentLoaded', function () {
		var generator = document.getElementById( 'tbts-fe-generator' );
		var sets = document.getElementById( 'tbts-fe-sets' );

		if ( generator ) {
			initGenerator( generator );
		}
		if ( sets ) {
			initSets( sets );
		}
	} );

	/* ---------------------------------------------------------------- *
	 * REST helper
	 * ---------------------------------------------------------------- */

	/**
	 * Every write goes through here so nonce staleness is handled in one place.
	 *
	 * A page cache serving /swipe/ hands out a nonce minted for whoever warmed
	 * the cache, so it can be stale on arrival. WordPress answers those with
	 * 403 rest_cookie_invalid_nonce; a generic "something went wrong" would
	 * leave the teacher retrying forever, so that case gets its own message.
	 */
	function request( path, options ) {
		var opts = options || {};
		var init = {
			method: opts.method || 'GET',
			credentials: 'same-origin',
			headers: { 'X-WP-Nonce': cfg.nonce }
		};

		if ( opts.body ) {
			init.headers['Content-Type'] = 'application/json';
			init.body = JSON.stringify( opts.body );
		}

		return fetch( cfg.restBase + path, init ).then( function ( response ) {
			return response.json().then( function ( data ) {
				if ( response.ok ) {
					return data;
				}
				throw restError( response.status, data );
			}, function () {
				throw { code: 'tbts_network', message: i18n.networkError };
			} );
		}, function () {
			throw { code: 'tbts_network', message: i18n.networkError };
		} );
	}

	function restError( status, data ) {
		var code = ( data && data.code ) || 'tbts_unknown';

		if ( 403 === status && 'rest_cookie_invalid_nonce' === code ) {
			return { code: code, message: i18n.staleNonce };
		}
		if ( 'tbts_quota_exceeded' === code ) {
			return { code: code, message: i18n.quota };
		}
		if ( 'tbts_api_error' === code ) {
			return {
				code: code,
				message: cfg.showErrorDetail && data && data.message
					? i18n.apiError + ' (' + data.message + ')'
					: i18n.apiError
			};
		}
		// Server-side messages are already user-facing English and safe to show.
		return { code: code, message: ( data && data.message ) || i18n.networkError };
	}

	/* ---------------------------------------------------------------- *
	 * Shared UI bits
	 * ---------------------------------------------------------------- */

	function role( root, name ) {
		return root.querySelector( '[data-role="' + name + '"]' );
	}

	function showError( root, message ) {
		var box = role( root, 'error' );
		if ( ! box ) {
			return;
		}
		box.textContent = message;
		box.hidden = false;
		box.scrollIntoView( { behavior: 'smooth', block: 'center' } );
	}

	function clearError( root ) {
		var box = role( root, 'error' );
		if ( box ) {
			box.hidden = true;
		}
	}

	function copyText( text, button ) {
		var done = function () {
			var original = button.textContent;
			button.textContent = i18n.copied;
			setTimeout( function () { button.textContent = original; }, 1600 );
		};
		var fallback = function () {
			var field = document.createElement( 'textarea' );
			field.value = text;
			field.setAttribute( 'readonly', 'readonly' );
			field.style.position = 'fixed';
			field.style.opacity = '0';
			document.body.appendChild( field );
			field.select();
			try {
				document.execCommand( 'copy' );
			} catch ( e ) {}
			document.body.removeChild( field );
			done();
		};

		if ( navigator.clipboard && navigator.clipboard.writeText ) {
			navigator.clipboard.writeText( text ).then( done, fallback );
		} else {
			fallback();
		}
	}

	function pluralCard( n ) {
		return 1 === n ? i18n.cardOne : i18n.cardMany;
	}

	/**
	 * Fill a translated string's positional placeholders.
	 *
	 * The library filter's counts are built in JS, so they need the %1$d
	 * ordering a translator may reorder — sprintf's job, which the browser
	 * does not do.
	 *
	 * @param {string} template Translated string with %N$d / %N$s markers.
	 * @param {Array}  args     Values, first placeholder first.
	 * @return {string}
	 */
	function format( template, args ) {
		return String( template || '' ).replace( /%(\d+)\$[ds]/g, function ( match, n ) {
			var value = args[ Number( n ) - 1 ];
			return 'undefined' === typeof value ? match : String( value );
		} );
	}

	/**
	 * Rewrite one row of the deck list after its deck has been edited.
	 *
	 * The list is server-rendered, so without this a saved edit leaves the row
	 * describing the deck as it was until the next page load. Only the three
	 * facts an edit can change are touched; the row keeps its place and its
	 * group, which the next page load re-sorts.
	 *
	 * @param {number} id   Deck ID.
	 * @param {Object} info title, cards, open, lesson, and keepChip when the
	 *                      builder could not show the deck's class and so has
	 *                      nothing true to say about the chip.
	 */
	function refreshDeckRow( id, info ) {
		var list = document.getElementById( 'tbts-fe-sets' );
		var row = list ? list.querySelector( '[data-set-id="' + String( id ).replace( /[^0-9]/g, '' ) + '"]' ) : null;
		if ( ! row ) {
			return;
		}

		var title = role( row, 'deck-title' );
		if ( title ) {
			title.textContent = info.title;
		}

		// The filter matches on the attributes, not on the rendered text,
		// which may still hold a <mark> from the search that is running.
		row.setAttribute( 'data-search-title', info.title );

		var count = role( row, 'deck-cards' );
		if ( count ) {
			count.textContent = info.cards + ' ' + pluralCard( info.cards );
		}

		// The QR modal takes its heading from the button, so a renamed deck
		// must not open a code labelled with its old name.
		var qr = role( row, 'qr' );
		if ( qr ) {
			qr.setAttribute( 'data-title', info.title );
		}

		if ( info.keepChip ) {
			// The chip is left alone, so what it says is still true and the
			// lesson the filter matches on has not changed either.
			if ( libraryRefresh ) {
				libraryRefresh();
			}
			return;
		}

		row.setAttribute( 'data-search-lesson', info.open ? '' : ( info.lesson || '' ) );

		var chip = role( row, 'deck-chip' );
		if ( chip ) {
			chip.classList.remove( 'tbt-chip--open', 'tbt-chip--none' );
			if ( info.open ) {
				chip.textContent = i18n.openDeck;
				chip.classList.add( 'tbt-chip--open' );
			} else if ( info.lesson ) {
				chip.textContent = info.lesson;
			} else {
				chip.textContent = i18n.unattached;
				chip.classList.add( 'tbt-chip--none' );
			}
		}

		row.classList.toggle( 'tbt-deck--none', ! info.open && ! info.lesson );

		// A renamed or re-attached deck may now match a filter it did not,
		// or stop matching one it did.
		if ( libraryRefresh ) {
			libraryRefresh();
		}
	}

	function renderQr( target, url ) {
		target.innerHTML = '';
		if ( ! url || typeof window.QRCode === 'undefined' ) {
			return;
		}
		new window.QRCode( target, {
			text: url,
			width: 320,
			height: 320,
			correctLevel: window.QRCode.CorrectLevel.M
		} );
	}

	/* ---------------------------------------------------------------- *
	 * Generator
	 * ---------------------------------------------------------------- */

	function initGenerator( root ) {
		var titleInput = root.querySelector( '#tbts-fe-title' );
		var deckTypeInputs = root.querySelectorAll( '[data-role="deck-type"] input[type="radio"]' );
		var classPair = role( root, 'class-pair' );
		var frontFaceInputs = root.querySelectorAll( '[data-role="front-face"] input[type="radio"]' );
		var editingBanner = role( root, 'editing' );
		var editingTitle = role( root, 'editing-title' );
		var discardBtn = role( root, 'discard' );
		// The library page, when the shortcode was given one. Empty means
		// there is nowhere to go back to, and Discard stays out of the way.
		var libraryUrl = root.getAttribute( 'data-library-url' ) || '';
		var classInput = root.querySelector( '#tbts-fe-class' );
		var classList = root.querySelector( '#tbts-fe-class-list' );
		var classIdField = role( root, 'class-id' );
		var classHint = role( root, 'class-hint' );
		var lessonSelect = root.querySelector( '#tbts-fe-lesson' );
		var lessonWrap = role( root, 'lesson-wrap' );
		var terms = root.querySelector( '#tbts-fe-terms' );
		var levelInputs = root.querySelectorAll( '[data-role="levels"] .tbt-level-input' );
		var levelNote = role( root, 'level-note' );
		var typeInputs = root.querySelectorAll( '.tbt-type-input' );
		var stack = role( root, 'stack' );
		var stackTerm = role( root, 'stack-term' );
		var stackCount = role( root, 'stack-count' );
		var generateBtn = role( root, 'generate' );
		var generateStatus = role( root, 'generate-status' );
		var spellPanel = role( root, 'spellcheck' );
		var spellList = role( root, 'spellcheck-list' );
		var spellFixBtn = role( root, 'spellcheck-fix' );
		var spellAnywayBtn = role( root, 'spellcheck-anyway' );
		var reviewPanel = role( root, 'review' );
		var reviewBody = role( root, 'review-body' );
		var saveBtn = role( root, 'save' );
		var saveDraftBtn = role( root, 'save-draft' );
		var previewLink = role( root, 'preview' );
		var unpublishBtn = role( root, 'unpublish' );
		var stateLine = role( root, 'state-line' );
		var saveStatus = role( root, 'save-status' );
		var sharePanel = role( root, 'share' );
		var resetRow = role( root, 'reset-row' );
		var resultUrl = role( root, 'result-url' );
		var resultQr = role( root, 'result-qr' );
		var resultOpen = role( root, 'result-open' );
		var resultShortcode = role( root, 'result-shortcode' );

		// The deck being edited, or 0 while building a new one. Everything that
		// differs between the two modes reads this one value.
		var editingId = 0;
		// Set when an edited deck's class could not be shown in the picker —
		// TBT Notes inactive, or the class gone. The save then leaves the
		// deck's class alone instead of detaching it from a class the teacher
		// was never given the chance to see.
		var classUnavailable = false;
		// The saved deck's status ('' before the first save, then 'draft' or
		// 'published') and its student link ('' without a deck page). The
		// whole of Stage 4 is drawn from these two by refreshApprove().
		var deckStatus = '';
		var deckUrl = '';
		// The generate label, kept for the same reason: the spelling check
		// borrows the button while it runs and has to give it back.
		var generateLabel = generateBtn ? generateBtn.textContent : '';
		// Whether what is in the textarea right now has already been through
		// the spelling check — either it came back clean, or the teacher saw
		// the flags and chose to generate anyway.
		var spellingChecked = false;

		// Keep the two editors mounted so changing modes is reversible until save.
		var groups = role( root, 'groups' );
		var categoryEditor = role( root, 'categories-editor' );
		var addCategory = role( root, 'add-category' );
		var limit = Number( categoryEditor.dataset.limit );
		var modes = root.querySelectorAll( '[name="tbts-play-mode"]' );
		var savedMode = '';
		var serial = 0;

		function categoriesMode() {
			return modes[1].checked;
		}

		function refreshGroups() {
			var total = groups.children.length;
			var count = 0;
			Array.from( groups.children ).forEach( function ( group, i ) {
				group.querySelector( '.tbt-label' ).textContent = 'Category ' + ( i + 1 );
				group.querySelectorAll( '.tbts-item input' ).forEach( function ( input ) {
					if ( input.value.trim() ) count++;
				} );
			} );
			addCategory.disabled = total >= 8;
			role( root, 'category-count' ).textContent = total + ' / 8 categories · ' + count + ' / ' + limit + ' cards';
			syncStage4();
		}

		function addItem( group, card ) {
			var item = role( root, 'item-template' ).content.firstElementChild.cloneNode( true );
			group.querySelector( '.tbts-items' ).appendChild( item );
			item.querySelector( 'input' ).value = card.term || '';
			item.querySelector( 'textarea' ).value = card.explanation || '';
			return item.querySelector( 'input' );
		}

		function addGroup( key, name, cards ) {
			var group = role( root, 'category-template' ).content.firstElementChild.cloneNode( true );
			group.dataset.key = key;
			group.querySelector( 'input' ).value = name;
			groups.appendChild( group );
			( cards.length ? cards : [ {} ] ).forEach( function ( card ) { addItem( group, card ); } );
			return group;
		}

		function newGroup() {
			if ( groups.children.length >= 8 ) return;
			var key;
			do { key = 'group_' + ( ++serial ); } while ( groups.querySelector( '[data-key="' + key + '"]' ) );
			var group = addGroup( key, '', [] );
			refreshGroups();
			return group;
		}

		function showMode() {
			var active = categoriesMode();
			categoryEditor.hidden = ! active;
			role( root, 'review-editor' ).hidden = active;
			role( root, 'review-hint' ).hidden = active;
			if ( active && ! groups.children.length ) newGroup();
			if ( ! active ) growAll();
			root.querySelector( '[data-stage="2"]' ).setAttribute( 'data-state', 'active' );
			refreshGroups();
		}
		modes.forEach( function ( input ) {
			input.addEventListener( 'change', function () {
				clearError( root );
				saveStatus.textContent = '';
				showMode();
			} );
		} );
		addCategory.onclick = function () {
			var group = newGroup();
			if ( group ) group.querySelector( 'input' ).focus();
		};
		groups.addEventListener( 'input', refreshGroups );
		groups.addEventListener( 'click', function ( event ) {
			var button = event.target.closest( '[data-action]' );
			if ( ! button ) return;
			var group = button.closest( '.tbts-group' );
			if ( 'add-item' === button.dataset.action ) {
				addItem( group, {} ).focus();
			} else {
				var node = button.closest( '.tbts-item' ) || group;
				var filled = Array.from( node.querySelectorAll( 'input,textarea' ) ).some( function ( field ) {
					return field.value.trim();
				} );
				if ( filled && ! window.confirm( node === group ? 'Remove this category and its cards?' : 'Remove this card?' ) ) return;
				node.remove();
			}
			refreshGroups();
		} );

		function readGroups( status ) {
			var labels = Object.create( null );
			var seen = new Set();
			var cards = [];
			function invalid( field, message ) {
				field.focus();
				field.setCustomValidity( message );
				field.reportValidity();
				field.setCustomValidity( '' );
				return null;
			}
			for ( var group of groups.children ) {
				var field = group.querySelector( 'input' );
				var name = field.value.trim();
				var key = group.dataset.key;
				if ( ! name || seen.has( name.toLowerCase() ) ) return invalid( field, 'Give each category a unique name.' );
				seen.add( name.toLowerCase() );
				labels[key] = name;
				var before = cards.length;
				for ( var item of group.querySelectorAll( '.tbts-item' ) ) {
					var front = item.querySelector( 'input' );
					var term = front.value.trim();
					var explanation = item.querySelector( 'textarea' ).value.trim();
					if ( ! term && explanation ) return invalid( front, 'Add a card front for this explanation.' );
					if ( ! term ) continue;
					if ( cards.length >= limit ) return invalid( front, 'A deck can have up to ' + limit + ' cards.' );
					cards.push( { term: term, explanation: explanation, category_key: key } );
				}
				if ( before === cards.length && 'published' === status ) return invalid( field, 'Add at least one card to each category before publishing.' );
			}
			if ( 'published' === status && seen.size < 2 ) {
				// A type="button" never shows a validity tooltip, so say it in the error area.
				showError( root, 'Add at least two categories before publishing.' );
				addCategory.focus();
				return null;
			}
			return { labels: labels, cards: cards };
		}

		// Categories imports stay in the browser until the teacher saves the deck.
		function csv( name ) { return role( root, 'csv-' + name ); }
		var source = csv( 'source' );
		var readVersion = 0;
		var pending = null;

		function message( text, error ) {
			csv( 'status' ).textContent = text;
			csv( 'status' ).toggleAttribute( 'data-error', !! error );
		}
		function invalidate() {
			pending = null;
			csv( 'apply' ).hidden = true;
			csv( 'table' ).replaceChildren();
			message( '' );
		}
		function closeImport() {
			readVersion++;
			invalidate();
			source.value = '';
			csv( 'file' ).value = '';
			csv( 'method' ).value = 'add';
			csv( 'panel' ).hidden = true;
			csv( 'open' ).setAttribute( 'aria-expanded', 'false' );
		}
		csv( 'open' ).onclick = function () {
			var open = csv( 'panel' ).hidden;
			csv( 'panel' ).hidden = ! open;
			this.setAttribute( 'aria-expanded', String( open ) );
			if ( open ) source.focus();
		};
		csv( 'cancel' ).onclick = closeImport;
		source.oninput = function () { readVersion++; invalidate(); };
		csv( 'method' ).onchange = invalidate;
		groups.addEventListener( 'input', invalidate );
		groups.addEventListener( 'click', function ( e ) {
			if ( e.target.closest( 'button' ) ) invalidate();
		} );
		addCategory.addEventListener( 'click', invalidate );

		// The first unquoted separator establishes the dialect for the entire file.
		function parseRows( raw ) {
			if ( raw.length > 1048576 ) throw Error( 'Use a file or paste under 1 MB.' );
			var text = raw.replace( /^\uFEFF/, '' ).replace( /\r\n?/g, '\n' );
			if ( /[\u0000\uFFFD]/.test( text ) ) throw Error( 'Use a UTF-8 text file.' );
			var rows = [], fields = [], value = '', quoted = false, closed = false, line = 1, start = 1;
			var separator = '';
			// Prefer a spreadsheet tab over punctuation inside an unquoted first column.
			var first = text.trimStart().split( '\n', 1 )[0].replace( /"(?:[^"]|"")*"/g, '' );
			if ( first.includes( '\t' ) ) separator = '\t';
			for ( var i = 0; i <= text.length; i++ ) {
				var ch = i === text.length ? '\n' : text[i];
				if ( quoted ) {
					if ( '"' === ch ) {
						if ( '"' === text[i+1] ) { value += '"'; i++; }
						else { quoted = false; closed = true; }
					} else {
						if ( '\n' === ch ) line++;
						value += ch;
					}
					continue;
				}
				if ( ! separator && ',;\t'.includes( ch ) ) separator = ch;
				if ( fields.length >= 3 && ch === separator ) throw Error( 'Too many columns on line ' + start + '. Quote text containing separators.' );
				if ( ch === separator || '\n' === ch ) {
					fields.push( value.trim() );
					value = '';
					closed = false;
					if ( '\n' === ch ) {
						if ( fields.some( Boolean ) ) rows.push( { line: start, fields: fields } );
						if ( rows.length > limit + 1 ) throw Error( 'Import up to ' + limit + ' rows at a time.' );
						fields = [];
						start = ++line;
					}
				} else if ( closed ) {
					if ( ! /\s/.test( ch ) ) throw Error( 'Line ' + line + ' has text after a closing quote.' );
				} else if ( '"' === ch && ! value ) {
					quoted = true;
				} else {
					value += ch;
				}
			}
			if ( quoted ) throw Error( 'Unclosed quote starting on line ' + start + '.' );
			if ( rows.length ) {
				var header = rows[0].fields.map( function ( s ) { return s.toLowerCase(); } ).join( ',' );
				if ( rows[0].fields.length > 1 && ( header === 'item,category' || header === 'item,category,explanation' ) ) rows.shift();
				else if ( header.startsWith( 'item,category,' ) || header.startsWith( 'category,item' ) ) {
					throw Error( 'Use the header item,category,explanation in that order.' );
				}
			}
			if ( ! rows.length ) throw Error( 'Choose a CSV file or paste some cards first.' );
			return rows;
		}

		// Protect formula-like values when the CSV is opened in spreadsheet software.
		function escapeCell( s ) {
			if ( /^[=+\-@']/.test( s ) ) s = "'" + s;
			return '"' + s.replace( /"/g, '""' ) + '"';
		}
		function download( rows, filename ) {
			var lines = rows.map( function ( row ) { return row.map( escapeCell ).join( ',' ); } );
			var blob = new Blob( [ '\uFEFFitem,category,explanation\r\n' + lines.join( '\r\n' ) + '\r\n' ], { type: 'text/csv;charset=utf-8' } );
			var a = document.createElement( 'a' );
			a.href = URL.createObjectURL( blob );
			a.download = filename;
			document.body.appendChild( a );
			a.click();
			a.remove();
			setTimeout( function () { URL.revokeObjectURL( a.href ); }, 30000 );
		}
		csv( 'template' ).onclick = function () {
			download( [ [ 'a promise', 'MAKE', 'Make a promise' ], [ 'your homework', 'DO', 'Do your homework' ], [ 'a break', 'TAKE', 'Take a break' ] ], 'swipe-template.csv' );
		};
		csv( 'export' ).onclick = function () {
			var data = readGroups( 'draft' );
			if ( ! data ) return;
			if ( ! data.cards.length ) return message( 'Add cards before exporting.', true );
			download( data.cards.map( function ( card ) {
				return [ card.term, data.labels[card.category_key], card.explanation ];
			} ), ( titleInput.value.trim() || 'swipe' ).replace( /[\\/:*?"<>|]/g, '-' ) + '.csv' );
			message( 'Exported ' + data.cards.length + ' cards. Empty categories are omitted.' );
		};

		function fold( s ) { return s.trim().normalize( 'NFC' ).toLowerCase(); }
		function snapshot() {
			return JSON.stringify( Array.from( groups.children, function ( group ) {
				return [ group.dataset.key, Array.from( group.querySelectorAll( 'input,textarea' ), function ( el ) { return el.value; } ) ];
			} ) );
		}
		function previewRows() {
			invalidate();
			try {
				var rows = parseRows( source.value );
				var replace = 'replace' === csv( 'method' ).value;
				var labels = new Map(), existing = new Map(), additions = [], skipped = 0, total = 0, errors = 0;
				if ( ! replace ) {
					for ( var group of groups.children ) {
						var name = group.querySelector( 'input' ).value.trim();
						if ( ! name && ! Array.from( group.querySelectorAll( 'input,textarea' ) ).some( function ( el ) { return el.value.trim(); } ) ) continue;
						if ( ! name || labels.has( fold( name ) ) ) throw Error( 'Name each existing category uniquely before adding cards.' );
						labels.set( fold( name ), group );
						for ( var item of group.querySelectorAll( '.tbts-item' ) ) {
							var term = item.querySelector( 'input' ).value.trim();
							if ( ! term ) continue;
							total++;
							existing.set( fold( term ), [ fold( name ), item.querySelector( 'textarea' ).value.trim() ] );
						}
					}
				}
				var table = document.createElement( 'table' );
				table.innerHTML = '<thead><tr><th>Line</th><th>Item</th><th>Category</th><th>Explanation</th><th>Result</th></tr></thead>';
				var body = table.createTBody();
				rows.forEach( function ( row ) {
					var cells = row.fields.map( function ( cell ) { return cell.replace( /^'(?=[=+\-@'])/, '' ); } );
					var front = cells[0], label = cells[1] || '', back = cells[2] || '';
					var id = fold( front ), key = fold( label ), previous = existing.get( id );
					var issue = '', status = 'Add';
					if ( cells.length < 2 || cells.length > 3 ) issue = 'Expected 2 or 3 columns';
					else if ( ! front || ! label ) issue = 'Missing item or category';
					else if ( /[\r\n]/.test( front + label ) ) issue = 'Only explanations can span lines';
					else if ( front.length > 190 || label.length > 60 ) issue = 'Item over 190 or category over 60 characters';
					else if ( previous && previous[0] !== key ) issue = 'Conflicting category';
					else if ( previous && previous[1] !== back ) issue = 'Conflicting explanation';
					else if ( previous ) { skipped++; status = 'Skip duplicate'; }
					else {
						if ( ! labels.has( key ) ) labels.set( key, null );
						existing.set( id, [ key, back ] );
						additions.push( { term: front, name: label, explanation: back } );
					}
					var tr = body.insertRow();
					if ( issue ) { errors++; tr.dataset.error = 'true'; }
					[ row.line, front, label, back, issue || status ].forEach( function ( cell ) { tr.insertCell().textContent = cell; } );
				} );
				csv( 'table' ).appendChild( table );
				if ( errors ) throw Error( 'Correct ' + errors + ' flagged row(s) and preview again.' );
				if ( labels.size > 8 ) throw Error( 'This would create ' + labels.size + ' categories. The maximum is 8.' );
				if ( total + additions.length > limit ) throw Error( 'This would exceed the deck limit of ' + limit + ' cards.' );
				message( additions.length + ' new cards · ' + skipped + ' duplicates skipped · ' + labels.size + ' categories after import.' +
					( labels.size < 2 ? ' Add more categories before publishing.' : '' ) );
				if ( ! additions.length ) return;
				pending = { before: snapshot(), replace: replace, rows: additions, labels: labels };
				csv( 'apply' ).hidden = false;
			} catch ( error ) { message( error.message, true ); }
		}
		csv( 'preview' ).onclick = previewRows;
		csv( 'file' ).onchange = async function () {
			var file = this.files[0], ticket = ++readVersion;
			this.value = '';
			if ( ! file ) return;
			invalidate();
			source.value = '';
			if ( file.size > 1048576 ) return message( 'Choose a file under 1 MB.', true );
			try {
				var raw = await file.text();
				if ( ticket !== readVersion ) return;
				source.value = raw;
				previewRows();
			} catch ( error ) {
				if ( ticket === readVersion ) message( 'Could not read the file. Try pasting the rows.', true );
			}
		};
		csv( 'apply' ).onclick = function () {
			if ( ! pending || snapshot() !== pending.before ) return previewRows();
			if ( pending.replace && groups.querySelector( 'input' ) &&
				! window.confirm( 'Replace all categories and cards in this editor? Save the deck separately to keep the changes.' ) ) return;
			if ( pending.replace ) groups.replaceChildren();
			else Array.from( groups.children ).forEach( function ( group ) {
				if ( ! group.querySelector( 'input' ).value.trim() ) group.remove();
			} );
			pending.rows.forEach( function ( row ) {
				var key = fold( row.name ), group = pending.labels.get( key );
				if ( ! group ) {
					group = newGroup();
					group.querySelector( 'input' ).value = row.name;
					pending.labels.set( key, group );
				}
				var blank = Array.from( group.querySelectorAll( '.tbts-item' ) ).find( function ( item ) {
					return ! item.querySelector( 'input' ).value.trim() && ! item.querySelector( 'textarea' ).value.trim();
				} );
				if ( blank ) {
					blank.querySelector( 'input' ).value = row.term;
					blank.querySelector( 'textarea' ).value = row.explanation;
				} else addItem( group, row );
			} );
			var count = pending.rows.length;
			closeImport();
			refreshGroups();
			saveStatus.textContent = '';
			message( 'Imported ' + count + ' cards. Review them below, then save your deck.' );
		};

		function ai( name ) { return role( root, 'ai-' + name ); }
		var aiVersion = 0;
		var suggestions = [];
		function clearSuggestions() {
			suggestions = [];
			ai( 'results' ).replaceChildren();
			ai( 'review' ).hidden = true;
			ai( 'status' ).textContent = '';
		}
		function resetAI() {
			aiVersion++;
			clearSuggestions();
			ai( 'panel' ).open = false;
			ai( 'task' ).value = 'topic';
			[ 'items', 'topic', 'labels' ].forEach( function ( key ) { ai( key ).value = ''; } );
			[ 'groups', 'count' ].forEach( function ( key ) { ai( key ).value = ai( key ).defaultValue; } );
			ai( 'generate' ).disabled = false;
			showAI();
		}
		function aiLines( text ) {
			return text.split( /\r?\n/ ).map( function ( line ) { return line.trim(); } ).filter( Boolean );
		}
		function showAI() {
			var task = ai( 'task' ).value;
			ai( 'label-wrap' ).hidden = task === 'topic';
			ai( 'item-wrap' ).hidden = task !== 'sort';
			ai( 'suggest' ).hidden = task !== 'sort';
			ai( 'optional' ).hidden = task === 'topic';
			ai( 'count-wrap' ).hidden = task === 'sort';
			ai( 'group-wrap' ).hidden = task === 'fill' || ( task === 'sort' && !! ai( 'labels' ).value.trim() );
			ai( 'level' ).value = currentLevel();
			ai( 'type' ).value = currentType();
		}
		ai( 'panel' ).ontoggle = showAI;
		ai( 'labels' ).oninput = showAI;
		ai( 'task' ).onchange = function () {
			if ( ! ai( 'labels' ).value.trim() ) {
				ai( 'labels' ).value = Array.from( groups.children, function ( group ) {
					return group.querySelector( 'input' ).value.trim();
				} ).filter( Boolean ).join( '\n' );
			}
			showAI();
		};
		ai( 'level' ).onchange = function () {
			setLevel( this.value );
			levelChosenByHand = true;
			showLevelNote( '' );
		};
		ai( 'type' ).onchange = function () { setType( this.value ); };
		ai( 'discard' ).onclick = clearSuggestions;
		ai( 'generate' ).onclick = async function () {
			var task = ai( 'task' ).value;
			var labels = task === 'topic' ? [] : aiLines( ai( 'labels' ).value );
			var items = task === 'sort' ? aiLines( ai( 'items' ).value ) : [];
			var count = task === 'sort' ? items.length : Number( ai( 'count' ).value );
			var n = labels.length || Number( ai( 'groups' ).value );
			var topic = ai( 'topic' ).value.trim();
			var status = ai( 'status' );
			if ( task === 'topic' && ! topic ) {
				status.textContent = 'Enter a topic or instructions.';
				ai( 'topic' ).focus();
				return;
			}
			if ( ! Number.isInteger( n ) || n < 2 || n > 8 || ( task === 'fill' && ! labels.length ) ||
				new Set( labels.map( fold ) ).size !== labels.length ) {
				status.textContent = 'Choose 2 to 8 distinct categories.';
				return;
			}
			var min = task === 'sort' && labels.length ? 1 : n;
			if ( ! Number.isInteger( count ) || count < min || count > Number( ai( 'count' ).max ) ) {
				status.textContent = 'Use between ' + min + ' and ' + ai( 'count' ).max + ' cards.';
				return;
			}
			if ( suggestions.length && ! window.confirm( 'Generate a new set of suggestions? This replaces the previous suggestions if successful.' ) ) return;
			var ticket = ++aiVersion;
			this.disabled = true;
			status.textContent = 'Generating ' + count + ' cards…';
			try {
				var data = await request( 'generate-categories', { method: 'POST', body: {
					task: task, topic: topic, labels: labels.join( '\n' ), items: items.join( '\n' ),
					count: count, groups: n, level: ai( 'level' ).value, english_type: ai( 'type' ).value
				} } );
				if ( ticket !== aiVersion ) return;
				if ( ! Array.isArray( data.cards ) || ! data.cards.length ) throw Error( 'No cards returned.' );
				clearSuggestions();
				suggestions = data.cards;
				suggestions.forEach( function ( card ) {
					var row = document.createElement( 'div' );
					row.className = 'tbts-ai-row';
					var title = document.createElement( 'strong' );
					title.textContent = card.item + ' → ' + card.category;
					row.appendChild( title );
					if ( card.uncertain ) {
						var flag = document.createElement( 'mark' );
						flag.textContent = 'Check this answer';
						row.append( flag, ' ' );
					}
					row.append( card.explanation );
					ai( 'results' ).appendChild( row );
				} );
				status.textContent = suggestions.length + ' suggestions. Check the answers, then preview and edit the rows before importing.' +
					( Number.isInteger( data.remaining ) ? ' Generations left today: ' + data.remaining : '' );
				ai( 'review' ).hidden = false;
			} catch ( error ) {
				if ( ticket === aiVersion ) status.textContent = error.message || 'Generation failed. Please try again.';
			} finally {
				if ( ticket === aiVersion ) this.disabled = false;
			}
		};
		ai( 'use' ).onclick = function () {
			if ( source.value.trim() && ! window.confirm( 'Replace the text in the import preview? Your deck will stay unchanged.' ) ) return;
			closeImport();
			source.value = 'item,category,explanation\n' + suggestions.map( function ( card ) {
				return [ card.item, card.category, card.explanation ].map( escapeCell ).join( ',' );
			} ).join( '\n' );
			csv( 'panel' ).hidden = false;
			csv( 'open' ).setAttribute( 'aria-expanded', 'true' );
			previewRows();
			source.focus();
		};

		terms.addEventListener( 'input', updateCount );
		// Edited text is unchecked text. Any keystroke retires both the last
		// verdict and the panel showing it.
		terms.addEventListener( 'input', function () {
			spellingChecked = false;
			hideSpellcheck();
		} );
		updateCount();

		/* ------------------------------------------------------------ *
		 * Deck type
		 *
		 * An open deck has no class and no lesson. The two controls are
		 * disabled and dimmed rather than hidden, so the stage keeps its
		 * height and nothing under the teacher's cursor moves.
		 * ------------------------------------------------------------ */

		/**
		 * Bring Stage 4 in line with the saved state, per
		 * docs/APPROVE-AND-SHARE-STANDARD.md §2: the state line, which of the
		 * four actions show, the publish button's label, Preview's target,
		 * and — published with a link only — the share panel and "Create
		 * another deck" below the stage.
		 *
		 * @return {boolean} Whether the share panel is showing.
		 */
		function refreshApprove() {
			var saved = !! editingId && '' !== deckStatus;
			var published = saved && 'published' === deckStatus;
			var live = published && '' !== deckUrl;

			if ( stateLine ) {
				stateLine.textContent = ! saved ? i18n.stateNew : ( published ? i18n.statePublished : i18n.stateDraft );
			}
			if ( saveDraftBtn ) {
				saveDraftBtn.hidden = published;
			}
			if ( previewLink ) {
				// Even a published preview must stay out of student attempts.
				var target = deckUrl ? previewHref( deckUrl ) : '';
				previewLink.hidden = ! saved || ! target;
				previewLink.href = target || '#';
			}
			if ( saveBtn ) {
				saveBtn.textContent = published ? i18n.saveChanges : i18n.approvePublish;
			}
			if ( unpublishBtn ) {
				unpublishBtn.hidden = ! published;
			}
			// Discard is for drafts alone: deleting a published deck lives in
			// the library, where the row it removes is in view.
			if ( discardBtn ) {
				discardBtn.hidden = ! ( saved && ! published && libraryUrl );
			}

			if ( live ) {
				resultUrl.value = deckUrl;
				renderQr( resultQr, deckUrl );
				if ( resultOpen ) {
					resultOpen.href = deckUrl;
				}
				if ( resultShortcode ) {
					resultShortcode.value = lessonShortcode( deckUrl );
				}
			}
			sharePanel.hidden = ! live;
			if ( resetRow ) {
				resetRow.hidden = ! live;
			}
			syncStage4();
			return live;
		}

		/** [tbt_swipe deck="<slug>"], the slug read from the deck link's own deck=. */
		function lessonShortcode( url ) {
			try {
				var slug = new URL( url, window.location.href ).searchParams.get( 'deck' ) || '';
				return /^[A-Za-z0-9]{12}$/.test( slug ) ? '[tbt_swipe deck="' + slug + '"]' : '';
			} catch ( e ) {
				return '';
			}
		}

		/** The deck link with &preview=1, which deck.js sends to the owner-only route. */
		function previewHref( url ) {
			try {
				var u = new URL( url, window.location.href );
				u.searchParams.set( 'preview', '1' );
				return u.toString();
			} catch ( e ) {
				return '';
			}
		}

		/* Stage 4 holds the save buttons, so it is never "waiting" once there
		   is a card to save. */
		function syncStage4() {
			var stage = root.querySelector( '[data-stage="4"]' );
			if ( ! stage ) {
				return;
			}
			var hasCards = categoriesMode() ? groups.children.length > 0 : ! reviewPanel.hidden && reviewBody.children.length > 0;
			stage.setAttribute( 'data-state', hasCards ? ( 'published' === deckStatus ? 'done' : 'active' ) : 'waiting' );
		}

		function setBusy( busy ) {
			modes.forEach( function ( input ) { input.disabled = busy; } );
			[ saveDraftBtn, saveBtn, unpublishBtn ].forEach( function ( button ) {
				if ( button ) {
					button.disabled = busy;
				}
			} );
			// An <a> cannot be disabled, so it is taken out of reach instead.
			if ( previewLink ) {
				if ( busy ) {
					previewLink.setAttribute( 'aria-disabled', 'true' );
					previewLink.style.pointerEvents = 'none';
				} else {
					previewLink.removeAttribute( 'aria-disabled' );
					previewLink.style.pointerEvents = '';
				}
			}
		}

		function currentDeckType() {
			var chosen = root.querySelector( '[data-role="deck-type"] input[type="radio"]:checked' );
			return chosen && 'open' === chosen.value ? 'open' : 'class';
		}

		function setDeckType( type ) {
			Array.prototype.forEach.call( deckTypeInputs, function ( input ) {
				input.checked = input.value === ( 'open' === type ? 'open' : 'class' );
			} );
		}

		/**
		 * Match the class/lesson controls to the chosen deck type.
		 *
		 * @param {boolean} keepValues Leave the current class and lesson in
		 *                             place — only ever true while restoring a
		 *                             saved class deck for editing.
		 */
		function applyDeckType( keepValues ) {
			var open = 'open' === currentDeckType();

			if ( ! keepValues && open ) {
				// Nothing half-chosen is left behind to be submitted, or to
				// reappear if the teacher switches back.
				if ( classInput ) {
					classInput.value = '';
				}
				setClass( '' );
				if ( lessonSelect ) {
					resetLessons();
				}
				if ( lessonWrap ) {
					lessonWrap.hidden = true;
				}
				if ( classHint ) {
					classHint.hidden = true;
				}
			}

			if ( classPair ) {
				classPair.classList.toggle( 'is-off', open );
			}
			[ classInput, lessonSelect ].forEach( function ( field ) {
				if ( field ) {
					field.disabled = open;
				}
			} );
		}

		Array.prototype.forEach.call( deckTypeInputs, function ( input ) {
			input.addEventListener( 'change', function () {
				applyDeckType( false );
			} );
		} );
		applyDeckType( false );

		/* Which face the students see first. Term unless the deck says
		   otherwise, matching the server's default. */
		function currentFrontFace() {
			var chosen = root.querySelector( '[data-role="front-face"] input[type="radio"]:checked' );
			return chosen && 'translation' === chosen.value ? 'translation' : 'term';
		}

		function setFrontFace( face ) {
			Array.prototype.forEach.call( frontFaceInputs, function ( input ) {
				input.checked = input.value === ( 'translation' === face ? 'translation' : 'term' );
			} );
		}

		function lines() {
			return terms.value.split( /\r?\n/ ).map( function ( line ) {
				return line.trim();
			} ).filter( Boolean );
		}

		function lineCount() {
			return lines().length;
		}

		/**
		 * The preview stack is the only word counter on the page — it shows the
		 * count, the first card's term and the empty state from one read of the
		 * textarea, so there is nothing for a second counter to disagree with.
		 *
		 * The count is a pre-check only — the server enforces the real cap.
		 */
		function updateCount() {
			var list = lines();
			var n = list.length;

			if ( stackCount ) {
				stackCount.textContent = n;
				stackCount.classList.toggle( 'is-over', n > cfg.maxTerms );
			}
			if ( stackTerm ) {
				stackTerm.textContent = n ? list[ 0 ] : i18n.stackEmpty;
			}
			if ( stack ) {
				stack.setAttribute( 'data-empty', n ? 'false' : 'true' );
			}
		}

		/**
		 * Where the teacher is in the flow. All three stages are always in the
		 * DOM; only their data-state changes, and the CSS does the rest.
		 *
		 * @param {string} first  State for stage 1.
		 * @param {string} second State for stage 2.
		 * @param {string} third  State for stage 3.
		 */
		function setStages( first, second, third ) {
			[ first, first, second, third ].forEach( function ( state, index ) {
				var stage = root.querySelector( '[data-stage="' + ( index + 1 ) + '"]' );
				if ( stage ) {
					stage.setAttribute( 'data-state', state );
				}
			} );
			syncStage4();
		}

		/*
		 * A deck attached to a class must name a lesson, so choosing a class
		 * loads that class's lessons and picks the newest one straight away.
		 * Mandatory should not mean an extra click: the lesson a teacher wants
		 * is nearly always the one they just taught.
		 *
		 * "No class" stays the default and needs no lesson — only the class →
		 * lesson pairing is required.
		 *
		 * Lessons load only for a class the server agrees this user owns.
		 */
		/**
		 * The class the typed text stands for.
		 *
		 * The datalist hands back a name, so the id it means is looked up here.
		 * A name that matches nothing resolves to no class — deliberately, so a
		 * half-typed name can never attach a deck to the wrong class.
		 *
		 * @param {string} text What the teacher typed.
		 * @return {HTMLOptionElement|null} The matching entry, if there is one.
		 */
		function classOptionFor( text ) {
			var wanted = ( text || '' ).trim().toLowerCase();
			var found = null;

			if ( ! wanted || ! classList ) {
				return null;
			}

			classList.querySelectorAll( 'option' ).forEach( function ( option ) {
				if ( ! found && option.value.trim().toLowerCase() === wanted ) {
					found = option;
				}
			} );

			return found;
		}

		/**
		 * The datalist entry for a class ID, for the reverse lookup edit mode
		 * needs: the deck stores an id, the field shows a name.
		 *
		 * @param {number|string} id Class ID.
		 * @return {HTMLOptionElement|null}
		 */
		function classOptionById( id ) {
			if ( ! classList || ! id ) {
				return null;
			}
			return classList.querySelector( 'option[data-id="' + String( id ).replace( /[^0-9]/g, '' ) + '"]' );
		}

		function setClass( id ) {
			if ( classIdField ) {
				classIdField.value = id || '';
			}
		}

		/* ------------------------------------------------------------ *
		 * Level picker
		 *
		 * Precedence, highest first: a manual choice, a class suggestion, the
		 * band the teacher last generated with, B1. The last two are already
		 * settled — the server checked the radio before the page was sent — so
		 * only the first two are decided here.
		 * ------------------------------------------------------------ */

		// Set once the teacher touches the picker, and never unset. A class
		// chosen afterwards must not quietly undo a deliberate choice: the
		// teacher knows something about this deck that the class average does
		// not.
		var levelChosenByHand = false;

		function currentLevel() {
			var chosen = root.querySelector( '[data-role="levels"] .tbt-level-input:checked' );
			return chosen ? chosen.value : '';
		}

		function setLevel( band ) {
			ai( 'level' ).value = band;
			Array.prototype.forEach.call( levelInputs, function ( input ) {
				input.checked = input.value === band;
			} );
		}

		/* The type of English, alongside the level. No chosenByHand flag and no
		   note: nothing suggests a type, so there is nothing that could talk
		   over the teacher's choice and nothing to explain where it came from. */
		function currentType() {
			var chosen = root.querySelector( '.tbt-type-input:checked' );
			return chosen ? chosen.value : '';
		}

		function setType( type ) {
			Array.prototype.forEach.call( typeInputs, function ( input ) {
				input.checked = input.value === type;
			} );
		}

		function showLevelNote( text ) {
			if ( ! levelNote ) {
				return;
			}
			levelNote.textContent = text || '';
			levelNote.hidden = ! text;
		}

		Array.prototype.forEach.call( levelInputs, function ( input ) {
			input.addEventListener( 'change', function () {
				levelChosenByHand = true;
				// The note explains where a suggested value came from, so it
				// stops being true the moment the teacher overrides it.
				showLevelNote( '' );
			} );
		} );

		/**
		 * Ask what level this class suggests, and take it unless the teacher
		 * has already chosen one by hand.
		 *
		 * Every "no idea" answer — no TBT Students, no students, no levels —
		 * comes back as suggested: null and leaves the picker exactly as it is.
		 * A failed request is treated the same way and stays silent: the
		 * teacher asked for a class, not for a level, and the picker already
		 * holds a usable value.
		 *
		 * @param {string} classId The class just chosen.
		 */
		function suggestLevelFor( classId ) {
			if ( ! levelInputs.length || levelChosenByHand ) {
				return;
			}

			request( 'classes/' + encodeURIComponent( classId ) + '/level' ).then( function ( data ) {
				if ( levelChosenByHand || ! data || ! data.suggested ) {
					return;
				}
				// The lessons request runs alongside this one and can drop the
				// class before this answer lands — a class with no lessons is
				// taken back out of play. A suggestion for a class that is no
				// longer chosen is not this deck's suggestion.
				if ( classIdField && classIdField.value !== String( classId ) ) {
					return;
				}
				setLevel( data.suggested );
				showLevelNote( data.note );
			} ).catch( function () {} );
		}

		/**
		 * Attach the deck to a class and load that class's lessons.
		 *
		 * Shared by the picker and by edit mode, so a deck reopened for editing
		 * lands in exactly the state the teacher left it in — including a class
		 * that has since lost its lessons, which is taken out of play here in
		 * both directions rather than only when typed.
		 *
		 * @param {HTMLOptionElement} option   Datalist entry for the class.
		 * @param {string}            classId  Class ID.
		 * @param {Object}            settings suggest: ask for a level for this
		 *                                     class; lessonId: the lesson to
		 *                                     select instead of the newest.
		 */
		function attachClass( option, classId, settings ) {
			var opts = settings || {};

			setClass( classId );
			if ( opts.suggest ) {
				suggestLevelFor( classId );
			}

			request( 'classes/' + encodeURIComponent( classId ) + '/lessons' ).then( function ( data ) {
				var lessons = data.lessons || [];

				if ( ! lessons.length ) {
					// Nothing to attach to. Say so, and take the class back
					// out of play rather than leaving a selection that
					// cannot be saved and does not explain itself.
					markClassLessonless( option );
					lessonWrap.hidden = true;
					classInput.value = '';
					setClass( '' );
					// The class is out of play, so a note crediting it
					// would name a class the teacher can no longer see.
					showLevelNote( '' );
					showError( root, i18n.classNoLessons );
					return;
				}

				// The route returns lessons newest-first; option 0 is the
				// most recent, so no client-side sorting is involved.
				lessonSelect.innerHTML = '';
				lessons.forEach( function ( lesson ) {
					var entry = document.createElement( 'option' );
					entry.value = lesson.id;
					entry.textContent = lesson.title;
					lessonSelect.appendChild( entry );
				} );
				lessonSelect.selectedIndex = 0;
				if ( opts.lessonId ) {
					// The deck's own lesson, when it is still one of the
					// class's. A lesson deleted since falls back to the
					// newest, which is what a new deck would get.
					lessonSelect.value = String( opts.lessonId );
					if ( '' === lessonSelect.value ) {
						lessonSelect.selectedIndex = 0;
					}
				}
				lessonWrap.hidden = false;
			} ).catch( function ( error ) {
				lessonWrap.hidden = true;
				setClass( '' );
				showLevelNote( '' );
				showError( root, error.message );
			} );
		}

		/**
		 * The lesson the deck is on, as the list chip spells it — or '' when
		 * the deck is on no lesson at all.
		 *
		 * @return {string}
		 */
		function lessonLabel() {
			if ( ! lessonSelect || ! classIdField || ! classIdField.value ) {
				return '';
			}
			var chosen = lessonSelect.options[ lessonSelect.selectedIndex ];
			return chosen && chosen.value ? chosen.textContent : '';
		}

		if ( classInput && lessonSelect && lessonWrap ) {
			// 'change' rather than 'input': it fires both when a suggestion is
			// picked and when the field is left, so the lessons load once
			// instead of on every keystroke.
			classInput.addEventListener( 'change', function () {
				var typed = classInput.value.trim();
				var option = classOptionFor( typed );
				var classId = option ? option.getAttribute( 'data-id' ) : '';

				resetLessons();
				lessonWrap.hidden = true;
				setClass( '' );
				if ( classHint ) {
					classHint.hidden = true;
				}
				// The note names a class. With no class resolved there is
				// nothing for it to name, whatever the picker is showing.
				showLevelNote( '' );

				if ( ! typed ) {
					return;
				}

				if ( ! option ) {
					// Typed, but not one of this teacher's classes. Say so
					// rather than silently saving the deck unattached.
					if ( classHint ) {
						classHint.hidden = false;
					}
					return;
				}

				if ( option.hasAttribute( 'data-lessonless' ) ) {
					classInput.value = '';
					showError( root, i18n.classNoLessons );
					return;
				}

				attachClass( option, classId, { suggest: true } );
			} );
		}

		/**
		 * Take a class with no lessons out of the picker, so the teacher cannot
		 * land on it again and wonder why saving fails.
		 *
		 * The entry keeps its place in the list, renamed so the reason is
		 * visible, and is flagged so picking it again explains itself instead
		 * of quietly resolving to a class that cannot be saved.
		 *
		 * @param {HTMLOptionElement} option Entry for the class that came back empty.
		 */
		function markClassLessonless( option ) {
			option.setAttribute( 'data-lessonless', '' );
			if ( option.value.indexOf( i18n.noLessonsSuffix ) === -1 ) {
				option.value = option.value.trim() + ' ' + i18n.noLessonsSuffix;
			}
		}

		/* The empty first option exists only until a class is chosen. */
		function resetLessons() {
			lessonSelect.innerHTML = '';
			var blank = document.createElement( 'option' );
			blank.value = '';
			lessonSelect.appendChild( blank );
		}

		/**
		 * Generate is a two-step press while the text is unchecked: the
		 * spelling check runs first, and only a clean list — or a teacher who
		 * has seen the flags and pressed on — reaches the generator.
		 *
		 * The check advises. Every way it can fail, including not answering at
		 * all, falls through to generating: a courtesy pass must never be the
		 * reason a teacher does not get their cards.
		 */
		generateBtn.addEventListener( 'click', function () {
			clearError( root );

			var n = lineCount();
			if ( 0 === n ) {
				showError( root, i18n.noTerms );
				return;
			}
			if ( n > cfg.maxTerms ) {
				showError( root, i18n.tooMany );
				return;
			}

			if ( spellingChecked ) {
				runGenerate();
				return;
			}

			hideSpellcheck();
			generateBtn.disabled = true;
			generateBtn.textContent = i18n.checking;

			request( 'check-terms', { method: 'POST', body: { terms: terms.value } } ).then( function ( data ) {
				var flags = ( data && data.flags ) || [];

				generateBtn.disabled = false;
				generateBtn.textContent = generateLabel;

				// Nothing to say about a correctly typed list. Silence is the
				// reward: no message, no extra click.
				if ( ! flags.length ) {
					spellingChecked = true;
					runGenerate();
					return;
				}

				showSpellcheck( flags );
			}, function () {
				generateBtn.disabled = false;
				generateBtn.textContent = generateLabel;
				// The check failed, not the generation. Say nothing about it
				// and go on to the part the teacher actually asked for, which
				// reports its own errors. Rejection handler rather than a
				// trailing .catch(), so a fault in the branch above cannot
				// come back through here and generate a second time.
				runGenerate();
			} );
		} );

		/**
		 * List the flagged words beside their suggestions and stop.
		 *
		 * Nothing is written into the textarea: replacing a word for the
		 * teacher means finding a substring in free text they may have changed
		 * since, and getting that wrong destroys what they typed.
		 *
		 * @param {Array} flags Zero-based index and suggestion per suspect item.
		 */
		function showSpellcheck( flags ) {
			var typed = lines();

			spellList.innerHTML = '';

			flags.forEach( function ( flag ) {
				var word = typed[ flag.index ];
				if ( undefined === word ) {
					return;
				}

				var row = document.createElement( 'li' );
				var was = document.createElement( 'span' );
				var now = document.createElement( 'span' );

				was.className = 'tbt-spellcheck-was';
				was.textContent = word;
				now.className = 'tbt-spellcheck-now';
				now.textContent = flag.suggestion;

				row.appendChild( was );
				row.appendChild( document.createTextNode( ' → ' ) );
				row.appendChild( now );
				spellList.appendChild( row );
			} );

			// Every flag pointed at a line that is no longer there. An empty
			// panel would stop the teacher for nothing.
			if ( ! spellList.children.length ) {
				spellingChecked = true;
				runGenerate();
				return;
			}

			spellPanel.hidden = false;
			spellPanel.scrollIntoView( { behavior: 'smooth', block: 'center' } );
		}

		function hideSpellcheck() {
			if ( ! spellPanel ) {
				return;
			}
			spellPanel.hidden = true;
			spellList.innerHTML = '';
		}

		if ( spellFixBtn ) {
			// Closes the panel and gets out of the way. The teacher does the
			// editing.
			spellFixBtn.addEventListener( 'click', function () {
				hideSpellcheck();
				terms.focus();
			} );
		}

		if ( spellAnywayBtn ) {
			spellAnywayBtn.addEventListener( 'click', function () {
				// They have seen the flags and stand by what they typed. Until
				// the text changes, Generate goes straight through.
				spellingChecked = true;
				hideSpellcheck();
				runGenerate();
			} );
		}

		function runGenerate() {
			generateBtn.disabled = true;
			generateStatus.textContent = i18n.generating;

			// The class goes with the terms so a one-to-one deck can be shaped by
			// that student's profile. Only the id travels: the server owns the
			// class check and the profile lookup, and the text never comes here.
			request( 'generate', { method: 'POST', body: {
				terms: terms.value,
				level: currentLevel(),
				english_type: currentType(),
				class_id: classIdField ? classIdField.value : ''
			} } ).then( function ( data ) {
				generateBtn.disabled = false;
				generateStatus.textContent = '';
				// A fresh deck starts from the generated cards. An edit adds to
				// the deck's existing ones: generating two more words there is
				// how a teacher extends a deck, not how they throw it away.
				if ( ! editingId ) {
					reviewBody.innerHTML = '';
				}
				( data.cards || [] ).forEach( addRow );
				reviewPanel.hidden = false;
				// Rows built inside a hidden panel all measure zero, so the
				// example fields only get their true height once it is shown.
				growAll();
				setStages( 'done', 'active', 'waiting' );
				reviewPanel.scrollIntoView( { behavior: 'smooth', block: 'start' } );
			} ).catch( function ( error ) {
				generateBtn.disabled = false;
				generateStatus.textContent = '';
				showError( root, error.message );
			} );
		}

		/**
		 * An example sentence is never truncated: the field grows to fit it.
		 *
		 * scrollHeight covers the content and the padding but not the border,
		 * and the reset makes every field border-box, so the border has to be
		 * added back or the last line is clipped by a couple of pixels.
		 *
		 * @param {HTMLTextAreaElement} el Example field.
		 */
		function grow( el ) {
			el.style.height = 'auto';
			el.style.height = ( el.scrollHeight + ( el.offsetHeight - el.clientHeight ) ) + 'px';
		}

		function growAll() {
			reviewBody.querySelectorAll( '[data-field="example"]' ).forEach( grow );
		}

		// A narrower row wraps the same sentence onto more lines, and a height
		// fixed in pixels does not follow it, so every field is remeasured
		// after a resize or an orientation change.
		var growTimer = null;
		window.addEventListener( 'resize', function () {
			clearTimeout( growTimer );
			growTimer = setTimeout( growAll, 120 );
		} );

		/* Numbering is positional, so it is recomputed rather than stored:
		   remove row 2 of 5 and the rest still read 01…04. */
		function renumber() {
			Array.prototype.forEach.call( reviewBody.children, function ( row, index ) {
				var label = row.querySelector( '[data-role="row-n"]' );
				if ( label ) {
					label.textContent = ( index + 1 < 10 ? '0' : '' ) + ( index + 1 );
				}
			} );
			// Removing the last row leaves nothing to save.
			syncStage4();
		}

		/* Every generated field is editable — this is the teacher's only
		   chance to fix AI output before students see it.

		   Term, pronunciation and translation share the top line so they stay
		   comparable down the column; the example sits on its own line below,
		   with the full width of the row to grow into. */
		function addRow( card ) {
			var data = card || {};
			var row = document.createElement( 'div' );
			row.className = 'tbt-row';

			var top = document.createElement( 'div' );
			top.className = 'tbt-row-top';

			var number = document.createElement( 'span' );
			number.className = 'tbt-row-n';
			number.setAttribute( 'data-role', 'row-n' );
			top.appendChild( number );

			[
				[ 'term', 'tbt-cell tbt-cell--term' ],
				[ 'ipa', 'tbt-cell tbt-cell--ipa' ],
				[ 'translation', 'tbt-cell tbt-cell--tr' ]
			].forEach( function ( field ) {
				var input = document.createElement( 'input' );
				input.type = 'text';
				input.className = field[ 1 ];
				input.setAttribute( 'data-field', field[ 0 ] );
				input.value = data[ field[ 0 ] ] || '';
				top.appendChild( input );
			} );

			var remove = document.createElement( 'button' );
			remove.type = 'button';
			remove.className = 'tbt-row-x';
			remove.textContent = '×';
			remove.setAttribute( 'aria-label', i18n.removeRow );
			remove.addEventListener( 'click', function () {
				row.parentNode.removeChild( row );
				renumber();
			} );
			top.appendChild( remove );

			// The two spacer spans hold the example line to the same grid as
			// the line above. They carry no label: the columns are already
			// named in the header strip.
			var exampleRow = document.createElement( 'div' );
			exampleRow.className = 'tbt-row-ex';
			exampleRow.appendChild( document.createElement( 'span' ) );

			var example = document.createElement( 'textarea' );
			example.className = 'tbt-cell tbt-cell--ex';
			example.rows = 1;
			example.setAttribute( 'data-field', 'example' );
			example.value = data.example || '';
			example.addEventListener( 'input', function () {
				grow( example );
			} );
			exampleRow.appendChild( example );
			exampleRow.appendChild( document.createElement( 'span' ) );

			row.appendChild( top );
			row.appendChild( exampleRow );
			reviewBody.appendChild( row );

			grow( example );
			renumber();

			return row;
		}

		function collectCards() {
			var cards = [];
			Array.prototype.forEach.call( reviewBody.children, function ( row ) {
				var card = {};
				row.querySelectorAll( '[data-field]' ).forEach( function ( field ) {
					card[ field.getAttribute( 'data-field' ) ] = field.value.trim();
				} );
				if ( card.term ) {
					cards.push( card );
				}
			} );
			return cards;
		}

		/**
		 * Save the deck as a draft or published.
		 *
		 * Every check that ran before a save still runs, whichever button
		 * asked: title and cards here, class and lesson on the server. A draft
		 * save of a published deck is Back to draft — Save draft itself is
		 * hidden while the deck is live.
		 *
		 * @param {string} status 'draft' or 'published'.
		 */
		function save( status ) {
			clearError( root );

			var title = titleInput.value.trim();
			var mode = categoriesMode() ? 'categories' : 'review';
			var content = categoriesMode() ? readGroups( status ) : null;
			if ( categoriesMode() && ! content ) return;
			var cards = content ? content.cards : collectCards();

			if ( ! title ) {
				showError( root, i18n.needTitle );
				titleInput.focus();
				return;
			}
			if ( ! cards.length && ! content ) {
				showError( root, i18n.noCards );
				return;
			}

			if ( savedMode && savedMode !== mode && ! window.confirm( 'Replace the saved deck with this mode and its cards? The previous cards will be removed.' ) ) return;

			var wasPublished = !! editingId && 'published' === deckStatus;

			setBusy( true );
			saveStatus.textContent = i18n.saving;

			var open = 'open' === currentDeckType();
			var body = {
				title: title,
				deck_type: currentDeckType(),
				level: currentLevel(),
				english_type: currentType(),
				front_face: currentFrontFace(),
				play_mode: mode,
				categories: content ? content.labels : {},
				cards: cards,
				status: status
			};

			// Omitted, not emptied: the server leaves a column it was sent
			// nothing for exactly as it was. Sending an empty class here would
			// detach the deck rather than leave it alone.
			if ( ! classUnavailable ) {
				// An open deck carries no class or lesson. The server drops
				// them anyway; sending them empty keeps the two in step.
				body.class_id = ( ! open && classIdField ) ? classIdField.value : '';
				body.lesson_id = ( ! open && lessonSelect ) ? lessonSelect.value : '';
			}

			// An edited deck is saved over itself, so its id, slug, link and QR
			// code survive the edit — the whole point of the Edit button.
			request( editingId ? 'sets/' + encodeURIComponent( editingId ) : 'sets', {
				method: 'POST',
				body: body
			} ).then( function ( data ) {
				setBusy( false );

				if ( data.updated ) {
					refreshDeckRow( data.id, {
						title: title,
						cards: cards.length,
						open: open,
						lesson: lessonLabel(),
						keepChip: classUnavailable
					} );
				}

				// The saved deck stays open, so a wrong class, a typo or a
				// missing card can be fixed and saved again over the same deck
				// — same id, same link, same QR code — instead of leaving the
				// teacher with a builder that can only make a second deck.
				// "Create another deck" is what leaves.
				savedMode = mode;
				enterEditMode( data.id, title );
				deckStatus = 'draft' === data.status ? 'draft' : 'published';
				deckUrl = data.deckUrl || '';
				if ( ! content ) reviewPanel.hidden = false;

				var published = 'published' === deckStatus;
				saveStatus.textContent = ! published
					? i18n.savedDraft
					: ( wasPublished ? i18n.savedLive : i18n.savedPublished );

				if ( published && ! deckUrl ) {
					showError( root, i18n.noDeckPage );
				}

				setStages( 'done', 'done', 'active' );
				if ( refreshApprove() && published && ! wasPublished ) {
					sharePanel.scrollIntoView( { behavior: 'smooth', block: 'center' } );
				}
			} ).catch( function ( error ) {
				setBusy( false );
				saveStatus.textContent = '';
				showError( root, error.message );
			} );
		}

		saveBtn.addEventListener( 'click', function () {
			save( 'published' );
		} );
		if ( saveDraftBtn ) {
			saveDraftBtn.addEventListener( 'click', function () {
				save( 'draft' );
			} );
		}
		if ( unpublishBtn ) {
			unpublishBtn.addEventListener( 'click', function () {
				if ( window.confirm( i18n.confirmUnpublish ) ) {
					save( 'draft' );
				}
			} );
		}

		var addRowBtn = role( root, 'add-row' );
		if ( addRowBtn ) {
			addRowBtn.addEventListener( 'click', function () {
				var row = addRow( {} );
				var term = row.querySelector( '[data-field="term"]' );
				if ( term ) {
					term.focus();
				}
			} );
		}

		var copyBtn = role( root, 'copy' );
		if ( copyBtn ) {
			copyBtn.addEventListener( 'click', function () {
				copyText( resultUrl.value, copyBtn );
			} );
		}

		var copyShortcodeBtn = role( root, 'copy-shortcode' );
		if ( copyShortcodeBtn && resultShortcode ) {
			copyShortcodeBtn.addEventListener( 'click', function () {
				copyText( resultShortcode.value, copyShortcodeBtn );
			} );
		}

		/* Back to an empty first stage, from either "Start over" in the review
		   or "Create another deck" once a deck is saved. */
		function reset() {
			clearError( root );
			leaveEditMode();
			resetAI();
			closeImport();
			savedMode = '';
			groups.replaceChildren();
			modes[0].checked = true;
			showMode();
			titleInput.value = '';
			terms.value = '';
			// The textarea is empty again, so the last verdict no longer
			// describes anything.
			spellingChecked = false;
			hideSpellcheck();
			reviewBody.innerHTML = '';
			reviewPanel.hidden = true;
			deckStatus = '';
			deckUrl = '';
			saveStatus.textContent = '';
			refreshApprove();
			// A new deck starts from the defaults, not from the last deck's
			// answers: a class deck showing its term first.
			setDeckType( 'class' );
			applyDeckType( false );
			setFrontFace( 'term' );
			setStages( 'active', 'active', 'waiting' );
			updateCount();
			titleInput.scrollIntoView( { behavior: 'smooth', block: 'center' } );
			titleInput.focus();
		}

		if ( discardBtn ) {
			discardBtn.addEventListener( 'click', function () {
				if ( ! editingId || ! libraryUrl || ! window.confirm( i18n.confirmDiscard ) ) {
					return;
				}

				clearError( root );
				discardBtn.disabled = true;

				request( 'sets/' + encodeURIComponent( editingId ), { method: 'DELETE' } )
					.then( function () {
						window.location.href = libraryUrl;
					} )
					.catch( function ( error ) {
						discardBtn.disabled = false;
						showError( root, error.message );
					} );
			} );
		}

		[ role( root, 'reset' ), role( root, 'start-over' ) ].forEach( function ( button ) {
			if ( button ) {
				button.addEventListener( 'click', reset );
			}
		} );

		/* ------------------------------------------------------------ *
		 * Edit mode
		 *
		 * Reached by the Edit button in the deck list, which links to this
		 * page with the deck's id in the query string. Loading the deck rather
		 * than rendering it server-side keeps the builder one template: the
		 * same stages, the same controls, one extra banner.
		 * ------------------------------------------------------------ */

		function enterEditMode( id, title ) {
			editingId = id;
			if ( editingTitle ) {
				editingTitle.textContent = title;
			}
			if ( editingBanner ) {
				editingBanner.hidden = false;
			}
		}

		function leaveEditMode() {
			if ( ! editingId ) {
				return;
			}
			editingId = 0;
			classUnavailable = false;
			if ( editingBanner ) {
				editingBanner.hidden = true;
			}
			if ( discardBtn ) {
				discardBtn.hidden = true;
				discardBtn.disabled = false;
			}
			// Drop the parameter so a reload does not reopen an edit the
			// teacher has already finished or abandoned.
			clearEditParam();
		}

		function clearEditParam() {
			if ( ! window.history || ! window.history.replaceState ) {
				return;
			}
			try {
				var url = new URL( window.location.href );
				if ( ! url.searchParams.has( EDIT_PARAM ) ) {
					return;
				}
				url.searchParams.delete( EDIT_PARAM );
				window.history.replaceState( null, '', url.toString() );
			} catch ( e ) {}
		}

		/**
		 * Load a deck back into the builder.
		 *
		 * Every field is filled from the saved deck: a save that follows must
		 * be able to leave anything the teacher did not touch exactly as it
		 * was, so a blank the loader skipped would quietly erase itself.
		 *
		 * @param {number} id Deck ID.
		 */
		function loadForEdit( id ) {
			request( 'sets/' + encodeURIComponent( id ) ).then( function ( data ) {
				closeImport();
				resetAI();
				enterEditMode( id, data.title || '' );

				titleInput.value = data.title || '';
				setDeckType( data.deckType );
				setFrontFace( data.frontFace );
				// Keep the class and lesson: they are restored below, and a
				// class deck must not be cleared on the way in.
				applyDeckType( true );

				if ( data.level ) {
					// The band the deck was generated at. It is the deck's own
					// answer, so a class suggestion must not talk over it.
					setLevel( data.level );
					levelChosenByHand = true;
				}

				// A deck saved before the type picker existed records no type,
				// so the picker keeps the Mix it opened on rather than claiming
				// the deck was generated at Mix.
				if ( data.englishType ) {
					setType( data.englishType );
				}

				classUnavailable = false;
				if ( 'open' !== data.deckType && data.classId ) {
					var option = classInput && lessonSelect && lessonWrap ? classOptionById( data.classId ) : null;
					if ( option ) {
						classInput.value = option.value;
						attachClass( option, data.classId, { lessonId: data.lessonId } );
					} else {
						// The picker cannot show this class, so the teacher
						// cannot confirm or change it. Leaving it out of the
						// save is the only reading that does not throw away an
						// attachment behind their back.
						classUnavailable = true;
					}
				}

				reviewBody.innerHTML = '';
				groups.replaceChildren();
				modes[ 'categories' === data.playMode ? 1 : 0 ].checked = true;
				if ( categoriesMode() ) {
					Object.entries( data.categories || {} ).forEach( function ( pair ) {
						addGroup( pair[0], pair[1], ( data.cards || [] ).filter( function ( card ) {
							return card.category_key === pair[0];
						} ) );
					} );
				} else {
					( data.cards || [] ).forEach( addRow );
				}
				savedMode = categoriesMode() ? 'categories' : ( data.cards && data.cards.length ? 'review' : '' );
				showMode();

				// A deck named in the library's create modal arrives with no
				// cards. An empty "Check and fix" table with a Save button
				// under it would put the last step first; what the teacher
				// does next is compose and generate.
				var hasCards = !! ( data.cards && data.cards.length );
				reviewPanel.hidden = categoriesMode() || ! hasCards;
				deckStatus = 'published' === data.status ? 'published' : 'draft';
				deckUrl = data.deckUrl || '';
				if ( hasCards ) {
					// Rows built inside a hidden panel all measure zero, so
					// the example fields only get their true height once it
					// is shown.
					growAll();
				}

				setStages( 'active', 'active', 'waiting' );
				refreshApprove();
			} ).catch( function ( error ) {
				clearEditParam();
				showError( root, error.message );
			} );
		}

		showMode();
		var editId = editParam();
		if ( editId ) {
			loadForEdit( editId );
		}
	}

	/** Query parameter the Edit button uses. Mirrors TBTS_Frontend::EDIT_PARAM. */
	var EDIT_PARAM = 'tbts_edit';

	/* The library filter lives in the URL, so Edit → browser Back returns to
	   the same filtered view, and a reload keeps it. */
	var FILTER_Q_PARAM = 'tbts_q';
	var FILTER_CLASS_PARAM = 'tbts_class';

	/**
	 * The generator page with a deck marked for editing.
	 *
	 * Built through URL so a query string the generator page already carries
	 * survives having the edit parameter added to it.
	 *
	 * @param {string} base Generator page URL.
	 * @param {number} id   Deck to edit.
	 * @return {string}
	 */
	function editHref( base, id ) {
		try {
			var url = new URL( base, window.location.href );
			url.searchParams.set( EDIT_PARAM, String( id ) );
			return url.toString();
		} catch ( e ) {
			return base + ( -1 === base.indexOf( '?' ) ? '?' : '&' ) + EDIT_PARAM + '=' + encodeURIComponent( id );
		}
	}

	/**
	 * The deck the URL asks to edit, or 0.
	 *
	 * @return {number}
	 */
	function editParam() {
		try {
			var id = parseInt( new URLSearchParams( window.location.search ).get( EDIT_PARAM ), 10 );
			return id > 0 ? id : 0;
		} catch ( e ) {}
		return 0;
	}

	/* ---------------------------------------------------------------- *
	 * Set list
	 * ---------------------------------------------------------------- */

	function initSets( root ) {
		// Only rendered over a library that has decks in it, so every one of
		// these is null on an empty library and the filter is skipped.
		var filterInput = role( root, 'filter-q' );
		var filterClear = role( root, 'filter-clear' );
		var filterClass = role( root, 'filter-class' );
		var filterSummary = role( root, 'filter-summary' );
		var filterSummaryText = role( root, 'filter-summary-text' );
		var filterEmpty = role( root, 'filter-empty' );

		var modal = role( root, 'qr-modal' );
		var qrTarget = role( root, 'qr-target' );
		var qrTitle = role( root, 'qr-title' );

		// The create dialog is rendered by PHP, hidden, like the QR one. All
		// this does is open it, guard it and post what it collects.
		var createModal = role( root, 'create-modal' );
		var createInput = createModal ? createModal.querySelector( '#tbts-create-input' ) : null;
		var createError = role( root, 'create-error' );
		var createSubmit = role( root, 'create-submit' );
		var createCancel = role( root, 'create-cancel' );
		var createLabel = createSubmit ? createSubmit.textContent : '';
		// True from the moment the draft is posted. The dialog refuses to
		// close while it holds: a teacher who dismissed it mid-flight would be
		// left on the library with a deck appearing behind them.
		var createPending = false;
		// The button that opened the dialog, so focus can go back to it.
		var createOpener = null;

		root.addEventListener( 'click', function ( event ) {
			var button = event.target.closest( '[data-role]' );
			if ( ! button || ! root.contains( button ) ) {
				return;
			}

			switch ( button.getAttribute( 'data-role' ) ) {
				case 'copy':
					copyText( button.getAttribute( 'data-url' ), button );
					break;
				case 'qr':
					qrTitle.textContent = button.getAttribute( 'data-title' ) || '';
					renderQr( qrTarget, button.getAttribute( 'data-url' ) );
					modal.hidden = false;
					break;
				case 'qr-close':
					closeModal( modal );
					break;
				case 'create':
					openCreate( button );
					break;
				case 'create-cancel':
					closeModal( createModal );
					break;
				case 'create-submit':
					submitCreate();
					break;
				case 'delete':
					deleteSet( button );
					break;
				case 'filter-clear':
					clearFilterSearch();
					break;
				case 'filter-reset':
					// The role is on both the summary link and the no-match
					// one; they do the same thing from either end.
					resetFilter();
					break;
			}
		} );

		/* Which modal is open is a question about the DOM, not a flag to keep
		   in sync, so Escape and the backdrop ask it rather than each growing
		   a second copy of themselves. */
		function openModal() {
			if ( modal && ! modal.hidden ) {
				return modal;
			}
			if ( createModal && ! createModal.hidden ) {
				return createModal;
			}
			return null;
		}

		function closeModal( which ) {
			if ( ! which || which.hidden ) {
				return;
			}
			if ( which === createModal ) {
				if ( createPending ) {
					return;
				}
				which.hidden = true;
				if ( createOpener ) {
					createOpener.focus();
					createOpener = null;
				}
				return;
			}
			which.hidden = true;
		}

		[ modal, createModal ].forEach( function ( which ) {
			if ( ! which ) {
				return;
			}
			which.addEventListener( 'click', function ( event ) {
				if ( event.target === which ) {
					closeModal( which );
				}
			} );
		} );

		document.addEventListener( 'keydown', function ( event ) {
			var open = openModal();
			if ( ! open ) {
				return;
			}
			if ( 'Escape' === event.key ) {
				closeModal( open );
				return;
			}
			if ( 'Tab' === event.key && open === createModal ) {
				trapFocus( createModal, event );
			}
		} );

		/**
		 * Keep Tab inside the open dialog. Disabled controls are skipped, so
		 * the cycle follows what the teacher can actually reach.
		 */
		function trapFocus( box, event ) {
			var candidates = box.querySelectorAll( 'input, button' );
			var focusable = [];
			var i;

			for ( i = 0; i < candidates.length; i++ ) {
				if ( ! candidates[ i ].disabled ) {
					focusable.push( candidates[ i ] );
				}
			}
			if ( ! focusable.length ) {
				return;
			}

			var first = focusable[ 0 ];
			var last = focusable[ focusable.length - 1 ];

			if ( event.shiftKey && document.activeElement === first ) {
				event.preventDefault();
				last.focus();
			} else if ( ! event.shiftKey && document.activeElement === last ) {
				event.preventDefault();
				first.focus();
			}
		}

		function openCreate( button ) {
			if ( ! createModal ) {
				return;
			}

			createOpener = button;
			createPending = false;
			setCreateError( '' );
			if ( createInput ) {
				createInput.value = '';
			}
			if ( createCancel ) {
				createCancel.disabled = false;
			}
			if ( createSubmit ) {
				createSubmit.textContent = createLabel;
			}
			syncCreateSubmit();

			createModal.hidden = false;
			if ( createInput ) {
				createInput.focus();
			}
		}

		/* Nothing to create from an empty title, and nothing to create twice
		   from one already in flight. */
		function syncCreateSubmit() {
			if ( ! createSubmit ) {
				return;
			}
			createSubmit.disabled = createPending || ! createInput || '' === createInput.value.trim();
		}

		function setCreateError( message ) {
			if ( ! createError ) {
				return;
			}
			createError.textContent = message;
			createError.hidden = '' === message;
		}

		if ( createInput ) {
			createInput.addEventListener( 'input', syncCreateSubmit );
			createInput.addEventListener( 'keydown', function ( event ) {
				if ( 'Enter' === event.key ) {
					// The input is not in a form, but Enter is what a teacher
					// reaches for after typing a title.
					event.preventDefault();
					submitCreate();
				}
			} );
		}

		function submitCreate() {
			if ( ! createInput || createPending ) {
				return;
			}

			var title = createInput.value.trim();
			var target = root.getAttribute( 'data-generator-url' ) || '';
			if ( '' === title || '' === target ) {
				return;
			}

			createPending = true;
			syncCreateSubmit();
			if ( createCancel ) {
				createCancel.disabled = true;
			}
			if ( createSubmit ) {
				createSubmit.textContent = i18n.creating || createLabel;
			}
			setCreateError( '' );

			request( 'sets/draft', { method: 'POST', body: { title: title } } )
				.then( function ( data ) {
					window.location.href = editHref( target, data.id );
				} )
				.catch( function ( error ) {
					createPending = false;
					if ( createCancel ) {
						createCancel.disabled = false;
					}
					if ( createSubmit ) {
						createSubmit.textContent = createLabel;
					}
					syncCreateSubmit();
					setCreateError( error.message || i18n.createFailed );
					createInput.focus();
				} );
		}


		/* ---------------------------------------------------------------- *
		 * Library filter
		 * ---------------------------------------------------------------- */

		/* The library has no pagination, so every deck the teacher owns is
		   already in the page. Filtering is a matter of hiding rows rather
		   than asking the server for a narrower list. */
		if ( filterInput ) {
			initFilter();
		}

		function initFilter() {
			var typing = null;

			filterInput.addEventListener( 'input', function () {
				// Long enough that a fast typist filters once rather than per
				// keystroke, short enough to feel like it is keeping up.
				window.clearTimeout( typing );
				typing = window.setTimeout( applyFilter, 80 );
			} );

			filterInput.addEventListener( 'keydown', function ( event ) {
				// An empty field has nothing to clear, so Escape passes
				// through to whatever else on the page wants it.
				if ( 'Escape' === event.key && filterInput.value ) {
					event.preventDefault();
					filterInput.value = '';
					applyFilter();
				}
			} );

			if ( filterClass ) {
				filterClass.addEventListener( 'change', applyFilter );
			}

			/* Its own handler rather than a branch in the modal one: that one
			   returns early when no modal is open, which is exactly when this
			   shortcut is meant to work. */
			document.addEventListener( 'keydown', function ( event ) {
				if ( '/' !== event.key || event.ctrlKey || event.metaKey || event.altKey ) {
					return;
				}
				// Not over a dialog, and not while the teacher is typing a
				// deck title — there "/" is a character, not a shortcut.
				if ( openModal() ) {
					return;
				}
				var active = document.activeElement;
				var tag = active ? active.tagName : '';
				if ( 'INPUT' === tag || 'TEXTAREA' === tag || 'SELECT' === tag || ( active && active.isContentEditable ) ) {
					return;
				}
				event.preventDefault();
				filterInput.focus();
			} );

			// Deletes and saved edits both change what the filter is counting.
			libraryRefresh = function () {
				refreshFilterOptions();
				applyFilter();
			};

			// After the markup, so a class the URL names can be checked
			// against the options that exist. A brief unfiltered flash is the
			// cost of the list being server-rendered.
			readFilterUrl();
			applyFilter();
		}

		/**
		 * Case- and diacritic-insensitive: "malas" finds "Małas", "sroda"
		 * finds "środa". ł does not decompose under NFD, so it is mapped by
		 * hand.
		 *
		 * @param {string} value Text to fold.
		 * @return {string}
		 */
		function fold( value ) {
			return String( value || '' ).replace( /[łŁ]/g, 'l' ).normalize( 'NFD' ).replace( /[\u0300-\u036f]/g, '' ).toLowerCase();
		}

		function pluralDeck( n ) {
			return 1 === n ? i18n.deckOne : i18n.deckMany;
		}

		/**
		 * Show the match inside a piece of text, and nothing else.
		 *
		 * Built out of nodes rather than innerHTML: the text is a deck title
		 * the teacher typed, and it must never be able to bring markup with it.
		 *
		 * @param {Element} el   Element to rewrite.
		 * @param {string}  text Source text, always from a data attribute —
		 *                       the element's own text may already hold a mark.
		 * @param {string}  q    Folded query, or '' to strip the marks.
		 */
		function highlight( el, text, q ) {
			if ( ! el ) {
				return;
			}

			var folded = fold( text );
			var at = q ? folded.indexOf( q ) : -1;
			var mark;

			/* fold() keeps length for the Polish letters. If some other
			   character changed it, the indices no longer line up, so skip the
			   mark rather than highlight the wrong letters. */
			if ( -1 === at || folded.length !== text.length ) {
				/* An element that still holds a <mark> has exactly the source
				   text in it, so comparing the text alone would call it clean
				   and leave the mark from the previous keystroke behind. */
				if ( el.firstElementChild || el.textContent !== text ) {
					el.textContent = text;
				}
				return;
			}

			el.textContent = '';
			el.appendChild( document.createTextNode( text.slice( 0, at ) ) );
			mark = document.createElement( 'mark' );
			mark.className = 'tbt-hit';
			mark.textContent = text.slice( at, at + q.length );
			el.appendChild( mark );
			el.appendChild( document.createTextNode( text.slice( at + q.length ) ) );
		}

		/**
		 * Hide every row the query and the chosen class do not describe, and
		 * restate the counts around them.
		 */
		function applyFilter() {
			var q = fold( filterInput.value.trim() );
			var cls = filterClass ? filterClass.value : '';
			var active = !! ( q || cls );
			var sections = root.querySelectorAll( '[data-filter-group]' );
			var total = 0;
			var shown = 0;
			var s, section, groupName, inClass, rows, visible, count;
			var r, row, title, lesson, match;

			for ( s = 0; s < sections.length; s++ ) {
				section = sections[ s ];
				inClass = ! cls || cls === section.getAttribute( 'data-filter-group' );
				/* Only a real class has a searchable name. "Drafts" and "No
				   class" are the plugin's own words, so typing "class" must
				   not match every unattached deck. */
				groupName = section.getAttribute( 'data-filter-name' ) || '';
				rows = section.querySelectorAll( '[data-set-id]' );
				visible = 0;

				for ( r = 0; r < rows.length; r++ ) {
					row = rows[ r ];
					title = row.getAttribute( 'data-search-title' ) || '';
					lesson = row.getAttribute( 'data-search-lesson' ) || '';
					match = inClass && ( ! q || -1 !== ( fold( title ) + '\n' + fold( lesson ) + '\n' + fold( groupName ) ).indexOf( q ) );
					row.hidden = ! match;
					if ( match ) {
						visible++;
					}

					highlight( role( row, 'deck-title' ), title, match ? q : '' );
					// Only a lesson chip. "Unattached" and "OPEN DECK" are not
					// searched, so they are never marked either.
					if ( '' !== lesson ) {
						highlight( role( row, 'deck-chip' ), lesson, match ? q : '' );
					}
				}

				if ( '' !== groupName ) {
					highlight( role( section, 'group-name' ), groupName, visible ? q : '' );
				}

				section.hidden = 0 === visible;
				shown += visible;
				total += rows.length;

				count = role( section, 'group-count' );
				if ( count ) {
					// Counted from the rows every time rather than cached: a
					// delete changes the total under it.
					count.textContent = active && visible !== rows.length
						? format( i18n.filterOf, [ visible, rows.length, pluralDeck( rows.length ) ] )
						: format( i18n.filterAll, [ rows.length, pluralDeck( rows.length ) ] );
				}
			}

			if ( filterClear ) {
				filterClear.hidden = ! filterInput.value;
			}
			if ( filterClass ) {
				filterClass.classList.toggle( 'is-set', !! cls );
			}

			if ( filterSummary ) {
				filterSummary.hidden = ! ( active && shown > 0 );
				if ( ! filterSummary.hidden && filterSummaryText ) {
					filterSummaryText.textContent = format( i18n.filterShowing, [ shown, total, pluralDeck( total ) ] );
				}
			}
			if ( filterEmpty ) {
				filterEmpty.hidden = ! ( active && 0 === shown );
			}

			writeFilterUrl();
		}

		/**
		 * Bring the class dropdown back in line with the groups that are left.
		 *
		 * A class whose last deck was deleted keeps an option that can only
		 * ever show nothing, so the option goes with the group.
		 */
		function refreshFilterOptions() {
			if ( ! filterClass ) {
				return;
			}

			var options = filterClass.options;
			var i, option, value, n;

			// Backwards: removing an option shortens the collection in place.
			for ( i = options.length - 1; i >= 0; i-- ) {
				option = options[ i ];
				value = option.value;
				if ( '' === value ) {
					continue;
				}

				n = root.querySelectorAll( '[data-filter-group="' + value + '"] [data-set-id]' ).length;
				if ( 0 === n ) {
					if ( filterClass.value === value ) {
						filterClass.value = '';
					}
					option.parentNode.removeChild( option );
					continue;
				}

				option.textContent = format( i18n.optionLabel, [ option.getAttribute( 'data-name' ), n ] );
			}
		}

		function clearFilterSearch() {
			filterInput.value = '';
			applyFilter();
			filterInput.focus();
		}

		function resetFilter() {
			filterInput.value = '';
			if ( filterClass ) {
				filterClass.value = '';
			}
			applyFilter();
			filterInput.focus();
		}

		function hasFilterOption( value ) {
			var options = filterClass.options;
			var i;

			for ( i = 0; i < options.length; i++ ) {
				if ( options[ i ].value === value ) {
					return true;
				}
			}
			return false;
		}

		function readFilterUrl() {
			try {
				var params = new URLSearchParams( window.location.search );
				var q = params.get( FILTER_Q_PARAM );
				var cls = params.get( FILTER_CLASS_PARAM );

				if ( q ) {
					filterInput.value = q;
				}
				// Only a class still on the page. A deleted one would leave
				// the dropdown naming a group that is not there — and setting
				// a value no option carries silently selects the first.
				if ( cls && filterClass && hasFilterOption( cls ) ) {
					filterClass.value = cls;
				}
			} catch ( e ) {}
		}

		/* replaceState, never pushState: typing would otherwise leave one
		   history entry per keystroke between the library and wherever the
		   teacher came from. */
		function writeFilterUrl() {
			if ( ! window.history || ! window.history.replaceState ) {
				return;
			}
			try {
				var url = new URL( window.location.href );
				var q = filterInput.value.trim();
				var cls = filterClass ? filterClass.value : '';

				if ( q ) {
					url.searchParams.set( FILTER_Q_PARAM, q );
				} else {
					url.searchParams.delete( FILTER_Q_PARAM );
				}
				if ( cls ) {
					url.searchParams.set( FILTER_CLASS_PARAM, cls );
				} else {
					url.searchParams.delete( FILTER_CLASS_PARAM );
				}

				// applyFilter() runs on init and on every clear, and most of
				// those leave the URL exactly as it was.
				if ( url.toString() !== window.location.href ) {
					window.history.replaceState( null, '', url.toString() );
				}
			} catch ( e ) {}
		}

		/* Rows and groups are found by their behavioural attributes, never by
		   the class names the design owns. */
		function deleteSet( button ) {
			var row = button.closest( '[data-set-id]' );
			if ( ! row ) {
				return;
			}

			// A draft usually holds no cards, so the published wording would
			// overstate what is about to be lost. The row says which it is.
			var confirmed = '1' === row.getAttribute( 'data-draft' ) ? i18n.confirmDiscard : i18n.confirmDelete;
			if ( ! window.confirm( confirmed ) ) {
				return;
			}

			clearError( root );
			button.disabled = true;

			request( 'sets/' + encodeURIComponent( row.getAttribute( 'data-set-id' ) ), { method: 'DELETE' } )
				.then( function () {
					var group = row.closest( '[data-role="group"]' );
					row.parentNode.removeChild( row );
					// Drop a group that just lost its last deck.
					if ( group && ! group.querySelector( '[data-set-id]' ) ) {
						group.parentNode.removeChild( group );
					}
					// Group counts, the summary and the class dropdown are
					// all counting rows that no longer exist.
					if ( libraryRefresh ) {
						libraryRefresh();
					}
				} )
				.catch( function ( error ) {
					button.disabled = false;
					showError( root, error.message );
				} );
		}
	}
} )();
