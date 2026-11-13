import React, { useState, useEffect, useRef, useMemo } from 'react';
import { X, Calendar, Clock, Check } from 'lucide-react';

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
    const displayLabel = i === 0 ? 'Сегодня' : (i === 1 ? 'Завтра' : `${dayNum} ${monthLower}`);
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

interface DateFilterModalProps {
  isOpen: boolean;
  onClose: () => void;
  selectedDate: string;
  selectedDateStr?: string;
  selectedTimeSlots: string[];
  onApply: (date: string, timeSlots: string[], fullDateStr?: string) => void;
}

export const DateFilterModal: React.FC<DateFilterModalProps> = ({
  isOpen,
  onClose,
  selectedDate,
  selectedDateStr,
  selectedTimeSlots,
  onApply,
}) => {
  const upcomingDays = useMemo(() => getUpcomingDays(), []);
  const [tempFullDate, setTempFullDate] = useState<string>(
    selectedDateStr || upcomingDays[0]?.fullDateStr || ''
  );
  const [tempSlots, setTempSlots] = useState<string[]>(selectedTimeSlots || []);
  const touchStartY = useRef<number | null>(null);

  useEffect(() => {
    if (!isOpen) return;

    let targetDateStr = selectedDateStr;
    if (!targetDateStr) {
      if (selectedDate === 'Сегодня') {
        targetDateStr = upcomingDays[0]?.fullDateStr;
      } else if (selectedDate === 'Завтра') {
        targetDateStr = upcomingDays[1]?.fullDateStr;
      } else {
        const found = upcomingDays.find((d) => d.displayLabel === selectedDate || d.dayMonth === selectedDate);
        targetDateStr = found ? found.fullDateStr : upcomingDays[0]?.fullDateStr;
      }
    }
    setTempFullDate(targetDateStr || upcomingDays[0]?.fullDateStr || '');

    const isToday = targetDateStr === upcomingDays[0]?.fullDateStr;
    const now = new Date();
    const cStr = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

    const validSlots = (selectedTimeSlots || []).filter((slot) => {
      if (!isToday) return true;
      const end = slot.split(/[-–—]/)[1]?.trim() || '23:59';
      return cStr < end;
    });

    setTempSlots(validSlots);
  }, [isOpen, selectedDate, selectedDateStr, selectedTimeSlots, upcomingDays]);

  if (!isOpen) return null;

  const isTodaySelected = tempFullDate === upcomingDays[0]?.fullDateStr;

  const handleSelectDate = (item: DayItem) => {
    setTempFullDate(item.fullDateStr);
    if (item.fullDateStr === upcomingDays[0]?.fullDateStr) {
      const now = new Date();
      const cStr = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
      const validSlots = tempSlots.filter((slot) => {
        const end = slot.split(/[-–—]/)[1]?.trim() || '23:59';
        return cStr < end;
      });
      setTempSlots(validSlots);
    }
  };

  const toggleSlot = (slot: string) => {
    if (tempSlots.includes(slot)) {
      setTempSlots(tempSlots.filter((s) => s !== slot));
    } else {
      setTempSlots([...tempSlots, slot]);
    }
  };

  const handleSave = () => {
    const activeDay = upcomingDays.find((d) => d.fullDateStr === tempFullDate) || upcomingDays[0];
    onApply(activeDay.displayLabel, tempSlots, activeDay.fullDateStr);
    onClose();
  };

  const handleReset = () => {
    const todayItem = upcomingDays[0];
    const todayFullDate = todayItem ? todayItem.fullDateStr : '';

    // 1. Clear local modal state
    setTempFullDate(todayFullDate);
    setTempSlots([]);

    // 2. Immediately apply reset to global map filter
    onApply('Сегодня', [], todayFullDate);

    // 3. Close modal window
    onClose();
  };

  const handleClose = () => {
    // Revert local modal selection back to currently applied global filter
    let targetDateStr = selectedDateStr;
    if (!targetDateStr) {
      if (selectedDate === 'Сегодня') {
        targetDateStr = upcomingDays[0]?.fullDateStr;
      } else if (selectedDate === 'Завтра') {
        targetDateStr = upcomingDays[1]?.fullDateStr;
      } else {
        const found = upcomingDays.find((d) => d.displayLabel === selectedDate || d.dayMonth === selectedDate);
        targetDateStr = found ? found.fullDateStr : upcomingDays[0]?.fullDateStr;
      }
    }
    setTempFullDate(targetDateStr || upcomingDays[0]?.fullDateStr || '');

    const isToday = targetDateStr === upcomingDays[0]?.fullDateStr;
    const now = new Date();
    const cStr = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    const validSlots = (selectedTimeSlots || []).filter((slot) => {
      if (!isToday) return true;
      const end = slot.split(/[-–—]/)[1]?.trim() || '23:59';
      return cStr < end;
    });
    setTempSlots(validSlots);
    onClose();
  };

  // Touch swipe down handlers to close modal
  const handleTouchStart = (e: React.TouchEvent) => {
    touchStartY.current = e.touches[0].clientY;
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (touchStartY.current !== null) {
      const touchEndY = e.changedTouches[0].clientY;
      const deltaY = touchEndY - touchStartY.current;
      if (deltaY > 60) {
        handleClose(); // Swipe down detected -> revert and close modal
      }
      touchStartY.current = null;
    }
  };

  const now = new Date();
  const currentHours = String(now.getHours()).padStart(2, '0');
  const currentMins = String(now.getMinutes()).padStart(2, '0');
  const currentTimeStr = `${currentHours}:${currentMins}`;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 backdrop-blur-xs animate-fade-in"
      onClick={handleClose}
    >
      <div
        className="w-full max-w-[430px] bg-white border-t border-slate-200 rounded-t-3xl p-6 shadow-2xl space-y-5 animate-slide-up max-h-[85vh] overflow-y-auto mx-auto"
        onClick={(e) => e.stopPropagation()}
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
      >
        {/* Swipe Handle Indicator */}
        <div className="w-12 h-1.5 bg-slate-300 rounded-full mx-auto -mt-2 mb-1 cursor-grab" />

        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2 text-slate-900 font-bold text-base">
            <Calendar className="w-5 h-5 text-[#00B050]" />
            <h2>Выбор даты и времени</h2>
          </div>
          <button
            onClick={handleClose}
            className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center text-slate-500 hover:text-slate-900 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Date Selector (Horizontal Scroll Compact Grid) */}
        <div className="space-y-2">
          <label className="text-xs font-bold text-slate-500 uppercase tracking-wider">
            Дата
          </label>
          <div className="flex gap-2 overflow-x-auto no-scrollbar pb-1 -mx-1 px-1">
            {upcomingDays.map((item) => {
              const isSelected = tempFullDate === item.fullDateStr;
              return (
                <button
                  key={item.fullDateStr}
                  type="button"
                  onClick={() => handleSelectDate(item)}
                  className={`min-w-[64px] flex-shrink-0 text-center py-2 px-1 rounded-2xl border transition-all flex flex-col items-center justify-center cursor-pointer active:scale-95 ${
                    isSelected
                      ? 'bg-[#E8F8F0] border-[#00B050] text-[#00B050] font-bold shadow-xs'
                      : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <span className="text-xs font-bold leading-tight">{item.shortDay}</span>
                  <span className={`text-[11px] leading-tight mt-0.5 ${isSelected ? 'text-[#00B050]' : 'text-slate-400'}`}>
                    {item.dayMonth}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Time Multiple Selection Selector */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <label className="text-xs font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1">
              <Clock className="w-3.5 h-3.5 text-[#00B050]" />
              Временные слоты (множественный выбор)
            </label>
            {tempSlots.length > 0 && (
              <span className="text-[11px] font-bold text-[#00B050]">
                Выбрано: {tempSlots.length}
              </span>
            )}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 max-h-[300px] overflow-y-auto pr-0.5">
            {FILTER_TIME_SLOTS.map((slot) => {
              const isSelected = tempSlots.includes(slot);
              const slotEnd = slot.split(/[-–—]/)[1]?.trim() || '23:59';
              const isPast = isTodaySelected && currentTimeStr >= slotEnd;

              if (isPast) {
                return (
                  <div
                    key={slot}
                    className="p-2.5 rounded-2xl border border-slate-100 bg-slate-100/60 text-slate-400 text-xs font-medium cursor-not-allowed flex items-center justify-between opacity-50 select-none"
                    title="Время уже прошло"
                  >
                    <span className="line-through decoration-slate-300">{slot}</span>
                    <span className="text-[10px] font-semibold text-slate-400">Прошло</span>
                  </div>
                );
              }

              return (
                <button
                  key={slot}
                  type="button"
                  onClick={() => toggleSlot(slot)}
                  className={`relative p-2.5 px-2 rounded-2xl border flex items-center justify-center text-xs font-semibold transition-all cursor-pointer ${
                    isSelected
                      ? 'bg-[#E8F8F0] border-[#00B050] text-[#00B050] font-bold shadow-xs'
                      : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <span className="whitespace-nowrap text-center">{slot}</span>
                  {isSelected && <Check className="w-3.5 h-3.5 stroke-[2.5px] text-[#00B050] absolute right-2 top-1/2 -translate-y-1/2" />}
                </button>
              );
            })}
          </div>
        </div>

        {/* Action Buttons */}
        <div className="flex gap-3 pt-2">
          <button
            type="button"
            onClick={handleReset}
            className="w-1/3 py-3.5 rounded-2xl border border-slate-300 text-slate-600 hover:bg-slate-100 text-xs font-semibold transition-all cursor-pointer active:scale-95"
          >
            Сбросить
          </button>
          <button
            type="button"
            onClick={handleSave}
            className="w-2/3 py-3.5 rounded-2xl bg-[#00B050] hover:bg-[#009644] text-white text-xs font-bold transition-all shadow-md shadow-[#00B050]/20 cursor-pointer active:scale-98"
          >
            Показать площадки{tempSlots.length > 0 ? ` (${tempSlots.length})` : ''}
          </button>
        </div>
      </div>
    </div>
  );
};
