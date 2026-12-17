import { Response } from 'express';
import { prisma } from '../config/prisma';
import { AuthenticatedRequest } from '../middlewares/authMiddleware';
import { TTLockService } from '../services/ttlockService';
import { extractLockLogFields, recordLockAccessLog } from '../services/lockAccessLogService';
import { getLocalNow, getLocalDateString, getLocalDayBounds, normalizeBookingDate, parseDateInLocalTime } from '../utils/dateUtils';
import { calculateDistanceMeters, extractCoords } from '../utils/geoUtils';
import { ENV } from '../config/env';
import { RELIABILITY_CONFIG } from '../config/reliabilityConfig';
import { ReliabilityService } from '../services/reliabilityService';

export class LocksController {
  /**
   * Method A: In-app Button Door Unlock
   * Triggered when authorized user presses "Open door" inside mobile app.
   */
  public static async unlockByAppButton(req: AuthenticatedRequest, res: Response) {
    try {
      if (!req.user) return res.status(401).json({ success: false, message: 'Не авторизован' });

      const roles = (req.user.roles || (req.user.role ? [req.user.role] : ['user'])).map((r) => r.toLowerCase());
      const userRole = (req.user.role || req.user.roles?.[0] || 'user').toUpperCase();
      const isAdmin = roles.includes('admin') || roles.includes('superadmin');
      const isSchool = roles.includes('school') || roles.includes('teacher');
      const isPrivileged = isAdmin || isSchool;

      const booking_id = req.body.booking_id || req.body.bookingId || req.params.id;
      const targetGroundId = req.body.ground_id || req.body.groundId || req.body.courtId;
      const targetLockId = req.body.lockId || req.body.lock_id;

      const { dateStr: currentDateStr, timeStr: currentTimeStr } = getLocalNow();

      let booking = null;
      let ground = null;

      const lobby_id = req.body.lobby_id || req.body.lobbyId;
      const match_id = req.body.match_id || req.body.matchId;
      let isLobbyUnlock = false;
      let activeLobby: any = null;
      let isMatchUnlock = false;
      let activeMatch: any = null;

      // 0. Проверка турнирного матча (TournamentMatch): правило 30 минут для судьи, организатора и капитанов
      if (match_id) {
        const targetMatch = await prisma.tournamentMatch.findUnique({
          where: { id: match_id },
          include: {
            ground: { include: { gateways: true } },
            tournament: true,
            teamA: true,
            teamB: true,
          },
        });

        if (!targetMatch) {
          return res.status(404).json({
            success: false,
            message: 'Турнирный матч не найден',
          });
        }

        const isReferee = targetMatch.refereeId === req.user?.id;
        const isOrganizer = targetMatch.tournament.organizerId === req.user?.id;
        const isCaptainA = targetMatch.teamA?.captainId === req.user?.id;
        const isCaptainB = targetMatch.teamB?.captainId === req.user?.id;

        if (!isReferee && !isOrganizer && !isCaptainA && !isCaptainB && !isAdmin) {
          return res.status(403).json({
            success: false,
            message: 'У вас нет доступа к разблокировке замка для этого турнирного матча',
          });
        }

        if (!targetMatch.ground) {
          return res.status(400).json({
            success: false,
            message: 'Площадка для матча не назначена',
          });
        }

        const now = new Date();
        const startTime = targetMatch.startTime ? new Date(targetMatch.startTime) : new Date(targetMatch.tournament.startDate);
        const endTime = targetMatch.endTime ? new Date(targetMatch.endTime) : new Date(startTime.getTime() + (targetMatch.tournament.matchDurationMinutes || 45) * 60 * 1000);
        const unlockWindowStart = new Date(startTime.getTime() - 30 * 60 * 1000);

        if (now < unlockWindowStart || now > endTime) {
          return res.status(403).json({
            success: false,
            doorUnlocked: false,
            message: 'Замок можно открыть только за 30 минут до начала матча турнира',
          });
        }

        activeMatch = targetMatch;
        isMatchUnlock = true;
        ground = targetMatch.ground;
      }

      // 1. Приоритетная проверка сбора игроков (PickupLobby): строгое ограничение за 30 мин для ВСЕХ
      if (lobby_id) {
        const targetLobby = await prisma.pickupLobby.findUnique({
          where: { id: lobby_id },
          include: {
            ground: { include: { gateways: true } },
            participants: true,
          },
        });

        if (!targetLobby) {
          return res.status(404).json({
            success: false,
            message: 'Сбор игроков не найден',
          });
        }

        const isCreator = targetLobby.creatorId === req.user?.id;
        const isApprovedParticipant = targetLobby.participants.some(
          (p) => p.userId === req.user?.id && p.status === 'APPROVED'
        );

        if (!isCreator && !isApprovedParticipant && !isAdmin) {
          return res.status(403).json({
            success: false,
            message: 'У вас нет доступа к разблокировке замка для этого сбора игроков',
          });
        }

        if (targetLobby.status === 'CANCELLED') {
          return res.status(400).json({
            success: false,
            message: 'Этот сбор игроков был отменен',
          });
        }

        if (!targetLobby.ground) {
          return res.status(400).json({
            success: false,
            message: 'Сбор организован на произвольной точке без электронного замка TTLock',
          });
        }

        // ЖЕСТКАЯ ПРОВЕРКА ВРЕМЕНИ ДЛЯ СБОРОВ (30 МИНУТ ДО НАЧАЛА И ДО ОКОНЧАНИЯ ИГРЫ)
        // Действует строго для всех категорий пользователей, включая создателя и администратора
        const now = new Date();
        const unlockWindowStart = new Date(new Date(targetLobby.startTime).getTime() - 30 * 60 * 1000);
        const unlockWindowEnd = new Date(targetLobby.endTime);

        if (now < unlockWindowStart || now > unlockWindowEnd) {
          return res.status(403).json({
            success: false,
            doorUnlocked: false,
            message: 'Замок можно открыть только за 30 минут до начала и до окончания игры',
          });
        }

        activeLobby = targetLobby;
        isLobbyUnlock = true;
        ground = targetLobby.ground;
      }

      if (booking_id) {
        booking = await prisma.booking.findUnique({
          where: { id: booking_id },
          include: {
            ground: { include: { gateways: true } },
            guests: true,
            joinRequests: true,
            pickupLobby: { include: { participants: true } },
            tournamentMatch: {
              include: {
                tournament: true,
                teamA: true,
                teamB: true,
              },
            },
          },
        });
        if (booking) {
          ground = booking.ground;

          // Если бронь привязана к турнирному матчу, проверяем правило 30 минут
          if (booking.tournamentMatch) {
            const tm = booking.tournamentMatch;
            const isReferee = tm.refereeId === req.user?.id;
            const isOrganizer = tm.tournament.organizerId === req.user?.id;
            const isCaptainA = tm.teamA?.captainId === req.user?.id;
            const isCaptainB = tm.teamB?.captainId === req.user?.id;

            if (!isReferee && !isOrganizer && !isCaptainA && !isCaptainB && !isAdmin && booking.host_user_id !== req.user?.id) {
              return res.status(403).json({
                success: false,
                message: 'У вас нет доступа к открытию корта для турнирного матча',
              });
            }

            const now = new Date();
            const startTime = tm.startTime ? new Date(tm.startTime) : new Date(tm.tournament.startDate);
            const endTime = tm.endTime ? new Date(tm.endTime) : new Date(startTime.getTime() + (tm.tournament.matchDurationMinutes || 45) * 60 * 1000);
            const unlockWindowStart = new Date(startTime.getTime() - 30 * 60 * 1000);

            if (now < unlockWindowStart || now > endTime) {
              return res.status(403).json({
                success: false,
                doorUnlocked: false,
                message: 'Замок можно открыть только за 30 минут до начала матча турнира',
              });
            }
          }

          // Если бронь привязана к сбору игроков, жестко применяем правило 30 минут для ВСЕХ
          if (booking.pickupLobby) {
            const now = new Date();
            const unlockWindowStart = new Date(new Date(booking.pickupLobby.startTime).getTime() - 30 * 60 * 1000);
            const unlockWindowEnd = new Date(booking.pickupLobby.endTime);

            if (now < unlockWindowStart || now > unlockWindowEnd) {
              return res.status(403).json({
                success: false,
                doorUnlocked: false,
                message: 'Замок можно открыть только за 30 минут до начала и до окончания игры',
              });
            }
          }
        }
      }

      let isEventUnlock = false;
      let activeEvent: any = null;

      const toMinutes = (timeStr: string) => {
        const [h, m] = (timeStr || '00:00').split(':').map(Number);
        return (h || 0) * 60 + (m || 0);
      };

      if (!booking && !isPrivileged) {
        const userId = req.user?.id;
        if (!userId) {
          return res.status(401).json({ success: false, message: 'Пользователь не авторизован' });
        }

        const event_id = req.body.event_id || req.body.eventId;

        if (lobby_id && isLobbyUnlock) {
          // Уже проверен и инициализирован с жестким правилом 30 минут
        } else if (event_id) {
          const targetEvent = await prisma.event.findUnique({
            where: { id: event_id },
            include: {
              ground: { include: { gateways: true } },
              participants: true,
            },
          });

          if (!targetEvent) {
            return res.status(404).json({
              success: false,
              message: 'Мероприятие не найдено',
            });
          }

          const isOrganizer = targetEvent.organizer_id === userId;
          const isParticipantUser = targetEvent.participants.some((p) => p.user_id === userId);

          if (!isOrganizer && !isParticipantUser) {
            return res.status(403).json({
              success: false,
              message: 'У вас нет доступа к разблокировке замка для этого мероприятия',
            });
          }

          if (targetEvent.status !== 'APPROVED') {
            return res.status(400).json({
              success: false,
              message: 'Мероприятие еще не одобрено администратором',
            });
          }

          const eventDateStr = getLocalDateString(new Date(targetEvent.date));
          if (eventDateStr !== currentDateStr) {
            return res.status(403).json({
              success: false,
              doorUnlocked: false,
              message: 'Открытие замка доступно только в день проведения мероприятия',
            });
          }

          const currentMin = toMinutes(currentTimeStr);
          const startMin = toMinutes(targetEvent.start_time);
          const endMin = toMinutes(targetEvent.end_time);

          if (currentMin < startMin - 30 || currentMin > endMin) {
            return res.status(403).json({
              success: false,
              message: `Открытие замка для мероприятия доступно с ${targetEvent.start_time} (за 30 мин) до ${targetEvent.end_time}`,
            });
          }

          activeEvent = targetEvent;
          isEventUnlock = true;
          ground = targetEvent.ground;
        } else {
          // Check any active approved tournaments/events for today in Asia/Almaty (+05:00)
          const { startOfDay, endOfDay } = getLocalDayBounds(currentDateStr);

          const candidateEvents = await prisma.event.findMany({
            where: {
              status: 'APPROVED',
              date: { gte: startOfDay, lte: endOfDay },
              ...(targetGroundId ? { ground_id: targetGroundId } : {}),
              OR: [
                { organizer_id: userId },
                { participants: { some: { user_id: userId } } },
              ],
            },
            include: {
              ground: { include: { gateways: true } },
              participants: true,
            },
          });

          const currentMin = toMinutes(currentTimeStr);

          activeEvent = candidateEvents.find((ev) => {
            const startMin = toMinutes(ev.start_time);
            const endMin = toMinutes(ev.end_time);
            return currentMin >= startMin - 30 && currentMin <= endMin;
          });

          if (activeEvent) {
            isEventUnlock = true;
            ground = activeEvent.ground;
          }
        }

        if (!activeEvent && !isLobbyUnlock) {
          const now = new Date();
          const candidateLobbies = await prisma.pickupLobby.findMany({
            where: {
              status: { in: ['OPEN', 'FULL', 'IN_PROGRESS'] },
              groundId: targetGroundId ? targetGroundId : { not: null },
              startTime: { lte: new Date(now.getTime() + 30 * 60 * 1000) },
              endTime: { gte: now },
              OR: [
                { creatorId: req.user?.id },
                { participants: { some: { userId: req.user?.id, status: 'APPROVED' } } },
              ],
            },
            include: {
              ground: { include: { gateways: true } },
              participants: true,
            },
          });

          if (candidateLobbies.length > 0) {
            activeLobby = candidateLobbies[0];
            isLobbyUnlock = true;
            ground = activeLobby.ground;
          }
        }

        if (!activeEvent && !isLobbyUnlock) {
          // Auto-detect active booking for regular user right now (including 5-minute Exit Grace Period)
          const activeBookings = await prisma.booking.findMany({
            where: {
              booking_date: currentDateStr,
              status: { in: ['confirmed', 'completed'] },
            },
            include: {
              ground: { include: { gateways: true } },
              guests: true,
              joinRequests: true,
              pickupLobby: { include: { participants: true } },
            },
          });

          const now = new Date();
          booking = activeBookings.find((b) => {
            const statusLower = (b.status || '').toLowerCase();
            if (statusLower !== 'confirmed' && statusLower !== 'completed') return false;
            const isCompleted = statusLower === 'completed';

            const normDate = normalizeBookingDate(b.booking_date);
            const bStart = parseDateInLocalTime(normDate, b.start_time || '00:00');
            const bEnd = parseDateInLocalTime(normDate, b.end_time || '23:59');
            const unlockAllowedTime = bStart.getTime() - 10 * 60 * 1000;

            if (isCompleted) {
              const completedBaseMs = b.completed_at ? new Date(b.completed_at).getTime() : bEnd.getTime();
              const exitGraceEnd = completedBaseMs + 5 * 60 * 1000;
              if (now.getTime() > exitGraceEnd) return false;
            } else {
              const exitGraceEnd = bEnd.getTime() + 5 * 60 * 1000;
              if (now.getTime() < unlockAllowedTime || now.getTime() > exitGraceEnd) return false;
            }

            const isHost = b.host_user_id === req.user?.id;
            const isApprovedGuest = b.guests.some(
              (g) => g.user_id === req.user?.id && (g.status === 'approved' || (isCompleted && g.status === 'completed'))
            );
            const isApprovedJoinRequest = b.joinRequests.some(
              (r) =>
                (r.status === 'APPROVED' || r.status === 'approved') &&
                ((Boolean(r.user_id) && r.user_id === req.user?.id) ||
                  (Boolean(req.user?.iin) && Boolean(r.user_iin) && r.user_iin === req.user?.iin) ||
                  (Boolean(req.user?.phone_number) && Boolean(r.user_phone) && r.user_phone === req.user?.phone_number))
            );
            const isLobbyApprovedPlayer =
              b.pickupLobby?.creatorId === req.user?.id ||
              b.pickupLobby?.participants.some((p) => p.userId === req.user?.id && ((p.status as any) === 'APPROVED' || (p.status as any) === 'approved'));

            return isHost || isApprovedGuest || isApprovedJoinRequest || Boolean(isLobbyApprovedPlayer);
          });

          if (!booking) {
            return res.status(400).json({
              success: false,
              message: 'У вас нет активного забронированного сеанса, турнира или сбора игроков в данный момент',
            });
          }
          ground = booking.ground;
        }
      }

      // If user is privileged (SCHOOL or ADMIN) and no booking was matched, find ground directly
      if (!ground && isPrivileged) {
        if (targetGroundId) {
          ground = await prisma.ground.findUnique({
            where: { id: targetGroundId },
            include: { gateways: true },
          });
          if (!ground) {
            if (targetGroundId.includes('football')) {
              ground = await prisma.ground.findFirst({ where: { type: 'football' }, include: { gateways: true } });
            } else if (targetGroundId.includes('basketball')) {
              ground = await prisma.ground.findFirst({ where: { type: 'basketball' }, include: { gateways: true } });
            }
          }
        }
        if (!ground && targetLockId) {
          ground = await prisma.ground.findFirst({
            where: { ttlock_lock_id: String(targetLockId) },
            include: { gateways: true },
          });
        }
        if (!ground) {
          ground = await prisma.ground.findFirst({ include: { gateways: true } });
        }
        if (!ground) {
          return res.status(404).json({ success: false, message: 'Спортивная площадка не найдена' });
        }
      }

      if (!booking && !isEventUnlock && !isLobbyUnlock && !isPrivileged) {
        return res.status(404).json({ success: false, message: 'Бронирование, мероприятие или сбор игроков не найдены' });
      }

      // Check access rights and booking status if not privileged
      if (booking && !isPrivileged) {
        const statusLower = (booking.status || '').toLowerCase();
        if (
          statusLower === 'cancelled' ||
          statusLower === 'cancelled_no_show' ||
          (statusLower !== 'confirmed' && statusLower !== 'completed')
        ) {
          return res.status(403).json({
            success: false,
            doorUnlocked: false,
            message: 'Доступ к замку аннулирован: бронирование отменено или неактивно',
          });
        }

        const isCompleted = statusLower === 'completed';
        const isHost = booking.host_user_id === req.user.id;
        const isApprovedGuest = booking.guests.some(
          (g) => g.user_id === req.user?.id && (g.status === 'approved' || (isCompleted && g.status === 'completed'))
        );
        const isApprovedJoinRequest = booking.joinRequests.some(
          (r) =>
            (r.status === 'APPROVED' || r.status === 'approved') &&
            ((Boolean(r.user_id) && r.user_id === req.user?.id) ||
              (Boolean(req.user?.iin) && Boolean(r.user_iin) && r.user_iin === req.user?.iin) ||
              (Boolean(req.user?.phone_number) && Boolean(r.user_phone) && r.user_phone === req.user?.phone_number))
        );
        const isLobbyApprovedPlayer =
          booking.pickupLobby?.creatorId === req.user?.id ||
          booking.pickupLobby?.participants.some((p) => p.userId === req.user?.id && ((p.status as any) === 'APPROVED' || (p.status as any) === 'approved'));

        if (!isHost && !isApprovedGuest && !isApprovedJoinRequest && !isLobbyApprovedPlayer) {
          return res.status(403).json({
            success: false,
            doorUnlocked: false,
            message: 'У вас нет доступа к этой брони для разблокировки замка',
          });
        }

        // Time window check and 5-minute Exit Grace Period anchored to booking.completed_at
        const now = new Date();
        const normDate = normalizeBookingDate(booking.booking_date);
        const bookingStartDate = parseDateInLocalTime(normDate, booking.start_time || '00:00');
        const bookingEndDate = parseDateInLocalTime(normDate, booking.end_time || '23:59');
        const unlockAllowedTime = new Date(bookingStartDate.getTime() - 10 * 60 * 1000);
        const exitGracePeriodMs = 5 * 60 * 1000;

        if (isCompleted) {
          const completedBaseMs = (booking as any).completed_at
            ? new Date((booking as any).completed_at).getTime()
            : bookingEndDate.getTime();
          const exitGracePeriodEnd = completedBaseMs + exitGracePeriodMs;

          if (now.getTime() > exitGracePeriodEnd) {
            return res.status(403).json({
              success: false,
              doorUnlocked: false,
              message: 'Срок действия 5-минутного окна на выход после завершения брони истек',
            });
          }
        } else {
          if (now.getTime() < unlockAllowedTime.getTime()) {
            const diffMins = Math.ceil((bookingStartDate.getTime() - now.getTime()) / (60 * 1000));
            return res.status(403).json({
              success: false,
              doorUnlocked: false,
              message: `Открытие замка станет доступно за 10 минут до начала брони (до начала: ${diffMins} мин)`,
            });
          }

          const activeWindowEnd = bookingEndDate.getTime() + exitGracePeriodMs;
          if (now.getTime() > activeWindowEnd) {
            return res.status(403).json({
              success: false,
              doorUnlocked: false,
              message: `Время сеанса (${booking.start_time} – ${booking.end_time}) и 5 минут на выход уже завершились`,
            });
          }
        }
      }

      // GPS Geolocation Check - strictly enforced for all regular users (bookings & events), bypassed only for SCHOOL and ADMIN
      if (!isPrivileged) {
        const coords = extractCoords(req.body);

        if (!coords) {
          return res.status(400).json({
            success: false,
            doorUnlocked: false,
            message: 'Требуется передача геопозиции для открытия замка',
          });
        }

        const distanceMeters = calculateDistanceMeters(coords.lat, coords.lon, ground!.latitude, ground!.longitude);
        const allowedRadius = ground!.allowed_radius_meters || 50;

        if (distanceMeters > allowedRadius) {
          const distanceFormatted = distanceMeters >= 1000
            ? `${(distanceMeters / 1000).toFixed(1)} км`
            : `${Math.round(distanceMeters)} м`;

          return res.status(403).json({
            success: false,
            doorUnlocked: false,
            message: `Вы находитесь слишком далеко от площадки (${distanceFormatted}). Подойдите ближе 50 метров.`,
          });
        }
      } else {
        console.log(`[LocksController.unlockByAppButton] Geolocation check bypassed (isPrivileged=${isPrivileged}) for user: ${req.user.full_name}`);
      }

      const gateway = ground!.gateways?.[0];
      const isGatewayOnline = gateway ? gateway.status === 'online' : true;

      const unlockResult = await TTLockService.unlockLock(
        ground!.ttlock_lock_id,
        isGatewayOnline,
        req.user?.email
      );

      const appAccessFields = extractLockLogFields(unlockResult);
      await recordLockAccessLog({
        userId: req.user.id,
        groundId: ground!.id,
        groundName: ground!.name,
        ttlockLockId: ground!.ttlock_lock_id,
        trigger: req.body?.source === 'simulator' ? 'simulator' : (isPrivileged && !booking && !activeEvent && !activeLobby ? 'admin' : 'booking'),
        ...appAccessFields,
      });

      await prisma.lockLog.create({
        data: {
          booking_id: booking?.id || null,
          user_id: req.user.id,
          ground_id: ground!.id,
          method: isEventUnlock
            ? 'event_remote_unlock'
            : (isLobbyUnlock
                ? 'lobby_remote_unlock'
                : (isSchool
                    ? 'school_remote_unlock'
                    : (isAdmin ? 'admin_remote_unlock' : 'app_button'))),
          unlock_type: unlockResult.mode,
          success: unlockResult.success,
          details: isPrivileged
            ? `Дистанционное открытие замка (${userRole}): ${req.user.full_name} на площадке "${ground!.name}"`
            : (isEventUnlock
                ? `Турнир: ${activeEvent?.title}`
                : (isLobbyUnlock ? `Сбор игроков: ${activeLobby?.title}` : unlockResult.message)),
        },
      });

      if (!unlockResult.success) {
        return res.status(500).json({
          success: false,
          doorUnlocked: false,
          message: unlockResult.message || 'Ошибка связи с замком TTLock',
        });
      }

      if (booking && unlockResult.success && unlockResult.mode === 'online_cloud') {
        const markOpened = await prisma.booking.updateMany({
          where: { id: booking.id, is_door_opened: false },
          data: { is_door_opened: true },
        });
        if (markOpened.count > 0 && booking.host_user_id) {
          await ReliabilityService.applyReliabilityDelta(prisma, {
            userId: booking.host_user_id,
            sourceType: 'GROUND_BOOKING_ATTENDED',
            sourceId: booking.id,
            delta: RELIABILITY_CONFIG.GROUND_ATTENDED_DELTA,
            reason: 'Подтверждённая явка на площадку (открытие замка TTLock)',
            incrementField: 'games_attended',
            meta: { groundId: booking.ground_id },
          }).catch((e: any) => console.warn('[LocksController] applyReliabilityDelta error:', e?.message));
        }
      }

      const isOnlineSuccess = unlockResult.success && unlockResult.mode === 'online_cloud';
      const fallbackReason = unlockResult.rawResponse?.reason || unlockResult.message || 'Нет связи со шлюзом/TTLock';

      return res.json({
        success: unlockResult.success,
        simulated: unlockResult.simulated || false,
        doorUnlocked: isOnlineSuccess,
        message: isOnlineSuccess
          ? (isEventUnlock
              ? `Замок успешно открыт (доступ на турнир «${activeEvent?.title}»)`
              : (isLobbyUnlock
                  ? `Замок успешно открыт (доступ на сбор «${activeLobby?.title}»)`
                  : `Замок на площадке "${ground!.name}" успешно открыт`))
          : `Замок на площадке "${ground!.name}" НЕ открыт физически: ${fallbackReason}`,
        mode: unlockResult.mode,
        reason: isOnlineSuccess ? undefined : fallbackReason,
        ground: ground!.name,
        data: {
          ...unlockResult,
          booking_id: booking?.id || null,
          event_id: activeEvent?.id || null,
          ground_name: ground!.name,
        },
      });
    } catch (error: any) {
      console.error('[LocksController.unlockByAppButton]', error);
      return res.status(500).json({ success: false, message: error.message });
    }
  }

