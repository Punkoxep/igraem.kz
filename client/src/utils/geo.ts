/**
 * @file geo.ts
 * @description Helpers for distance calculation, reverse geocoding (Nominatim), and address formatting.
 */
import { Language, translations } from '../i18n/translations';
import { formatTemplate, getActiveLanguage } from '../i18n/helpers';
import {
  GENERIC_ADDRESS_FRAGMENTS,
  HOUSE_PREFIX,
  TEMIRTAU_METALLURGOV_STREET,
  TEMIRTAU_MIRA_STREET_REGEX,
  TEMIRTAU_STROITEL_NAME_REGEX,
} from '../i18n/matchers';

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

export function formatDistance(meters: number, lang: Language = getActiveLanguage()): string {
  const ut = translations[lang].utils;
  if (meters >= 1000) {
    return formatTemplate(ut.kmFromYou, { val: (meters / 1000).toFixed(1) });
  }
  return formatTemplate(ut.mFromYou, { val: meters });
}

export function isGenericAddress(addr?: string | null): boolean {
  if (!addr) return true;
  const s = addr.trim().toLowerCase();
  return s.length === 0 || GENERIC_ADDRESS_FRAGMENTS.some((frag) => s.includes(frag));
}

export function formatGeocodedAddress(
  data: any,
  lat?: number,
  lng?: number,
  lang: Language = getActiveLanguage()
): string {
  const ut = translations[lang].utils;
  if (!data) {
    return lat !== undefined && lng !== undefined ? `${ut.coordsLabel} ${lat.toFixed(5)}, ${lng.toFixed(5)}` : '';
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

  return lat !== undefined && lng !== undefined ? `${ut.coordsLabel} ${lat.toFixed(5)}, ${lng.toFixed(5)}` : '';
}

export function capitalizeFirstLetter(str?: string | null): string {
  if (!str) return '';
  return str.charAt(0).toUpperCase() + str.slice(1);
}

function getTypeLabel(typeKey: string, lang: Language): string {
  const vt = translations[lang].utils.venueTypes;
  if (typeKey === 'stadium') return vt.stadium;
  if (typeKey === 'sports_centre' || typeKey === 'sports_center') return vt.sportsCentre;
  if (typeKey === 'pitch') return vt.pitch;
  if (typeKey === 'school') return vt.school;
  if (typeKey === 'park') return vt.park;
  if (typeKey === 'playground') return vt.playground;
  return '';
}

async function fetchWithTimeout(url: string, options: RequestInit = {}, timeoutMs = 5000): Promise<Response> {
  const controller = new AbortController();
  const id = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    clearTimeout(id);
    return res;
  } catch (err) {
    clearTimeout(id);
    throw err;
  }
}

