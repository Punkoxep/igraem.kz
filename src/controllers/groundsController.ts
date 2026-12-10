import { Request, Response } from 'express';
import { prisma } from '../config/prisma';
import { v4 as uuidv4 } from 'uuid';
import {
  getLocalNow,
  getLocalDateString,
  getLocalDayOfWeek,
  isSchoolDayForMode,
} from '../utils/dateUtils';
import { AuthenticatedRequest, isAdmin } from '../middlewares/authMiddleware';
import { sanitizePublicGround } from '../utils/dtoSanitizer';
import { TTLockService, TTLockCloudUnavailableError } from '../services/ttlockService';

const VALID_GROUND_STATUSES = new Set(['STAGING', 'ACTIVE', 'MAINTENANCE']);

function buildCityFilter(cleanCityId: string, cleanCity: string) {
  if (cleanCityId) {
    return { city_id: cleanCityId };
  }
  if (!cleanCity) {
    return {};
  }
  return {
    OR: [
      { city: { contains: cleanCity, mode: 'insensitive' as const } },
      { address: { contains: cleanCity, mode: 'insensitive' as const } },
      { cityRef: { name: { contains: cleanCity, mode: 'insensitive' as const } } },
      { cityRef: { slug: { contains: cleanCity, mode: 'insensitive' as const } } },
    ],
  };
}

export class GroundsController {
  /**
   * Получение полного каталога спортивных площадок с агрегацией рейтинга и занятых слотов.
   * 
   * @param {Request} req - Express-запрос
   * @param {Response} res - Express-ответ со списком площадок
   * @returns {Promise<Response>} JSON массив площадок с полями rating, reviews_count и occupied_slots
   */
  public static async getAllGrounds(req: Request, res: Response) {
    try {
      const { city, cityId, sport } = req.query as { city?: string; cityId?: string; sport?: string };
      const cleanCity = typeof city === 'string' ? city.trim() : '';
      const cleanCityId = typeof cityId === 'string' ? cityId.trim() : '';
      const cleanSport = typeof sport === 'string' ? sport.trim() : '';
      const yesterdayDateStr = getLocalDateString(new Date(Date.now() - 24 * 60 * 60 * 1000));

      const grounds = await prisma.ground.findMany({
        where: {
          status: 'ACTIVE',
          ...(cleanSport && cleanSport !== 'all' ? { type: { equals: cleanSport, mode: 'insensitive' } } : {}),
          ...buildCityFilter(cleanCityId, cleanCity),
        },
        include: {
          cityRef: {
            select: { id: true, slug: true, name: true, center_lat: true, center_lng: true, default_zoom: true, timezone: true },
          },
          gateways: true,
          reviews: true,
          bookings: {
            where: {
              booking_date: { gte: yesterdayDateStr },
              status: { in: ['confirmed', 'active', 'upcoming', 'CONFIRMED', 'ACTIVE', 'UPCOMING', 'pending', 'PENDING'] },
            },
            select: {
              id: true,
              booking_date: true,
              start_time: true,
              end_time: true,
            },
          },
        },
        orderBy: { created_at: 'desc' },
      });

      const formattedGrounds = grounds.map((g: any) => {
        const totalReviews = g.reviews ? g.reviews.length : 0;
        const avgRating = totalReviews > 0
          ? Number((g.reviews.reduce((acc: number, r: any) => acc + r.rating, 0) / totalReviews).toFixed(1))
          : 0.0;

        return sanitizePublicGround({
          ...g,
          city: g.city || g.cityRef?.name || 'Темиртау',
          rating: avgRating,
          reviews_count: totalReviews,
          occupied_slots: g.bookings || [],
        });
      });

      return res.json({
        success: true,
        data: formattedGrounds,
      });
    } catch (error: any) {
      return res.status(500).json({ success: false, message: error.message });
    }
  }

