import { useQuery } from '@tanstack/react-query';

export interface GeocodeResult {
  place_id: number;
  lat: string;
  lon: string;
  display_name: string;
  name: string;
  address?: Record<string, string>;
}

export function useGeocoding(query: string) {
  return useQuery<GeocodeResult[]>({
    queryKey: ['geocode', query],
    queryFn: async () => {
      if (!query || query.length < 3) return [];
      
      const res = await fetch(
        `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(
          query
        )}&format=json&limit=5&addressdetails=1`,
        {
          headers: {
            'Accept-Language': 'en-US,en;q=0.9',
            // Nominatim requests a unique user agent
            'User-Agent': 'DrivingDirectionsApp/1.0 (replit-agent)'
          }
        }
      );
      
      if (!res.ok) throw new Error('Failed to fetch geocoding data');
      return res.json();
    },
    enabled: query.length >= 3,
    staleTime: 1000 * 60 * 60, // 1 hour cache
  });
}

export function useReverseGeocoding(lat: number | null, lon: number | null) {
  return useQuery<GeocodeResult>({
    queryKey: ['reverse-geocode', lat, lon],
    queryFn: async () => {
      if (lat === null || lon === null) throw new Error('Missing coordinates');
      
      const res = await fetch(
        `https://nominatim.openstreetmap.org/reverse?lat=${lat}&lon=${lon}&format=json&addressdetails=1`,
        {
          headers: {
            'Accept-Language': 'en-US,en;q=0.9',
            'User-Agent': 'DrivingDirectionsApp/1.0 (replit-agent)'
          }
        }
      );
      
      if (!res.ok) throw new Error('Failed to fetch reverse geocoding data');
      return res.json();
    },
    enabled: lat !== null && lon !== null,
    staleTime: 1000 * 60 * 60,
  });
}
