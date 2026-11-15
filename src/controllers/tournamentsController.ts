/**
 * @file tournamentsController.ts
 * @description Контроллер управления турнирами (создание, подача заявок, проверка дублирования игроков,
 * модерация фото лиц, генерация сеток и расписаний).
 */

import { Response } from 'express';
import { prisma } from '../config/prisma';
import { AuthenticatedRequest } from '../middlewares/authMiddleware';
import { sanitizeAndValidateInput } from '../utils/sanitize';
import { getDefaultRulesForSport } from '../utils/tournamentRules';
import { BracketService } from '../services/bracketService';
import { InAppNotificationService } from '../services/inAppNotificationService';

export class TournamentsController {
  /**
   * Создание турнира
   */
  public static async createTournament(req: AuthenticatedRequest, res: Response) {
    try {
      const userId = req.user?.id;
      if (!userId) {
        return res.status(401).json({ success: false, message: 'Необходима авторизация' });
      }

      const {
        title,
        sportType,
        format,
        maxTeams,
        minPlayersPerTeam,
        entryFee,
        rulesText,
        matchDurationMinutes,
        startDate,
        endDate,
        groundIds,
        groundId,
        customAddress,
        customLat,
        customLng,
        startTime,
      } = req.body;

      const titleValidation = sanitizeAndValidateInput(title, {
        fieldName: 'Название турнира',
        required: true,
        minLength: 3,
        maxLength: 80,
      });

      if (!titleValidation.isValid) {
        return res.status(400).json({ success: false, message: titleValidation.error });
      }

      const normalizedSport = (sportType || 'FOOTBALL').toUpperCase();
      const validSports = ['FOOTBALL', 'VOLLEYBALL', 'BASKETBALL', 'STREETBALL', 'TENNIS', 'OTHER'];
      if (!validSports.includes(normalizedSport)) {
        return res.status(400).json({ success: false, message: 'Недопустимый вид спорта' });
      }

      const normalizedFormat = (format || 'SINGLE_ELIMINATION').toUpperCase();
      const validFormats = ['SINGLE_ELIMINATION', 'DOUBLE_ELIMINATION', 'ROUND_ROBIN'];
      if (!validFormats.includes(normalizedFormat)) {
        return res.status(400).json({ success: false, message: 'Недопустимый формат турнира' });
      }

      let defaultMinPlayers = 5;
      if (normalizedSport === 'VOLLEYBALL') defaultMinPlayers = 6;
      else if (normalizedSport === 'STREETBALL') defaultMinPlayers = 3;
      else if (normalizedSport === 'TENNIS') defaultMinPlayers = 1;

      const parsedMaxTeams = [4, 8, 16, 32].includes(Number(maxTeams)) ? Number(maxTeams) : 8;
      const parsedMinPlayers = Number(minPlayersPerTeam) > 0 ? Number(minPlayersPerTeam) : defaultMinPlayers;
      const parsedEntryFee = Math.max(0, Number(entryFee) || 0);
      const parsedDuration = Math.max(10, Number(matchDurationMinutes) || 45);

      const parsedStart = new Date(startDate || Date.now() + 86400000);
      const parsedEnd = new Date(endDate || parsedStart.getTime() + 86400000 * 2);

      if (isNaN(parsedStart.getTime()) || isNaN(parsedEnd.getTime())) {
        return res.status(400).json({ success: false, message: 'Некорректная дата проведения' });
      }

      const rulesContent = (rulesText && typeof rulesText === 'string' && rulesText.trim().length > 10)
        ? rulesText.trim()
        : getDefaultRulesForSport(normalizedSport);

      const parsedGroundIds = Array.isArray(groundIds)
        ? groundIds.filter((id) => typeof id === 'string' && id.trim().length > 0)
        : (groundId && typeof groundId === 'string' && groundId.trim().length > 0 ? [groundId.trim()] : []);
      const hasGrounds = parsedGroundIds.length > 0;
      const parsedLat = customLat !== undefined && customLat !== null && customLat !== '' ? Number(customLat) : null;
      const parsedLng = customLng !== undefined && customLng !== null && customLng !== '' ? Number(customLng) : null;
      const hasCustomLocation = parsedLat !== null && !isNaN(parsedLat) && parsedLng !== null && !isNaN(parsedLng);

      if (!hasGrounds && !hasCustomLocation) {
        return res.status(400).json({
          success: false,
          message: 'Необходимо выбрать хотя бы одну стационарную площадку или указать точку на карте',
        });
      }

      let sanitizedAddress: string | null = null;
      if (customAddress && typeof customAddress === 'string' && customAddress.trim().length > 0) {
        const addressValidation = sanitizeAndValidateInput(customAddress, {
          fieldName: 'Адрес турнира',
          maxLength: 200,
        });
        sanitizedAddress = addressValidation.sanitized || null;
      }

      const parsedStartTime = (startTime && typeof startTime === 'string' && startTime.trim().length > 0)
        ? startTime.trim()
        : '10:00';

      const tournament = await prisma.tournament.create({
        data: {
          title: titleValidation.sanitized,
          sportType: normalizedSport,
          format: normalizedFormat,
          maxTeams: parsedMaxTeams,
          minPlayersPerTeam: parsedMinPlayers,
          entryFee: parsedEntryFee,
          rulesText: rulesContent,
          matchDurationMinutes: parsedDuration,
          startDate: parsedStart,
          endDate: parsedEnd,
          organizerId: userId,
          groundIds: parsedGroundIds as any,
          customAddress: sanitizedAddress,
          customLat: hasCustomLocation ? parsedLat : null,
          customLng: hasCustomLocation ? parsedLng : null,
          startTime: parsedStartTime,
          status: 'REGISTRATION',
        },
      });

      return res.status(201).json({
        success: true,
        data: tournament,
      });
    } catch (err: any) {
      console.error('[TournamentsController.createTournament] Error:', err);
      return res.status(500).json({ success: false, message: 'Ошибка при создании турнира' });
    }
  }

