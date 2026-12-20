# Changelog — TBT Swipe

## 1.24.3

- Categories: a category name no longer breaks inside a word on a phone ("interpr / etation"). Names wrap between words only, and a long word makes the label smaller instead. With two categories the labels get the full band's width.

## 1.24.2

- Swipe decks now play inside the lesson. Start opens the game on a white panel under the deck's lesson card, in the page like Matching Game and Drag & Drop, instead of a full-screen layer over the lesson. The "Back to the lesson" bar is gone.
- In a lesson, Categories hides its blue header (the lesson card already shows the title) and plays straight on the panel; on a phone the ••• menu stays.

## 1.24.1

- Fixed: Start in a lesson opened an empty player. The lesson's player now loads the deck page with `tbts_embed=1`; plain `embed=1` is WordPress's own oEmbed parameter, and WordPress answered it with the page's preview card instead of the deck.
- The player opened from a lesson now sits above the lesson page's floating buttons.

## 1.24.0

- Swipe decks in lessons: `[tbt_swipe deck="…"]` shows a mini header (raspberry edge) with Start, which opens the full-screen player over the lesson. Stage 4 gives the shortcode.
- In a lesson (the deck page with `embed=1`): no admin bar inside the player, and the summary's "My results" / "My points" open in a new tab.

## 1.23.0

- Categories decks can have 2 to 8 categories (was 3 to 8); a 2-category deck plays as a top/bottom board.
- Fixed: the 'add more categories' message is now shown when publishing fails.

## 1.22.7

- Desktop Categories footer hint now also says to press Enter for the next card.

## 1.22.6 — unreleased

- Desktop Categories header goes back to the Drag & Drop fade to white, keeping the shared hero type and spacing. With TBT Hub active it shows Hub's animated tree, which blooms on load and again on hover; without Hub it shows the static tree.
- Explanation side (desktop and phone): the category word is gone, leaving the explanation; the result mark is green for correct and red for not quite; the button reads "Next" (or "See results") and has a hover state; Space or Enter moves on.

## 1.22.5 — unreleased

- Desktop Categories header now uses the shared TBT hero (Roboto Slab eyebrow and subtitle, Roboto Mono title, blue gradient, white tree). The game panel matches the teacher stage cards with a 5px burgundy rule, sits further below the header, and its board uses the full 1080px panel with the card kept portrait.

## 1.22.4 — unreleased

- Give desktop Categories a separate Drag & Drop style header and a burgundy top rule on the game panel. Keep the compact phone header and prevent the options icon from wrapping.

## 1.22.3 — unreleased

- Committed Categories swipes continue outwards immediately, including while waiting for the server. Explanations turn into view at the centre.
- Move the tree to the title row, enlarge and centre feedback, and tint the desktop background with the Learn English colour.

## 1.22.2 — unreleased

- Desktop Categories now sits in a rounded white panel up to 1080px wide on the prototype’s pale blue background.

## 1.22.1 — unreleased

- Categories now has a centred desktop board and a compact mobile layout with help and restart under Options.
- Explanations flip onto the reverse of the current card. Reduced motion switches faces immediately after feedback.

## 1.22.0 — unreleased

A second play mode, **Categories**, and results checked by the server.

