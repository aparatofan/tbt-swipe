<?php
/**
 * The CEFR level model: six bands, the prompt rules that make them audible in
 * the generated sentences, and the suggestion drawn from a class's students.
 *
 * Swipe has no decimals. TBT Students stores a 25-step scale (B1.3, B1.5,
 * B1.7); a teacher choosing how an example sentence should read needs six
 * choices, not twenty-five, so everything coming in from Students is reduced
 * to its base band on the way through normalise().
 *
 * TBT Students and TBT Notes are both optional. Every method here returns a
 * safe value when either is inactive: without them the picker still works, it
 * just stops pre-selecting itself.
 */

defined( 'ABSPATH' ) || exit;

class TBTS_Levels {

	/**
	 * The six bands the picker offers, weakest first. The order is the
	 * comparison order too — "lowest band" means lowest index here.
	 */
	const BANDS = array( 'A1', 'A2', 'B1', 'B2', 'C1', 'C2' );

	/**
	 * What a generation falls back to: today's hardcoded behaviour, so a
	 * teacher who ignores the picker sees exactly what they saw before.
	 */
	const DEFAULT_BAND = 'B1';

	/** User meta holding the band this user generated with last. */
	const LAST_META = 'tbt_swipe_last_level';

	/**
	 * Longest profile note that reaches the prompt, in characters.
	 *
	 * TBT Students caps the note when it is written. The cap is applied again
	 * on the way out because this text is interpolated into a prompt, and a
	 * boundary that matters is enforced on both sides of a plugin border.
	 */
	const PROFILE_MAX = 300;

	/**
	 * Band code => plain-English name, as shown under the code in the picker.
	 *
	 * The names match TBT Students' own band_names() for the six bands they
	 * share. They are duplicated rather than read across because Swipe must
	 * render the picker with Students deactivated.
	 *
	 * @return array<string,string>
	 */
	public static function band_names() {
		return array(
			'A1' => __( 'elementary', 'tbt-swipe' ),
			'A2' => __( 'pre-intermediate', 'tbt-swipe' ),
			'B1' => __( 'intermediate', 'tbt-swipe' ),
			'B2' => __( 'upper-intermediate', 'tbt-swipe' ),
			'C1' => __( 'advanced', 'tbt-swipe' ),
			'C2' => __( 'proficient', 'tbt-swipe' ),
		);
	}

	/**
	 * Reduce anything level-shaped to one of the six bands.
	 *
	 * Decimals are dropped: B1.3, B1.5 and B1.7 are all B1. A0 becomes A1 —
	 * a student below A1 cannot read an example sentence at all, so there is
	 * no seventh band to generate for.
	 *
	 * @param mixed $raw Level string from anywhere: a POST body, TBT Students,
	 *                   a stored deck row.
	 * @return string One of the six bands, or '' when the value is not a level.
	 */
	public static function normalise( $raw ) {
		if ( ! is_string( $raw ) ) {
			return '';
		}

		$band = strtoupper( trim( $raw ) );

		// Everything from the dot onwards is Students' business, not ours.
		$dot = strpos( $band, '.' );
		if ( false !== $dot ) {
			$band = substr( $band, 0, $dot );
		}

		if ( 'A0' === $band ) {
			return 'A1';
		}

		return in_array( $band, self::BANDS, true ) ? $band : '';
	}

	/**
	 * A band that is always safe to generate with.
	 *
	 * A bad level is never worth losing a generation over, so anything
	 * unrecognised falls back to B1 silently rather than erroring.
	 *
	 * @param mixed $raw Candidate level.
	 * @return string One of the six bands.
	 */
	public static function sanitize( $raw ) {
		$band = self::normalise( $raw );
		return '' !== $band ? $band : self::DEFAULT_BAND;
	}

	/**
	 * Compare two bands. Lower band, lower number.
	 *
	 * @param string $band Band code.
	 * @return int Index in BANDS, or PHP_INT_MAX for an unknown band so it
	 *             never wins a "lowest" comparison.
	 */
	private static function index( $band ) {
		$index = array_search( $band, self::BANDS, true );
		return false === $index ? PHP_INT_MAX : (int) $index;
	}