  /**
   * Получение списка турниров
   */
  public static async getTournaments(req: AuthenticatedRequest, res: Response) {
    try {
      const { sportType, status } = req.query;

      const where: any = {};
      if (sportType && typeof sportType === 'string' && sportType !== 'all') {
        where.sportType = sportType.toUpperCase();
      }
      if (status && typeof status === 'string' && status !== 'all') {
        where.status = status.toUpperCase();
      }

      const tournaments = await prisma.tournament.findMany({
        where,
        include: {
          organizer: {
            select: { id: true, full_name: true, phone_number: true, avatar_url: true },
          },
          _count: {
            select: {
              applications: {
                where: { status: 'APPROVED' },
              },
              matches: true,
            },
          },
        },
        orderBy: { startDate: 'desc' },
      });

      const allGroundIds: string[] = [];
      for (const t of tournaments) {
        if (Array.isArray(t.groundIds)) {
          allGroundIds.push(...(t.groundIds as string[]));
        }
      }
      const uniqueGroundIds = Array.from(new Set(allGroundIds)).filter(Boolean);
      const grounds = uniqueGroundIds.length > 0
        ? await prisma.ground.findMany({
            where: { id: { in: uniqueGroundIds } },
            select: { id: true, name: true, address: true, latitude: true, longitude: true, type: true },
          })
        : [];
      const groundMap = new Map(grounds.map((g) => [g.id, g]));

      const enrichedTournaments = tournaments.map((t) => {
        const tGroundIds: string[] = Array.isArray(t.groundIds) ? (t.groundIds as string[]) : [];
        const tGrounds = tGroundIds.map((id) => groundMap.get(id)).filter(Boolean);
        return {
          ...t,
          grounds: tGrounds,
        };
      });

      return res.json({ success: true, data: enrichedTournaments });
    } catch (err: any) {
      console.error('[TournamentsController.getTournaments] Error:', err);
      return res.status(500).json({ success: false, message: 'Ошибка при получении списка турниров' });
    }
  }

