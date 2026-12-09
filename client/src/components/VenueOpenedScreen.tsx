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
import { Booking, ParticipantUser } from '../types';
import { api } from '../services/api';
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
function formatTimeRemaining(seconds: number): string {
  if (seconds <= 0) return '0 мин';
  if (seconds < 60) return `${seconds} сек`;

  const totalMinutes = Math.floor(seconds / 60);
  if (totalMinutes >= 60) {
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    return minutes > 0 ? `${hours} ч ${minutes} мин` : `${hours} ч`;
  }

  return `${totalMinutes} мин`;
}

export const VenueOpenedScreen: React.FC<VenueOpenedScreenProps> = ({
  booking,
  onBackToMap,
  onFinishBooking,
  onBookingUpdated,
  userBookings = [],
}) => {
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
  const displayTimeText = formatTimeRemaining(secondsRemaining);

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
    // Проверка 1 (Время закрытия)
    if (isClosingTime) return 'Площадка закрывается в 23:00';
    // Проверка 2 (Суточный лимит)
    if (isDailyLimitReached) return 'Достигнут лимит 3 ч в день';
    // Проверка 3 (Занятость)
    if (isNextSlotOccupied) return 'Следующий час занят';
    // Проверка 4 (Свободно)
    return 'Следующий час свободен';
  }, [isClosingTime, isDailyLimitReached, isNextSlotOccupied]);

  const [participantsData, setParticipantsData] = useState<{
    organizer: ParticipantUser;
    participants: ParticipantUser[];
  }>(() => ({
    organizer: {
      id: currentBooking.host_user_id || 'host-1',
      fullName: currentBooking.host_user?.full_name || currentBooking.hostName || (isHost ? 'Вы' : 'Организатор'),
      phone: currentBooking.host_user?.phone_number || currentBooking.hostPhone || '',
      avatar: (currentBooking.host_user as any)?.avatar_url || null,
      isCurrentUser: isHost,
    },
    participants: (currentBooking.guests || []).map((g: any, idx: number) => ({
      id: g.id || `g-${idx}`,
      userId: g.user_id || g.user?.id,
      fullName: g.user?.full_name || g.name || `Игрок ${idx + 1}`,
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
            fullName: currentBooking.host_user?.full_name || currentBooking.hostName || (isHost ? 'Вы' : 'Организатор'),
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
  }, [currentBooking.id, currentBooking.host_user_id, currentBooking.host_user, currentBooking.hostName, isHost]);

  useEffect(() => {
    fetchParticipants();
  }, [fetchParticipants]);

  const handleOpenDoorClick = async () => {
    if (!('geolocation' in navigator)) {
      alert('Геолокация не поддерживается вашим браузером. Включите геолокацию на смартфоне для открытия замка.');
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
            alert(res.message || 'Не удалось открыть дверь');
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
          alert(e.message || 'Ошибка связи с замком');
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
        alert('Включите геолокацию на смартфоне для открытия замка.');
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
        alert(res?.message || 'Не удалось продлить бронирование');
      }
    } catch (err: any) {
      console.error('[VenueOpenedScreen] extendBooking error:', err);
      alert(err.message || 'Ошибка продления бронирования');
    } finally {
      setIsExtending(false);
    }
  };

  const [issueToast, setIssueToast] = useState<string | null>(null);
  const [isSendingProblem, setIsSendingProblem] = useState(false);

  const handleSendProblem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!problemText.trim() || problemText.trim().length < 5) {
      alert('Пожалуйста, опишите проблему подробнее (минимум 5 символов)');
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
        setIssueToast('Спасибо! Сообщение о проблеме отправлено администрации');
        setTimeout(() => setIssueToast(null), 4000);
      } else {
        alert(res?.message || 'Не удалось отправить сообщение о проблеме');
      }
    } catch (err: any) {
      alert(err.message || 'Ошибка отправки сообщения');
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
          <span>Бронирование успешно продлено на 1 час! 🎉</span>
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
          Активная бронь
        </h1>
        <Button
          type="button"
          variant="secondary"
          size="icon"
          onClick={onBackToMap}
          className="h-9 w-9 rounded-[10px] bg-secondary text-muted-foreground hover:text-foreground shadow-none"
          aria-label="Закрыть"
          title="Закрыть"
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
                {secondsRemaining <= 0 ? 'Время вышло' : 'Площадка открыта'}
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
                Предупреждение о блокировке
              </AlertTitle>
              <AlertDescription className="text-xs text-foreground">
                Если в течение 5 минут после истечения лимита вы не покинете площадку, аккаунт будет заблокирован на 3 дня.
              </AlertDescription>
            </Alert>
          ) : (
            <div className="space-y-2 pt-1">
              <div className="flex items-center justify-between text-xs">
                <span className="text-muted-foreground">До завершения осталось</span>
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
          {/* Участники */}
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
              <span className="text-sm font-medium text-foreground truncate">Участники</span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <Badge className="bg-[#DCFCE7] text-[#15803D] border-0 text-xs font-medium">
                {participantsData.participants.length}
              </Badge>
              <ChevronRight className="w-4 h-4 text-muted-foreground" />
            </div>
          </button>

          {/* Правила пользования площадкой */}
          <button
            type="button"
            onClick={() => setActiveModal('rules')}
            className="w-full px-3.5 py-3 flex items-center justify-between gap-2.5 text-left hover:bg-secondary/50 transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-2.5 min-w-0 flex-1">
              <Info className="w-4 h-4 text-muted-foreground shrink-0" />
              <span className="text-sm font-medium text-foreground truncate">
                Правила пользования площадкой
              </span>
            </div>
            <ChevronRight className="w-4 h-4 text-muted-foreground shrink-0" />
          </button>

          {/* Сообщить о проблеме */}
          <button
            type="button"
            onClick={() => setActiveModal('problem')}
            className="w-full px-3.5 py-3 flex items-center justify-between gap-2.5 text-left hover:bg-secondary/50 transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-2.5 min-w-0 flex-1">
              <AlertCircle className="w-4 h-4 text-muted-foreground shrink-0" />
              <span className="text-sm font-medium text-foreground truncate">
                Сообщить о проблеме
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
            <span>Дверь открыта ({doorOpenedTimer}с)</span>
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
            <span>{isUnlocking ? 'Открытие...' : 'Открыть дверь'}</span>
          </Button>
        )}

        <button
          type="button"
          onClick={() => setActiveModal('confirmFinish')}
          className="flex-1 h-9 px-2.5 rounded-[10px] bg-destructive-soft hover:bg-destructive/15 text-destructive text-sm font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
        >
          <X className="w-4 h-4 shrink-0" />
          <span>{isParticipant ? 'Покинуть игру' : 'Завершить бронь'}</span>
        </button>
      </div>

      {/* Rules Dialog (#4164:5346) */}
      <Dialog open={activeModal === 'rules'} onOpenChange={(open) => !open && setActiveModal(null)}>
        <DialogContent className="max-w-[400px]">
          <DialogHeader>
            <DialogTitle>Правила пользования площадкой</DialogTitle>
            <DialogDescription>
              Соблюдайте порядок на площадке во время игры.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 text-xs text-muted-foreground leading-relaxed py-1">
            <p>1. Переобувайтесь в чистую спортивную обувь без металлических шипов.</p>
            <p>2. Убирайте за собой мусор и соблюдайте чистоту на территории.</p>
            <p>3. Покиньте и освободите площадку за 5 минут до окончания забронированного часа.</p>
            <p>4. При выходе убедитесь, что дверь плотно закрыта.</p>
          </div>
          <DialogFooter>
            <Button type="button" onClick={() => setActiveModal(null)} className="w-full h-10 rounded-lg">
              Всё понятно
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Problem Dialog (#4163:4706) */}
      <Dialog open={activeModal === 'problem'} onOpenChange={(open) => !open && setActiveModal(null)}>
        <DialogContent className="max-w-[420px]">
          <DialogHeader>
            <DialogTitle>Сообщить о проблеме</DialogTitle>
            <DialogDescription>
              Опишите проблему на площадке, и администратор получит заявку.
            </DialogDescription>
          </DialogHeader>
          {problemSent ? (
            <div className="py-6 text-center space-y-2">
              <div className="w-12 h-12 mx-auto rounded-full bg-mint-surface text-primary flex items-center justify-center">
                <Check className="w-6 h-6" />
              </div>
              <h3 className="text-sm font-bold text-foreground">Спасибо за сообщение!</h3>
              <p className="text-xs text-muted-foreground">Наша служба поддержки уже занимается вашей заявкой.</p>
            </div>
          ) : (
            <form onSubmit={handleSendProblem} className="space-y-4">
              <Textarea
                rows={3}
                value={problemText}
                onChange={(e) => setProblemText(e.target.value)}
                placeholder="Не работает свет, сломан замок, мусор на площадке..."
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
                  Отменить
                </Button>
                <Button
                  type="submit"
                  disabled={isSendingProblem}
                  className="flex-1 h-10 rounded-lg gap-1.5"
                >
                  <Send className="w-4 h-4" />
                  <span>Отправить</span>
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
            <DialogTitle>Дверь разблокирована!</DialogTitle>
            <DialogDescription className="text-center">
              Сигнал на открытие отправлен на смарт-замок.
            </DialogDescription>
          </DialogHeader>
          <Button type="button" onClick={() => setActiveModal(null)} className="w-full h-10 rounded-lg">
            Отлично
          </Button>
        </DialogContent>
      </Dialog>

      {/* Finish Booking Confirmation Dialog (#4192:14644) */}
      <Dialog open={activeModal === 'confirmFinish'} onOpenChange={(open) => !open && setActiveModal(null)}>
        <DialogContent className="max-w-[380px]">
          <DialogHeader>
            <DialogTitle>
              {isParticipant ? 'Покинуть совместную игру?' : 'Завершить бронирование?'}
            </DialogTitle>
            <DialogDescription>
              {isParticipant
                ? 'Вы уверены, что хотите выйти из совместной игры? Доступ к площадке будет закрыт для вас.'
                : 'Вы уверены, что хотите завершить сеанс? Доступ к площадке будет закрыт для всех участников игры.'}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="grid grid-cols-2 gap-2 sm:justify-stretch">
            <Button
              type="button"
              variant="outline"
              onClick={() => setActiveModal(null)}
              className="h-10 rounded-lg"
            >
              Оставить бронь
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={handleCompleteBooking}
              className="h-10 rounded-lg"
            >
              {isParticipant ? 'Да, покинуть' : 'Да, завершить'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Confirm Extend 1 Hour Dialog */}
      <Dialog open={activeModal === 'confirmExtend'} onOpenChange={(open) => !open && !isExtending && setActiveModal(null)}>
        <DialogContent className="max-w-[380px]">
          <DialogHeader>
            <DialogTitle>Продлить бронирование?</DialogTitle>
            <DialogDescription>
              Продлить бронирование ещё на 1 час? Сеанс будет увеличен до{' '}
              <span className="font-semibold text-foreground">{nextEndFormatted}</span>.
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
              Отмена
            </Button>
            <Button
              type="button"
              disabled={isExtending}
              onClick={handleExtendBooking}
              className="h-10 rounded-lg gap-1.5"
            >
              {isExtending ? <Loader2 className="w-4 h-4 animate-spin" /> : <span>Да, продлить</span>}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Full Screen "Участники" View (#4162:4221 & #4163:5021) */}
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
              <span>Назад</span>
            </Button>
            <h2 className="text-base font-bold text-foreground tracking-tight">
              Участники
            </h2>
            <div className="w-16" />
          </div>

          <div className="flex-1 overflow-y-auto w-full p-4 space-y-5">
            {/* СЕКЦИЯ А: ОРГАНИЗАТОР */}
            <div className="space-y-2">
              <div className="flex items-center justify-between px-1">
                <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Организатор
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
                        <span className="text-xs font-semibold text-brand-dark shrink-0">(Вы)</span>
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
                  Организатор
                </Badge>
              </div>
            </div>

            {/* СЕКЦИЯ Б: ИГРОКИ */}
            <div className="space-y-2">
              <div className="flex items-center justify-between px-1">
                <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Игроки
                </span>
                <span className="text-xs font-medium text-muted-foreground">
                  {participantsData.participants.length} чел.
                </span>
              </div>

              {isLoadingParticipants ? (
                <div className="bg-background border border-border rounded-xl p-6 flex items-center justify-center gap-2 text-muted-foreground text-xs">
                  <Loader2 className="w-4 h-4 animate-spin text-primary" />
                  <span>Загрузка списка игроков...</span>
                </div>
              ) : participantsData.participants.length === 0 ? (
                <div className="bg-background border border-dashed border-border rounded-xl p-8 text-center space-y-3">
                  <div className="w-12 h-12 mx-auto rounded-full bg-secondary text-muted-foreground flex items-center justify-center">
                    <Users className="w-6 h-6" />
                  </div>
                  <div className="space-y-1">
                    <p className="text-sm font-semibold text-foreground">
                      Пока никого нет
                    </p>
                    <p className="text-xs text-muted-foreground">
                      Поделитесь ссылкой на игру, чтобы пригласить друзей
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
                          text: `Присоединяйся к игре: ${currentBooking.venueTitle} (${currentBooking.date}, ${currentBooking.timeSlot})`,
                          url: window.location.href,
                        }).catch(() => {});
                      } else if (navigator.clipboard) {
                        navigator.clipboard.writeText(window.location.href).catch(() => {});
                      }
                    }}
                    className="h-9 px-4 rounded-lg gap-1.5"
                  >
                    <Share2 className="w-3.5 h-3.5" />
                    <span>Поделиться</span>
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
                                <span className="text-xs font-semibold text-brand-dark shrink-0">(Вы)</span>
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
                              Отклонить
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              onClick={() => handleApproveParticipant(player.id)}
                              className="h-7 px-2.5 rounded-md text-xs"
                            >
                              Принять
                            </Button>
                          </div>
                        ) : (
                          <Badge className="bg-mint-surface text-brand-dark border-0 shrink-0">
                            Уже в игре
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
