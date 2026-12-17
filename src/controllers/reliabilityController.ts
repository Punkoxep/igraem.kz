import { Request, Response } from 'express';
import { prisma } from '../config/prisma';
import { AuthenticatedRequest, isAdmin } from '../middlewares/authMiddleware';
import { RELIABILITY_CONFIG } from '../config/reliabilityConfig';
import {
  ReliabilityService,
  formatUserReliabilityDto,
  scoreToStars,
} from '../services/reliabilityService';
import { parsePagination } from '../utils/pagination';

export class ReliabilityController {
  /**
   * GET /api/v1/reliability/me
   * Current user reliability summary, active restrictions, config constants, and last 20 logs
   */
  public static async getMyReliability(req: AuthenticatedRequest, res: Response) {
    try {
      if (!req.user) {
        return res.status(401).json({ success: false, message: 'Не авторизован' });
      }

      const [user, restrictions, rawLogs] = await Promise.all([
        prisma.user.findUnique({
          where: { id: req.user.id },
          select: {
            id: true,
            reliability_score: true,
            games_attended: true,
            games_missed: true,
            late_cancels: true,
            lobby_cooldown_until: true,
          },
        }),
        ReliabilityService.getUserRestrictions(req.user.id),
        prisma.reliabilityLog.findMany({
          where: { user_id: req.user.id },
          orderBy: { created_at: 'desc' },
          take: 20,
        }),
      ]);

      if (!user) {
        return res.status(404).json({ success: false, message: 'Пользователь не найден' });
      }

      // Attach review dispute eligibility for LOBBY_NO_SHOW entries within DISPUTE_WINDOW_HOURS
      const reviewIds = rawLogs
        .filter((l) => l.source_type === 'LOBBY_NO_SHOW' && l.source_id)
        .map((l) => l.source_id as string);

      const reviewsById = new Map<string, any>();
      if (reviewIds.length > 0) {
        const reviews = await prisma.attendanceReview.findMany({
          where: {
            id: { in: reviewIds },
            target_user_id: req.user.id,
          },
          select: {
            id: true,
            status: true,
            disputed: true,
            dispute_status: true,
            dispute_reason: true,
            created_at: true,
          },
        });
        for (const r of reviews) {
          reviewsById.set(r.id, r);
        }
      }

      const disputeWindowMs = RELIABILITY_CONFIG.DISPUTE_WINDOW_HOURS * 60 * 60 * 1000;
      const nowMs = Date.now();

      const logs = rawLogs.map((log) => {
        const review = log.source_type === 'LOBBY_NO_SHOW' && log.source_id
          ? reviewsById.get(log.source_id) || null
          : null;
        const canDispute = Boolean(
          review &&
            review.status === 'ABSENT' &&
            !review.disputed &&
            nowMs - new Date(review.created_at).getTime() <= disputeWindowMs
        );
        return {
          ...log,
          reviewId: review ? review.id : null,
          disputeStatus: review ? review.dispute_status : null,
          disputed: review ? review.disputed : false,
          canDispute,
        };
      });

      return res.json({
        success: true,
        data: {
          ...formatUserReliabilityDto(user),
          restrictions: restrictions.activeRestriction,
          bookingRestriction: restrictions.bookingRestriction.active
            ? {
                scope: restrictions.bookingRestriction.scope,
                reason: restrictions.bookingRestriction.reason,
                blocked_until: restrictions.bookingRestriction.blockedUntil?.toISOString() || null,
              }
            : null,
          lobbyRestriction: restrictions.lobbyRestriction.active
            ? {
                scope: restrictions.lobbyRestriction.scope,
                reason: restrictions.lobbyRestriction.reason,
                blocked_until: restrictions.lobbyRestriction.blockedUntil?.toISOString() || null,
              }
            : null,
          config: RELIABILITY_CONFIG,
          logs,
        },
      });
    } catch (error: any) {
      console.error('[ReliabilityController.getMyReliability]', error);
      return res.status(500).json({ success: false, message: error.message });
    }
  }

