import React, { useState, useEffect, useMemo } from 'react';
import { Headset, Info, Send, Check } from 'lucide-react';
import { Header } from './Header';
import { CityName, PublicCity } from '../types';
import { Language } from '../i18n/translations';
import { useLanguage } from '../i18n/LanguageContext';
import { localizeApiError } from '../i18n/helpers';
import { UserProfile } from '../services/api';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

interface BannedUserScreenProps {
  userProfile?: UserProfile | null;
  currentCity?: CityName;
  cities?: PublicCity[];
  onSelectCity?: (city: CityName) => void;
  currentLang?: Language;
  onLogout?: () => void;
  onUnbanForDemo?: () => void;
}

const DEFAULT_COUNTDOWN_SECONDS = 2 * 24 * 3600 + 21 * 3600 + 32 * 60;

function computeRemainingSeconds(untilIso?: string | null): number {
  if (!untilIso) return DEFAULT_COUNTDOWN_SECONDS;
  const parsed = new Date(untilIso).getTime();
  if (Number.isNaN(parsed)) return DEFAULT_COUNTDOWN_SECONDS;
  return Math.max(0, Math.floor((parsed - Date.now()) / 1000));
}

export const BannedUserScreen: React.FC<BannedUserScreenProps> = ({
  userProfile,
  currentCity,
  cities,
  onSelectCity,
  currentLang,
  onLogout,
  onUnbanForDemo,
}) => {
  const { lang, t } = useLanguage(currentLang);
  const b = t.banned;
  const resolvedCity = currentCity || cities?.[0]?.name || 'Temirtau';

  const activeBan = useMemo(() => {
    const bans = userProfile?.userBans;
    if (!Array.isArray(bans) || bans.length === 0) return null;
    const now = Date.now();
    return bans.find((item) => new Date(item.banned_until).getTime() > now) || bans[0];
  }, [userProfile]);

  const untilIso = activeBan?.banned_until || userProfile?.banned_until || null;

  const banReason = useMemo(() => {
    if (activeBan?.reason) {
      return localizeApiError(activeBan.reason, lang, b.defaultReason);
    }
    return b.defaultReason;
  }, [activeBan, lang, b.defaultReason]);

  const [secondsRemaining, setSecondsRemaining] = useState<number>(() =>
    computeRemainingSeconds(untilIso)
  );
  const [isSupportModalOpen, setIsSupportModalOpen] = useState(false);
  const [supportMessage, setSupportMessage] = useState('');
  const [messageSent, setMessageSent] = useState(false);

  useEffect(() => {
    setSecondsRemaining(computeRemainingSeconds(untilIso));
  }, [untilIso]);

  useEffect(() => {
    const timer = setInterval(() => {
      setSecondsRemaining((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  const days = Math.floor(secondsRemaining / (24 * 3600));
  const hours = Math.floor((secondsRemaining % (24 * 3600)) / 3600);
  const mins = Math.floor((secondsRemaining % 3600) / 60);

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
    <div
      data-testid="banned-user-screen"
      className="flex-1 min-h-0 h-full w-full bg-secondary text-foreground flex flex-col overflow-x-hidden animate-fade-in"
    >
      {/* Top Navbar (#4273:7916) */}
      <Header
        currentCity={resolvedCity}
        cities={cities}
        onSelectCity={onSelectCity || (() => {})}
        currentLang={lang}
      />

      {onUnbanForDemo && (
        <div className="px-4 pt-2 flex justify-end shrink-0">
          <button
            type="button"
            onClick={onUnbanForDemo}
            className="text-xs text-muted-foreground underline hover:text-primary font-medium cursor-pointer"
          >
            {b.testUnblock}
          </button>
        </div>
      )}

      {/* Center Content Area (#4273:9020) */}
      <main className="flex-1 min-h-0 overflow-y-auto px-4 py-6 flex flex-col items-stretch gap-2">
        <div className="w-full my-auto bg-background border border-border rounded-[10px] pt-4 px-4 pb-5 flex flex-col items-center gap-3">
          {/* Illustration (#4280:9052) */}
          <img
            src="/images/stop-sign-bar.svg"
            alt={b.illustrationAlt}
            data-testid="banned-illustration"
            className="w-[160px] h-[160px] object-contain shrink-0 select-none"
          />

          {/* Red Status & Countdown Box (#4273:8891) */}
          <div className="w-full bg-destructive-soft rounded-[10px] pt-4 px-3 pb-5 flex flex-col items-center gap-2 text-center">
            <h1 className="text-base leading-6 font-bold text-destructive">
              {b.title}
            </h1>

            <div className="flex flex-col items-center">
              <p className="text-sm leading-5 font-medium text-destructive">
                {b.untilEnd}
              </p>
              <div
                data-testid="banned-countdown"
                className="flex items-center justify-center gap-2 text-xl leading-7 font-bold text-destructive tabular-nums"
              >
                <span>{days} {b.daysUnit}</span>
                <span>{hours} {b.hoursUnit}</span>
                <span>{mins} {b.minsUnit}</span>
              </div>
            </div>
          </div>

          {/* Reason Alert (#4273:8977) */}
          <div
            role="alert"
            className="w-full bg-secondary border border-border rounded-[10px] px-2.5 py-2 flex flex-col gap-0.5 text-left"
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
      </main>

      {/* Bottom Footer (#4273:9004) */}
      <footer className="shrink-0 w-full bg-secondary border-t border-border p-4 flex items-center gap-2">
        <Button
          type="button"
          data-testid="banned-support-btn"
          onClick={() => setIsSupportModalOpen(true)}
          className="w-full h-9 px-2.5 rounded-[10px] bg-primary hover:bg-primary/90 text-primary-foreground text-sm leading-5 font-medium shadow-none gap-1.5"
        >
          <Headset className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{b.contactSupport}</span>
        </Button>
      </footer>

      {/* Contact Support Dialog */}
      <Dialog
        open={isSupportModalOpen}
        onOpenChange={(open) => {
          setIsSupportModalOpen(open);
          if (!open) {
            setMessageSent(false);
          }
        }}
      >
        <DialogContent
          data-testid="banned-support-dialog"
          className="max-w-[380px] w-[calc(100vw-2rem)] rounded-[14px] border border-border bg-background p-5 gap-4"
        >
          <DialogHeader className="text-left">
            <DialogTitle className="text-base leading-6 font-semibold text-foreground pr-7">
              {b.supportTitle}
            </DialogTitle>
          </DialogHeader>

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
        </DialogContent>
      </Dialog>
    </div>
  );
};
