import webpush from 'web-push';
import { prisma } from '../config/prisma';
import { ENV } from '../config/env';
import { getLocalNow, parseDateInLocalTime } from '../utils/dateUtils';

// Initialize Web Push VAPID configuration
try {
  webpush.setVapidDetails(
    ENV.VAPID_SUBJECT,
    ENV.VAPID_PUBLIC_KEY,
    ENV.VAPID_PRIVATE_KEY
  );
} catch (e: any) {
  console.warn('[NotificationService] VAPID initialization warning:', e.message);
}

const ALLOWED_PUSH_EXACT_HOSTS = new Set([
  'fcm.googleapis.com',
  'android.googleapis.com',
]);

const ALLOWED_PUSH_HOST_SUFFIXES = [
  'push.services.mozilla.com',
  'push.apple.com',
  'notify.windows.com',
  'push.samsungosp.com',
];

function isIpLiteralOrLocalHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return true;
  }
  // IPv4 literal
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) {
    return true;
  }
  // IPv6 literal
  if (host.includes(':')) {
    return true;
  }
  return false;
}

/**
 * Validates a Web Push subscription endpoint against an explicit allowlist of official push providers
 * to prevent Blind SSRF into localhost, private networks, or arbitrary external hosts.
 */
export function validatePushEndpoint(endpoint: unknown): {
  isValid: boolean;
  error?: string;
  normalizedUrl?: string;
} {
  if (typeof endpoint !== 'string' || !endpoint.trim()) {
    return { isValid: false, error: 'Отсутствует endpoint подписки Web Push' };
  }

  const trimmed = endpoint.trim();
  if (trimmed.length > 2048 || /\s/.test(trimmed)) {
    return { isValid: false, error: 'Некорректная длина или формат endpoint Web Push' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { isValid: false, error: 'Некорректный URL endpoint Web Push' };
  }

  if (parsed.protocol !== 'https:') {
    return {
      isValid: false,
      error: 'Разрешен только протокол HTTPS для endpoint Web Push',
    };
  }

  if (parsed.username || parsed.password) {
    return {
      isValid: false,
      error: 'Учетные данные в URL endpoint Web Push запрещены',
    };
  }

  if (parsed.port && parsed.port !== '443') {
    return {
      isValid: false,
      error: 'Недопустимый порт в URL endpoint Web Push',
    };
  }

  const host = parsed.hostname.toLowerCase().replace(/\.+$/, '');
  if (isIpLiteralOrLocalHost(host)) {
    return {
      isValid: false,
      error: 'Локальные адреса и IP-адреса запрещены для Web Push endpoint',
    };
  }

  const isAllowed =
    ALLOWED_PUSH_EXACT_HOSTS.has(host) ||
    ALLOWED_PUSH_HOST_SUFFIXES.some((suffix) => host === suffix || host.endsWith(`.${suffix}`));

  if (!isAllowed) {
    return {
      isValid: false,
      error: 'Недопустимый домен Web Push endpoint: разрешены только официальные push-сервисы браузеров',
    };
  }

  return { isValid: true, normalizedUrl: parsed.toString() };
}

export class NotificationService {
  /**
   * Extracts all Web Push subscriptions for a user (multi-device PushSubscription rows
   * with legacy push_subscription string fallback if no rows exist), deduplicated by endpoint.
   */
  public static extractUserPushSubscriptions(user: {
    pushSubscriptions?: Array<{ endpoint: string; p256dh: string; auth: string }>;
    push_subscription?: string | null;
  } | null | undefined): any[] {
    if (!user) return [];
    const result: any[] = [];
    const seen = new Set<string>();

    if (Array.isArray(user.pushSubscriptions) && user.pushSubscriptions.length > 0) {
      for (const s of user.pushSubscriptions) {
        if (s?.endpoint && !seen.has(s.endpoint)) {
          seen.add(s.endpoint);
          result.push({
            endpoint: s.endpoint,
            keys: { p256dh: s.p256dh, auth: s.auth },
          });
        }
      }
    }

    if (result.length === 0 && user.push_subscription) {
      try {
        const parsed = JSON.parse(user.push_subscription);
        if (parsed?.endpoint && !seen.has(parsed.endpoint)) {
          seen.add(parsed.endpoint);
          result.push(parsed);
        }
      } catch {
        // ignore invalid legacy JSON
      }
    }

    return result;
  }

  /**
   * Dispatches a Web Push payload to all pre-fetched devices of a user without extra DB queries.
   */
  public static async sendPushToUserSubscriptions(
    user: {
      pushSubscriptions?: Array<{ endpoint: string; p256dh: string; auth: string }>;
      push_subscription?: string | null;
    } | null | undefined,
    payload: {
      title: string;
      body: string;
      icon?: string;
      badge?: string;
      vibrate?: number[];
      data?: any;
      url?: string;
    }
  ) {
    const subs = this.extractUserPushSubscriptions(user);
    if (subs.length === 0) {
      return { success: false, sentCount: 0 };
    }

    const fullPayload = {
      title: payload.title,
      body: payload.body,
      icon: payload.icon || '/icons/icon-192x192.png',
      badge: payload.badge || '/icons/badge-72x72.png',
      vibrate: payload.vibrate || [200, 100, 200],
      data: payload.data || (payload.url ? { url: payload.url } : {}),
      ...(payload.url ? { url: payload.url } : {}),
    };

    const results = await Promise.allSettled(subs.map((sub) => this.sendPush(sub, fullPayload)));
    const sentCount = results.filter((r) => r.status === 'fulfilled' && r.value?.success).length;
    return { success: sentCount > 0, sentCount };
  }

  /**
   * Return the public VAPID key so frontend can subscribe
   */
  public static getVapidPublicKey(): string {
    return ENV.VAPID_PUBLIC_KEY;
  }

  /**
   * Save user's Web Push subscription and reminder preference
   */
  public static async saveSubscription(userId: string, subscription: any, notify30min: boolean = true) {
    const subscriptionStr = typeof subscription === 'string' ? subscription : JSON.stringify(subscription);

    let endpoint = '';
    let p256dh = '';
    let auth = '';

    if (typeof subscription === 'string') {
      try {
        const parsed = JSON.parse(subscription);
        endpoint = parsed.endpoint || '';
        p256dh = parsed.keys?.p256dh || parsed.p256dh || '';
        auth = parsed.keys?.auth || parsed.auth || '';
      } catch (e) {}
    } else if (subscription && typeof subscription === 'object') {
      endpoint = subscription.endpoint || '';
      p256dh = subscription.keys?.p256dh || subscription.p256dh || '';
      auth = subscription.keys?.auth || subscription.auth || '';
    }

    // Validate Web Push endpoint against SSRF allowlist BEFORE any DB write
    const endpointCheck = validatePushEndpoint(endpoint);
    if (!endpointCheck.isValid) {
      const err: any = new Error(endpointCheck.error || 'Недопустимый Web Push endpoint');
      err.statusCode = 400;
      throw err;
    }

    const safeEndpoint = endpointCheck.normalizedUrl!;

    // Prevent blindly hijacking another user's existing push subscription endpoint
    const existingSub = await (prisma as any).pushSubscription.findUnique({
      where: { endpoint: safeEndpoint },
    });

    if (existingSub && existingSub.user_id !== userId) {
      const hasMatchingCryptoKeys =
        Boolean(p256dh && auth) &&
        existingSub.p256dh === p256dh &&
        existingSub.auth === auth;

      if (!hasMatchingCryptoKeys) {
        const err: any = new Error('Этот Web Push endpoint уже привязан к другому пользователю');
        err.statusCode = 403;
        throw err;
      }
    }

    // Save/upsert to PushSubscription table
    if (safeEndpoint && p256dh && auth) {
      await (prisma as any).pushSubscription.upsert({
        where: { endpoint: safeEndpoint },
        create: {
          user_id: userId,
          endpoint: safeEndpoint,
          p256dh,
          auth,
        },
        update: {
          user_id: userId,
          p256dh,
          auth,
        },
      });
    }

    const updatedUser = await prisma.user.update({
      where: { id: userId },
      data: {
        push_subscription: subscriptionStr,
        notify_30min: notify30min,
      },
      select: {
        id: true,
        full_name: true,
        notify_30min: true,
        push_subscription: true,
      },
    });

    return updatedUser;
  }

  /**
   * Toggle 30-min reminders on/off for a user
   */
  public static async toggleReminders(userId: string, enabled: boolean) {
    const updatedUser = await prisma.user.update({
      where: { id: userId },
      data: {
        notify_30min: enabled,
      },
      select: {
        id: true,
        full_name: true,
        notify_30min: true,
      },
    });

    return updatedUser;
  }

  /**
   * Send a Web Push notification to a target subscription
   */
  public static async sendPush(
    subscriptionRaw: string | object,
    payload: {
      title: string;
      body: string;
      icon?: string;
      badge?: string;
      vibrate?: number[];
      silent?: boolean;
      requireInteraction?: boolean;
      data?: { url?: string; [key: string]: any };
      url?: string;
      [key: string]: any;
    }
  ) {
    let subscription: any = null;
    try {
      subscription = typeof subscriptionRaw === 'string' ? JSON.parse(subscriptionRaw) : subscriptionRaw;
      if (!subscription || !subscription.endpoint) {
        return { success: false, statusCode: 400, isExpired: true, error: 'Некорректный объект PushSubscription' };
      }

      // SSRF protection: always validate Web Push endpoint before dispatching network call
      const endpointCheck = validatePushEndpoint(subscription.endpoint);
      if (!endpointCheck.isValid) {
        console.warn('[PushNotification] Blocked unsafe Web Push endpoint:', subscription.endpoint);
        return {
          success: false,
          statusCode: 400,
          isExpired: false,
          error: endpointCheck.error || 'Недопустимый endpoint Web Push',
        };
      }

      // QA / Test Safety Fuse: Never send real Web Push to devices during test runs
      if (
        process.env.NODE_ENV === 'test' ||
        process.env.DISABLE_REAL_PUSH === 'true' ||
        (global as any).__DISABLE_REAL_PUSH__
      ) {
        console.log(`[NotificationService] QA Test Safety Fuse engaged. Real Web Push skipped (${payload?.title || 'Notification'}).`);
        return { success: true, statusCode: 200, skippedInTest: true };
      }

      const stringifiedPayload = JSON.stringify({
        icon: payload.icon || '/icons/icon-192x192.png',
        badge: payload.badge || '/icons/badge-72x72.png',
        vibrate: payload.vibrate || [300, 100, 300, 100, 300],
        silent: payload.silent !== undefined ? payload.silent : false,
        requireInteraction: payload.requireInteraction !== undefined ? payload.requireInteraction : true,
        data: payload.data || { url: payload.url || '/requests' },
        ...payload,
        title: payload.title || '⚽ Новое уведомление | igraem.kz',
        body: payload.body || '',
      });

      const result = await webpush.sendNotification(subscription, stringifiedPayload);
      return { success: true, statusCode: result.statusCode };
    } catch (error: any) {
      const isExpired =
        error.statusCode === 410 ||
        error.statusCode === 404 ||
        error.statusCode === 400 ||
        (error.message &&
          (error.message.includes('410') ||
            error.message.includes('404') ||
            error.message.includes('NotRegistered') ||
            error.message.includes('Gone') ||
            error.message.includes('Received unexpected response code')));

      if (subscription?.endpoint && isExpired) {
        try {
          console.log('Expired push subscription removed:', subscription.endpoint);
          await (prisma as any).pushSubscription.deleteMany({
            where: { endpoint: subscription.endpoint },
          });
        } catch (cleanupErr: any) {
          console.warn('[PushNotification] Error cleaning up dead push subscription:', cleanupErr.message);
        }
      } else {
        console.error('[PushNotification] Error sending to endpoint:', subscription?.endpoint || 'unknown', error.message || error);
      }

      return { success: false, isExpired: Boolean(isExpired), error: error.message };
    }
  }

  /**
   * Send Web Push notification to Organizer (Host) when someone requests to join their booking
   */
  public static async sendJoinRequestPushToHost(
    hostUserId: string,
    requesterName: string,
    groundName: string,
    bookingId?: string
  ) {
    try {
      if (!hostUserId) return;

      const hostUser = await prisma.user.findUnique({
        where: { id: hostUserId },
        include: {
          pushSubscriptions: true,
        },
      });

      if (!hostUser) return;

      const title = 'Новый запрос на игру! ⚽';
      const body = `${requesterName} просит присоединиться к вашей брони на ${groundName}`;
      const icon = '/icons/icon-192x192.png';
      const badge = '/icons/badge-72x72.png';
      const vibrate = [200, 100, 200];
      const payload = {
        title,
        body,
        icon,
        badge,
        vibrate,
        silent: false,
        requireInteraction: true,
        data: { url: '/requests?tab=incoming', bookingId },
      };

      const subscriptionsToSend: any[] = [];

      if (hostUser.pushSubscriptions && hostUser.pushSubscriptions.length > 0) {
        for (const sub of hostUser.pushSubscriptions) {
          subscriptionsToSend.push({
            endpoint: sub.endpoint,
            keys: {
              p256dh: sub.p256dh,
              auth: sub.auth,
            },
          });
        }
      } else if (hostUser.push_subscription) {
        try {
          subscriptionsToSend.push(JSON.parse(hostUser.push_subscription));
        } catch (e) {}
      }

      console.log(`[PushNotification] Sending push to userId: ${hostUserId} (${hostUser.full_name}). Found subscriptions: ${subscriptionsToSend.length}`);

      if (subscriptionsToSend.length === 0) {
        console.log(`[PushNotification] Host ${hostUser.full_name} (${hostUserId}) has no active push subscriptions.`);
        return;
      }

      for (const sub of subscriptionsToSend) {
        await this.sendPush(sub, payload);
      }
    } catch (error: any) {
      console.error('[NotificationService.sendJoinRequestPushToHost] Error:', error.message);
    }
  }

  /**
   * Send Web Push notification to Applicant (Player) when Organizer approves or rejects their join request
   */
  public static async sendJoinRequestStatusPushToApplicant(
    applicantUserId: string,
    status: 'APPROVED' | 'REJECTED',
    groundName: string,
    bookingId: string
  ) {
    try {
      if (!applicantUserId) return;

      const user = await prisma.user.findUnique({
        where: { id: applicantUserId },
        include: {
          pushSubscriptions: true,
        },
      });

      if (!user) return;

      const isApproved = status === 'APPROVED';
      const title = isApproved ? 'Вас добавили в игру! ⚽🎉' : 'Запрос на игру ⚽';
      const body = isApproved
        ? `Организатор одобрил ваш запрос на площадку "${groundName}". Доступ к слоту открыт!`
        : `К сожалению, организатор отклонил запрос на участие в брони на площадке "${groundName}".`;
      const icon = '/icons/icon-192x192.png';
      const badge = '/icons/badge-72x72.png';
      const vibrate = isApproved ? [200, 100, 200] : [100, 100, 100];
      const targetUrl = isApproved ? `/bookings?id=${bookingId}` : '/requests?tab=my';

      const payload = {
        title,
        body,
        icon,
        badge,
        tag: `booking-${isApproved ? 'accepted' : 'declined'}-${bookingId}`,
        renotify: true,
        requireInteraction: true,
        vibrate,
        silent: false,
        data: {
          url: targetUrl,
          bookingId,
        },
      };

      const subscriptionsToSend: any[] = [];

      if (user.pushSubscriptions && user.pushSubscriptions.length > 0) {
        for (const sub of user.pushSubscriptions) {
          subscriptionsToSend.push({
            endpoint: sub.endpoint,
            keys: {
              p256dh: sub.p256dh,
              auth: sub.auth,
            },
          });
        }
      } else if (user.push_subscription) {
        try {
          subscriptionsToSend.push(JSON.parse(user.push_subscription));
        } catch (e) {}
      }

      console.log(`[PushNotification] Sending join-request status (${status}) push to applicant: ${applicantUserId} (${user.full_name}). Found subscriptions: ${subscriptionsToSend.length}`);

      if (subscriptionsToSend.length === 0) {
        console.log(`[PushNotification] Applicant ${user.full_name} (${applicantUserId}) has no active push subscriptions.`);
        return;
      }

      for (const sub of subscriptionsToSend) {
        await this.sendPush(sub, payload);
      }
    } catch (error: any) {
      console.error('[NotificationService.sendJoinRequestStatusPushToApplicant] Error:', error.message);
    }
  }

  /**
   * Send Web Push notification to Organizer (Host) when a Participant leaves / cancels participation
   */
  public static async sendParticipantLeftPushToHost(
    hostUserId: string,
    participantName: string,
    groundName: string,
    startTime: string,
    bookingId: string
  ) {
    try {
      if (!hostUserId) return;

      const hostUser = await prisma.user.findUnique({
        where: { id: hostUserId },
        include: {
          pushSubscriptions: true,
        },
      });

      if (!hostUser) return;

      const title = 'Изменение в составе игроков ⚽';
      const body = `${participantName} отказался от участия в брони на ${groundName} (${startTime}).`;
      const icon = '/icons/icon-192x192.png';
      const badge = '/icons/badge-72x72.png';
      const vibrate = [200, 100, 200];
      const payload = {
        title,
        body,
        icon,
        badge,
        tag: `booking-member-left-${bookingId}`,
        renotify: true,
        requireInteraction: true,
        vibrate,
        silent: false,
        data: {
          url: `/requests?tab=incoming`,
          bookingId,
        },
      };

      const subscriptionsToSend: any[] = [];

      if (hostUser.pushSubscriptions && hostUser.pushSubscriptions.length > 0) {
        for (const sub of hostUser.pushSubscriptions) {
          subscriptionsToSend.push({
            endpoint: sub.endpoint,
            keys: {
              p256dh: sub.p256dh,
              auth: sub.auth,
            },
          });
        }
      } else if (hostUser.push_subscription) {
        try {
          subscriptionsToSend.push(JSON.parse(hostUser.push_subscription));
        } catch (e) {}
      }

      if (subscriptionsToSend.length === 0) return;

      for (const sub of subscriptionsToSend) {
        await this.sendPush(sub, payload);
      }
    } catch (error: any) {
      console.error('[NotificationService.sendParticipantLeftPushToHost] Error:', error.message);
    }
  }

  /**
   * Send test push notification directly to authenticated user
   */
  public static async sendTestPush(userId: string) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: { pushSubscriptions: true },
    });

    if (!user) {
      throw new Error('Пользователь не найден');
    }

    const hasSub = (user.pushSubscriptions && user.pushSubscriptions.length > 0) || !!user.push_subscription;
    if (!hasSub) {
      throw new Error('Браузерная подписка на уведомления не найдена. Пожалуйста, включите Push-уведомления в профиле.');
    }

    const payload = {
      title: '⚽ Тестовый Push | IGRAEM.KZ',
      body: 'Звук и вибрация работают отлично! Вы будете мгновенно получать запросы на игру.',
      icon: '/icons/icon-192x192.png',
      badge: '/icons/badge-72x72.png',
      vibrate: [300, 100, 300, 100, 300],
      requireInteraction: true,
      silent: false,
      data: { url: '/requests' },
    };

    const subs: any[] = [];
    if (user.pushSubscriptions && user.pushSubscriptions.length > 0) {
      for (const s of user.pushSubscriptions) {
        subs.push({
          endpoint: s.endpoint,
          keys: { p256dh: s.p256dh, auth: s.auth },
        });
      }
    } else if (user.push_subscription) {
      try {
        subs.push(JSON.parse(user.push_subscription));
      } catch (e) {}
    }

    console.log(`[PushNotification] Sending test push to userId: ${userId} (${user.full_name}). Found subscriptions: ${subs.length}`);

    let anySuccess = false;
    let anyExpired = false;
    let hasInvalidEndpoint = false;
    let lastError = '';

    for (const sub of subs) {
      const endpointCheck = validatePushEndpoint(sub?.endpoint);
      if (!endpointCheck.isValid) {
        hasInvalidEndpoint = true;
        lastError = endpointCheck.error || 'Недопустимый endpoint Web Push';
        continue;
      }

      const res = await this.sendPush(sub, payload);
      if (res.success) {
        anySuccess = true;
      }
      if (res.isExpired) {
        anyExpired = true;
      }
      if (res.statusCode === 400 && !res.isExpired) {
        hasInvalidEndpoint = true;
      }
      if (res.error) {
        lastError = res.error;
      }
    }

    if (anySuccess) {
      return { success: true, message: 'Push успешно отправлен' };
    }

    if (hasInvalidEndpoint) {
      return {
        success: false,
        statusCode: 400,
        isExpired: false,
        error: lastError || 'Недопустимый endpoint Web Push',
      };
    }

    return {
      success: false,
      isExpired: anyExpired || subs.length === 0,
      error: lastError || 'Подписка устарела или недействительна',
    };
  }

  /**
   * Send a Web Push notification to a specific user by userId
   */
  public static async sendPushToUser(
    userId: string,
    payload: {
      title: string;
      body: string;
      icon?: string;
      badge?: string;
      vibrate?: number[];
      data?: any;
    }
  ) {
    try {
      const user = await prisma.user.findUnique({
        where: { id: userId },
        include: { pushSubscriptions: true },
      });

      if (!user) return { success: false, error: 'User not found' };

      const subs: any[] = [];
      if (user.pushSubscriptions && user.pushSubscriptions.length > 0) {
        for (const s of user.pushSubscriptions) {
          subs.push({
            endpoint: s.endpoint,
            keys: { p256dh: s.p256dh, auth: s.auth },
          });
        }
      } else if (user.push_subscription) {
        try {
          subs.push(JSON.parse(user.push_subscription));
        } catch (e) {}
      }

      if (subs.length === 0) return { success: false, error: 'No subscriptions' };

      const fullPayload = {
        title: payload.title,
        body: payload.body,
        icon: payload.icon || '/icons/icon-192x192.png',
        badge: payload.badge || '/icons/badge-72x72.png',
        vibrate: payload.vibrate || [200, 100, 200],
        data: payload.data || {},
      };

      for (const sub of subs) {
        await this.sendPush(sub, fullPayload);
      }
      return { success: true };
    } catch (err: any) {
      console.error(`[NotificationService.sendPushToUser] Error:`, err.message);
      return { success: false, error: err.message };
    }
  }

  /**
   * Periodic scheduler task: scans active bookings starting in ~30 minutes
   * and sends push reminders to hosts and guests.
   */
  public static async process30MinBookingReminders() {
    try {
      const { dateStr: currentDateStr, timeStr: currentTimeStr } = getLocalNow();
      const currentTimestamp = parseDateInLocalTime(currentDateStr, currentTimeStr).getTime();

      // Find all confirmed bookings for today that haven't had reminders sent yet
      const bookings = await prisma.booking.findMany({
        where: {
          booking_date: currentDateStr,
          status: { in: ['confirmed', 'ACTIVE', 'CONFIRMED'] },
          is_reminder_sent: false,
        },
        include: {
          ground: true,
          host_user: {
            include: {
              pushSubscriptions: {
                select: { endpoint: true, p256dh: true, auth: true },
              },
            },
          },
          guests: {
            where: { status: 'approved' },
            include: {
              user: {
                include: {
                  pushSubscriptions: {
                    select: { endpoint: true, p256dh: true, auth: true },
                  },
                },
              },
            },
          },
        },
      });

      if (bookings.length === 0) return;

      const remindedBookingIds: string[] = [];

      for (const booking of bookings) {
        // Calculate milliseconds to booking start time
        const bookingStartDate = parseDateInLocalTime(booking.booking_date, booking.start_time);
        const diffMs = bookingStartDate.getTime() - currentTimestamp;
        const diffMinutes = Math.round(diffMs / 60000);

        // Target window: between 25 and 35 minutes before start (approx 30 mins)
        if (diffMinutes >= 25 && diffMinutes <= 35) {
          const groundName = booking.ground?.name || 'Школа №11';
          const notificationPayload = {
            title: '⚽ Напоминание о бронировании | igraem.kz',
            body: `Ваша игра на площадке «${groundName}» начнется через 30 минут (в ${booking.start_time}). Замок станет доступен для открытия за 10 минут до начала! Желаем отличной игры!`,
            icon: '/favicon.svg',
            url: 'https://igraem.kz',
            bookingId: booking.id,
          };

          const tasks: Promise<any>[] = [];

          // 1. Notify host across ALL subscribed devices
          if (booking.host_user.notify_30min) {
            tasks.push(this.sendPushToUserSubscriptions(booking.host_user, notificationPayload));
          }

          // 2. Notify approved guests across ALL subscribed devices
          for (const guest of booking.guests) {
            if (guest.user?.notify_30min) {
              tasks.push(this.sendPushToUserSubscriptions(guest.user, notificationPayload));
            }
          }

          if (tasks.length > 0) {
            await Promise.allSettled(tasks);
          }

          remindedBookingIds.push(booking.id);
        }
      }

      if (remindedBookingIds.length > 0) {
        await prisma.booking.updateMany({
          where: { id: { in: remindedBookingIds } },
          data: { is_reminder_sent: true },
        });
      }
    } catch (error: any) {
      console.error('[NotificationService.process30MinBookingReminders] Error:', error.message);
    }
  }
}
