/**
 * @file matchesController.ts
 * @description Контроллер матчей турнира и Мобильного пульта судьи (Referee Console).
 * Обеспечивает предматчевый чек-ин, ведение протокола (голы, карточки, фолы, партии, овертаймы),
 * кнопку Undo и автоматическое продвижение победителя по турнирной сетке.
 */

import { Response } from 'express';
import { prisma } from '../config/prisma';
import { AuthenticatedRequest } from '../middlewares/authMiddleware';
import { BracketService } from '../services/bracketService';
import { InAppNotificationService } from '../services/inAppNotificationService';

export class MatchesController {
  /**
   * Получение детальной информации о матче
   */
  public static async getMatchById(req: AuthenticatedRequest, res: Response) {
    try {
      const { id } = req.params;

      const match = await prisma.tournamentMatch.findUnique({
        where: { id },
        include: {
          tournament: {
            select: {
              id: true,
              title: true,
              sportType: true,
              format: true,
              status: true,
              organizerId: true,
            },
          },
          teamA: {
            include: {
              captain: { select: { id: true, full_name: true, phone_number: true } },
              roster: {
                include: {
                  user: { select: { id: true, full_name: true, avatar_url: true } },
                },
              },
            },
          },
          teamB: {
            include: {
              captain: { select: { id: true, full_name: true, phone_number: true } },
              roster: {
                include: {
                  user: { select: { id: true, full_name: true, avatar_url: true } },
                },
              },
            },
          },
          ground: true,
          booking: true,
          referee: {
            select: { id: true, full_name: true, phone_number: true },
          },
        },
      });

      if (!match) {
        return res.status(404).json({ success: false, message: 'Матч не найден' });
      }

      return res.json({ success: true, data: match });
    } catch (err: any) {
      console.error('[MatchesController.getMatchById] Error:', err);
      return res.status(500).json({ success: false, message: 'Ошибка при получении матча' });
    }
  }

