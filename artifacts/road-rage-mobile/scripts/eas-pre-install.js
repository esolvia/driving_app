#!/usr/bin/env node
/**
 * EAS build pre-install hook.
 *
 * Mapbox's native SDKs live in a private registry that authenticates with a
 * secret downloads token (MAPBOX_DOWNLOADS_TOKEN, set as an EAS env var).
 * We keep app.json static (no app.config.js — it breaks Expo Launch), so the
 * token can't flow through the @rnmapbox/maps plugin props. Instead this hook
 * writes the two places the native toolchains look:
 *   - ~/.netrc                  (iOS CocoaPods download auth)
 *   - ~/.gradle/gradle.properties (Android Maven download auth)
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const token = process.env.MAPBOX_DOWNLOADS_TOKEN;
if (!token) {
  console.warn('[eas-pre-install] MAPBOX_DOWNLOADS_TOKEN not set — Mapbox native SDK download will fail.');
  process.exit(0);
}

const home = os.homedir();

// iOS: netrc auth for api.mapbox.com
const netrcPath = path.join(home, '.netrc');
const netrcEntry = `machine api.mapbox.com\nlogin mapbox\npassword ${token}\n`;
let netrc = '';
try {
  netrc = fs.readFileSync(netrcPath, 'utf8');
} catch {}
if (!netrc.includes('api.mapbox.com')) {
  fs.writeFileSync(netrcPath, netrc + (netrc && !netrc.endsWith('\n') ? '\n' : '') + netrcEntry, {
    mode: 0o600,
  });
}
fs.chmodSync(netrcPath, 0o600);

// Android: global gradle property
const gradleDir = path.join(home, '.gradle');
fs.mkdirSync(gradleDir, { recursive: true });
const gradlePropsPath = path.join(gradleDir, 'gradle.properties');
let gradleProps = '';
try {
  gradleProps = fs.readFileSync(gradlePropsPath, 'utf8');
} catch {}
if (!gradleProps.includes('MAPBOX_DOWNLOADS_TOKEN')) {
  fs.writeFileSync(
    gradlePropsPath,
    gradleProps + (gradleProps && !gradleProps.endsWith('\n') ? '\n' : '') + `MAPBOX_DOWNLOADS_TOKEN=${token}\n`,
  );
}

console.log('[eas-pre-install] Mapbox download credentials configured.');