  /**
   * GET /api/v1/users/:id/reliability
   * Public reliability card for any user (no private details or logs)
   */
  public static async getPublicUserReliability(req: Request, res: Response) {
    try {
      const { id } = req.params;
      const user = await prisma.user.findUnique({
        where: { id },
        select: {
          id: true,
          full_name: true,
          avatar_url: true,
          reliability_score: true,
          games_attended: true,
          games_missed: true,
          late_cancels: true,
          lobby_cooldown_until: true,
        },
      });

      if (!user) {
        return res.status(404).json({ success: false, message: 'Пользователь не найден' });
      }

      const dto = formatUserReliabilityDto(user);
      return res.json({
        success: true,
        data: {
          userId: user.id,
          fullName: user.full_name,
          avatarUrl: user.avatar_url || null,
          reliabilityScore: dto.reliabilityScore,
          rating: dto.rating,
          gamesAttended: dto.gamesAttended,
          gamesMissed: dto.gamesMissed,
          lateCancels: dto.lateCancels,
          isNewbie: dto.isNewbie,
        },
      });
    } catch (error: any) {
      console.error('[ReliabilityController.getPublicUserReliability]', error);
      return res.status(500).json({ success: false, message: error.message });
    }
  }

  /**
   * POST /api/v1/reliability/reviews/:reviewId/dispute
   * Target player disputes an ABSENT attendance review within DISPUTE_WINDOW_HOURS (48h)
   */
  public static async disputeAttendanceReview(req: AuthenticatedRequest, res: Response) {
    try {
      if (!req.user) {
        return res.status(401).json({ success: false, message: 'Не авторизован' });
      }

      const { reviewId } = req.params;
      const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
      if (reason.length < 3 || reason.length > 500) {
        return res.status(400).json({
          success: false,
          message: 'Укажите причину оспаривания (от 3 до 500 символов)',
        });
      }

      const review = await prisma.attendanceReview.findUnique({
        where: { id: reviewId },
      });

      if (!review) {
        return res.status(404).json({ success: false, message: 'Запись отметки явки не найдена' });
      }

      if (review.target_user_id !== req.user.id) {
        return res.status(403).json({
          success: false,
          message: 'Можно оспорить только собственную отметку явки',
        });
      }

      if (review.status !== 'ABSENT') {
        return res.status(400).json({
          success: false,
          message: 'Оспорить можно только отметку о неявке (ABSENT)',
        });
      }

      if (review.disputed) {
        return res.status(409).json({
          success: false,
          message: 'Вы уже подали апелляцию по этой отметке явки',
        });
      }

      const windowMs = RELIABILITY_CONFIG.DISPUTE_WINDOW_HOURS * 60 * 60 * 1000;
      if (Date.now() - new Date(review.created_at).getTime() > windowMs) {
        return res.status(400).json({
          success: false,
          message: `Срок подачи апелляции (${RELIABILITY_CONFIG.DISPUTE_WINDOW_HOURS} ч) истёк`,
        });
      }

      const updated = await prisma.attendanceReview.update({
        where: { id: review.id },
        data: {
          disputed: true,
          dispute_reason: reason,
          dispute_status: 'PENDING',
        },
      });

      return res.json({
        success: true,
        message: 'Запрос на оспаривание отправлен администраторам',
        data: updated,
      });
    } catch (error: any) {
      console.error('[ReliabilityController.disputeAttendanceReview]', error);
      return res.status(500).json({ success: false, message: error.message });
    }
  }

