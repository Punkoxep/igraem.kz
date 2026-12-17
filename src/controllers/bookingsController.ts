import { Request, Response } from 'express';
import { prisma } from '../config/prisma';
import {
  AuthenticatedRequest,
  isAdmin,
  checkUserActiveBan,
} from '../middlewares/authMiddleware';
import { v4 as uuidv4 } from 'uuid';
import jwt from 'jsonwebtoken';
import { ENV } from '../config/env';
import {
  getLocalNow,
  normalizeBookingDate,
  parseDateInLocalTime,
  parseTimeToMinutes,
  checkSchoolHoursConflict,
} from '../utils/dateUtils';
import { findOverlappingApprovedEvent } from '../utils/scheduleUtils';
import { getPublicErrorMessage } from '../utils/errorHandler';
import { calculateDistanceMeters, extractCoords } from '../utils/geoUtils';
import { NotificationService } from '../services/notificationService';
import { InAppNotificationService } from '../services/inAppNotificationService';
import { TTLockService } from '../services/ttlockService';
import { extractLockLogFields, recordLockAccessLog } from '../services/lockAccessLogService';
import { sanitizePublicGround } from '../utils/dtoSanitizer';
import { parsePagination } from '../utils/pagination';
import { acquireAdvisoryLock, acquireAdvisoryLocks } from '../utils/dbLock';
import { RELIABILITY_CONFIG } from '../config/reliabilityConfig';
import { ReliabilityService } from '../services/reliabilityService';

class BookingHttpError extends Error {
  public readonly statusCode: number;
  public readonly payload?: Record<string, any>;

  constructor(statusCode: number, message: string, payload?: Record<string, any>) {
    super(message);
    this.statusCode = statusCode;
    this.payload = payload;
  }
}

export class BookingsController {
  /**
   * Builds a safe Prisma `OR` filter array for matching a user's `JoinRequest` rows
   * without ever emitting `{ user_iin: undefined }` or `{ user_phone: undefined }`.
   */
  private static buildUserJoinOrFilters(user: {
    id?: string | null;
    iin?: string | null;
    phone_number?: string | null;
  }): any[] {
    const filters: any[] = [];
    if (user.id) {
      filters.push({ user_id: user.id });
    }
    if (typeof user.iin === 'string' && user.iin.trim()) {
      filters.push({ user_iin: user.iin.trim() });
    }
    if (typeof user.phone_number === 'string' && user.phone_number.trim()) {
      filters.push({ user_phone: user.phone_number.trim() });
    }
    return filters;
  }
  /**
   * Проверка наслоения бронирований для конкретного пользователя.
   * 
   * Предотвращает одновременное нахождение пользователя в двух играх (как в роли организатора,
   * так и в роли утвержденного участника команды).
   * 
   * @param userId - ID пользователя
   * @param bookingDate - Дата в формате YYYY-MM-DD
   * @param startTime - Время начала слота HH:mm
   * @param endTime - Время окончания слота HH:mm
   * @param excludeBookingId - ID текущей брони при редактировании/продлении
   * @returns true, если найдено пересечение по времени
   */
  public static async checkUserHasOverlap(
    userId: string,
    bookingDate: string,
    startTime: string,
    endTime: string,
    excludeBookingId?: string,
    dbClient: any = prisma
  ): Promise<boolean> {
    const activeBookings = await dbClient.booking.findMany({
      where: {
        booking_date: bookingDate,
        status: { in: ['confirmed', 'active', 'upcoming', 'CONFIRMED', 'ACTIVE', 'UPCOMING', 'pending', 'PENDING'] },
        ...(excludeBookingId ? { id: { not: excludeBookingId } } : {}),
        OR: [
          { host_user_id: userId },
          { guests: { some: { user_id: userId, status: 'approved' } } },
        ],
      },
    });

    const overlap = activeBookings.find(
      (b: any) => startTime < b.end_time && endTime > b.start_time
    );

    return !!overlap;
  }

  /**
   * Создание нового бронирования слота спортивной площадки организатором (Хостом).
   * 
   * Бизнес-правила:
   * 1. Валидация блокировок: проверяется глобальный бан пользователя и бан на конкретной площадке (`UserBan`).
   * 2. Контроль наслоений: отклоняет создание при пересечении с другими бронями, школьными часами (Passage Mode)
   *    или одобренными турнирами/мероприятиями.
   * 3. Генерация инвайтов: формирует криптографический `invite_token` для приглашения сокомандников по ссылке.
   * 
   * @route POST /api/v1/bookings
   * @access Private (Authenticated User)
   */
  public static async createBooking(req: AuthenticatedRequest, res: Response) {
    try {
      if (!req.user) return res.status(401).json({ success: false, message: 'Не авторизован' });

      const { ground_id, booking_date, start_time, end_time, total_price } = req.body;

      if (!ground_id || !booking_date || !start_time || !end_time) {
        return res.status(400).json({
          success: false,
          message: 'Укажите площадка, дату (YYYY-MM-DD), время начала и окончания (HH:mm)',
        });
      }

      // Verify ground exists (with resilient lookup)
      let ground = await prisma.ground.findUnique({ where: { id: ground_id } });
      if (!ground) {
        if (ground_id === 'school-11-football' || ground_id.includes('football')) {
          ground = await prisma.ground.findFirst({ where: { type: 'football', status: 'ACTIVE' } });
        } else if (ground_id === 'school-11-basketball' || ground_id.includes('basketball')) {
          ground = await prisma.ground.findFirst({ where: { type: 'basketball', status: 'ACTIVE' } });
        } else {
          ground = await prisma.ground.findFirst({ where: { status: 'ACTIVE' } });
        }
      }
      if (!ground) {
        return res.status(404).json({ success: false, message: 'Площадка не найдена' });
      }
      if (ground.status && ground.status !== 'ACTIVE') {
        return res.status(400).json({
          success: false,
          message: 'Площадка временно недоступна для бронирования (находится в сборке или на ремонте)',
        });
      }
      const actualGroundId = ground.id;

      // Check if user has an active booking restriction (global or venue-specific)
      const banState = await checkUserActiveBan(req.user.id, actualGroundId);

      if (banState.isBanned) {
        const blockedUntilDate =
          banState.blockedUntil || new Date(Date.now() + 24 * 60 * 60 * 1000);
        const reason =
          banState.reason ||
          'Неявка или опоздание на забронированное время (нарушение правил площадки)';

        return res.status(403).json({
          success: false,
          error: 'BOOKING_BLOCKED',
          message: 'Бронирование временно недоступно',
          reason: reason,
          blocked_until: blockedUntilDate.toISOString(),
        });
      }

      // Normalize booking_date from DD.MM.YYYY to YYYY-MM-DD if needed
      const normalizedBookingDate = normalizeBookingDate(booking_date);

      // Check if slot's end time is in the past (Kazakhstan +05:00)
      const bookingEndDateTime = parseDateInLocalTime(normalizedBookingDate, end_time);
      const now = new Date();

      if (isNaN(bookingEndDateTime.getTime())) {
        return res.status(400).json({
          success: false,
          message: 'Некорректный формат даты или времени бронирования',
        });
      }

      // Slot is considered past ONLY when current time >= end_time of the slot
      if (bookingEndDateTime.getTime() <= now.getTime()) {
        return res.status(400).json({
          success: false,
          message: 'Нельзя забронировать время, которое уже прошло',
        });
      }

      if (start_time >= end_time) {
        return res.status(400).json({
          success: false,
          message: 'Время окончания должно быть позже времени начала',
        });
      }

      // Check School Hours reservation rule with day-of-week selection (Kazakhstan +05:00)
      if (checkSchoolHoursConflict(ground, normalizedBookingDate, start_time, end_time)) {
        return res.status(400).json({
          success: false,
          message: 'Данное время зарезервировано для школьных занятий',
        });
      }

      // Calculate duration of the requested booking in minutes and hours
      const newDurationMinutes = parseTimeToMinutes(end_time) - parseTimeToMinutes(start_time);
      const newDurationHours = newDurationMinutes / 60;

      if (newDurationMinutes <= 0) {
        return res.status(400).json({
          success: false,
          message: 'Время окончания должно быть позже времени начала',
        });
      }

      if (newDurationHours > 3) {
        return res.status(400).json({
          success: false,
          message: 'В одной брони можно выбрать максимум 3 часа подряд',
        });
      }

      // Server-side price calculation (never trust client total_price)
      const serverCalculatedPrice =
        Math.round((Number(ground.cost_per_hour) || 0) * newDurationHours * 100) / 100;

      const invite_token = uuidv4();

      // Transactional re-check & insert under advisory locks (prevents double-booking & 3h limit races)
      const booking = await prisma.$transaction(async (tx) => {
        await acquireAdvisoryLocks(tx, [
          `ground:${actualGroundId}:${normalizedBookingDate}`,
          `user:${req.user!.id}:${normalizedBookingDate}`,
        ]);

        // 1. Re-check daily 3-hour limit for user
        const existingUserDayBookings = await tx.booking.findMany({
          where: {
            host_user_id: req.user!.id,
            booking_date: normalizedBookingDate,
            status: { in: ['confirmed', 'active', 'upcoming', 'CONFIRMED', 'ACTIVE', 'UPCOMING', 'pending', 'PENDING'] },
          },
        });

        const totalExistingMinutes = existingUserDayBookings.reduce((sum, b) => {
          const dur = parseTimeToMinutes(b.end_time) - parseTimeToMinutes(b.start_time);
          return sum + (dur > 0 ? dur : 0);
        }, 0);

        const totalExistingHours = totalExistingMinutes / 60;

        if (totalExistingHours + newDurationHours > 3) {
          throw new BookingHttpError(
            400,
            `Превышен суточный лимит бронирований (максимум 3 часа в сутки на пользователя). У вас уже забронировано ${totalExistingHours} ч на ${normalizedBookingDate}. Доступно для бронирования: ${Math.max(0, 3 - totalExistingHours)} ч.`
          );
        }

        // 2. Re-check overlapping bookings on the target ground
        const existingOverlap = await tx.booking.findFirst({
          where: {
            ground_id: actualGroundId,
            booking_date: normalizedBookingDate,
            status: { in: ['confirmed', 'active', 'upcoming', 'CONFIRMED', 'ACTIVE', 'UPCOMING', 'pending', 'PENDING'] },
            OR: [
              { start_time: { lte: start_time }, end_time: { gt: start_time } },
              { start_time: { lt: end_time }, end_time: { gte: end_time } },
              { start_time: { gte: start_time }, end_time: { lte: end_time } },
            ],
          },
        });

        if (existingOverlap) {
          throw new BookingHttpError(409, 'Этот временной слот уже забронирован другим пользователем', {
            error: 'Этот временной слот уже забронирован другим пользователем',
          });
        }

        // 3. Re-check user's own overlapping bookings across any ground
        const userActiveBookings = await tx.booking.findMany({
          where: {
            booking_date: normalizedBookingDate,
            status: 'confirmed',
            OR: [
              { host_user_id: req.user!.id },
              { guests: { some: { user_id: req.user!.id } } },
            ],
          },
          include: { ground: true },
        });

        const userOverlap = userActiveBookings.find(
          (b) => start_time < b.end_time && end_time > b.start_time
        );

        if (userOverlap) {
          const groundName = userOverlap.ground ? userOverlap.ground.name : 'другое поле';
          const timeWindow = `${userOverlap.start_time}-${userOverlap.end_time}`;
          throw new BookingHttpError(
            400,
            `Вы не можете забронировать эту площадку, так как у вас уже есть активная бронь на другое поле в это же время (${groundName}, ${timeWindow}).`
          );
        }

        // 4. Re-check approved Events on this ground, date, and time window
        const conflictingEvent = await findOverlappingApprovedEvent(
          actualGroundId,
          normalizedBookingDate,
          start_time,
          end_time,
          tx
        );
        if (conflictingEvent) {
          throw new BookingHttpError(
            409,
            `Данное время занято одобренным мероприятием «${conflictingEvent.title}» (${conflictingEvent.start_time} - ${conflictingEvent.end_time})`
          );
        }

        return tx.booking.create({
          data: {
            ground_id: actualGroundId,
            host_user_id: req.user!.id,
            booking_date: normalizedBookingDate,
            start_time,
            end_time,
            total_price: serverCalculatedPrice,
            status: 'confirmed',
            payment_status: 'paid',
            invite_token,
          },
          include: {
            ground: true,
            host_user: {
              select: { id: true, full_name: true, phone_number: true, iin: true },
            },
          },
        });
      });

      return res.status(201).json({
        success: true,
        message: 'Бронирование успешно создано',
        data: booking,
      });
    } catch (error: any) {
      if (error instanceof BookingHttpError) {
        return res.status(error.statusCode).json({
          success: false,
          ...(error.payload || {}),
          message: error.message,
        });
      }
      console.error('[BookingsController.createBooking]', error);
      return res.status(500).json({ success: false, message: getPublicErrorMessage(error) });
    }
  }

