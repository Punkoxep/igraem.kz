/**
 * @file GroundsBottomPanel.tsx
 * @description Bottom upper panel strictly matching Figma #4029:27678 & #4036:3197: Search + Карта/Площадки | Мои Брони + Filter.
 */
import React, { useMemo, useState } from 'react';
import { Search, ListFilter, X, MapPin } from 'lucide-react';
import { ActiveTab, SportType, Venue } from '../types';
import { Language, translations } from '../i18n/translations';
import { getSportIcon } from '../config/sports';
import { searchGroundsWithFallback } from '../utils/searchGrounds';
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
  venues?: Venue[];
  filteredVenues?: Venue[];
  selectedSport?: SportType;
  onResetSportFilter?: () => void;
  onSelectSearchResult?: (venue: Venue, resetSport: boolean) => void;
  showCityNoGroundsBanner?: boolean;
  onGoToPlay?: () => void;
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
  venues = [],
  filteredVenues = [],
  selectedSport = 'all',
  onResetSportFilter,
  onSelectSearchResult,
  showCityNoGroundsBanner = false,
  onGoToPlay,
}) => {
  const t = translations[currentLang];
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [isSuggestionsDismissed, setIsSuggestionsDismissed] = useState(false);

  const isGroundsActive = activeTab === 'map';
  const isBookingsActive = activeTab === 'bookings';
  const leftLabel = activeTab === 'map' && groundsViewMode === 'map' ? t.mapView : t.groundsToggle;

  const searchResult = useMemo(
    () =>
      searchGroundsWithFallback({
        query: searchQuery,
        filteredVenues,
        cityVenues: venues,
        activeSport: selectedSport,
      }),
    [searchQuery, filteredVenues, venues, selectedSport]
  );

  const showSuggestions =
    isSearchOpen && searchQuery.trim().length > 0 && !isSuggestionsDismissed;

  return (
    <div className="relative shrink-0 w-full bg-background border-t border-border z-20">
      {showCityNoGroundsBanner && activeTab === 'map' && groundsViewMode === 'map' && !isSearchOpen && (
        <div
          data-testid="city-no-grounds-banner"
          className="px-4 py-2.5 bg-mint-surface/70 border-b border-primary/15 flex items-center justify-between gap-3"
        >
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold text-brand-dark leading-snug">
              {t.noOfficialGroundsTitle}
            </p>
            <p
              data-testid="city-no-grounds-banner-desc"
              className="text-[11px] text-brand-dark/80 leading-snug mt-0.5"
            >
              {t.noOfficialGroundsBannerDesc}
            </p>
          </div>
          {onGoToPlay && (
            <Button
              type="button"
              size="sm"
              data-testid="city-no-grounds-play-btn"
              onClick={onGoToPlay}
              className="h-8 px-3 rounded-[10px] bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-semibold shrink-0 whitespace-nowrap shadow-none"
            >
              {t.goToPlayShortBtn}
            </Button>
          )}
        </div>
      )}

      {/* Dropdown Suggestions Above Search Input */}
      {showSuggestions && (
        <div className="absolute bottom-full left-0 right-0 px-4 pb-2 z-30 pointer-events-auto">
          <div
            data-testid="grounds-search-dropdown"
            role="listbox"
            aria-label={t.searchResultsLabel}
            className="w-full max-h-[260px] overflow-y-auto bg-white border border-border rounded-2xl shadow-lg divide-y divide-border animate-fade-in"
          >
            {searchResult.isFallbackAllSports && (
              <div className="px-3.5 py-2 bg-mint-surface flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-brand-dark truncate">
                  {t.searchHiddenBySportHint}
                </span>
                {onResetSportFilter && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    data-testid="search-reset-sport-btn"
                    onClick={() => onResetSportFilter()}
                    className="h-7 px-2.5 rounded-[10px] text-xs border-primary/30 bg-white text-brand-dark hover:bg-secondary/60 shrink-0 shadow-none"
                  >
                    {t.searchResetSportFilter}
                  </Button>
                )}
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
                    data-testid="ground-search-item"
                    data-venue-id={venue.id}
                    onClick={() => {
                      setIsSuggestionsDismissed(true);
                      onSelectSearchResult?.(venue, searchResult.isFallbackAllSports);
                    }}
                    className="w-full px-3.5 py-2.5 text-left hover:bg-secondary/70 transition-colors flex items-center justify-between gap-3 cursor-pointer"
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
                          className="inline-flex items-center justify-center w-7 h-7 rounded-[10px] bg-secondary text-[15px] leading-none shrink-0"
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
                data-testid="grounds-search-empty"
                className="px-4 py-5 text-center space-y-1.5"
              >
                <Search className="w-5 h-5 mx-auto text-muted-foreground" />
                <div className="text-sm font-medium text-foreground">
                  {t.searchGroundsEmpty}
                </div>
                <div className="text-xs text-muted-foreground">
                  {t.searchGroundsEmptyHint}
                </div>
                {selectedSport !== 'all' && onResetSportFilter && (
                  <div className="pt-1">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      data-testid="search-empty-reset-sport-btn"
                      onClick={() => onResetSportFilter()}
                      className="h-8 px-3 rounded-[10px] text-xs border-border bg-background text-foreground hover:bg-secondary/70 shadow-none"
                    >
                      {t.searchResetSportFilter}
                    </Button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Collapsible Inline Search Input */}
      {isSearchOpen && (
        <div className="px-4 pt-2.5 pb-1 flex items-center gap-2 border-b border-border bg-secondary/40 animate-fade-in">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <Input
              type="text"
              data-testid="grounds-search-input"
              value={searchQuery}
              onFocus={() => setIsSuggestionsDismissed(false)}
              onChange={(e) => {
                setIsSuggestionsDismissed(false);
                onSearchChange(e.target.value);
              }}
              placeholder={t.searchSchoolsPlaceholder}
              className="h-9 pl-9 pr-8 bg-background border-border rounded-[10px] text-sm"
              autoFocus
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => {
                  setIsSuggestionsDismissed(false);
                  onSearchChange('');
                }}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer"
                aria-label={t.clearSearchAria}
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            data-testid="grounds-search-close"
            onClick={() => {
              onSearchChange('');
              setIsSuggestionsDismissed(false);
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
            setIsSuggestionsDismissed(false);
            setIsSearchOpen((prev) => !prev);
          }}
          className={`h-9 w-9 rounded-[10px] shrink-0 shadow-none ${
            isSearchOpen || searchQuery.trim().length > 0
              ? 'bg-mint-surface text-brand-dark hover:bg-mint-surface/80'
              : 'bg-secondary text-foreground hover:bg-secondary/80'
          }`}
          aria-label={t.searchGroundsAria}
          title={t.searchGroundsAria}
        >
          <Search className="w-4 h-4" />
        </Button>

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
          aria-label={t.filtersGroundsAria}
          title={t.filtersGroundsAria}
        >
          <ListFilter className="w-4 h-4" />
        </Button>
      </div>
    </div>
  );
};
