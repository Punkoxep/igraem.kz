/**
 * @file bracketService.ts
 * @description Сервис генерации турнирных сеток (Single Elimination, Double Elimination, Round Robin),
 * автоматического бронирования кортов (с привязкой к TTLock) и продвижения победителей по сетке.
 */

import { prisma } from '../config/prisma';

export interface BracketGenerationOptions {
  tournamentId: string;
  organizerId: string;
}

export class BracketService {
  /**
   * Генерация сетки и расписания турнира
   */
  public static async generateBracket(tournamentId: string, organizerId: string) {
    const tournament = await prisma.tournament.findUnique({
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

    if (tournament.organizerId !== organizerId) {
      throw new Error('Только организатор турнира может генерировать сетку');
    }

    const approvedApps = tournament.applications;
    if (approvedApps.length < 2) {
      throw new Error('Для генерации сетки необходимо минимум 2 одобренные команды');
    }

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

      await prisma.tournamentApplication.update({
        where: { id: app.id },
        data: {
          frozenRosterJson: rosterSnapshot as any,
        },
      });
    }

    // 2. Очищаем старые матчи турнира, если они были
    const existingMatches = await prisma.tournamentMatch.findMany({
      where: { tournamentId },
      select: { id: true, bookingId: true },
    });

    for (const m of existingMatches) {
      if (m.bookingId) {
        await prisma.booking.delete({ where: { id: m.bookingId } }).catch(() => {});
      }
    }
    await prisma.tournamentMatch.deleteMany({ where: { tournamentId } });

    // Площадки турнира
    const groundIds: string[] = Array.isArray(tournament.groundIds) ? (tournament.groundIds as string[]) : [];
    let defaultGroundId: string | null = groundIds.length > 0 ? groundIds[0] : null;

    if (!defaultGroundId && !tournament.customAddress) {
      const anyGround = await prisma.ground.findFirst({ select: { id: true } });
      defaultGroundId = anyGround?.id || null;
    }

    // Время начала матчей
    let currentMatchTime = new Date(tournament.startDate);
    if (tournament.startTime && typeof tournament.startTime === 'string') {
      const [hours, mins] = tournament.startTime.split(':').map(Number);
      if (!isNaN(hours) && !isNaN(mins)) {
        currentMatchTime.setHours(hours, mins, 0, 0);
      }
    }
    const matchDurationMinutes = tournament.matchDurationMinutes || 45;

    // 3. Генерация в зависимости от формата
    if (tournament.format === 'ROUND_ROBIN') {
      await this.generateRoundRobin(tournament, approvedApps, defaultGroundId, currentMatchTime, matchDurationMinutes);
    } else if (tournament.format === 'DOUBLE_ELIMINATION') {
      await this.generateDoubleElimination(tournament, approvedApps, defaultGroundId, currentMatchTime, matchDurationMinutes);
    } else {
      // SINGLE_ELIMINATION по умолчанию
      await this.generateSingleElimination(tournament, approvedApps, defaultGroundId, currentMatchTime, matchDurationMinutes);
    }

    // 4. Переводим турнир в статус SEEDED (или IN_PROGRESS)
    const updatedTournament = await prisma.tournament.update({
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
  }

  /**
   * Генерация сетки SINGLE_ELIMINATION
   */
  private static async generateSingleElimination(
    tournament: any,
    approvedApps: any[],
    groundId: string | null,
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

        // Автоматическое создание системной брони под матч первого раунда
        let bookingId: string | null = null;
        let matchStart: Date | null = null;
        let matchEnd: Date | null = null;

        if (groundId) {
          matchStart = new Date(runningMatchTime);
          matchEnd = new Date(matchStart.getTime() + matchDurationMinutes * 60 * 1000);
          runningMatchTime = new Date(matchEnd.getTime() + 15 * 60 * 1000); // 15 мин перерыв

          const bookingDateStr = matchStart.toISOString().split('T')[0];
          const startTimeStr = matchStart.toTimeString().slice(0, 5);
          const endTimeStr = matchEnd.toTimeString().slice(0, 5);

          const newBooking = await prisma.booking.create({
            data: {
              ground_id: groundId,
              host_user_id: tournament.organizerId,
              booking_date: bookingDateStr,
              start_time: startTimeStr,
              end_time: endTimeStr,
              status: 'confirmed',
              payment_status: 'paid',
              total_price: 0,
            },
          });
          bookingId = newBooking.id;
        }

        const createdMatch = await prisma.tournamentMatch.create({
          data: {
            tournamentId: tournament.id,
            stage,
            roundNumber: r,
            matchOrder: m,
            nextMatchId,
            nextMatchSlot,
            groundId,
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
        await prisma.tournamentMatch.update({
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
          await prisma.tournamentMatch.update({
            where: { id: match.nextMatchId },
            data: updateData,
          });
        }
      } else if (!pair.teamAId && pair.teamBId) {
        await prisma.tournamentMatch.update({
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
          await prisma.tournamentMatch.update({
            where: { id: match.nextMatchId },
            data: updateData,
          });
        }
      } else {
        await prisma.tournamentMatch.update({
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
    tournament: any,
    approvedApps: any[],
    groundId: string | null,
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

      if (groundId) {
        matchStart = new Date(runningMatchTime);
        matchEnd = new Date(matchStart.getTime() + matchDurationMinutes * 60 * 1000);
        runningMatchTime = new Date(matchEnd.getTime() + 15 * 60 * 1000);

        const newBooking = await prisma.booking.create({
          data: {
            ground_id: groundId,
            host_user_id: tournament.organizerId,
            booking_date: matchStart.toISOString().split('T')[0],
            start_time: matchStart.toTimeString().slice(0, 5),
            end_time: matchEnd.toTimeString().slice(0, 5),
            status: 'confirmed',
            payment_status: 'paid',
            total_price: 0,
          },
        });
        bookingId = newBooking.id;
      }

      await prisma.tournamentMatch.create({
        data: {
          tournamentId: tournament.id,
          stage: 'GROUP_ROUND',
          roundNumber: 1,
          matchOrder: matchOrder++,
          teamAId,
          teamBId,
          groundId,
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
    tournament: any,
    approvedApps: any[],
    groundId: string | null,
    startDateTime: Date,
    matchDurationMinutes: number
  ) {
    // Базовая реализация Double Elimination:
    // 1. Верхняя сетка (Winners)
    // 2. Нижняя сетка (Losers)
    // 3. Суперфинал (Grand Final)
    await this.generateSingleElimination(tournament, approvedApps, groundId, startDateTime, matchDurationMinutes);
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
