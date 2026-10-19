/**
 * Tests for the JERK report flow.
 *
 * Verifies:
 *  1. The JERK button is visible only while driveMode !== 'none'
 *  2. JerkReportModal source contains all three testIDs (cut_me_off, brake_checked, idiot)
 *  3. handleJerkReport dismisses the modal immediately on selection
 *  4. handleJerkReport fires a 'jerk_reported' event whose prompt includes the note
 *  5. handleJerkReport calls reportHazard with kind='jerk' and the right coordinates
 *  6. handleJerkReport skips both hazard + event when position is unavailable
 *     but still gives the driver an audible no-GPS explanation
 *  7. A failed report queues its audible explanation even while a voice turn
 *     currently owns the playback channel
 *
 * Imports only pure-TS modules — no react-native, so tsx --test can run this
 * without needing a full Expo/RN transform stack.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';

// ─── source files (read once) ─────────────────────────────────────────────────

const ROOT = path.resolve(__dirname, '..');
const mapSrc = fs.readFileSync(path.join(ROOT, 'app', 'map.tsx'), 'utf8');
const modalSrc = fs.readFileSync(
  path.join(ROOT, 'components', 'JerkReportModal.tsx'),
  'utf8',
);

// ─── spec: the three jerk types the product requires ─────────────────────────

type JerkType = 'cut_me_off' | 'brake_checked' | 'idiot';

const JERK_SPEC: Array<{ kind: JerkType; note: string }> = [
  { kind: 'cut_me_off',    note: 'Cut Me Off' },
  { kind: 'brake_checked', note: 'Brake-Checked Me' },
  { kind: 'idiot',         note: 'Driving Like an Idiot' },
];

// ─── 1. Button visibility ─────────────────────────────────────────────────────

/**
 * Mirrors the render condition in map.tsx. Once the report modal is open, the
 * trigger must disappear so a second tap cannot queue another report modal.
 */
function jerkBtnVisible(
  driveMode: 'none' | 'simulated' | 'gps',
  showJerkModal: boolean,
): boolean {
  return driveMode !== 'none' && !showJerkModal;
}

test('JERK button is hidden when driveMode is "none"', () => {
  assert.equal(jerkBtnVisible('none', false), false);
});

test('JERK button is visible when driveMode is "simulated"', () => {
  assert.equal(jerkBtnVisible('simulated', false), true);
});

test('JERK button is visible when driveMode is "gps"', () => {
  assert.equal(jerkBtnVisible('gps', false), true);
});

test('JERK button is hidden while the jerk report modal is open', () => {
  assert.equal(jerkBtnVisible('simulated', true), false);
  assert.equal(jerkBtnVisible('gps', true), false);
});

test('map.tsx wraps jerk-report-btn in driveMode !== "none" guard', () => {
  // The button must not render during idle — guard must precede the testID
  const guardIdx  = mapSrc.indexOf("driveMode !== 'none'");
  const btnIdx    = mapSrc.indexOf('testID="jerk-report-btn"');
  assert.ok(guardIdx !== -1, 'guard condition not found in map.tsx');
  assert.ok(btnIdx   !== -1, 'testID="jerk-report-btn" not found in map.tsx');
  // guard must appear before (or very close to) the button declaration
  assert.ok(
    guardIdx < btnIdx,
    `guard (pos ${guardIdx}) must appear before jerk-report-btn (pos ${btnIdx})`,
  );
});

