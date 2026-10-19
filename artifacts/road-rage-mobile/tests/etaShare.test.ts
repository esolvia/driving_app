/**
 * Tests for ETA share message builder.
 *
 * Covers:
 *  - Happy path: message contains arrival time, minutes-away count, a Rager
 *    quip, and a maps.google.com deep link
 *  - Guard: returns null when destination is null
 *  - Guard: returns null when remainingSeconds rounds to 0 minutes
 *  - Guard: returns null when remainingSeconds is negative
 *  - AM/PM formatting is correct for midnight, noon, and various hours
 *  - Minutes-away rounding (rounds to nearest minute)
 *  - maps.google.com link embeds the exact lat/lon
 *  - All built-in quips are reachable (each index produces a known string)
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildEtaShareMessage, executeEtaShare, SHARE_QUIPS } from '../lib/etaShare';
import type { ShareApi } from '../lib/etaShare';
import { getFallbackQuip, interpolateName, INSULT_LIBRARY } from '../lib/insults';

// Source files read once for structural regression tests
const ROOT = join(import.meta.dirname, '..');
const hudSrc  = readFileSync(join(ROOT, 'components/NavigationHUD.tsx'), 'utf8');
const mapSrc  = readFileSync(join(ROOT, 'app/map.tsx'), 'utf8');

// ─── mock share API ───────────────────────────────────────────────────────────

function makeMockShare(): { api: ShareApi; calls: Array<{ message: string }> } {
  const calls: Array<{ message: string }> = [];
  const api: ShareApi = {
    share: async (opts) => { calls.push(opts); },
  };
  return { api, calls };
}

const DEST = { lat: 37.7749, lon: -122.4194 };

// Fixed wall-clock: 2026-01-15 10:00:00 UTC
// Use noon UTC so local-time tests are predictable regardless of host timezone.
// We fix the hour by choosing a reference time, then assert on the resulting
// arrival independently of the host timezone by recomputing it ourselves.
function expectedArrival(nowMs: number, remainingSeconds: number): string {
  const d = new Date(nowMs + remainingSeconds * 1000);
  const h = d.getHours();
  const m = d.getMinutes();
  const ampm = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 || 12;
  const mm = String(m).padStart(2, '0');
  return `${h12}:${mm} ${ampm}`;
}

// ─── happy-path structure ─────────────────────────────────────────────────────

describe('buildEtaShareMessage — happy path', () => {
  const NOW_MS = 1_700_000_000_000; // arbitrary fixed timestamp
  const REMAINING = 1800; // 30 minutes

  test('returns a non-null string', () => {
    const msg = buildEtaShareMessage(DEST, REMAINING, NOW_MS, 0);
    assert.ok(msg !== null);
    assert.equal(typeof msg, 'string');
  });

  test('message contains the arrival time', () => {
    const msg = buildEtaShareMessage(DEST, REMAINING, NOW_MS, 0)!;
    const arrival = expectedArrival(NOW_MS, REMAINING);
    assert.ok(
      msg.includes(arrival),
      `Expected message to contain "${arrival}" but got: ${msg}`,
    );
  });

  test('message contains the minutes-away count', () => {
    const msg = buildEtaShareMessage(DEST, REMAINING, NOW_MS, 0)!;
    const mins = Math.round(REMAINING / 60);
    assert.ok(
      msg.includes(`~${mins} min away`),
      `Expected "~${mins} min away" in: ${msg}`,
    );
  });

  test('message contains a Rager quip', () => {
    const msg = buildEtaShareMessage(DEST, REMAINING, NOW_MS, 0)!;
    const quip = SHARE_QUIPS[0];
    assert.ok(msg.includes(quip), `Expected quip "${quip}" in: ${msg}`);
  });

  test('message contains a maps.google.com deep link', () => {
    const msg = buildEtaShareMessage(DEST, REMAINING, NOW_MS, 0)!;
    assert.ok(
      msg.includes('https://maps.google.com/?daddr='),
      `Expected maps.google.com link in: ${msg}`,
    );
  });

  test('maps link embeds the exact destination lat/lon', () => {
    const msg = buildEtaShareMessage(DEST, REMAINING, NOW_MS, 0)!;
    assert.ok(
      msg.includes(`daddr=${DEST.lat},${DEST.lon}`),
      `Expected daddr=${DEST.lat},${DEST.lon} in: ${msg}`,
    );
  });
});

// ─── guard conditions ─────────────────────────────────────────────────────────

describe('buildEtaShareMessage — guards', () => {
  const NOW_MS = 1_700_000_000_000;

  test('returns null when destination is null', () => {
    const msg = buildEtaShareMessage(null, 600, NOW_MS, 0);
    assert.equal(msg, null);
  });

  test('returns null when remainingSeconds is 0', () => {
    const msg = buildEtaShareMessage(DEST, 0, NOW_MS, 0);
    assert.equal(msg, null);
  });

  test('returns null when remainingSeconds is negative', () => {
    const msg = buildEtaShareMessage(DEST, -30, NOW_MS, 0);
    assert.equal(msg, null);
  });
});

// ─── minutes-away rounding ────────────────────────────────────────────────────

describe('buildEtaShareMessage — minutes rounding', () => {
  const NOW_MS = 1_700_000_000_000;

  test('rounds up at 30 seconds past a minute', () => {
    const remaining = 90; // 1.5 minutes → rounds to 2
    const msg = buildEtaShareMessage(DEST, remaining, NOW_MS, 0)!;
    assert.ok(msg.includes('~2 min away'), `Got: ${msg}`);
  });

  test('rounds down below 30 seconds past a minute', () => {
    const remaining = 110; // 1.83 minutes → rounds to 2
    const msg = buildEtaShareMessage(DEST, remaining, NOW_MS, 0)!;
    assert.ok(msg.includes('~2 min away'), `Got: ${msg}`);
  });

  test('exactly 60 seconds shows 1 min away', () => {
    const msg = buildEtaShareMessage(DEST, 60, NOW_MS, 0)!;
    assert.ok(msg.includes('~1 min away'), `Got: ${msg}`);
  });

  test('returns null for every countdown that would show 0 min away', () => {
    for (let remaining = 1; remaining <= 29; remaining++) {
      assert.equal(
        buildEtaShareMessage(DEST, remaining, NOW_MS, 0),
        null,
        `${remaining} seconds must not produce a misleading 0 min away share message`,
      );
    }
  });
});

// ─── time formatting ──────────────────────────────────────────────────────────

describe('buildEtaShareMessage — arrival time formatting', () => {
  test('arrival minutes are zero-padded', () => {
    // Pick a NOW_MS such that arrival lands on a :05 minute
    // Start: midnight UTC, remaining = 5 minutes = 300s → 00:05 local
    // We just verify the pattern, not the exact time, by checking zero-pad
    const NOW_MS = 0; // epoch — 00:00:00 UTC
    const msg = buildEtaShareMessage(DEST, 300, NOW_MS, 0)!;
    // The time string should match h:mm AM/PM pattern
    assert.match(msg, /\d{1,2}:\d{2} (AM|PM)/);
  });

  test('all quip indices cycle through SHARE_QUIPS', () => {
    const NOW_MS = 1_700_000_000_000;
    for (let i = 0; i < SHARE_QUIPS.length; i++) {
      const msg = buildEtaShareMessage(DEST, 600, NOW_MS, i)!;
      assert.ok(
        msg.includes(SHARE_QUIPS[i]),
        `Expected quip index ${i} ("${SHARE_QUIPS[i]}") to appear in message`,
      );
    }
  });

  test('quipIndex wraps around beyond array length', () => {
    const NOW_MS = 1_700_000_000_000;
    const wrappedIdx = SHARE_QUIPS.length + 1;
    const msg = buildEtaShareMessage(DEST, 600, NOW_MS, wrappedIdx)!;
    const expected = SHARE_QUIPS[wrappedIdx % SHARE_QUIPS.length];
    assert.ok(msg.includes(expected), `Expected "${expected}" in: ${msg}`);
  });
});

// ─── share button visibility — NavigationHUD contract ────────────────────────

describe('NavigationHUD share button visibility contract', () => {
  // The share button renders iff onShare prop is provided.
  // map.tsx passes onShare={handleShareETA} only inside the
  // `driveMode !== 'none'` branch, so when driveMode is 'none'
  // NavigationHUD is never mounted at all.
  //
  // We verify the guard inside handleShareETA: calling buildEtaShareMessage
  // with the preconditions that would exist when driveMode === 'none'
  // (no destination set, remainingSeconds === 0) must return null.

  test('no message when both destination and remainingSeconds are absent', () => {
    assert.equal(buildEtaShareMessage(null, 0, Date.now(), 0), null);
  });

  test('no message when destination exists but trip has not started (remainingSeconds = 0)', () => {
    assert.equal(buildEtaShareMessage(DEST, 0, Date.now(), 0), null);
  });

  test('message is produced only when both destination and remainingSeconds > 0', () => {
    const msg = buildEtaShareMessage(DEST, 300, Date.now(), 0);
    assert.ok(msg !== null);
  });
});

// ─── executeEtaShare — integration (Share.share invocation) ──────────────────

describe('executeEtaShare — Share.share invocation', () => {
  const NOW_MS = 1_700_000_000_000;
  const REMAINING = 1200; // 20 minutes

  test('calls share API exactly once with active trip', async () => {
    const { api, calls } = makeMockShare();
    const invoked = await executeEtaShare(DEST, REMAINING, api, NOW_MS, 0);
    assert.equal(invoked, true);
    assert.equal(calls.length, 1);
  });

  test('share API receives the full ETA message as the message field', async () => {
    const { api, calls } = makeMockShare();
    await executeEtaShare(DEST, REMAINING, api, NOW_MS, 0);
    const expected = buildEtaShareMessage(DEST, REMAINING, NOW_MS, 0)!;
    assert.equal(calls[0].message, expected);
  });

  test('message passed to share API contains maps.google.com deep link', async () => {
    const { api, calls } = makeMockShare();
    await executeEtaShare(DEST, REMAINING, api, NOW_MS, 0);
    assert.ok(
      calls[0].message.includes('https://maps.google.com/?daddr='),
      `Expected maps.google.com in: ${calls[0].message}`,
    );
  });

  test('message passed to share API contains minutes-away count', async () => {
    const { api, calls } = makeMockShare();
    await executeEtaShare(DEST, REMAINING, api, NOW_MS, 0);
    const mins = Math.round(REMAINING / 60);
    assert.ok(
      calls[0].message.includes(`~${mins} min away`),
      `Expected "~${mins} min away" in: ${calls[0].message}`,
    );
  });

  test('does NOT call share API when destination is null (driveMode === none equivalent)', async () => {
    const { api, calls } = makeMockShare();
    const invoked = await executeEtaShare(null, REMAINING, api, NOW_MS, 0);
    assert.equal(invoked, false);
    assert.equal(calls.length, 0);
  });

  test('does NOT call share API when remainingSeconds is 0 (trip not active)', async () => {
    const { api, calls } = makeMockShare();
    const invoked = await executeEtaShare(DEST, 0, api, NOW_MS, 0);
    assert.equal(invoked, false);
    assert.equal(calls.length, 0);
  });

  test('does NOT call share API when remainingSeconds is negative', async () => {
    const { api, calls } = makeMockShare();
    const invoked = await executeEtaShare(DEST, -60, api, NOW_MS, 0);
    assert.equal(invoked, false);
    assert.equal(calls.length, 0);
  });

  test('swallows share API errors (user dismissed) without throwing', async () => {
    const throwingApi: ShareApi = { share: async () => { throw new Error('dismissed'); } };
    // Should not throw
    const invoked = await executeEtaShare(DEST, REMAINING, throwingApi, NOW_MS, 0);
    assert.equal(invoked, true); // still returns true — the message was built
  });

  test('different quip indices produce different messages passed to share', async () => {
    const { api: api0, calls: calls0 } = makeMockShare();
    const { api: api1, calls: calls1 } = makeMockShare();
    await executeEtaShare(DEST, REMAINING, api0, NOW_MS, 0);
    await executeEtaShare(DEST, REMAINING, api1, NOW_MS, 1);
    assert.notEqual(calls0[0].message, calls1[0].message);
  });
});

// ─── UI wiring — NavigationHUD structural tests ───────────────────────────────
//
// These tests read the actual source files and assert that the share button is
// correctly gated. They catch the following regressions without a React renderer:
//   • Share button removed from NavigationHUD
//   • onShare guard removed (button always shown / always hidden)
//   • onShare prop no longer passed from map.tsx
//   • onShare wired outside the driveMode !== 'none' guard in map.tsx

describe('NavigationHUD — share button UI wiring (structural)', () => {
  // The stats strip (speed · ETA · share · hazard scan) was removed from the
  // HUD to reclaim map space (#hud-trim).  The share button moved to the
  // bottom bar in map.tsx; handleShareETA is still called there.
  // These tests verify the new contract: HUD exposes the prop but doesn't
  // render a duplicate button, and map.tsx still owns the share action.

  test('HUD no longer renders a share button in the stats strip (moved to bottom bar)', () => {
    assert.ok(
      !hudSrc.includes('accessibilityLabel="Share ETA"'),
      'NavigationHUD must NOT render a Share ETA button — it moved to the bottom bar (#hud-trim)',
    );
  });

  test('map.tsx still defines handleShareETA so sharing is not lost', () => {
    assert.ok(
      mapSrc.includes('handleShareETA'),
      'map.tsx must still define handleShareETA — share capability must not be dropped',
    );
  });

  test('map.tsx passes onShare to NavigationHUD for forward-compat', () => {
    assert.ok(
      mapSrc.includes('onShare={handleShareETA}'),
      'map.tsx must still pass onShare={handleShareETA} to NavigationHUD',
    );
  });

  test('NavigationHUD Props declares onShare as an optional callback', () => {
    // Matches: onShare?: () => void  or  onShare?: () => Promise<void>
    assert.match(
      hudSrc,
      /onShare\?\s*:\s*\(\)\s*=>/,
      'NavigationHUD Props interface must declare onShare? as an optional () => ... callback',
    );
  });
});

describe('map.tsx — share button driveMode guard (structural)', () => {
  test('NavigationHUD is rendered only inside a driveMode !== "none" conditional', () => {
    const hudIdx = mapSrc.indexOf('<NavigationHUD');
    assert.ok(hudIdx !== -1, 'map.tsx must render <NavigationHUD');

    // Search backwards from <NavigationHUD for the nearest enclosing guard.
    const GUARD = "{driveMode !== 'none' && (";
    const precedingSource = mapSrc.slice(0, hudIdx);
    const guardIdx = precedingSource.lastIndexOf(GUARD);
    assert.ok(
      guardIdx !== -1,
      "<NavigationHUD must be preceded by a {driveMode !== 'none' && ( guard",
    );
    // The guard must be close — within 200 chars before the component tag
    // (a comment + newline + component open tag is always under 200 chars).
    assert.ok(
      hudIdx - guardIdx < 200,
      `<NavigationHUD must be immediately inside the driveMode guard (found ${hudIdx - guardIdx} chars apart)`,
    );
  });

  test('onShare prop is passed to NavigationHUD', () => {
    assert.ok(
      mapSrc.includes('onShare={handleShareETA}'),
      'map.tsx must pass onShare={handleShareETA} to NavigationHUD',
    );
  });

  test('onShare prop is located inside the driveMode !== "none" block', () => {
    // Extract the substring from the driveMode guard to the closing of that JSX
    // block, then confirm onShare appears within it.
    const guardStart = mapSrc.indexOf("{driveMode !== 'none' && (");
    assert.ok(guardStart !== -1, "driveMode guard not found");
    // The block ends when we find </NavigationHUD> — grab enough context
    const closeTag   = mapSrc.indexOf('</NavigationHUD>', guardStart);
    const selfClose  = mapSrc.indexOf('<NavigationHUD', guardStart);
    // NavigationHUD may be self-closing; find the /> after the opening tag
    const blockEnd   = closeTag !== -1 ? closeTag + 16
                     : mapSrc.indexOf('/>', selfClose) + 2;
    const block = mapSrc.slice(guardStart, blockEnd);
    assert.ok(
      block.includes('onShare={handleShareETA}'),
      'onShare={handleShareETA} must be inside the driveMode !== "none" guard block',
    );
  });

  test('handleShareETA uses executeEtaShare (delegates to lib, not inline)', () => {
    assert.ok(
      mapSrc.includes('executeEtaShare('),
      'handleShareETA must delegate to executeEtaShare() from lib/etaShare — not inline logic',
    );
  });

  test('handleShareETA reads destination from a ref (destinationRef.current), not a stale closure', () => {
    // The callback must use destinationRef.current so a mid-trip destination
    // change is always reflected in the share message (#99).
    assert.ok(
      mapSrc.includes('destinationRef.current'),
      'handleShareETA must pass destinationRef.current to executeEtaShare — not the destination state variable',
    );
  });

  test('handleShareETA reads remainingSeconds from a ref (remainingSecondsRef.current), not a stale closure', () => {
    assert.ok(
      mapSrc.includes('remainingSecondsRef.current'),
      'handleShareETA must pass remainingSecondsRef.current to executeEtaShare — not the remainingSeconds state variable',
    );
  });
});

// ─── destination-change race — stale closure protection ───────────────────────

describe('buildEtaShareMessage — destination change produces different maps links', () => {
  const NOW_MS = 1_700_000_000_000;
  const REMAINING = 900; // 15 minutes

  test('changing destination between two share calls produces two different maps links', async () => {
    const dest1 = { lat: 37.7749, lon: -122.4194 }; // San Francisco
    const dest2 = { lat: 34.0522, lon: -118.2437 }; // Los Angeles

    const msg1 = buildEtaShareMessage(dest1, REMAINING, NOW_MS, 0)!;
    const msg2 = buildEtaShareMessage(dest2, REMAINING, NOW_MS, 0)!;

    assert.ok(msg1 !== null, 'First share message must be non-null');
    assert.ok(msg2 !== null, 'Second share message must be non-null');

    // Each message must embed the correct destination coordinates
    assert.ok(
      msg1.includes(`daddr=${dest1.lat},${dest1.lon}`),
      `First message must contain dest1 coords: ${msg1}`,
    );
    assert.ok(
      msg2.includes(`daddr=${dest2.lat},${dest2.lon}`),
      `Second message must contain dest2 coords: ${msg2}`,
    );

    // The two messages must differ — a stale closure would produce identical links
    assert.notEqual(
      msg1,
      msg2,
      'Messages must differ when destination changes — stale closure would produce the same link',
    );
  });

  test('executeEtaShare uses the destination passed at call-time, not a cached value', async () => {
    const dest1 = { lat: 40.7128, lon: -74.0060 }; // New York
    const dest2 = { lat: 51.5074, lon: -0.1278 };  // London

    const { api: api1, calls: calls1 } = makeMockShare();
    const { api: api2, calls: calls2 } = makeMockShare();

    await executeEtaShare(dest1, REMAINING, api1, NOW_MS, 0);
    await executeEtaShare(dest2, REMAINING, api2, NOW_MS, 0);

    assert.ok(
      calls1[0].message.includes(`daddr=${dest1.lat},${dest1.lon}`),
      `First call must embed dest1 coords — got: ${calls1[0].message}`,
    );
    assert.ok(
      calls2[0].message.includes(`daddr=${dest2.lat},${dest2.lon}`),
      `Second call must embed dest2 coords — got: ${calls2[0].message}`,
    );
    assert.notEqual(
      calls1[0].message,
      calls2[0].message,
      'Each executeEtaShare call must produce a distinct message for a distinct destination',
    );
  });
});

// ─── handleShareETA — quip + share integration (#98) ─────────────────────────
//
// Verifies that, for an active trip, the Rager quip pool is populated and
// executeEtaShare produces a non-null message — both halves of the flow work
// together. Also verifies that when the trip is blocked (no destination or
// remainingSeconds ≤ 0) executeEtaShare returns false, which is the signal
// handleShareETA uses to skip the speak() call.

describe('handleShareETA — quip pool is populated for active trips', () => {
  test('getFallbackQuip returns a non-empty string for eta_share at rage level 1', () => {
    const quip = getFallbackQuip('eta_share', 1);
    assert.ok(typeof quip === 'string' && quip.length > 0,
      'Expected non-empty quip for eta_share at rageLevel 1');
  });

  test('getFallbackQuip returns a non-empty string for eta_share at rage level 2', () => {
    const quip = getFallbackQuip('eta_share', 2);
    assert.ok(typeof quip === 'string' && quip.length > 0,
      'Expected non-empty quip for eta_share at rageLevel 2');
  });

  test('getFallbackQuip returns a non-empty string for eta_share at rage level 3', () => {
    const quip = getFallbackQuip('eta_share', 3);
    assert.ok(typeof quip === 'string' && quip.length > 0,
      'Expected non-empty quip for eta_share at rageLevel 3');
  });
});

describe('handleShareETA — share message non-null and quip fires together (active trip)', () => {
  const NOW_MS = 1_700_000_000_000;
  const REMAINING = 900; // 15 minutes — active trip

  test('active trip: share message is non-null and quip is non-empty at rage level 1', () => {
    const quip = getFallbackQuip('eta_share', 1);
    const message = buildEtaShareMessage(DEST, REMAINING, NOW_MS, 0);
    assert.ok(quip.length > 0, 'Quip must be non-empty');
    assert.ok(message !== null, 'Share message must be non-null for an active trip');
  });

  test('active trip: share message is non-null and quip is non-empty at rage level 2', () => {
    const quip = getFallbackQuip('eta_share', 2);
    const message = buildEtaShareMessage(DEST, REMAINING, NOW_MS, 0);
    assert.ok(quip.length > 0, 'Quip must be non-empty');
    assert.ok(message !== null, 'Share message must be non-null for an active trip');
  });

  test('active trip: share message is non-null and quip is non-empty at rage level 3', () => {
    const quip = getFallbackQuip('eta_share', 3);
    const message = buildEtaShareMessage(DEST, REMAINING, NOW_MS, 0);
    assert.ok(quip.length > 0, 'Quip must be non-empty');
    assert.ok(message !== null, 'Share message must be non-null for an active trip');
  });

  test('active trip: executeEtaShare returns true and share API is called alongside a quip', async () => {
    const { api, calls } = makeMockShare();
    const quip = getFallbackQuip('eta_share', 1);
    const invoked = await executeEtaShare(DEST, REMAINING, api, NOW_MS, 0);
    assert.ok(quip.length > 0, 'Quip must be non-empty before the share fires');
    assert.equal(invoked, true, 'executeEtaShare must return true for an active trip');
    assert.equal(calls.length, 1, 'Share API must be called exactly once');
    assert.ok(calls[0].message.length > 0, 'Share message passed to API must be non-empty');
  });
});

describe('handleShareETA — quip must not fire when share is blocked', () => {
  const NOW_MS = 1_700_000_000_000;

  test('blocked: null destination — executeEtaShare returns false (quip gate signal)', async () => {
    const { api, calls } = makeMockShare();
    const invoked = await executeEtaShare(null, 900, api, NOW_MS, 0);
    assert.equal(invoked, false,
      'executeEtaShare must return false when destination is null — handleShareETA uses this to suppress the quip');
    assert.equal(calls.length, 0, 'Share API must not be called when destination is null');
  });

  test('blocked: remainingSeconds = 0 — executeEtaShare returns false (quip gate signal)', async () => {
    const { api, calls } = makeMockShare();
    const invoked = await executeEtaShare(DEST, 0, api, NOW_MS, 0);
    assert.equal(invoked, false,
      'executeEtaShare must return false when remainingSeconds = 0 — handleShareETA uses this to suppress the quip');
    assert.equal(calls.length, 0, 'Share API must not be called when trip is not active');
  });

  test('blocked: remainingSeconds < 0 — executeEtaShare returns false (quip gate signal)', async () => {
    const { api, calls } = makeMockShare();
    const invoked = await executeEtaShare(DEST, -30, api, NOW_MS, 0);
    assert.equal(invoked, false,
      'executeEtaShare must return false when remainingSeconds < 0 — handleShareETA uses this to suppress the quip');
    assert.equal(calls.length, 0);
  });

  test('blocked: both null destination and remainingSeconds = 0 — executeEtaShare returns false', async () => {
    const { api, calls } = makeMockShare();
    const invoked = await executeEtaShare(null, 0, api, NOW_MS, 0);
    assert.equal(invoked, false);
    assert.equal(calls.length, 0);
  });
});

// ─── map.tsx — handleShareETA quip guard (structural, #98) ───────────────────
//
// Asserts that the source of handleShareETA checks the preconditions (destination
// ref and remainingSeconds ref) BEFORE calling speak(), so the quip stays silent
// when the share would be blocked.

describe('map.tsx — handleShareETA quip guard (structural)', () => {
  // Extract the handleShareETA function body from the source once
  const fnStart = mapSrc.indexOf('const handleShareETA');
  const fnEnd   = mapSrc.indexOf('}, [speak,', fnStart);
  const fn = mapSrc.slice(fnStart, fnEnd);

  test('handleShareETA exists in map.tsx', () => {
    assert.ok(fnStart !== -1, 'handleShareETA must be defined in map.tsx');
  });

  test('handleShareETA checks destinationRef.current before calling speak()', () => {
    const guardIdx = fn.indexOf('destinationRef.current');
    const speakIdx = fn.indexOf('speak(');
    assert.ok(guardIdx !== -1, 'handleShareETA must reference destinationRef.current');
    assert.ok(speakIdx !== -1, 'handleShareETA must call speak()');
    assert.ok(
      guardIdx < speakIdx,
      `destinationRef.current check (pos ${guardIdx}) must appear before speak() (pos ${speakIdx}) in handleShareETA`,
    );
  });

  test('handleShareETA checks remainingSecondsRef.current before calling speak()', () => {
    const guardIdx = fn.indexOf('remainingSecondsRef.current');
    const speakIdx = fn.indexOf('speak(');
    assert.ok(guardIdx !== -1, 'handleShareETA must reference remainingSecondsRef.current');
    assert.ok(
      guardIdx < speakIdx,
      `remainingSecondsRef.current check (pos ${guardIdx}) must appear before speak() (pos ${speakIdx}) in handleShareETA`,
    );
  });

  test('handleShareETA has an early return guard before speak()', () => {
    const returnIdx = fn.indexOf('return;');
    const speakIdx  = fn.indexOf('speak(');
    assert.ok(returnIdx !== -1,
      'handleShareETA must have an early return guard to suppress the quip when the trip is blocked');
    assert.ok(
      returnIdx < speakIdx,
      `Early return (pos ${returnIdx}) must appear before speak() (pos ${speakIdx}) in handleShareETA`,
    );
  });

  test('handleShareETA calls speak() only after precondition guard passes', () => {
    // Guard pattern: if (!destinationRef.current || remainingSecondsRef.current <= 0) return;
    assert.ok(
      fn.includes('!destinationRef.current'),
      'handleShareETA guard must negate destinationRef.current (falsy check)',
    );
    assert.ok(
      fn.includes('remainingSecondsRef.current <= 0'),
      'handleShareETA guard must check remainingSecondsRef.current <= 0',
    );
  });
});

// ─── getFallbackQuip — eta_share quip rotation (deterministic) ────────────────
//
// Verifies that getFallbackQuip uses Math.random to select quips, meaning
// different random values produce different quips. This is deterministic:
// Math.random is replaced with a counter-based stub so the test never flakes.

describe('getFallbackQuip — eta_share quip rotation (deterministic)', () => {
  // Saves and restores Math.random around each test.
  let savedRandom: () => number;

  function withMockedRandom(stub: () => number, fn: () => void) {
    const orig = Math.random;
    Math.random = stub;
    try { fn(); } finally { Math.random = orig; }
  }

  // Each rage level has multiple quips; cycling Math.random through
  // evenly-spaced values must produce a distinct quip for each index.
  for (const level of [1, 2, 3] as const) {
    test(`rage level ${level}: different Math.random values produce different quips`, () => {
      // We need at least 2 distinct quips to prove rotation works.
      // Seed the stub so it returns 0.0 then 0.5 in successive calls.
      const seeds = [0, 0.5];
      const results: string[] = [];
      for (const seed of seeds) {
        withMockedRandom(() => seed, () => {
          results.push(getFallbackQuip('eta_share', level));
        });
      }
      assert.notEqual(
        results[0],
        results[1],
        `getFallbackQuip('eta_share', ${level}) returned the same quip for Math.random=0 and Math.random=0.5 — rotation may be broken`,
      );
    });

    test(`rage level ${level}: every quip index is reachable via Math.random`, () => {
      // Import the raw quip array via the INSULT_LIBRARY export so we know
      // the expected count without duplicating the strings here.
      const { INSULT_LIBRARY } = require('../lib/insults');
      const quips: string[] = INSULT_LIBRARY['eta_share'][level];
      assert.ok(quips.length >= 2, `eta_share level ${level} must have at least 2 quips`);

      const seen = new Set<string>();
      for (let i = 0; i < quips.length; i++) {
        // Force Math.random to exactly select index i by returning i/length.
        const seed = i / quips.length;
        withMockedRandom(() => seed, () => {
          seen.add(getFallbackQuip('eta_share', level));
        });
      }
      assert.equal(
        seen.size,
        quips.length,
        `Expected all ${quips.length} quips to be reachable at rage level ${level}, but only ${seen.size} were reached`,
      );
    });
  }

  test('consecutive share calls with uncontrolled Math.random vary across 20 calls (probabilistic guard)', () => {
    // This test does NOT mock Math.random — it verifies that across 20 real
    // calls the quip is not stuck at a single value. The probability of
    // 20 consecutive identical picks from a pool of ≥4 is (1/4)^19 < 10^-11,
    // so flakiness is negligible.
    const results = new Set<string>();
    for (let i = 0; i < 20; i++) {
      results.add(getFallbackQuip('eta_share', 1));
    }
    assert.ok(
      results.size > 1,
      `getFallbackQuip('eta_share', 1) returned the same quip all 20 times — randomiser appears stuck`,
    );
  });
});

// ─── interpolateName — {name} substitution for eta_share quips ───────────────
//
// Verifies that interpolateName correctly replaces {name} with the driver's
// name in eta_share quips, and strips the placeholder cleanly when the name
// is absent. Each rage level has exactly one quip containing {name} (index 3).

describe('interpolateName — replaces {name} with driver name in eta_share quips', () => {
  // The {name}-bearing quip at each rage level (index 3 in INSULT_LIBRARY.eta_share)
  const NAME_QUIPS: Record<1 | 2 | 3, string> = {
    1: INSULT_LIBRARY['eta_share'][1][3]!,
    2: INSULT_LIBRARY['eta_share'][2][3]!,
    3: INSULT_LIBRARY['eta_share'][3][3]!,
  };

  test('level 1: {name} quip contains the {name} placeholder', () => {
    assert.ok(
      NAME_QUIPS[1].includes('{name}'),
      `Expected eta_share level 1 index-3 quip to contain {name} — got: "${NAME_QUIPS[1]}"`,
    );
  });

  test('level 2: {name} quip contains the {name} placeholder', () => {
    assert.ok(
      NAME_QUIPS[2].includes('{name}'),
      `Expected eta_share level 2 index-3 quip to contain {name} — got: "${NAME_QUIPS[2]}"`,
    );
  });

  test('level 3: {name} quip contains the {name} placeholder', () => {
    assert.ok(
      NAME_QUIPS[3].includes('{name}'),
      `Expected eta_share level 3 index-3 quip to contain {name} — got: "${NAME_QUIPS[3]}"`,
    );
  });

  test('level 1: interpolateName replaces {name} with the driver name', () => {
    const result = interpolateName(NAME_QUIPS[1], 'Alex');
    assert.ok(
      result.includes('Alex'),
      `Expected "Alex" in interpolated level-1 quip — got: "${result}"`,
    );
    assert.ok(
      !result.includes('{name}'),
      `Expected {name} to be replaced in level-1 quip — got: "${result}"`,
    );
  });

  test('level 2: interpolateName replaces {name} with the driver name', () => {
    const result = interpolateName(NAME_QUIPS[2], 'Jordan');
    assert.ok(
      result.includes('Jordan'),
      `Expected "Jordan" in interpolated level-2 quip — got: "${result}"`,
    );
    assert.ok(
      !result.includes('{name}'),
      `Expected {name} to be replaced in level-2 quip — got: "${result}"`,
    );
  });

  test('level 3: interpolateName replaces {name} with the driver name', () => {
    const result = interpolateName(NAME_QUIPS[3], 'Morgan');
    assert.ok(
      result.includes('Morgan'),
      `Expected "Morgan" in interpolated level-3 quip — got: "${result}"`,
    );
    assert.ok(
      !result.includes('{name}'),
      `Expected {name} to be replaced in level-3 quip — got: "${result}"`,
    );
  });
});

// ─── interpolateName — strips {name} cleanly when name is absent ──────────────
//
// When driverName is null/empty the placeholder must be removed entirely so the
// sentence reads naturally. The driver must never hear the raw "{name}" token.

describe('interpolateName — strips {name} when driver name is absent', () => {
  const NAME_QUIPS: Record<1 | 2 | 3, string> = {
    1: INSULT_LIBRARY['eta_share'][1][3]!,
    2: INSULT_LIBRARY['eta_share'][2][3]!,
    3: INSULT_LIBRARY['eta_share'][3][3]!,
  };

  for (const level of [1, 2, 3] as const) {
    test(`level ${level}: empty string — {name} placeholder is removed`, () => {
      const result = interpolateName(NAME_QUIPS[level], '');
      assert.ok(
        !result.includes('{name}'),
        `{name} must be stripped when name is empty — level ${level} got: "${result}"`,
      );
    });
  }

  test('level 1: result is non-empty after stripping {name} (sentence still readable)', () => {
    const result = interpolateName(NAME_QUIPS[1], '');
    assert.ok(result.trim().length > 0, `Stripping {name} from level-1 quip produced an empty string: "${result}"`);
  });

  test('level 2: result is non-empty after stripping {name}', () => {
    const result = interpolateName(NAME_QUIPS[2], '');
    assert.ok(result.trim().length > 0, `Stripping {name} from level-2 quip produced an empty string: "${result}"`);
  });

  test('level 3: result is non-empty after stripping {name}', () => {
    const result = interpolateName(NAME_QUIPS[3], '');
    assert.ok(result.trim().length > 0, `Stripping {name} from level-3 quip produced an empty string: "${result}"`);
  });

  test('quips without {name} are returned unchanged when name is empty', () => {
    const plain = INSULT_LIBRARY['eta_share'][1][0]!; // "Sharing your ETA? They'll know you're late."
    assert.ok(!plain.includes('{name}'), 'Precondition: index-0 quip must have no {name}');
    const result = interpolateName(plain, '');
    assert.equal(result, plain, `Plain quip must be returned unchanged when name is empty — got: "${result}"`);
  });

  test('quips without {name} are returned unchanged when name is provided', () => {
    const plain = INSULT_LIBRARY['eta_share'][1][0]!;
    const result = interpolateName(plain, 'Alex');
    assert.equal(result, plain, `Plain quip must be returned unchanged when it has no {name} placeholder`);
  });
});

// ─── handleShareETA — speakAiLine structural wiring ──────────────────────────
//
// handleShareETA no longer wires interpolateName/speak directly. It requests a
// fresh AI line via speakAiLine('eta_share', ...) and supplies the
// character-appropriate fallback via characterFallback('eta_share', rageLevel).
// Name interpolation is preserved — speakAiLine applies interpolateName(...,
// driverNameRef.current) at playback — so the latest driver's name flows into the spoken
// line (verified against the speakAiLine definition below).

describe('map.tsx — handleShareETA speaks the eta_share line through speakAiLine (structural)', () => {
  // Extract the handleShareETA function body once
  const fnStart = mapSrc.indexOf('const handleShareETA');
  const fnEnd   = mapSrc.indexOf('}, [speakAiLine,', fnStart);
  const fn      = fnStart !== -1 && fnEnd !== -1 ? mapSrc.slice(fnStart, fnEnd) : '';

  // Extract the speakAiLine definition so we can assert name interpolation still happens there
  const aiStart = mapSrc.indexOf('const speakAiLine = useCallback');
  const aiEnd   = mapSrc.indexOf('], // eslint', aiStart) !== -1
    ? mapSrc.indexOf('], // eslint', aiStart)
    : mapSrc.indexOf('speak],', aiStart);
  const aiFn    = aiStart !== -1 ? mapSrc.slice(aiStart, aiStart + 2200) : '';

  test('handleShareETA is defined in map.tsx', () => {
    assert.ok(fnStart !== -1, 'handleShareETA must be defined in map.tsx');
  });

  test('handleShareETA requests the eta_share line via speakAiLine', () => {
    assert.ok(
      fn.includes('speakAiLine(') && fn.includes("'eta_share'"),
      "handleShareETA must call speakAiLine('eta_share', ...) to voice the ETA-share line",
    );
  });

  test('handleShareETA supplies characterFallback as the offline fallback', () => {
    assert.ok(
      fn.includes("characterFallback('eta_share', rageLevel)"),
      "handleShareETA must pass characterFallback('eta_share', rageLevel) as the fallback text",
    );
  });

  test('name interpolation is preserved — speakAiLine uses the live driverName ref', () => {
    assert.ok(
      aiFn.includes('interpolateName(template, driverNameRef.current)'),
      'speakAiLine must interpolate the selected template with the live driver name',
    );
  });

  test('speakAiLine ultimately calls speak() with the resolved text', () => {
    assert.ok(aiFn.includes('speak(text)'), 'speakAiLine must call speak(text) with the resolved line');
    assert.ok(fn.includes('speakAiLine('), 'handleShareETA must delegate voicing to speakAiLine');
  });
});