  /**
   * Получение истории и текущих бронирований текущего пользователя.
   * 
   * Агрегирует сессии, где пользователь является хостом (создателем)
   * либо гостем/сокомандником (`BookingGuest`).
   * Включает антикеширующие заголовки `Cache-Control` для моментальной синхронизации UI.
   * 
   * @route GET /api/v1/bookings/my
   * @access Private (Authenticated User)
   */
  public static async getMyBookings(req: AuthenticatedRequest, res: Response) {
    try {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');

      if (!req.user) return res.status(401).json({ success: false, message: 'Не авторизован' });

      const currentUserId = req.user.id;
      const userPhone = req.user.phone_number;
      const userIin = req.user.iin;
      const { page, limit, skip, take } = parsePagination(req.query, 50, 100);

      // 1. Hosted bookings
      const hostedBookings = await prisma.booking.findMany({
        where: {
          host_user_id: currentUserId,
          status: { notIn: ['cancelled', 'CANCELLED'] },
        },
        include: {
          ground: true,
          pickupLobby: { select: { id: true, title: true, status: true, sportType: true } },
          host_user: { select: { id: true, full_name: true, phone_number: true, email: true, avatar_url: true } },
          guests: {
            where: { status: 'approved' },
            include: {
              user: { select: { id: true, full_name: true, phone_number: true, email: true, avatar_url: true } },
            },
          },
        },
        orderBy: { booking_date: 'desc' },
        skip,
        take,
      });

      // 2. Joined as guest in bookingGuest strictly by user_id
      const joinedGuestSlots = await prisma.bookingGuest.findMany({
        where: {
          user_id: currentUserId,
          status: 'approved', // Exclude 'left' or 'cancelled'
          booking: {
            status: { notIn: ['cancelled', 'CANCELLED'] },
          },
        },
        include: {
          booking: {
            include: {
              ground: true,
              pickupLobby: { select: { id: true, title: true, status: true, sportType: true } },
              host_user: { select: { id: true, full_name: true, phone_number: true, email: true, avatar_url: true } },
              guests: {
                where: { status: 'approved' },
                include: { user: { select: { id: true, full_name: true, phone_number: true, email: true, avatar_url: true } } },
              },
            },
          },
        },
        orderBy: { created_at: 'desc' },
      });

      // 3. Fallback: approved JoinRequests for this user (user_id first, then phone/IIN)
      const orJoinConditions: any[] = [{ user_id: currentUserId }];
      if (userPhone) {
        orJoinConditions.push({ user_phone: userPhone });
      }
      if (userIin) {
        orJoinConditions.push({ user_iin: userIin });
      }

      const approvedJoinRequests = await prisma.joinRequest.findMany({
        where: {
          status: { in: ['APPROVED', 'approved', 'ACCEPTED', 'accepted'] },
          OR: orJoinConditions,
          booking: {
            status: { notIn: ['cancelled', 'CANCELLED'] },
          },
        },
        include: {
          booking: {
            include: {
              ground: true,
              pickupLobby: { select: { id: true, title: true, status: true, sportType: true } },
              host_user: { select: { id: true, full_name: true, phone_number: true, email: true, avatar_url: true } },
              guests: {
                where: { status: 'approved' },
                include: { user: { select: { id: true, full_name: true, phone_number: true, email: true, avatar_url: true } } },
              },
            },
          },
        },
        orderBy: { created_at: 'desc' },
      });

      const hostedFormatted = hostedBookings.map((b) => ({
        ...b,
        isParticipant: false,
        is_participant: false,
        isHost: true,
        is_host: true,
        participantsCount: 1 + (b.guests?.length || 0),
      }));

      const seenJoinedBookingIds = new Set<string>();
      const joinedFormatted: any[] = [];

      for (const g of joinedGuestSlots) {
        if (g.booking && g.status === 'approved' && g.booking.host_user_id !== currentUserId) {
          if (!seenJoinedBookingIds.has(g.booking.id)) {
            seenJoinedBookingIds.add(g.booking.id);
            joinedFormatted.push({
              ...g.booking,
              isParticipant: true,
              is_participant: true,
              isHost: false,
              is_host: false,
              guestId: g.id,
              participantsCount: 1 + (g.booking.guests?.length || 0),
            });
          }
        }
      }

      for (const jr of approvedJoinRequests) {
        if (jr.booking && jr.booking.host_user_id !== currentUserId) {
          if (!seenJoinedBookingIds.has(jr.booking.id)) {
            seenJoinedBookingIds.add(jr.booking.id);
            joinedFormatted.push({
              ...jr.booking,
              isParticipant: true,
              is_participant: true,
              isHost: false,
              is_host: false,
              joinRequestId: jr.id,
              participantsCount: 1 + (jr.booking.guests?.length || 0),
            });
          }
        }
      }

      return res.json({
        success: true,
        page,
        limit,
        data: {
          hosted: hostedFormatted,
          joined: joinedFormatted.slice(skip, skip + take),
        },
      });
    } catch (error: any) {
      return res.status(500).json({ success: false, message: error.message });
    }
  }

  /**
   * Получение списка только активных и предстоящих бронирований текущего пользователя.
   * 
   * Фильтрует прошедшие, отмененные или сессии, из которых пользователь вышел (`leaveBooking`).
   * Используется на главном экране и в дашборде игрока для быстрого доступа к открытию дверей (IoT).
   * 
   * @route GET /api/v1/bookings/my-active
   * @access Private (Authenticated User)
   */
  public static async getMyActiveBookings(req: AuthenticatedRequest, res: Response) {
    try {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
      if (!req.user) return res.status(401).json({ success: false, message: 'Не авторизован' });

      const currentUserId = req.user.id;
      const userPhone = req.user.phone_number;
      const userIin = req.user.iin;

      const hostedBookings = await prisma.booking.findMany({
        where: {
          host_user_id: currentUserId,
          status: 'confirmed',
        },
        include: {
          ground: true,
          pickupLobby: { select: { id: true, title: true, status: true, sportType: true } },
          host_user: { select: { id: true, full_name: true, phone_number: true, email: true, avatar_url: true } },
          guests: {
            where: { status: 'approved' },
            include: {
              user: { select: { id: true, full_name: true, phone_number: true, email: true, avatar_url: true } },
            },
          },
        },
        orderBy: { booking_date: 'desc' },
      });

      const joinedGuestSlots = await prisma.bookingGuest.findMany({
        where: {
          user_id: currentUserId,
          status: 'approved', // Strictly exclude 'left'
          booking: {
            status: 'confirmed',
          },
        },
        include: {
          booking: {
            include: {
              ground: true,
              pickupLobby: { select: { id: true, title: true, status: true, sportType: true } },
              host_user: { select: { id: true, full_name: true, phone_number: true, email: true, avatar_url: true } },
              guests: {
                where: { status: 'approved' },
                include: { user: { select: { id: true, full_name: true, phone_number: true, email: true, avatar_url: true } } },
              },
            },
          },
        },
        orderBy: { created_at: 'desc' },
      });

      const orJoinConditions: any[] = [{ user_id: currentUserId }];
      if (userPhone) {
        orJoinConditions.push({ user_phone: userPhone });
      }
      if (userIin) {
        orJoinConditions.push({ user_iin: userIin });
      }

      const approvedJoinRequests = await prisma.joinRequest.findMany({
        where: {
          status: { in: ['APPROVED', 'approved', 'ACCEPTED', 'accepted'] },
          OR: orJoinConditions,
          booking: {
            status: 'confirmed',
          },
        },
        include: {
          booking: {
            include: {
              ground: true,
              pickupLobby: { select: { id: true, title: true, status: true, sportType: true } },
              host_user: { select: { id: true, full_name: true, phone_number: true, email: true, avatar_url: true } },
              guests: {
                where: { status: 'approved' },
                include: { user: { select: { id: true, full_name: true, phone_number: true, email: true, avatar_url: true } } },
              },
            },
          },
        },
        orderBy: { created_at: 'desc' },
      });

      const hostedFormatted = hostedBookings.map((b) => ({
        ...b,
        isParticipant: false,
        is_participant: false,
        isHost: true,
        is_host: true,
        participantsCount: 1 + (b.guests?.length || 0),
      }));

      const seenJoinedBookingIds = new Set<string>();
      const joinedFormatted: any[] = [];

      for (const g of joinedGuestSlots) {
        if (g.booking && g.status === 'approved' && g.booking.host_user_id !== currentUserId) {
          if (!seenJoinedBookingIds.has(g.booking.id)) {
            seenJoinedBookingIds.add(g.booking.id);
            joinedFormatted.push({
              ...g.booking,
              isParticipant: true,
              is_participant: true,
              isHost: false,
              is_host: false,
              guestId: g.id,
              participantsCount: 1 + (g.booking.guests?.length || 0),
            });
          }
        }
      }

      for (const jr of approvedJoinRequests) {
        if (jr.booking && jr.booking.host_user_id !== currentUserId) {
          if (!seenJoinedBookingIds.has(jr.booking.id)) {
            seenJoinedBookingIds.add(jr.booking.id);
            joinedFormatted.push({
              ...jr.booking,
              isParticipant: true,
              is_participant: true,
              isHost: false,
              is_host: false,
              joinRequestId: jr.id,
              participantsCount: 1 + (jr.booking.guests?.length || 0),
            });
          }
        }
      }

      return res.json({
        success: true,
        data: [...hostedFormatted, ...joinedFormatted],
      });
    } catch (error: any) {
      console.error('[BookingsController.getMyActiveBookings]', error);
      return res.status(500).json({ success: false, message: error.message });
    }
  }

  /**
   * Выход участника из совместной сессии игры (Opt-out).
   * 
   * Меняет статус гостя в `BookingGuest` / `JoinRequest` на 'LEFT'/'REJECTED',
   * освобождая место в лимите участников для других желающих без отмены всей сессии.
   * 
   * @route POST /api/v1/bookings/:id/leave
   * @route DELETE /api/v1/bookings/:id/participants/me
   * @access Private (Participant)
   */
  public static async leaveBooking(req: AuthenticatedRequest, res: Response) {
    try {
      if (!req.user) return res.status(401).json({ success: false, message: 'Не авторизован' });

      const bookingId = req.params.id || req.params.bookingId;
      const user = req.user;

      const booking = await prisma.booking.findUnique({
        where: { id: bookingId },
        include: {
          ground: true,
          host_user: true,
        },
      });

      if (!booking) {
        return res.status(404).json({ success: false, message: 'Бронирование не найдено' });
      }

      // If user is host, inform that host should cancel or complete booking instead
      if (booking.host_user_id === user.id) {
        return res.status(400).json({
          success: false,
          message: 'Организатор не может покинуть свою бронь. Для этого отмените бронирование.',
        });
      }

      // 1. Remove/delete from bookingGuest strictly by user_id
      await prisma.bookingGuest.deleteMany({
        where: {
          booking_id: bookingId,
          user_id: user.id,
        },
      });

      // 2. Mark any JoinRequest as CANCELLED (by user_id first, then iin/phone)
      const userFilters: any[] = [{ user_id: user.id }];
      if (user.iin) {
        userFilters.push({ user_iin: user.iin });
      }
      if (user.phone_number) {
        userFilters.push({ user_phone: user.phone_number });
      }

      await prisma.joinRequest.updateMany({
        where: {
          booking_id: bookingId,
          OR: userFilters,
        },
        data: {
          status: 'CANCELLED',
        },
      });

      // 3. Send Web Push notification to Organizer (Host)
      const participantName = user.full_name || 'Игрок';
      const groundName = (booking.ground as any)?.name || 'площадке';
      const startTime = booking.start_time;

      NotificationService.sendParticipantLeftPushToHost(
        booking.host_user_id,
        participantName,
        groundName,
        startTime,
        booking.id
      ).catch((err) => console.warn('[BookingsController.leaveBooking] Push error:', err.message));

      return res.json({
        success: true,
        isParticipant: true,
        message: 'Вы успешно отказались от участия в игре. Ваше место освобождено.',
      });
    } catch (error: any) {
      console.error('[BookingsController.leaveBooking]', error);
      return res.status(500).json({ success: false, message: error.message });
    }
  }

