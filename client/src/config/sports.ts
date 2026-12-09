/**
 * @file sports.ts
 * @description Единый конфигурационный справочник видов спорта платформы Igraem.kz
 */

export interface SportConfigItem {
  id: string; // 'football', 'basketball', 'volleyball', 'tennis', 'other'
  label: string; // 'Футбол', 'Баскетбол', 'Волейбол', 'Теннис', 'Другое'
  icon: string; // '⚽', '🏀', '🏐', '🎾', '🏆'
  emoji: string;
}

export const SPORT_CONFIG: Record<string, SportConfigItem> = {
  FOOTBALL: { id: 'football', label: 'Футбол', icon: '⚽', emoji: '⚽' },
  BASKETBALL: { id: 'basketball', label: 'Баскетбол', icon: '🏀', emoji: '🏀' },
  VOLLEYBALL: { id: 'volleyball', label: 'Волейбол', icon: '🏐', emoji: '🏐' },
  HOCKEY: { id: 'hockey', label: 'Хоккей', icon: '🏒', emoji: '🏒' },
  TABLE_TENNIS: { id: 'table_tennis', label: 'Настольный теннис', icon: '🏓', emoji: '🏓' },
  TENNIS: { id: 'tennis', label: 'Теннис', icon: '🎾', emoji: '🎾' },
  OTHER: { id: 'other', label: 'Другое', icon: '🏆', emoji: '🏆' },
};

export const ALL_SPORTS: SportConfigItem[] = [
  SPORT_CONFIG.FOOTBALL,
  SPORT_CONFIG.BASKETBALL,
  SPORT_CONFIG.VOLLEYBALL,
  SPORT_CONFIG.TENNIS,
  SPORT_CONFIG.OTHER,
];

/**
 * Получить конфигурацию вида спорта (с поддержкой кастомного названия)
 */
export function getSportConfig(sport?: string | null, customSportName?: string | null): SportConfigItem {
  if (!sport) return SPORT_CONFIG.FOOTBALL;
  const key = sport.toUpperCase();
  const config = SPORT_CONFIG[key] || SPORT_CONFIG[sport.toLowerCase()] || SPORT_CONFIG.OTHER;
  
  if (key === 'OTHER' && customSportName && customSportName.trim()) {
    return {
      ...config,
      label: customSportName.trim(),
    };
  }
  return config;
}

/**
 * Получить иконку (эмодзи) для вида спорта
 */
export function getSportIcon(sport?: string | null): string {
  if (!sport) return '⚽';
  const key = sport.toUpperCase();
  if (key === 'FOOTBALL') return '⚽';
  if (key === 'BASKETBALL') return '🏀';
  if (key === 'VOLLEYBALL') return '🏐';
  if (key === 'HOCKEY') return '🏒';
  if (key === 'TABLE_TENNIS') return '🏓';
  if (key === 'TENNIS') return '🎾';
  if (key === 'OTHER' || key === 'WORKOUT' || key === 'STREETBALL') return '🏆';
  return SPORT_CONFIG[key]?.icon || '🏆';
}

/**
 * Получить человекочитаемое название вида спорта
 */
export function getSportLabel(sport?: string | null, customSportName?: string | null): string {
  if (customSportName && customSportName.trim()) {
    return customSportName.trim();
  }
  const config = getSportConfig(sport, customSportName);
  return config.label;
}
