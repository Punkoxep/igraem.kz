/**
 * @file eventsController.ts
 * @description Публичный и пользовательский контроллер мероприятий: подача заявок, просмотр турниров и присоединение по инвайт-кодам.
 */

import { Request, Response } from 'express';
import { prisma } from '../config/prisma';
import { AuthenticatedRequest, isAdmin } from '../middlewares/authMiddleware';
import crypto from 'crypto';
import { sanitizePublicGround } from '../utils/dtoSanitizer';
import { validateSafeAssetUrl } from '../utils/sanitize';
import { getLocalDayBounds, normalizeBookingDate } from '../utils/dateUtils';

/**
 * Генерирует криптографически стойкий 8-символьный инвайт-код для турнира.
 * Формат: 8 hex-символов в верхнем регистре (например: "A1B2C3D4").
 * 
 * @returns {string} 8-значный инвайт-код
 */
function generateInviteCode(): string {
  return crypto.randomBytes(4).toString('hex').toUpperCase();
}

export class EventsController {
  /**
   * Подача публичной заявки на проведение спортивного мероприятия / турнира.
   * 
   * Бизнес-логика:
   * 1. В отличие от обычных броней, для мероприятий НЕ действует лимит в 3 часа,
   *    поскольку турниры могут длиться целый день (например, 10:00 - 18:00).
   * 2. Заявка создается в статусе `PENDING` и НЕ блокирует слот на площадке сразу,
   *    чтобы избежать спама и фиктивных блокировок. Слот блокируется только после
   *    прохождения модерации администратором (`status = APPROVED`).
   * 
   * @param {AuthenticatedRequest} req - Запрос с авторизованным организатором
   * @param {Response} res - Express-ответ с созданным мероприятием в статусе PENDING
   * @returns {Promise<Response>} JSON со статусом 201 Created или ошибкой валидации
   */
  public static async apply(req: AuthenticatedRequest, res: Response) {
    try {
      if (!req.user) {
        return res.status(401).json({ success: false, message: 'Не авторизован' });
      }

      const {
        title,
        organization,
        description,
        banner_url,
        logo_url,
        contact_name,
        contact_phone,
        ground_id,
        date,
        start_time,
        end_time,
      } = req.body;

      if (!title || !contact_name || !contact_phone || !ground_id || !date || !start_time || !end_time) {
        return res.status(400).json({
          success: false,
          message: 'Заполните все обязательные поля (название, контакты, площадка, дата, время начала и окончания)',
        });
      }

      // Проверяем существование площадки
      const ground = await prisma.ground.findUnique({
        where: { id: ground_id },
      });
      if (!ground) {
        return res.status(404).json({ success: false, message: 'Выбранная площадка не найдена' });
      }

      const bannerCheck = validateSafeAssetUrl(banner_url, 'URL обложки (banner_url)');
      if (!bannerCheck.isValid) {
        return res.status(400).json({ success: false, message: bannerCheck.error });
      }
      const logoCheck = validateSafeAssetUrl(logo_url, 'URL логотипа (logo_url)');
      if (!logoCheck.isValid) {
        return res.status(400).json({ success: false, message: logoCheck.error });
      }

      // Нормализация даты к часовому поясу Asia/Almaty (+05:00)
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

      const inviteCode = generateInviteCode();
      const organizerId = req.user?.id || (req.user as any)?.userId;
      if (!organizerId) {
        return res.status(401).json({ success: false, message: 'Не удалось определить идентификатор пользователя' });
      }

      const event = await prisma.event.create({
        data: {
          title: title.trim(),
          organization: organization ? organization.trim() : null,
          description: description ? description.trim() : null,
          banner_url: bannerCheck.sanitized,
          logo_url: logoCheck.sanitized,
          contact_name: contact_name.trim(),
          contact_phone: contact_phone.trim(),
          date: parsedDate,
          start_time: start_time.trim(),
          end_time: end_time.trim(),
          status: 'PENDING',
          invite_code: inviteCode,
          ground: { connect: { id: ground_id } },
          organizer: { connect: { id: organizerId } },
        },
        include: {
          ground: true,
          organizer: {
            select: { id: true, full_name: true, phone_number: true, email: true },
          },
        },
      });

      return res.status(201).json({
        success: true,
        message: 'Заявка на проведение мероприятия успешно создана и отправлена на модерацию',
        data: event,
      });
    } catch (error: any) {
      console.error('[EventsController.apply] Error:', error);
      return res.status(500).json({ success: false, message: error.message });
    }
  }

