import { Response } from 'express';
import { prisma } from '../config/prisma';
import { AuthenticatedRequest, isAdmin } from '../middlewares/authMiddleware';
import { COMMUNITY_SPOTS_CONFIG } from '../config/communitySpotsConfig';
import { assertNoProfanity, ProfanityError } from '../utils/profanityFilter';
import { sanitizeAndValidateInput } from '../utils/sanitize';
import { calculateDistanceMeters } from '../utils/geoUtils';
import { acquireAdvisoryLock, acquireAdvisoryLocks } from '../utils/dbLock';
import { ReliabilityService } from '../services/reliabilityService';

class SpotHttpError extends Error {
  public readonly statusCode: number;
  public readonly errorCode?: string;
  public readonly extra?: Record<string, any>;

  constructor(
    message: string,
    statusCode = 400,
    errorCode?: string,
    extra?: Record<string, any>
  ) {
    super(message);
    this.statusCode = statusCode;
    this.errorCode = errorCode;
    this.extra = extra;
  }
}

function normalizeSportsInput(rawSports: unknown): string[] | null {
  if (!Array.isArray(rawSports)) return null;
  const cleaned = rawSports
    .map((s) => (typeof s === 'string' ? s.trim().toLowerCase() : ''))
    .filter((s) => s.length > 0 && s.length <= 40);
  const unique = Array.from(new Set(cleaned));
  return unique.length > 0 ? unique.slice(0, 10) : null;
}

function parseCoordinates(latRaw: unknown, lngRaw: unknown): { lat: number; lng: number } | null {
  if (latRaw === undefined || latRaw === null || lngRaw === undefined || lngRaw === null) {
    return null;
  }
  const lat = Number(latRaw);
  const lng = Number(lngRaw);
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < -90 ||
    lat > 90 ||
    lng < -180 ||
    lng > 180
  ) {
    return null;
  }
  return { lat, lng };
}

function formatSpotDto(
  spot: any,
  callerId: string | undefined,
  callerIsAdmin: boolean
) {
  const isOwner = Boolean(callerId && spot.creator_id === callerId);
  const canEdit = Boolean((isOwner && !spot.is_verified && spot.status === 'ACTIVE') || callerIsAdmin);
  const canDelete = Boolean((isOwner && !spot.is_verified && spot.status === 'ACTIVE') || callerIsAdmin);
  const hasReported = Boolean(
    callerId && Array.isArray(spot.reports) && spot.reports.some((r: any) => r.reporter_id === callerId)
  );
  const activeLobbiesCount =
    typeof spot._count?.lobbies === 'number'
      ? spot._count.lobbies
      : Array.isArray(spot.lobbies)
      ? spot.lobbies.length
      : 0;

  return {
    id: spot.id,
    name: spot.name,
    description: spot.description ?? null,
    address: spot.address ?? null,
    lat: spot.lat,
    lng: spot.lng,
    sports: Array.isArray(spot.sports) ? spot.sports : [],
    city_id: spot.city_id ?? null,
    status: spot.status,
    is_verified: Boolean(spot.is_verified),
    games_count: spot.games_count ?? 0,
    active_lobbies_count: activeLobbiesCount,
    creator: spot.creator
      ? {
          id: spot.creator.id,
          name: spot.creator.full_name,
          full_name: spot.creator.full_name,
          avatar_url: spot.creator.avatar_url || null,
        }
      : null,
    is_owner: isOwner,
    can_edit: canEdit,
    can_delete: canDelete,
    has_reported: hasReported,
    created_at: spot.created_at,
  };
}

export class CommunitySpotsController {
  /**
   * GET /api/v1/community-spots
   */
  public static async getSpots(req: AuthenticatedRequest, res: Response) {
    try {
      const { city_id, sport } = req.query;
      const whereClause: any = { status: 'ACTIVE' };

      if (city_id && typeof city_id === 'string' && city_id.trim()) {
        whereClause.city_id = city_id.trim();
      }
      if (sport && typeof sport === 'string' && sport.trim() && sport.trim().toUpperCase() !== 'ALL') {
        const s = sport.trim();
        whereClause.sports = {
          hasSome: Array.from(new Set([s.toLowerCase(), s.toUpperCase(), s])),
        };
      }

      const now = new Date();
      const callerId = req.user?.id;
      const callerIsAdmin = isAdmin(req.user);

      const spots = await prisma.communitySpot.findMany({
        where: whereClause,
        include: {
          creator: {
            select: { id: true, full_name: true, avatar_url: true },
          },
          reports: callerId
            ? { where: { reporter_id: callerId }, select: { reporter_id: true } }
            : false,
          _count: {
            select: {
              lobbies: {
                where: {
                  status: { in: ['OPEN', 'FULL'] },
                  endTime: { gt: now },
                },
              },
            },
          },
        },
        orderBy: [{ games_count: 'desc' }, { created_at: 'desc' }],
      });

      const data = spots.map((s) => formatSpotDto(s, callerId, callerIsAdmin));
      return res.json({ success: true, data });
    } catch (err: any) {
      console.error('[CommunitySpotsController.getSpots]', err);
      return res.status(500).json({ success: false, message: err.message });
    }
  }

