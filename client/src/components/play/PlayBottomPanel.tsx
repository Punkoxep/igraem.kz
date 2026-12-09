/**
 * @file PlayBottomPanel.tsx
 * @description Upper panel above BottomNav strictly matching Figma #4036:4059 («Все» | «Мои» + Фильтр + «Создать»).
 */
import React from 'react';
import { ListFilter, Plus } from 'lucide-react';
import { Language, translations } from '../../i18n/translations';
import { Button } from '@/components/ui/button';

interface PlayBottomPanelProps {
  playScope: 'all' | 'my';
  onSelectScope: (scope: 'all' | 'my') => void;
  onOpenFilter: () => void;
  onCreateLobby: () => void;
  hasActiveFilters: boolean;
  currentLang: Language;
}

export const PlayBottomPanel: React.FC<PlayBottomPanelProps> = ({
  playScope,
  onSelectScope,
  onOpenFilter,
  onCreateLobby,
  hasActiveFilters,
  currentLang,
}) => {
  const t = translations[currentLang];

  return (
    <div className="shrink-0 w-full bg-background border-t border-border z-20 px-4 py-3 flex items-center gap-3">
      {/* Segmented Switch: Все | Мои */}
      <div className="flex-1 min-w-0 grid grid-cols-2 h-9 rounded-[10px] border border-border overflow-hidden divide-x divide-border bg-background">
        <button
          type="button"
          data-testid="play-scope-all"
          onClick={() => onSelectScope('all')}
          className={`h-full px-2.5 flex items-center justify-center text-sm font-medium transition-colors cursor-pointer truncate ${
            playScope === 'all'
              ? 'bg-emerald-tint text-brand-dark'
              : 'bg-background text-foreground hover:bg-secondary/60'
          }`}
          aria-pressed={playScope === 'all'}
        >
          {t.play.all}
        </button>

        <button
          type="button"
          data-testid="play-scope-my"
          onClick={() => onSelectScope('my')}
          className={`h-full px-2.5 flex items-center justify-center text-sm font-medium transition-colors cursor-pointer truncate ${
            playScope === 'my'
              ? 'bg-emerald-tint text-brand-dark'
              : 'bg-background text-foreground hover:bg-secondary/60'
          }`}
          aria-pressed={playScope === 'my'}
        >
          {t.play.my}
        </button>
      </div>

      {/* Filter Icon Button */}
      <Button
        type="button"
        variant="secondary"
        size="icon"
        data-testid="play-filter-btn"
        onClick={onOpenFilter}
        className={`h-9 w-9 rounded-[10px] shrink-0 shadow-none ${
          hasActiveFilters
            ? 'bg-mint-surface text-brand-dark hover:bg-mint-surface/80'
            : 'bg-secondary text-foreground hover:bg-secondary/80'
        }`}
        aria-label={t.play.filterTitle}
        title={t.play.filterTitle}
      >
        <ListFilter className="w-4 h-4" />
      </Button>

      {/* Primary Create Button */}
      <Button
        type="button"
        data-testid="play-create-btn"
        onClick={onCreateLobby}
        className="h-9 w-[96px] px-2.5 rounded-[10px] shrink-0 bg-primary hover:bg-primary/90 text-primary-foreground text-sm font-medium gap-1 shadow-none"
      >
        <Plus className="w-4 h-4 shrink-0" />
        <span>{t.play.create}</span>
      </Button>
    </div>
  );
};