  /**
   * GET /api/v1/admin/reliability/disputes
   * Admin list of disputed attendance reviews (PENDING first)
   */
  public static async getAdminDisputes(req: AuthenticatedRequest, res: Response) {
    try {
      if (!req.user || !isAdmin(req.user)) {
        return res.status(403).json({ success: false, message: 'Доступ запрещён' });
      }

      const { skip, take, page, limit } = parsePagination(req.query);

      const [total, disputes] = await Promise.all([
        prisma.attendanceReview.count({ where: { disputed: true } }),
        prisma.attendanceReview.findMany({
          where: { disputed: true },
          include: {
            targetUser: {
              select: {
                id: true,
                full_name: true,
                phone_number: true,
                reliability_score: true,
                games_attended: true,
                games_missed: true,
                lobby_cooldown_until: true,
              },
            },
            reviewer: {
              select: {
                id: true,
                full_name: true,
                phone_number: true,
              },
            },
            lobby: {
              select: {
                id: true,
                title: true,
                startTime: true,
                endTime: true,
              },
            },
          },
          orderBy: { created_at: 'desc' },
          skip,
          take,
        }),
      ]);

      // Ensure PENDING disputes come first
      const sorted = [...disputes].sort((a, b) => {
        const aPending = a.dispute_status === 'PENDING' ? 0 : 1;
        const bPending = b.dispute_status === 'PENDING' ? 0 : 1;
        if (aPending !== bPending) return aPending - bPending;
        return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
      });

      return res.json({
        success: true,
        total,
        page,
        limit,
        data: sorted.map((d) => ({
          ...d,
          targetUser: d.targetUser
            ? {
                ...d.targetUser,
                rating: scoreToStars(d.targetUser.reliability_score),
              }
            : null,
        })),
      });
    } catch (error: any) {
      console.error('[ReliabilityController.getAdminDisputes]', error);
      return res.status(500).json({ success: false, message: error.message });
    }
  }

  /**
   * POST /api/v1/admin/reliability/disputes/:reviewId/resolve
   * Admin resolves a disputed attendance review: { action: 'REVERT' | 'REJECT', comment? }
   */
  public static async resolveAdminDispute(req: AuthenticatedRequest, res: Response) {
    try {
      if (!req.user || !isAdmin(req.user)) {
        return res.status(403).json({ success: false, message: 'Доступ запрещён' });
      }

      const { reviewId } = req.params;
      const action = String(req.body?.action || '').toUpperCase();
      const comment = typeof req.body?.comment === 'string' ? req.body.comment.trim().slice(0, 300) : '';

      if (action !== 'REVERT' && action !== 'REJECT') {
        return res.status(400).json({
          success: false,
          message: 'Некорректное действие (допустимо REVERT или REJECT)',
        });
      }

      const result = await prisma.$transaction(async (tx) => {
        const review = await tx.attendanceReview.findUnique({
          where: { id: reviewId },
          include: {
            lobby: { select: { id: true, title: true } },
          },
        });

        if (!review) {
          throw Object.assign(new Error('Спор не найден'), { statusCode: 404 });
        }

        if (!review.disputed) {
          throw Object.assign(new Error('Эта запись не была оспорена игроком'), { statusCode: 400 });
        }

        if (review.dispute_status === 'APPROVED_REVERTED' || review.dispute_status === 'REJECTED') {
          throw Object.assign(new Error('Спор уже рассмотрен ранее'), { statusCode: 409 });
        }

        const now = new Date();
        if (action === 'REJECT') {
          const updatedReview = await tx.attendanceReview.update({
            where: { id: review.id },
            data: {
              dispute_status: 'REJECTED',
              dispute_resolved_by: req.user!.id,
              dispute_resolved_at: now,
              ...(comment ? { comment } : {}),
            },
          });
          return { review: updatedReview, reverted: false };
        }

        // action === 'REVERT'
        const updatedReview = await tx.attendanceReview.update({
          where: { id: review.id },
          data: {
            dispute_status: 'APPROVED_REVERTED',
            dispute_resolved_by: req.user!.id,
            dispute_resolved_at: now,
            ...(comment ? { comment } : {}),
          },
        });

        const deltaRes = await ReliabilityService.applyReliabilityDelta(tx, {
          userId: review.target_user_id,
          sourceType: 'DISPUTE_REVERT',
          sourceId: review.id,
          delta: Math.abs(RELIABILITY_CONFIG.NO_SHOW_DELTA),
          reason: comment
            ? `Отмена штрафа по спору (сбор «${review.lobby?.title || ''}»): ${comment}`
            : `Отмена штрафа по спору (сбор «${review.lobby?.title || ''}»)`,
          decrementField: 'games_missed',
          meta: { reviewId: review.id, lobbyId: review.lobby_id, resolvedBy: req.user!.id },
        });

        // Clear lobby cooldown if it came from this penalty and no other recent un-reverted ABSENT remains
        const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
        const otherRecentAbsent = await tx.attendanceReview.count({
          where: {
            target_user_id: review.target_user_id,
            id: { not: review.id },
            status: 'ABSENT',
            dispute_status: { not: 'APPROVED_REVERTED' },
            created_at: { gte: sevenDaysAgo },
          },
        });

        if (
          otherRecentAbsent === 0 &&
          deltaRes.scoreAfter >= RELIABILITY_CONFIG.LOBBY_LOW_SCORE_THRESHOLD
        ) {
          await tx.user.update({
            where: { id: review.target_user_id },
            data: { lobby_cooldown_until: null },
          });
        }

        return {
          review: updatedReview,
          reverted: true,
          scoreAfter: deltaRes.scoreAfter,
        };
      });

      return res.json({
        success: true,
        message:
          action === 'REVERT'
            ? 'Штраф успешно отменён, баллы восстановлены'
            : 'Апелляция отклонена',
        data: result,
      });
    } catch (error: any) {
      console.error('[ReliabilityController.resolveAdminDispute]', error);
      const status = typeof error?.statusCode === 'number' ? error.statusCode : 500;
      return res.status(status).json({ success: false, message: error.message });
    }
  }

