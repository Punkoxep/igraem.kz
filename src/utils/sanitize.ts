/**
 * @file sanitize.ts
 * @description Утилита валидации и санитарии пользовательского ввода (SQL-инъекции, HTML/XSS).
 */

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
  const {
    fieldName = 'Поле',
    minLength,
    maxLength,
    required = false,
  } = options;

  if (rawInput === null || rawInput === undefined) {
    if (required) {
      return { isValid: false, sanitized: '', error: `${fieldName} обязательно для заполнения` };
    }
    return { isValid: true, sanitized: '' };
  }

  const text = String(rawInput).trim();

  if (required && text.length === 0) {
    return { isValid: false, sanitized: '', error: `${fieldName} обязательно для заполнения` };
  }

  if (text.length === 0) {
    return { isValid: true, sanitized: '' };
  }

  // 1. Проверка на SQL-инъекции и подозрительные комментарии
  if (SQL_INJECTION_PATTERN.test(text) || SQL_COMMENTS_PATTERN.test(text)) {
    return {
      isValid: false,
      sanitized: text,
      error: `Поле «${fieldName}» содержит недопустимые символы или команды`,
    };
  }

  // 2. Проверка на HTML / JS скрипты и XSS атрибуты
  if (HTML_TAG_PATTERN.test(text) || XSS_ATTR_PATTERN.test(text)) {
    return {
      isValid: false,
      sanitized: text.replace(HTML_TAG_PATTERN, '').trim(),
      error: `Поле «${fieldName}» содержит недопустимые символы или команды`,
    };
  }

  // Очистка от HTML-тегов
  const sanitized = text.replace(HTML_TAG_PATTERN, '').trim();

  // 3. Проверка длины
  if (minLength !== undefined && sanitized.length < minLength) {
    return {
      isValid: false,
      sanitized,
      error: `Поле «${fieldName}» должно содержать минимум ${minLength} символов`,
    };
  }

  if (maxLength !== undefined && sanitized.length > maxLength) {
    return {
      isValid: false,
      sanitized,
      error: `Поле «${fieldName}» не может превышать ${maxLength} символов`,
    };
  }

  return { isValid: true, sanitized };
}