  /**
   * Получение детальной карточки турнира
   */
  public static async getTournamentById(req: AuthenticatedRequest, res: Response) {
    try {
      const { id } = req.params;

      const tournament = await prisma.tournament.findUnique({
        where: { id },
        include: {
          organizer: {
            select: { id: true, full_name: true, phone_number: true, avatar_url: true },
          },
          applications: {
            include: {
              team: {
                include: {
                  captain: {
                    select: { id: true, full_name: true, phone_number: true },
                  },
                  roster: {
                    include: {
                      user: {
                        select: { id: true, full_name: true, avatar_url: true },
                      },
                    },
                  },
                },
              },
            },
            orderBy: { createdAt: 'asc' },
          },
          matches: {
            include: {
              teamA: true,
              teamB: true,
              ground: true,
              referee: {
                select: { id: true, full_name: true },
              },
            },
            orderBy: [{ roundNumber: 'asc' }, { matchOrder: 'asc' }],
          },
        },
      });

      if (!tournament) {
        return res.status(404).json({ success: false, message: 'Турнир не найден' });
      }

      let standings: any[] = [];
      if (tournament.format === 'ROUND_ROBIN') {
        standings = await BracketService.getRoundRobinStandings(tournament.id);
      }

      let tournamentGrounds: any[] = [];
      if (Array.isArray(tournament.groundIds) && tournament.groundIds.length > 0) {
        tournamentGrounds = await prisma.ground.findMany({
          where: { id: { in: tournament.groundIds as string[] } },
          select: { id: true, name: true, address: true, latitude: true, longitude: true, type: true },
        });
      }

      return res.json({
        success: true,
        data: {
          ...tournament,
          grounds: tournamentGrounds,
          standings,
        },
      });
    } catch (err: any) {
      console.error('[TournamentsController.getTournamentById] Error:', err);
      return res.status(500).json({ success: false, message: 'Ошибка при получении данных турнира' });
    }
  }

  /**
   * Подача заявки команды на турнир (Капитан)
   */
  public static async applyTeam(req: AuthenticatedRequest, res: Response) {
    try {
      const userId = req.user?.id;
      if (!userId) {
        return res.status(401).json({ success: false, message: 'Необходима авторизация' });
      }

      const { id: tournamentId } = req.params;
      const { teamId } = req.body;

      if (!teamId) {
        return res.status(400).json({ success: false, message: 'Укажите ID команды' });
      }

      const tournament = await prisma.tournament.findUnique({
        where: { id: tournamentId },
        include: {
          applications: {
            where: { status: { in: ['PENDING', 'APPROVED'] } },
            include: {
              team: {
                include: {
                  roster: {
                    include: {
                      user: { select: { id: true, full_name: true } },
                    },
                  },
                },
              },
            },
          },
        },
      });

      if (!tournament) {
        return res.status(404).json({ success: false, message: 'Турнир не найден' });
      }

      if (tournament.status !== 'REGISTRATION') {
        return res.status(400).json({ success: false, message: 'Регистрация на турнир закрыта' });
      }

      const team = await prisma.team.findUnique({
        where: { id: teamId },
        include: {
          roster: {
            include: {
              user: { select: { id: true, full_name: true } },
            },
          },
        },
      });

      if (!team) {
        return res.status(404).json({ success: false, message: 'Команда не найдена' });
      }

      if (team.captainId !== userId) {
        return res.status(403).json({ success: false, message: 'Только капитан команды может подавать заявку' });
      }

      // Проверка минимального количества игроков
      if (team.roster.length < tournament.minPlayersPerTeam) {
        return res.status(400).json({
          success: false,
          message: `В составе команды минимум ${tournament.minPlayersPerTeam} игроков. Текущий состав: ${team.roster.length}`,
        });
      }

      // Проверка, не подана ли уже заявка
      const existingApp = tournament.applications.find((a) => a.teamId === teamId);
      if (existingApp) {
        return res.status(400).json({ success: false, message: 'Команда уже подала заявку на этот турнир' });
      }

      // СТРОГАЯ СЕРВЕРНАЯ ЗАЩИТА: Запрет игроку играть за две разные команды на одном турнире
      const applyingUserIds = new Set(team.roster.map((r) => r.userId));
      for (const app of tournament.applications) {
        if (app.teamId === teamId) continue;
        for (const player of app.team.roster) {
          if (applyingUserIds.has(player.userId)) {
            const conflictName = player.user?.full_name || 'Игрок';
            return res.status(400).json({
              success: false,
              message: `Игрок ${conflictName} уже заявлен на этот турнир в составе команды «${app.team.name}». Запрещено играть за две команды!`,
            });
          }
        }
      }

      const application = await prisma.tournamentApplication.create({
        data: {
          tournamentId,
          teamId,
          status: 'PENDING',
        },
      });

      // Уведомление организатору турнира
      await InAppNotificationService.createNotification({
        userId: tournament.organizerId,
        type: 'JOIN_REQUEST',
        title: 'Новая заявка на турнир!',
        message: `Команда «${team.name}» подала заявку на участие в турнире «${tournament.title}».`,
      });

      return res.status(201).json({
        success: true,
        message: 'Заявка успешно отправлена на модерацию',
        data: application,
      });
    } catch (err: any) {
      console.error('[TournamentsController.applyTeam] Error:', err);
      return res.status(500).json({ success: false, message: 'Ошибка при подаче заявки' });
    }
  }