  /**
   * Полный каталог площадок для административной панели (включая все статусы STAGING/ACTIVE/MAINTENANCE, QR и TTLock метаданные).
   * @route GET /api/v1/admin/grounds?status=...&cityId=...
   * @access Private (Admin)
   */
  public static async getAdminGrounds(req: Request, res: Response) {
    try {
      const yesterdayDateStr = getLocalDateString(new Date(Date.now() - 24 * 60 * 60 * 1000));
      const rawStatus = typeof req.query.status === 'string' ? req.query.status.trim().toUpperCase() : '';
      const rawCityId = typeof req.query.cityId === 'string' ? req.query.cityId.trim() : '';

      if (rawStatus && !VALID_GROUND_STATUSES.has(rawStatus)) {
        return res.status(400).json({ success: false, message: 'Допустимые статусы: STAGING, ACTIVE, MAINTENANCE' });
      }

      const grounds = await prisma.ground.findMany({
        where: {
          ...(rawStatus ? { status: rawStatus } : {}),
          ...(rawCityId ? { city_id: rawCityId } : {}),
        },
        include: {
          cityRef: {
            select: { id: true, slug: true, name: true, center_lat: true, center_lng: true, default_zoom: true, timezone: true },
          },
          gateways: true,
          reviews: true,
          bookings: {
            where: {
              booking_date: { gte: yesterdayDateStr },
              status: { in: ['confirmed', 'active', 'upcoming', 'CONFIRMED', 'ACTIVE', 'UPCOMING', 'pending', 'PENDING'] },
            },
            select: {
              id: true,
              booking_date: true,
              start_time: true,
              end_time: true,
            },
          },
        },
        orderBy: { created_at: 'desc' },
      });

      const formattedGrounds = grounds.map((g: any) => {
        const totalReviews = g.reviews ? g.reviews.length : 0;
        const avgRating = totalReviews > 0
          ? Number((g.reviews.reduce((acc: number, r: any) => acc + r.rating, 0) / totalReviews).toFixed(1))
          : 0.0;

        return {
          ...g,
          city: g.city || g.cityRef?.name || 'Темиртау',
          rating: avgRating,
          reviews_count: totalReviews,
          occupied_slots: g.bookings || [],
        };
      });

      return res.json({
        success: true,
        data: formattedGrounds,
      });
    } catch (error: any) {
      return res.status(500).json({ success: false, message: error.message });
    }
  }

