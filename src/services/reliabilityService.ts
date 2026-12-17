import { Prisma, PrismaClient } from '@prisma/client';
import { prisma as defaultPrisma } from '../config/prisma';
import { RELIABILITY_CONFIG } from '../config/reliabilityConfig';

export type ReliabilitySourceType =
  | 'GROUND_BOOKING_ATTENDED'
  | 'GROUND_NO_SHOW'
  | 'GROUND_LATE_CANCEL'
  | 'LOBBY_ATTENDED'
  | 'LOBBY_NO_SHOW'
  | 'LOBBY_LATE_CANCEL'
  | 'ORGANIZER_NO_SHOW'
  | 'DISPUTE_REVERT'
  | 'ADMIN_ADJUST';

export type DbClient = Prisma.TransactionClient | PrismaClient;

export interface ApplyReliabilityDeltaParams {
  userId: string;
  sourceType: ReliabilitySourceType;
  sourceId?: string | null;
  delta: number;
  reason: string;
  incrementField?: 'games_attended' | 'games_missed' | 'late_cancels';
  decrementField?: 'games_missed';
  setLobbyCooldownDays?: number;
  triggerLowScoreCooldown?: boolean;
  meta?: Record<string, any>;
}

export interface RestrictionItem {
  active: boolean;
  scope?: 'GLOBAL' | 'BOOKING' | 'LOBBY';
  error?: 'BOOKING_BLOCKED' | 'LOBBY_COOLDOWN';
  reason?: string;
  blockedUntil?: Date;
}

export interface UserRestrictionsResult {
  bookingRestriction: RestrictionItem;
  lobbyRestriction: RestrictionItem;
  activeRestriction: {
    scope: 'GLOBAL' | 'BOOKING' | 'LOBBY';
    reason: string;
    blocked_until: string;
  } | null;
}

export function scoreToStars(score: number): number {
  const clamped = Math.max(RELIABILITY_CONFIG.MIN_SCORE, Math.min(RELIABILITY_CONFIG.MAX_SCORE, score));
  return Math.round((clamped / 20) * 10) / 10;
}

export function formatUserReliabilityDto(user: {
  reliability_score?: number | null;
  games_attended?: number | null;
  games_missed?: number | null;
  late_cancels?: number | null;
  lobby_cooldown_until?: Date | string | null;
}) {
  const reliabilityScore =
    typeof user.reliability_score === 'number' ? user.reliability_score : RELIABILITY_CONFIG.DEFAULT_SCORE;
  const gamesAttended = typeof user.games_attended === 'number' ? user.games_attended : 0;
  const gamesMissed = typeof user.games_missed === 'number' ? user.games_missed : 0;
  const lateCancels = typeof user.late_cancels === 'number' ? user.late_cancels : 0;
  const cooldownDate =
    user.lobby_cooldown_until instanceof Date
      ? user.lobby_cooldown_until
      : user.lobby_cooldown_until
        ? new Date(user.lobby_cooldown_until)
        : null;
  const hasActiveCooldown = Boolean(cooldownDate && !isNaN(cooldownDate.getTime()) && cooldownDate.getTime() > Date.now());

  return {
    reliabilityScore,
    rating: scoreToStars(reliabilityScore),
    gamesAttended,
    gamesMissed,
    lateCancels,
    isNewbie: gamesAttended < RELIABILITY_CONFIG.NEWBIE_GAMES_THRESHOLD,
    lobbyCooldownUntil: hasActiveCooldown && cooldownDate ? cooldownDate.toISOString() : null,
  };
}

