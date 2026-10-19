/**
 * Task #929 — the walk-back quip must fire even when a prior quip is in-flight.
 *
 * Failure mode: TanStack Query only invokes mutate-scoped callbacks for the
 * LATEST mutate() call on a mutation instance. Sequence that silently drops
 * the walk-back line:
 *   1. drive ends → arrival quip mutate fails → onError schedules a retry in 1.5s
 *   2. driver taps "walk to car" → walking_greeting mutate becomes latest
 *   3. arrival retry mutate fires → becomes latest → walking quip's onSuccess
 *      is never called → silence.
 *
 * Fix under test: fireEvent supports { guaranteed: true } which uses
 * mutateAsync (per-call promise, immune to later mutate calls), and walkToCar
 * passes it for the walking_greeting quip.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dir = dirname(fileURLToPath(import.meta.url));
const mapSrc = readFileSync(join(__dir, '../app/map.tsx'), 'utf8');

/** Extract the body of the walkToCar callback. */
function walkToCarBody(): string {
  const start = mapSrc.indexOf('const walkToCar = useCallback');
  assert.ok(start !== -1, 'walkToCar callback must exist in map.tsx');
  const end = mapSrc.indexOf('const markParkingSpot', start);
  assert.ok(end !== -1, 'markParkingSpot must follow walkToCar');
  return mapSrc.slice(start, end);
}

/** Extract the body of the fireEvent callback. */
function fireEventBody(): string {
  const start = mapSrc.indexOf('const fireEvent = useCallback');
  assert.ok(start !== -1, 'fireEvent callback must exist in map.tsx');
  const end = mapSrc.indexOf('const handleBadDay', start);
  assert.ok(end !== -1, 'handleBadDay must follow fireEvent');
  return mapSrc.slice(start, end);
}

test('walkToCar fires walking_greeting with guaranteed delivery', () => {
  const body = walkToCarBody();
  const quipIdx = body.indexOf("'walking_greeting'");
  assert.ok(quipIdx !== -1, 'walkToCar must fire the walking_greeting event');
  // The guaranteed option must be part of the same fireEvent call.
  const callEnd = body.indexOf(');', quipIdx);
  const callSlice = body.slice(quipIdx, callEnd);
  assert.match(
    callSlice,
    /guaranteed:\s*true/,
    'walking_greeting must be fired with { guaranteed: true } so an in-flight ' +
      'arrival quip (or its 1.5s retry) cannot swallow it (#929)',
  );
});

test('fireEvent guaranteed path uses mutateAsync, immune to later mutate calls', () => {
  const body = fireEventBody();
  // Option must exist in the signature.
  assert.match(
    body,
    /guaranteed\?:\s*boolean/,
    'fireEvent must accept a guaranteed option',
  );
  // The guaranteed branch must use mutateAsync (per-call promise), not
  // mutate-scoped callbacks which only fire for the latest mutate call.
  const guardIdx = body.indexOf('quipMutation.mutateAsync');
  assert.ok(guardIdx !== -1, 'fireEvent must have a quipMutation.mutateAsync guaranteed path');
  const branch = body.slice(guardIdx);
  // It must also keep the one-retry-then-fallback behavior (#7).
  assert.match(branch, /setTimeout/, 'guaranteed branch must retry once');
  assert.ok(
    (branch.match(/quipMutation\.mutateAsync/g) ?? []).length >= 2,
    'the guaranteed retry must also use mutateAsync so it too cannot be swallowed',
  );
  assert.match(branch, /\.catch\(speakFallback\)/, 'guaranteed branch must use the live-name canned fallback');
});