	/**
	 * The band this user generated with last, or '' if they never have.
	 *
	 * @param int $user_id User ID.
	 * @return string
	 */
	public static function last_used( $user_id ) {
		return self::normalise( get_user_meta( (int) $user_id, self::LAST_META, true ) );
	}

	/**
	 * Remember the band a generation actually ran at.
	 *
	 * @param int    $user_id User ID.
	 * @param string $band    Already sanitised band.
	 */
	public static function remember( $user_id, $band ) {
		$band = self::normalise( $band );
		if ( '' !== $band ) {
			update_user_meta( (int) $user_id, self::LAST_META, $band );
		}
	}

	/**
	 * The band the picker opens on before any class is chosen: the last one
	 * this teacher used, or B1.
	 *
	 * @param int $user_id User ID.
	 * @return string
	 */
	public static function initial_band( $user_id ) {
		$band = self::last_used( $user_id );
		return '' !== $band ? $band : self::DEFAULT_BAND;
	}

	/**
	 * The per-band sentence constraints that go into the prompt.
	 *
	 * A bare CEFR label produces inconsistent output — "B2" means whatever the
	 * model last read it to mean. Concrete ceilings, clause counts, lengths and
	 * topic ranges are what actually make two levels sound different.
	 *
	 * Each band carries two topic ranges, general and business; prompt_block()
	 * picks between them from the type of English. Only the topics differ —
	 * the grammar ceiling, the clause count and the length belong to the band
	 * itself and are the same whichever world the sentence is set in.
	 *
	 * @param string $band CEFR band. Re-sanitised here rather than trusted:
	 *                     this text goes verbatim into the prompt, so a stray
	 *                     value must not reach the model as an instruction.
	 * @return array<string,string>
	 */
	public static function rules( $band ) {
		$band  = self::sanitize( $band );
		$rules = array(
			'A1' => array(
				'grammar'         => 'present simple, present continuous, "can", "there is / there are"',
				'clauses'         => 'exactly one clause',
				'length'          => '6-10 words',
				'topics_general'  => 'home, food, the journey to work, the weather, the room you are in',
				'topics_business' => 'the office, colleagues, working hours, a desk, a short email',
			),
			'A2' => array(
				'grammar'         => 'past simple, "going to", comparatives',
				'clauses'         => 'one or two clauses',
				'length'          => '8-13 words',
				'topics_general'  => 'routine and recent past — journeys, shopping, weekends, appointments, the working day',
				'topics_business' => 'routine work — meetings, deadlines, phone calls, orders, a business trip',
			),
			'B1' => array(
				'grammar'         => 'present perfect, first conditional, "used to"',
				'clauses'         => 'one or two clauses',
				'length'          => '9-15 words',
				'topics_general'  => 'experience, plans and opinions — adult life, work, travel, decisions',
				'topics_business' => 'work experience and plans — projects, clients, teams, targets',
			),
			'B2' => array(
				'grammar'         => 'passives, second and third conditional, relative clauses',
				'clauses'         => 'one or two clauses; a third only where it reads naturally',
				'length'          => '11-18 words',
				'topics_general'  => 'abstract, social and hypothetical — issues, consequences, comparisons of ideas',
				'topics_business' => 'business issues and consequences — strategy, budgets, negotiation, markets',
			),
			'C1' => array(
				'grammar'         => 'subordination, hedging, inversion, nominalisation',
				'clauses'         => 'one to three clauses',
				'length'          => '13-22 words',
				'topics_general'  => 'specialised and evaluative — professional, academic and critical subject matter',
				'topics_business' => 'reporting, risk, governance, stakeholders, evaluation',
			),
			'C2' => array(
				'grammar'         => 'the full range, including marked and literary structures',
				'clauses'         => 'one to three clauses',
				'length'          => '13-24 words',
				'topics_general'  => 'nuanced, allusive and register-sensitive',
				'topics_business' => 'board-level argument, diplomacy, implication, understatement',
			),
		);

		return isset( $rules[ $band ] ) ? $rules[ $band ] : $rules[ self::DEFAULT_BAND ];
	}

