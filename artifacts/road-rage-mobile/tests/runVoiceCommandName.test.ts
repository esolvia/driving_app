/**
 * Unit tests for the "my name is X" / "call me X" detection block inside
 * runVoiceCommand (artifacts/road-rage-mobile/app/map.tsx).
 *
 * All assertions are made against the REAL production exports from
 * lib/nameCommand.ts — not against local re-implementations — so a
 * regression in production code breaks these tests rather than silently
 * passing.
 *
 * Covers:
 *  - NAME_PATTERN: regex matches / non-matches against realistic phrasings
 *  - normaliseName: first-letter-up, rest-lower capitalisation
 *  - buildNameReply: template produces the expected sarcastic string
 *  - parseNameCommand: returns correct name + reply + history on a match
 *  - parseNameCommand: returns null (fall-through) for non-name commands
 *  - history: user turn and assistant reply are appended; cap at 10 turns
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  NAME_PATTERN,
  NAME_STOPWORDS,
  normaliseName,
  buildNameReply,
  parseNameCommand,
} from '../lib/nameCommand.js';

// ---------------------------------------------------------------------------
// NAME_PATTERN — match coverage (real exported constant)
// ---------------------------------------------------------------------------

test('NAME_PATTERN matches "my name is Steve"', () => {
  assert.ok(NAME_PATTERN.test('my name is Steve'));
});

test('NAME_PATTERN matches "call me Jo"', () => {
  assert.ok(NAME_PATTERN.test('call me Jo'));
});

test('NAME_PATTERN matches "MY NAME IS ALEX" (all-caps)', () => {
  assert.ok(NAME_PATTERN.test('MY NAME IS ALEX'));
});

test('NAME_PATTERN matches "Call Me Alex" (title case)', () => {
  assert.ok(NAME_PATTERN.test('Call Me Alex'));
});

test('NAME_PATTERN matches name with hyphen: "my name is Mary-Jane"', () => {
  assert.ok(NAME_PATTERN.test('my name is Mary-Jane'));
});

test("NAME_PATTERN matches name with apostrophe: \"call me O'Brien\"", () => {
  assert.ok(NAME_PATTERN.test("call me O'Brien"));
});

test('NAME_PATTERN matches short two-letter name: "call me Jo"', () => {
  assert.ok(NAME_PATTERN.test('call me Jo'));
});

test('NAME_PATTERN matches single-letter name: "call me X"', () => {
  assert.ok(NAME_PATTERN.test('call me X'));
});

test('NAME_PATTERN matches phrase mid-utterance: "hey karen my name is Petra"', () => {
  assert.ok(NAME_PATTERN.test('hey karen my name is Petra'));
});

test('NAME_PATTERN captures the name group correctly for "my name is Steve"', () => {
  const m = 'my name is Steve'.match(NAME_PATTERN);
  assert.ok(m !== null, 'expected a match');
  assert.strictEqual(m![1], 'Steve');
});

test('NAME_PATTERN captures the name group correctly for "call me Jo"', () => {
  const m = 'call me Jo'.match(NAME_PATTERN);
  assert.ok(m !== null);
  assert.strictEqual(m![1], 'Jo');
});

// ---------------------------------------------------------------------------
// NAME_PATTERN — non-match coverage (fall-through commands)
// ---------------------------------------------------------------------------

test('NAME_PATTERN does NOT match a plain navigation command', () => {
  assert.ok(!NAME_PATTERN.test('reroute me to the highway'));
});

test('NAME_PATTERN does NOT match "what is my name" (wrong phrasing)', () => {
  assert.ok(!NAME_PATTERN.test('what is my name'));
});

test('"call me a cab" is rejected by parseNameCommand (stopword guard)', () => {
  // The regex itself matches ("a cab" is two alpha words), but the first
  // captured word is a stopword ("a"), so parseNameCommand rejects the whole
  // command — "A" must never be stored as the driver's name.
  assert.strictEqual(parseNameCommand('call me a cab', []), null);
});

test('NAME_PATTERN matches "call me a cab" — the stopword guard, not the regex, rejects it', () => {
  // The multi-word pattern captures "a cab"; the production safeguard lives
  // in parseNameCommand: the first captured word being a stopword ("a")
  // rejects the whole command. This documents the regex behaviour; the
  // stopword-guard tests below assert the downstream null.
  const m = 'call me a cab'.match(NAME_PATTERN);
  assert.ok(m !== null, '"call me a cab" matches NAME_PATTERN');
  assert.strictEqual(m![1], 'a cab');
});

test('NAME_PATTERN does NOT match "reroute me"', () => {
  assert.ok(!NAME_PATTERN.test('reroute me'));
});

test('NAME_PATTERN does NOT match empty string', () => {
  assert.ok(!NAME_PATTERN.test(''));
});

test('NAME_PATTERN does NOT match "my name is 123" (leading digit)', () => {
  assert.ok(!NAME_PATTERN.test('my name is 123'));
});

test('NAME_PATTERN does NOT match "my name is" with no following word', () => {
  assert.ok(!NAME_PATTERN.test('my name is'));
});

// ---------------------------------------------------------------------------
// normaliseName — capitalisation contract (real exported function)
// ---------------------------------------------------------------------------

test('normaliseName: "steve" → "Steve"', () => {
  assert.strictEqual(normaliseName('steve'), 'Steve');
});

test('normaliseName: "ALEX" → "Alex"', () => {
  assert.strictEqual(normaliseName('ALEX'), 'Alex');
});

test('normaliseName: "jO" → "Jo"', () => {
  assert.strictEqual(normaliseName('jO'), 'Jo');
});

test('normaliseName: "mary-jane" → "Mary-jane" (only first char uppercased)', () => {
  assert.strictEqual(normaliseName('mary-jane'), 'Mary-jane');
});

test('normaliseName: single-letter "x" → "X"', () => {
  assert.strictEqual(normaliseName('x'), 'X');
});

test('normaliseName: already-correct "Alice" → "Alice"', () => {
  assert.strictEqual(normaliseName('Alice'), 'Alice');
});

// ---------------------------------------------------------------------------
// buildNameReply — sarcastic reply template (real exported function)
// ---------------------------------------------------------------------------

test('buildNameReply contains the upper-cased name', () => {
  const reply = buildNameReply('Steve');
  assert.ok(reply.includes('STEVE'), `expected "STEVE" in reply, got: ${reply}`);
});

test('buildNameReply starts with "Oh great"', () => {
  const reply = buildNameReply('Alice');
  assert.ok(reply.startsWith('Oh great'), `unexpected start: ${reply}`);
});

test('buildNameReply uses the name upper-cased, not the original case', () => {
  const reply = buildNameReply('Jo');
  assert.ok(reply.includes('JO'), `expected "JO" in reply, got: ${reply}`);
});

// ---------------------------------------------------------------------------
// parseNameCommand — setDriverName contract (name extraction)
// ---------------------------------------------------------------------------

test('parseNameCommand returns correct name for "my name is Steve"', () => {
  const result = parseNameCommand('my name is Steve', []);
  assert.ok(result !== null, 'expected a match');
  assert.strictEqual(result!.name, 'Steve');
});

test('parseNameCommand returns "Alex" for all-caps "MY NAME IS ALEX"', () => {
  const result = parseNameCommand('MY NAME IS ALEX', []);
  assert.ok(result !== null);
  assert.strictEqual(result!.name, 'Alex');
});

test('parseNameCommand returns "Jo" for short name "call me Jo"', () => {
  const result = parseNameCommand('call me Jo', []);
  assert.ok(result !== null);
  assert.strictEqual(result!.name, 'Jo');
});

test('parseNameCommand normalises mixed-case: "my name is sARAH" → "Sarah"', () => {
  const result = parseNameCommand('my name is sARAH', []);
  assert.ok(result !== null);
  assert.strictEqual(result!.name, 'Sarah');
});

// ---------------------------------------------------------------------------
// parseNameCommand — sarcastic reply is returned
// ---------------------------------------------------------------------------

test('parseNameCommand reply matches buildNameReply for the extracted name', () => {
  const result = parseNameCommand('my name is Dave', []);
  assert.ok(result !== null);
  assert.strictEqual(result!.reply, buildNameReply('Dave'));
});

test('parseNameCommand reply contains the upper-cased name', () => {
  const result = parseNameCommand('call me Raj', []);
  assert.ok(result !== null);
  assert.ok(result!.reply.includes('RAJ'), `expected "RAJ" in reply, got: ${result!.reply}`);
});

// ---------------------------------------------------------------------------
// parseNameCommand — chat history is updated correctly
// ---------------------------------------------------------------------------

test('history includes the user command after a name match', () => {
  const cmd = 'my name is Petra';
  const result = parseNameCommand(cmd, []);
  assert.ok(result !== null);
  const userTurn = result!.history.find(
    (t) => t.role === 'user' && t.content === cmd,
  );
  assert.ok(userTurn, 'user turn must be in history');
});

test('history includes the sarcastic assistant reply after a name match', () => {
  const result = parseNameCommand('call me Dave', []);
  assert.ok(result !== null);
  const expected = buildNameReply('Dave');
  const assistantTurn = result!.history.find(
    (t) => t.role === 'assistant' && t.content === expected,
  );
  assert.ok(assistantTurn, 'assistant sarcastic reply must be in history');
});

test('history appends to existing prior turns', () => {
  const prior = [
    { role: 'user' as const, content: 'reroute me' },
    { role: 'assistant' as const, content: 'Fine, recalculating.' },
  ];
  const result = parseNameCommand('my name is Raj', prior);
  assert.ok(result !== null);
  const preserved = result!.history.find((t) => t.content === 'reroute me');
  assert.ok(preserved, 'prior user turn should be preserved in history');
});

test('history is capped at 10 turns when prior history is already full', () => {
  const prior: Array<{ role: 'user' | 'assistant'; content: string }> = [];
  for (let i = 0; i < 5; i++) {
    prior.push({ role: 'user', content: `cmd ${i}` });
    prior.push({ role: 'assistant', content: `reply ${i}` });
  }
  const result = parseNameCommand('my name is Sam', prior);
  assert.ok(result !== null);
  assert.ok(
    result!.history.length <= 10,
    `history length ${result!.history.length} exceeds 10`,
  );
});

test('history ends with user turn followed immediately by assistant turn', () => {
  const result = parseNameCommand('call me Leo', []);
  assert.ok(result !== null);
  const h = result!.history;
  assert.strictEqual(h[h.length - 1].role, 'assistant', 'last turn must be assistant');
  assert.strictEqual(h[h.length - 2].role, 'user', 'second-last turn must be user');
});

// ---------------------------------------------------------------------------
// parseNameCommand — fall-through (non-name commands return null)
// ---------------------------------------------------------------------------

test('parseNameCommand returns null for "take me to the nearest gas station"', () => {
  assert.strictEqual(parseNameCommand('take me to the nearest gas station', []), null);
});

test('parseNameCommand returns null for "what is the traffic like?"', () => {
  assert.strictEqual(parseNameCommand('what is the traffic like?', []), null);
});

test('parseNameCommand returns null for "reroute me"', () => {
  assert.strictEqual(parseNameCommand('reroute me', []), null);
});

test('parseNameCommand returns null for empty command', () => {
  assert.strictEqual(parseNameCommand('', []), null);
});

test('parseNameCommand returns null for "what is my name" (wrong phrasing)', () => {
  assert.strictEqual(parseNameCommand('what is my name', []), null);
});

// ---------------------------------------------------------------------------
// NAME_PATTERN — boundary: 30-char limit, leading digits, disallowed symbols,
// trailing punctuation
// ---------------------------------------------------------------------------

// The character class allows 1 leading alpha + up to 29 more = 30 chars total.
const NAME_30 = 'A' + 'b'.repeat(29); // exactly 30 chars
const NAME_31 = 'A' + 'b'.repeat(30); // 31 chars — regex stops at 30

test('NAME_PATTERN matches a name of exactly 30 characters', () => {
  const input = `my name is ${NAME_30}`;
  const m = input.match(NAME_PATTERN);
  assert.ok(m !== null, 'expected a match for a 30-char name');
  assert.strictEqual(m![1].length, 30, `captured name should be 30 chars, got ${m![1].length}`);
  assert.strictEqual(m![1], NAME_30);
});

test('NAME_PATTERN does NOT match a name of 31 characters (boundary lookahead rejects it)', () => {
  // The 31st char is still a letter, so the lookahead (requires \s, $, or punctuation
  // after the 30-char capture) fails — the whole match is rejected rather than silently
  // truncated, so a 31-char name can never teach a false 30-char name.
  const input = `my name is ${NAME_31}`;
  assert.ok(
    !NAME_PATTERN.test(input),
    `a 31-char all-alpha name must be fully rejected, not stored as a 30-char name`,
  );
});

test('NAME_PATTERN does NOT match "my name is 4eva" (leading digit)', () => {
  assert.ok(
    !NAME_PATTERN.test('my name is 4eva'),
    '"my name is 4eva" must not match because first char is a digit',
  );
});

test('NAME_PATTERN does NOT match "my name is 4ever" (leading digit)', () => {
  assert.ok(
    !NAME_PATTERN.test('my name is 4ever'),
    '"my name is 4ever" must not match because first char is a digit',
  );
});

test('NAME_PATTERN does NOT match "call me 123" (all digits)', () => {
  assert.ok(!NAME_PATTERN.test('call me 123'));
});

test('NAME_PATTERN does NOT match "my name is Steve@work" (disallowed symbol fully rejects match)', () => {
  // The boundary lookahead requires whitespace, EOS, or sentence punctuation after
  // the name — "@" satisfies none of those, so the entire match is rejected.
  // This prevents "Steve" being silently stored as the driver's name.
  assert.ok(
    !NAME_PATTERN.test('my name is Steve@work'),
    '"my name is Steve@work" must be fully rejected, not match "Steve"',
  );
});

test('NAME_PATTERN does NOT match "my name is Anne#123" (hash symbol fully rejects match)', () => {
  assert.ok(
    !NAME_PATTERN.test('my name is Anne#123'),
    '"my name is Anne#123" must be fully rejected, not match "Anne"',
  );
});

test('NAME_PATTERN does not consume trailing period into the captured name', () => {
  const m = 'my name is Chris.'.match(NAME_PATTERN);
  assert.ok(m !== null, 'expected a match');
  assert.strictEqual(m![1], 'Chris', `trailing "." must not be in capture; got "${m![1]}"`);
});

test('NAME_PATTERN does not consume trailing exclamation mark into the captured name', () => {
  const m = 'call me Jordan!'.match(NAME_PATTERN);
  assert.ok(m !== null, 'expected a match');
  assert.strictEqual(m![1], 'Jordan', `trailing "!" must not be in capture; got "${m![1]}"`);
});

test('NAME_PATTERN does not consume trailing comma into the captured name', () => {
  const m = 'my name is Taylor, please'.match(NAME_PATTERN);
  assert.ok(m !== null, 'expected a match');
  assert.strictEqual(m![1], 'Taylor', `trailing "," must not be in capture; got "${m![1]}"`);
});

test('NAME_PATTERN does not consume trailing question mark into the captured name', () => {
  const m = 'call me Sam?'.match(NAME_PATTERN);
  assert.ok(m !== null, 'expected a match');
  assert.strictEqual(m![1], 'Sam');
});

// Verify parseNameCommand rejects symbol-polluted inputs — the lookahead in
// NAME_PATTERN ensures the match fails entirely rather than silently teaching
// a partial name.
test('parseNameCommand returns null for "my name is Steve@work" (symbol in suffix rejects whole match)', () => {
  assert.strictEqual(
    parseNameCommand('my name is Steve@work', []),
    null,
    '"my name is Steve@work" must return null — "Steve" must not be stored as the driver\'s name',
  );
});

test('parseNameCommand returns null for "my name is 4eva"', () => {
  assert.strictEqual(parseNameCommand('my name is 4eva', []), null);
});

test('parseNameCommand returns null for "call me 007"', () => {
  assert.strictEqual(parseNameCommand('call me 007', []), null);
});

// ---------------------------------------------------------------------------
// NAME_PATTERN + parseNameCommand — multi-word names: NO silent truncation.
// "my name is Mary Jane" stores the FULL name "Mary Jane". Trailing filler
// words (stopwords like "please") end the name; a name over the length cap
// is rejected outright (null), never shortened.
// ---------------------------------------------------------------------------

test('NAME_PATTERN captures the full "Mary Jane" from "my name is Mary Jane"', () => {
  const m = 'my name is Mary Jane'.match(NAME_PATTERN);
  assert.ok(m !== null, 'expected a match');
  assert.strictEqual(m![1], 'Mary Jane', `must capture both words; got "${m![1]}"`);
});

test('NAME_PATTERN captures the full "Mary Jane Watson" (three words)', () => {
  const m = 'my name is Mary Jane Watson'.match(NAME_PATTERN);
  assert.ok(m !== null, 'expected a match');
  assert.strictEqual(m![1], 'Mary Jane Watson');
});

test('parseNameCommand stores "Mary Jane" for "my name is Mary Jane" — no truncation', () => {
  const result = parseNameCommand('my name is Mary Jane', []);
  assert.ok(result !== null, 'expected a match');
  assert.strictEqual(result!.name, 'Mary Jane');
});

test('parseNameCommand stores "Mary Jane Watson" for the three-word form', () => {
  const result = parseNameCommand('my name is Mary Jane Watson', []);
  assert.ok(result !== null);
  assert.strictEqual(result!.name, 'Mary Jane Watson');
});

test('parseNameCommand stores "Anna Maria" for "call me Anna Maria"', () => {
  const result = parseNameCommand('call me Anna Maria', []);
  assert.ok(result !== null);
  assert.strictEqual(result!.name, 'Anna Maria');
});

test('parseNameCommand normalises multi-word case: "mary jane" → "Mary Jane"', () => {
  const result = parseNameCommand('my name is mary jane', []);
  assert.ok(result !== null);
  assert.strictEqual(result!.name, 'Mary Jane');
});

test('parseNameCommand reply for "my name is Mary Jane" contains the FULL upper-cased name', () => {
  const result = parseNameCommand('my name is Mary Jane', []);
  assert.ok(result !== null);
  assert.strictEqual(result!.reply, buildNameReply('Mary Jane'));
  assert.ok(result!.reply.includes('MARY JANE'), 'reply must contain the full name');
});

test('trailing filler stopword ends the name: "my name is Steve please slow down" → "Steve"', () => {
  const result = parseNameCommand('my name is Steve please slow down', []);
  assert.ok(result !== null);
  assert.strictEqual(result!.name, 'Steve');
});

test('stopword between words ends the name: "call me Mary and drive" → "Mary"', () => {
  const result = parseNameCommand('call me Mary and drive', []);
  assert.ok(result !== null);
  assert.strictEqual(result!.name, 'Mary');
});

test('a four-word name is REJECTED, not trimmed to three words: "my name is Mary Jane Watson Smith"', () => {
  // The regex captures the full four-word run; the parser sees 4 name words
  // (> MAX_NAME_WORDS) and rejects — "Smith" must never be silently dropped.
  const result = parseNameCommand('my name is Mary Jane Watson Smith', []);
  assert.strictEqual(result, null, 'four-word name must be rejected, never stored as "Mary Jane Watson"');
});

test('a short four-word name is also REJECTED (word-count guard, not length guard): "call me A B C D"', () => {
  const result = parseNameCommand('call me A B C D', []);
  assert.strictEqual(result, null, '"A B C D" is 4 words — must be rejected despite being short');
});

test('an over-30-char trailing word REJECTS the whole command — no backtrack to "Mary Jane"', () => {
  // 31-char third word: the regex must not backtrack to the valid "Mary Jane"
  // prefix and silently drop the malformed word.
  const badWord = 'A' + 'b'.repeat(30);
  const input = `my name is Mary Jane ${badWord}`;
  assert.ok(!NAME_PATTERN.test(input), 'pattern must not match a valid prefix');
  assert.strictEqual(parseNameCommand(input, []), null);
});

test('a trailing malformed token REJECTS the whole command: "my name is Mary Jane Wat$on"', () => {
  const input = 'my name is Mary Jane Wat$on';
  assert.ok(!NAME_PATTERN.test(input), 'pattern must not match the "Mary Jane" prefix');
  assert.strictEqual(parseNameCommand(input, []), null);
});

test('a malformed second word REJECTS the whole command: "call me Steve 4ever"', () => {
  assert.strictEqual(parseNameCommand('call me Steve 4ever', []), null);
});

test('a multi-word name exceeding the 30-char cap is REJECTED, not truncated', () => {
  // Two 20-char words → 41 chars with the space: over MAX_NAME_LENGTH.
  const long = 'A' + 'b'.repeat(19);
  const result = parseNameCommand(`my name is ${long} ${long}`, []);
  assert.strictEqual(result, null, 'over-length multi-word name must be rejected outright');
});

// Hyphenated multi-part names remain the supported single-token workaround.
test('parseNameCommand keeps the full hyphenated name "Mary-jane" for "my name is Mary-Jane"', () => {
  const result = parseNameCommand('my name is Mary-Jane', []);
  assert.ok(result !== null);
  assert.strictEqual(result!.name, 'Mary-jane');
});

// ---------------------------------------------------------------------------
// parseNameCommand — stopword guard: article/pronoun single-letter captures
// ("call me a cab", "call me i") must NOT be stored as the driver's name.
// Intentional one-char names that aren't stopwords (e.g. "X") stay allowed.
// ---------------------------------------------------------------------------

test('parseNameCommand returns null for "call me a cab" (article "a" is a stopword)', () => {
  assert.strictEqual(
    parseNameCommand('call me a cab', []),
    null,
    '"call me a cab" must return null — "A" must not be stored as the driver\'s name',
  );
});

test('parseNameCommand returns null for "call me i" (pronoun "i" is a stopword)', () => {
  assert.strictEqual(parseNameCommand('call me i', []), null);
});

test('parseNameCommand returns null for "call me A taxi" (case-insensitive stopword)', () => {
  assert.strictEqual(parseNameCommand('call me A taxi', []), null);
});

test('parseNameCommand returns null for "my name is I think Steve" (leading "I" captured)', () => {
  // The regex captures "I" here; the stopword guard rejects it rather than
  // teaching "I" as the driver's name.
  assert.strictEqual(parseNameCommand('my name is I think Steve', []), null);
});

test('parseNameCommand still allows intentional non-stopword one-char name "call me X"', () => {
  const result = parseNameCommand('call me X', []);
  assert.ok(result !== null, 'one-char non-stopword names remain valid');
  assert.strictEqual(result!.name, 'X');
});

test('NAME_STOPWORDS contains exactly the article/pronoun letters "a" and "i"', () => {
  assert.deepStrictEqual([...NAME_STOPWORDS].sort(), ['a', 'i']);
});

test('multi-char names starting with a stopword letter are unaffected: "call me Ian"', () => {
  const result = parseNameCommand('call me Ian', []);
  assert.ok(result !== null);
  assert.strictEqual(result!.name, 'Ian');
});

// ---------------------------------------------------------------------------
// speakAndWait integration — confirm TTS is invoked (or skipped) correctly
//
// runVoiceCommand (map.tsx) does:
//   const nameCmd = parseNameCommand(command, history);
//   if (nameCmd) {
//     setDriverName(nameCmd.name);
//     voiceHistoryRef.current = nameCmd.history;
//     await speakAndWait(nameCmd.reply, opts);   ← must fire
//     return;
//   }
//   // ... fall-through to AI chat path (speakAndWait is NOT called here for name cmds)
//
// These tests reproduce that control flow with an inline stub so a future
// accidental removal of the await speakAndWait(nameCmd.reply) line is caught.
// ---------------------------------------------------------------------------

/** Minimal reproduction of the name-command branch inside runVoiceCommand. */
async function runNameBranch(
  command: string,
  speakAndWait: (text: string) => Promise<void>,
): Promise<void> {
  const nameCmd = parseNameCommand(command, []);
  if (nameCmd) {
    // mirrors: setDriverName(nameCmd.name) — omitted (side-effect, not under test)
    await speakAndWait(nameCmd.reply);
    return;
  }
  // fall-through path — speakAndWait is NOT called for unrecognised commands
}

