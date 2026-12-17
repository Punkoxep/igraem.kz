/**
 * @file mediaSanitizer.ts
 * @description Безопасная валидация и санитизация медиа-данных турнирного движка:
 * 1. Конфигурация векторного герба команды (whitelist shapes, icons, colors) — запрет любых внешних файлов.
 * 2. Canvas-фотография лица игрока: проверка base64 WebP/JPEG, ограничение 500 КБ, проверка Magic Bytes, защита от XSS/скриптов.
 */

export const EMBLEM_SHAPES = ['shield', 'circle', 'hexagon', 'diamond', 'banner', 'star'] as const;
export type EmblemShape = (typeof EMBLEM_SHAPES)[number];

export const EMBLEM_ICONS = [
  'wolf',
  'eagle',
  'lion',
  'bolt',
  'flame',
  'crown',
  'ball',
  'trophy',
  'shield',
  'star',
  'text',
] as const;
export type EmblemIcon = (typeof EMBLEM_ICONS)[number];

export const SPORT_PALETTE = [
  '#00B050', // Green (Brand)
  '#009643', // Dark Green
  '#0284C7', // Sky Blue
  '#1D4ED8', // Royal Blue
  '#4338CA', // Indigo
  '#7C3AED', // Purple
  '#DC2626', // Crimson Red
  '#EA580C', // Orange
  '#D97706', // Amber Gold
  '#0F172A', // Slate / Obsidian
  '#334155', // Charcoal
  '#FFFFFF', // White
] as const;

export interface EmblemConfig {
  shape: EmblemShape;
  bgColor: string;
  accentColor: string;
  icon: EmblemIcon;
  initials?: string;
}

const HEX_COLOR_REGEX = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

export function validateEmblemConfig(rawConfig: any): { isValid: boolean; config: EmblemConfig; error?: string } {
  if (!rawConfig || typeof rawConfig !== 'object') {
    return {
      isValid: false,
      config: { shape: 'shield', bgColor: '#00B050', accentColor: '#FFFFFF', icon: 'ball' },
      error: 'Некорректная конфигурация герба',
    };
  }

  const shape: EmblemShape = EMBLEM_SHAPES.includes(rawConfig.shape) ? rawConfig.shape : 'shield';
  const icon: EmblemIcon = EMBLEM_ICONS.includes(rawConfig.icon) ? rawConfig.icon : 'ball';

  let bgColor = typeof rawConfig.bgColor === 'string' ? rawConfig.bgColor.trim() : '#00B050';
  if (!HEX_COLOR_REGEX.test(bgColor)) {
    bgColor = '#00B050';
  }

  let accentColor = typeof rawConfig.accentColor === 'string' ? rawConfig.accentColor.trim() : '#FFFFFF';
  if (!HEX_COLOR_REGEX.test(accentColor)) {
    accentColor = '#FFFFFF';
  }

  let initials = typeof rawConfig.initials === 'string' ? rawConfig.initials.trim().toUpperCase() : '';
  // Очистка от любых спецсимволов и ограничение до 3 символов
  initials = initials.replace(/[^A-ZА-ЯЁ0-9]/gi, '').slice(0, 3);

  return {
    isValid: true,
    config: {
      shape,
      bgColor,
      accentColor,
      icon,
      initials: initials || undefined,
    },
  };
}

export const PRESET_AVATAR_PATHS = [
  '/avatars/00_default.svg',
  '/avatars/19_variant.svg',
  '/avatars/20_variant.svg',
  '/avatars/18_variant.svg',
  '/avatars/04_asian_woman_bob.svg',
  '/avatars/13_teen_slavic_boy.svg',
  '/avatars/15_teen_asian_boy.svg',
  '/avatars/16_teen_asian_girl.svg',
  '/avatars/01_slavic_man_beard.svg',
  '/avatars/03_asian_man_glasses.svg',
  '/avatars/02_slavic_woman_braid.svg',
  '/avatars/05_slavic_man_moustache.svg',
  '/avatars/14_teen_slavic_girl.svg',
  '/avatars/07_asian_man_topknot.svg',
  '/avatars/06_slavic_woman_waves.svg',
  '/avatars/08_asian_woman_buns.svg',
  '/avatars/11_child_asian_boy.svg',
  '/avatars/12_child_asian_girl.svg',
  '/avatars/09_child_slavic_boy.svg',
  '/avatars/10_child_slavic_girl.svg',
] as const;

