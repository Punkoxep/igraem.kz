import {
  PickupLobby,
  LobbyMessage,
  InAppNotification,
  Team,
  Tournament,
  TournamentMatch,
  TournamentApplication,
  PublicCity,
  ActiveRestriction,
  MyReliabilityData,
  PublicUserReliabilityData,
  CommunitySpot,
  CommunitySpotDetail,
  CommunitySpotReportReason,
  NearbyCommunitySpot,
} from '../types';
import { translations } from '../i18n/translations';
import { formatTemplate, getActiveLanguage, localizeApiError } from '../i18n/helpers';

const API_BASE_URL = '/api/v1';
const DEFAULT_REQUEST_TIMEOUT_MS = 20_000;

export type TransientErrorCode =
  | 'NETWORK_OFFLINE'
  | 'REQUEST_TIMEOUT'
  | 'SERVICE_UNAVAILABLE'
  | 'SERVER_ERROR';

export const SERVICE_STATUS_EVENT = 'igraem:service-status';

export interface ServiceStatusEventDetail {
  status: 'unavailable' | 'ok';
  code?: TransientErrorCode;
  statusCode?: number;
  startedAt: number;
}

export interface ApiRequestOptions extends RequestInit {
  timeoutMs?: number;
}

function isProxyUnavailableStatus(status: number): boolean {
  return status === 502 || status === 503 || status === 504 || (status >= 520 && status <= 530);
}

function looksLikeHtmlProxyResponse(contentType: string, bodyText: string): boolean {
  if (contentType.includes('text/html')) return true;
  return /<!doctype\s+html|<html\b|<head\b|cloudflare|origin dns|bad gateway|gateway time-?out|service unavailable/i.test(
    bodyText
  );
}

function emitServiceStatus(
  status: 'unavailable' | 'ok',
  code?: TransientErrorCode,
  statusCode?: number,
  startedAt = Date.now()
) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent<ServiceStatusEventDetail>(SERVICE_STATUS_EVENT, {
      detail: { status, code, statusCode, startedAt },
    })
  );
}

function createTransientApiError(code: TransientErrorCode, status = 0): Error {
  const lang = getActiveLanguage();
  const ut = translations[lang].utils;
  const message =
    code === 'NETWORK_OFFLINE'
      ? ut.networkOffline
      : code === 'REQUEST_TIMEOUT'
      ? ut.requestTimeout
      : code === 'SERVICE_UNAVAILABLE'
      ? ut.serviceUnavailable
      : ut.serverErrorGeneric;

  const err: any = new Error(message);
  err.code = code;
  err.status = status;
  err.isTransient = true;
  return err;
}

export interface UserBanInfo {
  id?: string;
  ground_id?: string | null;
  reason?: string;
  banned_until: string;
}

export interface UserProfile {
  id: string;
  iin: string;
  phone_number: string;
  full_name: string;
  email?: string;
  avatar_url?: string | null;
  role: string;
  roles?: string[];
  birth_date?: string;
  gender?: string;
  is_blocked?: boolean;
  is_banned?: boolean;
  banned_until?: string | null;
  userBans?: UserBanInfo[];
  notify_30min?: boolean;
  push_subscription?: string | null;
  reliability_score?: number;
  rating?: number;
  games_attended?: number;
  games_missed?: number;
  late_cancels?: number;
  is_newbie?: boolean;
  lobby_cooldown_until?: string | null;
  active_restriction?: ActiveRestriction | null;
}

export interface AuthResponse {
  success: boolean;
  message?: string;
  data?: {
    token: string;
    user: UserProfile;
  };
}

export interface SportEvent {
  id: string;
  title: string;
  organization?: string | null;
  description?: string | null;
  banner_url?: string | null;
  logo_url?: string | null;
  contact_name: string;
  contact_phone: string;
  date: string;
  start_time: string;
  end_time: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'COMPLETED';
  invite_code: string;
  ground_id: string;
  ground?: any;
  organizer_id: string;
  organizer?: {
    id: string;
    full_name: string;
    phone_number?: string;
    avatar_url?: string | null;
    email?: string | null;
  };
  participants?: Array<{
    id: string;
    event_id: string;
    user_id: string;
    joined_at: string;
    user: {
      id: string;
      full_name: string;
      phone_number?: string;
      avatar_url?: string | null;
      email?: string | null;
    };
  }>;
  _count?: {
    participants: number;
  };
  created_at?: string;
  updated_at?: string;
}

class ApiService {
  private token: string | null = null;

  constructor() {
    this.token = localStorage.getItem('token');
  }

  public setToken(token: string | null) {
    this.token = token;
    if (token) {
      localStorage.setItem('token', token);
    } else {
      localStorage.removeItem('token');
    }
  }

  public getToken(): string | null {
    return this.token || localStorage.getItem('token');
  }

