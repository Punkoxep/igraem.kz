import { Language } from './types';
import { getActiveLanguage } from './helpers';

export const MONTHS_SHORT: Record<Language, readonly string[]> = {
  ru: ['янв.', 'фев.', 'мар.', 'апр.', 'май', 'июн.', 'июл.', 'авг.', 'сен.', 'окт.', 'ноя.', 'дек.'],
  kk: ['қаң.', 'ақп.', 'нау.', 'сәу.', 'мам.', 'мау.', 'шіл.', 'там.', 'қыр.', 'қаз.', 'қар.', 'жел.'],
  en: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
};

export const MONTHS_FULL: Record<Language, readonly string[]> = {
  ru: ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'],
  kk: ['қаңтар', 'ақпан', 'наурыз', 'сәуір', 'мамыр', 'маусым', 'шілде', 'тамыз', 'қыркүйек', 'қазан', 'қараша', 'желтоқсан'],
  en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
};

export const MONTHS_GENITIVE: Record<Language, readonly string[]> = {
  ru: ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'],
  kk: ['қаңтар', 'ақпан', 'наурыз', 'сәуір', 'мамыр', 'маусым', 'шілде', 'тамыз', 'қыркүйек', 'қазан', 'қараша', 'желтоқсан'],
  en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
};

// Sunday = 0 .. Saturday = 6 (matching Date.prototype.getDay())
export const WEEKDAYS_SHORT_SUN_FIRST: Record<Language, readonly string[]> = {
  ru: ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'],
  kk: ['Жк', 'Дс', 'Сс', 'Ср', 'Бс', 'Жм', 'Сб'],
  en: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
};

export const WEEKDAYS_SHORT_MON_FIRST: Record<Language, readonly string[]> = {
  ru: ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'],
  kk: ['Дс', 'Сс', 'Ср', 'Бс', 'Жм', 'Сб', 'Жк'],
  en: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
};

export const YEAR_SUFFIX: Record<Language, string> = {
  ru: ' г.',
  kk: ' ж.',
  en: '',
};

/**
 * Safely parses YYYY-MM-DD (in local time without UTC shift), DD.MM.YYYY, ISO strings, or Date objects.
 */
export function parseDateValue(input?: string | Date | null): Date | null {
  if (!input) return null;
  if (input instanceof Date) {
    return isNaN(input.getTime()) ? null : input;
  }
  const raw = String(input).trim();
  if (!raw) return null;

  const isoDateMatch = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (isoDateMatch) {
    const [, y, m, d] = isoDateMatch;
    const parsed = new Date(Number(y), Number(m) - 1, Number(d));
    return isNaN(parsed.getTime()) ? null : parsed;
  }

  const dotDateMatch = raw.match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
  if (dotDateMatch) {
    const [, d, m, y] = dotDateMatch;
    const parsed = new Date(Number(y), Number(m) - 1, Number(d));
    return isNaN(parsed.getTime()) ? null : parsed;
  }

  const parsed = new Date(raw);
  return isNaN(parsed.getTime()) ? null : parsed;
}

export function formatShortDate(
  input?: string | Date | null,
  lang: Language = getActiveLanguage()
): string {
  const d = parseDateValue(input);
  if (!d) return '';
  const day = d.getDate();
  const month = MONTHS_SHORT[lang][d.getMonth()];
  const year = d.getFullYear();
  return `${day} ${month} ${year}${YEAR_SUFFIX[lang]}`;
}

export function formatFullDate(
  input?: string | Date | null,
  lang: Language = getActiveLanguage()
): string {
  const d = parseDateValue(input);
  if (!d) return '';
  const day = d.getDate();
  const month = MONTHS_GENITIVE[lang][d.getMonth()];
  const year = d.getFullYear();
  return `${day} ${month} ${year}${YEAR_SUFFIX[lang]}`;
}

export function formatWeekdayShort(
  input?: string | Date | null,
  lang: Language = getActiveLanguage()
): string {
  const d = parseDateValue(input);
  if (!d) return '';
  return WEEKDAYS_SHORT_SUN_FIRST[lang][d.getDay()];
}

export function formatFullDateWithWeekday(
  input?: string | Date | null,
  lang: Language = getActiveLanguage()
): string {
  const d = parseDateValue(input);
  if (!d) return '';
  const wd = formatWeekdayShort(d, lang);
  const full = formatFullDate(d, lang);
  return `${wd}, ${full}`;
}

export function formatDayMonth(
  input?: string | Date | null,
  lang: Language = getActiveLanguage(),
  short: boolean = false
): string {
  const d = parseDateValue(input);
  if (!d) return '';
  const day = d.getDate();
  const month = short
    ? MONTHS_SHORT[lang][d.getMonth()]
    : MONTHS_GENITIVE[lang][d.getMonth()];
  return `${day} ${month}`;
}

export function formatTimeHHMM(
  input?: string | Date | null,
  includeSeconds: boolean = false
): string {
  const d = parseDateValue(input);
  if (!d) return '';
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  if (!includeSeconds) return `${hh}:${mm}`;
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

export function formatDateTime(
  input?: string | Date | null,
  lang: Language = getActiveLanguage(),
  includeSeconds: boolean = false
): string {
  const datePart = formatShortDate(input, lang);
  const timePart = formatTimeHHMM(input, includeSeconds);
  if (!datePart) return timePart;
  if (!timePart) return datePart;
  return `${datePart}, ${timePart}`;
}