- **Categories:** students sort each card into one of 3–8 groups by dragging, tapping or pressing a number key, see an explanation after each answer, and practise the cards they missed. The first full pass is the score; practising missed cards never changes it.
- **Generator:** Stage 2 chooses Review or Categories. Categories decks can be typed in, imported or exported as CSV, or generated with AI and checked before use. Existing decks stay Review.
- **Results checked by the server:** answers are marked on the server and a completion is recorded in TBT Notes only when the server has seen every answer, for Review as well. Browser-reported Swipe completions are refused. Teacher previews and guests are never recorded.
- **Student summary:** score ring, time, answer review with explanations, practice of missed cards, points earned (with TBT Points 0.1.6) and links to My Results and My Points.
- **Database:** schema 1.6 adds a play mode and categories to decks, a category and explanation to cards, and a new `tbts_attempts` table. The update runs on the first page load; no reactivation needed.
- **Requires TBT Notes 1.22.0 or later** to record results (1.27.0 or later to file them under the deck's class). With older Notes, Swipe completions are not recorded at all. Release **TBT Points 0.1.6 first**: with older Points, short decks still earn points and there is no mastery bonus.
- **Rolling back:** do not edit Categories decks while 1.21.0 is installed; its editor removes their answers.

## 1.21.0 — 9 Dec 2026

Decks for a **group** can now be shaped by a profile: the **class profile** written on the Students page's Classes tab (TBT Students 0.5.0+).

- **The rule** (the same as Notes 1.28.0): the class profile when written; otherwise, in a one-to-one class, the student's own; otherwise none. A class profile replaces the student's own in a one-to-one class.
- New `TBTS_Levels::profile_source_for_class()` returns the text and its source (`class`, `student` or empty). `profile_for_class()` keeps its name and signature; the generator call is unchanged.
- The picker line ends *· using the class profile* when the class profile is used, and still *· using their profile* for a student's. The class-level endpoint adds `profile_source` beside `has_profile`; the text never reaches the browser.
- The prompt now introduces the note as describing "the learner or the class", for both sources, matching Notes.
- Business decks still never use a profile. With a Students older than 0.5.0, nothing changes.

## 1.20.0 — 3 Dec 2026

Swipe uses **TBT → AI Keys** (TBT Hub 1.7.0) when a key is saved in its row there.

- Generation and the spelling check go through `TBT_AI::text( 'swipe', … )`: Swipe's own OpenAI key and model from AI Keys, the Anthropic backup when OpenAI fails, and every call counted in AI Keys → Spend.
- Same prompts, same parsing, same 150 s timeout and low reasoning effort. Model: the AI Keys row, else Swipe → Settings → Model.
- Without Hub, or with no Swipe key in AI Keys, nothing changes: the old key and code path run as in 1.19.1.
- Swipe → Settings shows a note when AI Keys is in charge; the old key and model stay as a fallback.
- Translation Drill and Dictionary still fall back to Swipe's **old** key and model until they move to AI Keys themselves.

## 1.19.1 — 3 Dec 2026

Fix: "Couldn't generate the cards" on every deck of more than a few words.

- **Cause:** the model set in Settings, `gpt-5.6-luna`, is a reasoning model. At its default effort a 15-word deck took over 60 seconds, and Swipe gave up at 60 (`cURL error 28`) while OpenAI still billed the call. A 2-word deck took 13 seconds, so short tests passed.
- **Reasoning models now get `reasoning_effort: "low"`** (gpt-5 family and o-series, not `-chat` variants) for both generation and the spelling check. If a model rejects the parameter, the call is retried once without it.
- **Timeout 60s → 150s** (`TBTS_API::TIMEOUT`).
- **Administrators see the real reason** after "Couldn't generate the cards. Try again." (timeout, model, key…). Teachers still see only the friendly message.
- The generating line now reads "this can take up to a minute".

## 1.19.0 — 30 Nov 2026

Stage 3 is now **Approve and share**, built to the TBT standard (`docs/APPROVE-AND-SHARE-STANDARD.md`) so it looks and behaves like Translation Drill's. Saving moves from Stage 2 into Stage 3, and a deck can now stay a draft.

- **Saving lives in Stage 3.** Save deck leaves Stage 2's foot (+ Add row and Start over stay). Stage 3's action row, in the standard's order: **Save draft** (drafts only) · **Preview as a student** · **Approve and publish**, which reads **Save changes** once live · **Back to draft** (live only, confirms first). The same title, card and class/lesson checks run before any save; the spelling check stays on Generate.
- **State line and status line.** *Not saved yet.* / *Draft — students cannot open it yet.* / *Published — students with the link can practise.* under the heading; the standard's save messages under the row.
- **Stage 3 is active as soon as Stage 2 has a card**, so the buttons are reachable. The "Your link and QR code appear here…" placeholder is gone.
- **Share panel only when published with a link:** QR code on the left; **Student link** with Copy link and **Open** (filled) on one row; the help line "Anyone with the link can practise — no login needed. The link stays the same when you edit the deck later." The deck title, card count and the separate "Open deck" row are gone. Copy link reads *Copied!* for 1.6s. The first publish scrolls the panel into view.
- **Create another deck** still resets the builder in place, and now shows with the share panel.
- **Preview a draft.** A new owner-only route, `GET tbt-swipe/v1/manage/preview/{slug}`, serves the caller's own deck in the player's shape, whatever its status. Preview opens the normal deck link with `&preview=1`; only then does the deck page use that route, and anyone but the owner, or a missing deck, gets the page's normal "deck not found". A preview reports nothing to TBT Notes. The public `/set/` route is unchanged and still serves published decks only.
- **The deck page carries a `wp_rest` nonce for any logged-in user** (`previewNonce`), used only by a preview. It grants nothing by itself; the route checks capability and ownership.
- **Save draft / Back to draft on the server.** The save endpoint takes an optional `status`; only an explicit `"draft"` saves or moves the deck to draft, anything else publishes as before. A class deck moved back to draft drops out of its class in TBT Notes, which lists published decks only. No schema change (`TBTS_DB_VERSION` stays 1.4).
- CSS: Drill 1.9.1's rules for the stage (save row, status line, link button, share grid, mono link field, another-row). The `.tbt-saved*`, `.tbt-reset-row` and `.tbt-stage-wait` rules are removed. Pinned `.tbt-btn` / `.tbt-linkbtn` now also honour `[hidden]`.

## 1.18.0 — 25 Nov 2026

Card style v2, shared with TBT Flashcards 2.5.0: white at every width, light blue front, TBT blue back, phone card 8% smaller with the stack, smaller phone back text, long-text fit.

- **White table at every width.** The phone's blue field and the desktop's grey table are gone; phone zone labels, arrows and "1 / N" are mid-blue `#5C7DB5`, and the armed zone turns TBT blue.
- **Front `#EEF4FE`** with a `#D7E4F8` hairline; tag, IPA and hint re-tuned for contrast on it. **Back** is the TBT blue gradient at every width; the phone navy is gone.
- **Phone card ~8% smaller**, with the striped stack under it (same transforms as the table).
- **Phone back text smaller:** answer `clamp(1.4rem, 4.9vw, 1.65rem)`, example `clamp(1.08rem, 3.85vw, 1.28rem)`.
- **Long-text fit:** every live face font size is multiplied by `--fit`; JS steps it down 5% at a time to 70% until the content fits, after each card, on resize and once web fonts have loaded. Short cards are never enlarged.
- Summary on white at every width: blue heading, word list and summary tiles on the light blue front surface, blue **Go again**, blue medal. The desktop progress pill is light blue.
- Confetti uses the saturated palette without additive glow at every width, so it shows on white.

## 1.17.0 — 20 Nov 2026

Unified card style, shared with TBT Flashcards 2.3.0 (Card style contract v1).

- **The table card is now 720×405 (16:9 landscape)**, up from the 380×500 portrait. Below 900px the phone layout is unchanged.
- **Faces on the table** follow the contract, sized in `cqw` of the card: a WORD / MEANING tag top-left (it swaps with the deck's first face), the logo top-right (colour on the front, white on the back), the lead line in blue Roboto Slab, IPA in Roboto Mono, and "Click or press Space to flip" on both faces.
- **The back is solid blue with white type, no stripes**: the brand-blue gradient on the table, a deeper navy below 900px so it stands apart from the blue field. Stripes stay only on the stack.
- A thin rule separates the answer from the example, only when there is an example; the example is in curly quotes.
- Roboto Mono is now declared in `deck.css`. The bundled files are static 700 cuts, so only 700 is declared; the IPA's 500 renders with it.
- **Heap:** a "not yet" card never hangs more than ~70px off the side of the table, including the seeded scatter.
- **Summary deal:** at most 4 landscape tiles per row (8 cards deal 4 + 4, 7 deal 4 + 3), scale 0.40–0.65, tile padding a little wider than tall.
- New i18n strings: `faceWord` ("Word"), `faceMeaning` ("Meaning").