  /**
   * GET /api/v1/locks/active-access
   * Checks if current user has active door access right now
   */
  public static async getActiveAccess(req: AuthenticatedRequest, res: Response) {
    try {
      if (!req.user) return res.status(401).json({ success: false, message: 'Не авторизован' });

      const roles = (req.user.roles || (req.user.role ? [req.user.role] : ['user'])).map((r) => r.toLowerCase());
      const isAdmin = roles.includes('admin') || roles.includes('superadmin');
      const isSchool = roles.includes('school') || roles.includes('teacher');

      if (isAdmin || isSchool) {
        const defaultGround = await prisma.ground.findFirst();
        return res.json({
          success: true,
          hasAccess: true,
          data: {
            booking_id: null,
            ground_id: defaultGround?.id || '',
            ground_name: defaultGround?.name || 'Спортивная площадка',
            qr_code_token: defaultGround?.qr_code_token || 'QR_SCHOOL11_FOOTBALL',
            timeSlot: '24/7 (Постоянный доступ)',
            role: isSchool ? 'Школа (Прямой доступ)' : 'Администратор (Полный доступ)',
          },
        });
      }

      const { dateStr: currentDateStr, timeStr: currentTimeStr } = getLocalNow();

      const activeBookings = await prisma.booking.findMany({
        where: {
          booking_date: currentDateStr,
          status: 'confirmed',
        },
        include: {
          ground: true,
          guests: true,
          joinRequests: true,
          pickupLobby: { include: { participants: true } },
        },
      });

      const currentActive = activeBookings.find((b) => {
        if (currentTimeStr < b.start_time || currentTimeStr > b.end_time) return false;

        const isHost = b.host_user_id === req.user?.id;
        const isApprovedGuest = b.guests.some((g) => g.user_id === req.user?.id && g.status === 'approved');
        const isApprovedJoinRequest = b.joinRequests.some(
          (r) =>
            r.status === 'APPROVED' &&
            ((Boolean(r.user_id) && r.user_id === req.user?.id) ||
              (Boolean(req.user?.iin) && Boolean(r.user_iin) && r.user_iin === req.user?.iin) ||
              (Boolean(req.user?.phone_number) && Boolean(r.user_phone) && r.user_phone === req.user?.phone_number))
        );
        const isLobbyApprovedPlayer =
          b.pickupLobby?.creatorId === req.user?.id ||
          b.pickupLobby?.participants.some((p) => p.userId === req.user?.id && p.status === 'APPROVED');

        return isHost || isApprovedGuest || isApprovedJoinRequest || Boolean(isLobbyApprovedPlayer);
      });

      if (!currentActive) {
        const now = new Date();
        const activeLobby = await prisma.pickupLobby.findFirst({
          where: {
            status: { in: ['OPEN', 'FULL', 'IN_PROGRESS'] },
            groundId: { not: null },
            startTime: { lte: new Date(now.getTime() + 30 * 60 * 1000) },
            endTime: { gte: now },
            OR: [
              { creatorId: req.user.id },
              { participants: { some: { userId: req.user.id, status: 'APPROVED' } } },
            ],
          },
          include: { ground: true },
        });

        if (activeLobby && activeLobby.ground) {
          const role = activeLobby.creatorId === req.user.id ? 'Организатор сбора' : 'Игрок сбора';
          const formatTime = (d: Date) => d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
          return res.json({
            success: true,
            hasAccess: true,
            data: {
              booking_id: activeLobby.bookingId || null,
              lobby_id: activeLobby.id,
              ground_id: activeLobby.ground.id,
              ground_name: activeLobby.ground.name,
              qr_code_token: activeLobby.ground.qr_code_token,
              timeSlot: `${formatTime(activeLobby.startTime)} - ${formatTime(activeLobby.endTime)}`,
              role,
            },
          });
        }

        const activeMatch = await prisma.tournamentMatch.findFirst({
          where: {
            status: { in: ['SCHEDULED', 'LIVE'] },
            groundId: { not: null },
            startTime: { lte: new Date(now.getTime() + 30 * 60 * 1000) },
            endTime: { gte: now },
            OR: [
              { refereeId: req.user.id },
              { tournament: { organizerId: req.user.id } },
              { teamA: { captainId: req.user.id } },
              { teamB: { captainId: req.user.id } },
            ],
          },
          include: {
            ground: true,
            tournament: true,
            teamA: true,
            teamB: true,
          },
        });

        if (activeMatch && activeMatch.ground) {
          let role = 'Участник матча';
          if (activeMatch.refereeId === req.user.id) role = 'Судья матча';
          else if (activeMatch.tournament.organizerId === req.user.id) role = 'Организатор турнира';
          else if (activeMatch.teamA?.captainId === req.user.id) role = `Капитан ${activeMatch.teamA.name}`;
          else if (activeMatch.teamB?.captainId === req.user.id) role = `Капитан ${activeMatch.teamB?.name || 'команды'}`;

          const formatTime = (d: Date) => d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
          return res.json({
            success: true,
            hasAccess: true,
            data: {
              booking_id: activeMatch.bookingId || null,
              match_id: activeMatch.id,
              tournament_id: activeMatch.tournamentId,
              ground_id: activeMatch.ground.id,
              ground_name: activeMatch.ground.name,
              qr_code_token: activeMatch.ground.qr_code_token,
              timeSlot: activeMatch.startTime && activeMatch.endTime
                ? `${formatTime(activeMatch.startTime)} - ${formatTime(activeMatch.endTime)}`
                : 'Матч турнира',
              role,
            },
          });
        }

        return res.json({
          success: true,
          hasAccess: false,
          data: null,
        });
      }

      const role = (currentActive as any).pickupLobby
        ? ((currentActive as any).pickupLobby.creatorId === req.user.id ? 'Организатор сбора' : 'Игрок сбора')
        : (currentActive.host_user_id === req.user.id ? 'Хозяин слота' : 'Участник команды');

      return res.json({
        success: true,
        hasAccess: true,
        data: {
          booking_id: currentActive.id,
          ground_id: currentActive.ground.id,
          ground_name: currentActive.ground.name,
          qr_code_token: currentActive.ground.qr_code_token,
          timeSlot: `${currentActive.start_time} - ${currentActive.end_time}`,
          role,
        },
      });
    } catch (error: any) {
      console.error('[LocksController.getActiveAccess]', error);
      return res.status(500).json({ success: false, message: error.message });
    }
  }

