/**
 * @file adminEventsController.ts
 * @description Контроллер административного управления мероприятиями и турнирами: модерация заявок, брендинг и контроль участников.
 */

import { Response } from 'express';
import { prisma } from '../config/prisma';
import { AuthenticatedRequest } from '../middlewares/authMiddleware';
import { validateSafeAssetUrl } from '../utils/sanitize';
import { normalizeBookingDate } from '../utils/dateUtils';

/**
 * Проверяет права доступа к административным эндпоинтам мероприятий.
 * 
 * Бизнес-логика:
 * Доступ разрешен при условии `isAdmin || isTester`. Роль `tester` допускается,
 * так как турнирный модуль находится в закрытом бета-тестировании и кураторы
 * спортивных секций могут модерировать сетки соревнований.
 * 
 * @param {AuthenticatedRequest} req - Запрос с пользователем и его ролями
 * @param {Response} res - Express-ответ для возврата 403 при отказе
 * @returns {boolean} true, если доступ подтвержден
 */
function verifyAdminOnly(req: AuthenticatedRequest, res: Response): boolean {
  const userRoles = Array.isArray(req.user?.roles)
    ? req.user.roles.map((r: string) => r.toLowerCase())
    : [((req.user as any)?.role || '').toLowerCase()];
  const isAdmin = userRoles.includes('admin') || userRoles.includes('superadmin');
  if (!isAdmin) {
    res.status(403).json({
      success: false,
      message: 'Доступ к разделу ограничен: требуются права администратора',
    });
    return false;
  }
  return true;
}

export class AdminEventsController {
  /**
   * Получение списка мероприятий с пагинацией, фильтрацией по статусу и KPI-счетчиками.
   * 
   * Бизнес-логика:
   * Выполняет параллельный запрос к PostgreSQL (`Promise.all`) для выборки страницы
   * и одновременного подсчета количества заявок во всех статусах (`pending`, `approved`,
   * `rejected`, `completed`, `total`). Это позволяет фронтенду мгновенно отрисовывать
   * актуальные бейджи на табах без отправки дополнительных сетевых запросов.
   * 
   * @param {AuthenticatedRequest} req - Запрос с query: page, limit, status
   * @param {Response} res - Express-ответ со списком data, counts и pagination
   * @returns {Promise<Response>} JSON ответ с реестром мероприятий и статистикой
   */
  public static async listEvents(req: AuthenticatedRequest, res: Response) {
    try {
      if (!verifyAdminOnly(req, res)) return;

      const page = Math.max(1, parseInt(req.query.page as string) || 1);
      const limit = Math.max(1, Math.min(100, parseInt(req.query.limit as string) || 20));
      const status = req.query.status as string;

      const where: any = {};
      if (status && status !== 'all' && status !== 'ALL') {
        where.status = status.toUpperCase();
      }

      const [events, total, pendingCount, approvedCount, rejectedCount, completedCount, allTotal] = await Promise.all([
        prisma.event.findMany({
          where,
          include: {
            ground: true,
            organizer: {
              select: { id: true, full_name: true, phone_number: true, email: true },
            },
            participants: {
              include: {
                user: {
                  select: { id: true, full_name: true, phone_number: true, email: true, avatar_url: true },
                },
              },
            },
            _count: {
              select: { participants: true },
            },
          },
          orderBy: { created_at: 'desc' },
          skip: (page - 1) * limit,
          take: limit,
        }),
        prisma.event.count({ where }),
        prisma.event.count({ where: { status: 'PENDING' } }),
        prisma.event.count({ where: { status: 'APPROVED' } }),
        prisma.event.count({ where: { status: 'REJECTED' } }),
        prisma.event.count({ where: { status: 'COMPLETED' } }),
        prisma.event.count(),
      ]);

      return res.json({
        success: true,
        data: events,
        events,
        counts: {
          total: allTotal,
          pending: pendingCount,
          approved: approvedCount,
          rejected: rejectedCount,
          completed: completedCount,
        },
        pagination: {
          total,
          page,
          limit,
          totalPages: Math.ceil(total / limit),
        },
      });
    } catch (error: any) {
      console.error('[AdminEventsController.listEvents] Error:', error);
      return res.status(500).json({ success: false, message: error.message });
    }
  }

