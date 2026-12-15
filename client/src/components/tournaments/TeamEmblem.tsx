import React from 'react';
import { TeamEmblemConfig } from '../../types';
import { useLanguage } from '../../i18n/LanguageContext';

interface TeamEmblemProps {
  config?: TeamEmblemConfig | null;
  name?: string;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
}

const SIZE_MAP = {
  xs: 'w-5 h-5 text-[9px]',
  sm: 'w-8 h-8 text-xs',
  md: 'w-12 h-12 text-sm',
  lg: 'w-16 h-16 text-base',
  xl: 'w-24 h-24 text-xl',
};

const PIXEL_SIZES = {
  xs: 20,
  sm: 32,
  md: 48,
  lg: 64,
  xl: 96,
};

export const TeamEmblem: React.FC<TeamEmblemProps> = ({
  config,
  name,
  size = 'md',
  className = '',
}) => {
  const { t } = useLanguage();
  const displayName = name || t.tournamentsMod.defaultTeamName;
  const shape = config?.shape || 'shield';
  const bgColor = config?.bgColor || '#00B050';
  const accentColor = config?.accentColor || '#FFFFFF';
  const icon = config?.icon || 'ball';
  const initials = (config?.initials || displayName.slice(0, 3)).toUpperCase();

  const px = PIXEL_SIZES[size] || 48;

  // Path definitions for shapes within 100x100 viewBox
  const renderShapePath = () => {
    switch (shape) {
      case 'circle':
        return <circle cx="50" cy="50" r="46" fill={bgColor} stroke={accentColor} strokeWidth="6" />;
      case 'hexagon':
        return (
          <polygon
            points="50,4 92,26 92,74 50,96 8,74 8,26"
            fill={bgColor}
            stroke={accentColor}
            strokeWidth="6"
            strokeLinejoin="round"
          />
        );
      case 'diamond':
        return (
          <polygon
            points="50,4 96,50 50,96 4,50"
            fill={bgColor}
            stroke={accentColor}
            strokeWidth="6"
            strokeLinejoin="round"
          />
        );
      case 'banner':
        return (
          <polygon
            points="10,6 90,6 90,75 50,96 10,75"
            fill={bgColor}
            stroke={accentColor}
            strokeWidth="6"
            strokeLinejoin="round"
          />
        );
      case 'star':
        return (
          <polygon
            points="50,4 62,34 96,36 70,58 78,92 50,74 22,92 30,58 4,36 38,34"
            fill={bgColor}
            stroke={accentColor}
            strokeWidth="5"
            strokeLinejoin="round"
          />
        );
      case 'shield':
      default:
        return (
          <path
            d="M50 4 C76 4, 92 14, 92 32 C92 70, 68 88, 50 96 C32 88, 8 70, 8 32 C8 14, 24 4, 50 4 Z"
            fill={bgColor}
            stroke={accentColor}
            strokeWidth="6"
            strokeLinejoin="round"
          />
        );
    }
  };

  // Vector icons within 100x100 viewBox
  const renderIcon = () => {
    if (icon === 'text' || !icon) {
      return (
        <text
          x="50"
          y="58"
          textAnchor="middle"
          fill={accentColor}
          fontSize="24"
          fontWeight="900"
          fontFamily="system-ui, sans-serif"
          letterSpacing="1"
        >
          {initials}
        </text>
      );
    }

    switch (icon) {
      case 'ball':
        return (
          <g fill="none" stroke={accentColor} strokeWidth="4">
            <circle cx="50" cy="50" r="22" fill={accentColor} fillOpacity="0.2" />
            <polygon points="50,40 59,47 56,58 44,58 41,47" fill={accentColor} />
            <path d="M50 40 L50 28 M59 47 L69 44 M56 58 L63 67 M44 58 L37 67 M41 47 L31 44" />
          </g>
        );
      case 'trophy':
        return (
          <g fill={accentColor}>
            <path d="M38 30 H62 V50 C62 56 57 61 50 61 C43 61 38 56 38 50 Z" />
            <path d="M47 61 H53 V72 H47 Z" />
            <rect x="36" y="72" width="28" height="6" rx="2" />
            <path d="M38 34 C30 34 26 40 26 46 C26 52 32 55 38 55" fill="none" stroke={accentColor} strokeWidth="3" />
            <path d="M62 34 C70 34 74 40 74 46 C74 52 68 55 62 55" fill="none" stroke={accentColor} strokeWidth="3" />
          </g>
        );
      case 'crown':
        return (
          <polygon
            points="28,64 72,64 74,40 60,50 50,32 40,50 26,40"
            fill={accentColor}
            stroke={bgColor}
            strokeWidth="2"
          />
        );
      case 'bolt':
        return (
          <polygon
            points="54,24 34,50 48,50 44,76 66,48 52,48"
            fill={accentColor}
            stroke={bgColor}
            strokeWidth="1.5"
          />
        );
      case 'flame':
        return (
          <path
            d="M50 24 C50 36 62 44 62 56 C62 66 54 74 46 74 C36 74 34 64 38 56 C40 52 44 48 44 42 C40 48 34 54 34 62 C34 72 42 78 52 78 C64 78 72 68 72 56 C72 40 56 32 50 24 Z"
            fill={accentColor}
          />
        );
      case 'wolf':
        return (
          <path
            d="M32 30 L40 44 L50 36 L60 44 L68 30 L66 56 L50 74 L34 56 Z"
            fill={accentColor}
            stroke={bgColor}
            strokeWidth="2"
          />
        );
      case 'eagle':
        return (
          <path
            d="M50 26 L66 40 L60 52 L50 46 L40 52 L34 40 Z M50 46 L58 64 L50 72 L42 64 Z"
            fill={accentColor}
          />
        );
      case 'lion':
        return (
          <g fill={accentColor}>
            <circle cx="50" cy="48" r="14" />
            <path d="M50 30 C36 30 32 42 32 54 C32 68 42 74 50 74 C58 74 68 68 68 54 C68 42 64 30 50 30 Z" fillOpacity="0.4" />
            <polygon points="50,48 46,54 54,54" fill={bgColor} />
          </g>
        );
      case 'star':
        return (
          <polygon
            points="50,26 56,42 72,42 60,52 64,68 50,58 36,68 40,52 28,42 44,42"
            fill={accentColor}
          />
        );
      case 'shield':
        return (
          <path
            d="M50 30 C64 30 70 36 70 46 C70 64 58 70 50 74 C42 70 30 64 30 46 C30 36 36 30 50 30 Z"
            fill={accentColor}
          />
        );
      default:
        return (
          <text
            x="50"
            y="58"
            textAnchor="middle"
            fill={accentColor}
            fontSize="24"
            fontWeight="900"
            fontFamily="system-ui, sans-serif"
          >
            {initials}
          </text>
        );
    }
  };

  return (
    <div
      className={`inline-flex items-center justify-center shrink-0 select-none overflow-hidden ${SIZE_MAP[size]} ${className}`}
      style={{ width: `${px}px`, height: `${px}px` }}
      title={displayName}
    >
      <svg
        viewBox="0 0 100 100"
        className="w-full h-full drop-shadow-xs transition-transform active:scale-95"
        xmlns="http://www.w3.org/2000/svg"
      >
        {renderShapePath()}
        {renderIcon()}
      </svg>
    </div>
  );
};
