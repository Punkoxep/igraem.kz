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

export interface ExtraPlaySportItem {
  id: string;
  labelKey: 'tennis' | 'workout' | 'litrbol' | 'dota2' | 'cs';
  label: string;
  icon: string;
  keywords: string[];
}

export const EXTRA_PLAY_SPORTS: ExtraPlaySportItem[] = [
  { id: 'tennis', labelKey: 'tennis', label: 'Большой теннис', icon: '🎾', keywords: ['tennis', 'теннис', 'тенис'] },
  { id: 'workout', labelKey: 'workout', label: 'Workout', icon: '💪', keywords: ['workout', 'воркаут'] },
  { id: 'litrbol', labelKey: 'litrbol', label: 'Литрбол', icon: '🍻', keywords: ['litrbol', 'литрбол'] },
  { id: 'dota2', labelKey: 'dota2', label: 'Dota 2', icon: '🎮', keywords: ['dota', 'дота'] },
  { id: 'cs', labelKey: 'cs', label: 'Counter Strike', icon: '🎯', keywords: ['counter strike', 'cs', 'кс'] },
];

export const SPORT_CONFIG: Record<string, SportConfigItem> = {
  FOOTBALL: { id: 'football', label: 'Футбол', icon: '⚽', emoji: '⚽' },
  BASKETBALL: { id: 'basketball', label: 'Баскетбол', icon: '🏀', emoji: '🏀' },
  VOLLEYBALL: { id: 'volleyball', label: 'Волейбол', icon: '🏐', emoji: '🏐' },
  HOCKEY: { id: 'hockey', label: 'Хоккей', icon: '🏒', emoji: '🏒' },
  TABLE_TENNIS: { id: 'table_tennis', label: 'Настольный теннис', icon: '🏓', emoji: '🏓' },
  TENNIS: { id: 'tennis', label: 'Большой теннис', icon: '🎾', emoji: '🎾' },
  WORKOUT: { id: 'workout', label: 'Workout', icon: '💪', emoji: '💪' },
  LITRBOL: { id: 'litrbol', label: 'Литрбол', icon: '🍻', emoji: '🍻' },
  DOTA2: { id: 'dota2', label: 'Dota 2', icon: '🎮', emoji: '🎮' },
  CS: { id: 'cs', label: 'Counter Strike', icon: '🎯', emoji: '🎯' },
  OTHER: { id: 'other', label: 'Другое', icon: '🏆', emoji: '🏆' },
};

/**
 * Проверяет, подходит ли сбор под выбранный фильтр вида спорта (включая доп. виды из шторки).
 */
export function matchesPlaySportFilter(
  lobby: { sportType?: string | null; customSportName?: string | null; title?: string | null },
  selectedSport?: string | null
): boolean {
  if (!selectedSport || selectedSport === 'all') return true;
  const target = selectedSport.toLowerCase();
  const lobbyType = (lobby.sportType || '').toLowerCase();
  if (lobbyType === target) return true;

  const extra = EXTRA_PLAY_SPORTS.find((item) => item.id === target);
  if (extra) {
    const customLower = `${lobby.customSportName || ''} ${lobby.title || ''}`.toLowerCase();
    return extra.keywords.some((kw) => lobbyType.includes(kw) || customLower.includes(kw));
  }
  return false;
}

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