test('speakAndWait is called exactly once with the sarcastic reply on a name match', async () => {
  const calls: string[] = [];
  const stub = async (text: string) => { calls.push(text); };

  await runNameBranch('my name is Steve', stub);

  assert.strictEqual(calls.length, 1, 'speakAndWait must be called exactly once');
  const expected = buildNameReply('Steve');
  assert.strictEqual(calls[0], expected,
    `speakAndWait received "${calls[0]}" but expected "${expected}"`);
});

test('speakAndWait is called with the correct reply for "call me Raj"', async () => {
  const calls: string[] = [];
  const stub = async (text: string) => { calls.push(text); };

  await runNameBranch('call me Raj', stub);

  assert.strictEqual(calls.length, 1, 'speakAndWait must be called exactly once');
  assert.ok(calls[0].includes('RAJ'),
    `expected "RAJ" in speakAndWait argument, got: ${calls[0]}`);
});

test('speakAndWait is NOT called when the command contains no name pattern', async () => {
  const calls: string[] = [];
  const stub = async (text: string) => { calls.push(text); };

  await runNameBranch('reroute me to the highway', stub);

  assert.strictEqual(calls.length, 0,
    `speakAndWait should not be called for non-name commands, but got: ${JSON.stringify(calls)}`);
});

test('speakAndWait is NOT called for an empty command', async () => {
  const calls: string[] = [];
  const stub = async (text: string) => { calls.push(text); };

  await runNameBranch('', stub);

  assert.strictEqual(calls.length, 0,
    'speakAndWait should not be called for an empty command');
});