  private async request<T>(endpoint: string, options: ApiRequestOptions = {}): Promise<T> {
    const url = `${API_BASE_URL}${endpoint}`;
    const token = this.getToken();
    const { timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS, signal: externalSignal, ...fetchOptions } = options;

    const headers: Record<string, string> = {
      'Cache-Control': 'no-cache, no-store, must-revalidate',
      'Pragma': 'no-cache',
      'Expires': '0',
      ...(fetchOptions.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
      ...(fetchOptions.headers as Record<string, string>),
    };

    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }

    const controller = new AbortController();
    const requestStartedAt = Date.now();
    let timedOut = false;
    const timeoutId =
      timeoutMs > 0
        ? setTimeout(() => {
            timedOut = true;
            controller.abort();
          }, timeoutMs)
        : null;

    const handleExternalAbort = () => controller.abort();
    if (externalSignal) {
      if (externalSignal.aborted) {
        controller.abort();
      } else {
        externalSignal.addEventListener('abort', handleExternalAbort, { once: true });
      }
    }

    let response: Response;
    try {
      response = await fetch(url, {
        ...fetchOptions,
        cache: 'no-store',
        headers,
        signal: controller.signal,
      });
    } catch (fetchErr: any) {
      if (timedOut || fetchErr?.name === 'AbortError') {
        emitServiceStatus('unavailable', 'REQUEST_TIMEOUT');
        throw createTransientApiError('REQUEST_TIMEOUT', 0);
      }

      const isOffline =
        (typeof navigator !== 'undefined' && navigator.onLine === false) ||
        fetchErr instanceof TypeError ||
        /failed to fetch|load failed|networkerror|network request failed/i.test(
          fetchErr?.message || ''
        );

      if (isOffline) {
        emitServiceStatus('unavailable', 'NETWORK_OFFLINE');
        throw createTransientApiError('NETWORK_OFFLINE', 0);
      }

      emitServiceStatus('unavailable', 'NETWORK_OFFLINE');
      throw createTransientApiError('NETWORK_OFFLINE', 0);
    } finally {
      if (timeoutId !== null) clearTimeout(timeoutId);
      if (externalSignal) externalSignal.removeEventListener('abort', handleExternalAbort);
    }

    if (isProxyUnavailableStatus(response.status)) {
      emitServiceStatus('unavailable', 'SERVICE_UNAVAILABLE', response.status);
      throw createTransientApiError('SERVICE_UNAVAILABLE', response.status);
    }

    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    let data: any;

    if (contentType.includes('application/json')) {
      try {
        data = await response.json();
      } catch {
        const lang = getActiveLanguage();
        const ut = translations[lang].utils;
        if (!response.ok) {
          if (response.status >= 500) {
            const code: TransientErrorCode =
              response.status === 500 ? 'SERVER_ERROR' : 'SERVICE_UNAVAILABLE';
            if (code === 'SERVICE_UNAVAILABLE') {
              emitServiceStatus('unavailable', code, response.status);
            }
            throw createTransientApiError(code, response.status);
          }
          const err: any = new Error(formatTemplate(ut.serverErrorStatus, { status: response.status }));
          err.status = response.status;
          throw err;
        }
        throw new Error(ut.parseResponseError);
      }
    } else {
      const rawText = await response.text();
      if (!response.ok || looksLikeHtmlProxyResponse(contentType, rawText)) {
        if (looksLikeHtmlProxyResponse(contentType, rawText)) {
          emitServiceStatus('unavailable', 'SERVICE_UNAVAILABLE', response.status);
          throw createTransientApiError('SERVICE_UNAVAILABLE', response.status);
        }
        if (response.status === 500) {
          throw createTransientApiError('SERVER_ERROR', 500);
        }
        const lang = getActiveLanguage();
        const ut = translations[lang].utils;
        const err: any = new Error(
          response.status === 404
            ? ut.resourceNotFound404
            : formatTemplate(ut.serverErrorStatus, { status: response.status })
        );
        err.status = response.status;
        throw err;
      }
      data = { success: true, text: rawText };
    }

    if (!response.ok) {
      const lang = getActiveLanguage();
      const ut = translations[lang].utils;
      const rawMsg = data?.message || data?.error;

      if (response.status === 500 && (!rawMsg || typeof rawMsg !== 'string' || !rawMsg.trim())) {
        throw createTransientApiError('SERVER_ERROR', 500);
      }

      const err: any = new Error(
        localizeApiError(rawMsg, lang, formatTemplate(ut.serverErrorStatus, { status: response.status }))
      );
      err.data = data;
      err.status = response.status;
      if (data?.code) err.code = data.code;
      err.error = data?.error;
      err.reason = data?.reason;
      err.blocked_until = data?.blocked_until;
      err.scope = data?.scope;
      err.required_score = data?.required_score;
      err.required_rating = data?.required_rating;
      err.current_score = data?.current_score;
      err.current_rating = data?.current_rating;
      err.field = data?.field;
      err.retry_after_seconds = data?.retry_after_seconds;
      throw err;
    }

    emitServiceStatus('ok', undefined, response.status, requestStartedAt);
    return data as T;
  }

  // --- Auth APIs ---
  public async login(phoneOrIin: string | { phone_or_iin?: string; phoneOrIin?: string; password?: string }, password?: string): Promise<AuthResponse> {
    const payload = typeof phoneOrIin === 'string'
      ? { phone_or_iin: phoneOrIin, password: password || '123456' }
      : phoneOrIin;

    const res = await this.request<AuthResponse>('/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (res.data?.token) {
      this.setToken(res.data.token);
    }
    return res;
  }

