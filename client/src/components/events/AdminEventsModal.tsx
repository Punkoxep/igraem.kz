/**
 * @file AdminEventsModal.tsx
 * @description Модальное окно панели администратора для управления и модерации спортивных мероприятий, брендинга и участников.
 */

import React, { useState, useEffect, useCallback } from 'react';
import { 
  X, Trophy, Calendar, Clock, MapPin, Phone, Building, 
  Check, AlertCircle, Loader2, Edit3, Trash2, Users, Search, RefreshCw,
  Upload, Copy, CheckCircle2, Image as ImageIcon
} from 'lucide-react';
import { Venue } from '../../types';
import { api, SportEvent } from '../../services/api';
import { useLanguage } from '../../i18n/LanguageContext';
import { formatTemplate, localizeSportName, localizeApiError } from '../../i18n/helpers';
import { formatShortDate } from '../../i18n/dateFormat';
import { LocalizedDateInput } from '../LocalizedDateInput';

/**
 * Пропсы модального окна администрирования мероприятий.
 */
interface AdminEventsModalProps {
  /** Флаг видимости модального окна */
  isOpen: boolean;
  /** Коллбэк закрытия окна */
  onClose: () => void;
  /** Список доступных спортивных площадок для назначения корта */
  venues: Venue[];
  /** Опциональный коллбэк для открытия карточки деталей мероприятия */
  onOpenEventDetail?: (event: SportEvent) => void;
}

/**
 * Компонент панели модерации мероприятий и турниров (Admin Panel).
 * 
 * Возможности:
 * 1. Фильтрация по статусам: ВСЕ, НА РАССМОТРЕНИИ (PENDING), ОДОБРЕННЫЕ (APPROVED), ОТКЛОНЕННЫЕ (REJECTED), ЗАВЕРШЕННЫЕ (COMPLETED).
 * 2. Экспресс-модерация: быстрое одобрение/отклонение заявки в 1 клик с пересчетом счетчиков.
 * 3. Редактор брендинга: загрузка и предпросмотр логотипа и баннера/обложки турнира в base64.
 * 4. Управление участниками: просмотр списка заявившихся команд/игроков и исключение участников (`handleRemoveParticipant`).
 * 5. Генерация ссылки-приглашения: копирование постоянной ссылки с инвайт-кодом турнира.
 */