  /**
   * Завершение активного бронирования или сеанса игры.
   * 
   * Двойная модель поведения:
   * - Если запрос отправлен Хостом/Админом: переводит всю сессию в статус 'COMPLETED',
   *   фиксируя фактическое время завершения и освобождая корт.
   * - Если запрос отправлен Гостем/Участником: помечает выход конкретного игрока ('LEFT'),
   *   не затрагивая сессию остальных участников.
   * 
   * @route POST /api/v1/bookings/:id/complete
   * @route POST /api/v1/bookings/:id/finish
   * @access Private (Host or Participant)
   */
  public static async completeBooking(req: AuthenticatedRequest, res: Response) {
    try {
      if (!req.user) return res.status(401).json({ success: false, doorUnlocked: false, message: 'Не авторизован' });

      const { id } = req.params;
      const booking = await prisma.booking.findUnique({
        where: { id },
        include: {
          guests: true,
          ground: { include: { gateways: true } },
        },
      });

      if (!booking) {
        return res.status(404).json({ success: false, doorUnlocked: false, message: 'Бронирование не найдено' });
      }

      // 1. Strict ownership / active participant check BEFORE state transition or lock unlock
      const userIsAdmin = isAdmin(req.user);
      const isHost = booking.host_user_id === req.user.id || userIsAdmin;
      const activeGuest = booking.guests.find(
        (g) => g.user_id === req.user!.id && g.status === 'approved'
      );

      if (!isHost && !activeGuest) {
        return res.status(403).json({
          success: false,
          doorUnlocked: false,
          message: 'Вы не являетесь активным участником этой брони',
        });
      }

      // 2. Strict status check: only active 'confirmed' bookings can be completed with exit unlock
      if ((booking.status || '').toLowerCase() !== 'confirmed') {
        return res.status(403).json({
          success: false,
          doorUnlocked: false,
          message: 'Завершить можно только активное подтвержденное бронирование',
        });
      }

      // 3. Time window & Geofence checks BEFORE unlock (bypassed only for admins)
      if (!userIsAdmin) {
        const normDate = normalizeBookingDate(booking.booking_date);
        const bookingStart = parseDateInLocalTime(normDate, booking.start_time || '00:00');
        const bookingEnd = parseDateInLocalTime(normDate, booking.end_time || '23:59');
        const nowMs = Date.now();
        const windowStart = bookingStart.getTime() - 10 * 60 * 1000;
        const windowEnd = bookingEnd.getTime() + 5 * 60 * 1000;

        if (nowMs < windowStart || nowMs > windowEnd) {
          return res.status(403).json({
            success: false,
            doorUnlocked: false,
            message: 'Завершить бронь с открытием замка можно только во время активного сеанса',
          });
        }

        if (booking.ground) {
          const coords = extractCoords(req.body);
          const allowedRadius = booking.ground.allowed_radius_meters || 50;
          if (
            !coords ||
            calculateDistanceMeters(coords.lat, coords.lon, booking.ground.latitude, booking.ground.longitude) > allowedRadius
          ) {
            return res.status(403).json({
              success: false,
              doorUnlocked: false,
              message: 'Для завершения сеанса и открытия двери необходимо находиться на площадке (в пределах геозоны)',
            });
          }
        }
      }

      const targetLockId = booking.ground?.ttlock_lock_id;
      const gateway = booking.ground?.gateways?.[0];
      const isGatewayOnline = gateway ? gateway.status === 'online' : true;

      if (isHost) {
        // 4A. Atomic DB transition BEFORE TTLock call (prevents TOCTOU / replay unlocks)
        const completedAt = new Date();
        const transition = await prisma.booking.updateMany({
          where: { id, status: 'confirmed' },
          data: { status: 'completed', completed_at: completedAt },
        });

        if (transition.count === 0) {
          return res.status(403).json({
            success: false,
            doorUnlocked: false,
            message: 'Бронирование уже завершено или отменено',
          });
        }

        // Only mark currently approved guests as completed (do not touch guests who already left)
        await prisma.bookingGuest.updateMany({
          where: { booking_id: id, status: 'approved' },
          data: { status: 'completed' },
        });

        await prisma.joinRequest.updateMany({
          where: {
            booking_id: id,
            status: { in: ['PENDING', 'pending'] },
          },
          data: { status: 'CANCELLED' },
        });

        let doorUnlocked = false;
        if (targetLockId) {
          try {
            const unlockRes = await TTLockService.unlockLock(
              targetLockId,
              isGatewayOnline,
              req.user?.email
            );
            await recordLockAccessLog({
              userId: req.user.id,
              groundId: booking.ground_id,
              groundName: booking.ground?.name || null,
              ttlockLockId: targetLockId,
              trigger: 'booking',
              ...extractLockLogFields(unlockRes),
            });
            if (unlockRes && unlockRes.success) {
              doorUnlocked = true;
            }
            await prisma.lockLog.create({
              data: {
                booking_id: booking.id,
                ground_id: booking.ground_id,
                user_id: req.user.id,
                method: 'app_button',
                unlock_type: unlockRes?.mode || 'online_cloud',
                details: 'EXIT_UNLOCKED_ON_COMPLETE',
                success: Boolean(unlockRes?.success),
              },
            }).catch(() => {});
          } catch (err: any) {
            console.warn('[BookingsController.completeBooking] Auto-unlock door on exit error:', err.message);
          }
        }

        const updated = await prisma.booking.findUnique({ where: { id } });

        return res.json({
          success: true,
          isHost: true,
          doorUnlocked,
          message: doorUnlocked
            ? 'Бронь завершена. Дверь разблокирована для выхода!'
            : 'Бронь завершена.',
          data: updated,
        });
      }

      // 4B. Participant path: Atomic transition from 'approved' -> 'left' BEFORE TTLock call
      const guestTransition = await prisma.bookingGuest.updateMany({
        where: {
          id: activeGuest!.id,
          booking_id: id,
          user_id: req.user.id,
          status: 'approved',
        },
        data: { status: 'left' },
      });

      if (guestTransition.count === 0) {
        return res.status(403).json({
          success: false,
          doorUnlocked: false,
          message: 'Вы уже покинули это бронирование',
        });
      }

      const orFilters = BookingsController.buildUserJoinOrFilters(req.user);

      await prisma.joinRequest.updateMany({
        where: {
          booking_id: id,
          OR: orFilters,
        },
        data: { status: 'LEFT' },
      });

      let doorUnlocked = false;
      if (targetLockId) {
        try {
          const unlockRes = await TTLockService.unlockLock(
            targetLockId,
            isGatewayOnline,
            req.user?.email
          );
          await recordLockAccessLog({
            userId: req.user.id,
            groundId: booking.ground_id,
            groundName: booking.ground?.name || null,
            ttlockLockId: targetLockId,
            trigger: 'booking',
            ...extractLockLogFields(unlockRes),
          });
          if (unlockRes && unlockRes.success) {
            doorUnlocked = true;
          }
          await prisma.lockLog.create({
            data: {
              booking_id: booking.id,
              ground_id: booking.ground_id,
              user_id: req.user.id,
              method: 'app_button',
              unlock_type: unlockRes?.mode || 'online_cloud',
              details: 'EXIT_UNLOCKED_ON_COMPLETE',
              success: Boolean(unlockRes?.success),
            },
          }).catch(() => {});
        } catch (err: any) {
          console.warn('[BookingsController.completeBooking] Participant auto-unlock error:', err.message);
        }
      }

      return res.json({
        success: true,
        isParticipant: true,
        doorUnlocked,
        message: doorUnlocked
          ? 'Вы успешно вышли из совместной игры. Дверь разблокирована для выхода!'
          : 'Вы успешно вышли из совместной игры.',
      });
    } catch (error: any) {
      console.error('[BookingsController.completeBooking]', error);
      return res.status(500).json({ success: false, message: error.message });
    }
  }

  /**
   * Продление активного бронирования на +1 час.
   * 
   * Бизнес-правила:
   * 1. Доступно только создателю бронирования (Хосту) либо администраторам.
   * 2. Валидирует, что следующий часовой интервал не занят другой бронью, школьным расписанием или мероприятием.
   * 3. Проверяет непревышение общего графика работы площадки (`operating_schedule`).
   * 
   * @route POST /api/v1/bookings/:id/extend
   * @access Private (Host or Admin)
   */
  public static async extendBooking(req: AuthenticatedRequest, res: Response) {
    try {
      if (!req.user) return res.status(401).json({ success: false, message: 'Не авторизован' });

      const { id } = req.params;

      const metaBooking = await prisma.booking.findUnique({
        where: { id },
        select: { id: true, ground_id: true, booking_date: true, host_user_id: true },
      });

      if (!metaBooking) {
        return res.status(404).json({ success: false, message: 'Бронирование не найдено' });
      }

      if (metaBooking.host_user_id !== req.user.id && !isAdmin(req.user)) {
        return res.status(403).json({
          success: false,
          message: 'Только организатор (создатель) бронирования может продлевать сеанс',
        });
      }

      const extendBanState = await checkUserActiveBan(req.user.id, metaBooking.ground_id);
      if (extendBanState.isBanned) {
        return res.status(403).json({
          success: false,
          error: 'BOOKING_BLOCKED',
          message: 'Бронирование временно недоступно',
          reason: extendBanState.reason,
          blocked_until: extendBanState.blockedUntil?.toISOString(),
        });
      }

      const formatMinutesToTime = (minutes: number) => {
        const h = Math.floor(minutes / 60);
        const m = minutes % 60;
        return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
      };

      const updatedBooking = await prisma.$transaction(async (tx) => {
        await acquireAdvisoryLocks(tx, [
          `ground:${metaBooking.ground_id}:${metaBooking.booking_date}`,
          `user:${req.user!.id}:${metaBooking.booking_date}`,
        ]);

        const booking = await tx.booking.findUnique({
          where: { id },
          include: { ground: true },
        });

        if (!booking) {
          throw new BookingHttpError(404, 'Бронирование не найдено');
        }

        if (booking.host_user_id !== req.user!.id && !isAdmin(req.user)) {
          throw new BookingHttpError(403, 'Только организатор (создатель) бронирования может продлевать сеанс');
        }

        if (booking.status === 'cancelled' || booking.status === 'CANCELLED' || booking.status === 'completed') {
          throw new BookingHttpError(400, 'Нельзя продлить отмененное или уже завершенное бронирование');
        }

        const currentEndMinutes = parseTimeToMinutes(booking.end_time);
        const nextEndMinutes = currentEndMinutes + 60; // +1 hour

        // Check Operating Hours (max 23:00)
        if (nextEndMinutes > parseTimeToMinutes('23:00')) {
          throw new BookingHttpError(400, 'Площадка закрывается в 23:00');
        }

        const nextStartTime = booking.end_time;
        const nextEndTime = formatMinutesToTime(nextEndMinutes);

        // Check School Hours for extended interval
        if (booking.ground && checkSchoolHoursConflict(booking.ground, booking.booking_date, nextStartTime, nextEndTime)) {
          throw new BookingHttpError(400, 'Следующий час зарезервирован для школьных занятий');
        }

        // Check Daily Limit (<= 3h)
        const userDayBookings = await tx.booking.findMany({
          where: {
            host_user_id: req.user!.id,
            booking_date: booking.booking_date,
            status: { in: ['confirmed', 'active', 'upcoming', 'ACTIVE', 'CONFIRMED'] },
          },
        });

        const totalExistingMinutes = userDayBookings.reduce((sum, b) => {
          const dur = parseTimeToMinutes(b.end_time) - parseTimeToMinutes(b.start_time);
          return sum + (dur > 0 ? dur : 0);
        }, 0);

        if (totalExistingMinutes + 60 > 180) {
          throw new BookingHttpError(400, 'Превышен суточный лимит бронирования (максимум 3 часа в день)');
        }

        // Check next hour slot availability on this ground
        const overlappingBookings = await tx.booking.findMany({
          where: {
            ground_id: booking.ground_id,
            booking_date: booking.booking_date,
            status: { in: ['confirmed', 'active', 'upcoming', 'ACTIVE', 'CONFIRMED'] },
            id: { not: booking.id },
          },
        });

        const isNextHourOccupied = overlappingBookings.some(
          (b) => nextStartTime < b.end_time && nextEndTime > b.start_time
        );
        if (isNextHourOccupied) {
          throw new BookingHttpError(409, 'Следующий час уже забронирован другим игроком');
        }

        // Check overlapping approved Events for next hour
        const overlappingEvent = await findOverlappingApprovedEvent(
          booking.ground_id,
          booking.booking_date,
          nextStartTime,
          nextEndTime,
          tx
        );
        if (overlappingEvent) {
          throw new BookingHttpError(409, `Следующий час занят одобренным мероприятием «${overlappingEvent.title}»`);
        }

        const startMinutes = parseTimeToMinutes(booking.start_time);
        const totalDurationHours = Math.max(0, (nextEndMinutes - startMinutes) / 60);
        const updatedTotalPrice =
          Math.round((Number(booking.ground?.cost_per_hour) || 0) * totalDurationHours * 100) / 100;

        return tx.booking.update({
          where: { id: booking.id },
          data: {
            end_time: nextEndTime,
            total_price: updatedTotalPrice,
          },
          include: {
            ground: true,
            host_user: {
              select: { id: true, full_name: true, phone_number: true, iin: true },
            },
            guests: {
              include: { user: { select: { id: true, full_name: true, phone_number: true } } },
            },
          },
        });
      });

      return res.json({
        success: true,
        message: 'Бронирование успешно продлено на 1 час',
        data: updatedBooking,
      });
    } catch (error: any) {
      if (error instanceof BookingHttpError) {
        return res.status(error.statusCode).json({
          success: false,
          ...(error.payload || {}),
          message: error.message,
        });
      }
      console.error('[BookingsController.extendBooking]', error);
      return res.status(500).json({ success: false, message: getPublicErrorMessage(error) });
    }
  }

