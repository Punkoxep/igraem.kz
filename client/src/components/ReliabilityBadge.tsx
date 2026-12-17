import React, { useState } from 'react';
import { Star } from 'lucide-react';
import { FEATURES } from '../config/features';
import { Language } from '../i18n/translations';
import { useLanguage } from '../i18n/LanguageContext';
import { ReliabilityInfoModal } from './ReliabilityInfoModal';

interface ReliabilityBadgeProps {
  rating?: number | null;
  score?: number | null;
  isNewbie?: boolean;
  userId?: string | null;
  userName?: string | null;
  isOwn?: boolean;
  size?: 'sm' | 'md';
  className?: string;
  currentLang?: Language;
  testId?: string;
}

export const ReliabilityBadge: React.FC<ReliabilityBadgeProps> = ({
  rating,
  score,
  isNewbie = false,
  userId,
  userName,
  isOwn = false,
  size = 'sm',
  className = '',
  currentLang,
  testId = 'reliability-badge',
}) => {
  const { lang, t } = useLanguage(currentLang);
  const [isModalOpen, setIsModalOpen] = useState(false);

  if (!FEATURES.USER_RATING_ENABLED) {
    return null;
  }

  const resolvedScore =
    typeof score === 'number'
      ? score
      : typeof rating === 'number'
      ? Math.round(rating * 20)
      : 100;
  const resolvedRating =
    typeof rating === 'number'
      ? rating
      : Math.round((resolvedScore / 20) * 10) / 10;

  let toneClass =
    'bg-mint-surface text-brand-dark border-primary/25 hover:bg-primary/10';
  let starClass = 'fill-amber-400 text-amber-400';

  if (resolvedScore < 60) {
    toneClass =
      'bg-destructive-soft text-destructive border-destructive/25 hover:bg-destructive/15';
    starClass = 'fill-destructive text-destructive';
  } else if (resolvedScore < 80) {
    toneClass =
      'bg-warning-surface text-warning-foreground border-warning-foreground/25 hover:bg-warning-foreground/15';
    starClass = 'fill-amber-500 text-amber-500';
  }

  const sizeClass =
    size === 'md'
      ? 'px-2.5 py-1 text-xs gap-1.5 rounded-full'
      : 'px-1.5 py-0.5 text-[11px] gap-1 rounded-full';

  const handleOpen = (e: React.SyntheticEvent) => {
    e.stopPropagation();
    setIsModalOpen(true);
  };

  return (
    <>
      <span
        role="button"
        tabIndex={0}
        data-testid={testId}
        aria-label={t.reliability.scoreAriaLabel}
        title={t.reliability.scoreAriaLabel}
        onClick={handleOpen}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            handleOpen(e);
          }
        }}
        className={`inline-flex items-center border font-semibold leading-none transition-colors cursor-pointer select-none shrink-0 ${toneClass} ${sizeClass} ${className}`}
      >
        <Star
          className={`${size === 'md' ? 'w-3.5 h-3.5' : 'w-3 h-3'} shrink-0 ${starClass}`}
        />
        <span className="tabular-nums">{resolvedRating.toFixed(1)}</span>
        {isNewbie && (
          <span
            data-testid={`${testId}-newbie`}
            className="text-[10px] font-medium opacity-80 border-l border-current/25 pl-1"
          >
            {t.reliability.newbieBadge}
          </span>
        )}
      </span>

      <ReliabilityInfoModal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        userId={userId}
        userName={userName}
        isOwn={isOwn}
        initialRating={resolvedRating}
        initialScore={resolvedScore}
        initialIsNewbie={isNewbie}
        currentLang={lang}
      />
    </>
  );
};
