const ALMATY_OFFSET_MS = 5 * 60 * 60 * 1000;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function toAlmatyDate(date: Date): Date {
  return new Date(date.getTime() + ALMATY_OFFSET_MS);
}

/**
 * Formats a Date object as YYYY-MM-DD in Kazakhstan time (Asia/Almaty / UTC+5).
 */
export function getLocalDateString(date: Date): string {
  const shifted = toAlmatyDate(date);
  return `${shifted.getUTCFullYear()}-${pad2(shifted.getUTCMonth() + 1)}-${pad2(shifted.getUTCDate())}`;
}

/**
 * Formats a Date object as HH:mm in Kazakhstan time (Asia/Almaty / UTC+5).
 */
export function getLocalTimeString(date: Date): string {
  const shifted = toAlmatyDate(date);
  return `${pad2(shifted.getUTCHours())}:${pad2(shifted.getUTCMinutes())}`;
}

/**
 * Utility function to get current date (YYYY-MM-DD) and current time (HH:mm)
 * in the local timezone (Asia/Almaty / UTC+5).
 */
export function getLocalNow(referenceDate: Date = new Date()): { dateStr: string; timeStr: string } {
  return {
    dateStr: getLocalDateString(referenceDate),
    timeStr: getLocalTimeString(referenceDate),
  };
}

/**
 * Normalizes DD.MM.YYYY, DD/MM/YYYY, or YYYY-MM-DD booking dates to YYYY-MM-DD.
 */
export function normalizeBookingDate(rawDate: string): string {
  const trimmed = (rawDate || '').trim();
  if (/^\d{2}\.\d{2}\.\d{4}$/.test(trimmed)) {
    const [d, m, y] = trimmed.split('.');
    return `${y}-${m}-${d}`;
  }
  if (/^\d{2}\/\d{2}\/\d{4}$/.test(trimmed)) {
    const [d, m, y] = trimmed.split('/');
    return `${y}-${m}-${d}`;
  }
  return trimmed;
}

/**
 * Parses YYYY-MM-DD and HH:mm in the local timezone (Asia/Almaty / UTC+5).
 */
export function parseDateInLocalTime(dateStr: string, timeStr: string): Date {
  const normalizedDate = normalizeBookingDate(dateStr);
  const cleanTime = (timeStr || '00:00').trim().slice(0, 5);
  return new Date(`${normalizedDate}T${cleanTime}:00+05:00`);
}

/**
 * Returns day of week (0 = Sunday .. 6 = Saturday) in Kazakhstan time (+05:00).
 * For YYYY-MM-DD strings, parses at noon (+05:00) to avoid midnight edge cases.
 */
export function getLocalDayOfWeek(dateOrDateStr: Date | string): number {
  if (typeof dateOrDateStr === 'string') {
    const normalized = normalizeBookingDate(dateOrDateStr);
    const parsed = new Date(`${normalized}T12:00:00+05:00`);
    return toAlmatyDate(parsed).getUTCDay();
  }
  return toAlmatyDate(dateOrDateStr).getUTCDay();
}

/**
 * Returns UTC Date boundaries corresponding to the start and end of a calendar day in Asia/Almaty (+05:00).
 * Matches both legacy `YYYY-MM-DDT00:00:00.000Z` rows (05:00+05:00) and native `+05:00` day timestamps.
 */
export function getLocalDayBounds(dateStr: string): { startOfDay: Date; endOfDay: Date } {
  const normalized = normalizeBookingDate(dateStr);
  return {
    startOfDay: new Date(`${normalized}T00:00:00.000+05:00`),
    endOfDay: new Date(`${normalized}T23:59:59.999+05:00`),
  };
}

/**
 * Converts HH:mm time string into minutes from 00:00.
 */
export function parseTimeToMinutes(timeStr: string): number {
  const [h, m] = (timeStr || '00:00').split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

/**
 * Determines if a given day of week (0=Sun..6=Sat) is a school day for the ground's school_days mode.
 */
export function isSchoolDayForMode(dayOfWeek: number, schoolDays?: string | null): boolean {
  const mode = (schoolDays || 'MON_FRI').trim().toUpperCase();
  if (mode === 'NONE' || mode === 'VACATION' || mode === 'КАНИКУЛЫ') {
    return false;
  }
  if (mode === 'ALL' || mode === '7-DAY' || mode === 'EVERYDAY') {
    return true;
  }
  if (mode === 'MON_SAT' || mode === '6-DAY' || mode === '6-ДНЕВКА') {
    return dayOfWeek >= 1 && dayOfWeek <= 6;
  }
  return dayOfWeek >= 1 && dayOfWeek <= 5;
}

/**
 * Checks whether a time slot on a ground conflicts with reserved school hours on that Kazakhstan date.
 */
export function checkSchoolHoursConflict(
  ground: {
    is_school_court?: boolean | null;
    name?: string | null;
    school_hours_start?: string | null;
    school_hours_end?: string | null;
    school_days?: string | null;
  },
  bookingDateStr: string,
  startTime: string,
  endTime: string
): boolean {
  const isSchoolCourt =
    ground.is_school_court !== false ||
    Boolean(ground.name && ground.name.toLowerCase().includes('школ'));

  if (!isSchoolCourt) {
    return false;
  }

  const dayOfWeek = getLocalDayOfWeek(bookingDateStr);
  if (!isSchoolDayForMode(dayOfWeek, ground.school_days)) {
    return false;
  }

  const schoolStart = ground.school_hours_start || '08:00';
  const schoolEnd = ground.school_hours_end || '17:00';

  const reqStartMin = parseTimeToMinutes(startTime);
  const rawEndMin = parseTimeToMinutes(endTime);
  const effectiveEndMin = rawEndMin <= reqStartMin ? 24 * 60 : rawEndMin;
  const schoolStartMin = parseTimeToMinutes(schoolStart);
  const schoolEndMin = parseTimeToMinutes(schoolEnd);

  return reqStartMin < schoolEndMin && effectiveEndMin > schoolStartMin;
}
