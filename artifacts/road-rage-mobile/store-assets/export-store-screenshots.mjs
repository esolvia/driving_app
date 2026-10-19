import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const sourceDir = join(root, 'source-captures');
const outputDir = join(root, 'screenshots');
mkdirSync(outputDir, { recursive: true });

const iphoneExports = [
  ['iphone-navigation.jpg', 'iphone-6.5-01-navigation.png'],
  ['iphone-rage.jpg', 'iphone-6.5-02-rage-o-meter.png'],
  ['iphone-report.jpg', 'iphone-6.5-03-trip-report-card.png'],
  ['iphone-characters.jpg', 'iphone-6.5-04-character-picker.png'],
  ['iphone-remembers.jpg', 'iphone-6.5-05-rager-remembers.png'],
];

for (const [source, output] of iphoneExports) {
  execFileSync('magick', [
    join(sourceDir, source),
    '-resize',
    '1242x2688!',
    '-strip',
    join(outputDir, output),
  ]);
}

const androidExports = [
  ['iphone-navigation.jpg', '414x736+0+0', 'android-01-navigation.png'],
  ['iphone-rage.jpg', '414x736+0+80', 'android-02-rage-o-meter.png'],
  ['iphone-report.jpg', '414x736+0+160', 'android-03-trip-report-card.png'],
];

for (const [source, crop, output] of androidExports) {
  execFileSync('magick', [
    join(sourceDir, source),
    '-crop',
    crop,
    '+repage',
    '-resize',
    '1080x1920!',
    '-strip',
    join(outputDir, output),
  ]);
}