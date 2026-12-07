import cron from 'node-cron';
import { prisma } from '../config/prisma';
import { ENV } from '../config/env';
import { TTLockService } from './ttlockService';

export class CronService {
  public static initGatewayMonitoring() {
    console.log('[CronService] Direct Wi-Fi Lock initialized in permanent online mode. Background TTLock polling disabled to protect API limits.');
  }

  public static initNoShowAutoCheck() {
    console.log('[CronService] Initializing Automated 60-second No-Show Auto-Ban Background Worker...');
    setInterval(async () => {
      try {
        const { BookingsController } = require('../controllers/bookingsController');
        await BookingsController.processNoShowAutoBans();
      } catch (error: any) {
        console.error('[CronService] Error in No-Show Background Worker:', error.message);
      }
    }, 60000);
  }

  public static initBookingRemindersCron() {
    console.log('[CronService] Initializing 60-second 30-Minute Booking Web Push Reminder Worker...');
    // Run immediately on start, then every 60 seconds
    const { NotificationService } = require('./notificationService');
    NotificationService.process30MinBookingReminders().catch(() => {});
    setInterval(async () => {
      try {
        await NotificationService.process30MinBookingReminders();
      } catch (error: any) {
        console.error('[CronService] Error in Booking Reminder Worker:', error.message);
      }
    }, 60000);
  }

  public static initLobbyRemindersCron() {
    console.log('[CronService] Initializing 60-second 30-Minute Pickup Lobby Reminder Worker...');
    CronService.process30MinLobbyReminders().catch(() => {});
    setInterval(async () => {
      try {
        await CronService.process30MinLobbyReminders();
      } catch (error: any) {
        console.error('[CronService] Error in Lobby Reminder Worker:', error.message);
      }
    }, 60000);
  }

  public static initExpiredLobbiesCron() {
    console.log('[CronService] Initializing 60-second Expired Pickup Lobby Auto-Completion Worker...');
    try {
      const { LobbiesController } = require('../controllers/lobbiesController');
      LobbiesController.processExpiredLobbies().catch((err: any) => {
        console.error('[CronService] Error in immediate Expired Lobbies Worker:', err.message);
      });
    } catch (err: any) {
      console.error('[CronService] Error loading LobbiesController:', err.message);
    }

    setInterval(async () => {
      try {
        const { LobbiesController } = require('../controllers/lobbiesController');
        await LobbiesController.processExpiredLobbies();
      } catch (error: any) {
        console.error('[CronService] Error in Expired Lobbies Worker:', error.message);
      }
    }, 60000);
  }

  public static initExpiredTournamentsCron() {
    console.log('[CronService] Initializing 60-second Expired Tournaments Auto-Completion Worker...');
    try {
      const { TournamentsController } = require('../controllers/tournamentsController');
      TournamentsController.processExpiredTournaments().catch((err: any) => {
        console.error('[CronService] Error in immediate Expired Tournaments Worker:', err.message);
      });
    } catch (err: any) {
      console.error('[CronService] Error loading TournamentsController:', err.message);
    }

    setInterval(async () => {
      try {
        const { TournamentsController } = require('../controllers/tournamentsController');
        await TournamentsController.processExpiredTournaments();
      } catch (error: any) {
        console.error('[CronService] Error in Expired Tournaments Worker:', error.message);
      }
    }, 60000);
  }

  public static async process30MinLobbyReminders() {
    const now = new Date();
    // Window: 25 to 35 minutes in future
    const windowStart = new Date(now.getTime() + 25 * 60 * 1000);
    const windowEnd = new Date(now.getTime() + 35 * 60 * 1000);

    const lobbies = await prisma.pickupLobby.findMany({
      where: {
        status: { in: ['OPEN', 'FULL'] },
        startTime: { gte: windowStart, lte: windowEnd },
      },
      include: {
        creator: true,
      },
    });

    const { InAppNotificationService } = require('./inAppNotificationService');

    for (const lobby of lobbies) {
      const existing = await prisma.inAppNotification.findFirst({
        where: {
          userId: lobby.creatorId,
          lobbyId: lobby.id,
          type: 'CONFIRM_GAME_REMINDER',
        },
      });

      if (!existing) {
        await InAppNotificationService.createNotification({
          userId: lobby.creatorId,
          type: 'CONFIRM_GAME_REMINDER',
          title: 'До начала сбора осталось 30 минут!',
          message: `Сбор «${lobby.title}» начнется совсем скоро. Не забудьте подтвердить проведение игры и отметить участников в карточке сбора!`,
          lobbyId: lobby.id,
        });
      }
    }
  }