  /**
   * Список заявок с составами и фото для модерации
   */
  public static async getApplications(req: AuthenticatedRequest, res: Response) {
    try {
      const { id: tournamentId } = req.params;

      const applications = await prisma.tournamentApplication.findMany({
        where: { tournamentId },
        include: {
          team: {
            include: {
              captain: {
                select: { id: true, full_name: true, phone_number: true },
              },
              roster: {
                include: {
                  user: {
                    select: { id: true, full_name: true, phone_number: true, avatar_url: true },
                  },
                },
              },
            },
          },
        },
        orderBy: { createdAt: 'asc' },
      });

      return res.json({ success: true, data: applications });
    } catch (err: any) {
      console.error('[TournamentsController.getApplications] Error:', err);
      return res.status(500).json({ success: false, message: 'Ошибка при получении заявок' });
    }
  }

  /**
   * Одобрение или отклонение заявки команды (Организатор)
   */
  public static async updateApplicationStatus(req: AuthenticatedRequest, res: Response) {
    try {
      const userId = req.user?.id;
      const { id: tournamentId, appId } = req.params;
      const { status } = req.body;

      const tournament = await prisma.tournament.findUnique({
        where: { id: tournamentId },
      });

      if (!tournament) {
        return res.status(404).json({ success: false, message: 'Турнир не найден' });
      }

      if (tournament.organizerId !== userId && !req.user?.roles?.includes('admin')) {
        return res.status(403).json({ success: false, message: 'Недостаточно прав для модерации' });
      }

      const normalizedStatus = status === 'APPROVED' ? 'APPROVED' : 'REJECTED';

      const app = await prisma.tournamentApplication.findUnique({
        where: { id: appId },
        include: { team: true },
      });

      if (!app) {
        return res.status(404).json({ success: false, message: 'Заявка не найдена' });
      }

      const updated = await prisma.tournamentApplication.update({
        where: { id: appId },
        data: { status: normalizedStatus },
      });

      // Уведомление капитану команды
      await InAppNotificationService.createNotification({
        userId: app.team.captainId,
        type: normalizedStatus === 'APPROVED' ? 'REQUEST_APPROVED' : 'REQUEST_REJECTED',
        title: normalizedStatus === 'APPROVED' ? 'Заявка одобрена!' : 'Заявка отклонена',
        message:
          normalizedStatus === 'APPROVED'
            ? `Заявка вашей команды «${app.team.name}» на турнир «${tournament.title}» одобрена!`
            : `Заявка вашей команды «${app.team.name}» на турнир «${tournament.title}» была отклонена организатором.`,
      });

      return res.json({ success: true, data: updated });
    } catch (err: any) {
      console.error('[TournamentsController.updateApplicationStatus] Error:', err);
      return res.status(500).json({ success: false, message: 'Ошибка при обновлении статуса заявки' });
    }
  }