	/**
	 * The level section of the prompt.
	 *
	 * Deliberately not translated: it is instruction text for the model, not
	 * something a teacher reads.
	 *
	 * @param string $band  CEFR band, re-sanitised for the same reason as in
	 *                      rules(): the band code is interpolated into the text
	 *                      the model reads.
	 * @param string $type  Type of English, already sanitised by the caller and
	 *                      re-sanitised here for the same reason as the band.
	 * @param int    $count How many items this generation covers. Only Mix reads
	 *                      it, and only to state the split as a number: left to
	 *                      itself the model returns 8/2 as readily as 5/5.
	 * @param string $profile Optional profile note for the class (its own, or
	 *                      its one student's), used to choose the contexts the
	 *                      PROFILE sentences are set in. Empty — a class with
	 *                      no profile, or a deck attached to no class — leaves
	 *                      out the PROFILE group and the learner context.
	 * @return string
	 */
	public static function prompt_block( $band, $type = TBTS_Register::DEFAULT_TYPE, $count = 1, $profile = '' ) {
		$band  = self::sanitize( $band );
		$type  = TBTS_Register::sanitize( $type );
		$count = max( 1, (int) $count );
		$rules = self::rules( $band );
		$names = array(
			'A1' => 'elementary',
			'A2' => 'pre-intermediate',
			'B1' => 'intermediate',
			'B2' => 'upper-intermediate',
			'C1' => 'advanced',
			'C2' => 'proficient',
		);
		$name = $names[ $band ];

		// The topic range is the one part of the block the type of English
		// changes. The sentence after it is the same whichever range is in
		// play: it is about the level, not about the domain.
		$moves = 'The topic moves with the level as much as the grammar does: '
			. 'if only the grammar changes and the topic stays generic, the levels become indistinguishable.';

		// The band topic list now describes one strand of the general
		// sentences; WORLD and PROFILE take theirs from the example rules.
		$everyday = "- The general topic range describes the EVERYDAY sentences and sets how abstract all the general sentences are.\n";

		if ( 'general' === $type ) {
			$topic = "- Topic range: {$rules['topics_general']}. {$moves}\n"
				. $everyday;
		} elseif ( 'business' === $type ) {
			$topic = "- Topic range: {$rules['topics_business']}. {$moves}\n"
				// Without this, the model manufactures a boardroom for every
				// word it is handed, and a deck of kitchen vocabulary comes
				// back as nonsense about procurement.
				. "- If the item has no natural business use, write the most neutral professional-adjacent "
				. "sentence rather than forcing a business context around it. A sentence that is merely adult "
				. "and neutral is better than one that invents a boardroom for a word that does not belong in one.\n";
		} else {
			// Business rounds down on an odd count, so a one-item Mix comes
			// back general. That is the right way round: half of one item is
			// no item, and general is the safer of the two to land on.
			$business = intdiv( $count, 2 );
			$general  = $count - $business;

			$topic = "- Topic range, general contexts: {$rules['topics_general']}.\n"
				. "- Topic range, business contexts: {$rules['topics_business']}.\n"
				. "- {$moves}\n"
				. $everyday
				// Stated as a count, not as "about half": asked for a balance
				// the model returns 8/2 as readily as 5/5.
				. "- Exactly {$business} of the {$count} items must use a business context and the remaining "
				. "{$general} must use a general context. Choose which items go in which group yourself, "
				. "putting items that naturally belong to working life in the business group. "
				. "Do not mix the two contexts inside a single sentence.\n";
		}

		// Re-sanitised for the same reason the band and the type are, and
		// harder: this is free text a teacher typed. Collapsing whitespace
		// keeps it on the single quoted line it is introduced on, where it
		// reads as a description and cannot pose as another instruction.
		$profile = trim( preg_replace( '/\s+/u', ' ', (string) $profile ) );

		// A business deck has no general cards to shape, so the block has
		// nothing to apply to. Guarded here rather than left to its own last
		// line: an instruction that cancels itself is one the model may still
		// act on.
		$context = '';
		if ( '' !== $profile && 'business' !== $type ) {
			$context = "\nLearner context for the PROFILE sentences — this describes the learner or the class, written by their teacher:\n"
				. "\"{$profile}\"\n"
				. "- Use this to choose WHERE the PROFILE sentences are set: the interests, places, works, "
				. "people and situations that the learner or the class cares about. If they like films, a PROFILE sentence can "
				. "be about a film, a director, an actor, a scene or a film location.\n"
				. "- Do NOT describe the learner, do NOT write about them, and do NOT address them. Never use \"you\".\n"
				. "- Spread the PROFILE sentences across different details of the description; do not use the "
				. "same detail more than twice.\n"
				. "- Do NOT mention the description itself.\n"
				. "- This never raises the grammar ceiling and never changes the length or clause rules.\n"
				. "- The WORLD, EVERYDAY and business-context sentences ignore this description.\n";
		}

		return "Level of the example sentences — CEFR {$band} ({$name}):\n"
			. "- Grammar ceiling: {$rules['grammar']}. Do not use structures above this ceiling.\n"
			. "- Sentence shape: {$rules['clauses']}.\n"
			. "- Length: {$rules['length']}. Word counts are guardrails, not targets — a natural sentence "
			. "a word or two outside the range beats a stilted one inside it.\n"
			. $topic
			// The learners are adults on every band and in every type. The old
			// A1 and A2 topic lists said "school", and the model duly wrote for
			// children; the lists no longer do, and this says so outright.
			. "- The learners are adults. Do not write sentences pitched at children or about school life.\n"
			// Verbatim, and load-bearing: without it the model quietly swaps a
			// hard target item for an easier synonym and the card teaches
			// nothing.
			. "- The level constrains the language around the target item, never the target item itself. "
			. "If the item is above the requested level, keep it exactly as given and build a sentence at "
			. "the requested level around it. Do not substitute an easier word for the item, and do not "
			. "simplify the item.\n"
			// Level first, then what the sentences are for, then the learner
			// the PROFILE group draws on: the rules are read as a hierarchy.
			. "\n" . TBTS_Examples::block( $band, $type, $count, '' !== $profile && 'business' !== $type )
			. $context;
	}

