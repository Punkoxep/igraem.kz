/**
 * @file sanitize.ts
 * @description Утилита валидации и санитарии пользовательского ввода (SQL-инъекции, HTML/XSS).
 */

const SQL_INJECTION_PATTERN = /\b(SELECT\s+[\s\S]*?\bFROM|INSERT\s+INTO|UPDATE\s+[\s\S]*?\bSET|DELETE\s+FROM|DROP\s+TABLE|UNION\s+SELECT|ALTER\s+TABLE|EXEC(\s|\+)+(s|x)p\w+)\b/i;
const SQL_COMMENTS_PATTERN = /(--|\/\*|\*\/)/;
const HTML_TAG_DETECT_PATTERN = /<[^>]*>/i;
const HTML_TAG_STRIP_PATTERN = /<[^>]*>/gi;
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

  // 2. Проверка на HTML / JS скрипты и XSS атрибуты (используем stateless regex без флага /g для .test)
  if (HTML_TAG_DETECT_PATTERN.test(text) || XSS_ATTR_PATTERN.test(text)) {
    return {
      isValid: false,
      sanitized: text.replace(HTML_TAG_STRIP_PATTERN, '').trim(),
      error: `Поле «${fieldName}» содержит недопустимые символы или команды`,
    };
  }

  // Очистка от HTML-тегов
  const sanitized = text.replace(HTML_TAG_STRIP_PATTERN, '').trim();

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

function isBlockedAssetHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return true;
  }
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) {
    const parts = host.split('.').map(Number);
    if (parts.length !== 4 || parts.some((p) => Number.isNaN(p) || p < 0 || p > 255)) {
      return true;
    }
    const [a, b] = parts;
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168)
    ) {
      return true;
    }
    return true; // Disallow raw IPv4 literals for asset URLs
  }
  if (host.includes(':')) {
    return true; // Disallow raw IPv6 literals
  }
  return false;
}

/**
 * Validates banner/logo asset URLs: allows ONLY public https:// URLs or safe relative /... paths.
 * Explicitly blocks javascript:, data:, vbscript:, file:, blob:, http://, //, and localhost/private IPs.
 */
export function validateSafeAssetUrl(
  rawUrl: unknown,
  fieldName = 'URL изображения'
): { isValid: boolean; sanitized: string | null; error?: string } {
  if (rawUrl === undefined || rawUrl === null) {
    return { isValid: true, sanitized: null };
  }

  const text = String(rawUrl).trim();
  if (!text) {
    return { isValid: true, sanitized: null };
  }

  if (text.length > 2048 || /[\s<>"'\\]/.test(text)) {
    return {
      isValid: false,
      sanitized: null,
      error: `Поле «${fieldName}» содержит недопустимый формат URL`,
    };
  }

  const lower = text.toLowerCase();
  if (
    lower.startsWith('javascript:') ||
    lower.startsWith('vbscript:') ||
    lower.startsWith('data:') ||
    lower.startsWith('file:') ||
    lower.startsWith('blob:') ||
    lower.startsWith('http://') ||
    lower.startsWith('//')
  ) {
    return {
      isValid: false,
      sanitized: null,
      error: `Поле «${fieldName}» должно использовать безопасный https:// URL или относительный путь /...`,
    };
  }

  // Relative path starting with single '/'
  if (text.startsWith('/')) {
    if (!/^\/[a-zA-Z0-9\-._~:/?#[\]@!$&()*+,;=%]*$/.test(text)) {
      return {
        isValid: false,
        sanitized: null,
        error: `Поле «${fieldName}» содержит недопустимые символы в относительном пути`,
      };
    }
    return { isValid: true, sanitized: text };
  }

  let parsed: URL;
  try {
    parsed = new URL(text);
  } catch {
    return {
      isValid: false,
      sanitized: null,
      error: `Поле «${fieldName}» содержит некорректный URL`,
    };
  }

  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
    return {
      isValid: false,
      sanitized: null,
      error: `Поле «${fieldName}» должно использовать протокол https:// без учетных данных`,
    };
  }

  if (isBlockedAssetHost(parsed.hostname)) {
    return {
      isValid: false,
      sanitized: null,
      error: `Поле «${fieldName}» не может указывать на localhost или IP-адрес`,
    };
  }

  return { isValid: true, sanitized: parsed.toString() };
}
