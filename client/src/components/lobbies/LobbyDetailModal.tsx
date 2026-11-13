/**
 * @file LobbyDetailModal.tsx
 * @description Модальное окно просмотра деталей сбора игроков, модерации участников, чата и управления доступом к замку.
 */

import React, { useState, useEffect, useRef } from 'react';
import {
  X,
  Users,
  MapPin,
  Calendar,
  Clock,
  Award,
  Share2,
  Copy,
  Check,
  CheckCircle2,
  XCircle,
  KeyRound,
  Trash2,
  Send,
  MessageSquare,
  AlertCircle,
  Loader2,
  UserCheck,
  LogOut,
  Lock,
  Info,
  Phone,
} from 'lucide-react';
import { PickupLobby, LobbyParticipant, LobbyMessage } from '../../types';
import { api, UserProfile } from '../../services/api';
import { sanitizeAndValidateInput } from '../../utils/sanitize';
import { resolveFullLocationAddress, formatGeocodedAddress, isGenericAddress } from '../../utils/geo';
import { getSportConfig, getSportIcon, getSportLabel } from '../../config/sports';

interface LobbyDetailModalProps {
  isOpen: boolean;
  onClose: () => void;
  lobbyId: string | null;
  currentUser: UserProfile | null;
  userCoords?: { lat: number; lng: number } | null;
  onLobbyUpdated?: (updatedLobby: PickupLobby) => void;
}

function formatParticipantName(fullName?: string | null): { main: string; patronymic: string | null } {
  if (!fullName) return { main: 'Игрок', patronymic: null };
  const parts = fullName.trim().split(/\s+/);
  if (parts.length >= 3) {
    const main = `${parts[0]} ${parts[1]}`;
    const patronymic = parts.slice(2).join(' ');
    return { main, patronymic };
  }
  return { main: fullName, patronymic: null };
}

