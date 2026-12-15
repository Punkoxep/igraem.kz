import React, { useState, useEffect } from 'react';
import { Tournament, Team, TournamentMatch, Venue, TeamEmblemConfig } from '../../types';
import { api, UserProfile } from '../../services/api';
import { TeamEmblem } from './TeamEmblem';
import { TeamEmblemBuilder } from './TeamEmblemBuilder';
import { BracketViewer } from './BracketViewer';
import { RefereeConsoleModal } from './RefereeConsoleModal';
import { FacePhotoCapture } from './FacePhotoCapture';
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
  Camera,
  Pencil,
  Navigation,
  Trash2,
  Lock,
} from 'lucide-react';
import { useLanguage } from '../../i18n/LanguageContext';
import {
  formatTemplate,
  localizeApiError,
  localizeSportName,
} from '../../i18n/helpers';
import { formatShortDate } from '../../i18n/dateFormat';
import { LocalizedDateInput } from '../LocalizedDateInput';

function formatCount(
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

function getTeamWord(
  count: number,
  forms: { one: string; few: string; many: string },
  lang: 'ru' | 'kk' | 'en'
): string {
  if (lang === 'kk') return forms.one;
  if (lang === 'en') return count === 1 ? forms.one : forms.many;
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return forms.one;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return forms.few;
  return forms.many;
}

interface TournamentsModalProps {
  isOpen: boolean;
  onClose: () => void;
  venues: Venue[];
  currentUserId?: string;
  currentUser?: UserProfile | null;
  isAuthenticated: boolean;
  onRequireAuth: () => void;
  initialTournamentId?: string | null;
  initialTeamId?: string | null;
  isPickingOnMap?: boolean;
  customPoint?: { lat: number; lng: number; address?: string } | null;
  onPickOnMap?: () => void;
  onTournamentCreated?: (tournament: Tournament) => void;
}

export const TournamentsModal: React.FC<TournamentsModalProps> = ({
  isOpen,
  onClose,
  venues,
  currentUserId,
  currentUser,
  isAuthenticated,
  onRequireAuth,
  initialTournamentId,
  initialTeamId,
  isPickingOnMap = false,
  customPoint,
  onPickOnMap,
  onTournamentCreated,
}) => {
  const { lang, t } = useLanguage();
  const tm = t.tournamentsMod;

  if (!isOpen) return null;

  const getSportLabel = (sport?: string | null) => {
    const key = (sport || '').toUpperCase();
    if (key === 'STREETBALL') return tm.sports.streetball;
    return localizeSportName(sport, lang);
  };

  const getFormatLabel = (format?: string | null) =>
    (tm.formats as Record<string, string>)[format || ''] || format || '';

  const getStatusLabel = (status?: string | null, isDetail = false) => {
    if (status === 'REGISTRATION') {
      return isDetail ? tm.statuses.REGISTRATION_OPEN : tm.statuses.REGISTRATION;
    }
    if (status === 'SEEDED') return tm.statuses.SEEDED;
    if (status === 'IN_PROGRESS') {
      return isDetail ? tm.statuses.IN_PROGRESS_DETAIL : tm.statuses.IN_PROGRESS;
    }
    return tm.statuses.COMPLETED;
  };

  // Главная вкладка: 'tournaments' | 'teams' | 'create_tournament' | 'create_team' | 'detail' | 'team_detail' | 'edit_tournament'
  const [activeTab, setActiveTab] = useState<
    'tournaments' | 'teams' | 'create_tournament' | 'create_team' | 'detail' | 'team_detail' | 'edit_tournament'
  >(initialTournamentId ? 'detail' : initialTeamId ? 'team_detail' : 'tournaments');

  const [tournaments, setTournaments] = useState<Tournament[]>([]);
  const [myTeams, setMyTeams] = useState<Team[]>([]);
  const [selectedTournament, setSelectedTournament] = useState<Tournament | null>(null);
  const [selectedTeam, setSelectedTeam] = useState<Team | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copySuccess, setCopySuccess] = useState(false);
  const [editingMember, setEditingMember] = useState<{
    userId: string;
    jerseyNumber: number;
    role: string;
    facePhotoData: string;
  } | null>(null);
  const [inlineJerseyUserId, setInlineJerseyUserId] = useState<string | null>(null);
  const [inlineJerseyNum, setInlineJerseyNum] = useState<number>(10);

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
  const [newTournStartTime, setNewTournStartTime] = useState('10:00');
  const [tournLocationMode, setTournLocationMode] = useState<'VENUE' | 'CUSTOM'>('VENUE');
  const [newTournSelectedGrounds, setNewTournSelectedGrounds] = useState<string[]>(
    venues.length > 0 ? [venues[0].id] : []
  );
  const [newTournCustomAddress, setNewTournCustomAddress] = useState('');
  const [newTournLat, setNewTournLat] = useState<number | null>(null);
  const [newTournLng, setNewTournLng] = useState<number | null>(null);

  // Форма редактирования турнира
  const [editTournTitle, setEditTournTitle] = useState('');
  const [editTournSport, setEditTournSport] = useState('FOOTBALL');
  const [editTournFormat, setEditTournFormat] = useState<'SINGLE_ELIMINATION' | 'DOUBLE_ELIMINATION' | 'ROUND_ROBIN'>('SINGLE_ELIMINATION');
  const [editTournMaxTeams, setEditTournMaxTeams] = useState<number>(8);
  const [editTournMinPlayers, setEditTournMinPlayers] = useState<number>(5);
  const [editTournFee, setEditTournFee] = useState<number>(0);
  const [editTournDuration, setEditTournDuration] = useState<number>(45);
  const [editTournRules, setEditTournRules] = useState('');
  const [editTournStartDate, setEditTournStartDate] = useState('');
  const [editTournStartTime, setEditTournStartTime] = useState('10:00');
  const [editTournLocationMode, setEditTournLocationMode] = useState<'VENUE' | 'CUSTOM'>('VENUE');
  const [editTournSelectedGrounds, setEditTournSelectedGrounds] = useState<string[]>([]);
  const [editTournCustomAddress, setEditTournCustomAddress] = useState('');
  const [editTournLat, setEditTournLat] = useState<number | null>(null);
  const [editTournLng, setEditTournLng] = useState<number | null>(null);

  // Состояние мини-модалки ручного добавления команды
  const [manualAddTeamModalOpen, setManualAddTeamModalOpen] = useState(false);
  const [manualAddMode, setManualAddMode] = useState<'EXISTING' | 'NEW'>('EXISTING');
  const [allTeams, setAllTeams] = useState<Team[]>([]);
  const [selectedTeamIdForManual, setSelectedTeamIdForManual] = useState<string>('');
  const [manualNewTeamName, setManualNewTeamName] = useState<string>('');
  const [manualAddLoading, setManualAddLoading] = useState(false);

  const resetCreateTournamentForm = () => {
    setNewTournTitle('');
    setNewTournSport('FOOTBALL');
    setNewTournFormat('SINGLE_ELIMINATION');
    setNewTournMaxTeams(8);
    setNewTournMinPlayers(5);
    setNewTournFee(0);
    setNewTournStartDate(new Date(Date.now() + 86400000).toISOString().split('T')[0]);
    setNewTournStartTime('10:00');
    setTournLocationMode('VENUE');
    setNewTournSelectedGrounds(venues.length > 0 ? [venues[0].id] : []);
    setNewTournCustomAddress('');
    setNewTournLat(null);
    setNewTournLng(null);
  };

  useEffect(() => {
    if (customPoint) {
      if (activeTab === 'edit_tournament') {
        setEditTournLocationMode('CUSTOM');
        if (customPoint.address) {
          setEditTournCustomAddress(customPoint.address);
        }
        setEditTournLat(customPoint.lat);
        setEditTournLng(customPoint.lng);
      } else {
        setTournLocationMode('CUSTOM');
        if (customPoint.address) {
          setNewTournCustomAddress(customPoint.address);
        }
        setNewTournLat(customPoint.lat);
        setNewTournLng(customPoint.lng);
        setActiveTab('create_tournament');
      }
    }
  }, [customPoint]);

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
    if (initialTeamId) {
      fetchTeamDetail(initialTeamId);
    }
  }, [initialTournamentId, initialTeamId, isAuthenticated]);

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
      setError(localizeApiError(err.message, lang, tm.errors.loadTournament));
    } finally {
      setLoading(false);
    }
  };

  const fetchTeamDetail = async (id: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getTeamById(id);
      if (res.success && res.data) {
        setSelectedTeam(res.data);
        setActiveTab('team_detail');
      } else {
        throw new Error(localizeApiError(res.message, lang, tm.errors.teamNotFound));
      }
    } catch (err: any) {
      setError(localizeApiError(err.message, lang, tm.errors.loadTeam));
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
      setError(tm.errors.enterTeamName);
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
        setNewTeamName('');
        await fetchMyTeams();
        await fetchTeamDetail(res.data.id);
      } else {
        throw new Error(localizeApiError(res.message, lang, tm.errors.createTeamFailed));
      }
    } catch (err: any) {
      setError(localizeApiError(err.message, lang, tm.errors.createTeamError));
    } finally {
      setLoading(false);
    }
  };

  const handlePickOnMap = () => {
    if (onPickOnMap) {
      onPickOnMap();
    }
  };

  const handleCreateTournamentSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAuthenticated) {
      onRequireAuth();
      return;
    }
    if (!newTournTitle.trim()) {
      setError(tm.errors.enterTournamentTitle);
      return;
    }

    const payload: any = {
      title: newTournTitle.trim(),
      sportType: newTournSport,
      format: newTournFormat,
      maxTeams: newTournMaxTeams,
      minPlayersPerTeam: newTournMinPlayers,
      entryFee: newTournFee,
      startDate: new Date(newTournStartDate).toISOString(),
      startTime: newTournStartTime || '10:00',
    };

    if (tournLocationMode === 'VENUE') {
      if (!newTournSelectedGrounds || newTournSelectedGrounds.length === 0) {
        setError(tm.errors.selectStationaryVenue);
        return;
      }
      payload.groundIds = newTournSelectedGrounds;
      payload.customAddress = null;
      payload.customLat = null;
      payload.customLng = null;
    } else {
      if (!newTournCustomAddress.trim()) {
        setError(tm.errors.enterCustomAddress);
        return;
      }
      if (newTournLat === null || newTournLng === null) {
        setError(tm.errors.pickPointOnMap);
        return;
      }
      payload.customAddress = newTournCustomAddress.trim();
      payload.customLat = newTournLat;
      payload.customLng = newTournLng;
      payload.groundIds = [];
    }

    setLoading(true);
    setError(null);
    try {
      const res = await api.createTournament(payload);
      if (res.success && res.data) {
        resetCreateTournamentForm();
        if (onTournamentCreated) onTournamentCreated(res.data);
        await fetchTournaments();
        fetchTournamentDetail(res.data.id);
      } else {
        throw new Error(localizeApiError(res.message, lang, tm.errors.createTournamentFailed));
      }
    } catch (err: any) {
      setError(localizeApiError(err.message, lang, tm.errors.createTournamentError));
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
        throw new Error(localizeApiError(res.message, lang, tm.errors.applyFailed));
      }
    } catch (err: any) {
      setError(localizeApiError(err.message, lang, tm.errors.applyError));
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
        throw new Error(localizeApiError(res.message, lang, tm.errors.generateBracketFailed));
      }
    } catch (err: any) {
      setError(localizeApiError(err.message, lang, tm.errors.generateBracketError));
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
      setError(localizeApiError(err.message, lang, tm.errors.updateApplicationError));
    }
  };

  const handleVerifyPlayer = async (rosterId: string, status: 'VERIFIED' | 'REJECTED') => {
    if (!selectedTournament) return;
    try {
      await api.verifyTournamentPlayerPhoto(selectedTournament.id, rosterId, status);
      fetchTournamentDetail(selectedTournament.id);
    } catch (err: any) {
      setError(localizeApiError(err.message, lang, tm.errors.verifyPlayerError));
    }
  };

  const userIsAdmin = Boolean(
    currentUser && (
      currentUser.role?.toUpperCase() === 'ADMIN' ||
      (currentUser.roles && currentUser.roles.some((r) => r.toUpperCase() === 'ADMIN'))
    )
  );

  const canManageTournament = Boolean(
    selectedTournament && (
      userIsAdmin ||
      (currentUser && selectedTournament.organizerId === currentUser.id) ||
      (currentUserId && selectedTournament.organizerId === currentUserId)
    )
  );

  const isOrganizer = canManageTournament;

  const handleStartEditTournament = () => {
    if (!selectedTournament) return;
    setEditTournTitle(selectedTournament.title);
    setEditTournSport(selectedTournament.sportType);
    setEditTournFormat(selectedTournament.format as any);
    setEditTournMaxTeams(selectedTournament.maxTeams);
    setEditTournMinPlayers(selectedTournament.minPlayersPerTeam);
    setEditTournFee(selectedTournament.entryFee);
    setEditTournDuration(selectedTournament.matchDurationMinutes || 45);
    setEditTournRules(selectedTournament.rulesText || '');
    setEditTournStartDate(new Date(selectedTournament.startDate).toISOString().split('T')[0]);
    setEditTournStartTime(selectedTournament.startTime || '10:00');

    if (selectedTournament.customAddress || selectedTournament.customLat) {
      setEditTournLocationMode('CUSTOM');
      setEditTournCustomAddress(selectedTournament.customAddress || '');
      setEditTournLat(selectedTournament.customLat ?? null);
      setEditTournLng(selectedTournament.customLng ?? null);
      setEditTournSelectedGrounds([]);
    } else {
      setEditTournLocationMode('VENUE');
      setEditTournSelectedGrounds(
        Array.isArray(selectedTournament.groundIds) && selectedTournament.groundIds.length > 0
          ? (selectedTournament.groundIds as string[])
          : venues.length > 0 ? [venues[0].id] : []
      );
      setEditTournCustomAddress('');
      setEditTournLat(null);
      setEditTournLng(null);
    }
    setActiveTab('edit_tournament');
    setError(null);
  };

  const handleEditTournamentSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTournament) return;

    if (!editTournTitle.trim()) {
      setError(tm.errors.enterTournamentTitle);
      return;
    }

    const payload: any = {
      title: editTournTitle.trim(),
      sportType: editTournSport,
      format: editTournFormat,
      maxTeams: editTournMaxTeams,
      minPlayersPerTeam: editTournMinPlayers,
      entryFee: editTournFee,
      matchDurationMinutes: editTournDuration,
      rulesText: editTournRules.trim() || undefined,
      startDate: new Date(editTournStartDate).toISOString(),
      startTime: editTournStartTime || '10:00',
    };

    if (editTournLocationMode === 'VENUE') {
      if (!editTournSelectedGrounds || editTournSelectedGrounds.length === 0) {
        setError(tm.errors.selectStationaryVenue);
        return;
      }
      payload.groundIds = editTournSelectedGrounds;
      payload.customAddress = null;
      payload.customLat = null;
      payload.customLng = null;
    } else {
      if (!editTournCustomAddress.trim()) {
        setError(tm.errors.enterCustomAddress);
        return;
      }
      payload.customAddress = editTournCustomAddress.trim();
      payload.customLat = editTournLat;
      payload.customLng = editTournLng;
      payload.groundIds = [];
    }

    setLoading(true);
    setError(null);
    try {
      const res = await api.updateTournament(selectedTournament.id, payload);
      if (res.success && res.data) {
        setSelectedTournament(res.data);
        setActiveTab('detail');
        fetchTournaments();
        if (onTournamentCreated) onTournamentCreated(res.data);
      } else {
        throw new Error(localizeApiError(res.message, lang, tm.errors.updateTournamentFailed));
      }
    } catch (err: any) {
      setError(localizeApiError(err.message, lang, tm.errors.updateTournamentError));
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteTournament = async () => {
    if (!selectedTournament) return;
    if (!window.confirm(tm.errors.deleteTournamentConfirm)) return;
    setLoading(true);
    try {
      const res = await api.deleteTournament(selectedTournament.id);
      if (res.success) {
        setSelectedTournament(null);
        setActiveTab('tournaments');
        fetchTournaments();
        if (onTournamentCreated) onTournamentCreated(null as any);
      } else {
        setError(localizeApiError(res.message, lang, tm.errors.deleteTournamentFailed));
      }
    } catch (err: any) {
      setError(localizeApiError(err.message, lang, tm.errors.deleteTournamentError));
    } finally {
      setLoading(false);
    }
  };

  const loadAllTeamsForManualAdd = async () => {
    try {
      setManualAddLoading(true);
      const res = await api.getAllTeams({ sportType: selectedTournament?.sportType });
      if (res.success && res.data) {
        setAllTeams(res.data);
        if (res.data.length > 0) {
          setSelectedTeamIdForManual(res.data[0].id);
        }
      }
    } catch (err) {
      console.error('[TournamentsModal.loadAllTeamsForManualAdd]', err);
    } finally {
      setManualAddLoading(false);
    }
  };

  const handleManualAddTeamSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTournament) return;
    setManualAddLoading(true);
    setError(null);
    try {
      const payload: any = {};
      if (manualAddMode === 'EXISTING') {
        if (!selectedTeamIdForManual) {
          setError(tm.errors.selectTeamFromList);
          setManualAddLoading(false);
          return;
        }
        payload.teamId = selectedTeamIdForManual;
      } else {
        if (!manualNewTeamName.trim() || manualNewTeamName.trim().length < 3) {
          setError(tm.errors.enterValidTeamName);
          setManualAddLoading(false);
          return;
        }
        payload.teamName = manualNewTeamName.trim();
      }

      const res = await api.manualAddTeamToTournament(selectedTournament.id, payload);
      if (res.success) {
        const updatedRes = await api.getTournamentById(selectedTournament.id);
        if (updatedRes.success && updatedRes.data) {
          setSelectedTournament(updatedRes.data);
        }
        setManualAddTeamModalOpen(false);
        setManualNewTeamName('');
      } else {
        setError(localizeApiError(res.message, lang, tm.errors.manualAddFailed));
      }
    } catch (err: any) {
      setError(localizeApiError(err.message, lang, tm.errors.manualAddError));
    } finally {
      setManualAddLoading(false);
    }
  };

  const handleRemoveTeamFromTournament = async (teamId: string) => {
    if (!selectedTournament) return;
    if (!window.confirm(tm.errors.removeTeamConfirm)) return;
    setLoading(true);
    try {
      const res = await api.removeTeamFromTournament(selectedTournament.id, teamId);
      if (res.success) {
        const updatedRes = await api.getTournamentById(selectedTournament.id);
        if (updatedRes.success && updatedRes.data) {
          setSelectedTournament(updatedRes.data);
        }
      } else {
        setError(localizeApiError(res.message, lang, tm.errors.removeTeamFailed));
      }
    } catch (err: any) {
      setError(localizeApiError(err.message, lang, tm.errors.removeTeamError));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      data-testid="tournaments-modal"
      className={`fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-black/60 backdrop-blur-xs animate-fade-in ${
        isPickingOnMap ? 'hidden pointer-events-none' : ''
      }`}
    >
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
                  : activeTab === 'edit_tournament' && selectedTournament
                  ? formatTemplate(tm.modal.titleEdit, { title: selectedTournament.title })
                  : activeTab === 'team_detail' && selectedTeam
                  ? selectedTeam.name
                  : tm.modal.titleMain}
              </h2>
              <p className="text-[11px] text-slate-500">
                {activeTab === 'detail' && selectedTournament
                  ? `${getSportLabel(selectedTournament.sportType)} • ${getFormatLabel(selectedTournament.format)} • ${getStatusLabel(selectedTournament.status, true)}`
                  : activeTab === 'edit_tournament'
                  ? tm.modal.subtitleEdit
                  : activeTab === 'team_detail' && selectedTeam
                  ? formatTemplate(tm.modal.subtitleTeam, {
                      sport: getSportLabel(selectedTeam.sportType),
                      players: formatCount(selectedTeam.roster?.length || 0, tm.plurals.players, lang),
                    })
                  : tm.modal.subtitleMain}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={tm.common.close}
            title={tm.common.close}
            className="w-7 h-7 rounded-full bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-500 hover:text-slate-700 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Global Navigation Tabs (hidden when viewing tournament detail, edit or team detail) */}
        {activeTab !== 'detail' && activeTab !== 'team_detail' && activeTab !== 'edit_tournament' && (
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
              <span>{tm.modal.tabTournaments}</span>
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
              <span>{tm.modal.tabMyTeams}</span>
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
              <span>{tm.modal.tabCreateTournament}</span>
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
              <span>{tm.modal.tabCreateTeam}</span>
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
                <span className="text-xs font-bold text-slate-700">{tm.modal.allTournamentsTitle}</span>
                <span className="text-[10px] font-semibold text-slate-400">
                  {formatCount(tournaments.length, tm.plurals.tournaments, lang)}
                </span>
              </div>

              {tournaments.length === 0 ? (
                <div className="p-8 text-center bg-slate-50 rounded-2xl border border-slate-200">
                  <Trophy className="w-10 h-10 mx-auto text-slate-300 mb-2" />
                  <p className="text-xs font-semibold text-slate-600">{tm.modal.emptyTournamentsTitle}</p>
                  <p className="text-[10px] text-slate-400 mt-0.5">
                    {tm.modal.emptyTournamentsHint}
                  </p>
                  <button
                    type="button"
                    onClick={() => setActiveTab('create_tournament')}
                    className="mt-3 px-3 py-1.5 bg-[#00B050] hover:bg-[#009643] text-white text-xs font-bold rounded-xl transition-all shadow-xs"
                  >
                    {tm.modal.emptyCreateBtn}
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {tournaments.map((item) => (
                    <div
                      key={item.id}
                      onClick={() => fetchTournamentDetail(item.id)}
                      className="bg-white p-3.5 rounded-2xl border border-slate-200 hover:border-[#00B050] hover:shadow-md transition-all cursor-pointer space-y-2"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] font-bold px-2 py-0.5 bg-slate-100 rounded-md text-slate-700 uppercase">
                          {getSportLabel(item.sportType)}
                        </span>
                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 rounded-md ${
                            item.status === 'REGISTRATION'
                              ? 'bg-[#E8F8F0] text-[#00B050]'
                              : item.status === 'IN_PROGRESS' || item.status === 'SEEDED'
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          {getStatusLabel(item.status, false)}
                        </span>
                      </div>

                      <h4 className="text-sm font-bold text-slate-900 leading-tight">{item.title}</h4>

                      <div className="text-[11px] text-slate-500 space-y-1">
                        <div className="flex items-center gap-1">
                          <Calendar className="w-3 h-3 text-slate-400 shrink-0" />
                          <span>
                            {formatShortDate(item.startDate, lang)}{' '}
                            {item.startTime ? formatTemplate(tm.common.atTime, { time: item.startTime }) : ''}
                          </span>
                        </div>
                        <div className="flex items-start gap-1 text-slate-600">
                          <MapPin className="w-3 h-3 text-[#00B050] shrink-0 mt-0.5" />
                          <span className="leading-snug break-words">
                            {item.customAddress ||
                              (item.grounds && item.grounds.length > 0
                                ? item.grounds.map((g) => `${g.name || g.title || tm.common.court} (${g.address})`).join(', ')
                                : (venues.filter((v) => item.groundIds?.includes(v.id)).map((v) => `${v.title} (${v.address})`).join(', ') || tm.common.locationTbd))}
                          </span>
                        </div>
                        <div className="flex items-center gap-1">
                          <Users className="w-3 h-3 text-slate-400 shrink-0" />
                          <span>
                            {item._count?.applications || 0} / {item.maxTeams} {getTeamWord(item.maxTeams, tm.plurals.teams, lang)}
                          </span>
                        </div>
                      </div>

                      <div className="pt-1 flex items-center justify-between text-xs font-bold text-[#00B050]">
                        <span>
                          {item.entryFee === 0
                            ? tm.common.free
                            : formatTemplate(tm.common.currencyPerTeam, { fee: item.entryFee })}
                        </span>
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
                <span className="text-xs font-bold text-slate-700">{tm.modal.myTeamsTitle}</span>
                <button
                  type="button"
                  onClick={() => setActiveTab('create_team')}
                  className="px-2.5 py-1 bg-[#00B050] hover:bg-[#009643] text-white text-xs font-bold rounded-xl flex items-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{tm.common.create}</span>
                </button>
              </div>

              {myTeams.length === 0 ? (
                <div className="p-8 text-center bg-slate-50 rounded-2xl border border-slate-200">
                  <Shield className="w-10 h-10 mx-auto text-slate-300 mb-2" />
                  <p className="text-xs font-semibold text-slate-600">{tm.modal.emptyTeamsTitle}</p>
                  <p className="text-[10px] text-slate-400 mt-0.5">
                    {tm.modal.emptyTeamsHint}
                  </p>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {myTeams.map((team) => (
                    <div
                      key={team.id}
                      onClick={() => fetchTeamDetail(team.id)}
                      className="bg-white p-3.5 rounded-2xl border border-slate-200 hover:border-emerald-500 hover:shadow-md transition-all cursor-pointer flex items-center justify-between gap-3 shadow-2xs group"
                    >
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        <TeamEmblem config={team.emblemConfig} name={team.name} size="lg" />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <h4 className="text-sm font-bold text-slate-900 group-hover:text-emerald-700 transition-colors truncate">
                              {team.name}
                            </h4>
                            <span className="text-[10px] font-bold px-1.5 py-0.5 bg-slate-100 rounded text-slate-600 shrink-0">
                              {getSportLabel(team.sportType)}
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-500 mt-0.5">
                            {tm.common.captain}: <span className="font-semibold text-slate-700">{team.captain?.full_name || tm.common.organizer}</span> •{' '}
                            {formatCount(team.roster?.length || team._count?.roster || 0, tm.plurals.players, lang)}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          fetchTeamDetail(team.id);
                        }}
                        className="shrink-0 px-3 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-xs font-bold rounded-xl transition-all flex items-center gap-1 cursor-pointer"
                      >
                        <span>{tm.modal.openRosterBtn}</span>
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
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
                <label className="block text-xs font-semibold text-slate-700 mb-1">{tm.tournamentForm.titleLabel}</label>
                <input
                  type="text"
                  required
                  placeholder={tm.tournamentForm.titlePlaceholder}
                  value={newTournTitle}
                  onChange={(e) => setNewTournTitle(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs sm:text-sm text-slate-800 focus:bg-white focus:border-[#00B050] outline-hidden"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">{tm.tournamentForm.sportLabel}</label>
                  <select
                    value={newTournSport}
                    onChange={(e) => setNewTournSport(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 outline-hidden"
                  >
                    <option value="FOOTBALL">{tm.sports.football5x5}</option>
                    <option value="VOLLEYBALL">{tm.sports.volleyballOpt}</option>
                    <option value="STREETBALL">{tm.sports.streetball3x3Opt}</option>
                    <option value="BASKETBALL">{tm.sports.basketballOpt}</option>
                    <option value="TENNIS">{tm.sports.tennisOpt}</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">{tm.tournamentForm.formatLabel}</label>
                  <select
                    value={newTournFormat}
                    onChange={(e) => setNewTournFormat(e.target.value as any)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 outline-hidden"
                  >
                    <option value="SINGLE_ELIMINATION">{tm.formats.SINGLE_ELIMINATION}</option>
                    <option value="ROUND_ROBIN">{tm.formats.ROUND_ROBIN}</option>
                    <option value="DOUBLE_ELIMINATION">{tm.formats.DOUBLE_ELIMINATION}</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">{tm.tournamentForm.maxTeamsLabel}</label>
                  <select
                    value={newTournMaxTeams}
                    onChange={(e) => setNewTournMaxTeams(Number(e.target.value))}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 outline-hidden"
                  >
                    <option value={4}>{formatCount(4, tm.plurals.teams, lang)}</option>
                    <option value={8}>{formatCount(8, tm.plurals.teams, lang)}</option>
                    <option value={16}>{formatCount(16, tm.plurals.teams, lang)}</option>
                    <option value={32}>{formatCount(32, tm.plurals.teams, lang)}</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">{tm.tournamentForm.minPlayersLabel}</label>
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
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">{tm.tournamentForm.feeLabel}</label>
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

              {/* Блок «Место проведения турнира *» */}
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-700">{tm.tournamentForm.locationLabel}</label>

                {/* Переключатель из двух кнопок */}
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setTournLocationMode('VENUE')}
                    className={`py-1.5 px-2.5 rounded-xl border text-xs font-semibold transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                      tournLocationMode === 'VENUE'
                        ? 'bg-[#E8F8F0] border-[#00B050] text-[#00B050]'
                        : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    <MapPin className="w-3.5 h-3.5" />
                    <span>{tm.tournamentForm.modeVenue}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setTournLocationMode('CUSTOM')}
                    className={`py-1.5 px-2.5 rounded-xl border text-xs font-semibold transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                      tournLocationMode === 'CUSTOM'
                        ? 'bg-[#E8F8F0] border-[#00B050] text-[#00B050]'
                        : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    <Navigation className="w-3.5 h-3.5" />
                    <span>{tm.tournamentForm.modeCustom}</span>
                  </button>
                </div>

                {tournLocationMode === 'VENUE' ? (
                  <div className="space-y-1.5">
                    {/* Список стационарных площадок города с TTLock */}
                    <div className="max-h-36 overflow-y-auto space-y-1 bg-slate-50 border border-slate-200 rounded-xl p-1.5">
                      {venues.map((v) => {
                        const isChecked = newTournSelectedGrounds.includes(v.id);
                        return (
                          <label
                            key={v.id}
                            className={`flex items-start gap-2 p-2 rounded-lg cursor-pointer transition-colors ${
                              isChecked ? 'bg-[#E8F8F0] text-slate-900' : 'hover:bg-white text-slate-700'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={() => {
                                if (isChecked) {
                                  if (newTournSelectedGrounds.length > 1) {
                                    setNewTournSelectedGrounds(newTournSelectedGrounds.filter((id) => id !== v.id));
                                  }
                                } else {
                                  setNewTournSelectedGrounds([...newTournSelectedGrounds, v.id]);
                                }
                              }}
                              className="mt-0.5 rounded text-[#00B050] focus:ring-[#00B050]"
                            />
                            <div className="min-w-0 flex-1 leading-snug">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="text-xs font-bold truncate">{v.title}</span>
                                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-emerald-100 text-[#00873D] text-[9px] font-extrabold border border-emerald-200 shrink-0">
                                  {tm.common.autoAccessBadge}
                                </span>
                              </div>
                              <div className="text-[10px] text-slate-500 break-words">{v.address}</div>
                            </div>
                          </label>
                        );
                      })}
                    </div>
                    <p className="text-[10px] text-slate-400">
                      {tm.tournamentForm.venuesHint}
                    </p>
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    <div className="flex gap-2">
                      <input
                        type="text"
                        placeholder={tm.tournamentForm.customAddressPlaceholder}
                        value={newTournCustomAddress}
                        onChange={(e) => setNewTournCustomAddress(e.target.value)}
                        className="flex-1 px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs sm:text-sm text-slate-800 placeholder-slate-400 focus:bg-white focus:border-[#00B050] outline-hidden transition-all"
                      />
                      <button
                        type="button"
                        data-testid="pick-tournament-location-btn"
                        onClick={handlePickOnMap}
                        className="px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold rounded-xl border border-slate-200 flex items-center gap-1 shrink-0 cursor-pointer transition-colors"
                        title={tm.tournamentForm.pickOnMapTitle}
                      >
                        <MapPin className="w-3.5 h-3.5 text-[#00B050]" />
                        <span>{tm.tournamentForm.pickOnMapBtn}</span>
                      </button>
                    </div>
                    {newTournLat && newTournLng ? (
                      <p className="text-[11px] text-[#00B050] flex items-center gap-1 font-medium break-words">
                        {formatTemplate(tm.tournamentForm.pointSelected, {
                          point: newTournCustomAddress || `${newTournLat.toFixed(5)}, ${newTournLng.toFixed(5)}`,
                        })}
                      </p>
                    ) : (
                      <p className="text-[10px] text-slate-400">
                        {tm.tournamentForm.pickHintCreate}
                      </p>
                    )}
                  </div>
                )}
              </div>

              {/* Дата старта турнира и время начала */}
              <div className="grid grid-cols-2 gap-2 min-w-0">
                <div className="min-w-0">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">{tm.tournamentForm.startDateLabel}</label>
                  <LocalizedDateInput
                    value={newTournStartDate}
                    onChange={(e) => setNewTournStartDate(e.target.value)}
                    currentLang={lang}
                    className="min-h-[44px] h-auto md:h-auto md:min-h-0 px-3 py-2 bg-slate-50 border-slate-200 rounded-xl text-base md:text-xs text-slate-800 shadow-none"
                    displayClassName="text-slate-800"
                  />
                </div>
                <div className="min-w-0">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">{tm.tournamentForm.startTimeLabel}</label>
                  <input
                    type="time"
                    value={newTournStartTime}
                    onChange={(e) => setNewTournStartTime(e.target.value)}
                    className="w-full min-w-0 max-w-full box-border appearance-none min-h-[44px] md:min-h-0 px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-base md:text-xs text-slate-800 text-left outline-hidden"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full py-3 bg-[#00B050] hover:bg-[#009643] text-white font-bold rounded-xl text-xs sm:text-sm shadow-md active:scale-98 transition-all cursor-pointer flex items-center justify-center gap-2"
              >
                {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trophy className="w-4 h-4" />}
                <span>{tm.tournamentForm.createSubmitBtn}</span>
              </button>
            </form>
          )}

          {/* TAB 4: CREATE TEAM */}
          {activeTab === 'create_team' && (
            <form onSubmit={handleCreateTeamSubmit} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">{tm.teamForm.nameLabel}</label>
                <input
                  type="text"
                  required
                  maxLength={50}
                  placeholder={tm.teamForm.namePlaceholder}
                  value={newTeamName}
                  onChange={(e) => setNewTeamName(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs sm:text-sm text-slate-800 focus:bg-white focus:border-[#00B050] outline-hidden"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">{tm.teamForm.sportLabel}</label>
                <select
                  value={newTeamSport}
                  onChange={(e) => setNewTeamSport(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 outline-hidden"
                >
                  <option value="FOOTBALL">{tm.sports.footballOpt}</option>
                  <option value="VOLLEYBALL">{tm.sports.volleyballOpt}</option>
                  <option value="STREETBALL">{tm.sports.streetballOpt}</option>
                  <option value="BASKETBALL">{tm.sports.basketballOpt}</option>
                  <option value="TENNIS">{tm.sports.tennisOpt}</option>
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
                <span>{tm.teamForm.submitBtn}</span>
              </button>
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
                  <span>{tm.detail.backToAll}</span>
                </button>

                <div className="flex items-center gap-2">
                  {selectedTournament.status === 'REGISTRATION' && (
                    <button
                      type="button"
                      onClick={() => setApplyModalOpen(true)}
                      className="px-3 py-1.5 bg-[#00B050] hover:bg-[#009643] text-white text-xs font-bold rounded-xl shadow-xs cursor-pointer flex items-center gap-1"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>{tm.detail.applyBtn}</span>
                    </button>
                  )}

                  {canManageTournament && selectedTournament.status === 'REGISTRATION' && (
                    <button
                      type="button"
                      onClick={handleGenerateBracket}
                      disabled={loading}
                      className="px-3 py-1.5 bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold rounded-xl shadow-xs cursor-pointer flex items-center gap-1"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>{tm.detail.generateBracketBtn}</span>
                    </button>
                  )}

                  {/* Панель управления турниром: строго для Admin и Организатора */}
                  {canManageTournament && (
                    <>
                      <button
                        type="button"
                        onClick={handleStartEditTournament}
                        className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-xl border border-slate-200 shadow-2xs cursor-pointer flex items-center gap-1 transition-all"
                        title={tm.detail.editTitle}
                      >
                        <Pencil className="w-3.5 h-3.5 text-blue-600" />
                        <span>{tm.detail.editBtn}</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleDeleteTournament}
                        disabled={loading}
                        className="px-3 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-600 text-xs font-bold rounded-xl border border-rose-200 shadow-2xs cursor-pointer flex items-center gap-1 transition-all"
                        title={tm.detail.deleteTitle}
                      >
                        <Trash2 className="w-3.5 h-3.5 text-rose-600" />
                        <span>{tm.detail.deleteBtn}</span>
                      </button>
                    </>
                  )}
                </div>
              </div>

              {/* Tournament Meta Banner with Full Location */}
              <div className="bg-white p-3.5 rounded-2xl border border-slate-200 shadow-2xs space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-base font-extrabold text-slate-900 leading-tight">
                    {selectedTournament.title}
                  </h3>
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-amber-100 text-amber-800 shrink-0">
                    {getStatusLabel(selectedTournament.status, true)}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2 text-xs text-slate-600 pt-1 border-t border-slate-100">
                  <div className="flex items-center gap-1.5">
                    <Calendar className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <span>
                      {formatShortDate(selectedTournament.startDate, lang)}{' '}
                      {selectedTournament.startTime
                        ? formatTemplate(tm.common.atTime, { time: selectedTournament.startTime })
                        : ''}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Users className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <span>
                      {selectedTournament._count?.applications || selectedTournament.applications?.length || 0} /{' '}
                      {selectedTournament.maxTeams} {getTeamWord(selectedTournament.maxTeams, tm.plurals.teams, lang)}
                    </span>
                  </div>
                </div>

                {/* Full Location with no truncation */}
                <div className="flex items-start gap-1.5 text-xs text-slate-700 bg-slate-50 p-2.5 rounded-xl border border-slate-100">
                  <MapPin className="w-4 h-4 text-[#00B050] shrink-0 mt-0.5" />
                  <div className="leading-snug break-words">
                    <span className="font-semibold text-slate-800">{tm.detail.locationLabel}</span>
                    <span>
                      {selectedTournament.customAddress ||
                        (selectedTournament.grounds && selectedTournament.grounds.length > 0
                          ? selectedTournament.grounds.map((g) => `${g.name || g.title || tm.common.court} (${g.address})`).join(', ')
                          : venues
                              .filter((v) => selectedTournament.groundIds?.includes(v.id))
                              .map((v) => `${v.title} (${v.address})`)
                              .join(', ') || tm.common.locationTbd)}
                    </span>
                  </div>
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
                  {tm.detail.subTabBracket}
                </button>
                <button
                  type="button"
                  onClick={() => setDetailSubTab('teams')}
                  className={`flex-1 py-1.5 rounded-lg transition-all ${
                    detailSubTab === 'teams' ? 'bg-white text-slate-900 shadow-2xs' : ''
                  }`}
                >
                  {formatTemplate(tm.detail.subTabTeams, { count: selectedTournament.applications?.length || 0 })}
                </button>
                {selectedTournament.format === 'ROUND_ROBIN' && (
                  <button
                    type="button"
                    onClick={() => setDetailSubTab('standings')}
                    className={`flex-1 py-1.5 rounded-lg transition-all ${
                      detailSubTab === 'standings' ? 'bg-white text-slate-900 shadow-2xs' : ''
                    }`}
                  >
                    {tm.detail.subTabStandings}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setDetailSubTab('rules')}
                  className={`flex-1 py-1.5 rounded-lg transition-all ${
                    detailSubTab === 'rules' ? 'bg-white text-slate-900 shadow-2xs' : ''
                  }`}
                >
                  {tm.detail.subTabRules}
                </button>
              </div>

              {/* Sub-tab 1: Bracket */}
              {detailSubTab === 'bracket' && (
                <BracketViewer
                  matches={selectedTournament.matches || []}
                  onOpenMatch={(match) => setActiveMatchForReferee(match)}
                  canManageMatches={Boolean(isOrganizer)}
                  tournamentLocation={
                    selectedTournament.customAddress ||
                    (selectedTournament.grounds && selectedTournament.grounds[0]
                      ? (selectedTournament.grounds[0].name || selectedTournament.grounds[0].title || tm.common.court)
                      : undefined)
                  }
                />
              )}

              {/* Sub-tab 2: Teams & Face Verification */}
              {detailSubTab === 'teams' && (
                <div className="space-y-3">
                  {canManageTournament && (
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() => {
                          setManualAddTeamModalOpen(true);
                          loadAllTeamsForManualAdd();
                        }}
                        className="px-3 py-1.5 bg-[#00B050] hover:bg-[#009643] text-white text-xs font-bold rounded-xl shadow-xs cursor-pointer flex items-center gap-1.5 transition-all"
                        title={tm.detail.manualAddTitle}
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>{tm.detail.manualAddBtn}</span>
                      </button>
                    </div>
                  )}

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
                              {tm.common.captain}: {app.team.captain?.full_name} • {formatCount(app.team.roster?.length || 0, tm.plurals.players, lang)}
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
                              ? tm.appStatuses.APPROVED
                              : app.status === 'REJECTED'
                              ? tm.appStatuses.REJECTED
                              : tm.appStatuses.PENDING}
                          </span>

                          {canManageTournament && app.status === 'PENDING' && (
                            <div className="flex gap-1">
                              <button
                                type="button"
                                onClick={() => handleApproveTeamApplication(app.id, 'APPROVED')}
                                className="px-2 py-1 bg-[#00B050] text-white text-[10px] font-bold rounded-lg cursor-pointer"
                              >
                                {tm.detail.approveBtn}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleApproveTeamApplication(app.id, 'REJECTED')}
                                className="px-2 py-1 bg-red-100 text-red-700 text-[10px] font-bold rounded-lg cursor-pointer"
                              >
                                {tm.detail.rejectBtn}
                              </button>
                            </div>
                          )}

                          {canManageTournament && (
                            <button
                              type="button"
                              onClick={() => handleRemoveTeamFromTournament(app.team.id)}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                              title={tm.common.deleteFromTournament}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Roster & Face photos grid */}
                      <div className="pt-2 border-t border-slate-100">
                        <span className="text-[10px] uppercase font-bold text-slate-400 block mb-1.5">
                          {tm.detail.declaredRoster}
                        </span>
                        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
                          {(app.team.roster || []).map((player) => (
                            <div
                              key={player.id}
                              className="bg-slate-50 p-2 rounded-xl border border-slate-200/80 flex items-center gap-2"
                            >
                              {player.facePhotoData ? (
                                <img
                                  src={player.facePhotoData}
                                  alt={player.user?.full_name || tm.common.player}
                                  className="w-8 h-8 rounded-full object-cover shrink-0 border border-slate-300"
                                />
                              ) : (
                                <div className="w-8 h-8 rounded-full bg-slate-200 text-slate-600 font-bold flex items-center justify-center text-xs shrink-0">
                                  {(player.user?.full_name || tm.common.playerInitial).charAt(0).toUpperCase()}
                                </div>
                              )}
                              <div className="min-w-0 flex-1">
                                <div className="text-[11px] font-bold text-slate-800 leading-tight">
                                  #{player.jerseyNumber} {player.user?.full_name || tm.common.player}
                                </div>
                                <div className="text-[10px] text-slate-500 mt-0.5">
                                  {player.role === 'CAPTAIN'
                                    ? tm.roles.badgeCAPTAIN
                                    : player.role === 'GOALKEEPER'
                                    ? tm.roles.badgeGOALKEEPER
                                    : tm.roles.badgePLAYER}
                                </div>
                              </div>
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
                        <th className="p-2.5">{tm.detail.standingsTeam}</th>
                        <th className="p-2.5 text-center">{tm.detail.standingsPlayed}</th>
                        <th className="p-2.5 text-center">{tm.detail.standingsWon}</th>
                        <th className="p-2.5 text-center">{tm.detail.standingsDrawn}</th>
                        <th className="p-2.5 text-center">{tm.detail.standingsLost}</th>
                        <th className="p-2.5 text-center">{tm.detail.standingsGoals}</th>
                        <th className="p-2.5 text-center font-black text-slate-900">{tm.detail.standingsPoints}</th>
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

          {/* TAB: EDIT TOURNAMENT */}
          {activeTab === 'edit_tournament' && selectedTournament && (
            <form onSubmit={handleEditTournamentSubmit} className="space-y-3">
              <div className="flex items-center justify-between pb-1 border-b border-slate-100">
                <button
                  type="button"
                  onClick={() => setActiveTab('detail')}
                  className="text-xs font-bold text-slate-500 hover:text-slate-800 flex items-center gap-1 cursor-pointer"
                >
                  <span>{tm.tournamentForm.backToTournament}</span>
                </button>
                <span className="text-xs font-bold text-slate-700">{tm.tournamentForm.editHeader}</span>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">{tm.tournamentForm.titleLabel}</label>
                <input
                  type="text"
                  required
                  maxLength={80}
                  placeholder={tm.tournamentForm.titlePlaceholder}
                  value={editTournTitle}
                  onChange={(e) => setEditTournTitle(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs sm:text-sm text-slate-800 focus:bg-white focus:border-[#00B050] outline-hidden"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">{tm.tournamentForm.sportLabel}</label>
                  <select
                    value={editTournSport}
                    onChange={(e) => setEditTournSport(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 outline-hidden"
                  >
                    <option value="FOOTBALL">{tm.sports.footballOpt}</option>
                    <option value="VOLLEYBALL">{tm.sports.volleyballOpt}</option>
                    <option value="BASKETBALL">{tm.sports.basketballOpt}</option>
                    <option value="STREETBALL">{tm.sports.streetball3x3Opt}</option>
                    <option value="TENNIS">{tm.sports.tennisOpt}</option>
                    <option value="OTHER">{tm.sports.otherOpt}</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">{tm.tournamentForm.formatLabel}</label>
                  <select
                    value={editTournFormat}
                    onChange={(e) => setEditTournFormat(e.target.value as any)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 outline-hidden"
                  >
                    <option value="SINGLE_ELIMINATION">{tm.formats.editSingle}</option>
                    <option value="DOUBLE_ELIMINATION">{tm.formats.editDouble}</option>
                    <option value="ROUND_ROBIN">{tm.formats.editRoundRobin}</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-4 gap-2">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">{tm.tournamentForm.maxTeamsEditLabel}</label>
                  <select
                    value={editTournMaxTeams}
                    onChange={(e) => setEditTournMaxTeams(Number(e.target.value))}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 outline-hidden"
                  >
                    <option value={4}>{formatCount(4, tm.plurals.teams, lang)}</option>
                    <option value={8}>{formatCount(8, tm.plurals.teams, lang)}</option>
                    <option value={16}>{formatCount(16, tm.plurals.teams, lang)}</option>
                    <option value={32}>{formatCount(32, tm.plurals.teams, lang)}</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">{tm.tournamentForm.minPlayersLabel}</label>
                  <input
                    type="number"
                    min={1}
                    max={20}
                    value={editTournMinPlayers}
                    onChange={(e) => setEditTournMinPlayers(Number(e.target.value))}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 outline-hidden"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">{tm.tournamentForm.feeLabel}</label>
                  <input
                    type="number"
                    min={0}
                    step={500}
                    value={editTournFee}
                    onChange={(e) => setEditTournFee(Number(e.target.value))}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 outline-hidden"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">{tm.tournamentForm.durationLabel}</label>
                  <input
                    type="number"
                    min={10}
                    max={120}
                    step={5}
                    value={editTournDuration}
                    onChange={(e) => setEditTournDuration(Number(e.target.value))}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 outline-hidden"
                  />
                </div>
              </div>

              {/* Блок «Место проведения турнира *» */}
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-700">{tm.tournamentForm.locationLabel}</label>

                {/* Переключатель из двух кнопок */}
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setEditTournLocationMode('VENUE')}
                    className={`py-1.5 px-2.5 rounded-xl border text-xs font-semibold transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                      editTournLocationMode === 'VENUE'
                        ? 'bg-[#E8F8F0] border-[#00B050] text-[#00B050]'
                        : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    <MapPin className="w-3.5 h-3.5" />
                    <span>{tm.tournamentForm.modeVenue}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditTournLocationMode('CUSTOM')}
                    className={`py-1.5 px-2.5 rounded-xl border text-xs font-semibold transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                      editTournLocationMode === 'CUSTOM'
                        ? 'bg-[#E8F8F0] border-[#00B050] text-[#00B050]'
                        : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    <Navigation className="w-3.5 h-3.5" />
                    <span>{tm.tournamentForm.modeCustom}</span>
                  </button>
                </div>

                {editTournLocationMode === 'VENUE' ? (
                  <div className="space-y-1.5">
                    {/* Список стационарных площадок города с TTLock */}
                    <div className="max-h-36 overflow-y-auto space-y-1 bg-slate-50 border border-slate-200 rounded-xl p-1.5">
                      {venues.map((v) => {
                        const isChecked = editTournSelectedGrounds.includes(v.id);
                        return (
                          <label
                            key={v.id}
                            className={`flex items-start gap-2 p-2 rounded-lg cursor-pointer transition-colors ${
                              isChecked ? 'bg-[#E8F8F0] text-slate-900' : 'hover:bg-white text-slate-700'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={() => {
                                if (isChecked) {
                                  if (editTournSelectedGrounds.length > 1) {
                                    setEditTournSelectedGrounds(editTournSelectedGrounds.filter((id) => id !== v.id));
                                  }
                                } else {
                                  setEditTournSelectedGrounds([...editTournSelectedGrounds, v.id]);
                                }
                              }}
                              className="mt-0.5 rounded text-[#00B050] focus:ring-[#00B050]"
                            />
                            <div className="min-w-0 flex-1 leading-snug">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="text-xs font-bold truncate">{v.title}</span>
                                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-emerald-100 text-[#00873D] text-[9px] font-extrabold border border-emerald-200 shrink-0">
                                  {tm.common.autoAccessBadge}
                                </span>
                              </div>
                              <div className="text-[10px] text-slate-500 break-words">{v.address}</div>
                            </div>
                          </label>
                        );
                      })}
                    </div>
                    <p className="text-[10px] text-slate-400">
                      {tm.tournamentForm.venuesHint}
                    </p>
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    <div className="flex gap-2">
                      <input
                        type="text"
                        placeholder={tm.tournamentForm.customAddressPlaceholder}
                        value={editTournCustomAddress}
                        onChange={(e) => setEditTournCustomAddress(e.target.value)}
                        className="flex-1 px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs sm:text-sm text-slate-800 placeholder-slate-400 focus:bg-white focus:border-[#00B050] outline-hidden transition-all"
                      />
                      <button
                        type="button"
                        data-testid="pick-tournament-location-btn"
                        onClick={handlePickOnMap}
                        className="px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold rounded-xl border border-slate-200 flex items-center gap-1 shrink-0 cursor-pointer transition-colors"
                        title={tm.tournamentForm.pickOnMapTitle}
                      >
                        <MapPin className="w-3.5 h-3.5 text-[#00B050]" />
                        <span>{tm.tournamentForm.pickOnMapBtn}</span>
                      </button>
                    </div>
                    {editTournLat && editTournLng ? (
                      <p className="text-[11px] text-[#00B050] flex items-center gap-1 font-medium break-words">
                        {formatTemplate(tm.tournamentForm.pointSelected, {
                          point: editTournCustomAddress || `${editTournLat.toFixed(5)}, ${editTournLng.toFixed(5)}`,
                        })}
                      </p>
                    ) : (
                      <p className="text-[10px] text-slate-400">
                        {tm.tournamentForm.pickHintEdit}
                      </p>
                    )}
                  </div>
                )}
              </div>

              {/* Дата старта турнира и время начала */}
              <div className="grid grid-cols-2 gap-2 min-w-0">
                <div className="min-w-0">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">{tm.tournamentForm.editStartDateLabel}</label>
                  <LocalizedDateInput
                    value={editTournStartDate}
                    onChange={(e) => setEditTournStartDate(e.target.value)}
                    currentLang={lang}
                    className="min-h-[44px] h-auto md:h-auto md:min-h-0 px-3 py-2 bg-slate-50 border-slate-200 rounded-xl text-base md:text-xs text-slate-800 shadow-none"
                    displayClassName="text-slate-800"
                  />
                </div>
                <div className="min-w-0">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">{tm.tournamentForm.startTimeLabel}</label>
                  <input
                    type="time"
                    value={editTournStartTime}
                    onChange={(e) => setEditTournStartTime(e.target.value)}
                    className="w-full min-w-0 max-w-full box-border appearance-none min-h-[44px] md:min-h-0 px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-base md:text-xs text-slate-800 text-left outline-hidden"
                  />
                </div>
              </div>

              {/* Регламент турнира */}
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">{tm.tournamentForm.rulesLabel}</label>
                <textarea
                  rows={4}
                  value={editTournRules}
                  onChange={(e) => setEditTournRules(e.target.value)}
                  placeholder={tm.tournamentForm.rulesPlaceholder}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-800 focus:bg-white focus:border-[#00B050] outline-hidden resize-none font-mono"
                />
              </div>

              <div className="flex gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setActiveTab('detail')}
                  className="flex-1 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl text-xs transition-colors cursor-pointer"
                >
                  {tm.common.cancel}
                </button>
                <button
                  type="submit"
                  disabled={loading}
                  className="flex-1 py-2.5 bg-[#00B050] hover:bg-[#009643] text-white font-bold rounded-xl text-xs sm:text-sm shadow-md active:scale-98 transition-all cursor-pointer flex items-center justify-center gap-2"
                >
                  {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                  <span>{tm.tournamentForm.saveChangesBtn}</span>
                </button>
              </div>
            </form>
          )}

          {/* TAB 6: TEAM DETAIL VIEW */}
          {activeTab === 'team_detail' && selectedTeam && (
            <div className="space-y-4 animate-fade-in">
              {/* Back to Teams List & Header */}
              <div className="flex items-center justify-between pb-2 border-b border-slate-200">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedTeam(null);
                    setEditingMember(null);
                    setActiveTab('teams');
                  }}
                  className="text-xs font-bold text-slate-500 hover:text-slate-800 flex items-center gap-1 cursor-pointer"
                >
                  <span>{tm.teamDetail.backToTeams}</span>
                </button>
                <div className="flex items-center gap-2">
                  <span className="text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200/60">
                    {getSportLabel(selectedTeam.sportType)}
                  </span>
                </div>
              </div>

              {/* Team Profile Banner */}
              <div className="bg-gradient-to-br from-slate-900 to-slate-800 text-white p-4 sm:p-5 rounded-3xl shadow-md flex items-center gap-4">
                <div className="shrink-0">
                  <TeamEmblem config={selectedTeam.emblemConfig} name={selectedTeam.name} size="xl" />
                </div>
                <div className="min-w-0 flex-1">
                  <span className="text-[10px] uppercase font-bold text-emerald-400 tracking-wider block">
                    {tm.teamDetail.permanentTeam}
                  </span>
                  <h3 className="text-base sm:text-xl font-black text-white break-words leading-tight mt-0.5">
                    {selectedTeam.name}
                  </h3>
                  <p className="text-xs text-slate-300 mt-1">
                    {tm.common.captain}: <span className="font-semibold text-white">{selectedTeam.captain?.full_name || tm.common.organizer}</span>
                  </p>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    {formatTemplate(tm.teamDetail.rosterAndTournaments, {
                      players: formatCount(selectedTeam.roster?.length || 0, tm.plurals.players, lang),
                      tournaments: selectedTeam.applications?.length || 0,
                    })}
                  </p>
                </div>
              </div>

              {/* Team Invite Link Block */}
              {(() => {
                const inviteUrl = `${window.location.origin}/team/join/${selectedTeam.inviteCode}`;
                return (
                  <div className="bg-[#E8F8F0]/50 border border-[#00B050]/30 rounded-2xl p-4 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-800">
                        {tm.teamDetail.inviteLinkLabel}
                      </span>
                      <span className="text-[10px] font-semibold text-emerald-600">
                        {tm.teamDetail.byLinkOnly}
                      </span>
                    </div>

                    <div className="flex items-center gap-2 bg-white p-2 rounded-xl border border-emerald-200 shadow-2xs">
                      <input
                        type="text"
                        readOnly
                        value={inviteUrl}
                        className="flex-1 text-xs font-mono text-slate-700 outline-hidden select-all bg-transparent"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard.writeText(inviteUrl);
                          setCopySuccess(true);
                          setTimeout(() => setCopySuccess(false), 2000);
                        }}
                        className={`px-3 py-1.5 text-xs font-bold rounded-lg transition-all flex items-center gap-1.5 cursor-pointer shrink-0 ${
                          copySuccess
                            ? 'bg-emerald-600 text-white'
                            : 'bg-[#00B050] hover:bg-[#009643] text-white shadow-xs active:scale-95'
                        }`}
                      >
                        {copySuccess ? (
                          <>
                            <Check className="w-3.5 h-3.5" />
                            <span>{tm.teamDetail.copiedBtn}</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" />
                            <span>{tm.teamDetail.copyBtn}</span>
                          </>
                        )}
                      </button>
                    </div>

                    <p className="text-[11px] text-slate-500 leading-snug">
                      {tm.teamDetail.inviteHint}
                    </p>
                  </div>
                );
              })()}

              {/* Member Self-Edit Modal / Inline Box */}
              {editingMember && (
                <div className="p-4 bg-emerald-50/70 border border-emerald-300 rounded-2xl space-y-3 animate-fade-in shadow-xs">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-bold text-emerald-950 flex items-center gap-1.5">
                      <Camera className="w-4 h-4 text-[#00B050]" />
                      <span>{tm.teamDetail.editMemberTitle}</span>
                    </h4>
                    <button
                      type="button"
                      onClick={() => setEditingMember(null)}
                      className="w-6 h-6 rounded-full bg-white text-slate-400 hover:text-slate-700 flex items-center justify-center text-xs cursor-pointer shadow-2xs"
                    >
                      ✕
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                        {tm.teamJoin.jerseyLabel}
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={99}
                        value={editingMember.jerseyNumber}
                        onChange={(e) =>
                          setEditingMember({ ...editingMember, jerseyNumber: Number(e.target.value) })
                        }
                        className="w-full px-3 py-1.5 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:border-[#00B050] outline-hidden"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">{tm.teamJoin.roleLabel}</label>
                      <select
                        value={editingMember.role}
                        onChange={(e) => setEditingMember({ ...editingMember, role: e.target.value })}
                        className="w-full px-3 py-1.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 outline-hidden"
                      >
                        <option value="PLAYER">{tm.roles.PLAYER}</option>
                        <option value="GOALKEEPER">{tm.roles.GOALKEEPER}</option>
                      </select>
                    </div>
                  </div>

                  <FacePhotoCapture
                    value={editingMember.facePhotoData}
                    onChange={(photo) => setEditingMember({ ...editingMember, facePhotoData: photo })}
                    error={null}
                  />

                  <div className="flex gap-2 justify-end pt-1">
                    <button
                      type="button"
                      onClick={() => setEditingMember(null)}
                      className="px-3 py-1.5 bg-white text-slate-600 text-xs font-bold rounded-xl border border-slate-200 hover:bg-slate-50 cursor-pointer"
                    >
                      {tm.common.cancel}
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        if (!selectedTeam || !editingMember) return;
                        setLoading(true);
                        setError(null);
                        try {
                          const res = await api.updateRosterMember(selectedTeam.id, editingMember.userId, {
                            jerseyNumber: editingMember.jerseyNumber,
                            role: editingMember.role,
                            facePhotoData: editingMember.facePhotoData,
                          });
                          if (res.success) {
                            setEditingMember(null);
                            await fetchTeamDetail(selectedTeam.id);
                          } else {
                            throw new Error(localizeApiError(res.message, lang, tm.errors.updateMemberFailed));
                          }
                        } catch (err: any) {
                          setError(localizeApiError(err.message, lang, tm.errors.updateMemberError));
                        } finally {
                          setLoading(false);
                        }
                      }}
                      disabled={loading}
                      className="px-4 py-1.5 bg-[#00B050] hover:bg-[#009643] text-white text-xs font-bold rounded-xl shadow-xs flex items-center gap-1.5 cursor-pointer"
                    >
                      {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                      <span>{tm.common.save}</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Roster Grid */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-slate-700">
                    {formatTemplate(tm.teamDetail.rosterGridTitle, { count: selectedTeam.roster?.length || 0 })}
                  </span>
                  <span className="text-[11px] text-slate-400">
                    {tm.teamDetail.rosterGridSubtitle}
                  </span>
                </div>

                {(!selectedTeam.roster || selectedTeam.roster.length === 0) ? (
                  <div className="p-6 text-center bg-slate-50 rounded-2xl border border-slate-200">
                    <p className="text-xs font-semibold text-slate-500">{tm.teamDetail.noPlayersYet}</p>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {selectedTeam.roster.map((member) => {
                      const isCaptainOfTeam = selectedTeam.captainId === currentUserId;
                      const isSelf = member.userId === currentUserId;
                      const isInlineEditing = inlineJerseyUserId === member.userId;

                      return (
                        <div
                          key={member.userId}
                          className={`p-3 rounded-2xl border transition-all flex items-start gap-3 shadow-2xs ${
                            isSelf
                              ? 'bg-emerald-50/40 border-emerald-300'
                              : 'bg-white border-slate-200'
                          }`}
                        >
                          {/* Face Photo or Placeholder */}
                          <div className="shrink-0 relative">
                            {member.facePhotoData ? (
                              <img
                                src={member.facePhotoData}
                                alt={member.user?.full_name || tm.common.player}
                                className="w-12 h-12 rounded-xl object-cover border border-slate-200 shadow-2xs"
                              />
                            ) : (
                              <div className="w-12 h-12 rounded-xl bg-slate-100 border border-slate-200 flex items-center justify-center text-sm font-bold text-slate-500">
                                {(member.user?.full_name || tm.common.playerInitial).charAt(0).toUpperCase()}
                              </div>
                            )}
                            <div className="absolute -bottom-1.5 -right-1.5">
                              <span className="px-1.5 py-0.5 bg-slate-900 text-white font-black text-[10px] rounded-md shadow-xs">
                                #{member.jerseyNumber}
                              </span>
                            </div>
                          </div>

                          {/* Member Info */}
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <h5 className="text-xs sm:text-sm font-bold text-slate-900 break-words leading-tight">
                                {member.user?.full_name || tm.common.participant}
                              </h5>
                              {isSelf && (
                                <span className="text-[9px] font-bold px-1.5 py-0.2 bg-emerald-100 text-emerald-800 rounded shrink-0">
                                  {tm.common.you}
                                </span>
                              )}
                            </div>

                            <div className="mt-1 flex flex-wrap items-center gap-1 text-[11px] text-slate-500">
                              <span>
                                {member.role === 'CAPTAIN'
                                  ? tm.roles.badgeCAPTAIN
                                  : member.role === 'GOALKEEPER'
                                  ? tm.roles.badgeGOALKEEPER
                                  : tm.roles.badgePLAYER}
                              </span>
                            </div>

                            {/* Inline Jersey Edit Mode for Captain */}
                            {isInlineEditing ? (
                              <div className="mt-2 flex items-center gap-1.5">
                                <span className="text-[10px] text-slate-500 font-semibold">{tm.teamDetail.newNumberLabel}</span>
                                <input
                                  type="number"
                                  min={1}
                                  max={99}
                                  value={inlineJerseyNum}
                                  onChange={(e) => setInlineJerseyNum(Number(e.target.value))}
                                  className="w-14 px-1.5 py-0.5 text-xs font-bold border border-emerald-400 rounded outline-hidden bg-white"
                                />
                                <button
                                  type="button"
                                  onClick={async () => {
                                    setLoading(true);
                                    try {
                                      const res = await api.updateRosterMember(selectedTeam.id, member.userId, {
                                        jerseyNumber: inlineJerseyNum,
                                      });
                                      if (res.success) {
                                        setInlineJerseyUserId(null);
                                        await fetchTeamDetail(selectedTeam.id);
                                      } else {
                                        throw new Error(localizeApiError(res.message, lang, tm.errors.updateNumberFailed));
                                      }
                                    } catch (err: any) {
                                      setError(localizeApiError(err.message, lang, tm.errors.updateNumberError));
                                    } finally {
                                      setLoading(false);
                                    }
                                  }}
                                  className="px-2 py-0.5 bg-[#00B050] text-white text-[10px] font-bold rounded cursor-pointer"
                                >
                                  ✓
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setInlineJerseyUserId(null)}
                                  className="px-1.5 py-0.5 bg-slate-100 text-slate-500 text-[10px] font-bold rounded cursor-pointer"
                                >
                                  ✕
                                </button>
                              </div>
                            ) : null}

                            {/* Action Buttons */}
                            <div className="mt-2 flex items-center gap-1.5">
                              {/* If self: upload/update photo and jersey */}
                              {isSelf && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingMember({
                                      userId: member.userId,
                                      jerseyNumber: member.jerseyNumber,
                                      role: member.role,
                                      facePhotoData: member.facePhotoData || '',
                                    });
                                  }}
                                  className="text-[10px] font-bold text-emerald-800 bg-emerald-100/70 hover:bg-emerald-200/70 px-2 py-1 rounded-lg transition-colors flex items-center gap-1 cursor-pointer"
                                >
                                  <Camera className="w-3 h-3" />
                                  <span>{tm.teamDetail.updatePhotoAndNumber}</span>
                                </button>
                              )}

                              {/* Captain controls for other members */}
                              {isCaptainOfTeam && !isSelf && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setInlineJerseyUserId(member.userId);
                                      setInlineJerseyNum(member.jerseyNumber);
                                    }}
                                    className="text-[10px] font-semibold text-slate-600 bg-slate-100 hover:bg-slate-200 px-2 py-1 rounded-lg transition-colors flex items-center gap-1 cursor-pointer"
                                    title={tm.teamDetail.changeNumberTitle}
                                  >
                                    <Pencil className="w-2.5 h-2.5" />
                                    <span>№</span>
                                  </button>

                                  <button
                                    type="button"
                                    onClick={async () => {
                                      if (
                                        !confirm(
                                          formatTemplate(tm.teamDetail.removePlayerConfirm, {
                                            name: member.user?.full_name || '',
                                          })
                                        )
                                      ) {
                                        return;
                                      }
                                      setLoading(true);
                                      try {
                                        const res = await api.removeTeamMember(selectedTeam.id, member.userId);
                                        if (res.success) {
                                          await fetchTeamDetail(selectedTeam.id);
                                          await fetchMyTeams();
                                        } else {
                                          throw new Error(localizeApiError(res.message, lang, tm.errors.removePlayerFailed));
                                        }
                                      } catch (err: any) {
                                        setError(localizeApiError(err.message, lang, tm.errors.removePlayerError));
                                      } finally {
                                        setLoading(false);
                                      }
                                    }}
                                    className="text-[10px] font-semibold text-red-600 bg-red-50 hover:bg-red-100 px-2 py-1 rounded-lg transition-colors flex items-center gap-1 cursor-pointer"
                                    title={tm.teamDetail.removePlayerTitle}
                                  >
                                    <span>✕</span>
                                  </button>
                                </>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Tournament Participation Section */}
              <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-slate-700">
                    {formatTemplate(tm.teamDetail.participationTitle, {
                      count: selectedTeam.applications?.length || 0,
                    })}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedTeamToApply(selectedTeam.id);
                      setActiveTab('tournaments');
                      setApplyModalOpen(true);
                    }}
                    className="px-2.5 py-1 bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold rounded-xl flex items-center gap-1 cursor-pointer shadow-2xs"
                  >
                    <Trophy className="w-3.5 h-3.5" />
                    <span>{tm.teamDetail.applyTeamBtn}</span>
                  </button>
                </div>

                {(!selectedTeam.applications || selectedTeam.applications.length === 0) ? (
                  <p className="text-xs text-slate-500">
                    {tm.teamDetail.noParticipationHint}
                  </p>
                ) : (
                  <div className="space-y-2">
                    {selectedTeam.applications.map((appItem) => (
                      <div
                        key={appItem.id}
                        className="bg-white p-3 rounded-xl border border-slate-200 flex items-center justify-between gap-3 shadow-2xs"
                      >
                        <div className="min-w-0 flex-1">
                          <h6 className="text-xs sm:text-sm font-bold text-slate-900 truncate">
                            {appItem.tournament?.title || tm.common.tournament}
                          </h6>
                          <p className="text-[10px] text-slate-500 mt-0.5">
                            {getSportLabel(appItem.tournament?.sportType)} • {tm.teamDetail.startLabel}{' '}
                            {appItem.tournament?.startDate
                              ? formatShortDate(appItem.tournament.startDate, lang)
                              : tm.common.soon}
                          </p>
                        </div>
                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0 ${
                            appItem.status === 'APPROVED'
                              ? 'bg-emerald-100 text-emerald-800'
                              : appItem.status === 'REJECTED'
                              ? 'bg-red-100 text-red-800'
                              : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {appItem.status === 'APPROVED'
                            ? tm.appStatuses.teamAPPROVED
                            : appItem.status === 'REJECTED'
                            ? tm.appStatuses.teamREJECTED
                            : tm.appStatuses.teamPENDING}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Modal: Apply Team */}
        {applyModalOpen && (
          <div className="absolute inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
            <div className="bg-white rounded-2xl p-4 w-full max-w-sm shadow-2xl border border-slate-200 space-y-3">
              <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                <h4 className="text-xs font-bold text-slate-900">{tm.applyModal.title}</h4>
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
                  {tm.applyModal.selectCaptainTeam}
                </label>
                {myTeams.length === 0 ? (
                  <p className="text-xs text-slate-500">{tm.applyModal.noTeams}</p>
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
                {tm.applyModal.submitBtn}
              </button>
            </div>
          </div>
        )}

        {/* Manual Add Team Modal */}
        {manualAddTeamModalOpen && (
          <div className="fixed inset-0 z-60 flex items-center justify-center p-3 bg-black/60 backdrop-blur-xs animate-fade-in">
            <div className="relative w-full max-w-md bg-white rounded-2xl shadow-2xl border border-slate-200 p-4 space-y-3.5">
              <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
                <div className="flex items-center gap-2">
                  <Plus className="w-4 h-4 text-[#00B050]" />
                  <h3 className="text-sm font-bold text-slate-900">{tm.manualAddModal.title}</h3>
                </div>
                <button
                  type="button"
                  onClick={() => setManualAddTeamModalOpen(false)}
                  className="w-6 h-6 rounded-full bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-500 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              {/* Toggle Existing vs New */}
              <div className="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 rounded-xl text-xs font-bold text-slate-600">
                <button
                  type="button"
                  onClick={() => setManualAddMode('EXISTING')}
                  className={`py-1.5 rounded-lg transition-all cursor-pointer ${
                    manualAddMode === 'EXISTING'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  {tm.manualAddModal.modeExisting}
                </button>
                <button
                  type="button"
                  onClick={() => setManualAddMode('NEW')}
                  className={`py-1.5 rounded-lg transition-all cursor-pointer ${
                    manualAddMode === 'NEW'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  {tm.manualAddModal.modeNew}
                </button>
              </div>

              <form onSubmit={handleManualAddTeamSubmit} className="space-y-3">
                {manualAddMode === 'EXISTING' ? (
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      {tm.manualAddModal.selectTeamLabel}
                    </label>
                    {manualAddLoading ? (
                      <div className="py-4 flex justify-center text-slate-400">
                        <Loader2 className="w-5 h-5 animate-spin" />
                      </div>
                    ) : allTeams.length === 0 ? (
                      <p className="text-xs text-slate-500 py-2">{tm.manualAddModal.noTeamsFound}</p>
                    ) : (
                      <select
                        value={selectedTeamIdForManual}
                        onChange={(e) => setSelectedTeamIdForManual(e.target.value)}
                        className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-800 focus:bg-white focus:border-[#00B050] outline-hidden"
                      >
                        {allTeams.map((item) => (
                          <option key={item.id} value={item.id}>
                            {item.name} ({getSportLabel(item.sportType)}) • {tm.common.captain}: {item.captain?.full_name || tm.common.notSpecified}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                ) : (
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      {tm.manualAddModal.newTeamLabel}
                    </label>
                    <input
                      type="text"
                      required
                      placeholder={tm.manualAddModal.newTeamPlaceholder}
                      value={manualNewTeamName}
                      onChange={(e) => setManualNewTeamName(e.target.value)}
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-800 placeholder-slate-400 focus:bg-white focus:border-[#00B050] outline-hidden"
                    />
                  </div>
                )}

                <div className="flex gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setManualAddTeamModalOpen(false)}
                    className="flex-1 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl text-xs transition-colors cursor-pointer"
                  >
                    {tm.common.cancel}
                  </button>
                  <button
                    type="submit"
                    disabled={manualAddLoading}
                    className="flex-1 py-2 bg-[#00B050] hover:bg-[#009643] text-white font-bold rounded-xl text-xs shadow-md active:scale-98 transition-all cursor-pointer flex items-center justify-center gap-1.5"
                  >
                    {manualAddLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
                    <span>{tm.manualAddModal.submitBtn}</span>
                  </button>
                </div>
              </form>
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
