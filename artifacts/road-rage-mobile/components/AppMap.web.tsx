/**
 * Web map implementation using Leaflet — replaces the native react-native-maps
 * stub so E2E tests and web previews show real map tiles + route polylines.
 *
 * Metro automatically picks this file on web (*.web.tsx > *.tsx).
 */
import React, {
  createContext,
  forwardRef,
  useContext,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import { StyleSheet, View, type ViewStyle } from 'react-native';

// ── Types ──────────────────────────────────────────────────────────────────────
export interface AppMapRef {
  animateCamera: (config: {
    center?: { latitude: number; longitude: number };
    zoom?: number;
    altitude?: number;
  }, opts?: { duration?: number }) => void;
  fitToCoordinates: (
    coords: Array<{ latitude: number; longitude: number }>,
    opts?: { edgePadding?: { top: number; right: number; bottom: number; left: number }; animated?: boolean }
  ) => void;
}

interface MapProps {
  style?: ViewStyle | ViewStyle[];
  children?: React.ReactNode;
  initialRegion?: {
    latitude: number;
    longitude: number;
    latitudeDelta: number;
    longitudeDelta: number;
  };
  showsUserLocation?: boolean;
  followsUserLocation?: boolean;
  onPress?: (e: unknown) => void;
  /** Fired when the user finishes panning/zooming (Leaflet `moveend`).
   *  Region shape matches react-native-maps' onRegionChangeComplete. */
  onRegionChangeComplete?: (region: {
    latitude: number;
    longitude: number;
    latitudeDelta: number;
    longitudeDelta: number;
  }) => void;
  /** Fired when the user starts dragging the map (Leaflet `dragstart`).
   *  Only user gestures trigger this — programmatic setView does not. */
  onPanDrag?: () => void;
  // Allow extra native props forwarded by react-native-maps callers without failing tsc.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  [key: string]: any;
}

// ── Context shared with Marker/Polyline children ───────────────────────────────
const LeafletContext = createContext<{
  map: any | null;
  L: any | null;
}>({ map: null, L: null });

// ── Inject Leaflet CSS once ─────────────────────────────────────────────────────
function ensureLeafletCss() {
  if (typeof document === 'undefined') return;
  if (!document.getElementById('leaflet-css')) {
    const link = document.createElement('link');
    link.id = 'leaflet-css';
    link.rel = 'stylesheet';
    link.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
    document.head.appendChild(link);
  }
  // Blue tint for the standard basemap, matching the phone's SHOTGUN_MAP_STYLE
  // (light-blue land #eef4fb, navy-ish roads). Applied only to the base tile
  // layer via className — overlay tiles (transit/cycling) and route polylines
  // are separate layers and stay untinted, so they remain readable.
  if (!document.getElementById('shotgun-map-tint-css')) {
    const style = document.createElement('style');
    style.id = 'shotgun-map-tint-css';
    style.textContent =
      '.shotgun-blue-basemap { filter: sepia(0.35) hue-rotate(185deg) saturate(1.5) brightness(1.03); }';
    document.head.appendChild(style);
  }
}

// ── CARTO base-layer with OSM fallback ─────────────────────────────────────────
const OSM_FALLBACK_URL = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
/** How many tile-load errors on the CARTO layer trigger a swap to OSM. */
const CARTO_FAIL_THRESHOLD = 3;

/**
 * Creates the CARTO Positron base layer (blue-tinted standard basemap) and
 * registers a 'tileerror' listener.  Once {@link CARTO_FAIL_THRESHOLD} errors
 * fire, the CARTO layer is silently replaced by plain OSM tiles so the map
 * keeps working during a CARTO CDN outage.
 *
 * The caller's `baseLayerRef` is updated in-place on fallback so any code that
 * later reads `baseLayerRef.current` always holds the live layer.
 */
const CARTO_URL = 'https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png';

function addCartoLayerWithFallback(L: any, map: any, baseLayerRef: { current: any }): any {
  let errorCount = 0;
  let didFallback = false;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const layer = (L as any).tileLayer(CARTO_URL, {
    maxZoom: 20,
    className: 'shotgun-blue-basemap',
  });

  layer.on('tileerror', () => {
    if (didFallback) return;
    errorCount += 1;
    if (errorCount >= CARTO_FAIL_THRESHOLD) {
      didFallback = true;
      try { map.removeLayer(layer); } catch { /* already removed */ }
      // Untinted OSM tiles — readable fallback; blue tint cannot be applied
      // because OSM's render differs enough that the filter looks wrong.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const fallback = (L as any).tileLayer(OSM_FALLBACK_URL, { maxZoom: 19 }).addTo(map);
      baseLayerRef.current = fallback;
    }
  });

  layer.addTo(map);
  return layer;
}

// ── MapView ─────────────────────────────────────────────────────────────────────
const MapView = forwardRef<AppMapRef, MapProps>(function MapView(
  { style, children, initialRegion, onRegionChangeComplete, onPanDrag, onPress, mapType },
  ref,
) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [ctx, setCtx] = useState<{ map: any; L: any } | null>(null);
  // Current base tile layer — swapped when mapType changes (satellite/terrain).
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const baseLayerRef = useRef<any>(null);
  // Latest callback in a ref so the Leaflet listener never goes stale.
  const onRegionChangeRef = useRef<MapProps['onRegionChangeComplete']>(onRegionChangeComplete);
  onRegionChangeRef.current = onRegionChangeComplete;
  const onPanDragRef = useRef<MapProps['onPanDrag']>(onPanDrag);
  onPanDragRef.current = onPanDrag;
  const onPressRef = useRef<MapProps['onPress']>(onPress);
  onPressRef.current = onPress;

  useImperativeHandle(ref, () => ({
    animateCamera(config, _opts) {
      if (!ctx?.map) return;
      const { center, zoom } = config;
      if (center) {
        ctx.map.setView(
          [center.latitude, center.longitude],
          zoom ?? ctx.map.getZoom(),
          { animate: true },
        );
      }
    },
    // react-native-maps parity: map.tsx snapshots the camera before a possible
    // double-tap (#double-tap-android). Missing on web meant a runtime
    // "getCamera is not a function" error toast (#web-getcamera).
    getCamera() {
      if (!ctx?.map) return Promise.reject(new Error('map not ready'));
      const c = ctx.map.getCenter();
      return Promise.resolve({
        center: { latitude: c.lat, longitude: c.lng },
        zoom: ctx.map.getZoom(),
        heading: 0,
        pitch: 0,
        altitude: 0,
      });
    },
    fitToCoordinates(coords, opts) {
      if (!ctx?.map || !coords?.length) return;
      const latlngs = coords.map((c) => [c.latitude, c.longitude]);
      const padding = opts?.edgePadding ?? { top: 50, right: 50, bottom: 50, left: 50 };
      ctx.map.fitBounds(latlngs as any, {
        padding: [Math.max(padding.top, padding.bottom), Math.max(padding.left, padding.right)],
        animate: opts?.animated !== false,
      });
    },
  }));

  useEffect(() => {
    if (!containerRef.current) return;
    ensureLeafletCss();

    let leafletMap: any;
    import('leaflet').then((L) => {
      if (!containerRef.current) return;

      const defaultCenter: [number, number] = initialRegion
        ? [initialRegion.latitude, initialRegion.longitude]
        : [40.7589, -73.9851]; // NYC fallback

      leafletMap = (L as any).map(containerRef.current, {
        center: defaultCenter,
        zoom: 15,
        zoomControl: true,
        attributionControl: false,
        // Disable Leaflet's built-in double-click zoom so our own dblclick
        // handler can fire handleMapDoubleTap reliably (#double-tap-fix).
        doubleClickZoom: false,
      });

      // Base layer is swapped by the mapType effect below. Standard uses
      // CARTO Positron (near-grayscale light) with a CSS blue tint to match
      // the phone's SHOTGUN_MAP_STYLE palette. A tileerror fallback inside
      // addCartoLayerWithFallback swaps to plain OSM if CARTO is unreachable.
      baseLayerRef.current = addCartoLayerWithFallback(L, leafletMap, baseLayerRef);

      leafletMap.on('moveend', () => {
        const cb = onRegionChangeRef.current;
        if (!cb) return;
        const c = leafletMap.getCenter();
        const b = leafletMap.getBounds();
        cb({
          latitude: c.lat,
          longitude: c.lng,
          latitudeDelta: Math.abs(b.getNorth() - b.getSouth()),
          longitudeDelta: Math.abs(b.getEast() - b.getWest()),
        });
      });

      // Manual pan gesture — programmatic setView never fires 'dragstart'.
      leafletMap.on('dragstart', () => {
        onPanDragRef.current?.();
      });
      // Zoom (wheel / pinch / double-click) counts as map play too — it must
      // stamp the talk-tap guardrail like a pan does (#map-play-guard).
      leafletMap.on('zoomstart', () => {
        onPanDragRef.current?.();
      });

      // Plain map click (matches react-native-maps MapView onPress) — used
      // to dismiss the pre-start route preview by tapping off it.
      // Leaflet fires 'click' for EACH physical click in a double-click
      // sequence (two 'click' events, no 'dblclick' needed), so the
      // timer-based double-tap detection in onMapTalkTap receives both calls
      // and handles the double-tap correctly.  doubleClickZoom is disabled
      // above so the Leaflet zoom animation never races with our handler
      // (#double-tap-fix).  We intentionally do NOT listen to 'dblclick' —
      // adding a third onPress call there would queue a stale single-tap
      // action after the double-tap action has already fired.
      leafletMap.on('click', (e: any) => {
        onPressRef.current?.(e);
      });

      setCtx({ map: leafletMap, L });
    });

    return () => {
      leafletMap?.remove();
      setCtx(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Swap the base tile layer when the map type changes (Map type sheet).
  useEffect(() => {
    if (!ctx?.map) return;
    const L = ctx.L as any;
    // All supported map types.  `className` on standard applies the CSS blue
    // tint that matches the phone's SHOTGUN_MAP_STYLE palette; hybrid and
    // terrain overlays must NOT carry the class or markers/polylines wash blue.
    const urls: Record<string, { url: string; maxZoom: number; className?: string }> = {
      standard: {
        url: 'https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png',
        maxZoom: 20,
        className: 'shotgun-blue-basemap',
      },
      hybrid: {
        url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
        maxZoom: 19,
      },
      terrain: { url: 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', maxZoom: 17 },
    };
    if (baseLayerRef.current) {
      try {
        ctx.map.removeLayer(baseLayerRef.current);
      } catch {
        /* already removed */
      }
    }
    const resolvedType = mapType ?? 'standard';
    const pick = urls[resolvedType] ?? urls.standard!;
    if (resolvedType === 'standard' || !(resolvedType in urls)) {
      // Standard: CARTO Positron + CSS blue tint (matches phone SHOTGUN_MAP_STYLE).
      // tileerror fallback inside addCartoLayerWithFallback swaps to OSM if CARTO is down.
      baseLayerRef.current = addCartoLayerWithFallback(L, ctx.map, baseLayerRef);
    } else {
      baseLayerRef.current = L.tileLayer(pick.url, { maxZoom: pick.maxZoom }).addTo(ctx.map);
    }
  }, [ctx, mapType]);

  return (
    <LeafletContext.Provider value={ctx ?? { map: null, L: null }}>
      {/* The div is the Leaflet mount point — must have explicit pixel dimensions */}
      <View style={[styles.container, style as ViewStyle]}>
        <div
          ref={containerRef}
          style={{ width: '100%', height: '100%', position: 'absolute', inset: 0 }}
        />
        {/* Children (Marker, Polyline) rendered over the map */}
        {children}
      </View>
    </LeafletContext.Provider>
  );
});

export default MapView;

// ── UrlTile ─────────────────────────────────────────────────────────────────────
/** Web analogue of react-native-maps UrlTile: adds a Leaflet tile layer over
 *  the basemap while mounted (Map details: Public transit / Bicycling). */
export function UrlTile({
  urlTemplate,
  maximumZ,
  zIndex,
  opacity,
}: {
  urlTemplate: string;
  maximumZ?: number;
  zIndex?: number;
  opacity?: number;
}) {
  const { map, L } = useContext(LeafletContext);
  useEffect(() => {
    if (!map || !L) return;
    const layer = (L as any)
      .tileLayer(urlTemplate, {
        maxZoom: maximumZ ?? 19,
        opacity: opacity ?? 1,
        zIndex: zIndex ?? 5,
      })
      .addTo(map);
    return () => {
      try {
        map.removeLayer(layer);
      } catch {
        /* map already torn down */
      }
    };
  }, [map, L, urlTemplate, maximumZ, zIndex, opacity]);
  return null;
}

// ── Marker ──────────────────────────────────────────────────────────────────────
interface MarkerProps {
  coordinate: { latitude: number; longitude: number };

  title?: string;

  description?: string;

  onPress?: (e?: unknown) => void;

  children?: React.ReactNode;
  /** Web-only visual variant. 'parking' renders a blue "P" pin, 'destination'
   *  renders a checkered-flag pin, and 'car' renders a navigation puck;
   *  native (react-native-maps) ignores this prop. */

  webVariant?: 'parking' | 'car' | 'destination';
  /** Web-only fill colour for the default circleMarker (e.g. purple ALPR
   *  cameras). Native ignores this prop. */

  color?: string;
  /** Heading in degrees for the 'car' variant — rotates the arrow glyph so
   *  the driver can see which way they're pointing (native parity). */

  rotation?: number;

  [key: string]: unknown;
}

export function Marker({ coordinate, title, description, onPress, webVariant, color, rotation }: MarkerProps) {
  const { map, L } = useContext(LeafletContext);
  const markerRef = useRef<any>(null);
  // Keep an unwrapped angle so crossing north (359° → 1°) turns two degrees
  // forward instead of spinning the arrow almost a full revolution backward.
  const renderedRotationRef = useRef(0);
  // Keep the latest onPress in a ref so the Leaflet click handler always calls
  // the current callback without re-creating the marker on every render.
  const onPressRef = useRef<typeof onPress>(onPress);
  onPressRef.current = onPress;
  const hasOnPress = !!onPress;
  // Latest coordinate in a ref so the CREATION effect below never re-runs on
  // position updates (#bulletproofing): recreating the Leaflet marker per GPS
  // fix destroys the DOM element, which breaks the car puck's CSS glide —
  // position changes go through setLatLng in the update effect instead.
  const coordRef = useRef(coordinate);
  coordRef.current = coordinate;

  useEffect(() => {
    if (!map || !L || !coordRef.current) return;
    const coordinate = coordRef.current;

    let m: any;
    if (webVariant === 'parking') {
      // Blue "P" pin matching native styles.parkingPin (map.tsx).
      const icon = (L as any).divIcon({
        className: '',
        html:
          '<div style="width:28px;height:28px;border-radius:14px;background:#2563eb;' +
          'border:2px solid #fff;display:flex;align-items:center;justify-content:center;' +
          'box-shadow:0 1px 4px rgba(0,0,0,0.4);">' +
          '<span style="color:#fff;font-weight:800;font-size:15px;font-family:sans-serif;line-height:1;">P</span>' +
          '</div>',
        iconSize: [28, 28],
        iconAnchor: [14, 14],
      });
      m = (L as any)
        .marker([coordinate.latitude, coordinate.longitude], { icon })
        .addTo(map);
    } else if (webVariant === 'destination') {
      // A destination must not look like a reported hazard. Keep the pointed
      // pin and checkered flag visually distinct from the default red dot.
      const destinationColor =
        color && /^#[0-9a-f]{3,8}$/i.test(color) ? color : '#e11d48';
      const icon = (L as any).divIcon({
        className: '',
        html:
          '<svg width="36" height="44" viewBox="0 0 36 44" aria-label="Destination" ' +
          'style="filter:drop-shadow(0 2px 3px rgba(0,0,0,0.35))">' +
          `<path fill="${destinationColor}" stroke="#fff" stroke-width="2" ` +
          'd="M18 1C8.6 1 1 8.6 1 18c0 12.8 17 25 17 25s17-12.2 17-25C35 8.6 27.4 1 18 1z"/>' +
          '<path d="M11 8v20" stroke="#fff" stroke-width="2.5" stroke-linecap="round"/>' +
          '<path fill="#fff" d="M12 9h13v10H12z"/>' +
          `<path fill="${destinationColor}" d="M12 9h4.34v3.33H12zm8.67 0H25v3.33h-4.33z` +
          'm-4.34 3.33h4.34v3.34h-4.34zM12 15.67h4.34V19H12zm8.67 0H25V19h-4.33z"/>' +
          '</svg>',
        iconSize: [36, 44],
        // The path's bottom-center point is the destination coordinate.
        iconAnchor: [18, 43],
      });
      m = (L as any)
        .marker([coordinate.latitude, coordinate.longitude], { icon })
        .addTo(map);
    } else if (webVariant === 'car') {
      // Sharp navigation arrow — no circular halo so the direction reads
      // instantly. White stroke makes it legible on any basemap colour.
      // data-car-heading is the element the heading-rotation effect targets.
      const icon = (L as any).divIcon({
        className: '',
        html:
          '<div data-car-heading="1" style="width:44px;height:44px;' +
          'transform:rotate(0deg);transition:transform 0.9s linear;' +
          'filter:drop-shadow(0 2px 4px rgba(0,0,0,0.45));' +
          'display:flex;align-items:center;justify-content:center;">' +
          '<svg width="44" height="44" viewBox="-22 -22 44 44" xmlns="http://www.w3.org/2000/svg">' +
          '<path d="M0,-16 L14,13 L0,5 L-14,13 Z" fill="#1A73E8" stroke="#ffffff" stroke-width="2.5" stroke-linejoin="round"/>' +
          '</svg></div>',
        iconSize: [44, 44],
        iconAnchor: [22, 22],
      });
      m = (L as any)
        .marker([coordinate.latitude, coordinate.longitude], { icon })
        .addTo(map);
    } else {
      // Simple circle marker that works without custom icon images
      m = (L as any)
        .circleMarker([coordinate.latitude, coordinate.longitude], {
          radius: 8,
          fillColor: color ?? '#ef4444',
          color: '#fff',
          weight: 2,
          fillOpacity: 0.9,
        })
        .addTo(map);
    }

    // Escape user-provided text — tooltip/popup content is interpreted as
    // HTML by Leaflet, and titles/descriptions can contain untrusted input
    // (e.g. driver-submitted camera report notes).
    const esc = (s: string) =>
      s.replace(/[&<>"']/g, (ch) =>
        ch === '&' ? '&amp;' : ch === '<' ? '&lt;' : ch === '>' ? '&gt;' : ch === '"' ? '&quot;' : '&#39;',
      );
    if (title) m.bindTooltip(esc(title), { permanent: false });
    // Match native behavior: title + description shown as a popup on click
    // when there's no custom press handler.
    if (!hasOnPress && (title || description)) {
      m.bindPopup(
        [title, description]
          .filter((s): s is string => Boolean(s))
          .map(esc)
          .join('<br/>'),
      );
    }
    m.on('click', (e: any) => {
      // Marker taps must never bubble to the map click — a bubbled click
      // would dismiss the pre-start route preview behind the marker.
      (L as any).DomEvent.stopPropagation(e);
      onPressRef.current?.();
    });
    markerRef.current = m;

    return () => {
      m.remove();
      markerRef.current = null;
    };
  // NOTE: coordinate is intentionally absent — position updates go through
  // setLatLng below so the car puck's DOM element (and its CSS glide) survives.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, L, title, description, hasOnPress, webVariant, color]);

  // Update position without re-creating
  useEffect(() => {
    if (!markerRef.current || !coordinate) return;
    // Animated puck (#bulletproofing): the car glides between per-second GPS
    // fixes via a CSS transition on Leaflet's positioning transform, instead
    // of teleporting. Scoped to the car icon only — other markers are static.
    if (webVariant === 'car') {
      const el: HTMLElement | undefined = markerRef.current.getElement?.();
      if (el && !el.style.transition) el.style.transition = 'transform 0.9s linear';
    }
    markerRef.current.setLatLng([coordinate.latitude, coordinate.longitude]);
  }, [coordinate?.latitude, coordinate?.longitude, webVariant]);

  // Rotate the car puck to match the driver's heading without re-creating
  // the marker (Leaflet divIcon markers have no native rotation).
  useEffect(() => {
    if (webVariant !== 'car' || rotation == null) return;
    const el: HTMLElement | undefined = markerRef.current?.getElement?.();
    const arrow = el?.querySelector?.('[data-car-heading]') as HTMLElement | null | undefined;
    if (!arrow) return;
    const normalized = ((rotation % 360) + 360) % 360;
    const previous = renderedRotationRef.current;
    const previousNormalized = ((previous % 360) + 360) % 360;
    const shortestDelta = ((normalized - previousNormalized + 540) % 360) - 180;
    const next = previous + shortestDelta;
    renderedRotationRef.current = next;
    arrow.style.transform = `rotate(${next}deg)`;
  }, [webVariant, rotation]);

  return null;
}

/** Web animated puck — same Marker; the glide comes from the CSS transition
 *  applied to the 'car' variant above. Kept as a named export so map.tsx can
 *  use one component on both platforms. */
export function AnimatedPuckMarker(props: MarkerProps) {
  return <Marker {...props} />;
}

// ── Polyline ────────────────────────────────────────────────────────────────────
interface PolylineProps {
  coordinates: Array<{ latitude: number; longitude: number }>;
  strokeColor?: string;
  strokeWidth?: number;
  strokeColors?: string[];
  onPress?: (e?: unknown) => void;
  [key: string]: unknown;
}

export function Polyline({ coordinates, strokeColor, strokeWidth, onPress }: PolylineProps) {
  const { map, L } = useContext(LeafletContext);
  // Latest handler in a ref so the Leaflet listener never goes stale.
  const onPressRef = useRef<PolylineProps['onPress']>(onPress);
  onPressRef.current = onPress;
  const hasOnPress = !!onPress;

  useEffect(() => {
    if (!map || !L || !coordinates?.length) return;

    const latlngs = coordinates.map((c) => [c.latitude, c.longitude]);
    const line = (L as any)
      .polyline(latlngs, {
        color: strokeColor ?? '#ef4444',
        weight: strokeWidth ?? 5,
        opacity: 0.85,
      })
      .addTo(map);

    // Tappable polyline (e.g. alternative-route select). Stop propagation so
    // the tap never bubbles to the map click and dismisses the route preview.
    if (hasOnPress) {
      line.on('click', (e: any) => {
        (L as any).DomEvent.stopPropagation(e);
        onPressRef.current?.(e);
      });
    }

    return () => line.remove();
  }, [map, L, coordinates, strokeColor, strokeWidth, hasOnPress]);

  return null;
}

// ── Styles ──────────────────────────────────────────────────────────────────────
const styles = StyleSheet.create({
  container: {
    flex: 1,
    overflow: 'hidden',
    position: 'relative',
  },
});
