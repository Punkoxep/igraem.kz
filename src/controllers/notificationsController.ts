import { Response } from 'express';
import { AuthenticatedRequest } from '../middlewares/authMiddleware';
import { NotificationService, validatePushEndpoint } from '../services/notificationService';
import { prisma } from '../config/prisma';
import { getPublicErrorMessage } from '../utils/errorHandler';

export class NotificationsController {
  /**
   * GET /api/v1/notifications/vapid-key
   * Returns public VAPID key for browser subscription
   */
  public static async getVapidKey(req: AuthenticatedRequest, res: Response) {
    try {
      const publicKey = NotificationService.getVapidPublicKey();
      return res.json({ success: true, publicKey });
    } catch (error: any) {
      return res.status(500).json({ success: false, message: error.message });
    }
  }

  /**
   * GET /api/v1/notifications/status
   * Returns notification preferences and subscription status for current user
   */
  public static async getStatus(req: AuthenticatedRequest, res: Response) {
    try {
      if (!req.user) return res.status(401).json({ success: false, message: 'Не авторизован' });

      const user = await prisma.user.findUnique({
        where: { id: req.user.id },
        select: {
          notify_30min: true,
          push_subscription: true,
          _count: { select: { pushSubscriptions: true } },
        },
      });

      return res.json({
        success: true,
        data: {
          notify_30min: user?.notify_30min ?? false,
          hasSubscription: Boolean((user?._count?.pushSubscriptions ?? 0) > 0 || user?.push_subscription),
        },
      });
    } catch (error: any) {
      return res.status(500).json({ success: false, message: error.message });
    }
  }

  /**
   * POST /api/v1/notifications/subscribe
   * Save Web Push subscription and reminder preference
   */
  public static async subscribe(req: AuthenticatedRequest, res: Response) {
    try {
      if (!req.user) return res.status(401).json({ success: false, message: 'Не авторизован' });

      const rawSub = req.body.subscription || req.body;
      const targetNotify = req.body.notify_30min !== undefined ? req.body.notify_30min : (req.body.notify30min !== undefined ? req.body.notify30min : true);

      if (!rawSub || (!rawSub.endpoint && !req.body.endpoint)) {
        return res.status(400).json({ success: false, message: 'Отсутствует объект subscription' });
      }

      const subscriptionObj = rawSub.endpoint ? rawSub : (req.body.endpoint ? req.body : rawSub);

      const endpointCheck = validatePushEndpoint(subscriptionObj?.endpoint);
      if (!endpointCheck.isValid) {
        return res.status(400).json({
          success: false,
          message: endpointCheck.error || 'Недопустимый endpoint Web Push',
        });
      }

      const updatedUser = await NotificationService.saveSubscription(req.user.id, subscriptionObj, targetNotify);

      return res.json({
        success: true,
        message: 'Подписка на Push-уведомления успешно сохранена',
        data: updatedUser,
      });
    } catch (error: any) {
      const status = typeof error?.statusCode === 'number' ? error.statusCode : 500;
      if (status >= 500) {
        console.error('[NotificationsController.subscribe]', error);
      }
      return res.status(status).json({
        success: false,
        message: status >= 500 ? getPublicErrorMessage(error) : error.message,
      });
    }
  }

  /**
   * POST /api/v1/notifications/unsubscribe
   * Remove push subscription and turn off notifications
   */
  public static async unsubscribe(req: AuthenticatedRequest, res: Response) {
    try {
      if (!req.user) return res.status(401).json({ success: false, message: 'Не авторизован' });

      const endpoint = req.body?.endpoint;

      // Delete specific endpoint or all user subscriptions
      if (endpoint) {
        await (prisma as any).pushSubscription.deleteMany({
          where: { endpoint, user_id: req.user.id },
        });
      } else {
        await (prisma as any).pushSubscription.deleteMany({
          where: { user_id: req.user.id },
        });
      }

      const updatedUser = await prisma.user.update({
        where: { id: req.user.id },
        data: {
          push_subscription: null,
          notify_30min: false,
        },
        select: {
          id: true,
          full_name: true,
          notify_30min: true,
          push_subscription: true,
        },
      });

      return res.json({
        success: true,
        message: 'Push-уведомления отключены',
        data: updatedUser,
      });
    } catch (error: any) {
      console.error('[NotificationsController.unsubscribe]', error);
      return res.status(500).json({ success: false, message: error.message });
    }
  }

  /**
   * POST /api/v1/notifications/toggle-reminders
   * Enable or disable 30-min reminders
   */
  public static async toggleReminders(req: AuthenticatedRequest, res: Response) {
    try {
      if (!req.user) return res.status(401).json({ success: false, message: 'Не авторизован' });

      const { enabled } = req.body;
      const targetEnabled = enabled === true || enabled === 'true';

      const updatedUser = await NotificationService.toggleReminders(req.user.id, targetEnabled);

      return res.json({
        success: true,
        message: targetEnabled ? 'Напоминания о бронях за 30 минут включены' : 'Напоминания о бронях отключены',
        data: updatedUser,
      });
    } catch (error: any) {
      return res.status(500).json({ success: false, message: error.message });
    }
  }

  /**
   * POST /api/v1/notifications/test-push
   * Send test push notification to verify browser/device reception
   */
  public static async sendTestPush(req: AuthenticatedRequest, res: Response) {
    try {
      if (!req.user) return res.status(401).json({ success: false, message: 'Не авторизован' });

      const result = await NotificationService.sendTestPush(req.user.id);

      if (!result.success) {
        if ((result as any).statusCode === 400 && !result.isExpired) {
          return res.status(400).json({
            success: false,
            isExpired: false,
            message: result.error || 'Недопустимый endpoint Web Push',
            data: result,
          });
        }
        return res.json({
          success: false,
          isExpired: result.isExpired ?? false,
          message: result.isExpired
            ? 'Подписка устарела. Выполняется автоматическое обновление...'
            : (result.error || 'Не удалось отправить Push-уведомление'),
          data: result,
        });
      }

      return res.json({
        success: true,
        message: 'Тестовое уведомление успешно отправлено в ваш браузер!',
        data: result,
      });
    } catch (error: any) {
      console.error('[NotificationsController.sendTestPush]', error.message || error);
      return res.json({
        success: false,
        isExpired: true,
        message: error.message || 'Ошибка отправки тестового уведомления',
      });
    }
  }
}