  /**
   * Получение персональной инвайт-ссылки на бронирование.
   * 
   * Доступно исключительно создателю брони (Хосту). Возвращает токен и относительный URL,
   * по которому приглашенные друзья могут моментально присоединиться без модерации заявки.
   * 
   * @route GET /api/v1/bookings/:id/invite-link
   * @access Private (Host only)
   */
  public static async getInviteLink(req: AuthenticatedRequest, res: Response) {
    try {
      const { id } = req.params;
      const booking = await prisma.booking.findUnique({ where: { id } });

      if (!booking) {
        return res.status(404).json({ success: false, message: 'Бронирование не найдено' });
      }

      if (booking.host_user_id !== req.user?.id) {
        return res.status(403).json({ success: false, message: 'Только хозяин бронирования может приглашать друзей' });
      }

      return res.json({
        success: true,
        data: {
          invite_token: booking.invite_token,
          invite_url: `/api/v1/invitations/${booking.invite_token}`,
        },
      });
    } catch (error: any) {
      return res.status(500).json({ success: false, message: error.message });
    }
  }

  /**
   * Получение информации о бронировании по инвайт-токену (Сценарий 1: карточка приглашения).
   * 
   * Общедоступный эндпоинт. Рассчитывает текущую заполненность площадки (Хост + Гости)
   * и количество оставшихся свободных мест (лимит 15 игроков).
   * 
   * @route GET /api/v1/invitations/:token
   * @access Public
   */
  public static async getInvitationByToken(req: Request, res: Response) {
    try {
      const { token } = req.params;

      const booking = await prisma.booking.findUnique({
        where: { invite_token: token },
        include: {
          ground: true,
          host_user: { select: { id: true, full_name: true, phone_number: true } },
          guests: {
            include: { user: { select: { id: true, full_name: true } } },
          },
        },
      });

      if (!booking) {
        return res.status(404).json({ success: false, message: 'Приглашение не найдено или недействительно' });
      }

      const totalParticipants = 1 + booking.guests.length; // Host + Guests
      const availableSlots = Math.max(0, 15 - totalParticipants);

      return res.json({
        success: true,
        data: {
          booking: {
            id: booking.id,
            ground: booking.ground,
            host: booking.host_user,
            date: booking.booking_date,
            start_time: booking.start_time,
            end_time: booking.end_time,
          },
          totalParticipants,
          availableSlots,
          isFull: totalParticipants >= 15,
        },
      });
    } catch (error: any) {
      return res.status(500).json({ success: false, message: error.message });
    }
  }

  /**
   * Принятие инвайт-приглашения авторизованным пользователем (Сценарий 1: присоединение сокомандника).
   * 
   * Проверяет лимит участников (макс. 15), отсутствие активного бана у пользователя
   * и создает запись `BookingGuest` со статусом 'approved'.
   * 
   * @route POST /api/v1/invitations/:token/accept
   * @access Private (Authenticated User)
   */
  public static async acceptInvitation(req: AuthenticatedRequest, res: Response) {
    try {
      if (!req.user) return res.status(401).json({ success: false, message: 'Не авторизован' });

      const { token } = req.params;

      const booking = await prisma.booking.findUnique({
        where: { invite_token: token },
        include: { guests: true },
      });

      if (!booking) {
        return res.status(404).json({ success: false, message: 'Приглашение не найдено' });
      }

      // Host cannot join their own booking as a guest
      if (booking.host_user_id === req.user.id) {
        return res.status(400).json({ success: false, message: 'Вы являетесь хозяином этой брони' });
      }

      // Check current participant count (Host = 1, Guests = booking.guests.length)
      const currentParticipantsCount = 1 + booking.guests.length;

      if (currentParticipantsCount >= 15) {
        return res.status(400).json({
          success: false,
          message: 'Все места на этот сеанс заполнены',
        });
      }

      // Check if user is already a guest
      const alreadyGuest = booking.guests.some((g) => g.user_id === req.user?.id);
      if (alreadyGuest) {
        return res.status(400).json({ success: false, message: 'Вы уже присоединились к этой игре' });
      }

      // Check if user has an overlapping active booking or team game
      const hasOverlap = await BookingsController.checkUserHasOverlap(
        req.user.id,
        booking.booking_date,
        booking.start_time,
        booking.end_time,
        booking.id
      );
      if (hasOverlap) {
        return res.status(400).json({
          success: false,
          message: 'Вы не можете присоединиться: у вас уже есть активная бронь или игра в другой команде в это время',
        });
      }

      // Add to slot as invited guest
      const guest = await prisma.bookingGuest.create({
        data: {
          booking_id: booking.id,
          user_id: req.user.id,
          type: 'invited',
          status: 'approved', // Beta default
        },
        include: {
          user: { select: { id: true, full_name: true, phone_number: true } },
        },
      });

      return res.status(201).json({
        success: true,
        message: 'Вы успешно присоединились к игре по приглашению!',
        data: guest,
      });
    } catch (error: any) {
      console.error('[BookingsController.acceptInvitation]', error);
      return res.status(500).json({ success: false, message: error.message });
    }
  }

  /**
   * Спонтанный чекин гостя по статическому QR-коду на двери площадки (Сценарий 2).
   * 
   * Срабатывает, когда игрок сканирует QR-код на калитке/двери во время уже идущей игры.
   * Находит активную в данный момент сессию, проверяет лимит 15 человек и регистрирует игрока
   * в качестве спонтанного гостя (`is_spontaneous: true`).
   * 
   * @route POST /api/v1/bookings/spontaneous-checkin
   * @access Private (Authenticated User)
   */
  public static async spontaneousQrCheckIn(req: AuthenticatedRequest, res: Response) {
    try {
      if (!req.user) return res.status(401).json({ success: false, message: 'Не авторизован' });

      const { qr_code_token } = req.body;

      if (!qr_code_token) {
        return res.status(400).json({ success: false, message: 'Укажите токен QR-кода площадки' });
      }

      const ground = await prisma.ground.findUnique({ where: { qr_code_token } });
      if (!ground) {
        return res.status(404).json({ success: false, message: 'Площадка не найдена' });
      }

      // Find active booking right now
      const { dateStr: currentDateStr, timeStr: currentTimeStr } = getLocalNow();

      const activeBookings = await prisma.booking.findMany({
        where: {
          ground_id: ground.id,
          booking_date: currentDateStr,
          status: 'confirmed',
        },
        include: { guests: true },
      });

      const currentActiveBooking = activeBookings.find(
        (b) => currentTimeStr >= b.start_time && currentTimeStr <= b.end_time
      );

      if (!currentActiveBooking) {
        return res.status(400).json({
          success: false,
          message: 'Слот свободен. Пожалуйста, забронируйте площадку через расписание',
        });
      }

      // Check capacity limit (Host = 1, Guests = currentActiveBooking.guests.length)
      const currentCount = 1 + currentActiveBooking.guests.length;

      if (currentCount >= 15) {
        return res.status(400).json({
          success: false,
          message: 'Все места на этот сеанс заполнены',
        });
      }

      // If user is host
      if (currentActiveBooking.host_user_id === req.user.id) {
        return res.json({
          success: true,
          message: 'Вы являетесь хозяином текущей брони',
          data: { role: 'host', booking_id: currentActiveBooking.id },
        });
      }

      // Check if user is already a guest
      const existingGuest = currentActiveBooking.guests.find((g) => g.user_id === req.user?.id && g.status === 'approved');
      if (existingGuest) {
        return res.json({
          success: true,
          message: 'Вы уже записаны в этот сеанс',
          data: existingGuest,
        });
      }

      // Check if user already submitted a join request (skip undefined/null IIN & phone)
      const qrOrFilters = BookingsController.buildUserJoinOrFilters(req.user);
      const existingRequests = await prisma.joinRequest.findMany({
        where: {
          booking_id: currentActiveBooking.id,
          OR: qrOrFilters,
        },
        orderBy: { created_at: 'desc' },
      });

      const activeReq = existingRequests.find((r) => r.status === 'PENDING' || r.status === 'APPROVED');
      if (activeReq) {
        return res.json({
          success: true,
          message: activeReq.status === 'APPROVED' ? 'Ваша заявка на присоединение уже одобрена' : 'Запрос на спонтанный вход отправлен хозяину слота. Ожидайте одобрения',
          data: activeReq,
        });
      }

      // Check if user has an overlapping active booking or team game
      const hasOverlap = await BookingsController.checkUserHasOverlap(
        req.user.id,
        currentActiveBooking.booking_date,
        currentActiveBooking.start_time,
        currentActiveBooking.end_time,
        currentActiveBooking.id
      );
      if (hasOverlap) {
        return res.status(400).json({
          success: false,
          message: 'Вы не можете подать заявку: у вас уже есть активная бронь или игра в другой команде в это время',
        });
      }

      let joinRequest;
      if (existingRequests.length > 0) {
        const first = existingRequests[0];
        if (existingRequests.length > 1) {
          await prisma.joinRequest.deleteMany({
            where: { id: { in: existingRequests.slice(1).map((r) => r.id) } },
          });
        }
        joinRequest = await prisma.joinRequest.update({
          where: { id: first.id },
          data: {
            status: 'PENDING',
            user_id: req.user.id,
            user_name: req.user.full_name,
            user_iin: req.user.iin || null,
            user_phone: req.user.phone_number || null,
            created_at: new Date(),
          },
        });
      } else {
        joinRequest = await prisma.joinRequest.create({
          data: {
            booking_id: currentActiveBooking.id,
            user_id: req.user.id,
            user_iin: req.user.iin || null,
            user_name: req.user.full_name,
            user_phone: req.user.phone_number || null,
            status: 'PENDING',
          },
        });
      }

      return res.status(200).json({
        success: true,
        message: 'Запрос на спонтанный вход отправлен хозяину слота. Ожидайте одобрения',
        data: joinRequest,
      });
    } catch (error: any) {
      console.error('[BookingsController.spontaneousQrCheckIn]', error);
      return res.status(500).json({ success: false, message: error.message });
    }
  }

  /**
   * Get all active/confirmed bookings (with filtering by groundId and date, indicating is_my_booking)
   */
  public static async getAllBookings(req: Request, res: Response) {
    try {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');

      const { groundId, ground_id, date, booking_date } = req.query;
      const targetGroundId = (groundId || ground_id) as string;
      const rawDate = (date || booking_date) as string;

      let normalizedDate: string | undefined;
      if (rawDate) {
        if (/^\d{2}\.\d{2}\.\d{4}$/.test(rawDate)) {
          const [d, m, y] = rawDate.split('.');
          normalizedDate = `${y}-${m}-${d}`;
        } else {
          normalizedDate = rawDate;
        }
      }

      // Check current user if token provided in Authorization header
      const authHeader = req.headers.authorization;
      let currentUserId: string | null = null;
      if (authHeader && authHeader.startsWith('Bearer ')) {
        try {
          const jwtSecret = ENV.JWT_SECRET;
          const token = authHeader.split(' ')[1];
          const decoded = jwt.verify(token, jwtSecret) as any;
          currentUserId = decoded?.id || null;
        } catch (e) {}
      }

      const whereClause: any = {
        status: { in: ['confirmed', 'active', 'upcoming', 'CONFIRMED', 'ACTIVE', 'UPCOMING', 'pending', 'PENDING'] },
      };

      if (targetGroundId) {
        // Also support lookup by ground slug or UUID
        let ground = await prisma.ground.findUnique({ where: { id: targetGroundId } });
        if (!ground) {
          if (targetGroundId.includes('football')) {
            ground = await prisma.ground.findFirst({ where: { type: 'football' } });
          } else if (targetGroundId.includes('basketball')) {
            ground = await prisma.ground.findFirst({ where: { type: 'basketball' } });
          }
        }
        whereClause.ground_id = ground ? ground.id : targetGroundId;
      }

      if (normalizedDate) {
        whereClause.booking_date = normalizedDate;
      }

      const { page, limit, skip, take } = parsePagination(req.query, 50, 100);

      const [total, bookings] = await Promise.all([
        prisma.booking.count({ where: whereClause }),
        prisma.booking.findMany({
          where: whereClause,
          include: {
            ground: true,
            host_user: { select: { id: true, full_name: true, phone_number: true, iin: true } },
            guests: {
              include: { user: { select: { id: true, full_name: true, phone_number: true, iin: true } } },
            },
            joinRequests: true,
          },
          orderBy: [{ booking_date: 'asc' }, { start_time: 'asc' }],
          skip,
          take,
        }),
      ]);

      const formatted = bookings.map((b) => ({
        id: b.id,
        ground_id: b.ground_id,
        booking_date: b.booking_date,
        start_time: b.start_time,
        end_time: b.end_time,
        time_slot: `${b.start_time} – ${b.end_time}`,
        status: b.status,
        host_user_id: b.host_user_id,
        host_name: b.host_user?.full_name || 'Хозяин брони',
        is_my_booking: Boolean(currentUserId && (b.host_user_id === currentUserId || b.guests.some((g) => g.user_id === currentUserId))),
        guests_count: b.guests.length,
        is_looking_for_players: b.is_looking_for_players,
      }));

      return res.json({
        success: true,
        total,
        page,
        limit,
        data: formatted,
      });
    } catch (error: any) {
      return res.status(500).json({ success: false, message: error.message });
    }
  }