// ---------------------------------------------------------------------------
// Muted name learning — pending-reply recovery (#552)
//
// map.tsx speakAndWait does:
//   if (!voiceOn && !opts?.forceAudio) {
//     pendingVoiceTurnReplyRef.current = text;   // store, don't speak
//     return null;
//   }
//   pendingVoiceTurnReplyRef.current = '';       // speaking now — clear stale
//   ...stream audio...
//
// and the voice-recovery useEffect does:
//   if (voiceOn && pendingVoiceTurnReplyRef.current) {
//     const reply = pendingVoiceTurnReplyRef.current;
//     pendingVoiceTurnReplyRef.current = '';
//     speak(reply);
//   }
//
// These tests drive the REAL name branch (parseNameCommand / buildNameReply)
// through a faithful model of that store-and-replay contract, confirming the
// driver hears the sarcastic name reply after re-enabling voice — never
// silence — when voiceOn was false at the moment the name was learned.
// ---------------------------------------------------------------------------

/**
 * Faithful model of speakAndWait's mute gate + the voice-recovery useEffect
 * from map.tsx, holding pendingVoiceTurnReplyRef as `pendingRef`.
 */
class MutedSpeakHarness {
  pendingRef = ''; // pendingVoiceTurnReplyRef.current
  voiceOn: boolean;
  readonly spoken: string[] = [];

