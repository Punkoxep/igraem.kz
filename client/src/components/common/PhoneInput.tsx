import React from 'react';
import {
  formatKazakhstanPhoneDigits,
  handlePhoneChange,
  handlePhoneKeyDown,
} from '../../utils/phoneMask';

export interface PhoneInputProps {
  valueDigits: string;
  onChangeDigits: (digits: string) => void;
  placeholder?: string;
  required?: boolean;
  autoFocus?: boolean;
  disabled?: boolean;
  id?: string;
  name?: string;
  className?: string;
  containerClassName?: string;
  showPrefixBadge?: boolean;
}

export const PhoneInput: React.FC<PhoneInputProps> = ({
  valueDigits,
  onChangeDigits,
  placeholder = '(771) 000-00-00',
  required = false,
  autoFocus = false,
  disabled = false,
  id,
  name,
  className = 'w-full py-3 px-3 text-slate-900 font-semibold text-sm outline-none font-mono placeholder:text-slate-400 placeholder:font-normal bg-transparent',
  containerClassName = 'flex items-center bg-white border border-slate-300 focus-within:border-[#00B050] focus-within:ring-1 focus-within:ring-[#00B050] rounded-xl overflow-hidden transition-all shadow-xs',
  showPrefixBadge = true,
}) => {
  return (
    <div className={containerClassName}>
      {showPrefixBadge && (
        <div className="flex items-center gap-1.5 px-3.5 py-3 bg-slate-50 border-r border-slate-200 shrink-0 select-none">
          <span className="text-lg leading-none">🇰🇿</span>
          <span className="text-sm font-bold text-slate-800">+7</span>
        </div>
      )}
      <input
        type="tel"
        inputMode="tel"
        id={id}
        name={name}
        value={formatKazakhstanPhoneDigits(valueDigits)}
        onChange={(e) => handlePhoneChange(e, onChangeDigits)}
        onKeyDown={(e) => handlePhoneKeyDown(e, valueDigits, onChangeDigits)}
        placeholder={placeholder}
        required={required}
        autoFocus={autoFocus}
        disabled={disabled}
        className={className}
      />
    </div>
  );
};
