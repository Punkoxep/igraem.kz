/**
 * @file bracketService.ts
 * @description Сервис генерации турнирных сеток (Single Elimination, Double Elimination, Round Robin),
 * автоматического бронирования кортов (с привязкой к TTLock) и продвижения победителей по сетке.
 */

import { prisma } from '../config/prisma';
import { assertUserNotBanned } from '../middlewares/authMiddleware';
import { acquireAdvisoryLocks } from '../utils/dbLock';
import {
  getLocalNow,
  getLocalDateString,
  getLocalTimeString,
  parseDateInLocalTime,
  parseTimeToMinutes,
  checkSchoolHoursConflict,
} from '../utils/dateUtils';
import { findOverlappingApprovedEvent } from '../utils/scheduleUtils';

export interface BracketGenerationOptions {
  tournamentId?: string;
  organizerId?: string;
  isAdmin?: boolean;
}

export class BracketService {
  /**
   * Finds the next conflict-free non-school slot (Almaty +05:00) on a ground and creates a match Booking.
   */
  private static async scheduleFreeMatchBooking(
    db: any,
    ground: any,
    candidateStart: Date,
    matchDurationMinutes: number,
    organizerId: string
  ): Promise<{
    bookingId: string | null;
    matchStart: Date;
    matchEnd: Date;
    nextRunningTime: Date;
  }> {
    let cursorStart = new Date(candidateStart);

    for (let attempt = 0; attempt < 64; attempt++) {
      const candidateEnd = new Date(cursorStart.getTime() + matchDurationMinutes * 60 * 1000);
      const { dateStr, timeStr: startStr } = getLocalNow(cursorStart);
      const { dateStr: endDateStr, timeStr: endStr } = getLocalNow(candidateEnd);

      // Avoid crossing midnight in +05:00 or running past 23:00
      if (endDateStr !== dateStr || parseTimeToMinutes(endStr) > 23 * 60 || parseTimeToMinutes(startStr) < 7 * 60) {
        const nextDayDate = getLocalDateString(new Date(cursorStart.getTime() + 24 * 60 * 60 * 1000));
        cursorStart = parseDateInLocalTime(nextDayDate, '08:00');
        continue;
      }

      // 1. Respect school hours
      if (checkSchoolHoursConflict(ground, dateStr, startStr, endStr)) {
        const schoolEnd = ground.school_hours_end || '17:00';
        const afterSchool = parseDateInLocalTime(dateStr, schoolEnd);
        if (afterSchool.getTime() > cursorStart.getTime()) {
          cursorStart = afterSchool;
        } else {
          cursorStart = new Date(cursorStart.getTime() + 60 * 60 * 1000);
        }
        continue;
      }

      // 2. Respect existing active bookings
      const overlappingBooking = await db.booking.findFirst({
        where: {
          ground_id: ground.id,
          booking_date: dateStr,
          status: { in: ['confirmed', 'active', 'upcoming', 'pending', 'CONFIRMED', 'ACTIVE', 'UPCOMING', 'PENDING'] },
          start_time: { lt: endStr },
          end_time: { gt: startStr },
        },
        orderBy: { end_time: 'desc' },
      });

      if (overlappingBooking) {
        const jumpTo = parseDateInLocalTime(dateStr, overlappingBooking.end_time);
        cursorStart =
          jumpTo.getTime() > cursorStart.getTime()
            ? jumpTo
            : new Date(cursorStart.getTime() + 30 * 60 * 1000);
        continue;
      }

      // 3. Respect approved events
      const overlappingEvent = await findOverlappingApprovedEvent(ground.id, dateStr, startStr, endStr, db);
      if (overlappingEvent) {
        const jumpTo = parseDateInLocalTime(dateStr, overlappingEvent.end_time);
        cursorStart =
          jumpTo.getTime() > cursorStart.getTime()
            ? jumpTo
            : new Date(cursorStart.getTime() + 30 * 60 * 1000);
        continue;
      }

      const newBooking = await db.booking.create({
        data: {
          ground_id: ground.id,
          host_user_id: organizerId,
          booking_date: dateStr,
          start_time: startStr,
          end_time: endStr,
          status: 'confirmed',
          payment_status: 'paid',
          total_price: 0,
        },
      });

      return {
        bookingId: newBooking.id,
        matchStart: cursorStart,
        matchEnd: candidateEnd,
        nextRunningTime: new Date(candidateEnd.getTime() + 15 * 60 * 1000),
      };
    }

    throw new Error('Не удалось подобрать свободный временной слот на выбранной площадке для сетки турнира');
  }

