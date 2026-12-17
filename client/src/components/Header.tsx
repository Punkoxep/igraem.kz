/**
 * @file Header.tsx
 * @description Top application navigation bar strictly matching Figma #4019:21828 (logo + city selector).
 */
import React, { useMemo, useState } from 'react';
import { ChevronDown, Check, Search, LocateFixed, Loader2, X } from 'lucide-react';
import { CityName, PublicCity } from '../types';
import { Language, translations } from '../i18n/translations';
import { getCitySearchHaystack, localizeCityName, normalizeCitySearchQuery } from '../i18n/helpers';
import { CITY_TRANSLATIONS } from '../i18n/matchers';
import { Logo } from './Logo';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

interface HeaderProps {
  currentCity: CityName;
  cities?: PublicCity[];
  onSelectCity: (city: CityName) => void;
  onDetectCityByGps?: () => Promise<void> | void;
  isDetectingCity?: boolean;
  currentLang: Language;
  onOpenLobby?: (lobbyId: string) => void;
  onOpenTournaments?: () => void;
}

const FALLBACK_CITY_ITEMS = [
  { key: 'temirtau', name: CITY_TRANSLATIONS.temirtau.ru, slug: 'temirtau' },
];

export const Header: React.FC<HeaderProps> = ({
  currentCity,
  cities,
  onSelectCity,
  onDetectCityByGps,
  isDetectingCity = false,
  currentLang,
}) => {
  const t = translations[currentLang];
  const [isOpen, setIsOpen] = useState(false);
  const [citySearch, setCitySearch] = useState('');

  const cityItems: { key: string; name: string; slug: string }[] =
    cities && cities.length > 0
      ? cities.map((c) => ({ key: c.id || c.slug, name: c.name, slug: c.slug }))
      : FALLBACK_CITY_ITEMS;

  const filteredCities = useMemo(() => {
    const q = normalizeCitySearchQuery(citySearch);
    if (!q) return cityItems;
    return cityItems.filter((c) => getCitySearchHaystack(c).includes(q));
  }, [cityItems, citySearch]);

  return (
    <header className="shrink-0 w-full max-w-full relative z-30 px-3 py-3 bg-background flex items-center justify-between gap-2 box-border overflow-visible border-b border-border">
      {/* Brand Logo */}
      <div className="flex items-center shrink-0">
        <Logo size="md" />
      </div>

      {/* City Selector via shadcn DropdownMenu */}
      <DropdownMenu
        open={isOpen}
        onOpenChange={(nextOpen) => {
          setIsOpen(nextOpen);
          if (!nextOpen) {
            setCitySearch('');
          }
        }}
      >
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            data-testid="city-selector-trigger"
            className="h-7 px-2.5 rounded-[6px] text-xs font-medium flex items-center gap-1 whitespace-nowrap shrink-0 bg-secondary hover:bg-secondary/80 text-foreground border-0 shadow-none"
            title={t.selectCityTitle}
          >
            <span>{localizeCityName(currentCity, currentLang)}</span>
            <ChevronDown className="w-3.5 h-3.5 text-muted-foreground" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          sideOffset={6}
          collisionPadding={8}
          data-testid="city-dropdown"
          className="w-64 max-w-[calc(100vw-24px)] rounded-xl border border-border bg-popover p-1.5 shadow-lg z-[9999]"
        >
          {onDetectCityByGps && (
            <button
              type="button"
              data-testid="city-gps-detect-btn"
              disabled={isDetectingCity}
              onClick={async () => {
                await onDetectCityByGps();
                setIsOpen(false);
              }}
              className="w-full flex items-center gap-2 px-2.5 py-2 mb-1.5 text-xs font-medium rounded-lg bg-mint-surface text-brand-dark hover:bg-mint-surface/80 disabled:opacity-60 transition-colors cursor-pointer"
            >
              {isDetectingCity ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-primary shrink-0" />
              ) : (
                <LocateFixed className="w-3.5 h-3.5 text-primary shrink-0" />
              )}
              <span className="truncate">
                {isDetectingCity ? t.detectingCityGps : t.detectCityByGps}
              </span>
            </button>
          )}

          <div className="px-1 pb-1.5">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <Input
                type="text"
                data-testid="city-search-input"
                value={citySearch}
                onChange={(e) => setCitySearch(e.target.value)}
                onKeyDown={(e) => e.stopPropagation()}
                placeholder={t.searchCityPlaceholder}
                className="h-8 pl-8 pr-7 text-xs bg-background border-border rounded-lg"
              />
              {citySearch && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setCitySearch('');
                  }}
                  aria-label={t.clearSearchAria}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          <DropdownMenuLabel className="px-2.5 py-1 text-[10px] uppercase font-bold tracking-wider text-muted-foreground">
            {t.selectCity}
          </DropdownMenuLabel>
          <DropdownMenuSeparator />

          <div
            data-testid="city-options-list"
            className="max-h-[min(320px,55vh)] overflow-y-auto overscroll-contain space-y-0.5 pr-0.5"
          >
            {filteredCities.length === 0 ? (
              <div className="px-2.5 py-4 text-center text-xs text-muted-foreground">
                {t.cityNotFound}
              </div>
            ) : (
              filteredCities.map((city) => {
                const isSelected =
                  currentCity === city.name ||
                  localizeCityName(currentCity, currentLang) === localizeCityName(city, currentLang);
                return (
                  <DropdownMenuItem
                    key={city.key}
                    data-testid={`city-option-${city.slug}`}
                    onSelect={() => {
                      onSelectCity(city.name);
                      setIsOpen(false);
                    }}
                    className={`flex items-center justify-between px-2.5 py-2 text-xs font-medium rounded-lg cursor-pointer ${
                      isSelected
                        ? 'bg-mint-surface text-brand-dark font-semibold focus:bg-mint-surface focus:text-brand-dark'
                        : 'text-foreground'
                    }`}
                  >
                    <span className="truncate">{localizeCityName(city, currentLang)}</span>
                    {isSelected && <Check className="w-3.5 h-3.5 text-primary shrink-0" />}
                  </DropdownMenuItem>
                );
              })
            )}
          </div>
        </DropdownMenuContent>
      </DropdownMenu>
    </header>
  );
};
