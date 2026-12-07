import { Response } from 'express';
import { prisma } from '../config/prisma';
import { AuthenticatedRequest, isAdmin } from '../middlewares/authMiddleware';
import { NotificationService } from '../services/notificationService';
import { sanitizeAndValidateInput } from '../utils/sanitize';
import { parsePagination } from '../utils/pagination';

export class IssuesController {
  /**
   * POST /api/v1/issues
   * Submit an issue report / complaint from user
   */
  static async createIssue(req: AuthenticatedRequest, res: Response) {
    try {
      if (!req.user) {
        return res.status(401).json({ success: false, message: 'Необходима авторизация' });
      }

      const { message, ground_id, groundId, booking_id, bookingId } = req.body;
      const targetGroundId = ground_id || groundId;
      const targetBookingId = booking_id || bookingId || null;

      const messageValidation = sanitizeAndValidateInput(message, {
        fieldName: 'Текст проблемы',
        required: true,
        minLength: 5,
        maxLength: 2000,
      });
      if (!messageValidation.isValid) {
        return res.status(400).json({
          success: false,
          message: messageValidation.error || 'Текст проблемы должен содержать минимум 5 символов',
        });
      }
      const cleanMessage = messageValidation.sanitized;

      // Resilient ground lookup
      let ground = null;
      if (targetGroundId) {
        ground = await prisma.ground.findUnique({ where: { id: targetGroundId } });
        if (!ground) {
          if (targetGroundId.includes('football')) {
            ground = await prisma.ground.findFirst({ where: { type: 'football' } });
          } else if (targetGroundId.includes('basketball')) {
            ground = await prisma.ground.findFirst({ where: { type: 'basketball' } });
          } else {
            ground = await prisma.ground.findFirst();
          }
        }
      }

      if (targetBookingId) {
        const targetBooking = await prisma.booking.findUnique({
          where: { id: targetBookingId },
          include: {
            guests: { where: { user_id: req.user.id, status: 'approved' } },
          },
        });

        if (!targetBooking) {
          return res.status(403).json({
            success: false,
            message: 'Вы не можете привязать обращение к несуществующему или чужому бронированию',
          });
        }

        const isOwnerOrGuest =
          isAdmin(req.user) ||
          targetBooking.host_user_id === req.user.id ||
          targetBooking.guests.length > 0;

        let isApprovedJoiner = isOwnerOrGuest;
        if (!isApprovedJoiner) {
          const joinFilters: any[] = [{ user_id: req.user.id }];
          if (req.user.iin) joinFilters.push({ user_iin: req.user.iin });
          if (req.user.phone_number) joinFilters.push({ user_phone: req.user.phone_number });

          const approvedReq = await prisma.joinRequest.findFirst({
            where: {
              booking_id: targetBookingId,
              status: { in: ['APPROVED', 'approved', 'ACCEPTED', 'accepted'] },
              OR: joinFilters,
            },
            select: { id: true },
          });
          isApprovedJoiner = Boolean(approvedReq);
        }

        if (!isApprovedJoiner) {
          return res.status(403).json({
            success: false,
            message: 'Вы не можете привязать обращение к чужому бронированию',
          });
        }

        if (!ground) {
          ground = await prisma.ground.findUnique({ where: { id: targetBooking.ground_id } });
        }
      }

      if (!ground) {
        ground = await prisma.ground.findFirst();
      }

      if (!ground) {
        return res.status(404).json({ success: false, message: 'Спортивная площадка не найдена' });
      }

      const issue = await prisma.issueReport.create({
        data: {
          user_id: req.user.id,
          ground_id: ground.id,
          booking_id: targetBookingId || null,
          message: cleanMessage,
          status: 'NEW',
        },
        include: {
          user: {
            select: { id: true, full_name: true, phone_number: true, iin: true },
          },
          ground: {
            select: { id: true, name: true, type: true, address: true },
          },
          booking: {
            select: { id: true, booking_date: true, start_time: true, end_time: true, status: true },
          },
        },
      });

      // Notify all admins about new issue (batched DB writes + multi-device push without N+1 queries)
      try {
        const admins = await prisma.user.findMany({
          where: {
            OR: [
              { role: { in: ['admin', 'superadmin', 'ADMIN', 'SUPERADMIN'] } },
              { roles: { hasSome: ['admin', 'superadmin', 'ADMIN', 'SUPERADMIN'] } },
            ],
          },
          select: {
            id: true,
            push_subscription: true,
            pushSubscriptions: {
              select: { endpoint: true, p256dh: true, auth: true },
            },
          },
        });

        if (admins.length > 0) {
          const previewText = `${cleanMessage.substring(0, 60)}${cleanMessage.length > 60 ? '...' : ''}`;
          await prisma.inAppNotification
            .createMany({
              data: admins.map((admin) => ({
                userId: admin.id,
                type: 'NEW_ISSUE',
                title: '⚠️ Новая жалоба от пользователя',
                message: `${req.user!.full_name || 'Пользователь'} оставил обращение по ${ground.name}: "${previewText}"`,
                issueId: issue.id,
              })),
            })
            .catch((nErr) => {
              console.warn('[IssuesController.createIssue] batch inAppNotification error:', nErr);
            });

          const pushPayload = {
            title: '⚠️ Новая жалоба | IGRAEM.KZ',
            body: `${ground.name}: ${cleanMessage.substring(0, 80)}`,
            data: { url: '/admin' },
          };

          await Promise.allSettled(
            admins.map((admin) =>
              NotificationService.sendPushToUserSubscriptions(admin, pushPayload)
            )
          );
        }
      } catch (adminNotifErr) {
        console.warn('[IssuesController.createIssue] Admin notification error:', adminNotifErr);
      }

      return res.status(201).json({
        success: true,
        message: 'Спасибо! Сообщение о проблеме отправлено администрации',
        data: issue,
      });
    } catch (error: any) {
      console.error('[IssuesController.createIssue error]', error);
      return res.status(500).json({
        success: false,
        message: error.message || 'Ошибка при сохранении сообщения о проблеме',
      });
    }
  }

