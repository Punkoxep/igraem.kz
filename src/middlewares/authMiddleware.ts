/**
 * @file authMiddleware.ts
 * @description Мидлвейры аутентификации JWT и проверки ролей пользователей (RBAC: Admin, Tester, School, User).
 */

import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { ENV } from '../config/env';
import { prisma } from '../config/prisma';

export interface AuthUser {
  id: string;
  iin?: string;
  phone_number?: string;
  email?: string;
  role?: string;      // Backwards compatibility
  roles: string[];    // Array of roles
  full_name: string;
  avatar_url?: string;
  is_banned?: boolean;
  is_blocked?: boolean;
  banned_until?: Date | null;
}

export class UserBanError extends Error {
  public readonly statusCode = 403;
  public readonly code = 'BOOKING_BLOCKED';
  public readonly reason: string;
  public readonly blockedUntil: Date;

  constructor(reason: string, blockedUntil: Date, message = 'Бронирование временно недоступно') {
    super(message);
    this.name = 'UserBanError';
    this.reason = reason;
    this.blockedUntil = blockedUntil;
  }
}

export interface ActiveBanCheckResult {
  isBanned: boolean;
  reason?: string;
  blockedUntil?: Date;
}

/**
 * Checks whether a user currently has an active global ban or active ban for a specific ground.
 */
export async function checkUserActiveBan(
  userId: string,
  groundId?: string | null
): Promise<ActiveBanCheckResult> {
  const now = new Date();
  const dbUser = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      is_blocked: true,
      is_banned: true,
      banned_until: true,
      userBans: {
        where: {
          is_resolved: false,
          banned_until: { gt: now },
        },
        orderBy: { banned_until: 'desc' },
      },
    },
  });

  if (!dbUser) {
    return { isBanned: false };
  }

  const activeBan = dbUser.userBans?.find(
    (b) => !b.ground_id || (Boolean(groundId) && b.ground_id === groundId)
  );

  const hasActiveBlock =
    Boolean(dbUser.is_blocked) && (!dbUser.banned_until || new Date(dbUser.banned_until) > now);

  const hasGlobalTimedBan =
    Boolean(dbUser.is_banned) && (!dbUser.banned_until || new Date(dbUser.banned_until) > now);

  const isBanned = hasActiveBlock || hasGlobalTimedBan || Boolean(activeBan);
  if (!isBanned) {
    return { isBanned: false };
  }

  const blockedUntil =
    activeBan?.banned_until ||
    dbUser.banned_until ||
    new Date(Date.now() + 24 * 60 * 60 * 1000);
  const reason =
    activeBan?.reason ||
    'Неявка или опоздание на забронированное время (нарушение правил площадки)';

  return {
    isBanned: true,
    reason,
    blockedUntil: new Date(blockedUntil),
  };
}

/**
 * Throws UserBanError (403) if the user is globally banned or banned for the given ground.
 */
export async function assertUserNotBanned(
  userId: string,
  groundId?: string | null
): Promise<void> {
  const banState = await checkUserActiveBan(userId, groundId);
  if (banState.isBanned) {
    throw new UserBanError(
      banState.reason || 'Доступ к бронированию ограничен',
      banState.blockedUntil || new Date(Date.now() + 24 * 60 * 60 * 1000)
    );
  }
}

export interface AuthenticatedRequest extends Request {
  user?: AuthUser;
}

/**
 * Извлекает и нормализует массив ролей пользователя в нижний регистр.
 * Обеспечивает обратную совместимость между устаревшим одиночным строковым полем `role`
 * и современным массивом `roles: string[]`.
 * 
 * @param {object} [user] - Объект пользователя с полями roles или role
 * @returns {string[]} Список активных ролей пользователя в нижнем регистре
 */
export const getUserRoles = (user?: { roles?: string[]; role?: string }): string[] => {
  if (!user) return [];
  if (Array.isArray(user.roles) && user.roles.length > 0) {
    return user.roles.map((r) => r.toLowerCase());
  }
  if (user.role) {
    return [user.role.toLowerCase()];
  }
  return ['user'];
};

/**
 * Проверяет наличие конкретной роли у пользователя с учетом регистра.
 * 
 * @param {object} user - Проверяемый пользователь
 * @param {string} role - Целевая роль (например: 'admin', 'tester', 'school')
 * @returns {boolean} true, если роль присутствует в списке прав
 */
export const hasRole = (user: { roles?: string[]; role?: string } | undefined | null, role: string): boolean => {
  if (!user || !role) return false;
  const roles = getUserRoles(user);
  return roles.includes(role.toLowerCase());
};

/**
 * Проверяет права администратора (роли 'admin' или 'superadmin').
 * 
 * @param {object} user - Проверяемый пользователь
 * @returns {boolean} true, если пользователь обладает административными привилегиями
 */
export const isAdmin = (user: { roles?: string[]; role?: string } | undefined | null): boolean => {
  return hasRole(user, 'admin') || hasRole(user, 'superadmin');
};

/**
 * Проверяет доступ к бета-тестированию.
 * Администраторы автоматически получают доступ как суперпользователи.
 * 
 * @param {object} user - Проверяемый пользователь
 * @returns {boolean} true, если пользователь является тестировщиком или администратором
 */
export const isTester = (user: { roles?: string[]; role?: string } | undefined | null): boolean => {
  return hasRole(user, 'tester') || isAdmin(user);
};

/**
 * Проверяет доступ к школьным привилегиям (открытие замка для проведения уроков и секций).
 * Администраторы также наследуют этот доступ для экстренного контроля площадок.
 * 
 * @param {object} user - Проверяемый пользователь
 * @returns {boolean} true, если пользователь авторизован как школьный сотрудник или администратор
 */
