/**
 * Returns date in YYYY-MM-DD in Kazakhstan timezone (UTC+5, Asia/Almaty)
 */
export function getKazakhstanDateString(dateInput: Date = new Date()): string {
  const utc = dateInput.getTime() + dateInput.getTimezoneOffset() * 60000;
  const kzTime = new Date(utc + 5 * 3600000);
  const year = kzTime.getFullYear();
  const month = String(kzTime.getMonth() + 1).padStart(2, '0');
  const day = String(kzTime.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

import { TODAY_LABELS, TOMORROW_LABELS } from '../i18n/matchers';

/**
 * Helper to format any date input into DD.MM.YYYY format
 */
export function formatDateDDMMYYYY(dateInput?: string | Date | null): string {
  const now = new Date();
  const normalized = typeof dateInput === 'string' ? dateInput.trim().toLowerCase() : '';

  if (!dateInput || TODAY_LABELS.has(normalized)) {
    const day = String(now.getDate()).padStart(2, '0');
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const year = now.getFullYear();
    return `${day}.${month}.${year}`;
  }

  if (TOMORROW_LABELS.has(normalized)) {
    const tomorrow = new Date(now);
    tomorrow.setDate(now.getDate() + 1);
    const day = String(tomorrow.getDate()).padStart(2, '0');
    const month = String(tomorrow.getMonth() + 1).padStart(2, '0');
    const year = tomorrow.getFullYear();
    return `${day}.${month}.${year}`;
  }

  if (dateInput instanceof Date) {
    const day = String(dateInput.getDate()).padStart(2, '0');
    const month = String(dateInput.getMonth() + 1).padStart(2, '0');
    const year = dateInput.getFullYear();
    return `${day}.${month}.${year}`;
  }

  if (typeof dateInput === 'string') {
    // If already in DD.MM.YYYY
    if (/^\d{2}\.\d{2}\.\d{4}$/.test(dateInput)) {
      return dateInput;
    }
    // If in DD/MM/YYYY
    if (/^\d{2}\/\d{2}\/\d{4}$/.test(dateInput)) {
      return dateInput.replace(/\//g, '.');
    }
    // If in YYYY-MM-DD
    if (/^\d{4}-\d{2}-\d{2}$/.test(dateInput)) {
      const [y, m, d] = dateInput.split('-');
      return `${d.padStart(2, '0')}.${m.padStart(2, '0')}.${y}`;
    }
    // Attempt Date parse
    const parsed = new Date(dateInput);
    if (!isNaN(parsed.getTime())) {
      const day = String(parsed.getDate()).padStart(2, '0');
      const month = String(parsed.getMonth() + 1).padStart(2, '0');
      const year = parsed.getFullYear();
      return `${day}.${month}.${year}`;
    }
  }

  // Fallback to today in DD.MM.YYYY
  const day = String(now.getDate()).padStart(2, '0');
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const year = now.getFullYear();
  return `${day}.${month}.${year}`;
}
