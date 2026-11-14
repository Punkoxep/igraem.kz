import React, { useMemo } from 'react';
import { ChevronDown } from 'lucide-react';
import { SportType } from '../types';
import { Language, translations } from '../i18n/translations';

interface FilterBarProps {
  selectedSport: SportType;
  onSelectSport: (sport: SportType) => void;
  selectedDate: string;
  selectedTimeSlots?: string[];
  selectedTimeSlotsCount: number;
  onOpenDateModal: () => void;
  currentLang: Language;
}

const SPORT_FILTER_OPTIONS: { id: SportType; label: string; title: string }[] = [
  { id: 'all', label: 'Все', title: 'Все виды спорта' },
  { id: 'football', label: '⚽', title: 'Футбол' },
  { id: 'basketball', label: '🏀', title: 'Баскетбол' },
  { id: 'volleyball', label: '🏐', title: 'Волейбол' },
  { id: 'tennis', label: '🎾', title: 'Теннис' },
  { id: 'other', label: '🏆', title: 'Другой спорт' },
];

export const FilterBar: React.FC<FilterBarProps> = ({
  selectedSport,
  onSelectSport,
  selectedDate,
  selectedTimeSlots = [],
  selectedTimeSlotsCount,
  onOpenDateModal,
  currentLang,
}) => {
  const t = translations[currentLang];

  const isFilterActive = useMemo(() => {
    const isNotToday = selectedDate !== 'Сегодня' && selectedDate !== t.today;
    const hasSlots = (selectedTimeSlots && selectedTimeSlots.length > 0) || selectedTimeSlotsCount > 0;
    return isNotToday || hasSlots;
  }, [selectedDate, selectedTimeSlots, selectedTimeSlotsCount, t.today]);

  const dateDisplayText = useMemo(() => {
    const dateLabel = selectedDate === 'Сегодня' ? t.today : selectedDate;

    if (!selectedTimeSlots || selectedTimeSlots.length === 0) {
      return dateLabel;
    }

    if (selectedTimeSlots.length === 1) {
      const formattedSlot = selectedTimeSlots[0].replace(/\s*-\s*/g, '–');
      return `${dateLabel}, ${formattedSlot}`;
    }

    // Check if multiple slots are contiguous
    const sorted = [...selectedTimeSlots].sort();
    const firstStart = sorted[0].split(/[-–—]/)[0]?.trim();
    const lastEnd = sorted[sorted.length - 1].split(/[-–—]/)[1]?.trim();

    let isContiguous = true;
    for (let i = 0; i < sorted.length - 1; i++) {
      const endPrev = sorted[i].split(/[-–—]/)[1]?.trim();
      const startNext = sorted[i + 1].split(/[-–—]/)[0]?.trim();
      if (endPrev !== startNext) {
        isContiguous = false;
        break;
      }
    }

    if (isContiguous && firstStart && lastEnd) {
      return `${dateLabel}, ${firstStart}–${lastEnd}`;
    }

    return `${dateLabel} (${selectedTimeSlots.length})`;
  }, [selectedDate, selectedTimeSlots, t.today]);

  return (
    <div className="w-full pointer-events-auto px-2 sm:px-3 py-2 flex items-center justify-between gap-2 bg-white border-t border-slate-200/80 box-border shadow-xs">
      {/* Sport Selector Pills (Все + ⚽ 🏀 🏐 🎾 🏆) */}
      <div className="flex-1 min-w-0 flex items-center justify-between bg-slate-100 p-1 rounded-2xl gap-0.5 border border-slate-200/80">
        {SPORT_FILTER_OPTIONS.map((sport) => {
          const isActive = selectedSport === sport.id;
          return (
            <button
              key={sport.id}
              type="button"
              onClick={() => onSelectSport(sport.id)}
              className={`flex-1 h-9 px-1 flex items-center justify-center rounded-xl text-xs sm:text-sm font-bold transition-all duration-150 cursor-pointer shrink-0 active:scale-95 ${
                isActive
                  ? 'bg-[#E8F8F0] border border-[#00B050] text-[#00B050] shadow-2xs'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/60'
              }`}
              title={sport.title}
            >
              <span className={sport.id === 'all' ? 'text-[11px] sm:text-xs font-bold leading-none' : 'text-sm sm:text-base leading-none'}>
                {sport.label}
              </span>
            </button>
          );
        })}
      </div>

      {/* Date & Time Dynamic Button Pill: e.g. "Сегодня ▾" or "4 сен, 13:00–14:00" */}
      <button
        type="button"
        onClick={onOpenDateModal}
        className={`shrink-0 h-11 px-2.5 sm:px-3.5 py-2 flex items-center justify-between gap-1.5 rounded-2xl text-xs sm:text-sm font-medium transition-all border shadow-xs cursor-pointer active:scale-98 ${
          isFilterActive
            ? 'bg-[#E8F8F0] border-[#00B050] text-[#00B050] font-semibold'
            : 'bg-slate-100/90 hover:bg-slate-200/80 border-slate-200/80 text-slate-800'
        }`}
        title="Выбрать дату и время"
      >
        <span className="truncate flex items-center gap-1.5">
          {isFilterActive && <span className="w-2 h-2 rounded-full bg-[#00B050] shrink-0" />}
          <span className="truncate max-w-[85px] sm:max-w-none">{dateDisplayText}</span>
        </span>
        <ChevronDown className={`w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0 transition-transform ${isFilterActive ? 'text-[#00B050]' : 'text-slate-500'}`} />
      </button>
    </div>
  );
};
