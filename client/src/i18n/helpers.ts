import { Language, translations } from './translations';
import {
  CITY_COORDS_BY_SLUG,
  CITY_SLUG_ALIASES,
  CITY_TRANSLATIONS,
  ERROR_PATTERN_TRANSLATIONS,
  TODAY_LABELS,
  TOMORROW_LABELS,
  TRANSIENT_ERROR_PATTERNS,
} from './matchers';

export function getActiveLanguage(): Language {
  if (typeof window !== 'undefined') {
    const saved = localStorage.getItem('language');
    if (saved === 'ru' || saved === 'kk' || saved === 'en') {
      return saved;
    }
  }
  return 'ru';
}

export function getIntlLocale(lang: Language): 'ru-RU' | 'kk-KZ' | 'en-US' {
  if (lang === 'kk') return 'kk-KZ';
  if (lang === 'en') return 'en-US';
  return 'ru-RU';
}

export function formatTemplate(
  template: string,
  vars: Record<string, string | number>
): string {
  return Object.entries(vars).reduce(
    (acc, [key, value]) => acc.replace(new RegExp(`\\{${key}\\}`, 'g'), String(value)),
    template
  );
}

export function normalizeCitySlug(cityOrSlug?: string | { slug?: string; name?: string } | null): string {
  if (!cityOrSlug) return 'temirtau';
  const raw = typeof cityOrSlug === 'string' ? cityOrSlug : cityOrSlug.slug || cityOrSlug.name || '';
  const norm = raw.trim().toLowerCase();
  return CITY_SLUG_ALIASES[norm] || norm || 'temirtau';
}

export function getCityCoords(cityOrSlug?: string | { slug?: string; name?: string } | null) {
  const slug = normalizeCitySlug(cityOrSlug);
  return CITY_COORDS_BY_SLUG[slug] || CITY_COORDS_BY_SLUG.temirtau;
}

export function localizeCityName(
  city: string | { slug?: string; name: string } | null | undefined,
  lang: Language
): string {
  if (!city) return '';
  const rawName = typeof city === 'string' ? city : city.name;
  const slug = normalizeCitySlug(city);
  const mapped = CITY_TRANSLATIONS[slug];
  if (mapped) {
    return mapped[lang] || rawName;
  }
  return rawName;
}

export function normalizeCitySearchQuery(query: string): string {
  return query.trim().toLowerCase().replace(/ё/g, 'е');
}

export function getCitySearchHaystack(city: { slug?: string; name: string }): string {
  const slug = normalizeCitySlug(city);
  const mapped = CITY_TRANSLATIONS[slug];
  const parts = [city.name, city.slug || '', mapped?.ru || '', mapped?.kk || '', mapped?.en || ''];
  return normalizeCitySearchQuery(parts.join(' '));
}

export function localizeSportName(
  sport?: string | null,
  lang: Language = getActiveLanguage(),
  customSportName?: string | null
): string {
  if (customSportName && customSportName.trim()) {
    return customSportName.trim();
  }
  const t = translations[lang] || translations.ru;
  const key = (sport || 'football').toLowerCase();
  if (key === 'all') return t.allSports;
  if (key === 'football') return t.football;
  if (key === 'basketball') return t.basketball;
  if (key === 'volleyball') return t.volleyball;
  if (key === 'hockey') return t.hockey;
  if (key === 'table_tennis') return t.tableTennis;
  if (key === 'tennis') return t.extraSports.tennis;
  if (key === 'workout') return t.extraSports.workout;
  if (key === 'dota2') return t.extraSports.dota2;
  if (key === 'cs') return t.extraSports.cs;
  if (key === 'other') return t.otherSport;
  return sport || t.football;
}

export function isTodayLabel(label?: string | null): boolean {
  if (!label) return true;
  return TODAY_LABELS.has(label.trim().toLowerCase());
}

export function isTomorrowLabel(label?: string | null): boolean {
  if (!label) return false;
  return TOMORROW_LABELS.has(label.trim().toLowerCase());
}

export function localizeDateBadgeLabel(label: string | undefined, lang: Language): string {
  const t = translations[lang] || translations.ru;
  if (!label || isTodayLabel(label)) return t.today;
  if (isTomorrowLabel(label)) return t.tomorrow;
  return label;
}

export function formatGroundsCount(count: number, lang: Language): string {
  const t = translations[lang] || translations.ru;
  if (lang === 'kk') return `${count} ${t.groundsCountOne}`;
  if (lang === 'en') {
    return `${count} ${count === 1 ? t.groundsCountOne : t.groundsCountMany}`;
  }
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return `${count} ${t.groundsCountOne}`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${count} ${t.groundsCountFew}`;
  return `${count} ${t.groundsCountMany}`;
}

export type ApiErrorInput =
  | string
  | { message?: string; code?: string; error?: string; status?: number }
  | undefined
  | null;

export function getTransientErrorTranslation(
  input: ApiErrorInput,
  lang: Language
): string | null {
  const ut = (translations[lang] || translations.ru).utils;
  const code = typeof input === 'object' && input ? input.code || input.error : undefined;
  const status = typeof input === 'object' && input ? input.status : undefined;
  const rawMessage = typeof input === 'string' ? input : input?.message || '';

  if (code === 'NETWORK_OFFLINE' || TRANSIENT_ERROR_PATTERNS.NETWORK_OFFLINE.test(rawMessage)) {
    return ut.networkOffline;
  }
  if (code === 'REQUEST_TIMEOUT' || TRANSIENT_ERROR_PATTERNS.REQUEST_TIMEOUT.test(rawMessage)) {
    return ut.requestTimeout;
  }
  if (
    code === 'SERVICE_UNAVAILABLE' ||
    status === 502 ||
    status === 503 ||
    status === 504 ||
    (typeof status === 'number' && status >= 520 && status <= 530) ||
    TRANSIENT_ERROR_PATTERNS.SERVICE_UNAVAILABLE.test(rawMessage)
  ) {
    return ut.serviceUnavailable;
  }
  if (code === 'SERVER_ERROR' || TRANSIENT_ERROR_PATTERNS.SERVER_ERROR.test(rawMessage)) {
    return ut.serverErrorGeneric;
  }
  return null;
}

export function localizeApiError(
  rawInput: ApiErrorInput,
  lang: Language,
  fallbackText?: string
): string {
  const transientMsg = getTransientErrorTranslation(rawInput, lang);
  if (transientMsg) return transientMsg;

  const rawMessage = typeof rawInput === 'string' ? rawInput : rawInput?.message || '';
  if (!rawMessage || !rawMessage.trim()) {
    return fallbackText || '';
  }
  if (lang === 'ru') return rawMessage;
  for (const item of ERROR_PATTERN_TRANSLATIONS) {
    if (item.pattern.test(rawMessage)) {
      return lang === 'kk' ? item.kk : item.en;
    }
  }
  if (lang === 'en' && /[А-Яа-яЁё]/.test(rawMessage) && fallbackText) {
    return fallbackText;
  }
  return rawMessage;
}

export const translateApiError = localizeApiError;
