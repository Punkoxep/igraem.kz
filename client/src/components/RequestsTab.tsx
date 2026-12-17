/**
 * @file RequestsTab.tsx
 * @description Вкладка «Сыграем» строго 1:1 по секции Figma #4106:6581:
 *   - «Сыграем / Карта» (#4024:24163): 5-спорт FilterBar + зелёные пины сборов + кнопка «Список»
 *   - «Сыграем / Список / Все предложения» (#4024:24227): счётчик, сортировка DropdownMenu, спорт-чипы, карточки, «Карта»
 *   - «Сыграем / Список / Мои / Актуальные и Архивные» (#4036:7226, #4196:16082): с бейджем «Запросы: N»
 */

import React, { useMemo, useState } from 'react';
import {
  List,
  Map as MapIcon,
  ChevronDown,
  Check,
  Calendar,
  MoreHorizontal,
  ClipboardCheck,
  ShieldCheck,
  MapPin,
  CheckCircle2,
} from 'lucide-react';
import {
  CityName,
  CommunitySpot,
  PickupLobby,
  PublicCity,
  SportType,
  Venue,
  MyRequestItem,
  VenueIncomingRequests,
} from '../types';
import { Language } from '../i18n/translations';
import { useLanguage } from '../i18n/LanguageContext';
import { localizeSportName, formatTemplate } from '../i18n/helpers';
import { formatDayMonth, formatTimeHHMM } from '../i18n/dateFormat';
import {
  EXTRA_PLAY_SPORTS,
  getSportConfig,
  getSportIcon,
  getSportLabel,
  matchesPlaySportFilter,
} from '../config/sports';
import { calculateDistanceMeters } from '../utils/geo';
import { MapView } from './MapView';
import { FilterBar } from './FilterBar';
import { OtherSportsSheet } from './play/OtherSportsSheet';
import { ReliabilityBadge } from './ReliabilityBadge';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

export type PlaySortOption = 'relevance' | 'distance' | 'players';

interface RequestsTabProps {
  lobbies: PickupLobby[];
  myLobbies: PickupLobby[];
  venues?: Venue[];
  currentCity: CityName;
  userCoords?: { lat: number; lng: number } | null;
  onUpdateUserCoords?: (coords: { lat: number; lng: number }) => void;
  currentLang: Language;
  currentUserId?: string;
  playScope: 'all' | 'my';
  playViewMode: 'map' | 'list';
  onPlayViewModeChange: (mode: 'map' | 'list') => void;
  onSwitchToMapScope: () => void;
  selectedSport: SportType;
  onSelectSport: (sport: SportType) => void;
  filterDate?: string;
  filterTimeFrom?: string;
  filterTimeTo?: string;
  onlyAvailable?: boolean;
  onSelectLobby: (lobby: PickupLobby) => void;
  communitySpots?: CommunitySpot[];
  onSelectCommunitySpot?: (spot: CommunitySpot) => void;
  onOpenCommunitySpot?: (spotId: string) => void;
  activeCityConfig?: { lat: number; lng: number; zoom: number };
  availableCities?: PublicCity[];
  activeCityId?: string | null;
  // Optional legacy request props preserved for compatibility
  myRequests?: MyRequestItem[];
  incomingVenueRequests?: VenueIncomingRequests[];
  onAcceptIncomingRequest?: (venueId: string, requestId: string) => void;
  onDeclineIncomingRequest?: (venueId: string, requestId: string) => void;
  initialSubTab?: 'my' | 'incoming';
}

const LIST_SPORT_CHIP_IDS: SportType[] = [
  'football',
  'basketball',
  'volleyball',
  'hockey',
  'table_tennis',
];

function getInitials(name?: string | null, fallback = 'P'): string {
  if (!name) return fallback;
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return parts[0]?.slice(0, 2).toUpperCase() || fallback;
}

function formatLobbyDateTime(startIso: string, endIso: string, lang: Language): string {
  const datePart = formatDayMonth(startIso, lang, false);
  const startTime = formatTimeHHMM(startIso);
  if (!datePart || !startTime) return '';
  const endTime = formatTimeHHMM(endIso);
  return endTime ? `${datePart}, ${startTime} – ${endTime}` : `${datePart}, ${startTime}`;
}

