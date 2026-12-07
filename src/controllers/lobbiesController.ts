import { Request, Response } from 'express';
import crypto from 'crypto';
import { prisma } from '../config/prisma';
import {
  AuthenticatedRequest,
  isAdmin,
  checkUserActiveBan,
} from '../middlewares/authMiddleware';
import { InAppNotificationService } from '../services/inAppNotificationService';
import { sanitizeAndValidateInput } from '../utils/sanitize';
import { sanitizePublicGround, sanitizePublicBooking } from '../utils/dtoSanitizer';
import {
  getLocalDateString,
  getLocalTimeString,
  parseTimeToMinutes,
  checkSchoolHoursConflict,
} from '../utils/dateUtils';
import { findOverlappingApprovedEvent } from '../utils/scheduleUtils';

class LobbyValidationError extends Error {
  public readonly statusCode: number;
  constructor(message: string, statusCode = 400) {
    super(message);
    this.statusCode = statusCode;
  }
}

export class LobbiesController {
  /**
   * Helper: Format local date string YYYY-MM-DD and HH:mm from Date object
   */
  private static formatDateAndTime(d: Date): { dateStr: string; timeStr: string } {
    return {
      dateStr: getLocalDateString(d),
      timeStr: getLocalTimeString(d),
    };
  }