  /**
   * GET /api/v1/community-spots/nearby?lat=...&lng=...&radius=60
   */
  public static async getNearbySpots(req: AuthenticatedRequest, res: Response) {
    try {
      const coords = parseCoordinates(req.query.lat, req.query.lng);
      if (!coords) {
        return res.status(400).json({
          success: false,
          message: 'Некорректные координаты lat и lng',
        });
      }

      const requestedRadius = Number(req.query.radius);
      const radiusMeters = Number.isFinite(requestedRadius) && requestedRadius > 0
        ? Math.min(COMMUNITY_SPOTS_CONFIG.MAX_NEARBY_RADIUS_METERS, requestedRadius)
        : COMMUNITY_SPOTS_CONFIG.SNAP_RADIUS_METERS;

      // Bounding box pre-filter (~1 deg lat ~= 111 km)
      const latDelta = (radiusMeters / 111000) * 1.5;
      const cosLat = Math.max(0.2, Math.cos((coords.lat * Math.PI) / 180));
      const lngDelta = latDelta / cosLat;

      const now = new Date();
      const callerId = req.user?.id;
      const callerIsAdmin = isAdmin(req.user);

      const candidates = await prisma.communitySpot.findMany({
        where: {
          status: 'ACTIVE',
          lat: { gte: coords.lat - latDelta, lte: coords.lat + latDelta },
          lng: { gte: coords.lng - lngDelta, lte: coords.lng + lngDelta },
        },
        include: {
          creator: {
            select: { id: true, full_name: true, avatar_url: true },
          },
          reports: callerId
            ? { where: { reporter_id: callerId }, select: { reporter_id: true } }
            : false,
          _count: {
            select: {
              lobbies: {
                where: {
                  status: { in: ['OPEN', 'FULL'] },
                  endTime: { gt: now },
                },
              },
            },
          },
        },
      });

      const nearby = candidates
        .map((spot) => {
          const distanceMeters = calculateDistanceMeters(coords.lat, coords.lng, spot.lat, spot.lng);
          return {
            ...formatSpotDto(spot, callerId, callerIsAdmin),
            distance_meters: Math.round(distanceMeters * 10) / 10,
          };
        })
        .filter((item) => item.distance_meters <= radiusMeters)
        .sort((a, b) => a.distance_meters - b.distance_meters);

      return res.json({ success: true, data: nearby });
    } catch (err: any) {
      console.error('[CommunitySpotsController.getNearbySpots]', err);
      return res.status(500).json({ success: false, message: err.message });
    }
  }