function formatCompactDistance(
  meters: number | null,
  kmUnit: string,
  mUnit: string
): string | null {
  if (meters === null) return null;
  if (meters >= 1000) return `${(meters / 1000).toFixed(1)} ${kmUnit}`;
  return `${meters} ${mUnit}`;
}

function getLobbyCoords(lobby: PickupLobby): { lat: number; lng: number } | null {
  const lat = Number(lobby.customLat ?? (lobby as any).ground?.lat ?? (lobby as any).ground?.latitude);
  const lng = Number(lobby.customLng ?? (lobby as any).ground?.lng ?? (lobby as any).ground?.longitude);
  if (isNaN(lat) || isNaN(lng) || lat === 0 || lng === 0) return null;
  return { lat, lng };
}

function getLobbyAddress(lobby: PickupLobby, fallback: string): string {
  if (lobby.ground) {
    return lobby.ground.address || lobby.ground.name;
  }
  return lobby.customAddress || lobby.communitySpot?.name || lobby.title || fallback;
}

export const RequestsTab: React.FC<RequestsTabProps> = ({
  lobbies,
  myLobbies,
  currentCity,
  userCoords,
  onUpdateUserCoords,
  currentLang,
  currentUserId,
  playScope,
  playViewMode,
  onPlayViewModeChange,
  onSwitchToMapScope,
  selectedSport,
  onSelectSport,
  filterDate = '',
  filterTimeFrom = '',
  filterTimeTo = '',
  onlyAvailable = false,
  onSelectLobby,
  communitySpots = [],
  onSelectCommunitySpot,
  onOpenCommunitySpot,
  activeCityConfig,
  availableCities = [],
  activeCityId,
}) => {
  const { lang, t } = useLanguage(currentLang);
  const [sortBy, setSortBy] = useState<PlaySortOption>('relevance');
  const [mySubTab, setMySubTab] = useState<'active' | 'archived'>('active');
  const [isOtherSportsOpen, setIsOtherSportsOpen] = useState(false);

  const skillLabels: Record<string, string> = t.playMod.skillLevels;
  const activeExtraSport = EXTRA_PLAY_SPORTS.find((item) => item.id === selectedSport);
  const activeExtraLabel = activeExtraSport
    ? (t.extraSports?.[activeExtraSport.labelKey] || activeExtraSport.label)
    : null;

  const sortLabels: Record<PlaySortOption, string> = {
    relevance: t.play.sortRelevance,
    distance: t.play.sortDistance,
    players: t.play.sortPlayers,
  };

  // Filter all active lobbies for Map & List ("Все")
  const filteredLobbies = useMemo(() => {
    return (lobbies || []).filter((lobby) => {
      if (lobby.status !== 'OPEN' && lobby.status !== 'FULL') return false;

      if (activeCityId && availableCities.length > 0) {
        const groundCityId = (lobby.ground as any)?.city_id || (lobby.ground as any)?.cityId;
        const spotCityId = (lobby.communitySpot as any)?.city_id;
        if (groundCityId) {
          if (groundCityId !== activeCityId) return false;
        } else if (spotCityId) {
          if (spotCityId !== activeCityId) return false;
        } else {
          const coords = getLobbyCoords(lobby);
          if (coords) {
            let nearestCityId: string | null = null;
            let bestDist = Infinity;
            for (const c of availableCities) {
              const d = calculateDistanceMeters(coords.lat, coords.lng, c.center_lat, c.center_lng);
              if (d < bestDist) {
                bestDist = d;
                nearestCityId = c.id;
              }
            }
            if (nearestCityId && bestDist <= 100_000 && nearestCityId !== activeCityId) {
              return false;
            }
          }
        }
      }

      if (!matchesPlaySportFilter(lobby, selectedSport)) {
        return false;
      }

      if (onlyAvailable) {
        const approvedCount =
          lobby.approvedCount ??
          lobby.participants?.filter((p) => p.status === 'APPROVED').length ??
          0;
        const left = lobby.spotsLeft ?? Math.max(0, lobby.targetPlayers - approvedCount);
        if (left <= 0 || lobby.status === 'FULL') return false;
      }

      if (filterDate) {
        const d = new Date(lobby.startTime);
        if (!isNaN(d.getTime())) {
          const localDate = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
            d.getDate()
          ).padStart(2, '0')}`;
          if (localDate !== filterDate) return false;
        }
      }

      if (filterTimeFrom || filterTimeTo) {
        const d = new Date(lobby.startTime);
        if (!isNaN(d.getTime())) {
          const hhmm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
          if (filterTimeFrom && hhmm < filterTimeFrom) return false;
          if (filterTimeTo && hhmm > filterTimeTo) return false;
        }
      }

      return true;
    });
  }, [lobbies, selectedSport, onlyAvailable, filterDate, filterTimeFrom, filterTimeTo, activeCityId, availableCities]);

  // Sort for "Все -> Список"
  const sortedLobbies = useMemo(() => {
    const withMeta = filteredLobbies.map((lobby) => {
      const coords = getLobbyCoords(lobby);
      const distanceMeters =
        userCoords && coords
          ? calculateDistanceMeters(userCoords.lat, userCoords.lng, coords.lat, coords.lng)
          : null;
      const approvedCount =
        lobby.approvedCount ??
        lobby.participants?.filter((p) => p.status === 'APPROVED').length ??
        0;
      return { lobby, distanceMeters, approvedCount };
    });

    withMeta.sort((a, b) => {
      if (sortBy === 'distance') {
        if (a.distanceMeters !== null && b.distanceMeters !== null) {
          return a.distanceMeters - b.distanceMeters;
        }
        if (a.distanceMeters !== null) return -1;
        if (b.distanceMeters !== null) return 1;
        return 0;
      }
      if (sortBy === 'players') {
        return b.approvedCount - a.approvedCount;
      }
      // Relevance: soonest upcoming startTime first
      return new Date(a.lobby.startTime).getTime() - new Date(b.lobby.startTime).getTime();
    });

    return withMeta;
  }, [filteredLobbies, userCoords, sortBy]);

  // Partition "Мои" into Актуальные / Архивные
  const { activeMyLobbies, archivedMyLobbies } = useMemo(() => {
    const now = Date.now();
    const active: PickupLobby[] = [];
    const archived: PickupLobby[] = [];

    const appliesToFilter = (lobby: PickupLobby) => {
      if (!matchesPlaySportFilter(lobby, selectedSport)) {
        return false;
      }
      if (filterDate) {
        const d = new Date(lobby.startTime);
        if (!isNaN(d.getTime())) {
          const localDate = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
            d.getDate()
          ).padStart(2, '0')}`;
          if (localDate !== filterDate) return false;
        }
      }
      return true;
    };

    for (const lobby of myLobbies || []) {
      if (!appliesToFilter(lobby)) continue;
      const isPast = new Date(lobby.endTime).getTime() <= now;
      if (lobby.status === 'COMPLETED' || lobby.status === 'CANCELLED' || isPast) {
        archived.push(lobby);
      } else {
        active.push(lobby);
      }
    }

    active.sort((a, b) => new Date(a.startTime).getTime() - new Date(b.startTime).getTime());
    archived.sort((a, b) => new Date(b.startTime).getTime() - new Date(a.startTime).getTime());

    return { activeMyLobbies: active, archivedMyLobbies: archived };
  }, [myLobbies, selectedSport, filterDate]);

  // Recent/current lobbies awaiting attendance confirmation within [start - 30m, end + 24h]
  const pendingAttendanceLobbies = useMemo(() => {
    const now = Date.now();
    return (myLobbies || [])
      .filter((lobby) => {
        if (lobby.status === 'CANCELLED') return false;
        if (lobby.attendance_marked_at) return false;
        const startMs = new Date(lobby.startTime).getTime();
        const endMs = new Date(lobby.endTime).getTime();
        if (isNaN(startMs) || isNaN(endMs)) return false;
        if (now < startMs - 30 * 60 * 1000 || now > endMs + 24 * 60 * 60 * 1000) {
          return false;
        }
        const otherApprovedCount =
          lobby.participants?.filter(
            (p) => p.status === 'APPROVED' && p.userId !== lobby.creatorId
          ).length ?? 0;
        if (otherApprovedCount < 1) return false;
        if (!currentUserId) return true;
        const isCreator = lobby.creatorId === currentUserId;
        const isApprovedParticipant = lobby.participants?.some(
          (p) => p.userId === currentUserId && p.status === 'APPROVED'
        );
        return Boolean(isCreator || isApprovedParticipant);
      })
      .sort((a, b) => new Date(b.endTime).getTime() - new Date(a.endTime).getTime());
  }, [myLobbies, currentUserId]);

  // VIEW 1: "Сыграем / Карта" (#4024:24163)
  if (playScope === 'all' && playViewMode === 'map') {
    return (
      <div className="relative w-full h-full flex-1 flex flex-col overflow-hidden min-h-0">
        <MapView
          lobbiesOnlyMode={true}
          currentCity={currentCity}
          activeCityConfig={activeCityConfig}
          venues={[]}
          selectedVenue={null}
          onSelectVenue={() => {}}
          onOpenVenue={() => {}}
          userCoords={userCoords}
          onUpdateUserCoords={onUpdateUserCoords}
          lobbies={filteredLobbies}
          onSelectLobby={onSelectLobby}
          selectedSport={selectedSport}
          communitySpots={communitySpots}
          onSelectCommunitySpot={onSelectCommunitySpot}
        />

        {/* Top Floating 5-Sport Segmented Bar + More Button (...) */}
        <div className="absolute top-3 left-3 right-3 z-20 pointer-events-none">
          <FilterBar
            selectedSport={selectedSport}
            onSelectSport={onSelectSport}
            currentLang={lang}
            showMoreButton={true}
            onOpenMoreSports={() => setIsOtherSportsOpen(true)}
          />
        </div>

        {/* Bottom Centered Floating "Список" Button (#4036:4105) */}
        <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-20 pointer-events-none">
          <Button
            type="button"
            variant="outline"
            data-testid="play-view-list-btn"
            onClick={() => onPlayViewModeChange('list')}
            className="pointer-events-auto h-9 w-[96px] px-2.5 rounded-[10px] bg-background hover:bg-secondary border-border shadow-sm text-sm font-medium text-foreground gap-1"
          >
            <List className="w-4 h-4 shrink-0" />
            <span>{t.listView}</span>
          </Button>
        </div>

        <OtherSportsSheet
          isOpen={isOtherSportsOpen}
          onClose={() => setIsOtherSportsOpen(false)}
          selectedSport={selectedSport}
          onSelectSport={onSelectSport}
          currentLang={lang}
        />
      </div>
    );
  }

  // VIEW 2: "Сыграем / Список / Мои" (#4036:7226 & #4196:16082)
  if (playScope === 'my') {
    const displayed = mySubTab === 'active' ? activeMyLobbies : archivedMyLobbies;

    return (
      <div className="relative flex-1 flex flex-col min-h-0 bg-background w-full overflow-hidden">
        {/* Top Segmented Toggle: Актуальные | Архивные */}
        <div className="shrink-0 bg-background border-b border-border px-4 py-2">
          <div className="grid grid-cols-2 h-9 rounded-[10px] border border-border overflow-hidden divide-x divide-border bg-background">
            <button
              type="button"
              data-testid="play-my-active"
              onClick={() => setMySubTab('active')}
              className={`h-full px-2.5 flex items-center justify-center text-sm font-medium transition-colors cursor-pointer ${
                mySubTab === 'active'
                  ? 'bg-emerald-tint text-brand-dark'
                  : 'bg-background text-foreground hover:bg-secondary/60'
              }`}
              aria-pressed={mySubTab === 'active'}
            >
              {t.play.active}
            </button>
            <button
              type="button"
              data-testid="play-my-archived"
              onClick={() => setMySubTab('archived')}
              className={`h-full px-2.5 flex items-center justify-center text-sm font-medium transition-colors cursor-pointer ${
                mySubTab === 'archived'
                  ? 'bg-emerald-tint text-brand-dark'
                  : 'bg-background text-foreground hover:bg-secondary/60'
              }`}
              aria-pressed={mySubTab === 'archived'}
            >
              {t.play.archived}
            </button>
          </div>
        </div>

        {/* Scrollable List */}
        <div className="flex-1 overflow-y-auto divide-y divide-border bg-background pb-20">
          {pendingAttendanceLobbies.length > 0 && (
            <div
              data-testid="pending-attendance-section"
              className="bg-warning-surface/60 border-b border-warning-foreground/20 px-4 py-3 space-y-2"
            >
              <div className="flex items-center gap-1.5 text-xs font-bold text-warning-foreground">
                <ClipboardCheck className="w-4 h-4 shrink-0" />
                <span>{t.playMod.pendingAttendanceTitle}</span>
              </div>
              <div className="space-y-2">
                {pendingAttendanceLobbies.map((lobby) => {
                  const sportCfg = getSportConfig(lobby.sportType, lobby.customSportName, lang);
                  return (
                    <button
                      key={`pending-${lobby.id}`}
                      type="button"
                      data-testid="pending-attendance-card"
                      onClick={() => onSelectLobby(lobby)}
                      className="w-full text-left bg-background hover:bg-secondary/50 border border-border rounded-[10px] p-2.5 flex flex-col gap-1 transition-colors cursor-pointer"
                    >
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <Badge
                          variant="secondary"
                          className="rounded-full px-2 py-0.5 text-xs font-medium border-0 gap-1"
                        >
                          <span>{sportCfg.icon}</span>
                          <span>{sportCfg.label}</span>
                        </Badge>
                        <Badge className="rounded-full px-2 py-0.5 text-[11px] font-semibold bg-warning-surface text-warning-foreground border border-warning-foreground/20">
                          {t.playMod.pendingAttendanceBadge}
                        </Badge>
                      </div>
                      <div className="text-sm font-semibold text-foreground leading-5 truncate">
                        {lobby.title || getLobbyAddress(lobby, t.playMod.pointOnMap)}
                      </div>
                      <div className="text-xs text-muted-foreground">
                        {formatLobbyDateTime(lobby.startTime, lobby.endTime, lang)}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {displayed.length === 0 ? (
            <div className="p-4">
              <div className="bg-secondary/50 rounded-xl border border-border p-8 text-center space-y-2">
                <Calendar className="w-10 h-10 text-muted-foreground/50 mx-auto stroke-[1.5]" />
                <p className="text-sm font-semibold text-foreground">
                  {mySubTab === 'active' ? t.play.emptyMyActive : t.play.emptyMyArchived}
                </p>
              </div>
            </div>
          ) : (
            displayed.map((lobby) => {
              const sportCfg = getSportConfig(lobby.sportType, lobby.customSportName, lang);
              const approvedCount =
                lobby.approvedCount ??
                lobby.participants?.filter((p) => p.status === 'APPROVED').length ??
                0;
              const pendingCount =
                lobby.participants?.filter((p) => p.status === 'PENDING').length ?? 0;
              const isCreator = currentUserId ? lobby.creatorId === currentUserId : false;

              return (
                <button
                  key={lobby.id}
                  type="button"
                  data-testid="play-my-card"
                  onClick={() => onSelectLobby(lobby)}
                  className="w-full text-left bg-background hover:bg-secondary/40 px-4 py-2.5 flex flex-col gap-2 transition-colors cursor-pointer"
                >
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <Badge
                        variant="secondary"
                        className="rounded-full px-2 py-0.5 text-xs font-medium border-0 gap-1"
                      >
                        <span>{sportCfg.icon}</span>
                        <span>{sportCfg.label}</span>
                      </Badge>
                      {(lobby.min_reliability ?? 0) > 0 && (
                        <Badge
                          data-testid="lobby-min-rating-badge"
                          className="rounded-full px-2 py-0.5 text-xs font-medium bg-mint-surface text-brand-dark border-0 gap-1"
                        >
                          <ShieldCheck className="w-3 h-3 shrink-0" />
                          <span>
                            {formatTemplate(t.playMod.minRatingFrom, {
                              rating: ((lobby.min_reliability || 0) / 20).toFixed(1),
                            })}
                          </span>
                        </Badge>
                      )}
                      {lobby.communitySpot && (
                        <Badge
                          data-testid="lobby-community-spot-badge"
                          onClick={(e) => {
                            if (onOpenCommunitySpot && lobby.communitySpot) {
                              e.stopPropagation();
                              onOpenCommunitySpot(lobby.communitySpot.id);
                            }
                          }}
                          className="rounded-full px-2 py-0.5 text-xs font-medium bg-[#EEF2FF] text-[#4338CA] border border-[#C7D2FE] gap-1 hover:bg-[#E0E7FF]"
                        >
                          {lobby.communitySpot.is_verified ? (
                            <CheckCircle2 className="w-3 h-3 shrink-0" />
                          ) : (
                            <MapPin className="w-3 h-3 shrink-0" />
                          )}
                          <span className="truncate max-w-[140px]">
                            {lobby.communitySpot.name}
                          </span>
                        </Badge>
                      )}
                    </div>

                    {mySubTab === 'active' && (
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <Badge className="rounded-full px-2 py-0.5 text-xs font-medium bg-mint-surface text-[#166534] border-0">
                          {t.play.playersOf} {approvedCount} {t.play.of} {lobby.targetPlayers}
                        </Badge>
                        {isCreator && pendingCount > 0 && (
                          <Badge className="rounded-full px-2 py-0.5 text-xs font-medium bg-[#FEF2F2] text-[#B91C1C] border-0">
                            {t.play.requestsBadge}: {pendingCount}
                          </Badge>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="space-y-0.5">
                    <div className="text-base font-semibold text-foreground leading-6">
                      {formatLobbyDateTime(lobby.startTime, lobby.endTime, lang)}
                    </div>
                    <div className="text-sm text-foreground/90 leading-5 truncate">
                      {getLobbyAddress(lobby, t.playMod.pointOnMap)}
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>

        {/* Bottom Centered Floating "Карта" Button (#4036:7307) */}
        <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-20 pointer-events-none">
          <Button
            type="button"
            variant="outline"
            data-testid="play-my-map-btn"
            onClick={onSwitchToMapScope}
            className="pointer-events-auto h-9 w-[96px] px-2.5 rounded-[10px] bg-background hover:bg-secondary border-border shadow-sm text-sm font-medium text-foreground gap-1"
          >
            <MapIcon className="w-4 h-4 shrink-0" />
            <span>{t.mapView}</span>
          </Button>
        </div>
      </div>
    );
  }

  // VIEW 3: "Сыграем / Список / Все предложения" (#4024:24227)
  return (
    <div className="relative flex-1 flex flex-col min-h-0 bg-background w-full overflow-hidden">
      {/* Header Row: Предложений: N + Sort Dropdown (#4024:24468 & #4194:15748) */}
      <div className="shrink-0 bg-background border-b border-border p-4 flex items-center justify-between gap-2">
        <h2 className="text-lg font-semibold text-foreground leading-7">
          {t.play.offersCount}: {sortedLobbies.length}
        </h2>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-testid="play-sort-trigger"
              className="h-7 px-2.5 rounded-[6px] text-xs font-medium flex items-center gap-1 border-border bg-background shadow-none"
            >
              <span>{sortLabels[sortBy]}</span>
              <ChevronDown className="w-3.5 h-3.5 text-muted-foreground" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            sideOffset={6}
            collisionPadding={8}
            data-testid="play-sort-menu"
            className="w-[240px] rounded-[10px] border border-border bg-popover p-1 shadow-md z-[60]"
          >
            {(['relevance', 'distance', 'players'] as PlaySortOption[]).map((opt) => (
              <DropdownMenuItem
                key={opt}
                onSelect={() => setSortBy(opt)}
                className="flex items-center justify-between px-2 py-1.5 rounded-[6px] text-sm font-normal text-foreground cursor-pointer"
              >
                <span>{sortLabels[opt]}</span>
                {sortBy === opt && <Check className="w-4 h-4 text-foreground shrink-0" />}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {/* Horizontal Sport Chips Strip (#4106:6467) */}
      <div className="shrink-0 bg-background border-b border-border shadow-sm px-3 py-3 flex items-center gap-2 overflow-x-auto no-scrollbar">
        {LIST_SPORT_CHIP_IDS.map((sportId) => {
          const isActive = selectedSport === sportId;
          return (
            <button
              key={sportId}
              type="button"
              data-testid={`play-chip-${sportId}`}
              onClick={() => onSelectSport(isActive ? 'all' : sportId)}
              className={`h-9 px-3 rounded-[10px] border text-sm font-medium shrink-0 transition-colors cursor-pointer ${
                isActive
                  ? 'bg-primary text-primary-foreground border-primary'
                  : 'bg-background text-foreground border-border hover:bg-secondary/60'
              }`}
              aria-pressed={isActive}
            >
              {localizeSportName(sportId, lang)}
            </button>
          );
        })}
        <button
          type="button"
          data-testid="play-chip-more"
          onClick={() => setIsOtherSportsOpen(true)}
          aria-label={activeExtraLabel || t.moreSports}
          aria-pressed={Boolean(activeExtraSport)}
          className={`h-9 px-3 rounded-[10px] border text-sm font-medium shrink-0 flex items-center gap-1.5 transition-colors cursor-pointer ${
            activeExtraSport
              ? 'bg-primary text-primary-foreground border-primary'
              : 'bg-background text-foreground border-border hover:bg-secondary/60'
          }`}
        >
          {activeExtraLabel ? (
            <span>{activeExtraLabel}</span>
          ) : (
            <MoreHorizontal className="w-4 h-4" />
          )}
        </button>
      </div>

      {/* Scrollable Offers List (#4024:24471) */}
      <div className="flex-1 overflow-y-auto divide-y divide-border bg-background pb-20">
        {pendingAttendanceLobbies.length > 0 && (
          <div
            data-testid="pending-attendance-section"
            className="bg-warning-surface/60 border-b border-warning-foreground/20 px-3 py-2.5 space-y-2"
          >
            <div className="flex items-center gap-1.5 text-xs font-bold text-warning-foreground">
              <ClipboardCheck className="w-4 h-4 shrink-0" />
              <span>{t.playMod.pendingAttendanceTitle}</span>
            </div>
            <div className="space-y-1.5">
              {pendingAttendanceLobbies.map((lobby) => (
                <button
                  key={`pending-all-${lobby.id}`}
                  type="button"
                  data-testid="pending-attendance-card"
                  onClick={() => onSelectLobby(lobby)}
                  className="w-full text-left bg-background hover:bg-secondary/50 border border-border rounded-[10px] px-2.5 py-2 flex items-center justify-between gap-2 transition-colors cursor-pointer"
                >
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-semibold text-foreground truncate">
                      {lobby.title || getLobbyAddress(lobby, t.playMod.pointOnMap)}
                    </div>
                    <div className="text-[11px] text-muted-foreground truncate">
                      {formatLobbyDateTime(lobby.startTime, lobby.endTime, lang)}
                    </div>
                  </div>
                  <Badge className="shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold bg-warning-surface text-warning-foreground border border-warning-foreground/20">
                    {t.playMod.pendingAttendanceBadge}
                  </Badge>
                </button>
              ))}
            </div>
          </div>
        )}

        {sortedLobbies.length === 0 ? (
          <div className="p-4">
            <div className="bg-secondary/50 rounded-xl border border-border p-8 text-center space-y-2">
              <Calendar className="w-10 h-10 text-muted-foreground/50 mx-auto stroke-[1.5]" />
              <p className="text-sm font-semibold text-foreground">{t.play.emptyOffers}</p>
            </div>
          </div>
        ) : (
          sortedLobbies.map(({ lobby, distanceMeters, approvedCount }) => {
            const sportLabel = getSportLabel(lobby.sportType, lobby.customSportName, lang);
            const sportIcon = getSportIcon(lobby.sportType);
            const skillLabel = skillLabels[lobby.skillLevel] || lobby.skillLevel;
            const distText = formatCompactDistance(
              distanceMeters,
              t.playMod.kmShort,
              t.playMod.mShort
            );
            const lobbyAddress = getLobbyAddress(lobby, t.playMod.pointOnMap);
            const addressLine = distText ? `${lobbyAddress} • ${distText}` : lobbyAddress;

            return (
              <button
                key={lobby.id}
                type="button"
                data-testid="play-offer-card"
                onClick={() => onSelectLobby(lobby)}
                className="w-full text-left bg-background hover:bg-secondary/40 px-3 py-2.5 flex flex-col gap-2 transition-colors cursor-pointer"
              >
                {/* Badges Row */}
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-1 flex-wrap">
                    <Badge
                      variant="secondary"
                      className="rounded-full px-2 py-0.5 text-xs font-medium border-0 gap-1"
                    >
                      <span>{sportIcon}</span>
                      <span>{sportLabel}</span>
                    </Badge>
                    <Badge
                      variant="secondary"
                      className="rounded-full px-2 py-0.5 text-xs font-medium border-0"
                    >
                      {skillLabel}
                    </Badge>
                    {(lobby.min_reliability ?? 0) > 0 && (
                      <Badge
                        data-testid="lobby-min-rating-badge"
                        className="rounded-full px-2 py-0.5 text-xs font-medium bg-mint-surface text-brand-dark border-0 gap-1"
                      >
                        <ShieldCheck className="w-3 h-3 shrink-0" />
                        <span>
                          {formatTemplate(t.playMod.minRatingFrom, {
                            rating: ((lobby.min_reliability || 0) / 20).toFixed(1),
                          })}
                        </span>
                      </Badge>
                    )}
                    {lobby.communitySpot && (
                      <Badge
                        data-testid="lobby-community-spot-badge"
                        onClick={(e) => {
                          if (onOpenCommunitySpot && lobby.communitySpot) {
                            e.stopPropagation();
                            onOpenCommunitySpot(lobby.communitySpot.id);
                          }
                        }}
                        className="rounded-full px-2 py-0.5 text-xs font-medium bg-[#EEF2FF] text-[#4338CA] border border-[#C7D2FE] gap-1 hover:bg-[#E0E7FF]"
                      >
                        {lobby.communitySpot.is_verified ? (
                          <CheckCircle2 className="w-3 h-3 shrink-0" />
                        ) : (
                          <MapPin className="w-3 h-3 shrink-0" />
                        )}
                        <span className="truncate max-w-[140px]">
                          {lobby.communitySpot.name}
                        </span>
                      </Badge>
                    )}
                  </div>

                  <Badge className="rounded-full px-2 py-0.5 text-xs font-medium bg-mint-surface text-[#166534] border-0">
                    {t.play.playersOf} {approvedCount} {t.play.of} {lobby.targetPlayers}
                  </Badge>
                </div>

                {/* Date, Time, Address & Title */}
                <div className="space-y-0.5">
                  <div className="text-base font-semibold text-foreground leading-6">
                    {formatLobbyDateTime(lobby.startTime, lobby.endTime, lang)}
                  </div>
                  <div className="text-sm text-foreground/90 leading-5 truncate">
                    {addressLine}
                  </div>
                  {lobby.title && (
                    <div className="text-sm text-muted-foreground leading-5 truncate">
                      {lobby.title}
                    </div>
                  )}
                </div>

                {/* Organizer Footer */}
                <div
                  data-testid="play-card-organizer"
                  className="flex items-center gap-2 pt-0.5"
                >
                  <Avatar className="w-8 h-8 rounded-full shrink-0 bg-mint-surface">
                    {lobby.creator?.avatar_url && (
                      <AvatarImage
                        src={lobby.creator.avatar_url}
                        alt={lobby.creator?.full_name || t.playMod.organizerFallback}
                        className="object-cover"
                      />
                    )}
                    <AvatarFallback className="bg-mint-surface text-brand-dark text-xs font-semibold">
                      {getInitials(lobby.creator?.full_name, t.playMod.playerInitialFallback)}
                    </AvatarFallback>
                  </Avatar>
                  <div className="min-w-0 flex-1 flex flex-col justify-center gap-0.5">
                    <div
                      data-testid="play-card-organizer-name"
                      className="text-sm font-medium text-foreground leading-5 truncate"
                    >
                      {lobby.creator?.full_name || t.playMod.organizerFallback}
                    </div>
                    <div className="flex items-center">
                      <ReliabilityBadge
                        rating={lobby.creator?.rating}
                        score={lobby.creator?.reliability_score}
                        isNewbie={lobby.creator?.is_newbie}
                        userId={lobby.creatorId}
                        userName={lobby.creator?.full_name}
                        isOwn={Boolean(currentUserId && lobby.creatorId === currentUserId)}
                        size="sm"
                        currentLang={lang}
                        testId="play-card-organizer-rating"
                      />
                    </div>
                  </div>
                </div>
              </button>
            );
          })
        )}
      </div>

      {/* Bottom Centered Floating "Карта" Button (#4036:4113) */}
      <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-20 pointer-events-none">
        <Button
          type="button"
          variant="outline"
          data-testid="play-view-map-btn"
          onClick={() => onPlayViewModeChange('map')}
          className="pointer-events-auto h-9 w-[96px] px-2.5 rounded-[10px] bg-background hover:bg-secondary border-border shadow-sm text-sm font-medium text-foreground gap-1"
        >
          <MapIcon className="w-4 h-4 shrink-0" />
          <span>{t.mapView}</span>
        </Button>
      </div>

      <OtherSportsSheet
        isOpen={isOtherSportsOpen}
        onClose={() => setIsOtherSportsOpen(false)}
        selectedSport={selectedSport}
        onSelectSport={onSelectSport}
        currentLang={lang}
      />
    </div>
  );
};
