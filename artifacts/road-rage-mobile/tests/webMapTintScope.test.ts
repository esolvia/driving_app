/**
 * Task 1182 — Tinted basemap CSS filter must not leak onto overlay panes.
 *
 * The blue tint is applied via `className: 'shotgun-blue-basemap'` on the
 * standard base tile layer only.  A refactor that moves the filter to the
 * Leaflet container, a map pane, or an overlay UrlTile would wash markers,
 * route polylines, and transit/cycling tiles blue.  These source-pattern
 * tests catch that regression without a browser.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const src = readFileSync(
  path.resolve(__dirname, '../components/AppMap.web.tsx'),
  'utf8',
);

// ── Helper: isolate the UrlTile component body ─────────────────────────────────
/** Slice from the `export function UrlTile` declaration to the closing brace
 *  of its `useEffect` return (ends just before the `return null;`). */
function urlTileBody(): string {
  const start = src.indexOf('export function UrlTile(');
  assert.notEqual(start, -1, 'UrlTile export must exist');
  // UrlTile ends with `return null;\n}` after the useEffect
  const returnNull = src.indexOf('return null;', start);
  assert.notEqual(returnNull, -1, 'UrlTile must have a return null;');
  return src.slice(start, returnNull + 'return null;'.length);
}

// ── Helper: isolate the CSS injection block ────────────────────────────────────
function cssInjectionBlock(): string {
  const start = src.indexOf('function ensureLeafletCss()');
  assert.notEqual(start, -1, 'ensureLeafletCss must exist');
  // The function ends with the closing brace after the last if-block
  const fnEnd = src.indexOf('\n}', src.indexOf('shotgun-map-tint-css', start));
  assert.notEqual(fnEnd, -1, 'ensureLeafletCss closing brace must be found');
  return src.slice(start, fnEnd + 2);
}

// ─────────────────────────────────────────────────────────────────────────────

describe('web basemap tint — CSS filter scope', () => {
  test('the injected CSS rule targets only .shotgun-blue-basemap, not a broader selector', () => {
    const block = cssInjectionBlock();
    // The rule must contain `.shotgun-blue-basemap` with a `filter:` property.
    assert.match(
      block,
      /\.shotgun-blue-basemap\s*\{[^}]*filter\s*:/,
      'CSS rule must be scoped to .shotgun-blue-basemap',
    );
  });

  test('the filter is not applied to .leaflet-container', () => {
    // Any occurrence of leaflet-container next to filter is a leak.
    assert.doesNotMatch(
      src,
      /\.leaflet-container[^}]*filter\s*:/s,
      '.leaflet-container must not carry a filter rule',
    );
    // Also confirm the CSS injection string doesn't mention the container class.
    assert.doesNotMatch(
      cssInjectionBlock(),
      /leaflet-container/,
      'ensureLeafletCss must not reference leaflet-container',
    );
  });

  test('the filter is not applied to any Leaflet pane selector', () => {
    const panePatterns = [
      /\.leaflet-map-pane[^}]*filter\s*:/s,
      /\.leaflet-overlay-pane[^}]*filter\s*:/s,
      /\.leaflet-marker-pane[^}]*filter\s*:/s,
      /\.leaflet-tile-pane[^}]*filter\s*:/s,
      /\.leaflet-shadow-pane[^}]*filter\s*:/s,
    ];
    for (const pattern of panePatterns) {
      assert.doesNotMatch(src, pattern, `Leaflet pane must not carry a filter rule: ${pattern}`);
    }
  });

  test('the container div has no inline filter style', () => {
    // The div that Leaflet mounts into must not carry a CSS filter.
    // It is the div with `ref={containerRef}`.
    const containerDivMatch = src.match(/ref=\{containerRef\}[\s\S]{0,300}/);
    assert.ok(containerDivMatch, 'containerRef div must exist in JSX');
    assert.doesNotMatch(
      containerDivMatch[0],
      /filter\s*:/,
      'containerRef div must not have a filter style',
    );
  });
});

