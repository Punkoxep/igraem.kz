import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { Heart, Check, Star, AlertCircle, ShieldAlert, Trophy, Users } from 'lucide-react';
import { Venue, TimeSlot, Booking, PickupLobby } from '../types';
import { calculateDistanceMeters, formatDistance } from '../utils/geo';
import { api, UserProfile, SportEvent } from '../services/api';
import { isFeatureEnabled } from '../config/features';
import { Language, translations } from '../i18n/translations';
import { BookingBlockedModal } from './BookingBlockedModal';
import { CreateEventModal } from './events/CreateEventModal';
import { EventDetailModal } from './events/EventDetailModal';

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
}

const getUpcomingDays = () => {
  const dayNames = ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];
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
  currentLang = 'ru',
  onClose,
  onBook,
  isFavorite,
  onToggleFavorite,
  onRequireAuth,
  filterSlots = [],
  filterDateStr,
  venues = [],
  onOpenEventDetail,
  lobbies = [],
  onOpenCreateLobby,
  onOpenLobbyDetail,
}) => {
  if (!venue) return null;

  const t = translations[currentLang];

  const venueLobbies = useMemo(() => {
    if (!venue || !lobbies) return [];
    return lobbies.filter((l) => l.groundId === venue.id && (l.status === 'OPEN' || l.status === 'FULL'));
  }, [venue, lobbies]);

  // Calculate real GPS distance in meters/km if user geolocation is enabled
  const distanceText = useMemo(() => {
    if (!userCoords || !venue || !userCoords.lat || !userCoords.lng) return null;
    const meters = calculateDistanceMeters(userCoords.lat, userCoords.lng, venue.lat, venue.lng);
    return formatDistance(meters);
  }, [userCoords, venue]);

  const upcomingDays = useMemo(() => getUpcomingDays(), []);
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
  const [isCreateEventModalOpen, setIsCreateEventModalOpen] = useState(false);
  const [selectedEventForDetail, setSelectedEventForDetail] = useState<SportEvent | null>(null);

  const canOrganizeEvent = useMemo(() => {
    return isFeatureEnabled('events_tournaments', userProfile);
  }, [userProfile]);

  const [isJoinSuccessModalOpen, setIsJoinSuccessModalOpen] = useState(false);
  const [isBlockedModalOpen, setIsBlockedModalOpen] = useState(false);
  const [slotWarningMsg, setSlotWarningMsg] = useState<string | null>(null);
  const touchStartY = useRef<number | null>(null);

  // Check if user is currently restricted from booking on this venue or globally
  const activeRestriction = useMemo(() => {
    if (!userProfile) return null;
    if (userProfile.is_blocked) {
      return {
        reason: 'Блокировка аккаунта администрацией',
        blockedUntil: userProfile.banned_until,
      };
    }
    if (userProfile.is_banned && userProfile.banned_until && new Date(userProfile.banned_until) > new Date()) {
      return {
        reason: 'Неявка или опоздание на забронированное время (нарушение правил площадки)',
        blockedUntil: userProfile.banned_until,
      };
    }
    if (userProfile.userBans && Array.isArray(userProfile.userBans)) {
      const active = userProfile.userBans.find(
        (b) => new Date(b.banned_until) > new Date() && (!b.ground_id || b.ground_id === venue?.id)
      );
      if (active) {
        return {
          reason: active.reason || 'Неявка или опоздание на забронированное время (нарушение правил площадки)',
          blockedUntil: active.banned_until,
        };
      }
    }
    return null;
  }, [userProfile, venue?.id]);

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

    // State 2: Школьные часы (уроки физкультуры)
    const isSchoolCourt = venue.isSchoolCourt !== false || (venue.title && venue.title.toLowerCase().includes('школ'));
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
    if (sDays === 'VACATION' || sDays === 'NONE' || sDays === 'КАНИКУЛЫ') {
      isSchoolDay = false; // Каникулы: слоты НЕ блокируются, доступны для брони
    } else if (sDays === '7-DAY' || sDays === 'ALL' || sDays === 'EVERYDAY') {
      isSchoolDay = true; // Все дни (0..6)
    } else if (sDays === '6-DAY' || sDays === 'MON_SAT' || sDays === '6-ДНЕВКА') {
      isSchoolDay = dayOfWeek >= 1 && dayOfWeek <= 6; // Пн–Сб (1..6)
    } else {
      // '5-day' / 'MON_FRI' (Пн–Пт: 1..5) - default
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
        label: `${slotTime} (🏫 Уроки)`,
        badge: '🏫 Уроки',
      };
    }

    const overlaps = (sA: string, eA: string, sB: string, eB: string) => {
      if (!sA || !eA || !sB || !eB) return false;
      return sA < eB && eA > sB;
    };

    // State 2.5: Турнир / Мероприятие (Approved Event)
    const tournament = approvedTournaments.find((t) =>
      overlaps(slotStart, slotEnd, t.start_time, t.end_time)
    );
    if (tournament) {
      return {
        state: 'tournament' as const,
        isTournament: true,
        label: `${slotTime} (🏆 ${tournament.title})`,
        badge: '🏆 Турнир',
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

    // State 3: «Ваша бронь» (создатель бронирования)
    if (isHost) {
      return {
        state: 'my_booking' as const,
        label: `${slotTime} (Ваша бронь)`,
        badge: 'Ваша бронь',
        booking: apiBooking || myLocalBooking,
      };
    }

    // State 3.2: «Вы участвуете» (одобренный участник совместной игры)
    if (isParticipant) {
      return {
        state: 'my_booking' as const,
        label: `${slotTime} (Вы участвуете)`,
        badge: 'Вы участвуете',
        booking: apiBooking || myLocalBooking,
      };
    }

    // State 4: «Занято другим пользователем»
    const isVenueOcc = venue.occupiedSlots?.some((occ) => {
      const occDate = occ.booking_date;
      if (occDate !== targetFullDate && occDate !== targetIsoDate) return false;
      return overlaps(slotStart, slotEnd, occ.start_time, occ.end_time);
    });

    if (apiBooking || isVenueOcc) {
      return {
        state: 'occupied' as const,
        label: `${slotTime} (Занято)`,
        badge: 'Занято',
        booking: apiBooking,
      };
    }

    // State 5: «Свободный слот»
    return {
      state: 'available' as const,
      label: slotTime,
    };
  }, [selectedDateIdx, upcomingDays, venue, groundBookings, userBookings]);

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
        busySlots.push({ slot: slotTime, reason: info.badge || (info.state === 'past' ? 'Прошедшее время' : 'Занято') });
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
  }, [filterSlots, selectedDateIdx, getSlotInfo]);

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
      setSlotWarningMsg('Вы исчерпали суточный лимит бронирований (3 часа в сутки на пользователя).');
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
          setSlotWarningMsg(`Доступно для бронирования не более ${maxAllowedHoursToday} ч на эту дату (суточный лимит: 3 ч).`);
        } else {
          setSlotWarningMsg('В одной брони можно выбрать максимум 3 часа подряд.');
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
        setSlotWarningMsg('Выбранный интервал включает зарезервированные школьные часы, турниры или занятые слоты.');
        setSelectedSlotTimes([slotTime]);
        return;
      }
      setSelectedSlotTimes(newIndices.map((i) => TIME_SLOTS_GRID[i].time));
    } else {
      // Non-contiguous -> inform user and reset to newly clicked slot
      setSlotWarningMsg('В одной брони можно выбрать только непрерывное время. Для разного времени создайте отдельные брони.');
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
        setSlotWarningMsg('Данное время зарезервировано для школьных занятий');
        return;
      }

      if (activeRestriction && !isSelectedSlotOccupied) {
        setIsBlockedModalOpen(true);
        return;
      }

      if (isSelectedSlotOccupied) {
        if (isFull) {
          setSlotWarningMsg('Все места на эту игру уже заняты (15/15)');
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
              setIsJoinSuccessModalOpen(true);
              fetchGroundBookings();
            } else {
              setSlotWarningMsg(res.message || 'Не удалось отправить заявку');
            }
          } catch (err: any) {
            setSlotWarningMsg(err.message || 'Ошибка при отправке заявки');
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

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 backdrop-blur-xs animate-fade-in"
      onClick={onClose}
    >
      <div
        className="w-full max-w-[430px] bg-white rounded-t-3xl shadow-2xl flex flex-col overflow-hidden animate-slide-up p-5 text-slate-900 mx-auto"
        onClick={(e) => e.stopPropagation()}
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
      >
        {/* Swipe Down Bar Indicator */}
        <div className="w-12 h-1.5 bg-slate-200 rounded-full mx-auto mb-3" />

        {/* Top Header info */}
        <div className="flex items-start justify-between gap-3 mb-3">
          <div className="space-y-1 min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] font-bold text-[#00B050] bg-[#E8F8F0] px-2 py-0.5 rounded-lg border border-[#00B050]/20">
                {venue.sport === 'football' ? '⚽ Футбол' : '🏀 Баскетбол'}
              </span>
              <div className="flex items-center gap-1 text-slate-400 text-xs font-semibold">
                <span>{venue.city}</span>
                {distanceText && (
                  <>
                    <span>•</span>
                    <span className="text-[#00B050] font-bold">{distanceText}</span>
                  </>
                )}
              </div>
            </div>

            <h2 className="text-lg font-bold text-slate-900 tracking-tight leading-snug truncate">
              {venue.title}
            </h2>
            <p className="text-xs text-slate-500 font-medium truncate">{venue.address}</p>

            {/* Filter Slot Match Badge */}
            {filterAvailability && (
              <div className="pt-1 flex items-center flex-wrap gap-1.5 animate-fade-in">
                {filterAvailability.isFullMatch && (
                  <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold bg-[#E8F8F0] text-[#009644] border border-[#00B050]/30 shadow-xs">
                    <Check className="w-3.5 h-3.5 stroke-[2.5px] text-[#00B050]" />
                    <span>Свободно: {filterAvailability.freeCount} {filterAvailability.freeCount === 1 ? 'час' : 'ч'} (полностью)</span>
                  </div>
                )}
                {filterAvailability.isPartialMatch && (
                  <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold bg-amber-50 text-amber-800 border border-amber-300 shadow-xs">
                    <span className="text-amber-600">⚡</span>
                    <span>
                      {filterAvailability.freeCount === 1
                        ? `Свободен 1 слот: ${filterAvailability.freeSlots[0].replace(/\s*[-–—]\s*/g, '–')}`
                        : `Доступно ${filterAvailability.freeCount} из ${filterAvailability.totalRequested} ч`}
                    </span>
                  </div>
                )}
                {filterAvailability.isNone && (
                  <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-slate-100 text-slate-500 border border-slate-200">
                    <span>✕ Нет свободных слотов из выбранных</span>
                  </div>
                )}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => {
              if (!userProfile && onRequireAuth) {
                onRequireAuth();
                return;
              }
              onToggleFavorite(venue.id);
            }}
            className="w-10 h-10 rounded-2xl bg-[#F8FAFC] border border-slate-100 flex items-center justify-center text-slate-400 hover:text-red-500 hover:bg-red-50/50 transition-all shrink-0 cursor-pointer"
          >
            <Heart
              className={`w-5 h-5 transition-colors ${
                isFavorite ? 'fill-red-500 text-red-500' : 'text-slate-400'
              }`}
            />
          </button>
        </div>

        {/* Date Selector Header */}
        <div className="flex items-center justify-between mb-2">
          <span className="text-xs font-bold text-slate-900">Выберите время:</span>
          <span className="text-[11px] font-semibold text-slate-400">
            {maxAllowedHoursToday < 3
              ? `Осталось лимита: ${maxAllowedHoursToday} ч`
              : 'Лимит: до 3 часов в сутки'}
          </span>
        </div>

        {/* Dates Horizontal Picker */}
        <div className="grid grid-cols-6 gap-1.5 mb-3">
          {upcomingDays.map((item, idx) => {
            const isSelected = idx === selectedDateIdx;
            return (
              <button
                key={idx}
                type="button"
                onClick={() => {
                  setSelectedDateIdx(idx);
                }}
                className={`py-2.5 px-1 rounded-2xl flex flex-col items-center justify-center transition-all cursor-pointer ${
                  isSelected
                    ? 'bg-[#E8F8F0] border-2 border-[#00B050] text-slate-900 shadow-xs'
                    : 'bg-[#F8FAFC] border border-slate-100 text-slate-900 hover:bg-slate-100'
                }`}
              >
                <span className="text-[11px] font-semibold text-slate-500">{item.day}</span>
                <span className="text-sm font-bold text-slate-900 mt-0.5">{item.num}</span>
              </button>
            );
          })}
        </div>

        {/* Organize Event Button (Tester & Admin Feature Gated) */}
        {canOrganizeEvent && (
          <button
            type="button"
            onClick={() => setIsCreateEventModalOpen(true)}
            className="w-full py-2.5 px-4 mb-2.5 rounded-2xl bg-gradient-to-r from-emerald-50 to-teal-50 hover:from-emerald-100 hover:to-teal-100 border border-emerald-300 text-emerald-800 font-bold text-xs flex items-center justify-center gap-2 transition cursor-pointer shadow-xs"
          >
            <Trophy className="w-4 h-4 text-emerald-600" />
            <span>Организовать мероприятие на этой площадке</span>
          </button>
        )}

        {/* Matchmaking / Pickup Game Button */}
        {onOpenCreateLobby && venue && (
          <button
            type="button"
            onClick={() => onOpenCreateLobby(venue)}
            className="w-full py-2.5 px-4 mb-3 rounded-2xl bg-[#E8F8F0] hover:bg-[#d6f4e4] border border-[#00B050]/40 text-[#00873d] font-bold text-xs flex items-center justify-center gap-2 transition cursor-pointer shadow-xs active:scale-98"
          >
            <Users className="w-4 h-4 text-[#00B050]" />
            <span>Собрать игру / найти команду на этой площадке</span>
          </button>
        )}

        {/* Active Pickup Lobbies on this Venue */}
        {venueLobbies.length > 0 && (
          <div className="space-y-2 mb-3">
            <div className="text-[11px] font-bold text-slate-700 uppercase tracking-wider flex items-center justify-between">
              <span>Сборы игроков на корте:</span>
              <span className="text-[#00B050] font-semibold">{venueLobbies.length} активных</span>
            </div>
            {venueLobbies.map((lob) => {
              const spots = lob.spotsLeft ?? Math.max(0, lob.targetPlayers - (lob.participants?.filter(p => p.status === 'APPROVED').length || 0));
              const startT = new Date(lob.startTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
              const endT = new Date(lob.endTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
              return (
                <div
                  key={lob.id}
                  onClick={() => onOpenLobbyDetail && onOpenLobbyDetail(lob.id)}
                  className="p-3 rounded-2xl bg-slate-50 hover:bg-emerald-50/50 border border-slate-200/90 flex items-center justify-between gap-3 cursor-pointer transition-all"
                >
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-bold text-slate-900 truncate">
                      {lob.title}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {startT} – {endT} • Свободно: <span className="font-bold text-[#00B050]">+{spots} мест</span>
                    </div>
                  </div>
                  <span className="px-2.5 py-1 bg-white border border-slate-200 text-xs font-semibold text-slate-700 rounded-xl shadow-2xs shrink-0">
                    Подробнее →
                  </span>
                </div>
              );
            })}
          </div>
        )}

        {/* Approved Tournament / Event Banners */}
        {approvedTournaments.length > 0 && (
          <div className="space-y-2 mb-3">
            {approvedTournaments.map((t) => (
              <div
                key={t.id}
                className="p-3.5 rounded-2xl bg-gradient-to-r from-amber-500/15 via-amber-100/40 to-emerald-500/10 border border-amber-300/80 shadow-xs flex items-center justify-between gap-3"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-11 h-11 rounded-xl bg-amber-100 border border-amber-300 flex items-center justify-center shrink-0 shadow-2xs">
                    {t.logo_url ? (
                      <img src={t.logo_url} alt="Logo" className="w-9 h-9 object-contain rounded-lg" />
                    ) : (
                      <span className="text-xl">🏆</span>
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-slate-900 truncate">
                      {t.title}
                    </div>
                    <div className="text-[11px] font-semibold text-amber-900 flex items-center gap-1.5 mt-0.5">
                      <span>{t.start_time} — {t.end_time}</span>
                      <span>•</span>
                      <span className="text-amber-800 font-bold">Турнир / Мероприятие</span>
                    </div>
                    {t.organization && (
                      <div className="text-[10px] text-slate-500 truncate mt-0.5">
                        Организатор: {t.organization}
                      </div>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    if (onOpenEventDetail) {
                      onOpenEventDetail(t);
                    } else {
                      setSelectedEventForDetail(t);
                    }
                  }}
                  className="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 active:scale-95 text-white font-bold text-xs shrink-0 shadow-xs transition cursor-pointer flex items-center gap-1"
                >
                  <span>Подробнее</span>
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Time Slots Grid (5 distinct states: past, school, my_booking, occupied, available) */}
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 mb-3 max-h-[320px] overflow-y-auto pr-0.5">
          {TIME_SLOTS_GRID.map((slotItem, idx) => {
            const isSelected = selectedSlotTimes.includes(slotItem.time);
            const info = getSlotInfo(slotItem.time, selectedDateIdx);

            // If covered by approved tournament, skip rendering individual slot
            if ((info.state as any) === 'tournament') {
              return null;
            }

            const slotParts = slotItem.time.split(/[-–—]/).map((p) => p.trim());
            const sMin = toMinutes(slotParts[0]);
            const eMin = toMinutes(slotParts[1]);

            const isSlotInFilter = filterSlots && filterSlots.some((fs) => {
              const fParts = fs.split(/[-–—]/).map((p) => p.trim());
              return toMinutes(fParts[0]) === sMin && toMinutes(fParts[1]) === eMin;
            });

            // State 1: «Прошедшее время»
            if (info.state === 'past') {
              return (
                <button
                  key={idx}
                  type="button"
                  disabled={true}
                  className="relative py-3 px-3.5 rounded-2xl text-xs bg-[#F4F4F6] border border-slate-100 text-slate-400 font-medium cursor-not-allowed pointer-events-none flex items-center justify-center select-none opacity-60"
                  title="Время уже прошло"
                >
                  <span className="whitespace-nowrap text-center">{slotItem.time}</span>
                </button>
              );
            }

            // State 2: «Школьные часы (Уроки физкультуры)»
            if (info.state === 'school') {
              return (
                <button
                  key={idx}
                  type="button"
                  disabled={true}
                  className="py-3 px-3.5 rounded-2xl text-xs font-semibold flex items-center justify-between shadow-xs select-none opacity-60 cursor-not-allowed pointer-events-none bg-slate-100 border border-slate-200 text-slate-400"
                  title="Школьные часы: зарезервировано под уроки физкультуры и занятия для школьников"
                >
                  <span className="truncate mr-1 text-slate-400 font-medium">{slotItem.time}</span>
                  <span className="text-[10px] bg-slate-200/90 text-slate-500 px-2 py-0.5 rounded-md font-bold shrink-0 flex items-center gap-0.5 border border-slate-300/60">
                    🏫 Уроки
                  </span>
                </button>
              );
            }

            // State 3: «Ваша бронь» (занято текущим пользователем)
            if (info.state === 'my_booking') {
              return (
                <div
                  key={idx}
                  className="py-3 px-3.5 rounded-2xl text-xs bg-[#E8F8F0] border-2 border-[#00B050] text-[#009644] font-bold flex items-center justify-between opacity-95 cursor-not-allowed select-none shadow-xs"
                  title="Ваше активное бронирование на этой площадке"
                >
                  <span className="truncate mr-1">{slotItem.time}</span>
                  <span className="text-[10px] bg-[#00B050] text-white px-1.5 py-0.5 rounded-md font-bold shrink-0">
                    Ваша бронь
                  </span>
                </div>
              );
            }

            // State 4: «Занято другим пользователем»
            if (info.state === 'occupied') {
              return (
                <button
                  key={idx}
                  type="button"
                  onClick={() => handleOccupiedSlotClick(slotItem.time)}
                  className={`py-3 px-3.5 rounded-2xl text-xs transition-all flex items-center justify-between font-bold cursor-pointer ${
                    isSelected
                      ? 'bg-[#FFF4E5] border-2 border-[#D97706] text-[#D97706] shadow-xs'
                      : 'bg-[#FFF4E5] border border-[#FDE68A] text-[#D97706] hover:bg-[#FFE8CC]'
                  }`}
                  title="Этот слот занят, но вы можете отправить запрос на присоединение"
                >
                  <span className="truncate mr-1">{slotItem.time}</span>
                  <span className="text-[10px] bg-[#D97706] text-white px-1.5 py-0.5 rounded-md font-bold shrink-0">
                    {isSelected ? 'Выбрано' : 'Занято'}
                  </span>
                </button>
              );
            }

            // State 5: «Свободный слот»
            return (
              <button
                key={idx}
                type="button"
                onClick={() => handleSlotClick(slotItem.time)}
                className={`relative py-3 px-2 rounded-2xl text-xs transition-all flex items-center justify-center cursor-pointer ${
                  isSelected
                    ? 'bg-[#E8F8F0] border-2 border-[#00B050] ring-2 ring-[#00B050]/40 text-slate-900 font-bold shadow-xs'
                    : isSlotInFilter
                    ? 'bg-[#F0FDF4] hover:bg-[#E8F8F0] text-[#009644] font-bold border-2 border-[#00B050] shadow-xs'
                    : 'bg-[#F8FAFC] hover:bg-slate-100 text-slate-900 font-semibold border border-slate-100'
                }`}
              >
                <span className="whitespace-nowrap text-center">{slotItem.time}</span>
                {isSelected ? (
                  <Check className="w-3.5 h-3.5 stroke-[2.5px] text-[#00B050] absolute right-[4px] top-1/2 -translate-y-1/2" />
                ) : isSlotInFilter ? (
                  <span className="text-[10px] bg-[#00B050] text-white px-1.5 py-0.5 rounded-md font-bold absolute right-[4px] top-1/2 -translate-y-1/2">
                    ✓
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>

        {/* Informative Warning Toast for non-contiguous or limit alerts */}
        {slotWarningMsg && (
          <div className="text-xs text-amber-800 font-semibold text-center mb-3 bg-amber-50 p-2.5 rounded-xl border border-amber-200 animate-fade-in flex items-center justify-center gap-1.5">
            <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
            <span>{slotWarningMsg}</span>
          </div>
        )}

        {/* Yellow Alert when an occupied slot is selected */}
        {isSelectedSlotOccupied && (
          <div className="text-xs text-[#D97706] font-semibold text-center mb-3 bg-[#FFF4E5] p-3 rounded-2xl border border-[#FDE68A] animate-fade-in">
            {isFull
              ? 'Все места на эту игру уже заняты (15/15)'
              : 'Этот слот занят, но вы можете отправить запрос, чтобы присоединиться к игре'}
          </div>
        )}

        {/* Bottom Action Area */}
        <div className="pt-3 border-t border-slate-100">
          <button
            type="button"
            disabled={
              selectedSlotTimes.length === 0 ||
              hasAnySchoolHourSelected ||
              (isSelectedSlotOccupied && isFull)
            }
            onClick={handleActionClick}
            className="w-full bg-[#00B050] hover:bg-[#009644] text-white font-bold py-4 rounded-2xl flex items-center justify-center shadow-md shadow-[#00B050]/20 transition-all text-base disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
          >
            <span>
              {isSelectedSlotOccupied
                ? isFull
                  ? 'Все места заняты (15/15)'
                  : 'Присоединиться к игре'
                : totalHours > 0
                ? `Забронировать (${startTime} – ${endTime} • ${totalHours} ${totalHours === 1 ? 'час' : 'часа'})`
                : 'Забронировать'}
            </span>
          </button>
        </div>
      </div>

      {/* Join Request Success Modal Popup */}
      {isJoinSuccessModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4 animate-fade-in"
          onClick={() => {
            setIsJoinSuccessModalOpen(false);
            onClose();
          }}
        >
          <div
            className="w-full max-w-[380px] bg-white rounded-3xl p-6 shadow-2xl text-center space-y-4 animate-fade-in text-slate-900"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-14 h-14 mx-auto rounded-full bg-[#E8F8F0] text-[#00B050] flex items-center justify-center">
              <Check className="w-7 h-7 stroke-[2.5px]" />
            </div>

            <div className="space-y-1.5">
              <h3 className="text-base font-bold text-slate-900">Запрос отправлен</h3>
              <p className="text-xs text-slate-500 font-medium leading-relaxed">
                Ваш запрос отправлен организатору. Как только он будет одобрен, вы получите уведомление
              </p>
            </div>

            <button
              type="button"
              onClick={() => {
                setIsJoinSuccessModalOpen(false);
                onClose();
              }}
              className="w-full bg-[#00B050] hover:bg-[#009644] text-white font-bold py-3.5 rounded-2xl text-xs transition-all shadow-md shadow-[#00B050]/20 cursor-pointer"
            >
              Закрыть
            </button>
          </div>
        </div>
      )}

      {/* Booking Blocked / Restriction Informative Modal */}
      <BookingBlockedModal
        isOpen={isBlockedModalOpen}
        onClose={() => setIsBlockedModalOpen(false)}
        reason={activeRestriction?.reason}
        blockedUntil={activeRestriction?.blockedUntil}
        currentLang={currentLang}
      />

      {/* Create Event Modal */}
      <CreateEventModal
        isOpen={isCreateEventModalOpen}
        onClose={() => setIsCreateEventModalOpen(false)}
        venue={venue}
        venues={venues.length > 0 ? venues : [venue]}
        defaultDateStr={activeDay.isoDateStr}
        userProfile={userProfile}
        onSuccess={() => {
          fetchGroundEvents();
        }}
      />

      {/* Event Detail Modal */}
      <EventDetailModal
        isOpen={!!selectedEventForDetail}
        onClose={() => setSelectedEventForDetail(null)}
        initialEvent={selectedEventForDetail}
        currentUser={userProfile}
      />
    </div>
  );
};