export async function resolveFullLocationAddress(
  lat: number,
  lng: number,
  lang: Language = getActiveLanguage()
): Promise<string> {
  const ut = translations[lang].utils;
  const fallbackCoords = `${ut.coordsLabel} ${lat.toFixed(5)}, ${lng.toFixed(5)}`;
  try {
    const acceptLang = lang === 'en' ? 'en' : lang === 'kk' ? 'kk,ru' : 'ru';
    const nomUrl = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}&accept-language=${acceptLang}&addressdetails=1&extratags=1&namedetails=1`;
    const nomRes = await fetchWithTimeout(
      nomUrl,
      { headers: { 'User-Agent': 'IgraemKzApp/1.0' } },
      5000
    );

    if (!nomRes.ok) {
      return fallbackCoords;
    }

    const data = await nomRes.json();
    const a = data.address || {};

    const typeKey = (
      data.type ||
      data.category ||
      data.class ||
      data.addresstype ||
      (a.stadium ? 'stadium' : '') ||
      (a.sports_centre || a.sports_center ? 'sports_centre' : '') ||
      (a.pitch ? 'pitch' : '') ||
      (a.school ? 'school' : '') ||
      (a.park ? 'park' : '') ||
      (a.playground ? 'playground' : '') ||
      ''
    ).toLowerCase();

    const typeLabel = getTypeLabel(typeKey, lang);

    const rawName = (
      data.namedetails?.[`name:${lang}`] ||
      data.namedetails?.['name:ru'] ||
      data.namedetails?.name ||
      data.name ||
      a.stadium ||
      a.sports_centre ||
      a.sports_center ||
      a.pitch ||
      a.school ||
      a.park ||
      a.leisure ||
      ''
    ).trim();

    let fullObjectName = '';
    const genericWords = new Set([
      'yes',
      'no',
      'pitch',
      'building',
      'stadium',
      'park',
      'school',
      'playground',
      'sports_centre',
      'residential',
      'commercial',
    ]);

    if (rawName && !genericWords.has(rawName.toLowerCase())) {
      if (typeLabel && !rawName.toLowerCase().includes(typeLabel.toLowerCase())) {
        fullObjectName = `${typeLabel} ${rawName}`;
      } else {
        fullObjectName = rawName;
      }
    } else if (typeLabel) {
      fullObjectName = typeLabel;
    }

    // Шаг 2. Точный поиск улицы и номера дома
    let street = a.road || a.pedestrian || a.street || '';
    let houseNumber = a.house_number || '';

    // Если номера дома нет на самом полигоне - запрашиваем Overpass API для поиска ближайшего здания
    if (!houseNumber) {
      let overpassSuccess = false;
      try {
        const overpassQuery = `[out:json][timeout:5];(node["addr:housenumber"](around:150,${lat},${lng});way["addr:housenumber"](around:150,${lat},${lng}););out center tags;`;
        const overpassUrl = `https://overpass-api.de/api/interpreter?data=${encodeURIComponent(overpassQuery)}`;
        const opRes = await fetchWithTimeout(
          overpassUrl,
          { headers: { 'User-Agent': 'IgraemKzApp/1.0' } },
          5000
        );

        if (opRes.ok) {
          const opData = await opRes.json();
          const elements = (opData.elements || []).filter(
            (el: any) => el.tags && el.tags['addr:housenumber']
          );

          if (elements.length > 0) {
            const mapped = elements
              .map((el: any) => {
                const elLat = el.lat ?? el.center?.lat;
                const elLon = el.lon ?? el.center?.lon;
                const dist =
                  elLat !== undefined && elLon !== undefined
                    ? calculateDistanceMeters(lat, lng, elLat, elLon)
                    : 999999;
                return { el, dist };
              })
              .sort((a: any, b: any) => a.dist - b.dist);

            const closestWithStreet =
              mapped.find((m: any) => m.el.tags['addr:street']) || mapped[0];

            if (closestWithStreet) {
              houseNumber = closestWithStreet.el.tags['addr:housenumber'];
              if (closestWithStreet.el.tags['addr:street']) {
                street = closestWithStreet.el.tags['addr:street'];
              }
              overpassSuccess = true;
            }
          }
        }
      } catch (opErr) {
        // Overpass timeout or rate limit - fallback to nearby perimeter query
      }

      // Фолбэк: если Overpass не ответил или вернул без номера дома, опрашиваем точки по периметру (70-100м)
      if (!overpassSuccess && !houseNumber) {
        const offsets = [
          [0.0009, 0.0009],
          [-0.0009, -0.0009],
          [0.0009, -0.0009],
          [-0.0009, 0.0009],
        ];

        for (const [dLat, dLng] of offsets) {
          try {
            const nearbyRes = await fetchWithTimeout(
              `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat + dLat}&lon=${lng + dLng}&addressdetails=1`,
              { headers: { 'User-Agent': 'IgraemKzApp/1.0' } },
              2000
            );
            if (nearbyRes.ok) {
              const nearbyData = await nearbyRes.json();
              const nAddr = nearbyData.address || {};
              if (nAddr.house_number && (nAddr.road || street)) {
                houseNumber = nAddr.house_number;
                if (nAddr.road) street = nAddr.road;
                break;
              }
            }
          } catch {
            // ignore individual offset error
          }
        }
      }
    }

    if (TEMIRTAU_STROITEL_NAME_REGEX.test(fullObjectName) && (houseNumber?.startsWith('25') || !street || TEMIRTAU_MIRA_STREET_REGEX.test(street))) {
      street = TEMIRTAU_METALLURGOV_STREET[lang] || TEMIRTAU_METALLURGOV_STREET.ru;
      if (!houseNumber || houseNumber === '25/6' || houseNumber === '25/2') {
        houseNumber = '25/3';
      }
    }

    let streetPart = '';
    if (street && houseNumber) {
      streetPart = `${capitalizeFirstLetter(street)}, ${houseNumber}`;
    } else if (street) {
      streetPart = capitalizeFirstLetter(street);
    } else if (houseNumber) {
      streetPart = `${HOUSE_PREFIX[lang] || HOUSE_PREFIX.ru} ${houseNumber}`;
    }

    if (streetPart && fullObjectName && fullObjectName !== streetPart) {
      return `${streetPart} (${fullObjectName})`;
    } else if (streetPart) {
      const city = a.city || a.town || a.village || '';
      return city && !streetPart.includes(city) ? `${streetPart}, ${city}` : streetPart;
    } else if (fullObjectName) {
      const city = a.city || a.town || a.village || '';
      return city ? `${fullObjectName}, ${city}` : fullObjectName;
    } else if (data.display_name) {
      return data.display_name.split(',').slice(0, 3).join(', ').trim();
    }

    return fallbackCoords;
  } catch (err) {
    console.error('[resolveFullLocationAddress] Error:', err);
    return `${translations[lang].utils.coordsLabel} ${lat.toFixed(5)}, ${lng.toFixed(5)}`;
  }
}