  /**
   * Automatic TTLock remote unlock every day at 08:01 AM (Asia/Almaty)
   * Activates standard Passage Mode (School Mode) for the school day.
   */
  public static initPassageModeCron() {
    console.log('[CronService] Initializing Daily 08:01 AM TTLock Passage Mode (School Mode) Cron Worker (Timezone: Asia/Almaty)...');

    cron.schedule('1 8 * * *', async () => {
      console.log('[CRON] 08:01 AM (Asia/Almaty) trigger reached: executing Passage Mode unlock for TTLock...');
      await CronService.executePassageModeUnlock();
    }, {
      timezone: 'Asia/Almaty'
    });
  }

  /**
   * Sends TTLock remote unlock API request for Passage Mode (School Mode)
   * Handles retry after 30 seconds on failure.
   */
  public static async executePassageModeUnlock(isRetry = false): Promise<{ success: boolean; data?: any; error?: string }> {
    const lockId = process.env.TTLOCK_LOCK_ID || ENV.TTLOCK_LOCK_ID;
    const clientId = process.env.TTLOCK_CLIENT_ID || ENV.TTLOCK_CLIENT_ID;
    const accessToken = process.env.TTLOCK_ACCESS_TOKEN || (await TTLockService.getAccessToken());

    if (!lockId || !clientId) {
      return { success: false, error: 'TTLock credentials or lockId missing' };
    }

    if (ENV.TTLOCK_MOCK) {
      console.log(`[CRON] Lock ${lockId} successfully unlocked at 08:01 for passage mode [MOCK]`);
      return { success: true, data: { errcode: 0, errmsg: 'Mock Success' } };
    }

    if (!accessToken) {
      const errMsg = 'Missing TTLock access token';
      console.error(`[CRON] ${isRetry ? '[RETRY] ' : ''}Error unlocking lock ${lockId} for passage mode: ${errMsg}`);
      if (!isRetry) {
        console.log(`[CRON] Scheduling 1 retry attempt in 30 seconds for lock ${lockId}...`);
        setTimeout(() => CronService.executePassageModeUnlock(true), 30000);
      }
      return { success: false, error: errMsg };
    }

    const timestamp = Date.now().toString();
    const params = new URLSearchParams({
      clientId: clientId,
      accessToken: accessToken,
      lockId: lockId,
      date: timestamp,
    });

    const primaryUrl = 'https://euapi.ttlock.com/v3/lock/unlock';
    const fallbackUrl = (ENV.TTLOCK_API_URL || 'https://api.ttlock.com') + '/v3/lock/unlock';
    const endpointsToTry = Array.from(new Set([primaryUrl, fallbackUrl]));

    let lastResult: any = null;

    for (const unlockUrl of endpointsToTry) {
      try {
        console.log(`[CRON] ${isRetry ? '[RETRY] ' : ''}Sending POST unlock request to ${unlockUrl} (lockId: ${lockId})...`);
        const response = await fetch(unlockUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: params.toString(),
        });

        const data: any = await response.json();
        lastResult = data;

        if (data && data.errcode === 0) {
          console.log(`[CRON] Lock ${lockId} successfully unlocked at 08:01 for passage mode`);

          // Audit lockLog entry in DB
          try {
            const adminUser = await prisma.user.findFirst({
              where: { role: { in: ['admin', 'superadmin', 'school'] } },
            });
            const ground = await prisma.ground.findFirst({
              where: { ttlock_lock_id: lockId },
            });
            if (adminUser && ground) {
              await prisma.lockLog.create({
                data: {
                  user_id: adminUser.id,
                  ground_id: ground.id,
                  method: 'cron_passage_mode',
                  unlock_type: 'online_cloud',
                  success: true,
                  details: `[CRON] Автоматическое открытие замка в 08:01 для Passage Mode (Школьный режим)${isRetry ? ' [повторная попытка]' : ''}`,
                },
              });
            }
          } catch (dbErr: any) {
            console.warn('[CRON] Could not save LockLog to database:', dbErr.message);
          }

          return { success: true, data };
        } else {
          console.warn(`[CRON] Endpoint ${unlockUrl} returned errcode: ${data?.errcode}, errmsg: "${data?.errmsg || data?.description || 'Unknown error'}"`);
        }
      } catch (err: any) {
        console.error(`[CRON] Network error connecting to ${unlockUrl}:`, err.message);
        lastResult = { error: err.message };
      }
    }

    // Failed on endpoints
    const errMsg = lastResult?.errmsg || lastResult?.description || lastResult?.error || `errcode ${lastResult?.errcode}`;
    console.error(`[CRON] ${isRetry ? '[RETRY] ' : ''}Error unlocking lock ${lockId} for passage mode: ${errMsg}`);

    if (!isRetry) {
      console.log(`[CRON] Scheduling 1 retry attempt in 30 seconds for lock ${lockId}...`);
      setTimeout(async () => {
        // Attempt to refresh access token before retry if it was token-related
        try {
          await TTLockService.getAccessToken(true);
        } catch (_) {}
        await CronService.executePassageModeUnlock(true);
      }, 30000);
    }

    return { success: false, error: errMsg, data: lastResult };
  }
}
