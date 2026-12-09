/**
 * @file DateFilterModal.tsx
 * @description Grounds Filter modal strictly matching Figma #4106:4323 and #4026:24991 (5 sports, date input + calendar popover, from/to time inputs, school search, single Показать CTA).
 */
import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  X,
  Calendar as CalendarIcon,
  Clock,
  ChevronLeft,
  ChevronRight,
  Search,
  Check,
  MapPin,
} from 'lucide-react';
import { SportType, Venue } from '../types';
import { Language, translations } from '../i18n/translations';
import { getSportIcon } from '../config/sports';
import { searchGroundsWithFallback } from '../utils/searchGrounds';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

export interface DayItem {
  shortDay: string;
  dayMonth: string;
  displayLabel: string;
  fullDateStr: string;
}

export const getUpcomingDays = (): DayItem[] => {
  const dayNames = ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];
  const monthNames = ['Янв', 'Фев', 'Мар', 'Апр', 'Май', 'Июн', 'Июл', 'Авг', 'Сен', 'Окт', 'Ноя', 'Дек'];
  const days: DayItem[] = [];
  const today = new Date();

  for (let i = 0; i < 7; i++) {
    const d = new Date(today);
    d.setDate(today.getDate() + i);

    let shortDay = dayNames[d.getDay()];
    if (i === 0) shortDay = 'Сегодня';
    else if (i === 1) shortDay = 'Завтра';

    const dayNum = d.getDate();
    const monthShort = monthNames[d.getMonth()];
    const dayMonth = `${dayNum} ${monthShort}`;
    const monthLower = monthShort.toLowerCase();
    const displayLabel = i === 0 ? 'Сегодня' : i === 1 ? 'Завтра' : `${dayNum} ${monthLower}`;
    const fullDateStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

    days.push({
      shortDay,
      dayMonth,
      displayLabel,
      fullDateStr,
    });
  }
  return days;
};

export const FILTER_TIME_SLOTS = [
  '08:00 - 09:00',
  '09:00 - 10:00',
  '10:00 - 11:00',
  '11:00 - 12:00',
  '12:00 - 13:00',
  '13:00 - 14:00',
  '14:00 - 15:00',
  '15:00 - 16:00',
  '16:00 - 17:00',
  '17:00 - 18:00',
  '18:00 - 19:00',
  '19:00 - 20:00',
  '20:00 - 21:00',
  '21:00 - 22:00',
  '22:00 - 23:00',
];

const HOURS_LIST = Array.from({ length: 16 }, (_, idx) => `${String(idx + 8).padStart(2, '0')}:00`);

const FIGMA_SPORT_CHIPS: { id: SportType; icon: string; label: string }[] = [
  { id: 'football', icon: '⚽', label: 'Футбол' },
  { id: 'basketball', icon: '🏀', label: 'Баскетбол' },
  { id: 'volleyball', icon: '🏐', label: 'Волейбол' },
  { id: 'hockey', icon: '🏒', label: 'Хоккей' },
  { id: 'table_tennis', icon: '🏓', label: 'Настольный теннис' },
];

const FULL_MONTH_NAMES = [
  'Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь',
  'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь',
];

const WEEK_DAYS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];

function formatIsoToDDMMYYYY(iso?: string): string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return '';
  const [y, m, d] = iso.split('-');
  return `${d}.${m}.${y}`;
}

interface DateFilterModalProps {
  isOpen: boolean;
  onClose: () => void;
  selectedDate: string;
  selectedDateStr?: string;
  selectedTimeSlots: string[];
  onApply: (
    date: string,
    timeSlots: string[],
    fullDateStr?: string,
    appliedMeta?: {
      sport: SportType;
      searchQuery: string;
      pickedVenue: Venue | null;
      isReset?: boolean;
    }
  ) => void;
  selectedSport?: SportType;
  onSelectSport?: (sport: SportType) => void;
  searchQuery?: string;
  onSearchChange?: (q: string) => void;
  venues?: Venue[];
  currentLang?: Language;
}