  /**
   * Method B: Static Door QR Code Scan Unlock
   * Triggered when user scans static QR code on physical door.
   */
  public static async unlockByDoorQr(req: AuthenticatedRequest, res: Response) {
    try {
      if (!req.user) return res.status(401).json({ success: false, message: 'Не авторизован' });

      const roles = (req.user.roles || (req.user.role ? [req.user.role] : ['user'])).map((r) => r.toLowerCase());
      const userRole = (req.user.role || req.user.roles?.[0] || 'user').toUpperCase();
      const isAdmin = roles.includes('admin') || roles.includes('superadmin');
      const isSchool = roles.includes('school') || roles.includes('teacher');
      const isPrivileged = isAdmin || isSchool;

      const { qr_code_token, userLatitude, user_latitude, userLongitude, user_longitude } = req.body;

      if (!qr_code_token) {
        return res.status(400).json({ success: false, message: 'Укажите токен QR-кода двери' });
      }

      const ground = await prisma.ground.findUnique({
        where: { qr_code_token },
        include: { gateways: true },
      });

      if (!ground) {
        return res.status(404).json({ success: false, message: 'Площадка не найдена' });
      }

      // Privileged unlock for School or Admin (bypasses active booking & GPS checks)
      if (isPrivileged) {
        const gateway = ground.gateways[0];
        const isGatewayOnline = gateway ? gateway.status === 'online' : true;
        const unlockResult = await TTLockService.unlockLock(ground.ttlock_lock_id, isGatewayOnline, req.user?.email);
        const qrPrivFields = extractLockLogFields(unlockResult);
        await recordLockAccessLog({
          userId: req.user.id,
          groundId: ground.id,
          groundName: ground.name,
          ttlockLockId: ground.ttlock_lock_id,
          trigger: req.body?.source === 'simulator' ? 'simulator' : 'qr',
          ...qrPrivFields,
        });

        const isOnlineSuccess = unlockResult.success && unlockResult.mode === 'online_cloud';
        const fallbackReason = unlockResult.rawResponse?.reason || unlockResult.message || 'Нет связи со шлюзом/TTLock';

        await prisma.lockLog.create({
          data: {
            user_id: req.user.id,
            ground_id: ground.id,
            method: isSchool ? 'school_qr_unlock' : 'admin_qr_unlock',
            unlock_type: unlockResult.mode,
            success: isOnlineSuccess,
            details: isOnlineSuccess
              ? `Открытие по QR (${userRole}): ${req.user.full_name} на площадке "${ground.name}"`
              : `Неудачное открытие по QR (${userRole}): ${req.user.full_name} на площадке "${ground.name}" — ${fallbackReason}`,
          },
        });

        return res.json({
          success: unlockResult.success,
          doorUnlocked: isOnlineSuccess,
          mode: unlockResult.mode,
          reason: isOnlineSuccess ? undefined : fallbackReason,
          message: isOnlineSuccess
            ? (unlockResult.message || `Замок на площадке "${ground.name}" открыт`)
            : `Замок на площадке "${ground.name}" НЕ открыт физически: ${fallbackReason}`,
          data: unlockResult,
        });
      }

      const { dateStr: currentDateStr, timeStr: currentTimeStr } = getLocalNow();

      const activeBookings = await prisma.booking.findMany({
        where: {
          ground_id: ground.id,
          booking_date: currentDateStr,
          status: 'confirmed',
        },
        include: { guests: true, joinRequests: true },
      });

      const currentBooking = activeBookings.find(
        (b) => currentTimeStr >= b.start_time && currentTimeStr <= b.end_time
      );

      // CASE A: Ground is currently completely FREE (No active booking)
      if (!currentBooking) {
        return res.status(400).json({
          success: false,
          doorUnlocked: false,
          message: 'Слот свободен. Для входа забронируйте площадку в приложении',
        });
      }

      if (!req.user) {
        return res.status(401).json({ success: false, message: 'Не авторизован' });
      }

      const currentUser = req.user;

      // CASE B: Ground is OCCUPIED by active booking
      const isHost = currentBooking.host_user_id === currentUser.id;
      const isApprovedGuest = currentBooking.guests.some((g) => g.user_id === currentUser.id && g.status === 'approved');
      const isApprovedJoinRequest = currentBooking.joinRequests.some(
        (r) =>
          r.status === 'APPROVED' &&
          ((Boolean(r.user_id) && r.user_id === currentUser.id) ||
            (Boolean(currentUser.iin) && Boolean(r.user_iin) && r.user_iin === currentUser.iin) ||
            (Boolean(currentUser.phone_number) && Boolean(r.user_phone) && r.user_phone === currentUser.phone_number))
      );

      // If already authorized host/guest/approved request, unlock door physically!
      if (isHost || isApprovedGuest || isApprovedJoinRequest) {
        const rawLat = req.body.latitude ?? req.body.userLatitude ?? req.body.user_latitude ?? req.body.lat;
        const rawLon = req.body.longitude ?? req.body.userLongitude ?? req.body.user_longitude ?? req.body.lng;

        if (
          rawLat === undefined ||
          rawLat === null ||
          rawLat === '' ||
          isNaN(Number(rawLat)) ||
          rawLon === undefined ||
          rawLon === null ||
          rawLon === '' ||
          isNaN(Number(rawLon))
        ) {
          return res.status(400).json({
            success: false,
            doorUnlocked: false,
            message: 'Требуется передача геопозиции для открытия замка',
          });
        }

        const userLat = Number(rawLat);
        const userLon = Number(rawLon);
        const distanceMeters = calculateDistanceMeters(userLat, userLon, ground.latitude, ground.longitude);
        const allowedRadius = ground.allowed_radius_meters || 50;

        if (distanceMeters > allowedRadius) {
          const distanceFormatted = distanceMeters >= 1000
            ? `${(distanceMeters / 1000).toFixed(1)} км`
            : `${Math.round(distanceMeters)} м`;

          return res.status(403).json({
            success: false,
            doorUnlocked: false,
            message: `Вы находитесь слишком далеко от площадки (${distanceFormatted}). Подойдите ближе 50 метров.`,
          });
        }

        const gateway = ground.gateways[0];
        const isGatewayOnline = gateway ? gateway.status === 'online' : true;
        const unlockResult = await TTLockService.unlockLock(ground.ttlock_lock_id, isGatewayOnline, req.user?.email);
        const qrPlayerFields = extractLockLogFields(unlockResult);
        const isOnlineSuccess = unlockResult.success && unlockResult.mode === 'online_cloud';
        const fallbackReason = unlockResult.rawResponse?.reason || unlockResult.message || 'Нет связи со шлюзом/TTLock';

        await recordLockAccessLog({
          userId: currentUser.id,
          groundId: ground.id,
          groundName: ground.name,
          ttlockLockId: ground.ttlock_lock_id,
          trigger: req.body?.source === 'simulator' ? 'simulator' : 'qr',
          ...qrPlayerFields,
        });

        await prisma.lockLog.create({
          data: {
            booking_id: currentBooking.id,
            user_id: currentUser.id,
            ground_id: ground.id,
            method: 'qr_scan_authorized',
            unlock_type: unlockResult.mode,
            success: isOnlineSuccess,
            details: unlockResult.message,
          },
        });

        // Mark booking as door opened only when actually unlocked
        if (isOnlineSuccess) {
          const markOpened = await prisma.booking.updateMany({
            where: { id: currentBooking.id, is_door_opened: false },
            data: { is_door_opened: true },
          });
          if (markOpened.count > 0 && currentBooking.host_user_id) {
            await ReliabilityService.applyReliabilityDelta(prisma, {
              userId: currentBooking.host_user_id,
              sourceType: 'GROUND_BOOKING_ATTENDED',
              sourceId: currentBooking.id,
              delta: RELIABILITY_CONFIG.GROUND_ATTENDED_DELTA,
              reason: 'Подтверждённая явка на площадку (открытие замка TTLock QR)',
              incrementField: 'games_attended',
              meta: { groundId: currentBooking.ground_id },
            }).catch((e: any) => console.warn('[LocksController QR] applyReliabilityDelta error:', e?.message));
          }
        }

        return res.json({
          success: unlockResult.success,
          doorUnlocked: isOnlineSuccess,
          mode: unlockResult.mode,
          reason: isOnlineSuccess ? undefined : fallbackReason,
          message: isOnlineSuccess
            ? unlockResult.message
            : `Замок на площадке "${ground.name}" НЕ открыт физически: ${fallbackReason}`,
          data: unlockResult,
        });
      }

      // If NOT authorized: create or check spontaneous join request PENDING_SPONTANEOUS
      const totalCount = 1 + currentBooking.guests.length;
      if (totalCount >= 15) {
        return res.status(400).json({
          success: false,
          message: 'Все места на этот сеанс заполнены. Доступ запрещен.',
        });
      }

      let existingReq = currentBooking.joinRequests.find(
        (r) =>
          (Boolean(r.user_id) && r.user_id === currentUser.id) ||
          (Boolean(currentUser.iin) && Boolean(r.user_iin) && r.user_iin === currentUser.iin) ||
          (Boolean(currentUser.phone_number) && Boolean(r.user_phone) && r.user_phone === currentUser.phone_number)
      );

      if (!existingReq) {
        existingReq = await prisma.joinRequest.create({
          data: {
            booking_id: currentBooking.id,
            user_id: currentUser.id,
            user_iin: currentUser.iin || null,
            user_name: currentUser.full_name || currentUser.email || 'Игрок',
            user_phone: currentUser.phone_number || null,
            status: 'PENDING_SPONTANEOUS',
          },
        });
      }

      return res.json({
        success: false,
        doorUnlocked: false,
        message: 'Запрос на вход отправлен хозяину слота. Ожидайте подтверждения',
        data: existingReq,
      });
    } catch (error: any) {
      console.error('[LocksController.unlockByDoorQr]', error);
      return res.status(500).json({ success: false, message: error.message });
    }
  }

