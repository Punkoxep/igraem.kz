/**
 * @file teamsController.ts
 * @description Контроллер управления постоянными спортивными командами (создание, составы, инвайт-ссылки).
 */

import { Response } from 'express';
import crypto from 'crypto';
import { prisma } from '../config/prisma';
import { AuthenticatedRequest, isAdmin } from '../middlewares/authMiddleware';
import { sanitizeAndValidateInput } from '../utils/sanitize';
import { validateEmblemConfig, validateAndSanitizeFacePhoto } from '../utils/mediaSanitizer';
import { InAppNotificationService } from '../services/inAppNotificationService';
import { parsePagination } from '../utils/pagination';

export class TeamsController {
  /**
   * Создание новой команды (Капитан)
   */
  public static async createTeam(req: AuthenticatedRequest, res: Response) {
    try {
      const userId = req.user?.id;
      if (!userId) {
        return res.status(401).json({ success: false, message: 'Необходима авторизация' });
      }

      const { name, sportType, emblemConfig } = req.body;

      const nameValidation = sanitizeAndValidateInput(name, {
        fieldName: 'Название команды',
        required: true,
        minLength: 3,
        maxLength: 50,
      });

      if (!nameValidation.isValid) {
        return res.status(400).json({ success: false, message: nameValidation.error });
      }

      const normalizedSport = (sportType || 'FOOTBALL').toUpperCase();
      const validSports = ['FOOTBALL', 'VOLLEYBALL', 'BASKETBALL', 'STREETBALL', 'TENNIS', 'OTHER'];
      if (!validSports.includes(normalizedSport)) {
        return res.status(400).json({ success: false, message: 'Недопустимый вид спорта' });
      }

      const emblemResult = validateEmblemConfig(emblemConfig);

      // Генерация уникального slug и инвайт-кода
      const baseSlug = nameValidation.sanitized
        .toLowerCase()
        .replace(/[^a-z0-9а-яё]/gi, '-')
        .replace(/-+/g, '-')
        .slice(0, 30);
      const randomSuffix = crypto.randomBytes(3).toString('hex');
      const slug = `${baseSlug}-${randomSuffix}`;
      const inviteCode = crypto.randomBytes(4).toString('hex').toUpperCase();

      const team = await prisma.$transaction(async (tx) => {
        const newTeam = await tx.team.create({
          data: {
            name: nameValidation.sanitized,
            slug,
            inviteCode,
            sportType: normalizedSport,
            emblemConfig: emblemResult.config as any,
            captainId: userId,
          },
        });

        // Добавляем создателя в состав как Капитана
        await tx.teamRoster.create({
          data: {
            teamId: newTeam.id,
            userId,
            role: 'CAPTAIN',
            jerseyNumber: 10,
            facePhotoData: '',
            verificationStatus: 'VERIFIED',
          },
        });

        const fullTeam = await tx.team.findUnique({
          where: { id: newTeam.id },
          include: {
            roster: {
              include: {
                user: {
                  select: { id: true, full_name: true, phone_number: true },
                },
              },
            },
          },
        });

        return fullTeam || newTeam;
      });

      return res.status(201).json({
        success: true,
        data: team,
        inviteLink: `${req.protocol}://${req.get('host')}/team/join/${team.inviteCode}`,
      });
    } catch (err: any) {
      console.error('[TeamsController.createTeam] Error:', err);
      return res.status(500).json({ success: false, message: 'Ошибка при создании команды' });
    }
  }

  /**
   * Список команд с возможностью фильтрации
   */
  public static async getTeams(req: AuthenticatedRequest, res: Response) {
    try {
      const { sportType, search } = req.query;
      const { page, limit, skip, take } = parsePagination(req.query, 50, 100);

      const where: any = {};
      if (sportType && typeof sportType === 'string' && sportType !== 'all') {
        where.sportType = sportType.toUpperCase();
      }
      if (search && typeof search === 'string') {
        where.name = { contains: search.trim(), mode: 'insensitive' };
      }

      const [total, teams] = await Promise.all([
        prisma.team.count({ where }),
        prisma.team.findMany({
          where,
          select: {
            id: true,
            name: true,
            slug: true,
            sportType: true,
            emblemConfig: true,
            captainId: true,
            createdAt: true,
            captain: {
              select: { id: true, full_name: true, avatar_url: true },
            },
            _count: {
              select: { roster: true },
            },
          },
          orderBy: { createdAt: 'desc' },
          skip,
          take,
        }),
      ]);

      return res.json({ success: true, total, page, limit, data: teams });
    } catch (err: any) {
      console.error('[TeamsController.getTeams] Error:', err);
      return res.status(500).json({ success: false, message: 'Ошибка при получении списка команд' });
    }
  }

