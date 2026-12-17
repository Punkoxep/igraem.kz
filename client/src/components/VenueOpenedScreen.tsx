import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  Unlock,
  ChevronLeft,
  Info,
  AlertCircle,
  DoorOpen,
  Check,
  Send,
  Users,
  ChevronRight,
  ShieldAlert,
  AlertTriangle,
  Loader2,
  Share2,
  X,
} from 'lucide-react';
import { Booking, ParticipantUser, RestrictionScope } from '../types';
import { api } from '../services/api';
import { TranslationDict } from '../i18n/translations';
import { useLanguage } from '../i18n/LanguageContext';
import { formatTemplate, localizeApiError } from '../i18n/helpers';
import { GroundRulesModal } from './GroundRulesModal';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Textarea } from '@/components/ui/textarea';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';

interface VenueOpenedScreenProps {
  booking: Booking;
  onBackToMap: () => void;
  onFinishBooking?: (bookingId: string) => void;
  onBookingUpdated?: (updatedBooking: Booking) => void;
  userBookings?: Booking[];
  onRestricted?: (info: {
    scope?: RestrictionScope;
    reason?: string | null;
    blockedUntil?: string | null;
  }) => void;
}

type ModalType = 'rules' | 'problem' | 'doorOpened' | 'confirmFinish' | 'confirmExtend' | 'players' | null;

/**
 * Calculates accurate session metrics:
 * totalDuration = endTime - startTime
 * elapsed = now - startTime
 * progress = (elapsed / totalDuration) * 100
 */
function calculateSessionMetrics(booking: Booking) {
  const now = new Date();
  const times = booking.timeSlot ? booking.timeSlot.split('–').map((t) => t.trim()) : ['18:00', '19:00'];
  const [startH, startM] = (times[0] || '18:00').split(':').map(Number);
  const [endH, endM] = (times[1] || '19:00').split(':').map(Number);

  const startDate = new Date();
  const endDate = new Date();

  if (booking.date && /^\d{4}-\d{2}-\d{2}$/.test(booking.date)) {
    const [y, m, d] = booking.date.split('-').map(Number);
    startDate.setFullYear(y, m - 1, d);
    endDate.setFullYear(y, m - 1, d);
  } else if (booking.date && /^\d{2}\.\d{2}\.\d{4}$/.test(booking.date)) {
    const [d, m, y] = booking.date.split('.').map(Number);
    startDate.setFullYear(y, m - 1, d);
    endDate.setFullYear(y, m - 1, d);
  }

  startDate.setHours(startH || 0, startM || 0, 0, 0);
  endDate.setHours(endH || 0, endM || 0, 0, 0);

  // Total duration of current booking session in seconds
  const totalDurationSeconds = Math.max(60, Math.floor((endDate.getTime() - startDate.getTime()) / 1000));

  // Seconds remaining until end of slot
  const rawRemainingSeconds = Math.floor((endDate.getTime() - now.getTime()) / 1000);
  const secondsRemaining = Math.max(0, rawRemainingSeconds);

  // Elapsed seconds since slot start
  const elapsedSeconds = Math.max(0, Math.min(totalDurationSeconds, Math.floor((now.getTime() - startDate.getTime()) / 1000)));

  // Progress percentage relative to total duration: (elapsed / totalDuration) * 100
  const progressPercent = Math.min(100, Math.max(0, (elapsedSeconds / totalDurationSeconds) * 100));

  return {
    totalDurationSeconds,
    secondsRemaining,
    elapsedSeconds,
    progressPercent,
  };
}

/**
 * Format remaining time nicely:
 * - If > 60 min: "X ч Y мин" (e.g. 95 min -> "1 ч 35 мин", 120 min -> "2 ч")
 * - If <= 60 min: "X мин" (e.g. "40 мин") or seconds when < 1 min ("45 сек")
 */
function formatTimeRemaining(seconds: number, t: TranslationDict): string {
  if (seconds <= 0) return `0 ${t.min}`;
  if (seconds < 60) return formatTemplate(t.bookingMod.secsShort, { sec: seconds });

  const totalMinutes = Math.floor(seconds / 60);
  if (totalMinutes >= 60) {
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    return minutes > 0
      ? formatTemplate(t.bookingMod.hoursMinsSpaced, { hours, mins: minutes })
      : formatTemplate(t.bookingMod.hoursOnlySpaced, { hours });
  }

  return `${totalMinutes} ${t.min}`;
}

