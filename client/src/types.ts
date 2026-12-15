export type CityName = string;

export interface PublicCity {
  id: string;
  slug: string;
  name: string;
  center_lat: number;
  center_lng: number;
  default_zoom: number;
  timezone: string;
  activeGroundsCount: number;
}

export type SportType =
  | 'all'
  | 'football'
  | 'basketball'
  | 'volleyball'
  | 'hockey'
  | 'table_tennis'
  | 'tennis'
  | 'workout'
  | 'litrbol'
  | 'dota2'
  | 'cs'
  | 'other'
  | (string & {});

export interface TimeSlot {
  id: string;
  time: string;
  isAvailable: boolean;
}

export interface Venue {
  id: string;
  title: string;
  sport: 'football' | 'basketball';
  city: CityName;
  cityId?: string | null;
  status?: string;
  lat: number;
  lng: number;
  address: string;
  rating: number;
  reviewsCount?: number;
  images: string[];
  description: string;
  amenities: string[];
  workingHours: string;
  surface: string;
  slots: TimeSlot[];
  occupiedSlots?: { id?: string; booking_date: string; start_time: string; end_time: string }[];
  isSchoolCourt?: boolean;
  schoolHoursStart?: string;
  schoolHoursEnd?: string;
  schoolDays?: string; // '5-day' | '6-day' | '7-day' | 'vacation' | 'MON_FRI' | 'MON_SAT' | 'ALL' | 'VACATION'
}

export interface ParticipantUser {
  id: string;
  userId?: string;
  fullName: string;
  phone?: string;
  avatar?: string | null;
  status?: string;
  isCurrentUser?: boolean;
}

export interface BookingParticipantsData {
  bookingId: string;
  organizer: ParticipantUser;
  creator?: ParticipantUser;
  participants: ParticipantUser[];
  totalCount: number;
}

export interface Booking {
  id: string;
  venueId: string;
  groundId?: string;
  venueTitle: string;
  sport: 'football' | 'basketball';
  city: CityName;
  address: string;
  date: string;
  timeSlot: string;
  qrCode: string;
  pinCode: string;
  status: 'upcoming' | 'active' | 'completed' | 'cancelled';
  isOpened: boolean;
  canOpenNow?: boolean;
  guests?: any[];
  isParticipant?: boolean;
  isHost?: boolean;
  guestId?: string;
  participantsCount?: number;
  hostName?: string;
  hostPhone?: string;
  host_user_id?: string;
  host_user?: {
    id: string;
    full_name: string;
    phone_number?: string;
    avatar_url?: string;
  };
  pickupLobby?: {
    id: string;
    title: string;
    status: string;
    sportType?: string;
  } | null;
  lobbyId?: string | null;
}

export type ActiveTab = 'map' | 'bookings' | 'requests' | 'tournaments' | 'favorites' | 'profile';

export type MyRequestStatus = 'pending' | 'confirmed' | 'declined';
export type IncomingRequestStatus = 'pending' | 'accepted' | 'declined';

export interface MyRequestItem {
  id: string;
  venueId: string;
  venueTitle: string;
  sport: 'football' | 'basketball';
  address: string;
  date: string;
  timeSlot: string;
  status: MyRequestStatus;
}

export interface IncomingUserRequest {
  id: string;
  userName: string;
  userPhone?: string;
  status: IncomingRequestStatus;
}

export interface VenueIncomingRequests {
  id: string;
  venueId: string;
  venueTitle: string;
  sport: 'football' | 'basketball';
  address: string;
  date: string;
  timeSlot: string;
  joinedCount?: number;
  pendingRequestsCount?: number;
  requests: IncomingUserRequest[];
}

// --- Pickup Games / Matchmaking Types ---
export type LobbyStatus = 'OPEN' | 'FULL' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED';
export type ParticipantStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'WAITLIST' | 'LEFT';
export type SkillLevel = 'ANY' | 'BEGINNER' | 'AMATEUR' | 'PRO';

export interface LobbyParticipant {
  id: string;
  lobbyId: string;
  userId: string;
  status: ParticipantStatus;
  joinedVia: string;
  attended: boolean;
  createdAt: string;
  updatedAt: string;
  user?: {
    id: string;
    full_name: string;
    phone_number?: string;
    avatar_url?: string;
  };
}

export interface LobbyMessage {
  id: string;
  lobbyId: string;
  userId: string;
  text: string;
  createdAt: string;
  user?: {
    id: string;
    full_name: string;
    avatar_url?: string;
  };
}

