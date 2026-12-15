/**
 * @file FilterBar.tsx
 * @description Floating 5-sport toggle group strictly matching Figma #4106:4980 / #4106:6382:
 * compact 36x36 white buttons when inactive, smoothly expanding into green labeled pills on selection.
 */
import React from 'react';
import { MoreHorizontal } from 'lucide-react';
import { SportType } from '../types';
import { Language, translations } from '../i18n/translations';
import { EXTRA_PLAY_SPORTS } from '../config/sports';

interface FilterBarProps {
  selectedSport: SportType;
  onSelectSport: (sport: SportType) => void;
  selectedDate?: string;
  selectedTimeSlots?: string[];
  selectedTimeSlotsCount?: number;
  onOpenDateModal?: () => void;
  currentLang?: Language;
  showMoreButton?: boolean;
  onOpenMoreSports?: () => void;
}

type SportFilterOption = {
  id: Exclude<SportType, 'all' | 'tennis' | 'other'>;
  labelKey: 'football' | 'basketball' | 'hockey' | 'tableTennis' | 'volleyball';
  icon: string;
};

const SPORT_FILTER_OPTIONS: SportFilterOption[] = [
  { id: 'football', labelKey: 'football', icon: '⚽' },
  { id: 'basketball', labelKey: 'basketball', icon: '🏀' },
  { id: 'hockey', labelKey: 'hockey', icon: '🏒' },
  { id: 'table_tennis', labelKey: 'tableTennis', icon: '🏓' },
  { id: 'volleyball', labelKey: 'volleyball', icon: '🏐' },
];

export const FilterBar: React.FC<FilterBarProps> = ({
  selectedSport,
  onSelectSport,
  currentLang = 'ru',
  showMoreButton = false,
  onOpenMoreSports,
}) => {
  const t = translations[currentLang] || translations.ru;
  const activeExtraSport = showMoreButton
    ? EXTRA_PLAY_SPORTS.find((item) => item.id === selectedSport)
    : undefined;
  const activeExtraLabel = activeExtraSport
    ? (t.extraSports?.[activeExtraSport.labelKey] || activeExtraSport.label)
    : null;

  return (
    <div
      role="group"
      aria-label="Фильтр по виду спорта"
      data-testid="sport-filter-bar"
      className="w-full max-w-full flex items-center justify-center gap-2 pointer-events-none box-border"
    >
      {SPORT_FILTER_OPTIONS.map((sport) => {
        const isActive = selectedSport === sport.id;
        const label = t[sport.labelKey];

        return (
          <button
            key={sport.id}
            type="button"
            data-testid={`sport-filter-${sport.id}`}
            data-sport={sport.id}
            onClick={() => onSelectSport(isActive ? 'all' : sport.id)}
            title={label}
            aria-label={label}
            aria-pressed={isActive}
            className={
              isActive
                ? 'h-9 px-2.5 min-w-0 max-w-full rounded-[10px] bg-primary hover:bg-primary/95 border border-primary shadow-sm text-white flex items-center justify-center gap-1 transition-all duration-200 ease-out cursor-pointer pointer-events-auto'
                : 'h-9 w-9 shrink-0 rounded-[10px] bg-white hover:bg-secondary/80 border border-border shadow-sm text-foreground flex items-center justify-center transition-all duration-200 ease-out cursor-pointer pointer-events-auto'
            }
          >
            <span
              aria-hidden="true"
              className="text-[18px] leading-none shrink-0 select-none"
            >
              {sport.icon}
            </span>
            {isActive && (
              <span className="text-sm font-medium leading-5 text-white whitespace-nowrap truncate">
                {label}
              </span>
            )}
          </button>
        );
      })}

      {showMoreButton && onOpenMoreSports && (
        <button
          type="button"
          data-testid="sport-filter-more"
          onClick={onOpenMoreSports}
          title={activeExtraLabel || t.moreSports || 'Другие виды спорта'}
          aria-label={activeExtraLabel || t.moreSports || 'Другие виды спорта'}
          aria-expanded={false}
          aria-pressed={Boolean(activeExtraSport)}
          className={
            activeExtraSport
              ? 'h-9 px-2.5 min-w-0 max-w-full rounded-[10px] bg-primary hover:bg-primary/95 border border-primary shadow-sm text-white flex items-center justify-center gap-1.5 transition-all duration-200 ease-out cursor-pointer pointer-events-auto'
              : 'h-9 w-9 shrink-0 rounded-[10px] bg-white hover:bg-secondary/80 border border-border shadow-sm text-foreground flex items-center justify-center transition-all duration-200 ease-out cursor-pointer pointer-events-auto'
          }
        >
          {activeExtraSport ? (
            <>
              <span aria-hidden="true" className="text-[16px] leading-none shrink-0 select-none">
                {activeExtraSport.icon}
              </span>
              <span className="text-sm font-medium leading-5 text-white whitespace-nowrap truncate max-w-[110px]">
                {activeExtraLabel}
              </span>
            </>
          ) : (
            <MoreHorizontal className="w-4 h-4 shrink-0" />
          )}
        </button>
      )}
    </div>
  );
};