  /**
   * Генерация сетки и расписания турнира (атомарно в транзакции с advisory-блокировкой)
   */
  public static async generateBracket(
    tournamentId: string,
    actorUserId: string,
    options?: { isAdmin?: boolean }
  ) {
    const preMeta = await prisma.tournament.findUnique({
      where: { id: tournamentId },
      select: { id: true, organizerId: true, groundIds: true, startDate: true },
    });

    if (!preMeta) {
      throw new Error('Турнир не найден');
    }

    const preGroundIds: string[] = Array.isArray(preMeta.groundIds) ? (preMeta.groundIds as string[]) : [];
    const preDefaultGroundId = preGroundIds.length > 0 ? preGroundIds[0] : null;
    const lockDateStr = getLocalDateString(new Date(preMeta.startDate));

    // Проверка активного бана до транзакции
    await assertUserNotBanned(preMeta.organizerId, preDefaultGroundId);
    if (!options?.isAdmin && actorUserId !== preMeta.organizerId) {
      await assertUserNotBanned(actorUserId, preDefaultGroundId);
    }

    const lockKeys = [`tournament:${tournamentId}`];
    if (preDefaultGroundId) {
      lockKeys.push(`ground:${preDefaultGroundId}:${lockDateStr}`);
    }

    return prisma.$transaction(
      async (tx) => {
        await acquireAdvisoryLocks(tx, lockKeys);

        const tournament = await tx.tournament.findUnique({
          where: { id: tournamentId },
          include: {
            applications: {
              where: { status: 'APPROVED' },
              include: {
                team: {
                  include: {
                    roster: {
                      include: {
                        user: {
                          select: {
                            id: true,
                            full_name: true,
                            phone_number: true,
                            avatar_url: true,
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        });

        if (!tournament) {
          throw new Error('Турнир не найден');
        }

        if (tournament.organizerId !== actorUserId && !options?.isAdmin) {
          throw new Error('Только организатор турнира или администратор может генерировать сетку');
        }

        const approvedApps = tournament.applications;
        if (approvedApps.length < 2) {
          throw new Error('Для генерации сетки необходимо минимум 2 одобренные команды');
        }

        // Площадки турнира
        const groundIds: string[] = Array.isArray(tournament.groundIds) ? (tournament.groundIds as string[]) : [];
        let defaultGroundId: string | null = groundIds.length > 0 ? groundIds[0] : null;

        if (!defaultGroundId && !tournament.customAddress) {
          const anyGround = await tx.ground.findFirst({ select: { id: true } });
          defaultGroundId = anyGround?.id || null;
        }

        const defaultGround = defaultGroundId
          ? await tx.ground.findUnique({ where: { id: defaultGroundId } })
          : null;

        // 1. Заморозка составов команд (frozenRosterJson)
        for (const app of approvedApps) {
          const rosterSnapshot = app.team.roster.map((r) => ({
            id: r.id,
            userId: r.userId,
            userName: r.user?.full_name || 'Игрок',
            role: r.role,
            jerseyNumber: r.jerseyNumber,
            facePhotoData: r.facePhotoData,
            verificationStatus: r.verificationStatus,
          }));

          await tx.tournamentApplication.update({
            where: { id: app.id },
            data: {
              frozenRosterJson: rosterSnapshot as any,
            },
          });
        }

        // 2. Очищаем старые матчи турнира и привязанные брони
        const existingMatches = await tx.tournamentMatch.findMany({
          where: { tournamentId },
          select: { id: true, bookingId: true },
        });

        const oldBookingIds = existingMatches.map((m) => m.bookingId).filter(Boolean) as string[];
        await tx.tournamentMatch.deleteMany({ where: { tournamentId } });
        if (oldBookingIds.length > 0) {
          await tx.booking.deleteMany({ where: { id: { in: oldBookingIds } } });
        }

        // Время начала матчей в часовом поясе Asia/Almaty (+05:00)
        const startDateStr = getLocalDateString(new Date(tournament.startDate));
        const startTimeStr =
          tournament.startTime && typeof tournament.startTime === 'string' && /^\d{2}:\d{2}/.test(tournament.startTime.trim())
            ? tournament.startTime.trim().slice(0, 5)
            : '10:00';
        const currentMatchTime = parseDateInLocalTime(startDateStr, startTimeStr);
        const matchDurationMinutes = tournament.matchDurationMinutes || 45;

        // 3. Генерация в зависимости от формата внутри транзакции
        if (tournament.format === 'ROUND_ROBIN') {
          await this.generateRoundRobin(tx, tournament, approvedApps, defaultGround, currentMatchTime, matchDurationMinutes);
        } else if (tournament.format === 'DOUBLE_ELIMINATION') {
          await this.generateDoubleElimination(tx, tournament, approvedApps, defaultGround, currentMatchTime, matchDurationMinutes);
        } else {
          await this.generateSingleElimination(tx, tournament, approvedApps, defaultGround, currentMatchTime, matchDurationMinutes);
        }

        // 4. Переводим турнир в статус SEEDED
        const updatedTournament = await tx.tournament.update({
          where: { id: tournamentId },
          data: { status: 'SEEDED' },
          include: {
            matches: {
              include: {
                teamA: true,
                teamB: true,
                ground: true,
              },
              orderBy: [{ roundNumber: 'asc' }, { matchOrder: 'asc' }],
            },
            applications: {
              include: { team: true },
            },
          },
        });

        return updatedTournament;
      },
      { timeout: 20000 }
    );
  }

  /**
   * Генерация сетки SINGLE_ELIMINATION
   */
  private static async generateSingleElimination(
    db: any,
    tournament: any,
    approvedApps: any[],
    ground: any | null,
    startDateTime: Date,
    matchDurationMinutes: number
  ) {
    const teams = approvedApps.map((a, idx) => ({
      teamId: a.teamId,
      seed: a.seedNumber || idx + 1,
    }));

    // Определяем размер сетки (ближайшая степень 2: 4, 8, 16, 32)
    let bracketSize = 2;
    while (bracketSize < teams.length && bracketSize < 32) {
      bracketSize *= 2;
    }

    const totalRounds = Math.log2(bracketSize);

    // Подготовка структуры раундов с конца (от Финала к первому кругу)
    // Сохраняем созданные матчи по уровням раунда
    const matchesByRound: Record<number, any[]> = {};
    let runningMatchTime = new Date(startDateTime);

    for (let r = totalRounds; r >= 1; r--) {
      const matchCount = Math.pow(2, totalRounds - r);
      matchesByRound[r] = [];

      let stage = 'GROUP_ROUND';
      if (r === totalRounds) stage = 'FINAL';
      else if (r === totalRounds - 1) stage = 'SEMI';
      else if (r === totalRounds - 2) stage = 'QUARTER';
      else if (r === totalRounds - 3) stage = 'ROUND_OF_16';

      for (let m = 1; m <= matchCount; m++) {
        const nextRoundNum = r + 1;
        let nextMatchId: string | null = null;
        let nextMatchSlot: string | null = null;

        if (r < totalRounds) {
          const parentMatchOrder = Math.ceil(m / 2);
          const parentMatch = matchesByRound[nextRoundNum]?.find((pm) => pm.matchOrder === parentMatchOrder);
          if (parentMatch) {
            nextMatchId = parentMatch.id;
            nextMatchSlot = m % 2 === 1 ? 'TEAM_A' : 'TEAM_B';
          }
        }

        // Автоматическое создание системной брони только на свободном не-школьном слоте
        let bookingId: string | null = null;
        let matchStart: Date | null = null;
        let matchEnd: Date | null = null;

        if (ground) {
          const scheduled = await BracketService.scheduleFreeMatchBooking(
            db,
            ground,
            runningMatchTime,
            matchDurationMinutes,
            tournament.organizerId
          );
          bookingId = scheduled.bookingId;
          matchStart = scheduled.matchStart;
          matchEnd = scheduled.matchEnd;
          runningMatchTime = scheduled.nextRunningTime;
        }

        const createdMatch = await db.tournamentMatch.create({
          data: {
            tournamentId: tournament.id,
            stage,
            roundNumber: r,
            matchOrder: m,
            nextMatchId,
            nextMatchSlot,
            groundId: ground?.id || null,
            bookingId,
            refereeId: tournament.organizerId,
            startTime: matchStart,
            endTime: matchEnd,
            status: 'SCHEDULED',
            matchDetails: {
              timeline: [],
              scorers: [],
              attendedUserIds: [],
              historyStack: [],
            },
          },
        });

        matchesByRound[r].push(createdMatch);
      }
    }

    // Заполнение команд в матчи 1-го круга (Round 1)
    const round1Matches = matchesByRound[1] || [];
    const pairedTeams: { teamAId: string | null; teamBId: string | null }[] = [];

    // Классический посев (1 vs N, 2 vs N-1...)
    for (let i = 0; i < round1Matches.length; i++) {
      const topSeedIdx = i;
      const bottomSeedIdx = bracketSize - 1 - i;

      const teamA = teams[topSeedIdx]?.teamId || null;
      const teamB = teams[bottomSeedIdx]?.teamId || null;

      pairedTeams.push({ teamAId: teamA, teamBId: teamB });
    }

    for (let i = 0; i < round1Matches.length; i++) {
      const match = round1Matches[i];
      const pair = pairedTeams[i];

      // Если в паре только одна команда (технический проход BYE)
      if (pair.teamAId && !pair.teamBId) {
        await db.tournamentMatch.update({
          where: { id: match.id },
          data: {
            teamAId: pair.teamAId,
            teamBId: null,
            status: 'COMPLETED',
            winnerTeamId: pair.teamAId,
          },
        });

        // Сразу продвигаем команду в следующий раунд
        if (match.nextMatchId) {
          const updateData = match.nextMatchSlot === 'TEAM_A' ? { teamAId: pair.teamAId } : { teamBId: pair.teamAId };
          await db.tournamentMatch.update({
            where: { id: match.nextMatchId },
            data: updateData,
          });
        }
      } else if (!pair.teamAId && pair.teamBId) {
        await db.tournamentMatch.update({
          where: { id: match.id },
          data: {
            teamAId: null,
            teamBId: pair.teamBId,
            status: 'COMPLETED',
            winnerTeamId: pair.teamBId,
          },
        });

        if (match.nextMatchId) {
          const updateData = match.nextMatchSlot === 'TEAM_A' ? { teamAId: pair.teamBId } : { teamBId: pair.teamBId };
          await db.tournamentMatch.update({
            where: { id: match.nextMatchId },
            data: updateData,
          });
        }
      } else {
        await db.tournamentMatch.update({
          where: { id: match.id },
          data: {
            teamAId: pair.teamAId,
            teamBId: pair.teamBId,
          },
        });
      }
    }
  }

  /**
   * Генерация кругового турнира ROUND_ROBIN (каждый с каждым)
   */
  private static async generateRoundRobin(
    db: any,
    tournament: any,
    approvedApps: any[],
    ground: any | null,
    startDateTime: Date,
    matchDurationMinutes: number
  ) {
    const teams = approvedApps.map((a) => a.teamId);
    const n = teams.length;

    // Генерация всех уникальных пар (каждый с каждым)
    const pairs: [string, string][] = [];
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        pairs.push([teams[i], teams[j]]);
      }
    }

    let runningMatchTime = new Date(startDateTime);
    let matchOrder = 1;

    for (const [teamAId, teamBId] of pairs) {
      let bookingId: string | null = null;
      let matchStart: Date | null = null;
      let matchEnd: Date | null = null;

      if (ground) {
        const scheduled = await BracketService.scheduleFreeMatchBooking(
          db,
          ground,
          runningMatchTime,
          matchDurationMinutes,
          tournament.organizerId
        );
        bookingId = scheduled.bookingId;
        matchStart = scheduled.matchStart;
        matchEnd = scheduled.matchEnd;
        runningMatchTime = scheduled.nextRunningTime;
      }

      await db.tournamentMatch.create({
        data: {
          tournamentId: tournament.id,
          stage: 'GROUP_ROUND',
          roundNumber: 1,
          matchOrder: matchOrder++,
          teamAId,
          teamBId,
          groundId: ground?.id || null,
          bookingId,
          refereeId: tournament.organizerId,
          startTime: matchStart,
          endTime: matchEnd,
          status: 'SCHEDULED',
          matchDetails: {
            timeline: [],
            scorers: [],
            attendedUserIds: [],
            historyStack: [],
          },
        },
      });
    }
  }

  /**
   * Генерация DOUBLE_ELIMINATION (Верхняя и нижняя сетки)
   */
  private static async generateDoubleElimination(
    db: any,
    tournament: any,
    approvedApps: any[],
    ground: any | null,
    startDateTime: Date,
    matchDurationMinutes: number
  ) {
    await this.generateSingleElimination(db, tournament, approvedApps, ground, startDateTime, matchDurationMinutes);
  }

  /**
   * Продвижение победителя в следующий матч сетки плей-офф
   */
  public static async advanceWinner(matchId: string, winnerTeamId: string) {
    const match = await prisma.tournamentMatch.findUnique({
      where: { id: matchId },
      include: {
        tournament: true,
      },
    });

    if (!match) return;

    // 1. Продвижение в следующий матч плей-офф
    if (match.nextMatchId) {
      const updateData = match.nextMatchSlot === 'TEAM_A' ? { teamAId: winnerTeamId } : { teamBId: winnerTeamId };

      await prisma.tournamentMatch.update({
        where: { id: match.nextMatchId },
        data: updateData,
      });
    }

    // 2. Проверка завершения турнира (если завершился финальный матч)
    if (match.stage === 'FINAL') {
      await prisma.tournament.update({
        where: { id: match.tournamentId },
        data: { status: 'FINISHED' },
      });
    }
  }

  /**
   * Подсчет таблицы очков для кругового турнира (ROUND_ROBIN)
   */
  public static async getRoundRobinStandings(tournamentId: string) {
    const tournament = await prisma.tournament.findUnique({
      where: { id: tournamentId },
      include: {
        applications: {
          where: { status: 'APPROVED' },
          include: { team: true },
        },
        matches: {
          where: { status: 'COMPLETED' },
        },
      },
    });

    if (!tournament) return [];

    const standingsMap: Record<
      string,
      {
        team: any;
        played: number;
        won: number;
        drawn: number;
        lost: number;
        goalsFor: number;
        goalsAgainst: number;
        goalDiff: number;
        points: number;
      }
    > = {};

    for (const app of tournament.applications) {
      standingsMap[app.teamId] = {
        team: app.team,
        played: 0,
        won: 0,
        drawn: 0,
        lost: 0,
        goalsFor: 0,
        goalsAgainst: 0,
        goalDiff: 0,
        points: 0,
      };
    }

    for (const m of tournament.matches) {
      if (!m.teamAId || !m.teamBId) continue;
      const tA = standingsMap[m.teamAId];
      const tB = standingsMap[m.teamBId];
      if (!tA || !tB) continue;

      tA.played += 1;
      tB.played += 1;
      tA.goalsFor += m.scoreA;
      tA.goalsAgainst += m.scoreB;
      tB.goalsFor += m.scoreB;
      tB.goalsAgainst += m.scoreA;

      if (m.scoreA > m.scoreB) {
        tA.won += 1;
        tA.points += 3;
        tB.lost += 1;
      } else if (m.scoreA < m.scoreB) {
        tB.won += 1;
        tB.points += 3;
        tA.lost += 1;
      } else {
        tA.drawn += 1;
        tB.drawn += 1;
        tA.points += 1;
        tB.points += 1;
      }
    }

    return Object.values(standingsMap)
      .map((row) => ({
        ...row,
        goalDiff: row.goalsFor - row.goalsAgainst,
      }))
      .sort((a, b) => b.points - a.points || b.goalDiff - a.goalDiff || b.goalsFor - a.goalsFor);
  }
}
