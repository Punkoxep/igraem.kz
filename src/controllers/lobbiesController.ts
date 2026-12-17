import { Request, Response } from 'express';
import crypto from 'crypto';
import { prisma } from '../config/prisma';
import {
  AuthenticatedRequest,
  isAdmin,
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
import { parsePagination } from '../utils/pagination';
import { acquireAdvisoryLock, acquireAdvisoryLocks } from '../utils/dbLock';
import { RELIABILITY_CONFIG } from '../config/reliabilityConfig';
import { ReliabilityService, scoreToStars } from '../services/reliabilityService';
import { assertNoProfanity, ProfanityError } from '../utils/profanityFilter';

class LobbyValidationError extends Error {
  public readonly statusCode: number;
  public readonly payload?: Record<string, any>;
  constructor(message: string, statusCode = 400, payload?: Record<string, any>) {
    super(message);
    this.statusCode = statusCode;
    this.payload = payload;
  }
}

function attachReliabilitySummary<
  T extends {
    id: string;
    full_name: string;
    avatar_url?: string | null;
    phone_number?: string | null;
    reliability_score?: number | null;
    games_attended?: number | null;
    games_missed?: number | null;
  }
>(user: T | null | undefined, includePhone = false) {
  if (!user) return null;
  const reliabilityScore =
    typeof user.reliability_score === 'number' ? user.reliability_score : RELIABILITY_CONFIG.DEFAULT_SCORE;
  const gamesAttended = typeof user.games_attended === 'number' ? user.games_attended : 0;
  const gamesMissed = typeof user.games_missed === 'number' ? user.games_missed : 0;

  return {
    id: user.id,
    full_name: user.full_name,
    avatar_url: user.avatar_url,
    ...(includePhone && user.phone_number !== undefined ? { phone_number: user.phone_number } : {}),
    reliability_score: reliabilityScore,
    rating: scoreToStars(reliabilityScore),
    games_attended: gamesAttended,
    games_missed: gamesMissed,
    is_newbie: gamesAttended < RELIABILITY_CONFIG.NEWBIE_GAMES_THRESHOLD,
  };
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
        min_reliability,
        minReliability,
        community_spot_id,
        communitySpotId,
      } = req.body;

      const rawMinReliability = min_reliability ?? minReliability ?? 0;
      const parsedMinReliability = Number(rawMinReliability);
      if (
        !Number.isInteger(parsedMinReliability) ||
        parsedMinReliability < RELIABILITY_CONFIG.MIN_SCORE ||
        parsedMinReliability > RELIABILITY_CONFIG.MAX_SCORE
      ) {
        return res.status(400).json({
          success: false,
          message: 'Минимальный порог надёжности должен быть целым числом от 0 до 100',
        });
      }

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

      assertNoProfanity({
        title: cleanTitle,
        description: cleanDescription,
        customSportName: cleanCustomSportName,
      });

      // Location validation
      const hasGround = Boolean(groundId && typeof groundId === 'string' && groundId.trim());
      const rawCommunitySpotId =
        typeof community_spot_id === 'string'
          ? community_spot_id
          : typeof communitySpotId === 'string'
          ? communitySpotId
          : '';
      const cleanCommunitySpotId = rawCommunitySpotId.trim() || null;
      const hasCommunitySpot = Boolean(cleanCommunitySpotId);
      const hasCustomCoords = customLat !== undefined && customLat !== null && customLng !== undefined && customLng !== null;

      // Enforce global / venue-specific ban OR lobby cooldown BEFORE creating lobby or booking
      const restrictions = await ReliabilityService.getUserRestrictions(
        req.user.id,
        hasGround ? groundId.trim() : null
      );
      if (restrictions.bookingRestriction.active) {
        return res.status(403).json({
          success: false,
          error: 'BOOKING_BLOCKED',
          scope: restrictions.bookingRestriction.scope,
          message: 'Бронирование и создание сборов временно недоступны',
          reason: restrictions.bookingRestriction.reason,
          blocked_until: restrictions.bookingRestriction.blockedUntil?.toISOString(),
        });
      }
      if (restrictions.lobbyRestriction.active) {
        return res.status(403).json({
          success: false,
          error: restrictions.lobbyRestriction.error || 'LOBBY_COOLDOWN',
          scope: 'LOBBY',
          message: restrictions.lobbyRestriction.reason,
          reason: restrictions.lobbyRestriction.reason,
          blocked_until: restrictions.lobbyRestriction.blockedUntil?.toISOString(),
        });
      }

      if (!hasGround && !hasCustomCoords && !hasCommunitySpot) {
        return res.status(400).json({
          success: false,
          message: 'Укажите стационарную площадку, народную точку или координаты на карте',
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
      const now = new Date();

      const lockKeys = [`lobby_creator:${req.user.id}`];
      let targetBookingDate: string | null = null;
      let targetStartStr: string | null = null;
      let targetEndStr: string | null = null;
      if (hasGround) {
        const formatted = LobbiesController.formatDateAndTime(start);
        targetBookingDate = formatted.dateStr;
        targetStartStr = formatted.timeStr;
        targetEndStr = LobbiesController.formatDateAndTime(end).timeStr;
        lockKeys.push(`ground:${groundId}:${targetBookingDate}`);
        lockKeys.push(`user:${req.user.id}:${targetBookingDate}`);
      }

      // Atomic transaction under advisory locks: expire cleanup + quota check + ground slot booking + lobby creation
      const result = await prisma.$transaction(async (tx) => {
        await acquireAdvisoryLocks(tx, lockKeys);

        // 1. Auto-complete past open/full lobbies of this user
        await tx.pickupLobby.updateMany({
          where: {
            creatorId: req.user!.id,
            status: { in: ['OPEN', 'FULL'] },
            endTime: { lte: now },
          },
          data: { status: 'COMPLETED' },
        });

        // 2. Auto-cancel lobbies of this user where linked booking was cancelled
        await tx.pickupLobby.updateMany({
          where: {
            creatorId: req.user!.id,
            status: { in: ['OPEN', 'FULL', 'IN_PROGRESS'] },
            booking: { status: { in: ['cancelled', 'CANCELLED'] } },
          },
          data: { status: 'CANCELLED' },
        });

        // 3. Re-read strictly active lobbies count inside lock
        const activeCount = await tx.pickupLobby.count({
          where: {
            creatorId: req.user!.id,
            status: { in: ['OPEN', 'FULL'] },
            endTime: { gt: now },
            OR: [
              { bookingId: null },
              { booking: { status: { notIn: ['cancelled', 'CANCELLED'] } } },
            ],
          },
        });

        if (activeCount >= 2) {
          throw new LobbyValidationError(
            'Превышен лимит: у вас не может быть более 2 активных сборов одновременно',
            400
          );
        }

        let bookingId: string | null = null;

        if (hasGround) {
          const ground = await tx.ground.findUnique({ where: { id: groundId } });
          if (!ground) {
            throw new LobbyValidationError('Указанная площадка не найдена', 404);
          }

          const bookingDate = targetBookingDate!;
          const startStr = targetStartStr!;
          const endStr = targetEndStr!;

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

        let resolvedLat: number | null = hasCustomCoords ? parseFloat(customLat) : null;
        let resolvedLng: number | null = hasCustomCoords ? parseFloat(customLng) : null;
        let resolvedAddress: string | null = cleanCustomAddress;

        if (hasCommunitySpot && cleanCommunitySpotId) {
          const spot = await tx.communitySpot.findUnique({
            where: { id: cleanCommunitySpotId },
          });
          if (!spot) {
            throw new LobbyValidationError('Указанная народная площадка не найдена', 404);
          }
          if (spot.status !== 'ACTIVE') {
            throw new LobbyValidationError('Нельзя создать сбор на скрытой или удалённой народной площадке', 400);
          }
          if (resolvedLat === null) resolvedLat = spot.lat;
          if (resolvedLng === null) resolvedLng = spot.lng;
          if (!resolvedAddress) resolvedAddress = spot.address || spot.name;

          await tx.communitySpot.update({
            where: { id: cleanCommunitySpotId },
            data: { games_count: { increment: 1 } },
          });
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
            community_spot_id: cleanCommunitySpotId,
            customLat: resolvedLat,
            customLng: resolvedLng,
            customAddress: resolvedAddress,
            bookingId,
            startTime: start,
            endTime: end,
            targetPlayers: parsedTargetPlayers,
            min_reliability: parsedMinReliability,
            inviteCode,
            status: 'OPEN',
          },
          include: {
            creator: {
              select: {
                id: true,
                full_name: true,
                avatar_url: true,
                phone_number: true,
                reliability_score: true,
                games_attended: true,
                games_missed: true,
              },
            },
            ground: true,
            communitySpot: {
              select: {
                id: true,
                name: true,
                is_verified: true,
              },
            },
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
            user: {
              select: {
                id: true,
                full_name: true,
                avatar_url: true,
                reliability_score: true,
                games_attended: true,
                games_missed: true,
              },
            },
          },
        });

        return {
          ...lobby,
          creator: attachReliabilitySummary(lobby.creator, true),
          participants: [
            {
              ...creatorParticipant,
              user: attachReliabilitySummary(creatorParticipant.user, false),
            },
          ],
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
      if (err instanceof ProfanityError) {
        return res.status(400).json({
          success: false,
          error: err.code,
          field: err.field,
          message: err.message,
        });
      }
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
      const { sportType, skillLevel, onlyAvailable, date, groundId, status } = req.query;
      const { page, limit, skip, take } = parsePagination(req.query, 50, 100);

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

      const [total, lobbies] = await Promise.all([
        prisma.pickupLobby.count({ where: whereClause }),
        prisma.pickupLobby.findMany({
          where: whereClause,
          include: {
            creator: {
              select: {
                id: true,
                full_name: true,
                avatar_url: true,
                reliability_score: true,
                games_attended: true,
                games_missed: true,
              },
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
            communitySpot: {
              select: {
                id: true,
                name: true,
                is_verified: true,
              },
            },
            participants: {
              include: {
                user: {
                  select: {
                    id: true,
                    full_name: true,
                    avatar_url: true,
                    reliability_score: true,
                    games_attended: true,
                    games_missed: true,
                  },
                },
              },
            },
          },
          orderBy: { startTime: 'asc' },
          skip,
          take,
        }),
      ]);

      const now = new Date();

      const enriched = lobbies.map((lobby) => {
        let currentStatus = lobby.status;

        // Dynamic IN_PROGRESS evaluation without auto-cancelling
        if ((lobby.status === 'OPEN' || lobby.status === 'FULL') && now >= lobby.startTime && now <= lobby.endTime) {
          currentStatus = 'IN_PROGRESS';
        }

        const enrichedParticipants = lobby.participants.map((p) => ({
          ...p,
          user: attachReliabilitySummary(p.user, false),
        }));
        const approvedParticipants = enrichedParticipants.filter((p) => p.status === 'APPROVED');
        const approvedCount = approvedParticipants.length;
        const spotsLeft = Math.max(0, lobby.targetPlayers - approvedCount);

        const { inviteCode: _omitInvite, ground, creator, participants: _origP, ...rest } = lobby;

        return {
          ...rest,
          creator: attachReliabilitySummary(creator, false),
          ground: sanitizePublicGround(ground),
          participants: enrichedParticipants,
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
        total,
        page,
        limit,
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
            select: {
              id: true,
              full_name: true,
              avatar_url: true,
              phone_number: true,
              reliability_score: true,
              games_attended: true,
              games_missed: true,
            },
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
          communitySpot: {
            select: {
              id: true,
              name: true,
              is_verified: true,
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
              user: {
                select: {
                  id: true,
                  full_name: true,
                  avatar_url: true,
                  phone_number: true,
                  reliability_score: true,
                  games_attended: true,
                  games_missed: true,
                },
              },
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
          user: attachReliabilitySummary(p.user, canSeeSensitive),
        }));

        const approvedParticipants = sanitizedParticipants.filter((p) => p.status === 'APPROVED');
        const approvedCount = approvedParticipants.length;
        const spotsLeft = Math.max(0, lobby.targetPlayers - approvedCount);
        const { inviteCode, creator, ground, ...rest } = lobby;

        return {
          ...rest,
          ...(canSeeSensitive ? { inviteCode } : {}),
          creator: attachReliabilitySummary(creator, canSeeSensitive),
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
      const { id } = req.params;

      const lobby = await prisma.pickupLobby.findUnique({
        where: { id },
        include: {
          creator: {
            select: {
              id: true,
              full_name: true,
              avatar_url: true,
              phone_number: true,
              reliability_score: true,
              games_attended: true,
              games_missed: true,
            },
          },
          ground: true,
          communitySpot: {
            select: {
              id: true,
              name: true,
              is_verified: true,
            },
          },
          booking: true,
          participants: {
            include: {
              user: {
                select: {
                  id: true,
                  full_name: true,
                  avatar_url: true,
                  phone_number: true,
                  reliability_score: true,
                  games_attended: true,
                  games_missed: true,
                },
              },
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
        user: attachReliabilitySummary(p.user, isAuthorized),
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
          creator: attachReliabilitySummary(creator, isAuthorized),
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

      const lobbyMeta = await prisma.pickupLobby.findUnique({
        where: { inviteCode },
        select: { id: true },
      });

      if (!lobbyMeta) {
        return res.status(400).json({ success: false, message: 'Приглашение не найдено или ссылка недействительна' });
      }

      const result = await prisma.$transaction(async (tx) => {
        await acquireAdvisoryLock(tx, `lobby:${lobbyMeta.id}`);

        const lobby = await tx.pickupLobby.findUnique({
          where: { id: lobbyMeta.id },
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
        if (existing && existing.status === 'APPROVED') {
          return {
            responsePayload: {
              status: 'APPROVED',
              message: 'Вы уже в основном составе сбора!',
              lobby,
            },
            notifyFullUsers: null as string[] | null,
            notifyCreator: false,
            lobbyTitle: lobby.title,
            lobbyId: lobby.id,
            targetPlayers: lobby.targetPlayers,
            creatorId: lobby.creatorId,
          };
        }

        const restrictions = await ReliabilityService.getUserRestrictions(req.user!.id, lobby.groundId, tx);
        if (restrictions.lobbyRestriction.active) {
          throw new LobbyValidationError(
            restrictions.lobbyRestriction.reason || 'Временное ограничение на участие в играх',
            403,
            {
              error: restrictions.lobbyRestriction.error || 'LOBBY_COOLDOWN',
              scope: restrictions.lobbyRestriction.scope || 'LOBBY',
              reason: restrictions.lobbyRestriction.reason,
              blocked_until: restrictions.lobbyRestriction.blockedUntil?.toISOString(),
            }
          );
        }

        if ((lobby.min_reliability || 0) > 0) {
          const callerUser = await tx.user.findUnique({
            where: { id: req.user!.id },
            select: { reliability_score: true },
          });
          const currentScore =
            typeof callerUser?.reliability_score === 'number'
              ? callerUser.reliability_score
              : RELIABILITY_CONFIG.DEFAULT_SCORE;
          if (currentScore < lobby.min_reliability) {
            const reqRating = scoreToStars(lobby.min_reliability);
            const curRating = scoreToStars(currentScore);
            throw new LobbyValidationError(
              `Для участия требуется рейтинг надёжности не ниже ${lobby.min_reliability}% (${reqRating} ★)`,
              403,
              {
                error: 'LOW_RELIABILITY_SCORE',
                required_score: lobby.min_reliability,
                required_rating: reqRating,
                current_score: currentScore,
                current_rating: curRating,
              }
            );
          }
        }

        const approvedCount = lobby.participants.filter((p) => p.status === 'APPROVED').length;

        if (approvedCount < lobby.targetPlayers) {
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
          }

          const allApprovedUserIds = isNowFull
            ? Array.from(
                new Set([
                  ...lobby.participants.filter((p) => p.status === 'APPROVED').map((p) => p.userId),
                  req.user!.id,
                ])
              )
            : null;

          return {
            responsePayload: {
              status: 'APPROVED',
              message: 'Вы успешно присоединились к игре!',
              participant,
              isFull: isNowFull,
              lobbyId: lobby.id,
            },
            notifyFullUsers: allApprovedUserIds,
            notifyCreator: lobby.creatorId !== req.user!.id,
            lobbyTitle: lobby.title,
            lobbyId: lobby.id,
            targetPlayers: lobby.targetPlayers,
            creatorId: lobby.creatorId,
          };
        } else {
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
            responsePayload: {
              status: 'WAITLIST',
              message: 'Все места заняты. Вы добавлены в лист ожидания.',
              participant,
              lobbyId: lobby.id,
            },
            notifyFullUsers: null,
            notifyCreator: false,
            lobbyTitle: lobby.title,
            lobbyId: lobby.id,
            targetPlayers: lobby.targetPlayers,
            creatorId: lobby.creatorId,
          };
        }
      });

      if (result.notifyFullUsers && result.notifyFullUsers.length > 0) {
        await InAppNotificationService.broadcastNotification({
          userIds: result.notifyFullUsers,
          type: 'LOBBY_FULL',
          title: 'Состав полностью укомплектован! 🏆',
          message: `Все ${result.targetPlayers} игроков набраны на игру «${result.lobbyTitle}». Ждем вас на поле!`,
          lobbyId: result.lobbyId,
        }).catch(() => {});
      }

      if (result.notifyCreator) {
        await InAppNotificationService.createNotification({
          userId: result.creatorId,
          type: 'INVITE_JOINED' as any,
          title: 'Новый игрок по инвайту! 🤝',
          message: `${req.user!.full_name} присоединился к вашему сбору «${result.lobbyTitle}» по инвайт-ссылке.`,
          lobbyId: result.lobbyId,
        }).catch(() => {});
      }

      return res.json({
        success: true,
        data: result.responsePayload,
      });
    } catch (err: any) {
      console.error('[LobbiesController.joinByInviteCode]', err);
      const status = typeof err?.statusCode === 'number' ? err.statusCode : 400;
      return res.status(status).json({
        success: false,
        ...(err?.payload || {}),
        message: err.message || 'Ошибка вступления по ссылке',
      });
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

      const txResult = await prisma.$transaction(async (tx) => {
        await acquireAdvisoryLock(tx, `lobby:${id}`);

        const lobby = await tx.pickupLobby.findUnique({
          where: { id },
          include: { participants: true },
        });

        if (!lobby) {
          throw new LobbyValidationError('Сбор не найден', 404);
        }

        if ((lobby.status !== 'OPEN' && lobby.status !== 'FULL') || new Date(lobby.endTime) <= new Date()) {
          throw new LobbyValidationError('Этот сбор уже завершен. Присоединиться или выйти из него больше нельзя.', 400);
        }

        if (lobby.creatorId === req.user!.id) {
          throw new LobbyValidationError('Вы являетесь организатором этого сбора', 400);
        }

        const existing = lobby.participants.find((p) => p.userId === req.user!.id);
        if (existing) {
          if (existing.status === 'APPROVED') {
            throw new LobbyValidationError('Вы уже в основном составе этого сбора', 400);
          }
          if (existing.status === 'PENDING') {
            throw new LobbyValidationError('Ваша заявка уже отправлена и ожидает одобрения', 400);
          }
        }

        const restrictions = await ReliabilityService.getUserRestrictions(req.user!.id, lobby.groundId, tx);
        if (restrictions.lobbyRestriction.active) {
          throw new LobbyValidationError(
            restrictions.lobbyRestriction.reason || 'Временное ограничение на участие в играх',
            403,
            {
              error: restrictions.lobbyRestriction.error || 'LOBBY_COOLDOWN',
              scope: restrictions.lobbyRestriction.scope || 'LOBBY',
              reason: restrictions.lobbyRestriction.reason,
              blocked_until: restrictions.lobbyRestriction.blockedUntil?.toISOString(),
            }
          );
        }

        if ((lobby.min_reliability || 0) > 0) {
          const callerUser = await tx.user.findUnique({
            where: { id: req.user!.id },
            select: { reliability_score: true },
          });
          const currentScore =
            typeof callerUser?.reliability_score === 'number'
              ? callerUser.reliability_score
              : RELIABILITY_CONFIG.DEFAULT_SCORE;
          if (currentScore < lobby.min_reliability) {
            const reqRating = scoreToStars(lobby.min_reliability);
            const curRating = scoreToStars(currentScore);
            throw new LobbyValidationError(
              `Для участия требуется рейтинг надёжности не ниже ${lobby.min_reliability}% (${reqRating} ★)`,
              403,
              {
                error: 'LOW_RELIABILITY_SCORE',
                required_score: lobby.min_reliability,
                required_rating: reqRating,
                current_score: currentScore,
                current_rating: curRating,
              }
            );
          }
        }

        const participant = await tx.lobbyParticipant.upsert({
          where: {
            lobbyId_userId: {
              lobbyId: lobby.id,
              userId: req.user!.id,
            },
          },
          update: {
            status: 'PENDING',
            joinedVia: 'MAP',
          },
          create: {
            lobbyId: lobby.id,
            userId: req.user!.id,
            status: 'PENDING',
            joinedVia: 'MAP',
          },
        });

        return { participant, creatorId: lobby.creatorId, lobbyTitle: lobby.title, lobbyId: lobby.id };
      });

      // Send in-app notification to creator after transaction commits
      await InAppNotificationService.createNotification({
        userId: txResult.creatorId,
        type: 'JOIN_REQUEST',
        title: 'Новая заявка на вступление ⚽',
        message: `${req.user.full_name} хочет присоединиться к вашей игре «${txResult.lobbyTitle}».`,
        lobbyId: txResult.lobbyId,
      });

      return res.status(201).json({
        success: true,
        message: 'Заявка отправлена капитану сбора',
        data: txResult.participant,
      });
    } catch (err: any) {
      console.error('[LobbiesController.requestJoin]', err);
      const status = typeof err?.statusCode === 'number' ? err.statusCode : 500;
      return res.status(status).json({
        success: false,
        ...(err?.payload || {}),
        message: err.message,
      });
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

      const txResult = await prisma.$transaction(async (tx) => {
        await acquireAdvisoryLock(tx, `lobby:${id}`);

        const lobby = await tx.pickupLobby.findUnique({
          where: { id },
          include: { participants: true },
        });

        if (!lobby) {
          throw new LobbyValidationError('Сбор не найден', 404);
        }

        if (lobby.creatorId !== req.user!.id) {
          throw new LobbyValidationError('Только организатор может утверждать участников', 403);
        }

        const target = lobby.participants.find((p) => p.userId === userId || p.id === userId);
        if (!target) {
          throw new LobbyValidationError('Заявка участника не найдена', 404);
        }

        if (status === 'APPROVED') {
          const approvedCount = lobby.participants.filter((p) => p.status === 'APPROVED').length;

          if (target.status !== 'APPROVED' && approvedCount >= lobby.targetPlayers) {
            throw new LobbyValidationError('Все места в сборе уже заняты', 400);
          }

          const updatedParticipant = await tx.lobbyParticipant.update({
            where: { id: target.id },
            data: { status: 'APPROVED' },
            include: { user: { select: { id: true, full_name: true, avatar_url: true } } },
          });

          const newApprovedCount = target.status === 'APPROVED' ? approvedCount : approvedCount + 1;
          const isNowFull = newApprovedCount >= lobby.targetPlayers;

          if (isNowFull) {
            await tx.pickupLobby.update({
              where: { id: lobby.id },
              data: { status: 'FULL' },
            });
          }

          const allApprovedIds = isNowFull
            ? Array.from(
                new Set([
                  ...lobby.participants.filter((p) => p.status === 'APPROVED').map((p) => p.userId),
                  userId,
                ])
              )
            : null;

          return {
            participant: updatedParticipant,
            isFull: isNowFull,
            allApprovedIds,
            targetPlayers: lobby.targetPlayers,
            lobbyTitle: lobby.title,
            lobbyId: lobby.id,
          };
        } else {
          const updatedParticipant = await tx.lobbyParticipant.update({
            where: { id: target.id },
            data: { status: 'REJECTED' },
          });

          return {
            participant: updatedParticipant,
            isFull: false,
            allApprovedIds: null,
            targetPlayers: lobby.targetPlayers,
            lobbyTitle: lobby.title,
            lobbyId: lobby.id,
          };
        }
      });

      if (status === 'APPROVED') {
        if (txResult.allApprovedIds && txResult.allApprovedIds.length > 0) {
          await InAppNotificationService.broadcastNotification({
            userIds: txResult.allApprovedIds,
            type: 'LOBBY_FULL',
            title: 'Состав полностью укомплектован! 🏆',
            message: `Все ${txResult.targetPlayers} игроков набраны на игру «${txResult.lobbyTitle}». Ждем вас на поле!`,
            lobbyId: txResult.lobbyId,
          }).catch(() => {});
        }

        await InAppNotificationService.createNotification({
          userId,
          type: 'REQUEST_APPROVED',
          title: 'Ваша заявка одобрена! ✅',
          message: `Капитан одобрил вашу заявку на игру «${txResult.lobbyTitle}»! Вы в основном составе.`,
          lobbyId: txResult.lobbyId,
        }).catch(() => {});
      } else {
        await InAppNotificationService.createNotification({
          userId,
          type: 'REQUEST_REJECTED',
          title: 'Заявка отклонена',
          message: `К сожалению, капитан отклонил заявку на игру «${txResult.lobbyTitle}».`,
          lobbyId: txResult.lobbyId,
        }).catch(() => {});
      }

      return res.json({
        success: true,
        message: status === 'APPROVED' ? 'Участник успешно добавлен в команду' : 'Заявка отклонена',
        data: { participant: txResult.participant, isFull: txResult.isFull },
      });
    } catch (err: any) {
      console.error('[LobbiesController.respondParticipant]', err);
      const status = typeof err?.statusCode === 'number' ? err.statusCode : 400;
      return res.status(status).json({ success: false, message: err.message || 'Ошибка обработки заявки' });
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
          const nowMs = Date.now();
          const minsUntilStart = (new Date(lobby.startTime).getTime() - nowMs) / 60000;
          const minsSinceCreated = (nowMs - new Date(lobby.createdAt).getTime()) / 60000;
          if (
            !isAdmin &&
            lobby.creatorId === req.user!.id &&
            minsUntilStart < RELIABILITY_CONFIG.LATE_CANCEL_THRESHOLD_MINUTES &&
            minsUntilStart > -60 &&
            minsSinceCreated > RELIABILITY_CONFIG.LATE_CANCEL_GRACE_AFTER_CREATE_MINUTES
          ) {
            await ReliabilityService.applyReliabilityDelta(tx, {
              userId: lobby.creatorId,
              sourceType: 'LOBBY_LATE_CANCEL',
              sourceId: lobby.id,
              delta: RELIABILITY_CONFIG.LATE_CANCEL_DELTA,
              reason: 'Поздняя отмена сбора организатором (< 2 ч до начала)',
              incrementField: 'late_cancels',
              meta: { lobbyId: lobby.id, role: 'CREATOR' },
            });
          }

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
   * Verify game outcome and attendance by creator (one-time within [startTime - 30m, endTime + 24h])
   */
  public static async verifyGame(req: AuthenticatedRequest, res: Response) {
    try {
      if (!req.user) {
        return res.status(401).json({ success: false, message: 'Не авторизован' });
      }

      const { id } = req.params;
      const { isGameVerified, attendance, reviews } = req.body;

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

      if (lobby.status === 'CANCELLED') {
        return res.status(400).json({ success: false, message: 'Нельзя отметить явку по отменённому сбору' });
      }

      if (lobby.attendance_marked_at !== null) {
        return res.status(409).json({
          success: false,
          message: 'Отметка явки по этому сбору уже отправлена',
        });
      }

      const now = new Date();
      const verifyWindowStart = new Date(lobby.startTime.getTime() - 30 * 60 * 1000);
      if (now.getTime() < verifyWindowStart.getTime()) {
        return res.status(400).json({
          success: false,
          message: 'Подтверждение игры доступно не ранее чем за 30 минут до начала',
        });
      }

      const verifyWindowEnd = new Date(
        lobby.endTime.getTime() + RELIABILITY_CONFIG.ATTENDANCE_WINDOW_HOURS * 60 * 60 * 1000
      );
      if (now.getTime() > verifyWindowEnd.getTime()) {
        return res.status(400).json({
          success: false,
          message: `Окно отметки явки (${RELIABILITY_CONFIG.ATTENDANCE_WINDOW_HOURS} ч после окончания игры) истекло`,
        });
      }

      const reviewsInputMap = new Map<string, { status: 'ATTENDED' | 'ABSENT'; comment?: string }>();
      if (Array.isArray(reviews)) {
        for (const item of reviews) {
          if (!item || typeof item.userId !== 'string') continue;
          const st = String(item.status || '').toUpperCase();
          if (st === 'ATTENDED' || st === 'ABSENT') {
            reviewsInputMap.set(item.userId, {
              status: st,
              comment: typeof item.comment === 'string' ? item.comment.trim().slice(0, 300) : undefined,
            });
          }
        }
      }
      if (attendance && typeof attendance === 'object') {
        for (const [uid, val] of Object.entries(attendance)) {
          if (reviewsInputMap.has(uid)) continue;
          if (typeof val === 'boolean') {
            reviewsInputMap.set(uid, { status: val ? 'ATTENDED' : 'ABSENT' });
          } else if (typeof val === 'string') {
            const up = val.toUpperCase();
            if (up === 'ATTENDED' || up === 'ABSENT') {
              reviewsInputMap.set(uid, { status: up });
            }
          }
        }
      }

      const txSummary = await prisma.$transaction(async (tx) => {
        await acquireAdvisoryLock(tx, `lobby:${id}`);

        const freshLobby = await tx.pickupLobby.findUnique({
          where: { id },
          include: { participants: true },
        });
        if (!freshLobby) {
          throw new LobbyValidationError('Сбор не найден', 404);
        }
        if (freshLobby.attendance_marked_at !== null) {
          throw new LobbyValidationError('Отметка явки по этому сбору уже отправлена', 409);
        }

        await tx.pickupLobby.update({
          where: { id },
          data: {
            status: 'COMPLETED',
            isGameVerified: Boolean(isGameVerified),
            attendance_marked_at: now,
          },
        });

        const otherApproved = freshLobby.participants.filter(
          (p) => p.status === 'APPROVED' && p.userId !== freshLobby.creatorId
        );

        let attendedOthersCount = 0;
        let absentOthersCount = 0;

        if (otherApproved.length > 0) {
          for (const participant of otherApproved) {
            const entry = reviewsInputMap.get(participant.userId);
            if (!entry) continue;

            const didAttend = entry.status === 'ATTENDED';
            await tx.lobbyParticipant.update({
              where: { id: participant.id },
              data: { attended: didAttend },
            });

            const review = await tx.attendanceReview.upsert({
              where: {
                lobby_id_target_user_id: {
                  lobby_id: id,
                  target_user_id: participant.userId,
                },
              },
              update: {
                status: entry.status,
                comment: entry.comment || null,
              },
              create: {
                lobby_id: id,
                reviewer_id: freshLobby.creatorId,
                target_user_id: participant.userId,
                status: entry.status,
                comment: entry.comment || null,
              },
            });

            if (didAttend) {
              attendedOthersCount++;
              await ReliabilityService.applyReliabilityDelta(tx, {
                userId: participant.userId,
                sourceType: 'LOBBY_ATTENDED',
                sourceId: freshLobby.id,
                delta: RELIABILITY_CONFIG.LOBBY_ATTENDED_DELTA,
                reason: `Подтверждённая явка в сборе «${freshLobby.title}»`,
                incrementField: 'games_attended',
                meta: { lobbyId: freshLobby.id, reviewId: review.id },
              });
            } else {
              absentOthersCount++;
              await ReliabilityService.applyReliabilityDelta(tx, {
                userId: participant.userId,
                sourceType: 'LOBBY_NO_SHOW',
                sourceId: review.id,
                delta: RELIABILITY_CONFIG.NO_SHOW_DELTA,
                reason: `Неявка на игру в сборе «${freshLobby.title}»`,
                incrementField: 'games_missed',
                setLobbyCooldownDays: RELIABILITY_CONFIG.LOBBY_NO_SHOW_COOLDOWN_DAYS,
                triggerLowScoreCooldown: true,
                meta: { lobbyId: freshLobby.id, reviewId: review.id },
              });
            }
          }

          if (attendedOthersCount > 0) {
            let alreadyRewardedByGroundUnlock = false;
            if (freshLobby.bookingId) {
              const bookingBonus = await tx.reliabilityLog.findFirst({
                where: {
                  user_id: freshLobby.creatorId,
                  source_type: 'GROUND_BOOKING_ATTENDED',
                  source_id: freshLobby.bookingId,
                },
                select: { id: true },
              });
              alreadyRewardedByGroundUnlock = Boolean(bookingBonus);
            }

            if (!alreadyRewardedByGroundUnlock) {
              await ReliabilityService.applyReliabilityDelta(tx, {
                userId: freshLobby.creatorId,
                sourceType: 'LOBBY_ATTENDED',
                sourceId: freshLobby.id,
                delta: RELIABILITY_CONFIG.LOBBY_ATTENDED_DELTA,
                reason: `Проведение сбора «${freshLobby.title}»`,
                incrementField: 'games_attended',
                meta: { lobbyId: freshLobby.id, role: 'CREATOR' },
              });
            }
          }
        }

        return { attendedOthersCount, absentOthersCount };
      });

      return res.json({
        success: true,
        message: 'Итоги игры успешно сохранены. Статус переведен в завершенный.',
        data: txSummary,
      });
    } catch (err: any) {
      console.error('[LobbiesController.verifyGame]', err);
      const status = typeof err?.statusCode === 'number' ? err.statusCode : 500;
      return res.status(status).json({ success: false, message: err.message });
    }
  }

  /**
   * POST /api/lobbies/:id/report-organizer-noshow
   * Approved participants report organizer no-show within [startTime + 15m, endTime + 24h]
   */
  public static async reportOrganizerNoShow(req: AuthenticatedRequest, res: Response) {
    try {
      if (!req.user) {
        return res.status(401).json({ success: false, message: 'Не авторизован' });
      }

      const { id } = req.params;
      const rawReason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 300) : '';

      const txResult = await prisma.$transaction(async (tx) => {
        await acquireAdvisoryLock(tx, `lobby:${id}`);

        const lobby = await tx.pickupLobby.findUnique({
          where: { id },
          include: { participants: true },
        });
        if (!lobby) {
          throw new LobbyValidationError('Сбор не найден', 404);
        }

        if (lobby.creatorId === req.user!.id) {
          throw new LobbyValidationError('Организатор не может пожаловаться сам на себя', 400);
        }

        const participant = lobby.participants.find(
          (p) => p.userId === req.user!.id && p.status === 'APPROVED'
        );
        if (!participant) {
          throw new LobbyValidationError('Только одобренные участники могут сообщить о неявке организатора', 403);
        }

        if (lobby.status === 'CANCELLED') {
          throw new LobbyValidationError('Сбор уже отменён', 400);
        }
        if (lobby.attendance_marked_at && lobby.isGameVerified) {
          throw new LobbyValidationError('Игра уже подтверждена', 400);
        }

        const nowMs = Date.now();
        const minReportMs =
          new Date(lobby.startTime).getTime() +
          RELIABILITY_CONFIG.ORGANIZER_NOSHOW_MIN_AFTER_START_MINUTES * 60 * 1000;
        const maxReportMs =
          new Date(lobby.endTime).getTime() +
          RELIABILITY_CONFIG.ATTENDANCE_WINDOW_HOURS * 60 * 60 * 1000;

        if (nowMs < minReportMs) {
          throw new LobbyValidationError(
            `Сообщить о неявке организатора можно через ${RELIABILITY_CONFIG.ORGANIZER_NOSHOW_MIN_AFTER_START_MINUTES} мин после начала игры`,
            400
          );
        }
        if (nowMs > maxReportMs) {
          throw new LobbyValidationError('Окно жалоб по этому сбору уже закрыто', 400);
        }

        await tx.lobbyOrganizerReport.upsert({
          where: {
            lobby_id_reporter_id: {
              lobby_id: id,
              reporter_id: req.user!.id,
            },
          },
          update: { reason: rawReason || null },
          create: {
            lobby_id: id,
            reporter_id: req.user!.id,
            reason: rawReason || null,
          },
        });

        const reportCount = await tx.lobbyOrganizerReport.count({
          where: { lobby_id: id },
        });
        const otherApprovedCount = lobby.participants.filter(
          (p) => p.status === 'APPROVED' && p.userId !== lobby.creatorId
        ).length;

        const thresholdReached =
          reportCount >= 2 ||
          (otherApprovedCount >= 2 &&
            otherApprovedCount <= 3 &&
            reportCount >= Math.ceil(otherApprovedCount * 0.5));

        let organizerPenalized = false;
        if (thresholdReached) {
          const resDelta = await ReliabilityService.applyReliabilityDelta(tx, {
            userId: lobby.creatorId,
            sourceType: 'ORGANIZER_NO_SHOW',
            sourceId: lobby.id,
            delta: RELIABILITY_CONFIG.ORGANIZER_NO_SHOW_DELTA,
            reason: `Подтверждённая участниками неявка организатора в сборе «${lobby.title}»`,
            incrementField: 'games_missed',
            setLobbyCooldownDays: RELIABILITY_CONFIG.LOBBY_NO_SHOW_COOLDOWN_DAYS,
            triggerLowScoreCooldown: true,
            meta: { lobbyId: lobby.id, reportCount, otherApprovedCount },
          });
          organizerPenalized = resDelta.applied || Boolean(resDelta.alreadyLogged);
        }

        return { reportCount, thresholdReached, organizerPenalized };
      });

      return res.json({
        success: true,
        message: 'Сообщение о неявке организатора принято',
        data: txResult,
      });
    } catch (err: any) {
      console.error('[LobbiesController.reportOrganizerNoShow]', err);
      const status = typeof err?.statusCode === 'number' ? err.statusCode : 500;
      return res.status(status).json({ success: false, message: err.message });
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

        if (participant.status === 'APPROVED') {
          const nowMs = Date.now();
          const minsUntilStart = (new Date(lobby.startTime).getTime() - nowMs) / 60000;
          const minsSinceJoined =
            (nowMs - new Date(participant.updatedAt || participant.createdAt).getTime()) / 60000;
          if (
            minsUntilStart < RELIABILITY_CONFIG.LATE_CANCEL_THRESHOLD_MINUTES &&
            minsUntilStart > -60 &&
            minsSinceJoined > RELIABILITY_CONFIG.LATE_CANCEL_GRACE_AFTER_CREATE_MINUTES
          ) {
            await ReliabilityService.applyReliabilityDelta(tx, {
              userId: req.user!.id,
              sourceType: 'LOBBY_LATE_CANCEL',
              sourceId: lobby.id,
              delta: RELIABILITY_CONFIG.LATE_CANCEL_DELTA,
              reason: `Поздний выход из сбора «${lobby.title}» (< 2 ч до начала)`,
              incrementField: 'late_cancels',
              meta: { lobbyId: lobby.id, role: 'PARTICIPANT' },
            });
          }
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