  /**
   * Получение списка занятых слотов на площадке для календаря и расписания.
   * 
   * Тройная модель определения занятости слота:
   * 1. Пользовательские брони: статусы `confirmed`, `active`, `upcoming`, `pending`.
   * 2. Школьные часы (Passage Mode): для школьных кортов в учебные дни (`MON_FRI`, `MON_SAT`)
   *    слоты между `school_hours_start` и `school_hours_end` маркируются как недоступные для аренды.
   *    В режиме каникул (`VACATION`) корт свободен весь день.
   * 3. Одобренные мероприятия/турниры (`Event` со статусом `APPROVED`).
   * 
   * Опционально принимает `Authorization: Bearer <token>` для разметки флага `isMyBooking`
   * (является ли текущий пользователь хостом или участником).
   * 
   * @route GET /api/v1/bookings/occupied
   * @route GET /api/v1/grounds/:id/slots
   * @access Public (Optional Auth)
   */
  public static async getOccupiedSlots(req: Request, res: Response) {
    try {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');

      const groundId = (req.params.id || req.query.groundId || req.query.ground_id) as string;
      const rawDate = (req.query.date || req.query.booking_date) as string;

      let normalizedDate: string | undefined;
      let rawDateFormatted: string | undefined;
      if (rawDate) {
        if (/^\d{2}\.\d{2}\.\d{4}$/.test(rawDate)) {
          const [d, m, y] = rawDate.split('.');
          normalizedDate = `${y}-${m}-${d}`;
          rawDateFormatted = rawDate;
        } else if (/^\d{4}-\d{2}-\d{2}$/.test(rawDate)) {
          const [y, m, d] = rawDate.split('-');
          normalizedDate = rawDate;
          rawDateFormatted = `${d}.${m}.${y}`;
        } else {
          normalizedDate = rawDate;
        }
      }

      // Check current user if token provided in Authorization header
      const authHeader = req.headers.authorization;
      let currentUserId: string | null = null;
      if (authHeader && authHeader.startsWith('Bearer ')) {
        try {
          const jwtSecret = ENV.JWT_SECRET;
          const token = authHeader.split(' ')[1];
          const decoded = jwt.verify(token, jwtSecret) as any;
          currentUserId = decoded?.id || null;
        } catch (e) {}
      }

      const whereClause: any = {
        status: { in: ['confirmed', 'active', 'upcoming', 'CONFIRMED', 'ACTIVE', 'UPCOMING', 'pending', 'PENDING'] },
      };

      let ground = null;
      if (groundId) {
        ground = await prisma.ground.findUnique({ where: { id: groundId } });
        if (!ground) {
          if (groundId.includes('football')) {
            ground = await prisma.ground.findFirst({ where: { type: 'football' } });
          } else if (groundId.includes('basketball')) {
            ground = await prisma.ground.findFirst({ where: { type: 'basketball' } });
          } else {
            ground = await prisma.ground.findFirst();
          }
        }
        whereClause.ground_id = ground ? ground.id : groundId;
      }

      if (normalizedDate) {
        whereClause.booking_date = rawDateFormatted
          ? { in: [normalizedDate, rawDateFormatted] }
          : normalizedDate;
      }

      const bookings = await prisma.booking.findMany({
        where: whereClause,
        include: {
          ground: true,
          host_user: { select: { id: true, full_name: true, phone_number: true } },
          guests: {
            include: { user: { select: { id: true, full_name: true } } },
          },
        },
        orderBy: [{ booking_date: 'asc' }, { start_time: 'asc' }],
      });

      // Calculate School Schedule parameters
      const isSchoolCourt = ground ? (ground.is_school_court !== false || ground.name.toLowerCase().includes('школ')) : true;
      const schoolHoursStart = ground?.school_hours_start || '08:00';
      const schoolHoursEnd = ground?.school_hours_end || '17:00';
      const schoolDaysMode = ground?.school_days || '5-day';

      const toMinutes = (timeStr: string) => {
        const [h, m] = (timeStr || '00:00').split(':').map(Number);
        return (h || 0) * 60 + (m || 0);
      };
      const schoolStartMin = toMinutes(schoolHoursStart);
      const schoolEndMin = toMinutes(schoolHoursEnd);

      let isSchoolDay = false;
      if (normalizedDate && isSchoolCourt) {
        const [dY, dM, dD] = normalizedDate.split('-').map(Number);
        const dayOfWeek = new Date(dY, dM - 1, dD).getDay(); // 0 = Sun, 1 = Mon, ..., 6 = Sat

        const sDays = (schoolDaysMode || '').toUpperCase();
        if (sDays === 'NONE' || sDays === 'VACATION' || sDays === 'КАНИКУЛЫ') {
          isSchoolDay = false; // Vacation - free all days
        } else if (sDays === '7-DAY' || sDays === 'ALL' || sDays === 'EVERYDAY') {
          isSchoolDay = true; // Every day
        } else if (sDays === '6-DAY' || sDays === 'MON_SAT' || sDays === '6-ДНЕВКА') {
          isSchoolDay = dayOfWeek >= 1 && dayOfWeek <= 6; // Mon - Sat
        } else {
          // '5-day' or 'MON_FRI' (default: Mon - Fri: 1..5)
          isSchoolDay = dayOfWeek >= 1 && dayOfWeek <= 5; // Mon - Fri
        }
      }

      const data = bookings.map((b) => {
        const isHost = Boolean(currentUserId && b.host_user_id === currentUserId);
        const isParticipant = Boolean(
          currentUserId && b.guests.some((g) => g.user_id === currentUserId && g.status === 'approved')
        );
        const isMyBooking = isHost || isParticipant;
        const approvedGuestsCount = b.guests.filter((g) => g.status === 'approved').length;
        const participantsCount = 1 + approvedGuestsCount;
        const isFull = participantsCount >= 15;

        // Check if this booking falls into school hours (strictly in minutes)
        const isSchoolHour = isSchoolCourt && isSchoolDay && (toMinutes(b.start_time) < schoolEndMin && toMinutes(b.end_time) > schoolStartMin);

        return {
          id: b.id,
          bookingId: b.id,
          groundId: b.ground_id,
          ground_id: b.ground_id,
          bookingDate: b.booking_date,
          booking_date: b.booking_date,
          startTime: b.start_time,
          start_time: b.start_time,
          endTime: b.end_time,
          end_time: b.end_time,
          timeSlot: `${b.start_time} – ${b.end_time}`,
          time_slot: `${b.start_time} – ${b.end_time}`,
          status: b.status,
          isOccupied: true,
          is_occupied: true,
          isAvailable: false,
          is_available: false,
          isSchoolHour,
          is_school_hour: isSchoolHour,
          isMyBooking: isMyBooking,
          is_my_booking: isMyBooking,
          isHost: isHost,
          is_host: isHost,
          isParticipant: isParticipant,
          is_participant: isParticipant,
          hostUserId: b.host_user_id,
          host_user_id: b.host_user_id,
          hostName: b.host_user?.full_name || 'Организатор',
          host_name: b.host_user?.full_name || 'Организатор',
          participantsCount,
          maxParticipants: 15,
          isFull,
        };
      });

      // Generate complete slots grid for the day with accurate availability and school hour flags
      const STANDARD_SLOTS = [
        '08:00 – 09:00',
        '09:00 – 10:00',
        '10:00 – 11:00',
        '11:00 – 12:00',
        '12:00 – 13:00',
        '13:00 – 14:00',
        '14:00 – 15:00',
        '15:00 – 16:00',
        '16:00 – 17:00',
        '17:00 – 18:00',
        '18:00 – 19:00',
        '19:00 – 20:00',
        '20:00 – 21:00',
        '21:00 – 22:00',
        '22:00 – 23:00',
      ];

      const computedSlots = STANDARD_SLOTS.map((timeRange, index) => {
        const [sTime, eTime] = timeRange.split(/[-–—]/).map((t) => t.trim());
        const sMin = toMinutes(sTime);
        const eMin = toMinutes(eTime);
        const isSchoolHour = isSchoolCourt && isSchoolDay && (sMin < schoolEndMin && eMin > schoolStartMin);

        const matchingBooking = bookings.find(
          (b) => toMinutes(sTime) < toMinutes(b.end_time) && toMinutes(eTime) > toMinutes(b.start_time)
        );
        const isOccupied = Boolean(matchingBooking);
        const isAvailable = !isSchoolHour && !isOccupied;

        let status = 'available';
        let reason = 'available';
        if (isSchoolHour) {
          status = 'school';
          reason = 'school_hours';
        } else if (isOccupied) {
          status = 'occupied';
          reason = 'occupied';
        }

        return {
          id: `slot-${index + 1}`,
          time: timeRange,
          startTime: sTime,
          start_time: sTime,
          endTime: eTime,
          end_time: eTime,
          isSchoolHour,
          is_school_hour: isSchoolHour,
          isOccupied,
          is_occupied: isOccupied,
          isAvailable,
          is_available: isAvailable,
          status,
          reason,
          booking: matchingBooking ? {
            id: matchingBooking.id,
            hostName: matchingBooking.host_user?.full_name || 'Организатор',
            participantsCount: 1 + matchingBooking.guests.length,
          } : null,
        };
      });

      return res.json({
        success: true,
        school_info: {
          is_school_court: isSchoolCourt,
          is_school_day: isSchoolDay,
          school_hours_start: schoolHoursStart,
          school_hours_end: schoolHoursEnd,
          school_days: schoolDaysMode,
        },
        data,
        slots: computedSlots,
      });
    } catch (error: any) {
      console.error('[BookingsController.getOccupiedSlots]', error);
      return res.status(500).json({ success: false, message: error.message });
    }
  }

