#!/usr/bin/env node
/**
 * Preflight: verify the Google Maps API key baked into app.json is a live,
 * accepted credential before kicking an EAS Android build.
 *
 * Why: a rebuild once silently swapped a working key for a key Google
 * rejects, shipping a blank Android map. app.json is now the single source
 * of truth for this key (the legacy EAS secret GOOGLE_MAPS_API_KEY was
 * deleted from all EAS environments), so this check gates builds.
 *
 * How the probe works and what it can/cannot prove:
 * - We call the Geocoding web service with the key, sending an
 *   X-Android-Package header for this app's package so Android-app-restricted
 *   keys are evaluated against an Android identity where possible.
 * - Hard failures that break EVERY Google Maps product are always caught and
 *   block the build: invalid/deleted key, billing disabled on the project,
 *   project deleted, expired key.
 * - A denial that is purely an *API restriction / app restriction* denial
 *   (key is valid but this key is scoped to Android apps / other APIs) is
 *   treated as a conditional pass with a loud warning: an SDK-only Android
 *   key legitimately rejects unauthenticated web-service calls, and there is
 *   no public REST endpoint that can prove "Maps SDK for Android" is enabled
 *   without the app's signing-certificate SHA-1.
 * - Anything unrecognized blocks the build (fail closed).
 */
const fs = require('fs');
const path = require('path');

const APP_JSON_PATH = path.resolve(__dirname, '..', 'app.json');

function readAppKey(appJsonPath = APP_JSON_PATH) {
  const appJson = JSON.parse(fs.readFileSync(appJsonPath, 'utf8'));
  return {
    apiKey: appJson?.expo?.android?.config?.googleMaps?.apiKey,
    androidPackage: appJson?.expo?.android?.package,
  };
}

function maskKey(apiKey) {
  if (typeof apiKey !== 'string' || apiKey.length < 12) return '(malformed key)';
  return `${apiKey.slice(0, 8)}...${apiKey.slice(-4)}`;
}

/**
 * Classify a Geocoding API JSON response into a verdict.
 * Returns { verdict: 'pass' | 'pass-with-warning' | 'fail', reason }.
 */
function classifyResponse(body) {
  if (!body || typeof body.status !== 'string') {
    return { verdict: 'fail', reason: 'Malformed response from Google (no status field).' };
  }
  const msg = body.error_message || '';
  const lower = msg.toLowerCase();

  if (body.status === 'OK' || body.status === 'ZERO_RESULTS') {
    return { verdict: 'pass', reason: 'Key accepted by Google.' };
  }

  if (body.status === 'OVER_QUERY_LIMIT' || body.status === 'OVER_DAILY_LIMIT') {
    // OVER_DAILY_LIMIT can mean disabled billing, invalid key, exhausted
    // quota, or payment failure — all of which can leave Maps unusable in the
    // shipped app. Fail closed.
    return {
      verdict: 'fail',
      reason:
        `${body.status}: ${msg || 'quota/billing problem'}. This can indicate disabled ` +
        'billing, a payment failure, or exhausted quota — any of which can break the ' +
        'shipped map. Check billing and quotas in the Google Cloud console before building.',
    };
  }

  if (body.status === 'REQUEST_DENIED') {
    // Hard failures that break every Maps product, including the Android SDK.
    if (
      lower.includes('billing') ||
      lower.includes('api key is invalid') ||
      lower.includes('provided api key is expired') ||
      lower.includes('api key expired') ||
      lower.includes('project is not authorized') ||
      lower.includes('deleted')
    ) {
      return { verdict: 'fail', reason: msg || 'Google rejected the key (REQUEST_DENIED).' };
    }
    // Restriction-only denials: key is valid but scoped (e.g. Android apps
    // only, or Geocoding not in its allowed-API list). Cannot be proven bad
    // from here — the Android SDK uses package+certificate identity we don't
    // have. Warn loudly instead of false-blocking.
    if (
      lower.includes('restriction') ||
      lower.includes('not authorized to use this api') ||
      lower.includes('android')
    ) {
      return {
        verdict: 'pass-with-warning',
        reason:
          `Key is valid but restricted (Google: "${msg}"). If this key is restricted to ` +
          'Android apps / Maps SDK for Android, that is expected. VERIFY in the Google ' +
          'Cloud console that "Maps SDK for Android" is enabled and the restriction lists ' +
          'this app package + EAS signing SHA-1 — this probe cannot prove that remotely.',
      };
    }
    return { verdict: 'fail', reason: msg || 'Google rejected the key (REQUEST_DENIED).' };
  }

  return { verdict: 'fail', reason: `Unexpected Google status "${body.status}". ${msg}` };
}

async function probeKey(apiKey, androidPackage, fetchImpl = fetch) {
  const url =
    'https://maps.googleapis.com/maps/api/geocode/json' +
    `?address=New+York&key=${encodeURIComponent(apiKey)}`;
  const headers = androidPackage ? { 'X-Android-Package': androidPackage } : {};
  const res = await fetchImpl(url, { headers });
  return res.json();
}

async function runCheck({ appJsonPath = APP_JSON_PATH, fetchImpl = fetch, log = console } = {}) {
  const { apiKey, androidPackage } = readAppKey(appJsonPath);

  if (!apiKey || typeof apiKey !== 'string' || !/^AIza[0-9A-Za-z_-]{30,}$/.test(apiKey)) {
    return {
      ok: false,
      message:
        `android.config.googleMaps.apiKey in ${appJsonPath} is missing or malformed ` +
        `(${maskKey(apiKey)}). The Android map will be blank without a valid key.`,
    };
  }

  let body;
  try {
    body = await probeKey(apiKey, androidPackage, fetchImpl);
  } catch (err) {
    return {
      ok: false,
      message:
        `Could not reach the Google Maps API to validate key ${maskKey(apiKey)}: ${err.message}\n` +
        'Failing closed — check network access and retry the build.',
    };
  }

  const { verdict, reason } = classifyResponse(body);
  const masked = maskKey(apiKey);

  if (verdict === 'fail') {
    return {
      ok: false,
      message:
        `Google rejected the Maps API key baked into app.json (${masked}).\n` +
        `Google says: ${reason}\n\n` +
        'Fix before building:\n' +
        '  1. Open the Google Cloud project that owns this key\n' +
        `     (https://console.cloud.google.com/apis/credentials — key ending "${apiKey.slice(-4)}").\n` +
        '  2. Enable billing and the "Maps SDK for Android" (plus Geocoding API for this probe).\n' +
        '  3. Or replace android.config.googleMaps.apiKey in app.json with a working key.\n\n' +
        'Refusing to kick the build — this key would ship a blank Android map.',
    };
  }

  if (verdict === 'pass-with-warning') {
    log.warn(`\n⚠ Google Maps key preflight: conditional pass for key ${masked}.\n${reason}\n`);
    return { ok: true, message: reason };
  }

  return { ok: true, message: `Key ${masked} accepted by Google.` };
}

module.exports = { classifyResponse, readAppKey, maskKey, runCheck };

if (require.main === module) {
  runCheck()
    .then((result) => {
      if (!result.ok) {
        console.error(`\n✖ Google Maps key preflight FAILED\n\n${result.message}\n`);
        process.exit(1);
      }
      console.log(`✓ Google Maps key preflight passed. ${result.message}`);
    })
    .catch((err) => {
      console.error(`\n✖ Google Maps key preflight errored\n\n${err.stack || err}\n`);
      process.exit(1);
    });
}
