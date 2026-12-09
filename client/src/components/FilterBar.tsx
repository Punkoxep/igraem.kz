/**
 * @file FilterBar.tsx
 * @description Floating 5-sport segmented toggle strictly matching Figma #4103:4114 (⚽️ | 🏀 | 🏐 | 🏒 | 🏓).
 */
import React from 'react';
import { SportType } from '../types';
import { Language } from '../i18n/translations';

interface FilterBarProps {
  selectedSport: SportType;
  onSelectSport: (sport: SportType) => void;
  selectedDate?: string;
  selectedTimeSlots?: string[];
  selectedTimeSlotsCount?: number;
  onOpenDateModal?: () => void;
  currentLang?: Language;
}

const SPORT_FILTER_OPTIONS: { id: SportType; label: string; title: string }[] = [
  { id: 'football', label: '⚽️', title: 'Футбол' },
  { id: 'basketball', label: '🏀', title: 'Баскетбол' },
  { id: 'volleyball', label: '🏐', title: 'Волейбол' },
  { id: 'hockey', label: '🏒', title: 'Хоккей' },
  { id: 'table_tennis', label: '🏓', title: 'Настольный теннис' },
];

export const FilterBar: React.FC<FilterBarProps> = ({
  selectedSport,
  onSelectSport,
}) => {
  return (
    <div className="w-full pointer-events-auto box-border">
      <div className="w-full flex items-center h-9 bg-background border border-border rounded-[10px] shadow-sm overflow-hidden divide-x divide-border">
        {SPORT_FILTER_OPTIONS.map((sport) => {
          const isActive = selectedSport === sport.id;
          return (
            <button
              key={sport.id}
              type="button"
              onClick={() => onSelectSport(isActive ? 'all' : sport.id)}
              className={`flex-1 min-w-0 h-full px-1 flex items-center justify-center text-sm font-medium transition-colors cursor-pointer ${
                isActive
                  ? 'bg-emerald-tint text-brand-dark'
                  : 'bg-background text-foreground hover:bg-secondary/70'
              }`}
              title={sport.title}
              aria-pressed={isActive}
            >
              <span className="text-base leading-none">{sport.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
};