  public async register(data: {
    iin?: string;
    phone?: string;
    phone_number?: string;
    full_name?: string;
    fullName?: string;
    email?: string;
    password?: string;
    confirmPassword?: string;
    [key: string]: any;
  }): Promise<AuthResponse> {
    const payload = {
      iin: data.iin,
      phone_number: data.phone_number || data.phone,
      full_name: data.full_name || data.fullName,
      email: data.email,
      password: data.password || '123456a',
      confirmPassword: data.confirmPassword || data.password || '123456a',
    };

    const res = await this.request<AuthResponse>('/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (res.data?.token) {
      this.setToken(res.data.token);
    }
    return res;
  }

  public async completeProfile(data: {
    fullName: string;
    iin: string;
    email: string;
    phone: string;
    password?: string;
  }): Promise<AuthResponse> {
    const res = await this.request<AuthResponse>('/auth/complete-profile', {
      method: 'POST',
      body: JSON.stringify(data),
    });
    if (res.data?.token) {
      this.setToken(res.data.token);
    }
    return res;
  }

  public async forgotPassword(email: string): Promise<{ success: boolean; message: string }> {
    return this.request<{ success: boolean; message: string }>('/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify({ email }),
    });
  }

  public async resetPassword(token: string, newPassword: string, confirmPassword?: string): Promise<{ success: boolean; message: string }> {
    return this.request<{ success: boolean; message: string }>('/auth/reset-password', {
      method: 'POST',
      body: JSON.stringify({ token, newPassword, confirmPassword }),
    });
  }

  public async sendEmailVerification(email: string): Promise<{ success: boolean; message: string }> {
    return this.request<{ success: boolean; message: string }>('/user/send-email-verification', {
      method: 'POST',
      body: JSON.stringify({ email }),
    });
  }

  public async verifyEmail(code: string): Promise<{ success: boolean; email?: string; message: string; data?: { user: UserProfile } }> {
    return this.request<{ success: boolean; email?: string; message: string; data?: { user: UserProfile } }>('/user/verify-email', {
      method: 'POST',
      body: JSON.stringify({ code }),
    });
  }

  public async googleAuth(credential: string): Promise<AuthResponse> {
    const res = await this.request<AuthResponse>('/auth/google', {
      method: 'POST',
      body: JSON.stringify({ credential }),
    });
    if (res.data?.token) {
      this.setToken(res.data.token);
    }
    return res;
  }

  public async updateIin(iin: string): Promise<{ success: boolean; message?: string; data?: { user: UserProfile } }> {
    return this.request<{ success: boolean; message?: string; data?: { user: UserProfile } }>('/user/iin', {
      method: 'PATCH',
      body: JSON.stringify({ iin }),
    });
  }

  public async getMe(): Promise<{ success: boolean; data: UserProfile }> {
    return this.request<{ success: boolean; data: UserProfile }>('/auth/me');
  }

  // --- Cities & Grounds APIs ---
  public async getCities(): Promise<{ success: boolean; data: PublicCity[] }> {
    return this.request('/cities');
  }

  public async getGrounds(params?: { cityId?: string; city?: string }): Promise<{ success: boolean; data: any[] }> {
    const query = new URLSearchParams();
    if (params?.cityId) query.set('cityId', params.cityId);
    if (params?.city) query.set('city', params.city);
    const qs = query.toString();
    return this.request(qs ? `/grounds?${qs}` : '/grounds');
  }

  public async getAvailableGrounds(params?: {
    date?: string;
    slots?: string[];
    sport?: string;
    city?: string;
  }): Promise<{
    success: boolean;
    date: string;
    slots: string[];
    total: number;
    totalChecked: number;
    data: any[];
    availableGroundIds: string[];
    unavailableGroundIds: string[];
  }> {
    const query = new URLSearchParams();
    if (params?.date) query.set('date', params.date);
    if (params?.slots && params.slots.length > 0) query.set('slots', params.slots.join(','));
    if (params?.sport && params.sport !== 'all') query.set('sport', params.sport);
    if (params?.city) query.set('city', params.city);

    const qs = query.toString();
    return this.request(`/grounds/available${qs ? `?${qs}` : ''}`);
  }

  // --- Bookings APIs ---
  public async createBooking(payload: {
    ground_id: string;
    booking_date: string;
    start_time: string;
    end_time: string;
    is_looking_for_players?: boolean;
    needed_players_count?: number;
    auto_approve_players?: boolean;
  }): Promise<{ success: boolean; message?: string; data?: any }> {
    return this.request('/bookings', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  public async getMyBookings(): Promise<{ success: boolean; data: any }> {
    return this.request('/bookings/my');
  }

  public async getMyActiveBookings(): Promise<{ success: boolean; data: any[] }> {
    return this.request('/bookings/my-active');
  }

  public async cancelBooking(
    bookingId: string,
    coords?: { latitude?: number; longitude?: number }
  ): Promise<{ success: boolean; message?: string; doorUnlocked?: boolean }> {
    return this.request(`/bookings/${bookingId}/cancel`, {
      method: 'POST',
      ...(coords && coords.latitude !== undefined && coords.longitude !== undefined
        ? { body: JSON.stringify(coords) }
        : {}),
    });
  }

  public async completeBooking(
    bookingId: string,
    coords?: { latitude?: number; longitude?: number }
  ): Promise<{ success: boolean; message?: string; doorUnlocked?: boolean; data?: any }> {
    return this.request(`/bookings/${bookingId}/complete`, {
      method: 'POST',
      ...(coords && coords.latitude !== undefined && coords.longitude !== undefined
        ? { body: JSON.stringify(coords) }
        : {}),
    });
  }

  public async leaveBooking(bookingId: string): Promise<{ success: boolean; message?: string; data?: any }> {
    return this.request(`/bookings/${bookingId}/leave`, {
      method: 'POST',
    });
  }

  public async extendBooking(bookingId: string): Promise<{ success: boolean; message?: string; data?: any }> {
    return this.request(`/bookings/${bookingId}/extend`, {
      method: 'POST',
    });
  }

  public async getGroundBookings(groundId: string, date: string): Promise<{ success: boolean; data: any[] }> {
    return this.request(`/bookings/occupied?groundId=${encodeURIComponent(groundId)}&date=${encodeURIComponent(date)}&_t=${Date.now()}`, {
      method: 'GET',
    });
  }

  // --- Join Requests APIs ---
  public async getOpenMatchmaking(): Promise<{ success: boolean; data: any[] }> {
    return this.request('/bookings/open-matchmaking', { method: 'GET' });
  }

  public async getOpenMatchmakingGames(): Promise<{ success: boolean; data: any[] }> {
    return this.getOpenMatchmaking();
  }

  public async createJoinRequest(bookingId: string): Promise<{ success: boolean; message?: string; data?: any }> {
    return this.requestJoinSlot(bookingId);
  }

  public async requestJoinMatchmaking(bookingId: string): Promise<{ success: boolean; message?: string; data?: any }> {
    return this.requestJoinSlot(bookingId);
  }

  public async requestJoinSlot(bookingId: string): Promise<{ success: boolean; message?: string; data?: any }> {
    return this.request('/join-requests', {
      method: 'POST',
      body: JSON.stringify({ booking_id: bookingId, bookingId }),
    });
  }

  public async getMyJoinRequests(): Promise<{ success: boolean; data: any[] }> {
    return this.request('/join-requests/my', { method: 'GET' });
  }

  public async getHostRequests(): Promise<{ success: boolean; data: any[] }> {
    return this.request('/join-requests/incoming', { method: 'GET' });
  }

  public async approveJoinRequest(requestId: string): Promise<{ success: boolean; message?: string; data?: any }> {
    return this.request(`/join-requests/${requestId}/approve`, {
      method: 'PATCH',
    });
  }

  public async rejectJoinRequest(requestId: string): Promise<{ success: boolean; message?: string; data?: any }> {
    return this.request(`/join-requests/${requestId}/reject`, {
      method: 'PATCH',
    });
  }

  public async getBookingParticipants(bookingId: string): Promise<{
    success: boolean;
    data: {
      bookingId: string;
      organizer: {
        id: string;
        fullName: string;
        phone?: string;
        avatar?: string | null;
        isCurrentUser?: boolean;
      };
      creator?: {
        id: string;
        fullName: string;
        phone?: string;
        avatar?: string | null;
        isCurrentUser?: boolean;
      };
      participants: Array<{
        id: string;
        userId?: string;
        fullName: string;
        phone?: string;
        avatar?: string | null;
        status?: string;
        isCurrentUser?: boolean;
      }>;
      totalCount: number;
    };
  }> {
    return this.request(`/bookings/${bookingId}/participants`);
  }

  // --- Locks / Access Control APIs ---
  public async unlockDoor(payload: {
    bookingId?: string;
    booking_id?: string;
    qrCode?: string;
    qr_code_token?: string;
    latitude?: number;
    longitude?: number;
    userLatitude?: number;
    userLongitude?: number;
  }): Promise<{ success: boolean; message?: string; data?: any; doorUnlocked?: boolean }> {
    return this.request('/locks/unlock', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  public async adminForceUnlock(payload?: { groundId?: string }): Promise<{
    success: boolean;
    message?: string;
    doorUnlocked?: boolean;
    mode?: string;
    reason?: string;
    simulated?: boolean;
    data?: any;
  }> {
    return this.request('/admin/locks/force-unlock', {
      method: 'POST',
      body: JSON.stringify(payload || {}),
    });
  }

  public async getLockStatus(lockId?: string): Promise<{
    success: boolean;
    lockId: number | string;
    name: string;
    isOnline: boolean;
    electricQuantity: number;
    state: string;
    wifiGateway: string;
    lastSync: string;
    data?: any;
  }> {
    return this.request(lockId ? `/admin/locks/${encodeURIComponent(lockId)}/status` : '/admin/locks/status');
  }

  // --- Notifications & Web Push APIs ---
  public async getVapidPublicKey(): Promise<{ success: boolean; publicKey: string }> {
    return this.request('/notifications/vapid-key');
  }

  public async getNotificationStatus(): Promise<{ success: boolean; data: { notify_30min: boolean; hasSubscription: boolean } }> {
    return this.request('/notifications/status');
  }

  public async subscribePushNotifications(payload: { subscription: any; notify30min?: boolean }): Promise<{ success: boolean; message?: string; data?: any }> {
    return this.request('/notifications/subscribe', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  public async toggleReminders(enabled: boolean): Promise<{ success: boolean; message?: string; data?: any }> {
    return this.request('/notifications/toggle-reminders', {
      method: 'POST',
      body: JSON.stringify({ enabled }),
    });
  }

  public async unsubscribePushNotifications(endpoint?: string): Promise<{ success: boolean; message?: string }> {
    return this.request('/notifications/unsubscribe', {
      method: 'POST',
      body: JSON.stringify({ endpoint }),
    });
  }

  public async sendTestPush(): Promise<{ success: boolean; message?: string; data?: any }> {
    return this.request('/notifications/test-push', {
      method: 'POST',
    });
  }

  // --- Issues & Complaints APIs ---
  public async createIssueReport(payload: {
    message: string;
    groundId?: string;
    ground_id?: string;
    bookingId?: string;
    booking_id?: string;
  }): Promise<{ success: boolean; message?: string; data?: any }> {
    return this.request('/issues', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  public async getAdminIssues(filters?: {
    status?: string;
    ground_id?: string;
    search?: string;
  }): Promise<{ success: boolean; message?: string; data: any[]; metrics?: any }> {
    const params = new URLSearchParams();
    if (filters?.status) params.append('status', filters.status);
    if (filters?.ground_id) params.append('ground_id', filters.ground_id);
    if (filters?.search) params.append('search', filters.search);
    const query = params.toString() ? `?${params.toString()}` : '';
    return this.request(`/admin/issues${query}`);
  }

  public async updateAdminIssueStatus(
    issueId: string,
    status: 'NEW' | 'IN_PROGRESS' | 'RESOLVED'
  ): Promise<{ success: boolean; message?: string; data?: any }> {
    return this.request(`/admin/issues/${issueId}`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
  }

  public async replyToIssue(
    issueId: string,
    payload: { replyText: string; status?: 'NEW' | 'IN_PROGRESS' | 'RESOLVED' | string }
  ): Promise<{ success: boolean; message?: string; data?: any }> {
    return this.request(`/admin/issues/${issueId}/reply`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  public async getUnreadIssueReplies(): Promise<{ success: boolean; data: any[] }> {
    return this.request('/reports/unread-replies');
  }

  public async markIssueReplyRead(issueId: string): Promise<{ success: boolean; message?: string }> {
    return this.request(`/reports/${issueId}/mark-reply-read`, {
      method: 'PATCH',
    });
  }

  // --- Events & Tournaments APIs ---
  public async applyForEvent(payload: {
    title: string;
    organization?: string;
    description?: string;
    banner_url?: string;
    logo_url?: string;
    contact_name: string;
    contact_phone: string;
    ground_id: string;
    date: string;
    start_time: string;
    end_time: string;
  }): Promise<{ success: boolean; message?: string; data?: SportEvent }> {
    return this.request('/events/apply', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  public async getGroundEvents(
    groundId: string,
    date?: string
  ): Promise<{ success: boolean; data: SportEvent[] }> {
    const query = date ? `?date=${date}` : '';
    return this.request(`/events/ground/${groundId}${query}`);
  }

  public async getApprovedEvents(
    date?: string
  ): Promise<{ success: boolean; data: SportEvent[] }> {
    const query = date ? `?date=${date}` : '';
    return this.request(`/events/approved${query}`);
  }

  public async getEventById(
    id: string
  ): Promise<{ success: boolean; message?: string; data: SportEvent }> {
    return this.request(`/events/${id}`);
  }

  public async joinEventByCode(
    id: string,
    code: string
  ): Promise<{ success: boolean; message?: string; data?: any }> {
    return this.request(`/events/${id}/join`, {
      method: 'POST',
      body: JSON.stringify({ code }),
    });
  }

  public async getMyOrganizedEvents(): Promise<{ success: boolean; data: SportEvent[] }> {
    return this.request('/events/my/organized');
  }

  public async getMyParticipatingEvents(): Promise<{ success: boolean; data: SportEvent[] }> {
    return this.request('/events/my/participating');
  }

  public async getAdminEvents(filters?: {
    status?: string;
    page?: number;
    limit?: number;
  }): Promise<{
    success: boolean;
    data: SportEvent[];
    message?: string;
    counts?: { total: number; pending: number; approved: number; rejected: number; completed: number };
    pagination?: { total: number; page: number; limit: number; totalPages: number };
  }> {
    const params = new URLSearchParams();
    if (filters?.status) params.append('status', filters.status);
    if (filters?.page) params.append('page', String(filters.page));
    if (filters?.limit) params.append('limit', String(filters.limit));
    const query = params.toString() ? `?${params.toString()}` : '';
    return this.request(`/admin/events${query}`);
  }

  public async updateAdminEvent(
    id: string,
    data: Partial<SportEvent> & { ground_id?: string }
  ): Promise<{ success: boolean; message?: string; data?: SportEvent }> {
    return this.request(`/admin/events/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
  }

  public async removeAdminEventParticipant(
    eventId: string,
    userId: string
  ): Promise<{ success: boolean; message?: string }> {
    return this.request(`/admin/events/${eventId}/participants/${userId}`, {
      method: 'DELETE',
    });
  }

  public async unlockEventLock(payload: string | {
    eventId: string;
    groundId?: string;
    latitude?: number;
    longitude?: number;
  }): Promise<{ success: boolean; message?: string; doorUnlocked?: boolean }> {
    const body = typeof payload === 'string' 
      ? { event_id: payload } 
      : {
          event_id: payload.eventId,
          ground_id: payload.groundId,
          latitude: payload.latitude,
          longitude: payload.longitude,
        };
    return this.request('/locks/open', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  // ==========================================
  // Pickup Games / Matchmaking Methods
  // ==========================================

  public async getLobbies(filters?: {
    sportType?: string;
    skillLevel?: string;
    onlyAvailable?: boolean;
    date?: string;
    groundId?: string;
  }): Promise<{ success: boolean; data: PickupLobby[]; message?: string }> {
    const params = new URLSearchParams();
    if (filters?.sportType) params.append('sportType', filters.sportType);
    if (filters?.skillLevel) params.append('skillLevel', filters.skillLevel);
    if (filters?.onlyAvailable !== undefined) params.append('onlyAvailable', String(filters.onlyAvailable));
    if (filters?.date) params.append('date', filters.date);
    if (filters?.groundId) params.append('groundId', filters.groundId);
    const query = params.toString() ? `?${params.toString()}` : '';
    return this.request(`/lobbies${query}`);
  }

  public async getMyLobbies(): Promise<{ success: boolean; data: PickupLobby[]; message?: string }> {
    return this.request('/lobbies/my');
  }

  public async getLobbyById(id: string): Promise<{ success: boolean; data: PickupLobby; message?: string }> {
    return this.request(`/lobbies/${id}`);
  }

  public async createLobby(payload: {
    sportType: string;
    customSportName?: string | null;
    title: string;
    description?: string;
    skillLevel: string;
    groundId?: string | null;
    community_spot_id?: string | null;
    customLat?: number | null;
    customLng?: number | null;
    customAddress?: string | null;
    startTime: string;
    endTime: string;
    targetPlayers: number;
    min_reliability?: number;
  }): Promise<{ success: boolean; data?: PickupLobby; inviteLink?: string; message?: string }> {
    return this.request('/lobbies', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  public async joinLobbyByInvite(inviteCode: string): Promise<{
    success: boolean;
    message?: string;
    data?: PickupLobby;
    isWaitlist?: boolean;
  }> {
    return this.request(`/lobbies/invite/${inviteCode}`, {
      method: 'POST',
    });
  }

  public async requestJoinLobby(id: string): Promise<{ success: boolean; message?: string; data?: any }> {
    return this.request(`/lobbies/${id}/request`, {
      method: 'POST',
    });
  }

  public async respondLobbyParticipant(
    lobbyId: string,
    userId: string,
    action: 'APPROVE' | 'REJECT' | 'APPROVED' | 'REJECTED'
  ): Promise<{ success: boolean; message?: string; data?: any }> {
    const status = action === 'APPROVE' || action === 'APPROVED' ? 'APPROVED' : 'REJECTED';
    return this.request(`/lobbies/${lobbyId}/participants/${userId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ status, action }),
    });
  }

  public async cancelLobby(id: string): Promise<{ success: boolean; message?: string }> {
    return this.request(`/lobbies/${id}/cancel`, {
      method: 'POST',
    });
  }

  public async verifyLobbyGame(
    id: string,
    attendance: Record<string, 'ATTENDED' | 'ABSENT'>
  ): Promise<{ success: boolean; message?: string; data?: any }> {
    return this.request(`/lobbies/${id}/verify`, {
      method: 'POST',
      body: JSON.stringify({ isGameVerified: true, attendance }),
    });
  }

  public async reportOrganizerNoShow(
    lobbyId: string,
    reason?: string
  ): Promise<{
    success: boolean;
    message?: string;
    data?: { reportCount: number; thresholdReached: boolean; organizerPenalized: boolean };
  }> {
    return this.request(`/lobbies/${lobbyId}/report-organizer-noshow`, {
      method: 'POST',
      body: JSON.stringify({ ...(reason ? { reason } : {}) }),
    });
  }

  // ==========================================
  // Player Reliability Methods
  // ==========================================

  public async getMyReliability(): Promise<{
    success: boolean;
    data?: MyReliabilityData;
    message?: string;
  }> {
    return this.request('/reliability/me');
  }

  public async getUserReliability(userId: string): Promise<{
    success: boolean;
    data?: PublicUserReliabilityData;
    message?: string;
  }> {
    return this.request(`/users/${userId}/reliability`);
  }

  public async disputeAttendanceReview(
    reviewId: string,
    reason: string
  ): Promise<{ success: boolean; message?: string; data?: any }> {
    return this.request(`/reliability/reviews/${reviewId}/dispute`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    });
  }

  // ==========================================
  // Community Spots Methods
  // ==========================================

  public async getCommunitySpots(params?: {
    city_id?: string;
    sport?: string;
  }): Promise<{ success: boolean; data: CommunitySpot[]; message?: string }> {
    const queryParams = new URLSearchParams();
    if (params?.city_id) queryParams.append('city_id', params.city_id);
    if (params?.sport && params.sport !== 'all') queryParams.append('sport', params.sport);
    const qs = queryParams.toString() ? `?${queryParams.toString()}` : '';
    return this.request(`/community-spots${qs}`);
  }

  public async getNearbyCommunitySpots(
    lat: number,
    lng: number,
    radius = 60
  ): Promise<{ success: boolean; data: NearbyCommunitySpot[]; message?: string }> {
    const qs = new URLSearchParams({
      lat: String(lat),
      lng: String(lng),
      radius: String(radius),
    }).toString();
    return this.request(`/community-spots/nearby?${qs}`);
  }

  public async getCommunitySpotById(
    id: string
  ): Promise<{ success: boolean; data?: CommunitySpotDetail; message?: string }> {
    return this.request(`/community-spots/${id}`);
  }

  public async createCommunitySpot(payload: {
    name: string;
    description?: string;
    address?: string;
    lat: number;
    lng: number;
    sports: string[];
    city_id?: string;
  }): Promise<{ success: boolean; data?: CommunitySpot; message?: string }> {
    return this.request('/community-spots', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  public async updateCommunitySpot(
    id: string,
    payload: { name?: string; description?: string; sports?: string[] }
  ): Promise<{ success: boolean; data?: CommunitySpot; message?: string }> {
    return this.request(`/community-spots/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  }

  public async deleteCommunitySpot(
    id: string
  ): Promise<{ success: boolean; message?: string; data?: { id: string; status: string } }> {
    return this.request(`/community-spots/${id}`, {
      method: 'DELETE',
    });
  }

  public async reportCommunitySpot(
    id: string,
    payload: { reason: CommunitySpotReportReason; comment?: string }
  ): Promise<{
    success: boolean;
    message?: string;
    data?: { reportsCount: number; hidden: boolean };
  }> {
    return this.request(`/community-spots/${id}/report`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  public async getLobbyMessages(
    id: string
  ): Promise<{ success: boolean; data: LobbyMessage[]; message?: string }> {
    return this.request(`/lobbies/${id}/messages`);
  }

  public async sendLobbyMessage(
    id: string,
    text: string
  ): Promise<{ success: boolean; data?: LobbyMessage; message?: string }> {
    return this.request(`/lobbies/${id}/messages`, {
      method: 'POST',
      body: JSON.stringify({ text }),
    });
  }

  public async leaveLobby(id: string): Promise<{ success: boolean; message?: string }> {
    return this.request(`/lobbies/${id}/leave`, {
      method: 'POST',
    });
  }

  public async unlockLobbyLock(payload: {
    lobbyId: string;
    groundId?: string;
    latitude?: number;
    longitude?: number;
  }): Promise<{ success: boolean; message?: string; doorUnlocked?: boolean }> {
    return this.request('/locks/open', {
      method: 'POST',
      body: JSON.stringify({
        lobby_id: payload.lobbyId,
        ground_id: payload.groundId,
        latitude: payload.latitude,
        longitude: payload.longitude,
      }),
    });
  }

  // ==========================================
  // In-App Notifications Methods
  // ==========================================

  public async getNotifications(
    page = 1,
    limit = 20
  ): Promise<{
    success: boolean;
    data: InAppNotification[];
    unreadCount: number;
    pagination?: { total: number; page: number; limit: number; totalPages: number };
  }> {
    return this.request(`/notifications?page=${page}&limit=${limit}`);
  }

  public async markNotificationRead(id: string): Promise<{ success: boolean; message?: string }> {
    return this.request(`/notifications/${id}/read`, {
      method: 'PATCH',
    });
  }

  public async markAllNotificationsRead(): Promise<{ success: boolean; message?: string }> {
    return this.request('/notifications/read-all', {
      method: 'PATCH',
    });
  }

  // ==========================================
  // Teams & Tournament Engine Methods
  // ==========================================

  public async getTeams(sportType?: string): Promise<{ success: boolean; data: Team[] }> {
    const query = sportType && sportType !== 'all' ? `?sportType=${sportType}` : '';
    return this.request(`/teams${query}`);
  }

  public async getMyTeams(): Promise<{ success: boolean; data: Team[] }> {
    return this.request('/teams/my');
  }

  public async getTeamById(id: string): Promise<{ success: boolean; data: Team; message?: string }> {
    return this.request(`/teams/${id}`);
  }

  public async getTeamByInvite(inviteCode: string): Promise<{ success: boolean; data: Team }> {
    return this.request(`/teams/by-invite/${inviteCode}`);
  }

  public async createTeam(payload: {
    name: string;
    sportType: string;
    emblemConfig: any;
  }): Promise<{ success: boolean; data: Team; inviteLink?: string; message?: string }> {
    return this.request('/teams', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  public async joinTeamByInvite(
    inviteCode: string,
    payload: {
      jerseyNumber: number;
      role?: string;
      facePhotoData: string;
    }
  ): Promise<{ success: boolean; data: any; message?: string }> {
    return this.request(`/teams/join/${inviteCode}`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  public async removeTeamMember(teamId: string, userId: string): Promise<{ success: boolean; message?: string }> {
    return this.request(`/teams/${teamId}/roster/${userId}`, {
      method: 'DELETE',
    });
  }

  public async updateRosterMember(
    teamId: string,
    userId: string,
    payload: {
      jerseyNumber?: number;
      role?: string;
      facePhotoData?: string;
      facePhoto?: string;
    }
  ): Promise<{ success: boolean; data?: any; message?: string }> {
    return this.request(`/teams/${teamId}/roster/${userId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  }

  public async getTournaments(filters?: {
    sportType?: string;
    status?: string;
  }): Promise<{ success: boolean; data: Tournament[] }> {
    const params = new URLSearchParams();
    if (filters?.sportType && filters.sportType !== 'all') params.append('sportType', filters.sportType);
    if (filters?.status && filters.status !== 'all') params.append('status', filters.status);
    const queryString = params.toString() ? `?${params.toString()}` : '';
    return this.request(`/tournaments${queryString}`);
  }

  public async getTournamentById(id: string): Promise<{ success: boolean; data: Tournament }> {
    return this.request(`/tournaments/${id}`);
  }

  public async createTournament(payload: any): Promise<{ success: boolean; data: Tournament; message?: string }> {
    return this.request('/tournaments', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  public async updateTournament(
    id: string,
    payload: any
  ): Promise<{ success: boolean; data: Tournament; message?: string }> {
    return this.request(`/tournaments/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  }

  public async deleteTournament(id: string): Promise<{ success: boolean; message?: string }> {
    return this.request(`/tournaments/${id}`, {
      method: 'DELETE',
    });
  }

  public async manualAddTeamToTournament(
    tournamentId: string,
    payload: { teamId?: string; teamName?: string; emblemConfig?: any }
  ): Promise<{ success: boolean; data: any; message?: string }> {
    return this.request(`/tournaments/${tournamentId}/teams/manual`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  public async removeTeamFromTournament(
    tournamentId: string,
    teamId: string
  ): Promise<{ success: boolean; message?: string }> {
    return this.request(`/tournaments/${tournamentId}/teams/${teamId}`, {
      method: 'DELETE',
    });
  }

  public async getAllTeams(params?: { sportType?: string; search?: string }): Promise<{ success: boolean; data: Team[] }> {
    const searchParams = new URLSearchParams();
    if (params?.sportType && params.sportType !== 'all') searchParams.append('sportType', params.sportType);
    if (params?.search) searchParams.append('search', params.search);
    const queryString = searchParams.toString() ? `?${searchParams.toString()}` : '';
    return this.request(`/teams${queryString}`);
  }

  public async applyTournamentTeam(
    tournamentId: string,
    teamId: string
  ): Promise<{ success: boolean; data: TournamentApplication; message?: string }> {
    return this.request(`/tournaments/${tournamentId}/apply`, {
      method: 'POST',
      body: JSON.stringify({ teamId }),
    });
  }

  public async getTournamentApplications(
    tournamentId: string
  ): Promise<{ success: boolean; data: TournamentApplication[] }> {
    return this.request(`/tournaments/${tournamentId}/applications`);
  }

  public async updateTournamentApplication(
    tournamentId: string,
    appId: string,
    status: 'APPROVED' | 'REJECTED'
  ): Promise<{ success: boolean; data: any; message?: string }> {
    return this.request(`/tournaments/${tournamentId}/applications/${appId}`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
  }

  public async verifyTournamentPlayerPhoto(
    tournamentId: string,
    rosterId: string,
    verificationStatus: 'VERIFIED' | 'REJECTED',
    rejectionReason?: string
  ): Promise<{ success: boolean; data: any; message?: string }> {
    return this.request(`/tournaments/${tournamentId}/roster/${rosterId}/verify`, {
      method: 'PATCH',
      body: JSON.stringify({ verificationStatus, rejectionReason }),
    });
  }

  public async generateTournamentBracket(
    tournamentId: string
  ): Promise<{ success: boolean; data: Tournament; message?: string }> {
    return this.request(`/tournaments/${tournamentId}/generate-bracket`, {
      method: 'POST',
    });
  }

  public async getTournamentStandings(tournamentId: string): Promise<{ success: boolean; data: any[] }> {
    return this.request(`/tournaments/${tournamentId}/standings`);
  }

  public async getMatchById(matchId: string): Promise<{ success: boolean; data: TournamentMatch }> {
    return this.request(`/matches/${matchId}`);
  }

  public async handleMatchAction(
    matchId: string,
    action: string,
    payload?: any
  ): Promise<{ success: boolean; data: TournamentMatch; message?: string }> {
    return this.request(`/matches/${matchId}/action`, {
      method: 'POST',
      body: JSON.stringify({ action, payload }),
    });
  }

  public async unlockMatchDoor(payload: {
    matchId: string;
    groundId?: string;
    latitude?: number;
    longitude?: number;
  }): Promise<{ success: boolean; message?: string; doorUnlocked?: boolean }> {
    return this.request('/locks/open', {
      method: 'POST',
      body: JSON.stringify({
        match_id: payload.matchId,
        ground_id: payload.groundId,
        latitude: payload.latitude,
        longitude: payload.longitude,
      }),
    });
  }

  public async updateAvatar(avatar: string | null): Promise<{
    success: boolean;
    message?: string;
    data?: { user: UserProfile };
  }> {
    return this.request('/user/avatar', {
      method: 'PATCH',
      body: JSON.stringify({ avatarDataUrl: avatar, avatar_url: avatar }),
    });
  }
}

export const api = new ApiService();