export class ReliabilityService {
  /**
   * Transactionally and idempotently applies a reliability score delta and logs to reliability_logs.
   */
  public static async applyReliabilityDelta(
    db: DbClient,
    params: ApplyReliabilityDeltaParams
  ): Promise<{
    applied: boolean;
    alreadyLogged?: boolean;
    scoreAfter: number;
    log?: any;
  }> {
    const cleanSourceId = params.sourceId ? String(params.sourceId).trim() : null;

    if (cleanSourceId) {
      const existing = await db.reliabilityLog.findFirst({
        where: {
          user_id: params.userId,
          source_type: params.sourceType,
          source_id: cleanSourceId,
        },
      });
      if (existing) {
        return {
          applied: false,
          alreadyLogged: true,
          scoreAfter: existing.score_after,
          log: existing,
        };
      }
    }

    const user = await db.user.findUnique({
      where: { id: params.userId },
      select: {
        id: true,
        reliability_score: true,
        games_attended: true,
        games_missed: true,
        late_cancels: true,
        lobby_cooldown_until: true,
      },
    });

    if (!user) {
      return { applied: false, scoreAfter: RELIABILITY_CONFIG.DEFAULT_SCORE };
    }

    const currentScore =
      typeof user.reliability_score === 'number' ? user.reliability_score : RELIABILITY_CONFIG.DEFAULT_SCORE;
    const scoreAfter = Math.max(
      RELIABILITY_CONFIG.MIN_SCORE,
      Math.min(RELIABILITY_CONFIG.MAX_SCORE, currentScore + params.delta)
    );

    let nextAttended = user.games_attended || 0;
    let nextMissed = user.games_missed || 0;
    let nextLateCancels = user.late_cancels || 0;

    if (params.incrementField === 'games_attended') nextAttended += 1;
    if (params.incrementField === 'games_missed') nextMissed += 1;
    if (params.incrementField === 'late_cancels') nextLateCancels += 1;
    if (params.decrementField === 'games_missed') nextMissed = Math.max(0, nextMissed - 1);

    const nowMs = Date.now();
    let cooldownDays = params.setLobbyCooldownDays ? Math.max(0, params.setLobbyCooldownDays) : 0;
    if (
      params.triggerLowScoreCooldown &&
      params.delta < 0 &&
      scoreAfter < RELIABILITY_CONFIG.LOBBY_LOW_SCORE_THRESHOLD
    ) {
      cooldownDays = Math.max(cooldownDays, RELIABILITY_CONFIG.LOBBY_LOW_SCORE_COOLDOWN_DAYS);
    }

    let nextCooldown = user.lobby_cooldown_until ? new Date(user.lobby_cooldown_until) : null;
    if (cooldownDays > 0) {
      const candidateCooldown = new Date(nowMs + cooldownDays * 24 * 60 * 60 * 1000);
      if (!nextCooldown || isNaN(nextCooldown.getTime()) || candidateCooldown.getTime() > nextCooldown.getTime()) {
        nextCooldown = candidateCooldown;
      }
    }

    await db.user.update({
      where: { id: params.userId },
      data: {
        reliability_score: scoreAfter,
        games_attended: nextAttended,
        games_missed: nextMissed,
        late_cancels: nextLateCancels,
        ...(cooldownDays > 0 ? { lobby_cooldown_until: nextCooldown } : {}),
      },
    });

    const log = await db.reliabilityLog.create({
      data: {
        user_id: params.userId,
        source_type: params.sourceType,
        source_id: cleanSourceId,
        delta: params.delta,
        score_after: scoreAfter,
        reason: params.reason,
        meta: params.meta ?? undefined,
      },
    });

    return {
      applied: true,
      scoreAfter,
      log,
    };
  }

  /**
   * Computes progressive ground no-show ban days ([1, 3, 7]) based on GROUND_NO_SHOW strikes
   * in the last STRIKE_LOOKBACK_DAYS (90 days).
   */
  public static async calculateGroundNoShowBanDays(
    userId: string,
    db: DbClient = defaultPrisma
  ): Promise<{ banDays: number; strikeNumber: number; priorStrikes: number }> {
    const lookbackStart = new Date(Date.now() - RELIABILITY_CONFIG.STRIKE_LOOKBACK_DAYS * 24 * 60 * 60 * 1000);
    const priorStrikes = await db.reliabilityLog.count({
      where: {
        user_id: userId,
        source_type: 'GROUND_NO_SHOW',
        created_at: { gte: lookbackStart },
      },
    });

    const ladder = RELIABILITY_CONFIG.GROUND_NO_SHOW_BAN_DAYS;
    const idx = Math.min(priorStrikes, ladder.length - 1);
    return {
      banDays: ladder[idx],
      strikeNumber: priorStrikes + 1,
      priorStrikes,
    };
  }

