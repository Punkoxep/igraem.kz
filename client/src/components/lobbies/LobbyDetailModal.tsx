/**
 * @file LobbyDetailModal.tsx
 * @description Карточка предложения поиграть строго 1:1 по Figma (#4036:7630):
 *   - Организатор + рейтинг, Вид спорта, Дата/Время, Место проведения, Комментарий, Максимум участников, Принятые участники
 *   - Сохранённая бизнес-логика: чат, одобрение/отклонение заявок, инвайт-ссылка, замок TTLock, верификация, отмена/выход/вступление
 */

import React, { useState, useEffect, useRef } from 'react';
import {
  X,
  Users,
  Copy,
  Check,
  CheckCircle2,
  KeyRound,
  Send,
  MessageSquare,
  AlertCircle,
  Loader2,
  Lock,
  Phone,
  Star,
} from 'lucide-react';
import { PickupLobby, LobbyParticipant, LobbyMessage } from '../../types';
import { Language } from '../../i18n/translations';
import { useLanguage } from '../../i18n/LanguageContext';
import { formatTemplate, localizeApiError } from '../../i18n/helpers';
import { formatFullDate, formatTimeHHMM } from '../../i18n/dateFormat';
import { api, UserProfile } from '../../services/api';
import { FEATURES } from '../../config/features';
import { sanitizeAndValidateInput } from '../../utils/sanitize';
import { resolveFullLocationAddress, isGenericAddress } from '../../utils/geo';
import { getSportConfig } from '../../config/sports';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Checkbox } from '@/components/ui/checkbox';

interface LobbyDetailModalProps {
  isOpen: boolean;
  onClose: () => void;
  lobbyId: string | null;
  currentUser: UserProfile | null;
  userCoords?: { lat: number; lng: number } | null;
  onLobbyUpdated?: (updatedLobby: PickupLobby) => void;
  currentLang?: Language;
}

function getInitials(name?: string | null, fallback = 'P'): string {
  if (!name) return fallback;
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return parts[0]?.slice(0, 2).toUpperCase() || fallback;
}