  /**
   * Верификация фото лица игрока организатором
   */
  public static async verifyPlayerPhoto(req: AuthenticatedRequest, res: Response) {
    try {
      const userId = req.user?.id;
      const { id: tournamentId, rosterId } = req.params;
      const { verificationStatus, rejectionReason } = req.body;

      const tournament = await prisma.tournament.findUnique({
        where: { id: tournamentId },
      });

      if (!tournament) {
        return res.status(404).json({ success: false, message: 'Турнир не найден' });
      }

      if (tournament.organizerId !== userId && !req.user?.roles?.includes('admin')) {
        return res.status(403).json({ success: false, message: 'Недостаточно прав для верификации' });
      }

      const validStatus = verificationStatus === 'VERIFIED' ? 'VERIFIED' : 'REJECTED';

      const rosterMember = await prisma.teamRoster.findUnique({
        where: { id: rosterId },
        include: { team: true, user: true },
      });

      if (!rosterMember) {
        return res.status(404).json({ success: false, message: 'Игрок не найден в составе' });
      }

      const updated = await prisma.teamRoster.update({
        where: { id: rosterId },
        data: {
          verificationStatus: validStatus,
          rejectionReason: validStatus === 'REJECTED' ? rejectionReason || 'Замените фото лица для допуска к турниру' : null,
        },
      });

      if (validStatus === 'REJECTED') {
        const warningMsg = `Ваше фото лица в команде «${rosterMember.team.name}» отклонено: ${rejectionReason || 'Замените фото лица для допуска к турниру'}`;
        await InAppNotificationService.createNotification({
          userId: rosterMember.userId,
          type: 'REQUEST_REJECTED',
          title: 'Требуется замена фото лица',
          message: warningMsg,
        });

        await InAppNotificationService.createNotification({
          userId: rosterMember.team.captainId,
          type: 'REQUEST_REJECTED',
          title: 'Отклонено фото игрока',
          message: `Фото игрока ${rosterMember.user.full_name} в вашей команде «${rosterMember.team.name}» отклонено организатором.`,
        });
      }

      return res.json({ success: true, data: updated });
    } catch (err: any) {
      console.error('[TournamentsController.verifyPlayerPhoto] Error:', err);
      return res.status(500).json({ success: false, message: 'Ошибка при верификации фото' });
    }
  }

  /**
   * Генерация сетки и расписания
   */
  public static async generateBracket(req: AuthenticatedRequest, res: Response) {
    try {
      const userId = req.user?.id;
      if (!userId) {
        return res.status(401).json({ success: false, message: 'Необходима авторизация' });
      }

      const { id: tournamentId } = req.params;

      const result = await BracketService.generateBracket(tournamentId, userId);

      return res.json({
        success: true,
        message: 'Сетка турнира успешно сгенерирована!',
        data: result,
      });
    } catch (err: any) {
      console.error('[TournamentsController.generateBracket] Error:', err);
      return res.status(400).json({ success: false, message: err.message || 'Ошибка генерации сетки' });
    }
  }

  /**
   * Таблица результатов турнира (Standings)
   */
  public static async getStandings(req: AuthenticatedRequest, res: Response) {
    try {
      const { id: tournamentId } = req.params;
      const standings = await BracketService.getRoundRobinStandings(tournamentId);
      return res.json({ success: true, data: standings });
    } catch (err: any) {
      console.error('[TournamentsController.getStandings] Error:', err);
      return res.status(500).json({ success: false, message: 'Ошибка при получении таблицы' });
    }
  }
}
