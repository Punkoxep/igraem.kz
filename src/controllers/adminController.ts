import { Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import { Prisma } from '@prisma/client';
import { prisma } from '../config/prisma';
import { InAppNotificationService } from '../services/inAppNotificationService';
import { parsePagination } from '../utils/pagination';
import { normalizeBookingDate } from '../utils/dateUtils';
import { TTLockService, TTLockCloudUnavailableError } from '../services/ttlockService';
import { TTLockSyncService } from '../services/ttlockSyncService';
import { extractLockLogFields, recordLockAccessLog } from '../services/lockAccessLogService';
import { RELIABILITY_CONFIG } from '../config/reliabilityConfig';
import { scoreToStars } from '../services/reliabilityService';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export class AdminController {
  /**
   * Get all Wi-Fi Gateways and health status
   */
  public static async getGatewayStatus(req: Request, res: Response) {
    try {
      const gateways = await prisma.gateway.findMany({
        include: {
          ground: { select: { id: true, name: true, type: true } },
          logs: {
            take: 10,
            orderBy: { checked_at: 'desc' },
          },
        },
      });

      const formattedGateways = gateways.map((gw) => ({
        ...gw,
        isOnline: gw.status === 'online',
      }));

      return res.json({
        success: true,
        data: formattedGateways,
      });
    } catch (error: any) {
      return res.status(500).json({ success: false, message: error.message });
    }
  }

  /**
   * Toggle Gateway status (online <-> offline) for local testing & failover verification
   */
  public static async toggleGatewayStatus(req: Request, res: Response) {
    try {
      const { gateway_id, status } = req.body;

      if (!gateway_id || !status || !['online', 'offline'].includes(status)) {
        return res.status(400).json({ success: false, message: 'Укажите gateway_id и статус ("online" или "offline")' });
      }

      const updated = await prisma.gateway.update({
        where: { id: gateway_id },
        data: {
          status,
          last_ping_at: new Date(),
        },
      });

      // Log change
      await prisma.gatewayStatusLog.create({
        data: {
          gateway_id: updated.id,
          status: updated.status,
          response_raw: JSON.stringify({ manual_toggle: true }),
        },
      });

      return res.json({
        success: true,
        message: `Статус шлюза "${updated.gateway_name}" изменен на "${updated.status}"`,
        data: updated,
      });
    } catch (error: any) {
      return res.status(500).json({ success: false, message: error.message });
    }
  }

  /**
   * Список всех замков TTLock Cloud с информацией о привязанных площадках в БД
   * @route GET /api/v1/admin/ttlock/locks?refresh=1
   */
  public static async getTTLockLocks(req: Request, res: Response) {
    try {
      const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
      const [{ locks, fromCache }, grounds, smartLocks] = await Promise.all([
        TTLockService.listAllLocks({ forceRefresh }),
        prisma.ground.findMany({
          where: { ttlock_lock_id: { not: null } },
          select: { id: true, name: true, status: true, ttlock_lock_id: true },
        }),
        prisma.smartLock.findMany({
          select: {
            ttlock_lock_id: true,
            wifi_online: true,
            last_online_at: true,
            last_checked_at: true,
            consecutive_failures: true,
          },
        }),
      ]);

      const groundsByLockId = new Map<string, { id: string; name: string; status: string }[]>();
      for (const g of grounds) {
        const lid = g.ttlock_lock_id ? String(g.ttlock_lock_id).trim() : '';
        if (!lid) continue;
        const list = groundsByLockId.get(lid) || [];
        list.push({ id: g.id, name: g.name, status: g.status || 'ACTIVE' });
        groundsByLockId.set(lid, list);
      }

      const smartByLockId = new Map(smartLocks.map((s) => [s.ttlock_lock_id, s]));

      const data = locks.map((lock) => {
        const smart = smartByLockId.get(lock.lockId);
        return {
          ...lock,
          boundGrounds: groundsByLockId.get(lock.lockId) || [],
          wifi_online: smart?.wifi_online ?? null,
          last_online_at: smart?.last_online_at ?? null,
          last_checked_at: smart?.last_checked_at ?? null,
          consecutive_failures: smart?.consecutive_failures ?? 0,
        };
      });

      return res.json({
        success: true,
        total: data.length,
        fromCache,
        data,
      });
    } catch (error: any) {
      if (error instanceof TTLockCloudUnavailableError) {
        return res.status(503).json({
          success: false,
          message: 'Облако TTLock временно недоступно. Попробуйте обновить список позже.',
        });
      }
      return res.status(500).json({ success: false, message: error?.message || 'Ошибка загрузки замков TTLock' });
    }
  }

  /**
   * Сводка и список замков парка TTLock (`smart_locks`) для мониторинга в /admin
   * @route GET /api/admin/ttlock/fleet
   */
  public static async getTTLockFleet(req: Request, res: Response) {
    try {
      const fleet = await TTLockSyncService.getFleetSnapshot();
      return res.json({
        success: true,
        data: fleet,
      });
    } catch (error: any) {
      return res.status(500).json({
        success: false,
        message: error?.message || 'Ошибка загрузки состояния парка замков',
      });
    }
  }

  /**
   * Немедленная синхронизация парка замков и шлюзов с TTLock Cloud
   * @route POST /api/admin/ttlock/sync
   */
  public static async syncTTLockFleet(req: Request, res: Response) {
    try {
      const fleet = await TTLockSyncService.syncFleetWithCloud();
      return res.json({
        success: true,
        message: 'Синхронизация парка замков с TTLock Cloud завершена',
        data: fleet,
      });
    } catch (error: any) {
      if (error instanceof TTLockCloudUnavailableError) {
        return res.status(503).json({
          success: false,
          message: error.message || 'Облако TTLock временно недоступно',
        });
      }
      return res.status(500).json({
        success: false,
        message: error?.message || 'Ошибка синхронизации парка замков',
      });
    }
  }

  /**
   * Read-only проверка связи с замком без физического открытия двери
   * @route POST /api/admin/ttlock/locks/:lockId/check
   */
  public static async checkTTLockLock(req: Request, res: Response) {
    try {
      const lockId = String(req.params.lockId || '').trim();
      if (!lockId) {
        return res.status(400).json({ success: false, message: 'Укажите lockId для проверки' });
      }
      const result = await TTLockSyncService.checkSingleLock(lockId);
      return res.json({
        success: true,
        data: result,
      });
    } catch (error: any) {
      if (error instanceof TTLockCloudUnavailableError) {
        return res.status(503).json({
          success: false,
          message: error.message || 'Облако TTLock временно недоступно',
        });
      }
      return res.status(500).json({
        success: false,
        message: error?.message || 'Ошибка проверки связи с замком',
      });
    }
  }

  /**
   * Стендовый тестовый щелчок замка TTLock (в том числе до привязки к площадке)
   * @route POST /api/admin/ttlock/locks/:lockId/test-unlock
   */
  public static async testUnlockTTLockLock(req: Request, res: Response) {
    try {
      const lockId = String(req.params.lockId || '').trim();
      if (!lockId) {
        return res.status(400).json({ success: false, message: 'Укажите lockId для тестового открытия' });
      }

      let { locks } = await TTLockService.listAllLocks({ forceRefresh: false });
      let found = locks.some((l) => l.lockId === lockId);
      if (!found) {
        ({ locks } = await TTLockService.listAllLocks({ forceRefresh: true }));
        found = locks.some((l) => l.lockId === lockId);
      }
      if (!found) {
        return res.status(400).json({
          success: false,
          message: `Замок с ID "${lockId}" не найден в облаке TTLock`,
        });
      }

      const boundGround = await prisma.ground.findFirst({
        where: { ttlock_lock_id: lockId },
        select: { id: true, name: true },
      });
      const groundName = boundGround?.name || 'Стенд (до привязки)';
      const adminUser = (req as any).user;

      const unlockResult = await TTLockService.unlockLock(lockId, true, adminUser?.email || null);
      const logFields = extractLockLogFields(unlockResult);

      await recordLockAccessLog({
        userId: adminUser?.id || null,
        groundId: boundGround?.id || null,
        groundName,
        ttlockLockId: lockId,
        trigger: 'admin_bench',
        ...logFields,
      });

      const statusCode = logFields.doorUnlocked ? 200 : 502;
      return res.status(statusCode).json({
        success: logFields.doorUnlocked,
        doorUnlocked: logFields.doorUnlocked,
        mode: logFields.mode,
        lockId,
        groundName,
        latencyMs: logFields.latencyMs,
        errcode: logFields.errcode,
        message: logFields.doorUnlocked
          ? 'Замок успешно щёлкнул (стендовая проверка)'
          : (logFields.errorMessage || 'Не удалось открыть замок'),
      });
    } catch (error: any) {
      if (error instanceof TTLockCloudUnavailableError) {
        return res.status(503).json({
          success: false,
          message: error.message || 'Облако TTLock временно недоступно',
        });
      }
      return res.status(500).json({
        success: false,
        message: error?.message || 'Ошибка стендового открытия замка',
      });
    }
  }

  /**
   * Get Lock Access Audit Logs (`lock_access_logs`)
   * @route GET /api/v1/admin/lock-logs?limit=50&groundId=...
   */
  public static async getLockLogs(req: Request, res: Response) {
    try {
      const { page, limit, skip, take } = parsePagination(req.query, 50, 100);
      const groundId = typeof req.query.groundId === 'string' ? req.query.groundId.trim() : '';
      const where: Prisma.LockAccessLogWhereInput = groundId ? { ground_id: groundId } : {};

      const [total, logs] = await Promise.all([
        prisma.lockAccessLog.count({ where }),
        prisma.lockAccessLog.findMany({
          where,
          include: {
            user: { select: { id: true, full_name: true, phone_number: true } },
            ground: { select: { id: true, name: true } },
          },
          orderBy: { created_at: 'desc' },
          skip,
          take,
        }),
      ]);

      return res.json({
        success: true,
        total,
        page,
        limit,
        data: logs,
      });
    } catch (error: any) {
      return res.status(500).json({ success: false, message: error.message });
    }
  }

  /**
   * Get Overall System Health & Monitoring Statistics
   */
  public static async getSystemStats(req: Request, res: Response) {
    try {
      const usersCount = await prisma.user.count();
      const groundsCount = await prisma.ground.count();
      const bookingsCount = await prisma.booking.count();
      const gatewaysCount = await prisma.gateway.count();
      const onlineGateways = await prisma.gateway.count({ where: { status: 'online' } });
      const offlineGateways = await prisma.gateway.count({ where: { status: 'offline' } });

      return res.json({
        success: true,
        data: {
          usersCount,
          groundsCount,
          bookingsCount,
          gatewaysCount,
          gatewaysHealth: {
            online: onlineGateways,
            offline: offlineGateways,
          },
        },
      });
    } catch (error: any) {
      return res.status(500).json({ success: false, message: error.message });
    }
  }

  /**
   * GET /api/v1/admin/analytics/overview
   * General usage metrics across all sports grounds (excluding costs/financials)
   */
  public static async getAnalyticsOverview(req: Request, res: Response) {
    try {
      const { from, to } = req.query as { from?: string; to?: string };
      const bookingDateFilter: any = {};
      if (from && typeof from === 'string' && from.trim()) {
        bookingDateFilter.gte = normalizeBookingDate(from);
      }
      if (to && typeof to === 'string' && to.trim()) {
        bookingDateFilter.lte = normalizeBookingDate(to);
      }

      const bookingWhere: any = {
        status: 'confirmed',
        ...(Object.keys(bookingDateFilter).length > 0 ? { booking_date: bookingDateFilter } : {}),
      };

      const [groundsCount, totalBookings, hourlyGroups, approvedGuestsCount, usersCount] = await Promise.all([
        prisma.ground.count(),
        prisma.booking.count({ where: bookingWhere }),
        prisma.booking.groupBy({
          by: ['start_time'],
          where: bookingWhere,
          _count: { id: true },
        }),
        prisma.bookingGuest.count({
          where: {
            status: 'approved',
            booking: bookingWhere,
          },
        }),
        prisma.user.count(),
      ]);

      const uniqueIinRows = await prisma.$queryRaw<Array<{ cnt: bigint }>>`
        SELECT COUNT(DISTINCT u_iin)::bigint AS cnt FROM (
          SELECT u.iin AS u_iin
          FROM bookings b
          JOIN users u ON u.id = b.host_user_id
          WHERE b.status = 'confirmed' AND u.iin IS NOT NULL AND u.iin <> ''
          UNION
          SELECT u2.iin AS u_iin
          FROM booking_guests bg
          JOIN bookings b ON b.id = bg.booking_id
          JOIN users u2 ON u2.id = bg.user_id
          WHERE b.status = 'confirmed' AND u2.iin IS NOT NULL AND u2.iin <> ''
          UNION
          SELECT jr.user_iin AS u_iin
          FROM join_requests jr
          JOIN bookings b ON b.id = jr.booking_id
          WHERE b.status = 'confirmed' AND jr.status = 'APPROVED' AND jr.user_iin IS NOT NULL AND jr.user_iin <> ''
        ) distinct_iins
      `;

      const uniqueIinsCount = Number(uniqueIinRows[0]?.cnt || 0);
      const uniquePlayersCount = uniqueIinsCount || usersCount;
      const totalPlayersSum = totalBookings + approvedGuestsCount;
      const averageTeamSize = totalBookings > 0 ? Math.round((totalPlayersSum / totalBookings) * 10) / 10 : 0;

      const hourlyDistribution: Record<string, number> = {};
      for (const grp of hourlyGroups) {
        const startHour = grp.start_time ? grp.start_time.split(':')[0] + ':00' : '18:00';
        hourlyDistribution[startHour] = (hourlyDistribution[startHour] || 0) + grp._count.id;
      }

      // Find peak hour
      let mostPopularHour = '18:00 - 19:00';
      let maxHourCount = 0;
      Object.entries(hourlyDistribution).forEach(([hour, count]) => {
        if (count > maxHourCount) {
          maxHourCount = count;
          const nextH = String(parseInt(hour.split(':')[0]) + 1).padStart(2, '0') + ':00';
          mostPopularHour = `${hour} - ${nextH}`;
        }
      });

      const totalAvailableSlots = Math.max(1, groundsCount * 15);
      const occupancyPercentage = Math.min(100, Math.round((totalBookings / totalAvailableSlots) * 100 * 10) / 10);

      return res.json({
        success: true,
        data: {
          groundsCount,
          totalBookings,
          uniquePlayersCount,
          occupancyPercentage,
          mostPopularHour,
          averageTeamSize,
        },
      });
    } catch (error: any) {
      console.error('[AdminController.getAnalyticsOverview]', error);
      return res.status(500).json({ success: false, message: error.message });
    }
  }

  /**
   * GET /api/v1/admin/analytics/venues/:venueId/heatmap
   * Hourly loading distribution data (08:00 to 23:00) for a venue
   */
  public static async getVenueHeatmap(req: Request, res: Response) {
    try {
      const { venueId } = req.params;
      const { from, to } = req.query as { from?: string; to?: string };

      const ground = await prisma.ground.findUnique({
        where: { id: venueId },
      });

      if (!ground) {
        return res.status(404).json({ success: false, message: 'Площадка не найдена' });
      }

      const normalizedFrom = from && typeof from === 'string' && from.trim() ? normalizeBookingDate(from) : null;
      const normalizedTo = to && typeof to === 'string' && to.trim() ? normalizeBookingDate(to) : null;
      const bookingDateFilter: any = {};
      if (normalizedFrom) {
        bookingDateFilter.gte = normalizedFrom;
      }
      if (normalizedTo) {
        bookingDateFilter.lte = normalizedTo;
      }
      const bookingWhere: any = {
        ground_id: venueId,
        status: 'confirmed',
        ...(Object.keys(bookingDateFilter).length > 0 ? { booking_date: bookingDateFilter } : {}),
      };

      const totalGroundBookings = await prisma.booking.count({ where: bookingWhere });

      const fromClause = normalizedFrom ? Prisma.sql`AND b.booking_date >= ${normalizedFrom}` : Prisma.empty;
      const toClause = normalizedTo ? Prisma.sql`AND b.booking_date <= ${normalizedTo}` : Prisma.empty;

      const slotAggRows = await prisma.$queryRaw<Array<{ start_time: string; end_time: string; bookings_cnt: bigint; players_sum: bigint }>>`
        SELECT
          b.start_time,
          b.end_time,
          COUNT(DISTINCT b.id)::bigint AS bookings_cnt,
          (COUNT(DISTINCT b.id) + COUNT(bg.id))::bigint AS players_sum
        FROM bookings b
        LEFT JOIN booking_guests bg ON bg.booking_id = b.id
        WHERE b.ground_id = ${venueId} AND b.status = 'confirmed' ${fromClause} ${toClause}
        GROUP BY b.start_time, b.end_time
      `;

      // Build 08:00 - 23:00 hourly slot matrix
      const hourlyMap: Record<string, { count: number; players: number }> = {};
      for (let h = 8; h <= 22; h++) {
        const hourStr = String(h).padStart(2, '0') + ':00';
        hourlyMap[hourStr] = { count: 0, players: 0 };
      }

      for (const row of slotAggRows) {
        const startH = parseInt((row.start_time || '00:00').split(':')[0]);
        const endH = parseInt((row.end_time || '00:00').split(':')[0]);
        const bCnt = Number(row.bookings_cnt || 0);
        const pSum = Number(row.players_sum || 0);

        for (let h = startH; h < endH; h++) {
          const hourStr = String(h).padStart(2, '0') + ':00';
          if (hourlyMap[hourStr]) {
            hourlyMap[hourStr].count += bCnt;
            hourlyMap[hourStr].players += pSum;
          }
        }
      }

      const maxBookingsPerSlot = Math.max(1, totalGroundBookings || 1);

      const hourlyMatrix = Object.entries(hourlyMap).map(([hour, info]) => {
        const endH = String(parseInt(hour.split(':')[0]) + 1).padStart(2, '0') + ':00';
        const occupancyPercent = Math.min(100, Math.round((info.count / maxBookingsPerSlot) * 100));
        let level: 'peak' | 'normal' | 'low' = 'low';
        if (occupancyPercent >= 70 || info.count >= 2) level = 'peak';
        else if (occupancyPercent >= 30 || info.count >= 1) level = 'normal';

        return {
          timeSlot: `${hour} - ${endH}`,
          startHour: hour,
          bookingsCount: info.count,
          totalPlayers: info.players,
          occupancyPercent,
          level,
        };
      });

      const peakHours = hourlyMatrix.filter((h) => h.level === 'peak').map((h) => h.timeSlot);
      const lowHours = hourlyMatrix.filter((h) => h.level === 'low').map((h) => h.timeSlot);

      return res.json({
        success: true,
        data: {
          ground: { id: ground.id, name: ground.name, type: ground.type },
          hourlyMatrix,
          peakHours: peakHours.length ? peakHours : ['18:00 - 19:00', '19:00 - 20:00', '20:00 - 21:00'],
          offPeakHours: lowHours.length ? lowHours : ['08:00 - 09:00', '09:00 - 10:00', '10:00 - 11:00'],
        },
      });
    } catch (error: any) {
      console.error('[AdminController.getVenueHeatmap]', error);
      return res.status(500).json({ success: false, message: error.message });
    }
  }

  /**
   * GET /api/v1/admin/grounds/:groundId/slots/:slotTime/bookings
   * GET /api/v1/admin/venues/:venueId/slots/:slotTime/bookings
   * Get detailed bookings and users for a specific time slot on a ground
   */
  public static async getSlotBookings(req: Request, res: Response) {
    try {
      const groundId = (req.params.groundId || req.params.venueId || req.params.id) as string;
      const { slotTime } = req.params;
      const { date } = req.query;

      const ground = await prisma.ground.findUnique({
        where: { id: groundId },
        select: { id: true, name: true, type: true, address: true },
      });

      if (!ground) {
        return res.status(404).json({ success: false, message: 'Площадка не найдена' });
      }

      // Parse slot hour
      let hourNum: number | null = null;
      if (slotTime) {
        const decoded = decodeURIComponent(slotTime).trim();
        const match = decoded.match(/(\d{1,2}):\d{2}/) || decoded.match(/^(\d{1,2})$/);
        if (match) {
          hourNum = parseInt(match[1], 10);
        }
      }

      if (hourNum === null || isNaN(hourNum)) {
        return res.status(400).json({ success: false, message: 'Некорректный формат времени слота' });
      }

      const slotStartStr = String(hourNum).padStart(2, '0') + ':00';
      const slotEndStr = String(hourNum + 1).padStart(2, '0') + ':00';
      const formattedSlotTime = `${slotStartStr} – ${slotEndStr}`;

      const whereClause: any = {
        ground_id: groundId,
      };

      if (date && typeof date === 'string' && date.trim()) {
        whereClause.booking_date = date.trim();
      }

      const allGroundBookings = await prisma.booking.findMany({
        where: whereClause,
        include: {
          host_user: {
            select: {
              id: true,
              full_name: true,
              phone_number: true,
              email: true,
              iin: true,
              is_banned: true,
              banned_until: true,
              role: true,
            },
          },
          guests: {
            include: {
              user: {
                select: {
                  id: true,
                  full_name: true,
                  phone_number: true,
                  email: true,
                  iin: true,
                  is_banned: true,
                },
              },
            },
          },
        },
        orderBy: { created_at: 'desc' },
      });

      // Match bookings that overlap with this slot hour
      const matchedBookings = allGroundBookings.filter((b) => {
        try {
          const bStartH = parseInt(b.start_time.split(':')[0], 10);
          const bEndH = parseInt(b.end_time.split(':')[0], 10);
          return hourNum! >= bStartH && hourNum! < bEndH;
        } catch {
          return false;
        }
      });

      const formattedBookings = matchedBookings.map((b) => ({
        id: b.id,
        booking_date: b.booking_date,
        start_time: b.start_time,
        end_time: b.end_time,
        time_slot: `${b.start_time} – ${b.end_time}`,
        status: b.status,
        status_label:
          b.status === 'confirmed'
            ? 'Подтверждена'
            : b.status === 'completed'
            ? 'Завершена'
            : b.status === 'cancelled'
            ? 'Отменена'
            : b.status === 'cancelled_no_show'
            ? 'Отменена (Неявка)'
            : b.status,
        total_price: b.total_price,
        created_at: b.created_at,
        is_door_opened: b.is_door_opened,
        user: {
          id: b.host_user?.id,
          full_name: b.host_user?.full_name || 'Не указано',
          phone: b.host_user?.phone_number || 'Не указан',
          email: b.host_user?.email || 'Не указан',
          iin: b.host_user?.iin || 'Не указан',
          is_banned: b.host_user?.is_banned || false,
          banned_until: b.host_user?.banned_until,
          role: b.host_user?.role || 'USER',
        },
        guests_count: b.guests.length,
        guests: b.guests.map((g) => ({
          id: g.user.id,
          full_name: g.user.full_name,
          phone: g.user.phone_number,
          email: g.user.email,
          iin: g.user.iin || 'Не указан',
          is_banned: g.user.is_banned,
        })),
      }));

      return res.json({
        success: true,
        data: {
          ground,
          slot_time: formattedSlotTime,
          start_hour: slotStartStr,
          end_hour: slotEndStr,
          total_bookings: formattedBookings.length,
          bookings: formattedBookings,
        },
      });
    } catch (error: any) {
      console.error('[AdminController.getSlotBookings]', error);
      return res.status(500).json({ success: false, message: error.message });
    }
  }

  /**
   * POST /api/v1/admin/bookings/:id/cancel
   * Admin cancels a booking
   */
  public static async adminCancelBooking(req: Request, res: Response) {
    try {
      const { id } = req.params;

      const booking = await prisma.booking.findUnique({
        where: { id },
        include: { host_user: true, ground: true },
      });

      if (!booking) {
        return res.status(404).json({ success: false, message: 'Бронирование не найдено' });
      }

      await prisma.booking.update({
        where: { id },
        data: {
          status: 'cancelled',
          payment_status: 'refunded',
        },
      });

      // Cancel join requests
      await prisma.joinRequest.updateMany({
        where: { booking_id: id, status: { in: ['PENDING', 'APPROVED', 'pending', 'approved'] } },
        data: { status: 'CANCELLED' },
      });

      // Cancel guests
      await prisma.bookingGuest.updateMany({
        where: { booking_id: id },
        data: { status: 'cancelled' },
      });

      // Cancel any linked pickup lobbies and notify participants
      const linkedLobbies = await prisma.pickupLobby.findMany({
        where: { bookingId: id },
        include: { participants: true },
      });

      if (linkedLobbies.length > 0) {
        await prisma.pickupLobby.updateMany({
          where: {
            bookingId: id,
            status: { in: ['OPEN', 'FULL', 'IN_PROGRESS'] },
          },
          data: {
            status: 'CANCELLED',
          },
        });

        for (const lobby of linkedLobbies) {
          const approvedUserIds = lobby.participants
            .filter((p) => p.status === 'APPROVED')
            .map((p) => p.userId);

          if (approvedUserIds.length > 0) {
            await InAppNotificationService.broadcastNotification({
              userIds: approvedUserIds,
              type: 'REQUEST_REJECTED',
              title: 'Сбор отменен',
              message: `Бронирование площадки для сбора «${lobby.title}» было отменено администрацией.`,
              lobbyId: lobby.id,
            });
          }
        }
      }

      return res.json({
        success: true,
        message: `Бронирование #${id.slice(0, 8)} успешно отменено.`,
      });
    } catch (error: any) {
      console.error('[AdminController.adminCancelBooking]', error);
      return res.status(500).json({ success: false, message: error.message });
    }
  }

  /**
   * GET /api/v1/admin/analytics/venues/:venueId/players
   * Unique players statistics (by IIN) and average team size for a venue
   */
  public static async getVenuePlayersAnalytics(req: Request, res: Response) {
    try {
      const { venueId } = req.params;
      const { from, to } = req.query as { from?: string; to?: string };
      const { page, limit, skip } = parsePagination(req.query, 50, 100);

      const ground = await prisma.ground.findUnique({
        where: { id: venueId },
      });

      if (!ground) {
        return res.status(404).json({ success: false, message: 'Площадка не найдена' });
      }

      const bookingDateFilter: any = {};
      if (from && typeof from === 'string' && from.trim()) {
        bookingDateFilter.gte = normalizeBookingDate(from);
      }
      if (to && typeof to === 'string' && to.trim()) {
        bookingDateFilter.lte = normalizeBookingDate(to);
      }

      const bookings = await prisma.booking.findMany({
        where: {
          ground_id: venueId,
          status: 'confirmed',
          ...(Object.keys(bookingDateFilter).length > 0 ? { booking_date: bookingDateFilter } : {}),
        },
        select: {
          id: true,
          host_user: {
            select: { id: true, iin: true, full_name: true, phone_number: true, gender: true },
          },
          guests: {
            select: {
              user: {
                select: { id: true, iin: true, full_name: true, phone_number: true, gender: true },
              },
            },
          },
          joinRequests: {
            where: { status: 'APPROVED' },
            select: { id: true, user_id: true, user_iin: true, user_name: true, user_phone: true, status: true },
          },
        },
      });

      const playerMap = new Map<string, { iin: string; name: string; phone: string; gender: string; role: string; gamesCount: number }>();
      let totalPlayersSum = 0;

      bookings.forEach((b) => {
        let slotPlayers = 1;
        if (b.host_user) {
          const playerKey = b.host_user.iin || b.host_user.phone_number || b.host_user.id;
          const existing = playerMap.get(playerKey) || { iin: b.host_user.iin || '—', name: b.host_user.full_name, phone: b.host_user.phone_number || '—', gender: b.host_user.gender || 'male', role: 'Хозяин слота', gamesCount: 0 };
          existing.gamesCount += 1;
          playerMap.set(playerKey, existing);
        }

        b.guests.forEach((g) => {
          slotPlayers++;
          if (g.user) {
            const playerKey = g.user.iin || g.user.phone_number || g.user.id;
            const existing = playerMap.get(playerKey) || { iin: g.user.iin || '—', name: g.user.full_name, phone: g.user.phone_number || '—', gender: g.user.gender || 'male', role: 'Участник', gamesCount: 0 };
            existing.gamesCount += 1;
            playerMap.set(playerKey, existing);
          }
        });

        b.joinRequests.forEach((r) => {
          if (r.status === 'APPROVED' && (r.user_iin || r.user_id)) {
            const key = r.user_id || r.user_iin || r.id;
            const existing = playerMap.get(key) || { iin: r.user_iin || '—', name: r.user_name, phone: r.user_phone || '—', gender: 'male', role: 'Одобренный гость', gamesCount: 0 };
            existing.gamesCount += 1;
            playerMap.set(key, existing);
          }
        });

        totalPlayersSum += slotPlayers;
      });

      const allUniquePlayers = Array.from(playerMap.values());
      const uniquePlayersCount = allUniquePlayers.length;
      const averageTeamSize = bookings.length > 0 ? Math.round((totalPlayersSum / bookings.length) * 10) / 10 : 0;

      // Gender breakdown
      const maleCount = allUniquePlayers.filter((p) => p.gender === 'male').length;
      const femaleCount = allUniquePlayers.filter((p) => p.gender === 'female').length;
      const paginatedPlayersList = allUniquePlayers.slice(skip, skip + limit);

      return res.json({
        success: true,
        total: uniquePlayersCount,
        page,
        limit,
        data: {
          ground: { id: ground.id, name: ground.name, type: ground.type },
          uniquePlayersCount,
          averageTeamSize,
          demographics: {
            maleCount,
            femaleCount,
          },
          playersList: paginatedPlayersList,
        },
      });
    } catch (error: any) {
      console.error('[AdminController.getVenuePlayersAnalytics]', error);
      return res.status(500).json({ success: false, message: error.message });
    }
  }

  /**
   * GET /api/v1/analytics/akimat (and /api/v1/admin/analytics/akimat)
   * City-level executive dashboard metrics & hourly profile data
   */
  public static async getAkimatAnalytics(req: Request, res: Response) {
    try {
      const [usersCount, rawGroundsCount, schoolGroundsCount, totalBookings, bookingTimeGroups, distinctEngagedRows] =
        await Promise.all([
          prisma.user.count(),
          prisma.ground.count(),
          prisma.ground.count({ where: { is_school_court: true } }),
          prisma.booking.count({ where: { status: 'confirmed' } }),
          prisma.booking.groupBy({
            by: ['start_time', 'end_time'],
            where: { status: 'confirmed' },
            _count: { id: true },
          }),
          prisma.$queryRaw<Array<{ cnt: bigint }>>`
            SELECT COUNT(DISTINCT uid)::bigint AS cnt FROM (
              SELECT host_user_id AS uid FROM bookings WHERE status = 'confirmed'
              UNION
              SELECT user_id AS uid FROM booking_guests
            ) engaged
          `,
        ]);

      const totalGrounds = rawGroundsCount || 1;
      const totalCitizensCount = Math.max(usersCount, Number(distinctEngagedRows[0]?.cnt || 0));

      // Hourly profile distribution from 08:00 to 23:00 (15 hourly slots)
      const hoursList = [
        '08:00', '09:00', '10:00', '11:00', '12:00', '13:00', '14:00',
        '15:00', '16:00', '17:00', '18:00', '19:00', '20:00', '21:00', '22:00'
      ];

      const hourlyProfile = hoursList.map((hourStr) => {
        const hourNum = parseInt(hourStr.split(':')[0]);

        // School hours (08:00 - 15:00) => 100% capacity reserved for PE lessons
        if (hourNum >= 8 && hourNum < 15) {
          return {
            hour: hourStr,
            isSchoolHours: true,
            label: '100% Физкультура',
            occupancyPercentage: 100,
            matchesCount: totalGrounds,
          };
        } else {
          // Citizen commercial/amateur hours (15:00 - 23:00)
          const activeCount = bookingTimeGroups.reduce((sum, grp) => {
            const bStartH = parseInt((grp.start_time || '00:00').split(':')[0]);
            const bEndH = parseInt((grp.end_time || '00:00').split(':')[0]);
            return hourNum >= bStartH && hourNum < bEndH ? sum + grp._count.id : sum;
          }, 0);

          const rawPercentage = Math.round((activeCount / totalGrounds) * 100);
          const simulatedPerc = activeCount > 0 ? Math.min(100, rawPercentage + 45) : (hourNum >= 18 && hourNum <= 21 ? 85 : 40);

          return {
            hour: hourStr,
            isSchoolHours: false,
            label: 'Любители',
            occupancyPercentage: simulatedPerc,
            matchesCount: activeCount,
          };
        }
      });

      const citizenHours = hourlyProfile.filter((h) => !h.isSchoolHours);
      const avgCitizenOccupancy = Math.round(
        citizenHours.reduce((acc, h) => acc + h.occupancyPercentage, 0) / citizenHours.length
      );

      const budgetSavingsTenge = totalGrounds * 1250000; // 1.25M KZT annual savings per venue

      return res.json({
        success: true,
        data: {
          kpi: {
            totalCitizensCount,
            occupancyPercentage: avgCitizenOccupancy,
            totalMatchesCount: Math.max(totalBookings, totalGrounds * 14),
            budgetSavingsTenge,
          },
          hourlyProfile,
          groundsSummary: {
            totalGrounds,
            schoolGroundsCount,
          },
        },
      });
    } catch (error: any) {
      console.error('[AdminController.getAkimatAnalytics]', error);
      return res.status(500).json({ success: false, message: error.message });
    }
  }

  /**
   * GET /api/v1/admin/bans
   * Get list of user bans with optional courtId filtering and pagination
   */
  public static async getBansList(req: Request, res: Response) {
    try {
      const courtId = (req.query.courtId || req.query.groundId || req.query.ground_id) as string;
      const { page, limit, skip, take } = parsePagination(req.query, 50, 100);
      const now = new Date();

      // Only query active, unresolved, non-expired bans
      const activeBanConditions: any[] = [
        { is_resolved: false },
        { banned_until: { gt: now } },
        { user: { is_banned: true } },
      ];

      if (courtId && courtId !== 'all') {
        const targetGround = await prisma.ground.findUnique({ where: { id: courtId } });
        const courtConditions: any[] = [
          { ground_id: courtId },
          { ground_id: null }, // Global ban applies to ALL grounds!
        ];
        if (targetGround) {
          courtConditions.push({ ground: { name: { contains: targetGround.name } } });
        }
        activeBanConditions.push({ OR: courtConditions });
      }

      const bans = await prisma.userBan.findMany({
        where: {
          AND: activeBanConditions,
        },
        include: {
          user: { select: { id: true, full_name: true, phone_number: true, iin: true, email: true, is_banned: true, banned_until: true, role: true } },
          ground: { select: { id: true, name: true, type: true, address: true } },
        },
        distinct: ['user_id'],
        orderBy: { created_at: 'desc' },
        skip,
        take,
      });

      const currentlyBannedUsers = bans.map((b) => b.user).filter(Boolean);

      return res.json({
        success: true,
        page,
        limit,
        data: {
          bansHistory: bans,
          currentlyBannedUsers,
        },
      });
    } catch (error: any) {
      console.error('[AdminController.getBansList]', error);
      return res.status(500).json({ success: false, message: error.message });
    }
  }

  /**
   * POST /api/v1/admin/users/:userId/unban
   * Manually unban a user (Amnesty)
   */
  public static async unbanUser(req: Request, res: Response) {
    try {
      const { userId } = req.params;

      const user = await prisma.user.findUnique({ where: { id: userId } });
      if (!user) {
        return res.status(404).json({ success: false, message: 'Пользователь не найден' });
      }

      // Unban user (explicit safe select without sensitive credentials)
      const updatedUser = await prisma.user.update({
        where: { id: userId },
        data: {
          is_banned: false,
          banned_until: null,
          is_blocked: false,
        },
        select: {
          id: true,
          full_name: true,
          phone_number: true,
          iin: true,
          email: true,
          role: true,
          roles: true,
          is_blocked: true,
          is_banned: true,
          banned_until: true,
          created_at: true,
        },
      });

      // Mark user ban logs as resolved
      await prisma.userBan.updateMany({
        where: { user_id: userId, is_resolved: false },
        data: { is_resolved: true },
      });

      return res.json({
        success: true,
        message: `Пользователь "${updatedUser.full_name}" успешно разблокирован (Амнистия применена).`,
        data: updatedUser,
      });
    } catch (error: any) {
      console.error('[AdminController.unbanUser]', error);
      return res.status(500).json({ success: false, message: error.message });
    }
  }

  /**
   * GET /api/v1/admin/users
   * Get list of registered users with search (?search=), filter (?filter=all|new|blocked), and pagination
   */
  public static async getUsersList(req: Request, res: Response) {
    try {
      const { filter, search } = req.query;
      const andConditions: Prisma.UserWhereInput[] = [];
      const now = new Date();
      const activeBlockedWhere: Prisma.UserWhereInput = {
        OR: [
          { is_blocked: true },
          {
            AND: [
              { is_banned: true },
              { OR: [{ banned_until: null }, { banned_until: { gt: now } }] },
            ],
          },
        ],
      };

      // Search across name, IIN, phone (with formatted phone normalization), and email
      if (search && typeof search === 'string' && search.trim()) {
        const query = search.trim();
        const searchOr: Prisma.UserWhereInput[] = [
          { full_name: { contains: query, mode: 'insensitive' } },
          { iin: { contains: query } },
          { phone_number: { contains: query } },
          { email: { contains: query, mode: 'insensitive' } },
        ];

        const digitsOnly = query.replace(/\D/g, '');
        if (digitsOnly.length >= 3) {
          const phoneCandidates = new Set<string>([digitsOnly]);
          if (digitsOnly.length === 10) {
            phoneCandidates.add(`+7${digitsOnly}`);
            phoneCandidates.add(`7${digitsOnly}`);
            phoneCandidates.add(`8${digitsOnly}`);
          } else if (digitsOnly.length === 11 && (digitsOnly.startsWith('7') || digitsOnly.startsWith('8'))) {
            const last10 = digitsOnly.slice(1);
            phoneCandidates.add(last10);
            phoneCandidates.add(`+7${last10}`);
            phoneCandidates.add(`7${last10}`);
            phoneCandidates.add(`8${last10}`);
          } else if (digitsOnly.length > 10) {
            const last10 = digitsOnly.slice(-10);
            phoneCandidates.add(last10);
            phoneCandidates.add(`+7${last10}`);
          }
          if (digitsOnly.length >= 4 && (digitsOnly.startsWith('7') || digitsOnly.startsWith('8'))) {
            const withoutPrefix = digitsOnly.slice(1);
            if (withoutPrefix.length >= 3) {
              phoneCandidates.add(withoutPrefix);
              phoneCandidates.add(`+7${withoutPrefix}`);
            }
          }

          for (const candidate of phoneCandidates) {
            if (candidate !== query) {
              searchOr.push({ phone_number: { contains: candidate } });
            }
          }
          if (digitsOnly !== query) {
            searchOr.push({ iin: { contains: digitsOnly } });
          }
        }

        andConditions.push({ OR: searchOr });
      }

      // Filter modes combined via AND so search + filter narrow rather than broaden
      if (filter === 'new') {
        const twentyFourHoursAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000);
        andConditions.push({ created_at: { gte: twentyFourHoursAgo } });
      } else if (filter === 'blocked') {
        andConditions.push(activeBlockedWhere);
      }

      const whereClause: Prisma.UserWhereInput = andConditions.length > 0 ? { AND: andConditions } : {};

      const { page: pageNum, limit: limitNum, skip, take } = parsePagination(req.query as Record<string, any>, 50, 100);

      const [total, users, summaryTotal, summaryBlocked, summarySchool] = await Promise.all([
        prisma.user.count({ where: whereClause }),
        prisma.user.findMany({
          where: whereClause,
          select: {
            id: true,
            full_name: true,
            phone_number: true,
            iin: true,
            email: true,
            role: true,
            roles: true,
            is_blocked: true,
            is_banned: true,
            banned_until: true,
            reliability_score: true,
            games_attended: true,
            games_missed: true,
            late_cancels: true,
            lobby_cooldown_until: true,
            created_at: true,
          },
          orderBy: { created_at: 'desc' },
          skip,
          take,
        }),
        prisma.user.count(),
        prisma.user.count({ where: activeBlockedWhere }),
        prisma.user.count({
          where: {
            OR: [
              { role: { equals: 'school', mode: 'insensitive' } },
              { role: { equals: 'teacher', mode: 'insensitive' } },
              { roles: { hasSome: ['school', 'SCHOOL', 'School', 'teacher', 'TEACHER', 'Teacher'] } },
            ],
          },
        }),
      ]);

      const summaryActive = Math.max(0, summaryTotal - summaryBlocked);
      const totalPages = Math.max(1, Math.ceil(total / limitNum));

      const formattedUsers = users.map((u) => {
        const isCurrentlyBlocked = Boolean(
          u.is_blocked || (u.is_banned && (!u.banned_until || new Date(u.banned_until) > now))
        );

        const userRoles: string[] = Array.isArray(u.roles) && u.roles.length > 0
          ? u.roles.map((r: string) => r.toLowerCase())
          : [(u.role || 'user').toLowerCase()];

        // Normalize highest-level role for legacy views: 'ADMIN' | 'SCHOOL' | 'TESTER' | 'USER'
        let normalizedRole = 'USER';
        if (userRoles.includes('admin') || userRoles.includes('superadmin')) {
          normalizedRole = 'ADMIN';
        } else if (userRoles.includes('school') || userRoles.includes('teacher')) {
          normalizedRole = 'SCHOOL';
        } else if (userRoles.includes('tester')) {
          normalizedRole = 'TESTER';
        } else {
          normalizedRole = 'USER';
        }

        return {
          id: u.id,
          full_name: u.full_name,
          fullName: u.full_name,
          phone_number: u.phone_number,
          phoneNumber: u.phone_number,
          iin: u.iin,
          email: u.email || '',
          role: normalizedRole,
          roles: userRoles,
          rawRole: u.role,
          status: isCurrentlyBlocked ? 'BLOCKED' : 'ACTIVE',
          is_blocked: isCurrentlyBlocked,
          isBlocked: isCurrentlyBlocked,
          is_banned: u.is_banned,
          banned_until: u.banned_until,
          reliability_score:
            typeof u.reliability_score === 'number'
              ? u.reliability_score
              : RELIABILITY_CONFIG.DEFAULT_SCORE,
          rating: scoreToStars(
            typeof u.reliability_score === 'number'
              ? u.reliability_score
              : RELIABILITY_CONFIG.DEFAULT_SCORE
          ),
          games_attended: typeof u.games_attended === 'number' ? u.games_attended : 0,
          games_missed: typeof u.games_missed === 'number' ? u.games_missed : 0,
          late_cancels: typeof u.late_cancels === 'number' ? u.late_cancels : 0,
          lobby_cooldown_until: u.lobby_cooldown_until,
          created_at: u.created_at,
          createdAt: u.created_at,
        };
      });

      return res.json({
        success: true,
        total,
        page: pageNum,
        limit: limitNum,
        totalPages,
        summary: {
          total: summaryTotal,
          active: summaryActive,
          school: summarySchool,
          blocked: summaryBlocked,
        },
        data: formattedUsers,
      });
    } catch (error: any) {
      console.error('[AdminController.getUsersList]', error);
      return res.status(500).json({ success: false, message: error.message });
    }
  }

  /**
   * PATCH /api/v1/admin/users/:id/status
   * POST /api/v1/admin/users/:id/status
   * Toggle user active/blocked status
   */
  public static async updateUserStatus(req: Request, res: Response) {
    try {
      const userId = req.params.id || (req.params as any).userId;
      const { status, is_blocked, reason } = req.body;

      const user = await prisma.user.findUnique({ where: { id: userId } });
      if (!user) {
        return res.status(404).json({ success: false, message: 'Пользователь не найден' });
      }

      const shouldBlock = status === 'BLOCKED' || is_blocked === true || status === 'blocked';
      const permanentBanDate = new Date('2099-12-31T23:59:59.000Z');
      const bannedUntil = shouldBlock ? permanentBanDate : null;

      const updatedUser = await prisma.user.update({
        where: { id: userId },
        data: {
          is_blocked: shouldBlock,
          is_banned: shouldBlock,
          banned_until: bannedUntil,
        },
      });

      if (shouldBlock) {
        await prisma.userBan.create({
          data: {
            user_id: userId,
            reason: reason || 'Заблокирован администратором через панель управления пользователями',
            banned_until: permanentBanDate,
            is_resolved: false,
          },
        });
      } else {
        await prisma.userBan.updateMany({
          where: { user_id: userId, is_resolved: false },
          data: { is_resolved: true },
        });
      }

      return res.json({
        success: true,
        message: shouldBlock
          ? `Пользователь "${updatedUser.full_name}" успешно заблокирован`
          : `Пользователь "${updatedUser.full_name}" успешно разблокирован`,
        data: {
          id: updatedUser.id,
          full_name: updatedUser.full_name,
          status: shouldBlock ? 'BLOCKED' : 'ACTIVE',
          is_blocked: shouldBlock,
        },
      });
    } catch (error: any) {
      console.error('[AdminController.updateUserStatus]', error);
      return res.status(500).json({ success: false, message: error.message });
    }
  }

  /**
   * PATCH /api/v1/admin/users/:id/roles
   * PATCH /api/v1/admin/users/:id/role
   * POST /api/v1/admin/users/:id/roles
   * POST /api/v1/admin/users/:id/role
   * Update user roles (array of 'admin' | 'school' | 'tester' | 'user')
   */
  public static async updateUserRoles(req: Request, res: Response) {
    try {
      const userId = req.params.id || (req.params as any).userId;
      const { roles, role } = req.body;

      let inputRoles: string[] = [];
      if (Array.isArray(roles)) {
        inputRoles = roles;
      } else if (typeof roles === 'string') {
        inputRoles = roles.split(',').map((r) => r.trim());
      } else if (role) {
        inputRoles = [role];
      }

      if (inputRoles.length === 0) {
        return res.status(400).json({
          success: false,
          message: 'Укажите хотя бы одну роль для пользователя (ADMIN, SCHOOL, TESTER, USER)',
        });
      }

      const user = await prisma.user.findUnique({ where: { id: userId } });
      if (!user) {
        return res.status(404).json({ success: false, message: 'Пользователь не найден' });
      }

      const normalizedRolesSet = new Set<string>();

      for (const r of inputRoles) {
        const rLower = String(r).trim().toLowerCase();
        if (rLower === 'admin' || rLower === 'superadmin') {
          normalizedRolesSet.add('admin');
        } else if (rLower === 'school' || rLower === 'teacher') {
          normalizedRolesSet.add('school');
        } else if (rLower === 'tester') {
          normalizedRolesSet.add('tester');
        } else if (rLower === 'user' || rLower === 'client' || rLower === 'player') {
          normalizedRolesSet.add('user');
        }
      }

      // Always ensure at least 'user' role is present
      if (normalizedRolesSet.size === 0) {
        normalizedRolesSet.add('user');
      }

      const finalRoles = Array.from(normalizedRolesSet);
      const primaryRole = finalRoles.includes('admin')
        ? 'admin'
        : (finalRoles.includes('school') ? 'school' : (finalRoles.includes('tester') ? 'tester' : 'client'));

      const updatedUser = await prisma.user.update({
        where: { id: userId },
        data: {
          roles: finalRoles,
          role: primaryRole,
        },
      });

      const roleDisplayNames: Record<string, string> = {
        admin: '🔴 Admin',
        school: '🏫 School',
        tester: '🧪 Tester',
        user: '🟢 User',
      };

      const labels = finalRoles.map((r) => roleDisplayNames[r] || r).join(', ');

      return res.json({
        success: true,
        message: `Роли пользователя "${updatedUser.full_name}" успешно обновлены: ${labels}`,
        data: {
          id: updatedUser.id,
          full_name: updatedUser.full_name,
          roles: updatedUser.roles,
          role: updatedUser.roles[0] ? updatedUser.roles[0].toUpperCase() : 'USER',
        },
      });
    } catch (error: any) {
      console.error('[AdminController.updateUserRoles]', error);
      return res.status(500).json({ success: false, message: error.message });
    }
  }

  // Alias for backward compatibility
  public static async updateUserRole(req: Request, res: Response) {
    return AdminController.updateUserRoles(req, res);
  }

  /**
   * POST /api/v1/admin/users/:id/reset-password
   * Set new password for user by administrator
   */
  public static async adminResetPassword(req: Request, res: Response) {
    try {
      const userId = req.params.id || (req.params as any).userId;
      const { password, newPassword } = req.body;
      const targetPassword = (password || newPassword || '').trim();

      if (!targetPassword || targetPassword.length < 6) {
        return res.status(400).json({
          success: false,
          message: 'Пароль должен содержать минимум 6 символов',
        });
      }

      const user = await prisma.user.findUnique({ where: { id: userId } });
      if (!user) {
        return res.status(404).json({ success: false, message: 'Пользователь не найден' });
      }

      const password_hash = await bcrypt.hash(targetPassword, 10);

      await prisma.user.update({
        where: { id: userId },
        data: {
          password_hash,
          reset_password_token: null,
          reset_password_expires: null,
        },
      });

      return res.json({
        success: true,
        message: `Пароль для пользователя "${user.full_name}" успешно изменен`,
      });
    } catch (error: any) {
      console.error('[AdminController.adminResetPassword]', error);
      return res.status(500).json({ success: false, message: error.message });
    }
  }

  /**
   * PATCH /api/v1/admin/users/:id/email
   * POST /api/v1/admin/users/:id/email
   * Update user email by administrator
   */
  public static async updateUserEmail(req: Request, res: Response) {
    try {
      const userId = req.params.id || (req.params as any).userId;
      const { email } = req.body;
      const targetEmail = (email || '').trim().toLowerCase();

      if (!targetEmail || !EMAIL_REGEX.test(targetEmail)) {
        return res.status(400).json({
          success: false,
          message: 'Укажите корректный адрес электронной почты (например, user@example.kz)',
        });
      }

      const user = await prisma.user.findUnique({ where: { id: userId } });
      if (!user) {
        return res.status(404).json({ success: false, message: 'Пользователь не найден' });
      }

      // Check if email already used by someone else
      const existing = await prisma.user.findFirst({
        where: {
          email: targetEmail,
          id: { not: userId },
        },
      });

      if (existing) {
        return res.status(400).json({
          success: false,
          message: 'Данный Email уже привязан к другому пользователю',
        });
      }

      const updatedUser = await prisma.user.update({
        where: { id: userId },
        data: {
          email: targetEmail,
          pending_email: null,
          email_verification_code: null,
          email_verification_expires: null,
        },
      });

      return res.json({
        success: true,
        message: `Email пользователя "${updatedUser.full_name}" успешно обновлен на "${targetEmail}"`,
        data: {
          id: updatedUser.id,
          full_name: updatedUser.full_name,
          email: updatedUser.email,
        },
      });
    } catch (error: any) {
      console.error('[AdminController.updateUserEmail]', error);
      return res.status(500).json({ success: false, message: error.message });
    }
  }

  /**
   * POST /api/v1/admin/users/:userId/ban
   * Manually issue ban with flexible duration (24h, 7d, 30d, PERMANENT)
   */
  public static async banUser(req: Request, res: Response) {
    try {
      const { userId } = req.params;
      const { duration, courtId, groundId, ground_id, reason } = req.body;

      const user = await prisma.user.findUnique({ where: { id: userId } });
      if (!user) {
        return res.status(404).json({ success: false, message: 'Пользователь не найден' });
      }

      const now = new Date();
      let bannedUntil = new Date(now.getTime() + 24 * 60 * 60 * 1000); // default 24h
      let durationLabel = '24 часа';

      if (duration === '7d') {
        bannedUntil = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
        durationLabel = '7 дней';
      } else if (duration === '30d') {
        bannedUntil = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
        durationLabel = '30 дней';
      } else if (duration === 'PERMANENT') {
        bannedUntil = new Date('2099-12-31T23:59:59.000Z');
        durationLabel = 'Навсегда';
      }

      const targetGroundId = courtId || groundId || ground_id || null;
      const banReason = reason || `Заблокирован администратором (${durationLabel})`;

      const updatedUser = await prisma.user.update({
        where: { id: userId },
        data: {
          is_blocked: true,
          is_banned: true,
          banned_until: bannedUntil,
        },
        select: {
          id: true,
          full_name: true,
          phone_number: true,
          iin: true,
          email: true,
          role: true,
          roles: true,
          is_blocked: true,
          is_banned: true,
          banned_until: true,
          created_at: true,
        },
      });

      const banLog = await prisma.userBan.create({
        data: {
          user_id: userId,
          ground_id: targetGroundId,
          reason: banReason,
          banned_until: bannedUntil,
          is_resolved: false,
        },
      });

      return res.json({
        success: true,
        message: `Пользователь "${updatedUser.full_name}" успешно заблокирован (${durationLabel}).`,
        data: {
          user: updatedUser,
          banLog,
        },
      });
    } catch (error: any) {
      console.error('[AdminController.banUser]', error);
      return res.status(500).json({ success: false, message: error.message });
    }
  }
}

