/**
 * @file PlayFilterModal.tsx
 * @description Filter modal for «Сыграем» strictly matching Figma #4106:6582 (5 sports, date, time from/to, availability heart, Показать CTA).
 */
import React, { useState, useEffect } from 'react';
import { X, Heart } from 'lucide-react';
import { SportType } from '../../types';
import { Language, translations } from '../../i18n/translations';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Toggle } from '@/components/ui/toggle';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogTitle,
} from '@/components/ui/dialog';

const SPORT_FILTER_CHIPS: { id: SportType; icon: string; label: string }[] = [
  { id: 'football', icon: '⚽', label: 'Футбол' },
  { id: 'basketball', icon: '🏀', label: 'Баскетбол' },
  { id: 'volleyball', icon: '🏐', label: 'Волейбол' },
  { id: 'hockey', icon: '🏒', label: 'Хоккей' },
  { id: 'table_tennis', icon: '🏓', label: 'Настольный теннис' },
];

interface PlayFilterModalProps {
  isOpen: boolean;
  onClose: () => void;
  selectedSport: SportType;
  selectedDate: string;
  timeFrom: string;
  timeTo: string;
  onlyAvailable: boolean;
  currentLang: Language;
  onApply: (filters: {
    sport: SportType;
    date: string;
    timeFrom: string;
    timeTo: string;
    onlyAvailable: boolean;
  }) => void;
}

export const PlayFilterModal: React.FC<PlayFilterModalProps> = ({
  isOpen,
  onClose,
  selectedSport,
  selectedDate,
  timeFrom,
  timeTo,
  onlyAvailable,
  currentLang,
  onApply,
}) => {
  const t = translations[currentLang];
  const [tempSport, setTempSport] = useState<SportType>(selectedSport);
  const [tempDate, setTempDate] = useState<string>(selectedDate);
  const [tempFrom, setTempFrom] = useState<string>(timeFrom);
  const [tempTo, setTempTo] = useState<string>(timeTo);
  const [tempOnlyOpen, setTempOnlyOpen] = useState<boolean>(onlyAvailable);

  useEffect(() => {
    if (!isOpen) return;
    setTempSport(selectedSport);
    setTempDate(selectedDate);
    setTempFrom(timeFrom);
    setTempTo(timeTo);
    setTempOnlyOpen(onlyAvailable);
  }, [isOpen, selectedSport, selectedDate, timeFrom, timeTo, onlyAvailable]);

  const isModified =
    tempSport !== 'all' ||
    tempDate !== '' ||
    tempFrom !== '' ||
    tempTo !== '' ||
    tempOnlyOpen;

  const handleReset = () => {
    setTempSport('all');
    setTempDate('');
    setTempFrom('');
    setTempTo('');
    setTempOnlyOpen(false);
  };

  const handleApply = () => {
    onApply({
      sport: tempSport,
      date: tempDate,
      timeFrom: tempFrom,
      timeTo: tempTo,
      onlyAvailable: tempOnlyOpen,
    });
    onClose();
  };

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        showCloseButton={false}
        className="max-w-[402px] w-[calc(100vw-2rem)] p-0 gap-0 rounded-[14px] border border-border bg-background overflow-hidden"
      >
        <div className="px-4 pt-4 pb-6 space-y-4">
          {/* Header (#4106:6584 + #4106:6586) */}
          <div className="flex items-center justify-between gap-2">
            <DialogTitle className="text-lg font-bold text-foreground">
              {t.play.filterTitle}
            </DialogTitle>
            <div className="flex items-center gap-2 shrink-0">
              <Button
                type="button"
                variant="secondary"
                size="icon"
                data-testid="play-filter-only-open"
                onClick={() => setTempOnlyOpen((prev) => !prev)}
                aria-pressed={tempOnlyOpen}
                aria-label="Только со свободными местами"
                className={`h-9 w-9 rounded-[10px] shadow-none ${
                  tempOnlyOpen
                    ? 'bg-mint-surface text-brand-dark hover:bg-mint-surface/80'
                    : 'bg-secondary text-foreground hover:bg-secondary/80'
                }`}
              >
                <Heart className={`w-4 h-4 ${tempOnlyOpen ? 'fill-current' : ''}`} />
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="icon"
                data-testid="play-filter-close"
                onClick={onClose}
                aria-label={t.close}
                className="h-9 w-9 rounded-[10px] bg-secondary text-foreground hover:bg-secondary/80 shadow-none"
              >
                <X className="w-4 h-4" />
              </Button>
            </div>
          </div>

          {/* Вид спорта */}
          <div className="space-y-2">
            <Label className="text-sm font-medium text-foreground">
              {t.play.sportLabel} <span className="text-destructive">*</span>
            </Label>
            <div className="flex flex-wrap gap-2">
              {SPORT_FILTER_CHIPS.map((chip) => {
                const active = tempSport === chip.id;
                return (
                  <Toggle
                    key={chip.id}
                    variant="outline"
                    pressed={active}
                    onPressedChange={() => setTempSport(active ? 'all' : chip.id)}
                    className={`h-9 px-3 rounded-[10px] text-sm font-medium gap-1.5 border ${
                      active
                        ? 'bg-emerald-tint border-primary text-brand-dark data-[state=on]:bg-emerald-tint data-[state=on]:text-brand-dark'
                        : 'bg-background border-border text-foreground hover:bg-secondary/60'
                    }`}
                  >
                    <span>{chip.icon}</span>
                    <span>{chip.label}</span>
                  </Toggle>
                );
              })}
            </div>
          </div>

          {/* Дата */}
          <div className="space-y-1">
            <Label className="text-sm font-medium text-foreground">
              {t.play.dateLabel} <span className="text-destructive">*</span>
            </Label>
            <Input
              type="date"
              data-testid="play-filter-date"
              value={tempDate}
              onChange={(e) => setTempDate(e.target.value)}
              className="h-9 rounded-[10px] bg-background border-border text-sm"
            />
          </div>

          {/* По времени от / До */}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label className="text-sm font-medium text-foreground">
                {t.play.timeFrom}
              </Label>
              <Input
                type="time"
                data-testid="play-filter-time-from"
                value={tempFrom}
                onChange={(e) => setTempFrom(e.target.value)}
                className="h-9 rounded-[10px] bg-background border-border text-sm"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-sm font-medium text-foreground">
                {t.play.timeTo}
              </Label>
              <Input
                type="time"
                data-testid="play-filter-time-to"
                value={tempTo}
                onChange={(e) => setTempTo(e.target.value)}
                className="h-9 rounded-[10px] bg-background border-border text-sm"
              />
            </div>
          </div>
        </div>

        {/* Footer (#4106:6610) */}
        <DialogFooter className="bg-secondary border-t border-border p-4 flex flex-row items-center gap-2 sm:justify-stretch">
          {isModified && (
            <Button
              type="button"
              variant="outline"
              data-testid="play-filter-reset-btn"
              onClick={handleReset}
              className="h-9 px-3 rounded-[10px] bg-background border-border text-foreground text-sm font-medium shadow-none"
            >
              {t.reset}
            </Button>
          )}
          <Button
            type="button"
            data-testid="play-filter-apply-btn"
            onClick={handleApply}
            className="flex-1 h-9 rounded-[10px] bg-primary hover:bg-primary/90 text-primary-foreground text-sm font-medium shadow-none"
          >
            {t.play.show}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