  /**
   * POST /api/lobbies
   * Create a new pickup game lobby with location validation and automated slot booking
   */
  public static async createLobby(req: AuthenticatedRequest, res: Response) {
    try {
      if (!req.user) {
        return res.status(401).json({ success: false, message: 'Не авторизован' });
      }

      const {
        sportType,
        customSportName,
        title,
        description,
        skillLevel,
        groundId,
        customLat,
        customLng,
        customAddress,
        startTime,
        endTime,
        targetPlayers,
      } = req.body;

      // 1. Проверка и санитария текстовых полей (SQL-инъекции, HTML/XSS, длина)
      let cleanCustomSportName: string | null = null;
      if (customSportName && typeof customSportName === 'string') {
        const customSportValidation = sanitizeAndValidateInput(customSportName, {
          fieldName: 'Вид спорта',
          required: false,
          maxLength: 50,
        });
        if (!customSportValidation.isValid) {
          return res.status(400).json({ success: false, message: customSportValidation.error });
        }
        cleanCustomSportName = customSportValidation.sanitized || null;
      }
      const titleValidation = sanitizeAndValidateInput(title, {
        fieldName: 'Название сбора',
        required: true,
        minLength: 3,
        maxLength: 80,
      });
      if (!titleValidation.isValid) {
        return res.status(400).json({ success: false, message: titleValidation.error });
      }

      const descriptionValidation = sanitizeAndValidateInput(description, {
        fieldName: 'Правила / комментарий',
        required: false,
        maxLength: 300,
      });
      if (!descriptionValidation.isValid) {
        return res.status(400).json({ success: false, message: descriptionValidation.error });
      }

      const addressValidation = sanitizeAndValidateInput(customAddress, {
        fieldName: 'Ориентир',
        required: false,
        maxLength: 120,
      });
      if (!addressValidation.isValid) {
        return res.status(400).json({ success: false, message: addressValidation.error });
      }

      const cleanTitle = titleValidation.sanitized;
      const cleanDescription = descriptionValidation.sanitized || null;
      const cleanCustomAddress = addressValidation.sanitized || null;

      // Check active lobbies limit (max 2)
      const now = new Date();

      // 1. Auto-complete past open/full lobbies of this user
      await prisma.pickupLobby.updateMany({
        where: {
          creatorId: req.user.id,
          status: { in: ['OPEN', 'FULL'] },
          endTime: { lte: now },
        },
        data: {
          status: 'COMPLETED',
        },
      });

      // 2. Auto-cancel lobbies of this user where linked booking was cancelled
      await prisma.pickupLobby.updateMany({
        where: {
          creatorId: req.user.id,
          status: { in: ['OPEN', 'FULL', 'IN_PROGRESS'] },
          booking: {
            status: { in: ['cancelled', 'CANCELLED'] },
          },
        },
        data: {
          status: 'CANCELLED',
        },
      });

      // 3. Count strictly active lobbies: creator is user, open/full, future endTime, and booking not cancelled
      const activeCount = await prisma.pickupLobby.count({
        where: {
          creatorId: req.user.id,
          status: { in: ['OPEN', 'FULL'] },
          endTime: { gt: now },
          OR: [
            { bookingId: null },
            {
              booking: {
                status: { notIn: ['cancelled', 'CANCELLED'] },
              },
            },
          ],
        },
      });

      if (activeCount >= 2) {
        return res.status(400).json({
          success: false,
          message: 'Превышен лимит: у вас не может быть более 2 активных сборов одновременно',
        });
      }

      // Location validation
      const hasGround = Boolean(groundId && groundId.trim());
      const hasCustomCoords = customLat !== undefined && customLat !== null && customLng !== undefined && customLng !== null;

      // Enforce global / venue-specific ban BEFORE creating lobby or booking
      const banState = await checkUserActiveBan(req.user.id, hasGround ? groundId.trim() : null);
      if (banState.isBanned) {
        return res.status(403).json({
          success: false,
          error: 'BOOKING_BLOCKED',
          message: 'Бронирование и создание сборов временно недоступны',
          reason: banState.reason,
          blocked_until: banState.blockedUntil?.toISOString(),
        });
      }

      if (!hasGround && !hasCustomCoords) {
        return res.status(400).json({
          success: false,
          message: 'Укажите стационарную площадку или координаты точки на карте',
        });
      }

      // Date & Time validation
      if (!startTime || !endTime) {
        return res.status(400).json({ success: false, message: 'Укажите время начала и окончания игры' });
      }

      const start = new Date(startTime);
      const end = new Date(endTime);

      if (isNaN(start.getTime()) || isNaN(end.getTime()) || start >= end) {
        return res.status(400).json({
          success: false,
          message: 'Время окончания должно быть позже времени начала',
        });
      }

      if (end.getTime() <= Date.now()) {
        return res.status(400).json({
          success: false,
          message: 'Нельзя создать сбор на время, которое уже прошло',
        });
      }

      const durationMinutes = Math.round((end.getTime() - start.getTime()) / 60000);
      const durationHours = durationMinutes / 60;

      if (hasGround && durationHours > 3) {
        return res.status(400).json({
          success: false,
          message: 'В одной брони можно выбрать максимум 3 часа подряд',
        });
      }

      const parsedTargetPlayers = Math.max(2, Math.min(60, Number(targetPlayers) || 10));
      const inviteCode = crypto.randomBytes(4).toString('hex').toUpperCase();

      // Transaction: booking + lobby creation + host participation
      const result = await prisma.$transaction(async (tx) => {
        let bookingId: string | null = null;

        if (hasGround) {
          const ground = await tx.ground.findUnique({ where: { id: groundId } });
          if (!ground) {
            throw new LobbyValidationError('Указанная площадка не найдена', 404);
          }

          const { dateStr: bookingDate, timeStr: startStr } = LobbiesController.formatDateAndTime(start);
          const { timeStr: endStr } = LobbiesController.formatDateAndTime(end);

          if (startStr >= endStr) {
            throw new LobbyValidationError('Слот сбора должен начинаться и заканчиваться в пределах одних суток', 400);
          }

          // Check School Hours rule in Asia/Almaty (+05:00)
          if (checkSchoolHoursConflict(ground, bookingDate, startStr, endStr)) {
            throw new LobbyValidationError('Данное время зарезервировано для школьных занятий', 400);
          }

          // Check daily 3-hour limit per user on this calendar date
          const existingUserDayBookings = await tx.booking.findMany({
            where: {
              host_user_id: req.user!.id,
              booking_date: bookingDate,
              status: { in: ['confirmed', 'active', 'upcoming', 'pending', 'CONFIRMED', 'ACTIVE', 'UPCOMING', 'PENDING'] },
            },
          });

          const totalExistingMinutes = existingUserDayBookings.reduce((sum, b) => {
            const dur = parseTimeToMinutes(b.end_time) - parseTimeToMinutes(b.start_time);
            return sum + (dur > 0 ? dur : 0);
          }, 0);

          if (totalExistingMinutes + durationMinutes > 180) {
            throw new LobbyValidationError(
              `Превышен суточный лимит бронирований (максимум 3 часа в сутки на пользователя на ${bookingDate})`,
              400
            );
          }

          // Check if slot overlaps with existing non-cancelled bookings
          const overlappingBooking = await tx.booking.findFirst({
            where: {
              ground_id: groundId,
              booking_date: bookingDate,
              status: { in: ['confirmed', 'active', 'upcoming', 'pending', 'CONFIRMED', 'ACTIVE', 'UPCOMING', 'PENDING'] },
              start_time: { lt: endStr },
              end_time: { gt: startStr },
            },
          });

          if (overlappingBooking) {
            throw new LobbyValidationError(
              `На этой площадке данный временной слот (${startStr} - ${endStr}) уже занят`,
              409
            );
          }

          // Check if slot overlaps with approved Events
          const overlappingEvent = await findOverlappingApprovedEvent(
            groundId,
            bookingDate,
            startStr,
            endStr,
            tx
          );

          if (overlappingEvent) {
            throw new LobbyValidationError(
              `На этой площадке время занято одобренным мероприятием «${overlappingEvent.title}»`,
              409
            );
          }

          const serverTotalPrice =
            Math.round((Number(ground.cost_per_hour) || 0) * durationHours * 100) / 100;

          // Create official booking record linked to this ground
          const newBooking = await tx.booking.create({
            data: {
              ground_id: groundId,
              host_user_id: req.user!.id,
              booking_date: bookingDate,
              start_time: startStr,
              end_time: endStr,
              total_price: serverTotalPrice,
              status: 'confirmed',
              payment_status: 'paid',
              is_looking_for_players: true,
              needed_players_count: parsedTargetPlayers,
            },
          });

          bookingId = newBooking.id;
        }

        // Create the pickup lobby
        const lobby = await tx.pickupLobby.create({
          data: {
            creatorId: req.user!.id,
            sportType: (sportType || 'FOOTBALL').toUpperCase(),
            customSportName: cleanCustomSportName,
            title: cleanTitle,
            description: cleanDescription,
            skillLevel: skillLevel || 'ANY',
            groundId: hasGround ? groundId : null,
            customLat: hasCustomCoords ? parseFloat(customLat) : null,
            customLng: hasCustomCoords ? parseFloat(customLng) : null,
            customAddress: cleanCustomAddress,
            bookingId,
            startTime: start,
            endTime: end,
            targetPlayers: parsedTargetPlayers,
            inviteCode,
            status: 'OPEN',
          },
          include: {
            creator: {
              select: { id: true, full_name: true, avatar_url: true, phone_number: true },
            },
            ground: true,
          },
        });

        // Add creator automatically as APPROVED participant
        const creatorParticipant = await tx.lobbyParticipant.create({
          data: {
            lobbyId: lobby.id,
            userId: req.user!.id,
            status: 'APPROVED',
            joinedVia: 'CREATOR',
          },
          include: {
            user: { select: { id: true, full_name: true, avatar_url: true } },
          },
        });

        return {
          ...lobby,
          participants: [creatorParticipant],
          approvedCount: 1,
          spotsLeft: Math.max(0, parsedTargetPlayers - 1),
        };
      });

      return res.status(201).json({
        success: true,
        message: 'Сбор успешно создан! Скопируйте ссылку и пригласите друзей.',
        data: result,
      });
    } catch (err: any) {
      console.error('[LobbiesController.createLobby]', err);
      const status = typeof err?.statusCode === 'number' ? err.statusCode : 400;
      return res.status(status).json({ success: false, message: err.message || 'Ошибка создания сбора' });
    }
  }

