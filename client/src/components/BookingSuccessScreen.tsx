import React, { useState, useRef, useEffect, useMemo } from 'react';
import {
  Check,
  Calendar,
  Share2,
  AlertCircle,
  X,
  Send,
  Unlock,
  Loader2,
  ChevronRight,
  Info,
  AlertTriangle,
  Users,
} from 'lucide-react';
import { Booking, ParticipantUser } from '../types';
import { formatDateDDMMYYYY } from '../utils/date';
import { api } from '../services/api';
import bookingConfirmedImg from '../assets/grounds/booking-confirmed.png';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Textarea } from '@/components/ui/textarea';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';

interface BookingSuccessScreenProps {
  booking: Booking;
  onClose: () => void;
  onGoToBookings: () => void;
  onOpenVenue: (booking: Booking) => void;
  onCancelBooking?: (bookingId: string) => void;
  onLeaveBooking?: (bookingId: string) => void;
}

function getBookingCountdownInfo(booking: Booking, currentTimeMs: number = Date.now()) {
  const now = new Date(currentTimeMs);

  const times = booking.timeSlot ? booking.timeSlot.split('–').map((t) => t.trim()) : ['18:00', '19:00'];
  const startTimeStr = times[0] || '18:00';
  const endTimeStr = times[1] || '19:00';

  const [startHour, startMin] = startTimeStr.split(':').map(Number);
  const [endHour, endMin] = endTimeStr.split(':').map(Number);

  const startDate = new Date();
  startDate.setHours(startHour || 0, startMin || 0, 0, 0);

  if (booking.date && /^\d{4}-\d{2}-\d{2}$/.test(booking.date)) {
    const [y, m, d] = booking.date.split('-').map(Number);
    startDate.setFullYear(y, m - 1, d);
  } else if (booking.date && /^\d{2}\.\d{2}\.\d{4}$/.test(booking.date)) {
    const [d, m, y] = booking.date.split('.').map(Number);
    startDate.setFullYear(y, m - 1, d);
  }

  const endDate = new Date(startDate);
  endDate.setHours(endHour || 0, endMin || 0, 0, 0);

  // Vacate time is 5 minutes before end hour
  const vacateDate = new Date(endDate.getTime() - 5 * 60 * 1000);

  const diffMs = startDate.getTime() - now.getTime();
  const vacateDiffMs = vacateDate.getTime() - now.getTime();

  // Unlock window starts 10 minutes before slot start and remains active until vacate time
  const UNLOCK_LEAD_TIME_MS = 10 * 60 * 1000;

  // Active / within unlock lead time
  if (diffMs <= UNLOCK_LEAD_TIME_MS && vacateDiffMs > 0) {
    const vHours = String(vacateDate.getHours()).padStart(2, '0');
    const vMins = String(vacateDate.getMinutes()).padStart(2, '0');

    let countdownText = '';
    if (diffMs > 0) {
      const remainingStartMins = Math.ceil(diffMs / 60000);
      countdownText = `До старта ${remainingStartMins} мин • Доступ к замку открыт!`;
    } else {
      countdownText = `Игра идёт сейчас (освободить в ${vHours}:${vMins})`;
    }

    return {
      countdownText,
      canOpenNow: true,
      buttonText: 'Открыть площадку',
    };
  }

  // Vacate time passed or booking ended
  if (vacateDiffMs <= 0) {
    return {
      countdownText: 'Время бронирования истекло',
      canOpenNow: false,
      buttonText: 'Время сеанса завершено',
    };
  }

  // Future booking (> 10 mins before start)
  const totalMins = Math.ceil(diffMs / 60000);
  const hours = Math.floor(totalMins / 60);
  const mins = totalMins % 60;

  let countdownFormatted = '';
  if (hours > 0) {
    countdownFormatted = `${hours}ч ${mins}мин`;
  } else {
    countdownFormatted = `${mins} мин`;
  }

  return {
    countdownText: `До начала брони: ${countdownFormatted} (в ${startTimeStr})`,
    canOpenNow: false,
    buttonText: `Открытие будет доступно за 10 мин до старта`,
  };
}

