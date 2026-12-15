/**
 * @file OtherSportsSheet.tsx
 * @description Выезжающая снизу шторка «Все виды спорта» в разделе «Сыграем» по макету Figma (#4258:7337).
 */
import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Check, X } from 'lucide-react';
import { EXTRA_PLAY_SPORTS } from '../../config/sports';
import { SportType } from '../../types';
import { Language, translations } from '../../i18n/translations';

interface OtherSportsSheetProps {
  isOpen: boolean;
  onClose: () => void;
  selectedSport: SportType;
  onSelectSport: (sport: SportType) => void;
  currentLang?: Language;
}

export const OtherSportsSheet: React.FC<OtherSportsSheetProps> = ({
  isOpen,
  onClose,
  selectedSport,
  onSelectSport,
  currentLang = 'ru',
}) => {
  const touchStartY = useRef<number | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const t = translations[currentLang] || translations.ru;

  const handleTouchStart = (e: React.TouchEvent) => {
    touchStartY.current = e.touches[0].clientY;
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (touchStartY.current === null) return;
    const delta = e.changedTouches[0].clientY - touchStartY.current;
    if (delta > 60) {
      onClose();
    }
    touchStartY.current = null;
  };

  return createPortal(
    <div
      data-testid="other-sports-backdrop"
      onClick={onClose}
      className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center bg-black/40 backdrop-blur-[1px] animate-fade-in"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="other-sports-sheet-title"
        data-testid="other-sports-sheet"
        onClick={(e) => e.stopPropagation()}
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
        className="w-full max-w-[402px] bg-background border-t sm:border border-border rounded-t-[14px] sm:rounded-[14px] pt-4 pb-6 shadow-2xl animate-slide-up text-foreground"
      >
        {/* Header (#4258:7339) */}
        <div className="px-4 flex items-center justify-between gap-2 pb-2">
          <h2
            id="other-sports-sheet-title"
            className="text-base leading-6 font-bold text-foreground"
          >
            {t.allSportsTitle || 'Все виды спорта'}
          </h2>
          <button
            type="button"
            data-testid="other-sports-close"
            onClick={onClose}
            aria-label={t.close || 'Закрыть'}
            className="w-8 h-8 rounded-lg flex items-center justify-center text-foreground hover:bg-secondary transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Extensible Sports List (#4258:7830) */}
        <div className="px-1 max-h-[60vh] overflow-y-auto flex flex-col">
          {EXTRA_PLAY_SPORTS.map((item) => {
            const label = t.extraSports?.[item.labelKey] || item.label;
            const isActive = selectedSport === item.id;
            return (
              <button
                key={item.id}
                type="button"
                data-testid={`other-sport-item-${item.id}`}
                onClick={() => {
                  onSelectSport(isActive ? 'all' : item.id);
                  onClose();
                }}
                aria-pressed={isActive}
                className={`w-full px-3 py-2.5 rounded-[10px] flex items-center justify-between gap-2.5 text-left text-sm leading-5 font-medium transition-colors cursor-pointer ${
                  isActive
                    ? 'bg-mint-surface text-brand-dark'
                    : 'text-foreground hover:bg-secondary/70'
                }`}
              >
                <span className="truncate">{label}</span>
                {isActive && <Check className="w-4 h-4 text-primary shrink-0" />}
              </button>
            );
          })}
        </div>
      </div>
    </div>,
    document.body
  );
};
