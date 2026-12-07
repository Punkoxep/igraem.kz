/**
 * Calculates great-circle distance in meters between two WGS84 coordinates.
 */
export function calculateDistanceMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371e3;
  const phi1 = (lat1 * Math.PI) / 180;
  const phi2 = (lat2 * Math.PI) / 180;
  const deltaPhi = ((lat2 - lat1) * Math.PI) / 180;
  const deltaLambda = ((lon2 - lon1) * Math.PI) / 180;

  const a =
    Math.sin(deltaPhi / 2) * Math.sin(deltaPhi / 2) +
    Math.cos(phi1) * Math.cos(phi2) * Math.sin(deltaLambda / 2) * Math.sin(deltaLambda / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

  return R * c;
}

/**
 * Extracts numeric latitude/longitude coordinates from an arbitrary request body.
 */
export function extractCoords(body: any): { lat: number; lon: number } | null {
  if (!body || typeof body !== 'object') return null;

  const rawLat = body.latitude ?? body.userLatitude ?? body.user_latitude ?? body.lat;
  const rawLon = body.longitude ?? body.userLongitude ?? body.user_longitude ?? body.lng;

  if (
    rawLat === undefined ||
    rawLat === null ||
    rawLat === '' ||
    isNaN(Number(rawLat)) ||
    rawLon === undefined ||
    rawLon === null ||
    rawLon === '' ||
    isNaN(Number(rawLon))
  ) {
    return null;
  }

  return { lat: Number(rawLat), lon: Number(rawLon) };
}