  /**
   * Single source of truth for user restrictions across ground bookings and Pickup Lobbies ("Сыграем").
   */
  public static async getUserRestrictions(
    userId: string,
    groundId?: string | null,
    db: DbClient = defaultPrisma
  ): Promise<UserRestrictionsResult> {
    const now = new Date();
    const user = await db.user.findUnique({
      where: { id: userId },
      select: {
        is_blocked: true,
        is_banned: true,
        banned_until: true,
        lobby_cooldown_until: true,
        userBans: {
          where: {
            is_resolved: false,
            banned_until: { gt: now },
          },
          orderBy: { banned_until: 'desc' },
        },
      },
    });

    if (!user) {
      return {
        bookingRestriction: { active: false },
        lobbyRestriction: { active: false },
        activeRestriction: null,
      };
    }

    const hasActiveBlock =
      Boolean(user.is_blocked) && (!user.banned_until || new Date(user.banned_until) > now);
    const hasGlobalTimedBan =
      Boolean(user.is_banned) && (!user.banned_until || new Date(user.banned_until) > now);

    const activeBan = user.userBans?.find(
      (b) => !b.ground_id || (Boolean(groundId) && b.ground_id === groundId)
    );
    const anyActiveGlobalOrVenueBan = activeBan || user.userBans?.find((b) => !b.ground_id);

    const isBookingRestricted = hasActiveBlock || hasGlobalTimedBan || Boolean(activeBan);
    const defaultBookingReason =
      'Неявка или опоздание на забронированное время (нарушение правил площадки)';
    const bookingBlockedUntil = new Date(
      activeBan?.banned_until ||
        user.banned_until ||
        Date.now() + 24 * 60 * 60 * 1000
    );
    const bookingReason = activeBan?.reason || defaultBookingReason;

    const bookingRestriction: RestrictionItem = isBookingRestricted
      ? {
          active: true,
          scope: hasActiveBlock ? 'GLOBAL' : 'BOOKING',
          error: 'BOOKING_BLOCKED',
          reason: bookingReason,
          blockedUntil: bookingBlockedUntil,
        }
      : { active: false };

    const isGlobalBan =
      hasActiveBlock ||
      hasGlobalTimedBan ||
      Boolean(anyActiveGlobalOrVenueBan && !anyActiveGlobalOrVenueBan.ground_id);

    const hasLobbyCooldown = Boolean(
      user.lobby_cooldown_until && new Date(user.lobby_cooldown_until) > now
    );

    let lobbyRestriction: RestrictionItem = { active: false };
    if (isBookingRestricted && (isGlobalBan || Boolean(groundId))) {
      lobbyRestriction = {
        active: true,
        scope: hasActiveBlock ? 'GLOBAL' : 'BOOKING',
        error: 'BOOKING_BLOCKED',
        reason: bookingReason,
        blockedUntil: bookingBlockedUntil,
      };
    } else if (hasLobbyCooldown) {
      lobbyRestriction = {
        active: true,
        scope: 'LOBBY',
        error: 'LOBBY_COOLDOWN',
        reason: 'Временное ограничение на участие и создание игр в «Сыграем» из-за неявки или низкого рейтинга надёжности',
        blockedUntil: new Date(user.lobby_cooldown_until!),
      };
    }

    let activeRestriction: UserRestrictionsResult['activeRestriction'] = null;
    if (bookingRestriction.active && bookingRestriction.blockedUntil) {
      activeRestriction = {
        scope: bookingRestriction.scope || 'BOOKING',
        reason: bookingRestriction.reason || defaultBookingReason,
        blocked_until: bookingRestriction.blockedUntil.toISOString(),
      };
    } else if (lobbyRestriction.active && lobbyRestriction.blockedUntil) {
      activeRestriction = {
        scope: 'LOBBY',
        reason:
          lobbyRestriction.reason ||
          'Временное ограничение в разделе «Сыграем»',
        blocked_until: lobbyRestriction.blockedUntil.toISOString(),
      };
    }

    return {
      bookingRestriction,
      lobbyRestriction,
      activeRestriction,
    };
  }
}
