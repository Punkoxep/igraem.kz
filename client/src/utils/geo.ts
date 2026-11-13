/**
 * @file geo.ts
 * @description Вспомогательные функции для расчета расстояний, обратного геокодирования (Nominatim) и форматирования адресов площадок.
 */

/**
 * Calculate distance in meters between two GPS coordinates using Haversine formula
 */
export function calculateDistanceMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const R = 6371000; // Radius of Earth in meters
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c);
}

export function formatDistance(meters: number): string {
  if (meters >= 1000) {
    return `${(meters / 1000).toFixed(1)} км от вас`;
  }
  return `${meters} м от вас`;
}

/**
 * Проверяет, является ли адрес пустой/шаблонной заглушкой ("Произвольная локация", "Своя локация" и т.п.)
 */
export function isGenericAddress(addr?: string | null): boolean {
  if (!addr) return true;
  const s = addr.trim().toLowerCase();
  return (
    s.length === 0 ||
    s.includes('произвольн') ||
    s.includes('своя локац') ||
    s === 'точка на карте' ||
    s.startsWith('координаты:')
  );
}

/**
 * Извлекает структурированный понятный адрес из ответа Nominatim:
 * Формат: "[Улица, номер дома] ([Название объекта])"
 * Например: "ул. Мичурина, 14 (Стадион Строитель)"
 */
export function formatGeocodedAddress(data: any, lat?: number, lng?: number): string {
  if (!data) {
    return lat !== undefined && lng !== undefined ? `Координаты: ${lat.toFixed(5)}, ${lng.toFixed(5)}` : '';
  }

  const a = data.address || {};
  const road = a.road || a.pedestrian || a.street || a.path || '';
  const house = a.house_number || '';
  const city = a.city || a.town || a.village || '';

  // Специфическое имя объекта (стадион, школа, лицей, спорткомплекс, парк)
  const rawPlace =
    data.name ||
    a.stadium ||
    a.sports_centre ||
    a.sports_center ||
    a.pitch ||
    a.school ||
    a.park ||
    a.leisure ||
    a.amenity ||
    a.building ||
    '';

  const genericStopWords = new Set([
    'yes',
    'no',
    'pitch',
    'building',
    'residential',
    'commercial',
    'house',
    'apartments',
    'sports_centre',
    'stadium',
    'school',
    'park',
    'playground',
  ]);

  const placeName =
    rawPlace && !genericStopWords.has(rawPlace.toLowerCase().trim()) ? rawPlace.trim() : null;

  let streetPart = '';
  if (road && house) {
    streetPart = `${road}, ${house}`;
  } else if (road) {
    streetPart = road;
  }

  if (streetPart && placeName && placeName !== streetPart) {
    return `${streetPart} (${placeName})`;
  } else if (streetPart) {
    return city && !streetPart.includes(city) ? `${streetPart}, ${city}` : streetPart;
  } else if (placeName) {
    return city ? `${placeName}, ${city}` : placeName;
  } else if (data.display_name) {
    return data.display_name.split(',').slice(0, 3).join(', ').trim();
  }

  return lat !== undefined && lng !== undefined ? `Координаты: ${lat.toFixed(5)}, ${lng.toFixed(5)}` : '';
}