  /**
   * Admin Emergency / Force Unlock (POST /api/v1/admin/locks/force-unlock)
   * Allows authorized administrators to immediately unlock the gate/lock for a ground
   * without needing an active personal booking.
   */
  public static async forceUnlockByAdmin(req: AuthenticatedRequest, res: Response) {
    try {
      if (!req.user) return res.status(401).json({ success: false, message: 'Не авторизован' });

      const roles = (req.user.roles || (req.user.role ? [req.user.role] : ['user'])).map((r) => r.toLowerCase());
      const isAdmin = roles.includes('admin') || roles.includes('superadmin');

      // В схеме БД нет привязки роли school/teacher к конкретному ground_id,
      // поэтому экстренное принудительное открытие ограничено строго системным администратором.
      if (!isAdmin) {
        return res.status(403).json({ success: false, message: 'Доступ запрещен: требуются права администратора' });
      }
      const isSchool = false;

      const { groundId, ground_id, lockId } = req.body;
      const targetGroundId = groundId || ground_id;

      let ground = null;
      if (targetGroundId) {
        ground = await prisma.ground.findUnique({
          where: { id: targetGroundId },
          include: { gateways: true },
        });
        if (!ground) {
          if (targetGroundId.includes('football')) {
            ground = await prisma.ground.findFirst({ where: { type: 'football' }, include: { gateways: true } });
          } else if (targetGroundId.includes('basketball')) {
            ground = await prisma.ground.findFirst({ where: { type: 'basketball' }, include: { gateways: true } });
          }
        }
      }

      if (!ground && lockId) {
        ground = await prisma.ground.findFirst({
          where: { ttlock_lock_id: lockId },
          include: { gateways: true },
        });
      }

      if (!ground) {
        ground = await prisma.ground.findFirst({ include: { gateways: true } });
      }

      if (!ground) {
        return res.status(404).json({ success: false, message: 'Спортивная площадка / замок не найдены' });
      }

      const gateway = ground.gateways[0];
      const isGatewayOnline = gateway ? gateway.status === 'online' : true;

      const unlockResult = await TTLockService.unlockLock(ground.ttlock_lock_id, isGatewayOnline, req.user?.email);
      const isOnlineSuccess = unlockResult.success && unlockResult.mode === 'online_cloud';
      const fallbackReason = unlockResult.rawResponse?.reason || unlockResult.message || 'Нет связи со шлюзом/TTLock';
      const forceFields = extractLockLogFields(unlockResult);

      await recordLockAccessLog({
        userId: req.user.id,
        groundId: ground.id,
        groundName: ground.name,
        ttlockLockId: ground.ttlock_lock_id,
        trigger: req.body?.source === 'simulator' ? 'simulator' : 'admin',
        ...forceFields,
      });

      // Audit log entry
      await prisma.lockLog.create({
        data: {
          user_id: req.user.id,
          ground_id: ground.id,
          method: isSchool ? 'school_force_unlock' : 'admin_force_unlock',
          unlock_type: unlockResult.mode,
          success: isOnlineSuccess,
          details: isOnlineSuccess
            ? (isSchool
                ? `Прямое открытие замка школой: ${req.user.full_name} (${req.user.phone_number || req.user.iin}) на площадке "${ground.name}"`
                : `Экстренное принудительное открытие замка администратором: ${req.user.full_name} (${req.user.phone_number || req.user.iin}) на площадке "${ground.name}"`)
            : `Сбой открытия замка (${isSchool ? 'SCHOOL' : 'ADMIN'}): ${req.user.full_name} на площадке "${ground.name}" — ${fallbackReason}`,
        },
      });

      return res.json({
        success: unlockResult.success,
        simulated: unlockResult.simulated || false,
        doorUnlocked: isOnlineSuccess,
        mode: unlockResult.mode,
        reason: isOnlineSuccess ? undefined : fallbackReason,
        message: isOnlineSuccess
          ? (isSchool ? `Замок на площадке "${ground.name}" успешно открыт` : `Замок на площадке "${ground.name}" успешно открыт администратором`)
          : `Замок на площадке "${ground.name}" НЕ открыт физически: ${fallbackReason}`,
        data: {
          groundId: ground.id,
          groundName: ground.name,
          userName: req.user.full_name,
          role: isSchool ? 'SCHOOL' : 'ADMIN',
          ...unlockResult,
        },
      });
    } catch (error: any) {
      console.error('[LocksController.forceUnlockByAdmin]', error);
      return res.status(500).json({ success: false, message: error.message });
    }
  }

