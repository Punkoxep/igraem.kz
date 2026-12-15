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
import { TranslationDict } from '../i18n/translations';
import { useLanguage } from '../i18n/LanguageContext';
import { formatTemplate, localizeApiError } from '../i18n/helpers';
import { getSportIcon, getSportLabel } from '../config/sports';
import bookingConfirmedImg from '../assets/grounds/booking-confirmed.png';
import { GroundRulesModal } from './GroundRulesModal';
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

function getBookingCountdownInfo(booking: Booking, t: TranslationDict, currentTimeMs: number = Date.now()) {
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
      countdownText = formatTemplate(t.bookingMod.startsInUnlockOpen, { mins: remainingStartMins });
    } else {
      countdownText = formatTemplate(t.bookingMod.gameOngoingVacateAt, { time: `${vHours}:${vMins}` });
    }

    return {
      countdownText,
      canOpenNow: true,
      buttonText: t.openVenue,
    };
  }

  // Vacate time passed or booking ended
  if (vacateDiffMs <= 0) {
    return {
      countdownText: t.bookingMod.bookingTimeExpired,
      canOpenNow: false,
      buttonText: t.bookingMod.sessionEndedBtn,
    };
  }

  // Future booking (> 10 mins before start)
  const totalMins = Math.ceil(diffMs / 60000);
  const hours = Math.floor(totalMins / 60);
  const mins = totalMins % 60;

  let countdownFormatted = '';
  if (hours > 0) {
    countdownFormatted = formatTemplate(t.bookingMod.hoursMinsShort, { hours, mins });
  } else {
    countdownFormatted = `${mins} ${t.min}`;
  }

  return {
    countdownText: formatTemplate(t.bookingMod.untilBookingStart, {
      countdown: countdownFormatted,
      time: startTimeStr,
    }),
    canOpenNow: false,
    buttonText: t.bookingMod.unlockAvailable10Min,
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
  const { lang, t } = useLanguage();
  const [isParticipantsModalOpen, setIsParticipantsModalOpen] = useState(false);
  const [participantsList, setParticipantsList] = useState<ParticipantUser[]>([]);
  const [organizerName, setOrganizerName] = useState<string>(booking.hostName || t.bookingMod.organizerFallback);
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

  const countdownInfo = useMemo(() => getBookingCountdownInfo(booking, t, currentTime), [booking, t, currentTime]);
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
          throw new Error(localizeApiError(res.message, lang, t.app.unlockFailed));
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
          localizeApiError(err.message, lang, t.bookingMod.unlockGpsHintError)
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
    const sportText = `${getSportIcon(booking.sport)} ${getSportLabel(booking.sport, undefined, lang)}`;
    const shareData = {
      title: formatTemplate(t.bookingMod.shareBookingTitle, { venue: booking.venueTitle }),
      text: formatTemplate(t.bookingMod.shareBookingText, {
        venue: booking.venueTitle,
        sport: sportText,
        date: booking.date,
        time: booking.timeSlot,
        pin: booking.pinCode,
      }),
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
        alert(t.bookingMod.shareCopiedFull);
      } catch (e) {
        alert(t.bookingMod.shareCopiedShort);
      }
    }
  };

  // System Calendar (.ics iCalendar entry) handler
  const handleAddToCalendar = () => {
    const title = formatTemplate(t.bookingMod.icsTitle, { venue: booking.venueTitle });
    const description = formatTemplate(t.bookingMod.icsDescription, {
      venue: booking.venueTitle,
      pin: booking.pinCode,
      address: booking.address,
    });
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
        setOrganizerName(res.data.organizer?.fullName || booking.hostName || t.bookingMod.organizerFallback);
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
      alert(t.bookingMod.problemMinLength);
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
            title={t.close}
            aria-label={t.close}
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
              alt={t.bookingMod.bookingConfirmedTitle}
              className="w-24 h-24 object-contain mx-auto select-none"
            />
            <h1 className="text-lg font-bold text-foreground tracking-tight">
              {canOpenNow ? t.bookingMod.canOpenVenueTitle : t.bookingMod.bookingConfirmedTitle}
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

          {/* Stacked Action Rows matching Figma #4165:5482: Participants, Rules, Problem */}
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
                  {t.bookingMod.participantsLabel}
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
                  {t.rulesCard}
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
                  {t.reportProblem}
                </span>
              </div>
              <ChevronRight className="w-4 h-4 text-muted-foreground shrink-0" />
            </button>
          </div>

          {/* Quick Actions (Calendar & Share) */}
          <div className="grid grid-cols-2 gap-2.5">
            <Button
              type="button"
              variant="outline"
              onClick={handleAddToCalendar}
              className="h-10 rounded-lg border-border bg-background text-foreground hover:bg-secondary text-xs font-medium gap-1.5"
            >
              <Calendar className="w-4 h-4 text-muted-foreground" />
              <span>{t.inCalendar}</span>
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={handleShare}
              className="h-10 rounded-lg border-border bg-background text-foreground hover:bg-secondary text-xs font-medium gap-1.5"
            >
              <Share2 className="w-4 h-4 text-muted-foreground" />
              <span>{t.share}</span>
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
                <span>{t.cancelBooking}</span>
              </button>

              <Alert className="bg-caution-surface text-caution-foreground border-0 rounded-lg py-2.5 px-3">
                <AlertTriangle className="w-4 h-4 text-caution-foreground" />
                <AlertDescription className="text-[11px] leading-snug text-caution-foreground">
                  {t.bookingMod.freeCancelWarning}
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
              <span>{t.bookingMod.leaveGameAction}</span>
            </button>
          )}

          {/* Unlock Error Card */}
          {unlockErrorMessage && (
            <Alert variant="destructive" className="bg-destructive-soft border-destructive/30 rounded-xl p-3.5 text-left space-y-2.5 block">
              <div className="flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-destructive shrink-0 mt-0.5" />
                <div className="flex-1 min-w-0">
                  <span className="text-xs font-bold text-destructive block">
                    {t.app.unlockFailed}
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
                  {t.bookingMod.tryAgainBtn}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => onOpenVenue(booking)}
                  className="flex-1 h-8 rounded-lg text-xs bg-background"
                >
                  {t.bookingMod.toBookingScreenBtn}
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
                  <span>{t.app.exitUnlocking}</span>
                </>
              ) : (
                <>
                  <Unlock className="w-4 h-4" />
                  <span>{t.openVenue}</span>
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
              <DialogTitle>{t.bookingMod.participantsLabel}</DialogTitle>
              <DialogDescription>
                {formatTemplate(t.bookingMod.organizerWithName, { name: organizerName })}
              </DialogDescription>
            </DialogHeader>
            {isLoadingParticipants ? (
              <div className="py-6 flex items-center justify-center gap-2 text-xs text-muted-foreground">
                <Loader2 className="w-4 h-4 animate-spin text-primary" />
                <span>{t.bookingMod.loadingText}</span>
              </div>
            ) : participantsList.length === 0 ? (
              <div className="py-4 text-center space-y-1">
                <p className="text-sm font-medium text-foreground">{t.bookingMod.noParticipantsYet}</p>
                <p className="text-xs text-muted-foreground">{t.bookingMod.inviteFriendsHint}</p>
              </div>
            ) : (
              <div className="space-y-2 max-h-60 overflow-y-auto">
                {participantsList.map((p) => (
                  <div key={p.id} className="flex items-center justify-between px-3 py-2 rounded-lg border border-border">
                    <span className="text-sm font-medium text-foreground">{p.fullName}</span>
                    <Badge className="bg-mint-surface text-brand-dark border-0 text-xs">{t.bookingMod.inGameBadge}</Badge>
                  </div>
                ))}
              </div>
            )}
            <DialogFooter>
              <Button type="button" onClick={() => setIsParticipantsModalOpen(false)} className="w-full h-10 rounded-lg">
                {t.close}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Rules Dialog (#4164:5346) */}
        <GroundRulesModal
          isOpen={isRulesModalOpen}
          onClose={() => setIsRulesModalOpen(false)}
          currentLang={lang}
        />

        {/* Problem Form Dialog */}
        <Dialog open={isProblemModalOpen} onOpenChange={setIsProblemModalOpen}>
          <DialogContent className="max-w-[420px]">
            <DialogHeader>
              <DialogTitle>{t.reportProblem}</DialogTitle>
              <DialogDescription>
                {t.bookingMod.reportProblemDescSuccess}
              </DialogDescription>
            </DialogHeader>

            {problemSent ? (
              <div className="py-6 text-center space-y-2">
                <div className="w-12 h-12 mx-auto rounded-full bg-mint-surface text-primary flex items-center justify-center">
                  <Check className="w-6 h-6" />
                </div>
                <h3 className="text-sm font-bold text-foreground">{t.thankYou}</h3>
                <p className="text-xs text-muted-foreground">{t.supportWorking}</p>
              </div>
            ) : (
              <form onSubmit={handleSendProblem} className="space-y-4">
                <Textarea
                  rows={3}
                  value={problemText}
                  onChange={(e) => setProblemText(e.target.value)}
                  placeholder={t.bookingMod.reportPlaceholderSuccess}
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

        {/* Confirmation Dialog for Canceling Booking (#4037:2990) */}
        <Dialog open={isConfirmCancelOpen} onOpenChange={setIsConfirmCancelOpen}>
          <DialogContent className="max-w-[380px]">
            <DialogHeader>
              <DialogTitle>{t.bookingMod.cancelBookingConfirmTitle}</DialogTitle>
              <DialogDescription>
                {t.bookingMod.cancelBookingConfirmTemplate.split('{slot}')[0]}
                <span className="font-semibold text-foreground">{booking.timeSlot}</span>
                {t.bookingMod.cancelBookingConfirmTemplate.split('{slot}')[1]}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter className="grid grid-cols-2 gap-2 sm:justify-stretch">
              <Button
                type="button"
                variant="outline"
                onClick={() => setIsConfirmCancelOpen(false)}
                className="h-10 rounded-lg"
              >
                {t.bookingMod.keepBookingBtn}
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
                {t.bookingMod.confirmCancelBtn}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Confirmation Dialog for Leaving Booking */}
        <Dialog open={isConfirmLeaveOpen} onOpenChange={setIsConfirmLeaveOpen}>
          <DialogContent className="max-w-[380px]">
            <DialogHeader>
              <DialogTitle>{t.bookingMod.leaveGameConfirmTitle}</DialogTitle>
              <DialogDescription>
                {t.bookingMod.leaveGameConfirmTemplate.split('{slot}')[0]}
                <span className="font-semibold text-foreground">{booking.timeSlot}</span>
                {t.bookingMod.leaveGameConfirmTemplate.split('{slot}')[1]}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter className="grid grid-cols-2 gap-2 sm:justify-stretch">
              <Button
                type="button"
                variant="outline"
                onClick={() => setIsConfirmLeaveOpen(false)}
                className="h-10 rounded-lg"
              >
                {t.bookingMod.stayInGameBtn}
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
                {t.bookingMod.confirmLeaveBtn}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </div>
  );
};