  /**
   * GET /api/v1/admin/issues
   * List all issues for administrators
   */
  static async getAdminIssues(req: AuthenticatedRequest, res: Response) {
    try {
      const { status, ground_id, search } = req.query as {
        status?: string;
        ground_id?: string;
        search?: string;
      };
      const { page, limit, skip, take } = parsePagination(req.query, 50, 100);

      const whereClause: any = {};

      if (status && status !== 'ALL') {
        whereClause.status = status.toUpperCase();
      }

      if (ground_id && ground_id !== 'ALL') {
        whereClause.ground_id = ground_id;
      }

      if (search && search.trim()) {
        const s = search.trim();
        whereClause.OR = [
          { message: { contains: s, mode: 'insensitive' } },
          { user: { full_name: { contains: s, mode: 'insensitive' } } },
          { user: { phone_number: { contains: s, mode: 'insensitive' } } },
          { user: { iin: { contains: s, mode: 'insensitive' } } },
          { ground: { name: { contains: s, mode: 'insensitive' } } },
        ];
      }

      const [issues, filteredTotal, totalCount, newCount, inProgressCount, resolvedCount] = await Promise.all([
        prisma.issueReport.findMany({
          where: whereClause,
          include: {
            user: {
              select: { id: true, full_name: true, phone_number: true, iin: true },
            },
            ground: {
              select: { id: true, name: true, type: true, address: true },
            },
            booking: {
              select: { id: true, booking_date: true, start_time: true, end_time: true, status: true },
            },
          },
          orderBy: { created_at: 'desc' },
          skip,
          take,
        }),
        prisma.issueReport.count({ where: whereClause }),
        prisma.issueReport.count(),
        prisma.issueReport.count({ where: { status: 'NEW' } }),
        prisma.issueReport.count({ where: { status: 'IN_PROGRESS' } }),
        prisma.issueReport.count({ where: { status: 'RESOLVED' } }),
      ]);

      const formattedIssues = issues.map((iss) => ({
        id: iss.id,
        user_id: iss.user_id,
        user: iss.user
          ? {
              id: iss.user.id,
              full_name: iss.user.full_name,
              name: iss.user.full_name,
              phone_number: iss.user.phone_number,
              phone: iss.user.phone_number,
              iin: iss.user.iin,
            }
          : { id: '', full_name: 'Неизвестный', name: 'Неизвестный', phone_number: '—', phone: '—', iin: '—' },
        ground_id: iss.ground_id,
        ground: iss.ground
          ? {
              id: iss.ground.id,
              name: iss.ground.name,
              type: iss.ground.type,
              address: iss.ground.address,
            }
          : { id: '', name: 'Школа №11', type: 'general', address: 'Адрес не указан' },
        booking_id: iss.booking_id,
        booking: iss.booking || null,
        message: iss.message || '',
        status: iss.status || 'NEW',
        adminReply: iss.adminReply || null,
        repliedAt: iss.repliedAt || null,
        repliedById: iss.repliedById || null,
        replyReadByUser: iss.replyReadByUser ?? false,
        created_at: iss.created_at,
        createdAt: iss.created_at,
        updated_at: iss.updated_at,
        updatedAt: iss.updated_at,
      }));

      return res.status(200).json({
        success: true,
        total: filteredTotal,
        page,
        limit,
        data: formattedIssues,
        issues: formattedIssues,
        metrics: {
          total: totalCount,
          new: newCount,
          in_progress: inProgressCount,
          resolved: resolvedCount,
        },
      });
    } catch (error: any) {
      console.error('[IssuesController.getAdminIssues error]', error);
      return res.status(500).json({
        success: false,
        message: error.message || 'Ошибка получения списка жалоб',
      });
    }
  }