export const VenueOpenedScreen: React.FC<VenueOpenedScreenProps> = ({
  booking,
  onBackToMap,
  onFinishBooking,
  onBookingUpdated,
  userBookings = [],
  onRestricted,
}) => {
  const { lang, t } = useLanguage();
  const [currentBooking, setCurrentBooking] = useState<Booking>(booking);

  useEffect(() => {
    setCurrentBooking(booking);
  }, [booking]);

  const [sessionMetrics, setSessionMetrics] = useState(() => calculateSessionMetrics(currentBooking));

  // Realtime 1-second countdown timer interval
  useEffect(() => {
    const updateMetrics = () => {
      setSessionMetrics(calculateSessionMetrics(currentBooking));
    };
    updateMetrics();
    const timer = setInterval(updateMetrics, 1000);
    return () => clearInterval(timer);
  }, [currentBooking]);

  const { secondsRemaining, progressPercent } = sessionMetrics;
  const isUrgent = secondsRemaining < 600 && secondsRemaining > 0;
  const displayTimeText = formatTimeRemaining(secondsRemaining, t);

  const [activeModal, setActiveModal] = useState<ModalType>(null);
  const [problemText, setProblemText] = useState('');
  const [problemSent, setProblemSent] = useState(false);
  const [extendSuccessToast, setExtendSuccessToast] = useState(false);
  const [isUnlocking, setIsUnlocking] = useState(false);
  const [isExtending, setIsExtending] = useState(false);
  const [doorOpenedTimer, setDoorOpenedTimer] = useState<number | null>(null);

  useEffect(() => {
    if (doorOpenedTimer === null) return;
    if (doorOpenedTimer <= 0) {
      setDoorOpenedTimer(null);
      return;
    }
    const timer = setTimeout(() => {
      setDoorOpenedTimer((prev) => (prev !== null ? prev - 1 : null));
    }, 1000);
    return () => clearTimeout(timer);
  }, [doorOpenedTimer]);

  const times = currentBooking.timeSlot ? currentBooking.timeSlot.split('–').map((t) => t.trim()) : ['18:00', '19:00'];
  const startHourStr = times[0] || '18:00';
  const endHourStr = times[1] || '19:00';
  const [endH, endM] = endHourStr.split(':').map(Number);
  const nextEndH = (endH || 0) + 1;
  const nextEndFormatted = `${String(nextEndH).padStart(2, '0')}:${String(endM || 0).padStart(2, '0')}`;

  const isParticipant = !!currentBooking.isParticipant;
  const isHost = !isParticipant || currentBooking.isHost === true;
  const isPastClosing = (endH || 0) >= 23;

  // Calculate total booked hours today for user limit check (max 3h)
  // Strictly include only ACTIVE, CONFIRMED, UPCOMING. Exclude CANCELLED, REJECTED.
  const userBookedHoursToday = useMemo(() => {
    if (!userBookings || userBookings.length === 0) {
      const sH = parseInt(startHourStr.split(':')[0] || '0', 10);
      const eH = parseInt(endHourStr.split(':')[0] || '0', 10);
      return Math.max(1, eH - sH);
    }
    return userBookings
      .filter((b) => {
        if (b.date !== currentBooking.date) return false;
        const s = (b.status || '').toUpperCase();
        return s === 'ACTIVE' || s === 'CONFIRMED' || s === 'UPCOMING';
      })
      .reduce((sum, b) => {
        const t = b.timeSlot ? b.timeSlot.split('–').map((x) => x.trim()) : [];
        const s = parseInt(t[0]?.split(':')[0] || '0', 10);
        const e = parseInt(t[1]?.split(':')[0] || '0', 10);
        const diff = e - s;
        return sum + (diff > 0 ? diff : 1);
      }, 0);
  }, [userBookings, currentBooking.date, startHourStr, endHourStr]);

  // Check 1: Время закрытия (текущая бронь заканчивается в 23:00)
  const isClosingTime = (endH || 0) >= 23;

  // Check 2: Суточный лимит (текущие часы + 1 час > 3 часов)
  const isDailyLimitReached = userBookedHoursToday + 1 > 3;

  // Check 3: Занятость следующего часа
  // Ground bookings to check next hour availability
  const [groundBookings, setGroundBookings] = useState<any[]>([]);

  useEffect(() => {
    const gid = currentBooking.venueId || currentBooking.groundId;
    if (gid && currentBooking.date) {
      api.getGroundBookings(gid, currentBooking.date)
        .then((res) => {
          if (res && res.success && Array.isArray(res.data)) {
            setGroundBookings(res.data);
          }
        })
        .catch((err) => console.warn('[VenueOpenedScreen] getGroundBookings error:', err));
    }
  }, [currentBooking.venueId, currentBooking.groundId, currentBooking.date]);

  const isNextSlotOccupied = useMemo(() => {
    return groundBookings.some((b) => {
      if (b.id === currentBooking.id) return false;
      const s = (b.status || '').toUpperCase();
      if (s === 'CANCELLED' || s === 'REJECTED') return false;
      const bStart = b.startTime || b.start_time || b.time_slot?.split('–')[0]?.trim();
      const bEnd = b.endTime || b.end_time || b.time_slot?.split('–')[1]?.trim();
      if (!bStart || !bEnd) return false;
      return endHourStr < bEnd && nextEndFormatted > bStart;
    });
  }, [groundBookings, currentBooking.id, endHourStr, nextEndFormatted]);

  const canExtend = isHost && !isClosingTime && !isDailyLimitReached && !isNextSlotOccupied;

  const extendSubtitle = useMemo(() => {
    // Check 1 (Closing time)
    if (isClosingTime) return t.bookingMod.venueClosesAt23;
    // Check 2 (Daily limit)
    if (isDailyLimitReached) return t.bookingMod.dailyLimit3hReached;
    // Check 3 (Occupied)
    if (isNextSlotOccupied) return t.bookingMod.nextHourOccupied;
    // Check 4 (Free)
    return t.bookingMod.nextHourFree;
  }, [isClosingTime, isDailyLimitReached, isNextSlotOccupied, t]);

  const [participantsData, setParticipantsData] = useState<{
    organizer: ParticipantUser;
    participants: ParticipantUser[];
  }>(() => ({
    organizer: {
      id: currentBooking.host_user_id || 'host-1',
      fullName:
        currentBooking.host_user?.full_name ||
        currentBooking.hostName ||
        (isHost ? t.bookingMod.youLabel : t.bookingMod.organizerFallback),
      phone: currentBooking.host_user?.phone_number || currentBooking.hostPhone || '',
      avatar: (currentBooking.host_user as any)?.avatar_url || null,
      isCurrentUser: isHost,
    },
    participants: (currentBooking.guests || []).map((g: any, idx: number) => ({
      id: g.id || `g-${idx}`,
      userId: g.user_id || g.user?.id,
      fullName: g.user?.full_name || g.name || formatTemplate(t.bookingMod.playerNumbered, { num: idx + 1 }),
      phone: g.user?.phone_number || '',
      avatar: g.user?.avatar_url || null,
      status: g.status || 'approved',
      isCurrentUser: Boolean(isParticipant && (currentBooking.guestId === g.id || g.isCurrentUser)),
    })),
  }));

  const [isLoadingParticipants, setIsLoadingParticipants] = useState(false);

  const fetchParticipants = useCallback(async () => {
    if (!currentBooking.id) return;
    setIsLoadingParticipants(true);
    try {
      const res = await api.getBookingParticipants(currentBooking.id);
      if (res && res.success && res.data) {
        setParticipantsData({
          organizer: res.data.organizer || {
            id: currentBooking.host_user_id || 'host-1',
            fullName:
              currentBooking.host_user?.full_name ||
              currentBooking.hostName ||
              (isHost ? t.bookingMod.youLabel : t.bookingMod.organizerFallback),
            isCurrentUser: isHost,
          },
          participants: res.data.participants || [],
        });
      }
    } catch (e) {
      console.warn('[VenueOpenedScreen] fetchParticipants error:', e);
    } finally {
      setIsLoadingParticipants(false);
    }
  }, [currentBooking.id, currentBooking.host_user_id, currentBooking.host_user, currentBooking.hostName, isHost, t]);

  useEffect(() => {
    fetchParticipants();
  }, [fetchParticipants]);

  const handleOpenDoorClick = async () => {
    if (!('geolocation' in navigator)) {
      alert(t.bookingMod.geoNotSupported);
      return;
    }

    setIsUnlocking(true);

    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          const res = await api.unlockDoor({
            bookingId: currentBooking.id,
            qrCode: currentBooking.qrCode,
            latitude: pos.coords.latitude,
            longitude: pos.coords.longitude,
          });

          if (res && res.success === false) {
            alert(localizeApiError(res.message, lang, t.bookingMod.openDoorFailed));
          } else {
            if (typeof navigator !== 'undefined' && navigator.vibrate) {
              try {
                navigator.vibrate?.(100);
              } catch (e) {}
            }
            setDoorOpenedTimer(5);
            setActiveModal('doorOpened');
          }
        } catch (e: any) {
          console.warn('[VenueOpenedScreen] Door unlock API call error:', e);
          alert(localizeApiError(e.message, lang, t.bookingMod.lockConnectionError));
        } finally {
          setIsUnlocking(false);
        }
      },
      async (err) => {
        console.warn('[VenueOpenedScreen] Geolocation error:', err);
        // Fallback for admins: attempt unlock without coordinates (if admin)
        try {
          const res = await api.unlockDoor({
            bookingId: currentBooking.id,
            qrCode: currentBooking.qrCode,
          });

          if (res && res.success) {
            if (typeof navigator !== 'undefined' && navigator.vibrate) {
              try {
                navigator.vibrate?.(100);
              } catch (e) {}
            }
            setDoorOpenedTimer(5);
            setActiveModal('doorOpened');
            setIsUnlocking(false);
            return;
          }
        } catch (e) {}

        setIsUnlocking(false);
        alert(t.bookingMod.enableGeoAlert);
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
    );
  };

  const handleApproveParticipant = (id: string) => {
    setParticipantsData((prev) => ({
      ...prev,
      participants: prev.participants.map((item) => (item.id === id ? { ...item, status: 'approved' } : item)),
    }));
  };

  const handleDeclineParticipant = (id: string) => {
    setParticipantsData((prev) => ({
      ...prev,
      participants: prev.participants.filter((item) => item.id !== id),
    }));
  };

  const handleExtendBooking = async () => {
    setIsExtending(true);
    try {
      const res = await api.extendBooking(currentBooking.id);
      if (res && res.success) {
        setActiveModal(null);
        setExtendSuccessToast(true);
        setTimeout(() => setExtendSuccessToast(false), 3500);

        const newEndTime = res.data?.end_time || nextEndFormatted;
        const newTimeSlot = `${startHourStr} – ${newEndTime}`;
        const updatedBookingObj: Booking = {
          ...currentBooking,
          timeSlot: newTimeSlot,
        };

        setCurrentBooking(updatedBookingObj);
        setSessionMetrics(calculateSessionMetrics(updatedBookingObj));

        if (onBookingUpdated) {
          onBookingUpdated(updatedBookingObj);
        }
      } else {
        alert(localizeApiError(res?.message, lang, t.bookingMod.extendFailed));
      }
    } catch (err: any) {
      console.error('[VenueOpenedScreen] extendBooking error:', err);
      if (
        err?.error === 'BOOKING_BLOCKED' ||
        err?.data?.error === 'BOOKING_BLOCKED' ||
        err?.status === 403
      ) {
        setActiveModal(null);
        onRestricted?.({
          scope: err?.scope || err?.data?.scope || 'BOOKING',
          reason: err?.reason || err?.data?.reason || err?.message,
          blockedUntil: err?.blocked_until || err?.data?.blocked_until,
        });
      } else {
        alert(localizeApiError(err.message, lang, t.bookingMod.extendError));
      }
    } finally {
      setIsExtending(false);
    }
  };

  const [issueToast, setIssueToast] = useState<string | null>(null);
  const [isSendingProblem, setIsSendingProblem] = useState(false);

  const handleSendProblem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!problemText.trim() || problemText.trim().length < 5) {
      alert(t.bookingMod.problemMinLength);
      return;
    }
    setIsSendingProblem(true);
    try {
      const res = await api.createIssueReport({
        message: problemText.trim(),
        groundId: currentBooking.venueId || currentBooking.groundId,
        bookingId: currentBooking.id,
      });
      if (res && res.success) {
        setActiveModal(null);
        setProblemText('');
        setIssueToast(t.bookingMod.problemSentToast);
        setTimeout(() => setIssueToast(null), 4000);
      } else {
        alert(localizeApiError(res?.message, lang, t.bookingMod.problemSendFailed));
      }
    } catch (err: any) {
      alert(localizeApiError(err.message, lang, t.bookingMod.problemSendError));
    } finally {
      setIsSendingProblem(false);
    }
  };

  const handleCompleteBooking = () => {
    if (onFinishBooking) onFinishBooking(booking.id);
    setActiveModal(null);
    onBackToMap();
  };

  return (
    <div className="flex-1 flex flex-col justify-between bg-background text-foreground animate-fade-in w-full relative overflow-y-auto">
      {/* Extension Success Toast */}
      {extendSuccessToast && (
        <div className="fixed top-5 left-1/2 -translate-x-1/2 z-[100] bg-primary text-primary-foreground font-semibold text-xs px-4 py-3 rounded-xl shadow-xl flex items-center gap-2">
          <Check className="w-4 h-4" />
          <span>{t.bookingMod.bookingExtendedToast}</span>
        </div>
      )}

      {/* Issue Report Success Toast */}
      {issueToast && (
        <div className="fixed top-5 left-1/2 -translate-x-1/2 z-[100] bg-primary text-primary-foreground font-semibold text-xs px-4 py-3 rounded-xl shadow-xl flex items-center gap-2">
          <Check className="w-4 h-4" />
          <span>{issueToast}</span>
        </div>
      )}

      {/* Top Header Bar matching Figma #4134:12292 / #4134:12314 */}
      <div className="shrink-0 bg-background border-b border-border px-4 py-3 flex items-center justify-between gap-2 sticky top-0 z-10">
        <div className="w-9" />
        <h1 className="text-lg font-bold text-foreground tracking-tight">
          {t.activeBooking}
        </h1>
        <Button
          type="button"
          variant="secondary"
          size="icon"
          onClick={onBackToMap}
          className="h-9 w-9 rounded-[10px] bg-secondary text-muted-foreground hover:text-foreground shadow-none"
          aria-label={t.close}
          title={t.close}
        >
          <X className="w-4 h-4" />
        </Button>
      </div>

      {/* Scrollable Body */}
      <div className="flex-1 p-4 space-y-4">
        {/* Hero Card (#4134:12267) */}
        <div
          className={`rounded-xl border p-4 space-y-3 transition-colors ${
            secondsRemaining <= 0
              ? 'bg-destructive-soft border-destructive/30'
              : 'bg-emerald-tint border-primary/25'
          }`}
        >
          <div className="flex items-center gap-3">
            <div
              className={`w-12 h-12 rounded-xl flex items-center justify-center shrink-0 ${
                secondsRemaining <= 0
                  ? 'bg-destructive/15 text-destructive'
                  : 'bg-mint-surface text-brand-dark'
              }`}
            >
              {secondsRemaining <= 0 ? (
                <AlertTriangle className="w-6 h-6" />
              ) : (
                <Unlock className="w-6 h-6" />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <h2
                className={`text-lg font-bold leading-tight ${
                  secondsRemaining <= 0 ? 'text-destructive' : 'text-foreground'
                }`}
              >
                {secondsRemaining <= 0 ? t.bookingMod.timeUpTitle : t.bookingMod.venueOpenedTitle}
              </h2>
              <p className="text-xs text-muted-foreground truncate mt-0.5">
                {currentBooking.venueTitle}
              </p>
            </div>
          </div>

          {secondsRemaining <= 0 ? (
            <Alert variant="destructive" className="bg-background/90 border-destructive/30 rounded-lg py-2.5 px-3">
              <ShieldAlert className="w-4 h-4 text-destructive" />
              <AlertTitle className="text-xs font-bold uppercase text-destructive">
                {t.bookingMod.banWarningTitle}
              </AlertTitle>
              <AlertDescription className="text-xs text-foreground">
                {t.bookingMod.banWarningDesc}
              </AlertDescription>
            </Alert>
          ) : (
            <div className="space-y-2 pt-1">
              <div className="flex items-center justify-between text-xs">
                <span className="text-muted-foreground">{t.timeRemaining}</span>
                <span
                  className={`font-bold text-sm ${
                    isUrgent ? 'text-warning-foreground' : 'text-brand-dark'
                  }`}
                >
                  {displayTimeText}
                </span>
              </div>
              <div className="w-full bg-border h-2 rounded-full overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-500 ${
                    isUrgent ? 'bg-warning-foreground' : 'bg-primary'
                  }`}
                  style={{ width: `${Math.max(8, progressPercent)}%` }}
                />
              </div>
            </div>
          )}
        </div>

        {/* Menu Rows (#4134:12267 — strictly 3 Figma rows) */}
        <div className="rounded-[10px] border border-border divide-y divide-border overflow-hidden bg-background">
          {/* Participants */}
          <button
            type="button"
            onClick={() => {
              fetchParticipants();
              setActiveModal('players');
            }}
            className="w-full px-3.5 py-3 flex items-center justify-between gap-2.5 text-left hover:bg-secondary/50 transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-2.5 min-w-0 flex-1">
              <Users className="w-4 h-4 text-muted-foreground shrink-0" />
              <span className="text-sm font-medium text-foreground truncate">{t.bookingMod.participantsLabel}</span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <Badge className="bg-[#DCFCE7] text-[#15803D] border-0 text-xs font-medium">
                {participantsData.participants.length}
              </Badge>
              <ChevronRight className="w-4 h-4 text-muted-foreground" />
            </div>
          </button>

          {/* Ground Rules */}
          <button
            type="button"
            onClick={() => setActiveModal('rules')}
            className="w-full px-3.5 py-3 flex items-center justify-between gap-2.5 text-left hover:bg-secondary/50 transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-2.5 min-w-0 flex-1">
              <Info className="w-4 h-4 text-muted-foreground shrink-0" />
              <span className="text-sm font-medium text-foreground truncate">
                {t.rulesCard}
              </span>
            </div>
            <ChevronRight className="w-4 h-4 text-muted-foreground shrink-0" />
          </button>

          {/* Report a Problem */}
          <button
            type="button"
            onClick={() => setActiveModal('problem')}
            className="w-full px-3.5 py-3 flex items-center justify-between gap-2.5 text-left hover:bg-secondary/50 transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-2.5 min-w-0 flex-1">
              <AlertCircle className="w-4 h-4 text-muted-foreground shrink-0" />
              <span className="text-sm font-medium text-foreground truncate">
                {t.reportProblemCard}
              </span>
            </div>
            <ChevronRight className="w-4 h-4 text-muted-foreground shrink-0" />
          </button>
        </div>
      </div>

      {/* Bottom Sticky Action Area matching Figma DialogFooter (#4134:12315) */}
      <div className="shrink-0 bg-secondary border-t border-border p-4 flex items-center gap-2">
        {doorOpenedTimer !== null && doorOpenedTimer > 0 ? (
          <div className="flex-1 h-9 rounded-[10px] bg-primary text-primary-foreground flex items-center justify-center gap-1.5 font-medium text-sm animate-pulse">
            <Check className="w-4 h-4" />
            <span>{formatTemplate(t.bookingMod.doorOpenedCompact, { sec: doorOpenedTimer })}</span>
          </div>
        ) : (
          <Button
            type="button"
            onClick={handleOpenDoorClick}
            disabled={isUnlocking}
            className="flex-1 h-9 rounded-[10px] bg-primary hover:bg-primary/90 text-primary-foreground text-sm font-medium gap-1.5 shadow-none"
          >
            {isUnlocking ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Unlock className="w-4 h-4" />
            )}
            <span>{isUnlocking ? t.bookingMod.openingProgress : t.openDoorCard}</span>
          </Button>
        )}

        <button
          type="button"
          onClick={() => setActiveModal('confirmFinish')}
          className="flex-1 h-9 px-2.5 rounded-[10px] bg-destructive-soft hover:bg-destructive/15 text-destructive text-sm font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
        >
          <X className="w-4 h-4 shrink-0" />
          <span>{isParticipant ? t.bookingMod.leaveGameShortBtn : t.bookingMod.finishBookingShortBtn}</span>
        </button>
      </div>

      {/* Rules Dialog (#4164:5346) */}
      <GroundRulesModal
        isOpen={activeModal === 'rules'}
        onClose={() => setActiveModal(null)}
        currentLang={lang}
      />

      {/* Problem Dialog (#4163:4706) */}
      <Dialog open={activeModal === 'problem'} onOpenChange={(open) => !open && setActiveModal(null)}>
        <DialogContent className="max-w-[420px]">
          <DialogHeader>
            <DialogTitle>{t.reportProblem}</DialogTitle>
            <DialogDescription>
              {t.bookingMod.reportProblemDescOpened}
            </DialogDescription>
          </DialogHeader>
          {problemSent ? (
            <div className="py-6 text-center space-y-2">
              <div className="w-12 h-12 mx-auto rounded-full bg-mint-surface text-primary flex items-center justify-center">
                <Check className="w-6 h-6" />
              </div>
              <h3 className="text-sm font-bold text-foreground">{t.thankYou}</h3>
              <p className="text-xs text-muted-foreground">{t.bookingMod.supportHandlingRequest}</p>
            </div>
          ) : (
            <form onSubmit={handleSendProblem} className="space-y-4">
              <Textarea
                rows={3}
                value={problemText}
                onChange={(e) => setProblemText(e.target.value)}
                placeholder={t.bookingMod.reportPlaceholderOpened}
                required
                className="min-h-[96px] rounded-lg"
              />
              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setActiveModal(null)}
                  className="flex-1 h-10 rounded-lg"
                >
                  {t.cancel}
                </Button>
                <Button
                  type="submit"
                  disabled={isSendingProblem}
                  className="flex-1 h-10 rounded-lg gap-1.5"
                >
                  <Send className="w-4 h-4" />
                  <span>{t.send}</span>
                </Button>
              </div>
            </form>
          )}
        </DialogContent>
      </Dialog>

      {/* Door Opened Toast Dialog */}
      <Dialog open={activeModal === 'doorOpened'} onOpenChange={(open) => !open && setActiveModal(null)}>
        <DialogContent className="max-w-[360px] text-center space-y-3" showCloseButton={false}>
          <div className="w-14 h-14 mx-auto rounded-full bg-mint-surface text-primary flex items-center justify-center">
            <DoorOpen className="w-7 h-7" />
          </div>
          <DialogHeader className="text-center sm:text-center">
            <DialogTitle>{t.bookingMod.doorUnlockedTitle}</DialogTitle>
            <DialogDescription className="text-center">
              {t.bookingMod.doorUnlockedDesc}
            </DialogDescription>
          </DialogHeader>
          <Button type="button" onClick={() => setActiveModal(null)} className="w-full h-10 rounded-lg">
            {t.bookingMod.greatBtn}
          </Button>
        </DialogContent>
      </Dialog>

      {/* Finish Booking Confirmation Dialog (#4192:14644) */}
      <Dialog open={activeModal === 'confirmFinish'} onOpenChange={(open) => !open && setActiveModal(null)}>
        <DialogContent className="max-w-[380px]">
          <DialogHeader>
            <DialogTitle>
              {isParticipant ? t.bookingMod.leaveSharedConfirmTitle : t.bookingMod.finishBookingConfirmTitle}
            </DialogTitle>
            <DialogDescription>
              {isParticipant
                ? t.bookingMod.leaveSharedConfirmDesc
                : t.bookingMod.finishBookingConfirmDesc}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="grid grid-cols-2 gap-2 sm:justify-stretch">
            <Button
              type="button"
              variant="outline"
              onClick={() => setActiveModal(null)}
              className="h-10 rounded-lg"
            >
              {t.bookingMod.keepBookingBtn}
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={handleCompleteBooking}
              className="h-10 rounded-lg"
            >
              {isParticipant ? t.bookingMod.confirmLeaveShort : t.bookingMod.confirmFinishBtn}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Confirm Extend 1 Hour Dialog */}
      <Dialog open={activeModal === 'confirmExtend'} onOpenChange={(open) => !open && !isExtending && setActiveModal(null)}>
        <DialogContent className="max-w-[380px]">
          <DialogHeader>
            <DialogTitle>{t.bookingMod.extendBookingTitle}</DialogTitle>
            <DialogDescription>
              {t.bookingMod.extendBookingDescBefore}
              <span className="font-semibold text-foreground">{nextEndFormatted}</span>
              {t.bookingMod.extendBookingDescAfter}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="grid grid-cols-2 gap-2 sm:justify-stretch">
            <Button
              type="button"
              variant="outline"
              disabled={isExtending}
              onClick={() => setActiveModal(null)}
              className="h-10 rounded-lg"
            >
              {t.bookingMod.cancelShort}
            </Button>
            <Button
              type="button"
              disabled={isExtending}
              onClick={handleExtendBooking}
              className="h-10 rounded-lg gap-1.5"
            >
              {isExtending ? <Loader2 className="w-4 h-4 animate-spin" /> : <span>{t.bookingMod.confirmExtendBtn}</span>}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Full Screen Participants View (#4162:4221 & #4163:5021) */}
      {activeModal === 'players' && (
        <div className="fixed inset-0 z-50 bg-secondary/40 flex flex-col animate-fade-in text-foreground w-full">
          {/* Header Bar */}
          <div className="bg-background px-4 py-3 border-b border-border flex items-center justify-between sticky top-0 z-10 w-full">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setActiveModal(null)}
              className="h-8 px-2.5 rounded-lg bg-mint-surface text-brand-dark hover:bg-mint-surface/80 text-xs font-medium gap-1 shadow-none"
            >
              <ChevronLeft className="w-4 h-4" />
              <span>{t.back}</span>
            </Button>
            <h2 className="text-base font-bold text-foreground tracking-tight">
              {t.bookingMod.participantsLabel}
            </h2>
            <div className="w-16" />
          </div>

          <div className="flex-1 overflow-y-auto w-full p-4 space-y-5">
            {/* SECTION A: ORGANIZER */}
            <div className="space-y-2">
              <div className="flex items-center justify-between px-1">
                <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  {t.bookingMod.organizerFallback}
                </span>
              </div>

              <div className="bg-background border border-border rounded-xl p-3.5 flex items-center justify-between gap-2">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-full bg-mint-surface text-brand-dark flex items-center justify-center font-bold text-sm shrink-0">
                    {participantsData.organizer.fullName.charAt(0).toUpperCase()}
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="font-semibold text-foreground text-sm truncate">
                        {participantsData.organizer.fullName}
                      </span>
                      {participantsData.organizer.isCurrentUser && (
                        <span className="text-xs font-semibold text-brand-dark shrink-0">({t.bookingMod.youLabel})</span>
                      )}
                    </div>
                    {participantsData.organizer.phone && (
                      <span className="text-xs text-muted-foreground block truncate">
                        {participantsData.organizer.phone}
                      </span>
                    )}
                  </div>
                </div>
                <Badge className="bg-mint-surface text-brand-dark border-0 shrink-0">
                  {t.bookingMod.organizerFallback}
                </Badge>
              </div>
            </div>

            {/* SECTION B: PLAYERS */}
            <div className="space-y-2">
              <div className="flex items-center justify-between px-1">
                <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  {t.bookingMod.playersSectionTitle}
                </span>
                <span className="text-xs font-medium text-muted-foreground">
                  {formatTemplate(t.bookingMod.peopleCountShort, { count: participantsData.participants.length })}
                </span>
              </div>

              {isLoadingParticipants ? (
                <div className="bg-background border border-border rounded-xl p-6 flex items-center justify-center gap-2 text-muted-foreground text-xs">
                  <Loader2 className="w-4 h-4 animate-spin text-primary" />
                  <span>{t.bookingMod.loadingPlayersList}</span>
                </div>
              ) : participantsData.participants.length === 0 ? (
                <div className="bg-background border border-dashed border-border rounded-xl p-8 text-center space-y-3">
                  <div className="w-12 h-12 mx-auto rounded-full bg-secondary text-muted-foreground flex items-center justify-center">
                    <Users className="w-6 h-6" />
                  </div>
                  <div className="space-y-1">
                    <p className="text-sm font-semibold text-foreground">
                      {t.bookingMod.noParticipantsYet}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {t.bookingMod.shareLinkInviteFriends}
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      if (navigator.share) {
                        navigator.share({
                          title: currentBooking.venueTitle,
                          text: formatTemplate(t.bookingMod.joinGameShareText, {
                            venue: currentBooking.venueTitle,
                            date: currentBooking.date,
                            time: currentBooking.timeSlot,
                          }),
                          url: window.location.href,
                        }).catch(() => {});
                      } else if (navigator.clipboard) {
                        navigator.clipboard.writeText(window.location.href).catch(() => {});
                      }
                    }}
                    className="h-9 px-4 rounded-lg gap-1.5"
                  >
                    <Share2 className="w-3.5 h-3.5" />
                    <span>{t.share}</span>
                  </Button>
                </div>
              ) : (
                <div className="space-y-2">
                  {participantsData.participants.map((player) => {
                    const isPending = (player.status || '').toLowerCase() === 'pending';
                    return (
                      <div
                        key={player.id}
                        className="bg-background border border-border rounded-xl p-3.5 flex items-center justify-between gap-2"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-10 h-10 rounded-full bg-secondary text-foreground flex items-center justify-center font-bold text-sm shrink-0">
                            {player.fullName.charAt(0).toUpperCase()}
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="font-semibold text-foreground text-sm truncate">
                                {player.fullName}
                              </span>
                              {player.isCurrentUser && (
                                <span className="text-xs font-semibold text-brand-dark shrink-0">({t.bookingMod.youLabel})</span>
                              )}
                            </div>
                            {player.phone && (
                              <span className="text-xs text-muted-foreground block truncate">
                                {player.phone}
                              </span>
                            )}
                          </div>
                        </div>

                        {isPending && isHost ? (
                          <div className="flex items-center gap-1.5 shrink-0">
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() => handleDeclineParticipant(player.id)}
                              className="h-7 px-2 rounded-md bg-destructive-soft text-destructive hover:bg-destructive/15 text-xs"
                            >
                              {t.decline}
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              onClick={() => handleApproveParticipant(player.id)}
                              className="h-7 px-2.5 rounded-md text-xs"
                            >
                              {t.bookingMod.acceptBtn}
                            </Button>
                          </div>
                        ) : (
                          <Badge className="bg-mint-surface text-brand-dark border-0 shrink-0">
                            {t.bookingMod.alreadyInGameBadge}
                          </Badge>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