test('guaranteed path speaks the distance-aware AI text when the mutation succeeds', () => {
  const body = fireEventBody();
  // Both branches share speakResult, which gates on censorship and interpolates
  // the driver name into the distance-aware AI quip.
  assert.match(
    body,
    /const speakResult =/,
    'fireEvent must define a shared speakResult success handler',
  );
  assert.match(
    body,
    /looksCensored\(res\.text, rageLevel\)/,
    'success path must keep the censorship gate',
  );
  assert.match(
    body,
    /interpolateName\(template, driverNameRef\.current\)/,
    'success path must interpolate the live driver name into the AI quip',
  );
  const guardIdx = body.indexOf('quipMutation.mutateAsync');
  assert.match(
    body.slice(guardIdx),
    /\.then\(speakResult\)/,
    'guaranteed branch must speak the AI text via speakResult on success',
  );
});

test('all must-hear quips fire with guaranteed delivery (#951)', () => {
  // Every fireEvent call for a critical event must pass { guaranteed: true }
  // so a later quip (or a 1.5s retry) can't swallow it.
  const criticalEvents = ['no_route_found', 'geolocation_denied'];
  for (const event of criticalEvents) {
    // Match both single-line and multiline calls: fireEvent(\n  'event', ...
    const callRe = new RegExp(`fireEvent(?:Ref\\.current)?\\(\\s*'${event}'`, 'g');
    let m: RegExpExecArray | null;
    let found = 0;
    while ((m = callRe.exec(mapSrc)) !== null) {
      found++;
      const callEnd = mapSrc.indexOf(');', m.index);
      const callSlice = mapSrc.slice(m.index, callEnd);
      assert.match(
        callSlice,
        /guaranteed:\s*true/,
        `fireEvent('${event}') at char ${m.index} must pass { guaranteed: true } — ` +
          'a later in-flight quip would otherwise silently swallow it (#951)',
      );
    }
    assert.ok(found > 0, `at least one fireEvent('${event}') call must exist`);
  }
  // Arrival quips go through selectArrivalEvent(travelMode) — same rule.
  let idx = mapSrc.indexOf('fireEvent(selectArrivalEvent(travelMode)');
  assert.ok(idx !== -1, 'at least one arrival fireEvent call must exist');
  while (idx !== -1) {
    const callEnd = mapSrc.indexOf(');', idx);
    const callSlice = mapSrc.slice(idx, callEnd);
    assert.match(
      callSlice,
      /guaranteed:\s*true/,
      `arrival fireEvent at char ${idx} must pass { guaranteed: true } (#951)`,
    );
    idx = mapSrc.indexOf('fireEvent(selectArrivalEvent(travelMode)', idx + 1);
  }
});

test('TanStack Query swallow semantics: later mutate drops earlier mutate callbacks (documents why guaranteed exists)', async () => {
  // Minimal model of TanStack Query v5 behavior: mutate-scoped callbacks are
  // stored on the mutation instance and only invoked for the latest call.
  type Opts = { onSuccess?: (r: string) => void; onError?: () => void };
  function makeMutation() {
    let latest: Opts | undefined;
    let calls = 0;
    return {
      mutate(_vars: unknown, opts?: Opts) {
        const myCall = ++calls;
        latest = opts;
        return Promise.resolve().then(() => {
          // Only the latest call's callbacks fire — earlier ones are dropped.
          if (myCall === calls) latest?.onSuccess?.('ok');
        });
      },
      mutateAsync(_vars: unknown) {
        calls++;
        return Promise.resolve('ok');
      },
    };
  }

  // Without guaranteed: walking quip's callback is swallowed by a later retry.
  const m1 = makeMutation();
  let walkingSpoke = false;
  const p1 = m1.mutate({}, { onSuccess: () => { walkingSpoke = true; } }); // walking quip
  const p2 = m1.mutate({}, {}); // arrival retry lands after
  await Promise.all([p1, p2]);
  assert.strictEqual(walkingSpoke, false, 'plain mutate is swallowed by a later mutate — the bug');

  // With guaranteed (mutateAsync): the walking quip always resolves.
  const m2 = makeMutation();
  let spoke = false;
  const pa = m2.mutateAsync({}).then(() => { spoke = true; });
  m2.mutate({}, {}); // later mutate cannot swallow the promise
  await pa;
  assert.strictEqual(spoke, true, 'mutateAsync promise resolves regardless of later mutate calls');
});