  constructor(voiceOn: boolean) {
    this.voiceOn = voiceOn;
  }

  /** Mirrors speakAndWait(text) — returns null (no barge text) as in map.tsx. */
  async speakAndWait(text: string): Promise<string | null> {
    if (!text) return null;
    if (!this.voiceOn) {
      this.pendingRef = text; // store for replay when voice re-enables
      return null;
    }
    this.pendingRef = '';
    this.spoken.push(text);
    return null;
  }

  /** Mirrors the voice-recovery useEffect — fires when voiceOn flips. */
  setVoiceOn(value: boolean) {
    this.voiceOn = value;
    if (this.voiceOn && this.pendingRef) {
      const reply = this.pendingRef;
      this.pendingRef = '';
      this.spoken.push(reply); // speak(reply)
    }
  }
}

/** The name branch from runVoiceCommand, wired to the harness's speakAndWait. */
async function runNameBranchMuted(
  command: string,
  harness: MutedSpeakHarness,
): Promise<{ name: string } | null> {
  const nameCmd = parseNameCommand(command, []);
  if (nameCmd) {
    // mirrors setDriverName(nameCmd.name) — the name IS saved even while muted
    await harness.speakAndWait(nameCmd.reply);
    return { name: nameCmd.name };
  }
  return null;
}