  /**
   * Process and auto-complete lobbies where endTime <= now
   * Moves status to COMPLETED, cleans up participants, and notifies creator
   */
  public static async processExpiredLobbies(): Promise<number> {
    try {
      const now = new Date();
      const expiredLobbies = await prisma.pickupLobby.findMany({
        where: {
          status: { in: ['OPEN', 'FULL'] },
          endTime: { lte: now },
        },
        select: {
          id: true,
          title: true,
          creatorId: true,
        },
      });

      if (!expiredLobbies || expiredLobbies.length === 0) {
        return 0;
      }

      for (const lobby of expiredLobbies) {
        await prisma.$transaction(async (tx) => {
          await tx.pickupLobby.update({
            where: { id: lobby.id },
            data: { status: 'COMPLETED' },
          });

          await tx.lobbyParticipant.deleteMany({
            where: { lobbyId: lobby.id },
          });

          await tx.inAppNotification.create({
            data: {
              userId: lobby.creatorId,
              type: 'LOBBY_COMPLETED',
              title: 'Сбор завершен',
              message: `Ваш сбор «${lobby.title}» завершен! Набор участников закрыт.`,
              lobbyId: lobby.id,
              isRead: false,
            },
          });
        });
      }

      return expiredLobbies.length;
    } catch (err) {
      console.error('[LobbiesController.processExpiredLobbies]', err);
      return 0;
    }
  }

  /**
   * GET /api/lobbies
   * List lobbies with filtering and realtime status calculation
   */
  public static async getLobbies(req: Request, res: Response) {
    try {
      await LobbiesController.processExpiredLobbies();

      const { sportType, skillLevel, onlyAvailable, date, groundId, status } = req.query;

      const whereClause: any = {};

      if (sportType && typeof sportType === 'string' && sportType.toUpperCase() !== 'ALL') {
        whereClause.sportType = {
          in: [sportType.toUpperCase(), sportType.toLowerCase()],
        };
      }

      if (skillLevel && typeof skillLevel === 'string' && skillLevel !== 'ANY') {
        whereClause.skillLevel = skillLevel;
      }

      if (groundId && typeof groundId === 'string') {
        whereClause.groundId = groundId;
      }

      if (status && typeof status === 'string' && status !== 'ALL') {
        whereClause.status = status;
      } else if (onlyAvailable === 'true') {
        whereClause.status = 'OPEN';
      } else {
        // Exclude cancelled games by default unless explicitly asked
        whereClause.status = { notIn: ['CANCELLED'] };
      }

      if (date && typeof date === 'string' && date.toUpperCase() !== 'ALL') {
        // In Kazakhstan (UTC+5), date YYYY-MM-DD starts at 00:00:00+05:00 and ends at 23:59:59.999+05:00
        const startOfDay = new Date(`${date}T00:00:00.000+05:00`);
        const endOfDay = new Date(`${date}T23:59:59.999+05:00`);
        whereClause.startTime = { gte: startOfDay, lte: endOfDay };
      }

      const lobbies = await prisma.pickupLobby.findMany({
        where: whereClause,
        include: {
          creator: {
            select: { id: true, full_name: true, avatar_url: true },
          },
          ground: {
            select: {
              id: true,
              name: true,
              address: true,
              type: true,
              latitude: true,
              longitude: true,
              cost_per_hour: true,
              allowed_radius_meters: true,
              ttlock_lock_id: true,
            },
          },
          participants: {
            include: {
              user: { select: { id: true, full_name: true, avatar_url: true } },
            },
          },
        },
        orderBy: { startTime: 'asc' },
      });

      const now = new Date();

      const enriched = lobbies.map((lobby) => {
        let currentStatus = lobby.status;

        // Dynamic IN_PROGRESS evaluation without auto-cancelling
        if ((lobby.status === 'OPEN' || lobby.status === 'FULL') && now >= lobby.startTime && now <= lobby.endTime) {
          currentStatus = 'IN_PROGRESS';
        }

        const approvedParticipants = lobby.participants.filter((p) => p.status === 'APPROVED');
        const approvedCount = approvedParticipants.length;
        const spotsLeft = Math.max(0, lobby.targetPlayers - approvedCount);

        const { inviteCode: _omitInvite, ground, ...rest } = lobby;

        return {
          ...rest,
          ground: sanitizePublicGround(ground),
          status: currentStatus,
          approvedCount,
          spotsLeft,
          approvedParticipants,
        };
      });

      // Filter by onlyAvailable if requested
      const filtered = onlyAvailable === 'true'
        ? enriched.filter((l) => l.spotsLeft > 0 && l.status === 'OPEN')
        : enriched;

      return res.json({
        success: true,
        data: filtered,
        count: filtered.length,
      });
    } catch (err: any) {
      console.error('[LobbiesController.getLobbies]', err);
      return res.status(500).json({ success: false, message: err.message });
    }
  }

