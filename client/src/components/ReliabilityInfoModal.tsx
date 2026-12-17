import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  Star,
  ShieldCheck,
  AlertCircle,
  Loader2,
  Clock,
  CheckCircle2,
  XCircle,
  Send,
} from 'lucide-react';
import {
  MyReliabilityData,
  PublicUserReliabilityData,
  ReliabilityConfig,
  ReliabilityLogEntry,
} from '../types';
import { Language } from '../i18n/translations';
import { useLanguage } from '../i18n/LanguageContext';
import { formatTemplate, localizeApiError } from '../i18n/helpers';
import { formatShortDate, formatTimeHHMM } from '../i18n/dateFormat';
import { api } from '../services/api';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Alert, AlertDescription } from '@/components/ui/alert';

interface ReliabilityInfoModalProps {
  isOpen: boolean;
  onClose: () => void;
  userId?: string | null;
  userName?: string | null;
  isOwn?: boolean;
  initialRating?: number | null;
  initialScore?: number | null;
  initialIsNewbie?: boolean;
  currentLang?: Language;
}

const DEFAULT_RELIABILITY_CONFIG: ReliabilityConfig = {
  DEFAULT_SCORE: 100,
  MIN_SCORE: 0,
  MAX_SCORE: 100,
  GROUND_ATTENDED_DELTA: 5,
  LOBBY_ATTENDED_DELTA: 5,
  LATE_CANCEL_THRESHOLD_MINUTES: 120,
  LATE_CANCEL_DELTA: -5,
  NO_SHOW_DELTA: -20,
  ORGANIZER_NO_SHOW_DELTA: -20,
  GROUND_NO_SHOW_BAN_DAYS: [1, 3, 7],
  STRIKE_LOOKBACK_DAYS: 90,
  LOBBY_NO_SHOW_COOLDOWN_DAYS: 3,
  LOW_SCORE_COOLDOWN_THRESHOLD: 60,
  LOW_SCORE_COOLDOWN_DAYS: 7,
  NEWBIE_GAMES_THRESHOLD: 3,
  DISPUTE_WINDOW_HOURS: 48,
  ATTENDANCE_WINDOW_HOURS: 24,
  ORGANIZER_NOSHOW_MIN_AFTER_START_MINUTES: 15,
};

function formatDeltaStars(delta: number): string {
  const stars = Math.round((Math.abs(delta) / 20) * 100) / 100;
  return stars.toFixed(2).replace(/\.?0+$/, '');
}

function getToneClasses(score: number) {
  if (score >= 80) {
    return {
      cardBg: 'bg-mint-surface border-primary/25',
      text: 'text-brand-dark',
      star: 'fill-amber-400 text-amber-400',
      pill: 'bg-primary text-primary-foreground',
    };
  }
  if (score >= 60) {
    return {
      cardBg: 'bg-warning-surface border-warning-foreground/25',
      text: 'text-warning-foreground',
      star: 'fill-amber-500 text-amber-500',
      pill: 'bg-warning-foreground text-white',
    };
  }
  return {
    cardBg: 'bg-destructive-soft border-destructive/25',
    text: 'text-destructive',
    star: 'fill-destructive text-destructive',
    pill: 'bg-destructive text-destructive-foreground',
  };
}