test('name branch with voiceOn=false stores the real buildNameReply in the pending ref', async () => {
  const h = new MutedSpeakHarness(false);
  const result = await runNameBranchMuted('my name is Steve', h);

  assert.ok(result !== null, 'name command must still be recognised while muted');
  assert.strictEqual(result!.name, 'Steve', 'the name must be saved even while muted');
  assert.deepEqual(h.spoken, [], 'nothing may be spoken while voice is off');
  assert.strictEqual(
    h.pendingRef,
    buildNameReply('Steve'),
    'the pending ref must hold exactly the reply produced by the real buildNameReply',
  );
});

test('re-enabling voice replays the stored name reply exactly once', async () => {
  const h = new MutedSpeakHarness(false);
  await runNameBranchMuted('call me Raj', h);
  assert.strictEqual(h.spoken.length, 0, 'still silent before re-enable');

  h.setVoiceOn(true);

  assert.deepEqual(h.spoken, [buildNameReply('Raj')],
    're-enabling voice must speak the real sarcastic name reply');
  assert.strictEqual(h.pendingRef, '', 'pending ref must be cleared after replay');

  // A second toggle must NOT replay it again (ref cleared before speak)
  h.setVoiceOn(false);
  h.setVoiceOn(true);
  assert.strictEqual(h.spoken.length, 1, 'the reply must never replay twice');
});

