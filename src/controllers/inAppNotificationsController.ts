import { Response } from 'express';
import { prisma } from '../config/prisma';
import { AuthenticatedRequest } from '../middlewares/authMiddleware';

export class InAppNotificationsController {
  /**
   * GET /api/notifications
   * List recent in-app notifications for authenticated user
   */
  public static async getMyNotifications(req: AuthenticatedRequest, res: Response) {
    try {
      if (!req.user) {
        return res.status(401).json({ success: false, message: 'Не авторизован' });
      }

      const notifications = await prisma.inAppNotification.findMany({
        where: { userId: req.user.id },
        orderBy: { createdAt: 'desc' },
        take: 50,
      });

      const unreadCount = await prisma.inAppNotification.count({
        where: {
          userId: req.user.id,
          isRead: false,
        },
      });

      return res.json({
        success: true,
        data: notifications,
        unreadCount,
      });
    } catch (err: any) {
      console.error('[InAppNotificationsController.getMyNotifications]', err);
      return res.status(500).json({ success: false, message: err.message });
    }
  }

  /**
   * PATCH /api/notifications/:id/read
   * Mark single notification as read
   */
  public static async markAsRead(req: AuthenticatedRequest, res: Response) {
    try {
      if (!req.user) {
        return res.status(401).json({ success: false, message: 'Не авторизован' });
      }

      const { id } = req.params;

      const updated = await prisma.inAppNotification.updateMany({
        where: {
          id,
          userId: req.user.id,
        },
        data: { isRead: true },
      });

      return res.json({
        success: true,
        message: 'Уведомление отмечено как прочитанное',
        data: updated,
      });
    } catch (err: any) {
      console.error('[InAppNotificationsController.markAsRead]', err);
      return res.status(500).json({ success: false, message: err.message });
    }
  }

  /**
   * PATCH /api/notifications/read-all
   * Mark all notifications as read for current user
   */
  public static async markAllAsRead(req: AuthenticatedRequest, res: Response) {
    try {
      if (!req.user) {
        return res.status(401).json({ success: false, message: 'Не авторизован' });
      }

      await prisma.inAppNotification.updateMany({
        where: {
          userId: req.user.id,
          isRead: false,
        },
        data: { isRead: true },
      });

      return res.json({
        success: true,
        message: 'Все уведомления отмечены как прочитанные',
      });
    } catch (err: any) {
      console.error('[InAppNotificationsController.markAllAsRead]', err);
      return res.status(500).json({ success: false, message: err.message });
    }
  }
}
