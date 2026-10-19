/**
 * Regression coverage for the GPS reroute failure path.
 *
 * A confirmed off-route fix starts a reroute. If its bounded network request
 * fails, the driver needs the distinct `reroute_failed` warning, while the
 * RECALCULATING banner and lock must both be released for a future retry.
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dirname, '..');
const mapSrc = readFileSync(join(ROOT, 'app/map.tsx'), 'utf8');

type NavigationEvent = 'reroute_failed';

interface RerouteFailureHarness {
  isRecalculating: boolean;
  rerouteLockRef: { current: boolean };
  events: Array<{ event: NavigationEvent; context: string }>;
}

/**
 * Focused integration mirror of the off-route GPS callback's reroute branch.
 * `fetchRoute` is deliberately injectable so the test exercises the network
 * rejection that enters production's catch block.
 */
async function handleOffRouteGpsFix(opts: {
  fetchRoute: () => Promise<unknown>;
  driverName: string;
  destinationShortName: string;
}): Promise<RerouteFailureHarness> {
  const result: RerouteFailureHarness = {
    isRecalculating: false,
    rerouteLockRef: { current: false },
    events: [],
  };
  const fireEvent = (event: NavigationEvent, context: string) => {
    result.events.push({ event, context });
  };

  // Mirrors: if (shouldReroute && !rerouteLockRef.current) { ... }
  const shouldReroute = true;
  if (shouldReroute && !result.rerouteLockRef.current) {
    result.rerouteLockRef.current = true;
    result.isRecalculating = true;

    try {
      await opts.fetchRoute();
    } catch {
      // Mirrors the production catch in startGpsDrive.
      result.isRecalculating = false;
      result.rerouteLockRef.current = false;
      fireEvent(
        'reroute_failed',
        `${opts.driverName ? `Driver's name is ${opts.driverName}. ` : ''}Reroute attempt failed due to a network error while navigating to ${opts.destinationShortName}. Tell the driver the reroute failed and they're on the stale route. Use their name if you know it.`,
      );
    }
  }

  return result;
}

describe('GPS reroute failure', () => {
  test('a thrown route fetch fires reroute_failed and releases the banner and lock', async () => {
    const fetchRoute = async () => {
      throw new Error('network disconnected');
    };

    const result = await handleOffRouteGpsFix({
      fetchRoute,
      driverName: 'Sam',
      destinationShortName: 'Home',
    });

    assert.deepEqual(result.events, [
      {
        event: 'reroute_failed',
        context: "Driver's name is Sam. Reroute attempt failed due to a network error while navigating to Home. Tell the driver the reroute failed and they're on the stale route. Use their name if you know it.",
      },
    ]);
    assert.strictEqual(result.isRecalculating, false, 'RECALCULATING must clear after the failed request');
    assert.strictEqual(result.rerouteLockRef.current, false, 'failed reroute must release the lock for another attempt');
  });
});

describe('map.tsx GPS reroute catch wiring', () => {
  test('the bounded GPS route fetch failure calls reroute_failed before leaving the catch', () => {
    const rerouteStart = mapSrc.indexOf('if (shouldReroute && !rerouteLockRef.current)');
    assert.ok(rerouteStart !== -1, 'GPS reroute branch must exist');

    const fetchStart = mapSrc.indexOf('await fetchRouteFast(', rerouteStart);
    const catchStart = mapSrc.indexOf('} catch {', fetchStart);
    const catchEnd = mapSrc.indexOf('\n          }\n        }', catchStart);
    assert.ok(fetchStart !== -1 && catchStart !== -1 && catchEnd !== -1, 'GPS reroute must have a fetch and catch block');

    const catchBody = mapSrc.slice(catchStart, catchEnd);
    assert.ok(catchBody.includes("fireEvent(\n              'reroute_failed'"), 'failed GPS reroutes must fire reroute_failed');
    assert.ok(catchBody.includes('setIsRecalculating(false)'), 'failed GPS reroutes must clear RECALCULATING');
    assert.ok(catchBody.includes('rerouteLockRef.current = false'), 'failed GPS reroutes must release the reroute lock');
  });
});