  /**
   * Список команд текущего пользователя (где он капитан или игрок)
   */
  public static async getMyTeams(req: AuthenticatedRequest, res: Response) {
    try {
      const userId = req.user?.id;
      if (!userId) {
        return res.status(401).json({ success: false, message: 'Необходима авторизация' });
      }

      const { page, limit, skip, take } = parsePagination(req.query, 50, 100);
      const where = {
        OR: [{ captainId: userId }, { roster: { some: { userId } } }],
      };

      const [total, teams] = await Promise.all([
        prisma.team.count({ where }),
        prisma.team.findMany({
          where,
          include: {
            captain: {
              select: { id: true, full_name: true, phone_number: true, avatar_url: true },
            },
            roster: {
              include: {
                user: {
                  select: { id: true, full_name: true, phone_number: true, avatar_url: true },
                },
              },
            },
            _count: {
              select: { roster: true },
            },
          },
          orderBy: { createdAt: 'desc' },
          skip,
          take,
        }),
      ]);

      const callerIsAdmin = isAdmin(req.user);
      const sanitizedTeams = teams.map((team) => {
        if (callerIsAdmin || team.captainId === userId) {
          return team;
        }
        const { inviteCode: _omitInvite, ...rest } = team;
        return rest;
      });

      return res.json({ success: true, total, page, limit, data: sanitizedTeams });
    } catch (err: any) {
      console.error('[TeamsController.getMyTeams] Error:', err);
      return res.status(500).json({ success: false, message: 'Ошибка при получении команд' });
    }
  }

  /**
   * Получение детальной карточки команды
   */
  public static async getTeamById(req: AuthenticatedRequest, res: Response) {
    try {
      const { id } = req.params;

      const team = await prisma.team.findFirst({
        where: {
          OR: [{ id }, { slug: id }],
        },
        include: {
          captain: {
            select: { id: true, full_name: true, phone_number: true, avatar_url: true },
          },
          roster: {
            include: {
              user: {
                select: { id: true, full_name: true, phone_number: true, avatar_url: true },
              },
            },
            orderBy: [{ role: 'asc' }, { jerseyNumber: 'asc' }],
          },
          applications: {
            include: {
              tournament: {
                select: { id: true, title: true, sportType: true, status: true, startDate: true },
              },
            },
          },
        },
      });

      if (!team) {
        return res.status(404).json({ success: false, message: 'Команда не найдена' });
      }

      const callerId = req.user?.id;
      const isCaptainOrAdmin = Boolean(req.user && (team.captainId === callerId || isAdmin(req.user)));
      const isMember = Boolean(
        isCaptainOrAdmin || (callerId && team.roster.some((r) => r.userId === callerId))
      );

      const { inviteCode, captain, roster, ...restTeam } = team;
      const sanitizedTeam = {
        ...restTeam,
        ...(isCaptainOrAdmin ? { inviteCode } : {}),
        captain: captain
          ? {
              id: captain.id,
              full_name: captain.full_name,
              avatar_url: captain.avatar_url,
              ...(isMember ? { phone_number: captain.phone_number } : {}),
            }
          : null,
        roster: roster.map((r) => ({
          ...r,
          user: r.user
            ? {
                id: r.user.id,
                full_name: r.user.full_name,
                avatar_url: r.user.avatar_url,
                ...(isMember ? { phone_number: r.user.phone_number } : {}),
              }
            : null,
        })),
      };

      return res.json({ success: true, data: sanitizedTeam });
    } catch (err: any) {
      console.error('[TeamsController.getTeamById] Error:', err);
      return res.status(500).json({ success: false, message: 'Ошибка при получении данных команды' });
    }
  }