  /**
   * GET /api/v1/community-spots/:id
   */
  public static async getSpotById(req: AuthenticatedRequest, res: Response) {
    try {
      const { id } = req.params;
      const callerId = req.user?.id;
      const callerIsAdmin = isAdmin(req.user);
      const now = new Date();

      const spot = await prisma.communitySpot.findUnique({
        where: { id },
        include: {
          creator: {
            select: { id: true, full_name: true, avatar_url: true },
          },
          cityRef: {
            select: { id: true, slug: true, name: true },
          },
          reports: callerId
            ? { where: { reporter_id: callerId }, select: { reporter_id: true } }
            : false,
          lobbies: {
            where: {
              status: { in: ['OPEN', 'FULL'] },
              endTime: { gt: now },
            },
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
              participants: {
                where: { status: 'APPROVED' },
                select: { id: true, userId: true, status: true },
              },
            },
            orderBy: { startTime: 'asc' },
          },
        },
      });

      if (!spot || (spot.status !== 'ACTIVE' && !callerIsAdmin)) {
        return res.status(404).json({ success: false, message: 'Народная площадка не найдена' });
      }

      const activeLobbies = spot.lobbies.map((l) => {
        const approvedCount = l.participants.length;
        return {
          id: l.id,
          title: l.title,
          sportType: l.sportType,
          customSportName: l.customSportName,
          skillLevel: l.skillLevel,
          startTime: l.startTime,
          endTime: l.endTime,
          targetPlayers: l.targetPlayers,
          min_reliability: l.min_reliability,
          status: l.status,
          approvedCount,
          spotsLeft: Math.max(0, l.targetPlayers - approvedCount),
          creator: l.creator
            ? {
                id: l.creator.id,
                full_name: l.creator.full_name,
                avatar_url: l.creator.avatar_url || null,
                reliability_score: l.creator.reliability_score,
              }
            : null,
        };
      });

      return res.json({
        success: true,
        data: {
          ...formatSpotDto(spot, callerId, callerIsAdmin),
          city: spot.cityRef || null,
          active_lobbies: activeLobbies,
          active_lobbies_count: activeLobbies.length,
          total_games_count: spot.games_count,
        },
      });
    } catch (err: any) {
      console.error('[CommunitySpotsController.getSpotById]', err);
      return res.status(500).json({ success: false, message: err.message });
    }
  }

  /**
   * POST /api/v1/community-spots
   */
  public static async createSpot(req: AuthenticatedRequest, res: Response) {
    try {
      if (!req.user) {
        return res.status(401).json({ success: false, message: 'Не авторизован' });
      }

      const callerIsAdmin = isAdmin(req.user);

      // 1. Check active user restrictions
      const restrictions = await ReliabilityService.getUserRestrictions(req.user.id);
      if (restrictions.bookingRestriction.active) {
        return res.status(403).json({
          success: false,
          error: 'BOOKING_BLOCKED',
          scope: restrictions.bookingRestriction.scope,
          message: 'Создание точек временно ограничено',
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

      const { name, description, address, lat, lng, sports, city_id } = req.body;

      // 2. Validate coordinates & sports
      const coords = parseCoordinates(lat, lng);
      if (!coords) {
        return res.status(400).json({
          success: false,
          message: 'Укажите корректные координаты точки на карте',
        });
      }

      const normalizedSports = normalizeSportsInput(sports);
      if (!normalizedSports) {
        return res.status(400).json({
          success: false,
          message: 'Выберите хотя бы один вид спорта',
        });
      }

      // 3. Sanitize & validate text lengths
      const nameVal = sanitizeAndValidateInput(name, {
        fieldName: 'Название площадки',
        required: true,
        minLength: COMMUNITY_SPOTS_CONFIG.NAME_MIN_LENGTH,
        maxLength: COMMUNITY_SPOTS_CONFIG.NAME_MAX_LENGTH,
      });
      if (!nameVal.isValid) {
        return res.status(400).json({ success: false, message: nameVal.error });
      }

      const descVal = sanitizeAndValidateInput(description, {
        fieldName: 'Описание',
        required: false,
        maxLength: COMMUNITY_SPOTS_CONFIG.DESCRIPTION_MAX_LENGTH,
      });
      if (!descVal.isValid) {
        return res.status(400).json({ success: false, message: descVal.error });
      }

      const addrVal = sanitizeAndValidateInput(address, {
        fieldName: 'Адрес',
        required: false,
        maxLength: COMMUNITY_SPOTS_CONFIG.ADDRESS_MAX_LENGTH,
      });
      if (!addrVal.isValid) {
        return res.status(400).json({ success: false, message: addrVal.error });
      }

      // 4. Profanity check across RU/KK/EN
      assertNoProfanity({
        name: nameVal.sanitized,
        description: descVal.sanitized,
        address: addrVal.sanitized,
      });

      const createdSpot = await prisma.$transaction(async (tx) => {
        await acquireAdvisoryLock(tx, `community_spot_creator:${req.user!.id}`);

        if (!callerIsAdmin) {
          const nowMs = Date.now();
          const hourAgo = new Date(nowMs - 60 * 60 * 1000);
          const dayAgo = new Date(nowMs - 24 * 60 * 60 * 1000);

          // Self-deleted spots (DELETED_BY_AUTHOR) do NOT count; HIDDEN_BY_REPORTS / DELETED_BY_ADMIN DO count!
          const recentSpots = await tx.communitySpot.findMany({
            where: {
              creator_id: req.user!.id,
              created_at: { gte: dayAgo },
              status: { not: 'DELETED_BY_AUTHOR' },
            },
            orderBy: { created_at: 'asc' },
            select: { id: true, created_at: true },
          });

          const hourSpots = recentSpots.filter((s) => s.created_at >= hourAgo);
          if (hourSpots.length >= COMMUNITY_SPOTS_CONFIG.MAX_SPOTS_PER_HOUR) {
            const retryAfter = Math.max(
              1,
              Math.ceil((hourSpots[0].created_at.getTime() + 60 * 60 * 1000 - nowMs) / 1000)
            );
            throw new SpotHttpError(
              'Можно добавлять не более 1 народной точки в час. Удалите старую точку без игр или подождите.',
              429,
              'SPOT_RATE_LIMIT_HOUR',
              { retry_after_seconds: retryAfter }
            );
          }

          if (recentSpots.length >= COMMUNITY_SPOTS_CONFIG.MAX_SPOTS_PER_DAY) {
            const retryAfter = Math.max(
              1,
              Math.ceil((recentSpots[0].created_at.getTime() + 24 * 60 * 60 * 1000 - nowMs) / 1000)
            );
            throw new SpotHttpError(
              'Достигнут суточный лимит: не более 3 народных точек за 24 часа.',
              429,
              'SPOT_RATE_LIMIT_DAY',
              { retry_after_seconds: retryAfter }
            );
          }
        }

        // Resolve city_id: use validated client value OR auto-detect nearest active city within 60km
        let resolvedCityId: string | null = null;
        if (typeof city_id === 'string' && city_id.trim()) {
          const explicitCity = await tx.city.findUnique({
            where: { id: city_id.trim() },
            select: { id: true },
          });
          if (!explicitCity) {
            throw new SpotHttpError('Указанный город не найден', 400);
          }
          resolvedCityId = explicitCity.id;
        } else {
          const cities = await tx.city.findMany({
            where: { is_active: true },
            select: { id: true, center_lat: true, center_lng: true },
          });
          let bestDist = Infinity;
          for (const c of cities) {
            const dist = calculateDistanceMeters(coords.lat, coords.lng, c.center_lat, c.center_lng);
            if (dist < bestDist) {
              bestDist = dist;
              if (dist <= COMMUNITY_SPOTS_CONFIG.CITY_ASSIGN_MAX_DISTANCE_METERS) {
                resolvedCityId = c.id;
              }
            }
          }
        }

        return tx.communitySpot.create({
          data: {
            creator_id: req.user!.id,
            city_id: resolvedCityId,
            name: nameVal.sanitized,
            description: descVal.sanitized || null,
            address: addrVal.sanitized || null,
            lat: coords.lat,
            lng: coords.lng,
            sports: normalizedSports,
            status: 'ACTIVE',
            is_verified: false,
          },
          include: {
            creator: {
              select: { id: true, full_name: true, avatar_url: true },
            },
          },
        });
      });

      return res.status(201).json({
        success: true,
        message: 'Народная площадка добавлена на карту!',
        data: formatSpotDto(createdSpot, req.user.id, callerIsAdmin),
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
      if (err instanceof SpotHttpError) {
        return res.status(err.statusCode).json({
          success: false,
          ...(err.errorCode ? { error: err.errorCode } : {}),
          ...(err.extra || {}),
          message: err.message,
        });
      }
      console.error('[CommunitySpotsController.createSpot]', err);
      return res.status(500).json({ success: false, message: err.message });
    }
  }

  /**
   * PATCH /api/v1/community-spots/:id
   */
  public static async updateSpot(req: AuthenticatedRequest, res: Response) {
    try {
      if (!req.user) {
        return res.status(401).json({ success: false, message: 'Не авторизован' });
      }

      const { id } = req.params;
      const callerIsAdmin = isAdmin(req.user);

      const existing = await prisma.communitySpot.findUnique({ where: { id } });
      if (!existing) {
        return res.status(404).json({ success: false, message: 'Народная площадка не найдена' });
      }

      const isOwnerAllowed =
        existing.creator_id === req.user.id &&
        existing.status === 'ACTIVE' &&
        !existing.is_verified;

      if (!callerIsAdmin && !isOwnerAllowed) {
        return res.status(403).json({
          success: false,
          message: existing.is_verified
            ? 'Подтверждённую администратором площадку нельзя изменить'
            : 'Недостаточно прав для редактирования площадки',
        });
      }

      const { name, description, address, sports, lat, lng, city_id, is_verified } = req.body;
      const updateData: any = {};

      let nameForProfanity: string | undefined;
      let descForProfanity: string | undefined;
      let addrForProfanity: string | undefined;

      if (name !== undefined) {
        const nameVal = sanitizeAndValidateInput(name, {
          fieldName: 'Название площадки',
          required: true,
          minLength: COMMUNITY_SPOTS_CONFIG.NAME_MIN_LENGTH,
          maxLength: COMMUNITY_SPOTS_CONFIG.NAME_MAX_LENGTH,
        });
        if (!nameVal.isValid) {
          return res.status(400).json({ success: false, message: nameVal.error });
        }
        updateData.name = nameVal.sanitized;
        nameForProfanity = nameVal.sanitized;
      }

      if (description !== undefined) {
        const descVal = sanitizeAndValidateInput(description, {
          fieldName: 'Описание',
          required: false,
          maxLength: COMMUNITY_SPOTS_CONFIG.DESCRIPTION_MAX_LENGTH,
        });
        if (!descVal.isValid) {
          return res.status(400).json({ success: false, message: descVal.error });
        }
        updateData.description = descVal.sanitized || null;
        descForProfanity = descVal.sanitized;
      }

      if (address !== undefined) {
        const addrVal = sanitizeAndValidateInput(address, {
          fieldName: 'Адрес',
          required: false,
          maxLength: COMMUNITY_SPOTS_CONFIG.ADDRESS_MAX_LENGTH,
        });
        if (!addrVal.isValid) {
          return res.status(400).json({ success: false, message: addrVal.error });
        }
        updateData.address = addrVal.sanitized || null;
        addrForProfanity = addrVal.sanitized;
      }

      if (sports !== undefined) {
        const normalizedSports = normalizeSportsInput(sports);
        if (!normalizedSports) {
          return res.status(400).json({
            success: false,
            message: 'Выберите хотя бы один вид спорта',
          });
        }
        updateData.sports = normalizedSports;
      }

      if (lat !== undefined || lng !== undefined) {
        const coords = parseCoordinates(
          lat !== undefined ? lat : existing.lat,
          lng !== undefined ? lng : existing.lng
        );
        if (!coords) {
          return res.status(400).json({ success: false, message: 'Некорректные координаты' });
        }
        updateData.lat = coords.lat;
        updateData.lng = coords.lng;
      }

      if (city_id !== undefined) {
        if (city_id === null || city_id === '') {
          updateData.city_id = null;
        } else {
          const city = await prisma.city.findUnique({ where: { id: String(city_id) } });
          if (!city) {
            return res.status(400).json({ success: false, message: 'Указанный город не найден' });
          }
          updateData.city_id = city.id;
        }
      }

      if (callerIsAdmin && typeof is_verified === 'boolean') {
        updateData.is_verified = is_verified;
      }

      assertNoProfanity({
        name: nameForProfanity,
        description: descForProfanity,
        address: addrForProfanity,
      });

      const updated = await prisma.communitySpot.update({
        where: { id },
        data: updateData,
        include: {
          creator: {
            select: { id: true, full_name: true, avatar_url: true },
          },
        },
      });

      return res.json({
        success: true,
        message: 'Площадка обновлена',
        data: formatSpotDto(updated, req.user.id, callerIsAdmin),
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
      console.error('[CommunitySpotsController.updateSpot]', err);
      return res.status(500).json({ success: false, message: err.message });
    }
  }

  /**
   * DELETE /api/v1/community-spots/:id
   */
  public static async deleteSpot(req: AuthenticatedRequest, res: Response) {
    try {
      if (!req.user) {
        return res.status(401).json({ success: false, message: 'Не авторизован' });
      }

      const { id } = req.params;
      const callerIsAdmin = isAdmin(req.user);

      const deleted = await prisma.$transaction(async (tx) => {
        await acquireAdvisoryLock(tx, `community_spot:${id}`);

        const existing = await tx.communitySpot.findUnique({ where: { id } });
        if (!existing) {
          throw new SpotHttpError('Народная площадка не найдена', 404);
        }

        if (callerIsAdmin) {
          return tx.communitySpot.update({
            where: { id },
            data: {
              status: 'DELETED_BY_ADMIN',
              deleted_at: new Date(),
            },
          });
        }

        const isOwnerAllowed =
          existing.creator_id === req.user!.id &&
          existing.status === 'ACTIVE' &&
          !existing.is_verified;

        if (!isOwnerAllowed) {
          throw new SpotHttpError(
            existing.is_verified
              ? 'Нельзя удалить площадку, подтверждённую администратором'
              : 'Недостаточно прав для удаления площадки',
            403
          );
        }

        const otherActiveLobbies = await tx.pickupLobby.count({
          where: {
            community_spot_id: id,
            status: { in: ['OPEN', 'FULL'] },
            endTime: { gt: new Date() },
            creatorId: { not: req.user!.id },
          },
        });

        if (otherActiveLobbies > 0) {
          throw new SpotHttpError(
            'Нельзя удалить точку, пока на ней запланированы активные сборы других игроков',
            409,
            'SPOT_HAS_ACTIVE_LOBBIES'
          );
        }

        return tx.communitySpot.update({
          where: { id },
          data: {
            status: 'DELETED_BY_AUTHOR',
            deleted_at: new Date(),
          },
        });
      });

      return res.json({
        success: true,
        message: 'Площадка удалена',
        data: { id: deleted.id, status: deleted.status },
      });
    } catch (err: any) {
      if (err instanceof SpotHttpError) {
        return res.status(err.statusCode).json({
          success: false,
          ...(err.errorCode ? { error: err.errorCode } : {}),
          message: err.message,
        });
      }
      console.error('[CommunitySpotsController.deleteSpot]', err);
      return res.status(500).json({ success: false, message: err.message });
    }
  }

  /**
   * POST /api/v1/community-spots/:id/report
   */
  public static async reportSpot(req: AuthenticatedRequest, res: Response) {
    try {
      if (!req.user) {
        return res.status(401).json({ success: false, message: 'Не авторизован' });
      }

      const { id } = req.params;
      const rawReason = typeof req.body?.reason === 'string' ? req.body.reason.trim().toUpperCase() : '';
      if (!COMMUNITY_SPOTS_CONFIG.ALLOWED_REPORT_REASONS.includes(rawReason as any)) {
        return res.status(400).json({
          success: false,
          message: 'Укажите корректную причину жалобы (NOT_EXISTS, DUPLICATE, PROFANITY_SPAM, OTHER)',
        });
      }

      const commentVal = sanitizeAndValidateInput(req.body?.comment, {
        fieldName: 'Комментарий',
        required: false,
        maxLength: COMMUNITY_SPOTS_CONFIG.REPORT_COMMENT_MAX_LENGTH,
      });
      if (!commentVal.isValid) {
        return res.status(400).json({ success: false, message: commentVal.error });
      }

      const result = await prisma.$transaction(async (tx) => {
        await acquireAdvisoryLock(tx, `community_spot:${id}`);

        const spot = await tx.communitySpot.findUnique({ where: { id } });
        if (!spot || spot.status !== 'ACTIVE') {
          throw new SpotHttpError('Активная народная площадка не найдена', 404);
        }

        if (spot.creator_id === req.user!.id) {
          throw new SpotHttpError('Нельзя отправить жалобу на собственную площадку', 400);
        }

        const existingReport = await tx.communitySpotReport.findUnique({
          where: {
            spot_id_reporter_id: {
              spot_id: id,
              reporter_id: req.user!.id,
            },
          },
        });
        if (existingReport) {
          throw new SpotHttpError('Вы уже отправляли жалобу на эту площадку', 409);
        }

        await tx.communitySpotReport.create({
          data: {
            spot_id: id,
            reporter_id: req.user!.id,
            reason: rawReason,
            comment: commentVal.sanitized || null,
          },
        });

        const reportsCount = await tx.communitySpotReport.count({
          where: { spot_id: id },
        });

        let hidden = false;
        if (reportsCount >= COMMUNITY_SPOTS_CONFIG.AUTO_HIDE_REPORTS_THRESHOLD) {
          await tx.communitySpot.update({
            where: { id },
            data: { status: 'HIDDEN_BY_REPORTS' },
          });
          hidden = true;
        }

        return { reportsCount, hidden };
      });

      return res.status(201).json({
        success: true,
        message: result.hidden
          ? 'Жалоба принята. Точка автоматически скрыта на модерацию.'
          : 'Жалоба отправлена администратору.',
        data: result,
      });
    } catch (err: any) {
      if (err instanceof SpotHttpError) {
        return res.status(err.statusCode).json({ success: false, message: err.message });
      }
      console.error('[CommunitySpotsController.reportSpot]', err);
      return res.status(500).json({ success: false, message: err.message });
    }
  }

  /**
   * GET /api/v1/admin/community-spots
   */
  public static async getAdminSpots(req: AuthenticatedRequest, res: Response) {
    try {
      const { status } = req.query;
      const now = new Date();
      const whereClause: any = {};

      if (status && typeof status === 'string' && status !== 'ALL') {
        const up = status.toUpperCase();
        if (up === 'NEEDS_ATTENTION') {
          whereClause.OR = [
            { status: 'HIDDEN_BY_REPORTS' },
            { status: 'ACTIVE', reports: { some: {} } },
          ];
        } else if (up === 'DELETED') {
          whereClause.status = { in: ['DELETED_BY_AUTHOR', 'DELETED_BY_ADMIN'] };
        } else {
          whereClause.status = up;
        }
      }

      const spots = await prisma.communitySpot.findMany({
        where: whereClause,
        include: {
          creator: {
            select: { id: true, full_name: true, phone_number: true, avatar_url: true },
          },
          cityRef: {
            select: { id: true, slug: true, name: true },
          },
          reports: {
            include: {
              reporter: {
                select: { id: true, full_name: true, phone_number: true },
              },
            },
            orderBy: { created_at: 'desc' },
            take: 10,
          },
          _count: {
            select: {
              reports: true,
              lobbies: {
                where: {
                  status: { in: ['OPEN', 'FULL'] },
                  endTime: { gt: now },
                },
              },
            },
          },
        },
        orderBy: { created_at: 'desc' },
      });

      const formatted = spots.map((s) => ({
        id: s.id,
        name: s.name,
        description: s.description,
        address: s.address,
        lat: s.lat,
        lng: s.lng,
        sports: s.sports,
        city_id: s.city_id,
        city: s.cityRef || null,
        status: s.status,
        is_verified: s.is_verified,
        merged_into_id: s.merged_into_id,
        games_count: s.games_count,
        active_lobbies_count: s._count.lobbies,
        reports_count: s._count.reports,
        reports: s.reports.map((r) => ({
          id: r.id,
          reason: r.reason,
          comment: r.comment,
          created_at: r.created_at,
          reporter: r.reporter,
        })),
        creator: s.creator,
        created_at: s.created_at,
        updated_at: s.updated_at,
        deleted_at: s.deleted_at,
      }));

      // Priority order: HIDDEN_BY_REPORTS -> ACTIVE with reports -> remaining ACTIVE -> MERGED/DELETED
      const priorityRank = (item: (typeof formatted)[number]) => {
        if (item.status === 'HIDDEN_BY_REPORTS') return 0;
        if (item.status === 'ACTIVE' && item.reports_count > 0) return 1;
        if (item.status === 'ACTIVE') return 2;
        return 3;
      };

      formatted.sort((a, b) => {
        const rankDiff = priorityRank(a) - priorityRank(b);
        if (rankDiff !== 0) return rankDiff;
        if (b.reports_count !== a.reports_count) return b.reports_count - a.reports_count;
        return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
      });

      const attentionCount = formatted.filter(
        (s) => s.status === 'HIDDEN_BY_REPORTS' || (s.status === 'ACTIVE' && s.reports_count > 0)
      ).length;

      return res.json({
        success: true,
        data: formatted,
        metrics: {
          total: formatted.length,
          attentionCount,
          hiddenByReports: formatted.filter((s) => s.status === 'HIDDEN_BY_REPORTS').length,
          active: formatted.filter((s) => s.status === 'ACTIVE').length,
        },
      });
    } catch (err: any) {
      console.error('[CommunitySpotsController.getAdminSpots]', err);
      return res.status(500).json({ success: false, message: err.message });
    }
  }

  /**
   * PATCH /api/v1/admin/community-spots/:id
   */
  public static async adminUpdateSpot(req: AuthenticatedRequest, res: Response) {
    try {
      const { id } = req.params;
      const { name, description, address, sports, is_verified, status, clearReports } = req.body;

      const updated = await prisma.$transaction(async (tx) => {
        await acquireAdvisoryLock(tx, `community_spot:${id}`);

        const existing = await tx.communitySpot.findUnique({ where: { id } });
        if (!existing) {
          throw new SpotHttpError('Народная площадка не найдена', 404);
        }

        const updateData: any = {};
        let checkName: string | undefined;
        let checkDesc: string | undefined;
        let checkAddr: string | undefined;

        if (name !== undefined) {
          const val = sanitizeAndValidateInput(name, {
            fieldName: 'Название площадки',
            required: true,
            minLength: COMMUNITY_SPOTS_CONFIG.NAME_MIN_LENGTH,
            maxLength: COMMUNITY_SPOTS_CONFIG.NAME_MAX_LENGTH,
          });
          if (!val.isValid) throw new SpotHttpError(val.error || 'Некорректное название', 400);
          updateData.name = val.sanitized;
          checkName = val.sanitized;
        }
        if (description !== undefined) {
          const val = sanitizeAndValidateInput(description, {
            fieldName: 'Описание',
            required: false,
            maxLength: COMMUNITY_SPOTS_CONFIG.DESCRIPTION_MAX_LENGTH,
          });
          if (!val.isValid) throw new SpotHttpError(val.error || 'Некорректное описание', 400);
          updateData.description = val.sanitized || null;
          checkDesc = val.sanitized;
        }
        if (address !== undefined) {
          const val = sanitizeAndValidateInput(address, {
            fieldName: 'Адрес',
            required: false,
            maxLength: COMMUNITY_SPOTS_CONFIG.ADDRESS_MAX_LENGTH,
          });
          if (!val.isValid) throw new SpotHttpError(val.error || 'Некорректный адрес', 400);
          updateData.address = val.sanitized || null;
          checkAddr = val.sanitized;
        }

        assertNoProfanity({
          name: checkName,
          description: checkDesc,
          address: checkAddr,
        });

        if (sports !== undefined) {
          const norm = normalizeSportsInput(sports);
          if (!norm) throw new SpotHttpError('Выберите хотя бы один вид спорта', 400);
          updateData.sports = norm;
        }

        if (typeof is_verified === 'boolean') {
          updateData.is_verified = is_verified;
        }

        let shouldClearReports = Boolean(clearReports);
        if (typeof status === 'string' && status.trim()) {
          const nextStatus = status.trim().toUpperCase();
          if (!COMMUNITY_SPOTS_CONFIG.ALLOWED_STATUSES.includes(nextStatus as any)) {
            throw new SpotHttpError('Недопустимый статус площадки', 400);
          }
          updateData.status = nextStatus;
          if (nextStatus === 'ACTIVE') {
            updateData.deleted_at = null;
            if (existing.status === 'HIDDEN_BY_REPORTS') {
              shouldClearReports = true;
            }
          }
        }

        if (shouldClearReports) {
          await tx.communitySpotReport.deleteMany({
            where: { spot_id: id },
          });
        }

        return tx.communitySpot.update({
          where: { id },
          data: updateData,
        });
      });

      return res.json({
        success: true,
        message: 'Площадка обновлена администратором',
        data: updated,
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
      if (err instanceof SpotHttpError) {
        return res.status(err.statusCode).json({ success: false, message: err.message });
      }
      console.error('[CommunitySpotsController.adminUpdateSpot]', err);
      return res.status(500).json({ success: false, message: err.message });
    }
  }

  /**
   * POST /api/v1/admin/community-spots/:id/merge
   */
  public static async adminMergeSpot(req: AuthenticatedRequest, res: Response) {
    try {
      const { id } = req.params;
      const targetSpotId =
        typeof req.body?.targetSpotId === 'string' ? req.body.targetSpotId.trim() : '';

      if (!targetSpotId || targetSpotId === id) {
        return res.status(400).json({
          success: false,
          message: 'Укажите корректную целевую точку для слияния',
        });
      }

      const result = await prisma.$transaction(async (tx) => {
        await acquireAdvisoryLocks(tx, [
          `community_spot:${id}`,
          `community_spot:${targetSpotId}`,
        ]);

        const [source, target] = await Promise.all([
          tx.communitySpot.findUnique({ where: { id } }),
          tx.communitySpot.findUnique({ where: { id: targetSpotId } }),
        ]);

        if (!source) throw new SpotHttpError('Исходная точка не найдена', 404);
        if (!target) throw new SpotHttpError('Целевая точка не найдена', 404);
        if (target.status !== 'ACTIVE') {
          throw new SpotHttpError('Целевая точка должна быть в статусе ACTIVE', 400);
        }

        const movedLobbies = await tx.pickupLobby.updateMany({
          where: { community_spot_id: id },
          data: { community_spot_id: targetSpotId },
        });

        const mergedSports = Array.from(
          new Set([...(target.sports || []), ...(source.sports || [])])
        );

        const updatedTarget = await tx.communitySpot.update({
          where: { id: targetSpotId },
          data: {
            sports: mergedSports,
            games_count: { increment: source.games_count || 0 },
          },
        });

        const updatedSource = await tx.communitySpot.update({
          where: { id },
          data: {
            status: 'MERGED',
            merged_into_id: targetSpotId,
            deleted_at: new Date(),
          },
        });

        return {
          movedLobbiesCount: movedLobbies.count,
          source: updatedSource,
          target: updatedTarget,
        };
      });

      return res.json({
        success: true,
        message: 'Площадки объединены, сборы и статистика перенесены',
        data: result,
      });
    } catch (err: any) {
      if (err instanceof SpotHttpError) {
        return res.status(err.statusCode).json({ success: false, message: err.message });
      }
      console.error('[CommunitySpotsController.adminMergeSpot]', err);
      return res.status(500).json({ success: false, message: err.message });
    }
  }

  /**
   * DELETE /api/v1/admin/community-spots/:id
   */
  public static async adminDeleteSpot(req: AuthenticatedRequest, res: Response) {
    try {
      const { id } = req.params;

      const updated = await prisma.$transaction(async (tx) => {
        await acquireAdvisoryLock(tx, `community_spot:${id}`);
        const existing = await tx.communitySpot.findUnique({ where: { id } });
        if (!existing) {
          throw new SpotHttpError('Народная площадка не найдена', 404);
        }
        return tx.communitySpot.update({
          where: { id },
          data: {
            status: 'DELETED_BY_ADMIN',
            deleted_at: new Date(),
          },
        });
      });

      return res.json({
        success: true,
        message: 'Народная площадка удалена администратором',
        data: updated,
      });
    } catch (err: any) {
      if (err instanceof SpotHttpError) {
        return res.status(err.statusCode).json({ success: false, message: err.message });
      }
      console.error('[CommunitySpotsController.adminDeleteSpot]', err);
      return res.status(500).json({ success: false, message: err.message });
    }
  }
}