export const AdminEventsModal: React.FC<AdminEventsModalProps> = ({
  isOpen,
  onClose,
  venues,
  onOpenEventDetail,
}) => {
  const { t, lang } = useLanguage();

  if (!isOpen) return null;

  const [events, setEvents] = useState<SportEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [counts, setCounts] = useState<{
    total: number;
    pending: number;
    approved: number;
    rejected: number;
    completed: number;
  }>({
    total: 0,
    pending: 0,
    approved: 0,
    rejected: 0,
    completed: 0,
  });

  // Edit State
  const [editingEvent, setEditingEvent] = useState<SportEvent | null>(null);
  const [editGroundId, setEditGroundId] = useState('');
  const [editDate, setEditDate] = useState('');
  const [editStartTime, setEditStartTime] = useState('');
  const [editEndTime, setEditEndTime] = useState('');
  const [editStatus, setEditStatus] = useState<'PENDING' | 'APPROVED' | 'REJECTED' | 'COMPLETED'>('PENDING');
  const [editBannerUrl, setEditBannerUrl] = useState('');
  const [editLogoUrl, setEditLogoUrl] = useState('');
  const [editSaving, setEditSaving] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  // Participants View State
  const [viewingParticipantsEvent, setViewingParticipantsEvent] = useState<SportEvent | null>(null);

  const fetchEvents = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getAdminEvents({
        status: statusFilter === 'ALL' ? undefined : statusFilter,
        limit: 100,
      });
      if (res.success && res.data) {
        setEvents(res.data);
        if (res.counts) {
          setCounts(res.counts);
        } else {
          setCounts({
            total: res.data.length,
            pending: res.data.filter((e) => e.status === 'PENDING').length,
            approved: res.data.filter((e) => e.status === 'APPROVED').length,
            rejected: res.data.filter((e) => e.status === 'REJECTED').length,
            completed: res.data.filter((e) => e.status === 'COMPLETED').length,
          });
        }
      } else {
        setError(localizeApiError(res.message, lang, t.eventsMod.adminLoadError));
      }
    } catch (err: any) {
      setError(localizeApiError(err.message, lang, t.eventsMod.adminNetworkLoadError));
    } finally {
      setLoading(false);
    }
  }, [statusFilter, lang, t]);

  useEffect(() => {
    fetchEvents();
  }, [fetchEvents]);

  const handleQuickStatusChange = async (
    eventId: string,
    status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'COMPLETED'
  ) => {
    setActionLoading(eventId);
    try {
      const res = await api.updateAdminEvent(eventId, { status });
      if (res.success && res.data) {
        setEvents((prev) =>
          prev.map((ev) => (ev.id === eventId ? { ...ev, status } : ev))
        );
        fetchEvents();
      } else {
        alert(localizeApiError(res.message, lang, t.eventsMod.adminStatusUpdateError));
      }
    } catch (err: any) {
      alert(localizeApiError(err.message, lang, t.eventsMod.adminStatusNetworkError));
    } finally {
      setActionLoading(null);
    }
  };

  const handleStartEdit = (ev: SportEvent) => {
    setEditingEvent(ev);
    setEditGroundId(ev.ground_id);
    setEditDate(ev.date ? ev.date.split('T')[0] : '');
    setEditStartTime(ev.start_time);
    setEditEndTime(ev.end_time);
    setEditStatus(ev.status);
    setEditBannerUrl(ev.banner_url || '');
    setEditLogoUrl(ev.logo_url || '');
    setEditError(null);
  };

  const [copiedLink, setCopiedLink] = useState(false);

  const handleLogoFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (event) => {
      setEditLogoUrl((event.target?.result as string) || '');
    };
    reader.readAsDataURL(file);
  };

  const handleBannerFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (event) => {
      setEditBannerUrl((event.target?.result as string) || '');
    };
    reader.readAsDataURL(file);
  };

  const handleCopyInviteLink = (inviteCode: string, eventId: string) => {
    const url = `${window.location.origin}/events/${eventId}/join?code=${inviteCode}`;
    navigator.clipboard.writeText(url).then(() => {
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    }).catch(() => {
      prompt(t.eventsMod.copyLinkPrompt, url);
    });
  };

  const handleSaveEdit = async (e?: React.FormEvent, newStatus?: 'PENDING' | 'APPROVED' | 'REJECTED' | 'COMPLETED') => {
    if (e) e.preventDefault();
    if (!editingEvent) return;

    if (editStartTime >= editEndTime) {
      setEditError(t.eventsMod.adminStartBeforeEndError);
      return;
    }

    const targetStatus = newStatus || editStatus;

    setEditSaving(true);
    setEditError(null);
    try {
      const res = await api.updateAdminEvent(editingEvent.id, {
        ground_id: editGroundId,
        date: editDate,
        start_time: editStartTime,
        end_time: editEndTime,
        status: targetStatus,
        banner_url: editBannerUrl.trim() || undefined,
        logo_url: editLogoUrl.trim() || undefined,
      });

      if (res.success && res.data) {
        setEvents((prev) =>
          prev.map((ev) => (ev.id === editingEvent.id ? res.data! : ev))
        );
        fetchEvents();
        if (newStatus) {
          setEditingEvent(res.data);
          setEditStatus(res.data.status);
        } else {
          setEditingEvent(null);
        }
      } else {
        setEditError(localizeApiError(res.message, lang, t.eventsMod.adminSaveError));
      }
    } catch (err: any) {
      setEditError(localizeApiError(err.message, lang, t.eventsMod.adminSaveNetworkError));
    } finally {
      setEditSaving(false);
    }
  };

  const handleRemoveParticipant = async (eventId: string, userId: string) => {
    if (!confirm(t.eventsMod.confirmRemoveParticipant)) {
      return;
    }
    setActionLoading(`${eventId}-${userId}`);
    try {
      const res = await api.removeAdminEventParticipant(eventId, userId);
      if (res.success) {
        // Update local state
        setEvents((prev) =>
          prev.map((ev) => {
            if (ev.id === eventId && ev.participants) {
              return {
                ...ev,
                participants: ev.participants.filter((p) => p.user_id !== userId),
              };
            }
            return ev;
          })
        );
        if (viewingParticipantsEvent && viewingParticipantsEvent.id === eventId) {
          setViewingParticipantsEvent((prev) =>
            prev
              ? {
                  ...prev,
                  participants: prev.participants?.filter((p) => p.user_id !== userId),
                }
              : null
          );
        }
      } else {
        alert(localizeApiError(res.message, lang, t.eventsMod.removeParticipantError));
      }
    } catch (err: any) {
      alert(localizeApiError(err.message, lang, t.eventsMod.removeParticipantNetworkError));
    } finally {
      setActionLoading(null);
    }
  };

  // Filtered list by query
  const filteredEvents = events.filter((ev) => {
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return (
      ev.title.toLowerCase().includes(q) ||
      (ev.organization && ev.organization.toLowerCase().includes(q)) ||
      ev.contact_name.toLowerCase().includes(q) ||
      ev.contact_phone.toLowerCase().includes(q) ||
      (ev.ground?.name && ev.ground.name.toLowerCase().includes(q))
    );
  });

  const getStatusBadge = (status: string) => {
    switch (status) {
      case 'APPROVED':
        return (
          <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
            {t.eventsMod.statusApproved}
          </span>
        );
      case 'PENDING':
        return (
          <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-amber-500/20 text-amber-400 border border-amber-500/30">
            {t.eventsMod.statusPending}
          </span>
        );
      case 'REJECTED':
        return (
          <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-rose-500/20 text-rose-400 border border-rose-500/30">
            {t.eventsMod.statusRejected}
          </span>
        );
      case 'COMPLETED':
        return (
          <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-gray-500/20 text-gray-400 border border-gray-500/30">
            {t.eventsMod.statusCompleted}
          </span>
        );
      default:
        return null;
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-black/75 backdrop-blur-sm overflow-y-auto">
      <div 
        className="relative w-full max-w-5xl bg-zinc-900 border border-zinc-800 rounded-2xl shadow-2xl overflow-hidden my-6 text-white flex flex-col max-h-[90vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="p-5 border-b border-zinc-800 flex items-center justify-between bg-zinc-950/60">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-600/20 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
              <Trophy size={20} />
            </div>
            <div>
              <h2 className="text-lg font-bold text-white">{t.eventsMod.adminTitle}</h2>
              <p className="text-xs text-zinc-400">{t.eventsMod.adminSubtitle}</p>
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label={t.eventsMod.close}
            className="p-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-300 hover:text-white transition"
          >
            <X size={20} />
          </button>
        </div>

        {/* Filters & Search Toolbar */}
        <div className="p-4 border-b border-zinc-800/80 bg-zinc-900/90 flex flex-wrap items-center justify-between gap-3">
          {/* Status Tabs */}
          <div className="flex items-center gap-1.5 p-1 bg-zinc-950 rounded-xl border border-zinc-800 overflow-x-auto text-xs">
            {[
              { id: 'ALL', label: t.eventsMod.filterAll, count: counts.total },
              { id: 'PENDING', label: t.eventsMod.statusPending, count: counts.pending },
              { id: 'APPROVED', label: t.eventsMod.statusApproved, count: counts.approved },
              { id: 'REJECTED', label: t.eventsMod.statusRejected, count: counts.rejected },
              { id: 'COMPLETED', label: t.eventsMod.statusCompleted, count: counts.completed },
            ].map((tab) => (
              <button
                key={tab.id}
                onClick={() => setStatusFilter(tab.id)}
                className={`px-3 py-1.5 rounded-lg font-medium whitespace-nowrap transition flex items-center gap-1.5 ${
                  statusFilter === tab.id
                    ? 'bg-emerald-600 text-white shadow-xs'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <span>{tab.label}</span>
                {tab.count !== undefined && (
                  <span
                    className={`px-1.5 py-0.5 text-[10px] font-bold rounded-full ${
                      statusFilter === tab.id
                        ? 'bg-emerald-700 text-white'
                        : tab.id === 'PENDING' && tab.count > 0
                        ? 'bg-amber-500/20 text-amber-400 border border-amber-500/30'
                        : 'bg-zinc-800 text-zinc-400'
                    }`}
                  >
                    {tab.count}
                  </span>
                )}
              </button>
            ))}
          </div>

          {/* Search Input & Refresh */}
          <div className="flex items-center gap-2 flex-1 max-w-sm ml-auto">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder={t.eventsMod.searchPlaceholder}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full bg-zinc-950 border border-zinc-800 rounded-xl pl-9 pr-3 py-1.5 text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-emerald-500 transition"
              />
            </div>
            <button
              onClick={fetchEvents}
              disabled={loading}
              className="p-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-300 transition"
              title={t.eventsMod.refreshListTitle}
            >
              <RefreshCw size={16} className={loading ? 'animate-spin' : ''} />
            </button>
          </div>
        </div>

        {/* Content Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-3">
          {loading ? (
            <div className="py-20 flex flex-col items-center justify-center gap-3">
              <Loader2 className="w-8 h-8 text-emerald-500 animate-spin" />
              <span className="text-zinc-400 text-xs">{t.eventsMod.loadingTournaments}</span>
            </div>
          ) : error ? (
            <div className="py-16 px-4 text-center flex flex-col items-center justify-center gap-3">
              <div className="w-12 h-12 rounded-2xl bg-rose-500/10 border border-rose-500/20 flex items-center justify-center text-rose-400">
                <AlertCircle size={24} />
              </div>
              <div className="text-sm font-bold text-white">{t.eventsMod.accessRestricted}</div>
              <p className="text-xs text-zinc-400 max-w-sm leading-relaxed">
                {error}
              </p>
            </div>
          ) : filteredEvents.length === 0 ? (
            <div className="py-20 text-center text-zinc-500 text-sm">
              {t.eventsMod.noEventsFiltered}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3">
              {filteredEvents.map((ev) => (
                <div
                  key={ev.id}
                  className="p-4 rounded-xl bg-zinc-800/40 border border-zinc-800 hover:border-zinc-700 transition flex flex-col md:flex-row md:items-center justify-between gap-4"
                >
                  {/* Left: Info */}
                  <div className="space-y-2 flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      {getStatusBadge(ev.status)}
                      <h3 
                        onClick={() => onOpenEventDetail && onOpenEventDetail(ev)}
                        className="text-base font-bold text-white hover:text-emerald-400 cursor-pointer transition truncate"
                      >
                        {ev.title}
                      </h3>
                      {ev.organization && (
                        <span className="text-xs px-2 py-0.5 rounded-md bg-zinc-800 text-zinc-400 border border-zinc-700">
                          {ev.organization}
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-y-1 gap-x-4 text-xs text-zinc-400">
                      <div className="flex items-center gap-1 text-zinc-300">
                        <Calendar size={14} className="text-emerald-400" />
                        <span>{ev.date ? formatShortDate(ev.date, lang) : ''}</span>
                      </div>
                      <div className="flex items-center gap-1 text-zinc-300">
                        <Clock size={14} className="text-emerald-400" />
                        <span>{ev.start_time} — {ev.end_time}</span>
                      </div>
                      <div className="flex items-center gap-1 text-zinc-300">
                        <MapPin size={14} className="text-emerald-400" />
                        <span>{ev.ground?.name || t.eventsMod.groundNotSelected}</span>
                      </div>
                      <div className="flex items-center gap-1 text-zinc-300">
                        <Phone size={14} className="text-emerald-400" />
                        <span>{ev.contact_name} ({ev.contact_phone})</span>
                      </div>
                      <button
                        onClick={() => setViewingParticipantsEvent(ev)}
                        className="flex items-center gap-1 text-emerald-400 hover:underline font-semibold"
                      >
                        <Users size={14} />
                        <span>{formatTemplate(t.eventsMod.participantsCount, { count: ev.participants?.length || 0 })}</span>
                      </button>
                    </div>

                    {ev.description && (
                      <p className="text-xs text-zinc-400 line-clamp-1 italic">
                        {ev.description}
                      </p>
                    )}
                  </div>

                  {/* Right: Actions */}
                  <div className="flex flex-wrap items-center gap-2 shrink-0 self-start md:self-center">
                    {ev.status === 'PENDING' && (
                      <>
                        <button
                          onClick={() => handleQuickStatusChange(ev.id, 'APPROVED')}
                          disabled={actionLoading === ev.id}
                          className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-xs transition flex items-center gap-1 shadow-xs"
                        >
                          <Check size={14} />
                          <span>{t.eventsMod.approveBtn}</span>
                        </button>
                        <button
                          onClick={() => handleQuickStatusChange(ev.id, 'REJECTED')}
                          disabled={actionLoading === ev.id}
                          className="px-3 py-1.5 rounded-lg bg-rose-600/80 hover:bg-rose-600 text-white font-semibold text-xs transition flex items-center gap-1"
                        >
                          <X size={14} />
                          <span>{t.eventsMod.rejectBtn}</span>
                        </button>
                      </>
                    )}

                    {ev.status === 'APPROVED' && (
                      <button
                        onClick={() => handleQuickStatusChange(ev.id, 'COMPLETED')}
                        disabled={actionLoading === ev.id}
                        className="px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-300 font-semibold text-xs transition"
                      >
                        {t.eventsMod.completeBtn}
                      </button>
                    )}

                    <button
                      onClick={() => handleStartEdit(ev)}
                      className="p-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-300 hover:text-white transition"
                      title={t.eventsMod.editParamsTitle}
                    >
                      <Edit3 size={15} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Modal: Edit Event */}
        {editingEvent && (
          <div 
            className="fixed inset-0 z-60 flex items-center justify-center p-4 bg-black/80 backdrop-blur-xs"
            onClick={() => !editSaving && setEditingEvent(null)}
          >
            <div 
              className="w-full max-w-lg bg-zinc-900 border border-zinc-700 rounded-2xl p-6 text-white space-y-4 shadow-2xl max-h-[90vh] overflow-y-auto"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between border-b border-zinc-800 pb-3">
                <h3 className="font-bold text-base text-white">{t.eventsMod.editModalTitle}</h3>
                <button
                  type="button"
                  disabled={editSaving}
                  onClick={() => setEditingEvent(null)}
                  aria-label={t.eventsMod.close}
                  className="p-1 rounded-lg hover:bg-zinc-800 text-zinc-400 hover:text-white"
                >
                  <X size={18} />
                </button>
              </div>

              {editError && (
                <div className="p-3 bg-rose-500/10 border border-rose-500/30 rounded-xl text-rose-400 text-xs flex items-center gap-2">
                  <AlertCircle size={16} />
                  <span>{editError}</span>
                </div>
              )}

              <form onSubmit={handleSaveEdit} className="space-y-4">
                {/* Event Summary Card */}
                <div className="bg-zinc-950/70 border border-zinc-800 rounded-xl p-3 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-xs text-zinc-400">{t.eventsMod.eventTitleLabel}</div>
                      <div className="text-sm font-bold text-white">{editingEvent.title}</div>
                    </div>
                    {editingEvent.organization && (
                      <span className="px-2 py-0.5 rounded text-[10px] font-medium bg-zinc-800 text-zinc-300">
                        {editingEvent.organization}
                      </span>
                    )}
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-xs text-zinc-400 pt-1 border-t border-zinc-800/60">
                    <div>{t.eventsMod.contactLabel}: <span className="text-zinc-200 font-medium">{editingEvent.contact_name}</span></div>
                    <div>{t.eventsMod.phoneShortLabel}: <span className="text-zinc-200 font-medium">{editingEvent.contact_phone}</span></div>
                  </div>
                  {editingEvent.description && (
                    <div className="text-xs text-zinc-400 pt-1 border-t border-zinc-800/60">
                      {t.eventsMod.descriptionShortLabel}: <span className="text-zinc-300">{editingEvent.description}</span>
                    </div>
                  )}
                </div>

                {/* Ground Select */}
                <div>
                  <label className="text-xs text-zinc-400 block mb-1">{t.eventsMod.sportGroundLabel}</label>
                  <select
                    value={editGroundId}
                    onChange={(e) => setEditGroundId(e.target.value)}
                    className="w-full bg-zinc-950 border border-zinc-800 rounded-xl p-2.5 text-xs text-white focus:outline-none focus:border-emerald-500"
                  >
                    {venues.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.title} ({localizeSportName(v.sport, lang)})
                      </option>
                    ))}
                  </select>
                </div>

                {/* Date */}
                <div className="min-w-0">
                  <label className="text-xs text-zinc-400 block mb-1">{t.eventsMod.eventDateLabel}</label>
                  <LocalizedDateInput
                    value={editDate}
                    onChange={(e) => setEditDate(e.target.value)}
                    currentLang={lang}
                    required
                    className="min-h-[44px] h-auto md:h-auto md:min-h-0 bg-zinc-950 border-zinc-800 rounded-xl p-2.5 text-base md:text-xs text-white shadow-none focus-within:border-emerald-500 focus-within:ring-0"
                    displayClassName="text-white"
                    iconClassName="text-zinc-400"
                  />
                </div>

                {/* Time Range */}
                <div className="grid grid-cols-2 gap-3 min-w-0">
                  <div className="min-w-0">
                    <label className="text-xs text-zinc-400 block mb-1">{t.eventsMod.startTimeLabel}</label>
                    <input
                      type="time"
                      value={editStartTime}
                      onChange={(e) => setEditStartTime(e.target.value)}
                      className="w-full min-w-0 max-w-full box-border appearance-none min-h-[44px] md:min-h-0 bg-zinc-950 border border-zinc-800 rounded-xl p-2.5 text-base md:text-xs text-white text-left focus:outline-none focus:border-emerald-500"
                      required
                    />
                  </div>
                  <div className="min-w-0">
                    <label className="text-xs text-zinc-400 block mb-1">{t.eventsMod.endTimeLabel}</label>
                    <input
                      type="time"
                      value={editEndTime}
                      onChange={(e) => setEditEndTime(e.target.value)}
                      className="w-full min-w-0 max-w-full box-border appearance-none min-h-[44px] md:min-h-0 bg-zinc-950 border border-zinc-800 rounded-xl p-2.5 text-base md:text-xs text-white text-left focus:outline-none focus:border-emerald-500"
                      required
                    />
                  </div>
                </div>

                {/* Status */}
                <div>
                  <label className="text-xs text-zinc-400 block mb-1">{t.eventsMod.applicationStatusLabel}</label>
                  <select
                    value={editStatus}
                    onChange={(e) => setEditStatus(e.target.value as any)}
                    className="w-full bg-zinc-950 border border-zinc-800 rounded-xl p-2.5 text-xs text-white focus:outline-none focus:border-emerald-500"
                  >
                    <option value="PENDING">{t.eventsMod.statusOptionPending}</option>
                    <option value="APPROVED">{t.eventsMod.statusOptionApproved}</option>
                    <option value="REJECTED">{t.eventsMod.statusOptionRejected}</option>
                    <option value="COMPLETED">{t.eventsMod.statusOptionCompleted}</option>
                  </select>
                </div>

                {/* Branding Block */}
                <div className="p-3 bg-zinc-950/60 border border-zinc-800 rounded-xl space-y-3">
                  <div className="text-xs font-semibold text-zinc-300 flex items-center gap-1.5">
                    <ImageIcon size={14} className="text-emerald-400" />
                    <span>{t.eventsMod.brandingTitle}</span>
                  </div>

                  {/* Logo Upload */}
                  <div>
                    <label className="text-[11px] text-zinc-400 block mb-1">{t.eventsMod.logoLabel}</label>
                    <div className="flex items-center gap-3">
                      {editLogoUrl ? (
                        <div className="relative w-12 h-12 rounded-xl overflow-hidden border border-zinc-700 bg-zinc-900 shrink-0">
                          <img src={editLogoUrl} alt={t.eventsMod.logoAlt} className="w-full h-full object-cover" />
                          <button
                            type="button"
                            onClick={() => setEditLogoUrl('')}
                            className="absolute inset-0 bg-black/60 opacity-0 hover:opacity-100 flex items-center justify-center text-rose-400 transition"
                            title={t.eventsMod.deleteTitle}
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      ) : (
                        <div className="w-12 h-12 rounded-xl border border-dashed border-zinc-700 flex items-center justify-center text-zinc-500 shrink-0">
                          <Trophy size={18} />
                        </div>
                      )}
                      <label className="flex-1 cursor-pointer">
                        <div className="flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl border border-dashed border-zinc-700 hover:border-emerald-500/60 bg-zinc-900/50 hover:bg-zinc-900 text-zinc-300 hover:text-white text-xs transition">
                          <Upload size={13} />
                          <span>{t.eventsMod.uploadLogo}</span>
                        </div>
                        <input
                          type="file"
                          accept="image/*"
                          onChange={handleLogoFileChange}
                          className="hidden"
                        />
                      </label>
                    </div>
                  </div>

                  {/* Banner Upload */}
                  <div>
                    <label className="text-[11px] text-zinc-400 block mb-1">{t.eventsMod.bannerLabel}</label>
                    {editBannerUrl ? (
                      <div className="relative w-full h-24 rounded-xl overflow-hidden border border-zinc-700 bg-zinc-900 mb-2">
                        <img src={editBannerUrl} alt={t.eventsMod.bannerAlt} className="w-full h-full object-cover" />
                        <button
                          type="button"
                          onClick={() => setEditBannerUrl('')}
                          className="absolute top-2 right-2 p-1 rounded-lg bg-black/70 hover:bg-rose-500 text-white transition"
                          title={t.eventsMod.deleteBannerTitle}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    ) : null}
                    <label className="cursor-pointer block">
                      <div className="flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl border border-dashed border-zinc-700 hover:border-emerald-500/60 bg-zinc-900/50 hover:bg-zinc-900 text-zinc-300 hover:text-white text-xs transition">
                        <Upload size={13} />
                        <span>{editBannerUrl ? t.eventsMod.replaceBanner : t.eventsMod.uploadBanner}</span>
                      </div>
                      <input
                        type="file"
                        accept="image/*"
                        onChange={handleBannerFileChange}
                        className="hidden"
                      />
                    </label>
                  </div>
                </div>

                {/* Invite link if invite_code exists */}
                {editingEvent.invite_code && (
                  <div className="p-3 bg-zinc-950/60 border border-zinc-800 rounded-xl space-y-1.5">
                    <label className="text-[11px] text-zinc-400 block">{t.eventsMod.inviteLinkLabel}</label>
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        readOnly
                        value={`${window.location.origin}/events/${editingEvent.id}/join?code=${editingEvent.invite_code}`}
                        className="flex-1 bg-zinc-900 border border-zinc-800 rounded-xl px-2.5 py-1.5 text-xs text-zinc-300 select-all font-mono"
                      />
                      <button
                        type="button"
                        onClick={() => handleCopyInviteLink(editingEvent.invite_code, editingEvent.id)}
                        className="px-3 py-1.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 hover:text-white text-xs flex items-center gap-1 shrink-0 transition"
                      >
                        {copiedLink ? <CheckCircle2 size={14} className="text-emerald-400" /> : <Copy size={14} />}
                        <span>{copiedLink ? t.eventsMod.copied : t.eventsMod.copy}</span>
                      </button>
                    </div>
                  </div>
                )}

                {/* Quick Moderation Actions & Buttons */}
                <div className="pt-2 flex flex-col gap-2">
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={editSaving}
                      onClick={() => handleSaveEdit(undefined, 'REJECTED')}
                      className="py-2 px-3 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-400 text-xs font-semibold transition"
                    >
                      {t.eventsMod.rejectApplication}
                    </button>
                    <button
                      type="button"
                      disabled={editSaving}
                      onClick={() => handleSaveEdit(undefined, 'APPROVED')}
                      className="py-2 px-3 rounded-xl bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 text-emerald-400 text-xs font-semibold transition"
                    >
                      {t.eventsMod.approveApplication}
                    </button>
                  </div>

                  <div className="flex items-center justify-end gap-2 pt-1 border-t border-zinc-800">
                    <button
                      type="button"
                      disabled={editSaving}
                      onClick={() => setEditingEvent(null)}
                      className="px-4 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-xs font-semibold"
                    >
                      {t.eventsMod.cancel}
                    </button>
                    <button
                      type="submit"
                      disabled={editSaving}
                      className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition flex items-center gap-1.5"
                    >
                      {editSaving ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}
                      <span>{t.eventsMod.saveChanges}</span>
                    </button>
                  </div>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* Modal: View & Remove Participants */}
        {viewingParticipantsEvent && (
          <div 
            className="fixed inset-0 z-60 flex items-center justify-center p-4 bg-black/80 backdrop-blur-xs"
            onClick={() => setViewingParticipantsEvent(null)}
          >
            <div 
              className="w-full max-w-md bg-zinc-900 border border-zinc-700 rounded-2xl p-5 text-white space-y-4 shadow-2xl max-h-[80vh] overflow-y-auto"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between border-b border-zinc-800 pb-3">
                <div>
                  <h3 className="font-bold text-sm text-white">{t.eventsMod.participantsModalTitle}</h3>
                  <div className="text-xs text-zinc-400 truncate max-w-xs">{viewingParticipantsEvent.title}</div>
                </div>
                <button
                  onClick={() => setViewingParticipantsEvent(null)}
                  aria-label={t.eventsMod.close}
                  className="p-1 rounded-lg hover:bg-zinc-800 text-zinc-400 hover:text-white"
                >
                  <X size={18} />
                </button>
              </div>

              <div className="space-y-2">
                {viewingParticipantsEvent.participants && viewingParticipantsEvent.participants.length > 0 ? (
                  viewingParticipantsEvent.participants.map((p) => (
                    <div
                      key={p.id}
                      className="p-3 rounded-xl bg-zinc-800/60 border border-zinc-800 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-bold text-white truncate">
                          {p.user?.full_name || t.eventsMod.participantFallback}
                        </div>
                        <div className="text-[11px] text-zinc-400">
                          {p.user?.phone_number || t.eventsMod.phoneHidden}
                        </div>
                        <div className="text-[10px] text-zinc-500">
                          {formatTemplate(t.eventsMod.joinedAtDate, {
                            date: formatShortDate(p.joined_at, lang),
                          })}
                        </div>
                      </div>

                      <button
                        onClick={() => handleRemoveParticipant(viewingParticipantsEvent.id, p.user_id)}
                        disabled={actionLoading === `${viewingParticipantsEvent.id}-${p.user_id}`}
                        className="p-2 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 border border-rose-500/20 transition shrink-0"
                        title={t.eventsMod.removeParticipantTitle}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  ))
                ) : (
                  <div className="py-8 text-center text-zinc-500 text-xs">
                    {t.eventsMod.noParticipantsAdmin}
                  </div>
                )}
              </div>

              <div className="pt-2 flex justify-end">
                <button
                  onClick={() => setViewingParticipantsEvent(null)}
                  className="px-4 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-xs font-semibold"
                >
                  {t.eventsMod.close}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
