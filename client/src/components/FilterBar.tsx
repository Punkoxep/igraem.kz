/**
 * @file FilterBar.tsx
 * @description Floating 5-sport toggle group strictly matching Figma #4106:4980 / #4106:6382:
 * compact 36x36 white buttons when inactive, smoothly expanding into green labeled pills on selection.
 */
import React from 'react';
import { SportType } from '../types';
import { Language, translations } from '../i18n/translations';
import footballIcon from '../assets/sports/football.svg';
import basketballIcon from '../assets/sports/basketball.svg';
import hockeyIcon from '../assets/sports/hockey.svg';
import tableTennisIcon from '../assets/sports/table-tennis.svg';
import volleyballIcon from '../assets/sports/volleyball.svg';

interface FilterBarProps {
  selectedSport: SportType;
  onSelectSport: (sport: SportType) => void;
  selectedDate?: string;
  selectedTimeSlots?: string[];
  selectedTimeSlotsCount?: number;
  onOpenDateModal?: () => void;
  currentLang?: Language;
}

type SportFilterOption = {
  id: Exclude<SportType, 'all' | 'tennis' | 'other'>;
  labelKey: 'football' | 'basketball' | 'hockey' | 'tableTennis' | 'volleyball';
  icon: string;
};

const SPORT_FILTER_OPTIONS: SportFilterOption[] = [
  { id: 'football', labelKey: 'football', icon: footballIcon },
  { id: 'basketball', labelKey: 'basketball', icon: basketballIcon },
  { id: 'hockey', labelKey: 'hockey', icon: hockeyIcon },
  { id: 'table_tennis', labelKey: 'tableTennis', icon: tableTennisIcon },
  { id: 'volleyball', labelKey: 'volleyball', icon: volleyballIcon },
];

export const FilterBar: React.FC<FilterBarProps> = ({
  selectedSport,
  onSelectSport,
  currentLang = 'ru',
}) => {
  const t = translations[currentLang] || translations.ru;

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
            <img
              src={sport.icon}
              alt=""
              aria-hidden="true"
              draggable={false}
              className={
                isActive
                  ? 'w-4 h-4 shrink-0 brightness-0 invert'
                  : 'w-4 h-4 shrink-0'
              }
            />
            {isActive && (
              <span className="text-sm font-medium leading-5 text-white whitespace-nowrap truncate">
                {label}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
};
