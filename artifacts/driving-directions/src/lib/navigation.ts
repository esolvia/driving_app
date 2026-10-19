export interface LocationPoint {
  lat: number;
  lon: number;
  name: string;
}

export interface RouteStep {
  instruction: string;
  distance: number;
  location: [number, number]; // [lat, lon]
}

export interface RouteData {
  geometry: any; // GeoJSON
  distance: number; // meters
  duration: number; // seconds
  steps: RouteStep[];
  bbox: [[number, number], [number, number]];
}

export const searchLocation = async (query: string): Promise<LocationPoint[]> => {
  if (!query) return [];
  try {
    const res = await fetch(`https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(query)}&format=json&limit=5&addressdetails=1`);
    if (!res.ok) throw new Error('Search failed');
    const data = await res.json();
    return data.map((item: any) => ({
      lat: parseFloat(item.lat),
      lon: parseFloat(item.lon),
      name: item.display_name
    }));
  } catch (error) {
    console.error(error);
    return [];
  }
};

export const getRoute = async (start: LocationPoint, end: LocationPoint): Promise<RouteData | null> => {
  try {
    // OSRM expects lon,lat
    const url = `https://router.project-osrm.org/route/v1/driving/${start.lon},${start.lat};${end.lon},${end.lat}?overview=full&geometries=geojson&steps=true&alternatives=true`;
    const res = await fetch(url);
    if (!res.ok) throw new Error('Routing failed');
    const data = await res.json();
    
    if (data.code !== 'Ok' || !data.routes || data.routes.length === 0) {
      return null;
    }

    const route = data.routes[0];
    const steps: RouteStep[] = route.legs[0].steps.map((step: any) => ({
      instruction: `${step.maneuver.type} ${step.maneuver.modifier ? step.maneuver.modifier : ''} ${step.name ? 'on ' + step.name : ''}`.trim(),
      distance: step.distance,
      location: [step.maneuver.location[1], step.maneuver.location[0]] // lon,lat to lat,lon
    }));

    // Bbox for map fitting
    const coords = route.geometry.coordinates; // [lon, lat][]
    let minLat = 90, maxLat = -90, minLon = 180, maxLon = -180;
    coords.forEach((c: number[]) => {
      if (c[1] < minLat) minLat = c[1];
      if (c[1] > maxLat) maxLat = c[1];
      if (c[0] < minLon) minLon = c[0];
      if (c[0] > maxLon) maxLon = c[0];
    });

    return {
      geometry: route.geometry,
      distance: route.distance,
      duration: route.duration,
      steps,
      bbox: [[minLat, minLon], [maxLat, maxLon]]
    };
  } catch (error) {
    console.error(error);
    return null;
  }
};

export const formatDistance = (meters: number): string => {
  const miles = meters * 0.000621371;
  if (miles < 0.1) return `${Math.round(miles * 5280)} ft`;
  return `${miles.toFixed(1)} mi`;
};

export const formatDuration = (seconds: number): string => {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
};