  /**
   * GET /api/lobbies/my
   * Return lobbies where current user is creator OR participant (APPROVED or PENDING)
   */
  public static async getMyLobbies(req: AuthenticatedRequest, res: Response) {
    try {
      if (!req.user) {
        return res.status(401).json({ success: false, message: 'Не авторизован' });
      }

      await LobbiesController.processExpiredLobbies();

      const userId = req.user.id;
      const lobbies = await prisma.pickupLobby.findMany({
        where: {
          OR: [
            { creatorId: userId },
            {
              participants: {
                some: {
                  userId: userId,
                  status: { in: ['APPROVED', 'PENDING'] },
                },
              },
            },
          ],
        },
        include: {
          creator: {
            select: { id: true, full_name: true, avatar_url: true, phone_number: true },
          },
          ground: {
            select: {
              id: true,
              name: true,
              address: true,
              type: true,
              latitude: true,
              longitude: true,
              cost_per_hour: true,
              allowed_radius_meters: true,
              ttlock_lock_id: true,
            },
          },
          booking: {
            select: {
              id: true,
              booking_date: true,
              start_time: true,
              end_time: true,
              status: true,
            },
          },
          participants: {
            include: {
              user: { select: { id: true, full_name: true, avatar_url: true, phone_number: true } },
            },
          },
        },
        orderBy: { startTime: 'desc' },
      });

      const now = new Date();

      const callerIsAdmin = isAdmin(req.user);

      const enriched = lobbies.map((lobby) => {
        let currentStatus = lobby.status;
        if ((lobby.status === 'OPEN' || lobby.status === 'FULL') && now >= lobby.startTime && now <= lobby.endTime) {
          currentStatus = 'IN_PROGRESS';
        }
        const userParticipant = lobby.participants.find((p) => p.userId === userId);
        const canSeeSensitive = Boolean(
          callerIsAdmin || lobby.creatorId === userId || userParticipant?.status === 'APPROVED'
        );

        const sanitizedParticipants = lobby.participants.map((p) => ({
          ...p,
          user: p.user
            ? {
                id: p.user.id,
                full_name: p.user.full_name,
                avatar_url: p.user.avatar_url,
                ...(canSeeSensitive ? { phone_number: p.user.phone_number } : {}),
              }
            : null,
        }));

        const approvedParticipants = sanitizedParticipants.filter((p) => p.status === 'APPROVED');
        const approvedCount = approvedParticipants.length;
        const spotsLeft = Math.max(0, lobby.targetPlayers - approvedCount);
        const { inviteCode, creator, ground, ...rest } = lobby;

        return {
          ...rest,
          ...(canSeeSensitive ? { inviteCode } : {}),
          creator: creator
            ? {
                id: creator.id,
                full_name: creator.full_name,
                avatar_url: creator.avatar_url,
                ...(canSeeSensitive ? { phone_number: creator.phone_number } : {}),
              }
            : null,
          ground: sanitizePublicGround(ground),
          participants: sanitizedParticipants,
          status: currentStatus,
          approvedCount,
          spotsLeft,
          approvedParticipants,
          userRole: lobby.creatorId === userId ? 'CREATOR' : 'PARTICIPANT',
          userParticipantStatus: userParticipant ? userParticipant.status : null,
        };
      });

      return res.json({
        success: true,
        data: enriched,
      });
    } catch (err: any) {
      console.error('[LobbiesController.getMyLobbies]', err);
      return res.status(500).json({ success: false, message: err.message });
    }
  }

