/**
 * @file Logo.tsx
 * @description Brand mark + IGRAEM.KZ wordmark matching Figma design tokens (#00A859 / #0A0A0A).
 */
import React from 'react';
import logoMarkSvg from '../assets/auth/logo-mark.svg';

interface LogoProps {
  className?: string;
  size?: 'sm' | 'md' | 'lg';
}

export const Logo: React.FC<LogoProps> = ({ className = '', size = 'md' }) => {
  const iconSizeClass = size === 'sm' ? 'w-5 h-6' : size === 'lg' ? 'w-8 h-10' : 'w-6 h-7 sm:w-7 sm:h-8';
  const textSizeClass = size === 'sm' ? 'text-sm' : size === 'lg' ? 'text-xl' : 'text-[15px] sm:text-base';

  return (
    <div className={`flex items-center gap-1.5 select-none shrink-0 ${className}`}>
      <div className={`${iconSizeClass} shrink-0 flex items-center justify-center`}>
        <img
          src={logoMarkSvg}
          alt="IGRAEM.KZ"
          className="w-full h-full object-contain"
        />
      </div>

      <div className={`flex items-baseline font-extrabold tracking-tight leading-none whitespace-nowrap ${textSizeClass}`}>
        <span className="font-extrabold text-foreground tracking-tight whitespace-nowrap">IGRAEM</span>
        <span className="font-extrabold text-primary tracking-tight whitespace-nowrap">.KZ</span>
      </div>
    </div>
  );
};