  /**
   * Предпросмотр команды по инвайт-коду
   */
  public static async getTeamByInvite(req: AuthenticatedRequest, res: Response) {
    try {
      const { inviteCode } = req.params;

      const team = await prisma.team.findUnique({
        where: { inviteCode: inviteCode.toUpperCase() },
        select: {
          id: true,
          name: true,
          slug: true,
          sportType: true,
          emblemConfig: true,
          captain: {
            select: { full_name: true },
          },
          _count: {
            select: { roster: true },
          },
        },
      });

      if (!team) {
        return res.status(404).json({ success: false, message: 'Команда с таким инвайт-кодом не найдена' });
      }

      return res.json({ success: true, data: team });
    } catch (err: any) {
      console.error('[TeamsController.getTeamByInvite] Error:', err);
      return res.status(500).json({ success: false, message: 'Ошибка при поиске команды' });
    }
  }

  /**
   * Вступление игрока в команду по инвайт-коду (с Canvas-фотографией лица)
   */
  public static async joinTeamByInvite(req: AuthenticatedRequest, res: Response) {
    try {
      const userId = req.user?.id;
      if (!userId) {
        return res.status(401).json({ success: false, message: 'Необходима авторизация' });
      }

      const { inviteCode } = req.params;
      const { jerseyNumber, role, facePhotoData, facePhoto } = req.body;
      const photoToValidate = facePhotoData !== undefined ? facePhotoData : facePhoto;

      const team = await prisma.team.findUnique({
        where: { inviteCode: inviteCode.toUpperCase() },
        include: {
          roster: true,
        },
      });

      if (!team) {
        return res.status(404).json({ success: false, message: 'Команда не найдена' });
      }

      // Проверка, не состоит ли уже игрок в этой команде
      const alreadyInTeam = team.roster.find((r) => r.userId === userId);
      if (alreadyInTeam) {
        return res.status(400).json({ success: false, message: 'Вы уже состоите в этой команде' });
      }

      // Валидация игрового номера (1-99)
      const num = Number(jerseyNumber);
      if (isNaN(num) || num < 1 || num > 99) {
        return res.status(400).json({ success: false, message: 'Игровой номер должен быть от 1 до 99' });
      }

      // Проверка роли
      const playerRole = role === 'GOALKEEPER' ? 'GOALKEEPER' : 'PLAYER';

      // Добровольная загрузка фото игрока (Canvas-санитизация, Magic Bytes, лимит 500 КБ)
      let sanitizedPhoto = '';
      if (photoToValidate && typeof photoToValidate === 'string' && photoToValidate.trim().length > 0) {
        const photoResult = validateAndSanitizeFacePhoto(photoToValidate);
        if (!photoResult.isValid) {
          return res.status(400).json({ success: false, message: photoResult.error });
        }
        sanitizedPhoto = photoResult.sanitized;
      }

      const newMember = await prisma.teamRoster.create({
        data: {
          teamId: team.id,
          userId,
          role: playerRole,
          jerseyNumber: num,
          facePhotoData: sanitizedPhoto,
          verificationStatus: 'VERIFIED',
        },
        include: {
          user: {
            select: { id: true, full_name: true, phone_number: true },
          },
        },
      });

      // Уведомление капитану
      await InAppNotificationService.createNotification({
        userId: team.captainId,
        type: 'JOIN_REQUEST',
        title: 'Новый игрок в команде!',
        message: `${req.user?.full_name || 'Игрок'} вступил в команду «${team.name}» под номером #${num}.`,
      });

      return res.status(201).json({
        success: true,
        message: 'Вы успешно вступили в команду!',
        data: newMember,
      });
    } catch (err: any) {
      console.error('[TeamsController.joinTeamByInvite] Error:', err);
      return res.status(500).json({ success: false, message: 'Ошибка при вступлении в команду' });
    }
  }

  /**
   * Удаление игрока из команды (Капитан или сам игрок)
   */
  public static async removeRosterMember(req: AuthenticatedRequest, res: Response) {
    try {
      const currentUserId = req.user?.id;
      if (!currentUserId) {
        return res.status(401).json({ success: false, message: 'Необходима авторизация' });
      }

      const { id: teamId, userId: targetUserId } = req.params;

      const team = await prisma.team.findUnique({
        where: { id: teamId },
        include: {
          applications: {
            where: {
              tournament: {
                status: { in: ['SEEDED', 'IN_PROGRESS'] },
              },
            },
          },
        },
      });

      if (!team) {
        return res.status(404).json({ success: false, message: 'Команда не найдена' });
      }

      // Если турнир уже стартовал, состав заморожен
      if (team.applications.length > 0) {
        return res.status(400).json({
          success: false,
          message: 'Нельзя изменять состав команды: команда участвует в активном турнире со сформированной сеткой',
        });
      }

      // Удалять может капитан или сам пользователь
      if (team.captainId !== currentUserId && targetUserId !== currentUserId) {
        return res.status(403).json({ success: false, message: 'Недостаточно прав для исключения игрока' });
      }

      await prisma.teamRoster.delete({
        where: {
          teamId_userId: {
            teamId,
            userId: targetUserId,
          },
        },
      });

      return res.json({ success: true, message: 'Игрок удален из состава команды' });
    } catch (err: any) {
      console.error('[TeamsController.removeRosterMember] Error:', err);
      return res.status(500).json({ success: false, message: 'Ошибка при удалении игрока' });
    }
  }

