/**
 * @file CreateLobbyModal.tsx
 * @description Модальное окно создания сбора игроков (PickupLobby): компактная адаптивная верстка,
 * геокодинг адреса на карте, санитария ввода (SQLi & XSS защита) и фиксация шапки/футера.
 */

import React, { useState, useEffect } from 'react';
import {
  X,
  MapPin,
  Clock,
  Calendar,
  Users,
  Copy,
  Check,
  AlertCircle,
  Loader2,
  Navigation,
} from 'lucide-react';
import { Venue, PickupLobby, SkillLevel } from '../../types';
import { api } from '../../services/api';
import { sanitizeAndValidateInput } from '../../utils/sanitize';
import { isGenericAddress } from '../../utils/geo';

interface CreateLobbyModalProps {
  isOpen: boolean;
  isPickingOnMap?: boolean;
  onClose: () => void;
  venues: Venue[];
  selectedVenue?: Venue | null;
  defaultDateStr?: string;
  customPoint?: { lat: number; lng: number; address?: string } | null;
  onPickOnMap?: () => void;
  onSuccess: (lobby: PickupLobby, inviteLink: string) => void;
}

const SPORT_OPTIONS = [
  { id: 'football', label: 'Футбол', emoji: '⚽' },
  { id: 'basketball', label: 'Баскетбол', emoji: '🏀' },
  { id: 'volleyball', label: 'Волейбол', emoji: '🏐' },
  { id: 'tennis', label: 'Теннис', emoji: '🎾' },
  { id: 'other', label: 'Другое', emoji: '🏆' },
];

const SKILL_LEVELS: { id: SkillLevel; label: string; desc: string }[] = [
  { id: 'ANY', label: 'Любой', desc: 'Рады всем' },
  { id: 'BEGINNER', label: 'Новички', desc: 'Без давления' },
  { id: 'AMATEUR', label: 'Любители', desc: 'Базовый пас' },
  { id: 'PRO', label: 'Профи', desc: 'Высокий темп' },
];