const PRESET_AVATAR_PATH_SET = new Set<string>(PRESET_AVATAR_PATHS);

export function isValidPresetAvatarPath(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  return PRESET_AVATAR_PATH_SET.has(value.trim());
}

export function validateAndSanitizeFacePhoto(dataUrl: unknown): { isValid: boolean; sanitized: string; error?: string } {
  if (!dataUrl || typeof dataUrl !== 'string') {
    return {
      isValid: false,
      sanitized: '',
      error: 'Фотография лица обязательна для верификации состава команды',
    };
  }

  const trimmed = dataUrl.trim();

  // 1. Проверка префикса: строго WebP или JPEG base64
  const match = trimmed.match(/^data:image\/(webp|jpeg|jpg);base64,(.+)$/i);
  if (!match) {
    return {
      isValid: false,
      sanitized: '',
      error: 'Формат фотографии должен быть строго WebP или JPEG (Data URL)',
    };
  }

  const mime = match[1].toLowerCase();
  const base64Data = match[2];

  // 2. Лимит размера: максимум 500 КБ
  // Длина base64 для 500 КБ ~ 685 000 символов
  if (base64Data.length > 700_000) {
    return {
      isValid: false,
      sanitized: '',
      error: 'Размер фотографии превышает допустимый лимит (максимум 500 КБ)',
    };
  }

  // 3. Защита от шеллов и XSS: проверка на внедрение HTML/JS тегов
  const dangerousPatterns = [/<script/i, /<svg/i, /<html/i, /javascript:/i, /onload=/i, /onerror=/i];
  for (const pattern of dangerousPatterns) {
    if (pattern.test(trimmed)) {
      return {
        isValid: false,
        sanitized: '',
        error: 'Обнаружен недопустимый код в файле изображения',
      };
    }
  }

  // 4. Проверка Magic Bytes
  try {
    const buffer = Buffer.from(base64Data, 'base64');
    if (buffer.length > 500 * 1024) {
      return {
        isValid: false,
        sanitized: '',
        error: 'Размер декодированного изображения превышает 500 КБ',
      };
    }

    if (buffer.length < 16) {
      return {
        isValid: false,
        sanitized: '',
        error: 'Поврежденный заголовок файла изображения',
      };
    }

    if (mime === 'webp') {
      // RIFF header: bytes 0..3 = 'RIFF' (0x52, 0x49, 0x46, 0x46), bytes 8..11 = 'WEBP' (0x57, 0x45, 0x42, 0x50)
      const isRiff = buffer[0] === 0x52 && buffer[1] === 0x49 && buffer[2] === 0x46 && buffer[3] === 0x46;
      const isWebp = buffer[8] === 0x57 && buffer[9] === 0x45 && buffer[10] === 0x42 && buffer[11] === 0x50;
      if (!isRiff || !isWebp) {
        return {
          isValid: false,
          sanitized: '',
          error: 'Неверные Magic Bytes: файл не является валидным изображением WebP',
        };
      }
    } else {
      // JPEG: bytes 0..2 = 0xFF, 0xD8, 0xFF
      const isJpeg = buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
      if (!isJpeg) {
        return {
          isValid: false,
          sanitized: '',
          error: 'Неверные Magic Bytes: файл не является валидным изображением JPEG',
        };
      }
    }

    return {
      isValid: true,
      sanitized: trimmed,
    };
  } catch (err: any) {
    return {
      isValid: false,
      sanitized: '',
      error: `Ошибка декодирования фотографии: ${err.message}`,
    };
  }
}