  /**
   * Фильтрация и поиск доступных площадок по дате, времени слотов и типу спорта.
   * 
   * Ключевая бизнес-логика:
   * 1. Нормализация даты: преобразует пользовательские значения ('Сегодня', 'Завтра', DD.MM.YYYY)
   *    к формату ISO `YYYY-MM-DD` с учетом часового пояса `Asia/Almaty`.
   * 2. Частичное совпадение слотов (Partial Slot Match / OR-условие):
   *    Если пользователь выбрал диапазон слотов (например, 18:00-19:00, 19:00-20:00), корт
   *    считается доступным, если свободен ХОТЯ БЫ ОДИН слот из выбранных.
   *    Возвращает `match_type: 'full' | 'partial' | 'none'`, `free_slots_count` и `requested_slots_count`.
   * 3. Школьный календарь (School Hours / Passage Mode):
   *    Блокирует слоты на школьных кортах в интервале школьных часов (08:00 - 17:00) в будние дни,
   *    но открывает их в выходные или в режиме каникул (`VACATION` / `КАНИКУЛЫ`).
   * 
   * @param {Request} req - Express-запрос с query: date, slots, sport, city
   * @param {Response} res - Express-ответ со списками availableGroundIds, data и статистикой
   * @returns {Promise<Response>} JSON ответ с отфильтрованными площадками
   */
  public static async getAvailableGrounds(req: Request, res: Response) {
    try {
      const { date, slots, sport, city, cityId } = req.query as {
        date?: string;
        slots?: string | string[];
        sport?: string;
        city?: string;
        cityId?: string;
      };

      // 1. Normalize Date to YYYY-MM-DD
      const { dateStr: todayDateStr } = getLocalNow();
      let normalizedDate = todayDateStr;

      if (date) {
        const rawDate = String(date).trim();
        if (rawDate === 'Сегодня' || rawDate.toLowerCase() === 'today') {
          normalizedDate = todayDateStr;
        } else if (rawDate === 'Завтра' || rawDate.toLowerCase() === 'tomorrow') {
          normalizedDate = getLocalDateString(new Date(Date.now() + 24 * 60 * 60 * 1000));
        } else if (/^\d{4}-\d{2}-\d{2}$/.test(rawDate)) {
          normalizedDate = rawDate;
        } else if (/^\d{2}\.\d{2}\.\d{4}$/.test(rawDate)) {
          const [d, m, y] = rawDate.split('.');
          normalizedDate = `${y}-${m}-${d}`;
        } else if (/^\d{2}\/\d{2}\/\d{4}$/.test(rawDate)) {
          const [d, m, y] = rawDate.split('/');
          normalizedDate = `${y}-${m}-${d}`;
        } else {
          const parsed = new Date(rawDate);
          if (!isNaN(parsed.getTime())) {
            normalizedDate = getLocalDateString(parsed);
          }
        }
      }

      // 2. Normalize requested slots
      let rawSlotsList: string[] = [];
      if (Array.isArray(slots)) {
        rawSlotsList = slots.map(String);
      } else if (typeof slots === 'string' && slots.trim()) {
        rawSlotsList = slots.split(',').map((s) => s.trim()).filter(Boolean);
      }

      const toMinutes = (timeStr: string) => {
        const [h, m] = (timeStr || '00:00').split(':').map(Number);
        return (h || 0) * 60 + (m || 0);
      };

      const parsedSlots = rawSlotsList.map((slotStr) => {
        const parts = slotStr.split(/[-–—]/).map((p) => p.trim());
        const sTime = parts[0] || '08:00';
        const eTime = parts[1] || '09:00';
        return {
          original: slotStr,
          startTime: sTime,
          endTime: eTime,
          sMin: toMinutes(sTime),
          eMin: toMinutes(eTime),
        };
      });

      const cleanCity = typeof city === 'string' ? city.trim() : '';
      const cleanCityId = typeof cityId === 'string' ? cityId.trim() : '';

      // 3. Query ONLY ACTIVE grounds and bookings on selected date
      const grounds = await prisma.ground.findMany({
        where: {
          status: 'ACTIVE',
          ...(sport && sport !== 'all' ? { type: { equals: sport, mode: 'insensitive' } } : {}),
          ...buildCityFilter(cleanCityId, cleanCity),
        },
        include: {
          cityRef: {
            select: { id: true, slug: true, name: true },
          },
          gateways: true,
          reviews: true,
          bookings: {
            where: {
              booking_date: normalizedDate,
              status: { in: ['confirmed', 'active', 'upcoming', 'CONFIRMED', 'ACTIVE', 'UPCOMING', 'pending', 'PENDING'] },
            },
            select: {
              id: true,
              booking_date: true,
              start_time: true,
              end_time: true,
              status: true,
            },
          },
        },
        orderBy: { created_at: 'desc' },
      });

      // 4. Calculate day of week for school schedule check (Asia/Almaty +05:00)
      const dayOfWeek = getLocalDayOfWeek(normalizedDate);

      // 5. Evaluate availability for each ground
      const availableGrounds: any[] = [];
      const unavailableGrounds: any[] = [];

      for (const g of grounds) {
        const isSchoolCourt = g.is_school_court !== false || g.name.toLowerCase().includes('школ');
        const schoolHoursStart = g.school_hours_start || '08:00';
        const schoolHoursEnd = g.school_hours_end || '17:00';
        const schoolDaysMode = (g.school_days || '5-day').toUpperCase();

        const schoolStartMin = toMinutes(schoolHoursStart);
        const schoolEndMin = toMinutes(schoolHoursEnd);

        const isSchoolDay = isSchoolCourt ? isSchoolDayForMode(dayOfWeek, schoolDaysMode) : false;

        const freeSlots: string[] = [];
        const busySlots: { slot: string; reason: string }[] = [];

        if (parsedSlots.length > 0) {
          for (const slot of parsedSlots) {
            // Check school hours conflict
            const isSchoolConflict = isSchoolCourt && isSchoolDay && (slot.sMin < schoolEndMin && slot.eMin > schoolStartMin);
            if (isSchoolConflict) {
              busySlots.push({
                slot: slot.original,
                reason: `Учебные часы (${schoolHoursStart} - ${schoolHoursEnd})`,
              });
              continue;
            }

            // Check booking conflict
            const bookingConflict = g.bookings.find(
              (b) => slot.sMin < toMinutes(b.end_time) && slot.eMin > toMinutes(b.start_time)
            );
            if (bookingConflict) {
              busySlots.push({
                slot: slot.original,
                reason: `Занято бронированием (${bookingConflict.start_time} - ${bookingConflict.end_time})`,
              });
              continue;
            }

            freeSlots.push(slot.original);
          }
        }

        // Partial match condition (OR / Intersect):
        // If slots are specified: ground is available if AT LEAST ONE slot is free
        // If no slots specified: ground is available
        const isGroundAvailable = parsedSlots.length === 0 || freeSlots.length > 0;
        const matchType: 'full' | 'partial' | 'none' =
          parsedSlots.length === 0
            ? 'full'
            : freeSlots.length === parsedSlots.length
            ? 'full'
            : freeSlots.length > 0
            ? 'partial'
            : 'none';

        const totalReviews = g.reviews ? g.reviews.length : 0;
        const avgRating = totalReviews > 0
          ? Number((g.reviews.reduce((acc: number, r: any) => acc + r.rating, 0) / totalReviews).toFixed(1))
          : 0.0;

        const formatted = sanitizePublicGround({
          ...g,
          rating: avgRating,
          reviews_count: totalReviews,
          occupied_slots: g.bookings || [],
          is_available_for_filter: isGroundAvailable,
          match_type: matchType,
          free_slots: freeSlots,
          free_slots_count: freeSlots.length,
          requested_slots_count: parsedSlots.length,
          busy_slots: busySlots,
          conflict_reason: busySlots.length > 0 ? busySlots[0].reason : null,
        });

        if (isGroundAvailable) {
          availableGrounds.push(formatted);
        } else {
          unavailableGrounds.push(formatted);
        }
      }

      return res.json({
        success: true,
        date: normalizedDate,
        slots: rawSlotsList,
        total: availableGrounds.length,
        totalChecked: grounds.length,
        data: availableGrounds,
        availableGroundIds: availableGrounds.map((g) => g.id),
        unavailableGroundIds: unavailableGrounds.map((g) => g.id),
      });
    } catch (error: any) {
      console.error('[GroundsController.getAvailableGrounds] Error:', error);
      return res.status(500).json({ success: false, message: error.message });
    }
  }

