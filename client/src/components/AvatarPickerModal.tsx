import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, Check, Loader2, AlertCircle } from 'lucide-react';
import { Language } from '../i18n/translations';
import { useLanguage } from '../i18n/LanguageContext';
import { formatTemplate } from '../i18n/helpers';
import {
  PRESET_AVATARS,
  DEFAULT_PRESET_AVATAR_SRC,
  isPresetAvatarUrl,
} from '../config/avatars';
import { Button } from '@/components/ui/button';
import { Alert, AlertDescription } from '@/components/ui/alert';

interface AvatarPickerModalProps {
  isOpen: boolean;
  currentAvatarUrl?: string | null;
  currentLang?: Language;
  isSaving?: boolean;
  errorMessage?: string | null;
  onClose: () => void;
  onSave: (avatarSrc: string) => Promise<void> | void;
}

export const AvatarPickerModal: React.FC<AvatarPickerModalProps> = ({
  isOpen,
  currentAvatarUrl,
  currentLang,
  isSaving = false,
  errorMessage = null,
  onClose,
  onSave,
}) => {
  const { t } = useLanguage(currentLang);
  const [selectedSrc, setSelectedSrc] = useState<string>(() =>
    isPresetAvatarUrl(currentAvatarUrl) ? currentAvatarUrl! : DEFAULT_PRESET_AVATAR_SRC
  );

  useEffect(() => {
    if (!isOpen) return;
    setSelectedSrc(
      isPresetAvatarUrl(currentAvatarUrl) ? currentAvatarUrl! : DEFAULT_PRESET_AVATAR_SRC
    );
  }, [isOpen, currentAvatarUrl]);

  useEffect(() => {
    if (!isOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSaving) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, isSaving, onClose]);

  if (!isOpen) return null;

  const content = (
    <div
      data-testid="avatar-picker-backdrop"
      onClick={() => {
        if (!isSaving) onClose();
      }}
      className="fixed inset-0 z-[80] bg-black/40 flex items-stretch md:items-center justify-center md:p-4 animate-fade-in"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="avatar-picker-title"
        data-testid="avatar-picker-modal"
        onClick={(e) => e.stopPropagation()}
        className="w-full h-full md:max-w-[420px] md:h-[860px] md:max-h-[calc(100dvh-2rem)] md:rounded-[28px] bg-secondary flex flex-col overflow-hidden shadow-2xl border-0 md:border md:border-border"
      >
        {/* Top Bar (#4234:4366) */}
        <header className="h-[58px] px-3 bg-background border-b border-border flex items-center gap-2 shrink-0">
          <button
            type="button"
            data-testid="avatar-picker-close-btn"
            aria-label={t.back}
            disabled={isSaving}
            onClick={onClose}
            className="w-10 h-10 rounded-[10px] flex items-center justify-center text-foreground hover:bg-secondary transition-colors cursor-pointer disabled:opacity-60"
          >
            <ArrowLeft className="w-6 h-6" aria-hidden="true" />
          </button>
          <h2
            id="avatar-picker-title"
            className="text-lg leading-7 font-bold text-foreground truncate"
          >
            {t.profileMod.avatarPickerTitle}
          </h2>
        </header>

        {/* Scrollable Grid Area (#4234:4172) */}
        <div className="flex-1 min-h-0 overflow-y-auto p-4 flex flex-col gap-3">
          {errorMessage && (
            <Alert variant="destructive" className="rounded-[10px]">
              <AlertCircle className="w-4 h-4" />
              <AlertDescription className="text-xs leading-relaxed">
                {errorMessage}
              </AlertDescription>
            </Alert>
          )}

          <div
            data-testid="avatar-picker-grid"
            className="bg-background rounded-[10px] p-4 grid grid-cols-4 gap-2"
          >
            {PRESET_AVATARS.map((preset, idx) => {
              const isSelected = selectedSrc === preset.src;
              return (
                <button
                  key={preset.id}
                  type="button"
                  data-testid={`avatar-preset-${preset.id}`}
                  aria-pressed={isSelected}
                  aria-label={formatTemplate(t.profileMod.avatarPresetOption, { num: idx + 1 })}
                  disabled={isSaving}
                  onClick={() => setSelectedSrc(preset.src)}
                  className="relative aspect-square w-full rounded-full cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-70"
                >
                  <span
                    className={`block w-full h-full rounded-full bg-mint-surface overflow-hidden transition-all ${
                      isSelected
                        ? 'ring-2 ring-primary'
                        : 'hover:ring-2 hover:ring-primary/40'
                    }`}
                  >
                    <img
                      src={preset.src}
                      alt=""
                      className="w-full h-full object-cover select-none"
                    />
                  </span>

                  {isSelected && (
                    <span
                      aria-hidden="true"
                      className="absolute bottom-0 right-0 w-6 h-6 rounded-full bg-primary text-white flex items-center justify-center shadow-xs"
                    >
                      <Check className="w-3 h-3 stroke-[3]" />
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Bottom Panel (#4234:4173) */}
        <footer className="shrink-0 bg-background border-t border-border pt-3 px-4 pb-4 flex flex-col gap-2">
          <Button
            type="button"
            data-testid="avatar-picker-save-btn"
            disabled={isSaving}
            onClick={() => onSave(selectedSrc)}
            className="w-full h-11 px-2.5 rounded-[10px] bg-brand-dark hover:bg-primary text-primary-foreground text-sm leading-5 font-medium shadow-none gap-2"
          >
            {isSaving && <Loader2 className="w-4 h-4 animate-spin shrink-0" />}
            <span>
              {isSaving ? t.profileMod.savingAvatarBtn : t.profileMod.saveAvatarBtn}
            </span>
          </Button>
          <p className="text-xs leading-4 font-normal text-nav-inactive text-center">
            {t.profileMod.avatarSaveHint}
          </p>
        </footer>
      </div>
    </div>
  );

  return createPortal(content, document.body);
};