export const LobbyDetailModal: React.FC<LobbyDetailModalProps> = ({
  isOpen,
  onClose,
  lobbyId,
  currentUser,
  userCoords,
  onLobbyUpdated,
}) => {
  if (!isOpen || !lobbyId) return null;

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

  // Verification modal state for creator
  const [isVerifying, setIsVerifying] = useState(false);
  const [attendedIds, setAttendedIds] = useState<string[]>([]);
  const [isSubmittingVerify, setIsSubmittingVerify] = useState(false);

  // Tooltip state for "Подтвердить игру" button
  const [showVerifyTooltip, setShowVerifyTooltip] = useState(false);
  const tooltipTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  // Resolved address for custom points
  const [resolvedAddress, setResolvedAddress] = useState<string | null>(null);

  // Selected participant for detail popup
  const [selectedParticipant, setSelectedParticipant] = useState<LobbyParticipant | null>(null);

  useEffect(() => {
    return () => {
      if (tooltipTimeoutRef.current) {
        clearTimeout(tooltipTimeoutRef.current);
      }
    };
  }, []);

  const [currentTime, setCurrentTime] = useState<Date>(new Date());
  useEffect(() => {
    const timer = setInterval(() => setCurrentTime(new Date()), 10000);
    return () => clearInterval(timer);
  }, []);

  // Auto-reverse-geocoding fallback for custom coordinates without structured address
  useEffect(() => {
    if (!lobby) return;
    if (lobby.ground) return;

    if (lobby.customLat && lobby.customLng && isGenericAddress(lobby.customAddress)) {
      let isMounted = true;
      resolveFullLocationAddress(lobby.customLat, lobby.customLng)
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

  const chatBottomRef = useRef<HTMLDivElement>(null);

  // Fetch lobby details
  const fetchLobby = async (silent = false) => {
    if (!lobbyId || lobbyId === 'undefined' || lobbyId === 'null') return;
    if (!silent) setIsLoading(true);
    try {
      const res = await api.getLobbyById(lobbyId);
      if (res.success && res.data) {
        setLobby(res.data);
        if (onLobbyUpdated) onLobbyUpdated(res.data);
      } else if (!silent) {
        setError(res.message || 'Не удалось загрузить данные сбора');
      }
    } catch (err: any) {
      if (!silent) {
        setError(err.message || 'Ошибка сети при загрузке сбора');
      } else {
        console.warn('[LobbyDetailModal] silent fetch error:', err);
      }
    } finally {
      if (!silent) setIsLoading(false);
    }
  };

  // Fetch chat messages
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

  useEffect(() => {
    if (!lobbyId || lobbyId === 'undefined' || lobbyId === 'null') return;
    fetchLobby();
    fetchMessages();

    // Auto-polling chat and participants every 4 seconds
    const interval = setInterval(() => {
      fetchLobby(true);
      fetchMessages();
    }, 4000);

    return () => clearInterval(interval);
  }, [lobbyId]);

  useEffect(() => {
    if (activeTab === 'chat' && chatBottomRef.current) {
      chatBottomRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  }, [activeTab, messages]);

  const isCreator = Boolean(currentUser && lobby && currentUser.id === lobby.creatorId);
  const currentParticipant = lobby?.participants?.find((p) => p.userId === currentUser?.id);
  const isApproved = isCreator || currentParticipant?.status === 'APPROVED';
  const isPending = currentParticipant?.status === 'PENDING';
  const isRejected = currentParticipant?.status === 'REJECTED';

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
        await fetchLobby(true);
      } else {
        setError(res.message || 'Ошибка подачи заявки');
      }
    } catch (err: any) {
      setError(err.message || 'Ошибка сети');
    }
  };

  const handleLeaveLobby = async () => {
    if (!lobby || !confirm('Вы уверены, что хотите выйти из этого сбора?')) return;
    setError(null);
    try {
      const res = await api.leaveLobby(lobby.id);
      if (res.success) {
        await fetchLobby(true);
      } else {
        setError(res.message || 'Не удалось покинуть сбор');
      }
    } catch (err: any) {
      setError(err.message || 'Ошибка сети');
    }
  };

  const handleRespond = async (userId: string, action: 'APPROVE' | 'REJECT') => {
    if (!lobby) return;
    setError(null);
    setSuccessToast(null);

    // Optimistically update local state immediately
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
        setSuccessToast(action === 'APPROVE' ? 'Игрок успешно принят в команду! ⚽' : 'Заявка отклонена');
        setTimeout(() => setSuccessToast(null), 4000);
        await fetchLobby(true);
      } else {
        setError(res.message || 'Ошибка обновления заявки');
        await fetchLobby(true);
      }
    } catch (err: any) {
      setError(err.message || 'Ошибка сети');
      await fetchLobby(true);
    }
  };

  const handleCancelLobby = async () => {
    if (!lobby || !confirm('Вы действительно хотите отменить этот сбор игроков? Бронь слота будет аннулирована.')) return;
    setError(null);
    try {
      const res = await api.cancelLobby(lobby.id);
      if (res.success) {
        setSuccessToast('Сбор игроков отменен');
        await fetchLobby(true);
      } else {
        setError(res.message || 'Не удалось отменить сбор');
      }
    } catch (err: any) {
      setError(err.message || 'Ошибка сети');
    }
  };

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!lobby || !newMessage.trim() || isSendingMessage) return;

    const text = newMessage.trim();
    const textVal = sanitizeAndValidateInput(text, {
      fieldName: 'Сообщение',
      required: true,
      minLength: 1,
      maxLength: 500,
    });
    if (!textVal.isValid) {
      setError(textVal.error || 'Сообщение содержит недопустимые символы');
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

    // Проверка интервала за 30 минут до начала и до окончания игры
    const now = new Date();
    const unlockWindowStart = new Date(new Date(lobby.startTime).getTime() - 30 * 60 * 1000);
    const unlockWindowEnd = new Date(lobby.endTime);
    if (now < unlockWindowStart || now > unlockWindowEnd) {
      setError('Замок можно открыть только за 30 минут до начала и до окончания игры');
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
        setUnlockMessage(res.message || 'Замок корта успешно открыт!');
      } else {
        setError(res.message || 'Ошибка открытия замка');
      }
    } catch (err: any) {
      setError(err.message || 'Не удалось открыть замок');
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
        alert(res.message || 'Ошибка подтверждения игры');
      }
    } catch (err: any) {
      alert(err.message || 'Ошибка сети');
    } finally {
      setIsSubmittingVerify(false);
    }
  };

  if (isLoading) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
        <div className="bg-white rounded-3xl p-8 flex flex-col items-center">
          <Loader2 className="w-8 h-8 animate-spin text-[#00B050] mb-3" />
          <p className="text-sm font-semibold text-slate-700">Загрузка информации о сборе...</p>
        </div>
      </div>
    );
  }

  if (!lobby) return null;

  const spotsLeft = Math.max(0, lobby.targetPlayers - approvedParticipants.length);
  const startDate = new Date(lobby.startTime);
  const endDate = new Date(lobby.endTime);
  const formattedDate = startDate.toLocaleDateString('ru-RU', {
    day: 'numeric',
    month: 'short',
    weekday: 'short',
  });
  const formattedTime = `${startDate.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })} – ${endDate.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}`;

  const sportConfig = getSportConfig(lobby.sportType, lobby.customSportName);
  const sportEmoji = sportConfig.icon;
  const sportLabel = sportConfig.label;

  const unlockWindowStart = new Date(new Date(lobby.startTime).getTime() - 30 * 60 * 1000);
  const unlockWindowEnd = new Date(lobby.endTime);
  const isWithinUnlockWindow = currentTime >= unlockWindowStart && currentTime <= unlockWindowEnd;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-black/60 backdrop-blur-xs animate-fade-in">
      <div className="relative w-[95vw] max-w-lg max-h-[85dvh] bg-white rounded-2xl shadow-2xl border border-slate-100 overflow-hidden my-auto flex flex-col">
        {/* Fixed Header Banner */}
        <div className="shrink-0 p-3.5 sm:p-4 border-b border-slate-100 bg-gradient-to-r from-emerald-50/70 via-slate-50 to-white flex items-start justify-between">
          <div className="flex items-start gap-2.5">
            <div className="w-10 h-10 rounded-xl bg-white border border-slate-200 shadow-xs flex items-center justify-center text-xl shrink-0">
              {sportEmoji}
            </div>
            <div>
              <div className="flex items-center gap-1.5 flex-wrap mb-1">
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200/80 inline-flex items-center gap-1">
                  <span>{sportEmoji}</span>
                  <span>{sportLabel}</span>
                </span>
                <span
                  className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                    lobby.status === 'OPEN'
                      ? 'bg-emerald-100 text-emerald-800'
                      : lobby.status === 'FULL'
                      ? 'bg-blue-100 text-blue-800'
                      : lobby.status === 'IN_PROGRESS'
                      ? 'bg-amber-100 text-amber-800'
                      : lobby.status === 'COMPLETED'
                      ? 'bg-slate-100 text-slate-800'
                      : 'bg-red-100 text-red-800'
                  }`}
                >
                  {lobby.status === 'OPEN' && `Идет сбор: ${spotsLeft} мест`}
                  {lobby.status === 'FULL' && 'Команда собрана'}
                  {lobby.status === 'IN_PROGRESS' && 'Матч идет'}
                  {lobby.status === 'COMPLETED' && 'Игра завершена'}
                  {lobby.status === 'CANCELLED' && 'Сбор отменен'}
                </span>
                <span className="text-[10px] font-semibold bg-slate-100 text-slate-700 px-2 py-0.5 rounded-full">
                  Уровень: {lobby.skillLevel}
                </span>
              </div>
              <h2 className="text-sm sm:text-base font-bold text-slate-900 leading-tight">
                {lobby.title}
              </h2>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Организатор: <span className="font-semibold text-slate-700">{lobby.creator?.full_name || 'Игрок'}</span>
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="w-7 h-7 rounded-full bg-white/80 hover:bg-slate-200 flex items-center justify-center text-slate-500 hover:text-slate-700 transition-colors shadow-xs cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Fixed Tab Switcher: Информация vs Чат сбора */}
        <div className="shrink-0 flex border-b border-slate-100 bg-slate-50/80 px-4 pt-1.5 gap-3">
          <button
            type="button"
            onClick={() => setActiveTab('info')}
            className={`pb-2 text-xs font-bold transition-all relative cursor-pointer ${
              activeTab === 'info'
                ? 'text-[#00B050]'
                : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            Состав и детали ({approvedParticipants.length}/{lobby.targetPlayers})
            {activeTab === 'info' && (
              <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-[#00B050] rounded-full" />
            )}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('chat')}
            className={`pb-2.5 text-xs font-bold transition-all relative flex items-center gap-1.5 ${
              activeTab === 'chat'
                ? 'text-[#00B050]'
                : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            <MessageSquare className="w-3.5 h-3.5" />
            Чат сбора
            {messages.length > 0 && (
              <span className="px-1.5 py-0.2 bg-slate-200 text-slate-700 rounded-full text-[10px]">
                {messages.length}
              </span>
            )}
            {activeTab === 'chat' && (
              <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-[#00B050] rounded-full" />
            )}
          </button>
        </div>

        {/* Modal Scrollable Content */}
        <div className="flex-1 overflow-y-auto px-4 py-3 space-y-3 min-h-0 text-sm">
          {error && (
            <div className="p-2.5 bg-red-50 border border-red-200 rounded-xl flex items-start gap-2 text-xs text-red-700 animate-fade-in">
              <AlertCircle className="w-4 h-4 shrink-0 text-red-500 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {unlockMessage && (
            <div className="p-2.5 bg-emerald-50 border border-emerald-200 rounded-xl flex items-start gap-2 text-xs text-emerald-800 animate-fade-in">
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600 mt-0.5" />
              <span>{unlockMessage}</span>
            </div>
          )}

          {successToast && (
            <div className="p-2.5 bg-emerald-50 border border-emerald-200 rounded-xl flex items-start gap-2 text-xs text-emerald-800 animate-fade-in">
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600 mt-0.5" />
              <span>{successToast}</span>
            </div>
          )}

          {activeTab === 'info' ? (
            <>
              {/* Timing & Location Bar */}
              <div className="grid grid-cols-1 sm:grid-cols-[175px_1fr] gap-3 text-xs text-slate-700">
                <div className="bg-slate-50 border border-slate-200/70 rounded-xl p-2.5 sm:p-3 flex items-center gap-2.5 shrink-0">
                  <div className="w-8 h-8 rounded-lg bg-white border border-slate-200 flex items-center justify-center text-[#00B050] shrink-0">
                    <Calendar className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="font-semibold text-xs text-slate-900">{formattedDate}</div>
                    <div className="text-slate-500 text-[11px] font-medium">{formattedTime}</div>
                  </div>
                </div>

                {(() => {
                  if (lobby.ground) {
                    return (
                      <div className="bg-slate-50 border border-slate-200/70 rounded-xl p-2.5 sm:p-3 flex items-start gap-2.5 min-w-0">
                        <div className="w-8 h-8 rounded-lg bg-white border border-slate-200 flex items-center justify-center text-[#00B050] shrink-0 mt-0.5">
                          <MapPin className="w-4 h-4" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="font-semibold text-gray-900 text-sm whitespace-normal break-words leading-snug">
                            {lobby.ground.name}
                          </div>
                          <div className="text-xs font-medium text-emerald-700 mt-0.5 whitespace-normal break-words">
                            📍 {lobby.ground.address}
                          </div>
                          <div className="text-[11px] text-gray-400 mt-0.5">
                            Стационарный корт • Замок TTLock
                          </div>
                        </div>
                      </div>
                    );
                  }

                  const rawAddr =
                    resolvedAddress ||
                    (!isGenericAddress(lobby.customAddress) ? lobby.customAddress : null) ||
                    'Дворовая площадка';
                  const match = rawAddr.match(/^(.*?)\s*\((.*?)\)$/);
                  const streetPart = match ? match[1].trim() : rawAddr;
                  const placeName = match ? match[2].trim() : null;

                  return (
                    <div className="bg-slate-50 border border-slate-200/70 rounded-xl p-2.5 sm:p-3 flex items-start gap-2.5 min-w-0">
                      <div className="w-8 h-8 rounded-lg bg-white border border-slate-200 flex items-center justify-center text-[#00B050] shrink-0 mt-0.5">
                        <MapPin className="w-4 h-4" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="font-semibold text-gray-900 text-sm whitespace-normal break-words leading-snug">
                          {streetPart}
                        </div>
                        {placeName && (
                          <div className="text-xs font-medium text-emerald-700 mt-0.5 whitespace-normal break-words">
                            📍 {placeName}
                          </div>
                        )}
                        <div className="text-[11px] text-gray-400 mt-0.5">
                          Точка на карте • Своя локация
                        </div>
                      </div>
                    </div>
                  );
                })()}
              </div>

              {lobby.description && (
                <div className="p-2.5 bg-amber-50/70 border border-amber-200/60 rounded-xl text-xs text-amber-900">
                  <span className="font-semibold">Правила / комментарий: </span>
                  {lobby.description}
                </div>
              )}

              {/* TTLock Open Door Action for Approved Players on Courts */}
              {isApproved && lobby.ground && lobby.status !== 'CANCELLED' && (
                <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl flex items-center justify-between gap-2.5">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-xl bg-[#00B050] text-white flex items-center justify-center shrink-0 shadow-xs">
                      <KeyRound className="w-4 h-4" />
                    </div>
                    <div>
                      <div className="text-xs font-bold text-emerald-950 leading-tight">Электронный замок TTLock</div>
                      <div className="text-[10px] text-emerald-700 leading-tight">
                        {isWithinUnlockWindow ? 'Доступ открыт' : 'Доступ открывается за 30 мин до игры'}
                      </div>
                    </div>
                  </div>
                  {isWithinUnlockWindow ? (
                    <button
                      type="button"
                      onClick={handleUnlockDoor}
                      disabled={isUnlocking}
                      className="px-3.5 py-1.5 bg-[#00B050] hover:bg-[#009643] text-white text-xs font-bold rounded-xl shadow-xs transition-all active:scale-95 disabled:opacity-50 flex items-center gap-1.5 shrink-0 cursor-pointer"
                    >
                      {isUnlocking ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <KeyRound className="w-3.5 h-3.5" />}
                      <span>🔓 Открыть замок</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled
                      className="px-3 py-1.5 bg-gray-200 text-gray-500 cursor-not-allowed text-xs font-semibold rounded-xl flex items-center gap-1 shrink-0"
                      title="Замок можно открыть только за 30 минут до начала и до окончания игры"
                    >
                      <Lock className="w-3.5 h-3.5 text-gray-400" />
                      <span>🔒 Доступ за 30 мин</span>
                    </button>
                  )}
                </div>
              )}

              {/* Creator: Direct Invite Link Box */}
              {isCreator && (
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-2xl flex items-center justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                      Инвайт-ссылка для друзей (без модерации):
                    </div>
                    <div className="text-xs font-mono text-slate-700 truncate">
                      {window.location.origin}/game/invite/{lobby.inviteCode}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleCopyLink}
                    className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold rounded-xl flex items-center gap-1 shrink-0 transition-all active:scale-95"
                  >
                    {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    {copied ? 'Скопировано' : 'Копировать'}
                  </button>
                </div>
              )}

              {/* Pending Join Requests (Visible to Creator) */}
              {isCreator && pendingParticipants.length > 0 && (
                <div className="border border-amber-200 bg-amber-50/40 rounded-2xl p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between text-xs font-bold text-amber-900">
                    <span>Заявки на вступление с карты ({pendingParticipants.length}):</span>
                  </div>
                  <div className="space-y-2">
                    {pendingParticipants.map((p) => (
                      <div
                        key={p.id}
                        className="p-2.5 bg-white border border-amber-200 rounded-xl flex items-center justify-between gap-2 shadow-2xs"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <div className="w-7 h-7 rounded-full bg-slate-100 flex items-center justify-center text-xs font-bold text-slate-600 shrink-0">
                            {p.user?.full_name?.charAt(0) || 'И'}
                          </div>
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-slate-800 truncate">
                              {p.user?.full_name || 'Пользователь'}
                            </div>
                            {p.user?.phone_number && (
                              <div className="text-[10px] text-slate-400">{p.user.phone_number}</div>
                            )}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleRespond(p.userId, 'APPROVE')}
                            className="px-2.5 py-1 bg-[#00B050] hover:bg-[#009643] text-white text-xs font-semibold rounded-lg flex items-center gap-1 transition-all"
                          >
                            <Check className="w-3 h-3" /> Принять
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRespond(p.userId, 'REJECT')}
                            className="px-2 py-1 bg-red-100 hover:bg-red-200 text-red-700 text-xs font-semibold rounded-lg transition-all"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Player Slots Grid */}
              <div>
                <div className="flex items-center justify-between mb-2">
                  <h3 className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                    Сетка игроков ({approvedParticipants.length} из {lobby.targetPlayers})
                  </h3>
                  <span className="text-xs font-semibold text-emerald-600">
                    {spotsLeft === 0 ? 'Все места заняты' : `Свободно мест: ${spotsLeft}`}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {/* Approved Participants */}
                  {approvedParticipants.map((p, idx) => {
                    const isSelf = p.userId === currentUser?.id;
                    const isHost = p.userId === lobby.creatorId;
                    const nameParts = formatParticipantName(p.user?.full_name);
                    const statusLabel = isHost
                      ? 'Организатор'
                      : isSelf
                      ? 'Это вы'
                      : 'В команде';

                    return (
                      <div
                        key={p.id}
                        onClick={() => setSelectedParticipant(p)}
                        className={`p-2.5 rounded-2xl border flex items-center gap-2.5 transition-all cursor-pointer hover:shadow-xs active:scale-98 ${
                          isSelf
                            ? 'bg-emerald-50/70 border-emerald-300 hover:border-emerald-400'
                            : 'bg-slate-50 hover:bg-slate-100/80 border-slate-200'
                        }`}
                        title="Нажмите для просмотра информации об игроке"
                      >
                        <div className="w-9 h-9 rounded-full bg-white border border-slate-200 flex items-center justify-center text-xs font-bold text-slate-700 shrink-0 shadow-2xs">
                          {p.user?.full_name?.charAt(0) || idx + 1}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-semibold text-gray-900 leading-tight break-words flex items-center gap-1.5 flex-wrap">
                            <span>{nameParts.main}</span>
                            {isHost && (
                              <span className="text-[9px] font-bold bg-amber-100 text-amber-800 border border-amber-200 px-1.5 py-0.2 rounded-sm shrink-0">
                                Орг
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-gray-500 leading-tight mt-0.5 break-words">
                            {nameParts.patronymic
                              ? `${nameParts.patronymic} • ${statusLabel}`
                              : statusLabel}
                          </div>
                        </div>
                      </div>
                    );
                  })}

                  {/* Empty Slots */}
                  {Array.from({ length: spotsLeft }).map((_, idx) => (
                    <div
                      key={`empty-${idx}`}
                      className="py-2 px-3 rounded-xl border border-dashed border-slate-300 bg-slate-50/40 flex items-center justify-center gap-1.5 text-slate-400 text-xs"
                    >
                      <span className="font-bold text-slate-400">+</span>
                      <span className="text-[11px] font-medium text-slate-500">Свободный слот</span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Post-game Verification Screen for Creator */}
              {isVerifying ? (
                <div className="p-4 bg-slate-100 rounded-2xl border border-slate-300 space-y-3 animate-fade-in">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-bold text-slate-900">
                      Отметьте, кто фактически пришел на игру:
                    </h4>
                    <button
                      type="button"
                      onClick={() => setIsVerifying(false)}
                      className="text-slate-400 hover:text-slate-600 text-xs"
                    >
                      Отмена
                    </button>
                  </div>
                  <div className="space-y-1.5 max-h-48 overflow-y-auto">
                    {approvedParticipants.map((p) => {
                      const isChecked = attendedIds.includes(p.userId);
                      return (
                        <label
                          key={p.userId}
                          onClick={() => toggleAttended(p.userId)}
                          className="flex items-center justify-between p-2 rounded-xl bg-white border border-slate-200 text-xs cursor-pointer select-none"
                        >
                          <span className="font-medium text-slate-800">
                            {p.user?.full_name || 'Игрок'}
                          </span>
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => {}}
                            className="accent-[#00B050] w-4 h-4 cursor-pointer"
                          />
                        </label>
                      );
                    })}
                  </div>
                  <button
                    type="button"
                    onClick={handleCompleteVerify}
                    disabled={isSubmittingVerify}
                    className="w-full py-2.5 bg-[#00B050] hover:bg-[#009643] text-white font-bold rounded-xl text-xs transition-all flex items-center justify-center gap-1.5"
                  >
                    {isSubmittingVerify ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <CheckCircle2 className="w-3.5 h-3.5" />
                    )}
                    Зафиксировать результаты матча
                  </button>
                </div>
              ) : null}
            </>
          ) : (
            /* Mini Chat Component */
            <div className="flex flex-col h-[380px]">
              {!isApproved ? (
                <div className="flex-1 flex flex-col items-center justify-center text-center p-6 text-slate-400 text-xs">
                  <Users className="w-8 h-8 text-slate-300 mb-2" />
                  <p>Чат сбора доступен только одобренным участникам команды</p>
                </div>
              ) : (
                <>
                  <div className="flex-1 overflow-y-auto space-y-2.5 pr-1">
                    {messages.length === 0 ? (
                      <div className="text-center py-8 text-slate-400 text-xs">
                        Сообщений пока нет. Напишите приветствие команде!
                      </div>
                    ) : (
                      messages.map((m) => {
                        const isMy = m.userId === currentUser?.id;
                        return (
                          <div
                            key={m.id}
                            className={`flex flex-col ${isMy ? 'items-end' : 'items-start'}`}
                          >
                            <span className="text-[10px] text-slate-400 mb-0.5 px-1">
                              {m.user?.full_name || 'Игрок'} •{' '}
                              {new Date(m.createdAt).toLocaleTimeString([], {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </span>
                            <div
                              className={`max-w-[80%] rounded-2xl px-3.5 py-2 text-xs leading-relaxed ${
                                isMy
                                  ? 'bg-[#00B050] text-white rounded-br-xs'
                                  : 'bg-slate-100 text-slate-800 rounded-bl-xs'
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

                  {/* Send Input */}
                  <form onSubmit={handleSendMessage} className="pt-3 border-t border-slate-100 flex gap-2">
                    <input
                      type="text"
                      placeholder="Написать сообщение участникам..."
                      value={newMessage}
                      onChange={(e) => setNewMessage(e.target.value)}
                      className="flex-1 px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-2xl text-xs text-slate-800 placeholder-slate-400 focus:bg-white focus:border-[#00B050] outline-hidden"
                    />
                    <button
                      type="submit"
                      disabled={!newMessage.trim() || isSendingMessage}
                      className="px-3.5 py-2.5 bg-[#00B050] hover:bg-[#009643] text-white rounded-2xl transition-all shadow-xs active:scale-95 disabled:opacity-50"
                    >
                      <Send className="w-4 h-4" />
                    </button>
                  </form>
                </>
              )}
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="shrink-0 p-3 sm:p-4 border-t border-slate-100 bg-white flex items-center justify-between gap-3">
          {/* Creator Options */}
          {isCreator ? (
            <div className="w-full flex items-center justify-between gap-2">
              {lobby.status !== 'COMPLETED' && lobby.status !== 'CANCELLED' && !isVerifying && (
                (() => {
                  const startTimeMs = new Date(lobby.startTime).getTime();
                  const canVerify = currentTime.getTime() >= (startTimeMs - 30 * 60 * 1000);
                  if (!canVerify) {
                    return (
                      <div className="relative inline-block">
                        {showVerifyTooltip && (
                          <div
                            role="tooltip"
                            className="absolute bottom-full left-0 mb-2 w-72 sm:w-80 p-2.5 bg-slate-900 text-white text-[11px] leading-relaxed rounded-xl shadow-xl z-50 animate-fade-in pointer-events-auto"
                          >
                            <div className="flex items-start gap-1.5">
                              <Info className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                              <span>
                                Станет доступно за 30 минут до начала игры. Здесь вы сможете подтвердить, что матч состоится, даже если набралось не полное количество игроков.
                              </span>
                            </div>
                            <div className="absolute top-full left-6 -mt-1 border-4 border-transparent border-t-slate-900" />
                          </div>
                        )}
                        <button
                          type="button"
                          onMouseEnter={() => setShowVerifyTooltip(true)}
                          onMouseLeave={() => setShowVerifyTooltip(false)}
                          onClick={() => {
                            setShowVerifyTooltip((prev) => {
                              const next = !prev;
                              if (next) {
                                if (tooltipTimeoutRef.current) clearTimeout(tooltipTimeoutRef.current);
                                tooltipTimeoutRef.current = setTimeout(() => {
                                  setShowVerifyTooltip(false);
                                }, 4000);
                              }
                              return next;
                            });
                          }}
                          className="px-3 py-2 bg-slate-100 hover:bg-slate-200/80 text-slate-400 border border-slate-200 rounded-xl flex items-center gap-1.5 cursor-not-allowed select-none transition-all active:scale-98"
                          title="Подтвердить игру"
                        >
                          <Check className="w-3.5 h-3.5 text-slate-400" />
                          <span className="font-semibold text-xs">Подтвердить игру</span>
                          <Info className="w-3 h-3 text-slate-400 opacity-80" />
                        </button>
                      </div>
                    );
                  }
                  return (
                    <button
                      type="button"
                      onClick={handleStartVerify}
                      className="px-3 py-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-xs font-semibold rounded-xl border border-emerald-200 flex items-center gap-1.5 transition-all shadow-xs cursor-pointer active:scale-95"
                    >
                      <UserCheck className="w-3.5 h-3.5 text-emerald-600" />
                      <span>Подтвердить игру</span>
                    </button>
                  );
                })()
              )}

              {lobby.status !== 'CANCELLED' && (
                <button
                  type="button"
                  onClick={handleCancelLobby}
                  className="px-3 py-2 text-red-600 hover:bg-red-50 text-xs font-semibold rounded-xl transition-all flex items-center gap-1.5 ml-auto"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Отменить сбор
                </button>
              )}
            </div>
          ) : (
            /* Guest Options */
            <div className="w-full flex items-center justify-between gap-2">
              {!currentParticipant ? (
                <button
                  type="button"
                  onClick={handleRequestJoin}
                  disabled={lobby.status === 'FULL' || lobby.status === 'CANCELLED'}
                  className="w-full py-2.5 bg-[#00B050] hover:bg-[#009643] text-white font-bold rounded-2xl text-xs transition-all shadow-sm active:scale-98 disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-1.5"
                >
                  <Users className="w-4 h-4" />
                  Попроситься в игру
                </button>
              ) : isPending ? (
                <div className="w-full flex items-center justify-between bg-amber-50 border border-amber-200 rounded-2xl px-3 py-2 text-xs text-amber-800">
                  <span className="font-medium">Заявка отправлена организатору (ожидание)</span>
                  <button
                    type="button"
                    onClick={handleLeaveLobby}
                    className="text-amber-700 hover:text-amber-900 underline font-semibold ml-2"
                  >
                    Отозвать
                  </button>
                </div>
              ) : isApproved ? (
                <div className="w-full flex items-center justify-between">
                  <span className="text-xs font-bold text-emerald-700 bg-emerald-50 px-2.5 py-1.5 rounded-xl border border-emerald-200">
                    ✓ Вы в команде
                  </span>
                  <button
                    type="button"
                    onClick={handleLeaveLobby}
                    className="px-3 py-1.5 text-red-600 hover:bg-red-50 text-xs font-semibold rounded-xl transition-all flex items-center gap-1"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    Покинуть сбор
                  </button>
                </div>
              ) : (
                <div className="w-full text-center text-xs text-red-600 bg-red-50 py-2 rounded-xl">
                  Ваша заявка была отклонена организатором
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Selected Participant Mini-Modal */}
      {selectedParticipant && (
        <div className="fixed inset-0 z-60 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs animate-fade-in">
          <div className="relative w-full max-w-sm bg-white rounded-3xl shadow-2xl border border-slate-100 p-5 text-center animate-scale-up">
            <button
              type="button"
              onClick={() => setSelectedParticipant(null)}
              className="absolute top-4 right-4 w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-500 flex items-center justify-center transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>

            <div className="w-16 h-16 rounded-full bg-emerald-100 text-[#00B050] border-2 border-emerald-300 flex items-center justify-center text-xl font-bold mx-auto mb-3 shadow-xs">
              {selectedParticipant.user?.full_name?.charAt(0) || 'И'}
            </div>

            <h4 className="text-base font-bold text-slate-900 leading-snug mb-1">
              {selectedParticipant.user?.full_name || 'Участник игры'}
            </h4>

            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold mb-4 bg-emerald-50 text-emerald-800 border border-emerald-200">
              {selectedParticipant.userId === lobby.creatorId
                ? '👑 Организатор сбора'
                : selectedParticipant.joinedVia === 'INVITE_LINK'
                ? '🔗 В команде по инвайт-ссылке'
                : '🗺️ В команде (заявка с карты)'}
            </div>

            <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3.5 text-left space-y-2 mb-4">
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-400">Статус в матче:</span>
                <span className="font-semibold text-emerald-700">✓ Подтвержден</span>
              </div>

              {(isCreator || selectedParticipant.userId === currentUser?.id) && (
                <div className="flex items-center justify-between text-xs pt-2 border-t border-slate-200/70">
                  <span className="text-slate-400">Номер телефона:</span>
                  {selectedParticipant.user?.phone_number ? (
                    <a
                      href={`tel:${selectedParticipant.user.phone_number}`}
                      className="font-bold text-[#00B050] hover:underline flex items-center gap-1"
                    >
                      <Phone className="w-3.5 h-3.5" />
                      <span>{selectedParticipant.user.phone_number}</span>
                    </a>
                  ) : (
                    <span className="text-slate-400 italic">Не указан</span>
                  )}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => setSelectedParticipant(null)}
              className="w-full py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold rounded-xl text-xs transition-colors cursor-pointer"
            >
              Закрыть
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