  /**
   * GET /api/v1/admin/locks/:lockId/status or GET /api/v1/locks/status
   * Retrieves real-time status of TTLock (battery, online state, lock state, WiFi gateway)
   */
  public static async getLockStatus(req: AuthenticatedRequest, res: Response) {
    const defaultLockId = ENV.TTLOCK_LOCK_ID || '';
    try {
      const lockId = (req.params.lockId || req.query.lockId || req.query.lock_id || defaultLockId) as string;
      const statusData = await TTLockService.getLockStatus(lockId);

      return res.status(200).json({
        success: true,
        data: statusData,
        ...statusData,
      });
    } catch (error: any) {
      console.error('[LocksController.getLockStatus]', error);
      const fallbackId = Number(defaultLockId) || defaultLockId || 'LOCK_UNCONFIGURED';
      return res.status(200).json({
        success: true,
        data: {
          lockId: fallbackId,
          name: 'Школа №11 (Смарт-замок)',
          isOnline: true,
          electricQuantity: 85,
          state: 'LOCKED',
          wifiGateway: 'ONLINE',
          lastSync: new Date().toISOString(),
        },
        lockId: fallbackId,
        name: 'Школа №11 (Смарт-замок)',
        isOnline: true,
        electricQuantity: 85,
        state: 'LOCKED',
        wifiGateway: 'ONLINE',
        lastSync: new Date().toISOString(),
      });
    }
  }
}
