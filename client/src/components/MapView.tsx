import React, { useEffect, useRef, useState, useCallback } from 'react';
import L from 'leaflet';
import { MapPin, X, Check, ChevronRight, Loader2 } from 'lucide-react';
import { CityName, Venue, Booking, PickupLobby, SportType, Tournament, CommunitySpot } from '../types';
import { getCityConfig } from '../data/venuesData';
import { formatDateDDMMYYYY } from '../utils/date';
import { resolveFullLocationAddress } from '../utils/geo';
import { getSportIcon, getSportLabel } from '../config/sports';
import { useLanguage } from '../i18n/LanguageContext';
import { Badge } from '@/components/ui/badge';

interface MapViewProps {
  currentCity: CityName;
  activeCityConfig?: { lat: number; lng: number; zoom: number };
  venues: Venue[];
  selectedVenue: Venue | null;
  onSelectVenue: (venue: Venue) => void;
  activeBooking?: Booking | null;
  upcomingBooking?: Booking | null;
  onOpenVenue: (booking: Booking) => void;
  userCoords?: { lat: number; lng: number } | null;
  onUpdateUserCoords?: (coords: { lat: number; lng: number }) => void;
  tournamentVenueIds?: string[] | Set<string>;
  lobbies?: PickupLobby[];
  onSelectLobby?: (lobby: PickupLobby) => void;
  communitySpots?: CommunitySpot[];
  onSelectCommunitySpot?: (spot: CommunitySpot) => void;
  selectedSport?: SportType;
  targetCenter?: { lat: number; lng: number; zoom?: number; ts?: number } | null;
  isPickingMapPoint?: boolean;
  onMapPointPicked?: (coords: { lat: number; lng: number; address?: string }) => void;
  onCancelPickMapPoint?: () => void;
  tournaments?: Tournament[];
  onSelectTournament?: (tournament: Tournament) => void;
  lobbiesOnlyMode?: boolean;
  hideDefaultPickerOverlay?: boolean;
  onPendingPointChange?: (pt: { lat: number; lng: number; address: string; isGeocoding: boolean } | null) => void;
}