export const CreateLobbyModal: React.FC<CreateLobbyModalProps> = ({
  isOpen,
  isPickingOnMap = false,
  onClose,
  venues,
  selectedVenue,
  defaultDateStr,
  customPoint,
  onPickOnMap,
  onSuccess,
}) => {
  if (!isOpen) return null;

  const todayStr = new Date().toISOString().split('T')[0];

  const [locationMode, setLocationMode] = useState<'VENUE' | 'CUSTOM'>(
    customPoint ? 'CUSTOM' : (selectedVenue ? 'VENUE' : 'VENUE')
  );

  const [groundId, setGroundId] = useState<string>(selectedVenue?.id || venues[0]?.id || '');
  const [customAddress, setCustomAddress] = useState<string>('');
  const [customLat, setCustomLat] = useState<number | null>(customPoint?.lat || null);
  const [customLng, setCustomLng] = useState<number | null>(customPoint?.lng || null);

  const [sportType, setSportType] = useState<string>(
    selectedVenue?.sport === 'basketball' ? 'basketball' : 'football'
  );
  const [customSportName, setCustomSportName] = useState<string>('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [skillLevel, setSkillLevel] = useState<SkillLevel>('ANY');
  const [date, setDate] = useState(defaultDateStr || todayStr);
  const [startTime, setStartTime] = useState('19:00');
  const [endTime, setEndTime] = useState('21:00');
  const [targetPlayers, setTargetPlayers] = useState<number>(10);

  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Validation feedback
  const [titleTouched, setTitleTouched] = useState(false);
  const [addressTouched, setAddressTouched] = useState(false);
  const [descTouched, setDescTouched] = useState(false);

  // Success view state
  const [createdLobby, setCreatedLobby] = useState<PickupLobby | null>(null);
  const [inviteLink, setInviteLink] = useState<string>('');
  const [copied, setCopied] = useState(false);

  const resetForm = () => {
    setLocationMode(selectedVenue ? 'VENUE' : 'VENUE');
    setGroundId(selectedVenue?.id || venues[0]?.id || '');
    setCustomAddress('');
    setCustomLat(null);
    setCustomLng(null);
    setSportType(selectedVenue?.sport === 'basketball' ? 'basketball' : 'football');
    setCustomSportName('');
    setTitle('');
    setDescription('');
    setSkillLevel('ANY');
    setDate(defaultDateStr || todayStr);
    setStartTime('19:00');
    setEndTime('21:00');
    setTargetPlayers(10);
    setError(null);
    setTitleTouched(false);
    setAddressTouched(false);
    setDescTouched(false);
    setCreatedLobby(null);
    setInviteLink('');
    setCopied(false);
  };

  const handleClose = () => {
    resetForm();
    onClose();
  };

  useEffect(() => {
    if (selectedVenue) {
      setGroundId(selectedVenue.id);
      setLocationMode('VENUE');
      if (selectedVenue.sport) setSportType(selectedVenue.sport);
    } else if (!customPoint) {
      setGroundId(venues[0]?.id || '');
    }
  }, [selectedVenue, venues, customPoint]);

  useEffect(() => {
    if (customPoint) {
      setCustomLat(customPoint.lat);
      setCustomLng(customPoint.lng);
      setLocationMode('CUSTOM');
      if (customPoint.address) {
        setCustomAddress(customPoint.address);
      }
    } else {
      setCustomLat(null);
      setCustomLng(null);
      setCustomAddress('');
      if (!selectedVenue) {
        setLocationMode('VENUE');
      }
    }
  }, [customPoint, selectedVenue]);

  useEffect(() => {
    if (isOpen && typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'default') {
      Notification.requestPermission().catch(() => {});
    }
  }, [isOpen]);

  // Real-time validations
  const titleValidation = sanitizeAndValidateInput(title, {
    fieldName: 'Название сбора',
    required: true,
    minLength: 3,
    maxLength: 80,
  });

  const addressValidation = sanitizeAndValidateInput(customAddress, {
    fieldName: 'Ориентир',
    required: false,
    maxLength: 120,
  });

  const descValidation = sanitizeAndValidateInput(description, {
    fieldName: 'Правила / комментарий',
    required: false,
    maxLength: 300,
  });

  const handleCopyLink = async () => {
    if (!inviteLink) return;
    try {
      await navigator.clipboard.writeText(inviteLink);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setTitleTouched(true);
    setAddressTouched(true);
    setDescTouched(true);

    if (!titleValidation.isValid) {
      setError(titleValidation.error || 'Проверьте название сбора');
      return;
    }

    if (sportType === 'other' && !customSportName.trim()) {
      setError('Укажите название вида спорта или активности');
      return;
    }

    if (locationMode === 'VENUE' && !groundId) {
      setError('Выберите площадку из списка');
      return;
    }

    if (locationMode === 'CUSTOM') {
      if (!customLat || !customLng) {
        setError('Укажите точку площадки на карте кликом по кнопке «На карте»');
        return;
      }
      if (!addressValidation.isValid) {
        setError(addressValidation.error || 'Проверьте поле ориентира');
        return;
      }
    }

    if (!descValidation.isValid) {
      setError(descValidation.error || 'Проверьте текст комментария');
      return;
    }

    if (startTime >= endTime) {
      setError('Время начала должно быть раньше времени окончания');
      return;
    }

    const startDateTime = new Date(`${date}T${startTime}:00`);
    const endDateTime = new Date(`${date}T${endTime}:00`);

    setIsLoading(true);

    let computedCustomAddress: string | null = null;
    if (locationMode === 'CUSTOM') {
      const userInput = addressValidation.sanitized?.trim() || '';
      if (userInput && !isGenericAddress(userInput)) {
        // Сохраняем именно тот текст, который утвердил пользователь в поле адреса/ориентира
        computedCustomAddress = userInput;
      } else if (customPoint?.address && !isGenericAddress(customPoint.address)) {
        computedCustomAddress = customPoint.address;
      } else if (customLat && customLng) {
        computedCustomAddress = `Координаты: ${customLat.toFixed(5)}, ${customLng.toFixed(5)}`;
      }
    }

    try {
      const res = await api.createLobby({
        sportType,
        customSportName: sportType === 'other' ? customSportName.trim() : null,
        title: titleValidation.sanitized,
        description: descValidation.sanitized || undefined,
        skillLevel,
        groundId: locationMode === 'VENUE' ? groundId : null,
        customLat: locationMode === 'CUSTOM' ? customLat : null,
        customLng: locationMode === 'CUSTOM' ? customLng : null,
        customAddress: computedCustomAddress,
        startTime: startDateTime.toISOString(),
        endTime: endDateTime.toISOString(),
        targetPlayers: Number(targetPlayers),
      });

      if (!res.success || !res.data) {
        throw new Error(res.message || 'Не удалось создать сбор игроков');
      }

      const generatedLink =
        res.inviteLink || `${window.location.origin}/game/invite/${res.data.inviteCode}`;

      setCreatedLobby(res.data);
      setInviteLink(generatedLink);
      onSuccess(res.data, generatedLink);
    } catch (err: any) {
      console.error('[CreateLobbyModal.handleSubmit]', err);
      setError(err.message || 'Ошибка создания сбора');
    } finally {
      setIsLoading(false);
    }
  };

  // SUCCESS SCREEN
  if (createdLobby) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-xs animate-fade-in">
        <div className="w-[95vw] max-w-lg max-h-[85dvh] bg-white rounded-2xl p-5 shadow-2xl border border-slate-100 flex flex-col items-center text-center overflow-y-auto">
          <div className="w-14 h-14 rounded-2xl bg-[#E8F8F0] border-2 border-[#00B050] flex items-center justify-center text-2xl mb-3 shrink-0">
            🎉
          </div>

          <h3 className="text-lg font-bold text-slate-900 mb-1">Сбор успешно создан!</h3>
          <p className="text-xs text-slate-500 mb-4">
            «{createdLobby.title}» • {createdLobby.targetPlayers} участников
          </p>

          <div className="w-full bg-slate-50 border border-slate-200 rounded-xl p-3 mb-4 text-left">
            <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block mb-1">
              Инвайт-ссылка для друзей:
            </span>
            <div className="flex items-center gap-2">
              <input
                type="text"
                readOnly
                value={inviteLink}
                className="flex-1 bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs font-mono text-slate-700 outline-hidden select-all"
              />
              <button
                type="button"
                onClick={handleCopyLink}
                className="shrink-0 px-3 py-1.5 bg-[#00B050] hover:bg-[#009643] text-white text-xs font-semibold rounded-lg flex items-center gap-1 transition-all shadow-xs active:scale-95 cursor-pointer"
              >
                {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? 'Скопировано' : 'Копировать'}
              </button>
            </div>
            <p className="text-[10px] text-slate-400 mt-1.5">
              Друзья по этой ссылке вступают сразу в команду без модерации!
            </p>
          </div>

          <button
            type="button"
            onClick={handleClose}
            className="w-full py-2.5 bg-slate-900 hover:bg-slate-800 text-white font-semibold rounded-xl text-xs sm:text-sm transition-all cursor-pointer"
          >
            Готово, перейти к игре
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      className={`fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-black/60 backdrop-blur-xs animate-fade-in ${
        isPickingOnMap ? 'hidden pointer-events-none' : ''
      }`}
    >
      <div className="relative w-[95vw] max-w-lg max-h-[85dvh] bg-white rounded-2xl shadow-2xl border border-slate-100 overflow-hidden my-auto flex flex-col">
        {/* Fixed Header */}
        <div className="shrink-0 px-4 py-3 border-b border-slate-100 flex items-center justify-between bg-white">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-[#E8F8F0] border border-[#00B050]/20 flex items-center justify-center text-base">
              👥
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-bold text-slate-900 leading-tight">Собрать игру / команду</h2>
              <p className="text-[11px] text-slate-500">Поиск игроков на матч или тренировку</p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Закрыть"
            title="Закрыть"
            className="w-7 h-7 rounded-full bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-500 hover:text-slate-700 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Form Body */}
        <form id="create-lobby-form" onSubmit={handleSubmit} className="flex-1 overflow-y-auto px-4 py-3 space-y-3 min-h-0 text-sm">
          {error && (
            <div className="p-2.5 bg-red-50 border border-red-200 rounded-xl flex items-start gap-2 text-xs text-red-700 animate-fade-in">
              <AlertCircle className="w-4 h-4 shrink-0 text-red-500 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {/* Sport Selection Pills */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Вид спорта</label>
            <div className="grid grid-cols-5 gap-1.5">
              {SPORT_OPTIONS.map((sport) => {
                const isSelected = sportType === sport.id;
                return (
                  <button
                    key={sport.id}
                    type="button"
                    onClick={() => setSportType(sport.id)}
                    className={`py-1.5 px-1 rounded-xl border flex flex-col items-center justify-center gap-0.5 transition-all text-center cursor-pointer ${
                      isSelected
                        ? 'bg-[#E8F8F0] border-[#00B050] text-[#00B050] font-bold shadow-2xs'
                        : 'bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-600 font-medium'
                    }`}
                  >
                    <span className="text-base leading-none">{sport.emoji}</span>
                    <span className="text-[10px] leading-tight truncate w-full">{sport.label}</span>
                  </button>
                );
              })}
            </div>

            {/* Custom Sport Input when "Другое" is selected */}
            {sportType === 'other' && (
              <div className="mt-2.5 animate-fade-in bg-slate-50 p-2.5 rounded-xl border border-slate-200">
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Название вида спорта или активности <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  value={customSportName}
                  onChange={(e) => setCustomSportName(e.target.value)}
                  placeholder="Например: Дрифт, Воркаут, Настольный теннис, Бег"
                  maxLength={50}
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:border-[#00B050] bg-white transition-all font-medium"
                />
              </div>
            )}
          </div>

          {/* Title */}
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-xs font-semibold text-slate-700">
                Название сбора <span className="text-red-500">*</span>
              </label>
              <span className={`text-[10px] ${title.length > 80 ? 'text-red-500 font-bold' : 'text-slate-400'}`}>
                {title.length}/80
              </span>
            </div>
            <input
              type="text"
              required
              maxLength={90}
              placeholder="Например: Дворовая заруба 5х5 или Ищем +2 в футзал"
              value={title}
              onBlur={() => setTitleTouched(true)}
              onChange={(e) => {
                setTitle(e.target.value);
                if (error) setError(null);
              }}
              className={`w-full px-3 py-2 bg-slate-50 border rounded-xl text-xs sm:text-sm text-slate-800 placeholder-slate-400 outline-hidden transition-all ${
                titleTouched && !titleValidation.isValid
                  ? 'border-red-400 bg-red-50/20 focus:border-red-500 ring-1 ring-red-400/30'
                  : 'border-slate-200 focus:bg-white focus:border-[#00B050] focus:ring-1 focus:ring-[#00B050]/20'
              }`}
            />
            {titleTouched && !titleValidation.isValid && (
              <p className="text-[11px] text-red-600 mt-1">{titleValidation.error}</p>
            )}
          </div>

          {/* Location Mode Toggle */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Место проведения
            </label>
            <div className="grid grid-cols-2 gap-1.5 mb-2">
              <button
                type="button"
                onClick={() => setLocationMode('VENUE')}
                className={`py-1.5 px-2.5 rounded-xl border text-xs font-semibold transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                  locationMode === 'VENUE'
                    ? 'bg-[#E8F8F0] border-[#00B050] text-[#00B050]'
                    : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                }`}
              >
                <MapPin className="w-3.5 h-3.5" />
                Стационарный корт
              </button>
              <button
                type="button"
                onClick={() => setLocationMode('CUSTOM')}
                className={`py-1.5 px-2.5 rounded-xl border text-xs font-semibold transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                  locationMode === 'CUSTOM'
                    ? 'bg-[#E8F8F0] border-[#00B050] text-[#00B050]'
                    : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                }`}
              >
                <Navigation className="w-3.5 h-3.5" />
                Своя локация / двор
              </button>
            </div>

            {locationMode === 'VENUE' ? (
              <div>
                <select
                  value={groundId}
                  onChange={(e) => setGroundId(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs sm:text-sm text-slate-800 focus:bg-white focus:border-[#00B050] focus:ring-1 focus:ring-[#00B050]/20 outline-hidden transition-all"
                >
                  {venues.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.title} ({v.address})
                    </option>
                  ))}
                </select>
                <p className="text-[10px] text-slate-400 mt-1">
                  💡 На стационарном корте одобренные участники смогут дистанционно открыть замок TTLock.
                </p>
              </div>
            ) : (
              <div className="space-y-1.5">
                <div className="flex gap-2">
                  <input
                    type="text"
                    maxLength={130}
                    placeholder="Ориентир (например: Двор ЖК Батыс, ул. Мира 12)"
                    value={customAddress}
                    onBlur={() => setAddressTouched(true)}
                    onChange={(e) => {
                      setCustomAddress(e.target.value);
                      if (error) setError(null);
                    }}
                    className={`flex-1 px-3 py-2 bg-slate-50 border rounded-xl text-xs sm:text-sm text-slate-800 placeholder-slate-400 outline-hidden transition-all ${
                      addressTouched && !addressValidation.isValid
                        ? 'border-red-400 bg-red-50/20 focus:border-red-500 ring-1 ring-red-400/30'
                        : 'border-slate-200 focus:bg-white focus:border-[#00B050] focus:ring-1 focus:ring-[#00B050]/20'
                    }`}
                  />
                  {onPickOnMap && (
                    <button
                      type="button"
                      onClick={() => onPickOnMap()}
                      className="px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold rounded-xl border border-slate-200 flex items-center gap-1 shrink-0 cursor-pointer transition-colors"
                      title="Выбрать точку на карте"
                    >
                      <MapPin className="w-3.5 h-3.5 text-[#00B050]" />
                      <span>На карте</span>
                    </button>
                  )}
                </div>
                {addressTouched && !addressValidation.isValid && (
                  <p className="text-[11px] text-red-600">{addressValidation.error}</p>
                )}
                {customLat && customLng ? (
                  <p className="text-[11px] text-[#00B050] flex items-center gap-1 font-medium">
                    ✓ Выбрана точка: {customAddress || `${customLat.toFixed(5)}, ${customLng.toFixed(5)}`}
                  </p>
                ) : (
                  <p className="text-[10px] text-amber-600">
                    ⚠️ Кликните «На карте», чтобы выбрать точное место дворовой площадки
                  </p>
                )}
              </div>
            )}
          </div>

          {/* Date & Time Grid (Compact 3 Columns) */}
          <div className="grid grid-cols-3 gap-2">
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-0.5">Дата</label>
              <input
                type="date"
                min={todayStr}
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-full px-2 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-800 focus:bg-white focus:border-[#00B050] outline-hidden"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-0.5">Начало</label>
              <input
                type="time"
                value={startTime}
                onChange={(e) => setStartTime(e.target.value)}
                className="w-full px-2 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-800 focus:bg-white focus:border-[#00B050] outline-hidden"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-0.5">Окончание</label>
              <input
                type="time"
                value={endTime}
                onChange={(e) => setEndTime(e.target.value)}
                className="w-full px-2 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-800 focus:bg-white focus:border-[#00B050] outline-hidden"
              />
            </div>
          </div>

          {/* Players count slider / input */}
          <div>
            <div className="flex items-center justify-between mb-0.5">
              <label className="text-xs font-semibold text-slate-700">Количество участников</label>
              <span className="text-xs font-bold text-[#00B050] bg-[#E8F8F0] px-2 py-0.5 rounded-lg border border-[#00B050]/20">
                {targetPlayers} игроков
              </span>
            </div>
            <input
              type="range"
              min={2}
              max={30}
              step={1}
              value={targetPlayers}
              onChange={(e) => setTargetPlayers(Number(e.target.value))}
              className="w-full accent-[#00B050] cursor-pointer"
            />
            <div className="flex justify-between text-[10px] text-slate-400 mt-0.5">
              <span>2 (1x1)</span>
              <span>10 (5x5)</span>
              <span>22 (11x11)</span>
              <span>30</span>
            </div>
          </div>

          {/* Skill level */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Уровень игры</label>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
              {SKILL_LEVELS.map((lvl) => {
                const isSelected = skillLevel === lvl.id;
                return (
                  <button
                    key={lvl.id}
                    type="button"
                    onClick={() => setSkillLevel(lvl.id)}
                    className={`p-1.5 rounded-xl border text-left transition-all cursor-pointer ${
                      isSelected
                        ? 'bg-[#E8F8F0] border-[#00B050] text-[#00B050] shadow-2xs'
                        : 'bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-700'
                    }`}
                  >
                    <div className="text-xs font-bold leading-tight">{lvl.label}</div>
                    <div className="text-[10px] text-slate-400 truncate">{lvl.desc}</div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Description */}
          <div>
            <div className="flex items-center justify-between mb-0.5">
              <label className="text-xs font-semibold text-slate-700">
                Комментарий / правила <span className="text-slate-400 font-normal">(опционально)</span>
              </label>
              <span className={`text-[10px] ${description.length > 300 ? 'text-red-500 font-bold' : 'text-slate-400'}`}>
                {description.length}/300
              </span>
            </div>
            <textarea
              rows={2}
              maxLength={320}
              placeholder="Возьмите с собой темную и светлую футболку, играем с заменами..."
              value={description}
              onBlur={() => setDescTouched(true)}
              onChange={(e) => {
                setDescription(e.target.value);
                if (error) setError(null);
              }}
              className={`w-full px-3 py-2 bg-slate-50 border rounded-xl text-xs sm:text-sm text-slate-800 placeholder-slate-400 outline-hidden transition-all resize-none ${
                descTouched && !descValidation.isValid
                  ? 'border-red-400 bg-red-50/20 focus:border-red-500 ring-1 ring-red-400/30'
                  : 'border-slate-200 focus:bg-white focus:border-[#00B050] focus:ring-1 focus:ring-[#00B050]/20'
              }`}
            />
            {descTouched && !descValidation.isValid && (
              <p className="text-[11px] text-red-600 mt-0.5">{descValidation.error}</p>
            )}
          </div>
        </form>

        {/* Fixed Footer */}
        <div className="shrink-0 p-3 sm:p-4 border-t border-slate-100 bg-white">
          <button
            type="submit"
            form="create-lobby-form"
            disabled={isLoading || !titleValidation.isValid || (locationMode === 'CUSTOM' && !addressValidation.isValid) || !descValidation.isValid}
            className="w-full py-2.5 bg-[#00B050] hover:bg-[#009643] text-white font-bold rounded-xl text-xs sm:text-sm transition-all shadow-md active:scale-98 flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
          >
            {isLoading ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Создание сбора...</span>
              </>
            ) : (
              <span>Создать сбор и получить инвайт-ссылку</span>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};