	/**
	 * The band to suggest for a class, and a line saying where it came from.
	 *
	 * The lowest band present wins, never the average: a sentence pitched at
	 * the weakest student in the room is still understood by the strongest,
	 * and the reverse is not true.
	 *
	 * @param int $class_id Class ID, already checked for ownership.
	 * @return array array( 'suggested' => string|null, 'note' => string )
	 */
	public static function suggest_for_class( $class_id ) {
		$none = array(
			'suggested' => null,
			'note'      => '',
		);

		// Swipe must work normally without Students: no levels to read means
		// no suggestion, not an error.
		if ( ! class_exists( 'TBT_Students' ) || ! method_exists( 'TBT_Students', 'get_level' ) ) {
			return $none;
		}

		$student_ids = TBTS_Classes::student_ids_for_class( $class_id );
		if ( empty( $student_ids ) ) {
			return $none;
		}

		$bands = array();
		foreach ( $student_ids as $student_id ) {
			$band = self::normalise( TBT_Students::get_level( $student_id ) );
			if ( '' !== $band ) {
				$bands[ $student_id ] = $band;
			}
		}

		if ( empty( $bands ) ) {
			return $none;
		}

		$total   = count( $student_ids );
		$counted = count( $bands );

		$sorted = array_values( $bands );
		usort(
			$sorted,
			function ( $a, $b ) {
				return self::index( $a ) - self::index( $b );
			}
		);
		$lowest  = $sorted[0];
		$highest = $sorted[ count( $sorted ) - 1 ];

		return array(
			'suggested' => $lowest,
			'note'      => self::note( $bands, $total, $counted, $lowest, $highest ),
		);
	}

	/**
	 * The profile note to shape examples with for a class, or ''.
	 *
	 * The rule: the class's own profile when one is written; otherwise, in a
	 * class with exactly one student, that student's; otherwise ''. Every
	 * unknown returns ''. This is the text of profile_source_for_class(),
	 * which documents the rule in full, for the generator, which needs no more.
	 *
	 * @param int $class_id Class ID, already checked for ownership by the caller.
	 * @return string
	 */
	public static function profile_for_class( $class_id ) {
		return self::profile_source_for_class( $class_id )['text'];
	}

