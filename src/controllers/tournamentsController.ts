/**
 * @file tournamentsController.ts
 * @description Контроллер управления турнирами (создание, подача заявок, проверка дублирования игроков,
 * модерация фото лиц, генерация сеток и расписаний).
 */

import { Response } from 'express';
import crypto from 'crypto';
import { prisma } from '../config/prisma';
import { AuthenticatedRequest, isAdmin, AuthUser } from '../middlewares/authMiddleware';
import { sanitizeAndValidateInput } from '../utils/sanitize';
import { getDefaultRulesForSport } from '../utils/tournamentRules';
import { validateEmblemConfig } from '../utils/mediaSanitizer';
import { BracketService } from '../services/bracketService';
import { InAppNotificationService } from '../services/inAppNotificationService';
import { NotificationService } from '../services/notificationService';
import { sanitizePublicGround } from '../utils/dtoSanitizer';
import { parsePagination } from '../utils/pagination';
import { acquireAdvisoryLock } from '../utils/dbLock';

export class TournamentsController {
  /**
   * Единая проверка прав управления турниром (Администратор сайта или Организатор турнира)
   */
  public static canManage(user?: AuthUser, tournament?: { organizerId: string } | null): boolean {
    if (!user || !tournament) return false;
    const userIsAdmin = isAdmin(user);
    const userIsOrganizer = tournament.organizerId === user.id;
    return Boolean(userIsAdmin || userIsOrganizer);
  }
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

      let rulesContent = getDefaultRulesForSport(normalizedSport);
      if (rulesText !== undefined && rulesText !== null && String(rulesText).trim().length > 0) {
        const rulesValidation = sanitizeAndValidateInput(rulesText, {
          fieldName: 'Регламент турнира',
          required: false,
          maxLength: 5000,
        });
        if (!rulesValidation.isValid) {
          return res.status(400).json({ success: false, message: rulesValidation.error });
        }
        if (rulesValidation.sanitized.length > 10) {
          rulesContent = rulesValidation.sanitized;
        }
      }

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
   * Автоматическое закрытие прошедших турниров (Фоновый процесс и перед GET /api/tournaments)
   * - REGISTRATION турниры с прошедшей startDate > 2ч -> CANCELLED (или FINISHED если матчи были) + отклонение заявок + уведомление
   * - SEEDED / IN_PROGRESS турниры с прошедшей endDate (или startDate + 24ч) -> FINISHED
   */
  public static async processExpiredTournaments(): Promise<number> {
    try {
      const now = Date.now();
      let updatedCount = 0;

      // 1. Турниры на этапе регистрации (REGISTRATION), у которых startDate прошла более чем на 2 часа
      const registrationCutoff = new Date(now - 2 * 3600 * 1000);
      const registrationTournaments = await prisma.tournament.findMany({
        where: {
          status: 'REGISTRATION',
          startDate: { lte: registrationCutoff },
        },
        include: {
          matches: { select: { id: true } },
          applications: { where: { status: 'PENDING' }, select: { id: true } },
          organizer: {
            select: {
              id: true,
              push_subscription: true,
              pushSubscriptions: { select: { endpoint: true, p256dh: true, auth: true } },
            },
          },
        },
      });

      for (const tournament of registrationTournaments) {
        const targetStatus = (tournament.matches && tournament.matches.length > 0) ? 'FINISHED' : 'CANCELLED';

        await prisma.$transaction(async (tx) => {
          await tx.tournament.update({
            where: { id: tournament.id },
            data: { status: targetStatus },
          });

          if (tournament.applications && tournament.applications.length > 0) {
            await tx.tournamentApplication.updateMany({
              where: {
                tournamentId: tournament.id,
                status: 'PENDING',
              },
              data: { status: 'REJECTED' },
            });
          }

          await tx.inAppNotification.create({
            data: {
              userId: tournament.organizerId,
              type: 'TOURNAMENT_EXPIRED',
              title: 'Турнир закрыт',
              message: `Турнир «${tournament.title}» автоматически закрыт, так как время проведения прошло.`,
            },
          });
        });

        try {
          if (tournament.organizer) {
            await NotificationService.sendPushToUserSubscriptions(tournament.organizer, {
              title: 'Турнир закрыт',
              body: `Турнир «${tournament.title}» автоматически закрыт, так как время проведения прошло.`,
            }).catch(() => {});
          }
        } catch (_) {}

        updatedCount++;
      }

      // 2. Турниры в статусе SEEDED или IN_PROGRESS, у которых прошла endDate (или startDate + 24ч)
      const activeExpiryCutoff = new Date(now);
      const activeTournaments = await prisma.tournament.findMany({
        where: {
          status: { in: ['SEEDED', 'IN_PROGRESS'] },
          endDate: { lte: activeExpiryCutoff },
        },
        select: { id: true },
      });

      if (activeTournaments.length > 0) {
        const updatedActive = await prisma.tournament.updateMany({
          where: { id: { in: activeTournaments.map((t) => t.id) } },
          data: { status: 'FINISHED' },
        });
        updatedCount += updatedActive.count;
      }

      return updatedCount;
    } catch (err: any) {
      console.error('[TournamentsController.processExpiredTournaments] Error:', err);
      return 0;
    }
  }