export const isSchool = (user: { roles?: string[]; role?: string } | undefined | null): boolean => {
  return hasRole(user, 'school') || hasRole(user, 'teacher') || isAdmin(user);
};

/**
 * Основной middleware аутентификации JWT.
 * Декодирует Bearer-токен и ВСЕГДА запрашивает актуальный профиль из БД.
 * 
 * Обоснование запроса в БД: Токены в localStorage живут до 7 дней; при изменении
 * роли (например, назначении tester/admin) или бане пользователя мы не требуем
 * повторного логина — права синхронизируются в реальном времени.
 * 
 * @param {AuthenticatedRequest} req - Express-запрос с инжектируемым req.user
 * @param {Response} res - Express-ответ
 * @param {NextFunction} next - Переход к следующему middleware/контроллеру
 */
export const authenticateJwt = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ success: false, message: 'Отсутствует или недействителен токен авторизации (Bearer token)' });
  }

  const token = authHeader.split(' ')[1];

  try {
    const decoded = jwt.verify(token, ENV.JWT_SECRET) as any;
    const userId = decoded.id || decoded.userId || decoded.sub;

    if (!userId) {
      return res.status(401).json({ success: false, message: 'Недействительная полезная нагрузка токена' });
    }

    // Запрашиваем свежие данные из базы, чтобы не зависеть от устаревших ролей в полезной нагрузке токена
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        iin: true,
        phone_number: true,
        email: true,
        full_name: true,
        role: true,
        roles: true,
        avatar_url: true,
        is_banned: true,
        is_blocked: true,
        banned_until: true,
      },
    });

    if (!user) {
      return res.status(401).json({ success: false, message: 'Пользователь не найден' });
    }

    const rawRoles = Array.isArray(user.roles) && user.roles.length > 0
      ? user.roles
      : [user.role || 'user'];
    const roles = rawRoles.map((r: string) => r.toLowerCase());

    req.user = {
      id: user.id,
      iin: user.iin || undefined,
      phone_number: user.phone_number || undefined,
      email: user.email || undefined,
      full_name: user.full_name,
      avatar_url: user.avatar_url || undefined,
      roles,
      role: roles[0] || 'user',
      is_banned: user.is_banned,
      is_blocked: user.is_blocked,
      banned_until: user.banned_until,
    };
    next();
  } catch (error) {
    return res.status(401).json({ success: false, message: 'Недействительный или просроченный токен авторизации' });
  }
};

/**
 * Опциональная аутентификация JWT для публичных GET-маршрутов:
 * заполняет `req.user`, если передан валидный Bearer-токен, и молча пропускает гостей без 401.
 */
export const optionalAuthenticateJwt = async (req: AuthenticatedRequest, _res: Response, next: NextFunction) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return next();
  }

  const token = authHeader.split(' ')[1];
  if (!token) {
    return next();
  }

  try {
    const decoded = jwt.verify(token, ENV.JWT_SECRET) as any;
    const userId = decoded?.id || decoded?.userId || decoded?.sub;
    if (!userId) {
      return next();
    }

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        iin: true,
        phone_number: true,
        email: true,
        full_name: true,
        role: true,
        roles: true,
        avatar_url: true,
        is_banned: true,
        is_blocked: true,
        banned_until: true,
      },
    });

    if (user) {
      const rawRoles = Array.isArray(user.roles) && user.roles.length > 0
        ? user.roles
        : [user.role || 'user'];
      const roles = rawRoles.map((r: string) => r.toLowerCase());

      req.user = {
        id: user.id,
        iin: user.iin || undefined,
        phone_number: user.phone_number || undefined,
        email: user.email || undefined,
        full_name: user.full_name,
        avatar_url: user.avatar_url || undefined,
        roles,
        role: roles[0] || 'user',
        is_banned: user.is_banned,
        is_blocked: user.is_blocked,
        banned_until: user.banned_until,
      };
    }
  } catch {
    // Invalid or expired optional token: treat request as unauthenticated guest
  }

  return next();
};

/**
 * Middleware жесткого ограничения: только системные администраторы.
 */
export const requireAdmin = (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  if (!req.user || !isAdmin(req.user)) {
    return res.status(403).json({ success: false, message: 'Доступ запрещен: требуются права администратора' });
  }
  next();
};

/**
 * Middleware для управления замками площадок при учебных заведениях:
 * доступно учителям/дирекции школ и системным администраторам.
 */
export const requireAdminOrSchool = (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  if (!req.user || !isSchool(req.user)) {
    return res.status(403).json({ success: false, message: 'Доступ запрещен: требуются права администратора или школы' });
  }
  next();
};

/**
 * Middleware доступа к бета-функционалу: тестировщики или администраторы.
 */
export const requireTester = (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  if (!req.user || !isTester(req.user)) {
    return res.status(403).json({ success: false, message: 'Доступ запрещен: требуются права тестировщика или администратора' });
  }
  next();
};

/**
 * Middleware доступа к модулю соревнований и турниров:
 * разрешает доступ при наличии роли администратора ИЛИ роли тестировщика.
 */
export const requireAdminOrTester = (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  if (!req.user) {
    return res.status(401).json({ success: false, message: 'Не авторизован' });
  }
  const roles = getUserRoles(req.user);
  const hasAccess = roles.includes('admin') || roles.includes('superadmin') || roles.includes('tester');

  if (!hasAccess) {
    return res.status(403).json({
      success: false,
      message: 'Доступ к бета-модулю закрыт: требуются права администратора или роль тестировщика',
    });
  }
  next();
};

/** Алиас для обратной совместимости в маршрутах */
export const requireAdminTester = requireAdminOrTester;