	/**
	 * The profile note for a class and where it came from.
	 *
	 * The rule, the same one TBT Notes applies:
	 * 1. the class's own profile, when one is written (TBT Students 0.5.0+);
	 * 2. otherwise, in a class with exactly one student, that student's
	 *    profile — several students have several lives, and a merged profile
	 *    describes nobody;
	 * 3. otherwise nothing.
	 *
	 * A class profile therefore replaces the student's own in a one-to-one class.
	 * Every unknown yields nothing: TBT Students inactive or too old, Notes
	 * inactive, an empty class, nothing written. The deck then generates exactly
	 * as it did before profiles existed.
	 *
	 * @param int $class_id Class ID, already checked for ownership by the caller.
	 * @return array{text: string, source: string} source is 'class', 'student' or ''.
	 */
	public static function profile_source_for_class( $class_id ) {
		$none = array( 'text' => '', 'source' => '' );

		// The same guard suggest_for_class() makes over get_level(), for the
		// same reason and one more: Swipe must run with Students deactivated,
		// and with a Students too old to have a profile API at all.
		if ( ! class_exists( 'TBT_Students' ) ) {
			return $none;
		}

		if ( method_exists( 'TBT_Students', 'get_class_profile' ) ) {
			$text = self::clip_profile( TBT_Students::get_class_profile( (int) $class_id ) );
			if ( '' !== $text ) {
				return array( 'text' => $text, 'source' => 'class' );
			}
		}

		if ( ! method_exists( 'TBT_Students', 'get_profile' ) ) {
			return $none;
		}

		$student_ids = TBTS_Classes::student_ids_for_class( $class_id );

		// Exactly one, not at least one: this excludes a group, not merely an
		// empty class. Both come back the same way, with no profile.
		if ( 1 !== count( $student_ids ) ) {
			return $none;
		}

		$text = self::clip_profile( TBT_Students::get_profile( $student_ids[0] ) );

		return '' === $text ? $none : array( 'text' => $text, 'source' => 'student' );
	}

	/**
	 * A profile as it may reach the prompt: trimmed, cut to PROFILE_MAX
	 * characters, and '' for anything that is not a string.
	 *
	 * @param mixed $profile Whatever TBT Students returned.
	 * @return string
	 */
	private static function clip_profile( $profile ) {
		if ( ! is_string( $profile ) ) {
			return '';
		}

		return mb_substr( trim( $profile ), 0, self::PROFILE_MAX );
	}

	/**
	 * The human-readable line under the picker.
	 *
	 * Three forms, because three different things happened: one student with a
	 * level names them, a whole class shows its spread, and a partial class
	 * says how partial it is rather than implying the number covers everyone.
	 *
	 * @param array  $bands   student_id => band, levelled students only.
	 * @param int    $total   Students in the class.
	 * @param int    $counted Students with a level.
	 * @param string $lowest  Lowest band present.
	 * @param string $highest Highest band present.
	 * @return string
	 */
	private static function note( $bands, $total, $counted, $lowest, $highest ) {
		if ( 1 === $total && 1 === $counted ) {
			$student_id = array_key_first( $bands );
			$user       = get_userdata( $student_id );
			$name       = $user ? $user->display_name : '';

			if ( '' !== $name ) {
				/* translators: 1: student name, 2: CEFR band, e.g. "Anna Baran · B1" */
				return sprintf( __( '%1$s · %2$s', 'tbt-swipe' ), $name, $lowest );
			}
			/* translators: %s: CEFR band */
			return sprintf( __( '1 student · %s', 'tbt-swipe' ), $lowest );
		}

		if ( $counted < $total ) {
			return sprintf(
				/* translators: 1: students with a level, 2: students in the class */
				_n(
					'%1$d of %2$d students has a level · set from the lowest',
					'%1$d of %2$d students have a level · set from the lowest',
					$counted,
					'tbt-swipe'
				),
				$counted,
				$total
			);
		}

		if ( $lowest === $highest ) {
			return sprintf(
				/* translators: 1: number of students, 2: CEFR band */
				__( '%1$d students, all %2$s · set from the lowest', 'tbt-swipe' ),
				$counted,
				$lowest
			);
		}

		return sprintf(
			/* translators: 1: number of students, 2: lowest CEFR band, 3: highest CEFR band */
			__( '%1$d students, %2$s–%3$s · set from the lowest', 'tbt-swipe' ),
			$counted,
			$lowest,
			$highest
		);
	}
}