test('name branch with voiceOn=true speaks immediately and stores nothing', async () => {
  const h = new MutedSpeakHarness(true);
  await runNameBranchMuted('my name is Dave', h);

  assert.deepEqual(h.spoken, [buildNameReply('Dave')]);
  assert.strictEqual(h.pendingRef, '', 'no pending reply when voice was on');
});

test('multi-word name reply survives the mute-then-unmute round trip intact', async () => {
  const h = new MutedSpeakHarness(false);
  await runNameBranchMuted('my name is Mary Jane', h);

  h.setVoiceOn(true);
  assert.deepEqual(h.spoken, [buildNameReply('Mary Jane')]);
  assert.ok(h.spoken[0].includes('MARY JANE'), 'replayed reply must contain the full name');
});

test('non-name command while muted stores nothing — re-enable stays silent', async () => {
  const h = new MutedSpeakHarness(false);
  const result = await runNameBranchMuted('reroute me to the highway', h);

  assert.strictEqual(result, null);
  assert.strictEqual(h.pendingRef, '', 'nothing may be stored for a non-name command');
  h.setVoiceOn(true);
  assert.deepEqual(h.spoken, [], 're-enable must not speak anything');
});

// ─── Source-wiring guards: keep the model above truthful to map.tsx ─────────

import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const mapSrcForNameRecovery = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '../app/map.tsx'),
  'utf8',
);