  /**
   * Отправка заявки на присоединение к занятому слоту (Matchmaking: JoinRequest PENDING).
   * 
   * Позволяет стороннему игроку запросить участие в открытой игре.
   * Проверяет вместимость слота (<15), отсутствие активных банов у заявителя
   * и отсутствие пересекающихся броней на это же время.
   * 
   * @route POST /api/v1/bookings/:id/join
   * @access Private (Authenticated User)
   */
  public static async requestJoinSlot(req: AuthenticatedRequest, res: Response) {
    try {
      if (!req.user) return res.status(401).json({ success: false, message: 'Не авторизован' });

      const targetBookingId = req.params.id || req.body.booking_id || req.body.bookingId;
      const { user_name, user_phone, user_iin } = req.body;

      if (!targetBookingId) {
        return res.status(400).json({ success: false, message: 'Укажите ID бронирования (booking_id)' });
      }

      const txResult = await prisma.$transaction(async (tx) => {
        await acquireAdvisoryLocks(tx, [`booking:${targetBookingId}`, `user:${req.user!.id}`]);

        const booking = await tx.booking.findUnique({
          where: { id: targetBookingId },
          include: { ground: true, guests: true, joinRequests: true },
        });

        if (!booking) {
          throw new BookingHttpError(404, 'Бронирование не найдено');
        }

        if (booking.host_user_id === req.user!.id) {
          throw new BookingHttpError(400, 'Вы являетесь хозяином этого слота');
        }

        const applicantIin = user_iin || req.user?.iin || null;
        let applicantName = user_name || req.user?.full_name || '';
        const applicantPhone = user_phone || req.user?.phone_number || null;

        if (!applicantName || applicantName.includes('?')) {
          const userOrConditions: any[] = [];
          if (req.user?.id) userOrConditions.push({ id: req.user.id });
          if (applicantIin) userOrConditions.push({ iin: applicantIin });
          if (applicantPhone) userOrConditions.push({ phone_number: applicantPhone });

          if (userOrConditions.length > 0) {
            const foundUser = await tx.user.findFirst({ where: { OR: userOrConditions } });
            if (foundUser?.full_name) {
              applicantName = foundUser.full_name;
            }
          }
        }

        if (!applicantName || applicantName.includes('?')) {
          applicantName = req.user?.full_name || req.user?.email || 'Участник';
        }

        // Check capacity limit (1 Host + up to 14 guests = 15 total)
        const currentParticipants = 1 + booking.guests.filter((g) => g.status === 'approved').length;
        if (currentParticipants >= 15) {
          throw new BookingHttpError(400, 'Все места заняты (15/15)');
        }

        // Check if user is already an active guest
        const isAlreadyGuest = booking.guests.some((g) => g.user_id === req.user?.id && g.status === 'approved');
        if (isAlreadyGuest) {
          throw new BookingHttpError(400, 'Вы уже являетесь участником этой игры');
        }

        // Check existing join requests inside lock
        const orConditions: any[] = [{ user_id: req.user!.id }];
        if (applicantIin) orConditions.push({ user_iin: applicantIin });
        if (applicantPhone) orConditions.push({ user_phone: applicantPhone });

        const existingRequests = await tx.joinRequest.findMany({
          where: {
            booking_id: booking.id,
            OR: orConditions,
          },
          orderBy: { created_at: 'desc' },
        });

        const existingRequest = existingRequests[0];
        if (existingRequest) {
          const s = (existingRequest.status || '').toUpperCase();
          if (s === 'PENDING') {
            throw new BookingHttpError(400, 'Запрос уже отправлен на рассмотрение');
          }
          if (s === 'APPROVED' && isAlreadyGuest) {
            throw new BookingHttpError(400, 'Вы уже являетесь участником этой игры');
          }
        }

        // Check overlap inside tx
        const hasOverlap = await BookingsController.checkUserHasOverlap(
          req.user!.id,
          booking.booking_date,
          booking.start_time,
          booking.end_time,
          booking.id,
          tx
        );
        if (hasOverlap) {
          throw new BookingHttpError(
            400,
            'Вы не можете подать заявку: у вас уже есть активная бронь или игра в другой команде в это время'
          );
        }

        const isAutoApprove = booking.is_looking_for_players && booking.auto_approve_players && booking.needed_players_count > 0;
        const initialStatus = isAutoApprove ? 'APPROVED' : 'PENDING';

        let joinRequest;
        if (existingRequest) {
          if (existingRequests.length > 1) {
            await tx.joinRequest.deleteMany({
              where: { id: { in: existingRequests.slice(1).map((r) => r.id) } },
            });
          }
          joinRequest = await tx.joinRequest.update({
            where: { id: existingRequest.id },
            data: {
              user_id: req.user!.id,
              status: initialStatus,
              user_name: applicantName,
              user_phone: applicantPhone,
              user_iin: applicantIin,
              created_at: new Date(),
            },
          });
        } else {
          joinRequest = await tx.joinRequest.create({
            data: {
              booking_id: booking.id,
              user_id: req.user!.id,
              user_iin: applicantIin,
              user_name: applicantName,
              user_phone: applicantPhone,
              status: initialStatus,
            },
          });
        }

        if (isAutoApprove) {
          const existingGuest = await tx.bookingGuest.findUnique({
            where: {
              booking_id_user_id: {
                booking_id: booking.id,
                user_id: req.user!.id,
              },
            },
          });

          if (existingGuest) {
            await tx.bookingGuest.update({
              where: { id: existingGuest.id },
              data: { status: 'approved', checked_in_at: new Date() },
            });
          } else {
            await tx.bookingGuest.create({
              data: {
                booking_id: booking.id,
                user_id: req.user!.id,
                type: 'invited',
                status: 'approved',
                checked_in_at: new Date(),
              },
            });
          }

          const newNeededCount = Math.max(0, booking.needed_players_count - 1);
          const disableSearch = newNeededCount === 0;

          await tx.booking.update({
            where: { id: booking.id },
            data: {
              needed_players_count: newNeededCount,
              is_looking_for_players: disableSearch ? false : booking.is_looking_for_players,
            },
          });
        }

        return {
          joinRequest,
          isAutoApprove,
          hostUserId: booking.host_user_id,
          groundName: (booking.ground as any)?.name || 'площадке',
          bookingId: booking.id,
          applicantName,
        };
      });

      if (txResult.isAutoApprove) {
        return res.status(201).json({
          success: true,
          message: 'Заявка автоматически одобрена! Вы успешно присоединились к игре и получили доступ к замку.',
          data: txResult.joinRequest,
          autoApproved: true,
        });
      }

      // Send Web Push notification to Organizer (Host) AFTER commit
      NotificationService.sendJoinRequestPushToHost(
        txResult.hostUserId,
        txResult.applicantName,
        txResult.groundName,
        txResult.bookingId
      ).catch((err) => console.warn('[BookingsController.requestJoinSlot] Push notification error:', err));

      return res.status(201).json({
        success: true,
        message: 'Заявка на присоединение к слоту успешно отправлена!',
        data: txResult.joinRequest,
      });
    } catch (error: any) {
      if (error instanceof BookingHttpError) {
        return res.status(error.statusCode).json({
          success: false,
          ...(error.payload || {}),
          message: error.message,
        });
      }
      console.error('[BookingsController.requestJoinSlot]', error);
      return res.status(500).json({ success: false, message: getPublicErrorMessage(error) });
    }
  }

  /**
   * PATCH /api/v1/bookings/:id/matchmaking-settings
   * Update Matchmaking settings for a booking slot (Host/Admin only)
   */
  public static async updateMatchmakingSettings(req: AuthenticatedRequest, res: Response) {
    try {
      if (!req.user) return res.status(401).json({ success: false, message: 'Не авторизован' });

      const { id } = req.params;
      const { isLookingForPlayers, is_looking_for_players, neededPlayersCount, needed_players_count, autoApprovePlayers, auto_approve_players } = req.body;

      const booking = await prisma.booking.findUnique({ where: { id } });
      if (!booking) {
        return res.status(404).json({ success: false, message: 'Бронирование не найдено' });
      }

      if (booking.host_user_id !== req.user.id && !isAdmin(req.user)) {
        return res.status(403).json({ success: false, message: 'Только хозяин слота может изменять настройки поиска игроков' });
      }

      const flagLooking = isLookingForPlayers !== undefined ? Boolean(isLookingForPlayers) : (is_looking_for_players !== undefined ? Boolean(is_looking_for_players) : booking.is_looking_for_players);
      const countNeeded = neededPlayersCount !== undefined ? parseInt(neededPlayersCount) : (needed_players_count !== undefined ? parseInt(needed_players_count) : booking.needed_players_count);
      const flagAutoApprove = autoApprovePlayers !== undefined ? Boolean(autoApprovePlayers) : (auto_approve_players !== undefined ? Boolean(auto_approve_players) : booking.auto_approve_players);

      const updated = await prisma.booking.update({
        where: { id },
        data: {
          is_looking_for_players: flagLooking,
          needed_players_count: Math.max(0, countNeeded),
          auto_approve_players: flagAutoApprove,
        },
        include: {
          ground: true,
          host_user: { select: { id: true, full_name: true, phone_number: true, iin: true } },
          guests: { include: { user: { select: { id: true, full_name: true } } } },
        },
      });

      return res.json({
        success: true,
        message: 'Настройки поиска игроков (Matchmaking) успешно обновлены',
        data: updated,
      });
    } catch (error: any) {
      console.error('[BookingsController.updateMatchmakingSettings]', error);
      return res.status(500).json({ success: false, message: error.message });
    }
  }

  /**
   * GET /api/v1/bookings/open-matchmaking
   * Get all active confirmed bookings where is_looking_for_players === true and needed_players_count > 0
   */
  public static async getOpenMatchmakingBookings(req: Request, res: Response) {
    try {
      const { page, limit, skip, take } = parsePagination(req.query, 50, 100);
      const whereClause = {
        status: 'confirmed',
        is_looking_for_players: true,
        needed_players_count: { gt: 0 },
      };

      const [total, openBookings] = await Promise.all([
        prisma.booking.count({ where: whereClause }),
        prisma.booking.findMany({
          where: whereClause,
          include: {
            ground: true,
            host_user: { select: { id: true, full_name: true, avatar_url: true } },
            guests: { include: { user: { select: { id: true, full_name: true } } } },
            joinRequests: {
              select: {
                id: true,
                booking_id: true,
                user_id: true,
                user_name: true,
                status: true,
                created_at: true,
              },
            },
          },
          orderBy: [{ booking_date: 'asc' }, { start_time: 'asc' }],
          skip,
          take,
        }),
      ]);

      const sanitized = openBookings.map((b) => {
        const { invite_token: _omitInvite, ground, ...rest } = b;
        return {
          ...rest,
          ground: sanitizePublicGround(ground),
        };
      });

      return res.json({
        success: true,
        total,
        page,
        limit,
        data: sanitized,
      });
    } catch (error: any) {
      console.error('[BookingsController.getOpenMatchmakingBookings]', error);
      return res.status(500).json({ success: false, message: error.message });
    }
  }

  /**
   * Get all join requests for a booking slot (de-duplicated per user)
   */
  public static async getBookingJoinRequests(req: AuthenticatedRequest, res: Response) {
    try {
      if (!req.user) return res.status(401).json({ success: false, message: 'Не авторизован' });

      const { id } = req.params;

      const booking = await prisma.booking.findUnique({
        where: { id },
      });

      if (!booking) {
        return res.status(404).json({ success: false, message: 'Бронирование не найдено' });
      }

      if (booking.host_user_id !== req.user.id && !isAdmin(req.user)) {
        return res.status(403).json({ success: false, message: 'У вас нет прав для просмотра заявок этого слота' });
      }

      const requests = await prisma.joinRequest.findMany({
        where: {
          booking_id: id,
          status: { in: ['PENDING', 'pending'] },
        },
        orderBy: { created_at: 'desc' },
      });

      const seenUsers = new Set<string>();
      const uniqueRequests: any[] = [];
      for (const r of requests) {
        if ((r.status || '').toUpperCase() !== 'PENDING') continue;
        const userKey = r.user_iin || r.user_phone || r.id;
        if (!seenUsers.has(userKey)) {
          seenUsers.add(userKey);
          uniqueRequests.push({
            id: r.id,
            bookingId: r.booking_id,
            userName: r.user_name || 'Пользователь',
            userPhone: r.user_phone || '',
            userIin: r.user_iin || '',
            status: 'pending',
            createdAt: r.created_at,
          });
        }
      }

      return res.json({
        success: true,
        data: uniqueRequests,
      });
    } catch (error: any) {
      return res.status(500).json({ success: false, message: error.message });
    }
  }

  /**
   * GET /api/v1/bookings/:id/participants
   * Returns details about organizer (creator) and accepted/active participants
   */
  public static async getBookingParticipants(req: AuthenticatedRequest, res: Response) {
    try {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');

      if (!req.user) return res.status(401).json({ success: false, message: 'Не авторизован' });

      const { id } = req.params;

      const booking = await prisma.booking.findUnique({
        where: { id },
        include: {
          host_user: {
            select: {
              id: true,
              full_name: true,
              phone_number: true,
              avatar_url: true,
            },
          },
          guests: {
            where: {
              status: { in: ['approved', 'active', 'entered', 'APPROVED', 'ACTIVE', 'ENTERED', 'accepted', 'ACCEPTED'] },
            },
            include: {
              user: {
                select: {
                  id: true,
                  full_name: true,
                  phone_number: true,
                  avatar_url: true,
                },
              },
            },
            orderBy: { created_at: 'asc' },
          },
          joinRequests: {
            where: {
              status: { in: ['APPROVED', 'approved', 'ACCEPTED', 'accepted'] },
            },
            orderBy: { created_at: 'asc' },
          },
        },
      });

      if (!booking) {
        return res.status(404).json({ success: false, message: 'Бронирование не найдено' });
      }

      // IDOR check: only Admin, Host, approved Guest, or matching JoinRequest participant may view participants
      const callerFilters = BookingsController.buildUserJoinOrFilters(req.user);
      const isAllowedParticipant =
        isAdmin(req.user) ||
        booking.host_user_id === req.user.id ||
        booking.guests.some((g) => g.user_id === req.user!.id) ||
        booking.joinRequests.some(
          (r) =>
            (r.user_id && r.user_id === req.user!.id) ||
            (req.user!.iin && r.user_iin === req.user!.iin) ||
            (req.user!.phone_number && r.user_phone === req.user!.phone_number)
        );

      let hasAnyJoinRequest = isAllowedParticipant;
      if (!hasAnyJoinRequest && callerFilters.length > 0) {
        const ownRequest = await prisma.joinRequest.findFirst({
          where: {
            booking_id: id,
            OR: callerFilters,
          },
          select: { id: true },
        });
        hasAnyJoinRequest = Boolean(ownRequest);
      }

      if (!hasAnyJoinRequest) {
        return res.status(403).json({
          success: false,
          message: 'У вас нет доступа к списку участников этого бронирования',
        });
      }

      // Build Organizer object
      const organizer = {
        id: booking.host_user?.id || booking.host_user_id,
        fullName: booking.host_user?.full_name || 'Организатор',
        phone: booking.host_user?.phone_number || '',
        avatar: (booking.host_user as any)?.avatar_url || null,
        isCurrentUser: booking.host_user_id === req.user.id,
      };

      // Build Participants list (deduplicating guests & approved join requests)
      const participantsMap = new Map<string, any>();

      for (const guest of booking.guests) {
        const uId = guest.user?.id || guest.user_id;
        const isCurrentUser = Boolean(uId === req.user.id || (req.user.iin && guest.user && (guest.user as any).iin === req.user.iin));
        participantsMap.set(uId, {
          id: guest.id,
          userId: uId,
          fullName: guest.user?.full_name || 'Участник',
          phone: guest.user?.phone_number || '',
          avatar: (guest.user as any)?.avatar_url || null,
          status: 'ACCEPTED',
          isCurrentUser,
        });
      }

      for (const reqItem of booking.joinRequests) {
        const alreadyExists = Array.from(participantsMap.values()).some(
          (p) => (p.phone && p.phone === reqItem.user_phone) || (p.fullName && p.fullName === reqItem.user_name)
        );
        if (!alreadyExists) {
          const isCurrentUser = Boolean(
            (req.user.iin && reqItem.user_iin === req.user.iin) ||
            (req.user.phone_number && reqItem.user_phone === req.user.phone_number)
          );
          participantsMap.set(reqItem.id, {
            id: reqItem.id,
            userId: reqItem.id,
            fullName: reqItem.user_name || 'Участник',
            phone: reqItem.user_phone || '',
            avatar: null,
            status: 'ACCEPTED',
            isCurrentUser,
          });
        }
      }

      const participants = Array.from(participantsMap.values());

      return res.json({
        success: true,
        data: {
          bookingId: booking.id,
          organizer,
          creator: organizer,
          participants,
          totalCount: 1 + participants.length,
        },
      });
    } catch (error: any) {
      console.error('[BookingsController.getBookingParticipants]', error);
      return res.status(500).json({ success: false, message: error.message });
    }
  }