  /**
   * GET /api/lobbies/:id
   * Get single lobby details with participants and messages
   */
  public static async getLobbyById(req: AuthenticatedRequest, res: Response) {
    try {
      await LobbiesController.processExpiredLobbies();

      const { id } = req.params;

      const lobby = await prisma.pickupLobby.findUnique({
        where: { id },
        include: {
          creator: {
            select: { id: true, full_name: true, avatar_url: true, phone_number: true },
          },
          ground: true,
          booking: true,
          participants: {
            include: {
              user: { select: { id: true, full_name: true, avatar_url: true, phone_number: true } },
            },
            orderBy: { createdAt: 'asc' },
          },
        },
      });

      if (!lobby) {
        return res.status(404).json({ success: false, message: 'Сбор не найден' });
      }

      const now = new Date();
      let currentStatus = lobby.status;
      if ((lobby.status === 'OPEN' || lobby.status === 'FULL') && now >= lobby.startTime && now <= lobby.endTime) {
        currentStatus = 'IN_PROGRESS';
      }

      const callerId = req.user?.id;
      const isAuthorized = Boolean(
        req.user &&
          (isAdmin(req.user) ||
            lobby.creatorId === callerId ||
            lobby.participants.some((p) => p.userId === callerId && p.status === 'APPROVED'))
      );

      const sanitizedParticipants = lobby.participants.map((p) => ({
        ...p,
        user: p.user
          ? {
              id: p.user.id,
              full_name: p.user.full_name,
              avatar_url: p.user.avatar_url,
              ...(isAuthorized ? { phone_number: p.user.phone_number } : {}),
            }
          : null,
      }));

      const approvedParticipants = sanitizedParticipants.filter((p) => p.status === 'APPROVED');
      const approvedCount = approvedParticipants.length;
      const spotsLeft = Math.max(0, lobby.targetPlayers - approvedCount);
      const { inviteCode, creator, ground, booking, ...rest } = lobby;

      return res.json({
        success: true,
        data: {
          ...rest,
          ...(isAuthorized ? { inviteCode } : {}),
          creator: creator
            ? {
                id: creator.id,
                full_name: creator.full_name,
                avatar_url: creator.avatar_url,
                ...(isAuthorized ? { phone_number: creator.phone_number } : {}),
              }
            : null,
          ground: sanitizePublicGround(ground),
          booking: sanitizePublicBooking(booking),
          participants: sanitizedParticipants,
          status: currentStatus,
          approvedCount,
          spotsLeft,
          approvedParticipants,
        },
      });
    } catch (err: any) {
      console.error('[LobbiesController.getLobbyById]', err);
      return res.status(500).json({ success: false, message: err.message });
    }
  }

  /**
   * POST /api/lobbies/invite/:inviteCode
   * Join a lobby directly via invite link without moderation
   */
  public static async joinByInviteCode(req: AuthenticatedRequest, res: Response) {
    try {
      if (!req.user) {
        return res.status(401).json({ success: false, message: 'Не авторизован' });
      }

      await LobbiesController.processExpiredLobbies();

      const { inviteCode } = req.params;

      const result = await prisma.$transaction(async (tx) => {
        const lobby = await tx.pickupLobby.findUnique({
          where: { inviteCode },
          include: {
            creator: { select: { id: true, full_name: true } },
            participants: true,
          },
        });

        if (!lobby) {
          throw new Error('Приглашение не найдено или ссылка недействительна');
        }

        if (lobby.status === 'CANCELLED') {
          throw new Error('Этот сбор был отменен организатором');
        }

        if ((lobby.status !== 'OPEN' && lobby.status !== 'FULL') || new Date(lobby.endTime) <= new Date()) {
          throw new Error('Этот сбор уже завершен. Присоединиться или выйти из него больше нельзя.');
        }

        const existing = lobby.participants.find((p) => p.userId === req.user!.id);
        if (existing) {
          if (existing.status === 'APPROVED') {
            return {
              status: 'APPROVED',
              message: 'Вы уже в основном составе сбора!',
              lobby,
            };
          }
        }

        const approvedCount = lobby.participants.filter((p) => p.status === 'APPROVED').length;

        if (approvedCount < lobby.targetPlayers) {
          // Spot available -> Join as APPROVED
          const participant = await tx.lobbyParticipant.upsert({
            where: {
              lobbyId_userId: {
                lobbyId: lobby.id,
                userId: req.user!.id,
              },
            },
            update: {
              status: 'APPROVED',
              joinedVia: 'INVITE_LINK',
            },
            create: {
              lobbyId: lobby.id,
              userId: req.user!.id,
              status: 'APPROVED',
              joinedVia: 'INVITE_LINK',
            },
          });

          const newApprovedCount = approvedCount + 1;
          const isNowFull = newApprovedCount >= lobby.targetPlayers;

          if (isNowFull) {
            await tx.pickupLobby.update({
              where: { id: lobby.id },
              data: { status: 'FULL' },
            });

            // Notify all approved participants
            const allApprovedUserIds = [
              ...lobby.participants.filter((p) => p.status === 'APPROVED').map((p) => p.userId),
              req.user!.id,
            ];

            await InAppNotificationService.broadcastNotification({
              userIds: allApprovedUserIds,
              type: 'LOBBY_FULL',
              title: 'Состав полностью укомплектован! 🏆',
              message: `Все ${lobby.targetPlayers} игроков набраны на игру «${lobby.title}». Ждем вас на поле!`,
              lobbyId: lobby.id,
            });
          }

          // Notify creator that a friend joined
          if (lobby.creatorId !== req.user!.id) {
            await InAppNotificationService.createNotification({
              userId: lobby.creatorId,
              type: 'INVITE_JOINED' as any,
              title: 'Новый игрок по инвайту! 🤝',
              message: `${req.user!.full_name} присоединился к вашему сбору «${lobby.title}» по инвайт-ссылке.`,
              lobbyId: lobby.id,
            });
          }

          return {
            status: 'APPROVED',
            message: 'Вы успешно присоединились к игре!',
            participant,
            isFull: isNowFull,
            lobbyId: lobby.id,
          };
        } else {
          // Lobby is full -> Add to WAITLIST
          const participant = await tx.lobbyParticipant.upsert({
            where: {
              lobbyId_userId: {
                lobbyId: lobby.id,
                userId: req.user!.id,
              },
            },
            update: {
              status: 'WAITLIST',
              joinedVia: 'INVITE_LINK',
            },
            create: {
              lobbyId: lobby.id,
              userId: req.user!.id,
              status: 'WAITLIST',
              joinedVia: 'INVITE_LINK',
            },
          });

          return {
            status: 'WAITLIST',
            message: 'Все места заняты. Вы добавлены в лист ожидания.',
            participant,
            lobbyId: lobby.id,
          };
        }
      });

      return res.json({
        success: true,
        data: result,
      });
    } catch (err: any) {
      console.error('[LobbiesController.joinByInviteCode]', err);
      return res.status(400).json({ success: false, message: err.message || 'Ошибка вступления по ссылке' });
    }
  }

