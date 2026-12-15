/**
 * @file Header.tsx
 * @description Top application navigation bar strictly matching Figma #4019:21828 (logo + city selector).
 */
import React from 'react';
import { ChevronDown, Check } from 'lucide-react';
import { CityName, PublicCity } from '../types';
import { Language, translations } from '../i18n/translations';
import { localizeCityName } from '../i18n/helpers';
import { Logo } from './Logo';
import { Button } from '@/components/ui/button';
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
  currentLang: Language;
  onOpenLobby?: (lobbyId: string) => void;
  onOpenTournaments?: () => void;
}

const FALLBACK_CITY_ITEMS = [{ key: 'temirtau', name: 'Temirtau', slug: 'temirtau' }];

export const Header: React.FC<HeaderProps> = ({
  currentCity,
  cities,
  onSelectCity,
  currentLang,
}) => {
  const t = translations[currentLang];
  const cityItems: { key: string; name: string; slug: string }[] =
    cities && cities.length > 0
      ? cities.map((c) => ({ key: c.id || c.slug, name: c.name, slug: c.slug }))
      : FALLBACK_CITY_ITEMS;

  return (
    <header className="shrink-0 w-full max-w-full relative z-30 px-3 py-3 bg-background flex items-center justify-between gap-2 box-border overflow-visible border-b border-border">
      {/* Brand Logo */}
      <div className="flex items-center shrink-0">
        <Logo size="md" />
      </div>

      {/* City Selector via shadcn DropdownMenu */}
      <DropdownMenu>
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
          className="w-44 rounded-xl border border-border bg-popover p-1.5 shadow-lg z-[9999]"
        >
          <DropdownMenuLabel className="px-2.5 py-1 text-[10px] uppercase font-bold tracking-wider text-muted-foreground">
            {t.selectCity}
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          {cityItems.map((city) => {
            const isSelected = currentCity === city.name || localizeCityName(currentCity, currentLang) === localizeCityName(city, currentLang);
            return (
              <DropdownMenuItem
                key={city.key}
                data-testid={`city-option-${city.slug}`}
                onSelect={() => onSelectCity(city.name)}
                className={`flex items-center justify-between px-2.5 py-2 text-xs font-medium rounded-lg cursor-pointer ${
                  isSelected
                    ? 'bg-mint-surface text-brand-dark font-semibold focus:bg-mint-surface focus:text-brand-dark'
                    : 'text-foreground'
                }`}
              >
                <span>{localizeCityName(city, currentLang)}</span>
                {isSelected && <Check className="w-3.5 h-3.5 text-primary" />}
              </DropdownMenuItem>
            );
          })}
        </DropdownMenuContent>
      </DropdownMenu>
    </header>
  );
};
