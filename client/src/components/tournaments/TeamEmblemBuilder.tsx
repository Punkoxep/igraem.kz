import React, { useState } from 'react';
import { TeamEmblem } from './TeamEmblem';
import { EmblemShape, EmblemIcon, TeamEmblemConfig } from '../../types';

interface TeamEmblemBuilderProps {
  value: TeamEmblemConfig;
  onChange: (config: TeamEmblemConfig) => void;
  teamName?: string;
}

const SHAPES: { id: EmblemShape; label: string }[] = [
  { id: 'shield', label: 'Щит' },
  { id: 'circle', label: 'Круг' },
  { id: 'hexagon', label: 'Шестиугольник' },
  { id: 'diamond', label: 'Ромб' },
  { id: 'banner', label: 'Штандарт' },
  { id: 'star', label: 'Звезда' },
];

const ICONS: { id: EmblemIcon; label: string; emoji: string }[] = [
  { id: 'ball', label: 'Мяч', emoji: '⚽' },
  { id: 'trophy', label: 'Кубок', emoji: '🏆' },
  { id: 'crown', label: 'Корона', emoji: '👑' },
  { id: 'bolt', label: 'Молния', emoji: '⚡' },
  { id: 'flame', label: 'Огонь', emoji: '🔥' },
  { id: 'wolf', label: 'Волк', emoji: '🐺' },
  { id: 'eagle', label: 'Беркут', emoji: '🦅' },
  { id: 'lion', label: 'Лев', emoji: '🦁' },
  { id: 'shield', label: 'Защита', emoji: '🛡️' },
  { id: 'star', label: 'Звезда', emoji: '⭐' },
  { id: 'text', label: 'Буквы', emoji: '🔤' },
];

const SPORT_COLORS = [
  '#00B050', // Зеленый бренд
  '#009643', // Темно-зеленый
  '#0284C7', // Лазурный
  '#1D4ED8', // Синий
  '#4338CA', // Индиго
  '#7C3AED', // Фиолетовый
  '#DC2626', // Красный
  '#EA580C', // Оранжевый
  '#D97706', // Золотой
  '#0F172A', // Черный обсидиан
  '#475569', // Серый сланец
  '#FFFFFF', // Белый
];

export const TeamEmblemBuilder: React.FC<TeamEmblemBuilderProps> = ({
  value,
  onChange,
  teamName = 'Команда',
}) => {
  const [activeTab, setActiveTab] = useState<'shape' | 'colors' | 'icon'>('shape');

  const update = (patch: Partial<TeamEmblemConfig>) => {
    onChange({ ...value, ...patch });
  };

  return (
    <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3.5 space-y-3">
      {/* Live Preview Header */}
      <div className="flex items-center gap-3 bg-white p-3 rounded-xl border border-slate-200/80 shadow-2xs">
        <TeamEmblem config={value} name={teamName} size="xl" />
        <div className="flex-1 min-w-0">
          <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider block">
            Векторный герб команды
          </span>
          <h4 className="text-sm font-bold text-slate-800 truncate">{teamName || 'Название команды'}</h4>
          <p className="text-[11px] text-slate-500 mt-0.5">
            Форма: <span className="font-semibold text-slate-700">{value.shape}</span> • Иконка:{' '}
            <span className="font-semibold text-slate-700">{value.icon}</span>
          </p>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex bg-slate-200/70 p-1 rounded-xl gap-1 text-xs font-semibold text-slate-600">
        <button
          type="button"
          onClick={() => setActiveTab('shape')}
          className={`flex-1 py-1.5 rounded-lg transition-all cursor-pointer ${
            activeTab === 'shape' ? 'bg-white text-slate-900 shadow-2xs' : 'hover:text-slate-900'
          }`}
        >
          1. Форма
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('colors')}
          className={`flex-1 py-1.5 rounded-lg transition-all cursor-pointer ${
            activeTab === 'colors' ? 'bg-white text-slate-900 shadow-2xs' : 'hover:text-slate-900'
          }`}
        >
          2. Цвета
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('icon')}
          className={`flex-1 py-1.5 rounded-lg transition-all cursor-pointer ${
            activeTab === 'icon' ? 'bg-white text-slate-900 shadow-2xs' : 'hover:text-slate-900'
          }`}
        >
          3. Символ
        </button>
      </div>

      {/* Tab 1: Shape Selector */}
      {activeTab === 'shape' && (
        <div className="grid grid-cols-3 gap-1.5 animate-fade-in">
          {SHAPES.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => update({ shape: s.id })}
              className={`p-2 rounded-xl border flex flex-col items-center justify-center gap-1 transition-all cursor-pointer ${
                value.shape === s.id
                  ? 'bg-[#E8F8F0] border-[#00B050] text-[#00B050] font-bold shadow-2xs'
                  : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
              }`}
            >
              <TeamEmblem config={{ ...value, shape: s.id }} size="sm" />
              <span className="text-[10px] truncate">{s.label}</span>
            </button>
          ))}
        </div>
      )}

      {/* Tab 2: Color Pickers */}
      {activeTab === 'colors' && (
        <div className="space-y-3 animate-fade-in">
          <div>
            <label className="block text-[11px] font-semibold text-slate-700 mb-1.5">
              Основной цвет щита:
            </label>
            <div className="grid grid-cols-6 gap-2">
              {SPORT_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => update({ bgColor: c })}
                  style={{ backgroundColor: c }}
                  className={`w-8 h-8 rounded-xl border transition-transform cursor-pointer ${
                    value.bgColor === c ? 'scale-110 ring-2 ring-[#00B050] ring-offset-1' : 'border-slate-300'
                  }`}
                  title={c}
                />
              ))}
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-700 mb-1.5">
              Цвет окантовки и символа:
            </label>
            <div className="grid grid-cols-6 gap-2">
              {SPORT_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => update({ accentColor: c })}
                  style={{ backgroundColor: c }}
                  className={`w-8 h-8 rounded-xl border transition-transform cursor-pointer ${
                    value.accentColor === c ? 'scale-110 ring-2 ring-[#00B050] ring-offset-1' : 'border-slate-300'
                  }`}
                  title={c}
                />
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Tab 3: Icon Selector */}
      {activeTab === 'icon' && (
        <div className="space-y-2.5 animate-fade-in">
          <div className="grid grid-cols-4 gap-1.5">
            {ICONS.map((i) => (
              <button
                key={i.id}
                type="button"
                onClick={() => update({ icon: i.id })}
                className={`py-2 px-1 rounded-xl border flex flex-col items-center justify-center gap-1 transition-all cursor-pointer ${
                  value.icon === i.id
                    ? 'bg-[#E8F8F0] border-[#00B050] text-[#00B050] font-bold shadow-2xs'
                    : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                }`}
              >
                <span className="text-lg leading-none">{i.emoji}</span>
                <span className="text-[10px] truncate">{i.label}</span>
              </button>
            ))}
          </div>

          {value.icon === 'text' && (
            <div className="mt-2 bg-white p-2.5 rounded-xl border border-slate-200">
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                Аббревиатура на гербе (1-3 буквы):
              </label>
              <input
                type="text"
                maxLength={3}
                value={value.initials || ''}
                onChange={(e) => update({ initials: e.target.value.toUpperCase() })}
                placeholder={teamName.slice(0, 3).toUpperCase()}
                className="w-full px-3 py-1.5 text-xs border border-slate-200 rounded-lg uppercase font-black tracking-widest text-center"
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
};
