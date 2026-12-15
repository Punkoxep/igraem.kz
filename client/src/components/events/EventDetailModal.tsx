/**
 * @file EventDetailModal.tsx
 * @description Модальное окно просмотра деталей турнира, участников, открытия электронного замка и вступления по инвайт-коду.
 */

import React, { useState, useEffect } from 'react';
import { 
  X, Trophy, Calendar, Clock, MapPin, Phone, Building, 
  Share2, Check, Users, Key, AlertCircle, Loader2, ExternalLink
} from 'lucide-react';
import { api, SportEvent, UserProfile } from '../../services/api';
import { useLanguage } from '../../i18n/LanguageContext';
import { getIntlLocale, localizeApiError } from '../../i18n/helpers';

/**
 * Пропсы модального окна просмотра деталей турнира/мероприятия.
 */
interface EventDetailModalProps {
  /** Флаг открытого состояния модального окна */
  isOpen: boolean;
  /** Обработчик закрытия окна */
  onClose: () => void;
  /** Идентификатор мероприятия для удаленной загрузки */
  eventId?: string | null;
  /** Опционально предзагруженный объект мероприятия для мгновенного рендера */
  initialEvent?: SportEvent | null;
  /** Профиль текущего авторизованного пользователя */
  currentUser?: UserProfile | null;
  /** Инвайт-код для автоматического заполнения при переходе по ссылке */
  inviteCode?: string | null;
  /** Коллбэк при успешном присоединении игрока к турниру */
  onJoined?: (event: SportEvent) => void;
}

/**
 * Модальное окно просмотра деталей турнира и взаимодействия участников (Event Details).
 * 
 * Ключевой функционал:
 * 1. Карточка турнира: отображение титульного баннера, логотипа, даты, времени и привязанного корта.
 * 2. Ростер участников: интерактивный список зарегистрированных игроков и команд.
 * 3. Вступление по коду: прямое вступление (`handleJoin`) через `invite_code` без создания заявок.
 * 4. Интеграция с TTLock: кнопка «Открыть замок» (`handleUnlock`) доступна участникам и организатору
 *    во время проведения утвержденного турнира.
 */