  /**
   * GET /api/v1/join-requests/incoming
   * GET /api/v1/bookings/requests
   * Get all incoming join requests for bookings hosted by current user (de-duplicated per user)
   */
  public static async getHostIncomingRequests(req: AuthenticatedRequest, res: Response) {
    try {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');

      if (!req.user) return res.status(401).json({ success: false, message: 'Не авторизован' });

      const { dateStr: currentDateStr, timeStr: currentTimeStr } = getLocalNow();

      // Find all ACTIVE / CONFIRMED bookings hosted by this user that have join requests
      const hostedBookings = await prisma.booking.findMany({
        where: {
          host_user_id: req.user.id,
          status: { in: ['confirmed', 'active', 'upcoming', 'CONFIRMED', 'ACTIVE', 'UPCOMING'] },
        },
        include: {
          ground: true,
          guests: {
            include: { user: { select: { id: true, full_name: true, phone_number: true } } },
          },
          joinRequests: {
            where: {
              status: { in: ['PENDING', 'pending'] },
            },
            orderBy: { created_at: 'desc' },
          },
        },
        orderBy: [{ booking_date: 'asc' }, { start_time: 'asc' }],
      });

      // Filter out completed or past sessions where end time has already passed
      const activeFutureBookings = hostedBookings.filter((b) => {
        let bDate = b.booking_date;
        if (/^\d{2}\.\d{2}\.\d{4}$/.test(bDate)) {
          const [d, m, y] = bDate.split('.');
          bDate = `${y}-${m}-${d}`;
        }
        if (bDate < currentDateStr) return false;
        if (bDate === currentDateStr && b.end_time <= currentTimeStr) return false;
        return true;
      });

      const data = activeFutureBookings
        .filter((b) => b.joinRequests && b.joinRequests.length > 0)
        .map((b) => {
          // De-duplicate join requests per user, keeping the latest request
          const seenUsers = new Set<string>();
          const uniqueRequests: any[] = [];
          for (const r of b.joinRequests) {
            const rawStatus = (r.status || '').toUpperCase();
            if (rawStatus !== 'PENDING') continue;

            const userKey = r.user_iin || r.user_phone || r.id;
            if (!seenUsers.has(userKey)) {
              seenUsers.add(userKey);
              uniqueRequests.push({
                id: r.id,
                bookingId: r.booking_id,
                userName: r.user_name || 'Пользователь',
                userPhone: r.user_phone || '',
                userIin: r.user_iin || '',
                status: 'pending',
                createdAt: r.created_at,
              });
            }
          }

          const pendingCount = uniqueRequests.length;

          let normalizedDate = b.booking_date;
          if (/^\d{4}-\d{2}-\d{2}$/.test(normalizedDate)) {
            const [y, m, d] = normalizedDate.split('-');
            normalizedDate = `${d}.${m}.${y}`;
          }

          let isoDate = b.booking_date;
          if (/^\d{2}\.\d{2}\.\d{4}$/.test(isoDate)) {
            const [d, m, y] = isoDate.split('.');
            isoDate = `${y}-${m}-${d}`;
          }

          return {
            id: b.id,
            venueId: b.ground_id,
            venueTitle: b.ground.name,
            sport: (b.ground.type || 'football').toLowerCase(),
            address: b.ground.address,
            date: normalizedDate,
            rawDate: isoDate,
            timeSlot: `${b.start_time} – ${b.end_time}`,
            startTime: b.start_time,
            endTime: b.end_time,
            joinedCount: 1 + b.guests.filter((g) => g.status === 'approved').length,
            pendingRequestsCount: pendingCount,
            requests: uniqueRequests,
          };
        })
        .filter((b) => b.requests.length > 0 && b.pendingRequestsCount > 0);

      // Sort:
      // 1. Slots with pendingRequestsCount > 0 come FIRST (descending)
      // 2. Then by date and start_time ascending
      data.sort((a, b) => {
        if (b.pendingRequestsCount !== a.pendingRequestsCount) {
          return b.pendingRequestsCount - a.pendingRequestsCount;
        }
        if (a.rawDate !== b.rawDate) {
          return a.rawDate.localeCompare(b.rawDate);
        }
        return a.startTime.localeCompare(b.startTime);
      });

      return res.json({
        success: true,
        data,
      });
    } catch (error: any) {
      console.error('[BookingsController.getHostIncomingRequests]', error);
      return res.status(500).json({ success: false, message: error.message });
    }
  }

  /**
   * GET /api/v1/join-requests/my
   * Get all outgoing join requests created by current user (de-duplicated per booking)
   */
  public static async getMyJoinRequests(req: AuthenticatedRequest, res: Response) {
    try {
      if (!req.user) return res.status(401).json({ success: false, message: 'Не авторизован' });

      const currentUserId = req.user.id;
      const userIin = req.user.iin;
      const userPhone = req.user.phone_number;

      const orConditions: any[] = [{ user_id: currentUserId }];
      if (userIin) {
        orConditions.push({ user_iin: userIin });
      }
      if (userPhone) {
        orConditions.push({ user_phone: userPhone });
      }

      const requests = await prisma.joinRequest.findMany({
        where: {
          OR: orConditions,
        },
        include: {
          booking: {
            include: {
              ground: true,
              host_user: { select: { id: true, full_name: true, phone_number: true, email: true } },
              guests: true,
            },
          },
        },
        orderBy: { created_at: 'desc' },
      });

      const seenBookings = new Set<string>();
      const uniqueRequests: any[] = [];
      for (const r of requests) {
        if (!r.booking) continue;
        if (!seenBookings.has(r.booking_id)) {
          seenBookings.add(r.booking_id);
          uniqueRequests.push(r);
        }
      }

      const mapped = uniqueRequests.map((r) => {
        let status: 'pending' | 'confirmed' | 'declined' = 'pending';
        if (r.status === 'APPROVED') status = 'confirmed';
        else if (r.status === 'REJECTED') status = 'declined';

        return {
          id: r.id,
          bookingId: r.booking_id,
          venueId: r.booking.ground_id,
          venueTitle: r.booking.ground.name,
          sport: (r.booking.ground.type || 'football').toLowerCase(),
          address: r.booking.ground.address,
          date: r.booking.booking_date,
          timeSlot: `${r.booking.start_time} – ${r.booking.end_time}`,
          status,
          hostName: r.booking.host_user?.full_name || 'Организатор',
          hostPhone: r.booking.host_user?.phone_number || '',
          participantsCount: 1 + (r.booking.guests ? r.booking.guests.filter((g: any) => g.status === 'approved').length : 0),
          createdAt: r.created_at,
        };
      });

      return res.json({
        success: true,
        data: mapped,
      });
    } catch (error: any) {
      console.error('[BookingsController.getMyJoinRequests]', error);
      return res.status(500).json({ success: false, message: error.message });
    }
  }

  /**
   * Рассмотрение заявки на присоединение к игре хостом (Одобрить/Отклонить).
   * 
   * При статусе 'APPROVED':
   * - Создается/обновляется запись `BookingGuest` со статусом 'approved'.
   * - Заявитель получает доступ к сеансу и коду замка двери.
   * При статусе 'REJECTED':
   * - Заявка переводится в статус отклоненной, место остается свободным.
   * 
   * @route POST /api/v1/join-requests/:requestId/respond
   * @access Private (Host only)
   */
  public static async respondJoinRequest(req: AuthenticatedRequest, res: Response) {
    try {
      if (!req.user) return res.status(401).json({ success: false, message: 'Не авторизован' });

      const { requestId } = req.params;
      const rawStatus = req.body?.status;

      if (!['APPROVED', 'REJECTED', 'approved', 'rejected'].includes(rawStatus)) {
        return res.status(400).json({ success: false, message: 'Некорректный статус ответа' });
      }
      const status = String(rawStatus).toUpperCase() as 'APPROVED' | 'REJECTED';

      const reqMeta = await prisma.joinRequest.findUnique({
        where: { id: requestId },
        select: { id: true, booking_id: true },
      });

      if (!reqMeta) {
        return res.status(404).json({ success: false, isOutdated: true, message: 'Заявка более не актуальна' });
      }

      const txResult = await prisma.$transaction(async (tx) => {
        await acquireAdvisoryLock(tx, `booking:${reqMeta.booking_id}`);

        const joinRequest = await tx.joinRequest.findUnique({
          where: { id: requestId },
          include: {
            booking: {
              include: { guests: true, ground: true },
            },
          },
        });

        if (!joinRequest) {
          throw new BookingHttpError(404, 'Заявка более не актуальна', { isOutdated: true });
        }

        const currentStatus = (joinRequest.status || '').toUpperCase();
        if (currentStatus !== 'PENDING') {
          throw new BookingHttpError(409, 'Заявка более не актуальна', { isOutdated: true });
        }

        if (joinRequest.booking.host_user_id !== req.user!.id && !isAdmin(req.user)) {
          throw new BookingHttpError(403, 'Только хозяин слота может принимать или отклонять заявки');
        }

        const applicantOrConditions: any[] = [];
        if (joinRequest.user_id) applicantOrConditions.push({ id: joinRequest.user_id });
        if (joinRequest.user_iin) applicantOrConditions.push({ iin: joinRequest.user_iin });
        if (joinRequest.user_phone) applicantOrConditions.push({ phone_number: joinRequest.user_phone });

        const applicantUser =
          applicantOrConditions.length > 0
            ? await tx.user.findFirst({ where: { OR: applicantOrConditions } })
            : null;
        const applicantUserId = applicantUser ? applicantUser.id : joinRequest.user_id;

        if (status === 'APPROVED') {
          const approvedCount =
            1 + (joinRequest.booking.guests?.filter((g: any) => g.status === 'approved').length || 0);
          if (approvedCount >= 15) {
            throw new BookingHttpError(400, 'Все места заняты (максимум 15 человек)');
          }

          if (applicantUser) {
            const hasOverlap = await BookingsController.checkUserHasOverlap(
              applicantUser.id,
              joinRequest.booking.booking_date,
              joinRequest.booking.start_time,
              joinRequest.booking.end_time,
              joinRequest.booking_id,
              tx
            );

            if (hasOverlap) {
              throw new BookingHttpError(
                400,
                'Нельзя принять пользователя: у него уже есть активная бронь или игра в другой команде в это время'
              );
            }
          }
        }

        const updatedRequest = await tx.joinRequest.update({
          where: { id: requestId },
          data: { status },
        });

        if (status === 'APPROVED' && applicantUserId) {
          const existingGuest = await tx.bookingGuest.findUnique({
            where: {
              booking_id_user_id: {
                booking_id: joinRequest.booking_id,
                user_id: applicantUserId,
              },
            },
          });

          if (existingGuest) {
            await tx.bookingGuest.update({
              where: { id: existingGuest.id },
              data: {
                status: 'approved',
                checked_in_at: new Date(),
              },
            });
          } else {
            await tx.bookingGuest.create({
              data: {
                booking_id: joinRequest.booking_id,
                user_id: applicantUserId,
                type: 'invited',
                status: 'approved',
                checked_in_at: new Date(),
              },
            });
          }
        }

        return {
          updatedRequest,
          applicantUserId: applicantUser?.id || null,
          groundName: (joinRequest.booking as any)?.ground?.name || 'площадке',
          bookingId: joinRequest.booking_id,
        };
      });

      // Send Web Push notification to Applicant AFTER commit
      if (txResult.applicantUserId) {
        NotificationService.sendJoinRequestStatusPushToApplicant(
          txResult.applicantUserId,
          status,
          txResult.groundName,
          txResult.bookingId
        ).catch((err) => console.warn('[BookingsController.respondJoinRequest] Push error:', err.message));
      }

      return res.json({
        success: true,
        message: status === 'APPROVED' ? 'Заявка успешно одобрена. Игрок добавлен к сеансу.' : 'Заявка отклонена',
        data: txResult.updatedRequest,
      });
    } catch (error: any) {
      if (error instanceof BookingHttpError) {
        return res.status(error.statusCode).json({
          success: false,
          ...(error.payload || {}),
          message: error.message,
        });
      }
      console.error('[BookingsController.respondJoinRequest]', error);
      return res.status(500).json({ success: false, message: getPublicErrorMessage(error) });
    }
  }

