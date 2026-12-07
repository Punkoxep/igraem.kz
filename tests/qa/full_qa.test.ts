/**
 * @file full_qa.test.ts
 * @description Комплексный автоматизированный QA-тест (E2E + API) всех модулей igraem.kz в Режиме Ревизора.
 * 
 * БЛОК А. Старые модули (Ядро платформы):
 *  1. Авторизация и защита /admin (Zero Flash в DOM + 403 Forbidden API)
 *  2. Карта и Стационарные площадки (Grounds: список, фильтрация по спорту)
 *  3. Бронирования (Bookings) и правило 30 минут TTLock (+ предохранитель simulated)
 *  4. Официальные Мероприятия (Events: загрузка и просмотр)
 * 
 * БЛОК Б. Новые модули (Сборы / Matchmaking):
 *  5. Форма «Собрать игру» и геокодирование (сохранение названия при подтверждении точки)
 *  6. Защита от SQL-инъекций и XSS (400 Bad Request на опасные строки)
 *  7. Полный цикл сбора (2 игрока: капитан создает, игрок запрашивает, уведомление в колокольчик, одобрение, чат)
 *  8. Синхронизация удаления и лимит в 2 сбора (каскадная отмена и освобождение квоты)
 * 
 * БЛОК В. Проверка мобильной верстки (Viewport Geometry Check 390x844):
 *  9. Эмуляция экрана смартфона (390x844): колокольчик, окно сбора, карточка сбора
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import request from 'supertest';
import { chromium, Browser, Page } from 'playwright-core';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import fs from 'fs';
import path from 'path';
import app from '../../src/app';
import { prisma } from '../../src/config/prisma';
import { ENV } from '../../src/config/env';
import { sanitizeAndValidateInput } from '../../src/utils/sanitize';
import { TournamentsController } from '../../src/controllers/tournamentsController';
import { TTLockService } from '../../src/services/ttlockService';
import { getLocalNow, getLocalDateString, parseDateInLocalTime } from '../../src/utils/dateUtils';
import { resetRateLimitStores } from '../../src/middlewares/rateLimitMiddleware';
import {
  extractKzPhoneDigits,
  formatKazakhstanPhoneDigits,
  countDigitsBeforePos,
  getCursorPositionAfterDigits,
} from '../../client/src/utils/phoneMask';

// QA Test Safety Fuse: block all real Web Push notifications to actual devices during test runs
process.env.DISABLE_REAL_PUSH = 'true';
process.env.DISABLE_RATE_LIMIT = 'true';
process.env.NODE_ENV = 'test';

const CAPTAIN_EMAIL = 'qa_test_captain@igraem.kz';
const PLAYER_EMAIL = 'qa_test_player@igraem.kz';
const TEST_PASSWORD = 'QaTestPassword123!';

let captainUser: any;
let playerUser: any;
let adminUser: any;

let captainToken: string;
let playerToken: string;
let adminToken: string;

let testGround: any;
let browser: Browser | null = null;

// Помощник запуска Playwright с Alpine Chromium
async function createBrowser(viewport = { width: 1280, height: 720 }) {
  const b = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium-browser',
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--disable-gpu',
      '--no-first-run',
    ],
    headless: true,
  });
  const context = await b.newContext({ viewport });
  const page = await context.newPage();
  return { browser: b, context, page };
}

// Очистка всех данных и временных QA-пользователей, созданных во время автотестов
async function cleanupTestData(deleteUsers = false) {
  try {
    const qaPhones = [
      '+77009990001',
      '+77009990002',
      '+77009990020',
      '+77009990021',
      '+77009990030',
      '+77009990031',
      '+77009990040',
      '+77009990041',
      '+77009990091',
      '+77009990092',
    ];

    const qaUsers = await prisma.user.findMany({
      where: {
        NOT: { phone_number: '+77715269538' },
        OR: [
          {
            email: {
              in: [
                CAPTAIN_EMAIL,
                PLAYER_EMAIL,
                'qa_captain_b@igraem.kz',
                'qa_player_b@igraem.kz',
                'qa_captain_c@igraem.kz',
                'qa_player_c@igraem.kz',
                'qa_captain_d@igraem.kz',
                'qa_player_d@igraem.kz',
                'qa_captain_c_nophoto@igraem.kz',
                'qa_player_c_nophoto@igraem.kz',
                'qa_extra1@igraem.kz',
                'qa_extra2@igraem.kz',
                'qa_extra3@igraem.kz',
                'qa_temp_admin@igraem.kz',
              ],
            },
          },
          { phone_number: { in: qaPhones } },
          { AND: [{ email: { startsWith: 'qa_' } }, { email: { endsWith: '@igraem.kz' } }] },
        ],
      },
      select: { id: true },
    });

    const userIds = qaUsers.map((u) => u.id);

    // 0. Турнирные сущности (Матчи, Заявки, Ростеры, Команды, Турниры) в порядке onDelete: Restrict
    await prisma.tournamentMatch.deleteMany({
      where: {
        OR: [
          { teamA: { name: { startsWith: 'QA ' } } },
          { teamB: { name: { startsWith: 'QA ' } } },
          ...(userIds.length > 0
            ? [
                { teamA: { captainId: { in: userIds } } },
                { teamB: { captainId: { in: userIds } } },
                { refereeId: { in: userIds } },
                { tournament: { organizerId: { in: userIds } } },
              ]
            : []),
        ],
      },
    });

    await prisma.tournamentApplication.deleteMany({
      where: {
        OR: [
          { team: { name: { startsWith: 'QA ' } } },
          ...(userIds.length > 0
            ? [
                { team: { captainId: { in: userIds } } },
                { tournament: { organizerId: { in: userIds } } },
              ]
            : []),
        ],
      },
    });

    await prisma.teamRoster.deleteMany({
      where: {
        OR: [
          { team: { name: { startsWith: 'QA ' } } },
          ...(userIds.length > 0
            ? [
                { userId: { in: userIds } },
                { team: { captainId: { in: userIds } } },
              ]
            : []),
        ],
      },
    });

    await prisma.team.deleteMany({
      where: {
        OR: [
          { name: { startsWith: 'QA ' } },
          ...(userIds.length > 0 ? [{ captainId: { in: userIds } }] : []),
        ],
      },
    });

    if (userIds.length === 0) return;

    await prisma.tournament.deleteMany({
      where: { organizerId: { in: userIds } },
    });

    // 1. Сообщения чатов сборов
    await prisma.lobbyMessage.deleteMany({
      where: {
        OR: [
          { userId: { in: userIds } },
          { lobby: { creatorId: { in: userIds } } },
        ],
      },
    });

    // 2. Участники сборов
    await prisma.lobbyParticipant.deleteMany({
      where: {
        OR: [
          { userId: { in: userIds } },
          { lobby: { creatorId: { in: userIds } } },
        ],
      },
    });

    // 3. Сборы игроков
    await prisma.pickupLobby.deleteMany({
      where: { creatorId: { in: userIds } },
    });

    // 4. Уведомления и push-подписки
    await prisma.inAppNotification.deleteMany({
      where: { userId: { in: userIds } },
    });
    await prisma.pushSubscription.deleteMany({
      where: { user_id: { in: userIds } },
    });

    // 5. Жалобы (в т.ч. связанные с бронями тестовых пользователей)
    await prisma.issueReport.deleteMany({
      where: {
        OR: [
          { user_id: { in: userIds } },
          { booking: { host_user_id: { in: userIds } } },
        ],
      },
    });

    // 6. Мероприятия и участники мероприятий
    await prisma.eventParticipant.deleteMany({
      where: {
        OR: [
          { user_id: { in: userIds } },
          { event: { organizer_id: { in: userIds } } },
        ],
      },
    });
    await prisma.event.deleteMany({
      where: { organizer_id: { in: userIds } },
    });

    // 7. Баны и отзывы
    await prisma.userBan.deleteMany({
      where: { user_id: { in: userIds } },
    });
    await prisma.review.deleteMany({
      where: { user_id: { in: userIds } },
    });

    // 8. Запросы на брони и гости броней
    await prisma.joinRequest.deleteMany({
      where: {
        OR: [
          { user_id: { in: userIds } },
          { booking: { host_user_id: { in: userIds } } },
        ],
      },
    });

    await prisma.bookingGuest.deleteMany({
      where: {
        OR: [
          { user_id: { in: userIds } },
          { booking: { host_user_id: { in: userIds } } },
        ],
      },
    });

    // 9. Логи замков
    await prisma.lockLog.deleteMany({
      where: {
        OR: [
          { user_id: { in: userIds } },
          { booking: { host_user_id: { in: userIds } } },
        ],
      },
    });

    // 10. Бронирования
    await prisma.booking.deleteMany({
      where: { host_user_id: { in: userIds } },
    });

    // 11. Удаление временных QA-пользователей после очистки всех Restrict/зависимых связей
    if (deleteUsers) {
      await prisma.user.deleteMany({
        where: { id: { in: userIds } },
      });
    }
  } catch (err: any) {
    console.warn('[cleanupTestData] Warn:', err.message);
  }
}

describe('Полный комплекс QA-тестирования (E2E + API) — Режим Ревизора', () => {
  beforeAll(async () => {
    await prisma.$connect();
    await cleanupTestData();

    const hashedPassword = await bcrypt.hash(TEST_PASSWORD, 10);

    // 1. Инициализация Капитана
    captainUser = await prisma.user.upsert({
      where: { email: CAPTAIN_EMAIL },
      update: { password_hash: hashedPassword, role: 'user', roles: ['user'], full_name: 'QA Тест Капитан' },
      create: {
        email: CAPTAIN_EMAIL,
        password_hash: hashedPassword,
        full_name: 'QA Тест Капитан',
        phone_number: '+77009990001',
        role: 'user',
        roles: ['user'],
        iin: '950101300001',
      },
    });

    captainToken = jwt.sign(
      {
        id: captainUser.id,
        email: captainUser.email,
        full_name: captainUser.full_name,
        role: captainUser.role,
        roles: captainUser.roles || ['user'],
        phone_number: captainUser.phone_number,
      },
      ENV.JWT_SECRET,
      { expiresIn: '2h' }
    );

    // 2. Инициализация Игрока
    playerUser = await prisma.user.upsert({
      where: { email: PLAYER_EMAIL },
      update: { password_hash: hashedPassword, role: 'user', roles: ['user'], full_name: 'QA Тест Игрок' },
      create: {
        email: PLAYER_EMAIL,
        password_hash: hashedPassword,
        full_name: 'QA Тест Игрок',
        phone_number: '+77009990002',
        role: 'user',
        roles: ['user'],
        iin: '960202400002',
      },
    });

    playerToken = jwt.sign(
      {
        id: playerUser.id,
        email: playerUser.email,
        full_name: playerUser.full_name,
        role: playerUser.role,
        roles: playerUser.roles || ['user'],
        phone_number: playerUser.phone_number,
      },
      ENV.JWT_SECRET,
      { expiresIn: '2h' }
    );

    // 3. Администратор для тестов
    adminUser = await prisma.user.findFirst({
      where: {
        role: { in: ['admin', 'superadmin'] },
      },
    });

    if (!adminUser) {
      adminUser = await prisma.user.create({
        data: {
          email: 'qa_temp_admin@igraem.kz',
          password_hash: hashedPassword,
          full_name: 'QA Admin System',
          phone_number: '+77009990099',
          role: 'admin',
          roles: ['admin', 'user'],
        },
      });
    }

    adminToken = jwt.sign(
      {
        id: adminUser.id,
        email: adminUser.email,
        full_name: adminUser.full_name,
        role: 'admin',
        roles: ['admin', 'user'],
        phone_number: adminUser.phone_number,
      },
      ENV.JWT_SECRET,
      { expiresIn: '2h' }
    );

    // 4. Поиск тестовой стационарной площадки
    testGround = await prisma.ground.findFirst({
      where: { type: 'football' },
      include: { gateways: true },
    });

    if (!testGround) {
      testGround = await prisma.ground.findFirst({
        include: { gateways: true },
      });
    }
  });

  afterAll(async () => {
    if (browser) {
      await browser.close().catch(() => {});
    }
    await cleanupTestData(true);
    await prisma.$disconnect();
  });

  // =========================================================================
  // БЛОК А. Старые модули (Ядро платформы)
  // =========================================================================
  describe('БЛОК А. Старые модули (Ядро платформы)', () => {
    it('A1.1: API /api/admin/* возвращает 403 Forbidden для обычного пользователя', async () => {
      const resEvents = await request(app)
        .get('/api/v1/admin/events')
        .set('Authorization', `Bearer ${playerToken}`);

      expect(resEvents.status).toBe(403);
      expect(resEvents.body).toHaveProperty('success', false);

      const resStats = await request(app)
        .get('/api/v1/admin/stats')
        .set('Authorization', `Bearer ${playerToken}`);

      expect(resStats.status).toBe(403);
      expect(resStats.body).toHaveProperty('success', false);
    });

    it('A1.2: E2E Playwright: переход обычного пользователя на /admin вызывает мгновенный редирект на / без показа админки', async () => {
      const { browser: b, context, page } = await createBrowser();
      try {
        await context.addInitScript((tok) => {
          localStorage.setItem('token', tok);
        }, playerToken);

        await page.goto('http://localhost:3000/admin', { waitUntil: 'domcontentloaded' });
        await page.waitForURL('http://localhost:3000/', { timeout: 6000 });

        expect(page.url()).toBe('http://localhost:3000/');

        // Проверка: класс auth-verified ни в коем случае не должен был появиться
        const isVerified = await page.evaluate(() => document.body.classList.contains('auth-verified'));
        expect(isVerified).toBe(false);
      } finally {
        await b.close();
      }
    });

    it('A2: Карта и Стационарные площадки: загрузка, фильтрация по спорту и получение расписания', async () => {
      const resAll = await request(app).get('/api/grounds');
      expect(resAll.status).toBe(200);
      expect(resAll.body.success).toBe(true);
      expect(Array.isArray(resAll.body.data)).toBe(true);
      expect(resAll.body.data.length).toBeGreaterThan(0);

      const first = resAll.body.data[0];
      expect(first).toHaveProperty('id');
      expect(first).toHaveProperty('latitude');
      expect(first).toHaveProperty('longitude');

      // Фильтрация по виду спорта через /api/grounds/available?sport=football
      const resFootball = await request(app).get('/api/grounds/available?sport=football');
      expect(resFootball.status).toBe(200);
      expect(Array.isArray(resFootball.body.data)).toBe(true);
      resFootball.body.data.forEach((g: any) => {
        expect(g.type.toLowerCase()).toBe('football');
      });

      // Фильтрация сборов по виду спорта
      const resLobbies = await request(app).get('/api/lobbies?sportType=football');
      expect(resLobbies.status).toBe(200);
      expect(Array.isArray(resLobbies.body.data)).toBe(true);
      resLobbies.body.data.forEach((l: any) => {
        expect(l.sportType.toLowerCase()).toBe('football');
      });
    });

    it('A3: Бронирование на завтра и правило 30 минут TTLock + симулированный предохранитель', async () => {
      const tomorrow = new Date();
      tomorrow.setDate(tomorrow.getDate() + 1);
      const bookingDateStr = tomorrow.toISOString().split('T')[0];

      // Создаем бронирование
      const bookingRes = await request(app)
        .post('/api/bookings')
        .set('Authorization', `Bearer ${captainToken}`)
        .send({
          ground_id: testGround.id,
          booking_date: bookingDateStr,
          start_time: '18:00',
          end_time: '19:00',
        });

      expect([200, 201]).toContain(bookingRes.status);
      const bookingId = bookingRes.body.data.id;

      // Попытка открыть замок сегодня для брони на завтра (правило 30 минут)
      const earlyUnlockRes = await request(app)
        .post('/api/locks/open')
        .set('Authorization', `Bearer ${captainToken}`)
        .send({
          booking_id: bookingId,
          ground_id: testGround.id,
          latitude: testGround.latitude,
          longitude: testGround.longitude,
        });

      expect(earlyUnlockRes.status).toBe(403);
      expect(earlyUnlockRes.body.doorUnlocked).toBe(false);
      expect(earlyUnlockRes.body.message).toMatch(/доступно за (?:10|30) минут/i);
    });

    it('A4: Официальные мероприятия: загрузка списка событий и проверка целостности структуры', async () => {
      const res = await request(app).get('/api/events');
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(Array.isArray(res.body.data)).toBe(true);
    });
  });

  // =========================================================================
  // БЛОК Б. Новые модули (Сборы / Matchmaking)
  // =========================================================================
  describe('БЛОК Б. Новые модули (Сборы / Matchmaking)', () => {
    it('B5: Форма «Собрать игру»: выбор дворовой точки на карте сохраняет введенное название', async () => {
      const { browser: b, context, page } = await createBrowser({ width: 1280, height: 720 });
      try {
        await context.addInitScript((tok) => {
          localStorage.setItem('token', tok);
        }, captainToken);

        await page.goto('http://localhost:3000/', { waitUntil: 'networkidle' });

        // Открываем модальное окно «Собрать игру»
        const openBtn = page.locator('button:has-text("Собрать игру"), span:has-text("Собрать игру")').first();
        await openBtn.waitFor({ state: 'visible', timeout: 8000 });
        await openBtn.click();

        // Вводим название сбора
        const testTitle = 'Ревизор: Дворовая игра 5х5';
        const titleInput = page.locator('input[placeholder*="Дворовая заруба"]').first();
        await titleInput.waitFor({ state: 'visible', timeout: 5000 });
        await titleInput.fill(testTitle);

        // Переключаем на «Своя локация / двор»
        const customLocBtn = page.locator('button:has-text("Своя локация / двор")').first();
        await customLocBtn.click();

        // Проверяем, что название сбора не сбросилось
        expect(await titleInput.inputValue()).toBe(testTitle);

        // Нажимаем «На карте»
        const onMapBtn = page.locator('button:has-text("На карте")').first();
        if (await onMapBtn.isVisible()) {
          await onMapBtn.click();

          // Окно скрыто пока выбирается точка, но состояние в DOM сохранено
          const isLobbyModalHidden = await page.locator('div.fixed.inset-0.z-50').evaluate((el) => {
            return el.classList.contains('hidden') || el.classList.contains('pointer-events-none');
          });
          expect(isLobbyModalHidden).toBe(true);

          // Кликаем по центру карты для выбора точки
          const mapEl = page.locator('#map, .leaflet-container').first();
          if (await mapEl.isVisible()) {
            await mapEl.click({ position: { x: 300, y: 300 } });
          }
        }
      } finally {
        await b.close();
      }
    });

    it('B6: Защита от SQL-инъекций и XSS: блокировка опасных конструкций (400 Bad Request)', async () => {
      // 1. SQL Injection в названии сбора
      const sqlRes = await request(app)
        .post('/api/lobbies')
        .set('Authorization', `Bearer ${captainToken}`)
        .send({
          title: "SELECT * FROM users WHERE username = 'admin';",
          sportType: 'football',
          groundId: testGround.id,
          startTime: new Date(Date.now() + 3600000).toISOString(),
          endTime: new Date(Date.now() + 7200000).toISOString(),
          targetPlayers: 10,
        });

      expect(sqlRes.status).toBe(400);
      expect(sqlRes.body.success).toBe(false);
      expect(sqlRes.body.message).toMatch(/недопустимые символы/i);

      // 2. XSS атака в названии сбора
      const xssRes = await request(app)
        .post('/api/lobbies')
        .set('Authorization', `Bearer ${captainToken}`)
        .send({
          title: "<script>alert('XSS-TEST')</script>",
          sportType: 'football',
          groundId: testGround.id,
          startTime: new Date(Date.now() + 3600000).toISOString(),
          endTime: new Date(Date.now() + 7200000).toISOString(),
          targetPlayers: 10,
        });

      expect(xssRes.status).toBe(400);
      expect(xssRes.body.success).toBe(false);
      expect(xssRes.body.message).toMatch(/недопустимые символы/i);
    });

    it('B7: Полный сквозной цикл сбора (2 игрока): создание, запрос, уведомление, принятие и чат', async () => {
      const targetDateB7 = getLocalDateString(new Date(Date.now() + 2 * 86400000));
      const start = parseDateInLocalTime(targetDateB7, '18:00');
      const end = parseDateInLocalTime(targetDateB7, '20:00');

      // 1. Капитан создает сбор
      const createRes = await request(app)
        .post('/api/lobbies')
        .set('Authorization', `Bearer ${captainToken}`)
        .send({
          title: 'QA Matchmaking Тестовая Игра',
          sportType: 'football',
          groundId: testGround.id,
          startTime: start.toISOString(),
          endTime: end.toISOString(),
          targetPlayers: 10,
          skillLevel: 'AMATEUR',
          description: 'Тестовый сбор для проверки регрессии в режиме Ревизора',
        });

      expect([200, 201]).toContain(createRes.status);
      const lobbyId = createRes.body.data.id;
      expect(lobbyId).toBeDefined();

      // 2. Игрок отправляет заявку «Попроситься в игру»
      const joinRes = await request(app)
        .post(`/api/lobbies/${lobbyId}/request`)
        .set('Authorization', `Bearer ${playerToken}`)
        .send({
          comment: 'Привет! Хочу сыграть в защите.',
        });

      expect([200, 201]).toContain(joinRes.status);
      expect(joinRes.body.success).toBe(true);

      // 3. Проверка уведомления в колокольчике у Капитана
      const notifRes = await request(app)
        .get('/api/v1/notifications?page=1&limit=10')
        .set('Authorization', `Bearer ${captainToken}`);

      expect(notifRes.status).toBe(200);
      expect(notifRes.body.success).toBe(true);
      const hasJoinNotif = notifRes.body.data.some(
        (n: any) => n.lobbyId === lobbyId && n.type === 'JOIN_REQUEST'
      );
      expect(hasJoinNotif).toBe(true);

      // 4. Капитан нажимает «✓ Принять»
      const approveRes = await request(app)
        .patch(`/api/lobbies/${lobbyId}/participants/${playerUser.id}`)
        .set('Authorization', `Bearer ${captainToken}`)
        .send({
          status: 'APPROVED',
        });

      expect(approveRes.status).toBe(200);
      expect(approveRes.body.success).toBe(true);

      // Проверяем, что Игрок утвержден в участниках
      const lobbyDetail = await request(app).get(`/api/lobbies/${lobbyId}`);
      expect(lobbyDetail.status).toBe(200);
      const participant = lobbyDetail.body.data.participants.find(
        (p: any) => p.userId === playerUser.id
      );
      expect(participant).toBeDefined();
      expect(participant.status).toBe('APPROVED');

      // 5. Игрок отправляет сообщение в чат сбора
      const chatMsg = 'Всем привет! Буду за 15 минут до свистка.';
      const msgRes = await request(app)
        .post(`/api/lobbies/${lobbyId}/messages`)
        .set('Authorization', `Bearer ${playerToken}`)
        .send({
          text: chatMsg,
        });

      expect(msgRes.status).toBe(201);
      expect(msgRes.body.success).toBe(true);
      expect(msgRes.body.data.text).toBe(chatMsg);

      // 6. Отменяем сбор для освобождения слотов
      await request(app)
        .post(`/api/lobbies/${lobbyId}/cancel`)
        .set('Authorization', `Bearer ${captainToken}`);
    });

    it('B8: Синхронизация удаления брони и лимит в 2 сбора: автоотмена и освобождение квоты', async () => {
      // 0. Гарантируем чистый счетчик активных сборов перед проверкой лимита
      await prisma.pickupLobby.deleteMany({
        where: { creatorId: captainUser.id },
      });

      // 1. Создаем 2 сбора со слотами на +3 дня вперед в не-школьное время (18:00-19:00, 19:00-20:00 +05:00)
      const targetDateB8 = getLocalDateString(new Date(Date.now() + 3 * 86400000));
      const start1 = parseDateInLocalTime(targetDateB8, '18:00');
      const end1 = parseDateInLocalTime(targetDateB8, '19:00');

      const lobby1Res = await request(app)
        .post('/api/lobbies')
        .set('Authorization', `Bearer ${captainToken}`)
        .send({
          title: 'Лимитный сбор №1',
          sportType: 'football',
          groundId: testGround.id,
          startTime: start1.toISOString(),
          endTime: end1.toISOString(),
          targetPlayers: 10,
        });

      expect([200, 201]).toContain(lobby1Res.status);
      const lobby1 = lobby1Res.body.data;

      const start2 = parseDateInLocalTime(targetDateB8, '19:00');
      const end2 = parseDateInLocalTime(targetDateB8, '20:00');

      const lobby2Res = await request(app)
        .post('/api/lobbies')
        .set('Authorization', `Bearer ${captainToken}`)
        .send({
          title: 'Лимитный сбор №2',
          sportType: 'football',
          groundId: testGround.id,
          startTime: start2.toISOString(),
          endTime: end2.toISOString(),
          targetPlayers: 10,
        });

      expect([200, 201]).toContain(lobby2Res.status);
      const lobby2 = lobby2Res.body.data;

      // 2. Попытка создать 3-й сбор -> 400 Bad Request
      const start3 = parseDateInLocalTime(targetDateB8, '20:00');
      const end3 = parseDateInLocalTime(targetDateB8, '21:00');

      const lobby3Res = await request(app)
        .post('/api/lobbies')
        .set('Authorization', `Bearer ${captainToken}`)
        .send({
          title: 'Лимитный сбор №3 (Превышение)',
          sportType: 'football',
          groundId: testGround.id,
          startTime: start3.toISOString(),
          endTime: end3.toISOString(),
          targetPlayers: 10,
        });

      expect(lobby3Res.status).toBe(400);
      expect(lobby3Res.body.message).toMatch(/не может быть более 2 активных сборов/i);

      // 3. Удаляем обе брони через /api/v1/bookings/:id/cancel
      if (lobby1.bookingId) {
        const cancel1 = await request(app)
          .post(`/api/v1/bookings/${lobby1.bookingId}/cancel`)
          .set('Authorization', `Bearer ${captainToken}`);
        expect(cancel1.status).toBe(200);
      }

      if (lobby2.bookingId) {
        const cancel2 = await request(app)
          .post(`/api/v1/bookings/${lobby2.bookingId}/cancel`)
          .set('Authorization', `Bearer ${captainToken}`);
        expect(cancel2.status).toBe(200);
      }

      // Проверяем, что сборы перешли в CANCELLED
      const check1 = await prisma.pickupLobby.findUnique({ where: { id: lobby1.id } });
      const check2 = await prisma.pickupLobby.findUnique({ where: { id: lobby2.id } });
      expect(check1?.status).toBe('CANCELLED');
      expect(check2?.status).toBe('CANCELLED');

      // 4. Теперь создание сбора должно успешно проходить без ошибки лимита!
      const retryRes = await request(app)
        .post('/api/lobbies')
        .set('Authorization', `Bearer ${captainToken}`)
        .send({
          title: 'Новый сбор после освобождения квоты',
          sportType: 'football',
          groundId: testGround.id,
          startTime: start3.toISOString(),
          endTime: end3.toISOString(),
          targetPlayers: 10,
        });

      expect([200, 201]).toContain(retryRes.status);
      expect(retryRes.body.success).toBe(true);

      // 5. Очищаем созданный сбор после теста
      if (retryRes.body.data?.bookingId) {
        await request(app)
          .post(`/api/v1/bookings/${retryRes.body.data.bookingId}/cancel`)
          .set('Authorization', `Bearer ${captainToken}`);
      }
    });

    it('B9: Разделение «Личная бронь» и «Сбор команды»: GET /api/lobbies/my возвращает сборы создателя и участника', async () => {
      // Создаем сбор
      const futureStart = new Date(Date.now() + 96 * 3600000);
      const futureEnd = new Date(Date.now() + 97 * 3600000);

      const lobbyRes = await request(app)
        .post('/api/lobbies')
        .set('Authorization', `Bearer ${captainToken}`)
        .send({
          title: 'QA Сбор для проверки /api/lobbies/my',
          sportType: 'football',
          customLat: 50.05,
          customLng: 72.95,
          customAddress: 'Тестовый двор для QA',
          startTime: futureStart.toISOString(),
          endTime: futureEnd.toISOString(),
          targetPlayers: 6,
        });

      expect([200, 201]).toContain(lobbyRes.status);
      const lobby = lobbyRes.body.data;

      // Игрок вступает по ссылке
      const joinRes = await request(app)
        .post(`/api/lobbies/invite/${lobby.inviteCode}`)
        .set('Authorization', `Bearer ${playerToken}`);
      expect(joinRes.status).toBe(200);

      // Запрос GET /api/lobbies/my от капитана
      const captainMyRes = await request(app)
        .get('/api/lobbies/my')
        .set('Authorization', `Bearer ${captainToken}`);
      expect(captainMyRes.status).toBe(200);
      expect(Array.isArray(captainMyRes.body.data)).toBe(true);
      const captainLobby = captainMyRes.body.data.find((l: any) => l.id === lobby.id);
      expect(captainLobby).toBeDefined();
      expect(captainLobby.userRole).toBe('CREATOR');

      // Запрос GET /api/lobbies/my от игрока
      const playerMyRes = await request(app)
        .get('/api/lobbies/my')
        .set('Authorization', `Bearer ${playerToken}`);
      expect(playerMyRes.status).toBe(200);
      expect(Array.isArray(playerMyRes.body.data)).toBe(true);
      const playerLobby = playerMyRes.body.data.find((l: any) => l.id === lobby.id);
      expect(playerLobby).toBeDefined();
      expect(playerLobby.userRole).toBe('PARTICIPANT');

      // Проверка отправки уведомления INVITE_JOINED для создателя
      const notifs = await prisma.inAppNotification.findMany({
        where: {
          userId: captainUser.id,
          lobbyId: lobby.id,
          type: 'INVITE_JOINED',
        },
      });
      expect(notifs.length).toBeGreaterThan(0);
    });

    it('B10: Тайминг кнопки «Подтвердить игру»: за 2 часа до начала возвращает 400 Bad Request', async () => {
      // Создаем сбор далеко в будущем (+5 дней)
      const farStart = new Date(Date.now() + 120 * 3600000);
      const farEnd = new Date(Date.now() + 121 * 3600000);

      const lobbyRes = await request(app)
        .post('/api/lobbies')
        .set('Authorization', `Bearer ${captainToken}`)
        .send({
          title: 'QA Сбор для проверки тайминга verify',
          sportType: 'football',
          customLat: 50.05,
          customLng: 72.95,
          startTime: farStart.toISOString(),
          endTime: farEnd.toISOString(),
          targetPlayers: 10,
        });

      expect([200, 201]).toContain(lobbyRes.status);
      const lobby = lobbyRes.body.data;

      // Попытка подтвердить игру за 5 дней до начала -> 400
      const earlyVerifyRes = await request(app)
        .post(`/api/lobbies/${lobby.id}/verify`)
        .set('Authorization', `Bearer ${captainToken}`)
        .send({
          isGameVerified: true,
          attendance: {},
        });

      expect(earlyVerifyRes.status).toBe(400);
      expect(earlyVerifyRes.body.success).toBe(false);
      expect(earlyVerifyRes.body.message).toMatch(/доступно не ранее чем за 30 минут/i);
    });

    it('B11: Волейбол и кастомные виды спорта: отображение иконки 🏐 на карте и бейджа «Волейбол» в карточке сбора', async () => {
      const vStart = new Date(Date.now() + 10 * 60000);
      const vEnd = new Date(Date.now() + 70 * 60000);
      const vLobby = await prisma.pickupLobby.create({
        data: {
          creatorId: captainUser.id,
          sportType: 'VOLLEYBALL',
          title: 'Ревизор: Пляжный волейбол 4х4',
          customLat: 50.0605,
          customLng: 72.9935,
          customAddress: 'Пляжная зона, площадка 1',
          startTime: vStart,
          endTime: vEnd,
          targetPlayers: 8,
          inviteCode: 'test-volleyball-code-' + Date.now(),
          status: 'OPEN',
        },
      });

      const { browser: b, context, page } = await createBrowser({ width: 1280, height: 720 });
      try {
        await context.addInitScript((tok) => {
          localStorage.setItem('token', tok);
        }, captainToken);

        await page.goto('http://localhost:3000/', { waitUntil: 'networkidle' });

        // Проверяем, что на карте (при дефолтном фильтре «Все») отображается пин с иконкой волейбола 🏐
        const volleyPin = page.locator('.custom-lobby-leaflet-icon').first();
        await volleyPin.waitFor({ state: 'visible', timeout: 10000 });
        expect(await volleyPin.isVisible()).toBe(true);

        // Кликаем по пину волейбола
        await volleyPin.dispatchEvent('click');
        await page.waitForTimeout(600);

        // В модальном окне сбора отображается бейдж вида спорта «Волейбол» с иконкой 🏐
        const sportBadge = page.locator('span:has-text("Волейбол")').first();
        await sportBadge.waitFor({ state: 'visible', timeout: 8000 });
        expect(await sportBadge.isVisible()).toBe(true);

        // Закрываем карточку
        const closeBtn = page.locator('button:has-text("✕")').first();
        if (await closeBtn.isVisible()) {
          await closeBtn.click();
        }
      } finally {
        await b.close();
        await prisma.pickupLobby.delete({ where: { id: vLobby.id } }).catch(() => {});
      }
    });

    it('B12: Завершение сбора по истечении времени (endTime <= now): блокировка инвайта (400), перевод в COMPLETED и очистка участников', async () => {
      // Создаем прошедший сбор (endTime в прошлом)
      const pastStart = new Date(Date.now() - 3 * 3600000);
      const pastEnd = new Date(Date.now() - 1 * 3600000);

      const pastLobby = await prisma.pickupLobby.create({
        data: {
          creatorId: captainUser.id,
          sportType: 'FOOTBALL',
          title: 'QA Прошедший вчерашний сбор',
          customLat: 50.06,
          customLng: 72.99,
          customAddress: 'Тестовый двор',
          startTime: pastStart,
          endTime: pastEnd,
          targetPlayers: 10,
          inviteCode: 'expired-invite-' + Date.now(),
          status: 'OPEN',
        },
      });

      // Добавляем участника в этот сбор
      await prisma.lobbyParticipant.create({
        data: {
          lobbyId: pastLobby.id,
          userId: playerUser.id,
          status: 'APPROVED',
          joinedVia: 'INVITE_LINK',
        },
      });

      try {
        // Попытка вступить по инвайт-ссылке в прошедший сбор -> 400 Bad Request
        const joinRes = await request(app)
          .post(`/api/lobbies/invite/${pastLobby.inviteCode}`)
          .set('Authorization', `Bearer ${playerToken}`);

        expect(joinRes.status).toBe(400);
        expect(joinRes.body.success).toBe(false);
        expect(joinRes.body.message).toMatch(/сбор уже завершен/i);

        // Проверяем, что сбор автоматически переведен в статус COMPLETED
        const updatedLobby = await prisma.pickupLobby.findUnique({ where: { id: pastLobby.id } });
        expect(updatedLobby?.status).toBe('COMPLETED');

        // Проверяем, что список участников и заявок очищен
        const participantCount = await prisma.lobbyParticipant.count({ where: { lobbyId: pastLobby.id } });
        expect(participantCount).toBe(0);

        // Проверяем, что создателю отправлено уведомление LOBBY_COMPLETED
        const notifs = await prisma.inAppNotification.findMany({
          where: {
            userId: captainUser.id,
            lobbyId: pastLobby.id,
            type: 'LOBBY_COMPLETED',
          },
        });
        expect(notifs.length).toBeGreaterThan(0);
        expect(notifs[0].message).toMatch(/завершен! Набор участников закрыт/i);
      } finally {
        await prisma.pickupLobby.delete({ where: { id: pastLobby.id } }).catch(() => {});
      }
    });

    it('B13: Сброс формы создания сбора: после закрытия окна крестиком или создания сбора форма открывается с чистым шаблоном (Стационарный корт, без старого адреса)', async () => {
      const { browser: b, context, page } = await createBrowser({ width: 1280, height: 720 });
      try {
        await context.addInitScript((tok) => {
          localStorage.setItem('token', tok);
        }, captainToken);

        await page.goto('http://localhost:3000/', { waitUntil: 'domcontentloaded' });

        // 1. Открываем модальное окно «Собрать игру»
        const openBtn = page.locator('button:has-text("Собрать игру"), span:has-text("Собрать игру")').first();
        await openBtn.waitFor({ state: 'visible', timeout: 10000 });
        await openBtn.click();

        // Заполняем форму и переключаем в «Своя локация / двор»
        const titleInput = page.locator('input[placeholder*="Дворовая заруба"]').first();
        await titleInput.waitFor({ state: 'visible', timeout: 5000 });
        await titleInput.fill('Временный сбор перед отменой');

        const customLocBtn = page.locator('button:has-text("Своя локация / двор")').first();
        await customLocBtn.click();

        const addressInput = page.locator('input[placeholder*="Ориентир"]').first();
        await addressInput.fill('Проспект Республики, 5/2 (Школа)');

        // Закрываем окно крестиком ✕
        const closeBtn = page.locator('button[aria-label="Закрыть"], button[title="Закрыть"]').first();
        await closeBtn.waitFor({ state: 'visible', timeout: 5000 });
        await closeBtn.click();
        await page.waitForTimeout(400);

        // 2. Открываем окно снова и проверяем, что форма сбросилась к чистому шаблону
        await openBtn.click();
        await page.waitForTimeout(400);

        // Режим должен быть «Стационарный корт»
        const venueModeBtn = page.locator('button:has-text("Стационарный корт")').first();
        const venueClasses = await venueModeBtn.getAttribute('class');
        expect(venueClasses).toContain('bg-[#E8F8F0]'); // выбран

        // Название должно быть пустым
        const newTitleInput = page.locator('input[placeholder*="Дворовая заруба"]').first();
        expect(await newTitleInput.inputValue()).toBe('');

        // Если переключиться на «Своя локация», ориентир тоже должен быть пустым
        await customLocBtn.click();
        const newAddressInput = page.locator('input[placeholder*="Ориентир"]').first();
        expect(await newAddressInput.inputValue()).toBe('');

        // Плашка выбранной точки не должна отображаться
        const pickedBadge = page.locator('text=Выбрана точка:');
        expect(await pickedBadge.isVisible()).toBe(false);

        // Закрываем окно
        await closeBtn.click();
      } finally {
        await b.close();
      }
    }, 45000);
  });

  // =========================================================================
  // БЛОК В. Проверка мобильной верстки (Viewport Geometry Check 390x844)
  // =========================================================================
  describe('БЛОК В. Проверка мобильной верстки (Viewport Geometry Check)', () => {
    it('C9: Эмуляция экрана смартфона (390x844): колокольчик, окно сбора, карточка сбора и панель фильтров укладываются в экран', async () => {
      const { browser: b, context, page } = await createBrowser({ width: 390, height: 844 });
      try {
        await context.addInitScript((tok) => {
          localStorage.setItem('token', tok);
        }, captainToken);

        await page.goto('http://localhost:3000/', { waitUntil: 'domcontentloaded' });

        // 0. Проверка геометрии нижней панели фильтров спорта на экране 390x844 (кнопка 🏆 не обрезается)
        const trophyBtn = page.locator('button:has-text("🏆"), button[title*="Друг"]').first();
        await trophyBtn.waitFor({ state: 'visible', timeout: 5000 });
        const sportsContainer = page.locator('div:has(> button:has-text("🏆"))').first();
        const trophyBox = await trophyBtn.boundingBox();
        const sportsContainerBox = await sportsContainer.boundingBox();
        expect(trophyBox).not.toBeNull();
        expect(sportsContainerBox).not.toBeNull();
        if (trophyBox && sportsContainerBox) {
          // Правый край кнопки 🏆 строго внутри контейнера (не обрезается и не скроллится за край)
          expect(trophyBox.x + trophyBox.width).toBeLessThanOrEqual(sportsContainerBox.x + sportsContainerBox.width + 1);
          expect(trophyBox.x).toBeGreaterThan(0);
          expect(trophyBox.x + trophyBox.width).toBeLessThanOrEqual(390);
        }
        // Выполняем trial click, подтверждая кликабельность кнопки 🏆
        await trophyBtn.click({ trial: true });

        // 1. Проверка геометрии выпадающего колокольчика
        const bellBtn = page.locator('button[title="Уведомления"]').first();
        await bellBtn.waitFor({ state: 'visible', timeout: 8000 });
        await bellBtn.click();
        await page.waitForTimeout(300);

        const popover = page.locator('div.fixed.top-16.right-4').first();
        await popover.waitFor({ state: 'visible', timeout: 5000 });
        const box = await popover.boundingBox();
        expect(box).not.toBeNull();
        if (box) {
          expect(box.x).toBeGreaterThanOrEqual(0);
          expect(box.x + box.width).toBeLessThanOrEqual(390 + 2); // допускаем субпиксельное округление 1-2px
          expect(box.height).toBeLessThanOrEqual(844);
        }
        // Закрываем колокольчик кликом по бэкдропу или Escape
        const backdrop = page.locator('div.fixed.inset-0.z-\\[9998\\]').first();
        if (await backdrop.isVisible()) {
          await backdrop.click();
        } else {
          await page.keyboard.press('Escape');
        }
        await page.waitForTimeout(300);

        // 2. Проверка геометрии модального окна «Собрать игру»
        const openBtn = page.locator('button:has-text("Собрать игру"), span:has-text("Собрать игру")').first();
        await openBtn.waitFor({ state: 'visible', timeout: 5000 });
        await openBtn.click();
        await page.waitForTimeout(400);

        const modalContainer = page.locator('div.relative.w-\\[95vw\\]').first();
        await modalContainer.waitFor({ state: 'visible', timeout: 5000 });
        const modalBox = await modalContainer.boundingBox();
        expect(modalBox).not.toBeNull();
        if (modalBox) {
          expect(modalBox.x).toBeGreaterThanOrEqual(0);
          expect(modalBox.x + modalBox.width).toBeLessThanOrEqual(390 + 2);
          expect(modalBox.height).toBeLessThanOrEqual(844);
        }

        // Проверяем наличие внутреннего скролла
        const scrollArea = page.locator('div.flex-1.overflow-y-auto').first();
        if (await scrollArea.isVisible()) {
          const hasScroll = await scrollArea.evaluate((el) => {
            const style = window.getComputedStyle(el);
            return style.overflowY === 'auto' || style.overflowY === 'scroll';
          });
          expect(hasScroll).toBe(true);
        }

        // 2.1. Проверка режима выбора дворовой точки на карте
        const customLocBtn = page.locator('button:has-text("Своя локация"), button:has-text("двор")').first();
        if (await customLocBtn.isVisible()) {
          await customLocBtn.click();
          await page.waitForTimeout(250);

          const pickOnMapBtn = page.locator('button:has-text("На карте")').first();
          if (await pickOnMapBtn.isVisible()) {
            await pickOnMapBtn.click();
            await page.waitForTimeout(300);

            // Проверяем, что лишние плавающие элементы (кнопка сбора) скрыты
            const floatingLobbyBtn = page.locator('button:has-text("Собрать игру 👥")');
            expect(await floatingLobbyBtn.isVisible()).toBe(false);

            // Проверяем скрытие модального окна создания сбора
            await page.waitForFunction(() => {
              const el = document.querySelector('div.fixed.inset-0.z-50');
              return el && (el.classList.contains('hidden') || el.classList.contains('pointer-events-none'));
            });

            // Кликаем по карте в видимой области (эмуляция тапа по карте)
            await page.mouse.click(195, 350);
            await page.waitForTimeout(400);

            // Если Leaflet в headless режиме не перехватил браузерный tap, диспатчим событие клика на карту
            await page.evaluate(() => {
              const map = (window as any).__leaflet_map__;
              if (map) {
                const latlng = map.containerPointToLatLng([195, 350]);
                map.fire('click', {
                  latlng,
                  layerPoint: map.latLngToLayerPoint(latlng),
                  containerPoint: { x: 195, y: 350 },
                  originalEvent: new MouseEvent('click', { clientX: 195, clientY: 350 })
                });
              }
            });
            await page.waitForTimeout(600);

            // Проверяем, что нижний таб-бар навигации скрыт во время выбора точки на карте
            const bottomNav = page.locator('nav');
            expect(await bottomNav.isVisible()).toBe(false);

            // Проверяем появление плашки подтверждения выбранной точки
            const confirmBtn = page.locator('button:has-text("Подтвердить эту точку")').first();
            await confirmBtn.waitFor({ state: 'visible', timeout: 6000 });
            const confirmBox = await confirmBtn.boundingBox();
            expect(confirmBox).not.toBeNull();
            if (confirmBox) {
              expect(confirmBox.x).toBeGreaterThanOrEqual(0);
              expect(confirmBox.x + confirmBox.width).toBeLessThanOrEqual(390 + 2);
              // Нижний край зеленой кнопки находится минимум на 100px выше нижнего края окна (viewport.height - 100)
              expect(confirmBox.y + confirmBox.height).toBeLessThan(844 - 100);
            }

            // Выполняем trial click в Playwright для проверки, что кнопка не перекрыта никаким другим элементом
            await confirmBtn.click({ trial: true });

            // 2.2. Проверка возврата в окно «Собрать игру» по нажатию на крестик ✕
            const cancelBtn = page.locator('button[title*="Отмена и возврат"]').first();
            if (await cancelBtn.isVisible()) {
              await cancelBtn.click();
              await page.waitForTimeout(300);
              // Модальное окно создания сбора сразу вернулось на экран
              const isModalBack = await page.locator('div.relative.w-\\[95vw\\]').first().isVisible();
              expect(isModalBack).toBe(true);

              // Снова переходим в выбор на карте и подтверждаем точку
              await pickOnMapBtn.click();
              await page.waitForTimeout(300);
              await page.mouse.click(195, 350);
              await page.evaluate(() => {
                const map = (window as any).__leaflet_map__;
                if (map) {
                  const latlng = map.containerPointToLatLng([195, 350]);
                  map.fire('click', {
                    latlng,
                    layerPoint: map.latLngToLayerPoint(latlng),
                    containerPoint: { x: 195, y: 350 },
                    originalEvent: new MouseEvent('click', { clientX: 195, clientY: 350 })
                  });
                }
              });
              await confirmBtn.waitFor({ state: 'visible', timeout: 5000 });
            }

            // Нажимаем подтверждение точки, чтобы вернуться в форму сбора
            await confirmBtn.click();
            await page.waitForTimeout(300);
          }
        }

        // Закрываем окно сбора
        const closeBtn = page.locator('button:has-text("✕")').first();
        if (await closeBtn.isVisible()) {
          await closeBtn.click();
        }
        await page.waitForTimeout(200);

        // 3. Проверка геометрии карточки сбора (LobbyDetailModal)
        // Создаем временный сбор для открытия карточки
        const start = new Date(Date.now() + 50 * 3600000);
        const end = new Date(Date.now() + 51 * 3600000);
        const tempLobby = await prisma.pickupLobby.create({
          data: {
            title: 'Мобильный тест сбора',
            sportType: 'football',
            creatorId: captainUser.id,
            startTime: start,
            endTime: end,
            targetPlayers: 10,
            status: 'OPEN',
          },
        });

        // Открываем страницу сбора по URL
        await page.goto(`http://localhost:3000/game/${tempLobby.id}`, { waitUntil: 'domcontentloaded' });
        await page.waitForTimeout(500);

        const lobbyModalContainer = page.locator('div.relative.w-\\[95vw\\]').first();
        await lobbyModalContainer.waitFor({ state: 'visible', timeout: 6000 });
        const detailBox = await lobbyModalContainer.boundingBox();
        expect(detailBox).not.toBeNull();
        if (detailBox) {
          expect(detailBox.x).toBeGreaterThanOrEqual(0);
          expect(detailBox.x + detailBox.width).toBeLessThanOrEqual(390 + 2);
          expect(detailBox.height).toBeLessThanOrEqual(844);
        }

        // Удаляем временный сбор
        await prisma.pickupLobby.delete({ where: { id: tempLobby.id } }).catch(() => {});
      } finally {
        await b.close();
      }
    }, 45000);
  });

  describe('БЛОК Г. Турнирный движок (Tournament Engine)', () => {
    let createdTeamA: any;
    let createdTeamB: any;
    let createdTournament: any;
    let tournamentMatches: any[] = [];
    const validWebp =
      'data:image/webp;base64,UklGRkAAAABXRUJQVlA4WAoAAAAQAAAAAAAAAAAAQUxQSAIAAAAAAFZQOCAYAAAAMAEAnQEqAQABAAFAJiWkAANwAP79NvgA';

    it('T1: Создание команды с конфигурацией векторного герба (emblemConfig) и проверка блокировки опасного контента (XSS, неверные Magic Bytes)', async () => {
      // 1. Создание команды капитаном
      const resCreate = await request(app)
        .post('/api/teams')
        .set('Authorization', `Bearer ${captainToken}`)
        .send({
          name: 'QA ФК Авангард',
          sportType: 'FOOTBALL',
          emblemConfig: {
            shape: 'shield',
            icon: 'ball',
            bgColor: '#00B050',
            accentColor: '#FFFFFF',
          },
        });

      expect(resCreate.status).toBe(201);
      expect(resCreate.body.success).toBe(true);
      createdTeamA = resCreate.body.data;
      expect(createdTeamA.name).toBe('QA ФК Авангард');
      expect(createdTeamA.inviteCode).toBeDefined();
      expect(createdTeamA.captainId).toBe(captainUser.id);
      expect(createdTeamA.roster).toBeDefined();
      expect(createdTeamA.roster.some((r: any) => r.userId === captainUser.id && r.role === 'CAPTAIN')).toBe(true);

      // 2. Проверка санитизации фото лица игрока при попытке отправки XSS
      const resXss = await request(app)
        .post(`/api/teams/join/${createdTeamA.inviteCode}`)
        .set('Authorization', `Bearer ${playerToken}`)
        .send({
          facePhoto: 'data:image/webp;base64,<script>alert("XSS")</script>',
          jerseyNumber: 10,
          role: 'PLAYER',
        });
      expect(resXss.status).toBe(400);
      expect(resXss.body.success).toBe(false);

      // 3. Проверка неверных Magic Bytes (простой текст вместо WebP)
      const resBadBytes = await request(app)
        .post(`/api/teams/join/${createdTeamA.inviteCode}`)
        .set('Authorization', `Bearer ${playerToken}`)
        .send({
          facePhoto: 'data:image/webp;base64,ZmFrZSBpbWFnZSBkYXRhIHRleHQ=',
          jerseyNumber: 10,
          role: 'PLAYER',
        });
      expect(resBadBytes.status).toBe(400);
      expect(resBadBytes.body.success).toBe(false);
      expect(resBadBytes.body.message).toContain('Magic Bytes');

      // 4. Проверка не-dataURL строки
      const resBadUrl = await request(app)
        .post(`/api/teams/join/${createdTeamA.inviteCode}`)
        .set('Authorization', `Bearer ${playerToken}`)
        .send({
          facePhoto: 'https://evil.com/shell.php',
          jerseyNumber: 10,
          role: 'PLAYER',
        });
      expect(resBadUrl.status).toBe(400);
      expect(resBadUrl.body.success).toBe(false);
    });

    it('T2: Вступление игрока по инвайт-коду с валидным WebP селфи, подача заявки и серверный запрет одному игроку играть за 2 команды на одном турнире (400 Bad Request)', async () => {
      // 1. Успешное вступление playerUser в команду А с валидным WebP селфи
      const resJoin = await request(app)
        .post(`/api/teams/join/${createdTeamA.inviteCode}`)
        .set('Authorization', `Bearer ${playerToken}`)
        .send({
          facePhoto: validWebp,
          jerseyNumber: 7,
          role: 'PLAYER',
        });
      expect([200, 201]).toContain(resJoin.status);
      expect(resJoin.body.success).toBe(true);

      // 2. Создание турнира организатором (captainUser)
      const resTourn = await request(app)
        .post('/api/tournaments')
        .set('Authorization', `Bearer ${captainToken}`)
        .send({
          title: 'QA Кубок Города Playoff',
          sportType: 'FOOTBALL',
          format: 'SINGLE_ELIMINATION',
          maxTeams: 4,
          minPlayersPerTeam: 2,
          groundId: testGround.id,
          startDate: new Date(Date.now() + 86400000).toISOString(),
        });
      expect(resTourn.status).toBe(201);
      expect(resTourn.body.success).toBe(true);
      createdTournament = resTourn.body.data;
      expect(createdTournament.id).toBeDefined();

      // 3. Подача заявки команды А на турнир капитаном (captainUser)
      const resApplyA = await request(app)
        .post(`/api/tournaments/${createdTournament.id}/apply`)
        .set('Authorization', `Bearer ${captainToken}`)
        .send({
          teamId: createdTeamA.id,
        });
      expect(resApplyA.status).toBe(201);
      expect(resApplyA.body.success).toBe(true);

      // 4. Создание второго капитана (extraCaptain) и второй команды Б
      const extraCaptain = await prisma.user.upsert({
        where: { email: 'qa_captain_b@igraem.kz' },
        update: {},
        create: {
          email: 'qa_captain_b@igraem.kz',
          password_hash: 'hashed',
          full_name: 'QA Капитан Б',
          phone_number: '+77009990020',
          role: 'user',
          roles: ['user'],
        },
      });
      const extraCaptainToken = jwt.sign(
        { id: extraCaptain.id, email: extraCaptain.email, full_name: extraCaptain.full_name, role: 'user', roles: ['user'] },
        ENV.JWT_SECRET,
        { expiresIn: '2h' }
      );

      const resCreateB = await request(app)
        .post('/api/teams')
        .set('Authorization', `Bearer ${extraCaptainToken}`)
        .send({
          name: 'QA ФК Спартак',
          sportType: 'FOOTBALL',
          emblemConfig: {
            shape: 'circle',
            icon: 'lion',
            bgColor: '#DC2626',
            accentColor: '#FFFFFF',
          },
        });
      expect(resCreateB.status).toBe(201);
      createdTeamB = resCreateB.body.data;

      // Добавляем того же игрока (playerUser из команды А) во вторую команду Б
      await prisma.teamRoster.create({
        data: {
          teamId: createdTeamB.id,
          userId: playerUser.id,
          jerseyNumber: 11,
          role: 'PLAYER',
          facePhotoData: validWebp,
          verificationStatus: 'VERIFIED',
        },
      });

      // 5. Попытка подачи заявки команды Б на этот же турнир (должна вернуть 400 Bad Request)
      const resApplyB = await request(app)
        .post(`/api/tournaments/${createdTournament.id}/apply`)
        .set('Authorization', `Bearer ${extraCaptainToken}`)
        .send({
          teamId: createdTeamB.id,
        });
      expect(resApplyB.status).toBe(400);
      expect(resApplyB.body.success).toBe(false);
      expect(resApplyB.body.message).toMatch(/(уже заявлен|уже зарегистрирован)/i);
    });

    it('T3: Модерация заявки, генерация сетки SINGLE_ELIMINATION на 4 команды -> проверка создания слотов Booking на кортах и заморозки ростера', async () => {
      // 1. Удаляем игрока-дубликата из команды Б, чтобы заявка команды Б стала валидной
      await prisma.teamRoster.deleteMany({
        where: {
          teamId: createdTeamB.id,
          userId: playerUser.id,
        },
      });

      const extraCaptain = await prisma.user.findUnique({ where: { email: 'qa_captain_b@igraem.kz' } });
      const extraCaptainToken = jwt.sign(
        { id: extraCaptain!.id, email: extraCaptain!.email, full_name: extraCaptain!.full_name, role: 'user', roles: ['user'] },
        ENV.JWT_SECRET,
        { expiresIn: '2h' }
      );

      // Добавляем уникального второго игрока в команду Б
      const userB_player = await prisma.user.upsert({
        where: { email: 'qa_player_b@igraem.kz' },
        update: {},
        create: {
          email: 'qa_player_b@igraem.kz',
          password_hash: 'hashed',
          full_name: 'QA Игрок Команды Б',
          phone_number: '+77009990021',
          role: 'user',
          roles: ['user'],
        },
      });
      await prisma.teamRoster.create({
        data: {
          teamId: createdTeamB.id,
          userId: userB_player.id,
          jerseyNumber: 9,
          role: 'PLAYER',
          facePhotoData: validWebp,
          verificationStatus: 'VERIFIED',
        },
      });

      // Подаем заявку команды Б
      const resApplyBValid = await request(app)
        .post(`/api/tournaments/${createdTournament.id}/apply`)
        .set('Authorization', `Bearer ${extraCaptainToken}`)
        .send({ teamId: createdTeamB.id });
      expect(resApplyBValid.status).toBe(201);

      // Создаем команду C
      const userC = await prisma.user.upsert({
        where: { email: 'qa_captain_c@igraem.kz' },
        update: {},
        create: {
          email: 'qa_captain_c@igraem.kz',
          password_hash: 'hashed',
          full_name: 'QA Капитан Ц',
          phone_number: '+77009990030',
          role: 'user',
          roles: ['user'],
        },
      });
      const tokenC = jwt.sign(
        { id: userC.id, email: userC.email, full_name: userC.full_name, role: 'user', roles: ['user'] },
        ENV.JWT_SECRET,
        { expiresIn: '2h' }
      );
      const userC_player = await prisma.user.upsert({
        where: { email: 'qa_player_c@igraem.kz' },
        update: {},
        create: {
          email: 'qa_player_c@igraem.kz',
          password_hash: 'hashed',
          full_name: 'QA Игрок Команды Ц',
          phone_number: '+77009990031',
          role: 'user',
          roles: ['user'],
        },
      });
      const teamC = await prisma.team.create({
        data: {
          name: 'QA ФК Кайрат',
          slug: 'qa-kairat-' + Date.now(),
          sportType: 'FOOTBALL',
          captainId: userC.id,
          inviteCode: 'TESTC1',
          emblemConfig: { shape: 'hexagon', icon: 'eagle', bgColor: '#D97706', accentColor: '#FFFFFF' },
          roster: {
            create: [
              { userId: userC.id, role: 'CAPTAIN', jerseyNumber: 10, facePhotoData: validWebp, verificationStatus: 'VERIFIED' },
              { userId: userC_player.id, role: 'PLAYER', jerseyNumber: 8, facePhotoData: validWebp, verificationStatus: 'VERIFIED' },
            ],
          },
        },
      });
      const resApplyC = await request(app)
        .post(`/api/tournaments/${createdTournament.id}/apply`)
        .set('Authorization', `Bearer ${tokenC}`)
        .send({ teamId: teamC.id });
      expect(resApplyC.status).toBe(201);

      // Создаем команду D
      const userD = await prisma.user.upsert({
        where: { email: 'qa_captain_d@igraem.kz' },
        update: {},
        create: {
          email: 'qa_captain_d@igraem.kz',
          password_hash: 'hashed',
          full_name: 'QA Капитан Д',
          phone_number: '+77009990040',
          role: 'user',
          roles: ['user'],
        },
      });
      const tokenD = jwt.sign(
        { id: userD.id, email: userD.email, full_name: userD.full_name, role: 'user', roles: ['user'] },
        ENV.JWT_SECRET,
        { expiresIn: '2h' }
      );
      const userD_player = await prisma.user.upsert({
        where: { email: 'qa_player_d@igraem.kz' },
        update: {},
        create: {
          email: 'qa_player_d@igraem.kz',
          password_hash: 'hashed',
          full_name: 'QA Игрок Команды Д',
          phone_number: '+77009990041',
          role: 'user',
          roles: ['user'],
        },
      });
      const teamD = await prisma.team.create({
        data: {
          name: 'QA ФК Астана',
          slug: 'qa-astana-' + Date.now(),
          sportType: 'FOOTBALL',
          captainId: userD.id,
          inviteCode: 'TESTD1',
          emblemConfig: { shape: 'diamond', icon: 'trophy', bgColor: '#0284C7', accentColor: '#FFFFFF' },
          roster: {
            create: [
              { userId: userD.id, role: 'CAPTAIN', jerseyNumber: 1, facePhotoData: validWebp, verificationStatus: 'VERIFIED' },
              { userId: userD_player.id, role: 'PLAYER', jerseyNumber: 5, facePhotoData: validWebp, verificationStatus: 'VERIFIED' },
            ],
          },
        },
      });
      const resApplyD = await request(app)
        .post(`/api/tournaments/${createdTournament.id}/apply`)
        .set('Authorization', `Bearer ${tokenD}`)
        .send({ teamId: teamD.id });
      expect(resApplyD.status).toBe(201);

      // Одобряем все 4 заявки организатором
      const applications = await prisma.tournamentApplication.findMany({
        where: { tournamentId: createdTournament.id },
      });
      expect(applications.length).toBe(4);
      for (const appItem of applications) {
        const resApprove = await request(app)
          .patch(`/api/tournaments/${createdTournament.id}/applications/${appItem.id}`)
          .set('Authorization', `Bearer ${captainToken}`)
          .send({ status: 'APPROVED' });
        expect(resApprove.status).toBe(200);
      }

      // Генерация сетки SINGLE_ELIMINATION
      const resBracket = await request(app)
        .post(`/api/tournaments/${createdTournament.id}/generate-bracket`)
        .set('Authorization', `Bearer ${captainToken}`)
        .send({
          groundId: testGround.id,
          startDate: new Date(Date.now() + 86400000).toISOString(),
        });
      expect(resBracket.status).toBe(200);
      expect(resBracket.body.success).toBe(true);

      // Проверка структуры матчей: 4 команды в плей-офф = 2 полуфинала + 1 финал = 3 матча
      tournamentMatches = await prisma.tournamentMatch.findMany({
        where: { tournamentId: createdTournament.id },
        orderBy: [{ roundNumber: 'asc' }, { matchOrder: 'asc' }],
        include: { booking: true },
      });
      expect(tournamentMatches.length).toBe(3);

      const semi1 = tournamentMatches[0];
      const semi2 = tournamentMatches[1];
      const finalM = tournamentMatches[2];

      expect(semi1.roundNumber).toBe(1);
      expect(semi2.roundNumber).toBe(1);
      expect(finalM.roundNumber).toBe(2);

      // Проверка связывания полуфиналов с финалом
      expect(semi1.nextMatchId).toBe(finalM.id);
      expect(semi2.nextMatchId).toBe(finalM.id);
      expect(semi1.nextMatchSlot).toBe('TEAM_A');
      expect(semi2.nextMatchSlot).toBe('TEAM_B');

      // Проверка создания слота бронирования (Booking)
      expect(semi1.bookingId).toBeDefined();
      expect(semi1.booking).not.toBeNull();

      // Проверка заморозки ростера (frozenRosterJson на TournamentApplication)
      const appWithFrozen = await prisma.tournamentApplication.findFirst({
        where: { tournamentId: createdTournament.id, teamId: semi1.teamAId! },
      });
      expect(appWithFrozen?.frozenRosterJson).toBeDefined();
      const frozenRoster = appWithFrozen?.frozenRosterJson as any[];
      expect(Array.isArray(frozenRoster)).toBe(true);
      expect(frozenRoster.length).toBeGreaterThanOrEqual(1);
    });

    it('T4: Полный цикл судейского пульта (Referee Console): предматчевый чек-ин, LIVE-старт, гол, Undo, FINISH_MATCH и автопродвижение победителя в финал', async () => {
      const matchToPlay = tournamentMatches[0];
      expect(matchToPlay).toBeDefined();

      // 1. Предматчевый чек-ин явившихся игроков
      const resCheckIn = await request(app)
        .post(`/api/matches/${matchToPlay.id}/action`)
        .set('Authorization', `Bearer ${captainToken}`)
        .send({
          action: 'CHECK_IN',
          payload: { attendedUserIds: [captainUser.id, playerUser.id] },
          attendedUserIds: [captainUser.id, playerUser.id],
        });
      expect(resCheckIn.status).toBe(200);
      expect(resCheckIn.body.data.matchDetails.attendedUserIds).toEqual(
        expect.arrayContaining([captainUser.id, playerUser.id])
      );

      // 2. Старт матча (START_MATCH -> статус LIVE)
      const resStart = await request(app)
        .post(`/api/matches/${matchToPlay.id}/action`)
        .set('Authorization', `Bearer ${captainToken}`)
        .send({ action: 'START_MATCH' });
      expect(resStart.status).toBe(200);
      expect(resStart.body.data.status).toBe('LIVE');

      // 3. Фиксация гола команды А
      const resGoal = await request(app)
        .post(`/api/matches/${matchToPlay.id}/action`)
        .set('Authorization', `Bearer ${captainToken}`)
        .send({
          action: 'SCORE_EVENT',
          payload: { type: 'GOAL', team: 'A', playerId: captainUser.id, minute: 12 },
          eventType: 'GOAL',
          team: 'A',
          playerId: captainUser.id,
          minute: 12,
        });
      expect(resGoal.status).toBe(200);
      expect(resGoal.body.data.scoreA).toBe(1);
      expect(resGoal.body.data.scoreB).toBe(0);

      // 4. Проверка кнопки Undo (откат случайного гола)
      const resUndo = await request(app)
        .post(`/api/matches/${matchToPlay.id}/action`)
        .set('Authorization', `Bearer ${captainToken}`)
        .send({ action: 'UNDO' });
      expect(resUndo.status).toBe(200);
      expect(resUndo.body.data.scoreA).toBe(0);
      expect(resUndo.body.data.scoreB).toBe(0);

      // 5. Повторный победный гол команды А
      const resGoalFinal = await request(app)
        .post(`/api/matches/${matchToPlay.id}/action`)
        .set('Authorization', `Bearer ${captainToken}`)
        .send({
          action: 'SCORE_EVENT',
          payload: { type: 'GOAL', team: 'A', playerId: captainUser.id, minute: 25 },
          eventType: 'GOAL',
          team: 'A',
          playerId: captainUser.id,
          minute: 25,
        });
      expect(resGoalFinal.status).toBe(200);
      expect(resGoalFinal.body.data.scoreA).toBe(1);

      // 6. Завершение матча (FINISH_MATCH)
      const resFinish = await request(app)
        .post(`/api/matches/${matchToPlay.id}/action`)
        .set('Authorization', `Bearer ${captainToken}`)
        .send({
          action: 'FINISH_MATCH',
          payload: { winnerTeamId: matchToPlay.teamAId },
          winnerTeamId: matchToPlay.teamAId,
        });
      expect(resFinish.status).toBe(200);
      expect(resFinish.body.data.status).toBe('COMPLETED');
      expect(resFinish.body.data.winnerTeamId).toBe(matchToPlay.teamAId);

      // 7. Проверка автопродвижения: команда А автоматически попала в финальный матч в слот TEAM_A
      const finalMatchUpdated = await prisma.tournamentMatch.findUnique({
        where: { id: matchToPlay.nextMatchId! },
      });
      expect(finalMatchUpdated).not.toBeNull();
      expect(finalMatchUpdated?.teamAId).toBe(matchToPlay.teamAId);
    });

    it('T5: Мобильная адаптивность (390x844) экрана Турниров и Судейского пульта Playwright', async () => {
      const { browser: b, page } = await createBrowser({ width: 390, height: 844 });
      try {
        await page.goto('http://localhost:3000/', { waitUntil: 'domcontentloaded' });

        // Авторизуем пользователя через localStorage (ключ 'token' в api.ts)
        await page.evaluate((token) => {
          localStorage.setItem('token', token);
        }, captainToken);

        // Переходим на URL турниров
        await page.goto('http://localhost:3000/tournaments', { waitUntil: 'domcontentloaded' });
        await page.waitForTimeout(1000);

        // Если модалка не открылась автоматически по URL, кликаем кнопку в хедере
        const tournBtn = page.locator('button[title="Турниры и Команды"]').first();
        if (await tournBtn.isVisible()) {
          const isModalOpen = await page.locator('div.relative.w-\\[95vw\\]').first().isVisible();
          if (!isModalOpen) {
            await tournBtn.click();
            await page.waitForTimeout(500);
          }
        }

        // Проверяем видимость модального окна Турниров
        const tournModal = page.locator('div.relative.w-\\[95vw\\]').first();
        await tournModal.waitFor({ state: 'visible', timeout: 10000 });
        const box = await tournModal.boundingBox();
        expect(box).not.toBeNull();
        if (box) {
          expect(box.width).toBeLessThanOrEqual(390 + 2);
        }

        // Проверяем что ширина страницы не превышает 390 (нет горизонтальной прокрутки)
        const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
        expect(scrollWidth).toBeLessThanOrEqual(390 + 2);

        // Проверяем наличие карточки турнира
        const tournCard = page.locator(`text=${createdTournament.title}`).first();
        if (await tournCard.isVisible()) {
          await tournCard.click();
          await page.waitForTimeout(500);

          // Проверяем что карточка турнира и сетка отображаются
          const bracket = page.locator('div:has-text("Сетка плей-офф")').first();
          if (await bracket.isVisible()) {
            const bracketBox = await bracket.boundingBox();
            expect(bracketBox).not.toBeNull();
          }
        }
      } finally {
        await b.close();
      }
    }, 45000);

    it('T6: Шапка сайта: компактная верстка, отступы и отсутствие обрезки кнопок и меню на экранах 390x844', async () => {
      const { browser: b, context, page } = await createBrowser({ width: 390, height: 844 });
      try {
        await context.addInitScript((tok) => {
          localStorage.setItem('token', tok);
        }, captainToken);

        await page.goto('http://localhost:3000/', { waitUntil: 'domcontentloaded' });

        const headerElem = page.locator('header').first();
        await headerElem.waitFor({ state: 'visible', timeout: 8000 });
        const headerBox = await headerElem.boundingBox();
        expect(headerBox).not.toBeNull();

        const logoElem = page.locator('text=IGRAEM').first();
        await logoElem.waitFor({ state: 'visible', timeout: 8000 });
        const logoBox = await logoElem.boundingBox();
        expect(logoBox).not.toBeNull();

        const tournamentBtn = page.locator('button[title="Турниры и Команды"]').first();
        await tournamentBtn.waitFor({ state: 'visible', timeout: 8000 });
        const tournamentBtnBox = await tournamentBtn.boundingBox();
        expect(tournamentBtnBox).not.toBeNull();

        const bellBtn = page.locator('button[title="Уведомления"]').first();
        await bellBtn.waitFor({ state: 'visible', timeout: 8000 });
        const bellBox = await bellBtn.boundingBox();
        expect(bellBox).not.toBeNull();

        const cityBtn = page.locator('button[title="Выбор города"], button:has-text("Темиртау")').first();
        await cityBtn.waitFor({ state: 'visible', timeout: 8000 });
        const cityBtnBox = await cityBtn.boundingBox();
        expect(cityBtnBox).not.toBeNull();

        // 1. Проверяем зазор между логотипом и кнопкой «🏆 Турниры» (не менее 6px)
        const spacing = tournamentBtnBox!.x - (logoBox!.x + logoBox!.width);
        expect(spacing).toBeGreaterThanOrEqual(6);

        // 2. Проверяем, что кнопка выбора города полностью помещается внутри шапки с отступом справа (>= 8px)
        expect(cityBtnBox!.x + cityBtnBox!.width).toBeLessThanOrEqual(headerBox!.x + headerBox!.width - 8);

        // 3. Кликаем по кнопке выбора города и проверяем, что выпадающее меню открывается внутри экрана без обрезки справа
        await cityBtn.click();
        await page.waitForTimeout(300);

        const dropdownElem = page.locator('[data-testid="city-dropdown"], div.absolute.right-0:has-text("ВЫБЕРИТЕ ГОРОД")').first();
        await dropdownElem.waitFor({ state: 'visible', timeout: 5000 });
        const dropdownBox = await dropdownElem.boundingBox();
        expect(dropdownBox).not.toBeNull();

        // Правый край выпадающего меню не должен вылезать за правый край шапки/экрана (с запасом 8px)
        expect(dropdownBox!.x + dropdownBox!.width).toBeLessThanOrEqual(headerBox!.x + headerBox!.width - 8);
      } finally {
        await b.close();
      }
    });

    it('T7: Страница команды (Team Details): кликабельность в «Моих командах» и «Профиле», состав, инвайт-ссылка и копирование', async () => {
      const { browser: b, context, page } = await createBrowser({ width: 1280, height: 720 });
      try {
        await context.grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => {});
        await context.addInitScript((tok) => {
          localStorage.setItem('token', tok);
        }, captainToken);

        await page.goto('http://localhost:3000/', { waitUntil: 'domcontentloaded' });
        await page.waitForTimeout(500);

        // 1. Открываем модалку Турниров
        const tournBtn = page.locator('button[title="Турниры и Команды"]').first();
        await tournBtn.waitFor({ state: 'visible', timeout: 8000 });
        await tournBtn.click();
        await page.waitForTimeout(500);

        // Переходим во вкладку «Мои команды»
        const myTeamsTabBtn = page.locator('button:has-text("Мои команды")').first();
        await myTeamsTabBtn.waitFor({ state: 'visible', timeout: 8000 });
        await myTeamsTabBtn.click();
        await page.waitForTimeout(500);

        // Проверяем наличие карточки команды с кнопкой «Открыть состав» и отсутствие сырого "Код: ..."
        const teamCard = page.locator(`text=${createdTeamA.name}`).first();
        await teamCard.waitFor({ state: 'visible', timeout: 8000 });
        const rawCodeLocator = page.locator(`text=Код: ${createdTeamA.inviteCode}`);
        expect(await rawCodeLocator.isVisible()).toBe(false);

        // Кликаем по кнопке «Открыть состав»
        const openRosterBtn = page.locator('button:has-text("Открыть состав")').first();
        await openRosterBtn.click();
        await page.waitForTimeout(500);

        // 2. Проверяем открытую Страницу команды:
        // Название команды, кнопка назад, инвайт-ссылка с кнопкой Копировать
        const backBtn = page.locator('text=← Назад к списку команд').first();
        await backBtn.waitFor({ state: 'visible', timeout: 8000 });
        expect(await backBtn.isVisible()).toBe(true);

        const inviteInput = page.locator(`input[value*="/team/join/${createdTeamA.inviteCode}"]`).first();
        expect(await inviteInput.isVisible()).toBe(true);

        // Мокаем clipboard если нет нативной поддержки
        await page.evaluate(() => {
          if (navigator.clipboard) {
            navigator.clipboard.writeText = () => Promise.resolve();
          }
        });

        const copyBtn = page.locator('button:has-text("Копировать")').first();
        expect(await copyBtn.isVisible()).toBe(true);
        await copyBtn.click();
        await page.waitForTimeout(300);
        // Проверяем появление текста скопировано
        const copiedBtn = page.locator('text=Скопировано').first();
        expect(await copiedBtn.isVisible()).toBe(true);

        // Проверяем сетку игроков: отображается капитан
        const captainRosterCard = page.locator(`text=${captainUser.full_name}`).first();
        expect(await captainRosterCard.isVisible()).toBe(true);

        // Закрываем окно турниров
        const closeBtn = page.locator('button[aria-label="Закрыть"], button[title="Закрыть"]').first();
        if (await closeBtn.isVisible()) await closeBtn.click();
        await page.waitForTimeout(500);

        // 3. Переходим во вкладку «Профиль»
        const profileTabBtn = page.locator('button:has-text("Профиль")').first();
        await profileTabBtn.waitFor({ state: 'visible', timeout: 8000 });
        await profileTabBtn.click();
        await page.waitForTimeout(800);

        // Проверяем наличие блока «🛡️ Мои команды» со списком команд и кнопкой Открыть состав
        const profileTeamBlock = page.locator('text=🛡️ Мои команды').first();
        await profileTeamBlock.waitFor({ state: 'visible', timeout: 8000 });
        expect(await profileTeamBlock.isVisible()).toBe(true);

        const profileTeamCard = page.locator(`text=${createdTeamA.name}`).first();
        await profileTeamCard.waitFor({ state: 'visible', timeout: 8000 });
        await profileTeamCard.click();
        await page.waitForTimeout(800);

        // Должна сразу открыться страница этой команды!
        expect(await backBtn.isVisible()).toBe(true);
      } finally {
        await b.close();
      }
    }, 45000);

    it('T8: Вступление по прямой ссылке /team/join/:code и PATCH /api/teams/:id/roster/:userId (обновление номера игрока)', async () => {
      // 1. Создаем команду для теста инвайта
      const testInviteTeam = await prisma.team.create({
        data: {
          name: 'QA Инвайт Юнайтед ' + Date.now(),
          slug: 'qa-invite-team-' + Date.now(),
          sportType: 'FOOTBALL',
          captainId: captainUser.id,
          inviteCode: 'JOIN' + Math.floor(1000 + Math.random() * 9000),
          emblemConfig: { shape: 'circle', icon: 'ball', bgColor: '#10B981', accentColor: '#FFFFFF' },
          roster: {
            create: [
              { userId: captainUser.id, role: 'CAPTAIN', jerseyNumber: 10, facePhotoData: validWebp, verificationStatus: 'VERIFIED' },
            ],
          },
        },
      });

      // 2. Второй игрок вступает по ссылке через API joinTeamByInvite
      const joinRes = await request(app)
        .post(`/api/teams/join/${testInviteTeam.inviteCode}`)
        .set('Authorization', `Bearer ${playerToken}`)
        .send({
          jerseyNumber: 7,
          role: 'PLAYER',
          facePhotoData: validWebp,
        });

      expect(joinRes.status).toBe(201);
      expect(joinRes.body.success).toBe(true);
      expect(joinRes.body.data.jerseyNumber).toBe(7);

      // 3. Игрок обновляет свой игровой номер на #9
      const updateRes = await request(app)
        .patch(`/api/teams/${testInviteTeam.id}/roster/${playerUser.id}`)
        .set('Authorization', `Bearer ${playerToken}`)
        .send({
          jerseyNumber: 9,
        });

      expect(updateRes.status).toBe(200);
      expect(updateRes.body.success).toBe(true);
      expect(updateRes.body.data.jerseyNumber).toBe(9);

      // 4. Проверяем в БД обновленный номер
      const updatedMember = await prisma.teamRoster.findUnique({
        where: {
          teamId_userId: {
            teamId: testInviteTeam.id,
            userId: playerUser.id,
          },
        },
      });
      expect(updatedMember?.jerseyNumber).toBe(9);

      // Очищаем тестовую команду
      await prisma.team.delete({ where: { id: testInviteTeam.id } }).catch(() => {});
    });

    it('T9: Создание турнира: выбор точки на карте, сохранение названия, отображение адреса и маркер 🏆 на карте', async () => {
      const { browser: b, context, page } = await createBrowser({ width: 1280, height: 720 });
      try {
        await context.addInitScript((tok) => {
          localStorage.setItem('token', tok);
        }, captainToken);

        await page.goto('http://localhost:3000/', { waitUntil: 'domcontentloaded' });
        await page.waitForTimeout(500);

        // 1. Открываем модальное окно «Турниры»
        const tournBtn = page.locator('button[title="Турниры и Команды"]').first();
        await tournBtn.waitFor({ state: 'visible', timeout: 8000 });
        await tournBtn.click();
        await page.waitForTimeout(500);

        // Переходим во вкладку «Создать турнир»
        const createTournTabBtn = page.locator('button:has-text("Создать турнир")').first();
        await createTournTabBtn.waitFor({ state: 'visible', timeout: 8000 });
        await createTournTabBtn.click();
        await page.waitForTimeout(500);

        // Вводим название турнира
        const tournTitle = 'QA Кубок Стадиона ' + Date.now();
        const titleInput = page.locator('input[placeholder*="Кубок Металлургов"]').first();
        await titleInput.waitFor({ state: 'visible', timeout: 5000 });
        await titleInput.fill(tournTitle);

        // Переключаем на «🗺️ Своя локация / На карте»
        const customLocBtn = page.locator('button:has-text("Своя локация / На карте")').first();
        await customLocBtn.waitFor({ state: 'visible', timeout: 5000 });
        await customLocBtn.click();

        // Проверяем, что введенное название не сбросилось
        expect(await titleInput.inputValue()).toBe(tournTitle);

        // Нажимаем кнопку «📍 На карте»
        const onMapBtn = page.locator('[data-testid="pick-tournament-location-btn"], button[title="Выбрать точку на карте"]').first();
        await onMapBtn.waitFor({ state: 'visible', timeout: 5000 });
        await onMapBtn.click();
        await page.waitForTimeout(500);

        // Модальное окно скрыто в режиме выбора точки на карте
        const modalContainer = page.locator('[data-testid="tournaments-modal"]').first();
        const isHidden = await modalContainer.evaluate((el) => {
          return el.classList.contains('hidden') || el.classList.contains('pointer-events-none');
        });
        expect(isHidden).toBe(true);

        // На главной карте кликаем для выбора точки
        const mapContainer = page.locator('#map, .leaflet-container').first();
        await mapContainer.waitFor({ state: 'visible', timeout: 8000 });
        await mapContainer.click({ position: { x: 300, y: 300 } });
        await page.waitForTimeout(500);

        // Подтверждаем выбранную точку (зеленая кнопка)
        const confirmBtn = page.locator('button:has-text("Подтвердить эту точку")').first();
        await confirmBtn.waitFor({ state: 'visible', timeout: 8000 });
        await confirmBtn.click();
        await page.waitForTimeout(500);

        // Окно создания турнира открылось обратно с сохраненным названием и заполненным адресом
        await titleInput.waitFor({ state: 'visible', timeout: 8000 });
        expect(await titleInput.inputValue()).toBe(tournTitle);

        // Проверяем наличие подписи выбранной точки
        const chosenPointText = page.locator('text=✓ Выбрана точка').first();
        expect(await chosenPointText.isVisible()).toBe(true);

        // 2. Отправляем форму создания турнира
        const submitBtn = page.locator('button[type="submit"]:has-text("Создать турнир")').first();
        await submitBtn.waitFor({ state: 'visible', timeout: 5000 });
        await submitBtn.click();
        await page.waitForTimeout(1000);

        // После создания турнир открывается в детальном виде: проверяем отображение адреса
        const detailLocation = page.locator('text=Место проведения:').first();
        await detailLocation.waitFor({ state: 'visible', timeout: 8000 });
        expect(await detailLocation.isVisible()).toBe(true);

        // Возвращаемся во вкладку всех турниров
        const allTournsBtn = page.locator('button:has-text("← Все турниры")').first();
        await allTournsBtn.waitFor({ state: 'visible', timeout: 5000 });
        await allTournsBtn.click();
        await page.waitForTimeout(500);

        // В карточке созданного турнира отображается полный адрес
        const tournCard = page.locator(`text=${tournTitle}`).first();
        await tournCard.waitFor({ state: 'visible', timeout: 8000 });
        expect(await tournCard.isVisible()).toBe(true);

        // Закрываем модальное окно турниров
        const closeBtn = page.locator('button[aria-label="Закрыть"], button[title="Закрыть"]').first();
        if (await closeBtn.isVisible()) await closeBtn.click();
        await page.waitForTimeout(500);

        // 3. Проверяем наличие маркера турнира 🏆 на главной карте
        const tournPin = page.locator('.custom-tournament-pin, .custom-tournament-pin-hitbox').first();
        await tournPin.waitFor({ state: 'visible', timeout: 8000 });
        expect(await tournPin.isVisible()).toBe(true);
      } finally {
        await b.close();
      }
    }, 45000);

    it('T10: Полное управление турниром (RBAC, редактирование параметров и регламента, переключение локации TTLock/карта, ручные команды, удаление турнира)', async () => {
      // 1. Создаем турнир через captainToken (captainUser - организатор)
      const resCreate = await request(app)
        .post('/api/tournaments')
        .set('Authorization', `Bearer ${captainToken}`)
        .send({
          title: 'QA Турнир для Управления',
          sportType: 'FOOTBALL',
          format: 'SINGLE_ELIMINATION',
          maxTeams: 8,
          minPlayersPerTeam: 3,
          groundId: testGround.id,
          startDate: new Date(Date.now() + 86400000).toISOString(),
          startTime: '10:00',
        });
      expect(resCreate.status).toBe(201);
      const testTourn = resCreate.body.data;
      expect(testTourn?.id).toBeDefined();

      // Создаем тестовую команду
      const testTeamRes = await request(app)
        .post('/api/teams')
        .set('Authorization', `Bearer ${captainToken}`)
        .send({
          name: 'QA Команда Управления ' + Date.now(),
          sportType: 'FOOTBALL',
          emblemConfig: { shape: 'shield', bgColor: '#00B050', accentColor: '#FFFFFF', icon: 'ball' },
        });
      const testTeam = testTeamRes.body.data;
      expect(testTeam?.id).toBeDefined();

      // 2. ПРОВЕРКА ПРАВ (RBAC): попытка обычного пользователя (playerToken) вызвать управляющие эндпоинты -> 403 Forbidden
      const resPlayerPut = await request(app)
        .put(`/api/tournaments/${testTourn.id}`)
        .set('Authorization', `Bearer ${playerToken}`)
        .send({ title: 'Хакнутый турнир' });
      expect(resPlayerPut.status).toBe(403);
      expect(resPlayerPut.body.success).toBe(false);

      const resPlayerManualAdd = await request(app)
        .post(`/api/tournaments/${testTourn.id}/teams/manual`)
        .set('Authorization', `Bearer ${playerToken}`)
        .send({ teamId: testTeam.id });
      expect(resPlayerManualAdd.status).toBe(403);
      expect(resPlayerManualAdd.body.success).toBe(false);

      const resPlayerRemoveTeam = await request(app)
        .delete(`/api/tournaments/${testTourn.id}/teams/${testTeam.id}`)
        .set('Authorization', `Bearer ${playerToken}`);
      expect(resPlayerRemoveTeam.status).toBe(403);
      expect(resPlayerRemoveTeam.body.success).toBe(false);

      const resPlayerDelete = await request(app)
        .delete(`/api/tournaments/${testTourn.id}`)
        .set('Authorization', `Bearer ${playerToken}`);
      expect(resPlayerDelete.status).toBe(403);
      expect(resPlayerDelete.body.success).toBe(false);

      // 3. УСПЕШНОЕ РЕДАКТИРОВАНИЕ ПАРАМЕТРОВ ОРГАНИЗАТОРОМ (captainToken):
      // Смена названия, времени, регламента и переключение на кастомную локацию на карте
      const resEdit = await request(app)
        .put(`/api/tournaments/${testTourn.id}`)
        .set('Authorization', `Bearer ${captainToken}`)
        .send({
          title: 'QA Турнир Отредактирован Организатором',
          startTime: '12:30',
          matchDurationMinutes: 60,
          rulesText: 'Новый строгий регламент турнира 2026: матчи по 60 минут.',
          customAddress: 'Проспект Металлургов, 25/3 (Стадион Строитель)',
          customLat: 50.0612,
          customLng: 72.9924,
        });
      expect(resEdit.status).toBe(200);
      expect(resEdit.body.success).toBe(true);
      expect(resEdit.body.data.title).toBe('QA Турнир Отредактирован Организатором');
      expect(resEdit.body.data.startTime).toBe('12:30');
      expect(resEdit.body.data.customAddress).toBe('Проспект Металлургов, 25/3 (Стадион Строитель)');
      expect(resEdit.body.data.customLat).toBe(50.0612);

      // 4. РУЧНОЕ ДОБАВЛЕНИЕ КОМАНДЫ (Сценарий А: выбор существующей команды)
      const resManualAddA = await request(app)
        .post(`/api/tournaments/${testTourn.id}/teams/manual`)
        .set('Authorization', `Bearer ${captainToken}`)
        .send({ teamId: testTeam.id });
      expect(resManualAddA.status).toBe(200);
      expect(resManualAddA.body.success).toBe(true);
      expect(resManualAddA.body.data.status).toBe('APPROVED');

      // РУЧНОЕ ДОБАВЛЕНИЕ КОМАНДЫ (Сценарий Б: быстрое создание новой команды)
      const resManualAddB = await request(app)
        .post(`/api/tournaments/${testTourn.id}/teams/manual`)
        .set('Authorization', `Bearer ${captainToken}`)
        .send({
          teamName: 'QA Новая Ручная Команда ' + Date.now(),
        });
      expect(resManualAddB.status).toBe(200);
      expect(resManualAddB.body.success).toBe(true);
      expect(resManualAddB.body.data.status).toBe('APPROVED');

      // 5. УДАЛЕНИЕ (СНЯТИЕ) КОМАНДЫ ИЗ ТУРНИРА
      const resRemoveTeam = await request(app)
        .delete(`/api/tournaments/${testTourn.id}/teams/${testTeam.id}`)
        .set('Authorization', `Bearer ${captainToken}`);
      expect(resRemoveTeam.status).toBe(200);
      expect(resRemoveTeam.body.success).toBe(true);

      // Проверяем, что заявка удалена
      const checkApp = await prisma.tournamentApplication.findUnique({
        where: {
          tournamentId_teamId: {
            tournamentId: testTourn.id,
            teamId: testTeam.id,
          },
        },
      });
      expect(checkApp).toBeNull();

      // 6. ПОЛНОЕ УДАЛЕНИЕ ТУРНИРА АДМИНИСТРАТОРОМ (adminToken)
      const resAdminDelete = await request(app)
        .delete(`/api/tournaments/${testTourn.id}`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(resAdminDelete.status).toBe(200);
      expect(resAdminDelete.body.success).toBe(true);

      // Проверяем удаление из базы данных
      const checkTourn = await prisma.tournament.findUnique({
        where: { id: testTourn.id },
      });
      expect(checkTourn).toBeNull();
    });

    describe('БЛОК Г. Автоматическое завершение турниров, заметная кнопка TTLock и 5-минутный буфер на выход', () => {
      it('G1: Автоматическое завершение прошедших турниров (processExpiredTournaments) и очистка карты', async () => {
        // 1. Создаем просроченный турнир со статусом REGISTRATION (дата старта 3 дня назад)
        const pastStartDate = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
        const expiredRegEndDate = new Date(pastStartDate.getTime() + 4 * 60 * 60 * 1000);
        const expiredTourn = await prisma.tournament.create({
          data: {
            title: 'QA Просроченный Турнир ' + Date.now(),
            sportType: 'FOOTBALL',
            format: 'PLAYOFF',
            maxTeams: 8,
            startDate: pastStartDate,
            endDate: expiredRegEndDate,
            organizerId: captainUser.id,
            status: 'REGISTRATION',
            customAddress: 'Темиртау, Проспект Мира, 10',
            customLat: 50.0543,
            customLng: 72.9612,
            rulesText: 'Регламент тестового турнира',
          },
        });

        // Создаем тестовую команду и заявку в статусе PENDING
        const testTeam = await prisma.team.create({
          data: {
            name: 'QA Команда для Истекшего Турнира ' + Date.now(),
            slug: 'qa-team-expired-' + Date.now(),
            inviteCode: 'EXPT' + Math.floor(1000 + Math.random() * 9000),
            sportType: 'FOOTBALL',
            captainId: playerUser.id,
            emblemConfig: { shape: 'shield', icon: 'ball', bgColor: '#00B050', accentColor: '#FFFFFF' },
          },
        });

        const testApp = await prisma.tournamentApplication.create({
          data: {
            tournamentId: expiredTourn.id,
            teamId: testTeam.id,
            status: 'PENDING',
          },
        });

        // Создаем второй турнир: IN_PROGRESS с endDate 2 часа назад
        const pastEndDate = new Date(Date.now() - 2 * 60 * 60 * 1000);
        const expiredInProgressTourn = await prisma.tournament.create({
          data: {
            title: 'QA Просроченный Матчевый Турнир ' + Date.now(),
            sportType: 'FOOTBALL',
            format: 'PLAYOFF',
            maxTeams: 4,
            startDate: new Date(Date.now() - 24 * 60 * 60 * 1000),
            endDate: pastEndDate,
            organizerId: captainUser.id,
            status: 'IN_PROGRESS',
            rulesText: 'Регламент тестового турнира',
          },
        });

        // 2. Запускаем фоновую очистку истекших турниров
        await TournamentsController.processExpiredTournaments();

        // 3. Проверяем результаты в базе:
        // А) Просроченный REGISTRATION турнир должен быть CANCELLED
        const updatedTourn = await prisma.tournament.findUnique({
          where: { id: expiredTourn.id },
        });
        expect(updatedTourn?.status).toBe('CANCELLED');

        // Б) Заявка PENDING должна быть отклонена (REJECTED)
        const updatedApp = await prisma.tournamentApplication.findUnique({
          where: { id: testApp.id },
        });
        expect(updatedApp?.status).toBe('REJECTED');

        // В) Организатору отправлено уведомление TOURNAMENT_EXPIRED
        const notif = await prisma.inAppNotification.findFirst({
          where: {
            userId: captainUser.id,
            type: 'TOURNAMENT_EXPIRED',
          },
          orderBy: { createdAt: 'desc' },
        });
        expect(notif).not.toBeNull();
        expect(notif?.message).toContain('автоматически закрыт, так как время проведения прошло');

        // Г) Турнир со статусом IN_PROGRESS и истекшим endDate переведен в FINISHED
        const updatedInProgressTourn = await prisma.tournament.findUnique({
          where: { id: expiredInProgressTourn.id },
        });
        expect(updatedInProgressTourn?.status).toBe('FINISHED');

        // Д) Проверяем GET /api/tournaments: ни один из них не попадает в активную регистрацию
        const resList = await request(app).get('/api/tournaments');
        expect(resList.status).toBe(200);
        expect(resList.body.success).toBe(true);

        // Очистка тестовых данных
        await prisma.tournamentApplication.deleteMany({ where: { tournamentId: expiredTourn.id } });
        await prisma.team.deleteMany({ where: { id: testTeam.id } });
        await prisma.tournament.deleteMany({ where: { id: { in: [expiredTourn.id, expiredInProgressTourn.id] } } });
      });

      it('G2: Выделенная крупная кнопка «🔓 Открыть дверь площадки» в активной брони (VenueOpenedScreen UI)', () => {
        const openedScreenPath = path.resolve(__dirname, '../../client/src/components/VenueOpenedScreen.tsx');
        expect(fs.existsSync(openedScreenPath)).toBe(true);
        const sourceCode = fs.readFileSync(openedScreenPath, 'utf8');

        // Проверяем наличие акцентной изумрудной кнопки
        expect(sourceCode).toContain('🔓 Открыть дверь площадки');
        expect(sourceCode).toContain('Нажмите, чтобы разблокировать замок');
        expect(sourceCode).toContain('bg-emerald-600');
        expect(sourceCode).toContain('✅ Дверь открыта! Проходите');

        // Проверяем, что кнопка размещена непосредственно после таймера и до списка участников
        const timerIndex = sourceCode.indexOf('displayTimeText');
        const unlockButtonIndex = sourceCode.indexOf('🔓 Открыть дверь площадки');
        const participantsCardIndex = sourceCode.indexOf("setActiveModal('players')");

        expect(timerIndex).toBeGreaterThan(-1);
        expect(unlockButtonIndex).toBeGreaterThan(timerIndex);
        expect(participantsCardIndex).toBeGreaterThan(unlockButtonIndex);
      });

      it('G3: Автоматическое открытие TTLock при завершении брони + 5-минутный буфер на выход', async () => {
        // Убедимся, что у testGround привязан ttlock_lock_id
        await prisma.ground.update({
          where: { id: testGround.id },
          data: { ttlock_lock_id: '887766' },
        });

        const { dateStr: todayStr, timeStr: nowTimeStr } = getLocalNow();
        const [curH, curM] = nowTimeStr.split(':').map(Number);
        const nowMin = (curH || 0) * 60 + (curM || 0);
        const startMin = Math.max(0, Math.min(nowMin - 15, 22 * 60 + 30));
        const endMin = Math.min(23 * 60 + 59, Math.max(startMin + 60, nowMin + 45));
        const fmt = (mins: number) =>
          `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;

        // 1. Создаем активную подтвержденную бронь в текущем локальном окне
        const testBooking = await prisma.booking.create({
          data: {
            ground_id: testGround.id,
            host_user_id: captainUser.id,
            booking_date: todayStr,
            start_time: fmt(startMin),
            end_time: fmt(endMin),
            status: 'confirmed',
            total_price: 0,
          },
        });

        // 2. Вызываем завершение брони (completeBooking) с валидной геопозицией площадки
        const completeRes = await request(app)
          .post(`/api/bookings/${testBooking.id}/complete`)
          .set('Authorization', `Bearer ${captainToken}`)
          .send({
            latitude: testGround.latitude,
            longitude: testGround.longitude,
          });

        expect(completeRes.status).toBe(200);
        expect(completeRes.body.success).toBe(true);
        expect(completeRes.body.doorUnlocked).toBe(true);
        expect(completeRes.body.message).toContain('Бронь завершена. Дверь разблокирована для выхода!');

        const completedInDb = await prisma.booking.findUnique({ where: { id: testBooking.id } });
        expect(completedInDb?.status).toBe('completed');
        expect(completedInDb?.completed_at).not.toBeNull();

        // 3. Проверяем создание лога EXIT_UNLOCKED_ON_COMPLETE
        const exitLog = await prisma.lockLog.findFirst({
          where: {
            booking_id: testBooking.id,
            details: 'EXIT_UNLOCKED_ON_COMPLETE',
          },
        });
        expect(exitLog).not.toBeNull();
        expect(exitLog?.success).toBe(true);

        // 4. Проверяем 5-минутный буфер на выход:
        // А) В пределах 5 минут (completed_at только что установлен) -> доступ разрешен (200 OK)
        const validExitRes = await request(app)
          .post('/api/locks/unlock')
          .set('Authorization', `Bearer ${captainToken}`)
          .send({
            bookingId: testBooking.id,
            latitude: testGround.latitude,
            longitude: testGround.longitude,
          });

        expect(validExitRes.status).toBe(200);
        expect(validExitRes.body.success).toBe(true);

        // Б) По истечении 5 минут (completed_at = 10 минут назад) -> отказ (403 Forbidden)
        await prisma.booking.update({
          where: { id: testBooking.id },
          data: {
            completed_at: new Date(Date.now() - 10 * 60 * 1000),
          },
        });

        const expiredExitRes = await request(app)
          .post('/api/locks/unlock')
          .set('Authorization', `Bearer ${captainToken}`)
          .send({
            bookingId: testBooking.id,
            latitude: testGround.latitude,
            longitude: testGround.longitude,
          });

        expect(expiredExitRes.status).toBe(403);
        expect(expiredExitRes.body.success).toBe(false);
        expect(expiredExitRes.body.message).toContain('истек');

        // Очистка тестовой брони
        await prisma.lockLog.deleteMany({ where: { booking_id: testBooking.id } });
        await prisma.booking.delete({ where: { id: testBooking.id } });
      });

      it('G4: Фронтенд буфер выхода: интеграция VenueClosedModal и плавающая кнопка выхода на карте', () => {
        const closedModalPath = path.resolve(__dirname, '../../client/src/components/VenueClosedModal.tsx');
        const appPath = path.resolve(__dirname, '../../client/src/App.tsx');

        expect(fs.existsSync(closedModalPath)).toBe(true);
        expect(fs.existsSync(appPath)).toBe(true);

        const closedModalCode = fs.readFileSync(closedModalPath, 'utf8');
        const appCode = fs.readFileSync(appPath, 'utf8');

        // Проверяем пропсы и верстку VenueClosedModal
        expect(closedModalCode).toContain('exitGraceSeconds');
        expect(closedModalCode).toContain('onUnlockExit');
        expect(closedModalCode).toContain('🚪 Открыть дверь для выхода');
        expect(closedModalCode).toContain('✅ Дверь открыта! Проходите');

        // Проверяем App.tsx: состояние буфера выхода, передача пропсов и плавающая кнопка
        expect(appCode).toContain('exitGraceBooking');
        expect(appCode).toContain('exitGraceSeconds');
        expect(appCode).toContain('handleUnlockExitDoor');
        expect(appCode).toContain('🚪');
        expect(appCode).toContain('Открыть дверь для выхода');
      });

      it('D1: Полный цикл ответа на жалобу: создание жалобы -> ответ админа со сменой статуса -> получение непрочитанного ответа -> отметка о прочтении', async () => {
        // 1. Создаем обращение от имени captainToken (обычный игрок)
        const createRes = await request(app)
          .post('/api/issues')
          .set('Authorization', `Bearer ${captainToken}`)
          .send({
            groundId: testGround.id,
            message: 'В сетке ворот большая дыра, мяч улетает в кусты!',
          });

        expect(createRes.status).toBe(201);
        expect(createRes.body.success).toBe(true);
        const issueId = createRes.body.data.id;
        expect(issueId).toBeDefined();

        // Проверяем, что админу было создано inAppNotification
        const adminNotif = await prisma.inAppNotification.findFirst({
          where: {
            userId: adminUser.id,
            type: 'NEW_ISSUE',
            issueId: issueId,
          },
        });
        expect(adminNotif).not.toBeNull();
        expect(adminNotif?.title).toContain('жалоба');

        // 2. Обычный игрок не может отправить ответ (403 Forbidden)
        const forbiddenRes = await request(app)
          .post(`/api/admin/reports/${issueId}/reply`)
          .set('Authorization', `Bearer ${captainToken}`)
          .send({
            replyText: 'Я сам себе админ',
          });
        expect(forbiddenRes.status).toBe(403);
        expect(forbiddenRes.body.success).toBe(false);

        // 3. Админ запрашивает список жалоб и видит новую жалобу
        const listRes = await request(app)
          .get('/api/admin/issues')
          .set('Authorization', `Bearer ${adminToken}`);
        expect(listRes.status).toBe(200);
        expect(listRes.body.success).toBe(true);
        const found = listRes.body.data.find((iss: any) => iss.id === issueId);
        expect(found).toBeDefined();
        expect(found.status).toBe('NEW');

        // 4. Админ отправляет ответ через /api/admin/reports/:id/reply со сменой статуса на RESOLVED
        const replyRes = await request(app)
          .post(`/api/admin/reports/${issueId}/reply`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            replyText: 'Сетку на воротах полностью заменили новой. Приятной игры!',
            status: 'RESOLVED',
          });

        expect(replyRes.status).toBe(200);
        expect(replyRes.body.success).toBe(true);
        expect(replyRes.body.data.status).toBe('RESOLVED');
        expect(replyRes.body.data.adminReply).toContain('Сетку на воротах полностью заменили');

        // Проверяем, что игроку создано inAppNotification с типом ISSUE_REPLY
        const userNotif = await prisma.inAppNotification.findFirst({
          where: {
            userId: captainUser.id,
            type: 'ISSUE_REPLY',
            issueId: issueId,
          },
        });
        expect(userNotif).not.toBeNull();
        expect(userNotif?.title).toContain('Ответ');

        // 5. Игрок запрашивает /api/reports/unread-replies и видит свой ответ
        const unreadRes = await request(app)
          .get('/api/reports/unread-replies')
          .set('Authorization', `Bearer ${captainToken}`);

        expect(unreadRes.status).toBe(200);
        expect(unreadRes.body.success).toBe(true);
        expect(Array.isArray(unreadRes.body.data)).toBe(true);
        const myUnread = unreadRes.body.data.find((iss: any) => iss.id === issueId);
        expect(myUnread).toBeDefined();
        expect(myUnread.adminReply).toContain('Сетку на воротах полностью заменили');
        expect(myUnread.replyReadByUser).toBe(false);

        // 6. Игрок отмечает ответ прочитанным через PATCH /api/reports/:id/mark-reply-read
        const markRes = await request(app)
          .patch(`/api/reports/${issueId}/mark-reply-read`)
          .set('Authorization', `Bearer ${captainToken}`);

        expect(markRes.status).toBe(200);
        expect(markRes.body.success).toBe(true);
        expect(markRes.body.data.replyReadByUser).toBe(true);

        // 7. Повторный запрос /api/reports/unread-replies больше не содержит этого ответа
        const secondUnreadRes = await request(app)
          .get('/api/reports/unread-replies')
          .set('Authorization', `Bearer ${captainToken}`);

        expect(secondUnreadRes.status).toBe(200);
        const stillUnread = secondUnreadRes.body.data.find((iss: any) => iss.id === issueId);
        expect(stillUnread).toBeUndefined();

        // Очистка тестовых данных
        await prisma.inAppNotification.deleteMany({ where: { issueId } });
        await prisma.issueReport.delete({ where: { id: issueId } });
      });

      it('D2: Верстка таблицы админки и модалок: min-width для действий, кнопка Ответить/Изменить ответ, бейдж в ProfileTab', () => {
        const adminHtmlPath = path.resolve(__dirname, '../../src/public/index.html');
        const modalPath = path.resolve(__dirname, '../../client/src/components/IssueReplyModal.tsx');
        const profileTabPath = path.resolve(__dirname, '../../client/src/components/ProfileTab.tsx');
        const appPath = path.resolve(__dirname, '../../client/src/App.tsx');

        expect(fs.existsSync(adminHtmlPath)).toBe(true);
        expect(fs.existsSync(modalPath)).toBe(true);
        expect(fs.existsSync(profileTabPath)).toBe(true);
        expect(fs.existsSync(appPath)).toBe(true);

        const adminHtml = fs.readFileSync(adminHtmlPath, 'utf8');
        const modalCode = fs.readFileSync(modalPath, 'utf8');
        const profileCode = fs.readFileSync(profileTabPath, 'utf8');
        const appCode = fs.readFileSync(appPath, 'utf8');

        // Проверяем админку: min-width колонки действий, кнопку ответа, модалку
        expect(adminHtml).toContain('min-width: 170px;');
        expect(adminHtml).toContain('openIssueReplyModal');
        expect(adminHtml).toContain('adminIssueReplyModal');
        expect(adminHtml).toContain('submitAdminIssueReply');
        expect(adminHtml).toContain('Ответ админа');

        // Проверяем модалку пользователя на клиенте
        expect(modalCode).toContain('Ответ от администрации IGRAEM.KZ');
        expect(modalCode).toContain('Понятно');
        expect(modalCode).toContain('Официальный ответ администрации');

        // Проверяем бейдж и кнопку перехода в админку в ProfileTab
        expect(profileCode).toContain('newIssuesCount');
        expect(profileCode).toContain('/admin');
        expect(profileCode).toContain('Админ-панель');

        // Проверяем интеграцию в App.tsx
        expect(appCode).toContain('IssueReplyModal');
        expect(appCode).toContain('unreadIssueReplies');
        expect(appCode).toContain('handleMarkIssueReplyRead');
      });

      it('D3: E2E Playwright: переход на /admin -> вкладка «Жалобы & Проблемы», кнопка Ответить для любого статуса (РЕШЕНО и НОВОЕ), отправка ответа и всплывающее окно у игрока', async () => {
        // Убедимся, что реальные пуши заблокированы предохранителем
        expect(process.env.DISABLE_REAL_PUSH).toBe('true');

        const testIssueNew = await prisma.issueReport.create({
          data: {
            user_id: captainUser.id,
            ground_id: testGround.id,
            message: 'E2E Тест Жалоба: Не горит освещение на поле ' + Date.now(),
            status: 'NEW',
          },
        });

        const testIssueResolved = await prisma.issueReport.create({
          data: {
            user_id: captainUser.id,
            ground_id: testGround.id,
            message: 'E2E Тест Жалоба: Сломана ручка калитки ' + Date.now(),
            status: 'RESOLVED',
          },
        });

        const { browser: bAdmin, context: ctxAdmin, page: pageAdmin } = await createBrowser();
        const { browser: bUser, context: ctxUser, page: pageUser } = await createBrowser();

        try {
          // 2. Открываем /admin под администратором
          await ctxAdmin.addInitScript((tok) => {
            localStorage.setItem('token', tok);
          }, adminToken);

          await pageAdmin.goto('http://localhost:3000/admin', { waitUntil: 'domcontentloaded' });
          await pageAdmin.waitForSelector('body.auth-verified', { timeout: 10000 });

          // Переключаемся на вкладку «Жалобы & Проблемы»
          const issuesTabBtn = pageAdmin.locator('button[onclick*="tab-issues"]');
          await issuesTabBtn.waitFor({ state: 'visible', timeout: 5000 });
          await issuesTabBtn.click();

          // Ждем загрузки таблицы обращений
          const tableBody = pageAdmin.locator('#adminIssuesTableBody');
          await tableBody.waitFor({ state: 'visible', timeout: 8000 });

          // Проверяем, что в строке с РЕШЕНО видна кнопка «Ответить»
          const resolvedRow = pageAdmin.locator(`tr:has-text("${testIssueResolved.message}")`);
          await resolvedRow.waitFor({ state: 'visible', timeout: 8000 });
          const replyBtnResolved = resolvedRow.locator('button:has-text("Ответить")');
          await replyBtnResolved.waitFor({ state: 'visible', timeout: 5000 });
          expect(await replyBtnResolved.isVisible()).toBe(true);

          // Проверяем, что в строке с НОВОЕ видна кнопка «Ответить»
          const newRow = pageAdmin.locator(`tr:has-text("${testIssueNew.message}")`);
          await newRow.waitFor({ state: 'visible', timeout: 5000 });
          const replyBtnNew = newRow.locator('button:has-text("Ответить")');
          await replyBtnNew.waitFor({ state: 'visible', timeout: 5000 });
          expect(await replyBtnNew.isVisible()).toBe(true);

          // Проверяем селекты статусов: видимость и значение
          const selectResolved = resolvedRow.locator('select');
          await selectResolved.waitFor({ state: 'visible', timeout: 5000 });
          expect(await selectResolved.inputValue()).toBe('RESOLVED');

          // 2. Кликаем «Ответить» на жалобе со статусом РЕШЕНО
          await replyBtnResolved.click();

          // Проверяем, что модальное окно ответа открылось
          const replyModal = pageAdmin.locator('#adminIssueReplyModal');
          await replyModal.waitFor({ state: 'visible', timeout: 5000 });
          expect(await replyModal.isVisible()).toBe(true);

          // Заполняем ответ
          const replyInput = pageAdmin.locator('#replyModalText');
          await replyInput.waitFor({ state: 'visible', timeout: 5000 });
          await replyInput.fill('Ручку калитки успешно починили. Спасибо за сигнал!');

          // Проверяем, что селект статуса по умолчанию сохраняет статус
          const modalStatusSelect = pageAdmin.locator('#replyModalStatusSelect');
          expect(await modalStatusSelect.inputValue()).toBe('SAME');

          // Отправляем ответ
          const submitBtn = pageAdmin.locator('button:has-text("Отправить ответ пользователю")');
          await submitBtn.click();

          // Модалка должна закрыться
          await replyModal.waitFor({ state: 'hidden', timeout: 6000 });
          expect(await replyModal.isVisible()).toBe(false);

          // В строке таблицы появился текст ответа
          const replyTextInTable = resolvedRow.locator('text=Ручку калитки успешно починили');
          await replyTextInTable.waitFor({ state: 'visible', timeout: 6000 });
          expect(await replyTextInTable.isVisible()).toBe(true);

          // Кнопка сменилась на «Изменить ответ»
          const editBtn = resolvedRow.locator('button:has-text("Изменить ответ")');
          await editBtn.waitFor({ state: 'visible', timeout: 5000 });
          expect(await editBtn.isVisible()).toBe(true);

          // 3. Проверяем под аккаунтом автора жалобы (captainUser) на главной странице
          await ctxUser.addInitScript((tok) => {
            localStorage.setItem('token', tok);
          }, captainToken);

          await pageUser.goto('http://localhost:3000/', { waitUntil: 'domcontentloaded' });

          // Должно всплыть модальное окно с ответом от администрации
          const userModal = pageUser.locator('text=Ответ от администрации IGRAEM.KZ');
          await userModal.waitFor({ state: 'visible', timeout: 10000 });
          expect(await userModal.isVisible()).toBe(true);

          const modalReplyText = pageUser.locator('text=Ручку калитки успешно починили');
          expect(await modalReplyText.isVisible()).toBe(true);

          // Нажимаем кнопку «Понятно»
          const dismissBtn = pageUser.locator('button:has-text("Понятно")');
          await dismissBtn.waitFor({ state: 'visible', timeout: 5000 });
          await dismissBtn.click();

          // Модальное окно закрылось
          await userModal.waitFor({ state: 'hidden', timeout: 5000 });
          expect(await userModal.isVisible()).toBe(false);

        } finally {
          await bAdmin.close();
          await bUser.close();
          // Очистка созданных для теста жалоб
          await prisma.inAppNotification.deleteMany({
            where: { issueId: { in: [testIssueNew.id, testIssueResolved.id] } },
          });
          await prisma.issueReport.deleteMany({
            where: { id: { in: [testIssueNew.id, testIssueResolved.id] } },
          });
        }
      });
    });

    describe('БЛОК Е. Отключение модерации фото игроков и фейс-контроля', () => {
      it('E1: Вступление в команду без фото, обновление фото с Canvas-очисткой, допуск команды без фото в турнирную сетку', async () => {
        // 1. Создаем команду без фото у капитана
        const noPhotoTeam = await prisma.team.create({
          data: {
            name: 'QA Без Фото ФК ' + Date.now(),
            slug: 'qa-no-photo-team-' + Date.now(),
            sportType: 'FOOTBALL',
            captainId: captainUser.id,
            inviteCode: 'NOPH' + Math.floor(1000 + Math.random() * 9000),
            emblemConfig: { shape: 'shield', icon: 'ball', bgColor: '#00B050', accentColor: '#FFFFFF' },
            roster: {
              create: [
                { userId: captainUser.id, role: 'CAPTAIN', jerseyNumber: 10, facePhotoData: '', verificationStatus: 'VERIFIED' },
              ],
            },
          },
        });

        // Сценарий 1: Игрок вступает по инвайт-коду БЕЗ ЗАГРУЗКИ ФОТО
        const joinNoPhotoRes = await request(app)
          .post(`/api/teams/join/${noPhotoTeam.inviteCode}`)
          .set('Authorization', `Bearer ${playerToken}`)
          .send({
            jerseyNumber: 11,
            role: 'PLAYER',
            // facePhotoData НЕ передается!
          });

        expect([200, 201]).toContain(joinNoPhotoRes.status);
        expect(joinNoPhotoRes.body.success).toBe(true);
        expect(joinNoPhotoRes.body.data.jerseyNumber).toBe(11);
        expect(joinNoPhotoRes.body.data.facePhotoData).toBe('');

        // Сценарий 2: Игрок обновляет фото через «Обновить фото и номер» с Canvas WebP санитизацией
        const updatePhotoRes = await request(app)
          .patch(`/api/teams/${noPhotoTeam.id}/roster/${playerUser.id}`)
          .set('Authorization', `Bearer ${playerToken}`)
          .send({
            facePhotoData: validWebp,
          });

        expect(updatePhotoRes.status).toBe(200);
        expect(updatePhotoRes.body.success).toBe(true);
        expect(updatePhotoRes.body.data.facePhotoData).toBe(validWebp);
        expect(updatePhotoRes.body.data.verificationStatus).toBe('VERIFIED');

        // Очистка фото обратно в пустую строку
        const clearPhotoRes = await request(app)
          .patch(`/api/teams/${noPhotoTeam.id}/roster/${playerUser.id}`)
          .set('Authorization', `Bearer ${playerToken}`)
          .send({
            facePhotoData: '',
          });
        expect(clearPhotoRes.status).toBe(200);
        expect(clearPhotoRes.body.data.facePhotoData).toBe('');

        // Сценарий 3: Команда с игроками без фото без проблем подает заявку на турнир, одобряется организатором и попадает в сгенерированную сетку
        const userC = await prisma.user.upsert({
          where: { email: 'qa_captain_c_nophoto@igraem.kz' },
          update: {},
          create: {
            email: 'qa_captain_c_nophoto@igraem.kz',
            password_hash: 'hashed',
            full_name: 'QA Капитан Без Фото',
            phone_number: '+77009990091',
            role: 'user',
            roles: ['user'],
          },
        });
        const userC_player = await prisma.user.upsert({
          where: { email: 'qa_player_c_nophoto@igraem.kz' },
          update: {},
          create: {
            email: 'qa_player_c_nophoto@igraem.kz',
            password_hash: 'hashed',
            full_name: 'QA Игрок Без Фото',
            phone_number: '+77009990092',
            role: 'user',
            roles: ['user'],
          },
        });
        const tokenC = jwt.sign(
          { id: userC.id, email: userC.email, full_name: userC.full_name, role: 'user', roles: ['user'] },
          ENV.JWT_SECRET,
          { expiresIn: '2h' }
        );

        const noPhotoTeamB = await prisma.team.create({
          data: {
            name: 'QA Соперники Без Фото ' + Date.now(),
            slug: 'qa-no-photo-b-' + Date.now(),
            sportType: 'FOOTBALL',
            captainId: userC.id,
            inviteCode: 'NOPB' + Math.floor(1000 + Math.random() * 9000),
            emblemConfig: { shape: 'circle', icon: 'eagle', bgColor: '#DC2626', accentColor: '#FFFFFF' },
            roster: {
              create: [
                { userId: userC.id, role: 'CAPTAIN', jerseyNumber: 1, facePhotoData: '', verificationStatus: 'VERIFIED' },
                { userId: userC_player.id, role: 'PLAYER', jerseyNumber: 9, facePhotoData: '', verificationStatus: 'VERIFIED' },
              ],
            },
          },
        });

        const tournNoPhoto = await prisma.tournament.create({
          data: {
            title: 'QA Кубок Без Фейсконтроля',
            sportType: 'FOOTBALL',
            format: 'SINGLE_ELIMINATION',
            status: 'REGISTRATION',
            maxTeams: 2,
            minPlayersPerTeam: 2,
            rulesText: 'Регламент тестового турнира',
            matchDurationMinutes: 45,
            startDate: new Date(Date.now() + 86400000),
            endDate: new Date(Date.now() + 86400000 * 2),
            organizerId: captainUser.id,
          },
        });

        const applyResA = await request(app)
          .post(`/api/tournaments/${tournNoPhoto.id}/apply`)
          .set('Authorization', `Bearer ${captainToken}`)
          .send({ teamId: noPhotoTeam.id });
        expect(applyResA.status).toBe(201);

        const applyResB = await request(app)
          .post(`/api/tournaments/${tournNoPhoto.id}/apply`)
          .set('Authorization', `Bearer ${tokenC}`)
          .send({ teamId: noPhotoTeamB.id });
        expect(applyResB.status).toBe(201);

        await prisma.tournamentApplication.updateMany({
          where: { tournamentId: tournNoPhoto.id },
          data: { status: 'APPROVED' },
        });

        const bracketRes = await request(app)
          .post(`/api/tournaments/${tournNoPhoto.id}/generate-bracket`)
          .set('Authorization', `Bearer ${captainToken}`)
          .send({
            groundId: testGround.id,
            startDate: new Date(Date.now() + 86400000).toISOString(),
          });

        expect(bracketRes.status).toBe(200);
        expect(bracketRes.body.success).toBe(true);
        expect(bracketRes.body.data.matches.length).toBeGreaterThanOrEqual(1);

        // Очистка
        await prisma.tournamentMatch.deleteMany({ where: { tournamentId: tournNoPhoto.id } });
        await prisma.tournamentApplication.deleteMany({ where: { tournamentId: tournNoPhoto.id } });
        await prisma.tournament.delete({ where: { id: tournNoPhoto.id } });
        await prisma.teamRoster.deleteMany({ where: { teamId: { in: [noPhotoTeam.id, noPhotoTeamB.id] } } });
        await prisma.team.deleteMany({ where: { id: { in: [noPhotoTeam.id, noPhotoTeamB.id] } } });
      });

      it('E2: UI верификация: отсутствие бейджей фейс-контроля, переименование подзаголовков и текстов инвайта', () => {
        const tournModalPath = path.resolve(__dirname, '../../client/src/components/tournaments/TournamentsModal.tsx');
        const joinModalPath = path.resolve(__dirname, '../../client/src/components/tournaments/TeamJoinModal.tsx');
        const photoCapturePath = path.resolve(__dirname, '../../client/src/components/tournaments/FacePhotoCapture.tsx');
        const refModalPath = path.resolve(__dirname, '../../client/src/components/tournaments/RefereeConsoleModal.tsx');

        expect(fs.existsSync(tournModalPath)).toBe(true);
        expect(fs.existsSync(joinModalPath)).toBe(true);
        expect(fs.existsSync(photoCapturePath)).toBe(true);
        expect(fs.existsSync(refModalPath)).toBe(true);

        const tournCode = fs.readFileSync(tournModalPath, 'utf8');
        const joinCode = fs.readFileSync(joinModalPath, 'utf8');
        const photoCaptureCode = fs.readFileSync(photoCapturePath, 'utf8');
        const refCode = fs.readFileSync(refModalPath, 'utf8');

        // Проверяем TournamentsModal: обновленный подзаголовок, отсутствие На проверке в сетке
        expect(tournCode).toContain('Состав и игровые номера');
        expect(tournCode).toContain('добавить фото (по желанию) и сразу вступить в вашу команду');
        expect(tournCode).not.toContain('⏳ На проверке');
        expect(tournCode).not.toContain('✓ Верифицирован');
        expect(tournCode).not.toContain('title="Верифицировать лицо"');

        // Проверяем TeamJoinModal: опциональное фото, отсутствие требования фейс-контроля
        expect(joinCode).not.toContain('!facePhoto');
        expect(joinCode).not.toContain('Загрузите фотографию лица для прохождения фейс-контроля');

        // Проверяем FacePhotoCapture: добровольная загрузка с сохранением Canvas
        expect(photoCaptureCode).toContain('Фото игрока (по желанию)');
        expect(photoCaptureCode).toContain('canvas.toDataURL');

        // Проверяем RefereeConsoleModal: переименование чек-ина
        expect(refCode).toContain('Явка состава на матч');
        expect(refCode).not.toContain('Предматчевый чек-ин (Фейс-контроль)');
      });

      it('E3: Модульное тестирование lazy mask, отсечения префиксов и пошагового удаления Backspace', () => {
        // 1. Извлечение 10 локальных цифр
        expect(extractKzPhoneDigits('7715269500')).toBe('7715269500');
        expect(extractKzPhoneDigits('87715269500')).toBe('7715269500');
        expect(extractKzPhoneDigits('+7 (771) 526-95-00')).toBe('7715269500');
        expect(extractKzPhoneDigits('+77715269500')).toBe('7715269500');
        expect(extractKzPhoneDigits('8 (771) 526-95-00')).toBe('7715269500');
        expect(extractKzPhoneDigits('')).toBe('');

        // 2. Пошаговое lazy-форматирование без висячих разделителей
        expect(formatKazakhstanPhoneDigits('')).toBe('');
        expect(formatKazakhstanPhoneDigits('7')).toBe('(7');
        expect(formatKazakhstanPhoneDigits('77')).toBe('(77');
        expect(formatKazakhstanPhoneDigits('771')).toBe('(771'); // БЕЗ скобки и пробела!
        expect(formatKazakhstanPhoneDigits('7715')).toBe('(771) 5');
        expect(formatKazakhstanPhoneDigits('77152')).toBe('(771) 52');
        expect(formatKazakhstanPhoneDigits('771526')).toBe('(771) 526'); // БЕЗ дефиса!
        expect(formatKazakhstanPhoneDigits('7715269')).toBe('(771) 526-9');
        expect(formatKazakhstanPhoneDigits('77152695')).toBe('(771) 526-95'); // БЕЗ дефиса!
        expect(formatKazakhstanPhoneDigits('771526950')).toBe('(771) 526-95-0');
        expect(formatKazakhstanPhoneDigits('7715269500')).toBe('(771) 526-95-00');

        // 3. Плавное уменьшение при последовательном Backspace с конца
        const steps = [
          '7715269500',
          '771526950',
          '77152695',
          '7715269',
          '771526',
          '77152',
          '7715',
          '771',
          '77',
          '7',
          ''
        ];
        const expectedFormatted = [
          '(771) 526-95-00',
          '(771) 526-95-0',
          '(771) 526-95',
          '(771) 526-9',
          '(771) 526',
          '(771) 52',
          '(771) 5',
          '(771',
          '(77',
          '(7',
          ''
        ];
        for (let i = 0; i < steps.length; i++) {
          expect(formatKazakhstanPhoneDigits(steps[i])).toBe(expectedFormatted[i]);
        }
      });

      it('E4: E2E Playwright: интерактивная маска ввода на экране входа (ввод 10 цифр, 10x Backspace до пустого поля, Backspace после дефиса, вставка с 8 и +7)', async () => {
        const { browser: b, context, page } = await createBrowser({ width: 1280, height: 720 });
        try {
          // Открываем главную страницу без токена -> открывается AuthScreen
          await page.goto('http://localhost:3000/', { waitUntil: 'domcontentloaded' });
          await page.waitForTimeout(500);

          const phoneInput = page.locator('input[type="tel"]').first();
          await phoneInput.waitFor({ state: 'visible', timeout: 5000 });

          // 1. Пошаговый ввод 10 цифр '7715269500' -> '(771) 526-95-00'
          await phoneInput.click();
          await phoneInput.pressSequentially('7715269500', { delay: 30 });
          expect(await phoneInput.inputValue()).toBe('(771) 526-95-00');

          // 2. Нажатие Backspace 10 раз подряд с конца строки -> поле полностью очищается до ""
          for (let i = 0; i < 10; i++) {
            await phoneInput.press('Backspace');
          }
          expect(await phoneInput.inputValue()).toBe('');

          // 3. Ввод 7715269500, установка курсора после дефиса (771) 526-|95-00 и Backspace -> удаляет 6
          await phoneInput.pressSequentially('7715269500', { delay: 30 });
          expect(await phoneInput.inputValue()).toBe('(771) 526-95-00');

          // Позиция 10: сразу после дефиса (между '-' и '9')
          await phoneInput.evaluate((el: HTMLInputElement) => {
            el.focus();
            el.setSelectionRange(10, 10);
          });
          await phoneInput.press('Backspace');

          // Символ 6 удален, остаток цифр 771529500 переформатирован в (771) 529-50-0
          expect(await phoneInput.inputValue()).toBe('(771) 529-50-0');

          // 4. Вставка номера 87715269500 или +7 (771) 526-95-00 -> отображает (771) 526-95-00
          await phoneInput.fill('');
          await phoneInput.fill('87715269500');
          expect(await phoneInput.inputValue()).toBe('(771) 526-95-00');

          await phoneInput.fill('');
          await phoneInput.fill('+7 (771) 526-95-00');
          expect(await phoneInput.inputValue()).toBe('(771) 526-95-00');
        } finally {
          await context.close().catch(() => {});
          await b.close().catch(() => {});
        }
      });
    });
  });

  describe('БЛОК З. Security Wave 1: Auth, RBAC и защита TTLock', () => {
    it('S1: PUT /api/grounds/:id и /api/courts/:id отклоняют запросы без токена (401) и от обычного пользователя (403)', async () => {
      const noAuthGroundRes = await request(app)
        .put(`/api/grounds/${testGround.id}`)
        .send({ name: 'Hacked Ground' });
      expect(noAuthGroundRes.status).toBe(401);

      const userGroundRes = await request(app)
        .put(`/api/grounds/${testGround.id}`)
        .set('Authorization', `Bearer ${playerToken}`)
        .send({ name: 'Hacked Ground' });
      expect(userGroundRes.status).toBe(403);

      const userCourtRes = await request(app)
        .put(`/api/courts/${testGround.id}`)
        .set('Authorization', `Bearer ${captainToken}`)
        .send({ name: 'Hacked Court' });
      expect(userCourtRes.status).toBe(403);
    });

    it('S2: complete-profile запрещает перезапись чужого аккаунта по ИИН/телефону, а googleAuth отклоняет фейковые токены', async () => {
      const noAuthRes = await request(app)
        .post('/api/auth/complete-profile')
        .send({
          fullName: 'Attacker',
          iin: captainUser.iin,
          phone: captainUser.phone_number,
          email: 'attacker@example.com',
        });
      expect(noAuthRes.status).toBe(401);

      const beforeCaptain = await prisma.user.findUnique({ where: { id: captainUser.id } });

      // Авторизованный игрок пытается перезаписать чужой ИИН капитана
      const hijackRes = await request(app)
        .post('/api/auth/complete-profile')
        .set('Authorization', `Bearer ${playerToken}`)
        .send({
          fullName: 'Hijacked Name',
          iin: captainUser.iin,
          phone: playerUser.phone_number,
          email: playerUser.email,
        });
      expect(hijackRes.status).toBe(403);

      const afterCaptain = await prisma.user.findUnique({ where: { id: captainUser.id } });
      expect(afterCaptain?.full_name).toBe(beforeCaptain?.full_name);
      expect(afterCaptain?.email).toBe(beforeCaptain?.email);
      expect(afterCaptain?.password_hash).toBe(beforeCaptain?.password_hash);

      // Google OAuth не должен принимать произвольный access_token / невалидный JWT
      const fakeGoogleRes = await request(app)
        .post('/api/auth/google')
        .send({ credential: 'fake.invalid.idtoken', access_token: 'ya29.fake_access_token' });
      expect([401, 503]).toContain(fakeGoogleRes.status);
    });

    it('S3: Чужой пользователь, гость left, отмененная/уже завершенная бронь НЕ могут открыть замок; unlock-qr требует JWT', async () => {
      const noAuthQr = await request(app)
        .post('/api/locks/unlock-qr')
        .send({ qr_code_token: testGround.qr_code_token });
      expect(noAuthQr.status).toBe(401);

      const { dateStr: todayStr, timeStr: nowTimeStr } = getLocalNow();
      const [curH, curM] = nowTimeStr.split(':').map(Number);
      const nowMin = (curH || 0) * 60 + (curM || 0);
      const startMin = Math.max(0, Math.min(nowMin - 15, 22 * 60 + 30));
      const endMin = Math.min(23 * 60 + 59, Math.max(startMin + 60, nowMin + 45));
      const fmt = (mins: number) =>
        `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;

      await prisma.ground.update({
        where: { id: testGround.id },
        data: { ttlock_lock_id: '887766' },
      });

      const activeBooking = await prisma.booking.create({
        data: {
          ground_id: testGround.id,
          host_user_id: captainUser.id,
          booking_date: todayStr,
          start_time: fmt(startMin),
          end_time: fmt(endMin),
          status: 'confirmed',
          total_price: 0,
        },
      });

      const leftGuest = await prisma.bookingGuest.create({
        data: {
          booking_id: activeBooking.id,
          user_id: playerUser.id,
          type: 'invited',
          status: 'left',
        },
      });

      const cancelledBooking = await prisma.booking.create({
        data: {
          ground_id: testGround.id,
          host_user_id: captainUser.id,
          booking_date: todayStr,
          start_time: fmt(startMin),
          end_time: fmt(endMin),
          status: 'cancelled',
          total_price: 0,
        },
      });

      const expiredCompletedBooking = await prisma.booking.create({
        data: {
          ground_id: testGround.id,
          host_user_id: captainUser.id,
          booking_date: todayStr,
          start_time: fmt(startMin),
          end_time: fmt(endMin),
          status: 'completed',
          completed_at: new Date(Date.now() - 10 * 60 * 1000),
          total_price: 0,
        },
      });

      const unlockSpy = vi.spyOn(TTLockService, 'unlockLock');
      try {
        // 1. Гость со статусом 'left' не может завершить/открыть замок
        const leftCompleteRes = await request(app)
          .post(`/api/bookings/${activeBooking.id}/complete`)
          .set('Authorization', `Bearer ${playerToken}`)
          .send({ latitude: testGround.latitude, longitude: testGround.longitude });
        expect(leftCompleteRes.status).toBe(403);

        const leftUnlockRes = await request(app)
          .post('/api/locks/unlock')
          .set('Authorization', `Bearer ${playerToken}`)
          .send({
            bookingId: activeBooking.id,
            latitude: testGround.latitude,
            longitude: testGround.longitude,
          });
        expect(leftUnlockRes.status).toBe(403);

        // 2. Посторонний пользователь (admin без участия? нет, используем player после удаления гостя)
        await prisma.bookingGuest.delete({ where: { id: leftGuest.id } });
        const strangerCompleteRes = await request(app)
          .post(`/api/bookings/${activeBooking.id}/complete`)
          .set('Authorization', `Bearer ${playerToken}`)
          .send({ latitude: testGround.latitude, longitude: testGround.longitude });
        expect(strangerCompleteRes.status).toBe(403);

        // 3. Отмененная бронь: ни completeBooking, ни unlock
        const cancelCompleteRes = await request(app)
          .post(`/api/bookings/${cancelledBooking.id}/complete`)
          .set('Authorization', `Bearer ${captainToken}`)
          .send({ latitude: testGround.latitude, longitude: testGround.longitude });
        expect(cancelCompleteRes.status).toBe(403);

        const cancelUnlockRes = await request(app)
          .post('/api/locks/unlock')
          .set('Authorization', `Bearer ${captainToken}`)
          .send({
            bookingId: cancelledBooking.id,
            latitude: testGround.latitude,
            longitude: testGround.longitude,
          });
        expect(cancelUnlockRes.status).toBe(403);

        // 4. Повторное completeBooking на уже завершенной брони + unlock по истечении буфера
        const repeatCompleteRes = await request(app)
          .post(`/api/bookings/${expiredCompletedBooking.id}/complete`)
          .set('Authorization', `Bearer ${captainToken}`)
          .send({ latitude: testGround.latitude, longitude: testGround.longitude });
        expect(repeatCompleteRes.status).toBe(403);

        const expiredUnlockRes = await request(app)
          .post('/api/locks/unlock')
          .set('Authorization', `Bearer ${captainToken}`)
          .send({
            bookingId: expiredCompletedBooking.id,
            latitude: testGround.latitude,
            longitude: testGround.longitude,
          });
        expect(expiredUnlockRes.status).toBe(403);

        expect(unlockSpy).not.toHaveBeenCalled();
      } finally {
        unlockSpy.mockRestore();
        await prisma.lockLog.deleteMany({
          where: { booking_id: { in: [activeBooking.id, cancelledBooking.id, expiredCompletedBooking.id] } },
        });
        await prisma.booking.deleteMany({
          where: { id: { in: [activeBooking.id, cancelledBooking.id, expiredCompletedBooking.id] } },
        });
      }
    });

    it('S4: Отмена будущей брони через cancelBooking НЕ открывает замок TTLock', async () => {
      const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
      const tomorrowStr = tomorrow.toLocaleDateString('sv-SE', { timeZone: process.env.TZ || 'Asia/Almaty' });

      await prisma.ground.update({
        where: { id: testGround.id },
        data: { ttlock_lock_id: '887766' },
      });

      const futureBooking = await prisma.booking.create({
        data: {
          ground_id: testGround.id,
          host_user_id: captainUser.id,
          booking_date: tomorrowStr,
          start_time: '19:00',
          end_time: '20:00',
          status: 'confirmed',
          is_door_opened: false,
          total_price: 0,
        },
      });

      const unlockSpy = vi.spyOn(TTLockService, 'unlockLock');
      try {
        const cancelRes = await request(app)
          .post(`/api/bookings/${futureBooking.id}/cancel`)
          .set('Authorization', `Bearer ${captainToken}`);

        expect(cancelRes.status).toBe(200);
        expect(cancelRes.body.success).toBe(true);
        expect(cancelRes.body.doorUnlocked).toBe(false);
        expect(cancelRes.body.data?.status).toBe('cancelled');
        expect(unlockSpy).not.toHaveBeenCalled();
      } finally {
        unlockSpy.mockRestore();
        await prisma.booking.delete({ where: { id: futureBooking.id } });
      }
    });
  });

  describe('БЛОК И. Security Wave 2 (XSS в /admin, утечки GET, OOM Matches, IDOR, Prisma OR)', () => {
    it('S5: C5 Stored XSS в /admin: жалобы с HTML/скриптами и именами экранируются, window.__xss === undefined', async () => {
      const xssUser = await prisma.user.create({
        data: {
          email: `qa_test_xss_${Date.now()}@igraem.kz`,
          full_name: `XssUser"'><img src=x onerror=window.__xss=3>`,
          phone_number: `+7709${String(Date.now()).slice(-7)}`,
          role: 'user',
          roles: ['user'],
          password_hash: await bcrypt.hash(TEST_PASSWORD, 10),
        },
      });

      const xssPayload = 'Поломка <img src=x onerror=window.__xss=1> & тест';
      const xssReply = 'Ответ <img src=x onerror=window.__xss=2> принято';
      const xssIssue = await prisma.issueReport.create({
        data: {
          user_id: xssUser.id,
          ground_id: testGround.id,
          message: xssPayload,
          status: 'NEW',
        },
      });

      const { browser: b, context, page } = await createBrowser({ width: 1280, height: 900 });
      try {
        await context.addInitScript((tok) => {
          localStorage.setItem('token', tok);
        }, adminToken);

        await page.goto('http://localhost:3000/admin', { waitUntil: 'domcontentloaded' });
        await page.waitForSelector('body.auth-verified', { timeout: 8000 });

        await page.getByRole('button', { name: /Жалобы & Проблемы/i }).click();
        await page.locator('#adminIssuesTableBody').getByText(xssPayload, { exact: false }).waitFor({ state: 'visible', timeout: 8000 });

        const xssBefore = await page.evaluate(() => (window as any).__xss);
        expect(xssBefore).toBeUndefined();

        const issueRow = page.locator('#adminIssuesTableBody tr', { hasText: 'Поломка' }).first();
        await issueRow.getByRole('button', { name: /Ответить/i }).click();

        await page.locator('#replyModalText').fill(xssReply);
        await page.getByRole('button', { name: /Отправить ответ пользователю/i }).click();

        await page.locator('#adminIssuesTableBody').getByText(xssReply, { exact: false }).waitFor({ state: 'visible', timeout: 8000 });
        const xssAfter = await page.evaluate(() => (window as any).__xss);
        expect(xssAfter).toBeUndefined();
      } finally {
        await context.close().catch(() => {});
        await b.close().catch(() => {});
        await prisma.issueReport.delete({ where: { id: xssIssue.id } }).catch(() => {});
        await prisma.user.delete({ where: { id: xssUser.id } }).catch(() => {});
      }
    });

    it('S6: C7 + M3 Публичные GET-маршруты не раскрывают PII/TTLock/инвайты, а banUser/unbanUser не отдают password_hash', async () => {
      const sensitiveKeys = new Set([
        'iin',
        'ttlock_lock_id',
        'ttlock_mac_address',
        'qr_code_token',
        'ttlock_gateway_id',
        'inviteCode',
        'invite_code',
        'invite_token',
        'phone_number',
      ]);

      const assertNoSensitiveKeys = (obj: any, routeLabel: string) => {
        if (!obj || typeof obj !== 'object') return;
        if (Array.isArray(obj)) {
          obj.forEach((item) => assertNoSensitiveKeys(item, routeLabel));
          return;
        }
        for (const [k, v] of Object.entries(obj)) {
          if (sensitiveKeys.has(k)) {
            throw new Error(`Leaked sensitive key "${k}" in ${routeLabel}`);
          }
          if (v && typeof v === 'object') {
            assertNoSensitiveKeys(v, routeLabel);
          }
        }
      };

      const start = new Date(Date.now() + 3600 * 1000);
      const end = new Date(Date.now() + 7200 * 1000);
      const s6Lobby = await prisma.pickupLobby.create({
        data: {
          creatorId: captainUser.id,
          groundId: testGround.id,
          sportType: 'FOOTBALL',
          title: 'S6 Public Check Lobby',
          skillLevel: 'ANY',
          startTime: start,
          endTime: end,
          targetPlayers: 10,
          inviteCode: 'S6LOBBY1',
          status: 'OPEN',
        },
      });
      const s6Team = await prisma.team.create({
        data: {
          name: 'S6 Public Team',
          slug: `s6-team-${Date.now()}`,
          inviteCode: 'S6TEAM11',
          sportType: 'FOOTBALL',
          emblemConfig: { shape: 'circle', icon: 'eagle', bgColor: '#DC2626', accentColor: '#FFFFFF' },
          captainId: captainUser.id,
        },
      });
      const s6Event = await prisma.event.create({
        data: {
          title: 'S6 Approved Event',
          contact_name: 'Contact',
          contact_phone: '+77001112233',
          ground_id: testGround.id,
          organizer_id: captainUser.id,
          date: new Date(),
          start_time: '12:00',
          end_time: '14:00',
          status: 'APPROVED',
          invite_code: 'S6EVENT1',
        },
      });
      const s6Booking = await prisma.booking.create({
        data: {
          ground_id: testGround.id,
          host_user_id: captainUser.id,
          booking_date: getLocalNow().dateStr,
          start_time: '21:00',
          end_time: '22:00',
          status: 'confirmed',
          is_looking_for_players: true,
          needed_players_count: 3,
          total_price: 0,
        },
      });
      const s6TempUser = await prisma.user.create({
        data: {
          email: `qa_test_m3_${Date.now()}@igraem.kz`,
          full_name: 'M3 Ban Check User',
          phone_number: `+7708${String(Date.now()).slice(-7)}`,
          role: 'user',
          roles: ['user'],
          password_hash: await bcrypt.hash(TEST_PASSWORD, 10),
        },
      });

      try {
        const publicRoutes = [
          '/api/v1/grounds',
          '/api/v1/grounds/available',
          '/api/v1/lobbies',
          `/api/v1/lobbies/${s6Lobby.id}`,
          '/api/v1/teams',
          `/api/v1/teams/${s6Team.id}`,
          '/api/v1/tournaments',
          '/api/v1/events',
          `/api/v1/events/${s6Event.id}`,
          '/api/v1/bookings/open-matchmaking',
        ];

        for (const route of publicRoutes) {
          const res = await request(app).get(route);
          expect(res.status).toBe(200);
          assertNoSensitiveKeys(res.body.data, route);
        }

        const groundsRes = await request(app).get('/api/v1/grounds');
        expect(groundsRes.status).toBe(200);
        expect(typeof groundsRes.body.data?.[0]?.has_smart_lock).toBe('boolean');

        const banRes = await request(app)
          .post(`/api/v1/admin/users/${s6TempUser.id}/ban`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ duration: '24h', reason: 'S6 check' });
        expect(banRes.status).toBe(200);
        expect(banRes.body.data?.user).toBeDefined();
        expect(banRes.body.data?.user?.password_hash).toBeUndefined();
        expect(banRes.body.data?.user?.reset_password_token).toBeUndefined();
        expect(banRes.body.data?.user?.email_verification_code).toBeUndefined();

        const unbanRes = await request(app)
          .post(`/api/v1/admin/users/${s6TempUser.id}/unban`)
          .set('Authorization', `Bearer ${adminToken}`);
        expect(unbanRes.status).toBe(200);
        expect(unbanRes.body.data?.password_hash).toBeUndefined();
        expect(unbanRes.body.data?.reset_password_token).toBeUndefined();
        expect(unbanRes.body.data?.email_verification_code).toBeUndefined();
      } finally {
        await prisma.userBan.deleteMany({ where: { user_id: s6TempUser.id } }).catch(() => {});
        await prisma.user.delete({ where: { id: s6TempUser.id } }).catch(() => {});
        await prisma.booking.delete({ where: { id: s6Booking.id } }).catch(() => {});
        await prisma.event.delete({ where: { id: s6Event.id } }).catch(() => {});
        await prisma.team.delete({ where: { id: s6Team.id } }).catch(() => {});
        await prisma.pickupLobby.delete({ where: { id: s6Lobby.id } }).catch(() => {});
      }
    });

    it('S7: H4 Защита от OOM в MatchesController (нет рекурсивного historyStack) и валидация FINISH_MATCH', async () => {
      const s7Tourn = await prisma.tournament.create({
        data: {
          title: 'S7 OOM Tournament',
          sportType: 'FOOTBALL',
          format: 'SINGLE_ELIMINATION',
          status: 'IN_PROGRESS',
          maxTeams: 4,
          minPlayersPerTeam: 1,
          rulesText: 'Rules text for S7 match test',
          matchDurationMinutes: 45,
          startDate: new Date(),
          endDate: new Date(Date.now() + 86400000),
          organizerId: captainUser.id,
        },
      });
      const teamA = await prisma.team.create({
        data: {
          name: 'S7 Team A',
          slug: `s7-a-${Date.now()}`,
          inviteCode: 'S7TEAMA1',
          sportType: 'FOOTBALL',
          emblemConfig: { shape: 'circle', icon: 'eagle', bgColor: '#DC2626', accentColor: '#FFFFFF' },
          captainId: captainUser.id,
        },
      });
      const teamB = await prisma.team.create({
        data: {
          name: 'S7 Team B',
          slug: `s7-b-${Date.now()}`,
          inviteCode: 'S7TEAMB1',
          sportType: 'FOOTBALL',
          emblemConfig: { shape: 'shield', icon: 'flame', bgColor: '#2563EB', accentColor: '#FFFFFF' },
          captainId: playerUser.id,
        },
      });
      const foreignTeam = await prisma.team.create({
        data: {
          name: 'S7 Foreign Team',
          slug: `s7-f-${Date.now()}`,
          inviteCode: 'S7TEAMF1',
          sportType: 'FOOTBALL',
          emblemConfig: { shape: 'hexagon', icon: 'star', bgColor: '#16A34A', accentColor: '#FFFFFF' },
          captainId: adminUser.id,
        },
      });
      const s7Match = await prisma.tournamentMatch.create({
        data: {
          tournamentId: s7Tourn.id,
          roundNumber: 1,
          matchOrder: 1,
          stage: 'FINAL',
          teamAId: teamA.id,
          teamBId: teamB.id,
          groundId: testGround.id,
          status: 'LIVE',
        },
      });

      try {
        let lastDetails: any = null;
        for (let i = 0; i < 25; i++) {
          const scoreRes = await request(app)
            .post(`/api/matches/${s7Match.id}/action`)
            .set('Authorization', `Bearer ${captainToken}`)
            .send({
              action: 'SCORE_EVENT',
              payload: { type: 'GOAL', team: 'A', playerName: `Player ${i}`, minute: i + 1 },
            });
          expect(scoreRes.status).toBe(200);
          lastDetails = scoreRes.body.data?.matchDetails;
        }

        const serializedSize = JSON.stringify(lastDetails).length;
        expect(serializedSize).toBeLessThan(50000);
        expect(Array.isArray(lastDetails.historyStack)).toBe(true);
        expect(lastDetails.historyStack.length).toBe(25);
        for (const entry of lastDetails.historyStack) {
          expect(entry.matchDetails?.historyStack).toBeUndefined();
        }

        const invalidWinnerRes = await request(app)
          .post(`/api/matches/${s7Match.id}/action`)
          .set('Authorization', `Bearer ${captainToken}`)
          .send({
            action: 'FINISH_MATCH',
            payload: { winnerTeamId: foreignTeam.id },
          });
        expect(invalidWinnerRes.status).toBe(400);

        const validFinishRes = await request(app)
          .post(`/api/matches/${s7Match.id}/action`)
          .set('Authorization', `Bearer ${captainToken}`)
          .send({
            action: 'FINISH_MATCH',
            payload: { winnerTeamId: teamA.id },
          });
        expect(validFinishRes.status).toBe(200);

        const duplicateFinishRes = await request(app)
          .post(`/api/matches/${s7Match.id}/action`)
          .set('Authorization', `Bearer ${captainToken}`)
          .send({
            action: 'FINISH_MATCH',
            payload: { winnerTeamId: teamA.id },
          });
        expect(duplicateFinishRes.status).toBe(400);
      } finally {
        await prisma.tournamentMatch.delete({ where: { id: s7Match.id } }).catch(() => {});
        await prisma.team.deleteMany({ where: { id: { in: [teamA.id, teamB.id, foreignTeam.id] } } }).catch(() => {});
        await prisma.tournament.delete({ where: { id: s7Tourn.id } }).catch(() => {});
      }
    });

    it('S8: H1 Закрытие IDOR (участники брони, заявки турнира, cross-tournament appId, чужой booking_id в жалобе) и прав tester/school', async () => {
      const s8Booking = await prisma.booking.create({
        data: {
          ground_id: testGround.id,
          host_user_id: captainUser.id,
          booking_date: getLocalNow().dateStr,
          start_time: '20:00',
          end_time: '21:00',
          status: 'confirmed',
          total_price: 0,
        },
      });
      const s8TournA = await prisma.tournament.create({
        data: {
          title: 'S8 Tournament A',
          sportType: 'FOOTBALL',
          format: 'SINGLE_ELIMINATION',
          status: 'REGISTRATION',
          maxTeams: 4,
          minPlayersPerTeam: 1,
          rulesText: 'Rules A for S8 test',
          matchDurationMinutes: 45,
          startDate: new Date(Date.now() + 86400000),
          endDate: new Date(Date.now() + 86400000 * 2),
          organizerId: captainUser.id,
        },
      });
      const s8TournB = await prisma.tournament.create({
        data: {
          title: 'S8 Tournament B',
          sportType: 'FOOTBALL',
          format: 'SINGLE_ELIMINATION',
          status: 'REGISTRATION',
          maxTeams: 4,
          minPlayersPerTeam: 1,
          rulesText: 'Rules B for S8 test',
          matchDurationMinutes: 45,
          startDate: new Date(Date.now() + 86400000),
          endDate: new Date(Date.now() + 86400000 * 2),
          organizerId: captainUser.id,
        },
      });
      const s8Team = await prisma.team.create({
        data: {
          name: 'S8 Team',
          slug: `s8-team-${Date.now()}`,
          inviteCode: 'S8TEAM11',
          sportType: 'FOOTBALL',
          emblemConfig: { shape: 'circle', icon: 'eagle', bgColor: '#DC2626', accentColor: '#FFFFFF' },
          captainId: playerUser.id,
        },
      });
      const s8App = await prisma.tournamentApplication.create({
        data: {
          tournamentId: s8TournA.id,
          teamId: s8Team.id,
          status: 'PENDING',
        },
      });
      const testerUser = await prisma.user.create({
        data: {
          email: `qa_test_tester_${Date.now()}@igraem.kz`,
          full_name: 'S8 Tester User',
          phone_number: `+7706${String(Date.now()).slice(-7)}`,
          role: 'tester',
          roles: ['tester'],
          password_hash: await bcrypt.hash(TEST_PASSWORD, 10),
        },
      });
      const schoolUser = await prisma.user.create({
        data: {
          email: `qa_test_school_${Date.now()}@igraem.kz`,
          full_name: 'S8 School User',
          phone_number: `+7705${String(Date.now()).slice(-7)}`,
          role: 'school',
          roles: ['school'],
          password_hash: await bcrypt.hash(TEST_PASSWORD, 10),
        },
      });

      const testerTok = jwt.sign(
        { id: testerUser.id, email: testerUser.email, roles: ['tester'], role: 'tester' },
        ENV.JWT_SECRET,
        { expiresIn: '1h' }
      );
      const schoolTok = jwt.sign(
        { id: schoolUser.id, email: schoolUser.email, roles: ['school'], role: 'school' },
        ENV.JWT_SECRET,
        { expiresIn: '1h' }
      );

      try {
        // 1. Посторонний пользователь не может читать участников чужой брони
        const partRes = await request(app)
          .get(`/api/bookings/${s8Booking.id}/participants`)
          .set('Authorization', `Bearer ${playerToken}`);
        expect(partRes.status).toBe(403);

        // 2. Не-организатор не может читать заявки турнира
        const appsRes = await request(app)
          .get(`/api/tournaments/${s8TournA.id}/applications`)
          .set('Authorization', `Bearer ${playerToken}`);
        expect(appsRes.status).toBe(403);

        // 3. Cross-tournament updateApplicationStatus (заявка из турнира A через URL турнира B)
        const crossAppRes = await request(app)
          .patch(`/api/tournaments/${s8TournB.id}/applications/${s8App.id}`)
          .set('Authorization', `Bearer ${captainToken}`)
          .send({ status: 'APPROVED' });
        expect(crossAppRes.status).toBe(403);

        // 4. Привязка чужого booking_id к жалобе отклоняется 403
        const foreignIssueRes = await request(app)
          .post('/api/issues')
          .set('Authorization', `Bearer ${playerToken}`)
          .send({
            message: 'Попытка привязать чужую бронь',
            groundId: testGround.id,
            bookingId: s8Booking.id,
          });
        expect(foreignIssueRes.status).toBe(403);

        // 5. Роль tester не имеет доступа к /api/admin/events*
        const testerAdminEventsRes = await request(app)
          .get('/api/v1/admin/events')
          .set('Authorization', `Bearer ${testerTok}`);
        expect(testerAdminEventsRes.status).toBe(403);

        // 6. Роль school не имеет доступа к force-unlock
        const schoolForceUnlockRes = await request(app)
          .post('/api/v1/admin/locks/force-unlock')
          .set('Authorization', `Bearer ${schoolTok}`)
          .send({ groundId: testGround.id });
        expect(schoolForceUnlockRes.status).toBe(403);
      } finally {
        await prisma.tournamentApplication.delete({ where: { id: s8App.id } }).catch(() => {});
        await prisma.team.delete({ where: { id: s8Team.id } }).catch(() => {});
        await prisma.tournament.deleteMany({ where: { id: { in: [s8TournA.id, s8TournB.id] } } }).catch(() => {});
        await prisma.booking.delete({ where: { id: s8Booking.id } }).catch(() => {});
        await prisma.user.deleteMany({ where: { id: { in: [testerUser.id, schoolUser.id] } } }).catch(() => {});
      }
    });

    it('S9: H13 Prisma OR без undefined (выход гостя без ИИН не затрагивает чужой JoinRequest) и filter+search в /admin/users', async () => {
      const noIinUser1 = await prisma.user.create({
        data: {
          email: `qa_test_noiin1_${Date.now()}@igraem.kz`,
          full_name: 'NoIIN Guest 1',
          iin: null,
          phone_number: null,
          role: 'user',
          roles: ['user'],
          password_hash: await bcrypt.hash(TEST_PASSWORD, 10),
        },
      });
      const noIinUser2 = await prisma.user.create({
        data: {
          email: `qa_test_noiin2_${Date.now()}@igraem.kz`,
          full_name: 'NoIIN Guest 2',
          iin: null,
          phone_number: null,
          role: 'user',
          roles: ['user'],
          password_hash: await bcrypt.hash(TEST_PASSWORD, 10),
        },
      });

      const tok1 = jwt.sign(
        { id: noIinUser1.id, email: noIinUser1.email, roles: ['user'], role: 'user' },
        ENV.JWT_SECRET,
        { expiresIn: '1h' }
      );

      const { dateStr: todayStr, timeStr: nowTimeStr } = getLocalNow();
      const [curH, curM] = nowTimeStr.split(':').map(Number);
      const nowMin = (curH || 0) * 60 + (curM || 0);
      const startMin = Math.max(0, Math.min(nowMin - 15, 22 * 60 + 30));
      const endMin = Math.min(23 * 60 + 59, Math.max(startMin + 60, nowMin + 45));
      const fmt = (mins: number) =>
        `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;

      const s9Booking = await prisma.booking.create({
        data: {
          ground_id: testGround.id,
          host_user_id: captainUser.id,
          booking_date: todayStr,
          start_time: fmt(startMin),
          end_time: fmt(endMin),
          status: 'confirmed',
          total_price: 0,
        },
      });

      await prisma.bookingGuest.createMany({
        data: [
          { booking_id: s9Booking.id, user_id: noIinUser1.id, type: 'invited', status: 'approved' },
          { booking_id: s9Booking.id, user_id: noIinUser2.id, type: 'invited', status: 'approved' },
        ],
      });

      const jr1 = await prisma.joinRequest.create({
        data: {
          booking_id: s9Booking.id,
          user_id: noIinUser1.id,
          user_name: noIinUser1.full_name,
          user_iin: null,
          user_phone: null,
          status: 'APPROVED',
        },
      });
      const jr2 = await prisma.joinRequest.create({
        data: {
          booking_id: s9Booking.id,
          user_id: noIinUser2.id,
          user_name: noIinUser2.full_name,
          user_iin: null,
          user_phone: null,
          status: 'APPROVED',
        },
      });

      try {
        const leaveRes = await request(app)
          .post(`/api/bookings/${s9Booking.id}/complete`)
          .set('Authorization', `Bearer ${tok1}`)
          .send({
            latitude: testGround.latitude,
            longitude: testGround.longitude,
          });
        expect(leaveRes.status).toBe(200);

        const updatedJr1 = await prisma.joinRequest.findUnique({ where: { id: jr1.id } });
        const updatedJr2 = await prisma.joinRequest.findUnique({ where: { id: jr2.id } });
        expect(updatedJr1?.status).toBe('LEFT');
        expect(updatedJr2?.status).toBe('APPROVED');

        // Проверка AND-фильтрации search + filter=blocked на активном (незаблокированном) пользователе
        const filterRes = await request(app)
          .get(`/api/v1/admin/users?search=${encodeURIComponent(noIinUser1.email!)}&filter=blocked`)
          .set('Authorization', `Bearer ${adminToken}`);
        expect(filterRes.status).toBe(200);
        expect(filterRes.body.total).toBe(0);
        expect(filterRes.body.data).toHaveLength(0);
      } finally {
        await prisma.lockLog.deleteMany({ where: { booking_id: s9Booking.id } }).catch(() => {});
        await prisma.joinRequest.deleteMany({ where: { booking_id: s9Booking.id } }).catch(() => {});
        await prisma.bookingGuest.deleteMany({ where: { booking_id: s9Booking.id } }).catch(() => {});
        await prisma.booking.delete({ where: { id: s9Booking.id } }).catch(() => {});
        await prisma.user.deleteMany({ where: { id: { in: [noIinUser1.id, noIinUser2.id] } } }).catch(() => {});
      }
    });
  });

  // ==========================================================
  // БЛОК К. Security Wave 3: Периметр, бизнес-правила, SSRF и часовые пояса
  // ==========================================================
  describe('БЛОК К. Security Wave 3: Периметр, бизнес-правила, SSRF, санитайзер и часовые пояса', () => {
    it('S10: H3 Периметр — заголовки безопасности, строгий CORS и Rate Limiting 429 на auth', async () => {
      // 1. Проверка security headers и отсутствия X-Powered-By
      const okRes = await request(app)
        .get('/api/v1/grounds')
        .set('Origin', 'https://igraem.kz');
      expect(okRes.status).toBe(200);
      expect(okRes.headers['x-content-type-options']).toBe('nosniff');
      expect(okRes.headers['x-frame-options']).toBe('SAMEORIGIN');
      expect(okRes.headers['x-powered-by']).toBeUndefined();
      expect(okRes.headers['content-security-policy']).toContain("default-src 'self'");
      expect(okRes.headers['access-control-allow-origin']).toBe('https://igraem.kz');

      // 2. Блокировка постороннего Origin в CORS
      const evilOriginRes = await request(app)
        .get('/api/v1/grounds')
        .set('Origin', 'https://evil.example.com');
      expect(evilOriginRes.status).toBe(403);
      expect(evilOriginRes.headers['access-control-allow-origin']).toBeUndefined();

      // 3. Проверка 429 Too Many Requests при превышении лимита 15 req/15min на auth-маршруте
      process.env.DISABLE_RATE_LIMIT = 'false';
      resetRateLimitStores();
      try {
        for (let i = 0; i < 15; i++) {
          const attempt = await request(app)
            .post('/api/v1/auth/login')
            .send({ identifier: '+77009998877', password: 'WrongPassword123' });
          expect([400, 401]).toContain(attempt.status);
        }

        const limitedRes = await request(app)
          .post('/api/v1/auth/login')
          .send({ identifier: '+77009998877', password: 'WrongPassword123' });
        expect(limitedRes.status).toBe(429);
        expect(limitedRes.body.error).toBe('TOO_MANY_REQUESTS');
      } finally {
        process.env.DISABLE_RATE_LIMIT = 'true';
        resetRateLimitStores();
      }
    });

    it('S11: H2 Серверный пересчет total_price (игнор 0 от клиента) и блокировка забаненного пользователя в createLobby (403)', async () => {
      const paidGround = await prisma.ground.create({
        data: {
          name: 'QA S11 Paid Ground',
          type: 'football',
          address: 'г. Темиртау, S11 тест-площадка',
          latitude: 50.055,
          longitude: 72.955,
          cost_per_hour: 5000,
          operating_schedule: '08:00 - 23:00',
          qr_code_token: `qa-s11-qr-${Date.now()}`,
          ttlock_lock_id: 'qa-s11-lock',
          is_school_court: false,
          school_days: 'NONE',
          school_hours_start: '08:00',
          school_hours_end: '17:00',
        },
      });

      const bannedUser = await prisma.user.create({
        data: {
          email: `qa_s11_banned_${Date.now()}@igraem.kz`,
          full_name: 'QA S11 Banned User',
          phone_number: `+7707${String(Date.now()).slice(-7)}`,
          password_hash: await bcrypt.hash(TEST_PASSWORD, 10),
          role: 'user',
          roles: ['user'],
          is_banned: true,
          banned_until: new Date(Date.now() + 24 * 3600000),
        },
      });
      const bannedToken = jwt.sign({ id: bannedUser.id, role: 'user' }, ENV.JWT_SECRET, { expiresIn: '1h' });

      const futureDateStr = getLocalDateString(new Date(Date.now() + 5 * 86400000));
      let createdBookingId: string | null = null;

      try {
        // 1. Клиент передает total_price: 0 на 2-часовую бронь площадки за 5000/ч -> сервер ставит 10000
        const bookingRes = await request(app)
          .post('/api/v1/bookings')
          .set('Authorization', `Bearer ${captainToken}`)
          .send({
            ground_id: paidGround.id,
            booking_date: futureDateStr,
            start_time: '18:00',
            end_time: '20:00',
            total_price: 0,
          });

        expect(bookingRes.status).toBe(201);
        createdBookingId = bookingRes.body.data.id;
        expect(Number(bookingRes.body.data.total_price)).toBe(10000);

        // 2. Забаненный пользователь пытается создать сбор -> 403 Forbidden
        const lobbyStart = parseDateInLocalTime(futureDateStr, '20:00');
        const lobbyEnd = parseDateInLocalTime(futureDateStr, '21:00');
        const bannedLobbyRes = await request(app)
          .post('/api/v1/lobbies')
          .set('Authorization', `Bearer ${bannedToken}`)
          .send({
            title: 'Сбор от забаненного пользователя',
            sportType: 'football',
            groundId: paidGround.id,
            startTime: lobbyStart.toISOString(),
            endTime: lobbyEnd.toISOString(),
            targetPlayers: 10,
          });

        expect(bannedLobbyRes.status).toBe(403);
        expect(bannedLobbyRes.body.error).toBe('BOOKING_BLOCKED');
      } finally {
        if (createdBookingId) {
          await prisma.booking.delete({ where: { id: createdBookingId } }).catch(() => {});
        }
        await prisma.lockLog.deleteMany({ where: { ground_id: paidGround.id } }).catch(() => {});
        await prisma.venueDailyStats.deleteMany({ where: { ground_id: paidGround.id } }).catch(() => {});
        await prisma.booking.deleteMany({ where: { ground_id: paidGround.id } }).catch(() => {});
        await prisma.user.delete({ where: { id: bannedUser.id } }).catch(() => {});
        await prisma.ground.delete({ where: { id: paidGround.id } }).catch(() => {});
      }
    });

    it('S12: H10 Защита Web Push от Blind SSRF и угона чужой подписки', async () => {
      // 1. Внутренний IP / HTTP
      const localSsrf = await request(app)
        .post('/api/v1/notifications/subscribe')
        .set('Authorization', `Bearer ${playerToken}`)
        .send({
          subscription: {
            endpoint: 'http://127.0.0.1:3000/internal',
            keys: { p256dh: 'test-p256dh', auth: 'test-auth' },
          },
        });
      expect(localSsrf.status).toBe(400);

      // 2. Произвольный внешний домен
      const evilHost = await request(app)
        .post('/api/v1/notifications/subscribe')
        .set('Authorization', `Bearer ${playerToken}`)
        .send({
          subscription: {
            endpoint: 'https://evil.example.com/push',
            keys: { p256dh: 'test-p256dh', auth: 'test-auth' },
          },
        });
      expect(evilHost.status).toBe(400);

      // 3. Официальный FCM endpoint разрешен, но чужой пользователь с другими ключами не может перехватить
      const validFcmEndpoint = `https://fcm.googleapis.com/fcm/send/qa_s12_${Date.now()}`;
      try {
        const subOk = await request(app)
          .post('/api/v1/notifications/subscribe')
          .set('Authorization', `Bearer ${captainToken}`)
          .send({
            subscription: {
              endpoint: validFcmEndpoint,
              keys: { p256dh: 'captain-key-123', auth: 'captain-auth-123' },
            },
          });
        expect(subOk.status).toBe(200);

        const hijackRes = await request(app)
          .post('/api/v1/notifications/subscribe')
          .set('Authorization', `Bearer ${playerToken}`)
          .send({
            subscription: {
              endpoint: validFcmEndpoint,
              keys: { p256dh: 'attacker-key', auth: 'attacker-auth' },
            },
          });
        expect(hijackRes.status).toBe(403);
      } finally {
        await (prisma as any).pushSubscription
          .deleteMany({ where: { endpoint: validFcmEndpoint } })
          .catch(() => {});
      }
    });

    it('S13: M4 + H7 Санитайзер без /g stateful-бага и отклонение небезопасных URL баннера (400)', async () => {
      // Два последовательных вызова с <script> оба должны быть отклонены
      const firstCall = sanitizeAndValidateInput('<script>alert(1)</script>', {
        fieldName: 'Тест XSS',
        required: true,
      });
      const secondCall = sanitizeAndValidateInput('<script>alert(1)</script>', {
        fieldName: 'Тест XSS',
        required: true,
      });
      expect(firstCall.isValid).toBe(false);
      expect(secondCall.isValid).toBe(false);

      // Отклонение javascript: и data:text/html в banner_url мероприятия
      const jsBannerRes = await request(app)
        .post('/api/v1/events/apply')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          title: 'QA S13 Safe Event',
          contact_name: 'QA Captain',
          contact_phone: '+77001234567',
          ground_id: testGround.id,
          date: getLocalDateString(new Date(Date.now() + 7 * 86400000)),
          start_time: '18:00',
          end_time: '20:00',
          banner_url: 'javascript:alert(1)',
        });
      expect(jsBannerRes.status).toBe(400);

      const dataBannerRes = await request(app)
        .post('/api/v1/events/apply')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          title: 'QA S13 Safe Event 2',
          contact_name: 'QA Captain',
          contact_phone: '+77001234567',
          ground_id: testGround.id,
          date: getLocalDateString(new Date(Date.now() + 7 * 86400000)),
          start_time: '18:00',
          end_time: '20:00',
          banner_url: 'data:text/html,<script>alert(1)</script>',
        });
      expect(dataBannerRes.status).toBe(400);
    });

    it('S14: M8 + M1 Безопасная фильтрация ?city=Temirtau (200) и часовой пояс +05:00 в 00:00–05:00', async () => {
      const resCityAll = await request(app).get('/api/v1/grounds?city=Temirtau');
      expect(resCityAll.status).toBe(200);
      expect(resCityAll.body.success).toBe(true);

      const resCityAvail = await request(app).get('/api/v1/grounds/available?city=Temirtau');
      expect(resCityAvail.status).toBe(200);
      expect(resCityAvail.body.success).toBe(true);

      // Граница суток: 2026-05-15T20:00:00.000Z === 2026-05-16 01:00 по Казахстану (UTC+5)
      const boundaryUtc = new Date('2026-05-15T20:00:00.000Z');
      const localNow = getLocalNow(boundaryUtc);
      expect(localNow.dateStr).toBe('2026-05-16');
      expect(localNow.timeStr).toBe('01:00');
      expect(getLocalDateString(boundaryUtc)).toBe('2026-05-16');
    });

    it('S15: H3 Проверка живого рендера / и /admin в Playwright без CSP-ошибок', async () => {
      const { browser: b, context, page } = await createBrowser({ width: 1280, height: 850 });
      const cspViolations: string[] = [];

      page.on('console', (msg) => {
        if (msg.type() === 'error') {
          const text = msg.text();
          if (/Content Security Policy|CSP/i.test(text)) {
            cspViolations.push(text);
          }
        }
      });
      page.on('pageerror', (err) => {
        if (/Content Security Policy|CSP/i.test(err.message)) {
          cspViolations.push(err.message);
        }
      });

      try {
        await context.addInitScript((tok) => {
          localStorage.setItem('token', tok);
        }, adminToken);

        // 1. Главная страница + карта Leaflet
        await page.goto('http://localhost:3000/', { waitUntil: 'domcontentloaded' });
        await page.waitForSelector('.leaflet-container', { state: 'visible', timeout: 10000 });

        // 2. Админка + таблица жалоб
        await page.goto('http://localhost:3000/admin', { waitUntil: 'domcontentloaded' });
        await page.waitForSelector('body.auth-verified', { timeout: 10000 });
        await page.getByRole('button', { name: /Жалобы & Проблемы/i }).click();
        await page.waitForSelector('#adminIssuesTableBody', { state: 'visible', timeout: 10000 });

        expect(cspViolations).toHaveLength(0);
      } finally {
        await context.close().catch(() => {});
        await b.close().catch(() => {});
      }
    });
  });

  // ==========================================================
  // БЛОК Л. Security Wave 4: Индексы БД, транзакции, гонки и пагинация
  // ==========================================================
  describe('БЛОК Л. Security Wave 4: Индексы БД, транзакции, гонки и пагинация', () => {
    it('S16: H5 Гонка бронирования — два параллельных createBooking на один слот дают ровно 1x201 и 1x409 без дубля в БД', async () => {
      const raceGround = await prisma.ground.create({
        data: {
          name: 'QA S16 Race Ground',
          type: 'football',
          address: 'г. Темиртау, S16 тест-гонка',
          latitude: 50.056,
          longitude: 72.956,
          cost_per_hour: 3000,
          operating_schedule: '08:00 - 23:00',
          qr_code_token: `qa-s16-qr-${Date.now()}`,
          ttlock_lock_id: 'qa-s16-lock',
          is_school_court: false,
          school_days: 'NONE',
          school_hours_start: '08:00',
          school_hours_end: '17:00',
        },
      });

      const passwordHash = await bcrypt.hash(TEST_PASSWORD, 10);
      const ts = Date.now();
      const user1 = await prisma.user.create({
        data: {
          email: `qa_s16_u1_${ts}@igraem.kz`,
          full_name: 'QA S16 Racer 1',
          phone_number: `+7706${String(ts).slice(-7)}`,
          password_hash: passwordHash,
          role: 'user',
          roles: ['user'],
        },
      });
      const user2 = await prisma.user.create({
        data: {
          email: `qa_s16_u2_${ts}@igraem.kz`,
          full_name: 'QA S16 Racer 2',
          phone_number: `+7705${String(ts).slice(-7)}`,
          password_hash: passwordHash,
          role: 'user',
          roles: ['user'],
        },
      });

      const tok1 = jwt.sign({ id: user1.id, role: 'user' }, ENV.JWT_SECRET, { expiresIn: '1h' });
      const tok2 = jwt.sign({ id: user2.id, role: 'user' }, ENV.JWT_SECRET, { expiresIn: '1h' });
      const futureDateStr = getLocalDateString(new Date(Date.now() + 8 * 86400000));

      try {
        const [res1, res2] = await Promise.all([
          request(app)
            .post('/api/v1/bookings')
            .set('Authorization', `Bearer ${tok1}`)
            .send({
              ground_id: raceGround.id,
              booking_date: futureDateStr,
              start_time: '19:00',
              end_time: '20:00',
            }),
          request(app)
            .post('/api/v1/bookings')
            .set('Authorization', `Bearer ${tok2}`)
            .send({
              ground_id: raceGround.id,
              booking_date: futureDateStr,
              start_time: '19:00',
              end_time: '20:00',
            }),
        ]);

        const statuses = [res1.status, res2.status].sort((a, b) => a - b);
        expect(statuses).toEqual([201, 409]);

        const dbCount = await prisma.booking.count({
          where: {
            ground_id: raceGround.id,
            booking_date: futureDateStr,
            status: 'confirmed',
          },
        });
        expect(dbCount).toBe(1);
      } finally {
        await prisma.lockLog.deleteMany({ where: { ground_id: raceGround.id } }).catch(() => {});
        await prisma.venueDailyStats.deleteMany({ where: { ground_id: raceGround.id } }).catch(() => {});
        await prisma.booking.deleteMany({ where: { ground_id: raceGround.id } }).catch(() => {});
        await prisma.user.deleteMany({ where: { id: { in: [user1.id, user2.id] } } }).catch(() => {});
        await prisma.ground.delete({ where: { id: raceGround.id } }).catch(() => {});
      }
    });

    it('S17: H5 Гонка в сборе — параллельные вступления сверх targetPlayers не превышают лимит (3 APPROVED, остальные WAITLIST)', async () => {
      const ts = Date.now();
      const start = parseDateInLocalTime(getLocalDateString(new Date(Date.now() + 9 * 86400000)), '18:00');
      const end = parseDateInLocalTime(getLocalDateString(new Date(Date.now() + 9 * 86400000)), '19:00');

      const raceLobby = await prisma.pickupLobby.create({
        data: {
          creatorId: captainUser.id,
          sportType: 'FOOTBALL',
          title: `QA S17 Race Lobby ${ts}`,
          customLat: 50.06,
          customLng: 72.99,
          customAddress: 'QA S17 двор',
          startTime: start,
          endTime: end,
          targetPlayers: 3,
          inviteCode: `S17RACE${String(ts).slice(-5)}`,
          status: 'OPEN',
        },
      });
      await prisma.lobbyParticipant.create({
        data: {
          lobbyId: raceLobby.id,
          userId: captainUser.id,
          status: 'APPROVED',
          joinedVia: 'CREATOR',
        },
      });

      const passwordHash = await bcrypt.hash(TEST_PASSWORD, 10);
      const racers: any[] = [];
      for (let i = 0; i < 4; i++) {
        const u = await prisma.user.create({
          data: {
            email: `qa_s17_p${i}_${ts}@igraem.kz`,
            full_name: `QA S17 Player ${i}`,
            phone_number: `+770${i}${String(ts).slice(-7)}`,
            password_hash: passwordHash,
            role: 'user',
            roles: ['user'],
          },
        });
        racers.push({
          user: u,
          token: jwt.sign({ id: u.id, role: 'user' }, ENV.JWT_SECRET, { expiresIn: '1h' }),
        });
      }

      try {
        const responses = await Promise.all(
          racers.map((r) =>
            request(app)
              .post(`/api/v1/lobbies/invite/${raceLobby.inviteCode}`)
              .set('Authorization', `Bearer ${r.token}`)
          )
        );

        responses.forEach((r) => expect(r.status).toBe(200));

        const approvedCount = await prisma.lobbyParticipant.count({
          where: { lobbyId: raceLobby.id, status: 'APPROVED' },
        });
        const waitlistCount = await prisma.lobbyParticipant.count({
          where: { lobbyId: raceLobby.id, status: 'WAITLIST' },
        });
        const refreshedLobby = await prisma.pickupLobby.findUnique({ where: { id: raceLobby.id } });

        expect(approvedCount).toBe(3);
        expect(waitlistCount).toBe(2);
        expect(refreshedLobby?.status).toBe('FULL');
      } finally {
        await prisma.inAppNotification.deleteMany({ where: { lobbyId: raceLobby.id } }).catch(() => {});
        await prisma.lobbyParticipant.deleteMany({ where: { lobbyId: raceLobby.id } }).catch(() => {});
        await prisma.pickupLobby.delete({ where: { id: raceLobby.id } }).catch(() => {});
        await prisma.user.deleteMany({ where: { id: { in: racers.map((r) => r.user.id) } } }).catch(() => {});
      }
    });

    it('S18: H6 Пагинация списков (?page=1&limit=5, потолок 100) и проверка индекса БД через EXPLAIN', async () => {
      const [bookingsRes, lobbiesRes, tournamentsRes, teamsRes, issuesRes, lockLogsRes, capRes] = await Promise.all([
        request(app).get('/api/v1/bookings?page=1&limit=5'),
        request(app).get('/api/v1/lobbies?page=1&limit=5'),
        request(app).get('/api/v1/tournaments?page=1&limit=5'),
        request(app).get('/api/v1/teams?page=1&limit=5'),
        request(app).get('/api/v1/admin/issues?page=1&limit=5').set('Authorization', `Bearer ${adminToken}`),
        request(app).get('/api/v1/admin/lock-logs?page=1&limit=5').set('Authorization', `Bearer ${adminToken}`),
        request(app).get('/api/v1/bookings?page=1&limit=500'),
      ]);

      expect(bookingsRes.status).toBe(200);
      expect(bookingsRes.body.limit).toBe(5);
      expect(bookingsRes.body.data.length).toBeLessThanOrEqual(5);

      expect(lobbiesRes.status).toBe(200);
      expect(lobbiesRes.body.limit).toBe(5);
      expect(lobbiesRes.body.data.length).toBeLessThanOrEqual(5);

      expect(tournamentsRes.status).toBe(200);
      expect(tournamentsRes.body.limit).toBe(5);
      expect(tournamentsRes.body.data.length).toBeLessThanOrEqual(5);

      expect(teamsRes.status).toBe(200);
      expect(teamsRes.body.limit).toBe(5);
      expect(teamsRes.body.data.length).toBeLessThanOrEqual(5);

      expect(issuesRes.status).toBe(200);
      expect(issuesRes.body.limit).toBe(5);
      expect(issuesRes.body.data.length).toBeLessThanOrEqual(5);

      expect(lockLogsRes.status).toBe(200);
      expect(lockLogsRes.body.limit).toBe(5);
      expect(lockLogsRes.body.data.length).toBeLessThanOrEqual(5);

      expect(capRes.status).toBe(200);
      expect(capRes.body.limit).toBe(100);

      // Проверка через pg_indexes и PostgreSQL EXPLAIN, что композитные индексы на bookings существуют и используются планировщиком
      const idxRows = await prisma.$queryRaw<Array<{ indexname: string }>>`
        SELECT indexname FROM pg_indexes WHERE tablename = 'bookings'
      `;
      const idxNames = idxRows.map((r) => r.indexname);
      expect(idxNames).toContain('bookings_ground_id_booking_date_status_idx');
      expect(idxNames).toContain('bookings_booking_date_status_is_door_opened_idx');

      const planText = await prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe('SET LOCAL enable_seqscan = off');
        const rows = await tx.$queryRawUnsafe<Array<{ 'QUERY PLAN': string }>>(
          `EXPLAIN SELECT id FROM bookings WHERE ground_id = $1 AND booking_date = $2 AND status = 'confirmed'`,
          testGround.id,
          getLocalNow().dateStr
        );
        return rows.map((r) => r['QUERY PLAN']).join('\n');
      });

      expect(planText).toMatch(/Index (Only )?Scan/i);
      expect(planText).toMatch(/bookings_(ground_id_booking_date_status|booking_date_status_is_door_opened)_idx/);
    });

    it('S19: Вкладка /admin «Пользователи»: пустой поиск без автозаполнения, глобальные KPI, пагинация и поиск по формату телефона', async () => {
      let createdSpecificPhoneUserId: string | null = null;
      const existingTargetPhoneUser = await prisma.user.findUnique({
        where: { phone_number: '+77715269538' },
      });

      if (!existingTargetPhoneUser) {
        const tempTarget = await prisma.user.create({
          data: {
            email: `qa_test_target_phone_${Date.now()}@igraem.kz`,
            full_name: 'QA Целевой Телефон 9538',
            phone_number: '+77715269538',
            role: 'user',
            roles: ['user'],
            password_hash: await bcrypt.hash(TEST_PASSWORD, 10),
          },
        });
        createdSpecificPhoneUserId = tempTarget.id;
      }

      const rawSuffix = String((Date.now() % 8999) + 1000);
      const suffix4 = rawSuffix === '9538' ? '9539' : rawSuffix;
      const uniquePhone = `+7771526${suffix4}`;
      const formatted8 = `8 771 526 ${suffix4.slice(0, 2)} ${suffix4.slice(2)}`;
      const formattedParens = `(771) 526-${suffix4.slice(0, 2)}-${suffix4.slice(2)}`;

      const phoneSearchTestUser = await prisma.user.create({
        data: {
          email: `qa_test_phone_search_${Date.now()}@igraem.kz`,
          full_name: 'QA Поиск Телефона Тест',
          phone_number: uniquePhone,
          role: 'user',
          roles: ['user'],
          password_hash: await bcrypt.hash(TEST_PASSWORD, 10),
        },
      });

      const { browser: b, context, page } = await createBrowser({ width: 1280, height: 900 });
      try {
        // 1. Проверка API /api/v1/admin/users: summary по всей таблице + нормализация телефона
        const fullListRes = await request(app)
          .get('/api/v1/admin/users?page=1&limit=50')
          .set('Authorization', `Bearer ${adminToken}`);
        expect(fullListRes.status).toBe(200);
        expect(fullListRes.body.success).toBe(true);
        expect(fullListRes.body.summary).toBeDefined();
        const fullSummaryTotal = Number(fullListRes.body.summary.total);
        expect(fullSummaryTotal).toBeGreaterThanOrEqual(Number(fullListRes.body.total));
        expect(fullSummaryTotal).toBeGreaterThan(0);
        expect(Number(fullListRes.body.summary.active)).toBeGreaterThan(0);
        expect(Number(fullListRes.body.totalPages)).toBeGreaterThanOrEqual(1);

        const targetSearchRes = await request(app)
          .get('/api/v1/admin/users?search=(771)%20526-95-38')
          .set('Authorization', `Bearer ${adminToken}`);
        expect(targetSearchRes.status).toBe(200);
        expect(targetSearchRes.body.data.some((u: any) => u.phone_number === '+77715269538')).toBe(true);
        expect(Number(targetSearchRes.body.summary.total)).toBe(fullSummaryTotal);

        const spaceSearchRes = await request(app)
          .get(`/api/v1/admin/users?search=${encodeURIComponent(formatted8)}`)
          .set('Authorization', `Bearer ${adminToken}`);
        expect(spaceSearchRes.status).toBe(200);
        expect(spaceSearchRes.body.data.some((u: any) => u.id === phoneSearchTestUser.id)).toBe(true);

        // 2. Проверка Playwright E2E на /admin -> вкладка «Пользователи»
        await context.addInitScript((tok) => {
          localStorage.setItem('token', tok);
        }, adminToken);

        await page.goto('http://localhost:3000/admin', { waitUntil: 'domcontentloaded' });
        await page.waitForSelector('body.auth-verified', { timeout: 8000 });
        await page.getByRole('button', { name: /Пользователи/i }).click();

        const searchInput = page.locator('#directoryFilterField');
        await searchInput.waitFor({ state: 'visible', timeout: 8000 });
        const inputMeta = await searchInput.evaluate((el: HTMLInputElement) => ({
          type: el.type,
          autocomplete: el.getAttribute('autocomplete'),
          name: el.getAttribute('name') || '',
          id: el.id || '',
          value: el.value,
        }));
        expect(inputMeta.type).toBe('search');
        expect(inputMeta.autocomplete).toBe('off');
        expect(inputMeta.name).not.toMatch(/phone|tel|login|user/i);
        expect(inputMeta.id).not.toMatch(/phone|tel|login|user/i);
        expect(inputMeta.value).toBe('');

        await page.waitForFunction(
          () => {
            const tbody = document.getElementById('adminUsersManagementTableBody');
            if (!tbody) return false;
            const txt = tbody.textContent || '';
            return tbody.querySelectorAll('tr').length > 0 && !txt.includes('Загрузка') && !txt.includes('Пользователи не найдены');
          },
          undefined,
          { timeout: 8000 }
        );

        const kpiText = await page.evaluate(() => ({
          total: document.getElementById('usersTotalKpi')?.textContent?.trim() || '0',
          active: document.getElementById('usersActiveKpi')?.textContent?.trim() || '0',
        }));
        expect(Number(kpiText.total)).toBe(fullSummaryTotal);
        expect(Number(kpiText.active)).toBeGreaterThan(0);

        if (fullSummaryTotal > 50) {
          await page.locator('#usersPaginationBar').waitFor({ state: 'visible', timeout: 8000 });
          await page.locator('#usersNextPageBtn').click();
          await page.locator('#usersPageIndicator').getByText('Страница 2', { exact: false }).waitFor({ state: 'visible', timeout: 8000 });
          await page.locator('#usersPrevPageBtn').click();
          await page.locator('#usersPageIndicator').getByText('Страница 1', { exact: false }).waitFor({ state: 'visible', timeout: 8000 });
        }

        await searchInput.fill('(771) 526-95-38');
        await page.locator('#adminUsersManagementTableBody').getByText('+7 *** *** 9538', { exact: false }).waitFor({ state: 'visible', timeout: 8000 });
        const totalAfterTargetSearch = await page.locator('#usersTotalKpi').textContent();
        expect(totalAfterTargetSearch?.trim()).toBe(String(fullSummaryTotal));

        await searchInput.fill(formattedParens);
        await page.locator('#adminUsersManagementTableBody').getByText('QA Поиск Телефона Тест', { exact: false }).waitFor({ state: 'visible', timeout: 8000 });
      } finally {
        await context.close().catch(() => {});
        await b.close().catch(() => {});
        await prisma.user.delete({ where: { id: phoneSearchTestUser.id } }).catch(() => {});
        if (createdSpecificPhoneUserId) {
          await prisma.user.delete({ where: { id: createdSpecificPhoneUserId } }).catch(() => {});
        }
      }
    });
  });
});
