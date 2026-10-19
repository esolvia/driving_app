import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const mapSource = readFileSync(path.resolve(__dirname, '../app/map.tsx'), 'utf8');
const webMapSource = readFileSync(
  path.resolve(__dirname, '../components/AppMap.web.tsx'),
  'utf8',
);

function markerBlock(startPattern: RegExp, label: string): string {
  const start = mapSource.search(startPattern);
  assert.notEqual(start, -1, `${label} marker condition must exist`);
  const end = mapSource.indexOf('</Marker>', start);
  assert.notEqual(end, -1, `${label} marker must close`);
  return mapSource.slice(start, end + '</Marker>'.length);
}

describe('web destination pin', () => {
  test('the pre-directions destination preview uses the destination variant', () => {
    const previewMarker = markerBlock(
      /driveMode === 'none' && !destination && profilePlace/,
      'destination preview',
    );

    assert.match(previewMarker, /webVariant="destination"/);
    assert.match(previewMarker, /color=\{c\.primary\}/);
  });

  test('the committed destination uses the destination variant', () => {
    const destinationMarker = markerBlock(/\{destination && \(/, 'destination');

    assert.match(destinationMarker, /webVariant="destination"/);
    assert.match(destinationMarker, /color=\{c\.primary\}/);
  });

  test('the destination variant is a bottom-center anchored divIcon', () => {
    const destinationBranch = webMapSource.match(
      /webVariant === 'destination'[\s\S]*?webVariant === 'car'/,
    )?.[0];

    assert.ok(destinationBranch, 'destination marker branch must exist');
    assert.match(destinationBranch, /\.divIcon\(\{/);
    assert.match(destinationBranch, /iconAnchor:\s*\[18,\s*43\]/);
  });

  test('untagged markers keep the circleMarker hazard fallback', () => {
    const defaultBranch = webMapSource.match(
      /\} else \{\s*\/\/ Simple circle marker[\s\S]*?\.addTo\(map\);/,
    )?.[0];

    assert.ok(defaultBranch, 'default marker branch must exist');
    assert.match(defaultBranch, /\.circleMarker\(/);
    assert.match(defaultBranch, /fillColor:\s*color \?\? '#ef4444'/);
  });
});