/**
 * @file BottomNav.tsx
 * @description Bottom navigation bar strictly matching Figma bottom_bar (#4003:21359) with 4 tabs: Площадки, Сыграем, Турниры, Профиль.
 */
import React from 'react';
import { MapPin, Swords, Trophy, User } from 'lucide-react';
import { ActiveTab } from '../types';
import { Language, translations } from '../i18n/translations';

interface BottomNavProps {
  activeTab: ActiveTab;
  onTabChange: (tab: ActiveTab) => void;
  onOpenTournaments?: () => void;
  isTournamentsOpen?: boolean;
  bookingsCount?: number;
  requestsCount?: number;
  favoritesCount?: number;
  currentLang: Language;
  isPickingMapPoint?: boolean;
}

export const BottomNav: React.FC<BottomNavProps> = ({
  activeTab,
  onTabChange,
  onOpenTournaments,
  isTournamentsOpen = false,
  currentLang,
  isPickingMapPoint,
}) => {
  if (isPickingMapPoint) return null;

  const t = translations[currentLang];

  const items = [
    {
      id: 'grounds',
      label: t.groundsToggle,
      icon: MapPin,
      isActive: (activeTab === 'map' || activeTab === 'bookings') && !isTournamentsOpen,
      onClick: () => onTabChange('map'),
    },
    {
      id: 'play',
      label: currentLang === 'kk' ? 'Ойнайық' : currentLang === 'en' ? 'Play' : 'Сыграем',
      icon: Swords,
      isActive: activeTab === 'requests' && !isTournamentsOpen,
      onClick: () => onTabChange('requests'),
    },
    {
      id: 'tournaments',
      label: t.tournamentsShort,
      icon: Trophy,
      isActive: isTournamentsOpen,
      onClick: () => {
        if (onOpenTournaments) {
          onOpenTournaments();
        }
      },
    },
    {
      id: 'profile',
      label: t.navProfile,
      icon: User,
      isActive: activeTab === 'profile' && !isTournamentsOpen,
      onClick: () => onTabChange('profile'),
    },
  ];

  return (
    <nav className="shrink-0 w-full relative z-30 bg-background border-t border-border p-1.5 grid grid-cols-4 gap-0">
      {items.map((item) => {
        const Icon = item.icon;
        return (
          <button
            key={item.id}
            type="button"
            onClick={item.onClick}
            className={`flex flex-col items-center justify-center gap-0.5 w-full py-1.5 px-1 rounded-[10px] transition-colors duration-150 cursor-pointer ${
              item.isActive
                ? 'bg-mint-surface text-brand-dark'
                : 'text-nav-inactive hover:text-foreground'
            }`}
            aria-current={item.isActive ? 'page' : undefined}
          >
            <Icon
              className={`w-6 h-6 shrink-0 transition-colors ${
                item.isActive ? 'text-brand-dark stroke-[2px]' : 'text-nav-inactive stroke-[1.8px]'
              }`}
            />
            <span
              className={`text-xs leading-4 font-medium tracking-tight text-center truncate w-full ${
                item.isActive ? 'text-brand-dark' : 'text-nav-inactive'
              }`}
            >
              {item.label}
            </span>
          </button>
        );
      })}
    </nav>
  );
};