  /**
   * Получение списка утвержденных турниров на конкретной площадке на заданную дату.
   * Используется фронтендом для вывода информационного баннера в модалке площадки
   * и блокировки соответствующих слотов в сетке бронирования.
   * 
   * @param {Request} req - Запрос с params.groundId и query.date (YYYY-MM-DD)
   * @param {Response} res - Express-ответ со списком одобренных мероприятий
   * @returns {Promise<Response>} JSON со списком мероприятий
   */
  public static async getGroundEvents(req: AuthenticatedRequest, res: Response) {
    try {
      const { groundId } = req.params;
      const { date } = req.query;

      let dateFilter: any = {};
      if (date && typeof date === 'string') {
        const { startOfDay, endOfDay } = getLocalDayBounds(date);
        dateFilter = {
          date: {
            gte: startOfDay,
            lte: endOfDay,
          },
        };
      }

      const events = await prisma.event.findMany({
        where: {
          ground_id: groundId,
          status: 'APPROVED',
          ...dateFilter,
        },
        include: {
          ground: true,
          organizer: {
            select: { id: true, full_name: true, avatar_url: true },
          },
          participants: {
            include: {
              user: {
                select: { id: true, full_name: true, avatar_url: true },
              },
            },
          },
          _count: {
            select: { participants: true },
          },
        },
        orderBy: { start_time: 'asc' },
      });

      const callerId = req.user?.id;
      const callerIsAdmin = isAdmin(req.user);

      const sanitizedEvents = events.map((ev) => {
        const canSeePrivate = Boolean(req.user && (callerIsAdmin || ev.organizer_id === callerId));
        const { invite_code, ground, ...rest } = ev;
        return {
          ...rest,
          ...(canSeePrivate ? { invite_code } : {}),
          ground: sanitizePublicGround(ground),
        };
      });

      return res.json({ success: true, data: sanitizedEvents });
    } catch (error: any) {
      console.error('[EventsController.getGroundEvents] Error:', error);
      return res.status(500).json({ success: false, message: error.message });
    }
  }

  /**
   * Получение всех одобренных мероприятий по всем площадкам (опционально с фильтром по дате).
   * Используется глобальной картой и фильтром для отображения турнирных меток.
   * 
   * @param {Request} req - Запрос с query.date (YYYY-MM-DD)
   * @param {Response} res - Express-ответ со списком мероприятий
   * @returns {Promise<Response>} JSON массив подтвержденных событий
   */
  public static async getApprovedEvents(req: AuthenticatedRequest, res: Response) {
    try {
      const { date } = req.query;

      let dateFilter: any = {};
      if (date && typeof date === 'string') {
        const { startOfDay, endOfDay } = getLocalDayBounds(date);
        dateFilter = {
          date: {
            gte: startOfDay,
            lte: endOfDay,
          },
        };
      }

      const events = await prisma.event.findMany({
        where: {
          status: 'APPROVED',
          ...dateFilter,
        },
        include: {
          ground: true,
          _count: {
            select: { participants: true },
          },
        },
        orderBy: { start_time: 'asc' },
      });

      const callerId = req.user?.id;
      const callerIsAdmin = isAdmin(req.user);

      const sanitizedEvents = events.map((ev) => {
        const canSeePrivate = Boolean(req.user && (callerIsAdmin || ev.organizer_id === callerId));
        const { invite_code, ground, ...rest } = ev;
        return {
          ...rest,
          ...(canSeePrivate ? { invite_code } : {}),
          ground: sanitizePublicGround(ground),
        };
      });

      return res.json({ success: true, data: sanitizedEvents });
    } catch (error: any) {
      console.error('[EventsController.getApprovedEvents] Error:', error);
      return res.status(500).json({ success: false, message: error.message });
    }
  }

  /**
   * Получение детальной карточки мероприятия по его идентификатору (UUID).
   * Включает данные организатора, площадки и список подтвержденных участников.
   * 
   * @param {Request} req - Запрос с params.id
   * @param {Response} res - Express-ответ с объектом мероприятия
   * @returns {Promise<Response>} JSON объект события или 404
   */
  public static async getById(req: AuthenticatedRequest, res: Response) {
    try {
      const { id } = req.params;

      const event = await prisma.event.findUnique({
        where: { id },
        include: {
          ground: true,
          organizer: {
            select: { id: true, full_name: true, phone_number: true, avatar_url: true },
          },
          participants: {
            include: {
              user: {
                select: { id: true, full_name: true, phone_number: true, avatar_url: true },
              },
            },
            orderBy: { joined_at: 'asc' },
          },
          _count: {
            select: { participants: true },
          },
        },
      });

      if (!event) {
        return res.status(404).json({ success: false, message: 'Мероприятие не найдено' });
      }

      const canSeePrivate = Boolean(
        req.user && (isAdmin(req.user) || event.organizer_id === req.user.id)
      );
      const { invite_code, ground, organizer, participants, ...rest } = event;

      const sanitizedEvent = {
        ...rest,
        ...(canSeePrivate ? { invite_code } : {}),
        ground: sanitizePublicGround(ground),
        organizer: organizer
          ? {
              id: organizer.id,
              full_name: organizer.full_name,
              avatar_url: organizer.avatar_url,
              ...(canSeePrivate ? { phone_number: organizer.phone_number } : {}),
            }
          : null,
        participants: participants.map((p) => ({
          ...p,
          user: p.user
            ? {
                id: p.user.id,
                full_name: p.user.full_name,
                avatar_url: p.user.avatar_url,
                ...(canSeePrivate ? { phone_number: p.user.phone_number } : {}),
              }
            : null,
        })),
      };

      return res.json({ success: true, data: sanitizedEvent });
    } catch (error: any) {
      console.error('[EventsController.getById] Error:', error);
      return res.status(500).json({ success: false, message: error.message });
    }
  }