  /**
   * Отмена бронирования создателем (Хостом) или Администратором.
   * 
   * Переводит бронь в статус 'CANCELLED', освобождая слот на площадке в календаре.
   * Ограничение прав: доступно только автору бронирования или пользователям с ролью Admin.
   * 
   * @route POST /api/v1/bookings/:id/cancel
   * @route DELETE /api/v1/bookings/:id
   * @access Private (Host or Admin)
   */
  public static async cancelBooking(req: AuthenticatedRequest, res: Response) {
    try {
      if (!req.user) return res.status(401).json({ success: false, message: 'Не авторизован' });

      const { id } = req.params;

      const booking = await prisma.booking.findUnique({
        where: { id },
        include: { ground: { include: { gateways: true } } },
      });

      if (!booking) {
        return res.status(404).json({ success: false, message: 'Бронирование не найдено' });
      }

      const userIsAdmin = isAdmin(req.user);
      if (booking.host_user_id !== req.user.id && !userIsAdmin) {
        return res.status(403).json({
          success: false,
          message: 'Только хозяин бронирования может отменить этот слот',
        });
      }

      if (booking.status === 'CANCELLED' || booking.status === 'cancelled' || booking.status === 'completed') {
        return res.status(400).json({
          success: false,
          message: 'Это бронирование уже отменено или завершено',
        });
      }

      // 1. Atomic status transition to 'cancelled'
      const cancelResult = await prisma.booking.updateMany({
        where: {
          id,
          status: { in: ['confirmed', 'pending', 'CONFIRMED', 'PENDING'] },
        },
        data: {
          status: 'cancelled',
          payment_status: 'refunded',
        },
      });

      if (cancelResult.count === 0) {
        return res.status(400).json({
          success: false,
          message: 'Не удалось отменить бронирование (статус уже изменен)',
        });
      }

      const updatedBooking = await prisma.booking.findUnique({
        where: { id },
        include: { ground: true },
      });

      if (!userIsAdmin && booking.host_user_id === req.user.id) {
        try {
          const nowMs = Date.now();
          const startDt = parseDateInLocalTime(booking.booking_date, booking.start_time);
          const minsUntilStart = (startDt.getTime() - nowMs) / 60000;
          const minsSinceCreated = (nowMs - new Date(booking.created_at).getTime()) / 60000;
          if (
            !isNaN(minsUntilStart) &&
            minsUntilStart < RELIABILITY_CONFIG.LATE_CANCEL_THRESHOLD_MINUTES &&
            minsUntilStart > -60 &&
            minsSinceCreated > RELIABILITY_CONFIG.LATE_CANCEL_GRACE_AFTER_CREATE_MINUTES
          ) {
            await ReliabilityService.applyReliabilityDelta(prisma, {
              userId: booking.host_user_id,
              sourceType: 'GROUND_LATE_CANCEL',
              sourceId: booking.id,
              delta: RELIABILITY_CONFIG.LATE_CANCEL_DELTA,
              reason: 'Поздняя отмена брони площадки (< 2 ч до начала)',
              incrementField: 'late_cancels',
              meta: { groundId: booking.ground_id },
            });
          }
        } catch (relErr: any) {
          console.warn('[BookingsController.cancelBooking] reliability error:', relErr?.message);
        }
      }

      // 2. Cancel all join requests associated with this booking
      await prisma.joinRequest.updateMany({
        where: {
          booking_id: id,
          status: { in: ['PENDING', 'APPROVED', 'pending', 'approved'] },
        },
        data: {
          status: 'CANCELLED',
        },
      });

      // 3. Cancel all guest participants associated with this booking
      await prisma.bookingGuest.updateMany({
        where: {
          booking_id: id,
        },
        data: {
          status: 'cancelled',
        },
      });

      // 4. Cancel any pickup lobby associated with this booking and notify participants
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
            .filter((p) => p.status === 'APPROVED' && p.userId !== req.user!.id)
            .map((p) => p.userId);

          if (approvedUserIds.length > 0) {
            await InAppNotificationService.broadcastNotification({
              userIds: approvedUserIds,
              type: 'REQUEST_REJECTED',
              title: 'Сбор отменен',
              message: `Бронирование площадки для сбора «${lobby.title}» было отменено организатором.`,
              lobbyId: lobby.id,
            });
          }
        }
      }

      // Trigger exit unlock ONLY if booking was actively in-progress, door had been opened,
      // and user is within geofence (admins exempt from geofence, still never unlock future slots).
      let doorUnlocked = false;
      const wasConfirmed = booking.status?.toLowerCase() === 'confirmed';
      if (wasConfirmed && booking.is_door_opened === true && booking.ground?.ttlock_lock_id) {
        const normDate = normalizeBookingDate(booking.booking_date);
        const bookingStart = parseDateInLocalTime(normDate, booking.start_time || '00:00');
        const bookingEnd = parseDateInLocalTime(normDate, booking.end_time || '23:59');
        const nowMs = Date.now();
        const isInActiveSlot = nowMs >= bookingStart.getTime() && nowMs <= bookingEnd.getTime();

        if (isInActiveSlot) {
          let geofenceOk = userIsAdmin;
          if (!geofenceOk) {
            const coords = extractCoords(req.body);
            const allowedRadius = booking.ground.allowed_radius_meters || 50;
            geofenceOk = Boolean(
              coords &&
              calculateDistanceMeters(coords.lat, coords.lon, booking.ground.latitude, booking.ground.longitude) <= allowedRadius
            );
          }

          if (geofenceOk) {
            try {
              const gateway = booking.ground.gateways?.[0];
              const isGatewayOnline = gateway ? gateway.status === 'online' : true;
              const unlockRes = await TTLockService.unlockLock(booking.ground.ttlock_lock_id, isGatewayOnline, req.user.email);
              await recordLockAccessLog({
                userId: req.user.id,
                groundId: booking.ground.id,
                groundName: booking.ground.name,
                ttlockLockId: booking.ground.ttlock_lock_id,
                trigger: 'qr',
                ...extractLockLogFields(unlockRes),
              });
              if (unlockRes && unlockRes.success) {
                doorUnlocked = true;
              }
            } catch (_) {}
          }
        }
      }

      return res.json({
        success: true,
        doorUnlocked,
        message: 'Бронирование успешно отменено. Доступ к замку аннулирован, а слот освобожден.',
        data: updatedBooking,
      });
    } catch (error: any) {
      console.error('[BookingsController.cancelBooking]', error);
      return res.status(500).json({ success: false, message: error.message });
    }
  }

  /**
   * Host removes (kicks) a guest/participant from a booking slot
   */
  public static async removeGuest(req: AuthenticatedRequest, res: Response) {
    try {
      if (!req.user) return res.status(401).json({ success: false, message: 'Не авторизован' });

      const { bookingId, guestId } = req.params;

      const booking = await prisma.booking.findUnique({
        where: { id: bookingId },
      });

      if (!booking) {
        return res.status(404).json({ success: false, message: 'Бронирование не найдено' });
      }

      if (booking.host_user_id !== req.user.id && !isAdmin(req.user)) {
        return res.status(403).json({
          success: false,
          message: 'Только хозяин бронирования может удалять участников',
        });
      }

      const bookingGuest = await prisma.bookingGuest.findUnique({
        where: { id: guestId },
        include: { user: true },
      });

      if (!bookingGuest || bookingGuest.booking_id !== bookingId) {
        return res.status(404).json({ success: false, message: 'Участник не найден в данном бронировании' });
      }

      // Delete the BookingGuest record
      await prisma.bookingGuest.delete({
        where: { id: guestId },
      });

      // Revoke any corresponding JoinRequest for that user on this booking
      if (bookingGuest.user_id) {
        const userFilters: any[] = [{ user_id: bookingGuest.user_id }];
        if (bookingGuest.user?.iin) {
          userFilters.push({ user_iin: bookingGuest.user.iin });
        }
        if (bookingGuest.user?.phone_number) {
          userFilters.push({ user_phone: bookingGuest.user.phone_number });
        }
        await prisma.joinRequest.updateMany({
          where: {
            booking_id: bookingId,
            OR: userFilters,
          },
          data: { status: 'REMOVED' },
        });
      }

      return res.json({
        success: true,
        message: `Участник "${bookingGuest.user?.full_name || 'Гость'}" успешно удален из слота. Доступ к замку аннулирован.`,
      });
    } catch (error: any) {
      console.error('[BookingsController.removeGuest]', error);
      return res.status(500).json({ success: false, message: error.message });
    }
  }

  /**
   * Фоновый воркер фиксации неявок и автобана (No-Show Auto-Ban Engine).
   * 
   * Бизнес-логика:
   * 1. Находит подтвержденные брони текущего дня, где дверь не открывалась (`is_door_opened === false`).
   * 2. Вычисляет льготный период явки (10 минут) от наиболее позднего момента:
   *    начала слота либо фактического времени создания брони (для броней "на сейчас").
   * 3. При истечении 10 минут:
   *    - Переводит бронь в статус 'cancelled_no_show', освобождая площадку.
   *    - Применяет "Admin Immunity": если хост имеет роль Admin, штрафной бан пропускается.
   *    - Для обычных пользователей накладывает 24-часовой бан (`banned_until`) с записью в `UserBan`.
   * 
   * @returns Количество обработанных и отмененных броней с неявкой
   */
  public static async processNoShowAutoBans() {
    const now = new Date();
    const { dateStr: currentDateStr } = getLocalNow(now);

    const confirmedBookings = await prisma.booking.findMany({
      where: {
        booking_date: currentDateStr,
        status: 'confirmed',
        is_door_opened: false,
      },
      include: { host_user: true },
    });

    let count = 0;

    for (const b of confirmedBookings) {
      const bookingStartDate = parseDateInLocalTime(b.booking_date, b.start_time);

      // Start grace countdown from whichever is later: slot start_time OR booking creation time
      const effectiveStartTime = Math.max(
        bookingStartDate.getTime(),
        new Date((b as any).created_at || now).getTime()
      );

      const diffMs = now.getTime() - effectiveStartTime;
      const diffMins = diffMs / (1000 * 60);

      if (diffMins >= 10) {
        // Admin Immunity Check
        const hostRoles = (b.host_user as any).roles || [b.host_user.role];
        const isAdminHost = hostRoles.some((r: string) => r && (r.toLowerCase() === 'admin' || r.toLowerCase() === 'superadmin'));

        if (!isAdminHost) {
          const { banDays, strikeNumber } = await ReliabilityService.calculateGroundNoShowBanDays(b.host_user_id);
          const bannedUntilDate = new Date(now.getTime() + banDays * 24 * 60 * 60 * 1000);
          const banReason = `No-Show #${strikeNumber}: неявка на бронирование >10 мин (бан на ${banDays} дн.)`;

          await prisma.$transaction(async (tx) => {
            await tx.booking.update({
              where: { id: b.id },
              data: { status: 'cancelled_no_show' },
            });

            await tx.user.update({
              where: { id: b.host_user_id },
              data: {
                is_banned: true,
                banned_until: bannedUntilDate,
              },
            });

            await tx.userBan.create({
              data: {
                user_id: b.host_user_id,
                ground_id: b.ground_id,
                reason: banReason,
                banned_until: bannedUntilDate,
                is_resolved: false,
              },
            });

            await ReliabilityService.applyReliabilityDelta(tx, {
              userId: b.host_user_id,
              sourceType: 'GROUND_NO_SHOW',
              sourceId: b.id,
              delta: RELIABILITY_CONFIG.NO_SHOW_DELTA,
              reason: `Неявка на забронированную площадку (#${strikeNumber}, бан ${banDays} дн.)`,
              incrementField: 'games_missed',
              triggerLowScoreCooldown: true,
              meta: { groundId: b.ground_id, banDays, strikeNumber },
            });
          });

          console.log(`[No-Show Worker] Auto-cancelled booking "${b.id}" and issued ${banDays}d ban (strike #${strikeNumber}) for host "${b.host_user.full_name}".`);
        } else {
          await prisma.booking.update({
            where: { id: b.id },
            data: { status: 'cancelled_no_show' },
          });
          console.log(`[No-Show Worker] Auto-cancelled booking "${b.id}". Admin Immunity applied: No ban issued for "${b.host_user.full_name}".`);
        }

        count++;
      }
    }

    return count;
  }

  /**
   * HTTP-триггер для ручного вызова или внешнего cron-монитора проверки неявок.
   * 
   * @route GET /api/v1/bookings/check-noshows
   * @access Public / System Cron
   */
  public static async checkNoShows(req: Request, res: Response) {
    try {
      const count = await BookingsController.processNoShowAutoBans();
      return res.json({
        success: true,
        message: `Проверка неявок завершена. Обработано неявок: ${count}`,
        data: { noShowsCount: count },
      });
    } catch (error: any) {
      console.error('[BookingsController.checkNoShows]', error);
      return res.status(500).json({ success: false, message: error.message });
    }
  }
}



