import React, { useState, useMemo, useEffect, useCallback } from 'react';
import { ChevronRight, RotateCcw, Calendar, Clock, Trophy, Key, Loader2, Check, AlertCircle, Users } from 'lucide-react';
import { Booking, PickupLobby } from '../types';
import { formatDateDDMMYYYY } from '../utils/date';
import { isGenericAddress } from '../utils/geo';
import { api, UserProfile, SportEvent } from '../services/api';
import { isFeatureEnabled } from '../config/features';
import { EventDetailModal } from './events/EventDetailModal';
import { getSportConfig, getSportIcon, getSportLabel } from '../config/sports';
import { Language } from '../i18n/translations';
import { useLanguage } from '../i18n/LanguageContext';
import { formatTemplate, getIntlLocale, localizeApiError } from '../i18n/helpers';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';

interface BookingsTabProps {
  bookings: Booking[];
  myLobbies?: PickupLobby[];
  onOpenVenue: (booking: Booking) => void;
  onOpenLobby?: (lobbyId: string) => void;
  onSelectVenueForBooking?: (venueId: string) => void;
  onRefreshBookings?: () => void;
  userProfile?: UserProfile | null;
}

function formatTimeHHMM(iso: string): string {
  try {
    const d = new Date(iso);
    const h = String(d.getHours()).padStart(2, '0');
    const m = String(d.getMinutes()).padStart(2, '0');
    return `${h}:${m}`;
  } catch {
    return iso;
  }
}

function formatSportWithIcon(sport?: string, customSportName?: string | null, lang?: Language): string {
  const icon = getSportIcon(sport);
  const label = getSportLabel(sport, customSportName, lang);
  return `${icon} ${label}`;
}

/**
 * Checks if a booking's end time is in the future.
 */
export const isBookingUpcoming = (b: Booking): boolean => {
  if (b.status === 'completed') return false;

  const now = new Date();
  const times = b.timeSlot ? b.timeSlot.split('–').map((t) => t.trim()) : [];
  const endTimeStr = times[1] || times[0] || '23:59';
  const [endHour, endMin] = endTimeStr.split(':').map(Number);

  // Parse booking date
  let bookingDate = new Date();
  if (b.date && /^\d{4}-\d{2}-\d{2}$/.test(b.date)) {
    const [y, m, d] = b.date.split('-').map(Number);
    bookingDate = new Date(y, m - 1, d);
  } else if (b.date && /^\d{2}\.\d{2}\.\d{4}$/.test(b.date)) {
    const [d, m, y] = b.date.split('.').map(Number);
    bookingDate = new Date(y, m - 1, d);
  }

  bookingDate.setHours(endHour || 0, endMin || 0, 0, 0);

  // If status is active or end time has not passed yet
  return (b.status === 'active' || b.status === 'upcoming') && bookingDate.getTime() > now.getTime();
};