export const EventDetailModal: React.FC<EventDetailModalProps> = ({
  isOpen,
  onClose,
  eventId,
  initialEvent,
  currentUser,
  inviteCode,
  onJoined,
}) => {
  const { t, lang } = useLanguage();

  if (!isOpen) return null;

  const [event, setEvent] = useState<SportEvent | null>(initialEvent || null);
  const [loading, setLoading] = useState<boolean>(!initialEvent && !!eventId);
  const [error, setError] = useState<string | null>(null);

  // Join action state
  const [joining, setJoining] = useState<boolean>(false);
  const [joinSuccess, setJoinSuccess] = useState<boolean>(false);

  // Copy link state
  const [copied, setCopied] = useState<boolean>(false);

  // Unlock state
  const [unlocking, setUnlocking] = useState<boolean>(false);
  const [unlockMsg, setUnlockMsg] = useState<{ text: string; type: 'success' | 'error' } | null>(null);

  const fetchEvent = async (id: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getEventById(id);
      if (res.success && res.data) {
        setEvent(res.data);
      } else {
        setError(localizeApiError(res.message, lang, t.eventsMod.eventNotFound));
      }
    } catch (err: any) {
      setError(localizeApiError(err.message, lang, t.eventsMod.eventLoadError));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (initialEvent) {
      setEvent(initialEvent);
    } else if (eventId) {
      fetchEvent(eventId);
    }
  }, [eventId, initialEvent]);

  // Check if current user is participant or organizer
  const isOrganizer = !!(currentUser && event && event.organizer_id === currentUser.id);
  const isParticipant = !!(
    currentUser &&
    event &&
    event.participants?.some((p) => p.user_id === currentUser.id)
  );

  const handleCopyInviteLink = () => {
    if (!event) return;
    const url = `${window.location.origin}/events/${event.id}/join?code=${event.invite_code}`;
    navigator.clipboard.writeText(url).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    });
  };

  const handleJoin = async () => {
    if (!event) return;
    const code = inviteCode || event.invite_code;
    setJoining(true);
    setError(null);
    try {
      const res = await api.joinEventByCode(event.id, code);
      if (res.success && res.data) {
        setEvent(res.data);
        setJoinSuccess(true);
        if (onJoined) {
          onJoined(res.data);
        }
      } else {
        setError(localizeApiError(res.message, lang, t.eventsMod.joinError));
      }
    } catch (err: any) {
      setError(localizeApiError(err.message, lang, t.eventsMod.joinNetworkError));
    } finally {
      setJoining(false);
    }
  };

  const handleUnlock = async () => {
    if (!event) return;
    setUnlocking(true);
    setUnlockMsg(null);
    const sendUnlock = async (coords?: { latitude: number; longitude: number }) => {
      try {
        const res = await api.unlockEventLock(
          coords ? { eventId: event.id, latitude: coords.latitude, longitude: coords.longitude } : { eventId: event.id }
        );
        if (res.success) {
          setUnlockMsg({ text: localizeApiError(res.message, lang, t.eventsMod.unlockSuccess), type: 'success' });
        } else {
          setUnlockMsg({ text: localizeApiError(res.message, lang, t.eventsMod.unlockError), type: 'error' });
        }
      } catch (err: any) {
        setUnlockMsg({ text: localizeApiError(err.message, lang, t.eventsMod.unlockRequestError), type: 'error' });
      } finally {
        setUnlocking(false);
        setTimeout(() => setUnlockMsg(null), 5000);
      }
    };

    if (typeof navigator !== 'undefined' && navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (pos) => sendUnlock({ latitude: pos.coords.latitude, longitude: pos.coords.longitude }),
        () => sendUnlock(),
        { enableHighAccuracy: true, timeout: 6000, maximumAge: 0 }
      );
    } else {
      await sendUnlock();
    }
  };

  // Status styling helper
  const getStatusBadge = (status: string) => {
    switch (status) {
      case 'APPROVED':
        return (
          <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
            {t.eventsMod.statusApproved}
          </span>
        );
      case 'PENDING':
        return (
          <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-amber-500/20 text-amber-400 border border-amber-500/30">
            {t.eventsMod.statusPending}
          </span>
        );
      case 'REJECTED':
        return (
          <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-rose-500/20 text-rose-400 border border-rose-500/30">
            {t.eventsMod.statusRejected}
          </span>
        );
      case 'COMPLETED':
        return (
          <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-gray-500/20 text-gray-400 border border-gray-500/30">
            {t.eventsMod.statusCompleted}
          </span>
        );
      default:
        return null;
    }
  };

  // Date formatter
  const formatDate = (dateStr: string) => {
    try {
      const d = new Date(dateStr);
      return d.toLocaleDateString(getIntlLocale(lang), {
        day: 'numeric',
        month: 'long',
        year: 'numeric',
      });
    } catch {
      return dateStr;
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 bg-black/75 backdrop-blur-sm overflow-y-auto">
      <div 
        className="relative w-full max-w-2xl bg-zinc-900 border border-zinc-800 rounded-2xl shadow-2xl overflow-hidden my-8 text-white animate-in fade-in zoom-in-95 duration-200"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Close Button */}
        <button
          onClick={onClose}
          aria-label={t.eventsMod.close}
          className="absolute top-4 right-4 z-20 p-2 rounded-full bg-black/60 hover:bg-black/80 text-zinc-300 hover:text-white transition backdrop-blur-sm"
        >
          <X size={20} />
        </button>

        {loading ? (
          <div className="p-16 flex flex-col items-center justify-center gap-3">
            <Loader2 className="w-8 h-8 text-emerald-500 animate-spin" />
            <span className="text-zinc-400 text-sm">{t.eventsMod.loadingEventDetails}</span>
          </div>
        ) : error && !event ? (
          <div className="p-8 text-center">
            <AlertCircle className="w-12 h-12 text-rose-500 mx-auto mb-3" />
            <h3 className="text-lg font-bold text-white mb-1">{t.eventsMod.errorTitle}</h3>
            <p className="text-zinc-400 text-sm mb-6">{error}</p>
            <button
              onClick={onClose}
              className="px-5 py-2.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-white font-medium transition"
            >
              {t.eventsMod.close}
            </button>
          </div>
        ) : event ? (
          <div>
            {/* Banner & Logo Header */}
            <div className="relative h-48 sm:h-56 bg-gradient-to-r from-emerald-950 via-zinc-900 to-indigo-950 overflow-hidden">
              {event.banner_url ? (
                <img
                  src={event.banner_url}
                  alt={event.title}
                  className="w-full h-full object-cover"
                  onError={(e) => {
                    // Fallback to gradient if image fails
                    (e.target as HTMLElement).style.display = 'none';
                  }}
                />
              ) : (
                <div className="w-full h-full flex items-center justify-center opacity-30">
                  <Trophy size={96} className="text-emerald-500/40" />
                </div>
              )}
              <div className="absolute inset-0 bg-gradient-to-t from-zinc-900 via-zinc-900/40 to-transparent" />

              {/* Status Badge in Banner */}
              <div className="absolute top-4 left-4 z-10 flex items-center gap-2">
                {getStatusBadge(event.status)}
                {isOrganizer && (
                  <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
                    {t.eventsMod.youAreOrganizer}
                  </span>
                )}
                {isParticipant && !isOrganizer && (
                  <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-blue-500/20 text-blue-400 border border-blue-500/30">
                    {t.eventsMod.youAreParticipant}
                  </span>
                )}
              </div>

              {/* Logo Overlay */}
              <div className="absolute bottom-4 left-6 flex items-end gap-4">
                <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-2xl bg-zinc-800/90 border-2 border-zinc-700 overflow-hidden shadow-xl flex items-center justify-center p-1 backdrop-blur-md">
                  {event.logo_url ? (
                    <img
                      src={event.logo_url}
                      alt={t.eventsMod.logoAlt}
                      className="w-full h-full object-contain rounded-xl"
                      onError={(e) => {
                        (e.target as HTMLElement).style.display = 'none';
                      }}
                    />
                  ) : (
                    <Trophy className="w-8 h-8 sm:w-10 sm:h-10 text-emerald-400" />
                  )}
                </div>
                <div>
                  <h2 className="text-xl sm:text-2xl font-bold text-white drop-shadow-md leading-tight">
                    {event.title}
                  </h2>
                  {event.organization && (
                    <div className="flex items-center gap-1.5 text-zinc-300 text-sm mt-0.5">
                      <Building size={14} className="text-zinc-400" />
                      <span>{event.organization}</span>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Content Body */}
            <div className="p-6 space-y-6 max-h-[calc(85vh-14rem)] overflow-y-auto">
              {/* Alert message if any */}
              {error && (
                <div className="p-3 bg-rose-500/10 border border-rose-500/30 rounded-xl text-rose-400 text-sm flex items-center gap-2">
                  <AlertCircle size={16} className="shrink-0" />
                  <span>{error}</span>
                </div>
              )}
              {unlockMsg && (
                <div
                  className={`p-3 rounded-xl text-sm flex items-center gap-2 ${
                    unlockMsg.type === 'success'
                      ? 'bg-emerald-500/10 border border-emerald-500/30 text-emerald-400'
                      : 'bg-rose-500/10 border border-rose-500/30 text-rose-400'
                  }`}
                >
                  {unlockMsg.type === 'success' ? (
                    <Check size={16} className="shrink-0" />
                  ) : (
                    <AlertCircle size={16} className="shrink-0" />
                  )}
                  <span>{unlockMsg.text}</span>
                </div>
              )}

              {/* Info Badges */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="flex items-center gap-3 p-3.5 rounded-xl bg-zinc-800/60 border border-zinc-800">
                  <Calendar className="w-5 h-5 text-emerald-400 shrink-0" />
                  <div>
                    <div className="text-xs text-zinc-400">{t.eventsMod.eventDateLabel}</div>
                    <div className="font-semibold text-sm">{formatDate(event.date)}</div>
                  </div>
                </div>

                <div className="flex items-center gap-3 p-3.5 rounded-xl bg-zinc-800/60 border border-zinc-800">
                  <Clock className="w-5 h-5 text-emerald-400 shrink-0" />
                  <div>
                    <div className="text-xs text-zinc-400">{t.eventsMod.eventTimeLabel}</div>
                    <div className="font-semibold text-sm">
                      {event.start_time} — {event.end_time}
                    </div>
                  </div>
                </div>

                {event.ground && (
                  <div className="flex items-center gap-3 p-3.5 rounded-xl bg-zinc-800/60 border border-zinc-800 sm:col-span-2">
                    <MapPin className="w-5 h-5 text-emerald-400 shrink-0" />
                    <div>
                      <div className="text-xs text-zinc-400">{t.eventsMod.sportGroundLabel}</div>
                      <div className="font-semibold text-sm">{event.ground.name}</div>
                      {event.ground.address && (
                        <div className="text-xs text-zinc-400 mt-0.5">{event.ground.address}</div>
                      )}
                    </div>
                  </div>
                )}

                <div className="flex items-center gap-3 p-3.5 rounded-xl bg-zinc-800/60 border border-zinc-800 sm:col-span-2">
                  <Phone className="w-5 h-5 text-emerald-400 shrink-0" />
                  <div>
                    <div className="text-xs text-zinc-400">{t.eventsMod.organizerContactsLabel}</div>
                    <div className="font-semibold text-sm">
                      {event.contact_name} ({event.contact_phone})
                    </div>
                  </div>
                </div>
              </div>

              {/* Description */}
              {event.description && (
                <div className="p-4 rounded-xl bg-zinc-800/40 border border-zinc-800 space-y-1.5">
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                    {t.eventsMod.aboutEventTitle}
                  </h4>
                  <p className="text-sm text-zinc-300 whitespace-pre-wrap leading-relaxed">
                    {event.description}
                  </p>
                </div>
              )}

              {/* Participants Section */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Users className="w-5 h-5 text-emerald-400" />
                    <h3 className="font-bold text-base text-white">{t.eventsMod.participantsTitle}</h3>
                    <span className="px-2 py-0.5 rounded-full text-xs bg-zinc-800 text-zinc-300 font-medium">
                      {event.participants?.length || 0}
                    </span>
                  </div>

                  {/* Share button */}
                  <button
                    onClick={handleCopyInviteLink}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-lg bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 transition"
                  >
                    {copied ? (
                      <>
                        <Check size={14} />
                        <span>{t.eventsMod.copiedExcl}</span>
                      </>
                    ) : (
                      <>
                        <Share2 size={14} />
                        <span>{t.eventsMod.shareParticipantsLink}</span>
                      </>
                    )}
                  </button>
                </div>

                {event.participants && event.participants.length > 0 ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-48 overflow-y-auto pr-1">
                    {event.participants.map((p) => {
                      const initial = p.user?.full_name?.charAt(0).toUpperCase() || t.eventsMod.participantInitial;
                      return (
                        <div
                          key={p.id}
                          className="flex items-center gap-3 p-2.5 rounded-xl bg-zinc-800/50 border border-zinc-800"
                        >
                          <div className="w-8 h-8 rounded-full bg-emerald-600/30 text-emerald-400 font-bold flex items-center justify-center text-xs shrink-0">
                            {initial}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="text-sm font-medium text-white truncate">
                              {p.user?.full_name || t.eventsMod.participantFallback}
                              {p.user_id === currentUser?.id && (
                                <span className="text-xs text-emerald-400 ml-1.5">({t.eventsMod.youLabel})</span>
                              )}
                            </div>
                            <div className="text-xs text-zinc-500">
                              {new Date(p.joined_at).toLocaleDateString(getIntlLocale(lang))}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="p-4 rounded-xl bg-zinc-800/30 border border-zinc-800/50 text-center text-zinc-500 text-xs">
                    {t.eventsMod.noParticipantsDetail}
                  </div>
                )}
              </div>
            </div>

            {/* Bottom Actions */}
            <div className="p-6 bg-zinc-950/80 border-t border-zinc-800 flex flex-wrap items-center justify-between gap-3">
              {/* Unlock button if authorized and approved */}
              {(isOrganizer || isParticipant) && event.status === 'APPROVED' ? (
                <button
                  onClick={handleUnlock}
                  disabled={unlocking}
                  className="flex-1 sm:flex-none inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-semibold shadow-lg shadow-emerald-900/30 transition disabled:opacity-50"
                >
                  {unlocking ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Key className="w-4 h-4" />
                  )}
                  <span>{t.eventsMod.unlockGroundBtn}</span>
                </button>
              ) : null}

              {/* Join tournament button if not yet participant */}
              {!isOrganizer && !isParticipant && (
                <button
                  onClick={handleJoin}
                  disabled={joining || joinSuccess}
                  className="flex-1 sm:flex-none inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-bold shadow-lg shadow-emerald-900/30 transition disabled:opacity-50"
                >
                  {joining ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : joinSuccess ? (
                    <Check className="w-4 h-4" />
                  ) : (
                    <Trophy className="w-4 h-4" />
                  )}
                  <span>{joinSuccess ? t.eventsMod.joinedTournament : t.eventsMod.joinTournament}</span>
                </button>
              )}

              <button
                onClick={onClose}
                className="px-5 py-3 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-300 font-medium transition ml-auto"
              >
                {t.eventsMod.close}
              </button>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
};
