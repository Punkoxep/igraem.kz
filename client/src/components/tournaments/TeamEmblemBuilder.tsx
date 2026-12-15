import React, { useState } from 'react';
import { TeamEmblem } from './TeamEmblem';
import { EmblemShape, EmblemIcon, TeamEmblemConfig } from '../../types';
import { useLanguage } from '../../i18n/LanguageContext';

interface TeamEmblemBuilderProps {
  value: TeamEmblemConfig;
  onChange: (config: TeamEmblemConfig) => void;
  teamName?: string;
}

const SHAPE_IDS: EmblemShape[] = ['shield', 'circle', 'hexagon', 'diamond', 'banner', 'star'];

const ICONS: { id: EmblemIcon; emoji: string }[] = [
  { id: 'ball', emoji: '⚽' },
  { id: 'trophy', emoji: '🏆' },
  { id: 'crown', emoji: '👑' },
  { id: 'bolt', emoji: '⚡' },
  { id: 'flame', emoji: '🔥' },
  { id: 'wolf', emoji: '🐺' },
  { id: 'eagle', emoji: '🦅' },
  { id: 'lion', emoji: '🦁' },
  { id: 'shield', emoji: '🛡️' },
  { id: 'star', emoji: '⭐' },
  { id: 'text', emoji: '🔤' },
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
  teamName,
}) => {
  const { t } = useLanguage();
  const em = t.tournamentsMod.emblem;
  const effectiveTeamName = teamName || t.tournamentsMod.defaultTeamName;
  const [activeTab, setActiveTab] = useState<'shape' | 'colors' | 'icon'>('shape');

  const update = (patch: Partial<TeamEmblemConfig>) => {
    onChange({ ...value, ...patch });
  };

  return (
    <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3.5 space-y-3">
      {/* Live Preview Header */}
      <div className="flex items-center gap-3 bg-white p-3 rounded-xl border border-slate-200/80 shadow-2xs">
        <TeamEmblem config={value} name={effectiveTeamName} size="xl" />
        <div className="flex-1 min-w-0">
          <span className="text-[10px] uppercase font-bold text-slate-400 tracking-wider block">
            {em.vectorCrest}
          </span>
          <h4 className="text-sm font-bold text-slate-800 truncate">{teamName || em.teamNamePlaceholder}</h4>
          <p className="text-[11px] text-slate-500 mt-0.5">
            {em.shapeLabel} <span className="font-semibold text-slate-700">{em.shapes[value.shape] || value.shape}</span> • {em.iconLabel}{' '}
            <span className="font-semibold text-slate-700">{em.icons[value.icon] || value.icon}</span>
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
          {em.tabShape}
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('colors')}
          className={`flex-1 py-1.5 rounded-lg transition-all cursor-pointer ${
            activeTab === 'colors' ? 'bg-white text-slate-900 shadow-2xs' : 'hover:text-slate-900'
          }`}
        >
          {em.tabColors}
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('icon')}
          className={`flex-1 py-1.5 rounded-lg transition-all cursor-pointer ${
            activeTab === 'icon' ? 'bg-white text-slate-900 shadow-2xs' : 'hover:text-slate-900'
          }`}
        >
          {em.tabIcon}
        </button>
      </div>

      {/* Tab 1: Shape Selector */}
      {activeTab === 'shape' && (
        <div className="grid grid-cols-3 gap-1.5 animate-fade-in">
          {SHAPE_IDS.map((shapeId) => (
            <button
              key={shapeId}
              type="button"
              onClick={() => update({ shape: shapeId })}
              className={`p-2 rounded-xl border flex flex-col items-center justify-center gap-1 transition-all cursor-pointer ${
                value.shape === shapeId
                  ? 'bg-[#E8F8F0] border-[#00B050] text-[#00B050] font-bold shadow-2xs'
                  : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
              }`}
            >
              <TeamEmblem config={{ ...value, shape: shapeId }} size="sm" />
              <span className="text-[10px] truncate">{em.shapes[shapeId]}</span>
            </button>
          ))}
        </div>
      )}

      {/* Tab 2: Color Pickers */}
      {activeTab === 'colors' && (
        <div className="space-y-3 animate-fade-in">
          <div>
            <label className="block text-[11px] font-semibold text-slate-700 mb-1.5">
              {em.primaryColor}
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
              {em.accentColor}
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
                <span className="text-[10px] truncate">{em.icons[i.id]}</span>
              </button>
            ))}
          </div>

          {value.icon === 'text' && (
            <div className="mt-2 bg-white p-2.5 rounded-xl border border-slate-200">
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                {em.initialsLabel}
              </label>
              <input
                type="text"
                maxLength={3}
                value={value.initials || ''}
                onChange={(e) => update({ initials: e.target.value.toUpperCase() })}
                placeholder={effectiveTeamName.slice(0, 3).toUpperCase()}
                className="w-full px-3 py-1.5 text-xs border border-slate-200 rounded-lg uppercase font-black tracking-widest text-center"
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
};
