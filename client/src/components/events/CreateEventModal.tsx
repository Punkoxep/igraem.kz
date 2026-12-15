/**
 * @file CreateEventModal.tsx
 * @description Модальное окно подачи публичной заявки на организацию спортивного мероприятия / турнира.
 */

import React, { useState } from 'react';
import { X, Trophy, Calendar, Clock, MapPin, User, Phone, Building, FileText, AlertCircle, CheckCircle2, Loader2 } from 'lucide-react';
import { Venue } from '../../types';
import { api, SportEvent, UserProfile } from '../../services/api';
import {
  extractKzPhoneDigits,
  formatKazakhstanPhoneDigits,
  handlePhoneChange,
  handlePhoneKeyDown,
} from '../../utils/phoneMask';
import { useLanguage } from '../../i18n/LanguageContext';
import { localizeSportName, localizeApiError } from '../../i18n/helpers';

/**
 * Пропсы модального окна подачи заявки на организацию мероприятия.
 */
interface CreateEventModalProps {
  /** Флаг видимости модального окна */
  isOpen: boolean;
  /** Обработчик закрытия окна */
  onClose: () => void;
  /** Предвыбранная площадка, если модалка открыта со страницы корта */
  venue: Venue | null;
  /** Полный список доступных площадок для селектора */
  venues: Venue[];
  /** Дата по умолчанию в формате YYYY-MM-DD */
  defaultDateStr?: string;
  /** Данные профиля авторизованного пользователя для автозаполнения контактов */
  userProfile?: UserProfile | null;
  /** Коллбэк при успешном создании заявки */
  onSuccess?: (event: SportEvent) => void;
}

/**
 * Упрощенная публичная форма подачи заявки на организацию мероприятия / турнира.
 * 
 * Особенности:
 * 1. Исключены тяжелые поля загрузки файлов (логотип/баннер настраиваются администратором при модерации).
 * 2. Оставлены только ключевые реквизиты: название, компания/организация, ФИО и телефон организатора,
 *    выбор корта, дата, временной диапазон и описание.
 * 3. Создает мероприятие со статусом `PENDING`, отправляя его в панель модерации (`AdminEventsModal`).
 */
