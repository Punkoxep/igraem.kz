import React, { useState, useMemo, useEffect, useCallback } from 'react';
import { ChevronRight, RotateCcw, Calendar, Clock, Trophy, Key, Loader2, Check, AlertCircle, Users } from 'lucide-react';
import { Booking, PickupLobby } from '../types';
import { formatDateDDMMYYYY } from '../utils/date';
import { isGenericAddress } from '../utils/geo';
import { api, UserProfile, SportEvent } from '../services/api';
import { isFeatureEnabled } from '../config/features';
import { EventDetailModal } from './events/EventDetailModal';
import { getSportConfig, getSportIcon, getSportLabel } from '../config/sports';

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

function formatSportWithIcon(sport?: string, customSportName?: string | null): string {
  const icon = getSportIcon(sport);
  const label = getSportLabel(sport, customSportName);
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
          setUnlockToast({ text: res.message || 'Замок успешно открыт!', type: 'success' });
        } else {
          setUnlockToast({ text: res.message || 'Не удалось открыть замок', type: 'error' });
        }
      } catch (err: any) {
        setUnlockToast({ text: err.message || 'Ошибка сети при открытии замка', type: 'error' });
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
      return { canUnlock: false, message: 'Мероприятие не одобрено' };
    }

    const now = new Date();
    const evDate = new Date(ev.date);

    const isSameDay =
      now.getFullYear() === evDate.getFullYear() &&
      now.getMonth() === evDate.getMonth() &&
      now.getDate() === evDate.getDate();

    if (!isSameDay) {
      if (evDate.getTime() < now.getTime()) {
        return { canUnlock: false, message: 'Мероприятие завершено' };
      }
      return { canUnlock: false, message: 'Открытие замка в день мероприятия' };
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
      return { canUnlock: false, message: `Доступ к замку откроется в ${timeStr} (за 30 мин)` };
    }

    if (currentMin > endMin) {
      return { canUnlock: false, message: 'Время мероприятия завершилось' };
    }

    return { canUnlock: true, message: 'Открыть замок площадки' };
  };

  const renderStatusBadge = (status: string) => {
    switch (status) {
      case 'APPROVED':
        return (
          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-300">
            Одобрено
          </span>
        );
      case 'PENDING':
        return (
          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-300">
            На модерации
          </span>
        );
      case 'REJECTED':
        return (
          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 text-rose-800 border border-rose-300">
            Отклонено
          </span>
        );
      case 'COMPLETED':
        return (
          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-700 border border-slate-300">
            Завершено
          </span>
        );
      default:
        return null;
    }
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-slate-50 text-slate-900 w-full animate-fade-in">
      {/* Toast Alert */}
      {unlockToast && (
        <div
          className={`mx-4 mt-3 p-3.5 rounded-2xl text-xs font-bold animate-fade-in flex items-center gap-2 ${
            unlockToast.type === 'success'
              ? 'bg-[#E8F8F0] border border-[#00B050]/30 text-[#00B050]'
              : 'bg-rose-50 border border-rose-200 text-rose-600'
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

      {/* White Panel Header with Segmented Control */}
      <div className="shrink-0 bg-white px-4 pt-3 pb-3 border-b border-slate-200/80 sticky top-0 z-10 w-full">
        <div className="relative bg-[#F8FAFC] border border-slate-200/80 p-1 rounded-2xl flex items-center h-11">
          {/* Animated Sliding Pill Indicator */}
          <div
            className={`absolute top-1 bottom-1 bg-white rounded-xl shadow-xs border border-slate-200/60 transition-all duration-300 ease-out ${
              showEvents
                ? activeSubTab === 'upcoming'
                  ? 'left-1 w-[calc(33.33%-3px)]'
                  : activeSubTab === 'past'
                  ? 'left-[calc(33.33%+1px)] w-[calc(33.33%-3px)]'
                  : 'left-[calc(66.66%+1px)] w-[calc(33.33%-3px)]'
                : activeSubTab === 'upcoming'
                ? 'left-1 w-[calc(50%-4px)]'
                : 'left-[calc(50%+2px)] w-[calc(50%-4px)]'
            }`}
          />

          <button
            type="button"
            onClick={() => setActiveSubTab('upcoming')}
            className={`relative z-10 flex-1 h-9 px-1 text-xs text-center flex items-center justify-center transition-colors duration-200 cursor-pointer ${
              activeSubTab === 'upcoming'
                ? 'text-[#00B050] font-semibold'
                : 'text-slate-500 font-semibold hover:text-slate-900'
            }`}
          >
            <span>Предстоящие</span>
            {upcomingActivities.length > 0 && (
              <span className="ml-1.5 px-1.5 py-0.2 rounded-full bg-[#00B050] text-white text-[10px] font-bold">
                {upcomingActivities.length}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setActiveSubTab('past')}
            className={`relative z-10 flex-1 h-9 px-1 text-xs text-center flex items-center justify-center transition-colors duration-200 cursor-pointer ${
              activeSubTab === 'past'
                ? 'text-[#00B050] font-semibold'
                : 'text-slate-500 font-semibold hover:text-slate-900'
            }`}
          >
            <span>Прошедшие</span>
            {pastActivities.length > 0 && (
              <span className="ml-1.5 px-1.5 py-0.2 rounded-full bg-slate-200 text-slate-700 text-[10px] font-bold">
                {pastActivities.length}
              </span>
            )}
          </button>
          {showEvents && (
            <button
              type="button"
              onClick={() => setActiveSubTab('events')}
              className={`relative z-10 flex-1 h-9 px-1 text-xs text-center flex items-center justify-center transition-colors duration-200 cursor-pointer ${
                activeSubTab === 'events'
                  ? 'text-[#00B050] font-semibold'
                  : 'text-slate-500 font-semibold hover:text-slate-900'
              }`}
            >
              <span>🏆 Турниры</span>
              {totalEventsCount > 0 && (
                <span className="ml-1.5 px-1.5 py-0.2 rounded-full bg-amber-500 text-white text-[10px] font-bold">
                  {totalEventsCount}
                </span>
              )}
            </button>
          )}
        </div>
      </div>

      {/* Main Content Area */}
      <div className="flex-1 overflow-y-auto p-4 space-y-3.5 pb-24">
        {/* Sub-Tab 1: Предстоящие */}
        {activeSubTab === 'upcoming' && (
          <div className="space-y-3.5">
            {upcomingActivities.length === 0 ? (
              <div className="bg-white rounded-2xl border border-slate-200/80 p-8 text-center space-y-2.5 shadow-xs w-full animate-fade-in my-2">
                <Calendar className="w-10 h-10 text-slate-300 mx-auto stroke-1.5" />
                <p className="text-slate-800 font-bold text-sm">У вас пока нет предстоящих игр и сборов</p>
                <p className="text-slate-500 text-xs max-w-xs mx-auto leading-relaxed">
                  Забронируйте площадку или создайте сбор команды для совместной игры
                </p>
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
                      className={`w-full text-left bg-white hover:bg-slate-50/80 border rounded-2xl p-4 shadow-xs space-y-3 transition-all cursor-pointer group active:scale-98 block ${
                        isActive ? 'border-[#00B050]/60 ring-2 ring-[#00B050]/15' : 'border-slate-200/80 hover:border-slate-300'
                      }`}
                    >
                      <div className="space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 text-[10px] font-bold border border-blue-200/60">
                            🔒 Личная бронь
                          </span>
                          <span className="inline-block px-2 py-0.5 rounded-full bg-slate-100 text-slate-900 text-[10px] font-normal border border-slate-200/60">
                            {formatSportWithIcon(b.sport)}
                          </span>
                          {b.isParticipant ? (
                            <span className="inline-block px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 text-[10px] font-semibold border border-amber-200/60">
                              👥 Участник
                            </span>
                          ) : (
                            <span className="inline-block px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-[10px] font-semibold border border-emerald-200/60">
                              👑 Организатор
                            </span>
                          )}
                          {isActive && (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#E8F8F0] text-[#00B050] text-[10px] font-bold border border-[#00B050]/30">
                              <span className="w-1.5 h-1.5 rounded-full bg-[#00B050] animate-pulse" />
                              <span>Активная бронь</span>
                            </span>
                          )}
                        </div>
                        <h3 className="text-base font-bold text-slate-900 leading-snug group-hover:text-[#00B050] transition-colors">
                          {b.venueTitle}
                        </h3>
                        <p className="text-xs text-slate-400 font-medium">{b.address}</p>
                        <p className="text-xs text-slate-500 font-medium">
                          {formatDateDDMMYYYY(b.date)}, {b.timeSlot}
                        </p>
                      </div>

                      <div className="flex justify-end pt-1">
                        <div className="text-[#00B050] group-hover:text-[#009644] font-bold text-xs flex items-center gap-0.5 transition-colors">
                          <span>Перейти к брони</span>
                          <ChevronRight className="w-4 h-4 stroke-[2.5px] group-hover:translate-x-0.5 transition-transform" />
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
                  const sportLabel = formatSportWithIcon(l.sportType, l.customSportName);

                  const startDateStr = formatDateDDMMYYYY(l.startTime.slice(0, 10));
                  const timeSlotStr = `${formatTimeHHMM(l.startTime)} – ${formatTimeHHMM(l.endTime)}`;
                  const locationTitle = l.ground?.name || (!isGenericAddress(l.customAddress) ? l.customAddress : 'Дворовая площадка');
                  const locationSub = l.ground?.address || (l.ground ? '' : 'Своя локация на карте');

                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => onOpenLobby && onOpenLobby(l.id)}
                      className={`w-full text-left bg-white hover:bg-slate-50/80 border rounded-2xl p-4 shadow-xs space-y-3 transition-all cursor-pointer group active:scale-98 block ${
                        isActive ? 'border-[#00B050]/60 ring-2 ring-[#00B050]/15' : 'border-emerald-200/80 hover:border-emerald-300'
                      }`}
                    >
                      <div className="space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 text-[10px] font-bold border border-emerald-300">
                            👥 Сбор команды ({approvedCount}/{l.targetPlayers})
                          </span>
                          <span className="inline-block px-2 py-0.5 rounded-full bg-slate-100 text-slate-900 text-[10px] font-normal border border-slate-200/60">
                            {sportLabel}
                          </span>
                          {isCreator ? (
                            <span className="inline-block px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-[10px] font-semibold border border-emerald-200/60">
                              👑 Создатель сбора
                            </span>
                          ) : isPending ? (
                            <span className="inline-block px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 text-[10px] font-semibold border border-amber-200/60">
                              ⏳ Заявка на рассмотрении
                            </span>
                          ) : (
                            <span className="inline-block px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 text-[10px] font-semibold border border-slate-200/60">
                              👥 Участник
                            </span>
                          )}
                          {isActive && (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#E8F8F0] text-[#00B050] text-[10px] font-bold border border-[#00B050]/30">
                              <span className="w-1.5 h-1.5 rounded-full bg-[#00B050] animate-pulse" />
                              <span>Идет игра</span>
                            </span>
                          )}
                        </div>
                        <h3 className="text-base font-bold text-slate-900 leading-snug group-hover:text-[#00B050] transition-colors">
                          {l.title}
                        </h3>
                        <p className="text-xs text-slate-700 font-semibold">{locationTitle}</p>
                        {locationSub && <p className="text-xs text-slate-400">{locationSub}</p>}
                        <p className="text-xs text-slate-500 font-medium">
                          {startDateStr}, {timeSlotStr}
                        </p>
                      </div>

                      <div className="flex justify-end pt-1">
                        <div className="text-[#00B050] group-hover:text-[#009644] font-bold text-xs flex items-center gap-0.5 transition-colors">
                          <span>Перейти к сбору и чату</span>
                          <ChevronRight className="w-4 h-4 stroke-[2.5px] group-hover:translate-x-0.5 transition-transform" />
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

        {/* Sub-Tab 2: Прошедшие */}
        {activeSubTab === 'past' && (
          <div className="space-y-3.5">
            {pastActivities.length === 0 ? (
              <div className="bg-white rounded-2xl border border-slate-200/80 p-8 text-center space-y-2.5 shadow-xs w-full animate-fade-in my-2">
                <Clock className="w-10 h-10 text-slate-300 mx-auto stroke-1.5" />
                <p className="text-slate-800 font-bold text-sm">У вас пока нет прошедших игр</p>
                <p className="text-slate-500 text-xs max-w-xs mx-auto leading-relaxed">
                  Здесь будут сохраняться все ваши завершенные игры с возможностью быстрого повторного бронирования
                </p>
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
                      className="w-full text-left bg-white hover:bg-slate-50/80 border border-slate-200/80 hover:border-slate-300 rounded-2xl p-4 shadow-xs space-y-3 transition-all cursor-pointer group active:scale-98 block"
                    >
                      <div className="space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 text-[10px] font-bold border border-slate-200/60">
                            🔒 Личная бронь
                          </span>
                          <span className="inline-block px-2 py-0.5 rounded-full bg-slate-100 text-slate-900 text-[10px] font-normal border border-slate-200/60">
                            {formatSportWithIcon(b.sport)}
                          </span>
                        </div>
                        <h3 className="text-base font-bold text-slate-900 leading-snug group-hover:text-[#00B050] transition-colors">
                          {b.venueTitle}
                        </h3>
                        <p className="text-xs text-slate-400 font-medium">{b.address}</p>
                        <p className="text-xs text-slate-500 font-medium">
                          {formatDateDDMMYYYY(b.date)}, {b.timeSlot}
                        </p>
                      </div>

                      <div className="flex justify-end pt-1">
                        <div className="text-[#00B050] group-hover:text-[#009644] font-bold text-xs flex items-center gap-1.5 transition-colors">
                          <RotateCcw className="w-3.5 h-3.5 stroke-[2.5px]" />
                          <span>Забронировать снова</span>
                        </div>
                      </div>
                    </button>
                  );
                }

                if (item.type === 'LOBBY' && item.lobby) {
                  const l = item.lobby;
                  const sportLabel = formatSportWithIcon(l.sportType, l.customSportName);
                  const startDateStr = formatDateDDMMYYYY(l.startTime.slice(0, 10));
                  const timeSlotStr = `${formatTimeHHMM(l.startTime)} – ${formatTimeHHMM(l.endTime)}`;
                  const locationTitle = l.ground?.name || (!isGenericAddress(l.customAddress) ? l.customAddress : 'Дворовая площадка');

                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => onOpenLobby && onOpenLobby(l.id)}
                      className="w-full text-left bg-white hover:bg-slate-50/80 border border-slate-200/80 hover:border-slate-300 rounded-2xl p-4 shadow-xs space-y-3 transition-all cursor-pointer group active:scale-98 block"
                    >
                      <div className="space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 text-[10px] font-bold border border-slate-200/60">
                            👥 Сбор команды
                          </span>
                          <span className="inline-block px-2 py-0.5 rounded-full bg-slate-100 text-slate-900 text-[10px] font-normal border border-slate-200/60">
                            {sportLabel}
                          </span>
                          {l.isGameVerified && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-[10px] font-bold border border-emerald-200">
                              ✓ Игра состоялась
                            </span>
                          )}
                        </div>
                        <h3 className="text-base font-bold text-slate-900 leading-snug group-hover:text-[#00B050] transition-colors">
                          {l.title}
                        </h3>
                        <p className="text-xs text-slate-700 font-medium">{locationTitle}</p>
                        <p className="text-xs text-slate-500 font-medium">
                          {startDateStr}, {timeSlotStr}
                        </p>
                      </div>

                      <div className="flex justify-end pt-1">
                        <div className="text-[#00B050] group-hover:text-[#009644] font-bold text-xs flex items-center gap-0.5 transition-colors">
                          <span>Посмотреть результаты и чат</span>
                          <ChevronRight className="w-4 h-4 stroke-[2.5px] group-hover:translate-x-0.5 transition-transform" />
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

        {/* Sub-Tab 3: Мероприятия и Турниры */}
        {activeSubTab === 'events' && (
          <div className="space-y-4">
            {eventsLoading ? (
              <div className="p-12 text-center flex flex-col items-center justify-center gap-2">
                <Loader2 className="w-6 h-6 text-emerald-500 animate-spin" />
                <span className="text-xs text-slate-500">Загрузка мероприятий...</span>
              </div>
            ) : totalEventsCount === 0 ? (
              <div className="bg-white rounded-2xl border border-slate-200/80 p-8 text-center space-y-2.5 shadow-xs w-full animate-fade-in my-2">
                <Trophy className="w-10 h-10 text-amber-400 mx-auto stroke-1.5" />
                <p className="text-slate-800 font-bold text-sm">У вас пока нет мероприятий и турниров</p>
                <p className="text-slate-500 text-xs max-w-xs mx-auto leading-relaxed">
                  Организуйте свой турнир на любой доступной площадке или присоединяйтесь по ссылке-приглашению!
                </p>
              </div>
            ) : (
              <>
                {/* 1. Организованные мной */}
                {organizedEvents.length > 0 && (
                  <div className="space-y-2.5">
                    <div className="flex items-center gap-2 px-1">
                      <Trophy className="w-4 h-4 text-emerald-600" />
                      <h4 className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                        Организованные мной ({organizedEvents.length})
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
                                  👑 Вы организатор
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
                                {ev.ground?.name || 'Площадка'} {ev.ground?.address ? `• ${ev.ground.address}` : ''}
                              </p>
                              <p className="text-xs text-slate-600 font-semibold flex items-center gap-2">
                                <span>{ev.date ? new Date(ev.date).toLocaleDateString('ru-RU') : ''}</span>
                                <span>•</span>
                                <span>{ev.start_time} — {ev.end_time}</span>
                              </p>
                            </div>

                            {ev.logo_url && (
                              <div className="w-12 h-12 rounded-xl bg-slate-100 border border-slate-200 flex items-center justify-center p-1 shrink-0">
                                <img src={ev.logo_url} alt="Logo" className="w-full h-full object-contain rounded-lg" />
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
                                  <span>Открыть замок площадки</span>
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
                              <span>Подробнее</span>
                              <ChevronRight className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* 2. Мое участие в мероприятиях */}
                {participatingEvents.length > 0 && (
                  <div className="space-y-2.5">
                    <div className="flex items-center gap-2 px-1">
                      <Users className="w-4 h-4 text-blue-600" />
                      <h4 className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                        Мое участие ({participatingEvents.length})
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
                                  👥 Участник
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
                                {ev.ground?.name || 'Площадка'} {ev.ground?.address ? `• ${ev.ground.address}` : ''}
                              </p>
                              <p className="text-xs text-slate-600 font-semibold flex items-center gap-2">
                                <span>{ev.date ? new Date(ev.date).toLocaleDateString('ru-RU') : ''}</span>
                                <span>•</span>
                                <span>{ev.start_time} — {ev.end_time}</span>
                              </p>
                            </div>

                            {ev.logo_url && (
                              <div className="w-12 h-12 rounded-xl bg-slate-100 border border-slate-200 flex items-center justify-center p-1 shrink-0">
                                <img src={ev.logo_url} alt="Logo" className="w-full h-full object-contain rounded-lg" />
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
                                  <span>Открыть замок</span>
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
                              <span>Подробнее</span>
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
