import React, { useState, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { Headset, Info, Send, Check, X } from 'lucide-react';
import { CityName, PublicCity, RestrictionScope } from '../types';
import { Language } from '../i18n/translations';
import { useLanguage } from '../i18n/LanguageContext';
import { localizeApiError } from '../i18n/helpers';
import { UserProfile } from '../services/api';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';

interface BannedUserScreenProps {
  isOpen?: boolean;
  onClose?: () => void;
  scope?: RestrictionScope | null;
  reason?: string | null;
  blockedUntil?: string | null;
  userProfile?: UserProfile | null;
  currentCity?: CityName;
  cities?: PublicCity[];
  onSelectCity?: (city: CityName) => void;
  currentLang?: Language;
  onLogout?: () => void;
  onUnbanForDemo?: () => void;
}

function computeRemainingSeconds(untilIso?: string | null): number {
  if (!untilIso) return 0;
  const parsed = new Date(untilIso).getTime();
  if (Number.isNaN(parsed)) return 0;
  return Math.max(0, Math.floor((parsed - Date.now()) / 1000));
}

export const BannedUserScreen: React.FC<BannedUserScreenProps> = ({
  isOpen = true,
  onClose,
  scope,
  reason,
  blockedUntil,
  userProfile,
  currentLang,
  onLogout,
  onUnbanForDemo,
}) => {
  const { lang, t } = useLanguage(currentLang);
  const b = t.banned;

  const activeBan = useMemo(() => {
    const bans = userProfile?.userBans;
    if (!Array.isArray(bans) || bans.length === 0) return null;
    const now = Date.now();
    return bans.find((item) => new Date(item.banned_until).getTime() > now) || bans[0];
  }, [userProfile]);

  const effectiveScope: RestrictionScope =
    scope ||
    userProfile?.active_restriction?.scope ||
    (userProfile?.is_blocked ? 'GLOBAL' : 'BOOKING');

  const untilIso =
    blockedUntil !== undefined
      ? blockedUntil
      : userProfile?.active_restriction?.blocked_until ||
        activeBan?.banned_until ||
        userProfile?.banned_until ||
        null;

  const hasValidUntil = useMemo(() => {
    if (!untilIso) return false;
    const ms = new Date(untilIso).getTime();
    return Number.isFinite(ms);
  }, [untilIso]);

  const banReason = useMemo(() => {
    const candidate =
      reason ||
      userProfile?.active_restriction?.reason ||
      activeBan?.reason ||
      '';
    if (candidate) {
      return localizeApiError(candidate, lang, b.defaultReason);
    }
    return b.defaultReason;
  }, [reason, userProfile?.active_restriction?.reason, activeBan?.reason, lang, b.defaultReason]);

  const [secondsRemaining, setSecondsRemaining] = useState<number>(() =>
    computeRemainingSeconds(untilIso)
  );
  const [isSupportModalOpen, setIsSupportModalOpen] = useState(false);
  const [supportMessage, setSupportMessage] = useState('');
  const [messageSent, setMessageSent] = useState(false);

  useEffect(() => {
    setSecondsRemaining(computeRemainingSeconds(untilIso));
  }, [untilIso, isOpen]);

  useEffect(() => {
    if (!isOpen || !hasValidUntil) return;
    const timer = setInterval(() => {
      setSecondsRemaining((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [isOpen, hasValidUntil]);

  useEffect(() => {
    if (!isOpen) {
      setIsSupportModalOpen(false);
      setMessageSent(false);
      return;
    }

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (isSupportModalOpen) {
          setIsSupportModalOpen(false);
        } else {
          onClose?.();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, isSupportModalOpen, onClose]);

  if (!isOpen || typeof document === 'undefined') return null;

  const days = Math.floor(secondsRemaining / (24 * 3600));
  const hours = Math.floor((secondsRemaining % (24 * 3600)) / 3600);
  const mins = Math.floor((secondsRemaining % 3600) / 60);

  const scopeTitle =
    effectiveScope === 'GLOBAL'
      ? b.scopeGlobalTitle
      : effectiveScope === 'LOBBY'
      ? b.scopeLobbyTitle
      : b.scopeBookingTitle;

  const scopeSubtitle =
    effectiveScope === 'GLOBAL'
      ? b.scopeGlobalSubtitle
      : effectiveScope === 'LOBBY'
      ? b.scopeLobbySubtitle
      : b.scopeBookingSubtitle;

  const handleSendSupportMessage = (e: React.FormEvent) => {
    e.preventDefault();
    if (!supportMessage.trim()) return;
    setMessageSent(true);
    setTimeout(() => {
      setMessageSent(false);
      setIsSupportModalOpen(false);
      setSupportMessage('');
    }, 1800);
  };

  return (
    <>
      {createPortal(
        <div
          data-testid="banned-user-modal"
          role="dialog"
          aria-modal="true"
          aria-label={scopeTitle}
          className="fixed inset-0 z-[90] flex items-center justify-center p-3 sm:p-4 bg-black/50 backdrop-blur-[1px] animate-fade-in"
          onClick={() => onClose?.()}
        >
          <div
            className="relative w-full max-w-[402px] max-h-[88dvh] bg-background rounded-[14px] border border-border shadow-xl overflow-hidden flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Top Bar with Close button */}
            <div className="shrink-0 px-4 pt-3 pb-2 flex items-center justify-between gap-2">
              {onUnbanForDemo ? (
                <button
                  type="button"
                  onClick={onUnbanForDemo}
                  className="text-xs text-muted-foreground underline hover:text-primary font-medium cursor-pointer"
                >
                  {b.testUnblock}
                </button>
              ) : (
                <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-destructive-soft text-destructive text-[11px] font-semibold">
                  {b.restrictedBadge}
                </span>
              )}

              {onClose && (
                <button
                  type="button"
                  data-testid="banned-modal-close-btn"
                  onClick={onClose}
                  aria-label={t.close}
                  title={t.close}
                  className="w-7 h-7 rounded-[8px] bg-secondary hover:bg-secondary/80 flex items-center justify-center text-muted-foreground hover:text-foreground transition-colors cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            {/* Scrollable Body (#4273:9020) */}
            <div className="flex-1 min-h-0 overflow-y-auto px-4 pb-4 flex flex-col items-center gap-3">
              {/* Illustration (#4280:9052) */}
              <img
                src="/images/stop-sign-bar.svg"
                alt={b.illustrationAlt}
                data-testid="banned-illustration"
                className="w-[136px] h-[136px] object-contain shrink-0 select-none"
              />

              {/* Red Status & Countdown Box (#4273:8891) */}
              <div className="w-full bg-destructive-soft rounded-[10px] pt-3.5 px-3 pb-4 flex flex-col items-center gap-1.5 text-center">
                <h1
                  data-testid="banned-modal-title"
                  className="text-base leading-6 font-bold text-destructive"
                >
                  {scopeTitle}
                </h1>
                <p className="text-xs leading-relaxed text-destructive/90">
                  {scopeSubtitle}
                </p>

                <div className="flex flex-col items-center pt-1">
                  {hasValidUntil ? (
                    <>
                      <p className="text-xs leading-4 font-medium text-destructive">
                        {b.untilEnd}
                      </p>
                      <div
                        data-testid="banned-countdown"
                        className="flex items-center justify-center gap-2 text-xl leading-7 font-bold text-destructive tabular-nums"
                      >
                        <span>
                          {days} {b.daysUnit}
                        </span>
                        <span>
                          {hours} {b.hoursUnit}
                        </span>
                        <span>
                          {mins} {b.minsUnit}
                        </span>
                      </div>
                    </>
                  ) : (
                    <div
                      data-testid="banned-countdown"
                      className="text-sm font-bold text-destructive"
                    >
                      {b.permanentLabel}
                    </div>
                  )}
                </div>
              </div>

              {/* Reason Alert (#4273:8977) */}
              <div
                role="alert"
                className="w-full bg-secondary border border-border rounded-[10px] px-3 py-2.5 flex flex-col gap-0.5 text-left"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Info className="w-4 h-4 shrink-0 text-foreground" aria-hidden="true" />
                  <span className="text-sm leading-5 font-bold text-foreground">
                    {b.reasonLabel}
                  </span>
                </div>
                <div className="flex items-start gap-2 min-w-0">
                  <span className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <p
                    data-testid="banned-reason-text"
                    className="text-sm leading-5 font-normal text-foreground break-words min-w-0 flex-1"
                  >
                    {banReason}
                  </p>
                </div>
              </div>
            </div>

            {/* Bottom Footer (#4273:9004) */}
            <div className="shrink-0 w-full bg-secondary border-t border-border p-4 flex items-center gap-2">
              {onClose && (
                <Button
                  type="button"
                  variant="outline"
                  data-testid="banned-modal-gotit-btn"
                  onClick={onClose}
                  className="h-9 px-3.5 rounded-[10px] bg-background hover:bg-secondary/80 border-border text-foreground text-sm font-medium shadow-none shrink-0"
                >
                  {b.gotItClose}
                </Button>
              )}
              <Button
                type="button"
                data-testid="banned-support-btn"
                onClick={() => setIsSupportModalOpen(true)}
                className="flex-1 h-9 px-2.5 rounded-[10px] bg-primary hover:bg-primary/90 text-primary-foreground text-sm leading-5 font-medium shadow-none gap-1.5"
              >
                <Headset className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span className="truncate">{b.contactSupport}</span>
              </Button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Support Dialog Portal at z-[100] so it sits cleanly above the z-[90] restriction modal */}
      {isSupportModalOpen &&
        createPortal(
          <div
            data-testid="banned-support-dialog"
            role="dialog"
            aria-modal="true"
            aria-label={b.supportTitle}
            className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/55 backdrop-blur-[1px] animate-fade-in"
            onClick={() => {
              setIsSupportModalOpen(false);
              setMessageSent(false);
            }}
          >
            <div
              className="relative w-full max-w-[380px] rounded-[14px] border border-border bg-background p-5 shadow-2xl space-y-4"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-base leading-6 font-semibold text-foreground pr-2">
                  {b.supportTitle}
                </h2>
                <button
                  type="button"
                  aria-label={t.close}
                  onClick={() => {
                    setIsSupportModalOpen(false);
                    setMessageSent(false);
                  }}
                  className="w-7 h-7 rounded-[8px] bg-secondary hover:bg-secondary/80 text-muted-foreground flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {messageSent ? (
                <div className="py-4 text-center space-y-2.5">
                  <div className="w-12 h-12 mx-auto rounded-full bg-mint-surface text-primary flex items-center justify-center border border-primary/20">
                    <Check className="w-6 h-6 stroke-[2.5px]" />
                  </div>
                  <h3 className="text-sm font-bold text-foreground">{b.appealSentTitle}</h3>
                  <p className="text-xs text-muted-foreground leading-relaxed">
                    {b.appealSentDesc}
                  </p>
                </div>
              ) : (
                <form onSubmit={handleSendSupportMessage} className="space-y-3">
                  <label className="text-xs font-medium text-muted-foreground block">
                    {b.writeAppealLabel}
                  </label>
                  <Textarea
                    rows={4}
                    value={supportMessage}
                    onChange={(e) => setSupportMessage(e.target.value)}
                    placeholder={b.appealPlaceholder}
                    required
                    className="w-full bg-secondary border border-border focus-visible:border-primary focus-visible:bg-background rounded-[10px] p-3 text-sm text-foreground resize-none"
                  />
                  <Button
                    type="submit"
                    className="w-full h-9 rounded-[10px] bg-primary hover:bg-primary/90 text-primary-foreground text-sm font-medium gap-1.5 shadow-none"
                  >
                    <Send className="w-4 h-4 shrink-0" />
                    <span>{t.send}</span>
                  </Button>
                  {onLogout && (
                    <Button
                      type="button"
                      variant="outline"
                      data-testid="banned-logout-btn"
                      onClick={() => {
                        setIsSupportModalOpen(false);
                        onLogout();
                      }}
                      className="w-full h-9 rounded-[10px] border-border text-destructive hover:bg-destructive-soft text-sm font-medium shadow-none"
                    >
                      {t.logoutConfirmAction}
                    </Button>
                  )}
                </form>
              )}
            </div>
          </div>,
          document.body
        )}
    </>
  );
};
