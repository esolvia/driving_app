import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';

const mapSrc = readFileSync(resolve(import.meta.dirname, '../app/map.tsx'), 'utf8');

test('every pre-trip route request has a ten-second abort timeout', () => {
  const routingStarts = [...mapSrc.matchAll(/setRouting\(true\)/g)].map((match) => match.index);
  assert.equal(routingStarts.length, 7, 'expected every one of the seven pre-trip routing-spinner flows');

  for (const [index, startAt] of routingStarts.entries()) {
    const endAt = routingStarts[index + 1] ?? mapSrc.length;
    const source = mapSrc.slice(startAt, endAt);
    const name = `routing-spinner flow ${index + 1}`;

    assert.match(
      source,
      /setRouting\(true\)[\s\S]*?const routeAbortCtrl = new AbortController\(\)[\s\S]*?fetchRoute\(/,
      `${name} must create its AbortController before calling fetchRoute`,
    );
    assert.match(
      source,
      /setTimeout\(\(\) => routeAbortCtrl\.abort\(\), 10_000\)/,
      `${name} must abort a hung route request after ten seconds`,
    );
    assert.match(source, /fetchRoute\([\s\S]*?routeAbortCtrl\.signal/, `${name} must pass the abort signal to fetchRoute`);
    assert.match(source, /catch[\s\S]*?setRouting\(false\)/, `${name} must clear the routing spinner after a route failure`);
    assert.match(source, /clearTimeout\(routeAbortTimer\)/, `${name} must clear the abort timer when routing settles`);
  }
});