  /**
   * Добавление отзыва и оценки площадки пользователем (от 1 до 5 звезд).
   * Автоматически производит пересчет общего среднего рейтинга площадки `rating` в БД.
   * 
   * @param {Request} req - Запрос с params.id корта и body: rating, comment
   * @param {Response} res - Express-ответ с пересчитанным средним рейтингом
   * @returns {Promise<Response>} JSON объект с новым рейтингом площадки
   */
  public static async addReview(req: Request, res: Response) {
    try {
      const { id } = req.params;
      const { rating, comment } = req.body;
      const userId = (req as any).user?.id;

      if (!userId) {
        return res.status(401).json({ success: false, message: 'Необходима авторизация для оставления отзыва' });
      }

      if (!rating || rating < 1 || rating > 5) {
        return res.status(400).json({ success: false, message: 'Укажите рейтинг от 1 до 5 звезд' });
      }

      await prisma.review.create({
        data: {
          ground_id: id,
          user_id: userId,
          rating: parseInt(rating),
          comment: comment || '',
        },
      });

      const reviews = await prisma.review.findMany({ where: { ground_id: id } });
      const total = reviews.length;
      const newAvg = total > 0 ? Number((reviews.reduce((acc, r) => acc + r.rating, 0) / total).toFixed(1)) : 0.0;

      await prisma.ground.update({
        where: { id },
        data: { rating: newAvg },
      });

      return res.json({
        success: true,
        message: 'Отзыв успешно сохранен и рейтинг пересчитан',
        rating: newAvg,
        reviews_count: total,
      });
    } catch (error: any) {
      return res.status(500).json({ success: false, message: error.message });
    }
  }