export const CreateEventModal: React.FC<CreateEventModalProps> = ({
  isOpen,
  onClose,
  venue,
  venues,
  defaultDateStr,
  userProfile,
  onSuccess,
}) => {
  const { t, lang } = useLanguage();

  if (!isOpen) return null;

  const [groundId, setGroundId] = useState<string>(venue?.id || (venues[0]?.id || ''));
  const [title, setTitle] = useState('');
  const [organization, setOrganization] = useState('');
  const [contactName, setContactName] = useState(userProfile?.full_name || '');
  const [contactPhoneDigits, setContactPhoneDigits] = useState(() => extractKzPhoneDigits(userProfile?.phone_number || ''));
  const [date, setDate] = useState(defaultDateStr || new Date().toISOString().split('T')[0]);
  const [startTime, setStartTime] = useState('10:00');
  const [endTime, setEndTime] = useState('18:00');
  const [description, setDescription] = useState('');

  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);

    if (!title.trim()) {
      setError(t.eventsMod.validationTitleRequired);
      return;
    }
    if (!contactName.trim() || !contactPhoneDigits.trim()) {
      setError(t.eventsMod.validationContactRequired);
      return;
    }
    if (!groundId) {
      setError(t.eventsMod.validationGroundRequired);
      return;
    }
    if (!date) {
      setError(t.eventsMod.validationDateRequired);
      return;
    }
    if (startTime >= endTime) {
      setError(t.eventsMod.validationEndAfterStart);
      return;
    }

    const fullContactPhone = contactPhoneDigits.length >= 10 ? `+7 ${formatKazakhstanPhoneDigits(contactPhoneDigits)}` : `+7 ${contactPhoneDigits}`;

    setIsLoading(true);
    try {
      const res = await api.applyForEvent({
        title: title.trim(),
        organization: organization.trim() || undefined,
        contact_name: contactName.trim(),
        contact_phone: fullContactPhone,
        ground_id: groundId,
        date,
        start_time: startTime,
        end_time: endTime,
        description: description.trim() || undefined,
      });

      if (res.success && res.data) {
        setSuccessMsg(t.eventsMod.createSuccessMsg);
        setTimeout(() => {
          if (onSuccess && res.data) {
            onSuccess(res.data);
          }
          onClose();
        }, 1800);
      } else {
        setError(localizeApiError(res.message, lang, t.eventsMod.createSubmitError));
      }
    } catch (err: any) {
      setError(localizeApiError(err.message, lang, t.eventsMod.createNetworkError));
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 animate-fade-in overflow-y-auto">
      <div
        className="w-full max-w-[500px] bg-white border border-slate-100 rounded-3xl p-5 sm:p-6 shadow-2xl space-y-4 my-auto animate-scale-up text-slate-900"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-2xl bg-amber-100 text-amber-600 flex items-center justify-center shadow-xs">
              <Trophy className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-extrabold text-slate-900">{t.eventsMod.createTitle}</h2>
              <p className="text-xs text-slate-500">{t.eventsMod.createSubtitle}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t.eventsMod.close}
            className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-500 hover:text-slate-900 flex items-center justify-center transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {error && (
          <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-700 font-semibold flex items-center gap-2 animate-fade-in">
            <AlertCircle className="w-4 h-4 text-rose-500 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {successMsg && (
          <div className="p-3 bg-[#E8F8F0] border border-[#00B050]/40 rounded-xl text-xs text-[#009644] font-bold flex items-center gap-2 animate-fade-in">
            <CheckCircle2 className="w-4 h-4 text-[#00B050] shrink-0" />
            <span>{successMsg}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3.5 max-h-[70vh] overflow-y-auto pr-1">
          {/* Название турнира */}
          <div>
            <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-1">
              {t.eventsMod.createTitleFieldLabel}
            </label>
            <div className="relative">
              <Trophy className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                required
                placeholder={t.eventsMod.createTitlePlaceholder}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full pl-9 pr-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 outline-none focus:border-[#00B050]"
              />
            </div>
          </div>

          {/* Организация */}
          <div>
            <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-1">
              {t.eventsMod.createOrgLabel}
            </label>
            <div className="relative">
              <Building className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder={t.eventsMod.createOrgPlaceholder}
                value={organization}
                onChange={(e) => setOrganization(e.target.value)}
                className="w-full pl-9 pr-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 outline-none focus:border-[#00B050]"
              />
            </div>
          </div>

          {/* Контактное лицо и Телефон */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-1">
                {t.eventsMod.createContactNameLabel}
              </label>
              <div className="relative">
                <User className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  required
                  placeholder={t.eventsMod.createContactNamePlaceholder}
                  value={contactName}
                  onChange={(e) => setContactName(e.target.value)}
                  className="w-full pl-9 pr-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 outline-none focus:border-[#00B050]"
                />
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-1">
                {t.eventsMod.createPhoneLabel}
              </label>
              <div className="flex items-center bg-slate-50 border border-slate-200 focus-within:border-[#00B050] focus-within:ring-1 focus-within:ring-[#00B050] rounded-xl overflow-hidden transition-all shadow-xs">
                <div className="flex items-center gap-1.5 px-3 py-2.5 bg-slate-100 border-r border-slate-200 shrink-0 select-none">
                  <span className="text-sm leading-none">🇰🇿</span>
                  <span className="text-xs font-bold text-slate-800">+7</span>
                </div>
                <input
                  type="tel"
                  inputMode="tel"
                  required
                  placeholder="(700) 000-00-00"
                  value={formatKazakhstanPhoneDigits(contactPhoneDigits)}
                  onChange={(e) => handlePhoneChange(e, setContactPhoneDigits)}
                  onKeyDown={(e) => handlePhoneKeyDown(e, contactPhoneDigits, setContactPhoneDigits)}
                  className="w-full px-3 py-2.5 bg-transparent text-xs font-semibold text-slate-800 outline-none font-mono placeholder:text-slate-400 placeholder:font-normal"
                />
              </div>
            </div>
          </div>

          {/* Выбор площадки */}
          <div>
            <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-1">
              {t.eventsMod.createGroundLabel}
            </label>
            <div className="relative">
              <MapPin className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <select
                value={groundId}
                onChange={(e) => setGroundId(e.target.value)}
                className="w-full pl-9 pr-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 outline-none focus:border-[#00B050]"
              >
                {venues.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.title} ({v.sport === 'football' ? '⚽ ' : v.sport === 'basketball' ? '🏀 ' : ''}{localizeSportName(v.sport, lang)}) — {v.address}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Дата и Диапазон времени (БЕЗ 3-ЧАСОВОГО ОГРАНИЧЕНИЯ) */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 min-w-0">
            <div className="min-w-0">
              <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-1">
                {t.eventsMod.createDateLabel}
              </label>
              <div className="relative min-w-0">
                <Calendar className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="date"
                  required
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  className="w-full min-w-0 max-w-full box-border appearance-none min-h-[44px] md:min-h-0 pl-9 pr-2 py-2 bg-slate-50 border border-slate-200 rounded-xl text-base md:text-xs font-semibold text-slate-800 text-left outline-none focus:border-[#00B050]"
                />
              </div>
            </div>

            <div className="min-w-0">
              <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-1">
                {t.eventsMod.createStartLabel}
              </label>
              <div className="relative min-w-0">
                <Clock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="time"
                  required
                  value={startTime}
                  onChange={(e) => setStartTime(e.target.value)}
                  className="w-full min-w-0 max-w-full box-border appearance-none min-h-[44px] md:min-h-0 pl-9 pr-2 py-2 bg-slate-50 border border-slate-200 rounded-xl text-base md:text-xs font-semibold text-slate-800 text-left outline-none focus:border-[#00B050]"
                />
              </div>
            </div>

            <div className="min-w-0">
              <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-1">
                {t.eventsMod.createEndLabel}
              </label>
              <div className="relative min-w-0">
                <Clock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="time"
                  required
                  value={endTime}
                  onChange={(e) => setEndTime(e.target.value)}
                  className="w-full min-w-0 max-w-full box-border appearance-none min-h-[44px] md:min-h-0 pl-9 pr-2 py-2 bg-slate-50 border border-slate-200 rounded-xl text-base md:text-xs font-semibold text-slate-800 text-left outline-none focus:border-[#00B050]"
                />
              </div>
            </div>
          </div>

          <p className="text-[11px] text-amber-700 bg-amber-50/80 p-2.5 rounded-xl border border-amber-200/60 font-medium">
            {t.eventsMod.createLimitHint}
          </p>

          {/* Описание / Регламент */}
          <div>
            <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-1">
              {t.eventsMod.createDescriptionLabel}
            </label>
            <div className="relative">
              <FileText className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
              <textarea
                rows={3}
                placeholder={t.eventsMod.createDescriptionPlaceholder}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-800 outline-none focus:border-[#00B050]"
              />
            </div>
          </div>

          {/* Buttons */}
          <div className="pt-2 flex items-center gap-2">
            <button
              type="button"
              disabled={isLoading}
              onClick={onClose}
              className="flex-1 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold py-3 rounded-xl text-xs transition-colors cursor-pointer"
            >
              {t.eventsMod.cancel}
            </button>
            <button
              type="submit"
              disabled={isLoading}
              className="flex-1 bg-[#00B050] hover:bg-[#009644] text-white font-bold py-3 rounded-xl text-xs transition-all flex items-center justify-center gap-1.5 shadow-xs cursor-pointer"
            >
              {isLoading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>{t.eventsMod.submitting}</span>
                </>
              ) : (
                <>
                  <Trophy className="w-4 h-4" />
                  <span>{t.eventsMod.submitApplication}</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