export const DateFilterModal: React.FC<DateFilterModalProps> = ({
  isOpen,
  onClose,
  selectedDate,
  selectedDateStr,
  selectedTimeSlots,
  onApply,
  selectedSport = 'all',
  onSelectSport,
  searchQuery = '',
  onSearchChange,
  venues = [],
  currentLang = 'ru',
}) => {
  const t = translations[currentLang];
  const upcomingDays = useMemo(() => getUpcomingDays(), []);
  const selectableSet = useMemo(
    () => new Set(upcomingDays.map((d) => d.fullDateStr)),
    [upcomingDays]
  );

  const [tempFullDate, setTempFullDate] = useState<string>(
    selectedDateStr || upcomingDays[0]?.fullDateStr || ''
  );
  const [hasExplicitDate, setHasExplicitDate] = useState<boolean>(false);
  const [timeFrom, setTimeFrom] = useState<string>('');
  const [timeTo, setTimeTo] = useState<string>('');
  const [tempSport, setTempSport] = useState<SportType>(selectedSport);
  const [tempSearch, setTempSearch] = useState<string>(searchQuery);
  const [pickedVenue, setPickedVenue] = useState<Venue | null>(null);
  const [isSuggestionsOpen, setIsSuggestionsOpen] = useState<boolean>(false);
  const [isCalendarExpanded, setIsCalendarExpanded] = useState(false);

  const [calendarMonth, setCalendarMonth] = useState<{ year: number; month: number }>(() => {
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() };
  });

  const touchStartY = useRef<number | null>(null);
  const suggestionsRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;

    let targetDateStr = selectedDateStr;
    if (!targetDateStr) {
      if (selectedDate === 'Сегодня') targetDateStr = upcomingDays[0]?.fullDateStr;
      else if (selectedDate === 'Завтра') targetDateStr = upcomingDays[1]?.fullDateStr;
      else {
        const found = upcomingDays.find((d) => d.displayLabel === selectedDate || d.dayMonth === selectedDate);
        targetDateStr = found ? found.fullDateStr : upcomingDays[0]?.fullDateStr;
      }
    }
    const resolvedDate = targetDateStr || upcomingDays[0]?.fullDateStr || '';
    setTempFullDate(resolvedDate);
    setHasExplicitDate(selectedDate !== 'Сегодня');

    if (resolvedDate) {
      const [y, m] = resolvedDate.split('-').map(Number);
      if (y && m) setCalendarMonth({ year: y, month: m - 1 });
    }

    if (selectedTimeSlots && selectedTimeSlots.length > 0) {
      const sorted = [...selectedTimeSlots].sort();
      const firstStart = sorted[0]?.split(/[-–—]/)[0]?.trim() || '';
      const lastEnd = sorted[sorted.length - 1]?.split(/[-–—]/)[1]?.trim() || '';
      setTimeFrom(firstStart);
      setTimeTo(lastEnd);
    } else {
      setTimeFrom('');
      setTimeTo('');
    }

    setTempSport(selectedSport);
    setTempSearch(searchQuery);
    setPickedVenue(null);
    setIsSuggestionsOpen(false);
    setIsCalendarExpanded(false);
  }, [isOpen, selectedDate, selectedDateStr, selectedTimeSlots, selectedSport, searchQuery, upcomingDays]);

  const searchResult = useMemo(() => {
    const sportFiltered = tempSport === 'all' ? venues : venues.filter((v) => v.sport === tempSport);
    return searchGroundsWithFallback({
      query: tempSearch,
      filteredVenues: sportFiltered,
      cityVenues: venues,
      activeSport: tempSport,
    });
  }, [tempSearch, tempSport, venues]);

  const showSuggestions = isOpen && isSuggestionsOpen && tempSearch.trim().length > 0;

  useEffect(() => {
    if (showSuggestions && suggestionsRef.current) {
      suggestionsRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [showSuggestions]);

  const calendarDays = useMemo(() => {
    const { year, month } = calendarMonth;
    const firstDay = new Date(year, month, 1);
    const startOffset = (firstDay.getDay() + 6) % 7;
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const cells: Array<{ dateNum: number | null; isoDate: string | null }> = [];

    for (let i = 0; i < startOffset; i++) cells.push({ dateNum: null, isoDate: null });
    for (let d = 1; d <= daysInMonth; d++) {
      const iso = `${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      cells.push({ dateNum: d, isoDate: iso });
    }
    return cells;
  }, [calendarMonth]);

  if (!isOpen) return null;

  const isAnyModified =
    tempSport !== 'all' ||
    hasExplicitDate ||
    timeFrom !== '' ||
    timeTo !== '' ||
    tempSearch.trim() !== '';

  const buildSlotsFromRange = (fromStr: string, toStr: string): string[] => {
    if (!fromStr && !toStr) return [];
    const fromHour = fromStr ? parseInt(fromStr.split(':')[0], 10) : 8;
    const toHour = toStr ? parseInt(toStr.split(':')[0], 10) : 23;
    const effectiveFrom = Math.min(fromHour, toHour - 1);
    const effectiveTo = Math.max(effectiveFrom + 1, toHour);
    return FILTER_TIME_SLOTS.filter((slot) => {
      const sH = parseInt(slot.split('-')[0].trim().split(':')[0], 10);
      return sH >= effectiveFrom && sH < effectiveTo;
    });
  };

  const handleSave = () => {
    const activeDay = upcomingDays.find((d) => d.fullDateStr === tempFullDate) || upcomingDays[0];
    const computedSlots = buildSlotsFromRange(timeFrom, timeTo);
    const trimmedSearch = tempSearch.trim();
    if (onSelectSport) onSelectSport(tempSport);
    if (onSearchChange) onSearchChange(trimmedSearch);
    onApply(activeDay.displayLabel, computedSlots, activeDay.fullDateStr, {
      sport: tempSport,
      searchQuery: trimmedSearch,
      pickedVenue,
      isReset: false,
    });
    onClose();
  };

  const handleReset = () => {
    const todayItem = upcomingDays[0];
    const todayFullDate = todayItem ? todayItem.fullDateStr : '';
    setTempFullDate(todayFullDate);
    setHasExplicitDate(false);
    setTimeFrom('');
    setTimeTo('');
    setTempSport('all');
    setTempSearch('');
    setPickedVenue(null);
    setIsSuggestionsOpen(false);
    if (onSelectSport) onSelectSport('all');
    if (onSearchChange) onSearchChange('');
    onApply('Сегодня', [], todayFullDate, {
      sport: 'all',
      searchQuery: '',
      pickedVenue: null,
      isReset: true,
    });
    onClose();
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    touchStartY.current = e.touches[0].clientY;
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (touchStartY.current !== null) {
      if (e.changedTouches[0].clientY - touchStartY.current > 60) {
        onClose();
      }
      touchStartY.current = null;
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/45 backdrop-blur-[1px] animate-fade-in"
      onClick={onClose}
    >
      <div
        className="w-full max-w-[402px] bg-background border-t sm:border border-border rounded-t-[14px] sm:rounded-[14px] shadow-2xl flex flex-col max-h-[88vh] overflow-hidden animate-slide-up mx-auto"
        onClick={(e) => e.stopPropagation()}
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
        data-testid="filter-sheet"
      >
        {/* Top Row: Title + Close matching Figma #4106:4323 */}
        <div className="px-4 pt-4 pb-2 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5">
            <h2 className="text-lg font-bold text-foreground leading-7">{t.filterTitle}</h2>
            {isAnyModified && (
              <button
                type="button"
                onClick={handleReset}
                className="text-xs font-medium text-brand-dark hover:underline cursor-pointer"
              >
                {t.reset}
              </button>
            )}
          </div>

          <Button
            type="button"
            variant="secondary"
            size="icon"
            onClick={onClose}
            className="h-9 w-9 rounded-[10px] bg-secondary text-muted-foreground hover:text-foreground shadow-none"
            aria-label="Закрыть фильтры"
          >
            <X className="w-4 h-4" />
          </Button>
        </div>

        {/* Scrollable Filter Body */}
        <div className="flex-1 overflow-y-auto px-4 pb-6 pt-2 space-y-4">
          {/* Sport Chips: 5 Figma Sports (#4106:4496) */}
          <div className="space-y-1.5">
            <label className="text-sm font-medium text-foreground block">
              Вид спорта
            </label>
            <div className="flex flex-wrap gap-2">
              {FIGMA_SPORT_CHIPS.map((chip) => {
                const isActive = tempSport === chip.id;
                return (
                  <button
                    key={chip.id}
                    type="button"
                    onClick={() => setTempSport(isActive ? 'all' : chip.id)}
                    className={`h-9 px-2.5 rounded-[10px] border text-sm font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-emerald-tint border-primary text-brand-dark'
                        : 'bg-secondary border-border text-foreground hover:bg-secondary/80'
                    }`}
                  >
                    <span>{chip.icon}</span>
                    <span>{chip.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Date Input + Calendar (#4106:4503 + #4026:24991) */}
          <div className="space-y-1.5">
            <label className="text-sm font-medium text-foreground block">
              {t.dateLabel}
            </label>
            <button
              type="button"
              onClick={() => setIsCalendarExpanded((prev) => !prev)}
              data-testid="filter-date-trigger"
              className="w-full h-9 px-3 rounded-[10px] border border-border bg-background flex items-center justify-between text-sm transition-colors hover:border-foreground/30 cursor-pointer"
            >
              <span className={hasExplicitDate ? 'text-foreground font-medium' : 'text-muted-foreground'}>
                {hasExplicitDate ? formatIsoToDDMMYYYY(tempFullDate) : '__.__.____'}
              </span>
              <CalendarIcon className="w-4 h-4 text-muted-foreground shrink-0" />
            </button>

            {isCalendarExpanded && (
              <div className="rounded-[10px] border border-border bg-background p-2.5 shadow-sm space-y-3 animate-fade-in">
                <div className="flex items-center justify-between">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    onClick={() =>
                      setCalendarMonth((prev) =>
                        prev.month === 0
                          ? { year: prev.year - 1, month: 11 }
                          : { year: prev.year, month: prev.month - 1 }
                      )
                    }
                    aria-label="Предыдущий месяц"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </Button>
                  <span className="text-sm font-medium text-foreground">
                    {FULL_MONTH_NAMES[calendarMonth.month]} {calendarMonth.year}
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    onClick={() =>
                      setCalendarMonth((prev) =>
                        prev.month === 11
                          ? { year: prev.year + 1, month: 0 }
                          : { year: prev.year, month: prev.month + 1 }
                      )
                    }
                    aria-label="Следующий месяц"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </Button>
                </div>

                <div className="grid grid-cols-7 gap-1 text-center">
                  {WEEK_DAYS.map((wd) => (
                    <div key={wd} className="text-xs text-muted-foreground py-0.5">
                      {wd}
                    </div>
                  ))}
                  {calendarDays.map((cell, idx) => {
                    if (!cell.dateNum || !cell.isoDate) {
                      return <div key={`empty-${idx}`} className="h-7" />;
                    }
                    const isAllowed = selectableSet.has(cell.isoDate);
                    const isSelected = hasExplicitDate && cell.isoDate === tempFullDate;
                    return (
                      <button
                        key={cell.isoDate}
                        type="button"
                        disabled={!isAllowed}
                        data-calendar-date={cell.isoDate}
                        onClick={() => {
                          if (!cell.isoDate) return;
                          setTempFullDate(cell.isoDate);
                          setHasExplicitDate(true);
                          setIsCalendarExpanded(false);
                        }}
                        className={`h-7 w-7 mx-auto rounded-[10px] text-xs transition-colors flex items-center justify-center ${
                          isSelected
                            ? 'bg-primary text-primary-foreground font-semibold'
                            : isAllowed
                            ? 'hover:bg-secondary text-foreground cursor-pointer'
                            : 'text-muted-foreground/40 cursor-not-allowed'
                        }`}
                      >
                        {cell.dateNum}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Time From / To Side-by-side Selectors (#4106:4506) */}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label className="text-sm font-medium text-foreground block">
                По времени от
              </label>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    data-testid="filter-time-from"
                    className="w-full h-9 px-3 rounded-[10px] border border-border bg-background flex items-center justify-between text-sm hover:border-foreground/30 cursor-pointer"
                  >
                    <span className={timeFrom ? 'text-foreground' : 'text-muted-foreground'}>
                      {timeFrom || '__:__'}
                    </span>
                    <Clock className="w-4 h-4 text-muted-foreground shrink-0" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent
                  align="start"
                  sideOffset={4}
                  className="max-h-56 w-36 overflow-y-auto rounded-xl border border-border bg-popover p-1 shadow-lg z-[9999]"
                >
                  <DropdownMenuItem
                    onSelect={() => setTimeFrom('')}
                    className="text-xs text-muted-foreground rounded-md cursor-pointer"
                  >
                    Любое время
                  </DropdownMenuItem>
                  {HOURS_LIST.slice(0, -1).map((h) => (
                    <DropdownMenuItem
                      key={h}
                      onSelect={() => {
                        setTimeFrom(h);
                        if (timeTo && timeTo <= h) {
                          const nextH = `${String(parseInt(h, 10) + 1).padStart(2, '0')}:00`;
                          setTimeTo(nextH);
                        }
                      }}
                      className="flex items-center justify-between text-xs rounded-md cursor-pointer"
                    >
                      <span>{h}</span>
                      {timeFrom === h && <Check className="w-3.5 h-3.5 text-primary" />}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>

            <div className="space-y-1.5">
              <label className="text-sm font-medium text-foreground block">
                До
              </label>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    data-testid="filter-time-to"
                    className="w-full h-9 px-3 rounded-[10px] border border-border bg-background flex items-center justify-between text-sm hover:border-foreground/30 cursor-pointer"
                  >
                    <span className={timeTo ? 'text-foreground' : 'text-muted-foreground'}>
                      {timeTo || '__:__'}
                    </span>
                    <Clock className="w-4 h-4 text-muted-foreground shrink-0" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent
                  align="end"
                  sideOffset={4}
                  className="max-h-56 w-36 overflow-y-auto rounded-xl border border-border bg-popover p-1 shadow-lg z-[9999]"
                >
                  <DropdownMenuItem
                    onSelect={() => setTimeTo('')}
                    className="text-xs text-muted-foreground rounded-md cursor-pointer"
                  >
                    Любое время
                  </DropdownMenuItem>
                  {HOURS_LIST.slice(1).map((h) => (
                    <DropdownMenuItem
                      key={h}
                      disabled={Boolean(timeFrom && h <= timeFrom)}
                      onSelect={() => setTimeTo(h)}
                      className="flex items-center justify-between text-xs rounded-md cursor-pointer"
                    >
                      <span>{h}</span>
                      {timeTo === h && <Check className="w-3.5 h-3.5 text-primary" />}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>

          {/* Search by school (#4106:4628) */}
          {onSearchChange && (
            <div className="space-y-1.5">
              <label className="text-sm font-medium text-foreground block">
                {t.searchBySchoolsLabel}
              </label>
              <div className="relative">
                <Search className="w-4 h-4 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <Input
                  type="text"
                  data-testid="filter-school-search-input"
                  value={tempSearch}
                  onFocus={() => {
                    if (tempSearch.trim().length > 0) setIsSuggestionsOpen(true);
                  }}
                  onChange={(e) => {
                    const val = e.target.value;
                    setTempSearch(val);
                    setPickedVenue(null);
                    setIsSuggestionsOpen(val.trim().length > 0);
                  }}
                  placeholder={t.searchSchoolsPlaceholder}
                  className="h-9 pl-8 pr-8 rounded-[10px] border-border bg-background text-sm"
                />
                {tempSearch && (
                  <button
                    type="button"
                    data-testid="filter-school-search-clear"
                    onClick={() => {
                      setTempSearch('');
                      setPickedVenue(null);
                      setIsSuggestionsOpen(false);
                    }}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer"
                    aria-label="Очистить"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>

              {showSuggestions && (
                <div
                  ref={suggestionsRef}
                  data-testid="filter-school-suggestions"
                  role="listbox"
                  aria-label={t.searchResultsLabel}
                  className="mt-1.5 w-full bg-white border border-border rounded-xl shadow-md max-h-[180px] overflow-y-auto divide-y divide-border animate-fade-in"
                >
                  {searchResult.isFallbackAllSports && (
                    <div className="px-3 py-2 bg-mint-surface flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-brand-dark truncate">
                        {t.searchHiddenBySportHint}
                      </span>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        data-testid="filter-school-reset-sport-btn"
                        onClick={() => setTempSport('all')}
                        className="h-7 px-2.5 rounded-[10px] text-xs border-primary/30 bg-white text-brand-dark hover:bg-secondary/60 shrink-0 shadow-none"
                      >
                        {t.searchResetSportFilter}
                      </Button>
                    </div>
                  )}

                  {searchResult.matches.length > 0 ? (
                    searchResult.matches.map((venue) => {
                      const rawSports: string[] = Array.isArray((venue as any).sports) && (venue as any).sports.length > 0
                        ? (venue as any).sports
                        : [venue.sport];
                      return (
                        <button
                          key={venue.id}
                          type="button"
                          role="option"
                          data-testid="filter-school-suggestion-item"
                          data-venue-id={venue.id}
                          onClick={() => {
                            if (searchResult.isFallbackAllSports) {
                              setTempSport('all');
                            }
                            setTempSearch(venue.title);
                            setPickedVenue(venue);
                            setIsSuggestionsOpen(false);
                          }}
                          className="w-full px-3 py-2 text-left hover:bg-secondary/70 transition-colors flex items-center justify-between gap-2.5 cursor-pointer"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="text-sm font-semibold text-foreground truncate">
                              {venue.title}
                            </div>
                            <div className="text-xs text-muted-foreground truncate mt-0.5 flex items-center gap-1">
                              <MapPin className="w-3 h-3 shrink-0" />
                              <span className="truncate">{venue.address}</span>
                            </div>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            {rawSports.map((sp) => (
                              <span
                                key={sp}
                                aria-hidden="true"
                                className="inline-flex items-center justify-center w-6 h-6 rounded-[8px] bg-secondary text-[14px] leading-none shrink-0"
                              >
                                {getSportIcon(sp)}
                              </span>
                            ))}
                          </div>
                        </button>
                      );
                    })
                  ) : (
                    <div
                      data-testid="filter-school-suggestions-empty"
                      className="px-3 py-4 text-center space-y-1"
                    >
                      <div className="text-sm font-medium text-foreground">
                        {t.searchGroundsEmpty}
                      </div>
                      <div className="text-xs text-muted-foreground">
                        {t.searchGroundsEmptyHint}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Single Full-Width Footer CTA matching Figma #4106:4350 */}
        <div className="bg-secondary border-t border-border p-4 shrink-0">
          <Button
            type="button"
            data-testid="filter-apply-btn"
            onClick={handleSave}
            className="w-full h-10 rounded-[10px] bg-primary hover:bg-primary/90 text-primary-foreground text-sm font-medium shadow-none"
          >
            {t.showResults}
          </Button>
        </div>
      </div>
    </div>
  );
};