  /**
   * Получение списка турниров
   */
  public static async getTournaments(req: AuthenticatedRequest, res: Response) {
    try {
      const { sportType, status } = req.query;
      const { page, limit, skip, take } = parsePagination(req.query, 50, 100);

      const where: any = {};
      if (sportType && typeof sportType === 'string' && sportType !== 'all') {
        where.sportType = sportType.toUpperCase();
      }
      if (status && typeof status === 'string' && status !== 'all') {
        where.status = status.toUpperCase();
      }

      const [total, tournaments] = await Promise.all([
        prisma.tournament.count({ where }),
        prisma.tournament.findMany({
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
          skip,
          take,
        }),
      ]);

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

      const callerId = req.user?.id;
      const callerIsAdmin = isAdmin(req.user);

      const enrichedTournaments = tournaments.map((t) => {
        const tGroundIds: string[] = Array.isArray(t.groundIds) ? (t.groundIds as string[]) : [];
        const tGrounds = tGroundIds.map((id) => groundMap.get(id)).filter(Boolean);
        const canSeePhone = Boolean(req.user && (callerIsAdmin || t.organizerId === callerId));
        const sanitizedOrganizer = t.organizer
          ? {
              id: t.organizer.id,
              full_name: t.organizer.full_name,
              avatar_url: t.organizer.avatar_url,
              ...(canSeePhone ? { phone_number: t.organizer.phone_number } : {}),
            }
          : null;
        return {
          ...t,
          organizer: sanitizedOrganizer,
          grounds: tGrounds,
        };
      });

      return res.json({ success: true, total, page, limit, data: enrichedTournaments });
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

      const callerId = req.user?.id;
      const callerIsAdmin = isAdmin(req.user);
      const canManageTournament = Boolean(req.user && TournamentsController.canManage(req.user, tournament));

      const sanitizedOrganizer = tournament.organizer
        ? {
            id: tournament.organizer.id,
            full_name: tournament.organizer.full_name,
            avatar_url: tournament.organizer.avatar_url,
            ...(canManageTournament ? { phone_number: tournament.organizer.phone_number } : {}),
          }
        : null;

      const sanitizedApplications = tournament.applications.map((app) => {
        const team = app.team;
        if (!team) return app;
        const isCaptainOrAdmin = Boolean(req.user && (callerIsAdmin || team.captainId === callerId));
        const isTeamMember = Boolean(
          isCaptainOrAdmin || canManageTournament || (callerId && team.roster.some((r) => r.userId === callerId))
        );
        const { inviteCode, captain, ...restTeam } = team;
        return {
          ...app,
          team: {
            ...restTeam,
            ...(isCaptainOrAdmin ? { inviteCode } : {}),
            captain: captain
              ? {
                  id: captain.id,
                  full_name: captain.full_name,
                  ...(isTeamMember ? { phone_number: captain.phone_number } : {}),
                }
              : null,
          },
        };
      });

      const sanitizedMatches = tournament.matches.map((m) => {
        const sanitizeTeam = (tm: any) => {
          if (!tm) return tm;
          if (callerIsAdmin || (callerId && tm.captainId === callerId)) return tm;
          const { inviteCode: _omit, ...restTm } = tm;
          return restTm;
        };
        return {
          ...m,
          teamA: sanitizeTeam(m.teamA),
          teamB: sanitizeTeam(m.teamB),
          ground: sanitizePublicGround(m.ground),
        };
      });

      return res.json({
        success: true,
        data: {
          ...tournament,
          organizer: sanitizedOrganizer,
          applications: sanitizedApplications,
          matches: sanitizedMatches,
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

      const txResult = await prisma.$transaction(async (tx) => {
        await acquireAdvisoryLock(tx, `tournament:${tournamentId}`);

        const tournament = await tx.tournament.findUnique({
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
          return { status: 404 as const, body: { success: false, message: 'Турнир не найден' } };
        }

        if (tournament.status !== 'REGISTRATION') {
          return { status: 400 as const, body: { success: false, message: 'Регистрация на турнир закрыта' } };
        }

        const team = await tx.team.findUnique({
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
          return { status: 404 as const, body: { success: false, message: 'Команда не найдена' } };
        }

        if (team.captainId !== userId) {
          return { status: 403 as const, body: { success: false, message: 'Только капитан команды может подавать заявку' } };
        }

        if (team.roster.length < tournament.minPlayersPerTeam) {
          return {
            status: 400 as const,
            body: {
              success: false,
              message: `В составе команды минимум ${tournament.minPlayersPerTeam} игроков. Текущий состав: ${team.roster.length}`,
            },
          };
        }

        const existingApp = tournament.applications.find((a) => a.teamId === teamId);
        if (existingApp) {
          return { status: 400 as const, body: { success: false, message: 'Команда уже подала заявку на этот турнир' } };
        }

        const applyingUserIds = new Set(team.roster.map((r) => r.userId));
        for (const app of tournament.applications) {
          if (app.teamId === teamId) continue;
          for (const player of app.team.roster) {
            if (applyingUserIds.has(player.userId)) {
              const conflictName = player.user?.full_name || 'Игрок';
              return {
                status: 400 as const,
                body: {
                  success: false,
                  message: `Игрок ${conflictName} уже заявлен на этот турнир в составе команды «${app.team.name}». Запрещено играть за две команды!`,
                },
              };
            }
          }
        }

        const application = await tx.tournamentApplication.create({
          data: {
            tournamentId,
            teamId,
            status: 'PENDING',
          },
        });

        return {
          status: 201 as const,
          organizerId: tournament.organizerId,
          tournamentTitle: tournament.title,
          teamName: team.name,
          application,
        };
      });

      if (txResult.status !== 201) {
        return res.status(txResult.status).json(txResult.body);
      }

      // Уведомление организатору турнира после коммита транзакции
      await InAppNotificationService.createNotification({
        userId: txResult.organizerId,
        type: 'JOIN_REQUEST',
        title: 'Новая заявка на турнир!',
        message: `Команда «${txResult.teamName}» подала заявку на участие в турнире «${txResult.tournamentTitle}».`,
      });

      return res.status(201).json({
        success: true,
        message: 'Заявка успешно отправлена на модерацию',
        data: txResult.application,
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
      if (!req.user) {
        return res.status(401).json({ success: false, message: 'Необходима авторизация' });
      }

      const { id: tournamentId } = req.params;

      const tournament = await prisma.tournament.findUnique({
        where: { id: tournamentId },
        select: { id: true, organizerId: true },
      });

      if (!tournament) {
        return res.status(404).json({ success: false, message: 'Турнир не найден' });
      }

      if (!TournamentsController.canManage(req.user, tournament)) {
        return res.status(403).json({
          success: false,
          message: 'У вас нет прав на просмотр заявок этого турнира',
        });
      }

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
        return res.status(404).json({ success: false, message: 'Турнир не найден', error: 'Турнир не найден' });
      }

      if (!TournamentsController.canManage(req.user, tournament)) {
        return res.status(403).json({
          success: false,
          message: 'У вас нет прав на управление этим турниром',
          error: 'У вас нет прав на управление этим турниром',
        });
      }

      const normalizedStatus = status === 'APPROVED' ? 'APPROVED' : 'REJECTED';

      const app = await prisma.tournamentApplication.findUnique({
        where: { id: appId },
        include: { team: true },
      });

      if (!app) {
        return res.status(404).json({ success: false, message: 'Заявка не найдена' });
      }

      if (app.tournamentId !== tournamentId) {
        return res.status(403).json({
          success: false,
          message: 'Заявка не принадлежит указанному турниру',
        });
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

      if (!TournamentsController.canManage(req.user, tournament)) {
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

      const teamAppInTournament = await prisma.tournamentApplication.findFirst({
        where: {
          tournamentId,
          teamId: rosterMember.teamId,
        },
        select: { id: true },
      });

      if (!teamAppInTournament) {
        return res.status(403).json({
          success: false,
          message: 'Игрок не относится к команде, участвующей в этом турнире',
        });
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

      const result = await BracketService.generateBracket(tournamentId, userId, {
        isAdmin: isAdmin(req.user),
      });

      return res.json({
        success: true,
        message: 'Сетка турнира успешно сгенерирована!',
        data: result,
      });
    } catch (err: any) {
      console.error('[TournamentsController.generateBracket] Error:', err);
      const status = typeof err?.statusCode === 'number' ? err.statusCode : 400;
      return res.status(status).json({ success: false, message: err.message || 'Ошибка генерации сетки' });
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

  /**
   * Полное редактирование параметров и регламента турнира (Admin или Создатель турнира)
   */
  public static async updateTournament(req: AuthenticatedRequest, res: Response) {
    try {
      const { id } = req.params;
      const tournament = await prisma.tournament.findUnique({
        where: { id },
      });

      if (!tournament) {
        return res.status(404).json({ success: false, message: 'Турнир не найден', error: 'Турнир не найден' });
      }

      if (!TournamentsController.canManage(req.user, tournament)) {
        return res.status(403).json({
          success: false,
          message: 'У вас нет прав на управление этим турниром',
          error: 'У вас нет прав на управление этим турниром',
        });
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
        status,
      } = req.body;

      const updateData: any = {};

      if (title !== undefined) {
        const titleValidation = sanitizeAndValidateInput(title, {
          fieldName: 'Название турнира',
          required: true,
          minLength: 3,
          maxLength: 80,
        });
        if (!titleValidation.isValid) {
          return res.status(400).json({ success: false, message: titleValidation.error });
        }
        updateData.title = titleValidation.sanitized;
      }

      if (sportType !== undefined) {
        const normalizedSport = String(sportType).toUpperCase();
        const validSports = ['FOOTBALL', 'VOLLEYBALL', 'BASKETBALL', 'STREETBALL', 'TENNIS', 'OTHER'];
        if (!validSports.includes(normalizedSport)) {
          return res.status(400).json({ success: false, message: 'Недопустимый вид спорта' });
        }
        updateData.sportType = normalizedSport;
      }

      if (format !== undefined) {
        const normalizedFormat = String(format).toUpperCase();
        const validFormats = ['SINGLE_ELIMINATION', 'DOUBLE_ELIMINATION', 'ROUND_ROBIN'];
        if (!validFormats.includes(normalizedFormat)) {
          return res.status(400).json({ success: false, message: 'Недопустимый формат турнира' });
        }
        updateData.format = normalizedFormat;
      }

      if (maxTeams !== undefined) {
        const parsedMaxTeams = [4, 8, 16, 32].includes(Number(maxTeams)) ? Number(maxTeams) : tournament.maxTeams;
        updateData.maxTeams = parsedMaxTeams;
      }

      if (minPlayersPerTeam !== undefined) {
        const parsedMinPlayers = Number(minPlayersPerTeam) > 0 ? Number(minPlayersPerTeam) : tournament.minPlayersPerTeam;
        updateData.minPlayersPerTeam = parsedMinPlayers;
      }

      if (entryFee !== undefined) {
        updateData.entryFee = Math.max(0, Number(entryFee) || 0);
      }

      if (matchDurationMinutes !== undefined) {
        updateData.matchDurationMinutes = Math.max(10, Number(matchDurationMinutes) || 45);
      }

      if (rulesText !== undefined) {
        if (typeof rulesText === 'string' && rulesText.trim().length > 0) {
          const rulesValidation = sanitizeAndValidateInput(rulesText, {
            fieldName: 'Регламент турнира',
            required: false,
            maxLength: 5000,
          });
          if (!rulesValidation.isValid) {
            return res.status(400).json({ success: false, message: rulesValidation.error });
          }
          updateData.rulesText = rulesValidation.sanitized;
        } else {
          updateData.rulesText = tournament.rulesText;
        }
      }

      if (startDate !== undefined) {
        const parsedStart = new Date(startDate);
        if (!isNaN(parsedStart.getTime())) {
          updateData.startDate = parsedStart;
        }
      }

      if (endDate !== undefined) {
        const parsedEnd = new Date(endDate);
        if (!isNaN(parsedEnd.getTime())) {
          updateData.endDate = parsedEnd;
        }
      }

      if (startTime !== undefined) {
        updateData.startTime = typeof startTime === 'string' && startTime.trim().length > 0 ? startTime.trim() : '10:00';
      }

      if (status !== undefined) {
        const validStatuses = ['REGISTRATION', 'SEEDED', 'IN_PROGRESS', 'FINISHED', 'CANCELLED'];
        if (validStatuses.includes(status)) {
          updateData.status = status;
        }
      }

      // Переключение площадки: стационарные корты с TTLock vs кастомная точка на карте
      const parsedGroundIds = Array.isArray(groundIds)
        ? groundIds.filter((id) => typeof id === 'string' && id.trim().length > 0)
        : (groundId && typeof groundId === 'string' && groundId.trim().length > 0 ? [groundId.trim()] : null);

      const parsedLat = customLat !== undefined && customLat !== null && customLat !== '' ? Number(customLat) : null;
      const parsedLng = customLng !== undefined && customLng !== null && customLng !== '' ? Number(customLng) : null;
      const hasCustomLocation = parsedLat !== null && !isNaN(parsedLat) && parsedLng !== null && !isNaN(parsedLng);

      if (parsedGroundIds !== null && parsedGroundIds.length > 0) {
        // Режим 1: Стационарные площадки
        updateData.groundIds = parsedGroundIds;
        updateData.customAddress = null;
        updateData.customLat = null;
        updateData.customLng = null;
      } else if (hasCustomLocation || (customAddress !== undefined && customAddress !== null && customAddress.trim().length > 0)) {
        // Режим 2: Своя локация на карте
        let sanitizedAddress: string | null = null;
        if (customAddress && typeof customAddress === 'string') {
          const addressValidation = sanitizeAndValidateInput(customAddress, {
            fieldName: 'Адрес турнира',
            maxLength: 200,
          });
          sanitizedAddress = addressValidation.sanitized || null;
        }
        updateData.groundIds = [];
        updateData.customAddress = sanitizedAddress;
        updateData.customLat = parsedLat;
        updateData.customLng = parsedLng;
      }

      const updated = await prisma.tournament.update({
        where: { id },
        data: updateData,
        include: {
          organizer: {
            select: { id: true, full_name: true, phone_number: true, email: true },
          },
          applications: {
            include: { team: true },
          },
          matches: true,
        },
      });

      let tournamentGrounds: any[] = [];
      if (Array.isArray(updated.groundIds) && updated.groundIds.length > 0) {
        tournamentGrounds = await prisma.ground.findMany({
          where: { id: { in: updated.groundIds as string[] } },
          select: { id: true, name: true, address: true, latitude: true, longitude: true, type: true, ttlock_lock_id: true },
        });
      }

      return res.json({
        success: true,
        message: 'Параметры турнира успешно обновлены',
        data: {
          ...updated,
          grounds: tournamentGrounds,
        },
      });
    } catch (err: any) {
      console.error('[TournamentsController.updateTournament] Error:', err);
      return res.status(500).json({ success: false, message: 'Ошибка при обновлении турнира' });
    }
  }

  /**
   * Полное удаление турнира (Admin или Создатель турнира)
   */
  public static async deleteTournament(req: AuthenticatedRequest, res: Response) {
    try {
      const { id } = req.params;
      const tournament = await prisma.tournament.findUnique({
        where: { id },
      });

      if (!tournament) {
        return res.status(404).json({ success: false, message: 'Турнир не найден', error: 'Турнир не найден' });
      }

      if (!TournamentsController.canManage(req.user, tournament)) {
        return res.status(403).json({
          success: false,
          message: 'У вас нет прав на управление этим турниром',
          error: 'У вас нет прав на управление этим турниром',
        });
      }

      await prisma.$transaction(async (tx) => {
        // Находим все матчи турнира и их бронирования
        const matches = await tx.tournamentMatch.findMany({
          where: { tournamentId: id },
          select: { id: true, bookingId: true },
        });

        const bookingIds = matches
          .map((m) => m.bookingId)
          .filter((b): b is string => typeof b === 'string' && b.length > 0);

        // Удаляем матчи
        await tx.tournamentMatch.deleteMany({
          where: { tournamentId: id },
        });

        // Удаляем связанные брони площадок
        if (bookingIds.length > 0) {
          await tx.booking.deleteMany({
            where: { id: { in: bookingIds } },
          });
        }

        // Удаляем заявки
        await tx.tournamentApplication.deleteMany({
          where: { tournamentId: id },
        });

        // Удаляем сам турнир
        await tx.tournament.delete({
          where: { id },
        });
      });

      return res.json({ success: true, message: 'Турнир успешно удален' });
    } catch (err: any) {
      console.error('[TournamentsController.deleteTournament] Error:', err);
      return res.status(500).json({ success: false, message: 'Ошибка при удалении турнира' });
    }
  }

  /**
   * Ручное добавление команды в турнир организатором или админом
   */
  public static async manualAddTeam(req: AuthenticatedRequest, res: Response) {
    try {
      const userId = req.user?.id;
      if (!userId) {
        return res.status(401).json({ success: false, message: 'Необходима авторизация' });
      }

      const { id: tournamentId } = req.params;
      const tournament = await prisma.tournament.findUnique({
        where: { id: tournamentId },
      });

      if (!tournament) {
        return res.status(404).json({ success: false, message: 'Турнир не найден', error: 'Турнир не найден' });
      }

      if (!TournamentsController.canManage(req.user, tournament)) {
        return res.status(403).json({
          success: false,
          message: 'У вас нет прав на управление этим турниром',
          error: 'У вас нет прав на управление этим турниром',
        });
      }

      const { teamId, teamName, emblemConfig } = req.body;

      let targetTeamId = teamId;

      if (!targetTeamId) {
        // Сценарий Б: Быстрое создание новой команды
        const nameValidation = sanitizeAndValidateInput(teamName, {
          fieldName: 'Название команды',
          required: true,
          minLength: 3,
          maxLength: 50,
        });

        if (!nameValidation.isValid) {
          return res.status(400).json({ success: false, message: nameValidation.error });
        }

        const emblemResult = validateEmblemConfig(emblemConfig);
        const baseSlug = nameValidation.sanitized
          .toLowerCase()
          .replace(/[^a-z0-9а-яё]/gi, '-')
          .replace(/-+/g, '-')
          .slice(0, 30);
        const randomSuffix = crypto.randomBytes(3).toString('hex');
        const slug = `${baseSlug}-${randomSuffix}`;
        const inviteCode = crypto.randomBytes(4).toString('hex').toUpperCase();

        const createdTeam = await prisma.$transaction(async (tx) => {
          const newTeam = await tx.team.create({
            data: {
              name: nameValidation.sanitized,
              slug,
              inviteCode,
              sportType: tournament.sportType,
              emblemConfig: emblemResult.config as any,
              captainId: userId,
            },
          });

          await tx.teamRoster.create({
            data: {
              teamId: newTeam.id,
              userId: userId,
              role: 'CAPTAIN',
              jerseyNumber: 10,
              facePhotoData: '',
              verificationStatus: 'VERIFIED',
            },
          });

          return newTeam;
        });

        targetTeamId = createdTeam.id;
      }

      // Проверяем существование команды
      const team = await prisma.team.findUnique({
        where: { id: targetTeamId },
      });

      if (!team) {
        return res.status(404).json({ success: false, message: 'Команда не найдена' });
      }

      // Создаем/обновляем заявку со статусом APPROVED
      const application = await prisma.tournamentApplication.upsert({
        where: {
          tournamentId_teamId: {
            tournamentId,
            teamId: targetTeamId,
          },
        },
        create: {
          tournamentId,
          teamId: targetTeamId,
          status: 'APPROVED',
        },
        update: {
          status: 'APPROVED',
        },
        include: {
          team: {
            include: {
              captain: { select: { id: true, full_name: true, phone_number: true, email: true } },
              roster: { include: { user: { select: { id: true, full_name: true, avatar_url: true } } } },
            },
          },
        },
      });

      return res.status(200).json({
        success: true,
        message: 'Команда успешно добавлена в турнир',
        data: application,
      });
    } catch (err: any) {
      console.error('[TournamentsController.manualAddTeam] Error:', err);
      return res.status(500).json({ success: false, message: 'Ошибка при добавлении команды в турнир' });
    }
  }

  /**
   * Удаление (снятие) команды из списка участников турнира
   */
  public static async removeTeamFromTournament(req: AuthenticatedRequest, res: Response) {
    try {
      const { id: tournamentId, teamId } = req.params;
      const tournament = await prisma.tournament.findUnique({
        where: { id: tournamentId },
      });

      if (!tournament) {
        return res.status(404).json({ success: false, message: 'Турнир не найден', error: 'Турнир не найден' });
      }

      if (!TournamentsController.canManage(req.user, tournament)) {
        return res.status(403).json({
          success: false,
          message: 'У вас нет прав на управление этим турниром',
          error: 'У вас нет прав на управление этим турниром',
        });
      }

      const application = await prisma.tournamentApplication.findUnique({
        where: {
          tournamentId_teamId: {
            tournamentId,
            teamId,
          },
        },
      });

      if (!application) {
        return res.status(404).json({ success: false, message: 'Заявка команды не найдена в этом турнире' });
      }

      await prisma.tournamentApplication.delete({
        where: { id: application.id },
      });

      return res.json({ success: true, message: 'Команда успешно удалена из турнира' });
    } catch (err: any) {
      console.error('[TournamentsController.removeTeamFromTournament] Error:', err);
      return res.status(500).json({ success: false, message: 'Ошибка при удалении команды из турнира' });
    }
  }
}