  /**
   * Получение карточки корта и информации о текущем активном матче по статическому QR на двери.
   * 
   * Бизнес-логика:
   * Сканирование QR-кода на двери корта позволяет игроку мгновенно узнать:
   * 1. Идет ли сейчас игра (активная бронь прямо сейчас).
   * 2. Кто организатор (Host) и сколько участников уже на корте.
   * 3. Доступны ли свободные места (лимит 15 человек) для спонтанного чекина.
   * 
   * @param {Request} req - Запрос с params.qr_code_token
   * @param {Response} res - Express-ответ с данными площадки и текущей сессии
   * @returns {Promise<Response>} JSON объект площадки и активного бронирования
   */
  public static async getGroundByQrToken(req: AuthenticatedRequest, res: Response) {
    try {
      const { qr_code_token } = req.params;

      const ground = await prisma.ground.findUnique({
        where: { qr_code_token },
        include: {
          gateways: true,
        },
      });

      if (!ground) {
        return res.status(404).json({
          success: false,
          message: 'Площадка с таким QR-кодом не найдена',
        });
      }

      // Проверка текущей активной игровой сессии в реальном времени (Asia/Almaty +05:00)
      const { dateStr: currentDateStr, timeStr: currentTimeStr } = getLocalNow();

      // Поиск подтвержденных бронирований на текущую дату
      const activeBookings = await prisma.booking.findMany({
        where: {
          ground_id: ground.id,
          booking_date: currentDateStr,
          status: { in: ['confirmed', 'active', 'upcoming', 'CONFIRMED', 'ACTIVE', 'UPCOMING', 'pending', 'PENDING'] },
        },
        include: {
          host_user: {
            select: { id: true, full_name: true, phone_number: true },
          },
          guests: {
            include: {
              user: {
                select: { id: true, full_name: true, phone_number: true },
              },
            },
          },
        },
      });

      // Фильтрация текущего активного интервала по часам и минутам
      const currentActiveBooking = activeBookings.find(
        (b) => currentTimeStr >= b.start_time && currentTimeStr <= b.end_time
      );

      const totalParticipants = currentActiveBooking
        ? 1 + currentActiveBooking.guests.length // Хост + зарегистрированные гости
        : 0;

      const callerId = req.user?.id;
      const canSeePhones = Boolean(
        req.user &&
          currentActiveBooking &&
          (isAdmin(req.user) ||
            currentActiveBooking.host_user_id === callerId ||
            currentActiveBooking.guests.some((g) => g.user_id === callerId && g.status === 'approved'))
      );

      const sanitizedBooking = currentActiveBooking
        ? {
            id: currentActiveBooking.id,
            host: currentActiveBooking.host_user
              ? {
                  id: currentActiveBooking.host_user.id,
                  full_name: currentActiveBooking.host_user.full_name,
                  ...(canSeePhones ? { phone_number: currentActiveBooking.host_user.phone_number } : {}),
                }
              : null,
            start_time: currentActiveBooking.start_time,
            end_time: currentActiveBooking.end_time,
            totalParticipants,
            availableSlots: Math.max(0, 15 - totalParticipants),
            guests: currentActiveBooking.guests.map((g) => ({
              ...g,
              user: g.user
                ? {
                    id: g.user.id,
                    full_name: g.user.full_name,
                    ...(canSeePhones ? { phone_number: g.user.phone_number } : {}),
                  }
                : null,
            })),
          }
        : null;

      return res.json({
        success: true,
        data: {
          ground: sanitizePublicGround(ground),
          hasActiveSession: !!currentActiveBooking,
          activeBooking: sanitizedBooking,
        },
      });
    } catch (error: any) {
      return res.status(500).json({ success: false, message: error.message });
    }
  }

  /**
   * Создание новой спортивной площадки администратором системы.
   * Автоматически генерирует уникальный токен QR-кода входа и запись связанного Wi-Fi шлюза.
   * 
   * @param {Request} req - Запрос с полями площадки (name, type, address, cost_per_hour, ttlock_lock_id...)
   * @param {Response} res - Express-ответ с созданной площадкой
   * @returns {Promise<Response>} JSON объект созданной площадки
   */
  /**
   * Нормализация и облачная валидация `ttlock_lock_id` (пустая строка -> null,
   * непустой изменившийся ID проверяется через `/v3/lock/list` TTLock Cloud).
   */
  private static async validateAndNormalizeLockId(
    rawLockId: unknown,
    currentLockId?: string | null
  ): Promise<{ ok: true; lockId: string | null } | { ok: false; status: number; message: string }> {
    if (rawLockId === undefined) {
      const existing = currentLockId && String(currentLockId).trim() ? String(currentLockId).trim() : null;
      return { ok: true, lockId: existing };
    }

    const trimmed = rawLockId === null ? '' : String(rawLockId).trim();
    if (!trimmed) {
      return { ok: true, lockId: null };
    }

    const normalizedCurrent = currentLockId ? String(currentLockId).trim() : '';
    if (normalizedCurrent && trimmed === normalizedCurrent) {
      return { ok: true, lockId: trimmed };
    }

    try {
      let { locks } = await TTLockService.listAllLocks({ forceRefresh: false });
      let found = locks.some((l) => l.lockId === trimmed);

      if (!found) {
        ({ locks } = await TTLockService.listAllLocks({ forceRefresh: true }));
        found = locks.some((l) => l.lockId === trimmed);
      }

      if (!found) {
        return {
          ok: false,
          status: 400,
          message: `Замок с ID "${trimmed}" не найден в аккаунте TTLock`,
        };
      }

      return { ok: true, lockId: trimmed };
    } catch (err: any) {
      const msg =
        err instanceof TTLockCloudUnavailableError
          ? 'Облако TTLock временно недоступно — не удалось проверить ID замка. Повторите попытку позже.'
          : (err?.message || 'Ошибка проверки ID замка в TTLock Cloud');
      return { ok: false, status: 503, message: msg };
    }
  }

