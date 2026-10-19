/**
 * Branded dark Google map style — the "Shotgun Navigator night" basemap.
 * Android-only: `customMapStyle` requires the Google provider; iOS Apple Maps
 * ignores this JSON and gets the closest native look (dark mutedStandard).
 *
 * Design intent: Google-Maps-level street detail (POI icons, business names,
 * transit stations — the map must feel ALIVE at street level, like a real
 * navigator) on a dark base: near-black land, charcoal streets that brighten
 * with road class, warm ember glow on highways (echoes the #ff2d00 brand
 * without fighting the route line), teal-black water.
 *
 * DO NOT re-add `labels.icon: off` or `poi.business: off` — that empties the
 * map into a dead wireframe and the user explicitly rejected that look.
 */
import type { MapStyleElement } from 'react-native-maps';

export const DARK_MAP_STYLE: MapStyleElement[] = [
  { elementType: 'geometry', stylers: [{ color: '#0b0d10' }] },
  { elementType: 'labels.text.fill', stylers: [{ color: '#9aa1ab' }] },
  { elementType: 'labels.text.stroke', stylers: [{ color: '#0b0d10' }] },

  { featureType: 'administrative', elementType: 'geometry.stroke', stylers: [{ color: '#23262b' }] },
  { featureType: 'administrative.land_parcel', stylers: [{ visibility: 'off' }] },
  { featureType: 'administrative.locality', elementType: 'labels.text.fill', stylers: [{ color: '#c5cad3' }] },

  { featureType: 'landscape.man_made', elementType: 'geometry', stylers: [{ color: '#101317' }] },
  { featureType: 'landscape.natural', elementType: 'geometry', stylers: [{ color: '#0d1210' }] },

  // POIs: full Google street-level richness — icons keep their category
  // colors (food, shopping, gas…) with a slight dim so they sit into the
  // night theme instead of glowing like neon.
  { featureType: 'poi', elementType: 'geometry', stylers: [{ color: '#181d23' }] },
  { featureType: 'poi', elementType: 'labels.text.fill', stylers: [{ color: '#aab2bd' }] },
  { featureType: 'poi', elementType: 'labels.icon', stylers: [{ saturation: -15 }, { lightness: -5 }] },
  { featureType: 'poi.business', elementType: 'labels.text.fill', stylers: [{ color: '#b6bdc9' }] },
  { featureType: 'poi.park', elementType: 'geometry', stylers: [{ color: '#12210f' }] },
  { featureType: 'poi.park', elementType: 'labels.text.fill', stylers: [{ color: '#6b9e7d' }] },

  { featureType: 'road', elementType: 'geometry', stylers: [{ color: '#20242b' }] },
  { featureType: 'road', elementType: 'geometry.stroke', stylers: [{ color: '#12151a' }] },
  { featureType: 'road', elementType: 'labels.text.fill', stylers: [{ color: '#aeb4bf' }] },
  { featureType: 'road.arterial', elementType: 'geometry', stylers: [{ color: '#2a3039' }] },
  { featureType: 'road.highway', elementType: 'geometry', stylers: [{ color: '#3a2c22' }] },
  { featureType: 'road.highway', elementType: 'geometry.stroke', stylers: [{ color: '#57351f' }] },
  { featureType: 'road.highway', elementType: 'labels.text.fill', stylers: [{ color: '#d9a066' }] },
  { featureType: 'road.highway.controlled_access', elementType: 'geometry', stylers: [{ color: '#4a3325' }] },

  // Transit stations visible like Google shows them, gently dimmed.
  { featureType: 'transit', elementType: 'labels.icon', stylers: [{ saturation: -25 }, { lightness: -10 }] },
  { featureType: 'transit', elementType: 'labels.text.fill', stylers: [{ color: '#8f96a3' }] },
  { featureType: 'transit.line', elementType: 'geometry', stylers: [{ color: '#1d2229' }] },
  { featureType: 'transit.station', elementType: 'geometry', stylers: [{ color: '#181d23' }] },

  { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#0a1418' }] },
  { featureType: 'water', elementType: 'labels.text.fill', stylers: [{ color: '#4a7482' }] },
];