export const LobbyDetailModal: React.FC<LobbyDetailModalProps> = ({
  isOpen,
  onClose,
  lobbyId,
  currentUser,
  userCoords,
  onLobbyUpdated,
  currentLang,
}) => {
  const { lang, t } = useLanguage(currentLang);

  const [lobby, setLobby] = useState<PickupLobby | null>(null);
  const [messages, setMessages] = useState<LobbyMessage[]>([]);
  const [newMessage, setNewMessage] = useState('');
  const [activeTab, setActiveTab] = useState<'info' | 'chat'>('info');

  const [isLoading, setIsLoading] = useState(true);
  const [isSendingMessage, setIsSendingMessage] = useState(false);
  const [isUnlocking, setIsUnlocking] = useState(false);
  const [unlockMessage, setUnlockMessage] = useState<string | null>(null);
  const [successToast, setSuccessToast] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const [isVerifying, setIsVerifying] = useState(false);
  const [attendedIds, setAttendedIds] = useState<string[]>([]);
  const [isSubmittingVerify, setIsSubmittingVerify] = useState(false);

  const [resolvedAddress, setResolvedAddress] = useState<string | null>(null);
  const [selectedParticipant, setSelectedParticipant] = useState<LobbyParticipant | null>(null);

  const [currentTime, setCurrentTime] = useState<Date>(new Date());
  const chatBottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const timer = setInterval(() => setCurrentTime(new Date()), 10000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!lobby || lobby.ground) return;
    if (lobby.customLat && lobby.customLng && isGenericAddress(lobby.customAddress)) {
      let isMounted = true;
      resolveFullLocationAddress(lobby.customLat, lobby.customLng, lang)
        .then((formatted) => {
          if (isMounted && formatted && !isGenericAddress(formatted)) {
            setResolvedAddress(formatted);
            setLobby((prev) => (prev ? { ...prev, customAddress: formatted } : prev));
          }
        })
        .catch(() => {});
      return () => {
        isMounted = false;
      };
    }
  }, [lobby?.id, lobby?.ground, lobby?.customLat, lobby?.customLng, lobby?.customAddress]);

  const fetchLobby = async (silent = false) => {
    if (!lobbyId || lobbyId === 'undefined' || lobbyId === 'null') return;
    if (!silent) setIsLoading(true);
    try {
      const res = await api.getLobbyById(lobbyId);
      if (res.success && res.data) {
        setLobby(res.data);
        if (onLobbyUpdated) onLobbyUpdated(res.data);
      } else if (!silent) {
        setError(localizeApiError(res.message, lang, t.playMod.loadLobbyFailed));
      }
    } catch (err: any) {
      if (!silent) {
        setError(localizeApiError(err?.message, lang, t.playMod.loadLobbyNetworkError));
      } else {
        console.warn('[LobbyDetailModal] silent fetch error:', err);
      }
    } finally {
      if (!silent) setIsLoading(false);
    }
  };

  const fetchMessages = async () => {
    if (!lobbyId || lobbyId === 'undefined' || lobbyId === 'null') return;
    try {
      const res = await api.getLobbyMessages(lobbyId);
      if (res.success && res.data) {
        setMessages(res.data);
      }
    } catch (err) {
      console.warn('[LobbyDetailModal] Failed to fetch chat messages:', err);
    }
  };

  const isCreator = Boolean(currentUser && lobby && currentUser.id === lobby.creatorId);
  const currentParticipant = lobby?.participants?.find((p) => p.userId === currentUser?.id);
  const isApproved = isCreator || currentParticipant?.status === 'APPROVED';
  const isPending = currentParticipant?.status === 'PENDING';

  useEffect(() => {
    if (!isOpen || !lobbyId || lobbyId === 'undefined' || lobbyId === 'null') return;
    setLobby(null);
    setMessages([]);
    setActiveTab('info');
    setError(null);
    setUnlockMessage(null);
    setSuccessToast(null);
    fetchLobby();

    const interval = setInterval(() => {
      fetchLobby(true);
    }, 4000);

    return () => clearInterval(interval);
  }, [isOpen, lobbyId]);

  useEffect(() => {
    if (!isOpen || !lobbyId || lobbyId === 'undefined' || lobbyId === 'null' || !isApproved) {
      setMessages([]);
      return;
    }
    fetchMessages();

    const interval = setInterval(() => {
      fetchMessages();
    }, 4000);

    return () => clearInterval(interval);
  }, [isOpen, lobbyId, isApproved]);

  useEffect(() => {
    if (activeTab === 'chat' && chatBottomRef.current) {
      chatBottomRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  }, [activeTab, messages]);

  if (!isOpen || !lobbyId) return null;

  const approvedParticipants = lobby?.participants?.filter((p) => p.status === 'APPROVED') || [];
  const pendingParticipants = lobby?.participants?.filter((p) => p.status === 'PENDING') || [];

  const handleCopyLink = async () => {
    if (!lobby) return;
    const link = `${window.location.origin}/game/invite/${lobby.inviteCode}`;
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  const handleRequestJoin = async () => {
    if (!lobby) return;
    setError(null);
    try {
      const res = await api.requestJoinLobby(lobby.id);
      if (res.success) {
        setSuccessToast(t.playMod.joinRequestSentToast);
        setTimeout(() => setSuccessToast(null), 4000);
        await fetchLobby(true);
      } else {
        setError(localizeApiError(res.message, lang, t.playMod.joinRequestError));
      }
    } catch (err: any) {
      setError(localizeApiError(err?.message, lang, t.playMod.networkError));
    }
  };

  const handleLeaveLobby = async () => {
    if (!lobby || !confirm(t.playMod.confirmLeaveLobby)) return;
    setError(null);
    try {
      const res = await api.leaveLobby(lobby.id);
      if (res.success) {
        await fetchLobby(true);
      } else {
        setError(localizeApiError(res.message, lang, t.playMod.leaveLobbyFailed));
      }
    } catch (err: any) {
      setError(localizeApiError(err?.message, lang, t.playMod.networkError));
    }
  };

  const handleRespond = async (userId: string, action: 'APPROVE' | 'REJECT') => {
    if (!lobby) return;
    setError(null);
    setSuccessToast(null);

    setLobby((prev) => {
      if (!prev) return prev;
      const updatedParticipants = prev.participants.map((p) => {
        if (p.userId === userId || p.id === userId) {
          return {
            ...p,
            status: (action === 'APPROVE' ? 'APPROVED' : 'REJECTED') as any,
          };
        }
        return p;
      });
      const approvedCount = updatedParticipants.filter((p) => p.status === 'APPROVED').length;
      return {
        ...prev,
        participants: updatedParticipants,
        approvedCount,
        spotsLeft: Math.max(0, prev.targetPlayers - approvedCount),
        status: approvedCount >= prev.targetPlayers ? 'FULL' : prev.status,
      };
    });

    try {
      const res = await api.respondLobbyParticipant(lobby.id, userId, action);
      if (res.success) {
        setSuccessToast(
          action === 'APPROVE' ? t.playMod.playerApprovedToast : t.playMod.requestDeclinedToast
        );
        setTimeout(() => setSuccessToast(null), 4000);
        await fetchLobby(true);
      } else {
        setError(localizeApiError(res.message, lang, t.playMod.updateRequestError));
        await fetchLobby(true);
      }
    } catch (err: any) {
      setError(localizeApiError(err?.message, lang, t.playMod.networkError));
      await fetchLobby(true);
    }
  };

  const handleCancelLobby = async () => {
    if (!lobby || !confirm(t.playMod.confirmCancelLobby)) {
      return;
    }
    setError(null);
    try {
      const res = await api.cancelLobby(lobby.id);
      if (res.success) {
        setSuccessToast(t.playMod.lobbyCancelledToast);
        await fetchLobby(true);
      } else {
        setError(localizeApiError(res.message, lang, t.playMod.cancelLobbyFailed));
      }
    } catch (err: any) {
      setError(localizeApiError(err?.message, lang, t.playMod.networkError));
    }
  };

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!lobby || !newMessage.trim() || isSendingMessage) return;

    const text = newMessage.trim();
    const textVal = sanitizeAndValidateInput(text, {
      fieldName: t.playMod.messageField,
      required: true,
      minLength: 1,
      maxLength: 500,
    });
    if (!textVal.isValid) {
      setError(textVal.error || t.playMod.invalidMessageError);
      return;
    }

    setNewMessage('');
    setIsSendingMessage(true);
    try {
      const res = await api.sendLobbyMessage(lobby.id, textVal.sanitized);
      if (res.success && res.data) {
        setMessages((prev) => [...prev, res.data!]);
      }
    } catch (err) {
      console.error('[LobbyDetailModal] Send message error:', err);
    } finally {
      setIsSendingMessage(false);
    }
  };

  const handleUnlockDoor = async () => {
    if (!lobby) return;
    const now = new Date();
    const unlockWindowStart = new Date(new Date(lobby.startTime).getTime() - 30 * 60 * 1000);
    const unlockWindowEnd = new Date(lobby.endTime);
    if (now < unlockWindowStart || now > unlockWindowEnd) {
      setError(t.playMod.unlockWindowError);
      return;
    }

    setIsUnlocking(true);
    setUnlockMessage(null);
    setError(null);
    try {
      const res = await api.unlockLobbyLock({
        lobbyId: lobby.id,
        groundId: lobby.groundId || undefined,
        latitude: userCoords?.lat,
        longitude: userCoords?.lng,
      });
      if (res.success) {
        setUnlockMessage(
          res.message
            ? localizeApiError(res.message, lang, t.playMod.lockUnlockedToast)
            : t.playMod.lockUnlockedToast
        );
      } else {
        setError(localizeApiError(res.message, lang, t.playMod.unlockError));
      }
    } catch (err: any) {
      setError(localizeApiError(err?.message, lang, t.playMod.unlockFailed));
    } finally {
      setIsUnlocking(false);
    }
  };

  const handleStartVerify = () => {
    if (!lobby) return;
    setAttendedIds(approvedParticipants.map((p) => p.userId));
    setIsVerifying(true);
  };

  const toggleAttended = (userId: string) => {
    setAttendedIds((prev) =>
      prev.includes(userId) ? prev.filter((id) => id !== userId) : [...prev, userId]
    );
  };

  const handleCompleteVerify = async () => {
    if (!lobby) return;
    setIsSubmittingVerify(true);
    try {
      const res = await api.verifyLobbyGame(lobby.id, attendedIds);
      if (res.success) {
        setIsVerifying(false);
        await fetchLobby(true);
      } else {
        setError(localizeApiError(res.message, lang, t.playMod.verifyError));
      }
    } catch (err: any) {
      setError(localizeApiError(err?.message, lang, t.playMod.networkError));
    } finally {
      setIsSubmittingVerify(false);
    }
  };

  if (isLoading) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-[1px]">
        <div className="relative w-[95vw] max-w-[402px] bg-background rounded-[14px] border border-border p-8 flex flex-col items-center gap-3 shadow-xl">
          <Loader2 className="w-7 h-7 animate-spin text-primary" />
          <p className="text-sm font-medium text-muted-foreground">{t.playMod.loadingOffer}</p>
        </div>
      </div>
    );
  }

  if (!lobby) return null;

  const startDate = new Date(lobby.startTime);
  const formattedDate = formatFullDate(lobby.startTime, lang);
  const formattedTime = `${formatTimeHHMM(lobby.startTime)} – ${formatTimeHHMM(lobby.endTime)}`;

  const sportConfig = getSportConfig(lobby.sportType, lobby.customSportName, lang);
  const locationDisplay = lobby.ground
    ? `${lobby.ground.name}, ${lobby.ground.address}`
    : resolvedAddress ||
      (!isGenericAddress(lobby.customAddress) ? lobby.customAddress : null) ||
      t.playMod.pointOnMap;

  const unlockWindowStart = new Date(new Date(lobby.startTime).getTime() - 30 * 60 * 1000);
  const unlockWindowEnd = new Date(lobby.endTime);
  const isWithinUnlockWindow = currentTime >= unlockWindowStart && currentTime <= unlockWindowEnd;
  const canVerify = currentTime.getTime() >= startDate.getTime() - 30 * 60 * 1000;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-black/50 backdrop-blur-[1px] animate-fade-in">
      <div className="relative w-[95vw] max-w-[402px] max-h-[86dvh] bg-background rounded-[14px] border border-border shadow-xl overflow-hidden my-auto flex flex-col">
        {/* Header (#4036:7632) */}
        <div className="shrink-0 px-4 pt-4 pb-3 border-b border-border flex items-center justify-between gap-2 bg-background">
          <div className="flex items-center gap-2 min-w-0">
            <h2 className="text-base font-bold text-foreground leading-6 truncate">
              {t.play.offerTitle}
            </h2>
            {isApproved && (
              <Button
                type="button"
                variant={activeTab === 'chat' ? 'default' : 'secondary'}
                size="sm"
                data-testid="lobby-chat-toggle"
                onClick={() => setActiveTab((prev) => (prev === 'info' ? 'chat' : 'info'))}
                className="h-7 px-2.5 rounded-full text-xs gap-1 shadow-none"
              >
                <MessageSquare className="w-3.5 h-3.5" />
                <span>
                  {activeTab === 'chat'
                    ? t.playMod.detailsTab
                    : `${t.playMod.chatTab}${messages.length > 0 ? ` (${messages.length})` : ''}`}
                </span>
              </Button>
            )}
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label={t.close}
            title={t.close}
            className="w-7 h-7 rounded-[8px] bg-secondary hover:bg-secondary/80 flex items-center justify-center text-muted-foreground hover:text-foreground transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Content (#4036:7633) */}
        <div className="flex-1 overflow-y-auto px-4 py-3 space-y-3 min-h-0">
          {error && (
            <Alert variant="destructive" role="alert" className="rounded-[10px]">
              <AlertCircle className="w-4 h-4" />
              <AlertDescription className="text-xs">{error}</AlertDescription>
            </Alert>
          )}

          {unlockMessage && (
            <Alert className="bg-mint-surface border-primary/25 text-brand-dark rounded-[10px]">
              <CheckCircle2 className="w-4 h-4 text-primary" />
              <AlertDescription className="text-xs">{unlockMessage}</AlertDescription>
            </Alert>
          )}

          {successToast && (
            <Alert className="bg-mint-surface border-primary/25 text-brand-dark rounded-[10px]">
              <CheckCircle2 className="w-4 h-4 text-primary" />
              <AlertDescription className="text-xs">{successToast}</AlertDescription>
            </Alert>
          )}

          {activeTab === 'info' ? (
            <>
              {/* Organizer Banner (#4036:8253) */}
              <div
                data-testid="lobby-organizer-banner"
                className="bg-secondary rounded-[10px] px-3 py-2 flex items-center gap-3"
              >
                <Avatar className="w-12 h-12 rounded-full shrink-0 bg-mint-surface">
                  {lobby.creator?.avatar_url && (
                    <AvatarImage
                      src={lobby.creator.avatar_url}
                      alt={lobby.creator?.full_name || t.playMod.organizerFallback}
                      className="object-cover"
                    />
                  )}
                  <AvatarFallback className="bg-mint-surface text-brand-dark font-bold text-base">
                    {getInitials(lobby.creator?.full_name, t.playMod.playerInitialFallback)}
                  </AvatarFallback>
                </Avatar>
                <div className="min-w-0 flex-1 flex flex-col justify-center">
                  <div
                    data-testid="lobby-organizer-name"
                    className="text-base font-semibold text-foreground leading-6 truncate"
                  >
                    {lobby.creator?.full_name || t.playMod.organizerFallback}
                  </div>
                  {FEATURES.RATINGS_ENABLED && (
                    <div className="flex items-center gap-1 text-xs text-muted-foreground">
                      <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400 shrink-0" />
                      <span>5.0</span>
                    </div>
                  )}
                </div>
              </div>

              {/* Вид спорта (#4036:8161) — keep <span> with sport label for B11 */}
              <div className="bg-secondary rounded-[10px] px-3 py-2 space-y-0.5">
                <div className="text-sm font-medium text-foreground">{t.play.sportLabel}</div>
                <div className="text-base font-semibold text-foreground leading-6">
                  <span>{sportConfig.icon} {sportConfig.label}</span>
                </div>
              </div>

              {/* Дата / Время (#4036:7642) */}
              <div className="bg-secondary rounded-[10px] px-3 py-2 space-y-0.5">
                <div className="text-sm font-medium text-foreground">{t.play.dateTimeLabel}</div>
                <div className="text-base font-semibold text-foreground leading-6">
                  {formattedDate}, {formattedTime}
                </div>
              </div>

              {/* Место проведения (#4036:8203) */}
              <div className="bg-secondary rounded-[10px] px-3 py-2 space-y-0.5">
                <div className="text-sm font-medium text-foreground">{t.play.placeLabel}</div>
                <div className="text-base font-semibold text-foreground leading-6 break-words">
                  {locationDisplay}
                </div>
              </div>

              {/* Комментарий (#4036:8219) */}
              {(lobby.description || lobby.title) && (
                <div className="bg-secondary rounded-[10px] px-3 py-2 space-y-0.5">
                  <div className="text-sm font-medium text-foreground">{t.play.commentLabel}</div>
                  <div className="text-base font-semibold text-foreground leading-6 break-words">
                    {lobby.description || lobby.title}
                  </div>
                </div>
              )}

              {/* Максимум участников (#4036:8211) */}
              <div className="bg-secondary rounded-[10px] px-3 py-2 space-y-0.5">
                <div className="text-sm font-medium text-foreground">{t.play.maxPlayersLabel}</div>
                <div className="text-base font-semibold text-foreground leading-6">
                  {approvedParticipants.length} {t.play.of} {lobby.targetPlayers}
                </div>
              </div>

              {/* TTLock Door Access for Approved Participants on Courts */}
              {isApproved && lobby.ground && lobby.status !== 'CANCELLED' && (
                <div className="p-3 bg-mint-surface border border-primary/25 rounded-[10px] flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <div className="w-8 h-8 rounded-[8px] bg-primary text-primary-foreground flex items-center justify-center shrink-0">
                      <KeyRound className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-foreground leading-tight">
                        {t.playMod.smartLockTitle}
                      </div>
                      <div className="text-[11px] text-brand-dark leading-tight truncate">
                        {isWithinUnlockWindow ? t.playMod.lockAccessOpen : t.playMod.lockAccessWait}
                      </div>
                    </div>
                  </div>
                  {isWithinUnlockWindow ? (
                    <Button
                      type="button"
                      size="sm"
                      onClick={handleUnlockDoor}
                      disabled={isUnlocking}
                      className="h-8 px-3 rounded-[8px] bg-primary hover:bg-primary/90 text-primary-foreground text-xs gap-1 shrink-0"
                    >
                      {isUnlocking ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <KeyRound className="w-3.5 h-3.5" />
                      )}
                      <span>{t.unlock}</span>
                    </Button>
                  ) : (
                    <Button type="button" size="sm" variant="secondary" disabled className="h-8 px-2.5 rounded-[8px] text-xs gap-1 shrink-0">
                      <Lock className="w-3 h-3" />
                      <span>{t.playMod.in30Min}</span>
                    </Button>
                  )}
                </div>
              )}

              {/* Creator Direct Invite Link */}
              {isCreator && (
                <div className="bg-secondary rounded-[10px] px-3 py-2.5 flex items-center justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-medium text-muted-foreground">
                      {t.playMod.inviteLinkLabel}
                    </div>
                    <div className="text-xs font-mono text-foreground truncate">
                      {window.location.origin}/game/invite/{lobby.inviteCode}
                    </div>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleCopyLink}
                    className="h-8 px-2.5 rounded-[8px] text-xs gap-1 shrink-0"
                  >
                    {copied ? <Check className="w-3.5 h-3.5 text-primary" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copied ? t.playMod.copied : t.playMod.copy}</span>
                  </Button>
                </div>
              )}

              {/* Pending Join Requests (Creator) */}
              {isCreator && pendingParticipants.length > 0 && (
                <div className="bg-warning-surface border border-warning-foreground/20 rounded-[10px] p-3 space-y-2">
                  <div className="text-xs font-semibold text-warning-foreground">
                    {formatTemplate(t.playMod.pendingRequestsCount, {
                      count: pendingParticipants.length,
                    })}
                  </div>
                  <div className="space-y-1.5">
                    {pendingParticipants.map((p) => (
                      <div
                        key={p.id}
                        className="p-2 bg-background border border-border rounded-[8px] flex items-center justify-between gap-2"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <Avatar className="w-7 h-7 rounded-full shrink-0 bg-mint-surface">
                            {p.user?.avatar_url && (
                              <AvatarImage
                                src={p.user.avatar_url}
                                alt={p.user?.full_name || t.app.userFallback}
                                className="object-cover"
                              />
                            )}
                            <AvatarFallback className="bg-secondary text-foreground text-xs font-semibold">
                              {getInitials(p.user?.full_name, t.playMod.playerInitialFallback)}
                            </AvatarFallback>
                          </Avatar>
                          <span className="text-xs font-medium text-foreground truncate">
                            {p.user?.full_name || t.app.userFallback}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <Button
                            type="button"
                            size="sm"
                            onClick={() => handleRespond(p.userId, 'APPROVE')}
                            className="h-7 px-2.5 rounded-[6px] bg-primary hover:bg-primary/90 text-primary-foreground text-xs"
                          >
                            {t.playMod.acceptBtn}
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            aria-label={t.decline}
                            onClick={() => handleRespond(p.userId, 'REJECT')}
                            className="h-7 w-7 p-0 rounded-[6px] bg-destructive-soft text-destructive hover:bg-destructive/15"
                          >
                            <X className="w-3.5 h-3.5" />
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Принятые участники (#4079:3473) */}
              <div className="bg-secondary rounded-[10px] px-3 py-2 space-y-1">
                <div className="text-sm font-medium text-foreground">
                  {t.play.acceptedParticipants}
                </div>
                <div className="divide-y divide-border/60">
                  {approvedParticipants.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      data-testid="lobby-accepted-participant"
                      onClick={() => setSelectedParticipant(p)}
                      className="w-full py-2 flex items-center gap-3 text-left hover:opacity-80 transition-opacity cursor-pointer"
                    >
                      <Avatar className="w-10 h-10 rounded-full shrink-0 bg-mint-surface">
                        {p.user?.avatar_url && (
                          <AvatarImage
                            src={p.user.avatar_url}
                            alt={p.user?.full_name || t.playMod.participantFallback}
                            className="object-cover"
                          />
                        )}
                        <AvatarFallback className="bg-mint-surface text-brand-dark text-sm font-semibold">
                          {getInitials(p.user?.full_name, t.playMod.playerInitialFallback)}
                        </AvatarFallback>
                      </Avatar>
                      <div className="min-w-0 flex-1 flex flex-col justify-center">
                        <div
                          data-testid="lobby-participant-name"
                          className="text-base font-semibold text-foreground leading-5 truncate"
                        >
                          {p.user?.full_name || t.playMod.participantFallback}
                        </div>
                        {FEATURES.RATINGS_ENABLED && (
                          <div className="flex items-center gap-1 text-xs text-muted-foreground">
                            <Star className="w-3 h-3 fill-amber-400 text-amber-400 shrink-0" />
                            <span>5.0</span>
                          </div>
                        )}
                      </div>
                    </button>
                  ))}
                </div>
              </div>

              {/* Post-game verification panel */}
              {isVerifying && (
                <div className="bg-secondary border border-border rounded-[10px] p-3 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-semibold text-foreground">
                      {t.playMod.markAttendedPlayers}
                    </h4>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setIsVerifying(false)}
                      className="h-6 px-2 text-xs"
                    >
                      {t.cancel}
                    </Button>
                  </div>
                  <div className="space-y-1.5 max-h-40 overflow-y-auto">
                    {approvedParticipants.map((p) => {
                      const isChecked = attendedIds.includes(p.userId);
                      return (
                        <label
                          key={p.userId}
                          onClick={() => toggleAttended(p.userId)}
                          className="flex items-center justify-between p-2 rounded-[8px] bg-background border border-border text-xs cursor-pointer"
                        >
                          <span className="font-medium text-foreground">
                            {p.user?.full_name || t.playMod.playerFallback}
                          </span>
                          <Checkbox checked={isChecked} onCheckedChange={() => {}} />
                        </label>
                      );
                    })}
                  </div>
                  <Button
                    type="button"
                    onClick={handleCompleteVerify}
                    disabled={isSubmittingVerify}
                    className="w-full h-8 rounded-[8px] bg-primary text-primary-foreground text-xs"
                  >
                    {isSubmittingVerify && <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" />}
                    {t.playMod.saveResultsBtn}
                  </Button>
                </div>
              )}
            </>
          ) : (
            /* Chat Tab */
            <div className="flex flex-col h-[360px]">
              {!isApproved ? (
                <div className="flex-1 flex flex-col items-center justify-center text-center p-6 text-muted-foreground text-xs gap-2">
                  <Users className="w-8 h-8 opacity-40" />
                  <p>{t.playMod.chatApprovedOnly}</p>
                </div>
              ) : (
                <>
                  <div className="flex-1 overflow-y-auto space-y-2.5 pr-1">
                    {messages.length === 0 ? (
                      <div className="text-center py-8 text-muted-foreground text-xs">
                        {t.playMod.chatEmpty}
                      </div>
                    ) : (
                      messages.map((m) => {
                        const isMy = m.userId === currentUser?.id;
                        return (
                          <div
                            key={m.id}
                            className={`flex flex-col ${isMy ? 'items-end' : 'items-start'}`}
                          >
                            <span className="text-[10px] text-muted-foreground mb-0.5 px-1">
                              {m.user?.full_name || t.playMod.playerFallback} •{' '}
                              {formatTimeHHMM(m.createdAt)}
                            </span>
                            <div
                              className={`max-w-[80%] rounded-[12px] px-3 py-2 text-xs leading-relaxed ${
                                isMy
                                  ? 'bg-primary text-primary-foreground'
                                  : 'bg-secondary text-foreground'
                              }`}
                            >
                              {m.text}
                            </div>
                          </div>
                        );
                      })
                    )}
                    <div ref={chatBottomRef} />
                  </div>

                  <form onSubmit={handleSendMessage} className="pt-3 border-t border-border flex gap-2">
                    <Input
                      type="text"
                      placeholder={t.playMod.writeMessagePlaceholder}
                      value={newMessage}
                      onChange={(e) => setNewMessage(e.target.value)}
                      className="flex-1 h-9 rounded-[10px] text-xs"
                    />
                    <Button
                      type="submit"
                      size="icon"
                      aria-label={t.send}
                      disabled={!newMessage.trim() || isSendingMessage}
                      className="h-9 w-9 rounded-[10px] bg-primary hover:bg-primary/90 text-primary-foreground shrink-0"
                    >
                      <Send className="w-4 h-4" />
                    </Button>
                  </form>
                </>
              )}
            </div>
          )}
        </div>

        {/* Footer (#4036:7661: Закрыть | Присоединиться) */}
        <div className="shrink-0 bg-secondary border-t border-border p-4 flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            className="flex-1 h-9 rounded-[10px] bg-background hover:bg-secondary/80 border-border text-foreground text-sm font-medium shadow-none"
          >
            {t.close}
          </Button>

          {isCreator ? (
            <>
              {lobby.status !== 'COMPLETED' && lobby.status !== 'CANCELLED' && !isVerifying && canVerify && (
                <Button
                  type="button"
                  onClick={handleStartVerify}
                  className="flex-1 h-9 rounded-[10px] bg-primary hover:bg-primary/90 text-primary-foreground text-sm font-medium shadow-none"
                >
                  {t.playMod.confirmBtn}
                </Button>
              )}
              {lobby.status !== 'CANCELLED' && (
                <Button
                  type="button"
                  onClick={handleCancelLobby}
                  className="flex-1 h-9 rounded-[10px] bg-destructive-soft hover:bg-destructive/15 text-destructive text-sm font-medium shadow-none border-0"
                >
                  {t.playMod.cancelLobbyBtn}
                </Button>
              )}
            </>
          ) : !currentParticipant ? (
            <Button
              type="button"
              data-testid="lobby-join-btn"
              onClick={handleRequestJoin}
              disabled={lobby.status === 'FULL' || lobby.status === 'CANCELLED'}
              className="flex-1 h-9 rounded-[10px] bg-primary hover:bg-primary/90 text-primary-foreground text-sm font-medium shadow-none"
            >
              {t.play.joinOffer}
            </Button>
          ) : isPending ? (
            <Button
              type="button"
              onClick={handleLeaveLobby}
              className="flex-1 h-9 rounded-[10px] bg-destructive-soft hover:bg-destructive/15 text-destructive text-sm font-medium shadow-none border-0"
            >
              {t.playMod.withdrawBtn}
            </Button>
          ) : isApproved ? (
            <Button
              type="button"
              onClick={handleLeaveLobby}
              className="flex-1 h-9 rounded-[10px] bg-destructive-soft hover:bg-destructive/15 text-destructive text-sm font-medium shadow-none border-0"
            >
              {t.playMod.leaveBtn}
            </Button>
          ) : (
            <span className="flex-1 text-center text-xs text-destructive font-medium">
              {t.playMod.requestDeclinedStatus}
            </span>
          )}
        </div>
      </div>

      {/* Selected Participant Detail Mini-Dialog */}
      {selectedParticipant && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/50 backdrop-blur-[1px] animate-fade-in">
          <div className="relative w-full max-w-[340px] bg-background rounded-[14px] border border-border shadow-xl p-5 text-center space-y-3">
            <button
              type="button"
              aria-label={t.close}
              onClick={() => setSelectedParticipant(null)}
              className="absolute top-3.5 right-3.5 w-7 h-7 rounded-[8px] bg-secondary hover:bg-secondary/80 text-muted-foreground flex items-center justify-center cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>

            <Avatar className="w-14 h-14 mx-auto rounded-full bg-mint-surface">
              {selectedParticipant.user?.avatar_url && (
                <AvatarImage
                  src={selectedParticipant.user.avatar_url}
                  alt={selectedParticipant.user?.full_name || t.playMod.participantFallback}
                  className="object-cover"
                />
              )}
              <AvatarFallback className="bg-mint-surface text-brand-dark text-lg font-bold">
                {getInitials(selectedParticipant.user?.full_name, t.playMod.playerInitialFallback)}
              </AvatarFallback>
            </Avatar>

            <h4 className="text-base font-bold text-foreground">
              {selectedParticipant.user?.full_name || t.playMod.participantFallback}
            </h4>

            {(isCreator || selectedParticipant.userId === currentUser?.id) &&
              selectedParticipant.user?.phone_number && (
                <a
                  href={`tel:${selectedParticipant.user.phone_number}`}
                  className="inline-flex items-center gap-1.5 text-sm font-medium text-primary hover:underline"
                >
                  <Phone className="w-4 h-4" />
                  <span>{selectedParticipant.user.phone_number}</span>
                </a>
              )}

            <Button
              type="button"
              variant="outline"
              onClick={() => setSelectedParticipant(null)}
              className="w-full h-9 rounded-[10px] text-sm font-medium"
            >
              {t.close}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
};
