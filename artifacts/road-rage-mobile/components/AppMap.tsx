/**
 * Native map implementation — react-native-maps (Google on Android, Apple on
 * iOS). Metro picks AppMap.web.tsx on web, where react-native-maps cannot be
 * bundled.
 *
 * History: this was briefly a @rnmapbox/maps adapter (3D Standard style), but
 * the driver preferred Google's business-dense basemap, so it was reverted.
 * The `mapDisplayType` prop from that era is accepted and ignored here —
 * map.tsx still passes it, and the Google/Apple styling is driven by the
 * sibling props (mapType / customMapStyle) map.tsx already provides.
 */
import React, { forwardRef, useEffect, useRef } from 'react';
import MapView, {
  Marker as RNMarker,
  MarkerAnimated as RNMarkerAnimated,
  AnimatedRegion,
  Polyline,
  type MapViewProps,
  type MapMarkerProps,
} from 'react-native-maps';

export type MapDisplayType = 'explore' | 'driving' | 'satellite';

type AppMapProps = MapViewProps & {
  /** Accepted for API compatibility with the retired Mapbox adapter; unused. */
  mapDisplayType?: MapDisplayType;
  children?: React.ReactNode;
};

const AppMap = forwardRef<MapView, AppMapProps>(function AppMap(
  { mapDisplayType: _mapDisplayType, children, ...props },
  ref,
) {
  return (
    <MapView ref={ref} {...props}>
      {children}
    </MapView>
  );
});

export default AppMap;
export type AppMapRef = MapView;

/** Native Marker wrapper that accepts (and ignores) web-only props like
 *  `webVariant` and `color`, which AppMap.web.tsx uses to style pins.
 *  On native the pin appearance comes from `pinColor` / child views instead. */
export function Marker({
  webVariant: _webVariant,
  color: _color,
  ...props
}: MapMarkerProps & { webVariant?: 'parking' | 'car' | 'destination'; color?: string }) {
  return <RNMarker {...props} />;
}

/** Animated position puck (#bulletproofing): glides between GPS fixes
 *  (~1 s apart) instead of jumping. AnimatedRegion drives the coordinate;
 *  everything else behaves like a normal Marker. Native only — the web
 *  implementation animates via a CSS transition on the Leaflet icon. */
export function AnimatedPuckMarker({
  coordinate,
  webVariant: _webVariant,
  color: _color,
  children,
  ...props
}: Omit<MapMarkerProps, 'coordinate'> & {
  coordinate: { latitude: number; longitude: number };
  webVariant?: 'parking' | 'car' | 'destination';
  color?: string;
  children?: React.ReactNode;
}) {
  const regionRef = useRef<AnimatedRegion | null>(null);
  if (regionRef.current === null) {
    regionRef.current = new AnimatedRegion({
      latitude: coordinate.latitude,
      longitude: coordinate.longitude,
      latitudeDelta: 0,
      longitudeDelta: 0,
    });
  }
  useEffect(() => {
    const anim = regionRef.current!.timing({
      latitude: coordinate.latitude,
      longitude: coordinate.longitude,
      // GPS fixes land ~1/s while driving; slightly under so the puck never
      // falls a full fix behind.
      duration: 900,
      useNativeDriver: false,
    } as Parameters<AnimatedRegion['timing']>[0]);
    anim.start();
    return () => anim.stop();
  }, [coordinate.latitude, coordinate.longitude]);
  return (
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    <RNMarkerAnimated coordinate={regionRef.current as any} {...props}>
      {children}
    </RNMarkerAnimated>
  );
}

export { Polyline };
// Tile overlays for the Map details layers (Public transit / Bicycling).
export { UrlTile } from 'react-native-maps';
