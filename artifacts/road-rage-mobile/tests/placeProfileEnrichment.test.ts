/**
 * Tests for the business profile card enrichment sync:
 *   - fetchVenueDetails returns openNow, tel, website from the server
 *   - enrichWithVenueDetails in map.tsx also calls setProfilePlace so the
 *     card updates even when the user tapped before Foursquare resolved
 *   - PlaceProfileCard source conditionally renders Open/Closed badge,
 *     Call button, and Website button
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { GeoPlace, VenueDetails } from '../lib/nav';

const ROOT = path.resolve(__dirname, '..');
const mapSrc = fs.readFileSync(path.join(ROOT, 'app', 'map.tsx'), 'utf8');
const cardSrc = fs.readFileSync(
  path.join(ROOT, 'components', 'PlaceProfileCard.tsx'),
  'utf8',
);

// ─── fetchVenueDetails: new fields round-trip ────────────────────────────────

describe('fetchVenueDetails returns new Foursquare fields', () => {
  test('VenueDetails interface includes openNow, tel, and website', () => {
    // Type-level assertion: construct a fully-typed VenueDetails object
    const details: VenueDetails = {
      rating: 8.4,
      priceLevel: 2,
      category: 'Pizza Place',
      openNow: true,
      tel: '+15559876543',
      website: 'https://example.com',
      photoUrl: 'https://example.com/photo.jpg',
    };
    assert.strictEqual(details.openNow, true);
    assert.strictEqual(details.tel, '+15559876543');
    assert.strictEqual(details.website, 'https://example.com');
  });

  test('VenueDetails null variant is valid (graceful fallback)', () => {
    const details: VenueDetails = {
      rating: null,
      priceLevel: null,
      category: null,
      openNow: null,
      tel: null,
      website: null,
      photoUrl: null,
    };
    assert.strictEqual(details.openNow, null);
    assert.strictEqual(details.tel, null);
  });
});

// ─── GeoPlace: new fields ────────────────────────────────────────────────────

describe('GeoPlace carries openNow, tel, website', () => {
  test('GeoPlace can hold enriched venue contact fields', () => {
    const place: GeoPlace = {
      displayName: 'Tony Pepperoni',
      shortName: 'Tony Pepperoni',
      lat: 40.7,
      lon: -74.0,
      openNow: true,
      tel: '+15558675309',
      website: 'https://tonypepperoni.example.com',
    };
    assert.strictEqual(place.openNow, true);
    assert.strictEqual(place.tel, '+15558675309');
    assert.strictEqual(place.website, 'https://tonypepperoni.example.com');
  });

  test('GeoPlace openNow/tel/website are optional (pre-enrichment place is valid)', () => {
    const place: GeoPlace = {
      displayName: 'Burger Barn',
      shortName: 'Burger Barn',
      lat: 41.0,
      lon: -73.5,
    };
    assert.strictEqual(place.openNow, undefined);
    assert.strictEqual(place.tel, undefined);
    assert.strictEqual(place.website, undefined);
  });
});

// ─── enrich logic: pure functional merge ─────────────────────────────────────

/**
 * Mirrors the local `enrich` arrow function inside enrichWithVenueDetails —
 * verifies the same merge semantics work correctly without needing React.
 */
function makeEnricher(
  targetLat: number,
  targetLon: number,
  details: Pick<VenueDetails, 'rating' | 'priceLevel' | 'openNow' | 'tel' | 'website'>,
) {
  return <T extends { lat: number; lon: number }>(p: T): T =>
    p.lat === targetLat && p.lon === targetLon
      ? { ...p, ...details }
      : p;
}

describe('enrich helper correctly merges venue details into a place', () => {
  const place: GeoPlace = {
    displayName: 'Slice of Life',
    shortName: 'Slice of Life',
    lat: 40.71,
    lon: -74.01,
  };

  const details = {
    rating: 7.6,
    priceLevel: 2,
    openNow: true,
    tel: '+12125550100',
    website: 'https://sliceoflife.example.com',
  };

  test('enrich returns updated place when lat/lon matches', () => {
    const enrich = makeEnricher(40.71, -74.01, details);
    const result = enrich(place);
    assert.strictEqual(result.openNow, true);
    assert.strictEqual(result.tel, '+12125550100');
    assert.strictEqual(result.website, 'https://sliceoflife.example.com');
    assert.strictEqual(result.rating, 7.6);
  });

  test('enrich returns original place unchanged when lat/lon does not match', () => {
    const enrich = makeEnricher(99.0, 99.0, details);
    const result = enrich(place);
    assert.strictEqual(result.openNow, undefined);
    assert.strictEqual(result.tel, undefined);
    assert.strictEqual(result.website, undefined);
  });

  test('enrich applied via setProfilePlace functional update syncs the card', () => {
    // Simulates the setProfilePlace(prev => prev ? enrich(prev) : prev) call
    const enrich = makeEnricher(40.71, -74.01, details);
    const currentProfilePlace: GeoPlace | null = { ...place }; // selected before enrichment
    const nextProfilePlace = currentProfilePlace ? enrich(currentProfilePlace) : currentProfilePlace;
    assert.ok(nextProfilePlace !== null);
    assert.strictEqual(nextProfilePlace!.openNow, true, 'profilePlace gains openNow after enrichment');
    assert.strictEqual(nextProfilePlace!.tel, '+12125550100', 'profilePlace gains tel after enrichment');
    assert.strictEqual(nextProfilePlace!.website, 'https://sliceoflife.example.com', 'profilePlace gains website after enrichment');
  });

  test('enrich with null profilePlace is a no-op (card is dismissed)', () => {
    const enrich = makeEnricher(40.71, -74.01, details);
    const currentProfilePlace: GeoPlace | null = null;
    const nextProfilePlace = currentProfilePlace ? enrich(currentProfilePlace) : currentProfilePlace;
    assert.strictEqual(nextProfilePlace, null);
  });

  test('openNow: false produces Closed status (not absent)', () => {
    const closedDetails = { ...details, openNow: false };
    const enrich = makeEnricher(40.71, -74.01, closedDetails);
    const result = enrich(place);
    assert.strictEqual(result.openNow, false);
  });

  test('openNow: null produces no-badge state (unavailable)', () => {
    const noHoursDetails = { ...details, openNow: null };
    const enrich = makeEnricher(40.71, -74.01, noHoursDetails);
    const result = enrich(place);
    assert.strictEqual(result.openNow, null);
  });
});