  /**
   * Присоединение пользователя к мероприятию по закрытому инвайт-коду.
   * 
   * Архитектурное решение:
   * В отличие от обычного матчмейкинга, здесь не создается тикет JoinRequest — 
   * ввод корректного инвайт-кода сразу добавляет пользователя в таблицу
   * `EventParticipant` методом upsert, так как код выдается лично организатором.
   * 
   * @param {AuthenticatedRequest} req - Запрос с params.id и body.code (или invite_code)
   * @param {Response} res - Express-ответ с подтверждением участия
   * @returns {Promise<Response>} JSON с записью участника
   */
  public static async join(req: AuthenticatedRequest, res: Response) {
    try {
      if (!req.user) {
        return res.status(401).json({ success: false, message: 'Не авторизован' });
      }

      const { id } = req.params;
      const code = (req.body.code || req.body.invite_code || req.query.code || '').toString().trim();

      const event = await prisma.event.findUnique({
        where: { id },
      });

      if (!event) {
        return res.status(404).json({ success: false, message: 'Мероприятие не найдено' });
      }

      // Проверка совпадения инвайт-кода без учета регистра
      if (!code || event.invite_code.toUpperCase() !== code.toUpperCase()) {
        return res.status(400).json({ success: false, message: 'Неверный код приглашения' });
      }

      // Организатор уже имеет статус создателя и не дублируется в списке участников
      if (event.organizer_id === req.user.id) {
        return res.json({
          success: true,
          message: 'Вы являетесь организатором этого мероприятия',
          data: { isOrganizer: true },
        });
      }

      // Добавление в состав участников через upsert во избежание дубликатов
      const participant = await prisma.eventParticipant.upsert({
        where: {
          event_id_user_id: {
            event_id: id,
            user_id: req.user.id,
          },
        },
        update: {},
        create: {
          event_id: id,
          user_id: req.user.id,
        },
        include: {
          user: {
            select: { id: true, full_name: true, avatar_url: true },
          },
        },
      });

      return res.json({
        success: true,
        message: 'Вы успешно вступили в турнир!',
        data: participant,
      });
    } catch (error: any) {
      console.error('[EventsController.join] Error:', error);
      return res.status(500).json({ success: false, message: error.message });
    }
  }

  /**
   * Получение списка мероприятий, организованных текущим авторизованным пользователем.
   * 
   * @param {AuthenticatedRequest} req - Запрос с авторизованным пользователем
   * @param {Response} res - Express-ответ со списком мероприятий
   * @returns {Promise<Response>} JSON массив организованных событий
   */
  public static async getMyOrganized(req: AuthenticatedRequest, res: Response) {
    try {
      if (!req.user) {
        return res.status(401).json({ success: false, message: 'Не авторизован' });
      }

      const events = await prisma.event.findMany({
        where: {
          organizer_id: req.user.id,
        },
        include: {
          ground: true,
          participants: {
            include: {
              user: {
                select: { id: true, full_name: true, avatar_url: true },
              },
            },
          },
          _count: {
            select: { participants: true },
          },
        },
        orderBy: { date: 'desc' },
      });

      return res.json({ success: true, data: events });
    } catch (error: any) {
      console.error('[EventsController.getMyOrganized] Error:', error);
      return res.status(500).json({ success: false, message: error.message });
    }
  }

  /**
   * Получение списка мероприятий, в которых текущий пользователь состоит участником.
   * 
   * @param {AuthenticatedRequest} req - Запрос с авторизованным пользователем
   * @param {Response} res - Express-ответ с турнирами участия
   * @returns {Promise<Response>} JSON массив турниров
   */
  public static async getMyParticipating(req: AuthenticatedRequest, res: Response) {
    try {
      if (!req.user) {
        return res.status(401).json({ success: false, message: 'Не авторизован' });
      }

      const participations = await prisma.eventParticipant.findMany({
        where: {
          user_id: req.user.id,
        },
        include: {
          event: {
            include: {
              ground: true,
              organizer: {
                select: { id: true, full_name: true, avatar_url: true },
              },
              _count: {
                select: { participants: true },
              },
            },
          },
        },
        orderBy: { joined_at: 'desc' },
      });

      const events = participations.map((p) => p.event);

      return res.json({ success: true, data: events });
    } catch (error: any) {
      console.error('[EventsController.getMyParticipating] Error:', error);
      return res.status(500).json({ success: false, message: error.message });
    }
  }
}