  /**
   * POST /api/lobbies/:id/request
   * Send a join request from the map (status: PENDING)
   */
  public static async requestJoin(req: AuthenticatedRequest, res: Response) {
    try {
      if (!req.user) {
        return res.status(401).json({ success: false, message: 'Не авторизован' });
      }

      await LobbiesController.processExpiredLobbies();

      const { id } = req.params;

      const lobby = await prisma.pickupLobby.findUnique({
        where: { id },
        include: { participants: true },
      });

      if (!lobby) {
        return res.status(404).json({ success: false, message: 'Сбор не найден' });
      }

      if ((lobby.status !== 'OPEN' && lobby.status !== 'FULL') || new Date(lobby.endTime) <= new Date()) {
        return res.status(400).json({ success: false, message: 'Этот сбор уже завершен. Присоединиться или выйти из него больше нельзя.' });
      }

      if (lobby.creatorId === req.user.id) {
        return res.status(400).json({ success: false, message: 'Вы являетесь организатором этого сбора' });
      }

      const existing = lobby.participants.find((p) => p.userId === req.user!.id);
      if (existing) {
        if (existing.status === 'APPROVED') {
          return res.status(400).json({ success: false, message: 'Вы уже в основном составе этого сбора' });
        }
        if (existing.status === 'PENDING') {
          return res.status(400).json({ success: false, message: 'Ваша заявка уже отправлена и ожидает одобрения' });
        }
      }

      const participant = await prisma.lobbyParticipant.upsert({
        where: {
          lobbyId_userId: {
            lobbyId: lobby.id,
            userId: req.user.id,
          },
        },
        update: {
          status: 'PENDING',
          joinedVia: 'MAP',
        },
        create: {
          lobbyId: lobby.id,
          userId: req.user.id,
          status: 'PENDING',
          joinedVia: 'MAP',
        },
      });

      // Send in-app notification to creator
      await InAppNotificationService.createNotification({
        userId: lobby.creatorId,
        type: 'JOIN_REQUEST',
        title: 'Новая заявка на вступление ⚽',
        message: `${req.user.full_name} хочет присоединиться к вашей игре «${lobby.title}».`,
        lobbyId: lobby.id,
      });

      return res.status(201).json({
        success: true,
        message: 'Заявка отправлена капитану сбора',
        data: participant,
      });
    } catch (err: any) {
      console.error('[LobbiesController.requestJoin]', err);
      return res.status(500).json({ success: false, message: err.message });
    }
  }

  /**
   * PATCH /api/lobbies/:id/participants/:userId
   * Author approves or rejects a pending join request
   */
  public static async respondParticipant(req: AuthenticatedRequest, res: Response) {
    try {
      if (!req.user) {
        return res.status(401).json({ success: false, message: 'Не авторизован' });
      }

      const { id, userId } = req.params;
      const rawStatus = req.body?.status || req.body?.action;
      const status = (
        rawStatus === 'APPROVE' ? 'APPROVED' :
        rawStatus === 'REJECT' ? 'REJECTED' :
        rawStatus
      )?.toUpperCase();

      if (!status || !['APPROVED', 'REJECTED'].includes(status)) {
        return res.status(400).json({ success: false, message: 'Некорректный статус (APPROVED или REJECTED)' });
      }

      const lobby = await prisma.pickupLobby.findUnique({
        where: { id },
        include: { participants: true },
      });

      if (!lobby) {
        return res.status(404).json({ success: false, message: 'Сбор не найден' });
      }

      if (lobby.creatorId !== req.user.id) {
        return res.status(403).json({ success: false, message: 'Только организатор может утверждать участников' });
      }

      const target = lobby.participants.find((p) => p.userId === userId || p.id === userId);
      if (!target) {
        return res.status(404).json({ success: false, message: 'Заявка участника не найдена' });
      }

      const result = await prisma.$transaction(async (tx) => {
        if (status === 'APPROVED') {
          const approvedCount = lobby.participants.filter((p) => p.status === 'APPROVED').length;

          if (approvedCount >= lobby.targetPlayers) {
            throw new Error('Все места в сборе уже заняты');
          }

          const updatedParticipant = await tx.lobbyParticipant.update({
            where: { id: target.id },
            data: { status: 'APPROVED' },
            include: { user: { select: { id: true, full_name: true, avatar_url: true } } },
          });

          const newApprovedCount = approvedCount + 1;
          const isNowFull = newApprovedCount >= lobby.targetPlayers;

          if (isNowFull) {
            await tx.pickupLobby.update({
              where: { id: lobby.id },
              data: { status: 'FULL' },
            });

            // Notify all approved participants
            const allApprovedIds = [
              ...lobby.participants.filter((p) => p.status === 'APPROVED').map((p) => p.userId),
              userId,
            ];

            await InAppNotificationService.broadcastNotification({
              userIds: allApprovedIds,
              type: 'LOBBY_FULL',
              title: 'Состав полностью укомплектован! 🏆',
              message: `Все ${lobby.targetPlayers} игроков набраны на игру «${lobby.title}». Ждем вас на поле!`,
              lobbyId: lobby.id,
            });
          }

          // Notify approved user
          await InAppNotificationService.createNotification({
            userId,
            type: 'REQUEST_APPROVED',
            title: 'Ваша заявка одобрена! ✅',
            message: `Капитан одобрил вашу заявку на игру «${lobby.title}»! Вы в основном составе.`,
            lobbyId: lobby.id,
          });

          return { participant: updatedParticipant, isFull: isNowFull };
        } else {
          // REJECTED
          const updatedParticipant = await tx.lobbyParticipant.update({
            where: { id: target.id },
            data: { status: 'REJECTED' },
          });

          await InAppNotificationService.createNotification({
            userId,
            type: 'REQUEST_REJECTED',
            title: 'Заявка отклонена',
            message: `К сожалению, капитан отклонил заявку на игру «${lobby.title}».`,
            lobbyId: lobby.id,
          });

          return { participant: updatedParticipant, isFull: false };
        }
      });

      return res.json({
        success: true,
        message: status === 'APPROVED' ? 'Участник успешно добавлен в команду' : 'Заявка отклонена',
        data: result,
      });
    } catch (err: any) {
      console.error('[LobbiesController.respondParticipant]', err);
      return res.status(400).json({ success: false, message: err.message || 'Ошибка обработки заявки' });
    }
  }

