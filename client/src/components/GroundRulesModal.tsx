/**
 * @file GroundRulesModal.tsx
 * @description Модальное окно/шторка «Правила пользования площадкой» строго по макету Figma (#4164:5346).
 */
import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Check, CheckCircle2, Smile, X } from 'lucide-react';
import { Language, translations } from '../i18n/translations';

interface GroundRulesModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentLang?: Language;
}

export const GroundRulesModal: React.FC<GroundRulesModalProps> = ({
  isOpen,
  onClose,
  currentLang = 'ru',
}) => {
  useEffect(() => {
    if (!isOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const t = translations[currentLang]?.groundRules || translations.ru.groundRules;

  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center bg-black/25 animate-fade-in"
      data-testid="ground-rules-backdrop"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="ground-rules-title"
        data-testid="ground-rules-modal"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[402px] max-h-[90vh] overflow-y-auto bg-background border border-border rounded-t-[14px] sm:rounded-[14px] shadow-2xl animate-slide-up text-foreground"
      >
        {/* Body */}
        <div className="relative px-4 pt-4 pb-8 flex flex-col gap-3">
          <button
            type="button"
            data-testid="ground-rules-close"
            onClick={onClose}
            aria-label={translations[currentLang]?.close || 'Закрыть'}
            className="absolute top-4 right-4 w-9 h-9 rounded-[10px] bg-secondary hover:bg-secondary/80 flex items-center justify-center text-foreground transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>

          <h2
            id="ground-rules-title"
            className="text-lg leading-7 font-bold text-foreground text-center whitespace-pre-line px-10"
          >
            {t.title}
          </h2>

          {/* Green Callout */}
          <div className="bg-emerald-tint rounded-[10px] p-3 flex flex-col items-center gap-1 text-center">
            <Smile className="w-10 h-10 text-brand-dark stroke-[1.75]" aria-hidden="true" />
            <p className="text-base leading-6 font-bold text-brand-dark">
              {t.callout}
            </p>
          </div>

          {/* Rules Checklist */}
          <div className="bg-secondary rounded-[10px] p-3 flex flex-col gap-2">
            {t.items.map((ruleText, idx) => (
              <div key={idx} className="flex items-start gap-2">
                <CheckCircle2
                  className="w-5 h-5 text-primary shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <p className="text-sm leading-5 font-medium text-foreground">
                  {ruleText}
                </p>
              </div>
            ))}
          </div>
        </div>

        {/* Footer */}
        <div className="bg-secondary border-t border-border p-4 flex items-center">
          <button
            type="button"
            data-testid="ground-rules-confirm"
            onClick={onClose}
            className="w-full h-9 px-2.5 rounded-[10px] bg-primary hover:bg-primary/90 text-primary-foreground text-sm leading-5 font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
          >
            <Check className="w-4 h-4 shrink-0" />
            <span>{t.confirmBtn}</span>
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};
