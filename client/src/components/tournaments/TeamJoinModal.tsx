import React, { useState, useEffect } from 'react';
import { Team, TeamEmblemConfig } from '../../types';
import { api } from '../../services/api';
import { TeamEmblem } from './TeamEmblem';
import { FacePhotoCapture } from './FacePhotoCapture';
import { X, Users, Check, AlertCircle, Loader2 } from 'lucide-react';

interface TeamJoinModalProps {
  isOpen: boolean;
  onClose: () => void;
  inviteCode?: string;
  onSuccess?: (team: Team) => void;
  isAuthenticated: boolean;
  onRequireAuth: () => void;
}

export const TeamJoinModal: React.FC<TeamJoinModalProps> = ({
  isOpen,
  onClose,
  inviteCode = '',
  onSuccess,
  isAuthenticated,
  onRequireAuth,
}) => {
  if (!isOpen) return null;

  const [code, setCode] = useState(inviteCode);
  const [team, setTeam] = useState<Team | null>(null);
  const [loadingTeam, setLoadingTeam] = useState(false);
  const [jerseyNumber, setJerseyNumber] = useState<number>(10);
  const [role, setRole] = useState<'PLAYER' | 'GOALKEEPER'>('PLAYER');
  const [facePhoto, setFacePhoto] = useState<string>('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [joinedSuccess, setJoinedSuccess] = useState(false);

  useEffect(() => {
    if (inviteCode && inviteCode.trim().length >= 4) {
      setCode(inviteCode.trim().toUpperCase());
      fetchTeamPreview(inviteCode.trim().toUpperCase());
    }
  }, [inviteCode]);

  const fetchTeamPreview = async (c: string) => {
    setLoadingTeam(true);
    setError(null);
    try {
      const res = await api.getTeamByInvite(c);
      if (res.success && res.data) {
        setTeam(res.data);
      } else {
        setTeam(null);
        setError('Команда с таким инвайт-кодом не найдена');
      }
    } catch (err: any) {
      setTeam(null);
      setError(err.message || 'Ошибка поиска команды');
    } finally {
      setLoadingTeam(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAuthenticated) {
      if (typeof window !== 'undefined' && code.trim()) {
        localStorage.setItem('pendingTeamInvite', code.trim().toUpperCase());
      }
      onRequireAuth();
      return;
    }

    if (!code.trim()) {
      setError('Введите инвайт-код команды');
      return;
    }

    if (!facePhoto) {
      setError('Загрузите фотографию лица для прохождения фейс-контроля');
      return;
    }

    setSubmitting(true);
    setError(null);

    try {
      const res = await api.joinTeamByInvite(code.trim().toUpperCase(), {
        jerseyNumber: Number(jerseyNumber),
        role,
        facePhotoData: facePhoto,
      });

      if (res.success) {
        setJoinedSuccess(true);
        if (team && onSuccess) onSuccess(team);
      } else {
        throw new Error(res.message || 'Не удалось вступить в команду');
      }
    } catch (err: any) {
      setError(err.message || 'Ошибка при вступлении в команду');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-xs animate-fade-in">
      <div className="relative w-[95vw] max-w-md max-h-[90dvh] bg-white rounded-3xl shadow-2xl border border-slate-100 flex flex-col overflow-hidden my-auto">
        {/* Header */}
        <div className="shrink-0 px-4 py-3.5 border-b border-slate-100 flex items-center justify-between bg-white">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-[#E8F8F0] text-[#00B050] flex items-center justify-center text-base">
              👥
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-900 leading-tight">Вступление в команду</h3>
              <p className="text-[11px] text-slate-500">По инвайт-ссылке или коду</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-7 h-7 rounded-full bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-500 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Content */}
        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-4 space-y-3.5">
          {error && (
            <div className="p-2.5 bg-red-50 border border-red-200 rounded-xl text-xs text-red-600 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {joinedSuccess ? (
            <div className="p-6 text-center space-y-3">
              <div className="w-14 h-14 mx-auto rounded-full bg-[#E8F8F0] border-2 border-[#00B050] flex items-center justify-center text-2xl">
                🎉
              </div>
              <h4 className="text-base font-bold text-slate-900">Вы успешно вступили в команду!</h4>
              <p className="text-xs text-slate-500">
                Ваша заявка и фото лица направлены капитану и организаторам турнира.
              </p>
              <button
                type="button"
                onClick={onClose}
                className="w-full py-2.5 bg-[#00B050] hover:bg-[#009643] text-white font-bold rounded-xl text-xs transition-all shadow-md"
              >
                Отлично
              </button>
            </div>
          ) : (
            <>
              {/* Invite Code Input */}
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Инвайт-код команды (8 символов)
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    maxLength={10}
                    placeholder="Например: A1B2C3D4"
                    value={code}
                    onChange={(e) => {
                      const val = e.target.value.toUpperCase();
                      setCode(val);
                      if (val.length >= 6) fetchTeamPreview(val);
                    }}
                    className="flex-1 px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono uppercase tracking-widest text-slate-800 focus:bg-white focus:border-[#00B050] outline-hidden"
                  />
                  <button
                    type="button"
                    onClick={() => fetchTeamPreview(code)}
                    disabled={loadingTeam || code.length < 4}
                    className="px-3.5 py-2 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white rounded-xl text-xs font-semibold cursor-pointer"
                  >
                    {loadingTeam ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : 'Найти'}
                  </button>
                </div>
              </div>

              {/* Team Preview Card */}
              {team && (
                <div className="bg-[#E8F8F0]/40 border border-[#00B050]/30 rounded-2xl p-3 flex items-center gap-3 animate-fade-in">
                  <TeamEmblem config={team.emblemConfig} name={team.name} size="lg" />
                  <div className="flex-1 min-w-0">
                    <span className="text-[10px] uppercase font-bold text-[#00B050] tracking-wider block">
                      Команда найдена
                    </span>
                    <h4 className="text-sm font-bold text-slate-900 truncate">{team.name}</h4>
                    <p className="text-[11px] text-slate-600">
                      Капитан: <span className="font-semibold">{team.captain?.full_name || 'Организатор'}</span>
                    </p>
                    <p className="text-[10px] text-slate-500">
                      Вид спорта: <span className="font-semibold">{team.sportType}</span> • В составе:{' '}
                      <span className="font-semibold">{team._count?.roster || 0} игроков</span>
                    </p>
                  </div>
                </div>
              )}

              {/* Role & Jersey Number */}
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Игровой номер (1-99)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={99}
                    value={jerseyNumber}
                    onChange={(e) => setJerseyNumber(Number(e.target.value))}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:bg-white focus:border-[#00B050] outline-hidden"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Амплуа</label>
                  <select
                    value={role}
                    onChange={(e) => setRole(e.target.value as any)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 focus:bg-white focus:border-[#00B050] outline-hidden"
                  >
                    <option value="PLAYER">Полевой игрок</option>
                    <option value="GOALKEEPER">Вратарь</option>
                  </select>
                </div>
              </div>

              {/* Face Photo Capture (Mandatory) */}
              <FacePhotoCapture value={facePhoto} onChange={setFacePhoto} error={null} />

              {/* Submit */}
              <div className="pt-2">
                <button
                  type="submit"
                  disabled={submitting || !code.trim() || !facePhoto}
                  className="w-full py-3 bg-[#00B050] hover:bg-[#009643] text-white font-bold rounded-xl text-xs sm:text-sm flex items-center justify-center gap-2 transition-all shadow-md active:scale-98 disabled:opacity-50 cursor-pointer"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Вступление...</span>
                    </>
                  ) : (
                    <span>Вступить в состав команды</span>
                  )}
                </button>
              </div>
            </>
          )}
        </form>
      </div>
    </div>
  );
};