export interface PickupLobby {
  id: string;
  creatorId: string;
  sportType: 'football' | 'basketball' | 'volleyball' | 'tennis' | 'other' | string;
  customSportName?: string | null;
  title: string;
  description?: string;
  skillLevel: SkillLevel;
  groundId?: string | null;
  customLat?: number | null;
  customLng?: number | null;
  customAddress?: string | null;
  bookingId?: string | null;
  startTime: string;
  endTime: string;
  targetPlayers: number;
  inviteCode: string;
  status: LobbyStatus;
  isGameVerified: boolean;
  creator?: {
    id: string;
    full_name: string;
    phone_number?: string;
    avatar_url?: string;
  };
  ground?: {
    id: string;
    name: string;
    address: string;
    latitude: number;
    longitude: number;
    sport_type?: string;
    type?: string;
    qr_code_token?: string;
  } | null;
  participants: LobbyParticipant[];
  approvedCount?: number;
  spotsLeft?: number;
  createdAt: string;
  updatedAt: string;
}

export interface InAppNotification {
  id: string;
  userId: string;
  type: string;
  title: string;
  message: string;
  lobbyId?: string | null;
  teamId?: string | null;
  tournamentId?: string | null;
  isRead: boolean;
  createdAt: string;
}

export type EmblemShape = 'shield' | 'circle' | 'hexagon' | 'diamond' | 'banner' | 'star';
export type EmblemIcon = 'wolf' | 'eagle' | 'lion' | 'bolt' | 'flame' | 'crown' | 'ball' | 'trophy' | 'shield' | 'star' | 'text';

export interface TeamEmblemConfig {
  shape: EmblemShape;
  bgColor: string;
  accentColor: string;
  icon: EmblemIcon;
  initials?: string;
}

export interface TeamRosterMember {
  id: string;
  teamId: string;
  userId: string;
  role: 'CAPTAIN' | 'PLAYER' | 'GOALKEEPER';
  jerseyNumber: number;
  facePhotoData: string;
  verificationStatus: 'PENDING' | 'VERIFIED' | 'REJECTED';
  rejectionReason?: string | null;
  createdAt?: string;
  user?: {
    id: string;
    full_name: string;
    phone_number?: string;
    avatar_url?: string;
  };
}

export interface Team {
  id: string;
  name: string;
  slug: string;
  inviteCode: string;
  sportType: string;
  emblemConfig: TeamEmblemConfig;
  captainId: string;
  captain?: {
    id: string;
    full_name: string;
    phone_number?: string;
    avatar_url?: string;
  };
  roster?: TeamRosterMember[];
  applications?: any[];
  _count?: {
    roster?: number;
  };
  createdAt?: string;
}

export interface TournamentApplication {
  id: string;
  tournamentId: string;
  teamId: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  seedNumber?: number | null;
  frozenRosterJson?: any;
  createdAt: string;
  team: Team;
}

export interface TournamentMatch {
  id: string;
  tournamentId: string;
  stage: string;
  roundNumber: number;
  matchOrder: number;
  nextMatchId?: string | null;
  nextMatchSlot?: 'TEAM_A' | 'TEAM_B' | null;
  teamAId?: string | null;
  teamA?: Team | null;
  teamBId?: string | null;
  teamB?: Team | null;
  scoreA: number;
  scoreB: number;
  winnerTeamId?: string | null;
  groundId?: string | null;
  ground?: any;
  bookingId?: string | null;
  booking?: any;
  tournament?: Tournament | null;
  refereeId?: string | null;
  referee?: {
    id: string;
    full_name: string;
    phone_number?: string;
  } | null;
  startTime?: string | null;
  endTime?: string | null;
  status: 'SCHEDULED' | 'LIVE' | 'COMPLETED' | 'CANCELLED';
  matchDetails?: any;
  createdAt: string;
  updatedAt: string;
}

export interface TournamentGround {
  id: string;
  name?: string;
  title?: string;
  address: string;
  latitude?: number;
  longitude?: number;
  lat?: number;
  lng?: number;
  type?: string;
}

export interface Tournament {
  id: string;
  title: string;
  sportType: string;
  format: 'SINGLE_ELIMINATION' | 'DOUBLE_ELIMINATION' | 'ROUND_ROBIN';
  status: 'REGISTRATION' | 'SEEDED' | 'IN_PROGRESS' | 'FINISHED' | 'CANCELLED';
  maxTeams: number;
  minPlayersPerTeam: number;
  entryFee: number;
  rulesText: string;
  matchDurationMinutes: number;
  startDate: string;
  endDate: string;
  organizerId: string;
  organizer?: {
    id: string;
    full_name: string;
    phone_number?: string;
    avatar_url?: string;
  };
  groundIds: string[];
  customAddress?: string | null;
  customLat?: number | null;
  customLng?: number | null;
  startTime?: string | null;
  grounds?: TournamentGround[];
  applications?: TournamentApplication[];
  matches?: TournamentMatch[];
  standings?: any[];
  _count?: {
    applications?: number;
    matches?: number;
  };
  createdAt?: string;
  updatedAt?: string;
}
