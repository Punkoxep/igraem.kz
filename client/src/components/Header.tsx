/**
 * @file Header.tsx
 * @description Top application navigation bar strictly matching Figma #4019:21828 (logo + city selector).
 */
import React from 'react';
import { ChevronDown, Check } from 'lucide-react';
import { CityName } from '../types';
import { Language, translations } from '../i18n/translations';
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
  onSelectCity: (city: CityName) => void;
  currentLang: Language;
  onOpenLobby?: (lobbyId: string) => void;
  onOpenTournaments?: () => void;
}

const CITIES: CityName[] = ['Темиртау', 'Караганды', 'Астана', 'Алматы'];

export const Header: React.FC<HeaderProps> = ({
  currentCity,
  onSelectCity,
  currentLang,
}) => {
  const t = translations[currentLang];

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
            className="h-7 px-2.5 rounded-[6px] text-xs font-medium flex items-center gap-1 whitespace-nowrap shrink-0 bg-secondary hover:bg-secondary/80 text-foreground border-0 shadow-none"
            title="Выбор города"
          >
            <span>{currentCity}</span>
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
          {CITIES.map((city) => {
            const isSelected = currentCity === city;
            return (
              <DropdownMenuItem
                key={city}
                onSelect={() => onSelectCity(city)}
                className={`flex items-center justify-between px-2.5 py-2 text-xs font-medium rounded-lg cursor-pointer ${
                  isSelected
                    ? 'bg-mint-surface text-brand-dark font-semibold focus:bg-mint-surface focus:text-brand-dark'
                    : 'text-foreground'
                }`}
              >
                <span>{city}</span>
                {isSelected && <Check className="w-3.5 h-3.5 text-primary" />}
              </DropdownMenuItem>
            );
          })}
        </DropdownMenuContent>
      </DropdownMenu>
    </header>
  );
};
