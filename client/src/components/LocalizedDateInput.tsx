import React, { useRef } from 'react';
import { Calendar } from 'lucide-react';
import { Language } from '../i18n/types';
import { useLanguage } from '../i18n/LanguageContext';
import { formatShortDate } from '../i18n/dateFormat';
import { cn } from '@/lib/utils';

export interface LocalizedDateInputProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type' | 'className'> {
  value?: string;
  onChange?: React.ChangeEventHandler<HTMLInputElement>;
  placeholder?: string;
  currentLang?: Language;
  className?: string;
  displayClassName?: string;
  leadingIcon?: React.ReactNode;
  hideIcon?: boolean;
  iconClassName?: string;
  'data-testid'?: string;
}

export const LocalizedDateInput: React.FC<LocalizedDateInputProps> = ({
  value = '',
  onChange,
  placeholder,
  currentLang,
  className,
  displayClassName,
  leadingIcon,
  hideIcon = false,
  iconClassName,
  disabled,
  'data-testid': dataTestId,
  ...inputProps
}) => {
  const { lang, t } = useLanguage(currentLang);
  const inputRef = useRef<HTMLInputElement>(null);

  const formattedText = value ? formatShortDate(value, lang) : '';
  const displayLabel = formattedText || placeholder || t.selectDatePlaceholder;

  const handleOpenPicker = () => {
    if (disabled) return;
    try {
      (inputRef.current as any)?.showPicker?.();
    } catch {
      // iOS Safari / unsupported browsers open picker directly via the overlaid native input
    }
  };

  return (
    <div
      onClick={handleOpenPicker}
      data-slot="localized-date-wrapper"
      className={cn(
        'relative flex items-center justify-between gap-2 w-full min-w-0 max-w-full overflow-hidden box-border select-none',
        'h-11 md:h-9 rounded-[10px] border border-input bg-background px-3 text-base md:text-sm text-left shadow-xs transition-[color,box-shadow]',
        'focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/50',
        disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer',
        className
      )}
    >
      {leadingIcon && <span className="shrink-0 flex items-center">{leadingIcon}</span>}

      <span
        data-slot="localized-date-display"
        className={cn(
          'flex-1 min-w-0 truncate text-left font-normal',
          !formattedText && 'text-muted-foreground',
          displayClassName
        )}
      >
        {displayLabel}
      </span>

      {!hideIcon && (
        <Calendar
          aria-hidden="true"
          className={cn('w-4 h-4 text-muted-foreground shrink-0 pointer-events-none', iconClassName)}
        />
      )}

      <input
        ref={inputRef}
        type="date"
        data-localized-native="true"
        data-testid={dataTestId}
        value={value}
        onChange={onChange}
        disabled={disabled}
        className="absolute inset-0 w-full h-full min-h-0 opacity-0 cursor-pointer disabled:cursor-not-allowed"
        {...inputProps}
      />
    </div>
  );
};