export const ReliabilityInfoModal: React.FC<ReliabilityInfoModalProps> = ({
  isOpen,
  onClose,
  userId,
  userName,
  isOwn = false,
  initialRating,
  initialScore,
  initialIsNewbie,
  currentLang,
}) => {
  const { lang, t } = useLanguage(currentLang);
  const r = t.reliability;

  const [isLoading, setIsLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [myData, setMyData] = useState<MyReliabilityData | null>(null);
  const [publicData, setPublicData] = useState<PublicUserReliabilityData | null>(null);

  const [activeDisputeReviewId, setActiveDisputeReviewId] = useState<string | null>(null);
  const [disputeReason, setDisputeReason] = useState('');
  const [disputeError, setDisputeError] = useState<string | null>(null);
  const [disputeSuccessMsg, setDisputeSuccessMsg] = useState<string | null>(null);
  const [isSubmittingDispute, setIsSubmittingDispute] = useState(false);

  useEffect(() => {
    if (!isOpen) return;

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);

    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [isOpen, onClose]);

  useEffect(() => {
    if (!isOpen) return;
    let isCancelled = false;

    setLoadError(null);
    setActiveDisputeReviewId(null);
    setDisputeReason('');
    setDisputeError(null);
    setDisputeSuccessMsg(null);

    const load = async () => {
      if (!isOwn && !userId) return;
      setIsLoading(true);
      try {
        if (isOwn) {
          const res = await api.getMyReliability();
          if (!isCancelled) {
            if (res.success && res.data) {
              setMyData(res.data);
            } else {
              setLoadError(localizeApiError(res.message, lang, r.loadError));
            }
          }
        } else if (userId) {
          const res = await api.getUserReliability(userId);
          if (!isCancelled) {
            if (res.success && res.data) {
              setPublicData(res.data);
            } else {
              setLoadError(localizeApiError(res.message, lang, r.loadError));
            }
          }
        }
      } catch (err: any) {
        if (!isCancelled) {
          setLoadError(localizeApiError(err?.message, lang, r.loadError));
        }
      } finally {
        if (!isCancelled) setIsLoading(false);
      }
    };

    load();
    return () => {
      isCancelled = true;
    };
  }, [isOpen, isOwn, userId, lang, r.loadError]);

  if (!isOpen || typeof document === 'undefined') return null;

  const activeData = isOwn ? myData : publicData;
  const resolvedScore =
    activeData?.reliabilityScore ??
    (typeof initialScore === 'number' ? initialScore : 100);
  const resolvedRating =
    activeData?.rating ??
    (typeof initialRating === 'number'
      ? initialRating
      : Math.round((resolvedScore / 20) * 10) / 10);
  const resolvedNewbie = activeData?.isNewbie ?? Boolean(initialIsNewbie);
  const gamesAttended = activeData?.gamesAttended ?? 0;
  const gamesMissed = activeData?.gamesMissed ?? 0;
  const lateCancels = activeData?.lateCancels ?? 0;
  const cfg = myData?.config || DEFAULT_RELIABILITY_CONFIG;
  const logs: ReliabilityLogEntry[] = isOwn && myData?.logs ? myData.logs : [];

  const tone = getToneClasses(resolvedScore);
  const lateHours = Math.max(1, Math.round(cfg.LATE_CANCEL_THRESHOLD_MINUTES / 60));
  const banDaysText = (cfg.GROUND_NO_SHOW_BAN_DAYS || [1, 3, 7]).join('/');
  const cooldownDaysText =
    cfg.LOBBY_NO_SHOW_COOLDOWN_DAYS === cfg.LOW_SCORE_COOLDOWN_DAYS
      ? String(cfg.LOBBY_NO_SHOW_COOLDOWN_DAYS)
      : `${cfg.LOBBY_NO_SHOW_COOLDOWN_DAYS}–${cfg.LOW_SCORE_COOLDOWN_DAYS}`;

  const handleSubmitDispute = async (e: React.FormEvent, reviewId: string) => {
    e.preventDefault();
    const trimmed = disputeReason.trim();
    if (trimmed.length < 3) {
      setDisputeError(r.disputeMinLength);
      return;
    }

    setIsSubmittingDispute(true);
    setDisputeError(null);
    try {
      const res = await api.disputeAttendanceReview(reviewId, trimmed);
      if (!res.success) {
        setDisputeError(localizeApiError(res.message, lang, r.disputeError));
        return;
      }

      setMyData((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          logs: prev.logs.map((item) =>
            item.reviewId === reviewId
              ? {
                  ...item,
                  disputed: true,
                  disputeStatus: 'PENDING',
                  canDispute: false,
                }
              : item
          ),
        };
      });
      setActiveDisputeReviewId(null);
      setDisputeReason('');
      setDisputeSuccessMsg(r.disputeSubmittedToast);
    } catch (err: any) {
      setDisputeError(localizeApiError(err?.message, lang, r.disputeError));
    } finally {
      setIsSubmittingDispute(false);
    }
  };

  return createPortal(
    <div
      data-testid="reliability-info-modal"
      role="dialog"
      aria-modal="true"
      aria-label={isOwn ? r.modalTitleOwn : userName || r.modalTitleUser}
      className="fixed inset-0 z-[95] flex items-center justify-center p-3 sm:p-4 bg-black/50 backdrop-blur-[1px] animate-fade-in"
      onClick={(e) => {
        e.stopPropagation();
        onClose();
      }}
    >
      <div
        className="relative w-full max-w-[402px] max-h-[86dvh] bg-background rounded-[14px] border border-border shadow-xl overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="shrink-0 px-4 pt-4 pb-3 border-b border-border flex items-center justify-between gap-2 bg-background">
          <div className="flex items-center gap-2 min-w-0">
            <ShieldCheck className="w-5 h-5 text-primary shrink-0" />
            <h2 className="text-base font-bold text-foreground leading-6 truncate">
              {isOwn ? r.modalTitleOwn : userName || r.modalTitleUser}
            </h2>
          </div>
          <button
            type="button"
            data-testid="reliability-modal-close"
            onClick={onClose}
            aria-label={t.close}
            title={t.close}
            className="w-7 h-7 rounded-[8px] bg-secondary hover:bg-secondary/80 flex items-center justify-center text-muted-foreground hover:text-foreground transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto px-4 py-3 space-y-3 min-h-0">
          {loadError && (
            <Alert variant="destructive" role="alert" className="rounded-[10px]">
              <AlertCircle className="w-4 h-4" />
              <AlertDescription className="text-xs">{loadError}</AlertDescription>
            </Alert>
          )}

          {disputeSuccessMsg && (
            <Alert
              data-testid="reliability-dispute-success"
              className="bg-mint-surface border-primary/25 text-brand-dark rounded-[10px]"
            >
              <CheckCircle2 className="w-4 h-4 text-primary" />
              <AlertDescription className="text-xs font-medium">
                {disputeSuccessMsg}
              </AlertDescription>
            </Alert>
          )}

          {/* Hero Score Card */}
          <div
            className={`rounded-[12px] border p-4 flex items-center justify-between gap-3 ${tone.cardBg}`}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <Star className={`w-7 h-7 shrink-0 ${tone.star}`} />
              <div className="flex items-baseline gap-2 flex-wrap">
                <span
                  data-testid="reliability-modal-stars"
                  className={`text-2xl font-extrabold leading-none tabular-nums ${tone.text}`}
                >
                  {resolvedRating.toFixed(1)}
                </span>
                <span
                  data-testid="reliability-modal-percent"
                  className={`text-xs font-bold px-2 py-0.5 rounded-full tabular-nums ${tone.pill}`}
                >
                  {resolvedScore}%
                </span>
              </div>
            </div>

            {resolvedNewbie && (
              <span
                data-testid="reliability-modal-newbie"
                className="shrink-0 text-xs font-semibold px-2.5 py-1 rounded-full bg-background/80 border border-border text-foreground"
              >
                {r.newbieBadge}
              </span>
            )}
          </div>

          {/* 3 Compact Counters */}
          <div className="grid grid-cols-3 gap-2">
            <div className="bg-secondary rounded-[10px] p-2.5 text-center">
              <div className="text-lg font-extrabold text-foreground leading-tight tabular-nums">
                {gamesAttended}
              </div>
              <div className="text-[11px] text-muted-foreground leading-tight mt-0.5">
                {r.attendedStat}
              </div>
            </div>
            <div className="bg-secondary rounded-[10px] p-2.5 text-center">
              <div className="text-lg font-extrabold text-foreground leading-tight tabular-nums">
                {gamesMissed}
              </div>
              <div className="text-[11px] text-muted-foreground leading-tight mt-0.5">
                {r.missedStat}
              </div>
            </div>
            <div className="bg-secondary rounded-[10px] p-2.5 text-center">
              <div className="text-lg font-extrabold text-foreground leading-tight tabular-nums">
                {lateCancels}
              </div>
              <div className="text-[11px] text-muted-foreground leading-tight mt-0.5">
                {r.lateCancelsStat}
              </div>
            </div>
          </div>

          {/* What is this & rules */}
          <div className="bg-secondary rounded-[10px] p-3 space-y-2">
            <div className="text-xs font-bold text-foreground">{r.whatIsTitle}</div>
            <p className="text-xs text-muted-foreground leading-relaxed">{r.whatIsDesc}</p>

            <div className="pt-1 border-t border-border/70 space-y-1.5">
              <div className="text-xs font-bold text-foreground">{r.rulesTitle}</div>
              <ul className="space-y-1 text-xs text-foreground/90 leading-snug">
                <li className="flex items-start gap-1.5">
                  <span className="text-primary font-bold shrink-0">•</span>
                  <span>
                    {formatTemplate(r.ruleAttended, {
                      delta: cfg.LOBBY_ATTENDED_DELTA,
                      stars: formatDeltaStars(cfg.LOBBY_ATTENDED_DELTA),
                    })}
                  </span>
                </li>
                <li className="flex items-start gap-1.5">
                  <span className="text-warning-foreground font-bold shrink-0">•</span>
                  <span>
                    {formatTemplate(r.ruleLateCancel, {
                      delta: cfg.LATE_CANCEL_DELTA,
                      stars: `-${formatDeltaStars(cfg.LATE_CANCEL_DELTA)}`,
                      hours: lateHours,
                    })}
                  </span>
                </li>
                <li className="flex items-start gap-1.5">
                  <span className="text-destructive font-bold shrink-0">•</span>
                  <span>
                    {formatTemplate(r.ruleNoShow, {
                      delta: cfg.NO_SHOW_DELTA,
                      stars: `-${formatDeltaStars(cfg.NO_SHOW_DELTA)}`,
                      banDays: banDaysText,
                      cooldownDays: cooldownDaysText,
                    })}
                  </span>
                </li>
              </ul>
            </div>
          </div>

          {/* Loading indicator */}
          {isLoading && (
            <div className="flex items-center justify-center py-4 text-muted-foreground">
              <Loader2 className="w-5 h-5 animate-spin text-primary" />
            </div>
          )}

          {/* Own Rating Change History */}
          {isOwn && !isLoading && (
            <div className="space-y-2">
              <div className="text-xs font-bold text-foreground px-0.5">
                {r.historyTitle}
              </div>

              {logs.length === 0 ? (
                <div className="bg-secondary/60 border border-border rounded-[10px] p-4 text-center text-xs text-muted-foreground">
                  {r.historyEmpty}
                </div>
              ) : (
                <div className="space-y-2">
                  {logs.map((log) => {
                    const isPositive = log.delta >= 0;
                    const dateLabel = `${formatShortDate(log.created_at, lang)}, ${formatTimeHHMM(
                      log.created_at
                    )}`;
                    const localizedReason = localizeApiError(log.reason, lang, log.reason);
                    const isDisputeOpen =
                      Boolean(log.reviewId) && activeDisputeReviewId === log.reviewId;

                    return (
                      <div
                        key={log.id}
                        data-testid="reliability-history-item"
                        className="bg-background border border-border rounded-[10px] p-2.5 space-y-1.5"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="text-[11px] text-muted-foreground">{dateLabel}</div>
                            <div className="text-xs font-medium text-foreground break-words">
                              {localizedReason}
                            </div>
                          </div>
                          <span
                            className={`shrink-0 text-xs font-bold px-2 py-0.5 rounded-full tabular-nums ${
                              isPositive
                                ? 'bg-mint-surface text-brand-dark'
                                : 'bg-destructive-soft text-destructive'
                            }`}
                          >
                            {isPositive ? `+${log.delta}%` : `${log.delta}%`}
                          </span>
                        </div>

                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          {log.disputeStatus === 'PENDING' && (
                            <span
                              data-testid="dispute-status-pending"
                              className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-warning-surface text-warning-foreground"
                            >
                              <Clock className="w-3 h-3" />
                              {r.disputePending}
                            </span>
                          )}
                          {log.disputeStatus === 'APPROVED' && (
                            <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-mint-surface text-brand-dark">
                              <CheckCircle2 className="w-3 h-3" />
                              {r.disputeApproved}
                            </span>
                          )}
                          {log.disputeStatus === 'REJECTED' && (
                            <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-destructive-soft text-destructive">
                              <XCircle className="w-3 h-3" />
                              {r.disputeRejected}
                            </span>
                          )}

                          {log.canDispute && log.reviewId && !isDisputeOpen && (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              data-testid="reliability-dispute-btn"
                              onClick={() => {
                                setActiveDisputeReviewId(log.reviewId || null);
                                setDisputeReason('');
                                setDisputeError(null);
                              }}
                              className="h-7 px-2.5 rounded-[8px] text-xs font-medium border-border"
                            >
                              {r.disputeBtn}
                            </Button>
                          )}
                        </div>

                        {isDisputeOpen && log.reviewId && (
                          <form
                            onSubmit={(e) => handleSubmitDispute(e, log.reviewId!)}
                            className="pt-1.5 border-t border-border/70 space-y-2"
                          >
                            <Textarea
                              rows={2}
                              maxLength={500}
                              data-testid="reliability-dispute-input"
                              placeholder={r.disputePlaceholder}
                              value={disputeReason}
                              onChange={(e) => {
                                setDisputeReason(e.target.value);
                                if (disputeError) setDisputeError(null);
                              }}
                              className="min-h-[60px] rounded-[8px] text-xs bg-secondary border-border"
                            />
                            {disputeError && (
                              <p className="text-[11px] text-destructive font-medium">
                                {disputeError}
                              </p>
                            )}
                            <div className="flex items-center gap-2">
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                onClick={() => {
                                  setActiveDisputeReviewId(null);
                                  setDisputeError(null);
                                }}
                                className="h-7 px-2.5 rounded-[8px] text-xs"
                              >
                                {t.cancel}
                              </Button>
                              <Button
                                type="submit"
                                size="sm"
                                data-testid="reliability-dispute-submit"
                                disabled={isSubmittingDispute}
                                className="h-7 px-3 rounded-[8px] bg-primary hover:bg-primary/90 text-primary-foreground text-xs gap-1"
                              >
                                {isSubmittingDispute ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <Send className="w-3 h-3" />
                                )}
                                <span>{r.disputeSubmitBtn}</span>
                              </Button>
                            </div>
                          </form>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="shrink-0 bg-secondary border-t border-border p-3">
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            className="w-full h-9 rounded-[10px] bg-background hover:bg-secondary/80 border-border text-foreground text-sm font-medium shadow-none"
          >
            {t.close}
          </Button>
        </div>
      </div>
    </div>,
    document.body
  );
};
