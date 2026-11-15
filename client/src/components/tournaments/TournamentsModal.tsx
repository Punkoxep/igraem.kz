import React, { useState, useEffect } from 'react';
import { Tournament, Team, TournamentMatch, Venue, TeamEmblemConfig } from '../../types';
import { api } from '../../services/api';
import { TeamEmblem } from './TeamEmblem';
import { TeamEmblemBuilder } from './TeamEmblemBuilder';
import { BracketViewer } from './BracketViewer';
import { RefereeConsoleModal } from './RefereeConsoleModal';
import {
  X,
  Trophy,
  Users,
  Plus,
  Calendar,
  Clock,
  MapPin,
  Check,
  CheckCircle,
  XCircle,
  AlertCircle,
  Shield,
  Loader2,
  Copy,
  ChevronRight,
  Sparkles,
} from 'lucide-react';

interface TournamentsModalProps {
  isOpen: boolean;
  onClose: () => void;
  venues: Venue[];
  currentUserId?: string;
  isAuthenticated: boolean;
  onRequireAuth: () => void;
  initialTournamentId?: string | null;
}

export const TournamentsModal: React.FC<TournamentsModalProps> = ({
  isOpen,
  onClose,
  venues,
  currentUserId,
  isAuthenticated,
  onRequireAuth,
  initialTournamentId,
}) => {
  if (!isOpen) return null;

  // Главная вкладка: 'tournaments' | 'teams' | 'create_tournament' | 'create_team' | 'detail'
  const [activeTab, setActiveTab] = useState<'tournaments' | 'teams' | 'create_tournament' | 'create_team' | 'detail'>(
    initialTournamentId ? 'detail' : 'tournaments'
  );

  const [tournaments, setTournaments] = useState<Tournament[]>([]);
  const [myTeams, setMyTeams] = useState<Team[]>([]);
  const [selectedTournament, setSelectedTournament] = useState<Tournament | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Внутренняя вкладка в деталях турнира: 'bracket' | 'teams' | 'standings' | 'rules'
  const [detailSubTab, setDetailSubTab] = useState<'bracket' | 'teams' | 'standings' | 'rules'>('bracket');

  // Модалка судейского пульта
  const [activeMatchForReferee, setActiveMatchForReferee] = useState<TournamentMatch | null>(null);

  // Форма создания команды
  const [newTeamName, setNewTeamName] = useState('');
  const [newTeamSport, setNewTeamSport] = useState('FOOTBALL');
  const [newTeamEmblem, setNewTeamEmblem] = useState<TeamEmblemConfig>({
    shape: 'shield',
    bgColor: '#00B050',
    accentColor: '#FFFFFF',
    icon: 'ball',
  });
  const [createdTeamLink, setCreatedTeamLink] = useState<string | null>(null);

  // Форма создания турнира
  const [newTournTitle, setNewTournTitle] = useState('');
  const [newTournSport, setNewTournSport] = useState('FOOTBALL');
  const [newTournFormat, setNewTournFormat] = useState<'SINGLE_ELIMINATION' | 'DOUBLE_ELIMINATION' | 'ROUND_ROBIN'>('SINGLE_ELIMINATION');
  const [newTournMaxTeams, setNewTournMaxTeams] = useState<number>(8);
  const [newTournMinPlayers, setNewTournMinPlayers] = useState<number>(5);
  const [newTournFee, setNewTournFee] = useState<number>(0);
  const [newTournStartDate, setNewTournStartDate] = useState(
    new Date(Date.now() + 86400000).toISOString().split('T')[0]
  );
  const [newTournSelectedGrounds, setNewTournSelectedGrounds] = useState<string[]>(
    venues.length > 0 ? [venues[0].id] : []
  );

  // Подача заявки команды
  const [applyModalOpen, setApplyModalOpen] = useState(false);
  const [selectedTeamToApply, setSelectedTeamToApply] = useState<string>('');

  useEffect(() => {
    fetchTournaments();
    if (isAuthenticated) {
      fetchMyTeams();
    }
    if (initialTournamentId) {
      fetchTournamentDetail(initialTournamentId);
    }
  }, [initialTournamentId, isAuthenticated]);

  const fetchTournaments = async () => {
    setLoading(true);
    try {
      const res = await api.getTournaments();
      if (res.success && res.data) {
        setTournaments(res.data);
      }
    } catch (err: any) {
      console.error('[TournamentsModal.fetchTournaments]', err);
    } finally {
      setLoading(false);
    }
  };

  const fetchMyTeams = async () => {
    try {
      const res = await api.getMyTeams();
      if (res.success && res.data) {
        setMyTeams(res.data);
      }
    } catch (err: any) {
      console.error('[TournamentsModal.fetchMyTeams]', err);
    }
  };

  const fetchTournamentDetail = async (id: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getTournamentById(id);
      if (res.success && res.data) {
        setSelectedTournament(res.data);
        setActiveTab('detail');
      }
    } catch (err: any) {
      setError(err.message || 'Ошибка загрузки данных турнира');
    } finally {
      setLoading(false);
    }
  };

  const handleCreateTeamSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAuthenticated) {
      onRequireAuth();
      return;
    }
    if (!newTeamName.trim()) {
      setError('Введите название команды');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await api.createTeam({
        name: newTeamName.trim(),
        sportType: newTeamSport,
        emblemConfig: newTeamEmblem,
      });
      if (res.success && res.data) {
        setCreatedTeamLink(res.inviteLink || `${window.location.origin}/team/join/${res.data.inviteCode}`);
        fetchMyTeams();
      } else {
        throw new Error(res.message || 'Не удалось создать команду');
      }
    } catch (err: any) {
      setError(err.message || 'Ошибка создания команды');
    } finally {
      setLoading(false);
    }
  };

  const handleCreateTournamentSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAuthenticated) {
      onRequireAuth();
      return;
    }
    if (!newTournTitle.trim()) {
      setError('Введите название турнира');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await api.createTournament({
        title: newTournTitle.trim(),
        sportType: newTournSport,
        format: newTournFormat,
        maxTeams: newTournMaxTeams,
        minPlayersPerTeam: newTournMinPlayers,
        entryFee: newTournFee,
        startDate: new Date(newTournStartDate).toISOString(),
        groundIds: newTournSelectedGrounds,
      });
      if (res.success && res.data) {
        await fetchTournaments();
        fetchTournamentDetail(res.data.id);
      } else {
        throw new Error(res.message || 'Не удалось создать турнир');
      }
    } catch (err: any) {
      setError(err.message || 'Ошибка создания турнира');
    } finally {
      setLoading(false);
    }
  };

  const handleApplyTeam = async () => {
    if (!selectedTournament || !selectedTeamToApply) return;
    setLoading(true);
    setError(null);
    try {
      const res = await api.applyTournamentTeam(selectedTournament.id, selectedTeamToApply);
      if (res.success) {
        setApplyModalOpen(false);
        fetchTournamentDetail(selectedTournament.id);
      } else {
        throw new Error(res.message || 'Не удалось подать заявку');
      }
    } catch (err: any) {
      setError(err.message || 'Ошибка подачи заявки');
    } finally {
      setLoading(false);
    }
  };

  const handleGenerateBracket = async () => {
    if (!selectedTournament) return;
    setLoading(true);
    setError(null);
    try {
      const res = await api.generateTournamentBracket(selectedTournament.id);
      if (res.success) {
        fetchTournamentDetail(selectedTournament.id);
      } else {
        throw new Error(res.message || 'Ошибка генерации сетки');
      }
    } catch (err: any) {
      setError(err.message || 'Ошибка при генерации сетки');
    } finally {
      setLoading(false);
    }
  };

  const handleApproveTeamApplication = async (appId: string, status: 'APPROVED' | 'REJECTED') => {
    if (!selectedTournament) return;
    try {
      await api.updateTournamentApplication(selectedTournament.id, appId, status);
      fetchTournamentDetail(selectedTournament.id);
    } catch (err: any) {
      setError(err.message || 'Ошибка изменения статуса заявки');
    }
  };

  const handleVerifyPlayer = async (rosterId: string, status: 'VERIFIED' | 'REJECTED') => {
    if (!selectedTournament) return;
    try {
      await api.verifyTournamentPlayerPhoto(selectedTournament.id, rosterId, status);
      fetchTournamentDetail(selectedTournament.id);
    } catch (err: any) {
      setError(err.message || 'Ошибка верификации игрока');
    }
  };

  const isOrganizer = selectedTournament && currentUserId && selectedTournament.organizerId === currentUserId;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-black/60 backdrop-blur-xs animate-fade-in">
      <div className="relative w-[95vw] max-w-2xl max-h-[92dvh] bg-white rounded-3xl shadow-2xl border border-slate-100 flex flex-col overflow-hidden my-auto">
        {/* Header */}
        <div className="shrink-0 px-4 py-3.5 border-b border-slate-100 flex items-center justify-between bg-white">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center text-base">
              🏆
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-bold text-slate-900 leading-tight">
                {activeTab === 'detail' && selectedTournament
                  ? selectedTournament.title
                  : 'Турнирный движок'}
              </h2>
              <p className="text-[11px] text-slate-500">
                {activeTab === 'detail' && selectedTournament
                  ? `${selectedTournament.sportType} • ${selectedTournament.format} • ${selectedTournament.status}`
                  : 'Официальные соревнования, команды и судейские протоколы'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-7 h-7 rounded-full bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-500 hover:text-slate-700 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Global Navigation Tabs (hidden when viewing tournament detail) */}
        {activeTab !== 'detail' && (
          <div className="shrink-0 px-4 pt-2.5 bg-slate-50/70 border-b border-slate-200/80 flex gap-1 text-xs font-bold text-slate-600 overflow-x-auto">
            <button
              type="button"
              onClick={() => {
                setActiveTab('tournaments');
                setError(null);
              }}
              className={`pb-2.5 px-3 border-b-2 transition-all cursor-pointer flex items-center gap-1.5 whitespace-nowrap ${
                activeTab === 'tournaments'
                  ? 'border-[#00B050] text-[#00B050]'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <Trophy className="w-3.5 h-3.5" />
              <span>Турниры</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab('teams');
                setError(null);
              }}
              className={`pb-2.5 px-3 border-b-2 transition-all cursor-pointer flex items-center gap-1.5 whitespace-nowrap ${
                activeTab === 'teams'
                  ? 'border-[#00B050] text-[#00B050]'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              <span>Мои команды</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab('create_tournament');
                setError(null);
              }}
              className={`pb-2.5 px-3 border-b-2 transition-all cursor-pointer flex items-center gap-1.5 whitespace-nowrap ${
                activeTab === 'create_tournament'
                  ? 'border-[#00B050] text-[#00B050]'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Создать турнир</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab('create_team');
                setError(null);
              }}
              className={`pb-2.5 px-3 border-b-2 transition-all cursor-pointer flex items-center gap-1.5 whitespace-nowrap ${
                activeTab === 'create_team'
                  ? 'border-[#00B050] text-[#00B050]'
                  : 'border-transparent text-slate-500 hover:text-slate-800'
              }`}
            >
              <Shield className="w-3.5 h-3.5" />
              <span>Создать команду</span>
            </button>
          </div>
        )}

        {error && (
          <div className="shrink-0 mx-4 mt-3 p-2.5 bg-red-50 border border-red-200 rounded-xl text-xs text-red-600 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-red-500 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {/* Modal Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {/* TAB 1: LIST OF TOURNAMENTS */}
          {activeTab === 'tournaments' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-700">Все открытые и активные турниры</span>
                <span className="text-[10px] font-semibold text-slate-400">{tournaments.length} турниров</span>
              </div>

              {tournaments.length === 0 ? (
                <div className="p-8 text-center bg-slate-50 rounded-2xl border border-slate-200">
                  <Trophy className="w-10 h-10 mx-auto text-slate-300 mb-2" />
                  <p className="text-xs font-semibold text-slate-600">Турниры пока не созданы</p>
                  <p className="text-[10px] text-slate-400 mt-0.5">
                    Станьте организатором первого турнира в вашем городе!
                  </p>
                  <button
                    type="button"
                    onClick={() => setActiveTab('create_tournament')}
                    className="mt-3 px-3 py-1.5 bg-[#00B050] hover:bg-[#009643] text-white text-xs font-bold rounded-xl transition-all shadow-xs"
                  >
                    + Создать турнир
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {tournaments.map((t) => (
                    <div
                      key={t.id}
                      onClick={() => fetchTournamentDetail(t.id)}
                      className="bg-white p-3.5 rounded-2xl border border-slate-200 hover:border-[#00B050] hover:shadow-md transition-all cursor-pointer space-y-2"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] font-bold px-2 py-0.5 bg-slate-100 rounded-md text-slate-700 uppercase">
                          {t.sportType}
                        </span>
                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 rounded-md ${
                            t.status === 'REGISTRATION'
                              ? 'bg-[#E8F8F0] text-[#00B050]'
                              : t.status === 'IN_PROGRESS' || t.status === 'SEEDED'
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          {t.status === 'REGISTRATION'
                            ? 'Регистрация'
                            : t.status === 'SEEDED'
                            ? 'Сетка сформирована'
                            : t.status === 'IN_PROGRESS'
                            ? 'Идут матчи'
                            : 'Завершен'}
                        </span>
                      </div>

                      <h4 className="text-sm font-bold text-slate-900 truncate leading-tight">{t.title}</h4>

                      <div className="text-[11px] text-slate-500 space-y-0.5">
                        <div className="flex items-center gap-1">
                          <Calendar className="w-3 h-3 text-slate-400" />
                          <span>{new Date(t.startDate).toLocaleDateString()}</span>
                        </div>
                        <div className="flex items-center gap-1">
                          <Users className="w-3 h-3 text-slate-400" />
                          <span>
                            {t._count?.applications || 0} / {t.maxTeams} команд
                          </span>
                        </div>
                      </div>

                      <div className="pt-1 flex items-center justify-between text-xs font-bold text-[#00B050]">
                        <span>{t.entryFee === 0 ? 'Бесплатно' : `${t.entryFee} ₸ / команда`}</span>
                        <ChevronRight className="w-4 h-4 text-slate-400" />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* TAB 2: MY TEAMS */}
          {activeTab === 'teams' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-700">Мои постоянные команды</span>
                <button
                  type="button"
                  onClick={() => setActiveTab('create_team')}
                  className="px-2.5 py-1 bg-[#00B050] hover:bg-[#009643] text-white text-xs font-bold rounded-xl flex items-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Создать</span>
                </button>
              </div>

              {myTeams.length === 0 ? (
                <div className="p-8 text-center bg-slate-50 rounded-2xl border border-slate-200">
                  <Shield className="w-10 h-10 mx-auto text-slate-300 mb-2" />
                  <p className="text-xs font-semibold text-slate-600">У вас еще нет команд</p>
                  <p className="text-[10px] text-slate-400 mt-0.5">
                    Создайте команду со своим векторным гербом и пригласите игроков!
                  </p>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {myTeams.map((team) => (
                    <div
                      key={team.id}
                      className="bg-white p-3 rounded-2xl border border-slate-200 flex items-center gap-3 shadow-2xs"
                    >
                      <TeamEmblem config={team.emblemConfig} name={team.name} size="lg" />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <h4 className="text-sm font-bold text-slate-900 truncate">{team.name}</h4>
                          <span className="text-[10px] font-bold px-1.5 py-0.5 bg-slate-100 rounded text-slate-600">
                            {team.sportType}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500">
                          Капитан: <span className="font-semibold text-slate-700">{team.captain?.full_name}</span> •{' '}
                          {team.roster?.length || team._count?.roster || 0} игроков
                        </p>
                        <div className="mt-1 flex items-center gap-2">
                          <span className="text-[10px] font-mono bg-slate-100 px-2 py-0.5 rounded text-slate-600 select-all">
                            Код: {team.inviteCode}
                          </span>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* TAB 3: CREATE TOURNAMENT */}
          {activeTab === 'create_tournament' && (
            <form onSubmit={handleCreateTournamentSubmit} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Название турнира *</label>
                <input
                  type="text"
                  required
                  placeholder="Например: Кубок Металлургов 2026"
                  value={newTournTitle}
                  onChange={(e) => setNewTournTitle(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs sm:text-sm text-slate-800 focus:bg-white focus:border-[#00B050] outline-hidden"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Вид спорта</label>
                  <select
                    value={newTournSport}
                    onChange={(e) => setNewTournSport(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 outline-hidden"
                  >
                    <option value="FOOTBALL">⚽ Футбол 5х5</option>
                    <option value="VOLLEYBALL">🏐 Волейбол</option>
                    <option value="STREETBALL">🏀 Стритбол 3х3</option>
                    <option value="BASKETBALL">🏀 Баскетбол</option>
                    <option value="TENNIS">🎾 Теннис</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Формат сетки</label>
                  <select
                    value={newTournFormat}
                    onChange={(e) => setNewTournFormat(e.target.value as any)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 outline-hidden"
                  >
                    <option value="SINGLE_ELIMINATION">Олимпийская (на вылет)</option>
                    <option value="ROUND_ROBIN">Круговая (каждый с каждым)</option>
                    <option value="DOUBLE_ELIMINATION">Double Elimination (с нижней сеткой)</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Команд (макс)</label>
                  <select
                    value={newTournMaxTeams}
                    onChange={(e) => setNewTournMaxTeams(Number(e.target.value))}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 outline-hidden"
                  >
                    <option value={4}>4 команды</option>
                    <option value={8}>8 команд</option>
                    <option value={16}>16 команд</option>
                    <option value={32}>32 команды</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Мин. состав</label>
                  <input
                    type="number"
                    min={1}
                    max={20}
                    value={newTournMinPlayers}
                    onChange={(e) => setNewTournMinPlayers(Number(e.target.value))}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 outline-hidden"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Взнос (₸)</label>
                  <input
                    type="number"
                    min={0}
                    step={500}
                    value={newTournFee}
                    onChange={(e) => setNewTournFee(Number(e.target.value))}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 outline-hidden"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Дата старта турнира</label>
                <input
                  type="date"
                  value={newTournStartDate}
                  onChange={(e) => setNewTournStartDate(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-800 outline-hidden"
                />
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full py-3 bg-[#00B050] hover:bg-[#009643] text-white font-bold rounded-xl text-xs sm:text-sm shadow-md active:scale-98 transition-all cursor-pointer flex items-center justify-center gap-2"
              >
                {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trophy className="w-4 h-4" />}
                <span>Создать турнир и открыть регистрацию</span>
              </button>
            </form>
          )}

          {/* TAB 4: CREATE TEAM */}
          {activeTab === 'create_team' && (
            <form onSubmit={handleCreateTeamSubmit} className="space-y-3">
              {createdTeamLink ? (
                <div className="p-6 text-center bg-slate-50 rounded-2xl border border-slate-200 space-y-3 animate-fade-in">
                  <div className="w-14 h-14 mx-auto rounded-full bg-[#E8F8F0] border-2 border-[#00B050] flex items-center justify-center text-2xl">
                    🛡️
                  </div>
                  <h4 className="text-base font-bold text-slate-900">Команда создана!</h4>
                  <p className="text-xs text-slate-500">
                    Отправьте инвайт-ссылку игрокам для вступления в состав с верификацией лиц:
                  </p>
                  <div className="flex items-center gap-2 bg-white p-2 rounded-xl border border-slate-200">
                    <input
                      type="text"
                      readOnly
                      value={createdTeamLink}
                      className="flex-1 text-xs font-mono text-slate-700 outline-hidden select-all"
                    />
                    <button
                      type="button"
                      onClick={() => navigator.clipboard.writeText(createdTeamLink)}
                      className="px-3 py-1 bg-[#00B050] text-white text-xs font-bold rounded-lg cursor-pointer flex items-center gap-1"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      <span>Копировать</span>
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setCreatedTeamLink(null);
                      setActiveTab('teams');
                    }}
                    className="w-full py-2 bg-slate-900 text-white rounded-xl text-xs font-bold"
                  >
                    Перейти к моим командам
                  </button>
                </div>
              ) : (
                <>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Название команды *</label>
                    <input
                      type="text"
                      required
                      maxLength={50}
                      placeholder="Например: ФК Шахтер или Беркут"
                      value={newTeamName}
                      onChange={(e) => setNewTeamName(e.target.value)}
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs sm:text-sm text-slate-800 focus:bg-white focus:border-[#00B050] outline-hidden"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">Вид спорта</label>
                    <select
                      value={newTeamSport}
                      onChange={(e) => setNewTeamSport(e.target.value)}
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 outline-hidden"
                    >
                      <option value="FOOTBALL">⚽ Футбол</option>
                      <option value="VOLLEYBALL">🏐 Волейбол</option>
                      <option value="STREETBALL">🏀 Стритбол</option>
                      <option value="BASKETBALL">🏀 Баскетбол</option>
                      <option value="TENNIS">🎾 Теннис</option>
                    </select>
                  </div>

                  {/* Векторный конструктор герба (TeamEmblemBuilder) */}
                  <TeamEmblemBuilder value={newTeamEmblem} onChange={setNewTeamEmblem} teamName={newTeamName} />

                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full py-3 bg-[#00B050] hover:bg-[#009643] text-white font-bold rounded-xl text-xs sm:text-sm shadow-md active:scale-98 transition-all cursor-pointer flex items-center justify-center gap-2"
                  >
                    {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Shield className="w-4 h-4" />}
                    <span>Создать команду и получить инвайт-код</span>
                  </button>
                </>
              )}
            </form>
          )}

          {/* TAB 5: TOURNAMENT DETAIL VIEW */}
          {activeTab === 'detail' && selectedTournament && (
            <div className="space-y-4">
              {/* Back to list & Actions Header */}
              <div className="flex items-center justify-between pb-2 border-b border-slate-200">
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('tournaments');
                    setSelectedTournament(null);
                  }}
                  className="text-xs font-bold text-slate-500 hover:text-slate-800 flex items-center gap-1 cursor-pointer"
                >
                  <span>← Все турниры</span>
                </button>

                <div className="flex items-center gap-2">
                  {selectedTournament.status === 'REGISTRATION' && (
                    <button
                      type="button"
                      onClick={() => setApplyModalOpen(true)}
                      className="px-3 py-1.5 bg-[#00B050] hover:bg-[#009643] text-white text-xs font-bold rounded-xl shadow-xs cursor-pointer flex items-center gap-1"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Подать заявку</span>
                    </button>
                  )}

                  {isOrganizer && selectedTournament.status === 'REGISTRATION' && (
                    <button
                      type="button"
                      onClick={handleGenerateBracket}
                      disabled={loading}
                      className="px-3 py-1.5 bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold rounded-xl shadow-xs cursor-pointer flex items-center gap-1"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>⚡ Сформировать сетку</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Sub-tabs inside tournament */}
              <div className="flex bg-slate-100 p-1 rounded-xl text-xs font-bold text-slate-600">
                <button
                  type="button"
                  onClick={() => setDetailSubTab('bracket')}
                  className={`flex-1 py-1.5 rounded-lg transition-all ${
                    detailSubTab === 'bracket' ? 'bg-white text-slate-900 shadow-2xs' : ''
                  }`}
                >
                  Сетка и Матчи
                </button>
                <button
                  type="button"
                  onClick={() => setDetailSubTab('teams')}
                  className={`flex-1 py-1.5 rounded-lg transition-all ${
                    detailSubTab === 'teams' ? 'bg-white text-slate-900 shadow-2xs' : ''
                  }`}
                >
                  Команды ({selectedTournament.applications?.length || 0})
                </button>
                {selectedTournament.format === 'ROUND_ROBIN' && (
                  <button
                    type="button"
                    onClick={() => setDetailSubTab('standings')}
                    className={`flex-1 py-1.5 rounded-lg transition-all ${
                      detailSubTab === 'standings' ? 'bg-white text-slate-900 shadow-2xs' : ''
                    }`}
                  >
                    Таблица
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setDetailSubTab('rules')}
                  className={`flex-1 py-1.5 rounded-lg transition-all ${
                    detailSubTab === 'rules' ? 'bg-white text-slate-900 shadow-2xs' : ''
                  }`}
                >
                  Регламент
                </button>
              </div>

              {/* Sub-tab 1: Bracket */}
              {detailSubTab === 'bracket' && (
                <BracketViewer
                  matches={selectedTournament.matches || []}
                  onOpenMatch={(match) => setActiveMatchForReferee(match)}
                  canManageMatches={Boolean(isOrganizer)}
                />
              )}

              {/* Sub-tab 2: Teams & Face Verification */}
              {detailSubTab === 'teams' && (
                <div className="space-y-3">
                  {(selectedTournament.applications || []).map((app) => (
                    <div
                      key={app.id}
                      className="bg-white p-3.5 rounded-2xl border border-slate-200 shadow-2xs space-y-2.5"
                    >
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2.5">
                          <TeamEmblem config={app.team.emblemConfig} name={app.team.name} size="md" />
                          <div>
                            <h4 className="text-sm font-bold text-slate-900 leading-tight">{app.team.name}</h4>
                            <p className="text-[11px] text-slate-500">
                              Капитан: {app.team.captain?.full_name} • {app.team.roster?.length || 0} игроков
                            </p>
                          </div>
                        </div>

                        {/* Status Badge & Organizer Approval Actions */}
                        <div className="flex items-center gap-2">
                          <span
                            className={`text-[10px] font-bold px-2 py-0.5 rounded-md ${
                              app.status === 'APPROVED'
                                ? 'bg-[#E8F8F0] text-[#00B050]'
                                : app.status === 'REJECTED'
                                ? 'bg-red-50 text-red-600'
                                : 'bg-amber-100 text-amber-800'
                            }`}
                          >
                            {app.status === 'APPROVED'
                              ? 'Одобрена'
                              : app.status === 'REJECTED'
                              ? 'Отклонена'
                              : 'На проверке'}
                          </span>

                          {isOrganizer && app.status === 'PENDING' && (
                            <div className="flex gap-1">
                              <button
                                type="button"
                                onClick={() => handleApproveTeamApplication(app.id, 'APPROVED')}
                                className="px-2 py-1 bg-[#00B050] text-white text-[10px] font-bold rounded-lg cursor-pointer"
                              >
                                ✓ Одобрить
                              </button>
                              <button
                                type="button"
                                onClick={() => handleApproveTeamApplication(app.id, 'REJECTED')}
                                className="px-2 py-1 bg-red-100 text-red-700 text-[10px] font-bold rounded-lg cursor-pointer"
                              >
                                ✕ Отклонить
                              </button>
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Roster & Face photos grid */}
                      <div className="pt-2 border-t border-slate-100">
                        <span className="text-[10px] uppercase font-bold text-slate-400 block mb-1.5">
                          Состав и фейс-контроль игроков:
                        </span>
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                          {(app.team.roster || []).map((player) => (
                            <div
                              key={player.id}
                              className="bg-slate-50 p-2 rounded-xl border border-slate-200/80 flex items-center gap-2"
                            >
                              {player.facePhotoData ? (
                                <img
                                  src={player.facePhotoData}
                                  alt="Face"
                                  className="w-8 h-8 rounded-full object-cover shrink-0 border border-slate-300"
                                />
                              ) : (
                                <div className="w-8 h-8 rounded-full bg-slate-200 flex items-center justify-center text-xs shrink-0">
                                  👤
                                </div>
                              )}
                              <div className="min-w-0 flex-1">
                                <div className="text-[11px] font-bold text-slate-800 truncate">
                                  #{player.jerseyNumber} {player.user?.full_name}
                                </div>
                                <div className="text-[10px] text-slate-400 flex items-center gap-1">
                                  <span>{player.role}</span>
                                  {player.verificationStatus === 'VERIFIED' && (
                                    <span className="text-[#00B050] font-bold">✓</span>
                                  )}
                                </div>
                              </div>

                              {isOrganizer && player.verificationStatus !== 'VERIFIED' && (
                                <button
                                  type="button"
                                  onClick={() => handleVerifyPlayer(player.id, 'VERIFIED')}
                                  className="p-1 bg-[#00B050] text-white rounded-md text-[10px]"
                                  title="Верифицировать лицо"
                                >
                                  ✓
                                </button>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Sub-tab 3: Round Robin Standings */}
              {detailSubTab === 'standings' && (
                <div className="overflow-x-auto bg-white rounded-2xl border border-slate-200">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 font-bold uppercase text-[10px]">
                      <tr>
                        <th className="p-2.5">Команда</th>
                        <th className="p-2.5 text-center">И</th>
                        <th className="p-2.5 text-center">В</th>
                        <th className="p-2.5 text-center">Н</th>
                        <th className="p-2.5 text-center">П</th>
                        <th className="p-2.5 text-center">Мячи</th>
                        <th className="p-2.5 text-center font-black text-slate-900">Очки</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {(selectedTournament.standings || []).map((row: any, idx: number) => (
                        <tr key={idx} className={idx === 0 ? 'bg-amber-50/40 font-bold' : ''}>
                          <td className="p-2.5 flex items-center gap-2">
                            <span className="font-bold text-slate-400 w-4">{idx + 1}.</span>
                            <TeamEmblem config={row.team?.emblemConfig} size="xs" />
                            <span className="truncate max-w-[120px]">{row.team?.name}</span>
                          </td>
                          <td className="p-2.5 text-center">{row.played}</td>
                          <td className="p-2.5 text-center text-[#00B050] font-semibold">{row.won}</td>
                          <td className="p-2.5 text-center">{row.drawn}</td>
                          <td className="p-2.5 text-center text-red-500">{row.lost}</td>
                          <td className="p-2.5 text-center text-slate-500">
                            {row.goalsFor}:{row.goalsAgainst}
                          </td>
                          <td className="p-2.5 text-center font-black text-slate-900 text-sm">{row.points}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Sub-tab 4: Rules text */}
              {detailSubTab === 'rules' && (
                <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200 text-xs text-slate-700 whitespace-pre-line leading-relaxed font-mono">
                  {selectedTournament.rulesText}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Modal: Apply Team */}
        {applyModalOpen && (
          <div className="absolute inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="bg-white rounded-2xl p-4 w-full max-w-sm shadow-2xl border border-slate-200 space-y-3">
              <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                <h4 className="text-xs font-bold text-slate-900">Подать заявку на участие</h4>
                <button
                  type="button"
                  onClick={() => setApplyModalOpen(false)}
                  className="p-1 text-slate-400 hover:text-slate-600"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Выберите вашу команду (где вы капитан):
                </label>
                {myTeams.length === 0 ? (
                  <p className="text-xs text-slate-500">У вас еще нет созданных команд.</p>
                ) : (
                  <div className="space-y-1.5">
                    {myTeams.map((team) => (
                      <label
                        key={team.id}
                        className={`flex items-center gap-2 p-2 rounded-xl border cursor-pointer ${
                          selectedTeamToApply === team.id
                            ? 'bg-[#E8F8F0] border-[#00B050] text-[#00B050] font-bold'
                            : 'border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        <input
                          type="radio"
                          name="teamSelect"
                          value={team.id}
                          checked={selectedTeamToApply === team.id}
                          onChange={() => setSelectedTeamToApply(team.id)}
                          className="accent-[#00B050]"
                        />
                        <TeamEmblem config={team.emblemConfig} size="xs" />
                        <span className="text-xs truncate">{team.name}</span>
                      </label>
                    ))}
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={handleApplyTeam}
                disabled={!selectedTeamToApply || loading}
                className="w-full py-2.5 bg-[#00B050] hover:bg-[#009643] text-white font-bold rounded-xl text-xs transition-all shadow-md active:scale-98 disabled:opacity-50 cursor-pointer"
              >
                Отправить заявку
              </button>
            </div>
          </div>
        )}

        {/* Referee Console Modal */}
        {activeMatchForReferee && (
          <RefereeConsoleModal
            isOpen={Boolean(activeMatchForReferee)}
            onClose={() => setActiveMatchForReferee(null)}
            match={activeMatchForReferee}
            sportType={selectedTournament?.sportType}
            onMatchUpdated={(updated) => {
              setActiveMatchForReferee(updated);
              if (selectedTournament) fetchTournamentDetail(selectedTournament.id);
            }}
          />
        )}
      </div>
    </div>
  );
};