export const BookingsTab: React.FC<BookingsTabProps> = ({
  bookings = [],
  myLobbies = [],
  onOpenVenue,
  onOpenLobby,
  onSelectVenueForBooking,
  userProfile,
}) => {
  const { lang, t } = useLanguage();
  const showEvents = isFeatureEnabled('events_tournaments', userProfile);
  const [activeSubTab, setActiveSubTab] = useState<'upcoming' | 'past' | 'events'>('upcoming');

  const [organizedEvents, setOrganizedEvents] = useState<SportEvent[]>([]);
  const [participatingEvents, setParticipatingEvents] = useState<SportEvent[]>([]);
  const [eventsLoading, setEventsLoading] = useState(false);
  const [unlockingEventId, setUnlockingEventId] = useState<string | null>(null);
  const [unlockToast, setUnlockToast] = useState<{ text: string; type: 'success' | 'error' } | null>(null);
  const [selectedDetailEvent, setSelectedDetailEvent] = useState<SportEvent | null>(null);

  const fetchMyEvents = useCallback(async () => {
    if (!showEvents) return;
    setEventsLoading(true);
    try {
      const [orgRes, partRes] = await Promise.all([
        api.getMyOrganizedEvents(),
        api.getMyParticipatingEvents(),
      ]);
      if (orgRes.success && orgRes.data) {
        setOrganizedEvents(orgRes.data);
      }
      if (partRes.success && partRes.data) {
        setParticipatingEvents(partRes.data);
      }
    } catch (err) {
      console.warn('[BookingsTab] Error fetching my events:', err);
    } finally {
      setEventsLoading(false);
    }
  }, [showEvents]);

  useEffect(() => {
    if (showEvents && activeSubTab === 'events') {
      fetchMyEvents();
    }
  }, [showEvents, activeSubTab, fetchMyEvents]);

  // Deduplicate: set of booking IDs linked to any pickup lobby
  const lobbyBookingIds = useMemo(() => {
    const ids = new Set<string>();
    myLobbies.forEach((l) => {
      if (l.bookingId) ids.add(l.bookingId);
    });
    bookings.forEach((b) => {
      if (b.pickupLobby?.id || b.lobbyId) ids.add(b.id);
    });
    return ids;
  }, [myLobbies, bookings]);

  // Standalone personal bookings
  const standaloneBookings = useMemo(() => {
    return bookings.filter((b) => !lobbyBookingIds.has(b.id) && !b.pickupLobby?.id && !b.lobbyId);
  }, [bookings, lobbyBookingIds]);

  const upcomingActivities = useMemo(() => {
    const nowMs = Date.now();
    const items: Array<{
      type: 'BOOKING' | 'LOBBY';
      id: string;
      booking?: Booking;
      lobby?: PickupLobby;
      isActive: boolean;
      sortTime: number;
    }> = [];

    // Add standalone personal bookings
    standaloneBookings.filter(isBookingUpcoming).forEach((b) => {
      const times = b.timeSlot ? b.timeSlot.split('–').map((t) => t.trim()) : [];
      const [startHour, startMin] = (times[0] || '18:00').split(':').map(Number);
      let bDate = new Date();
      if (b.date && /^\d{4}-\d{2}-\d{2}$/.test(b.date)) {
        const [y, m, d] = b.date.split('-').map(Number);
        bDate = new Date(y, m - 1, d);
      } else if (b.date && /^\d{2}\.\d{2}\.\d{4}$/.test(b.date)) {
        const [d, m, y] = b.date.split('.').map(Number);
        bDate = new Date(y, m - 1, d);
      }
      const startMs = new Date(bDate).setHours(startHour || 0, startMin || 0, 0, 0);
      const isActive = b.isOpened || b.status === 'active';

      items.push({
        type: 'BOOKING',
        id: `booking-${b.id}`,
        booking: b,
        isActive,
        sortTime: startMs,
      });
    });

    // Add upcoming lobbies
    myLobbies.forEach((l) => {
      const startMs = new Date(l.startTime).getTime();
      const endMs = new Date(l.endTime).getTime();
      const isPast = l.status === 'COMPLETED' || l.status === 'CANCELLED' || endMs <= nowMs;
      if (!isPast) {
        const isActive = (l.status === 'OPEN' || l.status === 'FULL') && nowMs >= startMs - 10 * 60 * 1000 && nowMs <= endMs;
        items.push({
          type: 'LOBBY',
          id: `lobby-${l.id}`,
          lobby: l,
          isActive,
          sortTime: startMs,
        });
      }
    });

    return items.sort((a, b) => {
      if (a.isActive && !b.isActive) return -1;
      if (!a.isActive && b.isActive) return 1;
      return a.sortTime - b.sortTime;
    });
  }, [standaloneBookings, myLobbies]);

  const pastActivities = useMemo(() => {
    const nowMs = Date.now();
    const items: Array<{
      type: 'BOOKING' | 'LOBBY';
      id: string;
      booking?: Booking;
      lobby?: PickupLobby;
      sortTime: number;
    }> = [];

    // Standalone past bookings
    standaloneBookings.filter((b) => !isBookingUpcoming(b)).forEach((b) => {
      let bDate = new Date();
      if (b.date && /^\d{4}-\d{2}-\d{2}$/.test(b.date)) {
        const [y, m, d] = b.date.split('-').map(Number);
        bDate = new Date(y, m - 1, d);
      } else if (b.date && /^\d{2}\.\d{2}\.\d{4}$/.test(b.date)) {
        const [d, m, y] = b.date.split('.').map(Number);
        bDate = new Date(y, m - 1, d);
      }
      items.push({
        type: 'BOOKING',
        id: `booking-${b.id}`,
        booking: b,
        sortTime: bDate.getTime(),
      });
    });

    // Past lobbies
    myLobbies.forEach((l) => {
      const endMs = new Date(l.endTime).getTime();
      const isPast = l.status === 'COMPLETED' || l.status === 'CANCELLED' || endMs <= nowMs;
      if (isPast) {
        items.push({
          type: 'LOBBY',
          id: `lobby-${l.id}`,
          lobby: l,
          sortTime: endMs,
        });
      }
    });

    return items.sort((a, b) => b.sortTime - a.sortTime);
  }, [standaloneBookings, myLobbies]);

  const totalEventsCount = organizedEvents.length + participatingEvents.length;

  const handleUnlockEvent = async (eventId: string) => {
    setUnlockingEventId(eventId);
    setUnlockToast(null);
    const sendUnlock = async (coords?: { latitude: number; longitude: number }) => {
      try {
        const res = await api.unlockEventLock(
          coords ? { eventId, latitude: coords.latitude, longitude: coords.longitude } : { eventId }
        );
        if (res.success) {
          setUnlockToast({ text: localizeApiError(res.message, lang, t.bookingMod.lockUnlockedSuccess), type: 'success' });
        } else {
          setUnlockToast({ text: localizeApiError(res.message, lang, t.app.unlockFailed), type: 'error' });
        }
      } catch (err: any) {
        setUnlockToast({ text: localizeApiError(err.message, lang, t.bookingMod.lockNetworkError), type: 'error' });
      } finally {
        setUnlockingEventId(null);
        setTimeout(() => setUnlockToast(null), 5000);
      }
    };

    if (typeof navigator !== 'undefined' && navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (pos) => sendUnlock({ latitude: pos.coords.latitude, longitude: pos.coords.longitude }),
        () => sendUnlock(),
        { enableHighAccuracy: true, timeout: 6000, maximumAge: 0 }
      );
    } else {
      await sendUnlock();
    }
  };

  const getEventUnlockStatus = (ev: SportEvent) => {
    if (ev.status !== 'APPROVED') {
      return { canUnlock: false, message: t.bookingMod.eventNotApproved };
    }

    const now = new Date();
    const evDate = new Date(ev.date);

    const isSameDay =
      now.getFullYear() === evDate.getFullYear() &&
      now.getMonth() === evDate.getMonth() &&
      now.getDate() === evDate.getDate();

    if (!isSameDay) {
      if (evDate.getTime() < now.getTime()) {
        return { canUnlock: false, message: t.bookingMod.eventFinished };
      }
      return { canUnlock: false, message: t.bookingMod.eventUnlockSameDay };
    }

    const [startH, startM] = ev.start_time.split(':').map(Number);
    const [endH, endM] = ev.end_time.split(':').map(Number);

    const startMin = startH * 60 + startM;
    const unlockStartMin = startMin - 30;
    const endMin = endH * 60 + endM;

    const currentMin = now.getHours() * 60 + now.getMinutes();

    if (currentMin < unlockStartMin) {
      const h = Math.floor(Math.max(0, unlockStartMin) / 60);
      const m = Math.max(0, unlockStartMin) % 60;
      const timeStr = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
      return { canUnlock: false, message: formatTemplate(t.bookingMod.eventUnlockAt, { time: timeStr }) };
    }

    if (currentMin > endMin) {
      return { canUnlock: false, message: t.bookingMod.eventTimeEnded };
    }

    return { canUnlock: true, message: t.bookingMod.openGroundLockBtn };
  };

  const renderStatusBadge = (status: string) => {
    switch (status) {
      case 'APPROVED':
        return (
          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-300">
            {t.bookingMod.eventStatusApproved}
          </span>
        );
      case 'PENDING':
        return (
          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-300">
            {t.bookingMod.eventStatusPending}
          </span>
        );
      case 'REJECTED':
        return (
          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 text-rose-800 border border-rose-300">
            {t.declined}
          </span>
        );
      case 'COMPLETED':
        return (
          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-700 border border-slate-300">
            {t.bookingMod.eventStatusCompleted}
          </span>
        );
      default:
        return null;
    }
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-secondary/40 text-foreground w-full animate-fade-in">
      {/* Toast Alert */}
      {unlockToast && (
        <div
          className={`mx-4 mt-3 p-3 rounded-xl text-xs font-semibold animate-fade-in flex items-center gap-2 ${
            unlockToast.type === 'success'
              ? 'bg-mint-surface border border-primary/30 text-brand-dark'
              : 'bg-destructive-soft border border-destructive/30 text-destructive'
          }`}
        >
          {unlockToast.type === 'success' ? (
            <Check className="w-4 h-4 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0" />
          )}
          <span>{unlockToast.text}</span>
        </div>
      )}

      {/* Segmented Control Header strictly matching Figma #4161:3282 (Upcoming | Past) */}
      <div className="shrink-0 bg-background px-4 py-3 border-b border-border sticky top-0 z-10 w-full">
        <Tabs
          value={activeSubTab}
          onValueChange={(v) => setActiveSubTab(v as 'upcoming' | 'past')}
          className="w-full"
        >
          <TabsList className="w-full h-9 p-0 bg-background border border-border rounded-[10px] overflow-hidden divide-x divide-border">
            <TabsTrigger
              value="upcoming"
              className="flex-1 h-full rounded-none text-sm font-medium data-[state=active]:bg-emerald-tint data-[state=active]:text-brand-dark data-[state=active]:shadow-none"
            >
              {t.upcoming}
            </TabsTrigger>
            <TabsTrigger
              value="past"
              className="flex-1 h-full rounded-none text-sm font-medium data-[state=active]:bg-emerald-tint data-[state=active]:text-brand-dark data-[state=active]:shadow-none"
            >
              {t.past}
            </TabsTrigger>
          </TabsList>
        </Tabs>
      </div>

      {/* Main Content Area */}
      <div className="flex-1 overflow-y-auto pb-8">
        {/* Sub-Tab 1: Upcoming */}
        {activeSubTab === 'upcoming' && (
          <div className="divide-y divide-border">
            {upcomingActivities.length === 0 ? (
              <div className="p-4">
                <div className="bg-background rounded-xl border border-border p-8 text-center space-y-2.5 shadow-xs w-full animate-fade-in">
                  <Calendar className="w-10 h-10 text-muted-foreground/40 mx-auto stroke-[1.5]" />
                  <p className="text-foreground font-semibold text-sm">{t.bookingMod.noUpcomingGamesTitle}</p>
                  <p className="text-muted-foreground text-xs max-w-xs mx-auto leading-relaxed">
                    {t.bookingMod.noUpcomingGamesHint}
                  </p>
                </div>
              </div>
            ) : (
              upcomingActivities.map((item) => {
                if (item.type === 'BOOKING' && item.booking) {
                  const b = item.booking;
                  const isActive = item.isActive;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => onOpenVenue(b)}
                      className={`w-full text-left px-4 py-3.5 transition-colors cursor-pointer group block ${
                        isActive
                          ? 'bg-emerald-tint border-l-4 border-l-primary hover:bg-mint-surface/50'
                          : 'bg-background hover:bg-secondary/50'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="space-y-1 min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <Badge variant="secondary" className="rounded-full px-2 py-0.5 text-xs font-normal border-0">
                              {formatSportWithIcon(b.sport, undefined, lang)}
                            </Badge>
                            {isActive && (
                              <Badge className="rounded-full px-2 py-0.5 text-xs font-medium bg-mint-surface text-brand-dark border-0">
                                {t.bookingMod.alreadyOngoingBadge}
                              </Badge>
                            )}
                          </div>
                          <h3 className="text-base font-semibold text-foreground leading-snug group-hover:text-brand-dark transition-colors">
                            {b.venueTitle}
                          </h3>
                          <p className="text-xs text-muted-foreground">{b.address}</p>
                          <p className="text-xs text-foreground/80 font-medium">
                            {formatDateDDMMYYYY(b.date)}, {b.timeSlot}
                          </p>
                        </div>

                        <div className="shrink-0 self-end flex items-center gap-0.5 text-brand-dark font-medium text-xs pt-1">
                          <span>{t.goToBookingShort}</span>
                          <ChevronRight className="w-4 h-4 group-hover:translate-x-0.5 transition-transform" />
                        </div>
                      </div>
                    </button>
                  );
                }

                if (item.type === 'LOBBY' && item.lobby) {
                  const l = item.lobby;
                  const isActive = item.isActive;
                  const isCreator = userProfile ? l.creatorId === userProfile.id : false;
                  const participant = l.participants?.find((p) => p.userId === userProfile?.id);
                  const isPending = participant?.status === 'PENDING';
                  const approvedCount = l.approvedCount || l.participants?.filter((p) => p.status === 'APPROVED').length || 1;
                  const sportLabel = formatSportWithIcon(l.sportType, l.customSportName, lang);

                  const startDateStr = formatDateDDMMYYYY(l.startTime.slice(0, 10));
                  const timeSlotStr = `${formatTimeHHMM(l.startTime)} – ${formatTimeHHMM(l.endTime)}`;
                  const locationTitle = l.ground?.name || (!isGenericAddress(l.customAddress) ? l.customAddress : t.bookingMod.yardGroundFallback);
                  const locationSub = l.ground?.address || (l.ground ? '' : t.app.customLocationOnMap);

                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => onOpenLobby && onOpenLobby(l.id)}
                      className={`w-full text-left px-4 py-3.5 transition-colors cursor-pointer group block ${
                        isActive
                          ? 'bg-emerald-tint border-l-4 border-l-primary hover:bg-mint-surface/50'
                          : 'bg-background hover:bg-secondary/50'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="space-y-1 min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <Badge className="rounded-full px-2 py-0.5 text-[11px] font-medium bg-mint-surface text-brand-dark border-0">
                              👥 {t.bookingMod.lobbyBadgePrefix} ({approvedCount}/{l.targetPlayers})
                            </Badge>
                            <Badge variant="secondary" className="rounded-full px-2 py-0.5 text-[11px] font-normal border-0">
                              {sportLabel}
                            </Badge>
                            {isCreator ? (
                              <Badge variant="outline" className="rounded-full px-2 py-0.5 text-[10px]">
                                {t.bookingMod.creatorBadge}
                              </Badge>
                            ) : isPending ? (
                              <Badge className="rounded-full px-2 py-0.5 text-[10px] bg-warning-surface text-warning-foreground border-0">
                                {t.bookingMod.underReviewBadge}
                              </Badge>
                            ) : null}
                            {isActive && (
                              <Badge className="rounded-full px-2 py-0.5 text-[11px] font-medium bg-mint-surface text-brand-dark border-0 gap-1">
                                <span className="w-1.5 h-1.5 rounded-full bg-primary animate-pulse" />
                                <span>{t.bookingMod.alreadyOngoingBadge}</span>
                              </Badge>
                            )}
                          </div>
                          <h3 className="text-base font-semibold text-foreground leading-snug group-hover:text-brand-dark transition-colors">
                            {l.title}
                          </h3>
                          <p className="text-xs text-foreground/80 font-medium">{locationTitle}</p>
                          {locationSub && <p className="text-xs text-muted-foreground">{locationSub}</p>}
                          <p className="text-xs text-foreground/80 font-medium">
                            {startDateStr}, {timeSlotStr}
                          </p>
                        </div>

                        <div className="shrink-0 self-end flex items-center gap-0.5 text-brand-dark font-medium text-xs pt-1">
                          <span>{t.bookingMod.toLobbyShort}</span>
                          <ChevronRight className="w-4 h-4 group-hover:translate-x-0.5 transition-transform" />
                        </div>
                      </div>
                    </button>
                  );
                }
                return null;
              })
            )}
          </div>
        )}

        {/* Sub-Tab 2: Past */}
        {activeSubTab === 'past' && (
          <div className="divide-y divide-border">
            {pastActivities.length === 0 ? (
              <div className="p-4">
                <div className="bg-background rounded-xl border border-border p-8 text-center space-y-2.5 shadow-xs w-full animate-fade-in">
                  <Clock className="w-10 h-10 text-muted-foreground/40 mx-auto stroke-[1.5]" />
                  <p className="text-foreground font-semibold text-sm">{t.bookingMod.noPastGamesTitle}</p>
                  <p className="text-muted-foreground text-xs max-w-xs mx-auto leading-relaxed">
                    {t.bookingMod.noPastGamesHint}
                  </p>
                </div>
              </div>
            ) : (
              pastActivities.map((item) => {
                if (item.type === 'BOOKING' && item.booking) {
                  const b = item.booking;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => onSelectVenueForBooking && onSelectVenueForBooking(b.venueId)}
                      className="w-full text-left bg-background hover:bg-secondary/50 px-4 py-3.5 transition-colors cursor-pointer group block"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="space-y-1 min-w-0 flex-1">
                          <Badge variant="secondary" className="rounded-full px-2 py-0.5 text-[11px] font-normal border-0">
                            {formatSportWithIcon(b.sport, undefined, lang)}
                          </Badge>
                          <h3 className="text-base font-semibold text-foreground leading-snug group-hover:text-brand-dark transition-colors">
                            {b.venueTitle}
                          </h3>
                          <p className="text-xs text-muted-foreground">{b.address}</p>
                          <p className="text-xs text-foreground/80 font-medium">
                            {formatDateDDMMYYYY(b.date)}, {b.timeSlot}
                          </p>
                        </div>

                        <div className="shrink-0 self-end flex items-center gap-1 text-brand-dark font-medium text-xs pt-1">
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>{t.repeatShort}</span>
                        </div>
                      </div>
                    </button>
                  );
                }

                if (item.type === 'LOBBY' && item.lobby) {
                  const l = item.lobby;
                  const sportLabel = formatSportWithIcon(l.sportType, l.customSportName, lang);
                  const startDateStr = formatDateDDMMYYYY(l.startTime.slice(0, 10));
                  const timeSlotStr = `${formatTimeHHMM(l.startTime)} – ${formatTimeHHMM(l.endTime)}`;
                  const locationTitle = l.ground?.name || (!isGenericAddress(l.customAddress) ? l.customAddress : t.bookingMod.yardGroundFallback);

                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => onOpenLobby && onOpenLobby(l.id)}
                      className="w-full text-left bg-background hover:bg-secondary/50 px-4 py-3.5 transition-colors cursor-pointer group block"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="space-y-1 min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <Badge variant="secondary" className="rounded-full px-2 py-0.5 text-[11px] font-normal border-0">
                              👥 {t.bookingMod.teamGatheringBadge}
                            </Badge>
                            <Badge variant="secondary" className="rounded-full px-2 py-0.5 text-[11px] font-normal border-0">
                              {sportLabel}
                            </Badge>
                            {l.isGameVerified && (
                              <Badge className="rounded-full px-2 py-0.5 text-[10px] bg-mint-surface text-brand-dark border-0">
                                ✓ {t.bookingMod.gameVerifiedBadge}
                              </Badge>
                            )}
                          </div>
                          <h3 className="text-base font-semibold text-foreground leading-snug group-hover:text-brand-dark transition-colors">
                            {l.title}
                          </h3>
                          <p className="text-xs text-muted-foreground">{locationTitle}</p>
                          <p className="text-xs text-foreground/80 font-medium">
                            {startDateStr}, {timeSlotStr}
                          </p>
                        </div>

                        <div className="shrink-0 self-end flex items-center gap-0.5 text-brand-dark font-medium text-xs pt-1">
                          <span>{t.bookingMod.chatShort}</span>
                          <ChevronRight className="w-4 h-4 group-hover:translate-x-0.5 transition-transform" />
                        </div>
                      </div>
                    </button>
                  );
                }
                return null;
              })
            )}
          </div>
        )}

        {/* Sub-Tab 3: Events and Tournaments */}
        {activeSubTab === 'events' && (
          <div className="p-4 space-y-4">
            {eventsLoading ? (
              <div className="p-12 text-center flex flex-col items-center justify-center gap-2">
                <Loader2 className="w-6 h-6 text-emerald-500 animate-spin" />
                <span className="text-xs text-slate-500">{t.bookingMod.loadingEvents}</span>
              </div>
            ) : totalEventsCount === 0 ? (
              <div className="bg-white rounded-2xl border border-slate-200/80 p-8 text-center space-y-2.5 shadow-xs w-full animate-fade-in my-2">
                <Trophy className="w-10 h-10 text-amber-400 mx-auto stroke-1.5" />
                <p className="text-slate-800 font-bold text-sm">{t.bookingMod.noEventsTitle}</p>
                <p className="text-slate-500 text-xs max-w-xs mx-auto leading-relaxed">
                  {t.bookingMod.noEventsHint}
                </p>
              </div>
            ) : (
              <>
                {/* 1. Organized by me */}
                {organizedEvents.length > 0 && (
                  <div className="space-y-2.5">
                    <div className="flex items-center gap-2 px-1">
                      <Trophy className="w-4 h-4 text-emerald-600" />
                      <h4 className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                        {t.bookingMod.organizedByMeTitle} ({organizedEvents.length})
                      </h4>
                    </div>
                    {organizedEvents.map((ev) => {
                      const unlockInfo = getEventUnlockStatus(ev);
                      const isUnlocking = unlockingEventId === ev.id;
                      return (
                        <div
                          key={ev.id}
                          className="bg-white border border-slate-200/80 hover:border-slate-300 rounded-2xl p-4 shadow-xs space-y-3 transition-all"
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="space-y-1 min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                {renderStatusBadge(ev.status)}
                                <span className="inline-block px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-[10px] font-semibold border border-emerald-200/60">
                                  👑 {t.bookingMod.youAreOrganizerBadge}
                                </span>
                              </div>
                              <h3 
                                onClick={() => setSelectedDetailEvent(ev)}
                                className="text-base font-bold text-slate-900 leading-snug cursor-pointer hover:text-[#00B050] transition-colors truncate"
                              >
                                {ev.title}
                              </h3>
                              {ev.organization && (
                                <p className="text-xs text-slate-500 font-medium">{ev.organization}</p>
                              )}
                              <p className="text-xs text-slate-400 font-medium">
                                {ev.ground?.name || t.app.groundDefaultTitle} {ev.ground?.address ? `• ${ev.ground.address}` : ''}
                              </p>
                              <p className="text-xs text-slate-600 font-semibold flex items-center gap-2">
                                <span>{ev.date ? new Date(ev.date).toLocaleDateString(getIntlLocale(lang)) : ''}</span>
                                <span>•</span>
                                <span>{ev.start_time} — {ev.end_time}</span>
                              </p>
                            </div>

                            {ev.logo_url && (
                              <div className="w-12 h-12 rounded-xl bg-slate-100 border border-slate-200 flex items-center justify-center p-1 shrink-0">
                                <img src={ev.logo_url} alt={ev.title || 'Logo'} className="w-full h-full object-contain rounded-lg" />
                              </div>
                            )}
                          </div>

                          {/* Action area */}
                          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                            {ev.status === 'APPROVED' ? (
                              unlockInfo.canUnlock ? (
                                <button
                                  type="button"
                                  disabled={isUnlocking}
                                  onClick={() => handleUnlockEvent(ev.id)}
                                  className="px-4 py-2 rounded-xl bg-[#00B050] hover:bg-[#009644] text-white text-xs font-bold transition flex items-center gap-1.5 shadow-xs cursor-pointer disabled:opacity-50"
                                >
                                  {isUnlocking ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Key className="w-3.5 h-3.5" />}
                                  <span>{t.bookingMod.openGroundLockBtn}</span>
                                </button>
                              ) : (
                                <span className="text-[11px] text-slate-500 font-medium italic">
                                  {unlockInfo.message}
                                </span>
                              )
                            ) : null}

                            <button
                              type="button"
                              onClick={() => setSelectedDetailEvent(ev)}
                              className="text-[#00B050] hover:text-[#009644] font-bold text-xs flex items-center gap-0.5 ml-auto transition cursor-pointer"
                            >
                              <span>{t.bookingMod.detailsBtn}</span>
                              <ChevronRight className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* 2. My participation in events */}
                {participatingEvents.length > 0 && (
                  <div className="space-y-2.5">
                    <div className="flex items-center gap-2 px-1">
                      <Users className="w-4 h-4 text-blue-600" />
                      <h4 className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                        {t.bookingMod.myParticipationTitle} ({participatingEvents.length})
                      </h4>
                    </div>
                    {participatingEvents.map((ev) => {
                      const unlockInfo = getEventUnlockStatus(ev);
                      const isUnlocking = unlockingEventId === ev.id;
                      return (
                        <div
                          key={ev.id}
                          className="bg-white border border-slate-200/80 hover:border-slate-300 rounded-2xl p-4 shadow-xs space-y-3 transition-all"
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="space-y-1 min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                {renderStatusBadge(ev.status)}
                                <span className="inline-block px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 text-[10px] font-semibold border border-blue-200/60">
                                  👥 {t.bookingMod.participantBadge}
                                </span>
                              </div>
                              <h3 
                                onClick={() => setSelectedDetailEvent(ev)}
                                className="text-base font-bold text-slate-900 leading-snug cursor-pointer hover:text-[#00B050] transition-colors truncate"
                              >
                                {ev.title}
                              </h3>
                              {ev.organization && (
                                <p className="text-xs text-slate-500 font-medium">{ev.organization}</p>
                              )}
                              <p className="text-xs text-slate-400 font-medium">
                                {ev.ground?.name || t.app.groundDefaultTitle} {ev.ground?.address ? `• ${ev.ground.address}` : ''}
                              </p>
                              <p className="text-xs text-slate-600 font-semibold flex items-center gap-2">
                                <span>{ev.date ? new Date(ev.date).toLocaleDateString(getIntlLocale(lang)) : ''}</span>
                                <span>•</span>
                                <span>{ev.start_time} — {ev.end_time}</span>
                              </p>
                            </div>

                            {ev.logo_url && (
                              <div className="w-12 h-12 rounded-xl bg-slate-100 border border-slate-200 flex items-center justify-center p-1 shrink-0">
                                <img src={ev.logo_url} alt={ev.title || 'Logo'} className="w-full h-full object-contain rounded-lg" />
                              </div>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                            {ev.status === 'APPROVED' ? (
                              unlockInfo.canUnlock ? (
                                <button
                                  type="button"
                                  disabled={isUnlocking}
                                  onClick={() => handleUnlockEvent(ev.id)}
                                  className="px-4 py-2 rounded-xl bg-[#00B050] hover:bg-[#009644] text-white text-xs font-bold transition flex items-center gap-1.5 shadow-xs cursor-pointer disabled:opacity-50"
                                >
                                  {isUnlocking ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Key className="w-3.5 h-3.5" />}
                                  <span>{t.bookingMod.openLockShortBtn}</span>
                                </button>
                              ) : (
                                <span className="text-[11px] text-slate-500 font-medium italic">
                                  {unlockInfo.message}
                                </span>
                              )
                            ) : null}

                            <button
                              type="button"
                              onClick={() => setSelectedDetailEvent(ev)}
                              className="text-[#00B050] hover:text-[#009644] font-bold text-xs flex items-center gap-0.5 ml-auto transition cursor-pointer"
                            >
                              <span>{t.bookingMod.detailsBtn}</span>
                              <ChevronRight className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>

      {/* Event Details Modal */}
      <EventDetailModal
        isOpen={!!selectedDetailEvent}
        onClose={() => setSelectedDetailEvent(null)}
        initialEvent={selectedDetailEvent}
        currentUser={userProfile}
      />
    </div>
  );
};
