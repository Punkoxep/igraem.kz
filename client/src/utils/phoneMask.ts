import type React from 'react';

/**
 * Utility functions for Kazakhstan phone number formatting and masked inputs.
 * Mask format: (XXX) XXX-XX-XX with +7 country code.
 */

/**
 * Extracts clean 10 subscriber digits of a Kazakhstan phone number.
 * Automatically handles:
 * - "+7" or "8" prefix when 11 digits are provided (+77715269500 or 87715269500 -> 7715269500)
 * - stripping all non-digits
 * - limiting to max 10 digits
 */
export const extractKzPhoneDigits = (raw: string): string => {
  if (!raw) return '';
  let cleaned = raw.trim();
  if (cleaned.startsWith('+7')) {
    cleaned = cleaned.slice(2);
  }
  let digits = cleaned.replace(/\D/g, '');
  if ((digits.startsWith('7') || digits.startsWith('8')) && digits.length >= 11) {
    digits = digits.slice(1, 11);
  } else {
    digits = digits.slice(0, 10);
  }
  return digits;
};

/**
 * Lazy format 10 subscriber digits into Kazakhstan mask: (XXX) XXX-XX-XX
 * Separators are added ONLY when subsequent digits are present.
 * Never leaves dangling parentheses, spaces or hyphens at the end:
 * - 0 digits: ""
 * - 1-3 digits: "(${d}" e.g. "(7", "(77", "(771" (no closing parenthesis or space!)
 * - 4-6 digits: "(${d.slice(0,3)}) ${d.slice(3)}" e.g. "(771) 5", "(771) 52", "(771) 526" (no trailing hyphen!)
 * - 7-8 digits: "(${d.slice(0,3)}) ${d.slice(3,6)}-${d.slice(6)}" e.g. "(771) 526-9", "(771) 526-95" (no second hyphen!)
 * - 9-10 digits: "(${d.slice(0,3)}) ${d.slice(3,6)}-${d.slice(6,8)}-${d.slice(8,10)}"
 */