  /**
   * Обновление данных участника ростера (номер футболки, фото лица, амплуа)
   */
  public static async updateRosterMember(req: AuthenticatedRequest, res: Response) {
    try {
      const currentUserId = req.user?.id;
      if (!currentUserId) {
        return res.status(401).json({ success: false, message: 'Необходима авторизация' });
      }

      const { id: teamId, userId: targetUserId } = req.params;
      const { jerseyNumber, role, facePhotoData, facePhoto } = req.body;
      const photoToValidate = facePhotoData !== undefined ? facePhotoData : facePhoto;

      const team = await prisma.team.findUnique({
        where: { id: teamId },
        include: {
          applications: {
            where: {
              tournament: {
                status: { in: ['SEEDED', 'IN_PROGRESS'] },
              },
            },
          },
        },
      });

      if (!team) {
        return res.status(404).json({ success: false, message: 'Команда не найдена' });
      }

      // Если турнир уже стартовал, состав заморожен
      if (team.applications.length > 0) {
        return res.status(400).json({
          success: false,
          message: 'Нельзя изменять состав команды: команда участвует в активном турнире со сформированной сеткой',
        });
      }

      const rosterMember = await prisma.teamRoster.findUnique({
        where: {
          teamId_userId: {
            teamId,
            userId: targetUserId,
          },
        },
      });

      if (!rosterMember) {
        return res.status(404).json({ success: false, message: 'Игрок не найден в составе команды' });
      }

      // Обновлять данные может капитан команды или сам игрок
      const isCaptain = team.captainId === currentUserId;
      const isSelf = targetUserId === currentUserId;

      if (!isCaptain && !isSelf) {
        return res.status(403).json({ success: false, message: 'Недостаточно прав для редактирования игрока' });
      }

      const updateData: any = {};

      if (jerseyNumber !== undefined) {
        const num = Number(jerseyNumber);
        if (isNaN(num) || num < 1 || num > 99) {
          return res.status(400).json({ success: false, message: 'Игровой номер должен быть от 1 до 99' });
        }
        updateData.jerseyNumber = num;
      }

      if (role !== undefined) {
        if (['PLAYER', 'GOALKEEPER', 'CAPTAIN'].includes(role)) {
          if (role === 'CAPTAIN' && !isCaptain) {
            return res.status(403).json({ success: false, message: 'Только капитан может передать капитанскую повязку' });
          }
          updateData.role = role;
        }
      }

      if (photoToValidate !== undefined) {
        if (photoToValidate && typeof photoToValidate === 'string' && photoToValidate.trim().length > 0) {
          const photoResult = validateAndSanitizeFacePhoto(photoToValidate);
          if (!photoResult.isValid) {
            return res.status(400).json({ success: false, message: photoResult.error });
          }
          updateData.facePhotoData = photoResult.sanitized;
          updateData.verificationStatus = 'VERIFIED';
        } else {
          updateData.facePhotoData = '';
          updateData.verificationStatus = 'VERIFIED';
        }
      }

      const updated = await prisma.teamRoster.update({
        where: {
          teamId_userId: {
            teamId,
            userId: targetUserId,
          },
        },
        data: updateData,
        include: {
          user: {
            select: { id: true, full_name: true, phone_number: true, avatar_url: true },
          },
        },
      });

      return res.json({
        success: true,
        message: 'Данные игрока успешно обновлены',
        data: updated,
      });
    } catch (err: any) {
      console.error('[TeamsController.updateRosterMember] Error:', err);
      return res.status(500).json({ success: false, message: 'Ошибка при обновлении данных игрока' });
    }
  }
}