  /**
   * PATCH /api/v1/admin/issues/:id
   * Update issue status
   */
  static async updateAdminIssueStatus(req: AuthenticatedRequest, res: Response) {
    try {
      const { id } = req.params;
      const { status } = req.body;

      const validStatuses = ['NEW', 'IN_PROGRESS', 'RESOLVED'];
      const normalizedStatus = (status || '').toUpperCase();

      if (!validStatuses.includes(normalizedStatus)) {
        return res.status(400).json({
          success: false,
          message: 'Недопустимый статус. Разрешены: NEW, IN_PROGRESS, RESOLVED',
        });
      }

      const existing = await prisma.issueReport.findUnique({ where: { id } });
      if (!existing) {
        return res.status(404).json({ success: false, message: 'Запись жалобы не найдена' });
      }

      const updated = await prisma.issueReport.update({
        where: { id },
        data: { status: normalizedStatus },
        include: {
          user: {
            select: { id: true, full_name: true, phone_number: true, iin: true },
          },
          ground: {
            select: { id: true, name: true, type: true, address: true },
          },
          booking: {
            select: { id: true, booking_date: true, start_time: true, end_time: true, status: true },
          },
        },
      });

      return res.status(200).json({
        success: true,
        message: 'Статус проблемы успешно обновлен',
        data: updated,
      });
    } catch (error: any) {
      console.error('[IssuesController.updateAdminIssueStatus error]', error);
      return res.status(500).json({
        success: false,
        message: error.message || 'Ошибка обновления статуса проблемы',
      });
    }
  }