test('map.tsx wraps jerk-report-btn in a !showJerkModal guard', () => {
  const btnIdx = mapSrc.indexOf('testID="jerk-report-btn"');
  assert.ok(btnIdx !== -1, 'testID="jerk-report-btn" not found in map.tsx');

  // The nearby JSX guard, rather than an unrelated occurrence elsewhere in
  // map.tsx, must keep the trigger out of the tree while its modal is open.
  const guard = mapSrc.slice(Math.max(0, btnIdx - 350), btnIdx);
  assert.match(
    guard,
    /!showJerkModal\s*&&\s*\(\s*<Pressable\s*$/,
    'jerk-report-btn must be rendered only when !showJerkModal',
  );
});

// ─── 2. Modal source contains all required testIDs ────────────────────────────

for (const { kind } of JERK_SPEC) {
  test(`JerkReportModal contains testID="jerk-report-${kind}"`, () => {
    assert.ok(
      modalSrc.includes(`testID={\`jerk-report-\${opt.kind}\`}`) ||
      modalSrc.includes(`testID="jerk-report-${kind}"`),
      `testID for ${kind} not found in JerkReportModal.tsx`,
    );
  });
}

test('JerkReportModal uses dynamic testID pattern covering all three kinds', () => {
  // The component uses template-literal testIDs — one expression covers all kinds
  assert.ok(
    modalSrc.includes('testID={`jerk-report-${opt.kind}`}'),
    'expected dynamic testID pattern `jerk-report-${opt.kind}` in JerkReportModal.tsx',
  );
});

test('JerkReportModal.tsx defines all three JERK_OPTIONS kinds', () => {
  for (const { kind } of JERK_SPEC) {
    assert.ok(
      modalSrc.includes(`'${kind}'`),
      `kind '${kind}' not found in JerkReportModal.tsx`,
    );
  }
});

// ─── 3 & 4 & 5. handleJerkReport pure logic ──────────────────────────────────
//
// mirrors map.tsx handleJerkReport:
//   setShowJerkModal(false)                         ← dismiss immediately
//   reportHazard('jerk', lat, lon, note)
//   fireEvent('jerk_reported', `...${note}...`)

interface ReportHazardCall { kind: string; lat: number; lon: number; note: string }
interface FireEventCall    { event: string; prompt: string }

function makeHandleJerkReport(opts: {
  carPos: { latitude: number; longitude: number } | null;
  origin: { latitude: number; longitude: number } | null;
}) {
  let modalVisible = true;
  const hazardCalls: ReportHazardCall[] = [];
  const eventCalls: FireEventCall[]     = [];

  function handleJerkReport(kind: JerkType, note: string) {
    modalVisible = false;                                   // dismiss first
    const pos = opts.carPos ?? opts.origin;
    if (!pos) return;
    hazardCalls.push({ kind: 'jerk', lat: pos.latitude, lon: pos.longitude, note });
    eventCalls.push({
      event: 'jerk_reported',
      prompt: `Driver just reported a jerk: "${note}". Fire a satisfying cathartic insult about the offending driver.`,
    });
  }

  return { handleJerkReport, getModalVisible: () => modalVisible, hazardCalls, eventCalls };
}

const POS = { latitude: 37.7749, longitude: -122.4194 };

test('handleJerkReport dismisses the modal immediately for each jerk type', () => {
  for (const { kind, note } of JERK_SPEC) {
    const { handleJerkReport, getModalVisible } = makeHandleJerkReport({ carPos: POS, origin: null });
    assert.equal(getModalVisible(), true, 'modal should start visible');
    handleJerkReport(kind, note);
    assert.equal(getModalVisible(), false, `modal should close after reporting ${kind}`);
  }
});

test('handleJerkReport fires exactly one jerk_reported event per report', () => {
  for (const { kind, note } of JERK_SPEC) {
    const { handleJerkReport, eventCalls } = makeHandleJerkReport({ carPos: POS, origin: null });
    handleJerkReport(kind, note);
    assert.equal(eventCalls.length, 1, `expected 1 event for ${kind}, got ${eventCalls.length}`);
    assert.equal(eventCalls[0]!.event, 'jerk_reported');
  }
});

test('jerk_reported event prompt contains the submitted note', () => {
  for (const { kind, note } of JERK_SPEC) {
    const { handleJerkReport, eventCalls } = makeHandleJerkReport({ carPos: POS, origin: null });
    handleJerkReport(kind, note);
    assert.ok(
      eventCalls[0]!.prompt.includes(note),
      `prompt should include note "${note}" for kind ${kind}`,
    );
  }
});

test('reportHazard receives kind="jerk" with carPos coordinates', () => {
  const carPos = { latitude: 34.0522, longitude: -118.2437 };
  const origin = { latitude: 37.7749, longitude: -122.4194 };
  const { handleJerkReport, hazardCalls } = makeHandleJerkReport({ carPos, origin });
  handleJerkReport('cut_me_off', 'Cut Me Off');
  assert.equal(hazardCalls.length, 1);
  assert.equal(hazardCalls[0]!.kind, 'jerk');
  assert.equal(hazardCalls[0]!.lat, carPos.latitude);
  assert.equal(hazardCalls[0]!.lon, carPos.longitude);
});

test('reportHazard falls back to origin coordinates when carPos is null', () => {
  const origin = { latitude: 37.7749, longitude: -122.4194 };
  const { handleJerkReport, hazardCalls } = makeHandleJerkReport({ carPos: null, origin });
  handleJerkReport('brake_checked', 'Brake-Checked Me');
  assert.equal(hazardCalls.length, 1);
  assert.equal(hazardCalls[0]!.lat, origin.latitude);
  assert.equal(hazardCalls[0]!.lon, origin.longitude);
});

test('handleJerkReport skips hazard + event when both carPos and origin are null', () => {
  const { handleJerkReport, hazardCalls, eventCalls, getModalVisible } =
    makeHandleJerkReport({ carPos: null, origin: null });
  handleJerkReport('idiot', 'Driving Like an Idiot');
  // Modal still closes — that much always happens
  assert.equal(getModalVisible(), false, 'modal should still close even with no position');
  assert.equal(hazardCalls.length, 0, 'should not report hazard without a position');
  assert.equal(eventCalls.length, 0, 'should not fire event without a position');
});

// ─── 6. Error feedback must reach the driver ─────────────────────────────────

const NO_GPS_LINE = "Can't place the report — no GPS fix yet. Try again once I know where you are.";
const REPORT_FAILED_LINE = 'Report failed to send. Try again in a moment.';

/**
 * Mirrors the error branches and deferred-feedback slot in map.tsx while
 * exposing the two conditions that matter to this regression:
 * reportHazard's async result and whether a voice turn owns the channel.
 */
function makeHandleJerkReportWithSpeech(opts: {
  carPos: { latitude: number; longitude: number } | null;
  origin: { latitude: number; longitude: number } | null;
  voiceTurnBusy: boolean;
  reportHazard: () => Promise<unknown | null>;
}) {
  const spoken: string[] = [];
  let voiceTurnBusy = opts.voiceTurnBusy;
  let pendingFeedback = '';
  const speakDeferredFeedback = (line: string) => {
    if (voiceTurnBusy) {
      pendingFeedback = line;
      return true;
    }
    spoken.push(line);
    return true;
  };

  async function handleJerkReport(_kind: JerkType, _note: string) {
    const pos = opts.carPos ?? opts.origin;
    if (!pos) {
      speakDeferredFeedback(NO_GPS_LINE);
      return;
    }
    const result = await opts.reportHazard();
    if (!result) {
      speakDeferredFeedback(REPORT_FAILED_LINE);
    }
  }

  function endVoiceTurn() {
    voiceTurnBusy = false;
    if (!pendingFeedback) return;
    const line = pendingFeedback;
    pendingFeedback = '';
    spoken.push(line);
  }

  return {
    handleJerkReport,
    endVoiceTurn,
    spoken,
    getPendingFeedback: () => pendingFeedback,
  };
}

test('failed jerk report queues its failure line while Karen is mid-sentence, then plays it', async () => {
  let reportCalls = 0;
  const { handleJerkReport, endVoiceTurn, spoken, getPendingFeedback } =
    makeHandleJerkReportWithSpeech({
      carPos: POS,
      origin: null,
      voiceTurnBusy: true,
      reportHazard: async () => {
        reportCalls += 1;
        return null;
      },
    });

  await handleJerkReport('cut_me_off', 'Cut Me Off');

  assert.equal(reportCalls, 1, 'the failed submission should be attempted once');
  assert.deepEqual(spoken, [], 'failure feedback must not interrupt Karen’s active sentence');
  assert.equal(
    getPendingFeedback(),
    REPORT_FAILED_LINE,
    'the failure explanation must wait in the feedback slot instead of being dropped',
  );

  endVoiceTurn();

  assert.deepEqual(
    spoken,
    [REPORT_FAILED_LINE],
    'the failure explanation must play when Karen releases the voice channel',
  );
  assert.equal(getPendingFeedback(), '', 'the feedback slot must clear after playing');

  endVoiceTurn();
  assert.equal(spoken.length, 1, 'a later voice-turn release must not replay the explanation');
});

test('jerk report without GPS dispatches its no-GPS explanation', async () => {
  const { handleJerkReport, spoken } = makeHandleJerkReportWithSpeech({
    carPos: null,
    origin: null,
    voiceTurnBusy: false,
    reportHazard: async () => {
      throw new Error('reportHazard must not run without a position');
    },
  });

  await handleJerkReport('idiot', 'Driving Like an Idiot');

  assert.deepEqual(
    spoken,
    [NO_GPS_LINE],
    'the driver must hear why the report could not be placed when GPS is unavailable',
  );
});

// ─── 7. map.tsx source-level checks ──────────────────────────────────────────

const jerkHandlerStart = mapSrc.indexOf('const handleJerkReport = useCallback');
const jerkHandlerEnd = mapSrc.indexOf('\n\n  // ----------', jerkHandlerStart);
const jerkHandlerSrc = mapSrc.slice(jerkHandlerStart, jerkHandlerEnd);

test('map.tsx keeps both jerk-report error lines on the deferred feedback path', () => {
  assert.ok(jerkHandlerStart !== -1 && jerkHandlerEnd !== -1, 'handleJerkReport body not found');
  assert.ok(
    jerkHandlerSrc.includes(`speakDeferredFeedback("${NO_GPS_LINE}")`),
    'the no-GPS branch must dispatch its explanation through the deferred feedback queue',
  );
  assert.ok(
    jerkHandlerSrc.includes(`speakDeferredFeedback("${REPORT_FAILED_LINE}")`),
    'the failed-report branch must dispatch its explanation through the deferred feedback queue',
  );
});

test('every voice-turn completion path drains deferred jerk-report feedback', () => {
  const drains = mapSrc.match(/voiceSessionRef\.current\.release\(\);[\s\S]{0,120}?drainPendingVoiceFeedback\(\);/g);
  assert.equal(
    drains?.length,
    3,
    'wake, manual TALK, and instant-reaction conversations must all drain pending feedback',
  );
});

test('map.tsx fires jerk_reported event from handleJerkReport', () => {
  assert.ok(
    mapSrc.includes("fireEvent('jerk_reported'"),
    "map.tsx must call fireEvent('jerk_reported', ...) inside handleJerkReport",
  );
});

test('map.tsx calls reportHazard with kind jerk inside handleJerkReport', () => {
  assert.ok(
    mapSrc.includes("reportHazard('jerk'"),
    "map.tsx must call reportHazard('jerk', ...) inside handleJerkReport",
  );
});

test('map.tsx sets showJerkModal to false at the start of handleJerkReport', () => {
  assert.ok(
    mapSrc.includes('setShowJerkModal(false)'),
    'map.tsx must call setShowJerkModal(false) to dismiss the modal after selection',
  );
});

// ─── 7. fetchNearbyHazards refresh after jerk report ─────────────────────────

/**
 * Mirrors the post-report refresh logic in map.tsx handleJerkReport:
 *   if (origin) {
 *     fetchNearbyHazards(origin.latitude, origin.longitude).then(setHazards).catch(() => {});
 *   }
 *
 * We track calls to fetchNearbyHazards separately from reportHazard so we can
 * verify the map refresh fires (or is correctly skipped) independently.
 */
function makeHandleJerkReportWithRefresh(opts: {
  carPos: { latitude: number; longitude: number } | null;
  origin: { latitude: number; longitude: number } | null;
}) {
  let modalVisible = true;
  const hazardCalls: ReportHazardCall[] = [];
  const eventCalls: FireEventCall[]     = [];
  const refreshCalls: Array<{ lat: number; lon: number }> = [];

  function handleJerkReport(kind: JerkType, note: string) {
    modalVisible = false;
    const pos = opts.carPos ?? opts.origin;
    if (!pos) return;
    hazardCalls.push({ kind: 'jerk', lat: pos.latitude, lon: pos.longitude, note });
    // refresh: mirrors "if (origin) { fetchNearbyHazards(...) }" in map.tsx
    if (opts.origin) {
      refreshCalls.push({ lat: opts.origin.latitude, lon: opts.origin.longitude });
    }
    eventCalls.push({
      event: 'jerk_reported',
      prompt: `Driver just reported a jerk: "${note}". Fire a satisfying cathartic insult about the offending driver.`,
    });
  }

  return { handleJerkReport, getModalVisible: () => modalVisible, hazardCalls, eventCalls, refreshCalls };
}

test('fetchNearbyHazards is called once after a successful jerk report', () => {
  const carPos = { latitude: 34.0522, longitude: -118.2437 };
  const origin = { latitude: 37.7749, longitude: -122.4194 };
  const { handleJerkReport, refreshCalls } = makeHandleJerkReportWithRefresh({ carPos, origin });
  handleJerkReport('cut_me_off', 'Cut Me Off');
  assert.equal(
    refreshCalls.length,
    1,
    'fetchNearbyHazards should be called exactly once after a successful jerk report',
  );
  assert.equal(refreshCalls[0]!.lat, origin.latitude, 'refresh should use origin latitude');
  assert.equal(refreshCalls[0]!.lon, origin.longitude, 'refresh should use origin longitude');
});

test('fetchNearbyHazards is NOT called when both carPos and origin are null', () => {
  const { handleJerkReport, refreshCalls } = makeHandleJerkReportWithRefresh({
    carPos: null,
    origin: null,
  });
  handleJerkReport('idiot', 'Driving Like an Idiot');
  assert.equal(
    refreshCalls.length,
    0,
    'fetchNearbyHazards should not be called when there is no position to report from',
  );
});

test('map.tsx calls refreshHazards inside handleJerkReport to refresh the hazard map', () => {
  // handleJerkReport now delegates to refreshHazards() (a wrapper with retry/catch)
  // rather than calling fetchNearbyHazards inline.
  const fnStart = mapSrc.indexOf('const handleJerkReport = useCallback');
  assert.ok(fnStart !== -1, 'handleJerkReport not found in map.tsx');
  // Find the closing of the useCallback block by looking for the deps array
  const fnEnd = mapSrc.indexOf('[carPos, origin, fireEvent, refreshHazards', fnStart);
  assert.ok(fnEnd !== -1, 'handleJerkReport deps array not found in map.tsx — expected [carPos, origin, fireEvent, refreshHazards, ...]');
  const fnBody = mapSrc.slice(fnStart, fnEnd);
  assert.ok(
    fnBody.includes('refreshHazards('),
    'refreshHazards must be called inside handleJerkReport to refresh the hazard map after reporting a jerk',
  );
});
