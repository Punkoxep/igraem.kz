/**
 * @file ProfileTab.tsx
 * @description Вкладка личного профиля пользователя строго 1:1 по макету Figma (#4197:16595):
 * аватар, статистика, профиль (Имя, Телефон, ИИН), уведомления (Switch), выбор языка (DropdownMenu),
 * подтверждение выхода (Dialog) и сохранённые RBAC-инструменты для админов/школ/тестировщиков.
 */

import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  ChevronRight,
  Check,
  Unlock,
  ShieldAlert,
  CheckCircle2,
  AlertCircle,
  Loader2,
  FileText,
  Trophy,
  Pencil,
} from 'lucide-react';
import { CityName, RestrictionScope, Venue } from '../types';
import { Language, LANGUAGE_NAMES, translations } from '../i18n/translations';
import { useLanguage } from '../i18n/LanguageContext';
import {
  formatTemplate,
  localizeApiError,
  localizeCityName,
  localizeSportName,
} from '../i18n/helpers';
import { formatShortDate, formatTimeHHMM } from '../i18n/dateFormat';
import { UserProfile, api } from '../services/api';
import { FEATURES } from '../config/features';
import { registerServiceWorkerAndSubscribe, unsubscribePush, isPushSupported } from '../utils/webPush';
import { AdminEventsModal } from './events/AdminEventsModal';
import { GroundRulesModal } from './GroundRulesModal';
import { AvatarPickerModal } from './AvatarPickerModal';
import { ReliabilityBadge } from './ReliabilityBadge';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Switch } from '@/components/ui/switch';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

/**
 * Пропсы вкладки профиля пользователя.
 */
interface ProfileTabProps {
  /** Профиль текущего авторизованного пользователя */
  userProfile?: UserProfile | null;
  /** Номер телефона пользователя */
  userPhone: string;
  /** Текущий выбранный город */
  currentCity: CityName;
  /** Активный язык локализации интерфейса */
  currentLang: Language;
  /** Обработчик переключения языка */
  onSelectLang: (lang: Language) => void;
  /** Обработчик выхода из учетной записи */
  onLogout: () => void;
  /** Коллбэк обновления данных профиля */
  onProfileUpdated?: (updatedProfile: UserProfile) => void;
  /** Список бронирований для отображения статистики */
  bookings?: any[];
  /** Список спортивных площадок для выбора корта при экстренном открытии */
  venues?: Venue[];
  /** Обработчик открытия модалки Турниров и Команд */
  onOpenTournaments?: () => void;
  /** Обработчик открытия страницы конкретной команды */
  onOpenTeam?: (teamId: string) => void;
  /** Обработчик открытия модального окна подробностей ограничения */
  onOpenRestrictionModal?: (info: {
    scope?: RestrictionScope;
    reason?: string | null;
    blockedUntil?: string | null;
  }) => void;
}

const SPORT_EMOJI_MAP: Record<string, string> = {
  football: '⚽️',
  basketball: '🏀',
  volleyball: '🏐',
  hockey: '🏒',
  table_tennis: '🏓',
};

function getInitials(name: string, fallback = 'PL'): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  if (parts.length === 1) {
    return parts[0].slice(0, 2).toUpperCase();
  }
  return fallback;
}

