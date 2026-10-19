import { useQuery } from '@tanstack/react-query';

export interface RouteCoordinates {
  lat: number;
  lon: number;
}

export interface RouteResult {
  code: string;
  routes: Array<{
    geometry: {
      coordinates: [number, number][]; // [lon, lat]
      type: 'LineString';
    };
    legs: Array<{
      distance: number;
      duration: number;
      steps: Array<{
        distance: number;
        duration: number;
        geometry: string;
        name: string;
        mode: string;
        maneuver: {
          bearing_after: number;
          bearing_before: number;
          location: [number, number]; // [lon, lat]
          type: string;
          modifier?: string;
        };
      }>;
    }>;
    distance: number;
    duration: number;
  }>;
}

export function useDirections(start: RouteCoordinates | null, end: RouteCoordinates | null) {
  return useQuery<RouteResult>({
    queryKey: ['directions', start?.lat, start?.lon, end?.lat, end?.lon],
    queryFn: async () => {
      if (!start || !end) throw new Error('Missing start or end coordinates');
      
      const res = await fetch(
        `https://router.project-osrm.org/route/v1/driving/${start.lon},${start.lat};${end.lon},${end.lat}?overview=full&geometries=geojson&steps=true&alternatives=true`
      );
      
      if (!res.ok) throw new Error('Failed to fetch route');
      const data = await res.json();
      
      if (data.code !== 'Ok') {
        throw new Error(data.message || 'No route found');
      }
      
      return data;
    },
    enabled: !!start && !!end,
    staleTime: 1000 * 60 * 5, // 5 min cache
    retry: false
  });
}
