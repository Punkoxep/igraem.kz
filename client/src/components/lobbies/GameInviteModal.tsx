/**
 * @file GameInviteModal.tsx
 * @description Модальное окно 1-клик вступления по инвайт-ссылке друга без ожидания модерации.
 */

import React, { useState } from 'react';
import { X, Users, AlertCircle, Loader2 } from 'lucide-react';
import { PickupLobby, RestrictionScope } from '../../types';
import { api } from '../../services/api';
import { Language } from '../../i18n/translations';
import { useLanguage } from '../../i18n/LanguageContext';
import { localizeApiError } from '../../i18n/helpers';

interface GameInviteModalProps {
  isOpen: boolean;
  onClose: () => void;
  inviteCode: string | null;
  onJoinedSuccess: (lobby: PickupLobby) => void;
  onRequireAuth?: () => void;
  onRestricted?: (info: {
    scope?: RestrictionScope;
    reason?: string | null;
    blockedUntil?: string | null;
  }) => void;
  currentLang?: Language;
}

export const GameInviteModal: React.FC<GameInviteModalProps> = ({
  isOpen,
  onClose,
  inviteCode,
  onJoinedSuccess,
  onRequireAuth,
  onRestricted,
  currentLang,
}) => {
  const { lang, t } = useLanguage(currentLang);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!isOpen || !inviteCode) return null;

  const handleJoin = async () => {
    if (!api.getToken()) {
      localStorage.setItem('pendingInviteCode', inviteCode);
      onClose();
      if (onRequireAuth) onRequireAuth();
      return;
    }
    setIsLoading(true);
    setError(null);
    try {
      const res = await api.joinLobbyByInvite(inviteCode);
      if (res.success && res.data) {
        onJoinedSuccess(res.data);
      } else {
        setError(localizeApiError(res.message, lang, t.playMod.inviteJoinFailed));
      }
    } catch (err: any) {
      if (
        err?.error === 'LOBBY_COOLDOWN' ||
        err?.error === 'BOOKING_BLOCKED' ||
        err?.data?.error === 'LOBBY_COOLDOWN' ||
        err?.data?.error === 'BOOKING_BLOCKED'
      ) {
        onClose();
        onRestricted?.({
          scope:
            err?.scope ||
            err?.data?.scope ||
            (err?.error === 'LOBBY_COOLDOWN' ? 'LOBBY' : 'BOOKING'),
          reason: err?.reason || err?.data?.reason || err?.message,
          blockedUntil: err?.blocked_until || err?.data?.blocked_until,
        });
      } else {
        setError(localizeApiError(err?.message, lang, t.playMod.inviteJoinNetworkError));
      }
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-fade-in">
      <div className="relative w-full max-w-md bg-white rounded-3xl shadow-2xl border border-slate-100 overflow-hidden p-6 text-center">
        <button
          type="button"
          onClick={onClose}
          aria-label={t.close}
          className="absolute top-4 right-4 w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-500 transition-colors"
        >
          <X className="w-4 h-4" />
        </button>

        <div className="w-16 h-16 rounded-3xl bg-[#E8F8F0] border border-[#00B050]/20 flex items-center justify-center text-3xl mx-auto mb-3 shadow-xs">
          ⚽
        </div>

        <h3 className="text-lg font-bold text-slate-900 mb-1">{t.playMod.inviteTitle}</h3>
        <p className="text-xs text-slate-500 mb-5">
          {t.playMod.inviteDesc}
        </p>

        {error && (
          <div className="p-3 mb-4 bg-red-50 border border-red-200 rounded-2xl flex items-start gap-2 text-xs text-red-700 text-left">
            <AlertCircle className="w-4 h-4 shrink-0 text-red-500 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        <div className="bg-slate-50 border border-slate-200/80 rounded-2xl p-4 mb-5 text-left space-y-2">
          <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
            {t.playMod.inviteCodeLabel}
          </div>
          <div className="text-sm font-mono font-bold text-slate-800 tracking-wider">
            {inviteCode}
          </div>
          <p className="text-[11px] text-slate-500">
            {t.playMod.inviteAutoApproveNote}
          </p>
        </div>

        <div className="flex gap-2">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 py-3 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold rounded-2xl text-xs transition-all"
          >
            {t.playMod.inviteCancel}
          </button>
          <button
            type="button"
            onClick={handleJoin}
            disabled={isLoading}
            className="flex-2 py-3 bg-[#00B050] hover:bg-[#009643] text-white font-bold rounded-2xl text-xs transition-all shadow-md active:scale-98 flex items-center justify-center gap-1.5 disabled:opacity-50"
          >
            {isLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Users className="w-4 h-4" />}
            {t.playMod.joinGameBtn}
          </button>
        </div>
      </div>
    </div>
  );
};