function formatBirthDate(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '—';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}.${mm}.${yyyy}`;
}

async function sanitizeAvatarViaCanvas(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const size = 360;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          URL.revokeObjectURL(objectUrl);
          reject(new Error('Canvas context unavailable'));
          return;
        }
        const scale = Math.max(size / img.width, size / img.height);
        const w = img.width * scale;
        const h = img.height * scale;
        ctx.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
        URL.revokeObjectURL(objectUrl);

        let dataUrl = canvas.toDataURL('image/webp', 0.8);
        if (!dataUrl.startsWith('data:image/webp')) {
          dataUrl = canvas.toDataURL('image/jpeg', 0.85);
        }
        resolve(dataUrl);
      } catch (err) {
        URL.revokeObjectURL(objectUrl);
        reject(err);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Invalid image file'));
    };
    img.src = objectUrl;
  });
}

export const ProfileTab: React.FC<ProfileTabProps> = ({
  userProfile,
  userPhone,
  currentCity,
  currentLang,
  onSelectLang,
  onLogout,
  onProfileUpdated,
  bookings = [],
  venues = [],
  onOpenRestrictionModal,
}) => {
  const { lang, t } = useLanguage(currentLang);

  // IIN Binding State & Dialog
  const [isIinModalOpen, setIsIinModalOpen] = useState(false);
  const [iinInput, setIinInput] = useState('');
  const [iinLoading, setIinLoading] = useState(false);
  const [iinError, setIinError] = useState('');

  // Logout Confirmation Dialog
  const [isLogoutDialogOpen, setIsLogoutDialogOpen] = useState(false);

  // Admin Force Unlock Dialog & Toast State
  const [isForceUnlockModalOpen, setIsForceUnlockModalOpen] = useState(false);
  const [selectedGroundId, setSelectedGroundId] = useState<string>('');
  const [isForceUnlocking, setIsForceUnlocking] = useState(false);
  const [forceUnlockError, setForceUnlockError] = useState<string | null>(null);
  const [forceUnlockBanner, setForceUnlockBanner] = useState<{ text: string; type: 'success' | 'error' } | null>(null);
  const [toastMessage, setToastMessage] = useState<{ text: string; type: 'success' | 'error' } | null>(null);
  const [isAdminEventsModalOpen, setIsAdminEventsModalOpen] = useState(false);
  const [isRulesModalOpen, setIsRulesModalOpen] = useState(false);
  const [newIssuesCount, setNewIssuesCount] = useState<number>(0);

  // Full-avatar upload / preset picker state
  const avatarInputRef = useRef<HTMLInputElement>(null);
  const [isUploadingAvatar, setIsUploadingAvatar] = useState(false);
  const [localAvatarPreview, setLocalAvatarPreview] = useState<string | null>(null);
  const [isAvatarPickerOpen, setIsAvatarPickerOpen] = useState(false);
  const [avatarPickerError, setAvatarPickerError] = useState<string | null>(null);

  useEffect(() => {
    setLocalAvatarPreview(null);
  }, [userProfile?.avatar_url]);

  // Settings Toggles state & Web Push
  const [remindersEnabled, setRemindersEnabled] = useState<boolean>(userProfile?.notify_30min ?? false);
  const [isTogglingReminders, setIsTogglingReminders] = useState(false);

  // Load new complaints count for admin badge
  useEffect(() => {
    const userRoles = Array.isArray(userProfile?.roles)
      ? userProfile.roles.map((r: string) => r.toLowerCase())
      : [(userProfile?.role || '').toLowerCase()];
    const isAdmin = userRoles.includes('admin') || userRoles.includes('superadmin');
    if (isAdmin) {
      api.getAdminIssues({ status: 'NEW' })
        .then((res) => {
          if (res && res.metrics && typeof res.metrics.new === 'number') {
            setNewIssuesCount(res.metrics.new);
          } else if (res && Array.isArray(res.data)) {
            setNewIssuesCount(res.data.filter((i: any) => (i.status || '').toUpperCase() === 'NEW').length);
          }
        })
        .catch(() => {});
    }
  }, [userProfile]);

  // Default selected venue for force unlock (resync if venues reload)
  useEffect(() => {
    if (venues && venues.length > 0 && (!selectedGroundId || !venues.some((v) => v.id === selectedGroundId))) {
      setSelectedGroundId(venues[0].id);
    }
  }, [venues, selectedGroundId]);

  // Sync notification status with userProfile & server
  useEffect(() => {
    if (userProfile?.notify_30min !== undefined) {
      setRemindersEnabled(userProfile.notify_30min);
    }
    api.getNotificationStatus()
      .then((res) => {
        if (res.success && res.data) {
          setRemindersEnabled(res.data.notify_30min);
        }
      })
      .catch((e) => console.warn('[ProfileTab] Could not fetch notification status:', e));
  }, [userProfile]);

  const showToast = (text: string, type: 'success' | 'error' = 'success') => {
    setToastMessage({ text, type });
    setTimeout(() => {
      setToastMessage(null);
    }, 4000);
  };

  const handleConfirmForceUnlock = async () => {
    const groundIdToUnlock = selectedGroundId || venues[0]?.id || undefined;
    setIsForceUnlocking(true);
    setForceUnlockError(null);
    try {
      const res = await api.adminForceUnlock({ groundId: groundIdToUnlock });
      const mode = res?.data?.mode || res?.mode;
      const isPhysicallyUnlocked = Boolean(res?.success) && res?.doorUnlocked !== false && mode !== 'offline_passcode';

      if (isPhysicallyUnlocked) {
        const okMsg = res.message
          ? localizeApiError(res.message, lang, t.profileMod.forceUnlockSuccess)
          : t.profileMod.forceUnlockSuccess;
        setIsForceUnlockModalOpen(false);
        setForceUnlockBanner({ text: okMsg, type: 'success' });
        showToast(okMsg, 'success');
      } else {
        const rawReason =
          res?.reason ||
          res?.data?.rawResponse?.reason ||
          res?.message ||
          '';
        const reason = rawReason
          ? localizeApiError(rawReason, lang, t.profileMod.noLockConnection)
          : t.profileMod.noLockConnection;
        const errMsg = formatTemplate(t.profileMod.lockNotOpenedPhysically, { reason });
        setForceUnlockError(errMsg);
        setForceUnlockBanner({ text: errMsg, type: 'error' });
        showToast(errMsg, 'error');
      }
    } catch (err: any) {
      const errMsg = localizeApiError(err?.message, lang, t.profileMod.forceUnlockNetworkError);
      setForceUnlockError(errMsg);
      setForceUnlockBanner({ text: errMsg, type: 'error' });
      showToast(errMsg, 'error');
    } finally {
      setIsForceUnlocking(false);
    }
  };

  const handleToggleReminders = async () => {
    if (isTogglingReminders) return;
    setIsTogglingReminders(true);

    try {
      if (!remindersEnabled) {
        if (!isPushSupported()) {
          throw new Error(t.utils.pushNotSupported);
        }
        const { publicKey } = await api.getVapidPublicKey();
        if (!publicKey) {
          throw new Error(t.profileMod.vapidKeyError);
        }
        const subscription = await registerServiceWorkerAndSubscribe(publicKey, true);
        if (!subscription) {
          throw new Error(t.profileMod.pushSubscribeError);
        }
        await api.subscribePushNotifications({
          subscription,
          notify30min: true,
        });
        setRemindersEnabled(true);
        showToast(t.profileMod.pushEnabledToast, 'success');
      } else {
        await unsubscribePush();
        await api.unsubscribePushNotifications();
        setRemindersEnabled(false);
        showToast(t.profileMod.pushDisabledToast, 'success');
      }
    } catch (err: any) {
      console.warn('[handleToggleReminders]', err);
      const isDenied = Object.values(translations).some(
        (dict) => err?.message === dict.utils.pushPermissionDenied
      );
      const friendlyMsg = isDenied
        ? t.profileMod.allowNotificationsInBrowser
        : localizeApiError(err?.message, lang, t.profileMod.notificationsSetupError);
      showToast(friendlyMsg, 'error');
    } finally {
      setIsTogglingReminders(false);
    }
  };

  const handleOpenIinModal = () => {
    setIsIinModalOpen(true);
    setIinInput(userProfile?.iin || '');
    setIinError('');
  };

  const handleUpdateIin = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = iinInput.replace(/\D/g, '');
    if (clean.length !== 12) {
      setIinError(t.auth.iinLengthError);
      return;
    }
    setIinLoading(true);
    setIinError('');
    try {
      const res = await api.updateIin(clean);
      if (res.success) {
        if (userProfile) {
          const updated = { ...userProfile, iin: clean };
          onProfileUpdated?.(updated);
        }
        setIsIinModalOpen(false);
        showToast(t.profileMod.iinSavedToast, 'success');
      } else {
        setIinError(localizeApiError(res.message, lang, t.profileMod.iinUpdateError));
      }
    } catch (err: any) {
      setIinError(localizeApiError(err?.message, lang, t.profileMod.iinSaveError));
    } finally {
      setIinLoading(false);
    }
  };

  const handleAvatarFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || isUploadingAvatar) return;

    if (!file.type.startsWith('image/')) {
      showToast(t.profileMod.selectImageFile, 'error');
      return;
    }

    setIsUploadingAvatar(true);
    try {
      const sanitizedDataUrl = await sanitizeAvatarViaCanvas(file);
      const res = await api.updateAvatar(sanitizedDataUrl);
      if (res.success && res.data?.user) {
        setLocalAvatarPreview(sanitizedDataUrl);
        onProfileUpdated?.(res.data.user);
        showToast(t.avatarUpdated, 'success');
      } else {
        showToast(localizeApiError(res.message, lang, t.avatarUploadError), 'error');
      }
    } catch (err: any) {
      showToast(localizeApiError(err?.message, lang, t.avatarUploadError), 'error');
    } finally {
      setIsUploadingAvatar(false);
    }
  };

  const handleSavePresetAvatar = async (avatarSrc: string) => {
    if (isUploadingAvatar) return;
    setIsUploadingAvatar(true);
    setAvatarPickerError(null);
    try {
      const res = await api.updateAvatar(avatarSrc);
      if (res.success && res.data?.user) {
        setLocalAvatarPreview(res.data.user.avatar_url || avatarSrc);
        onProfileUpdated?.(res.data.user);
        setIsAvatarPickerOpen(false);
        showToast(t.avatarUpdated, 'success');
      } else {
        const msg = localizeApiError(res.message, lang, t.profileMod.avatarSaveError);
        setAvatarPickerError(msg);
        showToast(msg, 'error');
      }
    } catch (err: any) {
      const msg = localizeApiError(err?.message, lang, t.profileMod.avatarSaveError);
      setAvatarPickerError(msg);
      showToast(msg, 'error');
    } finally {
      setIsUploadingAvatar(false);
    }
  };

  const targetVenue =
    (venues || []).find((v) => v.id === selectedGroundId) ||
    (venues && venues[0]) || { title: t.profileMod.fallbackVenueTitle };
  const displayName = userProfile?.full_name || t.app.userFallback;
  const avatarSrc = localAvatarPreview || userProfile?.avatar_url || undefined;
  const initials = getInitials(displayName, t.profileMod.defaultInitials);
  const completedCount = bookings.filter((b) => b.status === 'completed').length;
  const hoursPlayed = completedCount * 1;

  const favSportEmoji = useMemo(() => {
    if (!bookings || bookings.length === 0) return '⚽️';
    const counts: Record<string, number> = {};
    for (const b of bookings) {
      const sport = (b?.ground?.sport || b?.sport || b?.sportType || '').toString().toLowerCase();
      if (sport && SPORT_EMOJI_MAP[sport]) {
        counts[sport] = (counts[sport] || 0) + 1;
      }
    }
    let best = 'football';
    let max = 0;
    for (const [sport, cnt] of Object.entries(counts)) {
      if (cnt > max) {
        max = cnt;
        best = sport;
      }
    }
    return SPORT_EMOJI_MAP[best] || '⚽️';
  }, [bookings]);

  // Check if user has active booking/lobby/global restriction
  const isUserRestricted = useMemo(() => {
    if (!userProfile) return null;
    if (userProfile.active_restriction) {
      return {
        scope: userProfile.active_restriction.scope as RestrictionScope,
        reason: userProfile.active_restriction.reason
          ? localizeApiError(userProfile.active_restriction.reason, lang, t.bookingRestricted.defaultReason)
          : t.bookingRestricted.defaultReason,
        blockedUntil: userProfile.active_restriction.blocked_until || null,
      };
    }
    if (userProfile.is_blocked) {
      return {
        scope: 'GLOBAL' as RestrictionScope,
        reason: t.profileMod.adminBanReason,
        blockedUntil: userProfile.banned_until,
      };
    }
    if (userProfile.is_banned && userProfile.banned_until && new Date(userProfile.banned_until) > new Date()) {
      return {
        scope: 'BOOKING' as RestrictionScope,
        reason: t.bookingRestricted.defaultReason,
        blockedUntil: userProfile.banned_until,
      };
    }
    if (userProfile.userBans && Array.isArray(userProfile.userBans)) {
      const active = userProfile.userBans.find((b) => new Date(b.banned_until) > new Date());
      if (active) {
        return {
          scope: 'BOOKING' as RestrictionScope,
          reason: active.reason
            ? localizeApiError(active.reason, lang, t.bookingRestricted.defaultReason)
            : t.bookingRestricted.defaultReason,
          blockedUntil: active.banned_until,
        };
      }
    }
    return null;
  }, [userProfile, lang, t]);

  const restrictionUntilStr = useMemo(() => {
    if (!isUserRestricted?.blockedUntil) return null;
    const d = new Date(isUserRestricted.blockedUntil);
    if (isNaN(d.getTime())) return isUserRestricted.blockedUntil;
    return `${formatShortDate(d, lang)}, ${formatTimeHHMM(d)}`;
  }, [isUserRestricted, lang]);

  // Check privileged RBAC roles (only shown to admins/schools/testers)
  const userRoles: string[] = Array.isArray(userProfile?.roles)
    ? userProfile.roles.map((r: string) => r.toLowerCase())
    : [(userProfile?.role || '').toLowerCase()];
  const isAdmin = userRoles.includes('admin') || userRoles.includes('superadmin');
  const isSchool = userRoles.includes('school') || userRoles.includes('teacher');
  const isTester = userRoles.includes('tester');
  const isTesterAdmin = isAdmin || isTester;
  const isPrivileged = isAdmin || isSchool || isTester;

  return (
    <div className="flex-1 overflow-y-auto bg-secondary text-foreground w-full px-4 py-2 space-y-2 animate-fade-in">
      {/* Toast Banner */}
      {toastMessage && (
        <Alert
          role={toastMessage.type === 'success' ? 'status' : 'alert'}
          className={
            toastMessage.type === 'success'
              ? 'bg-mint-surface border-primary/25 text-brand-dark rounded-[10px]'
              : 'bg-destructive-soft border-destructive/25 text-destructive rounded-[10px]'
          }
        >
          {toastMessage.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 text-primary" />
          ) : (
            <AlertCircle className="w-4 h-4 text-destructive" />
          )}
          <AlertDescription className="text-xs font-medium">{toastMessage.text}</AlertDescription>
        </Alert>
      )}

      {/* Ban / Restriction Warning Banner (clickable to reopen ban details modal) */}
      {isUserRestricted && (
        <button
          type="button"
          data-testid="profile-restriction-banner"
          onClick={() =>
            onOpenRestrictionModal?.({
              scope: isUserRestricted.scope,
              reason: isUserRestricted.reason,
              blockedUntil: isUserRestricted.blockedUntil,
            })
          }
          className="w-full text-left bg-destructive-soft border border-destructive/25 text-destructive rounded-[10px] p-3 flex items-start gap-2.5 hover:bg-destructive/15 transition-colors cursor-pointer"
        >
          <ShieldAlert className="w-4 h-4 text-destructive shrink-0 mt-0.5" />
          <div className="flex-1 min-w-0 space-y-0.5 text-xs">
            <div className="font-bold">
              {isUserRestricted.scope === 'GLOBAL'
                ? t.banned.scopeGlobalTitle
                : isUserRestricted.scope === 'LOBBY'
                ? t.banned.scopeLobbyTitle
                : t.banned.scopeBookingTitle}
            </div>
            <div className="leading-snug text-destructive/90 line-clamp-2">
              {isUserRestricted.reason || t.bookingRestricted.desc}
            </div>
            <div className="flex items-center justify-between gap-2 pt-0.5 text-[11px] font-medium">
              <span>
                {restrictionUntilStr
                  ? `${t.bookingRestricted.until} ${restrictionUntilStr}`
                  : t.banned.permanentLabel}
              </span>
              <span className="underline shrink-0">{t.banned.profileBannerHint}</span>
            </div>
          </div>
          <ChevronRight className="w-4 h-4 shrink-0 text-destructive/80 mt-0.5" />
        </button>
      )}

      {/* CARD 1: Clickable Full-Area Avatar + Name + City + 2 Stat Cards (#4197:18045) */}
      <div className="bg-background rounded-[10px] py-4 px-6 flex flex-col items-center gap-3">
        {FEATURES.CUSTOM_AVATAR_UPLOAD_ENABLED && (
          <input
            ref={avatarInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            data-testid="profile-avatar-file-input"
            onChange={handleAvatarFileChange}
            className="hidden"
          />
        )}

        <button
          type="button"
          data-testid="profile-avatar-upload-btn"
          aria-label={t.changeAvatar}
          title={t.changeAvatar}
          disabled={isUploadingAvatar}
          onClick={() => {
            if (FEATURES.CUSTOM_AVATAR_UPLOAD_ENABLED) {
              avatarInputRef.current?.click();
            } else {
              setAvatarPickerError(null);
              setIsAvatarPickerOpen(true);
            }
          }}
          className="relative w-[120px] h-[120px] rounded-full cursor-pointer group focus:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-70 shrink-0"
        >
          <Avatar className="w-[120px] h-[120px] rounded-full bg-mint-surface">
            {avatarSrc && (
              <AvatarImage
                src={avatarSrc}
                alt={displayName}
                className="object-cover"
              />
            )}
            <AvatarFallback className="bg-mint-surface text-primary font-bold text-[36px] leading-none">
              {initials}
            </AvatarFallback>
          </Avatar>

          <span
            aria-hidden="true"
            className="absolute bottom-0 right-0 w-9 h-9 rounded-[10px] bg-background border border-border flex items-center justify-center text-foreground shadow-xs group-hover:bg-secondary transition-colors"
          >
            {isUploadingAvatar ? (
              <Loader2 className="w-4 h-4 animate-spin text-primary" />
            ) : (
              <Pencil className="w-4 h-4" />
            )}
          </span>
        </button>

        <div className="flex flex-col items-center gap-1 w-full">
          <h1 className="text-[28px] leading-[32px] font-extrabold text-foreground text-center break-words">
            {displayName}
          </h1>
          <p className="text-sm font-normal text-muted-foreground text-center">
            {localizeCityName(currentCity, lang)}
          </p>
          {userProfile && (
            <div className="pt-1">
              <ReliabilityBadge
                rating={userProfile.rating}
                score={userProfile.reliability_score}
                isNewbie={userProfile.is_newbie}
                userId={userProfile.id}
                userName={displayName}
                isOwn={true}
                size="md"
                currentLang={lang}
                testId="profile-reliability-badge"
              />
            </div>
          )}
        </div>

        <div className="grid grid-cols-2 gap-3 w-full">
          <div className="h-[86px] bg-secondary rounded-[12px] p-4 flex flex-col items-center justify-center gap-1">
            <div className="text-[28px] leading-[32px] font-extrabold text-foreground whitespace-nowrap">
              {hoursPlayed} {t.hoursShort}
            </div>
            <div className="text-[15px] leading-[18px] font-normal text-muted-foreground text-center">
              {t.hoursPlayed}
            </div>
          </div>

          <div className="h-[86px] bg-secondary rounded-[12px] p-3 flex flex-col items-center justify-center gap-1">
            <div className="text-[28px] leading-[32px] font-extrabold text-foreground leading-none">
              {favSportEmoji}
            </div>
            <div className="text-[15px] leading-[18px] font-normal text-muted-foreground text-center">
              {t.favSport}
            </div>
          </div>
        </div>
      </div>

      {/* CARD 2: Section "Профиль" (#4198:18164) */}
      <div className="bg-background rounded-[10px] overflow-hidden">
        <div className="px-4 pt-3 pb-1">
          <span className="text-sm leading-5 font-medium text-muted-foreground">
            {t.sectionProfile}
          </span>
        </div>
        <div className="divide-y divide-border">
          <div className="p-4 flex items-center justify-between gap-3">
            <span className="text-base leading-6 font-normal text-foreground shrink-0">
              {t.name}
            </span>
            <span className="text-base leading-6 font-medium text-muted-foreground text-right truncate">
              {displayName}
            </span>
          </div>

          <div className="p-4 flex items-center justify-between gap-3">
            <span className="text-base leading-6 font-normal text-foreground shrink-0">
              {t.phone}
            </span>
            <span className="text-base leading-6 font-medium text-muted-foreground text-right truncate">
              {userProfile?.phone_number || userPhone}
            </span>
          </div>

          <div className="p-4 flex items-center justify-between gap-3">
            <span className="text-base leading-6 font-normal text-foreground shrink-0">
              {t.birthdate}
            </span>
            <span className="text-base leading-6 font-medium text-muted-foreground text-right truncate">
              {formatBirthDate(userProfile?.birth_date)}
            </span>
          </div>

          <div className="p-4 flex items-center justify-between gap-3">
            <span className="text-base leading-6 font-normal text-foreground shrink-0">
              {t.iinLabel}
            </span>
            {userProfile?.iin ? (
              <span className="text-base leading-6 font-medium text-muted-foreground text-right">
                {userProfile.iin}
              </span>
            ) : (
              <button
                type="button"
                onClick={handleOpenIinModal}
                className="text-base leading-6 font-medium text-primary hover:underline cursor-pointer"
              >
                {t.specifyIin}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* CARD 3: Section "Уведомления" (#4198:18180) */}
      <div className="bg-background rounded-[10px] overflow-hidden">
        <div className="px-4 pt-3 pb-1">
          <span className="text-sm leading-5 font-medium text-muted-foreground">
            {t.sectionNotifications}
          </span>
        </div>
        <div className="p-4 flex items-center justify-between gap-3">
          <span className="text-base leading-6 font-normal text-foreground">
            {t.reminders30min}
          </span>
          <Switch
            size="lg"
            checked={remindersEnabled}
            disabled={isTogglingReminders}
            onCheckedChange={() => handleToggleReminders()}
            aria-label={t.reminders30min}
            className="shrink-0"
          />
        </div>
      </div>

      {/* CARD 4: Section "Приложение" + Language DropdownMenu + Rules (#4198:18181 & #4198:18227) */}
      <div className="bg-background rounded-[10px] overflow-hidden">
        <div className="px-4 pt-3 pb-1">
          <span className="text-sm leading-5 font-medium text-muted-foreground">
            {t.sectionApp}
          </span>
        </div>

        <div className="divide-y divide-border">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                data-testid="profile-language-trigger"
                className="w-full p-4 flex items-center justify-between gap-3 text-left hover:bg-secondary/50 transition-colors cursor-pointer"
              >
                <span className="text-base leading-6 font-normal text-foreground">
                  {t.language}
                </span>
                <span className="flex items-center gap-2 shrink-0">
                  <span className="text-base leading-6 font-medium text-muted-foreground">
                    {LANGUAGE_NAMES[currentLang]}
                  </span>
                  <ChevronRight className="w-5 h-5 text-muted-foreground shrink-0" />
                </span>
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              sideOffset={6}
              collisionPadding={8}
              data-testid="profile-language-menu"
              className="w-[240px] rounded-[10px] border border-border bg-popover p-1 shadow-md z-[60]"
            >
              {(['kk', 'ru', 'en'] as Language[]).map((langKey) => {
                const isSelected = currentLang === langKey;
                return (
                  <DropdownMenuItem
                    key={langKey}
                    onSelect={() => onSelectLang(langKey)}
                    className="flex items-center justify-between px-2 py-1.5 rounded-[6px] text-sm leading-5 font-normal text-foreground cursor-pointer"
                  >
                    <span>{LANGUAGE_NAMES[langKey]}</span>
                    {isSelected && <Check className="w-4 h-4 text-foreground shrink-0" />}
                  </DropdownMenuItem>
                );
              })}
            </DropdownMenuContent>
          </DropdownMenu>

          <button
            type="button"
            data-testid="profile-rules-trigger"
            onClick={() => setIsRulesModalOpen(true)}
            className="w-full p-4 flex items-center justify-between gap-3 text-left hover:bg-secondary/50 transition-colors cursor-pointer"
          >
            <span className="text-base leading-6 font-normal text-foreground">
              {t.rulesCard}
            </span>
            <ChevronRight className="w-5 h-5 text-muted-foreground shrink-0" />
          </button>
        </div>
      </div>

      {/* Privileged RBAC Panel (ONLY shown to admin / superadmin / school / teacher / tester) */}
      {isPrivileged && (
        <div className="bg-background rounded-[10px] p-4 space-y-2.5">
          <div className="flex items-center gap-2">
            <Unlock className="w-4 h-4 text-foreground shrink-0" />
            <span className="text-sm font-semibold text-foreground">
              {isSchool ? t.profileMod.schoolAccessTitle : t.profileMod.adminPanelTitle}
            </span>
          </div>
          <p className="text-xs text-muted-foreground leading-relaxed">
            {isSchool ? t.profileMod.schoolAccessDesc : t.profileMod.adminUnlockDesc}
          </p>
          {forceUnlockBanner && (
            <Alert
              role={forceUnlockBanner.type === 'success' ? 'status' : 'alert'}
              data-testid="profile-force-unlock-banner"
              className={
                forceUnlockBanner.type === 'success'
                  ? 'bg-mint-surface border-primary/25 text-brand-dark rounded-[10px]'
                  : 'bg-destructive-soft border-destructive/25 text-destructive rounded-[10px]'
              }
            >
              {forceUnlockBanner.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 text-primary" />
              ) : (
                <AlertCircle className="w-4 h-4 text-destructive" />
              )}
              <AlertDescription className="text-xs font-medium">{forceUnlockBanner.text}</AlertDescription>
            </Alert>
          )}
          <Button
            type="button"
            data-testid="profile-admin-unlock-btn"
            onClick={() => {
              setForceUnlockError(null);
              setIsForceUnlockModalOpen(true);
            }}
            className="w-full h-9 rounded-[10px] bg-primary hover:bg-primary/90 text-primary-foreground text-sm font-medium gap-2 shadow-none"
          >
            <Unlock className="w-4 h-4" />
            <span>{t.profileMod.openLockBtn}</span>
          </Button>
          {isTesterAdmin && (
            <Button
              type="button"
              variant="secondary"
              onClick={() => setIsAdminEventsModalOpen(true)}
              className="w-full h-9 rounded-[10px] text-sm font-medium gap-2 shadow-none"
            >
              <Trophy className="w-4 h-4 text-warning-foreground" />
              <span>{t.profileMod.manageEventsBtn}</span>
            </Button>
          )}
          {isAdmin && (
            <a
              href="/admin"
              target="_blank"
              rel="noopener noreferrer"
              className="w-full h-9 px-3 rounded-[10px] bg-foreground hover:bg-foreground/90 text-background text-sm font-medium flex items-center justify-between transition-colors"
            >
              <div className="flex items-center gap-2 min-w-0">
                <ShieldAlert className="w-4 h-4 text-primary shrink-0" />
                <span className="truncate">{t.profileMod.adminDashboardLink}</span>
              </div>
              {newIssuesCount > 0 ? (
                <Badge variant="destructive" className="text-[10px] px-2 py-0.5 rounded-full">
                  {newIssuesCount}
                </Badge>
              ) : (
                <ChevronRight className="w-4 h-4 opacity-70 shrink-0" />
              )}
            </a>
          )}
        </div>
      )}

      {/* CARD 5: Logout Card (#4198:18208) */}
      <div className="bg-background rounded-[10px] p-4">
        <Button
          type="button"
          data-testid="profile-logout-trigger"
          onClick={() => setIsLogoutDialogOpen(true)}
          className="w-full h-9 px-2.5 rounded-[10px] bg-destructive-soft hover:bg-destructive/15 text-destructive text-sm leading-5 font-medium shadow-none border-0"
        >
          {t.logout}
        </Button>
      </div>

      {/* FRAME 3: Logout Confirmation Dialog (#4198:18252) */}
      <Dialog open={isLogoutDialogOpen} onOpenChange={setIsLogoutDialogOpen}>
        <DialogContent className="max-w-[402px] w-[calc(100vw-2rem)] p-0 gap-0 rounded-[14px] border border-border bg-background overflow-hidden">
          <div className="p-4 flex flex-col gap-4">
            <DialogHeader className="gap-2">
              <DialogTitle className="text-base leading-6 font-semibold text-foreground pr-7">
                {t.logoutConfirmTitle}
              </DialogTitle>
              <DialogDescription className="text-sm leading-5 font-normal text-foreground">
                {t.logoutConfirmDesc}
              </DialogDescription>
            </DialogHeader>
          </div>
          <DialogFooter className="bg-secondary border-t border-border p-4 flex flex-row items-center gap-2 sm:justify-stretch">
            <Button
              type="button"
              variant="outline"
              data-testid="logout-cancel-btn"
              onClick={() => setIsLogoutDialogOpen(false)}
              className="flex-1 h-9 px-2.5 rounded-[10px] bg-background hover:bg-secondary/80 border-border text-foreground text-sm font-medium shadow-none"
            >
              {t.cancel}
            </Button>
            <Button
              type="button"
              data-testid="logout-confirm-btn"
              onClick={() => {
                setIsLogoutDialogOpen(false);
                onLogout();
              }}
              className="flex-1 h-9 px-2.5 rounded-[10px] bg-destructive-soft hover:bg-destructive/15 text-destructive text-sm font-medium shadow-none border-0"
            >
              {t.logoutConfirmAction}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog: Force Unlock (Admin / School) */}
      <Dialog
        open={isForceUnlockModalOpen}
        onOpenChange={(open) => {
          if (!isForceUnlocking) {
            if (!open) setForceUnlockError(null);
            setIsForceUnlockModalOpen(open);
          }
        }}
      >
        <DialogContent data-testid="profile-force-unlock-dialog" className="max-w-[380px] rounded-[14px]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <Unlock className="w-4 h-4 text-primary" />
              <span>
                {isSchool ? t.profileMod.schoolAccessShort : t.profileMod.forceUnlockTitle}
              </span>
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground">
              {formatTemplate(t.profileMod.forceUnlockConfirmDesc, { venue: targetVenue.title })}
            </DialogDescription>
          </DialogHeader>
          {forceUnlockError && (
            <Alert variant="destructive" data-testid="profile-force-unlock-alert" className="rounded-[10px]">
              <AlertCircle className="w-4 h-4" />
              <AlertDescription className="text-xs leading-relaxed break-words">
                {forceUnlockError}
              </AlertDescription>
            </Alert>
          )}
          <div className="space-y-2 py-1">
            <Label className="text-xs font-medium text-muted-foreground">
              {t.profileMod.selectVenueLabel}
            </Label>
            <select
              data-testid="profile-force-unlock-select"
              value={selectedGroundId}
              onChange={(e) => {
                setSelectedGroundId(e.target.value);
                setForceUnlockError(null);
              }}
              disabled={isForceUnlocking || venues.length === 0}
              className="w-full h-9 px-3 rounded-[10px] bg-secondary border border-border text-xs font-medium text-foreground outline-none focus:border-primary"
            >
              {venues.length === 0 ? (
                <option value="">{t.profileMod.noVenuesLoaded}</option>
              ) : (
                venues.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.title} ({localizeSportName(v.sport, lang)})
                  </option>
                ))
              )}
            </select>
          </div>
          <DialogFooter className="flex-row gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={isForceUnlocking}
              onClick={() => {
                setForceUnlockError(null);
                setIsForceUnlockModalOpen(false);
              }}
              className="flex-1 h-9 rounded-[10px]"
            >
              {t.cancel}
            </Button>
            <Button
              type="button"
              data-testid="profile-force-unlock-confirm"
              disabled={isForceUnlocking || venues.length === 0}
              onClick={handleConfirmForceUnlock}
              className="flex-1 h-9 rounded-[10px] bg-primary hover:bg-primary/90 text-primary-foreground gap-1.5"
            >
              {isForceUnlocking ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>{t.profileMod.unlocking}</span>
                </>
              ) : (
                <>
                  <Unlock className="w-3.5 h-3.5" />
                  <span>{t.profileMod.openLockBtn}</span>
                </>
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog: IIN Binding */}
      <Dialog
        open={isIinModalOpen}
        onOpenChange={(open) => !iinLoading && setIsIinModalOpen(open)}
      >
        <DialogContent className="max-w-[380px] rounded-[14px]">
          <DialogHeader>
            <DialogTitle className="text-base">{t.specifyIin}</DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground">
              {t.profileMod.iin12DigitsHint}
            </DialogDescription>
          </DialogHeader>

          {iinError && (
            <Alert variant="destructive" className="rounded-[10px]">
              <AlertCircle className="w-4 h-4" />
              <AlertDescription className="text-xs">{iinError}</AlertDescription>
            </Alert>
          )}

          <form onSubmit={handleUpdateIin} className="space-y-4">
            <div className="relative">
              <FileText className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <Input
                type="text"
                inputMode="numeric"
                maxLength={12}
                value={iinInput}
                onChange={(e) => setIinInput(e.target.value.replace(/\D/g, ''))}
                placeholder="990101300123"
                required
                autoFocus
                className="pl-9 rounded-[10px] font-mono tracking-widest"
              />
            </div>

            <Button
              type="submit"
              disabled={iinLoading || iinInput.replace(/\D/g, '').length !== 12}
              className="w-full h-9 rounded-[10px] bg-primary hover:bg-primary/90 text-primary-foreground"
            >
              {iinLoading ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <span>{t.profileMod.saveIinBtn}</span>
              )}
            </Button>
          </form>
        </DialogContent>
      </Dialog>

      {/* Admin Events Management Modal */}
      <AdminEventsModal
        isOpen={isAdminEventsModalOpen}
        onClose={() => setIsAdminEventsModalOpen(false)}
        venues={venues}
      />

      {/* Ground Usage Rules Modal (#4164:5346) */}
      <GroundRulesModal
        isOpen={isRulesModalOpen}
        onClose={() => setIsRulesModalOpen(false)}
        currentLang={currentLang}
      />

      {/* Preset Avatar Picker Modal (#4234:4170) */}
      {!FEATURES.CUSTOM_AVATAR_UPLOAD_ENABLED && (
        <AvatarPickerModal
          isOpen={isAvatarPickerOpen}
          currentAvatarUrl={avatarSrc}
          currentLang={lang}
          isSaving={isUploadingAvatar}
          errorMessage={avatarPickerError}
          onClose={() => {
            if (!isUploadingAvatar) {
              setIsAvatarPickerOpen(false);
            }
          }}
          onSave={handleSavePresetAvatar}
        />
      )}
    </div>
  );
};