  /**
   * Судейский пульт: действия судьи (CHECK_IN, START_MATCH, SCORE_EVENT, UNDO, FINISH_MATCH)
   */
  public static async handleMatchAction(req: AuthenticatedRequest, res: Response) {
    try {
      const userId = req.user?.id;
      if (!userId) {
        return res.status(401).json({ success: false, message: 'Необходима авторизация' });
      }

      const { id } = req.params;
      const { action, payload } = req.body;

      const match = await prisma.tournamentMatch.findUnique({
        where: { id },
        include: {
          tournament: true,
          teamA: true,
          teamB: true,
        },
      });

      if (!match) {
        return res.status(404).json({ success: false, message: 'Матч не найден' });
      }

      // Проверка прав судьи / организатора / админа
      const isReferee = match.refereeId === userId;
      const isOrganizer = match.tournament.organizerId === userId;
      const isAdmin = req.user?.roles?.includes('admin');

      if (!isReferee && !isOrganizer && !isAdmin) {
        return res.status(403).json({
          success: false,
          message: 'Доступ к судейскому пульту разрешен только назначенному судье или организатору',
        });
      }

      const currentDetails = (match.matchDetails as any) || {
        timeline: [],
        scorers: [],
        attendedUserIds: [],
        historyStack: [],
        foulsA: 0,
        foulsB: 0,
        sets: [],
        currentSetA: 0,
        currentSetB: 0,
        penaltyA: 0,
        penaltyB: 0,
      };

      const historyStack = Array.isArray(currentDetails.historyStack) ? [...currentDetails.historyStack] : [];

      // 1. ПРЕДМАТЧЕВЫЙ ЧЕК-ИН (Проверка лиц)
      if (action === 'CHECK_IN') {
        const attended = payload?.attendedUserIds || req.body.attendedUserIds;
        const safeAttended = Array.isArray(attended) ? attended : [];

        const updated = await prisma.tournamentMatch.update({
          where: { id },
          data: {
            matchDetails: {
              ...currentDetails,
              attendedUserIds: safeAttended,
            },
          },
          include: { teamA: true, teamB: true, ground: true },
        });

        return res.json({ success: true, data: updated, message: 'Чек-ин сохранен' });
      }

      // 2. СТАРТ МАТЧА (LIVE)
      if (action === 'START_MATCH') {
        const updated = await prisma.tournamentMatch.update({
          where: { id },
          data: {
            status: 'LIVE',
            startTime: match.startTime || new Date(),
          },
          include: { teamA: true, teamB: true, ground: true },
        });

        // Переводим турнир в IN_PROGRESS, если он был SEEDED
        if (match.tournament.status === 'SEEDED') {
          await prisma.tournament.update({
            where: { id: match.tournamentId },
            data: { status: 'IN_PROGRESS' },
          });
        }

        return res.json({ success: true, data: updated, message: 'Матч начался (LIVE)' });
      }

      // 3. ОТМЕНА ДЕЙСТВИЯ (UNDO)
      if (action === 'UNDO') {
        if (historyStack.length === 0) {
          return res.status(400).json({ success: false, message: 'История действий пуста' });
        }

        const previousState = historyStack.pop();

        const updated = await prisma.tournamentMatch.update({
          where: { id },
          data: {
            scoreA: previousState.scoreA,
            scoreB: previousState.scoreB,
            matchDetails: {
              ...previousState.matchDetails,
              historyStack,
            },
          },
          include: { teamA: true, teamB: true, ground: true },
        });

        return res.json({ success: true, data: updated, message: 'Последнее действие отменено' });
      }

      // 4. СОБЫТИЯ СЧЕТА И ПРОТОКОЛА (SCORE_EVENT)
      if (action === 'SCORE_EVENT') {
        // Сохраняем слепок в стек для отмены Undo
        historyStack.push({
          scoreA: match.scoreA,
          scoreB: match.scoreB,
          matchDetails: JSON.parse(JSON.stringify(currentDetails)),
        });
        if (historyStack.length > 50) historyStack.shift();

        let newScoreA = match.scoreA;
        let newScoreB = match.scoreB;
        const timeline = Array.isArray(currentDetails.timeline) ? [...currentDetails.timeline] : [];
        const scorers = Array.isArray(currentDetails.scorers) ? [...currentDetails.scorers] : [];
        let foulsA = currentDetails.foulsA || 0;
        let foulsB = currentDetails.foulsB || 0;
        let currentSetA = currentDetails.currentSetA || 0;
        let currentSetB = currentDetails.currentSetB || 0;
        const sets = Array.isArray(currentDetails.sets) ? [...currentDetails.sets] : [];
        let penaltyA = currentDetails.penaltyA || 0;
        let penaltyB = currentDetails.penaltyB || 0;

        const eventType = payload?.type || payload?.eventType || req.body.eventType || req.body.type;
        const teamSide = payload?.team || req.body.team; // 'A' | 'B'

        // Футбол: ГОЛ
        if (eventType === 'GOAL') {
          if (teamSide === 'A') newScoreA += 1;
          else if (teamSide === 'B') newScoreB += 1;

          timeline.unshift({
            time: new Date().toISOString(),
            type: 'GOAL',
            team: teamSide,
            playerId: payload.playerId || null,
            playerName: payload.playerName || (payload.isAutogoal ? 'Автогол' : 'Игрок'),
            jerseyNumber: payload.jerseyNumber || null,
            isAutogoal: !!payload.isAutogoal,
            minute: payload.minute || null,
          });

          if (payload.playerId && !payload.isAutogoal) {
            scorers.push({
              playerId: payload.playerId,
              playerName: payload.playerName || 'Игрок',
              team: teamSide,
            });
          }
        }

        // Карточки: ЖК / КК
        else if (eventType === 'CARD') {
          const cardType = payload.cardType === 'RED' ? 'RED' : 'YELLOW';
          const prevYellows = timeline.filter(
            (e) => e.type === 'CARD' && e.playerId === payload.playerId && e.cardType === 'YELLOW'
          ).length;

          // Вторая желтая -> автоматическая красная
          const isSecondYellow = cardType === 'YELLOW' && prevYellows >= 1;
          const effectiveCard = isSecondYellow ? 'RED' : cardType;

          timeline.unshift({
            time: new Date().toISOString(),
            type: 'CARD',
            team: teamSide,
            playerId: payload.playerId,
            playerName: payload.playerName || 'Игрок',
            cardType: effectiveCard,
            isSecondYellow,
          });
        }

        // Командные фолы
        else if (eventType === 'FOUL') {
          if (teamSide === 'A') foulsA += 1;
          else foulsB += 1;

          timeline.unshift({
            time: new Date().toISOString(),
            type: 'FOUL',
            team: teamSide,
            foulNumber: teamSide === 'A' ? foulsA : foulsB,
          });
        }

        // Волейбол / Теннис: очко партии
        else if (eventType === 'POINT') {
          if (teamSide === 'A') currentSetA += 1;
          else currentSetB += 1;
        }

        // Волейбол: Завершение партии
        else if (eventType === 'FINISH_SET') {
          const winnerSide = currentSetA > currentSetB ? 'A' : 'B';
          if (winnerSide === 'A') newScoreA += 1;
          else newScoreB += 1;

          sets.push({
            setNumber: sets.length + 1,
            scoreA: currentSetA,
            scoreB: currentSetB,
            winner: winnerSide,
          });

          currentSetA = 0;
          currentSetB = 0;

          timeline.unshift({
            time: new Date().toISOString(),
            type: 'SET_FINISHED',
            setNumber: sets.length,
            winner: winnerSide,
          });
        }

        // Стритбол / Баскетбол: Начисление очков (+1, +2, +3)
        else if (eventType === 'POINTS') {
          const pts = Number(payload.points) || 1;
          if (teamSide === 'A') newScoreA += pts;
          else if (teamSide === 'B') newScoreB += pts;

          timeline.unshift({
            time: new Date().toISOString(),
            type: 'POINTS',
            team: teamSide,
            points: pts,
            playerName: payload.playerName || 'Игрок',
            jerseyNumber: payload.jerseyNumber || null,
          });
        }

        // Пенальти (серия послематчевых пенальти)
        else if (eventType === 'PENALTY') {
          if (payload.scored) {
            if (teamSide === 'A') penaltyA += 1;
            else penaltyB += 1;
          }

          timeline.unshift({
            time: new Date().toISOString(),
            type: 'PENALTY',
            team: teamSide,
            scored: !!payload.scored,
          });
        }

        const updated = await prisma.tournamentMatch.update({
          where: { id },
          data: {
            scoreA: newScoreA,
            scoreB: newScoreB,
            matchDetails: {
              ...currentDetails,
              timeline,
              scorers,
              foulsA,
              foulsB,
              currentSetA,
              currentSetB,
              sets,
              penaltyA,
              penaltyB,
              historyStack,
            },
          },
          include: { teamA: true, teamB: true, ground: true },
        });

        return res.json({ success: true, data: updated });
      }

      // 5. ЗАВЕРШЕНИЕ МАТЧА (Подписание протокола)
      if (action === 'FINISH_MATCH') {
        let winnerTeamId: string | null = payload?.winnerTeamId || req.body.winnerTeamId || null;
        if (!winnerTeamId) {
          if (match.scoreA > match.scoreB) {
            winnerTeamId = match.teamAId;
          } else if (match.scoreB > match.scoreA) {
            winnerTeamId = match.teamBId;
          } else {
            // Ничья: проверяем пенальти
            const penaltyA = currentDetails.penaltyA || 0;
            const penaltyB = currentDetails.penaltyB || 0;
            if (penaltyA > penaltyB) winnerTeamId = match.teamAId;
            else if (penaltyB > penaltyA) winnerTeamId = match.teamBId;
            else winnerTeamId = match.teamAId; // fallback
          }
        }

        const updated = await prisma.tournamentMatch.update({
          where: { id },
          data: {
            status: 'COMPLETED',
            winnerTeamId,
            endTime: new Date(),
          },
          include: { teamA: true, teamB: true, ground: true },
        });

        // Автоматическое продвижение победителя в следующий матч сетки плей-офф
        if (winnerTeamId) {
          await BracketService.advanceWinner(match.id, winnerTeamId);
        }

        // Уведомления капитанам команд с результатом
        const winnerTeam = winnerTeamId === match.teamAId ? match.teamA : match.teamB;
        const scoreStr = `${updated.scoreA} : ${updated.scoreB}`;

        if (match.teamA?.captainId) {
          await InAppNotificationService.createNotification({
            userId: match.teamA.captainId,
            type: 'VERIFY_GAME',
            title: 'Матч завершен!',
            message: `Матч ${match.teamA.name} против ${match.teamB?.name || 'BYE'} завершился со счетом ${scoreStr}. Победитель: ${winnerTeam?.name || 'Ничья'}.`,
          });
        }
        if (match.teamB?.captainId) {
          await InAppNotificationService.createNotification({
            userId: match.teamB.captainId,
            type: 'VERIFY_GAME',
            title: 'Матч завершен!',
            message: `Матч ${match.teamB.name} против ${match.teamA?.name || 'BYE'} завершился со счетом ${scoreStr}. Победитель: ${winnerTeam?.name || 'Ничья'}.`,
          });
        }

        return res.json({
          success: true,
          data: updated,
          message: 'Протокол подписан, матч официально завершен!',
        });
      }

      return res.status(400).json({ success: false, message: 'Неизвестное действие судейского пульта' });
    } catch (err: any) {
      console.error('[MatchesController.handleMatchAction] Error:', err);
      return res.status(500).json({ success: false, message: 'Ошибка при выполнении действия судьи' });
    }
  }
}
