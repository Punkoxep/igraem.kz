/**
 * @file sports.ts
 * @description Canonical sports configuration directory for IGRAEM.KZ with i18n label resolution.
 */
import { Language } from '../i18n/types';
import { getActiveLanguage, localizeSportName } from '../i18n/helpers';
import { EXTRA_SPORT_KEYWORDS } from '../i18n/matchers';

export interface SportConfigItem {
  id: string;
  label: string;
  icon: string;
  emoji: string;
}

export interface ExtraPlaySportItem {
  id: string;
  labelKey: 'tennis' | 'workout' | 'litrbol' | 'dota2' | 'cs';
  label: string;
  icon: string;
  keywords: readonly string[];
}

export const EXTRA_PLAY_SPORTS: ExtraPlaySportItem[] = [
  { id: 'tennis', labelKey: 'tennis', label: 'Tennis', icon: '🎾', keywords: EXTRA_SPORT_KEYWORDS.tennis },
  { id: 'workout', labelKey: 'workout', label: 'Workout', icon: '💪', keywords: EXTRA_SPORT_KEYWORDS.workout },
  { id: 'litrbol', labelKey: 'litrbol', label: 'Litrbol', icon: '🍻', keywords: EXTRA_SPORT_KEYWORDS.litrbol },
  { id: 'dota2', labelKey: 'dota2', label: 'Dota 2', icon: '🎮', keywords: EXTRA_SPORT_KEYWORDS.dota2 },
  { id: 'cs', labelKey: 'cs', label: 'Counter Strike', icon: '🎯', keywords: EXTRA_SPORT_KEYWORDS.cs },
];

export const SPORT_CONFIG: Record<string, SportConfigItem> = {
  FOOTBALL: { id: 'football', label: 'Football', icon: '⚽', emoji: '⚽' },
  BASKETBALL: { id: 'basketball', label: 'Basketball', icon: '🏀', emoji: '🏀' },
  VOLLEYBALL: { id: 'volleyball', label: 'Volleyball', icon: '🏐', emoji: '🏐' },
  HOCKEY: { id: 'hockey', label: 'Hockey', icon: '🏒', emoji: '🏒' },
  TABLE_TENNIS: { id: 'table_tennis', label: 'Table tennis', icon: '🏓', emoji: '🏓' },
  TENNIS: { id: 'tennis', label: 'Tennis', icon: '🎾', emoji: '🎾' },
  WORKOUT: { id: 'workout', label: 'Workout', icon: '💪', emoji: '💪' },
  LITRBOL: { id: 'litrbol', label: 'Litrbol', icon: '🍻', emoji: '🍻' },
  DOTA2: { id: 'dota2', label: 'Dota 2', icon: '🎮', emoji: '🎮' },
  CS: { id: 'cs', label: 'Counter Strike', icon: '🎯', emoji: '🎯' },
  OTHER: { id: 'other', label: 'Other', icon: '🏆', emoji: '🏆' },
};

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

export function getSportConfig(
  sport?: string | null,
  customSportName?: string | null,
  lang: Language = getActiveLanguage()
): SportConfigItem {
  if (!sport) {
    return {
      ...SPORT_CONFIG.FOOTBALL,
      label: localizeSportName('football', lang),
    };
  }
  const key = sport.toUpperCase();
  const config = SPORT_CONFIG[key] || SPORT_CONFIG[sport.toLowerCase()] || SPORT_CONFIG.OTHER;
  return {
    ...config,
    label: localizeSportName(sport, lang, customSportName),
  };
}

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

export function getSportLabel(
  sport?: string | null,
  customSportName?: string | null,
  lang: Language = getActiveLanguage()
): string {
  return localizeSportName(sport, lang, customSportName);
}
