/**
 * @file GroundsListView.tsx
 * @description Scrollable venue list screen strictly matching Figma #4029:28191 (count header, sort selector, rows, centered Карта pill).
 */
import React, { useMemo, useState } from 'react';
import { ChevronDown, Check, Map as MapIcon, MapPinOff } from 'lucide-react';
import { Venue } from '../types';
import { Language, translations } from '../i18n/translations';
import { formatGroundsCount, formatTemplate, getIntlLocale } from '../i18n/helpers';
import { SCHOOL_DAY_SIX_DAY_CODES, SCHOOL_DAY_VACATION_CODES } from '../i18n/matchers';
import { getSportIcon, getSportLabel } from '../config/sports';
import { calculateDistanceMeters, formatDistance } from '../utils/geo';
import { getKazakhstanDateString } from '../utils/date';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

export type GroundsSortOption = 'distance' | 'name' | 'slots';

interface GroundsListViewProps {
  venues: Venue[];
  userCoords: { lat: number; lng: number } | null;
  selectedDateStr: string;
  favoriteIds?: string[];
  cityGroundsCount?: number;
  onGoToPlay?: () => void;
  onSelectVenue: (venue: Venue) => void;
  onSwitchToMap: () => void;
  currentLang: Language;
}

function toMinutes(timeStr: string): number {
  const [h, m] = (timeStr || '00:00').split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

function getVenueAvailabilitySummary(
  venue: Venue,
  selectedDateStr: string
): { freeCount: number; nearestTime: string | null } {
  const now = new Date();
  const todayStr = getKazakhstanDateString(now);
  const isToday = selectedDateStr === todayStr;
  const currentMin = now.getHours() * 60 + now.getMinutes();

  const isSchoolCourt = venue.isSchoolCourt !== false;
  const schoolStartMin = toMinutes(venue.schoolHoursStart || '08:00');
  const schoolEndMin = toMinutes(venue.schoolHoursEnd || '17:00');
  const sDays = (venue.schoolDays || '5-day').toUpperCase();

  const [dY, dM, dD] = selectedDateStr.split('-').map(Number);
  const dayOfWeek = new Date(dY, (dM || 1) - 1, dD || 1).getDay();

  let isSchoolDay = false;
  if (isSchoolCourt) {
    if (SCHOOL_DAY_VACATION_CODES.has(sDays)) {
      isSchoolDay = false;
    } else if (sDays === '7-DAY' || sDays === 'ALL' || sDays === 'EVERYDAY') {
      isSchoolDay = true;
    } else if (SCHOOL_DAY_SIX_DAY_CODES.has(sDays)) {
      isSchoolDay = dayOfWeek >= 1 && dayOfWeek <= 6;
    } else {
      isSchoolDay = dayOfWeek >= 1 && dayOfWeek <= 5;
    }
  }

  const occupied = venue.occupiedSlots || [];
  let freeCount = 0;
  let nearestTime: string | null = null;

  for (let h = 8; h <= 21; h++) {
    const sMin = h * 60;
    const eMin = (h + 1) * 60;

    if (isToday && sMin < currentMin - 15) continue;
    if (isSchoolCourt && isSchoolDay && sMin < schoolEndMin && eMin > schoolStartMin) continue;

    const hasBookingConflict = occupied.some((b) => {
      if (b.booking_date && b.booking_date !== selectedDateStr) return false;
      const bStart = toMinutes(b.start_time);
      const bEnd = toMinutes(b.end_time);
      return sMin < bEnd && eMin > bStart;
    });

    if (!hasBookingConflict) {
      freeCount++;
      if (!nearestTime) {
        nearestTime = `${String(h).padStart(2, '0')}:00`;
      }
    }
  }

  return { freeCount, nearestTime };
}

export const GroundsListView: React.FC<GroundsListViewProps> = ({
  venues,
  userCoords,
  selectedDateStr,
  cityGroundsCount,
  onGoToPlay,
  onSelectVenue,
  onSwitchToMap,
  currentLang,
}) => {
  const t = translations[currentLang];
  const [sortBy, setSortBy] = useState<GroundsSortOption>('distance');

  const sortLabels: Record<GroundsSortOption, string> = {
    distance: t.sortByDistance,
    name: t.sortByName,
    slots: t.sortBySlots,
  };

  const enrichedVenues = useMemo(() => {
    const list = venues.map((venue) => {
      const distanceMeters =
        userCoords && venue.lat && venue.lng
          ? calculateDistanceMeters(userCoords.lat, userCoords.lng, venue.lat, venue.lng)
          : null;
      const availability = getVenueAvailabilitySummary(venue, selectedDateStr);
      return {
        venue,
        distanceMeters,
        availability,
      };
    });

    list.sort((a, b) => {
      const intlLoc = getIntlLocale(currentLang);
      if (sortBy === 'name') {
        return a.venue.title.localeCompare(b.venue.title, intlLoc);
      }
      if (sortBy === 'slots') {
        return b.availability.freeCount - a.availability.freeCount;
      }
      if (a.distanceMeters !== null && b.distanceMeters !== null) {
        return a.distanceMeters - b.distanceMeters;
      }
      if (a.distanceMeters !== null) return -1;
      if (b.distanceMeters !== null) return 1;
      return a.venue.title.localeCompare(b.venue.title, intlLoc);
    });

    return list;
  }, [venues, userCoords, selectedDateStr, sortBy, currentLang]);

  return (
    <div className="relative flex-1 flex flex-col min-h-0 bg-secondary w-full overflow-hidden">
      {/* Header Row matching Figma #4036:3410 */}
      <div className="shrink-0 bg-background border-b border-border p-4 flex items-center justify-between gap-2">
        <h2 className="text-lg font-semibold text-foreground tracking-tight leading-7">
          {formatGroundsCount(enrichedVenues.length, currentLang)}
        </h2>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 px-2.5 rounded-[6px] text-xs font-medium flex items-center gap-1 border-border bg-background shadow-none"
              data-testid="grounds-sort-trigger"
            >
              <span>{sortLabels[sortBy]}</span>
              <ChevronDown className="w-3.5 h-3.5 text-muted-foreground" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            sideOffset={6}
            collisionPadding={8}
            className="w-48 rounded-xl border border-border bg-popover p-1.5 shadow-lg z-[9999]"
          >
            {(['distance', 'name', 'slots'] as GroundsSortOption[]).map((option) => (
              <DropdownMenuItem
                key={option}
                onSelect={() => setSortBy(option)}
                className={`flex items-center justify-between px-2.5 py-2 text-xs font-medium rounded-lg cursor-pointer ${
                  sortBy === option
                    ? 'bg-mint-surface text-brand-dark font-semibold focus:bg-mint-surface focus:text-brand-dark'
                    : 'text-foreground'
                }`}
              >
                <span>{sortLabels[option]}</span>
                {sortBy === option && <Check className="w-3.5 h-3.5 text-primary" />}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {/* Venues List */}
      <div className="flex-1 overflow-y-auto divide-y divide-border pb-20">
        {enrichedVenues.length === 0 ? (
          <div className="p-4">
            {cityGroundsCount === 0 ? (
              <div
                data-testid="city-no-grounds-card"
                className="bg-background rounded-2xl border border-border p-6 text-center space-y-3 shadow-xs"
              >
                <MapPinOff className="w-10 h-10 text-muted-foreground/50 mx-auto stroke-[1.5]" />
                <div className="space-y-1">
                  <p className="text-sm font-semibold text-foreground">
                    {t.noOfficialGroundsTitle}
                  </p>
                  <p className="text-xs text-muted-foreground max-w-xs mx-auto leading-relaxed">
                    {t.noOfficialGroundsDesc}
                  </p>
                </div>
                {onGoToPlay && (
                  <Button
                    type="button"
                    data-testid="city-no-grounds-play-btn"
                    onClick={onGoToPlay}
                    className="h-9 px-4 rounded-[10px] bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-semibold shadow-none"
                  >
                    {t.goToPlaySection}
                  </Button>
                )}
              </div>
            ) : (
              <div className="bg-background rounded-xl border border-border p-8 text-center space-y-2 shadow-xs">
                <MapPinOff className="w-10 h-10 text-muted-foreground/50 mx-auto stroke-[1.5]" />
                <p className="text-sm font-semibold text-foreground">
                  {t.noGroundsTitle}
                </p>
                <p className="text-xs text-muted-foreground max-w-xs mx-auto">
                  {t.noGroundsHint}
                </p>
              </div>
            )}
          </div>
        ) : (
          enrichedVenues.map(({ venue, distanceMeters, availability }) => {
            const sportLabel = `${getSportIcon(venue.sport)} ${getSportLabel(venue.sport, undefined, currentLang)}`;
            const availLabel =
              availability.freeCount > 0 && availability.nearestTime
                ? formatTemplate(t.nearestSlotTemplate, {
                    time: availability.nearestTime,
                    count: availability.freeCount,
                  })
                : t.noFreeSlots;

            return (
              <button
                key={venue.id}
                type="button"
                onClick={() => onSelectVenue(venue)}
                className="w-full text-left bg-background hover:bg-secondary/50 px-4 py-2 pb-3 transition-colors cursor-pointer block focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <div className="flex items-center gap-1.5 flex-wrap mb-0.5">
                  <Badge
                    variant="secondary"
                    className="rounded-full px-2 py-0.5 text-xs font-normal border-0"
                  >
                    {sportLabel}
                  </Badge>

                  <Badge
                    className={`rounded-full px-2 py-0.5 text-xs font-medium border-0 ${
                      availability.freeCount > 0
                        ? 'bg-mint-surface text-brand-dark'
                        : 'bg-secondary text-muted-foreground'
                    }`}
                  >
                    {availLabel}
                  </Badge>
                </div>

                <h3 className="text-base font-semibold text-foreground leading-6">
                  {venue.title}
                </h3>

                <p className="text-sm text-muted-foreground leading-5 truncate">
                  {venue.address}
                  {distanceMeters !== null ? ` • ${formatDistance(distanceMeters, currentLang)}` : ''}
                </p>
              </button>
            );
          })
        )}
      </div>

      {/* Centered Floating Map Button matching Figma #4103:3815 */}
      <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-20 pointer-events-auto">
        <Button
          type="button"
          variant="outline"
          onClick={onSwitchToMap}
          className="h-9 w-[96px] px-2.5 rounded-[10px] bg-background hover:bg-secondary border-border shadow-sm text-sm font-medium text-foreground gap-1"
        >
          <MapIcon className="w-4 h-4 shrink-0" />
          <span>{t.mapView}</span>
        </Button>
      </div>
    </div>
  );
};