  private static async resolveCityAssignment(
    rawCityId: unknown,
    rawCityName: unknown
  ): Promise<{ ok: true; cityId: string | null; cityName: string | null } | { ok: false; status: number; message: string }> {
    const cleanId = typeof rawCityId === 'string' ? rawCityId.trim() : '';
    const cleanName = typeof rawCityName === 'string' ? rawCityName.trim() : '';

    if (cleanId) {
      const cityRecord = await prisma.city.findUnique({ where: { id: cleanId } });
      if (!cityRecord) {
        return { ok: false, status: 400, message: `Город с ID "${cleanId}" не найден в справочнике` };
      }
      return { ok: true, cityId: cityRecord.id, cityName: cityRecord.name };
    }

    if (cleanName) {
      const matched = await prisma.city.findFirst({
        where: {
          OR: [
            { name: { equals: cleanName, mode: 'insensitive' } },
            { slug: { equals: cleanName.toLowerCase(), mode: 'insensitive' } },
          ],
        },
      });
      if (matched) {
        return { ok: true, cityId: matched.id, cityName: matched.name };
      }
      return { ok: true, cityId: null, cityName: cleanName };
    }

    return { ok: true, cityId: null, cityName: null };
  }

  public static async createGround(req: Request, res: Response) {
    try {
      const {
        name,
        type,
        address,
        operating_schedule,
        cost_per_hour,
        latitude,
        longitude,
        allowed_radius_meters,
        ttlock_lock_id,
        ttlock_mac_address,
        status,
        city,
        city_id,
        cityId,
        qr_code,
        qr_code_token: bodyQrToken,
        isSchoolCourt,
        is_school_court,
        schoolHoursStart,
        school_hours_start,
        schoolHoursEnd,
        school_hours_end,
        schoolDays,
        school_days,
      } = req.body;

      if (!name || !address) {
        return res.status(400).json({
          success: false,
          message: 'Заполните обязательные поля: название и адрес площадки',
        });
      }

      const targetStatus = typeof status === 'string' && status.trim()
        ? status.trim().toUpperCase()
        : 'ACTIVE';
      if (!VALID_GROUND_STATUSES.has(targetStatus)) {
        return res.status(400).json({
          success: false,
          message: 'Некорректный статус площадки (допустимы: STAGING, ACTIVE, MAINTENANCE)',
        });
      }

      const cityRes = await GroundsController.resolveCityAssignment(city_id ?? cityId, city);
      if (!cityRes.ok) {
        return res.status(cityRes.status).json({ success: false, message: cityRes.message });
      }

      const lockCheck = await GroundsController.validateAndNormalizeLockId(ttlock_lock_id, null);
      if (!lockCheck.ok) {
        return res.status(lockCheck.status).json({
          success: false,
          message: lockCheck.message,
        });
      }

      const uid = uuidv4().substring(0, 8).toUpperCase();
      const sportType = (type || 'football').toLowerCase();
      const rawQr = typeof (qr_code ?? bodyQrToken) === 'string' ? String(qr_code ?? bodyQrToken).trim() : '';
      const qr_code_token = rawQr || `QR_AUTO_${uid}`;

      if (rawQr) {
        const dupQr = await prisma.ground.findUnique({ where: { qr_code_token: rawQr }, select: { id: true } });
        if (dupQr) {
          return res.status(400).json({ success: false, message: `QR-код "${rawQr}" уже используется другой площадкой` });
        }
      }

      const ground = await prisma.ground.create({
        data: {
          name: String(name).trim(),
          type: sportType,
          address: String(address).trim(),
          operating_schedule: operating_schedule || '08:00 - 23:00',
          cost_per_hour: parseFloat(cost_per_hour ?? 2000),
          latitude: latitude !== undefined ? parseFloat(latitude) : 43.238949,
          longitude: longitude !== undefined ? parseFloat(longitude) : 76.889709,
          allowed_radius_meters: allowed_radius_meters !== undefined ? parseInt(allowed_radius_meters) : 50,
          qr_code_token,
          ttlock_lock_id: lockCheck.lockId,
          ttlock_mac_address: ttlock_mac_address ? String(ttlock_mac_address).trim() : null,
          status: targetStatus,
          city_id: cityRes.cityId,
          city: cityRes.cityName,
          is_school_court: isSchoolCourt !== undefined ? Boolean(isSchoolCourt) : (is_school_court !== undefined ? Boolean(is_school_court) : true),
          school_hours_start: schoolHoursStart || school_hours_start || '08:00',
          school_hours_end: schoolHoursEnd || school_hours_end || '15:00',
          school_days: schoolDays || school_days || 'MON_FRI',
        },
        include: {
          cityRef: {
            select: { id: true, slug: true, name: true },
          },
        },
      });

      // Auto-create default TTLock Gateway for the new ground
      await prisma.gateway.create({
        data: {
          ground_id: ground.id,
          gateway_name: `TTLock Gateway (${name})`,
          ttlock_gateway_id: `GW_${uid}`,
          status: 'online',
        },
      });

      return res.status(201).json({
        success: true,
        message: 'Площадка успешно создана с уникальным токеном QR-кода и Wi-Fi шлюзом TTLock',
        data: ground,
      });
    } catch (error: any) {
      console.error('[GroundsController.createGround]', error);
      return res.status(500).json({ success: false, message: error.message });
    }
  }

