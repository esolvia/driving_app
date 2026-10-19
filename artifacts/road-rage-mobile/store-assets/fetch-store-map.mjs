import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const z = 15;
const center = { lat: 40.7548, lon: -73.9795 };
const n = 2 ** z;
const centerX = Math.floor(((center.lon + 180) / 360) * n);
const latRad = (center.lat * Math.PI) / 180;
const centerY = Math.floor(
  ((1 - Math.asinh(Math.tan(latRad)) / Math.PI) / 2) * n,
);
const tempDir = '/tmp/shotgun-store-map';
const output = new URL('./store-map-preview.png', import.meta.url).pathname;
mkdirSync(tempDir, { recursive: true });

for (let row = -2; row <= 2; row += 1) {
  for (let col = -1; col <= 1; col += 1) {
    const x = centerX + col;
    const y = centerY + row;
    const response = await fetch(`https://a.basemaps.cartocdn.com/light_all/${z}/${x}/${y}.png`);
    if (!response.ok) throw new Error(`Map tile ${x}/${y} failed: ${response.status}`);
    writeFileSync(join(tempDir, `${row + 2}-${col + 1}.png`), Buffer.from(await response.arrayBuffer()));
  }
}

const rows = [];
for (let row = 0; row < 5; row += 1) {
  const rowPath = join(tempDir, `row-${row}.png`);
  execFileSync('magick', [
    join(tempDir, `${row}-0.png`),
    join(tempDir, `${row}-1.png`),
    join(tempDir, `${row}-2.png`),
    '+append',
    rowPath,
  ]);
  rows.push(rowPath);
}
execFileSync('magick', [...rows, '-append', '-strip', output]);
rmSync(tempDir, { recursive: true, force: true });