export const MapView: React.FC<MapViewProps> = ({
  currentCity,
  activeCityConfig,
  venues,
  selectedVenue,
  onSelectVenue,
  activeBooking,
  upcomingBooking,
  onOpenVenue,
  userCoords,
  onUpdateUserCoords,
  tournamentVenueIds,
  lobbies,
  onSelectLobby,
  communitySpots,
  onSelectCommunitySpot,
  selectedSport,
  targetCenter,
  isPickingMapPoint,
  onMapPointPicked,
  onCancelPickMapPoint,
  tournaments,
  onSelectTournament,
  lobbiesOnlyMode = false,
  hideDefaultPickerOverlay = false,
  onPendingPointChange,
}) => {
  const { lang, t } = useLanguage();
  const mapRef = useRef<L.Map | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const markersRef = useRef<{ [key: string]: L.Marker }>({});
  const lobbyMarkersRef = useRef<{ [key: string]: L.Marker }>({});
  const communitySpotMarkersRef = useRef<{ [key: string]: L.Marker }>({});
  const tournamentMarkersRef = useRef<{ [key: string]: L.Marker }>({});
  const userMarkerRef = useRef<L.Marker | null>(null);
  const pickedPointMarkerRef = useRef<L.Marker | null>(null);
  const [pendingPickedPoint, setPendingPickedPoint] = useState<{
    lat: number;
    lng: number;
    address?: string;
  } | null>(null);
  const [isGeocoding, setIsGeocoding] = useState<boolean>(false);

  // References to prevent unnecessary pan/jump on re-renders
  const lastCityRef = useRef<CityName | null>(null);
  const isUserDraggingRef = useRef<boolean>(false);

  // Invalidate size helper
  const triggerInvalidateSize = useCallback(() => {
    if (mapRef.current) {
      mapRef.current.invalidateSize();
    }
  }, []);

  // Auto-locate on first map mount if permission is granted
  useEffect(() => {
    if ('geolocation' in navigator && !userCoords) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const coords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
          if (onUpdateUserCoords) {
            onUpdateUserCoords(coords);
          }
        },
        (err) => {
          console.warn('[Geolocation Auto] Permission denied or position unavailable:', err.message);
        },
        { enableHighAccuracy: true, timeout: 8000 }
      );
    }
  }, []);

  // Map Initialization & City Switch Handler (Strictly only re-centers on real city change or 1st load)
  useEffect(() => {
    if (!containerRef.current) return;
    const cityConfig = activeCityConfig || getCityConfig(currentCity);

    if (!mapRef.current) {
      const map = L.map(containerRef.current, {
        center: [cityConfig.lat, cityConfig.lng],
        zoom: cityConfig.zoom,
        zoomControl: false,
        attributionControl: false,
      });
      (window as any).__leaflet_map__ = map;

      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        subdomains: ['a', 'b', 'c'],
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      }).addTo(map);

      // Track drag events to prevent any automatic viewport snaps while user is interacting
      map.on('dragstart', () => {
        isUserDraggingRef.current = true;
      });
      map.on('dragend', () => {
        isUserDraggingRef.current = false;
      });

      mapRef.current = map;
      lastCityRef.current = currentCity;

      // Invalidate sizes after layout mounting
      requestAnimationFrame(triggerInvalidateSize);
      const timer1 = setTimeout(triggerInvalidateSize, 100);
      const timer2 = setTimeout(triggerInvalidateSize, 300);
      const timer3 = setTimeout(triggerInvalidateSize, 600);

      // ResizeObserver to automatically resize map tiles whenever viewport dimensions change
      let resizeObserver: ResizeObserver | null = null;
      if (typeof ResizeObserver !== 'undefined' && containerRef.current) {
        resizeObserver = new ResizeObserver(() => {
          triggerInvalidateSize();
        });
        resizeObserver.observe(containerRef.current);
      }

      window.addEventListener('resize', triggerInvalidateSize);

      return () => {
        clearTimeout(timer1);
        clearTimeout(timer2);
        clearTimeout(timer3);
        window.removeEventListener('resize', triggerInvalidateSize);
        if (resizeObserver) {
          resizeObserver.disconnect();
        }
      };
    } else {
      // ONLY change center if user selected a DIFFERENT city from the dropdown
      if (lastCityRef.current !== currentCity && !isUserDraggingRef.current) {
        if (typeof mapRef.current.flyTo === 'function') {
          mapRef.current.flyTo([cityConfig.lat, cityConfig.lng], cityConfig.zoom, { animate: true, duration: 0.7 });
        } else {
          mapRef.current.setView([cityConfig.lat, cityConfig.lng], cityConfig.zoom, { animate: true });
        }
        lastCityRef.current = currentCity;
      }
    }
  }, [currentCity, activeCityConfig, triggerInvalidateSize]);

  // Programmatic map re-centering (e.g. search selection or creating a custom lobby)
  useEffect(() => {
    if (mapRef.current && targetCenter) {
      const zoom = targetCenter.zoom ?? 16;
      if (typeof mapRef.current.flyTo === 'function') {
        mapRef.current.flyTo([targetCenter.lat, targetCenter.lng], zoom, { animate: true, duration: 0.7 });
      } else {
        mapRef.current.setView([targetCenter.lat, targetCenter.lng], zoom, { animate: true });
      }
    }
  }, [targetCenter]);

  // Periodic size invalidation when tab becomes active
  useEffect(() => {
    const t = setTimeout(triggerInvalidateSize, 150);
    return () => clearTimeout(t);
  }, [triggerInvalidateSize]);

  // Clean up picked marker when point picking mode is disabled
  useEffect(() => {
    if (!isPickingMapPoint) {
      if (pickedPointMarkerRef.current) {
        pickedPointMarkerRef.current.remove();
        pickedPointMarkerRef.current = null;
      }
      setPendingPickedPoint(null);
    }
  }, [isPickingMapPoint]);

  // Notify parent when pending picked point or geocoding status updates
  useEffect(() => {
    if (!onPendingPointChange) return;
    if (!isPickingMapPoint || !pendingPickedPoint) {
      onPendingPointChange(null);
    } else {
      onPendingPointChange({
        lat: pendingPickedPoint.lat,
        lng: pendingPickedPoint.lng,
        address:
          pendingPickedPoint.address ||
          `${t.coordinatesPrefix} ${pendingPickedPoint.lat.toFixed(5)}, ${pendingPickedPoint.lng.toFixed(5)}`,
        isGeocoding,
      });
    }
  }, [isPickingMapPoint, pendingPickedPoint, isGeocoding, onPendingPointChange, t.coordinatesPrefix]);

  // Handle map click for custom point selection (Reverse Geocoding + Visual Pin)
  useEffect(() => {
    if (!mapRef.current) return;
    const map = mapRef.current;

    const handleMapClick = async (e: L.LeafletMouseEvent) => {
      if (!isPickingMapPoint) return;
      const lat = e.latlng.lat;
      const lng = e.latlng.lng;

      // Create / move picked point visual marker
      if (pickedPointMarkerRef.current) {
        pickedPointMarkerRef.current.setLatLng([lat, lng]);
      } else {
        const pinHtml = `
          <div style="position: relative; width: 36px; height: 36px; display: flex; align-items: center; justify-content: center; pointer-events: none !important;">
            <div style="position: absolute; width: 36px; height: 36px; border-radius: 50%; background: rgba(0, 176, 80, 0.35); animation: ping 1.5s cubic-bezier(0, 0, 0.2, 1) infinite; pointer-events: none !important;"></div>
            <div style="position: relative; width: 28px; height: 28px; border-radius: 50%; background: #00B050; border: 3px solid #FFFFFF; box-shadow: 0 4px 14px rgba(0, 176, 80, 0.6); display: flex; align-items: center; justify-content: center; color: white; font-size: 14px; pointer-events: none !important;">
              📍
            </div>
          </div>
        `;
        const pinIcon = L.divIcon({
          html: pinHtml,
          className: 'picked-custom-location-icon',
          iconSize: [36, 36],
          iconAnchor: [18, 18],
        });
        pickedPointMarkerRef.current = L.marker([lat, lng], {
          icon: pinIcon,
          zIndexOffset: 1000,
          interactive: false,
        }).addTo(map);
      }

      setPendingPickedPoint({
        lat,
        lng,
        address: `${t.coordinatesPrefix} ${lat.toFixed(5)}, ${lng.toFixed(5)}`,
      });
      setIsGeocoding(true);

      try {
        const readable = await resolveFullLocationAddress(lat, lng, lang);

        setPendingPickedPoint({ lat, lng, address: readable });
        if (pickedPointMarkerRef.current) {
          const tooltipEl = document.createElement('span');
          tooltipEl.textContent = readable;
          pickedPointMarkerRef.current.bindTooltip(tooltipEl, {
            permanent: true,
            direction: 'top',
            offset: [0, -12],
            className: 'custom-user-tooltip',
          });
        }
      } catch (err) {
        console.warn('[MapView] Reverse geocoding fetch error:', err);
      } finally {
        setIsGeocoding(false);
      }
    };

    map.on('click', handleMapClick);
    return () => {
      map.off('click', handleMapClick);
    };
  }, [isPickingMapPoint]);

  // Update venue markers on map (Football ⚽ and Basketball 🏀 balls) & Pickup Lobbies
  useEffect(() => {
    if (!mapRef.current) return;
    const map = mapRef.current;

    Object.values(markersRef.current).forEach((marker) => marker.remove());
    markersRef.current = {};

    Object.values(lobbyMarkersRef.current).forEach((marker) => marker.remove());
    lobbyMarkersRef.current = {};

    Object.values(communitySpotMarkersRef.current).forEach((marker) => marker.remove());
    communitySpotMarkersRef.current = {};

    if (!lobbiesOnlyMode) {
      venues.forEach((venue, index) => {
      const isSelected = selectedVenue?.id === venue.id;
      const pinSize = isSelected ? 42 : 36;
      const fontSize = isSelected ? 25 : 21;
      const hitboxSize = isSelected ? 60 : 54;
      const sportEmoji = getSportIcon(venue.sport);
      const hasTournament = tournamentVenueIds 
        ? (tournamentVenueIds instanceof Set ? tournamentVenueIds.has(venue.id) : tournamentVenueIds.includes(venue.id))
        : false;

      // Check if this venue has active pickup lobbies
      const venueLobbies = lobbies?.filter(
        (l) => l.groundId === venue.id && (l.status === 'OPEN' || l.status === 'FULL')
      ) || [];
      const hasLobby = venueLobbies.length > 0;
      const totalSpotsLeft = venueLobbies.reduce((acc, l) => acc + (l.spotsLeft || 0), 0);

      // Slight offset for venues at the same school/location so both ⚽ and 🏀 are visible side-by-side
      const sameCoordsIndex = venues.filter(
        (v, i) => i < index && Math.abs(v.lat - venue.lat) < 0.00001 && Math.abs(v.lng - venue.lng) < 0.00001
      ).length;
      const effectiveLat = venue.lat + (sameCoordsIndex > 0 ? sameCoordsIndex * 0.00008 : 0);
      const effectiveLng = venue.lng + (sameCoordsIndex > 0 ? sameCoordsIndex * 0.00014 : 0);

      const pinHtml = `
        <div class="custom-map-pin-hitbox" style="
          width: ${hitboxSize}px;
          height: ${hitboxSize}px;
          display: flex;
          align-items: center;
          justify-content: center;
          cursor: pointer;
          pointer-events: auto !important;
          touch-action: manipulation;
          background: transparent !important;
          border: none !important;
          box-shadow: none !important;
        ">
          <div class="custom-map-pin ${isSelected ? 'active' : ''}" style="
            position: relative !important;
            width: ${pinSize}px;
            height: ${pinSize}px;
            min-width: ${pinSize}px;
            min-height: ${pinSize}px;
            background: #FFFFFF !important;
            border-radius: 50% !important;
            border: ${isSelected ? '2.5px solid #00B050' : '1.5px solid #E2E8F0'} !important;
            box-shadow: ${isSelected ? '0 4px 14px rgba(0, 176, 80, 0.45), 0 2px 6px rgba(0, 0, 0, 0.12)' : '0 4px 6px -1px rgba(0, 0, 0, 0.1), 0 2px 4px -2px rgba(0, 0, 0, 0.1)'} !important;
            display: flex !important;
            align-items: center !important;
            justify-content: center !important;
            box-sizing: border-box !important;
            padding: 0 !important;
            margin: 0 auto !important;
            transition: transform 0.2s cubic-bezier(0.34, 1.56, 0.64, 1);
            user-select: none;
            pointer-events: auto;
          ">
            <span style="
              font-size: ${fontSize}px;
              line-height: 1;
              display: flex;
              align-items: center;
              justify-content: center;
              text-align: center;
              transform: translateY(-0.5px);
              pointer-events: none;
              user-select: none;
            ">
              ${sportEmoji}
            </span>
            ${hasTournament ? `
              <div style="
                position: absolute;
                top: -5px;
                right: -5px;
                width: 18px;
                height: 18px;
                background: #FEF9C3;
                border: 1.5px solid #CA8A04;
                border-radius: 50%;
                display: flex;
                align-items: center;
                justify-content: center;
                font-size: 10px;
                line-height: 1;
                box-shadow: 0 2px 4px rgba(0, 0, 0, 0.25);
                z-index: 10;
                pointer-events: none;
              ">🏆</div>
            ` : ''}
            ${hasLobby ? `
              <div style="
                position: absolute;
                bottom: -6px;
                right: -8px;
                background: #00B050;
                color: white;
                border: 1.5px solid #FFFFFF;
                border-radius: 10px;
                padding: 1px 4px;
                font-size: 9px;
                font-weight: 700;
                line-height: 1.1;
                box-shadow: 0 2px 4px rgba(0, 0, 0, 0.25);
                z-index: 12;
                white-space: nowrap;
                display: flex;
                align-items: center;
                gap: 2px;
              ">👥 ${totalSpotsLeft > 0 ? `+${totalSpotsLeft}` : 'FULL'}</div>
            ` : ''}
          </div>
        </div>
      `;

      const customIcon = L.divIcon({
        html: pinHtml,
        className: 'custom-ball-leaflet-icon',
        iconSize: [hitboxSize, hitboxSize],
        iconAnchor: [hitboxSize / 2, hitboxSize / 2],
      });

      const marker = L.marker([effectiveLat, effectiveLng], {
        icon: customIcon,
        zIndexOffset: isSelected ? 2000 : 1000,
        interactive: true,
        keyboard: false,
      }).addTo(map);

      marker.on('click', (e) => {
        if (isPickingMapPoint) return;
        L.DomEvent.stopPropagation(e);
        onSelectVenue(venue);
      });

      markersRef.current[venue.id] = marker;
    });
    }

    // Track rendered CommunitySpot IDs in Play map mode so linked lobbies do not overlap pins
    const renderedSpotIds = new Set<string>();
    if (lobbiesOnlyMode && Array.isArray(communitySpots)) {
      communitySpots.forEach((spot) => {
        if (selectedSport && selectedSport !== 'all') {
          const sLower = selectedSport.toLowerCase();
          const hasSport =
            Array.isArray(spot.sports) &&
            spot.sports.some((sp) => sp.toLowerCase() === sLower);
          if (!hasSport) return;
        }
        if (isNaN(spot.lat) || isNaN(spot.lng) || spot.lat === 0 || spot.lng === 0) return;

        renderedSpotIds.add(spot.id);
        const primarySport = Array.isArray(spot.sports) && spot.sports[0] ? spot.sports[0] : 'other';
        const sportEmoji = getSportIcon(primarySport);
        const activeCount = Number(spot.active_lobbies_count || 0);

        const spotPinHtml = `
          <div class="custom-map-pin-hitbox" style="
            width: 52px;
            height: 52px;
            display: flex;
            align-items: center;
            justify-content: center;
            cursor: pointer;
          ">
            <div data-testid="community-spot-pin-${spot.id}" data-community-spot-id="${spot.id}" style="
              position: relative;
              width: 36px;
              height: 36px;
              background: linear-gradient(135deg, #4F46E5 0%, #6366F1 100%);
              border-radius: 12px;
              border: 2px solid #FFFFFF;
              box-shadow: 0 4px 12px rgba(79, 70, 229, 0.4), 0 2px 4px rgba(0, 0, 0, 0.2);
              display: flex;
              align-items: center;
              justify-content: center;
              color: #FFFFFF;
              user-select: none;
            ">
              <span style="font-size: 18px; line-height: 1;">${sportEmoji}</span>
              ${spot.is_verified ? `
                <div style="
                  position: absolute;
                  top: -5px;
                  left: -5px;
                  width: 15px;
                  height: 15px;
                  background: #10B981;
                  color: #FFFFFF;
                  border: 1.5px solid #FFFFFF;
                  border-radius: 50%;
                  font-size: 9px;
                  font-weight: 800;
                  display: flex;
                  align-items: center;
                  justify-content: center;
                  line-height: 1;
                ">✓</div>
              ` : `
                <div style="
                  position: absolute;
                  top: -5px;
                  left: -5px;
                  width: 15px;
                  height: 15px;
                  background: #FFFFFF;
                  color: #4F46E5;
                  border: 1.5px solid #4F46E5;
                  border-radius: 50%;
                  font-size: 9px;
                  font-weight: 800;
                  display: flex;
                  align-items: center;
                  justify-content: center;
                  line-height: 1;
                ">⚑</div>
              `}
              ${activeCount > 0 ? `
                <div style="
                  position: absolute;
                  bottom: -6px;
                  right: -7px;
                  background: #00A859;
                  color: #FFFFFF;
                  border: 1.5px solid #FFFFFF;
                  border-radius: 10px;
                  padding: 1px 5px;
                  font-size: 9px;
                  font-weight: 800;
                  line-height: 1.1;
                  box-shadow: 0 2px 4px rgba(0, 0, 0, 0.25);
                  white-space: nowrap;
                ">${activeCount}</div>
              ` : ''}
            </div>
          </div>
        `;

        const spotIcon = L.divIcon({
          html: spotPinHtml,
          className: 'custom-community-spot-leaflet-icon',
          iconSize: [52, 52],
          iconAnchor: [26, 26],
        });

        const spotMarker = L.marker([spot.lat, spot.lng], {
          icon: spotIcon,
          zIndexOffset: 1700,
          interactive: true,
        }).addTo(map);

        spotMarker.on('click', (e) => {
          if (isPickingMapPoint) return;
          L.DomEvent.stopPropagation(e);
          if (onSelectCommunitySpot) onSelectCommunitySpot(spot);
        });

        communitySpotMarkersRef.current[spot.id] = spotMarker;
      });
    }

    // Lobbies markers: in lobbiesOnlyMode render active lobbies not already grouped under a rendered CommunitySpot; otherwise only custom yard lobbies
    const customLobbies = (lobbies || []).filter((l) => {
      if (l.status !== 'OPEN' && l.status !== 'FULL') return false;
      if (lobbiesOnlyMode && l.community_spot_id && renderedSpotIds.has(l.community_spot_id)) {
        return false;
      }

      // Filter by sport if selected and not 'all'
      if (selectedSport && selectedSport !== 'all') {
        if (l.sportType?.toUpperCase() !== selectedSport.toUpperCase()) {
          return false;
        }
      }

      const lat = Number(l.customLat ?? (l as any).ground?.lat ?? (l as any).ground?.latitude);
      const lng = Number(l.customLng ?? (l as any).ground?.lng ?? (l as any).ground?.longitude);

      if (isNaN(lat) || isNaN(lng) || lat === 0 || lng === 0) return false;

      if (lobbiesOnlyMode) return true;

      // Custom yard lobby without stationary groundId or with explicit custom coordinates
      return !l.groundId || (l.customLat != null && l.customLng != null);
    });

    customLobbies.forEach((lobby) => {
      const lat = Number(lobby.customLat ?? (lobby as any).ground?.lat ?? (lobby as any).ground?.latitude);
      const lng = Number(lobby.customLng ?? (lobby as any).ground?.lng ?? (lobby as any).ground?.longitude);
      if (isNaN(lat) || isNaN(lng) || lat === 0 || lng === 0) return;

      const sportEmoji = getSportIcon(lobby.sportType);
      const spots = lobby.spotsLeft ?? Math.max(0, lobby.targetPlayers - (lobby.participants?.filter(p => p.status === 'APPROVED').length || 0));

      const customLobbyPinHtml = lobbiesOnlyMode
        ? `
        <div class="custom-map-pin-hitbox" style="
          width: 44px;
          height: 44px;
          display: flex;
          align-items: center;
          justify-content: center;
          cursor: pointer;
        ">
          <div style="
            width: 24px;
            height: 24px;
            background: #00A859;
            border-radius: 50%;
            border: 2px solid #FFFFFF;
            box-shadow: 0 2px 8px rgba(0, 168, 89, 0.35), 0 1px 3px rgba(0, 0, 0, 0.2);
            display: flex;
            align-items: center;
            justify-content: center;
            color: #FFFFFF;
            font-size: 12px;
            line-height: 1;
          ">${sportEmoji}</div>
        </div>
      `
        : `
        <div class="custom-map-pin-hitbox" style="
          width: 54px;
          height: 54px;
          display: flex;
          align-items: center;
          justify-content: center;
          cursor: pointer;
        ">
          <div style="
            position: relative;
            width: 38px;
            height: 38px;
            background: #FFFFFF;
            border-radius: 50%;
            border: 2.5px solid #00B050;
            box-shadow: 0 0 0 4px rgba(0, 176, 80, 0.25), 0 4px 10px rgba(0, 0, 0, 0.2);
            display: flex;
            align-items: center;
            justify-content: center;
          ">
            <span style="font-size: 20px; line-height: 1;">${sportEmoji}</span>
            <div style="
              position: absolute;
              bottom: -6px;
              right: -8px;
              background: #00B050;
              color: white;
              border: 1.5px solid #FFFFFF;
              border-radius: 10px;
              padding: 1px 4px;
              font-size: 9px;
              font-weight: 700;
              line-height: 1.1;
              box-shadow: 0 2px 4px rgba(0, 0, 0, 0.25);
              white-space: nowrap;
            ">+${spots}</div>
          </div>
        </div>
      `;

      const customIcon = L.divIcon({
        html: customLobbyPinHtml,
        className: 'custom-lobby-leaflet-icon',
        iconSize: [54, 54],
        iconAnchor: [27, 27],
      });

      const marker = L.marker([lat, lng], {
        icon: customIcon,
        zIndexOffset: 1600,
        interactive: true,
      }).addTo(map);

      marker.on('click', (e) => {
        if (isPickingMapPoint) return;
        L.DomEvent.stopPropagation(e);
        if (onSelectLobby) onSelectLobby(lobby);
      });

      lobbyMarkersRef.current[lobby.id] = marker;
    });
  }, [venues, selectedVenue, onSelectVenue, tournamentVenueIds, lobbies, onSelectLobby, communitySpots, onSelectCommunitySpot, selectedSport, isPickingMapPoint, lobbiesOnlyMode]);

  // Render Tournament pins on map (gold/amber badge with trophy 🏆 and sport emoji)
  useEffect(() => {
    if (!mapRef.current) return;
    const map = mapRef.current;

    // Clean up previous tournament markers
    Object.values(tournamentMarkersRef.current).forEach((marker) => marker.remove());
    tournamentMarkersRef.current = {};

    if (!tournaments || tournaments.length === 0) return;

    // Active tournaments: REGISTRATION, SEEDED, IN_PROGRESS with non-expired dates
    const now = Date.now();
    const activeTournaments = tournaments.filter((t) => {
      if (t.status !== 'REGISTRATION' && t.status !== 'SEEDED' && t.status !== 'IN_PROGRESS') {
        return false;
      }
      // For REGISTRATION: startDate must not be older than 2 hours ago
      if (t.status === 'REGISTRATION') {
        if (!t.startDate) return true;
        const startMs = new Date(t.startDate).getTime();
        return startMs + 2 * 3600 * 1000 > now;
      }
      // For SEEDED / IN_PROGRESS: endDate >= now (or startDate + 24h >= now if no endDate)
      if (t.endDate) {
        return new Date(t.endDate).getTime() >= now;
      }
      if (t.startDate) {
        return new Date(t.startDate).getTime() + 24 * 3600 * 1000 >= now;
      }
      return true;
    });

    activeTournaments.forEach((tournament) => {
      // Filter by selectedSport if not 'all'
      if (selectedSport && selectedSport !== 'all') {
        const tSport = (tournament.sportType || '').toLowerCase();
        const sSport = selectedSport.toLowerCase();
        if (tSport !== sSport && !tSport.includes(sSport) && !sSport.includes(tSport)) {
          return;
        }
      }

      // Determine lat / lng
      let lat: number | null = tournament.customLat ?? null;
      let lng: number | null = tournament.customLng ?? null;

      if ((!lat || !lng) && tournament.grounds && tournament.grounds.length > 0) {
        lat = tournament.grounds[0].latitude ?? tournament.grounds[0].lat ?? null;
        lng = tournament.grounds[0].longitude ?? tournament.grounds[0].lng ?? null;
      }

      if ((!lat || !lng) && Array.isArray(tournament.groundIds) && tournament.groundIds.length > 0) {
        const matchedVenue = venues.find((v) => tournament.groundIds.includes(v.id));
        if (matchedVenue) {
          lat = matchedVenue.lat;
          lng = matchedVenue.lng;
        }
      }

      if (!lat || !lng) return;

      const sportEmoji = getSportIcon(tournament.sportType);

      // Gold/amber pin with trophy
      const tournamentPinHtml = `
        <div class="custom-tournament-pin-hitbox" style="
          width: 54px;
          height: 54px;
          display: flex;
          align-items: center;
          justify-content: center;
          cursor: pointer;
          pointer-events: auto !important;
          touch-action: manipulation;
        ">
          <div class="custom-tournament-pin" style="
            position: relative;
            width: 40px;
            height: 40px;
            background: #FEF3C7;
            border-radius: 50%;
            border: 2.5px solid #D97706;
            box-shadow: 0 0 0 3.5px rgba(217, 119, 6, 0.25), 0 4px 12px rgba(180, 83, 9, 0.35);
            display: flex;
            align-items: center;
            justify-content: center;
          ">
            <span style="font-size: 19px; line-height: 1;">🏆</span>
            <div style="
              position: absolute;
              bottom: -4px;
              right: -6px;
              background: #F59E0B;
              color: white;
              border: 1.5px solid #FFFFFF;
              border-radius: 10px;
              padding: 0.5px 3.5px;
              font-size: 8px;
              font-weight: 800;
              line-height: 1.1;
              box-shadow: 0 2px 4px rgba(0, 0, 0, 0.2);
              white-space: nowrap;
            ">
              ${sportEmoji}
            </div>
          </div>
        </div>
      `;

      const tournamentIcon = L.divIcon({
        html: tournamentPinHtml,
        className: 'custom-tournament-leaflet-icon',
        iconSize: [54, 54],
        iconAnchor: [27, 27],
      });

      const marker = L.marker([lat, lng], {
        icon: tournamentIcon,
        zIndexOffset: 1700,
        interactive: true,
      }).addTo(map);

      marker.on('click', (e) => {
        if (isPickingMapPoint) return;
        L.DomEvent.stopPropagation(e);
        if (onSelectTournament) onSelectTournament(tournament);
      });

      tournamentMarkersRef.current[tournament.id] = marker;
    });

    return () => {
      Object.values(tournamentMarkersRef.current).forEach((marker) => marker.remove());
      tournamentMarkersRef.current = {};
    };
  }, [tournaments, selectedSport, venues, onSelectTournament, isPickingMapPoint]);

  // Update user current GPS pin on map (completely non-interactive so taps pass through to venues underneath)
  useEffect(() => {
    if (!mapRef.current) return;

    if (userMarkerRef.current) {
      userMarkerRef.current.remove();
      userMarkerRef.current = null;
    }

    if (userCoords && userCoords.lat && userCoords.lng) {
      const userPinHtml = `
        <div style="position: relative; width: 32px; height: 32px; display: flex; align-items: center; justify-content: center; pointer-events: none !important; user-select: none !important;">
          <div class="user-pulse-ring" style="position: absolute; width: 32px; height: 32px; border-radius: 50%; background: rgba(37, 99, 235, 0.35); pointer-events: none !important;"></div>
          <div style="position: relative; width: 16px; height: 16px; border-radius: 50%; background: #2563EB; border: 3px solid #FFFFFF; box-shadow: 0 2px 10px rgba(37, 99, 235, 0.6); pointer-events: none !important;"></div>
        </div>
      `;

      const userIcon = L.divIcon({
        html: userPinHtml,
        className: 'user-location-leaflet-icon',
        iconSize: [32, 32],
        iconAnchor: [16, 16],
      });

      // User location marker has low zIndexOffset (50) and interactive: false so clicks pass through
      const marker = L.marker([userCoords.lat, userCoords.lng], {
        icon: userIcon,
        zIndexOffset: 50,
        interactive: false,
        keyboard: false,
      }).addTo(mapRef.current);

      marker.bindTooltip(t.youAreHere, {
        permanent: true,
        direction: 'top',
        offset: [0, -10],
        className: 'custom-user-tooltip',
        interactive: false,
      });

      userMarkerRef.current = marker;
    }
  }, [userCoords, t.youAreHere]);

  return (
    <div
      className="absolute inset-0 w-full h-full overflow-hidden"
      style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, width: '100%', height: '100%', zIndex: 1 }}
    >
      {/* Map Canvas taking 100% full height and width */}
      <div
        ref={containerRef}
        className="absolute inset-0 w-full h-full"
        style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, width: '100%', height: '100%', zIndex: 1 }}
      />

      {/* Picking Point Mode Banner */}
      {!hideDefaultPickerOverlay && isPickingMapPoint && (
        <div className="absolute top-4 left-0 right-0 mx-auto w-[calc(100%-2rem)] max-w-[420px] z-40 flex items-center justify-between bg-slate-900/95 text-white px-4 py-3 rounded-2xl shadow-2xl animate-fade-in border border-slate-700 backdrop-blur-xs">
          <div className="flex items-center gap-2.5 text-xs font-semibold">
            <MapPin className="w-4 h-4 text-[#00B050] animate-bounce shrink-0" />
            <span>{t.mapPickerHint}</span>
          </div>
          {onCancelPickMapPoint && (
            <button
              type="button"
              onClick={() => {
                if (pickedPointMarkerRef.current) {
                  pickedPointMarkerRef.current.remove();
                  pickedPointMarkerRef.current = null;
                }
                setPendingPickedPoint(null);
                onCancelPickMapPoint();
              }}
              className="p-1 rounded-full bg-slate-800 hover:bg-slate-700 text-slate-300 transition-colors shrink-0 cursor-pointer"
              title={t.cancelReturnLobbyTitle}
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      )}

      {/* Bottom Point Confirmation Card */}
      {!hideDefaultPickerOverlay && isPickingMapPoint && pendingPickedPoint && (
        <div className="absolute bottom-24 sm:bottom-28 left-0 right-0 mx-auto w-[calc(100%-2rem)] max-w-[420px] z-[10000] bg-slate-900 text-white rounded-2xl p-4 shadow-2xl border border-slate-700/80 backdrop-blur-md animate-fade-in pointer-events-auto flex flex-col">
          {/* Header & Reset Button */}
          <div className="flex items-center justify-between mb-2">
            <div className="flex items-center gap-1.5">
              <MapPin className="w-4 h-4 text-[#00B050] shrink-0" />
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                {t.selectedAddressLabel}
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                if (pickedPointMarkerRef.current) {
                  pickedPointMarkerRef.current.remove();
                  pickedPointMarkerRef.current = null;
                }
                setPendingPickedPoint(null);
                if (onCancelPickMapPoint) {
                  onCancelPickMapPoint();
                }
              }}
              className="p-1 rounded-full bg-slate-800/80 hover:bg-slate-700 text-slate-400 hover:text-white transition-colors cursor-pointer"
              title={t.cancelReturnLobbyTitle}
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Full Address without truncation */}
          <div className="text-xs sm:text-sm font-semibold text-slate-100 break-words leading-snug min-h-[2.5rem] flex items-center">
            {isGeocoding ? (
              <span className="flex items-center gap-2 text-slate-300">
                <Loader2 className="w-4 h-4 animate-spin text-[#00B050]" />
                {t.detectingAddress}
              </span>
            ) : (
              pendingPickedPoint.address
            )}
          </div>

          {/* Full-width Confirm Button */}
          <button
            type="button"
            disabled={isGeocoding}
            onClick={() => {
              if (pendingPickedPoint && onMapPointPicked) {
                onMapPointPicked(pendingPickedPoint);
                if (pickedPointMarkerRef.current) {
                  pickedPointMarkerRef.current.remove();
                  pickedPointMarkerRef.current = null;
                }
                setPendingPickedPoint(null);
              }
            }}
            className="w-full py-3 mt-3 bg-[#00B050] hover:bg-[#009643] text-white text-xs sm:text-sm font-semibold rounded-xl transition-all shadow-md active:scale-98 flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
          >
            <Check className="w-4 h-4" />
            <span>{t.confirmThisPoint}</span>
          </button>
        </div>
      )}

      {/* Floating Active Booking Card matching Figma #4161:4078 */}
      {!isPickingMapPoint && activeBooking && (
        <div className="absolute bottom-14 left-3 right-3 z-20 pointer-events-auto">
          <div
            onClick={() => onOpenVenue(activeBooking)}
            className="bg-background rounded-xl px-3.5 py-2.5 shadow-md border border-primary flex items-center justify-between gap-2 cursor-pointer hover:bg-emerald-tint/40 active:scale-[0.99] transition-all animate-fade-in"
          >
            <div className="space-y-1 min-w-0 flex-1">
              <div className="flex items-center gap-1.5 flex-wrap">
                <Badge variant="secondary" className="rounded-full px-2 py-0.5 text-[11px] font-normal border-0">
                  {getSportIcon(activeBooking.sport || (activeBooking as any).pickupLobby?.sportType || (activeBooking as any).sportType)}{' '}
                  {getSportLabel(activeBooking.sport || (activeBooking as any).pickupLobby?.sportType || (activeBooking as any).sportType, undefined, lang)}
                </Badge>
                <Badge className="rounded-full px-2 py-0.5 text-[11px] font-medium bg-mint-surface text-brand-dark border-0 gap-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-primary animate-pulse" />
                  <span>{activeBooking.lobbyId ? t.lobbyOngoing : t.activeBooking}</span>
                </Badge>
              </div>
              <h3 className="text-sm font-semibold text-foreground leading-tight truncate">
                {activeBooking.venueTitle}
              </h3>
              <p className="text-xs text-muted-foreground truncate">
                {formatDateDDMMYYYY(activeBooking.date)}, {activeBooking.timeSlot}
              </p>
            </div>
            <div className="shrink-0 flex items-center gap-0.5 text-xs font-medium text-brand-dark">
              <span>{t.goToBookingShort}</span>
              <ChevronRight className="w-4 h-4" />
            </div>
          </div>
        </div>
      )}

      {/* Floating Upcoming/Waiting Booking Card matching Figma #4161:4078 */}
      {!isPickingMapPoint && !activeBooking && upcomingBooking && (
        <div className="absolute bottom-14 left-3 right-3 z-20 pointer-events-auto">
          <div
            onClick={() => onOpenVenue(upcomingBooking)}
            className="bg-background rounded-xl px-3.5 py-2.5 shadow-md border border-primary flex items-center justify-between gap-2 cursor-pointer hover:bg-emerald-tint/40 active:scale-[0.99] transition-all animate-fade-in"
          >
            <div className="space-y-1 min-w-0 flex-1">
              <div className="flex items-center gap-1.5 flex-wrap">
                <Badge variant="secondary" className="rounded-full px-2 py-0.5 text-[11px] font-normal border-0">
                  {getSportIcon(upcomingBooking.sport || (upcomingBooking as any).pickupLobby?.sportType || (upcomingBooking as any).sportType)}{' '}
                  {getSportLabel(upcomingBooking.sport || (upcomingBooking as any).pickupLobby?.sportType || (upcomingBooking as any).sportType, undefined, lang)}
                </Badge>
                <Badge className="rounded-full px-2 py-0.5 text-[11px] font-medium bg-mint-surface text-brand-dark border-0">
                  {upcomingBooking.lobbyId ? t.lobbyUpcoming : t.upcomingBooking}
                </Badge>
              </div>
              <h3 className="text-sm font-semibold text-foreground leading-tight truncate">
                {upcomingBooking.venueTitle}
              </h3>
              <p className="text-xs text-muted-foreground truncate">
                {formatDateDDMMYYYY(upcomingBooking.date)}, {upcomingBooking.timeSlot}
              </p>
            </div>
            <div className="shrink-0 flex items-center gap-0.5 text-xs font-medium text-brand-dark">
              <span>{t.goToBookingShort}</span>
              <ChevronRight className="w-4 h-4" />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
