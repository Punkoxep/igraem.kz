import { CityName, Venue } from '../types';
import { getCityCoords } from '../i18n/helpers';
import { CITY_COORDS_BY_SLUG } from '../i18n/matchers';

export const CITIES_CONFIG: Record<string, { lat: number; lng: number; zoom: number }> = CITY_COORDS_BY_SLUG;

export function getCityConfig(cityOrSlug?: CityName | null): { lat: number; lng: number; zoom: number } {
  return getCityCoords(cityOrSlug);
}

// Active grounds are loaded dynamically from GET /api/v1/grounds
export const INITIAL_VENUES: Venue[] = [];