  /**
   * POST /api/admin/issues/:id/reply
   * POST /api/admin/reports/:id/reply
   * Administrator reply to issue report
   */
  static async replyToIssue(req: AuthenticatedRequest, res: Response) {
    try {
      if (!req.user) {
        return res.status(401).json({ success: false, message: 'Необходима авторизация' });
      }

      // RBAC check: only ADMIN or roles including 'admin'
      const userRoles = Array.isArray(req.user.roles)
        ? req.user.roles.map((r: string) => r.toLowerCase())
        : [(req.user.role || '').toLowerCase()];
      const isAdmin = userRoles.includes('admin') || userRoles.includes('superadmin');

      if (!isAdmin) {
        return res.status(403).json({
          success: false,
          message: 'Доступ запрещен: отвечать на обращения могут только администраторы',
        });
      }

      const { id } = req.params;
      const { replyText, status } = req.body;

      if (!replyText || typeof replyText !== 'string' || replyText.trim().length < 3) {
        return res.status(400).json({
          success: false,
          message: 'Текст ответа должен содержать минимум 3 символа',
        });
      }

      const existing = await prisma.issueReport.findUnique({
        where: { id },
        include: { user: true, ground: true },
      });

      if (!existing) {
        return res.status(404).json({ success: false, message: 'Обращение не найдено' });
      }

      let nextStatus = existing.status;
      if (status && status !== 'SAME') {
        const normalizedStatus = status.toUpperCase();
        if (['NEW', 'IN_PROGRESS', 'RESOLVED'].includes(normalizedStatus)) {
          nextStatus = normalizedStatus;
        }
      }

      const updated = await prisma.issueReport.update({
        where: { id },
        data: {
          adminReply: replyText.trim(),
          repliedAt: new Date(),
          repliedById: req.user.id,
          replyReadByUser: false,
          status: nextStatus,
        },
        include: {
          user: {
            select: { id: true, full_name: true, phone_number: true, iin: true },
          },
          ground: {
            select: { id: true, name: true, type: true, address: true },
          },
          booking: {
            select: { id: true, booking_date: true, start_time: true, end_time: true, status: true },
          },
        },
      });

      // Create inAppNotification for user
      try {
        const groundTitle = existing.ground?.name || 'площадке';
        await prisma.inAppNotification.create({
          data: {
            userId: existing.user_id,
            type: 'ISSUE_REPLY',
            title: '📩 Ответ на ваше обращение',
            message: `Администратор ответил по обращению касательно ${groundTitle}: "${replyText.trim().substring(0, 80)}${replyText.trim().length > 80 ? '...' : ''}"`,
            issueId: existing.id,
          },
        });
      } catch (notifErr) {
        console.warn('[IssuesController.replyToIssue] inAppNotification creation error:', notifErr);
      }

      // Web Push to user in try/catch
      try {
        await NotificationService.sendPushToUser(existing.user_id, {
          title: '📩 Ответ от администрации IGRAEM.KZ',
          body: `Администратор ответил на ваше обращение: "${replyText.trim().substring(0, 100)}"`,
          data: { url: '/profile', issueId: existing.id },
        });
      } catch (pushErr) {
        console.warn('[IssuesController.replyToIssue] Web Push error:', pushErr);
      }

      return res.status(200).json({
        success: true,
        message: 'Ответ успешно отправлен пользователю',
        data: updated,
      });
    } catch (error: any) {
      console.error('[IssuesController.replyToIssue error]', error);
      return res.status(500).json({
        success: false,
        message: error.message || 'Ошибка отправки ответа на обращение',
      });
    }
  }

  /**
   * GET /api/reports/unread-replies
   * GET /api/issues/unread-replies
   * Get unread replies for current user
   */
  static async getUnreadReplies(req: AuthenticatedRequest, res: Response) {
    try {
      if (!req.user) {
        return res.status(401).json({ success: false, message: 'Необходима авторизация' });
      }

      const unreadIssues = await prisma.issueReport.findMany({
        where: {
          user_id: req.user.id,
          adminReply: { not: null },
          replyReadByUser: false,
        },
        include: {
          ground: {
            select: { id: true, name: true, type: true, address: true },
          },
          booking: {
            select: { id: true, booking_date: true, start_time: true, end_time: true, status: true },
          },
        },
        orderBy: { repliedAt: 'desc' },
      });

      return res.status(200).json({
        success: true,
        data: unreadIssues,
      });
    } catch (error: any) {
      console.error('[IssuesController.getUnreadReplies error]', error);
      return res.status(500).json({
        success: false,
        message: error.message || 'Ошибка получения непрочитанных ответов',
      });
    }
  }

  /**
   * PATCH /api/reports/:id/mark-reply-read
   * PATCH /api/issues/:id/mark-reply-read
   * Mark admin reply as read by user
   */
  static async markReplyRead(req: AuthenticatedRequest, res: Response) {
    try {
      if (!req.user) {
        return res.status(401).json({ success: false, message: 'Необходима авторизация' });
      }

      const { id } = req.params;

      const issue = await prisma.issueReport.findUnique({ where: { id } });
      if (!issue) {
        return res.status(404).json({ success: false, message: 'Обращение не найдено' });
      }

      if (issue.user_id !== req.user.id) {
        return res.status(403).json({
          success: false,
          message: 'Доступ запрещен: вы не являетесь автором этого обращения',
        });
      }

      const updated = await prisma.issueReport.update({
        where: { id },
        data: { replyReadByUser: true },
      });

      return res.status(200).json({
        success: true,
        message: 'Ответ отмечен как прочитанный',
        data: updated,
      });
    } catch (error: any) {
      console.error('[IssuesController.markReplyRead error]', error);
      return res.status(500).json({
        success: false,
        message: error.message || 'Ошибка отметки ответа как прочитанного',
      });
    }
  }
}