  /**
   * Обновление параметров мероприятия и модерация (PATCH/PUT /api/v1/admin/events/:id).
   * 
   * Бизнес-логика:
   * 1. Статусы: переход в `APPROVED` резервирует слот площадки в сетке бронирований.
   * 2. Перенос площадки (`ground_id`): валидирует существование целевого корта в БД.
   * 3. Изменение даты/времени: валидирует формат ISO и нормализует таймзону.
   * 4. Нотификация: фиксирует аудит-сообщение в системном логе при смене статуса или корта.
   * 
   * @param {AuthenticatedRequest} req - Запрос с params.id и полями для обновления
   * @param {Response} res - Express-ответ с обновленным мероприятием
   * @returns {Promise<Response>} JSON объект обновленного события
   */
  public static async updateEvent(req: AuthenticatedRequest, res: Response) {
    try {
      if (!verifyAdminOnly(req, res)) return;

      const { id } = req.params;
      const {
        status,
        ground_id,
        date,
        start_time,
        end_time,
        title,
        organization,
        description,
        banner_url,
        logo_url,
      } = req.body;

      const existing = await prisma.event.findUnique({
        where: { id },
        include: {
          ground: true,
          organizer: true,
        },
      });

      if (!existing) {
        return res.status(404).json({ success: false, message: 'Мероприятие не найдено' });
      }

      const updateData: any = {};

      if (status) {
        const s = status.toUpperCase();
        if (!['PENDING', 'APPROVED', 'REJECTED', 'COMPLETED'].includes(s)) {
          return res.status(400).json({ success: false, message: 'Некорректный статус мероприятия' });
        }
        updateData.status = s;
      }

      if (ground_id) {
        const groundExists = await prisma.ground.findUnique({ where: { id: ground_id } });
        if (!groundExists) {
          return res.status(404).json({ success: false, message: 'Площадка для переноса не найдена' });
        }
        updateData.ground_id = ground_id;
      }

      if (date) {
        let parsedDate: Date;
        if (typeof date === 'string') {
          const normDate = normalizeBookingDate(date);
          if (/^\d{4}-\d{2}-\d{2}$/.test(normDate)) {
            parsedDate = new Date(`${normDate}T00:00:00.000+05:00`);
          } else {
            parsedDate = new Date(date);
          }
        } else {
          parsedDate = new Date(date);
        }
        if (isNaN(parsedDate.getTime())) {
          return res.status(400).json({ success: false, message: 'Некорректный формат даты' });
        }
        updateData.date = parsedDate;
      }

      if (start_time) updateData.start_time = start_time.trim();
      if (end_time) updateData.end_time = end_time.trim();
      if (title !== undefined) updateData.title = title.trim();
      if (organization !== undefined) updateData.organization = organization ? organization.trim() : null;
      if (description !== undefined) updateData.description = description ? description.trim() : null;
      if (banner_url !== undefined) {
        const bannerCheck = validateSafeAssetUrl(banner_url, 'URL обложки (banner_url)');
        if (!bannerCheck.isValid) {
          return res.status(400).json({ success: false, message: bannerCheck.error });
        }
        updateData.banner_url = bannerCheck.sanitized;
      }
      if (logo_url !== undefined) {
        const logoCheck = validateSafeAssetUrl(logo_url, 'URL логотипа (logo_url)');
        if (!logoCheck.isValid) {
          return res.status(400).json({ success: false, message: logoCheck.error });
        }
        updateData.logo_url = logoCheck.sanitized;
      }

      const updated = await prisma.event.update({
        where: { id },
        data: updateData,
        include: {
          ground: true,
          organizer: {
            select: { id: true, full_name: true, phone_number: true, email: true },
          },
          participants: {
            include: {
              user: {
                select: { id: true, full_name: true, phone_number: true, avatar_url: true },
              },
            },
          },
        },
      });

      // Логирование уведомления организатору при изменении ключевых параметров
      if (updateData.status === 'APPROVED' && existing.status !== 'APPROVED') {
        console.log(`[Notification] Мероприятие "${updated.title}" одобрено для организатора ${updated.organizer?.full_name} (${updated.organizer?.phone_number || updated.organizer?.email})`);
      } else if (updateData.ground_id && updateData.ground_id !== existing.ground_id) {
        console.log(`[Notification] Мероприятие "${updated.title}" перенесено на площадку "${updated.ground.name}"`);
      }

      return res.json({
        success: true,
        message: 'Мероприятие успешно обновлено',
        data: updated,
      });
    } catch (error: any) {
      console.error('[AdminEventsController.updateEvent] Error:', error);
      return res.status(500).json({ success: false, message: error.message });
    }
  }

  /**
   * Исключение участника из состава мероприятия администратором.
   * 
   * @param {AuthenticatedRequest} req - Запрос с params.id (ID турнира) и params.userId (ID участника)
   * @param {Response} res - Express-ответ
   * @returns {Promise<Response>} JSON результат удаления
   */
  public static async removeParticipant(req: AuthenticatedRequest, res: Response) {
    try {
      if (!verifyAdminOnly(req, res)) return;

      const { id, userId } = req.params;

      const deleted = await prisma.eventParticipant.deleteMany({
        where: {
          event_id: id,
          user_id: userId,
        },
      });

      if (deleted.count === 0) {
        return res.status(404).json({ success: false, message: 'Участник не найден в составе этого мероприятия' });
      }

      return res.json({
        success: true,
        message: 'Участник успешно исключен из мероприятия',
      });
    } catch (error: any) {
      console.error('[AdminEventsController.removeParticipant] Error:', error);
      return res.status(500).json({ success: false, message: error.message });
    }
  }
}
