/**
 * @file sanitize.ts
 * @description User input validation and sanitization utility (SQLi, HTML/XSS) with active-locale error messages.
 */
import { translations } from '../i18n/translations';
import { formatTemplate, getActiveLanguage } from '../i18n/helpers';

const SQL_INJECTION_PATTERN = /\b(SELECT\s+[\s\S]*?\bFROM|INSERT\s+INTO|UPDATE\s+[\s\S]*?\bSET|DELETE\s+FROM|DROP\s+TABLE|UNION\s+SELECT|ALTER\s+TABLE|EXEC(\s|\+)+(s|x)p\w+)\b/i;
const SQL_COMMENTS_PATTERN = /(--|\/\*|\*\/)/;
const HTML_TAG_PATTERN = /<[^>]*>/gi;
const XSS_ATTR_PATTERN = /\b(onerror|onload|onclick|onmouseover|javascript:)\b/i;

export interface ValidationResult {
  isValid: boolean;
  sanitized: string;
  error?: string;
}

export interface ValidateInputOptions {
  fieldName?: string;
  minLength?: number;
  maxLength?: number;
  required?: boolean;
}

export function sanitizeAndValidateInput(
  rawInput: unknown,
  options: ValidateInputOptions = {}
): ValidationResult {
  const lang = getActiveLanguage();
  const ut = translations[lang].utils;
  const {
    fieldName = ut.defaultFieldName,
    minLength,
    maxLength,
    required = false,
  } = options;

  if (rawInput === null || rawInput === undefined) {
    if (required) {
      return {
        isValid: false,
        sanitized: '',
        error: formatTemplate(ut.fieldRequired, { field: fieldName }),
      };
    }
    return { isValid: true, sanitized: '' };
  }

  const text = String(rawInput).trim();

  if (required && text.length === 0) {
    return {
      isValid: false,
      sanitized: '',
      error: formatTemplate(ut.fieldRequired, { field: fieldName }),
    };
  }

  if (text.length === 0) {
    return { isValid: true, sanitized: '' };
  }

  if (SQL_INJECTION_PATTERN.test(text) || SQL_COMMENTS_PATTERN.test(text)) {
    return {
      isValid: false,
      sanitized: text,
      error: formatTemplate(ut.invalidCharsError, { field: fieldName }),
    };
  }

  if (HTML_TAG_PATTERN.test(text) || XSS_ATTR_PATTERN.test(text)) {
    return {
      isValid: false,
      sanitized: text.replace(HTML_TAG_PATTERN, '').trim(),
      error: formatTemplate(ut.invalidCharsError, { field: fieldName }),
    };
  }

  const sanitized = text.replace(HTML_TAG_PATTERN, '').trim();

  if (minLength !== undefined && sanitized.length < minLength) {
    return {
      isValid: false,
      sanitized,
      error: formatTemplate(ut.minLengthError, { field: fieldName, min: minLength }),
    };
  }

  if (maxLength !== undefined && sanitized.length > maxLength) {
    return {
      isValid: false,
      sanitized,
      error: formatTemplate(ut.maxLengthError, { field: fieldName, max: maxLength }),
    };
  }

  return { isValid: true, sanitized };
}
