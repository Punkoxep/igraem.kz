/**
 * @file CreateLobbyModal.tsx
 * @description Модальное окно создания предложения поиграть строго 1:1 по Figma (#4026:25130 & #4107:8106):
 *   - 6 видов спорта (Футбол, Баскетбол, Хоккей, Настольный теннис, Волейбол, Другое)
 *   - Название, Дата, Начало/Конец, Место проведения («Указать место» / «Изменить место»), Максимум участников, Комментарий
 *   - Сохранение санитайзера SQLi/XSS, api.createLobby и экрана инвайт-ссылки
 */

import React, { useState, useEffect } from 'react';
import {
  X,
  MapPin,
  Copy,
  Check,
  AlertCircle,
  Loader2,
} from 'lucide-react';
import { Venue, PickupLobby } from '../../types';
import { Language, translations } from '../../i18n/translations';
import { api } from '../../services/api';
import { sanitizeAndValidateInput } from '../../utils/sanitize';
import { isGenericAddress } from '../../utils/geo';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Toggle } from '@/components/ui/toggle';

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
  currentLang?: Language;
}

const SPORT_OPTIONS = [
  { id: 'football', label: 'Футбол', emoji: '⚽' },
  { id: 'basketball', label: 'Баскетбол', emoji: '🏀' },
  { id: 'hockey', label: 'Хоккей', emoji: '🏒' },
  { id: 'table_tennis', label: 'Настольный теннис', emoji: '🏓' },
  { id: 'volleyball', label: 'Волейбол', emoji: '🏐' },
  { id: 'other', label: 'Другое', emoji: '' },
];