  /**
   * Обновление параметров спортивной площадки (Admin).
   * 
   * Позволяет настраивать геозону (радиус геолокации), расписание школы (Passage Mode)
   * и тарифы. Поддерживает установку 0 ₸ (бесплатный корт) с корректной проверкой `undefined`.
   * 
   * @route PUT /api/v1/grounds/:id
   * @access Private (Admin)
   */
  public static async updateGround(req: Request, res: Response) {
    try {
      const { id } = req.params;
      const {
        name,
        address,
        type,
        cost_per_hour,
        pricePerHour,
        latitude,
        longitude,
        allowed_radius_meters,
        ttlock_lock_id,
        status,
        city,
        city_id,
        cityId,
        qr_code,
        qr_code_token: bodyQrToken,
        isSchoolCourt,
        is_school_court,
        schoolHoursStart,
        school_hours_start,
        schoolHoursEnd,
        school_hours_end,
        schoolDays,
        school_days,
      } = req.body;

      const ground = await prisma.ground.findUnique({ where: { id } });
      if (!ground) {
        return res.status(404).json({ success: false, message: 'Площадка не найдена' });
      }

      let nextStatus = ground.status || 'ACTIVE';
      if (status !== undefined) {
        const normalizedStatus = String(status).trim().toUpperCase();
        if (!VALID_GROUND_STATUSES.has(normalizedStatus)) {
          return res.status(400).json({
            success: false,
            message: 'Некорректный статус площадки (допустимы: STAGING, ACTIVE, MAINTENANCE)',
          });
        }
        nextStatus = normalizedStatus;
      }

      const hasCityUpdate = city_id !== undefined || cityId !== undefined || city !== undefined;
      let nextCityId = ground.city_id;
      let nextCityName = ground.city;
      if (hasCityUpdate) {
        const cityRes = await GroundsController.resolveCityAssignment(city_id ?? cityId, city);
        if (!cityRes.ok) {
          return res.status(cityRes.status).json({ success: false, message: cityRes.message });
        }
        nextCityId = cityRes.cityId;
        nextCityName = cityRes.cityName;
      }

      const rawQr = typeof (qr_code ?? bodyQrToken) === 'string' ? String(qr_code ?? bodyQrToken).trim() : '';
      let nextQr = ground.qr_code_token;
      if (rawQr && rawQr !== ground.qr_code_token) {
        const dupQr = await prisma.ground.findUnique({ where: { qr_code_token: rawQr }, select: { id: true } });
        if (dupQr && dupQr.id !== id) {
          return res.status(400).json({ success: false, message: `QR-код "${rawQr}" уже используется другой площадкой` });
        }
        nextQr = rawQr;
      }

      const lockCheck = await GroundsController.validateAndNormalizeLockId(ttlock_lock_id, ground.ttlock_lock_id);
      if (!lockCheck.ok) {
        return res.status(lockCheck.status).json({
          success: false,
          message: lockCheck.message,
        });
      }

      // Handle 0 ₸ price correctly (pricePerHour or cost_per_hour)
      let targetCost = ground.cost_per_hour;
      if (pricePerHour !== undefined && pricePerHour !== null && pricePerHour !== '') {
        targetCost = parseFloat(pricePerHour);
      } else if (cost_per_hour !== undefined && cost_per_hour !== null && cost_per_hour !== '') {
        targetCost = parseFloat(cost_per_hour);
      }

      const schoolCourtFlag = isSchoolCourt !== undefined ? Boolean(isSchoolCourt) : (is_school_court !== undefined ? Boolean(is_school_court) : ground.is_school_court);

      const updated = await prisma.ground.update({
        where: { id },
        data: {
          name: name ? name.trim() : ground.name,
          address: address ? address.trim() : ground.address,
          type: type ? type.toLowerCase() : ground.type,
          cost_per_hour: !isNaN(targetCost) ? targetCost : ground.cost_per_hour,
          latitude: latitude !== undefined && latitude !== '' ? parseFloat(latitude) : ground.latitude,
          longitude: longitude !== undefined && longitude !== '' ? parseFloat(longitude) : ground.longitude,
          allowed_radius_meters: allowed_radius_meters !== undefined && allowed_radius_meters !== '' ? parseInt(allowed_radius_meters) : ground.allowed_radius_meters,
          ttlock_lock_id: lockCheck.lockId,
          qr_code_token: nextQr,
          status: nextStatus,
          city_id: nextCityId,
          city: nextCityName,
          is_school_court: schoolCourtFlag,
          school_hours_start: schoolHoursStart || school_hours_start || ground.school_hours_start,
          school_hours_end: schoolHoursEnd || school_hours_end || ground.school_hours_end,
          school_days: schoolDays || school_days || ground.school_days,
        },
        include: {
          cityRef: {
            select: { id: true, slug: true, name: true },
          },
        },
      });

      return res.json({
        success: true,
        message: 'Данные площадки успешно обновлены',
        data: updated,
      });
    } catch (error: any) {
      console.error('[GroundsController.updateGround]', error);
      return res.status(500).json({ success: false, message: error.message });
    }
  }