test('map.tsx name branch awaits speakAndWait(nameCmd.reply) — the reply flows into the mute gate', () => {
  assert.ok(
    mapSrcForNameRecovery.includes('await speakAndWait(nameCmd.reply'),
    'runVoiceCommand name branch must route the reply through speakAndWait so the mute gate can store it',
  );
});

test('map.tsx speakAndWait stores text in pendingVoiceTurnReplyRef when muted', () => {
  assert.ok(
    mapSrcForNameRecovery.includes('pendingVoiceTurnReplyRef.current = text'),
    'speakAndWait must store the reply in pendingVoiceTurnReplyRef when voiceOn is false',
  );
});

test('map.tsx has the voice-recovery effect that replays the pending reply', () => {
  const idx = mapSrcForNameRecovery.indexOf('Voice-command reply recovery');
  assert.ok(idx !== -1, 'recovery effect comment must exist');
  const body = mapSrcForNameRecovery.slice(idx, idx + 600);
  assert.ok(body.includes('pendingVoiceTurnReplyRef.current'), 'effect must read the pending ref');
  assert.ok(body.includes('speak(reply)'), 'effect must replay via speak(reply)');
});

// ---------------------------------------------------------------------------
// TTS failure — the driver's name must be saved even when speakAndWait throws
// (task-553: prevent a silent name-drop).
//
// runVoiceCommand (map.tsx) wraps the name branch in try/catch:
//   try {
//     const nameCmd = parseNameCommand(command, history);
//     if (nameCmd) {
//       setDriverName(nameCmd.name);            ← BEFORE the awaited TTS call
//       voiceHistoryRef.current = nameCmd.history;
//       bargeText = await speakAndWait(nameCmd.reply, opts);  ← may throw
//       return bargeText;
//     }
//     ...
//   } catch (e) {
//     bargeText = await speakAndWait(characterFallback('idle', rageLevel), opts);
//   }
//
// If speakAndWait throws (network error, audio device failure), the name is
// already persisted, and the catch path must speak a fallback quip — never
// silence. The harness below mirrors that exact control flow.
// ---------------------------------------------------------------------------