  /**
   * POST /api/lobbies/:id/cancel
   * Cancel lobby by creator and release linked booking slot
   */
  public static async cancelLobby(req: AuthenticatedRequest, res: Response) {
    try {
      if (!req.user) {
        return res.status(401).json({ success: false, message: 'Не авторизован' });
      }

      const { id } = req.params;

      const lobby = await prisma.pickupLobby.findUnique({
        where: { id },
        include: { participants: true },
      });

      if (!lobby) {
        return res.status(404).json({ success: false, message: 'Сбор не найден' });
      }

      const roles = (req.user.roles || (req.user.role ? [req.user.role] : ['user'])).map((r) => r.toLowerCase());
      const isAdmin = roles.includes('admin') || roles.includes('superadmin');

      if (lobby.creatorId !== req.user.id && !isAdmin) {
        return res.status(403).json({ success: false, message: 'Только организатор может отменить сбор' });
      }

      await prisma.$transaction(async (tx) => {
        await tx.pickupLobby.update({
          where: { id },
          data: { status: 'CANCELLED' },
        });

        // If booking is attached, cancel booking to free up ground slot
        if (lobby.bookingId) {
          await tx.booking.updateMany({
            where: {
              id: lobby.bookingId,
              status: { notIn: ['cancelled', 'CANCELLED'] },
            },
            data: {
              status: 'cancelled',
              payment_status: 'refunded',
            },
          });
        }

        // Notify all approved participants
        const approvedUserIds = lobby.participants
          .filter((p) => p.status === 'APPROVED' && p.userId !== req.user!.id)
          .map((p) => p.userId);

        if (approvedUserIds.length > 0) {
          await InAppNotificationService.broadcastNotification({
            userIds: approvedUserIds,
            type: 'REQUEST_REJECTED',
            title: 'Игра отменена',
            message: `Организатор отменил сбор «${lobby.title}».`,
            lobbyId: lobby.id,
          });
        }
      });

      return res.json({
        success: true,
        message: 'Сбор успешно отменен. Бронь площадки аннулирована.',
      });
    } catch (err: any) {
      console.error('[LobbiesController.cancelLobby]', err);
      return res.status(500).json({ success: false, message: err.message });
    }
  }

  /**
   * POST /api/lobbies/:id/verify
   * Verify game outcome and attendance by creator after game concludes
   */
  public static async verifyGame(req: AuthenticatedRequest, res: Response) {
    try {
      if (!req.user) {
        return res.status(401).json({ success: false, message: 'Не авторизован' });
      }

      const { id } = req.params;
      const { isGameVerified, attendance } = req.body;

      const lobby = await prisma.pickupLobby.findUnique({
        where: { id },
        include: { participants: true },
      });

      if (!lobby) {
        return res.status(404).json({ success: false, message: 'Сбор не найден' });
      }

      if (lobby.creatorId !== req.user.id) {
        return res.status(403).json({ success: false, message: 'Только организатор может подтвердить результаты игры' });
      }

      const now = new Date();
      const verifyWindowStart = new Date(lobby.startTime.getTime() - 30 * 60 * 1000);
      if (now.getTime() < verifyWindowStart.getTime()) {
        return res.status(400).json({
          success: false,
          message: 'Подтверждение игры доступно не ранее чем за 30 минут до начала',
        });
      }

      await prisma.$transaction(async (tx) => {
        await tx.pickupLobby.update({
          where: { id },
          data: {
            status: 'COMPLETED',
            isGameVerified: Boolean(isGameVerified),
          },
        });

        // Update attendance per participant
        if (attendance && typeof attendance === 'object') {
          for (const [userId, attended] of Object.entries(attendance)) {
            await tx.lobbyParticipant.updateMany({
              where: {
                lobbyId: id,
                userId,
              },
              data: {
                attended: Boolean(attended),
              },
            });
          }
        }
      });

      return res.json({
        success: true,
        message: 'Итоги игры успешно сохранены. Статус переведен в завершенный.',
      });
    } catch (err: any) {
      console.error('[LobbiesController.verifyGame]', err);
      return res.status(500).json({ success: false, message: err.message });
    }
  }

