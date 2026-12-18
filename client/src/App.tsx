/**
 * @file App.tsx
 * @description Корневой компонент клиентского приложения Igraem.kz: карта, фильтрация площадок, бронирование, профиль и турниры.
 */

import React, { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import { AuthScreen } from './components/AuthScreen';
import { Header } from './components/Header';
import { MapView } from './components/MapView';
import { FilterBar } from './components/FilterBar';
import { GroundsListView } from './components/GroundsListView';
import { GroundsBottomPanel } from './components/GroundsBottomPanel';
import { DateFilterModal } from './components/DateFilterModal';
import { VenueCardModal } from './components/VenueCardModal';
import { BookingSuccessScreen } from './components/BookingSuccessScreen';
import { BookingsTab } from './components/BookingsTab';
import { VenueOpenedScreen } from './components/VenueOpenedScreen';
import { FavoritesTab } from './components/FavoritesTab';
import { ProfileTab } from './components/ProfileTab';
import { RequestsTab } from './components/RequestsTab';
import { BottomNav } from './components/BottomNav';
import { VenueClosedModal } from './components/VenueClosedModal';
import { UnlockLoadingScreen } from './components/UnlockLoadingScreen';
import { BannedUserScreen } from './components/BannedUserScreen';
import { ResetPasswordScreen } from './components/ResetPasswordScreen';

import { CityName, PublicCity, SportType, Venue, TimeSlot, Booking, ActiveTab, MyRequestItem, VenueIncomingRequests, PickupLobby, CommunitySpot, InAppNotification, Tournament, RestrictionScope } from './types';
import { INITIAL_VENUES, getCityConfig } from './data/venuesData';
import { Language, translations } from './i18n/translations';
import { useLanguage } from './i18n/LanguageContext';
import { formatTemplate, isTodayLabel, isTomorrowLabel, localizeApiError, localizeCityName } from './i18n/helpers';
import { CITY_TRANSLATIONS, SCHOOL_DAY_SIX_DAY_CODES, SCHOOL_DAY_VACATION_CODES } from './i18n/matchers';
import { api, UserProfile, SportEvent } from './services/api';
import { isFeatureEnabled } from './config/features';
import { EventDetailModal } from './components/events/EventDetailModal';
import { AdminEventsModal } from './components/events/AdminEventsModal';
import { CreateLobbyModal } from './components/lobbies/CreateLobbyModal';
import { LobbyDetailModal } from './components/lobbies/LobbyDetailModal';
import { GameInviteModal } from './components/lobbies/GameInviteModal';
import { CommunitySpotModal } from './components/play/CommunitySpotModal';
import { PlayBottomPanel } from './components/play/PlayBottomPanel';
import { PlayFilterModal } from './components/play/PlayFilterModal';
import { PlacePickerOverlay } from './components/play/PlacePickerOverlay';
import { TournamentsModal } from './components/tournaments/TournamentsModal';
import { TournamentsStubTab } from './components/tournaments/TournamentsStubTab';
import { TeamJoinModal } from './components/tournaments/TeamJoinModal';
import { IssueReplyModal, UnreadReply } from './components/IssueReplyModal';
import { ConnectionStatusBanner } from './components/ConnectionStatusBanner';
import { CheckCircle2, AlertCircle, Info, Bell, X, ChevronRight, List } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { calculateDistanceMeters, isGenericAddress } from './utils/geo';
import { getKazakhstanDateString } from './utils/date';
import { matchesGroundQuery } from './utils/searchGrounds';

const SELECTED_CITY_STORAGE_KEY = 'selected_city_id';
const CITY_GPS_MAX_DISTANCE_METERS = 100_000;

function findNearestSupportedCity(
  lat: number,
  lng: number,
  cities: PublicCity[],
  maxDistanceMeters = CITY_GPS_MAX_DISTANCE_METERS
): PublicCity | null {
  let nearest: PublicCity | null = null;
  let minDistance = Infinity;
  for (const city of cities) {
    const dist = calculateDistanceMeters(lat, lng, city.center_lat, city.center_lng);
    if (dist < minDistance) {
      minDistance = dist;
      if (dist <= maxDistanceMeters) {
        nearest = city;
      }
    }
  }
  return nearest;
}

export const App: React.FC = () => {
  // Auth state
  const [isAuthenticated, setIsAuthenticated] = useState(Boolean(api.getToken()));
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [userPhone, setUserPhone] = useState('');
  const [toastMessage, setToastMessage] = useState<{ text: string; type: 'success' | 'error' | 'info' } | null>(null);
  const [restrictionModalData, setRestrictionModalData] = useState<{
    isOpen: boolean;
    scope?: RestrictionScope;
    reason?: string | null;
    blockedUntil?: string | null;
  }>({ isOpen: false });

  const openRestrictionModal = useCallback(
    (info: { scope?: RestrictionScope; reason?: string | null; blockedUntil?: string | null }) => {
      setRestrictionModalData({
        isOpen: true,
        scope: info.scope,
        reason: info.reason,
        blockedUntil: info.blockedUntil,
      });
    },
    []
  );

  const closeRestrictionModal = useCallback(() => {
    if (typeof window !== 'undefined' && userProfile?.active_restriction) {
      const key = `ban_modal_dismissed_${userProfile.active_restriction.blocked_until || 'perm'}`;
      try {
        sessionStorage.setItem(key, '1');
      } catch {}
    }
    setRestrictionModalData({ isOpen: false });
  }, [userProfile?.active_restriction]);

  // Global Auth Modal State & Pending Booking Session (auto-opens on first visit if not authenticated)
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(() => {
    if (typeof window !== 'undefined') {
      const token = api.getToken();
      const urlParams = new URLSearchParams(window.location.search);
      const isReset = urlParams.has('token') || window.location.pathname.includes('reset-password');
      return !token && !isReset;
    }
    return false;
  });
  const [pendingBooking, setPendingBooking] = useState<{
    venue: Venue;
    dateStr: string;
    slot: TimeSlot;
  } | null>(null);

  const openAuthModal = useCallback((pending?: { venue: Venue; dateStr: string; slot: TimeSlot }) => {
    if (pending) {
      setPendingBooking(pending);
    }
    setIsAuthModalOpen(true);
  }, []);

  const closeAuthModal = useCallback(() => {
    setIsAuthModalOpen(false);
    setPendingBooking(null);
  }, []);

  const showToast = (text: string, type: 'success' | 'error' | 'info' = 'success') => {
    setToastMessage({ text, type });
    setTimeout(() => {
      setToastMessage(null);
    }, 4000);
  };

  // Dynamic Venues state
  const [venues, setVenues] = useState<Venue[]>(INITIAL_VENUES);

  // i18n Language state from LanguageProvider (persisted in localStorage & document.documentElement.lang)
  const { lang: currentLang, setLang: setAppLang, t } = useLanguage();

  const handleLanguageChange = (lang: Language) => {
    setAppLang(lang);
    setSelectedDate((prev) => {
      if (isTodayLabel(prev)) return translations[lang].today;
      if (isTomorrowLabel(prev)) return translations[lang].tomorrow;
      return prev;
    });
  };

  // Navigation & Location - initialize state from current URL
  const getTabFromLocation = (): ActiveTab => {
    if (typeof window === 'undefined') return 'map';
    const path = window.location.pathname.toLowerCase().replace(/\/+$/, '') || '/';
    const params = new URLSearchParams(window.location.search);

    const token = api.getToken();
    if (!token) {
      return 'map';
    }

    if (path === '/bookings' || path.startsWith('/bookings/') || params.has('id') || params.has('bookingid')) {
      return 'bookings';
    }
    if (path === '/requests' || path.startsWith('/requests/')) {
      return 'requests';
    }
    if (path === '/favorites' || path.startsWith('/favorites/')) {
      return 'favorites';
    }
    if (path === '/profile' || path.startsWith('/profile/')) {
      return 'profile';
    }
    return 'map';
  };

  const getRequestsSubTabFromLocation = (): 'my' | 'incoming' => {
    if (typeof window === 'undefined') return 'my';
    const params = new URLSearchParams(window.location.search);
    const tab = params.get('tab');
    const filter = params.get('filter');
    if (tab === 'incoming' || filter === 'incoming') return 'incoming';
    return 'my';
  };

  const [currentCity, setCurrentCity] = useState<CityName>(CITY_TRANSLATIONS.temirtau.ru);
  const [availableCities, setAvailableCities] = useState<PublicCity[]>([
    {
      id: 'fallback-temirtau',
      slug: 'temirtau',
      name: CITY_TRANSLATIONS.temirtau.ru,
      center_lat: getCityConfig('temirtau').lat,
      center_lng: getCityConfig('temirtau').lng,
      default_zoom: 13,
      timezone: 'Asia/Almaty',
      activeGroundsCount: 2,
    },
  ]);
  const [activeTab, setActiveTab] = useState<ActiveTab>(getTabFromLocation);

  // Filters - All sports active by default
  const [selectedSport, setSelectedSport] = useState<SportType>('all');
  const [selectedDate, setSelectedDate] = useState<string>(() => translations[currentLang].today);
  const [selectedDateStr, setSelectedDateStr] = useState<string>(() => {
    return getKazakhstanDateString(new Date());
  });
  const [selectedTimeSlots, setSelectedTimeSlots] = useState<string[]>([]);
  const [groundsViewMode, setGroundsViewMode] = useState<'map' | 'list'>('map');
  const [searchQuery, setSearchQuery] = useState('');
  const [isDateModalOpen, setIsDateModalOpen] = useState(false);
  const [mapTargetCenter, setMapTargetCenter] = useState<{ lat: number; lng: number; zoom?: number; ts?: number } | null>(null);

  // "Сыграем" (Play / Pickup Lobbies) UI state
  const [playScope, setPlayScope] = useState<'all' | 'my'>('all');
  const [playViewMode, setPlayViewMode] = useState<'map' | 'list'>('map');
  const [playSport, setPlaySport] = useState<SportType>('all');
  const [playFilterDate, setPlayFilterDate] = useState<string>('');
  const [playTimeFrom, setPlayTimeFrom] = useState<string>('');
  const [playTimeTo, setPlayTimeTo] = useState<string>('');
  const [isPlayFilterOpen, setIsPlayFilterOpen] = useState<boolean>(false);

  // Selected Venue for Slot Modal
  const [selectedVenue, setSelectedVenue] = useState<Venue | null>(null);

  // Favorites (empty array by default)
  const [favoriteIds, setFavoriteIds] = useState<string[]>([]);

  // Bookings state (populated strictly from API / PostgreSQL DB)
  const [bookings, setBookings] = useState<Booking[]>([]);

  // Browser GPS Geolocation state
  const [userCoords, setUserCoords] = useState<{ lat: number; lng: number } | null>(null);

  // Event URL and modal states
  const [urlEventId, setUrlEventId] = useState<string | null>(null);
  const [urlInviteCode, setUrlInviteCode] = useState<string | null>(null);
  const [isUrlEventModalOpen, setIsUrlEventModalOpen] = useState<boolean>(false);
  const [isAdminEventsUrlModalOpen, setIsAdminEventsUrlModalOpen] = useState<boolean>(false);

  // Tournament Engine modal and URL routing states
  const [isTournamentsModalOpen, setIsTournamentsModalOpen] = useState(false);
  const [selectedTournamentUrlId, setSelectedTournamentUrlId] = useState<string | null>(null);
  const [selectedTeamUrlId, setSelectedTeamUrlId] = useState<string | null>(null);
  const [isTeamJoinModalOpen, setIsTeamJoinModalOpen] = useState(false);
  const [teamJoinInviteCode, setTeamJoinInviteCode] = useState<string>('');

  // User Issue Replies popup state
  const [unreadIssueReplies, setUnreadIssueReplies] = useState<UnreadReply[]>([]);
  const [isIssueReplyModalOpen, setIsIssueReplyModalOpen] = useState(false);

  const fetchUnreadIssueReplies = useCallback(async () => {
    if (!api.getToken()) return;
    try {
      const res = await api.getUnreadIssueReplies();
      if (res && res.success && Array.isArray(res.data) && res.data.length > 0) {
        setUnreadIssueReplies(res.data);
        setIsIssueReplyModalOpen(true);
      } else {
        setUnreadIssueReplies([]);
        setIsIssueReplyModalOpen(false);
      }
    } catch (err) {
      console.warn('[App] Error fetching unread issue replies:', err);
    }
  }, []);

  const handleMarkIssueReplyRead = useCallback(async (issueId: string) => {
    try {
      await api.markIssueReplyRead(issueId);
      setUnreadIssueReplies((prev) => prev.filter((r) => r.id !== issueId));
    } catch (err) {
      console.error('[App] Error marking reply read:', err);
    }
  }, []);

  // Approved events on selectedDate for map badges
  const [approvedEventsToday, setApprovedEventsToday] = useState<SportEvent[]>([]);

  const fetchApprovedEvents = useCallback(async () => {
    try {
      const res = await api.getApprovedEvents(selectedDateStr);
      if (res.success && Array.isArray(res.data)) {
        setApprovedEventsToday(res.data);
      } else {
        setApprovedEventsToday([]);
      }
    } catch (err) {
      console.warn('[App] Error fetching approved events:', err);
      setApprovedEventsToday([]);
    }
  }, [selectedDateStr]);

  useEffect(() => {
    fetchApprovedEvents();
  }, [fetchApprovedEvents]);

  const tournamentVenueIds = useMemo(() => {
    const showEvents = isFeatureEnabled('events_tournaments', userProfile);
    if (!showEvents) return new Set<string>();
    return new Set(approvedEventsToday.map((e) => e.ground_id));
  }, [approvedEventsToday, userProfile]);

  // Matchmaking / Pickup Lobbies state
  const [lobbies, setLobbies] = useState<PickupLobby[]>([]);
  const [selectedLobbyId, setSelectedLobbyId] = useState<string | null>(null);
  const [isLobbyDetailModalOpen, setIsLobbyDetailModalOpen] = useState(false);
  const [communitySpots, setCommunitySpots] = useState<CommunitySpot[]>([]);
  const [selectedCommunitySpotId, setSelectedCommunitySpotId] = useState<string | null>(null);
  const [selectedCommunitySpotPreview, setSelectedCommunitySpotPreview] = useState<CommunitySpot | null>(null);
  const [isCommunitySpotModalOpen, setIsCommunitySpotModalOpen] = useState(false);
  const [createLobbyCommunitySpot, setCreateLobbyCommunitySpot] = useState<CommunitySpot | null>(null);
  const [isCreateLobbyModalOpen, setIsCreateLobbyModalOpen] = useState(false);
  const [createLobbyVenue, setCreateLobbyVenue] = useState<Venue | null>(null);
  const [customPickedPoint, setCustomPickedPoint] = useState<{ lat: number; lng: number; address?: string } | null>(null);
  const [tournamentPickedPoint, setTournamentPickedPoint] = useState<{ lat: number; lng: number; address?: string } | null>(null);
  const [isPickingMapPoint, setIsPickingMapPoint] = useState(false);
  const [pickingTarget, setPickingTarget] = useState<'LOBBY' | 'TOURNAMENT'>('LOBBY');
  const [tournaments, setTournaments] = useState<Tournament[]>([]);
  const [createLobbyKey, setCreateLobbyKey] = useState(0);

  const resetCreateLobbyForm = useCallback(() => {
    setCreateLobbyVenue(null);
    setCreateLobbyCommunitySpot(null);
    setCustomPickedPoint(null);
    setIsPickingMapPoint(false);
    setCreateLobbyKey((prev) => prev + 1);
  }, []);

  const fetchTournaments = useCallback(async () => {
    try {
      const res = await api.getTournaments();
      if (res.success && res.data) {
        setTournaments(res.data);
      }
    } catch (err) {
      console.error('[App.fetchTournaments]', err);
    }
  }, []);

  useEffect(() => {
    fetchTournaments();
  }, [fetchTournaments]);

  const [urlInviteCodeModal, setUrlInviteCodeModal] = useState<string | null>(null);
  const [myLobbies, setMyLobbies] = useState<PickupLobby[]>([]);

  const fetchLobbies = useCallback(async () => {
    try {
      const sportFilter = activeTab === 'requests' ? playSport : selectedSport;
      const dateFilter = activeTab === 'requests' ? (playFilterDate || undefined) : selectedDateStr;
      const res = await api.getLobbies({
        sportType: sportFilter === 'all' ? undefined : sportFilter,
        date: dateFilter,
      });
      if (res.success && Array.isArray(res.data)) {
        setLobbies(res.data);
      } else {
        setLobbies([]);
      }
    } catch (err) {
      console.warn('[App] Error fetching lobbies:', err);
      setLobbies([]);
    }
  }, [activeTab, playSport, playFilterDate, selectedSport, selectedDateStr]);

  useEffect(() => {
    fetchLobbies();
    const interval = setInterval(fetchLobbies, 8000);
    return () => clearInterval(interval);
  }, [fetchLobbies]);

  // Web Notification permission helper
  const requestNotificationPermission = useCallback(() => {
    if (typeof window !== 'undefined' && 'Notification' in window) {
      if (Notification.permission === 'default') {
        Notification.requestPermission().catch((err) => {
          console.warn('[App] Notification permission request error:', err);
        });
      }
    }
  }, []);

  // Realtime Notifications state (Polling + Web Notification API)
  const [realtimeNotification, setRealtimeNotification] = useState<InAppNotification | null>(null);
  const knownNotificationIdsRef = useRef<Set<string>>(new Set());
  const isInitialNotificationFetchRef = useRef<boolean>(true);
  const notificationToastTimerRef = useRef<NodeJS.Timeout | null>(null);

  useEffect(() => {
    if (!isAuthenticated) {
      knownNotificationIdsRef.current.clear();
      isInitialNotificationFetchRef.current = true;
      setRealtimeNotification(null);
      return;
    }

    const pollNotifications = async () => {
      try {
        const res = await api.getNotifications(1, 10);
        if (res.success && Array.isArray(res.data)) {
          const list: InAppNotification[] = res.data;

          if (isInitialNotificationFetchRef.current) {
            // При первом старте сессии сохраняем текущие ID в Set, чтобы не спамить историческими тостами
            list.forEach((n) => knownNotificationIdsRef.current.add(n.id));
            isInitialNotificationFetchRef.current = false;
            return;
          }

          // Находим новые непрочитанные уведомления
          const newUnread = list.filter(
            (n) => !n.isRead && !knownNotificationIdsRef.current.has(n.id)
          );

          // Обновляем известный набор ID
          list.forEach((n) => knownNotificationIdsRef.current.add(n.id));

          if (newUnread.length > 0) {
            const latest = newUnread[0];
            setRealtimeNotification(latest);

            if (notificationToastTimerRef.current) {
              clearTimeout(notificationToastTimerRef.current);
            }
            notificationToastTimerRef.current = setTimeout(() => {
              setRealtimeNotification(null);
            }, 6000);

            // Браузерный Web Notification API (активен даже если вкладка свернута)
            if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
              try {
                const push = new Notification(latest.title, {
                  body: latest.message,
                  icon: '/favicon.ico',
                  tag: latest.id,
                });
                push.onclick = () => {
                  window.focus();
                  if (latest.lobbyId) {
                    setSelectedLobbyId(latest.lobbyId);
                    setIsLobbyDetailModalOpen(true);
                  }
                  push.close();
                };
              } catch (pushErr) {
                console.warn('[App] Web Notification trigger error:', pushErr);
              }
            }
          }
        }
      } catch (err) {
        // Фоновый опрос: сетевые сбои не нарушают UI
      }
    };

    pollNotifications();
    const interval = setInterval(pollNotifications, 8000);

    return () => {
      clearInterval(interval);
      if (notificationToastTimerRef.current) {
        clearTimeout(notificationToastTimerRef.current);
      }
    };
  }, [isAuthenticated]);

  // Direct Event URL check (/events/:id, /events/:id/join, /admin/events)
  useEffect(() => {
    const checkEventUrls = () => {
      if (typeof window === 'undefined') return;
      const path = window.location.pathname;
      const params = new URLSearchParams(window.location.search);

      // Matchmaking direct links (/game/invite/:code, /lobbies/invite/:code, /game/:id, /lobbies/:id)
      const inviteMatch = path.match(/^\/(?:game|lobbies)\/invite\/([a-zA-Z0-9_-]+)/);
      if (inviteMatch) {
        const code = inviteMatch[1];
        if (!api.getToken()) {
          localStorage.setItem('pendingInviteCode', code);
          setIsAuthModalOpen(true);
        } else {
          setUrlInviteCodeModal(code);
        }
        return;
      }

      const lobbyMatch = path.match(/^\/(?:game|lobbies)\/([a-zA-Z0-9_-]+)/);
      if (lobbyMatch && lobbyMatch[1] !== 'invite') {
        setSelectedLobbyId(lobbyMatch[1]);
        setIsLobbyDetailModalOpen(true);
        return;
      }

      const eventMatch = path.match(/^\/events\/([a-zA-Z0-9_-]+)(\/join)?/);
      if (eventMatch) {
        const id = eventMatch[1];
        const code = params.get('code');
        setUrlEventId(id);
        setUrlInviteCode(code);
        setIsUrlEventModalOpen(true);
        return;
      }

      // Tournament Engine routing: /tournaments or /tournaments/:id
      const tournamentMatch = path.match(/^\/tournaments(?:\/([a-zA-Z0-9_-]+))?/);
      if (tournamentMatch) {
        setSelectedTournamentUrlId(tournamentMatch[1] || null);
        setIsTournamentsModalOpen(true);
        return;
      }

      // Team Join by Invite Code: /team/join/:code
      const teamJoinMatch = path.match(/^\/team\/join\/([a-zA-Z0-9_-]+)/);
      if (teamJoinMatch) {
        const inviteCode = teamJoinMatch[1];
        const token = api.getToken();
        if (!token) {
          localStorage.setItem('pendingTeamInvite', inviteCode);
          setIsAuthModalOpen(true);
        } else {
          setTeamJoinInviteCode(inviteCode);
          setIsTeamJoinModalOpen(true);
        }
        return;
      }

      if (path === '/admin' || path === '/dashboard' || path === '/test-dashboard') {
        const token = api.getToken();
        if (!token) {
          window.location.replace('/');
          return;
        }
        if (userProfile) {
          const userRoles: string[] = Array.isArray(userProfile.roles)
            ? userProfile.roles.map((r: string) => r.toLowerCase())
            : [(userProfile.role || '').toLowerCase()];
          const isAdmin = userRoles.includes('admin') || userRoles.includes('superadmin');
          if (!isAdmin) {
            showToast(t.app.adminRequired, 'error');
            window.location.replace('/');
            return;
          }
        }
        return;
      }

      if (path === '/admin/events') {
        if (!userProfile) return;
        const userRoles: string[] = Array.isArray(userProfile.roles)
          ? userProfile.roles.map((r: string) => r.toLowerCase())
          : [(userProfile.role || '').toLowerCase()];
        const isAdmin = userRoles.includes('admin') || userRoles.includes('superadmin');
        const isTester = userRoles.includes('tester');
        if (isAdmin || isTester) {
          setIsAdminEventsUrlModalOpen(true);
        } else {
          setIsAdminEventsUrlModalOpen(false);
          showToast(t.app.eventsAccessDenied, 'error');
          window.history.replaceState({}, '', '/');
        }
        return;
      }
    };

    checkEventUrls();
    window.addEventListener('popstate', checkEventUrls);
    return () => window.removeEventListener('popstate', checkEventUrls);
  }, [userProfile, t.app.adminRequired, t.app.eventsAccessDenied]);

  // Auto-join event when authenticated user enters with invite code
  useEffect(() => {
    if (isAuthenticated && urlEventId && urlInviteCode) {
      api.joinEventByCode(urlEventId, urlInviteCode).then((res) => {
        if (res.success) {
          showToast(t.app.tournamentJoined, 'success');
        }
      }).catch((err) => {
        console.warn('[App] Auto-join invite error:', err);
      });
    }
  }, [isAuthenticated, urlEventId, urlInviteCode, t.app.tournamentJoined]);

  // Requests state (clean empty array by default, loaded from API)
  const [myRequests, setMyRequests] = useState<MyRequestItem[]>([]);
  const [incomingVenueRequests, setIncomingVenueRequests] = useState<VenueIncomingRequests[]>([]);
  const [requestsSubTab, setRequestsSubTab] = useState<'my' | 'incoming'>(getRequestsSubTabFromLocation);

  // Handle Tab changes with URL synchronization (updates browser address bar & history)
  const handleTabChange = useCallback((newTab: ActiveTab, subTab?: 'my' | 'incoming') => {
    if (newTab !== 'map' && !isAuthenticated) {
      openAuthModal();
      return;
    }

    setActiveTab(newTab);
    if (newTab === 'requests') {
      const chosenSubTab = subTab || requestsSubTab;
      setRequestsSubTab(chosenSubTab);
    }

    if (typeof window !== 'undefined') {
      let targetPath = '/';
      if (newTab === 'bookings') targetPath = '/bookings';
      else if (newTab === 'requests') targetPath = (subTab || requestsSubTab) === 'incoming' ? '/requests?tab=incoming' : '/requests';
      else if (newTab === 'favorites') targetPath = '/favorites';
      else if (newTab === 'profile') targetPath = '/profile';

      const currentFull = window.location.pathname + window.location.search;
      if (currentFull !== targetPath && (targetPath !== '/' || (window.location.pathname !== '/' && window.location.pathname !== ''))) {
        window.history.pushState({ tab: newTab }, '', targetPath);
      }
    }
  }, [isAuthenticated, openAuthModal, requestsSubTab]);

  // Synchronize on browser Back / Forward buttons & PopState events
  useEffect(() => {
    const handlePopState = () => {
      const tab = getTabFromLocation();
      setActiveTab(tab);
      if (tab === 'requests') {
        setRequestsSubTab(getRequestsSubTabFromLocation());
      }
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  // Direct URL check & Auto-open auth modal on mount for unauthenticated users
  useEffect(() => {
    const token = api.getToken();
    if (!token && typeof window !== 'undefined') {
      const urlParams = new URLSearchParams(window.location.search);
      const isReset = urlParams.has('token') || window.location.pathname.includes('reset-password');
      if (!isReset) {
        setIsAuthModalOpen(true);
      }
    }
  }, []);

  const [isGroundsLoaded, setIsGroundsLoaded] = useState(false);
  const [isDetectingCity, setIsDetectingCity] = useState(false);
  const userManuallySelectedCityRef = useRef(false);
  const hasAttemptedAutoGpsRef = useRef(false);
  const activeCityIdRef = useRef<string | undefined>(undefined);

  // Fetch grounds from API
  const fetchGrounds = useCallback(async (cityId?: string) => {
    const effectiveCityId = cityId !== undefined ? cityId : activeCityIdRef.current;
    try {
      const res = await api.getGrounds(effectiveCityId ? { cityId: effectiveCityId } : undefined);
      if (res.success && Array.isArray(res.data)) {
        const mappedVenues: Venue[] = res.data.map((g: any) => ({
          id: g.id,
          title: g.name || g.title || t.app.groundDefaultTitle,
          sport: (g.type || g.sport_type || 'football').toLowerCase() as any,
          city: (g.city || g.cityRef?.name || CITY_TRANSLATIONS.temirtau.ru) as CityName,
          cityId: g.city_id || g.cityRef?.id || null,
          status: g.status || 'ACTIVE',
          lat: g.latitude ? Number(g.latitude) : 50.060371,
          lng: g.longitude ? Number(g.longitude) : 72.993374,
          address: g.address || '',
          rating: g.rating !== undefined && g.rating !== null ? Number(g.rating) : 0.0,
          images: g.images && g.images.length > 0 ? g.images : (g.type === 'basketball' ? ['https://images.unsplash.com/photo-1546519638-68e109498ffc?w=800&q=80'] : ['https://images.unsplash.com/photo-1574629810360-7efbbe195018?w=800&q=80']),
          description: g.description || t.app.groundDefaultDesc,
          amenities: g.amenities || [...t.app.defaultAmenities],
          workingHours: g.working_hours || '08:00 - 23:00',
          surface: g.surface || t.app.defaultSurface,
          slots: [
            { id: 's1', time: '17:00 – 18:00', isAvailable: true },
            { id: 's2', time: '18:00 – 19:00', isAvailable: true },
            { id: 's3', time: '19:00 – 20:00', isAvailable: true },
          ],
          occupiedSlots: g.occupied_slots || [],
          isSchoolCourt: g.is_school_court !== undefined ? Boolean(g.is_school_court) : true,
          schoolHoursStart: g.school_hours_start || '08:00',
          schoolHoursEnd: g.school_hours_end || '17:00',
          schoolDays: g.school_days || '5-day',
        }));
        if (mappedVenues.length > 0 || effectiveCityId) {
          setVenues(mappedVenues);
        }
      }
    } catch (err) {
      console.warn('[App] fetchGrounds error:', err);
    } finally {
      setIsGroundsLoaded(true);
    }
  }, []);

  // Fetch all active public cities from API + apply saved manual choice or silent GPS auto-detect
  const fetchCities = useCallback(async () => {
    try {
      const res = await api.getCities();
      if (res?.success && Array.isArray(res.data) && res.data.length > 0) {
        const citiesList = res.data;
        setAvailableCities(citiesList);

        const savedCityId =
          typeof window !== 'undefined' ? localStorage.getItem(SELECTED_CITY_STORAGE_KEY) : null;
        const savedCity = savedCityId ? citiesList.find((c) => c.id === savedCityId) : null;

        if (savedCity) {
          hasAttemptedAutoGpsRef.current = true;
          activeCityIdRef.current = savedCity.id;
          setCurrentCity(savedCity.name);
          setMapTargetCenter({
            lat: savedCity.center_lat,
            lng: savedCity.center_lng,
            zoom: savedCity.default_zoom || 13,
            ts: Date.now(),
          });
          await fetchGrounds(savedCity.id);
          return;
        }

        const defaultCity =
          citiesList.find((c) => c.slug === 'temirtau') || citiesList[0];
        activeCityIdRef.current = defaultCity.id;
        setCurrentCity(defaultCity.name);
        await fetchGrounds(defaultCity.id);

        if (
          !hasAttemptedAutoGpsRef.current &&
          !userManuallySelectedCityRef.current &&
          typeof navigator !== 'undefined' &&
          'geolocation' in navigator
        ) {
          hasAttemptedAutoGpsRef.current = true;
          navigator.geolocation.getCurrentPosition(
            (pos) => {
              if (userManuallySelectedCityRef.current) return;
              const coords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
              setUserCoords(coords);
              const nearest = findNearestSupportedCity(coords.lat, coords.lng, citiesList);
              if (nearest && nearest.id !== defaultCity.id) {
                activeCityIdRef.current = nearest.id;
                setCurrentCity(nearest.name);
                setSelectedVenue(null);
                setSearchQuery('');
                setMapTargetCenter({
                  lat: nearest.center_lat,
                  lng: nearest.center_lng,
                  zoom: nearest.default_zoom || 13,
                  ts: Date.now(),
                });
                fetchGrounds(nearest.id);
              }
            },
            () => {
              // Silent fallback to default city (Temirtau)
            },
            { enableHighAccuracy: false, timeout: 6000, maximumAge: 300_000 }
          );
        }
        return;
      }
    } catch (err) {
      console.warn('[App] fetchCities fallback used:', err);
    }
    await fetchGrounds();
  }, [fetchGrounds]);

  // Fetch user's real bookings & lobbies from PostgreSQL DB via API
  const fetchMyBookings = useCallback(async () => {
    try {
      const [res, lobRes] = await Promise.all([
        api.getMyBookings(),
        api.getMyLobbies().catch(() => ({ success: false, data: [] })),
      ]);

      if (lobRes.success && Array.isArray(lobRes.data)) {
        setMyLobbies(lobRes.data);
      }

      if (res.success && res.data) {
        const hosted = res.data.hosted || [];
        const joined = res.data.joined || [];
        const rawList = [...hosted, ...joined];

        const now = new Date();
        const curYear = now.getFullYear();
        const curMonth = String(now.getMonth() + 1).padStart(2, '0');
        const curDay = String(now.getDate()).padStart(2, '0');
        const todayIso = `${curYear}-${curMonth}-${curDay}`;
        const todayDot = `${curDay}.${curMonth}.${curYear}`;

        const mapped: Booking[] = rawList.map((b: any) => {
          const dateStr = b.booking_date || todayDot;
          const sTime = b.start_time || '18:00';
          const eTime = b.end_time || '19:00';

          const [sH, sM] = sTime.split(':').map(Number);
          const [eH, eM] = eTime.split(':').map(Number);

          let bDate = new Date();
          if (/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
            const [y, m, d] = dateStr.split('-').map(Number);
            bDate = new Date(y, m - 1, d);
          } else if (/^\d{2}\.\d{2}\.\d{4}$/.test(dateStr)) {
            const [d, m, y] = dateStr.split('.').map(Number);
            bDate = new Date(y, m - 1, d);
          }

          const startMs = new Date(bDate).setHours(sH || 0, sM || 0, 0, 0);
          const endMs = new Date(bDate).setHours(eH || 0, eM || 0, 0, 0);
          const nowMs = Date.now();

          const isPast = b.status === 'completed' || b.status === 'cancelled' || b.status === 'cancelled_no_show' || nowMs >= endMs;
          const isOngoing = !isPast && (b.is_door_opened || (nowMs >= startMs - 10 * 60 * 1000));

          let status: 'upcoming' | 'active' | 'completed' = 'upcoming';
          if (isPast) {
            status = 'completed';
          } else if (isOngoing) {
            status = 'active';
          } else {
            status = 'upcoming';
          }

          return {
            id: b.id,
            venueId: b.ground_id || b.ground?.id || '',
            venueTitle: b.ground?.name || t.app.venueDefaultTitle,
            sport: (b.ground?.type || 'football').toLowerCase() as any,
            city: (b.ground?.city || CITY_TRANSLATIONS.temirtau.ru) as CityName,
            address: b.ground?.address || '',
            date: dateStr,
            timeSlot: `${sTime} – ${eTime}`,
            qrCode: b.qr_code || `IGRAEM-${b.id?.slice(0, 5)}`,
            pinCode: b.pin_code || '4819',
            status,
            isOpened: Boolean(b.is_door_opened),
            isParticipant: Boolean(b.isParticipant || b.is_participant),
            isHost: b.isHost !== undefined ? b.isHost : !Boolean(b.isParticipant || b.is_participant),
            guests: b.guests || [],
            participantsCount: b.participantsCount || (b.guests ? 1 + b.guests.filter((g: any) => g.status === 'approved').length : 1),
            pickupLobby: b.pickupLobby || null,
            lobbyId: b.pickupLobby?.id || null,
          };
        });

        setBookings(mapped);
      }
    } catch (err) {
      console.warn('[App] fetchMyBookings error:', err);
    }
  }, []);

  // Fetch user's outgoing join requests
  const fetchMyRequests = useCallback(async () => {
    try {
      const res = await api.getMyJoinRequests();
      if (res.success && Array.isArray(res.data)) {
        const mapped: MyRequestItem[] = res.data.map((r: any) => ({
          id: r.id,
          venueId: r.venueId || r.booking?.ground_id || '',
          venueTitle: r.venueTitle || r.booking?.ground?.name || t.app.groundDefaultTitle,
          sport: (r.sport || r.booking?.ground?.type || 'football').toLowerCase() as any,
          address: r.address || r.booking?.ground?.address || '',
          date: r.date || r.booking?.booking_date || '',
          timeSlot: r.timeSlot || `${r.booking?.start_time} – ${r.booking?.end_time}`,
          status: r.status === 'confirmed' || r.status === 'APPROVED' ? 'confirmed' : r.status === 'declined' || r.status === 'REJECTED' ? 'declined' : 'pending',
        }));
        setMyRequests(mapped);
      }
    } catch (err) {
      console.warn('[App] fetchMyRequests error:', err);
    }
  }, []);

  // Fetch host requests
  const fetchHostRequests = useCallback(async () => {
    try {
      const res = await api.getHostRequests();
      if (res.success && Array.isArray(res.data)) {
        const mapped: VenueIncomingRequests[] = res.data.map((item: any) => ({
          id: item.id || item.ground_id,
          venueId: item.venueId || item.ground_id || item.ground?.id || '',
          venueTitle: item.venueTitle || item.ground?.name || item.ground?.title || t.app.groundDefaultTitle,
          sport: (item.sport || item.ground?.type || 'football').toLowerCase() as any,
          address: item.address || item.ground?.address || '',
          date: item.date || item.booking_date || '',
          timeSlot: item.timeSlot || `${item.start_time || '18:00'} – ${item.end_time || '19:00'}`,
          joinedCount: item.joinedCount !== undefined ? item.joinedCount : (item.guests ? 1 + item.guests.filter((g: any) => g.status === 'approved').length : 1),
          requests: (item.requests || item.join_requests || []).map((r: any) => ({
            id: r.id,
            userName: r.userName || r.user_name || r.user?.full_name || t.app.userFallback,
            userPhone: r.userPhone || r.user_phone || '',
            status: (r.status?.toLowerCase() === 'approved' || r.status === 'accepted') ? 'accepted' : (r.status?.toLowerCase() === 'rejected' || r.status === 'declined') ? 'declined' : 'pending',
          })),
        }));
        setIncomingVenueRequests(mapped);
      }
    } catch (err) {
      console.warn('[App] fetchHostRequests error:', err);
    }
  }, []);

  // Check saved token on mount and restore user profile & bookings from DB
  useEffect(() => {
    const token = api.getToken();
    if (token) {
      api.getMe()
        .then((res) => {
          if (res.success && res.data) {
            setUserProfile(res.data);
            setUserPhone(res.data.phone_number || '');
            setIsAuthenticated(true);
          }
        })
        .catch(() => {
          api.setToken(null);
          setIsAuthenticated(false);
        });
    }
  }, []);

  // Auto-open restriction modal once per session if user has active_restriction
  useEffect(() => {
    const ar = userProfile?.active_restriction;
    if (!ar || !userProfile?.id || typeof window === 'undefined') return;
    const key = `ban_modal_dismissed_${ar.blocked_until || 'perm'}`;
    let alreadyDismissed = false;
    try {
      alreadyDismissed = sessionStorage.getItem(key) === '1';
    } catch {}
    if (!alreadyDismissed) {
      openRestrictionModal({
        scope: ar.scope,
        reason: ar.reason,
        blockedUntil: ar.blocked_until,
      });
    }
  }, [
    userProfile?.id,
    userProfile?.active_restriction?.scope,
    userProfile?.active_restriction?.reason,
    userProfile?.active_restriction?.blocked_until,
    openRestrictionModal,
  ]);

  const refreshUserProfile = useCallback(async () => {
    if (!api.getToken()) return;
    try {
      const res = await api.getMe();
      if (res.success && res.data) {
        setUserProfile(res.data);
        setUserPhone(res.data.phone_number || '');
      }
    } catch (err) {
      console.warn('[App] refreshUserProfile error:', err);
    }
  }, []);

  // Unconditionally fetch public cities and city grounds on mount
  useEffect(() => {
    fetchCities();
  }, [fetchCities]);

  // When authenticated, fetch fresh data and start background polling (every 5 seconds)
  useEffect(() => {
    if (isAuthenticated) {
      fetchGrounds();
      fetchMyBookings();
      fetchMyRequests();
      fetchHostRequests();
      fetchUnreadIssueReplies();

      const pollInterval = setInterval(() => {
        fetchMyBookings();
        fetchMyRequests();
        fetchHostRequests();
      }, 5000);

      return () => clearInterval(pollInterval);
    } else {
      setBookings([]);
      setIncomingVenueRequests([]);
      setMyRequests([]);
      setUnreadIssueReplies([]);
      setIsIssueReplyModalOpen(false);
    }
  }, [isAuthenticated, fetchGrounds, fetchMyBookings, fetchMyRequests, fetchHostRequests, fetchUnreadIssueReplies]);

  const totalPendingRequestsCount = useMemo(() => {
    return incomingVenueRequests.reduce((acc, venue) => {
      return acc + (venue.requests || []).filter((r) => r.status === 'pending').length;
    }, 0);
  }, [incomingVenueRequests]);

  const handleAcceptIncomingRequest = async (venueReqId: string, reqId: string) => {
    // 1. Immediately remove request from local state
    setIncomingVenueRequests((prev) =>
      prev
        .map((v) =>
          v.id === venueReqId
            ? {
                ...v,
                joinedCount: (v.joinedCount || 1) + 1,
                requests: v.requests.filter((r) => r.id !== reqId),
                pendingRequestsCount: Math.max(0, (v.pendingRequestsCount || 1) - 1),
              }
            : v
        )
        .filter((v) => v.requests.length > 0)
    );

    try {
      const res = await api.approveJoinRequest(reqId);
      if (res && res.success === false) {
        showToast(localizeApiError(res.message, currentLang, t.app.requestExpired), 'error');
      } else {
        showToast(t.app.requestApproved, 'success');
      }
    } catch (err: any) {
      console.warn('[App] Approve join request API error:', err);
      showToast(localizeApiError(err.message, currentLang, t.app.requestExpired), 'error');
    } finally {
      await fetchHostRequests();
      await fetchMyBookings();
      await fetchGrounds();
    }
  };

  const handleDeclineIncomingRequest = async (venueReqId: string, reqId: string) => {
    setIncomingVenueRequests((prev) =>
      prev
        .map((v) =>
          v.id === venueReqId
            ? {
                ...v,
                requests: v.requests.filter((r) => r.id !== reqId),
                pendingRequestsCount: Math.max(0, (v.pendingRequestsCount || 1) - 1),
              }
            : v
        )
        .filter((v) => v.requests.length > 0)
    );

    try {
      const res = await api.rejectJoinRequest(reqId);
      if (res && res.success === false) {
        showToast(localizeApiError(res.message, currentLang, t.app.requestExpired), 'error');
      } else {
        showToast(t.app.requestDeclined, 'info');
      }
    } catch (err: any) {
      console.warn('[App] Reject join request API error:', err);
      showToast(localizeApiError(err.message, currentLang, t.app.requestExpired), 'error');
    } finally {
      await fetchHostRequests();
    }
  };

  // Views overlay states
  const [currentBookingSuccess, setCurrentBookingSuccess] = useState<Booking | null>(null);
  const [openedVenueBooking, setOpenedVenueBooking] = useState<Booking | null>(null);

  // Helper to determine if a booking is actively ongoing right now
  const isBookingOngoingNow = useCallback((b: Booking): boolean => {
    if (b.status === 'completed') {
      return false;
    }

    const times = b.timeSlot ? b.timeSlot.split('–').map((t) => t.trim()) : [];
    const startTimeStr = times[0] || '18:00';
    const endTimeStr = times[1] || '19:00';

    const [startHour, startMin] = startTimeStr.split(':').map(Number);
    const [endHour, endMin] = endTimeStr.split(':').map(Number);

    let bookingDateObj = new Date();
    if (b.date && /^\d{4}-\d{2}-\d{2}$/.test(b.date)) {
      const [y, m, d] = b.date.split('-').map(Number);
      bookingDateObj = new Date(y, m - 1, d);
    } else if (b.date && /^\d{2}\.\d{2}\.\d{4}$/.test(b.date)) {
      const [d, m, y] = b.date.split('.').map(Number);
      bookingDateObj = new Date(y, m - 1, d);
    }

    const startMs = new Date(bookingDateObj).setHours(startHour || 0, startMin || 0, 0, 0);
    const endMs = new Date(bookingDateObj).setHours(endHour || 0, endMin || 0, 0, 0);
    const nowMs = Date.now();

    // Active if door is opened OR if current time is within active booking window and end time has NOT passed
    return (b.isOpened || (nowMs >= startMs - 10 * 60 * 1000)) && nowMs < endMs;
  }, []);

  // Active ongoing booking strictly right now (shows on map only if actually ongoing)
  const activeBooking = useMemo(() => {
    if (openedVenueBooking && isBookingOngoingNow(openedVenueBooking)) {
      return openedVenueBooking;
    }
    const standardActive = bookings.find((b) => isBookingOngoingNow(b));
    if (standardActive) return standardActive;

    // Check my ongoing lobby
    const nowMs = Date.now();
    const ongoingLobby = myLobbies.find((l) => {
      if (l.status === 'COMPLETED' || l.status === 'CANCELLED') return false;
      const startMs = new Date(l.startTime).getTime();
      const endMs = new Date(l.endTime).getTime();
      return nowMs >= startMs - 10 * 60 * 1000 && nowMs < endMs;
    });

    if (ongoingLobby) {
      const sD = new Date(ongoingLobby.startTime);
      const eD = new Date(ongoingLobby.endTime);
      const sH = String(sD.getHours()).padStart(2, '0');
      const sM = String(sD.getMinutes()).padStart(2, '0');
      const eH = String(eD.getHours()).padStart(2, '0');
      const eM = String(eD.getMinutes()).padStart(2, '0');
      return {
        id: `lobby-${ongoingLobby.id}`,
        venueId: ongoingLobby.groundId || '',
        venueTitle: ongoingLobby.title,
        sport: (ongoingLobby.sportType || 'football').toLowerCase() as any,
        city: currentCity,
        address: ongoingLobby.ground?.address || (!isGenericAddress(ongoingLobby.customAddress) ? ongoingLobby.customAddress : t.app.customLocationOnMap),
        date: ongoingLobby.startTime.slice(0, 10),
        timeSlot: `${sH}:${sM} – ${eH}:${eM}`,
        qrCode: '',
        pinCode: '',
        status: 'active' as const,
        isOpened: false,
        canOpenNow: true,
        lobbyId: ongoingLobby.id,
      } as Booking;
    }

    return null;
  }, [bookings, openedVenueBooking, isBookingOngoingNow, myLobbies, currentCity]);

  // Upcoming / Waiting booking for today (now < startTime - 10 min)
  const upcomingBooking = useMemo(() => {
    if (activeBooking) return null; // Prioritize active ongoing booking on map
    const nowMs = Date.now();
    const standardUpcoming = bookings.find((b) => {
      if (b.status === 'completed') return false;
      const times = b.timeSlot ? b.timeSlot.split('–').map((t) => t.trim()) : [];
      const [startHour, startMin] = (times[0] || '18:00').split(':').map(Number);
      const [endHour, endMin] = (times[1] || '19:00').split(':').map(Number);

      let bDate = new Date();
      if (b.date && /^\d{4}-\d{2}-\d{2}$/.test(b.date)) {
        const [y, m, d] = b.date.split('-').map(Number);
        bDate = new Date(y, m - 1, d);
      } else if (b.date && /^\d{2}\.\d{2}\.\d{4}$/.test(b.date)) {
        const [d, m, y] = b.date.split('.').map(Number);
        bDate = new Date(y, m - 1, d);
      }
      const startMs = new Date(bDate).setHours(startHour || 0, startMin || 0, 0, 0);
      const endMs = new Date(bDate).setHours(endHour || 0, endMin || 0, 0, 0);

      return nowMs < startMs - 10 * 60 * 1000 && nowMs < endMs;
    });

    if (standardUpcoming) return standardUpcoming;

    // Check my upcoming lobby for today
    const upcomingLobby = myLobbies.find((l) => {
      if (l.status === 'COMPLETED' || l.status === 'CANCELLED') return false;
      const startMs = new Date(l.startTime).getTime();
      const endMs = new Date(l.endTime).getTime();
      const isToday = new Date(l.startTime).toDateString() === new Date().toDateString();
      return isToday && nowMs < startMs - 10 * 60 * 1000 && nowMs < endMs;
    });

    if (upcomingLobby) {
      const sD = new Date(upcomingLobby.startTime);
      const eD = new Date(upcomingLobby.endTime);
      const sH = String(sD.getHours()).padStart(2, '0');
      const sM = String(sD.getMinutes()).padStart(2, '0');
      const eH = String(eD.getHours()).padStart(2, '0');
      const eM = String(eD.getMinutes()).padStart(2, '0');
      return {
        id: `lobby-${upcomingLobby.id}`,
        venueId: upcomingLobby.groundId || '',
        venueTitle: upcomingLobby.title,
        sport: (upcomingLobby.sportType || 'football').toLowerCase() as any,
        city: currentCity,
        address: upcomingLobby.ground?.address || (!isGenericAddress(upcomingLobby.customAddress) ? upcomingLobby.customAddress : t.app.customLocationOnMap),
        date: upcomingLobby.startTime.slice(0, 10),
        timeSlot: `${sH}:${sM} – ${eH}:${eM}`,
        qrCode: '',
        pinCode: '',
        status: 'upcoming' as const,
        isOpened: false,
        lobbyId: upcomingLobby.id,
      } as Booking;
    }

    return null;
  }, [bookings, activeBooking, myLobbies, currentCity]);

  // Count active/upcoming bookings & lobbies for bottom nav badge
  const activeBookingsCount = useMemo(() => {
    const activeB = bookings.filter((b) => b.status !== 'completed' && !b.pickupLobby && !b.lobbyId).length;
    const activeL = myLobbies.filter((l) => l.status !== 'COMPLETED' && l.status !== 'CANCELLED' && new Date(l.endTime).getTime() > Date.now()).length;
    return activeB + activeL;
  }, [bookings, myLobbies]);

  // Unlock Loading Process state
  const [unlockingBooking, setUnlockingBooking] = useState<Booking | null>(null);

  // Venue Closed Thanks Modal state
  const [isVenueClosedModalOpen, setIsVenueClosedModalOpen] = useState(false);
  const [closedVenueSport, setClosedVenueSport] = useState<SportType>('football');

  // 5-Minute Exit Grace Period after booking completion
  const [exitGraceBooking, setExitGraceBooking] = useState<Booking | null>(null);
  const [exitGraceSeconds, setExitGraceSeconds] = useState<number>(0);
  const [isExitUnlocking, setIsExitUnlocking] = useState(false);
  const [exitUnlockedTimer, setExitUnlockedTimer] = useState<number | null>(null);

  // Exit grace timer countdown
  useEffect(() => {
    if (exitGraceSeconds <= 0) {
      if (exitGraceBooking) {
        setExitGraceBooking(null);
      }
      return;
    }
    const interval = setInterval(() => {
      setExitGraceSeconds((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(interval);
  }, [exitGraceSeconds, exitGraceBooking]);

  // Exit unlocked toast/timer countdown
  useEffect(() => {
    if (exitUnlockedTimer === null) return;
    if (exitUnlockedTimer <= 0) {
      setExitUnlockedTimer(null);
      return;
    }
    const timer = setTimeout(() => {
      setExitUnlockedTimer((prev) => (prev !== null ? prev - 1 : null));
    }, 1000);
    return () => clearTimeout(timer);
  }, [exitUnlockedTimer]);

  const activeCityRecord = useMemo(() => {
    return availableCities.find((c) => c.name === currentCity) || null;
  }, [availableCities, currentCity]);

  const fetchCommunitySpots = useCallback(async () => {
    try {
      const res = await api.getCommunitySpots({
        city_id:
          activeCityRecord?.id && !activeCityRecord.id.startsWith('fallback-')
            ? activeCityRecord.id
            : undefined,
        sport: playSport !== 'all' ? playSport : undefined,
      });
      if (res.success && Array.isArray(res.data)) {
        setCommunitySpots(res.data);
      } else {
        setCommunitySpots([]);
      }
    } catch (err) {
      console.warn('[App] Error fetching community spots:', err);
    }
  }, [activeCityRecord?.id, playSport]);

  useEffect(() => {
    if (activeTab === 'requests') {
      fetchCommunitySpots();
    }
  }, [activeTab, fetchCommunitySpots]);

  const activeCityConfig = useMemo(() => {
    if (activeCityRecord) {
      return {
        lat: activeCityRecord.center_lat,
        lng: activeCityRecord.center_lng,
        zoom: activeCityRecord.default_zoom || 13,
      };
    }
    return getCityConfig(currentCity);
  }, [activeCityRecord, currentCity]);

  const handleSelectCity = useCallback(
    (cityName: CityName, persistManual = true) => {
      setCurrentCity(cityName);
      setSelectedVenue(null);
      setSearchQuery('');
      const cityObj = availableCities.find((c) => c.name === cityName);
      if (cityObj) {
        const realCityId = cityObj.id.startsWith('fallback-') ? undefined : cityObj.id;
        activeCityIdRef.current = realCityId;
        if (persistManual && realCityId && typeof window !== 'undefined') {
          userManuallySelectedCityRef.current = true;
          localStorage.setItem(SELECTED_CITY_STORAGE_KEY, realCityId);
        }
        fetchGrounds(realCityId);
        setMapTargetCenter({
          lat: cityObj.center_lat,
          lng: cityObj.center_lng,
          zoom: cityObj.default_zoom || 13,
          ts: Date.now(),
        });
      } else {
        activeCityIdRef.current = undefined;
        fetchGrounds();
      }
    },
    [availableCities, fetchGrounds]
  );

  const handleDetectCityByGps = useCallback(async () => {
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      showToast(t.gpsUnavailable, 'info');
      return;
    }
    setIsDetectingCity(true);
    try {
      const pos = await new Promise<GeolocationPosition>((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(resolve, reject, {
          enableHighAccuracy: true,
          timeout: 8000,
          maximumAge: 60_000,
        });
      });
      const coords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
      setUserCoords(coords);

      let citiesList = availableCities;
      if (!citiesList.some((c) => !c.id.startsWith('fallback-'))) {
        try {
          const res = await api.getCities();
          if (res?.success && Array.isArray(res.data) && res.data.length > 0) {
            citiesList = res.data;
            setAvailableCities(citiesList);
          }
        } catch {
          // Keep current availableCities
        }
      }

      const nearest = findNearestSupportedCity(coords.lat, coords.lng, citiesList);
      if (!nearest) {
        showToast(t.gpsTooFarError, 'info');
        return;
      }

      handleSelectCity(nearest.name, true);
      showToast(
        formatTemplate(t.gpsCityDetected, {
          city: localizeCityName(nearest, currentLang),
        }),
        'success'
      );
    } catch (err: any) {
      if (err && err.code === 1) {
        showToast(t.gpsPermissionDenied, 'error');
      } else {
        showToast(t.gpsUnavailable, 'error');
      }
    } finally {
      setIsDetectingCity(false);
    }
  }, [availableCities, currentLang, handleSelectCity, t]);

  const cityVenues = useMemo(() => {
    return venues.filter((venue) => {
      if (activeCityRecord && !activeCityRecord.id.startsWith('fallback-') && venue.cityId) {
        return venue.cityId === activeCityRecord.id;
      }
      return venue.city === currentCity;
    });
  }, [venues, currentCity, activeCityRecord]);

  const applyGroundsFilter = useCallback(
    (list: Venue[], sport: SportType, query: string, dateStr: string, slots: string[]): Venue[] => {
      const hasQuery = query.trim().length > 0;
      const toMinutes = (timeStr: string) => {
        const [h, m] = (timeStr || '00:00').split(':').map(Number);
        return (h || 0) * 60 + (m || 0);
      };

      return list.filter((venue) => {
        if (sport !== 'all' && venue.sport !== sport) return false;
        if (hasQuery && !matchesGroundQuery(venue, query)) {
          return false;
        }

        if (slots.length > 0) {
          const isSchoolCourt = venue.isSchoolCourt !== false;
          const schoolStartMin = toMinutes(venue.schoolHoursStart || '08:00');
          const schoolEndMin = toMinutes(venue.schoolHoursEnd || '17:00');
          const sDays = (venue.schoolDays || '5-day').toUpperCase();

          const [dY, dM, dD] = dateStr.split('-').map(Number);
          const dayOfWeek = new Date(dY, dM - 1, dD).getDay();

          let isSchoolDay = false;
          if (isSchoolCourt) {
            if (SCHOOL_DAY_VACATION_CODES.has(sDays)) {
              isSchoolDay = false;
            } else if (sDays === '7-DAY' || sDays === 'ALL' || sDays === 'EVERYDAY') {
              isSchoolDay = true;
            } else if (SCHOOL_DAY_SIX_DAY_CODES.has(sDays)) {
              isSchoolDay = dayOfWeek >= 1 && dayOfWeek <= 6;
            } else {
              isSchoolDay = dayOfWeek >= 1 && dayOfWeek <= 5;
            }
          }

          const occupied = venue.occupiedSlots || [];

          const hasAnyFreeSlot = slots.some((slotStr) => {
            const parts = slotStr.split(/[-–—]/).map((p) => p.trim());
            const sMin = toMinutes(parts[0]);
            const eMin = toMinutes(parts[1]);

            if (isSchoolCourt && isSchoolDay && sMin < schoolEndMin && eMin > schoolStartMin) {
              return false;
            }

            const hasBookingConflict = occupied.some((b: any) => {
              if (b.booking_date && b.booking_date !== dateStr) return false;
              const bStart = toMinutes(b.start_time);
              const bEnd = toMinutes(b.end_time);
              return sMin < bEnd && eMin > bStart;
            });

            return !hasBookingConflict;
          });

          if (!hasAnyFreeSlot) return false;
        }

        return true;
      });
    },
    []
  );

  // Filtered Venues List for Map & List views
  const filteredVenues = useMemo(() => {
    return applyGroundsFilter(cityVenues, selectedSport, searchQuery, selectedDateStr, selectedTimeSlots);
  }, [applyGroundsFilter, cityVenues, selectedSport, searchQuery, selectedDateStr, selectedTimeSlots]);

  const hasActiveFilters = useMemo(() => {
    return (
      selectedSport !== 'all' ||
      !isTodayLabel(selectedDate) ||
      selectedTimeSlots.length > 0 ||
      searchQuery.trim().length > 0
    );
  }, [selectedSport, selectedDate, selectedTimeSlots, searchQuery]);

  // Deselect venue if filtered out of view
  useEffect(() => {
    if (selectedVenue && !filteredVenues.some((v) => v.id === selectedVenue.id)) {
      setSelectedVenue(null);
    }
  }, [filteredVenues, selectedVenue]);

  const favoriteVenues = useMemo(() => {
    return venues.filter((v) => favoriteIds.includes(v.id));
  }, [venues, favoriteIds]);

  const handleAuthSuccess = async (user: UserProfile) => {
    setUserProfile(user);
    setUserPhone(user.phone_number || '');
    setIsAuthenticated(true);
    setIsAuthModalOpen(false);
    requestNotificationPermission();

    // If there was a pending booking, resume and execute it
    if (pendingBooking) {
      const pending = pendingBooking;
      setPendingBooking(null);
      await handleCreateBooking(pending.venue, pending.dateStr, pending.slot);
    }

    // If there was a pending invite link, join the lobby automatically
    const pendingInvite = typeof window !== 'undefined' ? localStorage.getItem('pendingInviteCode') : null;
    if (pendingInvite) {
      localStorage.removeItem('pendingInviteCode');
      try {
        const res = await api.joinLobbyByInvite(pendingInvite);
        if (res.success && res.data) {
          const joinedLobby = res.data;
          showToast(t.app.teamJoined, 'success');
          if (joinedLobby.ground?.latitude && joinedLobby.ground?.longitude) {
            setUserCoords({ lat: joinedLobby.ground.latitude, lng: joinedLobby.ground.longitude });
          } else if (joinedLobby.customLat && joinedLobby.customLng) {
            setUserCoords({ lat: joinedLobby.customLat, lng: joinedLobby.customLng });
          }
          setSelectedLobbyId(joinedLobby.id);
          setIsLobbyDetailModalOpen(true);
          await fetchLobbies();
          await fetchMyBookings();
        }
      } catch (err: any) {
        showToast(localizeApiError(err.message, currentLang, t.app.teamInviteError), 'error');
      }
    }

    // If there was a pending tournament team invite link
    const pendingTeamInvite = typeof window !== 'undefined' ? localStorage.getItem('pendingTeamInvite') : null;
    if (pendingTeamInvite) {
      localStorage.removeItem('pendingTeamInvite');
      setTeamJoinInviteCode(pendingTeamInvite);
      setIsTeamJoinModalOpen(true);
    }

    fetchUnreadIssueReplies();
  };

  const handleLogout = () => {
    api.setToken(null);
    setUserProfile(null);
    setUserPhone('');
    setIsAuthenticated(false);
    setBookings([]);
    setIncomingVenueRequests([]);
    setMyRequests([]);
    setUnreadIssueReplies([]);
    setIsIssueReplyModalOpen(false);
    setRestrictionModalData({ isOpen: false });
    setOpenedVenueBooking(null);
    setCurrentBookingSuccess(null);
    setActiveTab('map');
    if (typeof window !== 'undefined') {
      window.history.replaceState({}, document.title, '/');
    }
  };

  const handleToggleFavorite = (venueId: string) => {
    if (!isAuthenticated) {
      openAuthModal();
      return;
    }
    setFavoriteIds((prev) =>
      prev.includes(venueId) ? prev.filter((id) => id !== venueId) : [...prev, venueId]
    );
  };

  // Create booking connected directly to PostgreSQL DB
  const handleCreateBooking = async (
    venue: Venue,
    dateStr: string,
    slot: TimeSlot
  ) => {
    if (!isAuthenticated && !api.getToken()) {
      openAuthModal({ venue, dateStr, slot });
      return;
    }

    const times = slot.time.split('–').map((t) => t.trim());
    const startTime = times[0] || '18:00';
    const endTime = times[1] || '19:00';

    try {
      const res = await api.createBooking({
        ground_id: venue.id,
        booking_date: dateStr,
        start_time: startTime,
        end_time: endTime,
      });

      if (res && res.success && res.data) {
        await fetchMyBookings();
        await fetchGrounds();

        const createdBooking = res.data;
        const newBookingObj: Booking = {
          id: createdBooking.id || `B-${Math.floor(1000 + Math.random() * 9000)}`,
          venueId: venue.id,
          venueTitle: venue.title,
          sport: venue.sport,
          city: venue.city,
          address: venue.address,
          date: createdBooking.booking_date || dateStr,
          timeSlot: slot.time,
          qrCode: createdBooking.qr_code || `IGRAEM-${createdBooking.id?.slice(0, 5)}`,
          pinCode: createdBooking.pin_code || '4819',
          status: 'upcoming',
          isOpened: false,
          canOpenNow: true,
          isParticipant: false,
          isHost: true,
          guests: [],
          participantsCount: 1,
        };

        setSelectedVenue(null);
        setCurrentBookingSuccess(newBookingObj);
        return;
      } else {
        alert(localizeApiError(res?.message, currentLang, t.app.bookingCreateFailed));
      }
    } catch (err: any) {
      if (
        err.error === 'BOOKING_BLOCKED' ||
        err.data?.error === 'BOOKING_BLOCKED' ||
        err.status === 403
      ) {
        openRestrictionModal({
          scope: err.scope || err.data?.scope || 'BOOKING',
          reason: err.reason || err.data?.reason || err.message,
          blockedUntil: err.blocked_until || err.data?.blocked_until,
        });
      } else if (err?.isTransient) {
        showToast(localizeApiError(err, currentLang, t.app.bookingLimitError), 'error');
      } else {
        alert(localizeApiError(err, currentLang, t.app.bookingLimitError));
      }
    }
  };

  const getCurrentCoordsOptional = (): Promise<{ latitude?: number; longitude?: number } | undefined> => {
    const fallback = userCoords ? { latitude: userCoords.lat, longitude: userCoords.lng } : undefined;
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      return Promise.resolve(fallback);
    }
    return new Promise((resolve) => {
      navigator.geolocation.getCurrentPosition(
        (pos) => resolve({ latitude: pos.coords.latitude, longitude: pos.coords.longitude }),
        () => resolve(fallback),
        { enableHighAccuracy: true, timeout: 4000, maximumAge: 10000 }
      );
    });
  };

  // Cancel booking with real backend request
  const handleCancelBooking = async (bookingId: string) => {
    try {
      const coords = userCoords ? { latitude: userCoords.lat, longitude: userCoords.lng } : undefined;
      await api.cancelBooking(bookingId, coords);
      setBookings((prev) => prev.filter((b) => b.id !== bookingId));
      if (currentBookingSuccess?.id === bookingId) {
        setCurrentBookingSuccess(null);
      }
      if (openedVenueBooking?.id === bookingId) {
        setOpenedVenueBooking(null);
      }
      showToast(t.app.bookingCancelled, 'success');
      await fetchMyBookings();
      await fetchGrounds();
      await fetchLobbies();
    } catch (err: any) {
      console.error('[App] cancelBooking error:', err);
      showToast(localizeApiError(err.message, currentLang, t.app.bookingCancelFailed), 'error');
    }
  };

  // Leave/opt-out from joint booking (Participant) with real backend request
  const handleLeaveBooking = async (bookingId: string) => {
    try {
      await api.leaveBooking(bookingId);
      setBookings((prev) => prev.filter((b) => b.id !== bookingId));
      if (currentBookingSuccess?.id === bookingId) {
        setCurrentBookingSuccess(null);
      }
      if (openedVenueBooking?.id === bookingId) {
        setOpenedVenueBooking(null);
      }
      showToast(t.app.leftGame, 'info');
      await fetchMyBookings();
      await fetchMyRequests();
      await fetchGrounds();
    } catch (err: any) {
      console.error('[App] leaveBooking error:', err);
      showToast(localizeApiError(err.message, currentLang, t.app.leaveGameFailed), 'error');
    }
  };

  // Finish/Complete active booking (Host) or Leave session (Participant) with real backend request
  const handleFinishBooking = async (bookingId: string) => {
    const foundBooking = bookings.find((b) => b.id === bookingId) || openedVenueBooking;
    const isParticipant = Boolean(foundBooking?.isParticipant);

    let completeRes: any = null;
    try {
      if (isParticipant) {
        completeRes = await api.leaveBooking(bookingId);
      } else {
        const coords = await getCurrentCoordsOptional();
        completeRes = await api.completeBooking(bookingId, coords);
      }
    } catch (err: any) {
      console.warn('[App] finish/leave booking backend error:', err);
      showToast(localizeApiError(err?.message, currentLang, t.app.completeBookingError), 'error');
      return;
    }

    if (!completeRes || completeRes.success === false) {
      showToast(localizeApiError(completeRes?.message, currentLang, t.app.completeBookingFailed), 'error');
      return;
    }

    if (foundBooking) {
      setClosedVenueSport(foundBooking.sport);
      setExitGraceBooking(foundBooking);
      setExitGraceSeconds(300); // 5-minute exit grace window
    }

    if (completeRes?.doorUnlocked) {
      showToast(t.app.bookingCompletedUnlocked, 'success');
      (navigator as any).vibrate?.(100);
    }

    if (isParticipant) {
      setBookings((prev) => prev.filter((b) => b.id !== bookingId));
      setOpenedVenueBooking(null);
      setCurrentBookingSuccess(null);
      setActiveTab('map');
      if (!completeRes?.doorUnlocked) {
        showToast(t.app.leftSharedGame, 'info');
      }
    } else {
      // Organizer finished: mark booking as completed, open venue closed modal
      setBookings((prev) =>
        prev.map((b) => (b.id === bookingId ? { ...b, status: 'completed', isOpened: false } : b))
      );
      setOpenedVenueBooking(null);
      setCurrentBookingSuccess(null);
      setActiveTab('map');
      setIsVenueClosedModalOpen(true);
    }

    // Refresh data from DB
    await fetchMyBookings();
    await fetchGrounds();
  };

  // 5-Minute Exit Door Unlock Handler
  const handleUnlockExitDoor = async () => {
    if (!exitGraceBooking) return;
    setIsExitUnlocking(true);
    try {
      const hasGeo = typeof navigator !== 'undefined' && Boolean(navigator.geolocation);
      if (hasGeo) {
        navigator.geolocation.getCurrentPosition(
          async (pos) => {
            try {
              const res = await api.unlockDoor({
                bookingId: exitGraceBooking.id,
                latitude: pos.coords.latitude,
                longitude: pos.coords.longitude,
              });
              if (res && res.success) {
                setExitUnlockedTimer(5);
                (navigator as any).vibrate?.(100);
                showToast(t.app.doorOpened5s, 'success');
              } else {
                showToast(localizeApiError(res?.message, currentLang, t.app.unlockFailed), 'error');
              }
            } catch (err: any) {
              showToast(localizeApiError(err.message, currentLang, t.app.unlockError), 'error');
            } finally {
              setIsExitUnlocking(false);
            }
          },
          async () => {
            try {
              const res = await api.unlockDoor({ bookingId: exitGraceBooking.id });
              if (res && res.success) {
                setExitUnlockedTimer(5);
                (navigator as any).vibrate?.(100);
                showToast(t.app.doorOpened5s, 'success');
              } else {
                showToast(localizeApiError(res?.message, currentLang, t.app.unlockFailed), 'error');
              }
            } catch (err: any) {
              showToast(localizeApiError(err.message, currentLang, t.app.unlockError), 'error');
            } finally {
              setIsExitUnlocking(false);
            }
          },
          { enableHighAccuracy: true, timeout: 5000, maximumAge: 0 }
        );
      } else {
        const res = await api.unlockDoor({ bookingId: exitGraceBooking.id });
        if (res && res.success) {
          setExitUnlockedTimer(5);
          (navigator as any).vibrate?.(100);
          showToast(t.app.doorOpened5s, 'success');
        } else {
          showToast(localizeApiError(res?.message, currentLang, t.app.unlockFailed), 'error');
        }
        setIsExitUnlocking(false);
      }
    } catch (err: any) {
      showToast(localizeApiError(err.message, currentLang, t.app.unlockError), 'error');
      setIsExitUnlocking(false);
    }
  };

  // Handle booking extension / update
  const handleBookingUpdated = async (updatedBooking: Booking) => {
    setBookings((prev) => prev.map((b) => (b.id === updatedBooking.id ? updatedBooking : b)));
    setOpenedVenueBooking(updatedBooking);
    showToast(t.app.bookingExtended1h, 'success');
    await fetchMyBookings();
    await fetchGrounds();
  };

  const handleOpenVenue = (booking: Booking) => {
    if (booking.lobbyId) {
      setSelectedLobbyId(booking.lobbyId);
      setIsLobbyDetailModalOpen(true);
      return;
    }

    const isOngoing = isBookingOngoingNow(booking);
    if (isOngoing || booking.isOpened) {
      setCurrentBookingSuccess(null);
      setOpenedVenueBooking(booking);
      if (booking.isOpened) {
        showToast(t.app.lockUnlockedWelcome, 'success');
      }
    } else {
      // In WAITING state (now < startTime - 10 min) -> open Waiting Screen with countdown timer
      setCurrentBookingSuccess(booking);
    }
  };

  const handleUnlockComplete = () => {
    if (unlockingBooking) {
      const openedBooking: Booking = { ...unlockingBooking, isOpened: true };
      setBookings((prev) =>
        prev.map((b) => (b.id === openedBooking.id ? openedBooking : b))
      );
      setUnlockingBooking(null);
      setOpenedVenueBooking(openedBooking);
    }
  };

  const handleSelectVenueForBooking = (venueId: string) => {
    const found = venues.find((v) => v.id === venueId);
    if (found) {
      setSelectedVenue(found);
      setActiveTab('map');
    }
  };

  const handleConnectionRetry = useCallback(async () => {
    const tasks: Promise<unknown>[] = [fetchCities(), fetchGrounds()];
    if (isAuthenticated || api.getToken()) {
      tasks.push(refreshUserProfile(), fetchLobbies(), fetchMyBookings(), fetchCommunitySpots());
    }
    await Promise.allSettled(tasks);
  }, [
    fetchCities,
    fetchGrounds,
    isAuthenticated,
    refreshUserProfile,
    fetchLobbies,
    fetchMyBookings,
    fetchCommunitySpots,
  ]);

  // Reset Password Screen (if ?token=... or /reset-password in URL)
  const [resetToken, setResetToken] = useState<string | null>(() => {
    if (typeof window !== 'undefined') {
      const urlParams = new URLSearchParams(window.location.search);
      const token = urlParams.get('token');
      const isResetPath = window.location.pathname.includes('reset-password');
      if (token !== null) return token;
      if (isResetPath) return '';
    }
    return null;
  });

  if (resetToken !== null) {
    return (
      <div className="app-container">
        <ResetPasswordScreen
          initialToken={resetToken}
          onBackToLogin={() => {
            setResetToken(null);
            window.history.replaceState({}, document.title, '/');
          }}
        />
      </div>
    );
  }

  // Full-Screen Auth Gateway: Mandatory authentication without guest mode
  if (!isAuthenticated) {
    return (
      <div className="h-full w-full overflow-hidden">
        <ConnectionStatusBanner currentLang={currentLang} onRetry={handleConnectionRetry} />
        <AuthScreen
          onSuccess={handleAuthSuccess}
          currentLang={currentLang}
          onLanguageChange={handleLanguageChange}
        />
      </div>
    );
  }

  // Screen 6: Venue Opened Screen
  if (openedVenueBooking) {
    return (
      <div className="app-container">
        <VenueOpenedScreen
          booking={openedVenueBooking}
          userBookings={bookings}
          onBookingUpdated={handleBookingUpdated}
          onRestricted={(info) => openRestrictionModal(info)}
          onBackToMap={() => {
            setOpenedVenueBooking(null);
            setActiveTab('map');
          }}
          onFinishBooking={handleFinishBooking}
        />
        <BottomNav
          activeTab={activeTab}
          onTabChange={(tab) => {
            setOpenedVenueBooking(null);
            setActiveTab(tab);
          }}
          isTournamentsOpen={isTournamentsModalOpen}
          onOpenTournaments={() => {
            setOpenedVenueBooking(null);
            setIsTournamentsModalOpen(true);
          }}
          bookingsCount={activeBookingsCount}
          requestsCount={totalPendingRequestsCount}
          favoritesCount={favoriteVenues.length}
          currentLang={currentLang}
        />
      </div>
    );
  }

  return (
    <div className="app-container">
      {!(isPickingMapPoint && pickingTarget === 'LOBBY') && (
        <Header
          currentCity={currentCity}
          cities={availableCities}
          onSelectCity={(cityName) => handleSelectCity(cityName, true)}
          onDetectCityByGps={handleDetectCityByGps}
          isDetectingCity={isDetectingCity}
          currentLang={currentLang}
          onOpenLobby={(id) => {
            setSelectedLobbyId(id);
            setIsLobbyDetailModalOpen(true);
          }}
          onOpenTournaments={() => setIsTournamentsModalOpen(true)}
        />
      )}

      <main className="flex-1 relative flex flex-col min-h-0 overflow-hidden w-full">
        {isPickingMapPoint && pickingTarget === 'LOBBY' ? (
          <PlacePickerOverlay
            currentCity={currentCity}
            venues={venues}
            initialVenue={createLobbyVenue}
            initialCustomPoint={customPickedPoint}
            userCoords={userCoords}
            currentLang={currentLang}
            onBack={() => setIsPickingMapPoint(false)}
            onConfirmVenue={(venue) => {
              setCreateLobbyVenue(venue);
              setCreateLobbyCommunitySpot(null);
              setCustomPickedPoint(null);
              setIsPickingMapPoint(false);
            }}
            onConfirmCustomPoint={(coords) => {
              setCreateLobbyVenue(null);
              setCreateLobbyCommunitySpot(null);
              setCustomPickedPoint(coords);
              setIsPickingMapPoint(false);
            }}
          />
        ) : (
          <>
            {activeTab === 'map' && (
          <div key="tab-map" className="relative w-full h-full flex-1 flex flex-col overflow-hidden min-h-0 animate-tab-view">
            {groundsViewMode === 'map' ? (
              <>
                <MapView
                  currentCity={currentCity}
                  activeCityConfig={activeCityConfig}
                  venues={filteredVenues}
                  selectedVenue={selectedVenue}
                  onSelectVenue={setSelectedVenue}
                  activeBooking={activeBooking}
                  upcomingBooking={upcomingBooking}
                  onOpenVenue={handleOpenVenue}
                  userCoords={userCoords}
                  onUpdateUserCoords={setUserCoords}
                  tournamentVenueIds={tournamentVenueIds}
                  lobbies={lobbies}
                  tournaments={tournaments}
                  onSelectTournament={(tourn) => {
                    setSelectedTournamentUrlId(tourn.id);
                    setIsTournamentsModalOpen(true);
                  }}
                  selectedSport={selectedSport}
                  targetCenter={mapTargetCenter}
                  onSelectLobby={(l) => {
                    setSelectedLobbyId(l.id);
                    setIsLobbyDetailModalOpen(true);
                  }}
                  isPickingMapPoint={isPickingMapPoint}
                  onMapPointPicked={(coords) => {
                    if (pickingTarget === 'TOURNAMENT') {
                      setTournamentPickedPoint(coords);
                      setIsPickingMapPoint(false);
                      setIsTournamentsModalOpen(true);
                    } else {
                      setCustomPickedPoint(coords);
                      setIsPickingMapPoint(false);
                    }
                  }}
                  onCancelPickMapPoint={() => {
                    setIsPickingMapPoint(false);
                    if (pickingTarget === 'TOURNAMENT') {
                      setIsTournamentsModalOpen(true);
                    }
                  }}
                />

                {/* Top Floating Segmented Sport Filter Bar */}
                {!isPickingMapPoint && (
                  <div className="absolute top-3 left-3 right-3 z-20 pointer-events-none">
                    <FilterBar
                      selectedSport={selectedSport}
                      onSelectSport={setSelectedSport}
                      currentLang={currentLang}
                    />
                  </div>
                )}

                {/* Centered Floating List Button matching Figma #4103:3829 */}
                {!isPickingMapPoint && (
                  <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-20 pointer-events-none">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setGroundsViewMode('list')}
                      className="pointer-events-auto h-9 w-[96px] px-2.5 rounded-[10px] bg-background hover:bg-secondary border-border shadow-sm text-sm font-medium text-foreground gap-1"
                    >
                      <List className="w-4 h-4 shrink-0" />
                      <span>{t.listView}</span>
                    </Button>
                  </div>
                )}
              </>
            ) : (
              <GroundsListView
                venues={filteredVenues}
                userCoords={userCoords}
                selectedDateStr={selectedDateStr}
                favoriteIds={favoriteIds}
                cityGroundsCount={cityVenues.length}
                onGoToPlay={() => handleTabChange('requests')}
                onSelectVenue={setSelectedVenue}
                onSwitchToMap={() => setGroundsViewMode('map')}
                currentLang={currentLang}
              />
            )}
          </div>
        )}

        {activeTab === 'bookings' && (
          <div key="tab-bookings" className="flex-1 flex flex-col min-h-0 overflow-hidden animate-tab-view">
            <BookingsTab
              bookings={bookings}
              myLobbies={myLobbies}
              onOpenVenue={handleOpenVenue}
              onOpenLobby={(id) => {
                setSelectedLobbyId(id);
                setIsLobbyDetailModalOpen(true);
              }}
              onSelectVenueForBooking={handleSelectVenueForBooking}
              onRefreshBookings={fetchMyBookings}
              userProfile={userProfile}
            />
          </div>
        )}

        {activeTab === 'requests' && (
          <div key="tab-requests" className="flex-1 flex flex-col min-h-0 overflow-hidden animate-tab-view">
            <RequestsTab
              lobbies={lobbies}
              myLobbies={myLobbies}
              venues={venues}
              currentCity={currentCity}
              userCoords={userCoords}
              onUpdateUserCoords={setUserCoords}
              currentLang={currentLang}
              currentUserId={userProfile?.id}
              playScope={playScope}
              playViewMode={playViewMode}
              onPlayViewModeChange={setPlayViewMode}
              onSwitchToMapScope={() => {
                setPlayScope('all');
                setPlayViewMode('map');
              }}
              selectedSport={playSport}
              onSelectSport={setPlaySport}
              filterDate={playFilterDate}
              filterTimeFrom={playTimeFrom}
              filterTimeTo={playTimeTo}
              onSelectLobby={(l) => {
                setSelectedLobbyId(l.id);
                setIsLobbyDetailModalOpen(true);
              }}
              communitySpots={communitySpots}
              activeCityConfig={activeCityConfig}
              availableCities={availableCities}
              activeCityId={
                activeCityRecord?.id && !activeCityRecord.id.startsWith('fallback-')
                  ? activeCityRecord.id
                  : null
              }
              onSelectCommunitySpot={(spot) => {
                setSelectedCommunitySpotPreview(spot);
                setSelectedCommunitySpotId(spot.id);
                setIsCommunitySpotModalOpen(true);
              }}
              onOpenCommunitySpot={(spotId) => {
                const matched = communitySpots.find((s) => s.id === spotId) || null;
                setSelectedCommunitySpotPreview(matched);
                setSelectedCommunitySpotId(spotId);
                setIsCommunitySpotModalOpen(true);
              }}
              myRequests={myRequests}
              incomingVenueRequests={incomingVenueRequests}
              onAcceptIncomingRequest={handleAcceptIncomingRequest}
              onDeclineIncomingRequest={handleDeclineIncomingRequest}
              initialSubTab={requestsSubTab}
            />
          </div>
        )}

        {activeTab === 'tournaments' && (
          <TournamentsStubTab currentLang={currentLang} />
        )}

        {activeTab === 'favorites' && (
          <div key="tab-favorites" className="flex-1 flex flex-col min-h-0 overflow-hidden animate-tab-view">
            <FavoritesTab
              favoriteVenues={favoriteVenues}
              onSelectVenue={(v) => {
                setSelectedVenue(v);
              }}
              onRemoveFavorite={handleToggleFavorite}
            />
          </div>
        )}

        {activeTab === 'profile' && (
          <div key="tab-profile" className="flex-1 flex flex-col min-h-0 overflow-hidden animate-tab-view">
            <ProfileTab
              userProfile={userProfile}
              userPhone={userPhone}
              currentCity={currentCity}
              currentLang={currentLang}
              onSelectLang={handleLanguageChange}
              onLogout={handleLogout}
              onProfileUpdated={(updated) => setUserProfile(updated)}
              onOpenRestrictionModal={(info) => openRestrictionModal(info)}
              bookings={bookings}
              venues={venues}
              onOpenTournaments={() => {
                setSelectedTeamUrlId(null);
                setIsTournamentsModalOpen(true);
              }}
              onOpenTeam={(teamId) => {
                setSelectedTeamUrlId(teamId);
                setIsTournamentsModalOpen(true);
              }}
            />
          </div>
        )}
          </>
        )}
      </main>

      <DateFilterModal
        isOpen={isDateModalOpen}
        onClose={() => setIsDateModalOpen(false)}
        selectedDate={selectedDate}
        selectedDateStr={selectedDateStr}
        selectedTimeSlots={selectedTimeSlots}
        selectedSport={selectedSport}
        onSelectSport={setSelectedSport}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        venues={cityVenues}
        currentLang={currentLang}
        onApply={(dateLabel, timeSlots, fullDateStr, appliedMeta) => {
          setSelectedDate(dateLabel);
          setSelectedTimeSlots(timeSlots);
          const nextDate = fullDateStr || selectedDateStr;
          if (fullDateStr) {
            setSelectedDateStr(fullDateStr);
          }
          if (appliedMeta?.isReset) return;

          const nextSport = appliedMeta?.sport ?? selectedSport;
          const nextQuery = (appliedMeta?.searchQuery ?? searchQuery).trim();
          const resulting = applyGroundsFilter(cityVenues, nextSport, nextQuery, nextDate, timeSlots);
          const picked = appliedMeta?.pickedVenue || null;
          let flyTarget: Venue | null = null;
          if (picked) {
            flyTarget = resulting.find((v) => v.id === picked.id) ?? picked;
          } else if (resulting.length === 1) {
            flyTarget = resulting[0];
          } else if (nextQuery.length > 0 && resulting.length > 1) {
            flyTarget = resulting[0];
          }

          if (flyTarget && !isNaN(Number(flyTarget.lat)) && !isNaN(Number(flyTarget.lng))) {
            setMapTargetCenter({ lat: flyTarget.lat, lng: flyTarget.lng, zoom: 17, ts: Date.now() });
          }
        }}
      />

      <VenueCardModal
        venue={selectedVenue}
        userCoords={userCoords}
        userBookings={bookings}
        userProfile={userProfile}
        currentLang={currentLang}
        onClose={() => setSelectedVenue(null)}
        onBook={handleCreateBooking}
        isFavorite={selectedVenue ? favoriteIds.includes(selectedVenue.id) : false}
        onToggleFavorite={handleToggleFavorite}
        filterSlots={selectedTimeSlots}
        filterDateStr={selectedDateStr}
        venues={venues}
        lobbies={lobbies}
        onOpenCreateLobby={(v) => {
          setSelectedVenue(null);
          if (!isAuthenticated) {
            openAuthModal();
            return;
          }
          if (userProfile?.active_restriction) {
            openRestrictionModal({
              scope: userProfile.active_restriction.scope,
              reason: userProfile.active_restriction.reason,
              blockedUntil: userProfile.active_restriction.blocked_until,
            });
            return;
          }
          requestNotificationPermission();
          resetCreateLobbyForm();
          setCreateLobbyVenue(v);
          setIsCreateLobbyModalOpen(true);
        }}
        onOpenLobbyDetail={(lobId) => {
          setSelectedVenue(null);
          setSelectedLobbyId(lobId);
          setIsLobbyDetailModalOpen(true);
        }}
        onOpenEventDetail={(ev) => {
          setSelectedVenue(null);
          setUrlEventId(ev.id);
          setIsUrlEventModalOpen(true);
        }}
        onJoinRequestSent={() => {
          showToast(t.app.joinRequestSent, 'success');
        }}
        onRequireAuth={(pending) => {
          if (pending) {
            openAuthModal(pending);
          } else {
            openAuthModal();
          }
        }}
      />

      {/* Create Lobby Modal */}
      <CreateLobbyModal
        key={createLobbyKey}
        isOpen={isCreateLobbyModalOpen}
        isPickingOnMap={isPickingMapPoint && pickingTarget === 'LOBBY'}
        onClose={() => {
          setIsCreateLobbyModalOpen(false);
          resetCreateLobbyForm();
        }}
        venues={venues}
        selectedVenue={createLobbyVenue}
        selectedCommunitySpot={createLobbyCommunitySpot}
        onSelectCommunitySpot={(spot) => {
          setCreateLobbyCommunitySpot(spot);
          setCreateLobbyVenue(null);
          setCustomPickedPoint(null);
        }}
        activeCityId={
          activeCityRecord?.id && !activeCityRecord.id.startsWith('fallback-')
            ? activeCityRecord.id
            : null
        }
        onCommunitySpotCreated={() => {
          fetchCommunitySpots();
        }}
        defaultDateStr={selectedDateStr}
        customPoint={customPickedPoint}
        currentLang={currentLang}
        onRestricted={(info) => openRestrictionModal(info)}
        onPickOnMap={() => {
          setPickingTarget('LOBBY');
          setIsPickingMapPoint(true);
        }}
        onSuccess={async (newLob) => {
          setSelectedSport('all');
          setPlaySport('all');
          await Promise.all([fetchLobbies(), fetchMyBookings(), fetchCommunitySpots()]);
          setIsCreateLobbyModalOpen(false);
          resetCreateLobbyForm();
          const lat = Number(newLob.customLat ?? (newLob as any).ground?.lat ?? (newLob as any).ground?.latitude);
          const lng = Number(newLob.customLng ?? (newLob as any).ground?.lng ?? (newLob as any).ground?.longitude);
          if (!isNaN(lat) && !isNaN(lng) && lat !== 0 && lng !== 0) {
            setMapTargetCenter({ lat, lng, zoom: 16 });
            if (typeof window !== 'undefined' && (window as any).__leaflet_map__) {
              (window as any).__leaflet_map__.setView([lat, lng], 16, { animate: true });
            }
          }
          setSelectedLobbyId(newLob.id);
          setIsLobbyDetailModalOpen(true);
        }}
      />

      {/* Play Filter Modal (#4106:6582) */}
      <PlayFilterModal
        isOpen={isPlayFilterOpen}
        onClose={() => setIsPlayFilterOpen(false)}
        selectedSport={playSport}
        selectedDate={playFilterDate}
        timeFrom={playTimeFrom}
        timeTo={playTimeTo}
        currentLang={currentLang}
        onApply={({ sport, date, timeFrom, timeTo }) => {
          setPlaySport(sport);
          setPlayFilterDate(date);
          setPlayTimeFrom(timeFrom);
          setPlayTimeTo(timeTo);
        }}
      />

      {/* Lobby Detail Modal */}
      <LobbyDetailModal
        isOpen={isLobbyDetailModalOpen}
        onClose={() => {
          setIsLobbyDetailModalOpen(false);
          setSelectedLobbyId(null);
          if (typeof window !== 'undefined' && window.location.pathname.startsWith('/game')) {
            window.history.replaceState({}, '', '/');
          }
        }}
        lobbyId={selectedLobbyId}
        currentUser={userProfile}
        userCoords={userCoords}
        currentLang={currentLang}
        onRestricted={(info) => openRestrictionModal(info)}
        onProfileRefresh={refreshUserProfile}
        onOpenCommunitySpot={(spotId) => {
          const matched = communitySpots.find((s) => s.id === spotId) || null;
          setSelectedCommunitySpotPreview(matched);
          setSelectedCommunitySpotId(spotId);
          setIsCommunitySpotModalOpen(true);
        }}
        onLobbyUpdated={() => {
          fetchLobbies();
          fetchMyBookings();
          fetchCommunitySpots();
        }}
      />

      {/* Community Spot Detail Modal */}
      <CommunitySpotModal
        isOpen={isCommunitySpotModalOpen}
        spotId={selectedCommunitySpotId}
        initialSpot={selectedCommunitySpotPreview}
        currentUser={userProfile}
        currentLang={currentLang}
        onClose={() => {
          setIsCommunitySpotModalOpen(false);
          setSelectedCommunitySpotId(null);
          setSelectedCommunitySpotPreview(null);
        }}
        onSelectLobby={(lobbyId) => {
          setSelectedLobbyId(lobbyId);
          setIsLobbyDetailModalOpen(true);
        }}
        onCreateLobbyAtSpot={(spot) => {
          if (!isAuthenticated) {
            openAuthModal();
            return;
          }
          if (userProfile?.active_restriction) {
            openRestrictionModal({
              scope: userProfile.active_restriction.scope,
              reason: userProfile.active_restriction.reason,
              blockedUntil: userProfile.active_restriction.blocked_until,
            });
            return;
          }
          requestNotificationPermission();
          resetCreateLobbyForm();
          setCreateLobbyCommunitySpot(spot);
          setIsCreateLobbyModalOpen(true);
        }}
        onSpotUpdated={() => {
          fetchCommunitySpots();
          fetchLobbies();
        }}
        onSpotDeleted={() => {
          fetchCommunitySpots();
          fetchLobbies();
        }}
        onRequireAuth={() => openAuthModal()}
        onRestricted={(info) => openRestrictionModal(info)}
      />

      {/* Game Invite 1-Click Modal */}
      <GameInviteModal
        isOpen={Boolean(urlInviteCodeModal)}
        onClose={() => {
          setUrlInviteCodeModal(null);
          if (typeof window !== 'undefined' && window.location.pathname.startsWith('/game/invite')) {
            window.history.replaceState({}, '', '/');
          }
        }}
        inviteCode={urlInviteCodeModal}
        onRequireAuth={() => setIsAuthModalOpen(true)}
        onRestricted={(info) => openRestrictionModal(info)}
        onJoinedSuccess={(lob) => {
          setUrlInviteCodeModal(null);
          if (typeof window !== 'undefined' && window.location.pathname.startsWith('/game/invite')) {
            window.history.replaceState({}, '', '/');
          }
          fetchLobbies();
          fetchMyBookings();
          if (lob.ground?.latitude && lob.ground?.longitude) {
            setUserCoords({ lat: lob.ground.latitude, lng: lob.ground.longitude });
          } else if (lob.customLat && lob.customLng) {
            setUserCoords({ lat: lob.customLat, lng: lob.customLng });
          }
          setSelectedLobbyId(lob.id);
          setIsLobbyDetailModalOpen(true);
          showToast(t.app.teamJoined, 'success');
        }}
      />

      {/* Global Event Detail Modal (opened via URL /events/:id or from components) */}
      <EventDetailModal
        isOpen={isUrlEventModalOpen}
        onClose={() => {
          setIsUrlEventModalOpen(false);
          setUrlEventId(null);
          setUrlInviteCode(null);
          if (typeof window !== 'undefined' && window.location.pathname.startsWith('/events')) {
            window.history.replaceState({}, '', '/');
          }
        }}
        eventId={urlEventId}
        inviteCode={urlInviteCode}
        currentUser={userProfile}
        onJoined={() => {
          showToast(t.app.eventJoined, 'success');
        }}
      />

      {/* Admin Events Management Modal (opened via URL /admin/events or ProfileTab) */}
      <AdminEventsModal
        isOpen={isAdminEventsUrlModalOpen}
        onClose={() => {
          setIsAdminEventsUrlModalOpen(false);
          if (typeof window !== 'undefined' && window.location.pathname === '/admin/events') {
            window.history.replaceState({}, '', '/');
          }
        }}
        venues={venues}
        onOpenEventDetail={(ev) => {
          setUrlEventId(ev.id);
          setIsUrlEventModalOpen(true);
        }}
      />

      <BannedUserScreen
        isOpen={restrictionModalData.isOpen}
        onClose={closeRestrictionModal}
        scope={restrictionModalData.scope}
        reason={restrictionModalData.reason}
        blockedUntil={restrictionModalData.blockedUntil}
        userProfile={userProfile}
        currentLang={currentLang}
        onLogout={handleLogout}
      />

      {currentBookingSuccess && (
        <BookingSuccessScreen
          booking={currentBookingSuccess}
          onClose={() => setCurrentBookingSuccess(null)}
          onGoToBookings={() => {
            setCurrentBookingSuccess(null);
            handleTabChange('bookings');
          }}
          onOpenVenue={handleOpenVenue}
          onCancelBooking={handleCancelBooking}
          onLeaveBooking={handleLeaveBooking}
        />
      )}

      {unlockingBooking && (
        <UnlockLoadingScreen
          booking={unlockingBooking}
          onComplete={handleUnlockComplete}
        />
      )}

      <VenueClosedModal
        isOpen={isVenueClosedModalOpen}
        onClose={() => setIsVenueClosedModalOpen(false)}
        sport={closedVenueSport}
        exitGraceSeconds={exitGraceSeconds}
        onUnlockExit={handleUnlockExitDoor}
        isExitUnlocking={isExitUnlocking}
        exitUnlockedTimer={exitUnlockedTimer}
      />

      {/* Tournament Engine Modal */}
      {isTournamentsModalOpen && (
        <TournamentsModal
          isOpen={isTournamentsModalOpen}
          isPickingOnMap={isPickingMapPoint && pickingTarget === 'TOURNAMENT'}
          customPoint={tournamentPickedPoint}
          onPickOnMap={() => {
            setPickingTarget('TOURNAMENT');
            setIsPickingMapPoint(true);
            setActiveTab('map');
          }}
          onTournamentCreated={() => {
            fetchTournaments();
          }}
          onClose={() => {
            setIsTournamentsModalOpen(false);
            setSelectedTournamentUrlId(null);
            setSelectedTeamUrlId(null);
            setTournamentPickedPoint(null);
            if (typeof window !== 'undefined' && window.location.pathname.startsWith('/tournaments')) {
              window.history.replaceState({}, '', '/');
            }
          }}
          initialTournamentId={selectedTournamentUrlId || undefined}
          initialTeamId={selectedTeamUrlId || undefined}
          currentUserId={userProfile?.id}
          currentUser={userProfile}
          isAuthenticated={isAuthenticated}
          venues={venues}
          onRequireAuth={() => setIsAuthModalOpen(true)}
        />
      )}

      {/* Team Join by Invite Modal */}
      {isTeamJoinModalOpen && (
        <TeamJoinModal
          isOpen={isTeamJoinModalOpen}
          onClose={() => {
            setIsTeamJoinModalOpen(false);
            setTeamJoinInviteCode('');
            if (typeof window !== 'undefined' && window.location.pathname.startsWith('/team/join')) {
              window.history.replaceState({}, '', '/');
            }
          }}
          inviteCode={teamJoinInviteCode}
          isAuthenticated={isAuthenticated}
          onSuccess={(team) => {
            showToast(formatTemplate(t.app.teamJoinedNamed, { name: team.name }), 'success');
            setIsTeamJoinModalOpen(false);
            setSelectedTeamUrlId(team.id);
            setIsTournamentsModalOpen(true);
          }}
          onRequireAuth={() => setIsAuthModalOpen(true)}
        />
      )}

      {/* Floating Exit Door Unlock Bar (5-minute Grace Period) on Map/Main screen */}
      {exitGraceBooking && exitGraceSeconds > 0 && !isVenueClosedModalOpen && !openedVenueBooking && (
        <aside
          aria-label={t.app.quickExitAria}
          className="fixed bottom-20 left-1/2 -translate-x-1/2 z-40 w-[calc(100vw-2rem)] max-w-sm animate-fade-in"
        >
          {exitUnlockedTimer !== null && exitUnlockedTimer > 0 ? (
            <div className="w-full py-3.5 px-4 rounded-2xl bg-emerald-600 text-white shadow-xl flex items-center justify-center gap-2 border border-emerald-400 animate-pulse text-center">
              <CheckCircle2 className="w-5 h-5 text-white shrink-0" />
              <span className="font-extrabold text-xs sm:text-sm">
                {formatTemplate(t.app.exitDoorOpenedTimer, { sec: exitUnlockedTimer })}
              </span>
            </div>
          ) : (
            <button
              type="button"
              onClick={handleUnlockExitDoor}
              disabled={isExitUnlocking}
              className="w-full bg-emerald-600 hover:bg-emerald-700 active:scale-[0.99] text-white font-extrabold py-3.5 px-4 rounded-2xl text-xs flex items-center justify-between shadow-2xl shadow-emerald-600/40 border border-emerald-400/50 transition-all cursor-pointer disabled:opacity-80"
            >
              <div className="flex items-center gap-2">
                <span className="text-base">🚪</span>
                <span className="text-left font-bold leading-tight">
                  {isExitUnlocking ? t.app.exitUnlocking : t.app.exitUnlockButton}
                </span>
              </div>
              <span className="font-mono text-[11px] bg-white/20 px-2 py-0.5 rounded-lg shrink-0">
                {formatTemplate(t.app.availableCountdown, {
                  time: `${Math.floor(exitGraceSeconds / 60)}:${(exitGraceSeconds % 60).toString().padStart(2, '0')}`,
                })}
              </span>
            </button>
          )}
        </aside>
      )}

      {/* Bottom panel: grounds search / toggle / filters */}
      {!isPickingMapPoint && (activeTab === 'map' || activeTab === 'bookings') && (
        <GroundsBottomPanel
          activeTab={activeTab}
          groundsViewMode={groundsViewMode}
          onSelectTab={handleTabChange}
          bookingsCount={activeBookingsCount}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          onOpenFilters={() => setIsDateModalOpen(true)}
          hasActiveFilters={hasActiveFilters}
          currentLang={currentLang}
          venues={cityVenues}
          filteredVenues={filteredVenues}
          selectedSport={selectedSport}
          onResetSportFilter={() => setSelectedSport('all')}
          showCityNoGroundsBanner={isGroundsLoaded && cityVenues.length === 0}
          onGoToPlay={() => handleTabChange('requests')}
          onSelectSearchResult={(venue, resetSport) => {
            if (resetSport || (selectedSport !== 'all' && venue.sport !== selectedSport)) {
              setSelectedSport('all');
            }
            if (selectedTimeSlots.length > 0) {
              setSelectedTimeSlots([]);
            }
            if (activeTab !== 'map') {
              handleTabChange('map');
            }
            if (groundsViewMode !== 'map') {
              setGroundsViewMode('map');
            }
            setMapTargetCenter({ lat: venue.lat, lng: venue.lng, zoom: 17, ts: Date.now() });
            setSelectedVenue(venue);
          }}
        />
      )}

      {/* Play bottom panel */}
      {!isPickingMapPoint && activeTab === 'requests' && (
        <PlayBottomPanel
          playScope={playScope}
          onSelectScope={(scope) => {
            setPlayScope(scope);
          }}
          onOpenFilter={() => setIsPlayFilterOpen(true)}
          onCreateLobby={() => {
            if (!isAuthenticated) {
              openAuthModal();
              return;
            }
            if (userProfile?.active_restriction) {
              openRestrictionModal({
                scope: userProfile.active_restriction.scope,
                reason: userProfile.active_restriction.reason,
                blockedUntil: userProfile.active_restriction.blocked_until,
              });
              return;
            }
            requestNotificationPermission();
            resetCreateLobbyForm();
            setIsCreateLobbyModalOpen(true);
          }}
          hasActiveFilters={Boolean(
            playSport !== 'all' || playFilterDate || playTimeFrom || playTimeTo
          )}
          currentLang={currentLang}
        />
      )}

      {/* Bottom navigation bar (hidden while picking point on map) */}
      {!isPickingMapPoint && (
        <BottomNav
          activeTab={activeTab}
          onTabChange={handleTabChange}
          isTournamentsOpen={isTournamentsModalOpen}
          onOpenTournaments={() => setIsTournamentsModalOpen(true)}
          bookingsCount={activeBookingsCount}
          requestsCount={totalPendingRequestsCount}
          favoritesCount={favoriteVenues.length}
          currentLang={currentLang}
          isPickingMapPoint={isPickingMapPoint}
        />
      )}

      {/* Realtime In-App Push Notification Toast (Top Right) */}
      {realtimeNotification && (
        <aside
          aria-label={t.app.popupNotificationAria}
          className="fixed top-4 right-4 sm:top-5 sm:right-6 z-[10000] w-[calc(100vw-2rem)] sm:w-96 max-w-sm animate-fade-in"
        >
          <div
            onClick={() => {
              if (realtimeNotification.lobbyId) {
                setSelectedLobbyId(realtimeNotification.lobbyId);
                setIsLobbyDetailModalOpen(true);
              }
              api.markNotificationRead(realtimeNotification.id).catch(console.error);
              setRealtimeNotification(null);
            }}
            className="bg-white/95 backdrop-blur-md border border-emerald-500/40 rounded-2xl p-4 shadow-2xl hover:shadow-emerald-500/10 transition-all cursor-pointer group flex flex-col gap-2 relative overflow-hidden"
          >
            {/* Top accent line */}
            <div className="absolute top-0 left-0 right-0 h-1 bg-gradient-to-r from-[#00B050] to-emerald-400" />

            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="w-7 h-7 rounded-xl bg-emerald-50 text-[#00B050] flex items-center justify-center text-sm shrink-0 border border-emerald-100">
                  {realtimeNotification.type.includes('LOBBY') ? '👥' : realtimeNotification.type.includes('JOIN') ? '👋' : '🔔'}
                </span>
                <div className="min-w-0">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-[#00B050]">
                    {t.app.newNotification}
                  </span>
                  <h4 className="text-xs font-bold text-slate-800 truncate">
                    {realtimeNotification.title}
                  </h4>
                </div>
              </div>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setRealtimeNotification(null);
                }}
                className="w-6 h-6 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 flex items-center justify-center transition-colors shrink-0"
                title={t.close}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <p className="text-xs text-slate-600 line-clamp-2 leading-relaxed break-words pl-9">
              {realtimeNotification.message}
            </p>

            {realtimeNotification.lobbyId && (
              <div className="flex items-center justify-end gap-1 text-[11px] font-bold text-[#00B050] group-hover:text-[#009643] transition-colors pt-1 border-t border-slate-100/80">
                <span>{t.app.openLobby}</span>
                <ChevronRight className="w-3 h-3 group-hover:translate-x-0.5 transition-transform" />
              </div>
            )}
          </div>
        </aside>
      )}

      {/* User Popup: Admin Replies to Complaints */}
      <IssueReplyModal
        isOpen={isIssueReplyModalOpen && unreadIssueReplies.length > 0}
        replies={unreadIssueReplies}
        onMarkRead={handleMarkIssueReplyRead}
        onClose={() => setIsIssueReplyModalOpen(false)}
      />

      {/* Global Connection Status Banner */}
      <ConnectionStatusBanner currentLang={currentLang} onRetry={handleConnectionRetry} />

      {/* Global Toast Notification */}
      {toastMessage && (
        <div className="fixed top-5 left-1/2 -translate-x-1/2 z-[100] max-w-[90%] sm:max-w-md w-full px-4 animate-fade-in pointer-events-none">
          <div
            className={`flex items-center gap-2.5 px-4 py-3 rounded-2xl shadow-xl border backdrop-blur-md ${
              toastMessage.type === 'success'
                ? 'bg-white/95 border-[#00B050]/40 text-slate-900 shadow-[#00B050]/10'
                : toastMessage.type === 'error'
                ? 'bg-white/95 border-rose-400 text-slate-900 shadow-rose-500/10'
                : 'bg-white/95 border-sky-400 text-slate-900 shadow-sky-500/10'
            }`}
          >
            {toastMessage.type === 'success' ? (
              <CheckCircle2 className="w-5 h-5 text-[#00B050] shrink-0" />
            ) : toastMessage.type === 'error' ? (
              <AlertCircle className="w-5 h-5 text-rose-500 shrink-0" />
            ) : (
              <Info className="w-5 h-5 text-sky-500 shrink-0" />
            )}
            <span className="text-xs font-bold leading-snug">{toastMessage.text}</span>
          </div>
        </div>
      )}
    </div>
  );
};

export default App;
