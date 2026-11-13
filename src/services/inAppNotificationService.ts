import { prisma } from '../config/prisma';

export type NotificationType =
  | 'JOIN_REQUEST'
  | 'REQUEST_APPROVED'
  | 'REQUEST_REJECTED'
  | 'LOBBY_FULL'
  | 'VERIFY_GAME'
  | 'INVITE_JOINED'
  | 'CONFIRM_GAME_REMINDER';

export class InAppNotificationService {
  /**
   * Create single in-app notification
   */
  public static async createNotification(params: {
    userId: string;
    type: NotificationType;
    title: string;
    message: string;
    lobbyId?: string | null;
  }) {
    try {
      return await prisma.inAppNotification.create({
        data: {
          userId: params.userId,
          type: params.type,
          title: params.title,
          message: params.message,
          lobbyId: params.lobbyId || null,
        },
      });
    } catch (err: any) {
      console.warn('[InAppNotificationService.createNotification] Failed:', err.message);
      return null;
    }
  }

  /**
   * Broadcast notification to multiple users
   */
  public static async broadcastNotification(params: {
    userIds: string[];
    type: NotificationType;
    title: string;
    message: string;
    lobbyId?: string | null;
  }) {
    try {
      const distinctIds = Array.from(new Set(params.userIds.filter(Boolean)));
      if (distinctIds.length === 0) return [];

      const records = distinctIds.map((userId) => ({
        userId,
        type: params.type,
        title: params.title,
        message: params.message,
        lobbyId: params.lobbyId || null,
      }));

      return await prisma.inAppNotification.createMany({
        data: records,
      });
    } catch (err: any) {
      console.warn('[InAppNotificationService.broadcastNotification] Failed:', err.message);
      return null;
    }
  }
}