  /**
   * POST /api/v1/admin/users/:id/reliability-adjust
   * Manual reliability delta adjustment by admin
   */
  public static async adminAdjustReliability(req: AuthenticatedRequest, res: Response) {
    try {
      if (!req.user || !isAdmin(req.user)) {
        return res.status(403).json({ success: false, message: 'Доступ запрещён' });
      }

      const targetUserId = req.params.id;
      const delta = Number(req.body?.delta);
      const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';

      if (!Number.isInteger(delta) || delta === 0 || delta < -100 || delta > 100) {
        return res.status(400).json({
          success: false,
          message: 'Укажите целочисленное изменение delta (от -100 до +100, не 0)',
        });
      }

      if (reason.length < 3 || reason.length > 300) {
        return res.status(400).json({
          success: false,
          message: 'Укажите причину корректировки (от 3 до 300 символов)',
        });
      }

      const targetUser = await prisma.user.findUnique({
        where: { id: targetUserId },
        select: { id: true, full_name: true },
      });
      if (!targetUser) {
        return res.status(404).json({ success: false, message: 'Пользователь не найден' });
      }

      const adjustResult = await prisma.$transaction(async (tx) => {
        return ReliabilityService.applyReliabilityDelta(tx, {
          userId: targetUserId,
          sourceType: 'ADMIN_ADJUST',
          delta,
          reason: `Корректировка администратором: ${reason}`,
          meta: { adjustedBy: req.user!.id },
        });
      });

      const updatedUser = await prisma.user.findUnique({
        where: { id: targetUserId },
        select: {
          reliability_score: true,
          games_attended: true,
          games_missed: true,
          late_cancels: true,
          lobby_cooldown_until: true,
        },
      });

      return res.json({
        success: true,
        message: 'Рейтинг надёжности обновлён',
        data: {
          ...formatUserReliabilityDto(updatedUser || {}),
          log: adjustResult.log,
        },
      });
    } catch (error: any) {
      console.error('[ReliabilityController.adminAdjustReliability]', error);
      return res.status(500).json({ success: false, message: error.message });
    }
  }
}