  /**
   * GET /api/lobbies/:id/messages
   * Mini-chat for approved participants
   */
  public static async getMessages(req: AuthenticatedRequest, res: Response) {
    try {
      if (!req.user) {
        return res.status(401).json({ success: false, message: 'Не авторизован' });
      }

      const { id } = req.params;

      const lobby = await prisma.pickupLobby.findUnique({
        where: { id },
        include: { participants: true },
      });

      if (!lobby) {
        return res.status(404).json({ success: false, message: 'Сбор не найден' });
      }

      const isApprovedParticipant = lobby.participants.some(
        (p) => p.userId === req.user!.id && p.status === 'APPROVED'
      );
      const isCreator = lobby.creatorId === req.user.id;

      if (!isApprovedParticipant && !isCreator) {
        return res.status(403).json({
          success: false,
          message: 'Чат доступен только утвержденным участникам сбора',
        });
      }

      const messages = await prisma.lobbyMessage.findMany({
        where: { lobbyId: id },
        include: {
          user: { select: { id: true, full_name: true, avatar_url: true } },
        },
        orderBy: { createdAt: 'asc' },
        take: 100,
      });

      return res.json({
        success: true,
        data: messages,
      });
    } catch (err: any) {
      console.error('[LobbiesController.getMessages]', err);
      return res.status(500).json({ success: false, message: err.message });
    }
  }

  /**
   * POST /api/lobbies/:id/messages
   * Send a chat message in lobby
   */
  public static async postMessage(req: AuthenticatedRequest, res: Response) {
    try {
      if (!req.user) {
        return res.status(401).json({ success: false, message: 'Не авторизован' });
      }

      const { id } = req.params;
      const { text } = req.body;

      const textValidation = sanitizeAndValidateInput(text, {
        fieldName: 'Текст сообщения',
        required: true,
        minLength: 1,
        maxLength: 500,
      });
      if (!textValidation.isValid) {
        return res.status(400).json({ success: false, message: textValidation.error });
      }
      const cleanText = textValidation.sanitized;

      const lobby = await prisma.pickupLobby.findUnique({
        where: { id },
        include: { participants: true },
      });

      if (!lobby) {
        return res.status(404).json({ success: false, message: 'Сбор не найден' });
      }

      const isApproved = lobby.participants.some(
        (p) => p.userId === req.user!.id && p.status === 'APPROVED'
      );
      const isCreator = lobby.creatorId === req.user.id;

      if (!isApproved && !isCreator) {
        return res.status(403).json({
          success: false,
          message: 'Отправка сообщений доступна только утвержденным участникам сбора',
        });
      }

      const message = await prisma.lobbyMessage.create({
        data: {
          lobbyId: id,
          userId: req.user.id,
          text: cleanText,
        },
        include: {
          user: { select: { id: true, full_name: true, avatar_url: true } },
        },
      });

      return res.status(201).json({
        success: true,
        data: message,
      });
    } catch (err: any) {
      console.error('[LobbiesController.postMessage]', err);
      return res.status(500).json({ success: false, message: err.message });
    }
  }

  /**
   * POST /api/lobbies/:id/leave
   * Approved participant opts out of the game
   */
  public static async leaveLobby(req: AuthenticatedRequest, res: Response) {
    try {
      if (!req.user) {
        return res.status(401).json({ success: false, message: 'Не авторизован' });
      }

      await LobbiesController.processExpiredLobbies();

      const { id } = req.params;

      const lobby = await prisma.pickupLobby.findUnique({
        where: { id },
        include: { participants: true },
      });

      if (!lobby) {
        return res.status(404).json({ success: false, message: 'Сбор не найден' });
      }

      if ((lobby.status !== 'OPEN' && lobby.status !== 'FULL') || new Date(lobby.endTime) <= new Date()) {
        return res.status(400).json({
          success: false,
          message: 'Этот сбор уже завершен. Присоединиться или выйти из него больше нельзя.',
        });
      }

      if (lobby.creatorId === req.user.id) {
        return res.status(400).json({
          success: false,
          message: 'Организатор не может покинуть сбор. Вы можете отменить его.',
        });
      }

      const participant = lobby.participants.find((p) => p.userId === req.user!.id);
      if (!participant) {
        return res.status(400).json({ success: false, message: 'Вы не состоите в этом сборе' });
      }

      await prisma.$transaction(async (tx) => {
        await tx.lobbyParticipant.update({
          where: { id: participant.id },
          data: { status: 'LEFT' },
        });

        // If lobby was FULL, reopen it since a spot opened up
        if (lobby.status === 'FULL') {
          await tx.pickupLobby.update({
            where: { id },
            data: { status: 'OPEN' },
          });
        }

        // Notify creator
        await InAppNotificationService.createNotification({
          userId: lobby.creatorId,
          type: 'REQUEST_REJECTED',
          title: 'Игрок покинул сбор',
          message: `${req.user!.full_name} вышел из состава сбора «${lobby.title}». Слот снова открыт.`,
          lobbyId: lobby.id,
        });
      });

      return res.json({
        success: true,
        message: 'Вы успешно вышли из сбора',
      });
    } catch (err: any) {
      console.error('[LobbiesController.leaveLobby]', err);
      return res.status(500).json({ success: false, message: err.message });
    }
  }
}
