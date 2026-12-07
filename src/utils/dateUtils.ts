/**
 * Utility function to get current date (YYYY-MM-DD) and current time (HH:mm)
 * in the local timezone (Asia/Almaty / UTC+5).
 */
export function getLocalNow(): { dateStr: string; timeStr: string } {
  const timeZone = process.env.TZ || 'Asia/Almaty';
  const now = new Date();

  // YYYY-MM-DD format
  const dateStr = now.toLocaleDateString('sv-SE', { timeZone });

  // HH:mm 24-hour format
  const timeStr = now.toLocaleTimeString('ru-RU', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).slice(0, 5);

  return { dateStr, timeStr };
}

/**
 * Formats a Date object as YYYY-MM-DD in the local timezone (Asia/Almaty / UTC+5).
 */
export function getLocalDateString(date: Date): string {
  const timeZone = process.env.TZ || 'Asia/Almaty';
  return date.toLocaleDateString('sv-SE', { timeZone });
}

/**
 * Normalizes DD.MM.YYYY or YYYY-MM-DD booking dates to YYYY-MM-DD.
 */
export function normalizeBookingDate(rawDate: string): string {
  const trimmed = (rawDate || '').trim();
  if (/^\d{2}\.\d{2}\.\d{4}$/.test(trimmed)) {
    const [d, m, y] = trimmed.split('.');
    return `${y}-${m}-${d}`;
  }
  return trimmed;
}

/**
 * Parses YYYY-MM-DD and HH:mm in the local timezone (Asia/Almaty / UTC+5).
 */
export function parseDateInLocalTime(dateStr: string, timeStr: string): Date {
  return new Date(`${normalizeBookingDate(dateStr)}T${timeStr}:00+05:00`);
}
