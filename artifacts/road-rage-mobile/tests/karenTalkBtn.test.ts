/**
 * Regression tests: tapping Karen's face must still trigger her voice.
 *
 * The TALK button was refactored from a plain mic Pressable to a custom
 * animated component (KarenTalkBtn / AnimatedKarenFab).  If the onPress
 * wiring broke, the animation would still fire but Karen would never respond —
 * a silent regression.
 *
 * React Native cannot be fully rendered in a plain Node test runner, so these
 * tests assert at the source level — the same pattern used throughout this
 * test suite.
 *
 * Coverage:
 *   1. KarenTalkBtn (RouteBottomSheet) — testID="open-chat" is on the Pressable,
 *      and the Pressable's onPress prop is wired to the onPress argument.
 *   2. Both variants (wide & icon) pass onPress through to their Pressable.
 *   3. AnimatedKarenFab (map.tsx) — testID="chat-fab" is on the Pressable,
 *      and the Pressable's onPress prop is wired to the onPress argument.
 *   4. map.tsx wires onPress={startManualTurn} to AnimatedKarenFab.
 *   5. map.tsx wires onTalk={startManualTurn} to RouteBottomSheet.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dir = dirname(fileURLToPath(import.meta.url));

const routeBottomSheetSrc = readFileSync(
  join(__dir, '../components/RouteBottomSheet.tsx'),
  'utf8',
);

const mapSrc = readFileSync(
  join(__dir, '../app/map.tsx'),
  'utf8',
);

// ─── KarenTalkBtn: testID forwarding ─────────────────────────────────────────

test('KarenTalkBtn Pressable carries testID={testID} — not hardcoded, not missing', () => {
  // The component receives testID as a prop and must forward it to the Pressable.
  // A hardcoded string or a missing prop means our test query won't reach the button.
  assert.ok(
    routeBottomSheetSrc.includes('testID={testID}'),
    'KarenTalkBtn must forward `testID={testID}` to the Pressable — a missing or hardcoded testID would prevent automated test selectors from reaching the button',
  );
});

test('KarenTalkBtn Pressable carries onPress={onPress} — not just onPressIn/onPressOut', () => {
  // The animation handlers (onPressIn/onPressOut) only drive visuals.
  // The voice turn is triggered exclusively by onPress.  If onPress is absent,
  // tapping looks correct but Karen never responds.
  assert.ok(
    routeBottomSheetSrc.includes('onPress={onPress}'),
    'KarenTalkBtn Pressable must wire `onPress={onPress}` — animation-only wiring (onPressIn/onPressOut) would silence Karen on every tap',
  );
});

// ─── KarenTalkBtn: wide variant (pre-navigation row) ─────────────────────────

test('KarenTalkBtn wide variant Pressable is the outer element — testID and onPress are on it', () => {
  // Extract the KarenTalkBtn function body for narrower assertions.
  const fnStart = routeBottomSheetSrc.indexOf('function KarenTalkBtn(');
  const fnEnd = routeBottomSheetSrc.indexOf('\nfunction ', fnStart + 1);
  const fnBody = fnEnd !== -1
    ? routeBottomSheetSrc.slice(fnStart, fnEnd)
    : routeBottomSheetSrc.slice(fnStart, fnStart + 4000);

  // The wide variant returns a Pressable directly (not a child View).
  assert.ok(
    fnBody.includes("variant === 'wide'"),
    'KarenTalkBtn must branch on `variant === "wide"` to render the pre-navigation row',
  );

  // Both the wide and icon return blocks must carry testID and onPress.
  const wideBlock = fnBody.slice(fnBody.indexOf("variant === 'wide'"));
  assert.ok(
    wideBlock.includes('testID={testID}'),
    'KarenTalkBtn wide variant Pressable must carry `testID={testID}`',
  );
  assert.ok(
    wideBlock.includes('onPress={onPress}'),
    'KarenTalkBtn wide variant Pressable must carry `onPress={onPress}` so tapping triggers the handler',
  );
});

test('KarenTalkBtn icon variant Pressable also carries testID and onPress', () => {
  // Extract function body for the icon branch.
  const fnStart = routeBottomSheetSrc.indexOf('function KarenTalkBtn(');
  const fnEnd = routeBottomSheetSrc.indexOf('\nfunction ', fnStart + 1);
  const fnBody = fnEnd !== -1
    ? routeBottomSheetSrc.slice(fnStart, fnEnd)
    : routeBottomSheetSrc.slice(fnStart, fnStart + 4000);

  // The icon branch is rendered after the early return for the wide variant.
  // Find the second Pressable block (icon variant).
  const firstPressableEnd = fnBody.indexOf('</Pressable>');
  const iconBlock = fnBody.slice(firstPressableEnd + 1);

  assert.ok(
    iconBlock.includes('testID={testID}'),
    'KarenTalkBtn icon variant Pressable must also carry `testID={testID}` — both variants appear in the DOM depending on navigation state',
  );
  assert.ok(
    iconBlock.includes('onPress={onPress}'),
    'KarenTalkBtn icon variant Pressable must also carry `onPress={onPress}`',
  );
});

// ─── RouteBottomSheet: wires testID="open-chat" and onPress=onTalk ───────────

test('RouteBottomSheet passes testID="open-chat" to KarenTalkBtn', () => {
  assert.ok(
    routeBottomSheetSrc.includes('testID="open-chat"'),
    'RouteBottomSheet must pass `testID="open-chat"` to KarenTalkBtn so the button is findable by test selectors',
  );
});

test('RouteBottomSheet wires onPress={onTalk} to every KarenTalkBtn instance', () => {
  // Every usage of KarenTalkBtn must forward onTalk as its onPress prop.
  // A KarenTalkBtn without onPress={onTalk} would animate but never speak.
  const matches = routeBottomSheetSrc.match(/onPress=\{onTalk\}/g) ?? [];
  assert.ok(
    matches.length >= 2,
    `RouteBottomSheet must wire onPress={onTalk} to KarenTalkBtn in both navigation states — found ${matches.length} occurrence(s), expected at least 2 (pre-nav wide + during-nav icon)`,
  );
});

test('both KarenTalkBtn usages in RouteBottomSheet carry testID="open-chat"', () => {
  const matches = routeBottomSheetSrc.match(/testID="open-chat"/g) ?? [];
  assert.ok(
    matches.length >= 2,
    `RouteBottomSheet must render testID="open-chat" on KarenTalkBtn in both navigation states — found ${matches.length} occurrence(s), expected at least 2`,
  );
});

// ─── AnimatedKarenFab (map.tsx): testID and onPress wiring ───────────────────

test('AnimatedKarenFab Pressable carries testID="chat-fab"', () => {
  assert.ok(
    mapSrc.includes('testID="chat-fab"'),
    'AnimatedKarenFab Pressable must carry `testID="chat-fab"` so the FAB is reachable by automated selectors — missing this testID silently breaks any test that queries the button',
  );
});

test('AnimatedKarenFab Pressable carries onPress={onPress}', () => {
  // Extract the AnimatedKarenFab function body.
  const fnStart = mapSrc.indexOf('function AnimatedKarenFab(');
  const fnEnd = mapSrc.indexOf('\nfunction ', fnStart + 1);
  const fnBody = fnEnd !== -1
    ? mapSrc.slice(fnStart, fnEnd)
    : mapSrc.slice(fnStart, fnStart + 3000);

  assert.ok(
    fnBody.includes('onPress={onPress}'),
    'AnimatedKarenFab Pressable must wire `onPress={onPress}` — without this the animation plays but no voice turn starts',
  );
});

test('AnimatedKarenFab Pressable has testID and onPress on the same element', () => {
  // Both props must appear together on the Pressable to ensure the press
  // actually reaches the handler when a test finds the element by testID.
  const fnStart = mapSrc.indexOf('function AnimatedKarenFab(');
  const fnEnd = mapSrc.indexOf('\nfunction ', fnStart + 1);
  const fnBody = fnEnd !== -1
    ? mapSrc.slice(fnStart, fnEnd)
    : mapSrc.slice(fnStart, fnStart + 3000);

  // Find the Pressable block.
  const pressableStart = fnBody.indexOf('<Pressable');
  const pressableEnd = fnBody.indexOf('>', pressableStart);
  const pressableTag = fnBody.slice(pressableStart, pressableEnd + 1);

  assert.ok(
    pressableTag.includes('testID="chat-fab"'),
    'The Pressable that carries testID="chat-fab" must be the outer element of AnimatedKarenFab',
  );
  assert.ok(
    pressableTag.includes('onPress={onPress}'),
    'The Pressable with testID="chat-fab" must also carry onPress={onPress} — separate elements would mean the tap target and the handler are disconnected',
  );
});

// ─── map.tsx: AnimatedKarenFab wired to startManualTurn ──────────────────────

test('map.tsx passes startManualTurn as onPress to AnimatedKarenFab', () => {
  // startManualTurn is the function that starts a hands-free voice turn.
  // If onPress is wired to something else (or nothing), tapping the FAB is silent.
  assert.ok(
    mapSrc.includes('onPress={startManualTurn}'),
    'map.tsx must wire `onPress={startManualTurn}` to AnimatedKarenFab — any other handler or a missing prop would break the voice turn on tap',
  );
});

test('map.tsx defines startManualTurn as a useCallback', () => {
  assert.ok(
    mapSrc.includes('startManualTurn') && mapSrc.includes('useCallback'),
    'startManualTurn must be defined in MapScreen (via useCallback) — a missing definition means the onPress prop resolves to undefined and every tap is silent',
  );

  // Confirm the definition is specifically startManualTurn = useCallback(
  const definitionMatch = /startManualTurn\s*=\s*useCallback/.test(mapSrc);
  assert.ok(
    definitionMatch,
    'startManualTurn must be assigned via useCallback in MapScreen — a non-memoised or absent definition can cause stale closures or silent no-ops',
  );
});

test('AnimatedKarenFab usage in map.tsx receives onPress={startManualTurn}', () => {
  // Locate the AnimatedKarenFab JSX usage (not the component definition).
  const usageStart = mapSrc.indexOf('<AnimatedKarenFab');
  assert.ok(
    usageStart !== -1,
    'map.tsx must render <AnimatedKarenFab … /> — missing it means there is no FAB on the map at all',
  );

  const usageEnd = mapSrc.indexOf('/>', usageStart);
  const usageBlock = mapSrc.slice(usageStart, usageEnd + 2);

  assert.ok(
    usageBlock.includes('onPress={startManualTurn}'),
    'The <AnimatedKarenFab> usage in map.tsx must carry `onPress={startManualTurn}` — found: ' + usageBlock.trim().slice(0, 200),
  );
});

// ─── map.tsx: RouteBottomSheet wired to startManualTurn ──────────────────────

test('map.tsx passes onTalkPress as onTalk to RouteBottomSheet', () => {
  // RouteBottomSheet receives onTalk and threads it through to KarenTalkBtn's onPress.
  // If the outer wire breaks, both pre-nav and during-nav buttons go silent.
  assert.ok(
    mapSrc.includes('onTalk={onTalkPress}'),
    'map.tsx must wire `onTalk={onTalkPress}` to RouteBottomSheet — a missing or wrong handler here silences all KarenTalkBtn instances (#tap-to-hush: onTalkPress starts a turn OR ends an active conversation)',
  );
});

test('RouteBottomSheet usage in map.tsx has onTalk on the same element as voiceTurn', () => {
  // Both props must appear together — voiceTurn drives the ring animation,
  // onTalk drives the actual voice turn.  Splitting them onto different elements
  // would be a sign the wiring drifted.
  const usageStart = mapSrc.indexOf('<RouteBottomSheet');
  assert.ok(
    usageStart !== -1,
    'map.tsx must render <RouteBottomSheet … /> — missing element means no navigation UI',
  );

  const usageEnd = mapSrc.indexOf('/>', usageStart);
  const usageBlock = mapSrc.slice(usageStart, usageEnd + 2);

  assert.ok(
    usageBlock.includes('onTalk={onTalkPress}'),
    '<RouteBottomSheet> usage must carry `onTalk={onTalkPress}`',
  );
  assert.ok(
    usageBlock.includes('voiceTurn={voiceTurn}'),
    '<RouteBottomSheet> usage must also carry `voiceTurn={voiceTurn}` — the ring animation and the handler prop belong together',
  );
});

// ─── guard: animation handlers must not replace onPress ──────────────────────

test('KarenTalkBtn does not route the voice-turn through onPressIn or onPressOut', () => {
  // onPressIn/onPressOut must only drive the scale/rotation animation.
  // If someone accidentally moved the onTalk call into handlePressIn, it would
  // fire on finger-down instead of a confirmed tap, and the press event would
  // not bubble to onPress correctly in all environments.
  const fnStart = routeBottomSheetSrc.indexOf('function KarenTalkBtn(');
  const fnEnd = routeBottomSheetSrc.indexOf('\nfunction ', fnStart + 1);
  const fnBody = fnEnd !== -1
    ? routeBottomSheetSrc.slice(fnStart, fnEnd)
    : routeBottomSheetSrc.slice(fnStart, fnStart + 4000);

  // handlePressIn must only contain animation calls (scale/rot), not onPress().
  const pressInStart = fnBody.indexOf('handlePressIn');
  const pressInEnd = fnBody.indexOf('};', pressInStart);
  const pressInBody = fnBody.slice(pressInStart, pressInEnd);

  assert.ok(
    !pressInBody.includes('onPress()'),
    'handlePressIn must not call onPress() directly — the voice turn must be triggered by the Pressable\'s own onPress prop',
  );
});

test('AnimatedKarenFab does not route the voice-turn through onPressIn or onPressOut', () => {
  const fnStart = mapSrc.indexOf('function AnimatedKarenFab(');
  const fnEnd = mapSrc.indexOf('\nfunction ', fnStart + 1);
  const fnBody = fnEnd !== -1
    ? mapSrc.slice(fnStart, fnEnd)
    : mapSrc.slice(fnStart, fnStart + 3000);

  const pressInStart = fnBody.indexOf('handlePressIn');
  const pressInEnd = fnBody.indexOf('};', pressInStart);
  const pressInBody = fnBody.slice(pressInStart, pressInEnd);

  assert.ok(
    !pressInBody.includes('onPress()'),
    'AnimatedKarenFab handlePressIn must not call onPress() — voice-turn must come from the Pressable\'s onPress prop, not the press-in handler',
  );
});

// ─── mic permission branching in startManualTurn ──────────────────────────────

test('listenOnce returns null (not empty string) when mic permission is denied', () => {
  // startRecording() returns null when the user denied mic permission.
  // listenOnce must propagate that null so startManualTurn can tell the two
  // failure modes apart.  Returning '' for both makes them indistinguishable.
  const fnStart = mapSrc.indexOf('const listenOnce = useCallback(');
  assert.ok(fnStart !== -1, 'listenOnce must be defined in map.tsx');
  const fnEnd = mapSrc.indexOf('\n  },\n', fnStart);
  const fnBody = fnEnd !== -1
    ? mapSrc.slice(fnStart, fnEnd)
    : mapSrc.slice(fnStart, fnStart + 1500);

  assert.ok(
    fnBody.includes('return null'),
    'listenOnce must return null when startRecording() returns null (mic permission denied) — returning an empty string here collapses "denied" and "no speech" into the same branch',
  );
});

test('listenOnce return type annotation includes null', () => {
  // The TypeScript return type must be Promise<string | null> so callers can
  // safely pattern-match on null without a cast.
  const fnStart = mapSrc.indexOf('const listenOnce = useCallback(');
  assert.ok(fnStart !== -1, 'listenOnce must be defined in map.tsx');
  const signatureLine = mapSrc.slice(fnStart, fnStart + 300);

  assert.ok(
    signatureLine.includes('string | null'),
    'listenOnce return type must be Promise<string | null> — a Promise<string> return type hides the null case from TypeScript and from reviewers',
  );
});

test('startManualTurn checks for null from listenOnce before checking for empty string', () => {
  // null  → mic permission blocked  → hardware/OS error message
  // ''    → mic worked, nothing spoken → "I didn't catch that — try again."
  // These two outcomes need separate branches — collapsing them misleads the driver.
  const fnStart = mapSrc.indexOf('const startManualTurn = useCallback(');
  assert.ok(fnStart !== -1, 'startManualTurn must be defined in map.tsx');
  const fnEnd = mapSrc.indexOf('\n  },\n', fnStart);
  const fnBody = fnEnd !== -1
    ? mapSrc.slice(fnStart, fnEnd)
    : mapSrc.slice(fnStart, fnStart + 1500);

  assert.ok(
    fnBody.includes('=== null'),
    'startManualTurn must check `command === null` to detect permission denial — truthy checks collapse null and empty string into the same branch',
  );
});

test('startManualTurn speaks a permissions-specific message on mic denial', () => {
  // When listenOnce returns null the driver must learn it is a hardware/OS
  // problem, not that Karen simply did not hear them speak.  A generic "I heard
  // nothing" line is misleading — the driver would keep retrying without knowing
  // they need to visit Settings.
  const fnStart = mapSrc.indexOf('const startManualTurn = useCallback(');
  assert.ok(fnStart !== -1, 'startManualTurn must be defined in map.tsx');
  const fnEnd = mapSrc.indexOf('\n  },\n', fnStart);
  const fnBody = fnEnd !== -1
    ? mapSrc.slice(fnStart, fnEnd)
    : mapSrc.slice(fnStart, fnStart + 1500);

  const hasPermissionMessage =
    fnBody.includes('permissions') ||
    fnBody.includes('Settings') ||
    fnBody.includes('microphone');

  assert.ok(
    hasPermissionMessage,
    'startManualTurn must speak a message mentioning permissions/Settings/microphone when the mic is denied — a generic "I heard nothing" response hides the real problem from the driver',
  );
});

test('startManualTurn keeps the no-speech line only for the no-speech branch', () => {
  // The character-neutral "didn't catch that" line must remain for genuine
  // silence — it would be wrong to also show it for a permission failure.
  // Both branches must be distinct rather than merged under a single else.
  // (Wording is neutral on purpose: it plays for EVERY companion character,
  // and Karen-flavored snark like "Typical." leaked onto non-Karen characters.)
  const fnStart = mapSrc.indexOf('const startManualTurn = useCallback(');
  assert.ok(fnStart !== -1, 'startManualTurn must be defined in map.tsx');
  const fnEnd = mapSrc.indexOf('\n  },\n', fnStart);
  const fnBody = fnEnd !== -1
    ? mapSrc.slice(fnStart, fnEnd)
    : mapSrc.slice(fnStart, fnStart + 1500);

  assert.ok(
    fnBody.includes("didn't catch that"),
    'startManualTurn must still speak a "didn\'t catch that" line when the mic worked but the driver said nothing — removing it would silently drop feedback for a common case',
  );

  assert.ok(
    !fnBody.includes('I heard nothing. Typical.'),
    'The Karen-voiced "I heard nothing. Typical." line must not return — it plays for every character and non-Karen companions must never use Karen snark',
  );

  // The null-check and the no-speech line must be in separate branches,
  // not inside the same block.  The simplest proxy: the null check appears
  // before the no-speech line in the function body.
  const nullCheckPos = fnBody.indexOf('=== null');
  const heardNothingPos = fnBody.indexOf("didn't catch that");
  assert.ok(
    nullCheckPos !== -1 && heardNothingPos !== -1 && nullCheckPos < heardNothingPos,
    'The permission-denied null check must appear before the no-speech line in startManualTurn — both must be separate branches of the same if/else chain',
  );
});
