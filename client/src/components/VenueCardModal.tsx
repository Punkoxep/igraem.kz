import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  Heart,
  Check,
  AlertCircle,
  X,
  ChevronDown,
  Info,
} from 'lucide-react';
import { Venue, TimeSlot, Booking, PickupLobby } from '../types';
import { calculateDistanceMeters, formatDistance } from '../utils/geo';
import { api, UserProfile, SportEvent } from '../services/api';
import { Language } from '../i18n/translations';
import { useLanguage } from '../i18n/LanguageContext';
import { formatTemplate, localizeApiError } from '../i18n/helpers';
import {
  SCHOOL_COURT_HINT_REGEX,
  SCHOOL_DAY_SIX_DAY_CODES,
  SCHOOL_DAY_VACATION_CODES,
} from '../i18n/matchers';
import { getSportIcon, getSportLabel } from '../config/sports';
import { BookingBlockedModal } from './BookingBlockedModal';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Alert, AlertDescription } from '@/components/ui/alert';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

interface VenueCardModalProps {
  venue: Venue | null;
  userCoords?: { lat: number; lng: number } | null;
  userBookings?: Booking[];
  userProfile?: UserProfile | null;
  currentLang?: Language;
  onClose: () => void;
  onBook: (venue: Venue, date: string, slot: TimeSlot) => void;
  isFavorite: boolean;
  onToggleFavorite: (venueId: string) => void;
  onRequireAuth?: (pending?: { venue: Venue; dateStr: string; slot: TimeSlot }) => void;
  filterSlots?: string[];
  filterDateStr?: string;
  venues?: Venue[];
  onOpenEventDetail?: (event: SportEvent) => void;
  lobbies?: PickupLobby[];
  onOpenCreateLobby?: (venue: Venue) => void;
  onOpenLobbyDetail?: (lobbyId: string) => void;
  onJoinRequestSent?: () => void;
}

const getUpcomingDays = (dayNames: readonly string[]) => {
  const days = [];
  const today = new Date();

  for (let i = 0; i < 6; i++) {
    const d = new Date(today);
    d.setDate(today.getDate() + i);
    const dayStr = String(d.getDate()).padStart(2, '0');
    const monthStr = String(d.getMonth() + 1).padStart(2, '0');
    const yearStr = d.getFullYear();
    const formattedDDMMYYYY = `${dayStr}.${monthStr}.${yearStr}`;
    const isoYYYYMMDD = `${yearStr}-${monthStr}-${dayStr}`;

    days.push({
      day: dayNames[d.getDay()],
      num: String(d.getDate()),
      fullDateStr: formattedDDMMYYYY,
      isoDateStr: isoYYYYMMDD,
      label: `${dayNames[d.getDay()]}, ${formattedDDMMYYYY}`,
    });
  }
  return days;
};

const TIME_SLOTS_GRID = [
  { time: '08:00 – 09:00', status: 'available' },
  { time: '09:00 – 10:00', status: 'available' },
  { time: '10:00 – 11:00', status: 'available' },
  { time: '11:00 – 12:00', status: 'available' },
  { time: '12:00 – 13:00', status: 'available' },
  { time: '13:00 – 14:00', status: 'available' },
  { time: '14:00 – 15:00', status: 'available' },
  { time: '15:00 – 16:00', status: 'available' },
  { time: '16:00 – 17:00', status: 'available' },
  { time: '17:00 – 18:00', status: 'available' },
  { time: '18:00 – 19:00', status: 'available' },
  { time: '19:00 – 20:00', status: 'available' },
  { time: '20:00 – 21:00', status: 'available' },
  { time: '21:00 – 22:00', status: 'available' },
  { time: '22:00 – 23:00', status: 'available' },
];

const getSlotIndex = (timeStr: string) => TIME_SLOTS_GRID.findIndex((s) => s.time === timeStr);

const toMinutes = (timeStr: string) => {
  const [h, m] = (timeStr || '00:00').split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
};