describe('web basemap tint — tileLayer className placement', () => {
  test('shotgun-blue-basemap is passed as a tileLayer className, not as an L.map option', () => {
    // The CARTO URL now lives in a named constant so the fallback helper can
    // reuse and test the base-layer lifecycle without an inline URL literal.
    assert.match(
      src,
      /const CARTO_URL\s*=\s*['"][^'"]*cartocdn[^'"]*['"]/,
      'the standard basemap must still point at CARTO',
    );
    assert.match(
      src,
      /\.tileLayer\(CARTO_URL\s*,\s*\{[^}]*className\s*:\s*['"]shotgun-blue-basemap['"]/s,
      'CARTO base tileLayer must receive className shotgun-blue-basemap',
    );

    // Confirm L.map() options never mention the tint class.
    const lMapCall = src.match(/\(L\s+as\s+any\)\.map\(containerRef\.current\s*,\s*\{[\s\S]*?\}\s*\)/)?.[0];
    assert.ok(lMapCall, 'L.map() call must exist');
    assert.doesNotMatch(
      lMapCall,
      /shotgun-blue-basemap/,
      'L.map() options must not reference the tint class',
    );
  });

  test('the mapType swap effect passes the tint class only for the standard layer', () => {
    const effectStart = src.indexOf('// Swap the base tile layer when the map type changes');
    const effectEnd = src.indexOf('}, [ctx, mapType]);', effectStart);
    assert.notEqual(effectStart, -1, 'mapType swap effect must exist');
    assert.notEqual(effectEnd, -1, 'mapType swap effect must have a bounded end');
    const effectBody = src.slice(effectStart, effectEnd);

    // Standard routes through the helper whose CARTO layer carries the tint.
    assert.match(
      effectBody,
      /resolvedType === 'standard'[\s\S]*?addCartoLayerWithFallback\(L, ctx\.map, baseLayerRef\)/,
      "'standard' map type must use the tinted CARTO helper",
    );

    // Hybrid and terrain share the direct, untinted tileLayer path.
    const hybridIdx = effectBody.indexOf('hybrid:');
    const terrainIdx = effectBody.indexOf('terrain:');
    assert.notEqual(hybridIdx, -1, "'hybrid' entry must exist in urls map");
    assert.notEqual(terrainIdx, -1, "'terrain' entry must exist in urls map");
    assert.match(
      effectBody,
      /L\.tileLayer\(pick\.url,\s*\{\s*maxZoom:\s*pick\.maxZoom\s*\}\)/,
      'non-standard layers must be created without a className option',
    );
    assert.doesNotMatch(
      effectBody.slice(hybridIdx),
      /shotgun-blue-basemap/,
      'hybrid and terrain must not carry the tint class',
    );
  });
});

describe('web basemap tint — UrlTile (overlay) layers are untinted', () => {
  test('UrlTile component tileLayer call does not receive shotgun-blue-basemap', () => {
    const body = urlTileBody();
    assert.doesNotMatch(
      body,
      /shotgun-blue-basemap/,
      'UrlTile must never pass the tint class to its tileLayer',
    );
  });

  test('UrlTile tileLayer options do not include a className key at all', () => {
    const body = urlTileBody();
    // The tileLayer options in UrlTile: maxZoom, opacity, zIndex — no className.
    assert.doesNotMatch(
      body,
      /\.tileLayer\([^)]*,\s*\{[^}]*className\s*:/s,
      'UrlTile tileLayer must not include a className option',
    );
  });
});

describe('web basemap tint — Polyline and Marker are untinted', () => {
  test('Polyline options do not include shotgun-blue-basemap or a filter property', () => {
    const polylineStart = src.indexOf('export function Polyline(');
    assert.notEqual(polylineStart, -1, 'Polyline export must exist');
    const polylineEnd = src.indexOf('\nexport ', polylineStart + 1);
    const polylineBody = src.slice(polylineStart, polylineEnd === -1 ? undefined : polylineEnd);

    assert.doesNotMatch(polylineBody, /shotgun-blue-basemap/, 'Polyline must not reference the tint class');
    assert.doesNotMatch(
      polylineBody,
      /filter\s*:/,
      'Polyline options must not include a CSS filter',
    );
  });

  test('Marker divIcon html does not include a basemap-scoped filter on the wrapper element', () => {
    // The car marker divIcon has a drop-shadow filter on the arrow element —
    // that is intentional and allowed (it's on the icon, not the map layer).
    // What must NOT appear is className: 'shotgun-blue-basemap' on any marker.
    const markerStart = src.indexOf('export function Marker(');
    assert.notEqual(markerStart, -1, 'Marker export must exist');
    const markerEnd = src.indexOf('\nexport ', markerStart + 1);
    const markerBody = src.slice(markerStart, markerEnd === -1 ? undefined : markerEnd);

    assert.doesNotMatch(
      markerBody,
      /shotgun-blue-basemap/,
      'Marker must not reference the tint class',
    );
    // divIcon className must be empty string or absent — never the tint class.
    const divIconMatches = [...markerBody.matchAll(/\.divIcon\(\{[\s\S]*?\}\)/g)];
    for (const m of divIconMatches) {
      assert.doesNotMatch(
        m[0],
        /className\s*:\s*['"]shotgun-blue-basemap['"]/,
        'divIcon className must not be the tint class',
      );
    }
  });
});
