import React, { useState } from 'react';
import { TournamentMatch, TeamRosterMember } from '../../types';
import { TeamEmblem } from './TeamEmblem';
import { api } from '../../services/api';
import {
  X,
  Play,
  RotateCcw,
  CheckCircle,
  AlertTriangle,
  Users,
  Shield,
  Loader2,
} from 'lucide-react';
import { useLanguage } from '../../i18n/LanguageContext';
import { formatTemplate, getIntlLocale, localizeApiError } from '../../i18n/helpers';

function formatEventsCount(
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

interface RefereeConsoleModalProps {
  isOpen: boolean;
  onClose: () => void;
  match: TournamentMatch;
  sportType?: string;
  onMatchUpdated: (updatedMatch: TournamentMatch) => void;
}

export const RefereeConsoleModal: React.FC<RefereeConsoleModalProps> = ({
  isOpen,
  onClose,
  match,
  sportType = 'FOOTBALL',
  onMatchUpdated,
}) => {
  const { lang, t } = useLanguage();
  const tm = t.tournamentsMod;
  const ref = tm.referee;
  const stagesMap = tm.stages as Record<string, string>;
  const rolesMap = tm.roles as Record<string, string>;

  if (!isOpen) return null;

  const normalizedSport = (sportType || match.tournament?.sportType || 'FOOTBALL').toUpperCase();

  const [currentMatch, setCurrentMatch] = useState<TournamentMatch>(match);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Состояние чек-ина явившихся игроков
  const initialAttended: string[] = currentMatch.matchDetails?.attendedUserIds || [];
  const [attendedIds, setAttendedIds] = useState<string[]>(initialAttended);

  // Выбор автора гола / карточки
  const [pickerModal, setPickerModal] = useState<{
    isOpen: boolean;
    type: 'GOAL' | 'CARD';
    team: 'A' | 'B';
    cardType?: 'YELLOW' | 'RED';
  }>({ isOpen: false, type: 'GOAL', team: 'A' });

  // Футбольный тайм
  const [half, setHalf] = useState<'1' | '2'>('1');

  const teamARoster: TeamRosterMember[] = (currentMatch.teamA as any)?.roster || [];
  const teamBRoster: TeamRosterMember[] = (currentMatch.teamB as any)?.roster || [];

  const details = currentMatch.matchDetails || {};
  const foulsA = details.foulsA || 0;
  const foulsB = details.foulsB || 0;
  const currentSetA = details.currentSetA || 0;
  const currentSetB = details.currentSetB || 0;
  const sets = details.sets || [];
  const timeline = details.timeline || [];
  const historyStack = details.historyStack || [];

  const toggleAttendance = (userId: string) => {
    setAttendedIds((prev) =>
      prev.includes(userId) ? prev.filter((id) => id !== userId) : [...prev, userId]
    );
  };

  const handleAction = async (action: string, payload?: any) => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.handleMatchAction(currentMatch.id, action, payload);
      if (res.success && res.data) {
        setCurrentMatch(res.data);
        onMatchUpdated(res.data);
      } else {
        throw new Error(localizeApiError(res.message, lang, ref.actionFailed));
      }
    } catch (err: any) {
      setError(localizeApiError(err.message, lang, ref.serverError));
    } finally {
      setLoading(false);
    }
  };

  const handleSaveCheckInAndStart = async () => {
    setLoading(true);
    setError(null);
    try {
      await api.handleMatchAction(currentMatch.id, 'CHECK_IN', { attendedUserIds: attendedIds });
      const res = await api.handleMatchAction(currentMatch.id, 'START_MATCH');
      if (res.success && res.data) {
        setCurrentMatch(res.data);
        onMatchUpdated(res.data);
      }
    } catch (err: any) {
      setError(localizeApiError(err.message, lang, ref.startError));
    } finally {
      setLoading(false);
    }
  };

  const isLive = currentMatch.status === 'LIVE';
  const isCompleted = currentMatch.status === 'COMPLETED';

  // Проверка правил завершения партии в волейболе (25 очков с разницей в 2, или 15 на тай-брейке)
  const isTieBreak = sets.length >= 2;
  const targetSetPoints = isTieBreak ? 15 : 25;
  const canFinishSet =
    (currentSetA >= targetSetPoints || currentSetB >= targetSetPoints) &&
    Math.abs(currentSetA - currentSetB) >= 2;

  // Проверка досрочной победы 21 очко в стритболе
  const streetballSuddenDeath =
    normalizedSport === 'STREETBALL' && (currentMatch.scoreA >= 21 || currentMatch.scoreB >= 21);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-black/60 backdrop-blur-xs animate-fade-in">
      <div className="relative w-[95vw] max-w-lg max-h-[92dvh] bg-white rounded-3xl shadow-2xl border border-slate-100 flex flex-col overflow-hidden my-auto">
        {/* Fixed Header */}
        <div className="shrink-0 px-4 py-3 bg-slate-900 text-white flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-[#00B050] flex items-center justify-center text-base">
              ⏱
            </div>
            <div>
              <div className="flex items-center gap-1.5">
                <h3 className="text-sm font-bold leading-tight">{ref.title}</h3>
                {isLive && (
                  <span className="px-1.5 py-0.5 bg-red-500 text-white text-[9px] font-black rounded-md animate-pulse">
                    {tm.statuses.LIVE}
                  </span>
                )}
                {isCompleted && (
                  <span className="px-1.5 py-0.5 bg-[#00B050] text-white text-[9px] font-bold rounded-md">
                    {tm.statuses.COMPLETED_UPPER}
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-400">
                {currentMatch.tournament?.title} • {stagesMap[currentMatch.stage] || currentMatch.stage}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={tm.common.close}
            title={tm.common.close}
            className="w-7 h-7 rounded-full bg-slate-800 hover:bg-slate-700 flex items-center justify-center text-slate-300 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {error && (
          <div className="p-2.5 bg-red-50 border-b border-red-200 text-xs text-red-700 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-red-500 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {/* Teams & Scoreboard */}
          <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3.5 flex items-center justify-between">
            {/* Team A */}
            <div className="flex-1 flex flex-col items-center text-center">
              <TeamEmblem config={currentMatch.teamA?.emblemConfig} size="md" />
              <span className="text-xs font-bold text-slate-800 mt-1 truncate max-w-[110px]">
                {currentMatch.teamA?.name || ref.teamA}
              </span>
              {normalizedSport === 'FOOTBALL' && (
                <span className="text-[10px] text-slate-500 font-semibold">
                  {ref.foulsLabel} <span className={foulsA >= 5 ? 'text-red-500 font-bold' : ''}>{foulsA}</span>
                </span>
              )}
            </div>

            {/* Score */}
            <div className="flex flex-col items-center px-3">
              <div className="text-2xl sm:text-3xl font-black text-slate-900 tracking-wider">
                {currentMatch.scoreA} : {currentMatch.scoreB}
              </div>
              {normalizedSport === 'VOLLEYBALL' && (
                <div className="text-xs font-bold text-[#00B050] mt-0.5">
                  {formatTemplate(ref.setLabel, { a: currentSetA, b: currentSetB })}
                </div>
              )}
              {sets.length > 0 && (
                <div className="text-[10px] text-slate-400 mt-0.5">
                  ({sets.map((s: any) => `${s.scoreA}:${s.scoreB}`).join(', ')})
                </div>
              )}
            </div>

            {/* Team B */}
            <div className="flex-1 flex flex-col items-center text-center">
              <TeamEmblem config={currentMatch.teamB?.emblemConfig} size="md" />
              <span className="text-xs font-bold text-slate-800 mt-1 truncate max-w-[110px]">
                {currentMatch.teamB?.name || ref.teamB}
              </span>
              {normalizedSport === 'FOOTBALL' && (
                <span className="text-[10px] text-slate-500 font-semibold">
                  {ref.foulsLabel} <span className={foulsB >= 5 ? 'text-red-500 font-bold' : ''}>{foulsB}</span>
                </span>
              )}
            </div>
          </div>

          {/* 1. ПРЕДМАТЧЕВЫЙ ЧЕК-ИН (Проверка состава) */}
          {!isLive && !isCompleted && (
            <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3.5 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                  <Users className="w-4 h-4 text-[#00B050]" />
                  {ref.attendanceTitle}
                </span>
                <span className="text-[10px] font-bold text-[#00B050] bg-[#E8F8F0] px-2 py-0.5 rounded-md">
                  {formatTemplate(ref.checkedInCount, { count: attendedIds.length })}
                </span>
              </div>

              {/* Rosters grid */}
              <div className="grid grid-cols-2 gap-2 text-xs">
                {/* Team A Roster */}
                <div className="bg-white p-2 rounded-xl border border-slate-200/80 space-y-1.5">
                  <div className="text-[11px] font-bold text-slate-600 truncate border-b border-slate-100 pb-1">
                    {currentMatch.teamA?.name}
                  </div>
                  {teamARoster.map((player) => {
                    const isChecked = attendedIds.includes(player.userId);
                    return (
                      <label
                        key={player.id}
                        className={`flex items-center gap-1.5 p-1 rounded-lg transition-colors cursor-pointer ${
                          isChecked ? 'bg-[#E8F8F0]' : 'hover:bg-slate-50'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => toggleAttendance(player.userId)}
                          className="accent-[#00B050] rounded"
                        />
                        {player.facePhotoData ? (
                          <img
                            src={player.facePhotoData}
                            alt={player.user?.full_name || tm.common.player}
                            className="w-6 h-6 rounded-full object-cover shrink-0 border border-slate-200"
                          />
                        ) : (
                          <div className="w-6 h-6 rounded-full bg-slate-200 text-slate-700 font-bold flex items-center justify-center text-[10px] shrink-0">
                            {(player.user?.full_name || tm.common.playerInitial).charAt(0).toUpperCase()}
                          </div>
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="text-[11px] font-semibold text-slate-800 truncate">
                            #{player.jerseyNumber} {player.user?.full_name}
                          </div>
                        </div>
                      </label>
                    );
                  })}
                </div>

                {/* Team B Roster */}
                <div className="bg-white p-2 rounded-xl border border-slate-200/80 space-y-1.5">
                  <div className="text-[11px] font-bold text-slate-600 truncate border-b border-slate-100 pb-1">
                    {currentMatch.teamB?.name}
                  </div>
                  {teamBRoster.map((player) => {
                    const isChecked = attendedIds.includes(player.userId);
                    return (
                      <label
                        key={player.id}
                        className={`flex items-center gap-1.5 p-1 rounded-lg transition-colors cursor-pointer ${
                          isChecked ? 'bg-[#E8F8F0]' : 'hover:bg-slate-50'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => toggleAttendance(player.userId)}
                          className="accent-[#00B050] rounded"
                        />
                        {player.facePhotoData ? (
                          <img
                            src={player.facePhotoData}
                            alt={player.user?.full_name || tm.common.player}
                            className="w-6 h-6 rounded-full object-cover shrink-0 border border-slate-200"
                          />
                        ) : (
                          <div className="w-6 h-6 rounded-full bg-slate-200 text-slate-700 font-bold flex items-center justify-center text-[10px] shrink-0">
                            {(player.user?.full_name || tm.common.playerInitial).charAt(0).toUpperCase()}
                          </div>
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="text-[11px] font-semibold text-slate-800 truncate">
                            #{player.jerseyNumber} {player.user?.full_name}
                          </div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>

              {/* Start match button */}
              <button
                type="button"
                onClick={handleSaveCheckInAndStart}
                disabled={loading}
                className="w-full py-3 bg-[#00B050] hover:bg-[#009643] text-white font-bold rounded-xl text-xs sm:text-sm flex items-center justify-center gap-2 transition-all shadow-md active:scale-98 cursor-pointer"
              >
                {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4 fill-white" />}
                <span>{ref.startMatchBtn}</span>
              </button>
            </div>
          )}

          {/* 2. СУДЕЙСКИЙ ПУЛЬТ LIVE */}
          {isLive && (
            <div className="space-y-3">
              {/* Предупреждения фолов */}
              {normalizedSport === 'FOOTBALL' && (foulsA >= 5 || foulsB >= 5) && (
                <div className="p-2.5 bg-amber-50 border border-amber-200 rounded-xl text-xs font-semibold text-amber-800 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                  <span>
                    {foulsA >= 6
                      ? formatTemplate(ref.sixthFoulWarning, { team: currentMatch.teamA?.name || ref.teamA })
                      : foulsB >= 6
                      ? formatTemplate(ref.sixthFoulWarning, { team: currentMatch.teamB?.name || ref.teamB })
                      : ref.fifthFoulWarning}
                  </span>
                </div>
              )}

              {/* Стритбол: Досрочная победа 21 очко */}
              {streetballSuddenDeath && (
                <div className="p-3 bg-[#E8F8F0] border border-[#00B050] rounded-xl text-xs font-bold text-[#00B050] flex items-center justify-between">
                  <span>{ref.streetball21Title}</span>
                  <button
                    type="button"
                    onClick={() => handleAction('FINISH_MATCH')}
                    className="px-2.5 py-1 bg-[#00B050] text-white rounded-lg text-xs font-bold"
                  >
                    {ref.finishBtn}
                  </button>
                </div>
              )}

              {/* Управление для ФУТБОЛА */}
              {normalizedSport === 'FOOTBALL' && (
                <div className="space-y-2.5">
                  {/* Переключатель тайма */}
                  <div className="flex bg-slate-100 p-1 rounded-xl text-xs font-bold text-slate-600">
                    <button
                      type="button"
                      onClick={() => setHalf('1')}
                      className={`flex-1 py-1.5 rounded-lg transition-all ${
                        half === '1' ? 'bg-white text-slate-900 shadow-2xs' : ''
                      }`}
                    >
                      {ref.half1}
                    </button>
                    <button
                      type="button"
                      onClick={() => setHalf('2')}
                      className={`flex-1 py-1.5 rounded-lg transition-all ${
                        half === '2' ? 'bg-white text-slate-900 shadow-2xs' : ''
                      }`}
                    >
                      {ref.half2}
                    </button>
                  </div>

                  {/* Кнопки голов */}
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setPickerModal({ isOpen: true, type: 'GOAL', team: 'A' })}
                      className="py-3 px-2 bg-[#00B050] hover:bg-[#009643] text-white font-bold rounded-xl text-xs sm:text-sm flex items-center justify-center gap-1.5 shadow-md active:scale-95 cursor-pointer"
                    >
                      <span>{formatTemplate(ref.addGoal, { team: currentMatch.teamA?.name || ref.teamA })}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setPickerModal({ isOpen: true, type: 'GOAL', team: 'B' })}
                      className="py-3 px-2 bg-[#00B050] hover:bg-[#009643] text-white font-bold rounded-xl text-xs sm:text-sm flex items-center justify-center gap-1.5 shadow-md active:scale-95 cursor-pointer"
                    >
                      <span>{formatTemplate(ref.addGoal, { team: currentMatch.teamB?.name || ref.teamB })}</span>
                    </button>
                  </div>

                  {/* Карточки и фолы */}
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    {/* Team A Actions */}
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleAction('SCORE_EVENT', { type: 'FOUL', team: 'A' })}
                        className="flex-1 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold rounded-lg"
                      >
                        {ref.addFoulA}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setPickerModal({ isOpen: true, type: 'CARD', team: 'A', cardType: 'YELLOW' })
                        }
                        className="px-2.5 py-2 bg-amber-100 hover:bg-amber-200 text-amber-800 font-bold rounded-lg"
                      >
                        {ref.yellowCardShort}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setPickerModal({ isOpen: true, type: 'CARD', team: 'A', cardType: 'RED' })
                        }
                        className="px-2.5 py-2 bg-red-100 hover:bg-red-200 text-red-800 font-bold rounded-lg"
                      >
                        {ref.redCardShort}
                      </button>
                    </div>

                    {/* Team B Actions */}
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleAction('SCORE_EVENT', { type: 'FOUL', team: 'B' })}
                        className="flex-1 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold rounded-lg"
                      >
                        {ref.addFoulB}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setPickerModal({ isOpen: true, type: 'CARD', team: 'B', cardType: 'YELLOW' })
                        }
                        className="px-2.5 py-2 bg-amber-100 hover:bg-amber-200 text-amber-800 font-bold rounded-lg"
                      >
                        {ref.yellowCardShort}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setPickerModal({ isOpen: true, type: 'CARD', team: 'B', cardType: 'RED' })
                        }
                        className="px-2.5 py-2 bg-red-100 hover:bg-red-200 text-red-800 font-bold rounded-lg"
                      >
                        {ref.redCardShort}
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* Управление для ВОЛЕЙБОЛА */}
              {normalizedSport === 'VOLLEYBALL' && (
                <div className="space-y-2.5">
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => handleAction('SCORE_EVENT', { type: 'POINT', team: 'A' })}
                      className="py-4 bg-[#00B050] hover:bg-[#009643] text-white font-bold rounded-xl text-base shadow-md active:scale-95 cursor-pointer"
                    >
                      {formatTemplate(ref.addPoint, { team: currentMatch.teamA?.name || ref.teamA })}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleAction('SCORE_EVENT', { type: 'POINT', team: 'B' })}
                      className="py-4 bg-[#00B050] hover:bg-[#009643] text-white font-bold rounded-xl text-base shadow-md active:scale-95 cursor-pointer"
                    >
                      {formatTemplate(ref.addPoint, { team: currentMatch.teamB?.name || ref.teamB })}
                    </button>
                  </div>

                  {canFinishSet && (
                    <button
                      type="button"
                      onClick={() => handleAction('SCORE_EVENT', { type: 'FINISH_SET' })}
                      className="w-full py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl text-xs sm:text-sm flex items-center justify-center gap-1.5 shadow-md active:scale-98 cursor-pointer animate-bounce"
                    >
                      <CheckCircle className="w-4 h-4" />
                      <span>
                        {formatTemplate(ref.finishSetBtn, {
                          team:
                            (currentSetA > currentSetB
                              ? currentMatch.teamA?.name
                              : currentMatch.teamB?.name) || '',
                        })}
                      </span>
                    </button>
                  )}
                </div>
              )}

              {/* Управление для СТРИТБОЛА / БАСКЕТБОЛА */}
              {(normalizedSport === 'STREETBALL' || normalizedSport === 'BASKETBALL') && (
                <div className="space-y-2">
                  <div className="grid grid-cols-2 gap-2">
                    {/* Team A */}
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleAction('SCORE_EVENT', { type: 'POINTS', team: 'A', points: 1 })}
                        className="flex-1 py-3 bg-[#00B050] text-white font-bold rounded-xl text-sm shadow-xs"
                      >
                        +1 A
                      </button>
                      <button
                        type="button"
                        onClick={() => handleAction('SCORE_EVENT', { type: 'POINTS', team: 'A', points: 2 })}
                        className="flex-1 py-3 bg-[#009643] text-white font-bold rounded-xl text-sm shadow-xs"
                      >
                        +2 A
                      </button>
                      {normalizedSport === 'BASKETBALL' && (
                        <button
                          type="button"
                          onClick={() => handleAction('SCORE_EVENT', { type: 'POINTS', team: 'A', points: 3 })}
                          className="flex-1 py-3 bg-emerald-800 text-white font-bold rounded-xl text-sm shadow-xs"
                        >
                          +3 A
                        </button>
                      )}
                    </div>

                    {/* Team B */}
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleAction('SCORE_EVENT', { type: 'POINTS', team: 'B', points: 1 })}
                        className="flex-1 py-3 bg-[#00B050] text-white font-bold rounded-xl text-sm shadow-xs"
                      >
                        +1 B
                      </button>
                      <button
                        type="button"
                        onClick={() => handleAction('SCORE_EVENT', { type: 'POINTS', team: 'B', points: 2 })}
                        className="flex-1 py-3 bg-[#009643] text-white font-bold rounded-xl text-sm shadow-xs"
                      >
                        +2 B
                      </button>
                      {normalizedSport === 'BASKETBALL' && (
                        <button
                          type="button"
                          onClick={() => handleAction('SCORE_EVENT', { type: 'POINTS', team: 'B', points: 3 })}
                          className="flex-1 py-3 bg-emerald-800 text-white font-bold rounded-xl text-sm shadow-xs"
                        >
                          +3 B
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* Undo & Finish Controls */}
              <div className="flex gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => handleAction('UNDO')}
                  disabled={historyStack.length === 0 || loading}
                  className="px-3.5 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold rounded-xl text-xs flex items-center gap-1.5 transition-all disabled:opacity-40 cursor-pointer"
                  title={ref.undoTitle}
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>{ref.undoBtn}</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleAction('FINISH_MATCH')}
                  disabled={loading}
                  className="flex-1 py-2.5 bg-slate-900 hover:bg-slate-800 text-white font-bold rounded-xl text-xs flex items-center justify-center gap-1.5 transition-all shadow-md active:scale-98 cursor-pointer"
                >
                  <CheckCircle className="w-4 h-4 text-[#00B050]" />
                  <span>{ref.finishMatchBtn}</span>
                </button>
              </div>
            </div>
          )}

          {/* 3. ПРОТОКОЛ / ХРОНИКА МАТЧА */}
          {timeline.length > 0 && (
            <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3 space-y-2">
              <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">
                {formatTemplate(ref.timelineHeader, {
                  events: formatEventsCount(timeline.length, tm.plurals.events, lang),
                })}
              </span>
              <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
                {timeline.map((event: any, idx: number) => (
                  <div
                    key={idx}
                    className="flex items-center justify-between text-xs bg-white px-2.5 py-1.5 rounded-lg border border-slate-200/80"
                  >
                    <span className="font-semibold text-slate-800">
                      {event.type === 'GOAL' &&
                        formatTemplate(ref.eventGoal, {
                          player: event.isAutogoal ? ref.ownGoalShort : event.playerName || tm.common.player,
                          team: (event.team === 'A' ? currentMatch.teamA?.name : currentMatch.teamB?.name) || event.team,
                        })}
                      {event.type === 'CARD' &&
                        formatTemplate(ref.eventCard, {
                          card: event.cardType === 'YELLOW' ? ref.yellowCardShort : ref.redCardShort,
                          player: event.playerName || tm.common.player,
                        })}
                      {event.type === 'FOUL' && formatTemplate(ref.eventFoul, { team: event.team })}
                      {event.type === 'SET_FINISHED' && formatTemplate(ref.eventSetFinished, { winner: event.winner })}
                      {event.type === 'POINTS' &&
                        formatTemplate(ref.eventPoints, { points: event.points, team: event.team })}
                    </span>
                    <span className="text-[10px] text-slate-400">
                      {new Date(event.time).toLocaleTimeString(getIntlLocale(lang), {
                        hour: '2-digit',
                        minute: '2-digit',
                        second: '2-digit',
                      })}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Modal: Goal / Card Picker */}
        {pickerModal.isOpen && (
          <div className="absolute inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="bg-white rounded-2xl p-4 w-full max-w-xs shadow-xl border border-slate-200 space-y-3">
              <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                <h4 className="text-xs font-bold text-slate-800">
                  {pickerModal.type === 'GOAL' ? ref.pickGoalScorer : ref.pickPlayer}
                </h4>
                <button
                  type="button"
                  onClick={() => setPickerModal({ isOpen: false, type: 'GOAL', team: 'A' })}
                  className="p-1 text-slate-400 hover:text-slate-600"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="space-y-1 max-h-48 overflow-y-auto">
                {(pickerModal.team === 'A' ? teamARoster : teamBRoster).map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      if (pickerModal.type === 'GOAL') {
                        handleAction('SCORE_EVENT', {
                          type: 'GOAL',
                          team: pickerModal.team,
                          playerId: p.userId,
                          playerName: p.user?.full_name || tm.common.player,
                          jerseyNumber: p.jerseyNumber,
                        });
                      } else {
                        handleAction('SCORE_EVENT', {
                          type: 'CARD',
                          team: pickerModal.team,
                          playerId: p.userId,
                          playerName: p.user?.full_name || tm.common.player,
                          cardType: pickerModal.cardType || 'YELLOW',
                        });
                      }
                      setPickerModal({ isOpen: false, type: 'GOAL', team: 'A' });
                    }}
                    className="w-full text-left p-2 rounded-lg hover:bg-slate-100 text-xs font-medium text-slate-800 flex items-center justify-between"
                  >
                    <span>#{p.jerseyNumber} {p.user?.full_name}</span>
                    <span className="text-[10px] text-slate-400">{rolesMap[p.role] || p.role}</span>
                  </button>
                ))}

                {pickerModal.type === 'GOAL' && (
                  <button
                    type="button"
                    onClick={() => {
                      handleAction('SCORE_EVENT', {
                        type: 'GOAL',
                        team: pickerModal.team,
                        isAutogoal: true,
                        playerName: ref.ownGoalShort,
                      });
                      setPickerModal({ isOpen: false, type: 'GOAL', team: 'A' });
                    }}
                    className="w-full text-left p-2 rounded-lg bg-amber-50 hover:bg-amber-100 text-xs font-bold text-amber-900"
                  >
                    {ref.opponentOwnGoal}
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
