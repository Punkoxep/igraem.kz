/**
 * @file GroundsBottomPanel.tsx
 * @description Bottom upper panel strictly matching Figma #4029:27678 & #4036:3197: Search + Карта/Площадки | Мои Брони + Filter.
 */
import React, { useState } from 'react';
import { Search, ListFilter, X } from 'lucide-react';
import { ActiveTab } from '../types';
import { Language, translations } from '../i18n/translations';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

interface GroundsBottomPanelProps {
  activeTab: ActiveTab;
  groundsViewMode?: 'map' | 'list';
  onSelectTab: (tab: ActiveTab) => void;
  bookingsCount?: number;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  onOpenFilters: () => void;
  hasActiveFilters: boolean;
  currentLang: Language;
}

export const GroundsBottomPanel: React.FC<GroundsBottomPanelProps> = ({
  activeTab,
  groundsViewMode = 'map',
  onSelectTab,
  searchQuery,
  onSearchChange,
  onOpenFilters,
  hasActiveFilters,
  currentLang,
}) => {
  const t = translations[currentLang];
  const [isSearchOpen, setIsSearchOpen] = useState(false);

  const isGroundsActive = activeTab === 'map';
  const isBookingsActive = activeTab === 'bookings';
  const leftLabel = activeTab === 'map' && groundsViewMode === 'map' ? t.mapView : t.groundsToggle;

  return (
    <div className="shrink-0 w-full bg-background border-t border-border z-20">
      {/* Collapsible Inline Search Input */}
      {isSearchOpen && (
        <div className="px-4 pt-2.5 pb-1 flex items-center gap-2 border-b border-border bg-secondary/40 animate-fade-in">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <Input
              type="text"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder={t.searchSchoolsPlaceholder}
              className="h-9 pl-9 pr-8 bg-background border-border rounded-[10px] text-sm"
              autoFocus
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => onSearchChange('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer"
                aria-label="Очистить поиск"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              onSearchChange('');
              setIsSearchOpen(false);
            }}
            className="h-9 px-2.5 text-xs text-muted-foreground hover:text-foreground shrink-0"
          >
            {t.close}
          </Button>
        </div>
      )}

      {/* Figma Upper Panel: Search icon | Toggle | Filter icon */}
      <div className="px-4 py-3 flex items-center gap-3">
        <Button
          type="button"
          variant="secondary"
          size="icon"
          onClick={() => {
            if (!isGroundsActive) {
              onSelectTab('map');
            }
            setIsSearchOpen((prev) => !prev);
          }}
          className={`h-9 w-9 rounded-[10px] shrink-0 shadow-none ${
            isSearchOpen || searchQuery.trim().length > 0
              ? 'bg-mint-surface text-brand-dark hover:bg-mint-surface/80'
              : 'bg-secondary text-foreground hover:bg-secondary/80'
          }`}
          aria-label="Поиск площадок"
          title="Поиск площадок"
        >
          <Search className="w-4 h-4" />
        </Button>

        {/* Center Segmented Switch: Карта/Площадки | Мои Брони */}
        <div className="flex-1 min-w-0 grid grid-cols-2 h-9 rounded-[10px] border border-border overflow-hidden divide-x divide-border bg-background">
          <button
            type="button"
            onClick={() => onSelectTab('map')}
            className={`h-full px-2.5 flex items-center justify-center text-sm font-medium transition-colors cursor-pointer truncate ${
              isGroundsActive
                ? 'bg-emerald-tint text-brand-dark'
                : 'bg-background text-foreground hover:bg-secondary/60'
            }`}
            aria-pressed={isGroundsActive}
          >
            {leftLabel}
          </button>

          <button
            type="button"
            onClick={() => onSelectTab('bookings')}
            className={`h-full px-2.5 flex items-center justify-center text-sm font-medium transition-colors cursor-pointer truncate ${
              isBookingsActive
                ? 'bg-emerald-tint text-brand-dark'
                : 'bg-background text-foreground hover:bg-secondary/60'
            }`}
            aria-pressed={isBookingsActive}
          >
            <span className="truncate">{t.myBookingsToggle}</span>
          </button>
        </div>

        <Button
          type="button"
          variant="secondary"
          size="icon"
          onClick={onOpenFilters}
          className={`h-9 w-9 rounded-[10px] shrink-0 shadow-none ${
            hasActiveFilters
              ? 'bg-mint-surface text-brand-dark hover:bg-mint-surface/80'
              : 'bg-secondary text-foreground hover:bg-secondary/80'
          }`}
          aria-label="Фильтры площадок"
          title="Фильтры площадок"
        >
          <ListFilter className="w-4 h-4" />
        </Button>
      </div>
    </div>
  );
};