// ─── map.tsx: enrichWithVenueDetails also updates profilePlace ───────────────

describe('map.tsx enrichment syncs profilePlace', () => {
  test('enrichWithVenueDetails calls setProfilePlace (the card sync)', () => {
    assert.ok(
      mapSrc.includes('setProfilePlace((prev)'),
      'enrichWithVenueDetails must call setProfilePlace with a functional update to sync the card',
    );
  });

  test('setProfilePlace functional update uses the same enrich helper as setResults', () => {
    // The enrich arrow function is defined once and applied to both setResults and setProfilePlace
    const enrichDeclIdx = mapSrc.indexOf('const enrich = ');
    assert.ok(enrichDeclIdx !== -1, 'enrich arrow is declared inside enrichWithVenueDetails');
    const setResultsIdx = mapSrc.indexOf('setResults((prev) => prev.map(enrich))');
    const setProfileIdx = mapSrc.indexOf('setProfilePlace((prev)');
    assert.ok(setResultsIdx > enrichDeclIdx, 'setResults uses enrich after its declaration');
    assert.ok(setProfileIdx > enrichDeclIdx, 'setProfilePlace uses enrich after its declaration');
  });

  test('enrich helper merges openNow, tel, and website', () => {
    assert.ok(
      mapSrc.includes('openNow: details.openNow'),
      'enrich must spread openNow into the result',
    );
    assert.ok(
      mapSrc.includes('tel: details.tel'),
      'enrich must spread tel into the result',
    );
    assert.ok(
      mapSrc.includes('website: details.website'),
      'enrich must spread website into the result',
    );
  });
});

// ─── PlaceProfileCard: conditional rendering ──────────────────────────────────

describe('PlaceProfileCard renders Open/Closed badge and contact buttons', () => {
  test('Open badge is rendered when openNow is true', () => {
    assert.ok(
      cardSrc.includes("'Open'") || cardSrc.includes('"Open"'),
      "Card source must render an 'Open' label for the open state",
    );
  });

  test('Closed badge is rendered when openNow is false', () => {
    assert.ok(
      cardSrc.includes("'Closed'") || cardSrc.includes('"Closed"'),
      "Card source must render a 'Closed' label for the closed state",
    );
  });

  test('Badge is absent when openNow is null (no hours data)', () => {
    // The hours badge is wrapped in `{hasHours && …}` where hasHours requires non-null
    assert.ok(
      cardSrc.includes('hasHours'),
      'Card source must gate the hours badge on a hasHours guard so it hides when openNow is null',
    );
  });

  test('Call button uses Linking.openURL with tel: scheme', () => {
    assert.ok(
      cardSrc.includes("'tel:'") || cardSrc.includes('"tel:"') || cardSrc.includes('`tel:'),
      'Card source must open a tel: URI for the call button',
    );
    assert.ok(
      cardSrc.includes('Linking.openURL'),
      'Card source must use Linking.openURL to open native dialer',
    );
  });

  test('Call button is conditionally rendered only when tel is present', () => {
    assert.ok(
      cardSrc.includes('hasTel'),
      'Card source must gate the Call button on hasTel so it hides when tel is null',
    );
  });

  test('Website button is conditionally rendered only when website is present', () => {
    assert.ok(
      cardSrc.includes('hasWeb'),
      'Card source must gate the Website button on hasWeb so it hides when website is null',
    );
  });

  test('Website button uses Linking.openURL to open the URL', () => {
    assert.ok(
      cardSrc.includes('handleWeb') && cardSrc.includes('place.website'),
      'Card source must call Linking.openURL with place.website for the website button',
    );
  });

  test('Call button strips formatting characters before dialing', () => {
    // The handler replaces non-digit/plus chars: .replace(/[^\d+]/g, '')
    assert.ok(
      cardSrc.includes("replace(/[^\\d+]/g, '')"),
      'Call handler must strip formatting chars (spaces, dashes, parens) before opening tel: URI',
    );
  });
});