  /**
   * Быстрая смена жизненного цикла площадки (`STAGING` ↔ `ACTIVE` ↔ `MAINTENANCE`).
   * При переводе в `ACTIVE` проверяет базовую готовность (название, координаты, город).
   * @route PATCH /api/admin/grounds/:id/status
   */
  public static async updateGroundStatus(req: Request, res: Response) {
    try {
      const { id } = req.params;
      const rawStatus = typeof req.body?.status === 'string' ? req.body.status.trim().toUpperCase() : '';
      if (!VALID_GROUND_STATUSES.has(rawStatus)) {
        return res.status(400).json({
          success: false,
          message: 'Укажите корректный статус: STAGING, ACTIVE или MAINTENANCE',
        });
      }

      const ground = await prisma.ground.findUnique({
        where: { id },
        include: { cityRef: true },
      });
      if (!ground) {
        return res.status(404).json({ success: false, message: 'Площадка не найдена' });
      }

      if (rawStatus === 'ACTIVE') {
        const hasName = Boolean(ground.name && ground.name.trim());
        const hasCoords = Number.isFinite(ground.latitude) && Number.isFinite(ground.longitude);
        const hasCity = Boolean(ground.city_id || (ground.city && ground.city.trim()));
        if (!hasName || !hasCoords || !hasCity) {
          return res.status(400).json({
            success: false,
            message: 'Нельзя перевести площадку в статус ACTIVE: заполните название, координаты и город',
          });
        }
      }

      const updated = await prisma.ground.update({
        where: { id },
        data: { status: rawStatus },
        include: {
          cityRef: {
            select: { id: true, slug: true, name: true },
          },
        },
      });

      return res.json({
        success: true,
        message: `Статус площадки "${updated.name}" изменён на ${rawStatus}`,
        data: updated,
      });
    } catch (error: any) {
      console.error('[GroundsController.updateGroundStatus]', error);
      return res.status(500).json({ success: false, message: error.message });
    }
  }
}