export const CreateLobbyModal: React.FC<CreateLobbyModalProps> = ({
  isOpen,
  isPickingOnMap = false,
  onClose,
  selectedVenue,
  defaultDateStr,
  customPoint,
  onPickOnMap,
  onSuccess,
  currentLang = 'ru',
}) => {
  const t = translations[currentLang];
  const todayStr = new Date().toISOString().split('T')[0];

  const [sportType, setSportType] = useState<string>(selectedVenue?.sport || 'football');
  const [customSportName, setCustomSportName] = useState<string>('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [date, setDate] = useState(defaultDateStr || todayStr);
  const [startTime, setStartTime] = useState('19:00');
  const [endTime, setEndTime] = useState('21:00');
  const [targetPlayers, setTargetPlayers] = useState<string>('12');

  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [titleTouched, setTitleTouched] = useState(false);
  const [descTouched, setDescTouched] = useState(false);

  // Success screen state
  const [createdLobby, setCreatedLobby] = useState<PickupLobby | null>(null);
  const [inviteLink, setInviteLink] = useState<string>('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (selectedVenue?.sport) {
      setSportType(selectedVenue.sport);
    }
  }, [selectedVenue]);

  useEffect(() => {
    if (
      isOpen &&
      typeof window !== 'undefined' &&
      'Notification' in window &&
      Notification.permission === 'default'
    ) {
      Notification.requestPermission().catch(() => {});
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const hasCustomPoint = Boolean(customPoint && customPoint.lat && customPoint.lng);
  const hasSelectedVenue = Boolean(selectedVenue);
  const hasLocation = hasSelectedVenue || hasCustomPoint;

  const selectedLocationText = hasSelectedVenue
    ? `${selectedVenue!.title}, ${selectedVenue!.address}`
    : hasCustomPoint
    ? customPoint!.address ||
      `Координаты: ${customPoint!.lat.toFixed(5)}, ${customPoint!.lng.toFixed(5)}`
    : null;

  const titleValidation = sanitizeAndValidateInput(title, {
    fieldName: 'Название сбора',
    required: true,
    minLength: 3,
    maxLength: 80,
  });

  const descValidation = sanitizeAndValidateInput(description, {
    fieldName: 'Комментарий',
    required: false,
    maxLength: 300,
  });

  const resetForm = () => {
    setSportType('football');
    setCustomSportName('');
    setTitle('');
    setDescription('');
    setDate(defaultDateStr || todayStr);
    setStartTime('19:00');
    setEndTime('21:00');
    setTargetPlayers('12');
    setError(null);
    setTitleTouched(false);
    setDescTouched(false);
    setCreatedLobby(null);
    setInviteLink('');
    setCopied(false);
  };

  const handleClose = () => {
    resetForm();
    onClose();
  };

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
    setDescTouched(true);

    if (!titleValidation.isValid) {
      setError(titleValidation.error || 'Проверьте название сбора');
      return;
    }

    if (sportType === 'other' && !customSportName.trim()) {
      setError('Укажите название вида спорта или активности');
      return;
    }

    if (!hasLocation) {
      setError('Укажите место проведения игры');
      return;
    }

    const parsedPlayers = Number(targetPlayers);
    if (!Number.isFinite(parsedPlayers) || parsedPlayers < 2 || parsedPlayers > 30) {
      setError('Укажите количество участников от 2 до 30');
      return;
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

    let computedCustomAddress: string | null = null;
    if (!hasSelectedVenue && hasCustomPoint && customPoint) {
      const addr = (customPoint.address || '').trim();
      if (addr && !isGenericAddress(addr)) {
        computedCustomAddress = addr;
      } else {
        computedCustomAddress = `Координаты: ${customPoint.lat.toFixed(5)}, ${customPoint.lng.toFixed(5)}`;
      }
    }

    setIsLoading(true);
    try {
      const res = await api.createLobby({
        sportType,
        customSportName: sportType === 'other' ? customSportName.trim() : null,
        title: titleValidation.sanitized,
        description: descValidation.sanitized || undefined,
        skillLevel: 'ANY',
        groundId: hasSelectedVenue ? selectedVenue!.id : null,
        customLat: !hasSelectedVenue && hasCustomPoint ? customPoint!.lat : null,
        customLng: !hasSelectedVenue && hasCustomPoint ? customPoint!.lng : null,
        customAddress: computedCustomAddress,
        startTime: startDateTime.toISOString(),
        endTime: endDateTime.toISOString(),
        targetPlayers: parsedPlayers,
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
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-[1px] animate-fade-in">
        <div className="relative w-[95vw] max-w-[402px] max-h-[85dvh] bg-background rounded-[14px] border border-border p-5 shadow-xl flex flex-col items-center text-center overflow-y-auto gap-3">
          <div className="w-12 h-12 rounded-full bg-mint-surface text-primary flex items-center justify-center text-xl">
            <Check className="w-6 h-6" />
          </div>

          <div>
            <h3 className="text-base font-bold text-foreground">Предложение создано!</h3>
            <p className="text-xs text-muted-foreground mt-0.5">
              «{createdLobby.title}» • {createdLobby.targetPlayers} участников
            </p>
          </div>

          <div className="w-full bg-secondary border border-border rounded-[10px] p-3 text-left space-y-1.5">
            <span className="text-xs font-medium text-muted-foreground block">
              Инвайт-ссылка для друзей
            </span>
            <div className="flex items-center gap-2">
              <Input
                type="text"
                readOnly
                value={inviteLink}
                className="h-8 text-xs font-mono bg-background"
              />
              <Button
                type="button"
                size="sm"
                onClick={handleCopyLink}
                className="h-8 px-3 rounded-[8px] bg-primary hover:bg-primary/90 text-primary-foreground gap-1 shrink-0"
              >
                {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copied ? 'Скопировано' : 'Копировать'}</span>
              </Button>
            </div>
          </div>

          <Button
            type="button"
            onClick={handleClose}
            className="w-full h-9 rounded-[10px] bg-primary hover:bg-primary/90 text-primary-foreground text-sm font-medium"
          >
            Готово
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div
      className={`fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-black/50 backdrop-blur-[1px] animate-fade-in ${
        isPickingOnMap ? 'hidden pointer-events-none' : ''
      }`}
    >
      <div className="relative w-[95vw] max-w-[402px] max-h-[88dvh] bg-background rounded-[14px] border border-border shadow-xl overflow-hidden my-auto flex flex-col">
        {/* Dialog Header (#4026:25131) */}
        <div className="shrink-0 px-4 pt-4 pb-3 border-b border-border flex items-center justify-between gap-2 bg-background">
          <h2 className="text-base font-bold text-foreground leading-6">
            {hasLocation ? 'Ваше предложение' : t.play.createTitle}
          </h2>
          <button
            type="button"
            onClick={handleClose}
            aria-label={t.close}
            title={t.close}
            className="w-7 h-7 rounded-[8px] bg-secondary hover:bg-secondary/80 flex items-center justify-center text-muted-foreground hover:text-foreground transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Form Body */}
        <form
          id="create-lobby-form"
          onSubmit={handleSubmit}
          className="flex-1 overflow-y-auto px-4 py-3 space-y-3 min-h-0"
        >
          {error && (
            <Alert variant="destructive" role="alert" className="rounded-[10px]">
              <AlertCircle className="w-4 h-4" />
              <AlertDescription className="text-xs">{error}</AlertDescription>
            </Alert>
          )}

          {/* Вид спорта */}
          <div className="space-y-2">
            <Label className="text-sm font-medium text-foreground">
              {t.play.sportLabel} <span className="text-destructive">*</span>
            </Label>
            <div className="flex flex-wrap gap-2">
              {SPORT_OPTIONS.map((sport) => {
                const active = sportType === sport.id;
                return (
                  <Toggle
                    key={sport.id}
                    type="button"
                    variant="outline"
                    pressed={active}
                    onPressedChange={() => setSportType(sport.id)}
                    className={`h-9 px-3 rounded-[10px] text-sm font-medium gap-1.5 border ${
                      active
                        ? 'bg-emerald-tint border-primary text-brand-dark data-[state=on]:bg-emerald-tint data-[state=on]:text-brand-dark'
                        : 'bg-background border-border text-foreground hover:bg-secondary/60'
                    }`}
                  >
                    {sport.emoji && <span>{sport.emoji}</span>}
                    <span>{sport.label}</span>
                  </Toggle>
                );
              })}
            </div>

            {sportType === 'other' && (
              <Input
                type="text"
                value={customSportName}
                onChange={(e) => setCustomSportName(e.target.value)}
                placeholder="Укажите вид спорта или активности"
                maxLength={50}
                className="h-9 rounded-[10px] text-sm"
              />
            )}
          </div>

          {/* Название */}
          <div className="space-y-1">
            <Label className="text-sm font-medium text-foreground">
              {t.play.titleLabel}
            </Label>
            <Input
              type="text"
              data-testid="lobby-title-input"
              required
              maxLength={90}
              placeholder={t.play.titlePlaceholder}
              value={title}
              onBlur={() => setTitleTouched(true)}
              onChange={(e) => {
                setTitle(e.target.value);
                if (error) setError(null);
              }}
              className={`h-9 rounded-[10px] text-sm ${
                titleTouched && !titleValidation.isValid ? 'border-destructive' : ''
              }`}
            />
            {titleTouched && !titleValidation.isValid && (
              <p className="text-xs text-destructive">{titleValidation.error}</p>
            )}
          </div>

          {/* Дата */}
          <div className="space-y-1">
            <Label className="text-sm font-medium text-foreground">
              {t.play.dateLabel} <span className="text-destructive">*</span>
            </Label>
            <Input
              type="date"
              min={todayStr}
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="h-9 rounded-[10px] text-sm"
            />
          </div>

          {/* Начало / Конец */}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label className="text-sm font-medium text-foreground">
                {t.play.startLabel} <span className="text-destructive">*</span>
              </Label>
              <Input
                type="time"
                value={startTime}
                onChange={(e) => setStartTime(e.target.value)}
                className="h-9 rounded-[10px] text-sm"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-sm font-medium text-foreground">
                {t.play.endLabel}
              </Label>
              <Input
                type="time"
                value={endTime}
                onChange={(e) => setEndTime(e.target.value)}
                className="h-9 rounded-[10px] text-sm"
              />
            </div>
          </div>

          {/* Место проведения (#4026:25462 & #4107:8132) */}
          <div className="space-y-1.5">
            <Label className="text-sm font-medium text-foreground">
              {t.play.placeLabel} <span className="text-destructive">*</span>
            </Label>

            {selectedLocationText && (
              <div
                data-testid="lobby-selected-place"
                className="text-sm font-semibold text-foreground leading-snug break-words"
              >
                {selectedLocationText}
              </div>
            )}

            <Button
              type="button"
              variant="secondary"
              data-testid="lobby-pick-place-btn"
              onClick={() => onPickOnMap?.()}
              className="w-full h-8 rounded-[10px] bg-secondary hover:bg-secondary/80 text-foreground text-sm font-medium gap-1.5 shadow-none"
            >
              <MapPin className="w-4 h-4 shrink-0" />
              <span>{hasLocation ? t.play.changePlace : t.play.pickPlace}</span>
            </Button>
          </div>

          {/* Максимум участников */}
          <div className="space-y-1">
            <Label className="text-sm font-medium text-foreground">
              {t.play.maxPlayersLabel} <span className="text-destructive">*</span>
            </Label>
            <Input
              type="number"
              data-testid="lobby-players-input"
              min={2}
              max={30}
              value={targetPlayers}
              onChange={(e) => setTargetPlayers(e.target.value)}
              placeholder={t.play.maxPlayersPlaceholder}
              className="h-9 rounded-[10px] text-sm font-medium"
            />
          </div>

          {/* Комментарий */}
          <div className="space-y-1">
            <Label className="text-sm font-medium text-foreground">
              {t.play.commentLabel}
            </Label>
            <Textarea
              rows={2}
              maxLength={300}
              placeholder={t.play.commentPlaceholder}
              value={description}
              onBlur={() => setDescTouched(true)}
              onChange={(e) => {
                setDescription(e.target.value);
                if (error) setError(null);
              }}
              className="min-h-[64px] rounded-[10px] text-sm"
            />
            {descTouched && !descValidation.isValid && (
              <p className="text-xs text-destructive">{descValidation.error}</p>
            )}
          </div>
        </form>

        {/* DialogFooter (#4026:25510) */}
        <div className="shrink-0 bg-secondary border-t border-border p-4 flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            data-testid="create-lobby-cancel-btn"
            onClick={handleClose}
            className="flex-1 h-9 rounded-[10px] bg-background hover:bg-secondary/80 border-border text-foreground text-sm font-medium shadow-none"
          >
            {t.cancel}
          </Button>
          <Button
            type="submit"
            form="create-lobby-form"
            data-testid="create-lobby-submit-btn"
            disabled={isLoading}
            className="flex-1 h-9 rounded-[10px] bg-primary hover:bg-primary/90 text-primary-foreground text-sm font-medium shadow-none gap-1.5"
          >
            {isLoading && <Loader2 className="w-4 h-4 animate-spin" />}
            <span>{t.play.create}</span>
          </Button>
        </div>
      </div>
    </div>
  );
};