const FALLBACK_QUIP = 'Ugh, my voice glitched. Anyway — eyes on the road.';

/**
 * Faithful reproduction of runVoiceCommand's name branch INCLUDING the
 * surrounding try/catch and the catch-path fallback speak.
 */
async function runNameBranchWithCatch(
  command: string,
  deps: {
    setDriverName: (name: string) => void;
    speakAndWait: (text: string) => Promise<string | null>;
    characterFallback: () => string;
  },
): Promise<string | null> {
  let bargeText: string | null = null;
  try {
    const nameCmd = parseNameCommand(command, []);
    if (nameCmd) {
      deps.setDriverName(nameCmd.name); // persisted BEFORE TTS — survives a throw
      bargeText = await deps.speakAndWait(nameCmd.reply);
      return bargeText;
    }
  } catch {
    bargeText = await deps.speakAndWait(deps.characterFallback());
  }
  return bargeText;
}

test('setDriverName is still called with the correct name when speakAndWait throws', async () => {
  const savedNames: string[] = [];
  let call = 0;
  await runNameBranchWithCatch('my name is Steve', {
    setDriverName: (n) => savedNames.push(n),
    speakAndWait: async () => {
      call += 1;
      if (call === 1) throw new Error('TTS network failure');
      return null;
    },
    characterFallback: () => FALLBACK_QUIP,
  });

  assert.deepStrictEqual(savedNames, ['Steve'],
    `driver name must be saved despite the TTS failure; got ${JSON.stringify(savedNames)}`);
});

test('the catch-path fallback quip is spoken (not silence) after a TTS failure', async () => {
  const spoken: string[] = [];
  let call = 0;
  await runNameBranchWithCatch('call me Raj', {
    setDriverName: () => {},
    speakAndWait: async (text) => {
      call += 1;
      if (call === 1) throw new Error('audio device failure');
      spoken.push(text);
      return null;
    },
    characterFallback: () => FALLBACK_QUIP,
  });

  assert.strictEqual(spoken.length, 1,
    'exactly one fallback quip must be spoken after the failed name reply');
  assert.strictEqual(spoken[0], FALLBACK_QUIP,
    `the catch path must speak the characterFallback quip; got "${spoken[0]}"`);
});

test('the first (failed) speakAndWait call received the sarcastic name reply', async () => {
  const attempted: string[] = [];
  let call = 0;
  await runNameBranchWithCatch('my name is Dave', {
    setDriverName: () => {},
    speakAndWait: async (text) => {
      call += 1;
      attempted.push(text);
      if (call === 1) throw new Error('boom');
      return null;
    },
    characterFallback: () => FALLBACK_QUIP,
  });

  assert.strictEqual(attempted[0], buildNameReply('Dave'),
    'the first TTS attempt must be the sarcastic name reply');
  assert.strictEqual(attempted[1], FALLBACK_QUIP,
    'the second TTS attempt must be the fallback quip');
});

test('happy path unchanged: no fallback quip when speakAndWait succeeds', async () => {
  const spoken: string[] = [];
  await runNameBranchWithCatch('my name is Petra', {
    setDriverName: () => {},
    speakAndWait: async (text) => { spoken.push(text); return null; },
    characterFallback: () => FALLBACK_QUIP,
  });

  assert.deepStrictEqual(spoken, [buildNameReply('Petra')],
    'only the name reply is spoken when TTS succeeds');
});

// ---------------------------------------------------------------------------
// Source guards — the harness above only proves the intended flow works; these
// confirm map.tsx actually still HAS that flow (setDriverName before the
// awaited TTS call, and a catch path that speaks characterFallback).
// ---------------------------------------------------------------------------

const MAP_SRC = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), '../app/map.tsx'),
  'utf8',
);

test('source: setDriverName(nameCmd.name) appears BEFORE the awaited speakAndWait(nameCmd.reply)', () => {
  const setIdx = MAP_SRC.indexOf('setDriverName(nameCmd.name)');
  const speakIdx = MAP_SRC.indexOf('await speakAndWait(nameCmd.reply');
  assert.ok(setIdx !== -1, 'map.tsx must call setDriverName(nameCmd.name)');
  assert.ok(speakIdx !== -1, 'map.tsx must await speakAndWait(nameCmd.reply, ...)');
  assert.ok(setIdx < speakIdx,
    'setDriverName must run before the TTS call so a TTS failure cannot drop the name');
});

test('source: runVoiceCommand catch path speaks the characterFallback quip', () => {
  assert.ok(
    /catch\s*\(e\)\s*\{[\s\S]{0,300}?await speakAndWait\(characterFallback\(/.test(MAP_SRC),
    'the runVoiceCommand catch block must speak characterFallback(...) — never fail silently',
  );
});