export const formatKazakhstanPhoneDigits = (raw: string): string => {
  const d = extractKzPhoneDigits(raw);
  const len = d.length;

  if (len === 0) return '';
  if (len <= 3) {
    return `(${d}`;
  }
  if (len <= 6) {
    return `(${d.slice(0, 3)}) ${d.slice(3)}`;
  }
  if (len <= 8) {
    return `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;
  }
  return `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6, 8)}-${d.slice(8, 10)}`;
};

/**
 * Formats for backend / full display with +7 prefix
 * e.g. "+7 (771) 526-95-00" or empty string if empty
 */
export const formatFullKzPhone = (raw: string): string => {
  const d = extractKzPhoneDigits(raw);
  if (!d) return '';
  return `+7 ${formatKazakhstanPhoneDigits(d)}`;
};

/**
 * Counts the number of digits in val before index `pos`
 */
export const countDigitsBeforePos = (val: string, pos: number): number => {
  let count = 0;
  const limit = Math.min(pos, val.length);
  for (let i = 0; i < limit; i++) {
    if (/\d/.test(val[i])) {
      count++;
    }
  }
  return count;
};

/**
 * Finds the index in formatted string immediately after the `digitCount`-th digit.
 */
export const getCursorPositionAfterDigits = (formatted: string, digitCount: number): number => {
  if (digitCount <= 0) return 0;
  let seen = 0;
  for (let i = 0; i < formatted.length; i++) {
    if (/\d/.test(formatted[i])) {
      seen++;
      if (seen === digitCount) {
        return i + 1;
      }
    }
  }
  return formatted.length;
};

/**
 * KeyDown handler to handle smart Backspace and Delete operations:
 * - Prevents sticking on delimiters ('(', ')', ' ', '-')
 * - Preserves exact cursor position
 */
export const handlePhoneKeyDown = (
  e: React.KeyboardEvent<HTMLInputElement>,
  currentDigits: string,
  onDigitsChange: (newDigits: string) => void
) => {
  const input = e.currentTarget;
  const { selectionStart, selectionEnd, value } = input;

  if (selectionStart === null || selectionEnd === null) return;

  if (e.key === 'Backspace') {
    // 1. Range selection backspace
    if (selectionStart !== selectionEnd) {
      e.preventDefault();
      const digitsBefore = countDigitsBeforePos(value, selectionStart);
      const digitsInSel = countDigitsBeforePos(value, selectionEnd) - digitsBefore;

      const dArr = currentDigits.split('');
      dArr.splice(digitsBefore, digitsInSel);
      const nextDigits = dArr.join('');
      onDigitsChange(nextDigits);

      const nextFormatted = formatKazakhstanPhoneDigits(nextDigits);
      const nextPos = getCursorPositionAfterDigits(nextFormatted, digitsBefore);
      requestAnimationFrame(() => {
        try {
          input.setSelectionRange(nextPos, nextPos);
        } catch {}
      });
      setTimeout(() => {
        try {
          input.setSelectionRange(nextPos, nextPos);
        } catch {}
      }, 0);
      return;
    }

    // 2. Single cursor backspace
    const pos = selectionStart;
    if (pos === 0) {
      e.preventDefault();
      return;
    }

    e.preventDefault();
    const digitsBefore = countDigitsBeforePos(value, pos);
    if (digitsBefore === 0) {
      // Nothing before cursor to delete (e.g. before the first '(')
      return;
    }

    // Delete the digit at index (digitsBefore - 1)
    const targetIndex = digitsBefore - 1;
    const dArr = currentDigits.split('');
    dArr.splice(targetIndex, 1);
    const nextDigits = dArr.join('');
    onDigitsChange(nextDigits);

    const nextFormatted = formatKazakhstanPhoneDigits(nextDigits);
    const nextPos = getCursorPositionAfterDigits(nextFormatted, targetIndex);
    requestAnimationFrame(() => {
      try {
        input.setSelectionRange(nextPos, nextPos);
      } catch {}
    });
    setTimeout(() => {
      try {
        input.setSelectionRange(nextPos, nextPos);
      } catch {}
    }, 0);
    return;
  }

  if (e.key === 'Delete') {
    if (selectionStart !== selectionEnd) {
      e.preventDefault();
      const digitsBefore = countDigitsBeforePos(value, selectionStart);
      const digitsInSel = countDigitsBeforePos(value, selectionEnd) - digitsBefore;

      const dArr = currentDigits.split('');
      dArr.splice(digitsBefore, digitsInSel);
      const nextDigits = dArr.join('');
      onDigitsChange(nextDigits);

      const nextFormatted = formatKazakhstanPhoneDigits(nextDigits);
      const nextPos = getCursorPositionAfterDigits(nextFormatted, digitsBefore);
      requestAnimationFrame(() => {
        try {
          input.setSelectionRange(nextPos, nextPos);
        } catch {}
      });
      setTimeout(() => {
        try {
          input.setSelectionRange(nextPos, nextPos);
        } catch {}
      }, 0);
      return;
    }

    const pos = selectionStart;
    const digitsBefore = countDigitsBeforePos(value, pos);
    const totalDigits = currentDigits.length;
    if (digitsBefore >= totalDigits) {
      e.preventDefault();
      return;
    }

    e.preventDefault();
    // Delete the digit at index digitsBefore
    const dArr = currentDigits.split('');
    dArr.splice(digitsBefore, 1);
    const nextDigits = dArr.join('');
    onDigitsChange(nextDigits);

    const nextFormatted = formatKazakhstanPhoneDigits(nextDigits);
    const nextPos = getCursorPositionAfterDigits(nextFormatted, digitsBefore);
    requestAnimationFrame(() => {
      try {
        input.setSelectionRange(nextPos, nextPos);
      } catch {}
    });
    setTimeout(() => {
      try {
        input.setSelectionRange(nextPos, nextPos);
      } catch {}
    }, 0);
    return;
  }
};

/**
 * Input change handler (typing, pasting, auto-fill):
 * Extracts digits and repositions cursor relative to digits before change.
 */
export const handlePhoneChange = (
  e: React.ChangeEvent<HTMLInputElement>,
  onDigitsChange: (newDigits: string) => void
) => {
  const input = e.target;
  const raw = input.value;
  const cursorPos = input.selectionStart || 0;

  // Count how many digits existed before the cursor in raw input
  const digitsBefore = countDigitsBeforePos(raw, cursorPos);

  const cleanDigits = extractKzPhoneDigits(raw);
  onDigitsChange(cleanDigits);

  const formatted = formatKazakhstanPhoneDigits(cleanDigits);
  const targetCursor = getCursorPositionAfterDigits(formatted, digitsBefore);

  requestAnimationFrame(() => {
    try {
      input.setSelectionRange(targetCursor, targetCursor);
    } catch {}
  });
  setTimeout(() => {
    try {
      input.setSelectionRange(targetCursor, targetCursor);
    } catch {}
  }, 0);
};
