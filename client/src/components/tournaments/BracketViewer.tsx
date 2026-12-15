import React from 'react';
import { TournamentMatch } from '../../types';
import { TeamEmblem } from './TeamEmblem';
import { Trophy, Clock, MapPin, Award } from 'lucide-react';
import { useLanguage } from '../../i18n/LanguageContext';
import { getIntlLocale } from '../../i18n/helpers';

interface BracketViewerProps {
  matches: TournamentMatch[];
  onOpenMatch: (match: TournamentMatch) => void;
  canManageMatches?: boolean;
  tournamentLocation?: string;
}

function formatMatchesCount(
  count: number,
  forms: { one: string; few: string; many: string },
  lang: 'ru' | 'kk' | 'en'
): string {
  if (lang === 'kk') return `${count} ${forms.one}`;
  if (lang === 'en') return `${count} ${count === 1 ? forms.one : forms.many}`;
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return `${count} ${forms.one}`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${count} ${forms.few}`;
  return `${count} ${forms.many}`;
}

export const BracketViewer: React.FC<BracketViewerProps> = ({
  matches,
  onOpenMatch,
  canManageMatches,
  tournamentLocation,
}) => {
  const { lang, t } = useLanguage();
  const tm = t.tournamentsMod;
  const stagesMap = tm.stages as Record<string, string>;

  if (!matches || matches.length === 0) {
    return (
      <div className="p-8 text-center text-slate-400 bg-slate-50 rounded-2xl border border-slate-200">
        <Trophy className="w-10 h-10 mx-auto text-slate-300 mb-2" />
        <p className="text-xs font-semibold">{tm.bracket.emptyTitle}</p>
        <p className="text-[10px] text-slate-400 mt-0.5">
          {tm.bracket.emptyHint}
        </p>
      </div>
    );
  }

  // Группировка матчей по стадиям раундов
  const stagesOrder = ['ROUND_OF_16', 'QUARTER', 'SEMI', 'FINAL', 'GROUP_ROUND'];
  const matchesByStage: Record<string, TournamentMatch[]> = {};

  for (const m of matches) {
    const stage = m.stage || 'GROUP_ROUND';
    if (!matchesByStage[stage]) matchesByStage[stage] = [];
    matchesByStage[stage].push(m);
  }

  // Сортировка стадий
  const presentStages = stagesOrder.filter((s) => matchesByStage[s]?.length > 0);

  return (
    <div className="space-y-4">
      {/* Horizontal scrollable bracket columns */}
      <div className="flex gap-4 overflow-x-auto pb-4 pt-1 snap-x">
        {presentStages.map((stageKey) => {
          const stageMatches = matchesByStage[stageKey].sort((a, b) => a.matchOrder - b.matchOrder);
          const isFinal = stageKey === 'FINAL';

          return (
            <div
              key={stageKey}
              className={`shrink-0 w-64 sm:w-72 flex flex-col gap-3 snap-start ${
                isFinal ? 'bg-amber-50/50 p-2.5 rounded-2xl border border-amber-200/60' : ''
              }`}
            >
              {/* Stage Header */}
              <div className="flex items-center justify-between px-1">
                <span className="text-xs font-black uppercase tracking-wider text-slate-600 flex items-center gap-1.5">
                  {isFinal && <Award className="w-4 h-4 text-amber-500" />}
                  {stagesMap[stageKey] || stageKey}
                </span>
                <span className="text-[10px] font-bold text-slate-400 bg-slate-100 px-1.5 py-0.5 rounded-md">
                  {formatMatchesCount(stageMatches.length, tm.plurals.matches, lang)}
                </span>
              </div>

              {/* Match Cards in this stage */}
              <div className="space-y-2.5">
                {stageMatches.map((match) => {
                  const isLive = match.status === 'LIVE';
                  const isCompleted = match.status === 'COMPLETED';
                  const winnerId = match.winnerTeamId;

                  return (
                    <div
                      key={match.id}
                      onClick={() => onOpenMatch(match)}
                      className={`relative bg-white rounded-xl border p-2.5 shadow-2xs hover:shadow-md transition-all cursor-pointer ${
                        isLive
                          ? 'border-[#00B050] ring-1 ring-[#00B050]/30 animate-pulse'
                          : isCompleted
                          ? 'border-slate-200'
                          : 'border-slate-200 hover:border-slate-300'
                      }`}
                    >
                      {/* Match Meta: Time & Court */}
                      <div className="flex items-center justify-between text-[10px] text-slate-400 mb-2 border-b border-slate-100 pb-1.5">
                        <span className="flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          {match.startTime
                            ? new Date(match.startTime).toLocaleTimeString(getIntlLocale(lang), { hour: '2-digit', minute: '2-digit' })
                            : tm.bracket.timeUnassigned}
                        </span>
                        {isLive && (
                          <span className="px-1.5 py-0.5 bg-red-500 text-white font-black text-[9px] rounded-md animate-pulse">
                            {tm.statuses.LIVE}
                          </span>
                        )}
                        {isCompleted && (
                          <span className="text-[#00B050] font-bold">{tm.statuses.COMPLETED}</span>
                        )}
                        {!isLive && !isCompleted && (
                          <span className="flex items-center gap-0.5 truncate max-w-[120px]">
                            <MapPin className="w-3 h-3 text-slate-400 shrink-0" />
                            <span className="truncate">{match.ground?.name || tournamentLocation || tm.common.matchLocationFallback}</span>
                          </span>
                        )}
                      </div>

                      {/* Team A */}
                      <div
                        className={`flex items-center justify-between p-1.5 rounded-lg transition-colors ${
                          winnerId && winnerId === match.teamAId
                            ? 'bg-[#E8F8F0] font-bold text-slate-900'
                            : 'text-slate-700'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          {match.teamA ? (
                            <>
                              <TeamEmblem config={match.teamA.emblemConfig} size="xs" />
                              <span className="text-xs truncate">{match.teamA.name}</span>
                            </>
                          ) : (
                            <span className="text-xs text-slate-400 italic">{tm.bracket.awaitingOpponent}</span>
                          )}
                        </div>
                        <span className="text-xs font-bold text-slate-900 px-1">
                          {isCompleted || isLive ? match.scoreA : '-'}
                        </span>
                      </div>

                      {/* Team B */}
                      <div
                        className={`flex items-center justify-between p-1.5 rounded-lg mt-1 transition-colors ${
                          winnerId && winnerId === match.teamBId
                            ? 'bg-[#E8F8F0] font-bold text-slate-900'
                            : 'text-slate-700'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          {match.teamB ? (
                            <>
                              <TeamEmblem config={match.teamB.emblemConfig} size="xs" />
                              <span className="text-xs truncate">{match.teamB.name}</span>
                            </>
                          ) : (
                            <span className="text-xs text-slate-400 italic">{tm.bracket.awaitingOpponent}</span>
                          )}
                        </div>
                        <span className="text-xs font-bold text-slate-900 px-1">
                          {isCompleted || isLive ? match.scoreB : '-'}
                        </span>
                      </div>

                      {/* Referee Action Button */}
                      {(canManageMatches || isLive) && (
                        <div className="mt-2 pt-1.5 border-t border-slate-100 flex justify-end">
                          <button
                            type="button"
                            className="px-2 py-1 bg-slate-900 hover:bg-slate-800 text-white rounded-lg text-[10px] font-semibold transition-all"
                          >
                            {isLive ? tm.bracket.refereeConsoleLive : tm.bracket.refereeProtocol}
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