export const VenueCardModal: React.FC<VenueCardModalProps> = ({
  venue,
  userCoords,
  userBookings = [],
  userProfile,
  currentLang,
  onClose,
  onBook,
  isFavorite,
  onToggleFavorite,
  onRequireAuth,
  filterSlots = [],
  filterDateStr,
  onJoinRequestSent,
}) => {
  const { lang, t } = useLanguage(currentLang);

  if (!venue) return null;

  // Calculate real GPS distance in meters/km if user geolocation is enabled
  const distanceText = useMemo(() => {
    if (!userCoords || !venue || !userCoords.lat || !userCoords.lng) return null;
    const meters = calculateDistanceMeters(userCoords.lat, userCoords.lng, venue.lat, venue.lng);
    return formatDistance(meters, lang);
  }, [userCoords, venue, lang]);

  const upcomingDays = useMemo(() => getUpcomingDays(t.calendar.weekdaysSunFirst), [t.calendar.weekdaysSunFirst]);
  const [selectedDateIdx, setSelectedDateIdx] = useState(0);

  // Synchronize selected date with filterDateStr if provided
  useEffect(() => {
    if (filterDateStr && venue) {
      const idx = upcomingDays.findIndex((d) => d.isoDateStr === filterDateStr);
      if (idx !== -1) {
        setSelectedDateIdx(idx);
      }
    }
  }, [venue?.id, filterDateStr, upcomingDays]);

  const [selectedSlotTimes, setSelectedSlotTimes] = useState<string[]>([]);
  const [groundBookings, setGroundBookings] = useState<any[]>([]);
  const [groundEvents, setGroundEvents] = useState<SportEvent[]>([]);

  const [isJoinSuccessModalOpen, setIsJoinSuccessModalOpen] = useState(false);
  const [isBlockedModalOpen, setIsBlockedModalOpen] = useState(false);
  const [slotWarningMsg, setSlotWarningMsg] = useState<string | null>(null);
  const touchStartY = useRef<number | null>(null);

  // Check if user is currently restricted from booking on this venue or globally
  const activeRestriction = useMemo(() => {
    if (!userProfile) return null;
    if (
      userProfile.active_restriction &&
      (userProfile.active_restriction.scope === 'GLOBAL' ||
        userProfile.active_restriction.scope === 'BOOKING')
    ) {
      return {
        scope: userProfile.active_restriction.scope,
        reason: userProfile.active_restriction.reason
          ? localizeApiError(userProfile.active_restriction.reason, lang, t.bookingRestricted.defaultReason)
          : t.bookingRestricted.defaultReason,
        blockedUntil: userProfile.active_restriction.blocked_until,
      };
    }
    if (userProfile.is_blocked) {
      return {
        scope: 'GLOBAL' as const,
        reason: t.bookingMod.accountBlockedByAdmin,
        blockedUntil: userProfile.banned_until,
      };
    }
    if (userProfile.is_banned && userProfile.banned_until && new Date(userProfile.banned_until) > new Date()) {
      return {
        scope: 'BOOKING' as const,
        reason: t.bookingRestricted.defaultReason,
        blockedUntil: userProfile.banned_until,
      };
    }
    if (userProfile.userBans && Array.isArray(userProfile.userBans)) {
      const active = userProfile.userBans.find(
        (b) => new Date(b.banned_until) > new Date() && (!b.ground_id || b.ground_id === venue?.id)
      );
      if (active) {
        return {
          scope: 'BOOKING' as const,
          reason: active.reason
            ? localizeApiError(active.reason, lang, t.bookingRestricted.defaultReason)
            : t.bookingRestricted.defaultReason,
          blockedUntil: active.banned_until,
        };
      }
    }
    return null;
  }, [userProfile, venue?.id, lang, t]);

  const activeDay = upcomingDays[selectedDateIdx] || upcomingDays[0];

  // Dedicated real-time fetch function with anti-caching
  const fetchGroundBookings = useCallback(async () => {
    if (!venue || !venue.id) return;
    try {
      const res = await api.getGroundBookings(venue.id, activeDay.isoDateStr);
      if (res && res.success && Array.isArray(res.data)) {
        setGroundBookings(res.data);
      } else {
        setGroundBookings([]);
      }
    } catch (err) {
      console.warn('[VenueCardModal] Error loading ground bookings:', err);
      setGroundBookings([]);
    }
  }, [venue?.id, activeDay.isoDateStr]);

  // 1. Fetch real-time active bookings immediately on mount / venue change / date change
  useEffect(() => {
    fetchGroundBookings();
  }, [fetchGroundBookings]);

  // 2. Real-time background polling (every 10s) and window focus / visibility refetch
  useEffect(() => {
    const interval = setInterval(() => {
      fetchGroundBookings();
    }, 10000);

    const onFocus = () => {
      fetchGroundBookings();
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        fetchGroundBookings();
      }
    };

    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      clearInterval(interval);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [fetchGroundBookings]);

  // Fetch ground events for active date
  const fetchGroundEvents = useCallback(async () => {
    if (!venue || !venue.id) return;
    try {
      const res = await api.getGroundEvents(venue.id, activeDay.isoDateStr);
      if (res && res.success && Array.isArray(res.data)) {
        setGroundEvents(res.data);
      } else {
        setGroundEvents([]);
      }
    } catch (err) {
      console.warn('[VenueCardModal] Error loading ground events:', err);
      setGroundEvents([]);
    }
  }, [venue?.id, activeDay.isoDateStr]);

  useEffect(() => {
    fetchGroundEvents();
  }, [fetchGroundEvents]);

  const approvedTournaments = useMemo(() => {
    return groundEvents.filter((e) => e.status === 'APPROVED');
  }, [groundEvents]);

  // Reset selected slots on date change
  useEffect(() => {
    setSelectedSlotTimes([]);
    setSlotWarningMsg(null);
  }, [selectedDateIdx]);

  // Daily Limit calculation: sum existing hours user has booked for this specific calendar date
  const userBookedHoursToday = useMemo(() => {
    if (!userBookings || userBookings.length === 0) return 0;
    return userBookings
      .filter((b) => {
        const isTargetDate = b.date === activeDay.fullDateStr || b.date === activeDay.isoDateStr;
        if (!isTargetDate) return false;
        const s = (b.status || '').toUpperCase();
        return s === 'ACTIVE' || s === 'CONFIRMED' || s === 'UPCOMING';
      })
      .reduce((sum, b) => {
        const times = b.timeSlot.split('–').map((t) => t.trim());
        const startH = parseInt(times[0]?.split(':')[0] || '0', 10);
        const endH = parseInt(times[1]?.split(':')[0] || '0', 10);
        const diff = endH - startH;
        return sum + (diff > 0 ? diff : 1);
      }, 0);
  }, [userBookings, activeDay.fullDateStr, activeDay.isoDateStr]);

  const maxAllowedHoursToday = Math.max(0, 3 - userBookedHoursToday);

  // Helper to determine one of 5 slot states: 'past' | 'school' | 'my_booking' | 'occupied' | 'available'
  const getSlotInfo = useCallback((slotTime: string, dateIdx: number = selectedDateIdx) => {
    const times = slotTime.split(/[-–—]/).map((t) => t.trim());
    const slotStart = times[0] || '08:00';
    const slotEnd = times[1] || '09:00';

    const targetDay = upcomingDays[dateIdx] || upcomingDays[0];
    const targetIsoDate = targetDay.isoDateStr;
    const targetFullDate = targetDay.fullDateStr;

    // State 1: Прошедшее время (только для сегодняшней даты, если currentTime >= slotEnd)
    const now = new Date();
    const currentHours = String(now.getHours()).padStart(2, '0');
    const currentMins = String(now.getMinutes()).padStart(2, '0');
    const currentTimeStr = `${currentHours}:${currentMins}`;
    const isPast = dateIdx === 0 && currentTimeStr >= slotEnd;
    if (isPast) {
      return { state: 'past' as const, label: slotTime };
    }

    // State 2: School hours (PE lessons)
    const isSchoolCourt = venue.isSchoolCourt !== false || Boolean(venue.title && SCHOOL_COURT_HINT_REGEX.test(venue.title));
    const schoolStart = venue.schoolHoursStart || '08:00';
    const schoolEnd = venue.schoolHoursEnd || '17:00';
    const schoolDays = venue.schoolDays || '5-day';

    let dayOfWeek = 0;
    if (targetIsoDate) {
      const [y, m, d] = targetIsoDate.split('-').map(Number);
      dayOfWeek = new Date(y, m - 1, d).getDay();
    } else if (targetFullDate) {
      const [d, m, y] = targetFullDate.split('.').map(Number);
      dayOfWeek = new Date(y, m - 1, d).getDay();
    }

    let isSchoolDay = false;
    const sDays = (schoolDays || '').toUpperCase();
    if (SCHOOL_DAY_VACATION_CODES.has(sDays)) {
      isSchoolDay = false;
    } else if (sDays === '7-DAY' || sDays === 'ALL' || sDays === 'EVERYDAY') {
      isSchoolDay = true;
    } else if (SCHOOL_DAY_SIX_DAY_CODES.has(sDays)) {
      isSchoolDay = dayOfWeek >= 1 && dayOfWeek <= 6;
    } else {
      isSchoolDay = dayOfWeek >= 1 && dayOfWeek <= 5;
    }

    const slotStartMin = toMinutes(slotStart);
    const slotEndMin = toMinutes(slotEnd);
    const schoolStartMin = toMinutes(schoolStart);
    const schoolEndMin = toMinutes(schoolEnd);

    // Strict interval: slotStartMin < schoolEndMin && slotEndMin > schoolStartMin
    // For 17:00 - 18:00 (1020 - 1080) with schoolEnd 17:00 (1020):
    // 1020 < 1020 is FALSE -> NOT a school hour, slot is open and available!
    const isSchoolHour = isSchoolCourt && isSchoolDay && (slotStartMin < schoolEndMin && slotEndMin > schoolStartMin);
    if (isSchoolHour) {
      return {
        state: 'school' as const,
        isSchoolHours: true,
        label: `${slotTime} (${t.bookingMod.schoolHoursBadge})`,
        badge: t.bookingMod.schoolHoursBadge,
      };
    }

    const overlaps = (sA: string, eA: string, sB: string, eB: string) => {
      if (!sA || !eA || !sB || !eB) return false;
      return sA < eB && eA > sB;
    };

    // State 2.5: Approved Event / Tournament
    const tournament = approvedTournaments.find((ev) =>
      overlaps(slotStart, slotEnd, ev.start_time, ev.end_time)
    );
    if (tournament) {
      return {
        state: 'tournament' as const,
        isTournament: true,
        label: `${slotTime} (🏆 ${tournament.title})`,
        badge: t.bookingMod.tournamentBadge,
        tournament,
      };
    }

    // Find matching booking from backend ground bookings
    const apiBooking = groundBookings.find(
      (b) =>
        (b.status === 'confirmed' || b.status === 'active' || b.status === 'upcoming' || b.isOccupied || b.is_occupied) &&
        overlaps(slotStart, slotEnd, b.startTime || b.start_time, b.endTime || b.end_time)
    );

    // Find matching booking in current user local state
    const myLocalBooking = userBookings.find(
      (b) =>
        (b.venueId === venue.id || b.venueTitle === venue.title) &&
        (b.date === targetFullDate || b.date === targetIsoDate) &&
        b.status !== 'completed' &&
        overlaps(slotStart, slotEnd, b.timeSlot?.split('–')[0]?.trim(), b.timeSlot?.split('–')[1]?.trim())
    );

    const isHost =
      (apiBooking && (apiBooking.isHost || apiBooking.is_host || (apiBooking.isMyBooking && !apiBooking.isParticipant))) ||
      (myLocalBooking && (myLocalBooking.isHost || !myLocalBooking.isParticipant));

    const isParticipant =
      (apiBooking && (apiBooking.isParticipant || apiBooking.is_participant)) ||
      (myLocalBooking && myLocalBooking.isParticipant);

    // State 3: Your booking (host)
    if (isHost) {
      return {
        state: 'my_booking' as const,
        label: `${slotTime} (${t.bookingMod.yourBookingBadge})`,
        badge: t.bookingMod.yourBookingBadge,
        booking: apiBooking || myLocalBooking,
      };
    }

    // State 3.2: Participating (approved guest)
    if (isParticipant) {
      return {
        state: 'my_booking' as const,
        label: `${slotTime} (${t.bookingMod.participatingBadge})`,
        badge: t.bookingMod.participatingBadge,
        booking: apiBooking || myLocalBooking,
      };
    }

    // State 4: Occupied by another user
    const isVenueOcc = venue.occupiedSlots?.some((occ) => {
      const occDate = occ.booking_date;
      if (occDate !== targetFullDate && occDate !== targetIsoDate) return false;
      return overlaps(slotStart, slotEnd, occ.start_time, occ.end_time);
    });

    if (apiBooking || isVenueOcc) {
      return {
        state: 'occupied' as const,
        label: `${slotTime} (${t.bookingMod.occupiedBadge})`,
        badge: t.bookingMod.occupiedBadge,
        booking: apiBooking,
      };
    }

    // State 5: Available slot
    return {
      state: 'available' as const,
      label: slotTime,
    };
  }, [selectedDateIdx, upcomingDays, venue, groundBookings, userBookings, approvedTournaments, t]);

  // Availability summary for filter slots on the currently selected day
  const filterAvailability = useMemo(() => {
    if (!filterSlots || filterSlots.length === 0) return null;

    const freeSlots: string[] = [];
    const busySlots: { slot: string; reason?: string }[] = [];

    filterSlots.forEach((slot) => {
      const parts = slot.split(/[-–—]/).map((p) => p.trim());
      const sMin = toMinutes(parts[0]);
      const eMin = toMinutes(parts[1]);

      // Match against TIME_SLOTS_GRID
      const matchedGridSlot = TIME_SLOTS_GRID.find((g) => {
        const gParts = g.time.split(/[-–—]/).map((p) => p.trim());
        return toMinutes(gParts[0]) === sMin && toMinutes(gParts[1]) === eMin;
      });

      const slotTime = matchedGridSlot ? matchedGridSlot.time : slot;
      const info = getSlotInfo(slotTime, selectedDateIdx);

      if (info.state === 'available') {
        freeSlots.push(slotTime);
      } else {
        busySlots.push({
          slot: slotTime,
          reason: info.badge || (info.state === 'past' ? t.bookingMod.pastTimeReason : t.bookingMod.occupiedBadge),
        });
      }
    });

    const isFullMatch = freeSlots.length === filterSlots.length;
    const isPartialMatch = freeSlots.length > 0 && freeSlots.length < filterSlots.length;
    const isNone = freeSlots.length === 0;

    return {
      totalRequested: filterSlots.length,
      freeSlots,
      freeCount: freeSlots.length,
      busySlots,
      isFullMatch,
      isPartialMatch,
      isNone,
    };
  }, [filterSlots, selectedDateIdx, getSlotInfo, t]);

  // Contiguous slot selection logic for available slots
  const handleSlotClick = (slotTime: string) => {
    setSlotWarningMsg(null);
    const info = getSlotInfo(slotTime);
    if (info.state === 'school' || info.state === 'past' || info.state === 'my_booking' || (info.state as any) === 'tournament') {
      return; // Cannot select school hour slots, tournament slots or non-available slots
    }
    const clickedIdx = getSlotIndex(slotTime);
    if (clickedIdx === -1) return;

    if (maxAllowedHoursToday <= 0) {
      setSlotWarningMsg(t.bookingMod.dailyLimitExhausted);
      return;
    }

    // If previously an occupied slot was selected, clear it
    if (isSelectedSlotOccupied) {
      setSelectedSlotTimes([slotTime]);
      return;
    }

    // Case 1: First slot chosen
    if (selectedSlotTimes.length === 0) {
      setSelectedSlotTimes([slotTime]);
      return;
    }

    // Case 2: Slot is already in selection -> deselecting
    if (selectedSlotTimes.includes(slotTime)) {
      const currentIndices = selectedSlotTimes.map(getSlotIndex).sort((a, b) => a - b);
      const minIdx = currentIndices[0];
      const maxIdx = currentIndices[currentIndices.length - 1];

      // If single slot selected, deselect it
      if (selectedSlotTimes.length === 1) {
        setSelectedSlotTimes([]);
        return;
      }

      // If clicked the edge slot, shrink selection
      if (clickedIdx === minIdx || clickedIdx === maxIdx) {
        setSelectedSlotTimes(selectedSlotTimes.filter((t) => t !== slotTime));
        return;
      }

      // If clicked the middle slot of 3 -> reset to just this slot
      setSelectedSlotTimes([slotTime]);
      return;
    }

    // Case 3: Adding a new slot -> must be contiguous (adjacent to min or max)
    const currentIndices = selectedSlotTimes.map(getSlotIndex).sort((a, b) => a - b);
    const minIdx = currentIndices[0];
    const maxIdx = currentIndices[currentIndices.length - 1];

    const isAdjacent = clickedIdx === minIdx - 1 || clickedIdx === maxIdx + 1;

    if (isAdjacent) {
      // Check 3h limit & daily limit
      if (selectedSlotTimes.length >= 3 || selectedSlotTimes.length >= maxAllowedHoursToday) {
        if (selectedSlotTimes.length >= maxAllowedHoursToday && maxAllowedHoursToday < 3) {
          setSlotWarningMsg(formatTemplate(t.bookingMod.maxHoursForDateWarning, { hours: maxAllowedHoursToday }));
        } else {
          setSlotWarningMsg(t.bookingMod.maxContiguousWarning);
        }
        setSelectedSlotTimes([slotTime]);
        return;
      }

      const newIndices = [...currentIndices, clickedIdx].sort((a, b) => a - b);
      const hasBlocked = newIndices.some((i) => {
        const sInfo = getSlotInfo(TIME_SLOTS_GRID[i].time, selectedDateIdx);
        return sInfo.state === 'school' || sInfo.state === 'occupied' || sInfo.state === 'past' || sInfo.state === 'my_booking' || (sInfo.state as any) === 'tournament';
      });
      if (hasBlocked) {
        setSlotWarningMsg(t.bookingMod.intervalIncludesBlocked);
        setSelectedSlotTimes([slotTime]);
        return;
      }
      setSelectedSlotTimes(newIndices.map((i) => TIME_SLOTS_GRID[i].time));
    } else {
      // Non-contiguous -> inform user and reset to newly clicked slot
      setSlotWarningMsg(t.bookingMod.contiguousOnlyWarning);
      setSelectedSlotTimes([slotTime]);
    }
  };

  const handleOccupiedSlotClick = (slotTime: string) => {
    setSlotWarningMsg(null);
    setSelectedSlotTimes([slotTime]);
  };

  const selectedOccupiedInfo = selectedSlotTimes.length > 0 ? getSlotInfo(selectedSlotTimes[0]) : null;
  const isSelectedSlotOccupied = selectedOccupiedInfo?.state === 'occupied';
  const selectedBooking = selectedOccupiedInfo?.booking;
  const isFull = Boolean(selectedBooking && (selectedBooking.isFull || (selectedBooking.participantsCount && selectedBooking.participantsCount >= 15)));

  // Compute strictly continuous overall time range for booking
  const sortedSelected = useMemo(() => {
    return [...selectedSlotTimes].sort((a, b) => {
      const idxA = getSlotIndex(a);
      const idxB = getSlotIndex(b);
      return idxA - idxB;
    });
  }, [selectedSlotTimes]);

  const startTime = sortedSelected[0] ? sortedSelected[0].split(/[-–—]/)[0]?.trim() : '';
  const endTime = sortedSelected[sortedSelected.length - 1] ? sortedSelected[sortedSelected.length - 1].split(/[-–—]/)[1]?.trim() : '';
  const totalHours = selectedSlotTimes.length;

  const hasAnySchoolHourSelected = selectedSlotTimes.some(
    (t) => getSlotInfo(t, selectedDateIdx).state === 'school'
  );

  const handleActionClick = async () => {
    if (selectedSlotTimes.length > 0 && startTime && endTime) {
      if (hasAnySchoolHourSelected) {
        setSlotWarningMsg(t.bookingMod.schoolTimeReserved);
        return;
      }

      if (activeRestriction && !isSelectedSlotOccupied) {
        setIsBlockedModalOpen(true);
        return;
      }

      if (isSelectedSlotOccupied) {
        if (isFull) {
          setSlotWarningMsg(t.bookingMod.gameFullWarning);
          return;
        }
        if (!userProfile && onRequireAuth) {
          onRequireAuth();
          return;
        }
        const targetBookingId = selectedBooking?.id || selectedBooking?.bookingId;
        if (targetBookingId) {
          try {
            const res = await api.createJoinRequest(targetBookingId);
            if (res.success) {
              fetchGroundBookings();
              if (onJoinRequestSent) {
                onJoinRequestSent();
                onClose();
              } else {
                setIsJoinSuccessModalOpen(true);
              }
            } else {
              setSlotWarningMsg(localizeApiError(res.message, lang, t.bookingMod.joinRequestFailed));
            }
          } catch (err: any) {
            setSlotWarningMsg(localizeApiError(err.message, lang, t.bookingMod.joinRequestError));
          }
        }
      } else {
        const slotObj: TimeSlot = {
          id: `slot-${startTime}-${endTime}`,
          time: `${startTime} – ${endTime}`,
          isAvailable: true,
        };
        onBook(venue, activeDay.fullDateStr, slotObj);
      }
    }
  };

  // Touch swipe down handlers to close modal
  const handleTouchStart = (e: React.TouchEvent) => {
    touchStartY.current = e.touches[0].clientY;
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (touchStartY.current !== null) {
      const touchEndY = e.changedTouches[0].clientY;
      const deltaY = touchEndY - touchStartY.current;
      if (deltaY > 60) {
        onClose();
      }
      touchStartY.current = null;
    }
  };

  const activeDayLabel =
    selectedDateIdx === 0
      ? `${t.today} (${activeDay.day}, ${activeDay.fullDateStr.slice(0, 5)})`
      : selectedDateIdx === 1
      ? `${t.tomorrow} (${activeDay.day}, ${activeDay.fullDateStr.slice(0, 5)})`
      : `${activeDay.day}, ${activeDay.fullDateStr}`;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/45 backdrop-blur-[1px] animate-fade-in"
      onClick={onClose}
    >
      <div
        className="w-full max-w-[440px] bg-background border-t sm:border border-border rounded-t-2xl sm:rounded-xl shadow-2xl flex flex-col max-h-[90vh] overflow-hidden animate-slide-up text-foreground mx-auto"
        onClick={(e) => e.stopPropagation()}
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
        data-testid="venue-card-modal"
      >
        {/* Mobile Grabber */}
        <div className="pt-2.5 flex justify-center sm:hidden shrink-0">
          <div className="w-10 h-1 bg-border rounded-full" />
        </div>

        {/* Sheet Header */}
        <div className="px-4 pt-3 pb-3 border-b border-border flex items-start justify-between gap-3 shrink-0">
          <div className="space-y-1 min-w-0 flex-1">
            <Badge variant="secondary" className="rounded-full px-2 py-0.5 text-xs font-normal border-0">
              {getSportIcon(venue.sport)} {getSportLabel(venue.sport, undefined, lang)}
            </Badge>

            <h2 className="text-lg font-bold text-foreground tracking-tight leading-snug">
              {venue.title}
            </h2>

            <p className="text-sm text-muted-foreground truncate">
              {venue.address}
              {distanceText ? ` • ${distanceText}` : ''}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <Button
              type="button"
              variant="secondary"
              size="icon"
              onClick={() => {
                if (!userProfile && onRequireAuth) {
                  onRequireAuth();
                  return;
                }
                onToggleFavorite(venue.id);
              }}
              className={`h-9 w-9 rounded-lg shadow-none ${
                isFavorite
                  ? 'bg-mint-surface text-destructive hover:bg-mint-surface/80'
                  : 'bg-secondary text-muted-foreground hover:text-foreground'
              }`}
              aria-label={t.bookingMod.addToFavorites}
              title={t.bookingMod.addToFavorites}
            >
              <Heart
                className={`w-4 h-4 transition-colors ${
                  isFavorite ? 'fill-destructive text-destructive' : ''
                }`}
              />
            </Button>

            <Button
              type="button"
              variant="secondary"
              size="icon"
              onClick={onClose}
              className="h-9 w-9 rounded-lg bg-secondary text-muted-foreground hover:text-foreground shadow-none"
              aria-label={t.close}
              title={t.close}
            >
              <X className="w-4 h-4" />
            </Button>
          </div>
        </div>

        {/* Scrollable Sheet Body */}
        <div className="flex-1 overflow-y-auto px-4 py-3.5 space-y-3.5">
          {/* Limit Info Alert matching Figma #4036:3825 */}
          <Alert className="bg-secondary/80 border-border rounded-[10px] py-2 px-3 flex items-center gap-2">
            <Info className="w-4 h-4 text-muted-foreground shrink-0" />
            <AlertDescription className="text-xs text-muted-foreground">
              {maxAllowedHoursToday < 3
                ? formatTemplate(t.bookingMod.remainingDailyLimit, { hours: maxAllowedHoursToday })
                : t.bookingMod.dailyLimitInfo}
            </AlertDescription>
          </Alert>

          {/* Section Title & Full-Width Date Selector Dropdown (#4036:3944) */}
          <div className="space-y-2.5">
            <h3 className="text-base font-bold text-foreground">
              {t.bookingMod.selectDateTimeHeading}
            </h3>

            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="outline"
                  data-testid="venue-date-select"
                  className="w-full h-9 px-3 rounded-[10px] border-border bg-background text-sm font-normal justify-between shadow-none"
                >
                  <span>{activeDayLabel}</span>
                  <ChevronDown className="w-4 h-4 text-muted-foreground shrink-0" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="start"
                sideOffset={4}
                collisionPadding={8}
                className="w-[360px] max-w-[calc(100vw-2rem)] rounded-xl border border-border bg-popover p-1.5 shadow-lg z-[9999]"
              >
                {upcomingDays.map((item, idx) => {
                  const labelText =
                    idx === 0
                      ? `${t.today} (${item.day}, ${item.fullDateStr.slice(0, 5)})`
                      : idx === 1
                      ? `${t.tomorrow} (${item.day}, ${item.fullDateStr.slice(0, 5)})`
                      : `${item.day}, ${item.fullDateStr}`;
                  const isSelected = idx === selectedDateIdx;
                  return (
                    <DropdownMenuItem
                      key={item.isoDateStr}
                      onSelect={() => setSelectedDateIdx(idx)}
                      className={`flex items-center justify-between px-2.5 py-2 text-xs font-medium rounded-lg cursor-pointer ${
                        isSelected
                          ? 'bg-mint-surface text-brand-dark font-semibold focus:bg-mint-surface focus:text-brand-dark'
                          : 'text-foreground'
                      }`}
                    >
                      <span>{labelText}</span>
                      {isSelected && <Check className="w-3.5 h-3.5 text-primary" />}
                    </DropdownMenuItem>
                  );
                })}
              </DropdownMenuContent>
            </DropdownMenu>

            {/* 2-Column Time Slots Grid matching Figma #4036:3825 */}
            <div className="grid grid-cols-2 gap-1.5">
              {TIME_SLOTS_GRID.map((slotItem, idx) => {
                const isSelected = selectedSlotTimes.includes(slotItem.time);
                const info = getSlotInfo(slotItem.time, selectedDateIdx);

                if ((info.state as any) === 'tournament') {
                  return null;
                }

                const slotParts = slotItem.time.split(/[-–—]/).map((p) => p.trim());
                const sMin = toMinutes(slotParts[0]);
                const eMin = toMinutes(slotParts[1]);

                const isSlotInFilter =
                  filterSlots &&
                  filterSlots.some((fs) => {
                    const fParts = fs.split(/[-–—]/).map((p) => p.trim());
                    return toMinutes(fParts[0]) === sMin && toMinutes(fParts[1]) === eMin;
                  });

                // State 1: Past
                if (info.state === 'past') {
                  return (
                    <button
                      key={idx}
                      type="button"
                      disabled
                      className="h-9 px-2 rounded-lg bg-secondary/70 text-muted-foreground/50 text-xs font-medium cursor-not-allowed flex items-center justify-center select-none"
                      title={t.bookingMod.pastTimeTitle}
                    >
                      <span className="line-through">{slotItem.time}</span>
                    </button>
                  );
                }

                // State 2: School Hours
                if (info.state === 'school') {
                  return (
                    <button
                      key={idx}
                      type="button"
                      disabled
                      className="h-9 px-2.5 rounded-lg bg-secondary/80 text-muted-foreground/70 text-xs font-medium cursor-not-allowed flex items-center justify-between gap-1 select-none"
                      title={t.bookingMod.schoolHoursTitle}
                    >
                      <span className="truncate">{slotItem.time}</span>
                      <span className="text-[10px] shrink-0">{t.bookingMod.schoolHoursBadge}</span>
                    </button>
                  );
                }

                // State 3: My Booking
                if (info.state === 'my_booking') {
                  return (
                    <div
                      key={idx}
                      className="h-9 px-2.5 rounded-lg bg-emerald-tint border border-primary/50 text-brand-dark text-xs font-semibold flex items-center justify-between gap-1 select-none"
                      title={t.bookingMod.yourActiveBookingTitle}
                    >
                      <span className="truncate">{slotItem.time}</span>
                      <span className="text-[10px] shrink-0">{t.bookingMod.yourShortBadge}</span>
                    </div>
                  );
                }

                // State 4: Occupied by another user (amber)
                if (info.state === 'occupied') {
                  return (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => handleOccupiedSlotClick(slotItem.time)}
                      className={`h-9 px-2.5 rounded-lg text-xs font-medium flex items-center justify-between gap-1 transition-colors cursor-pointer ${
                        isSelected
                          ? 'bg-warning-surface border-2 border-primary text-warning-foreground font-semibold'
                          : 'bg-warning-surface text-warning-foreground hover:bg-warning-surface/80'
                      }`}
                      title={t.bookingMod.occupiedSlotTitle}
                    >
                      <span className="truncate">{slotItem.time}</span>
                      <span className="text-[10px] font-semibold shrink-0">
                        {isSelected ? t.selectedCount : t.bookingMod.occupiedBadge}
                      </span>
                    </button>
                  );
                }

                // State 5: Available
                return (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => handleSlotClick(slotItem.time)}
                    data-slot-time={slotItem.time}
                    className={`relative h-9 px-2.5 rounded-lg text-xs sm:text-sm font-medium flex items-center justify-center gap-1 transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-mint-surface border-2 border-primary text-brand-dark font-semibold'
                        : isSlotInFilter
                        ? 'bg-emerald-tint border border-primary/50 text-brand-dark font-medium'
                        : 'bg-secondary hover:bg-secondary/80 text-foreground'
                    }`}
                  >
                    <span className="whitespace-nowrap">{slotItem.time}</span>
                    {isSelected && <Check className="w-3.5 h-3.5 text-primary shrink-0" />}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Warning Alert */}
          {slotWarningMsg && (
            <Alert className="bg-warning-surface text-warning-foreground border-0 rounded-lg py-2.5 px-3 animate-fade-in">
              <AlertCircle className="w-4 h-4 text-warning-foreground" />
              <AlertDescription className="text-xs font-medium text-warning-foreground">
                {slotWarningMsg}
              </AlertDescription>
            </Alert>
          )}

          {/* Occupied Slot Join Alert matching Figma #4107:7821 */}
          {isSelectedSlotOccupied && (
            <Alert className="bg-warning-surface text-warning-foreground border-0 rounded-[10px] py-2.5 px-3 animate-fade-in">
              <AlertCircle className="w-4 h-4 text-warning-foreground" />
              <AlertDescription className="text-xs font-medium text-warning-foreground">
                {isFull
                  ? t.bookingMod.gameFullWarning
                  : t.bookingMod.occupiedJoinHint}
              </AlertDescription>
            </Alert>
          )}
        </div>

        {/* Sticky Sheet Footer matching Figma #4036:3825 */}
        <div className="bg-secondary/70 border-t border-border p-4 shrink-0">
          <Button
            type="button"
            disabled={
              selectedSlotTimes.length === 0 ||
              hasAnySchoolHourSelected ||
              (isSelectedSlotOccupied && isFull)
            }
            onClick={handleActionClick}
            className="w-full h-10 rounded-lg bg-primary hover:bg-primary/90 text-primary-foreground text-sm font-medium shadow-none"
          >
            {isSelectedSlotOccupied
              ? isFull
                ? t.bookingMod.allSlotsFullBtn
                : t.play.joinOffer
              : totalHours > 0
              ? `${t.bookNow} (${startTime} – ${endTime} • ${totalHours} ${t.hoursShort})`
              : t.bookNow}
          </Button>
        </div>
      </div>

      {/* Join Request Success Toast / Dialog matching Figma #4194:14940 */}
      <Dialog
        open={isJoinSuccessModalOpen}
        onOpenChange={(open) => {
          if (!open) {
            setIsJoinSuccessModalOpen(false);
            onClose();
          }
        }}
      >
        <DialogContent className="max-w-[360px] text-center space-y-3" showCloseButton={false}>
          <div className="w-12 h-12 mx-auto rounded-full bg-mint-surface text-primary flex items-center justify-center">
            <Check className="w-6 h-6" />
          </div>
          <DialogHeader className="text-center sm:text-center">
            <DialogTitle>{t.bookingMod.joinRequestSentTitle}</DialogTitle>
            <DialogDescription className="text-center">
              {t.app.joinRequestSent}
            </DialogDescription>
          </DialogHeader>
          <Button
            type="button"
            onClick={() => {
              setIsJoinSuccessModalOpen(false);
              onClose();
            }}
            className="w-full h-10 rounded-lg"
          >
            {t.bookingRestricted.gotItButton}
          </Button>
        </DialogContent>
      </Dialog>

      {/* Booking Blocked / Restriction Informative Modal */}
      <BookingBlockedModal
        isOpen={isBlockedModalOpen}
        onClose={() => setIsBlockedModalOpen(false)}
        scope={activeRestriction?.scope}
        reason={activeRestriction?.reason}
        blockedUntil={activeRestriction?.blockedUntil}
        currentLang={lang}
      />
    </div>
  );
};