export const BookingSuccessScreen: React.FC<BookingSuccessScreenProps> = ({
  booking,
  onClose,
  onGoToBookings,
  onOpenVenue,
  onCancelBooking,
  onLeaveBooking,
}) => {
  const [isParticipantsModalOpen, setIsParticipantsModalOpen] = useState(false);
  const [participantsList, setParticipantsList] = useState<ParticipantUser[]>([]);
  const [organizerName, setOrganizerName] = useState<string>(booking.hostName || 'Организатор');
  const [isLoadingParticipants, setIsLoadingParticipants] = useState(false);
  const [isRulesModalOpen, setIsRulesModalOpen] = useState(false);
  const [isProblemModalOpen, setIsProblemModalOpen] = useState(false);
  const [isConfirmCancelOpen, setIsConfirmCancelOpen] = useState(false);
  const [isConfirmLeaveOpen, setIsConfirmLeaveOpen] = useState(false);
  const [problemText, setProblemText] = useState('');
  const [problemSent, setProblemSent] = useState(false);
  const [currentTime, setCurrentTime] = useState(Date.now());
  const [isUnlocking, setIsUnlocking] = useState(false);
  const [unlockErrorMessage, setUnlockErrorMessage] = useState<string | null>(null);
  const touchStartY = useRef<number | null>(null);

  // Live real-time tick interval every 1 second
  useEffect(() => {
    const timer = setInterval(() => {
      setCurrentTime(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  const countdownInfo = useMemo(() => getBookingCountdownInfo(booking, currentTime), [booking, currentTime]);
  const canOpenNow = countdownInfo.canOpenNow;

  const handleOpenVenueWithUnlock = async () => {
    setIsUnlocking(true);
    setUnlockErrorMessage(null);

    const performUnlock = async (coords?: { latitude: number; longitude: number }) => {
      try {
        const payload: any = {
          bookingId: booking.id,
          booking_id: booking.id,
          qrCode: booking.qrCode,
        };

        if (coords) {
          payload.latitude = coords.latitude;
          payload.longitude = coords.longitude;
          payload.userLatitude = coords.latitude;
          payload.userLongitude = coords.longitude;
        }

        const res = await api.unlockDoor(payload);
        if (res && res.success === false) {
          throw new Error(res.message || 'Не удалось открыть замок');
        }

        // Haptic feedback (tactile vibration)
        if (typeof navigator !== 'undefined' && navigator.vibrate) {
          try {
            navigator.vibrate([100, 50, 100]);
          } catch (e) {}
        }

        // Transition directly to active venue screen with isOpened = true
        onOpenVenue({
          ...booking,
          isOpened: true,
        });
      } catch (err: any) {
        console.warn('[BookingSuccessScreen] Unlock error:', err);
        setUnlockErrorMessage(
          err.message || 'Не удалось открыть замок. Убедитесь, что вы находитесь рядом с площадкой и включена геолокация.'
        );
      } finally {
        setIsUnlocking(false);
      }
    };

    if ('geolocation' in navigator) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          performUnlock({ latitude: pos.coords.latitude, longitude: pos.coords.longitude });
        },
        (err) => {
          console.warn('[BookingSuccessScreen] Geolocation error:', err);
          performUnlock();
        },
        { enableHighAccuracy: true, timeout: 8000 }
      );
    } else {
      performUnlock();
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

  // System Share Sheet handler (Web Share API)
  const handleShare = async () => {
    const shareData = {
      title: `Бронирование: ${booking.venueTitle}`,
      text: `Я забронировал ${booking.venueTitle} (${booking.sport === 'football' ? '⚽ Футбол' : '🏀 Баскетбол'}) на ${booking.date} в ${booking.timeSlot}! ПИН-код: ${booking.pinCode}`,
      url: window.location.href,
    };

    if (navigator.share) {
      try {
        await navigator.share(shareData);
      } catch (err) {
        console.log('Share canceled or error:', err);
      }
    } else {
      try {
        await navigator.clipboard.writeText(
          `${shareData.title}\n${shareData.text}\n${shareData.url}`
        );
        alert('Ссылка и информация о бронировании скопированы в буфер обмена!');
      } catch (e) {
        alert('Ссылка скопирована!');
      }
    }
  };

  // System Calendar (.ics iCalendar entry) handler
  const handleAddToCalendar = () => {
    const title = `Игра: ${booking.venueTitle}`;
    const description = `Бронирование площадки ${booking.venueTitle}. ПИН-код смарт-замка: ${booking.pinCode}. Адрес: ${booking.address}`;
    const location = `${booking.address}, ${booking.city}`;

    const icsContent = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//igraem.kz//NONSGML Booking System v1.0//RU',
      'CALSCALE:GREGORIAN',
      'METHOD:REQUEST',
      'BEGIN:VEVENT',
      `SUMMARY:${title}`,
      `DESCRIPTION:${description}`,
      `LOCATION:${location}`,
      'STATUS:CONFIRMED',
      'SEQUENCE:0',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n');

    const blob = new Blob([icsContent], { type: 'text/calendar;charset=utf-8;' });
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `igraem-booking-${booking.id}.ics`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.URL.revokeObjectURL(url);
  };

  const [issueToast, setIssueToast] = useState<string | null>(null);
  const [isSendingProblem, setIsSendingProblem] = useState(false);

  const loadParticipants = async () => {
    if (!booking.id) return;
    setIsLoadingParticipants(true);
    try {
      const res = await api.getBookingParticipants(booking.id);
      if (res && res.success && res.data) {
        setOrganizerName(res.data.organizer?.fullName || booking.hostName || 'Организатор');
        setParticipantsList(res.data.participants || []);
      }
    } catch (err) {
      console.warn('[BookingSuccessScreen] fetchParticipants error:', err);
    } finally {
      setIsLoadingParticipants(false);
    }
  };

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
        groundId: booking.venueId || booking.groundId,
        bookingId: booking.id,
      });
      if (res && res.success) {
        setIsProblemModalOpen(false);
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

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/45 backdrop-blur-[1px] animate-fade-in"
      onClick={onClose}
    >
      {/* Issue Report Success Toast */}
      {issueToast && (
        <div className="fixed top-5 left-1/2 -translate-x-1/2 z-[100] bg-primary text-primary-foreground font-semibold text-xs px-4 py-3 rounded-xl shadow-xl flex items-center gap-2 animate-fade-in">
          <Check className="w-4 h-4" />
          <span>{issueToast}</span>
        </div>
      )}

      <div
        className="w-full max-w-[440px] bg-background border-t sm:border border-border rounded-t-2xl sm:rounded-xl shadow-2xl flex flex-col max-h-[92vh] overflow-hidden animate-slide-up relative text-foreground mx-auto"
        onClick={(e) => e.stopPropagation()}
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
        data-testid="booking-success-screen"
      >
        {/* Top-Right Close Button matching Figma #4036:8640 */}
        <div className="px-4 pt-3.5 pb-0 flex items-center justify-end shrink-0">
          <Button
            type="button"
            variant="secondary"
            size="icon"
            onClick={onClose}
            className="h-9 w-9 rounded-[10px] bg-secondary text-muted-foreground hover:text-foreground shadow-none"
            title="Закрыть"
            aria-label="Закрыть"
          >
            <X className="w-4 h-4" />
          </Button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto px-4 pb-4 space-y-4">
          {/* Figma Illustration + Heading */}
          <div className="text-center space-y-2">
            <img
              src={bookingConfirmedImg}
              alt="Бронь подтверждена"
              className="w-24 h-24 object-contain mx-auto select-none"
            />
            <h1 className="text-lg font-bold text-foreground tracking-tight">
              {canOpenNow ? 'Можно открыть площадку' : 'Бронь подтверждена'}
            </h1>
          </div>

          {/* Booking Summary Box matching Figma #4106:6526 */}
          <div className="bg-secondary rounded-[10px] px-3 py-2 text-center space-y-0.5">
            <h2 className="text-sm font-semibold text-foreground leading-snug">
              {booking.venueTitle}
            </h2>
            <p className="text-xs text-muted-foreground">{booking.address}</p>
            <p className="text-xs text-foreground font-medium">
              {formatDateDDMMYYYY(booking.date)}, {booking.timeSlot}
            </p>
          </div>

          {/* Stacked Action Rows matching Figma #4165:5482: Участники, Правила, Проблема */}
          <div className="rounded-[10px] border border-border divide-y divide-border overflow-hidden bg-background">
            <button
              type="button"
              onClick={() => {
                loadParticipants();
                setIsParticipantsModalOpen(true);
              }}
              className="w-full px-3.5 py-3 flex items-center justify-between gap-2 text-left hover:bg-secondary/50 transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <Users className="w-4 h-4 text-muted-foreground shrink-0" />
                <span className="text-sm font-medium text-foreground truncate">
                  Участники
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <Badge className="rounded-full px-2 py-0.5 text-xs font-medium bg-[#DCFCE7] text-[#15803D] border-0">
                  {participantsList.length > 0 ? participantsList.length : (booking.participantsCount ?? 1)}
                </Badge>
                <ChevronRight className="w-4 h-4 text-muted-foreground" />
              </div>
            </button>

            <button
              type="button"
              onClick={() => setIsRulesModalOpen(true)}
              className="w-full px-3.5 py-3 flex items-center justify-between gap-2 text-left hover:bg-secondary/50 transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <Info className="w-4 h-4 text-muted-foreground shrink-0" />
                <span className="text-sm font-medium text-foreground truncate">
                  Правила пользования площадкой
                </span>
              </div>
              <ChevronRight className="w-4 h-4 text-muted-foreground shrink-0" />
            </button>

            <button
              type="button"
              onClick={() => setIsProblemModalOpen(true)}
              className="w-full px-3.5 py-3 flex items-center justify-between gap-2 text-left hover:bg-secondary/50 transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <AlertCircle className="w-4 h-4 text-muted-foreground shrink-0" />
                <span className="text-sm font-medium text-foreground truncate">
                  Сообщить о проблеме
                </span>
              </div>
              <ChevronRight className="w-4 h-4 text-muted-foreground shrink-0" />
            </button>
          </div>

          {/* Quick Actions (В календарь & Поделиться) */}
          <div className="grid grid-cols-2 gap-2.5">
            <Button
              type="button"
              variant="outline"
              onClick={handleAddToCalendar}
              className="h-10 rounded-lg border-border bg-background text-foreground hover:bg-secondary text-xs font-medium gap-1.5"
            >
              <Calendar className="w-4 h-4 text-muted-foreground" />
              <span>В календарь</span>
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={handleShare}
              className="h-10 rounded-lg border-border bg-background text-foreground hover:bg-secondary text-xs font-medium gap-1.5"
            >
              <Share2 className="w-4 h-4 text-muted-foreground" />
              <span>Поделиться</span>
            </Button>
          </div>

          {/* Soft Destructive Cancel/Leave Button + 15-min Caution Alert */}
          {(!booking.isParticipant || booking.isHost) && onCancelBooking && (
            <div className="space-y-2">
              <button
                type="button"
                onClick={() => setIsConfirmCancelOpen(true)}
                className="w-full h-10 px-3 rounded-lg bg-destructive-soft hover:bg-destructive/15 text-destructive text-xs font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
                <span>Отменить бронь</span>
              </button>

              <Alert className="bg-caution-surface text-caution-foreground border-0 rounded-lg py-2.5 px-3">
                <AlertTriangle className="w-4 h-4 text-caution-foreground" />
                <AlertDescription className="text-[11px] leading-snug text-caution-foreground">
                  Бесплатная отмена возможна не позднее чем за 15 минут до начала. Неявка на игру может ограничить бронирование.
                </AlertDescription>
              </Alert>
            </div>
          )}

          {booking.isParticipant && !booking.isHost && (
            <button
              type="button"
              onClick={() => setIsConfirmLeaveOpen(true)}
              className="w-full h-10 px-3 rounded-lg bg-destructive-soft hover:bg-destructive/15 text-destructive text-xs font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
              <span>Отказаться от участия</span>
            </button>
          )}

          {/* Unlock Error Card */}
          {unlockErrorMessage && (
            <Alert variant="destructive" className="bg-destructive-soft border-destructive/30 rounded-xl p-3.5 text-left space-y-2.5 block">
              <div className="flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-destructive shrink-0 mt-0.5" />
                <div className="flex-1 min-w-0">
                  <span className="text-xs font-bold text-destructive block">
                    Не удалось открыть замок
                  </span>
                  <p className="text-[11px] text-destructive/90 leading-relaxed pt-0.5">
                    {unlockErrorMessage}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 pt-2">
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  onClick={handleOpenVenueWithUnlock}
                  disabled={isUnlocking}
                  className="flex-1 h-8 rounded-lg text-xs"
                >
                  Попробовать снова
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => onOpenVenue(booking)}
                  className="flex-1 h-8 rounded-lg text-xs bg-background"
                >
                  К экрану брони
                </Button>
              </div>
            </Alert>
          )}
        </div>

        {/* Sticky Bottom Unlock Footer */}
        <div className="bg-secondary/70 border-t border-border p-4 shrink-0">
          {canOpenNow ? (
            <Button
              type="button"
              disabled={isUnlocking}
              onClick={handleOpenVenueWithUnlock}
              className="w-full h-11 rounded-lg bg-primary hover:bg-primary/90 text-primary-foreground font-medium text-sm gap-2 shadow-none"
            >
              {isUnlocking ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Открываем замок...</span>
                </>
              ) : (
                <>
                  <Unlock className="w-4 h-4" />
                  <span>Открыть площадку</span>
                </>
              )}
            </Button>
          ) : (
            <Button
              type="button"
              variant="secondary"
              disabled
              className="w-full h-11 rounded-lg text-muted-foreground font-medium text-xs"
            >
              {countdownInfo.buttonText}
            </Button>
          )}
        </div>

        {/* Participants Dialog */}
        <Dialog open={isParticipantsModalOpen} onOpenChange={setIsParticipantsModalOpen}>
          <DialogContent className="max-w-[400px]">
            <DialogHeader>
              <DialogTitle>Участники</DialogTitle>
              <DialogDescription>
                Организатор: {organizerName}
              </DialogDescription>
            </DialogHeader>
            {isLoadingParticipants ? (
              <div className="py-6 flex items-center justify-center gap-2 text-xs text-muted-foreground">
                <Loader2 className="w-4 h-4 animate-spin text-primary" />
                <span>Загрузка...</span>
              </div>
            ) : participantsList.length === 0 ? (
              <div className="py-4 text-center space-y-1">
                <p className="text-sm font-medium text-foreground">Пока никого нет</p>
                <p className="text-xs text-muted-foreground">Вы можете пригласить друзей присоединиться к брони</p>
              </div>
            ) : (
              <div className="space-y-2 max-h-60 overflow-y-auto">
                {participantsList.map((p) => (
                  <div key={p.id} className="flex items-center justify-between px-3 py-2 rounded-lg border border-border">
                    <span className="text-sm font-medium text-foreground">{p.fullName}</span>
                    <Badge className="bg-mint-surface text-brand-dark border-0 text-xs">В игре</Badge>
                  </div>
                ))}
              </div>
            )}
            <DialogFooter>
              <Button type="button" onClick={() => setIsParticipantsModalOpen(false)} className="w-full h-10 rounded-lg">
                Закрыть
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Rules Dialog */}
        <Dialog open={isRulesModalOpen} onOpenChange={setIsRulesModalOpen}>
          <DialogContent className="max-w-[400px]">
            <DialogHeader>
              <DialogTitle>Правила пользования площадкой</DialogTitle>
              <DialogDescription>
                Соблюдайте порядок, чтобы игра была комфортной и безопасной.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-2 text-xs text-muted-foreground leading-relaxed py-1">
              <p>1. Переобувайтесь в чистую спортивную обувь без металлических шипов.</p>
              <p>2. Убирайте за собой мусор и соблюдайте чистоту на территории.</p>
              <p>3. Покиньте и освободите площадку за 5 минут до окончания забронированного часа.</p>
              <p>4. При выходе убедитесь, что калитка плотно закрыта.</p>
            </div>
            <DialogFooter>
              <Button type="button" onClick={() => setIsRulesModalOpen(false)} className="w-full h-10 rounded-lg">
                Всё понятно
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Problem Form Dialog */}
        <Dialog open={isProblemModalOpen} onOpenChange={setIsProblemModalOpen}>
          <DialogContent className="max-w-[420px]">
            <DialogHeader>
              <DialogTitle>Сообщить о проблеме</DialogTitle>
              <DialogDescription>
                Опишите неисправность на площадке или проблему с доступом.
              </DialogDescription>
            </DialogHeader>

            {problemSent ? (
              <div className="py-6 text-center space-y-2">
                <div className="w-12 h-12 mx-auto rounded-full bg-mint-surface text-primary flex items-center justify-center">
                  <Check className="w-6 h-6" />
                </div>
                <h3 className="text-sm font-bold text-foreground">Спасибо за сообщение!</h3>
                <p className="text-xs text-muted-foreground">Наша служба поддержки уже работает над этим.</p>
              </div>
            ) : (
              <form onSubmit={handleSendProblem} className="space-y-4">
                <Textarea
                  rows={3}
                  value={problemText}
                  onChange={(e) => setProblemText(e.target.value)}
                  placeholder="Не работает освещение, мусор на площадке, сломан замок..."
                  required
                  className="min-h-[96px] rounded-lg"
                />
                <div className="flex gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setIsProblemModalOpen(false)}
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

        {/* Confirmation Dialog for Canceling Booking (#4037:2990) */}
        <Dialog open={isConfirmCancelOpen} onOpenChange={setIsConfirmCancelOpen}>
          <DialogContent className="max-w-[380px]">
            <DialogHeader>
              <DialogTitle>Отменить бронирование?</DialogTitle>
              <DialogDescription>
                Вы уверены, что хотите отменить бронирование площадки на{' '}
                <span className="font-semibold text-foreground">{booking.timeSlot}</span>? Слот станет доступен для других игроков.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter className="grid grid-cols-2 gap-2 sm:justify-stretch">
              <Button
                type="button"
                variant="outline"
                onClick={() => setIsConfirmCancelOpen(false)}
                className="h-10 rounded-lg"
              >
                Оставить бронь
              </Button>
              <Button
                type="button"
                variant="destructive"
                onClick={async () => {
                  if (onCancelBooking) {
                    await onCancelBooking(booking.id);
                  }
                  setIsConfirmCancelOpen(false);
                  onClose();
                }}
                className="h-10 rounded-lg"
              >
                Да, отменить
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Confirmation Dialog for Leaving Booking */}
        <Dialog open={isConfirmLeaveOpen} onOpenChange={setIsConfirmLeaveOpen}>
          <DialogContent className="max-w-[380px]">
            <DialogHeader>
              <DialogTitle>Отказ от участия</DialogTitle>
              <DialogDescription>
                Вы уверены, что хотите отказаться от участия в игре на{' '}
                <span className="font-semibold text-foreground">{booking.timeSlot}</span>? Ваше место освободится для других участников.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter className="grid grid-cols-2 gap-2 sm:justify-stretch">
              <Button
                type="button"
                variant="outline"
                onClick={() => setIsConfirmLeaveOpen(false)}
                className="h-10 rounded-lg"
              >
                Остаться в игре
              </Button>
              <Button
                type="button"
                variant="destructive"
                onClick={async () => {
                  if (onLeaveBooking) {
                    await onLeaveBooking(booking.id);
                  }
                  setIsConfirmLeaveOpen(false);
                  onClose();
                }}
                className="h-10 rounded-lg"
              >
                Да, отказаться
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </div>
  );
};
