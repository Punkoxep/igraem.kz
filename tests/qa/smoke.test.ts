/**
 * @file smoke.test.ts
 * @description Автоматизированные smoke-тесты регрессионной проверки ключевых модулей платформы igraem.kz.
 * 
 * Проверяемые модули:
 * 1. Health & Grounds: доступность площадок и валидность геоданных
 * 2. Events & Tournaments: доступность модуля официальных мероприятий
 * 3. Bookings & TTLock: доступность слотов, статусов замков и валидация авторизации
 * 4. Matchmaking (Pickup Lobbies): доступность сборов игроков и корректность структуры данных
 * 5. Prisma Schema Integrity: проверка подключения к PostgreSQL и целостности моделей данных
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import app from '../../src/app';
import { prisma } from '../../src/config/prisma';
import { sanitizeAndValidateInput } from '../../src/utils/sanitize';

describe('QA Smoke Tests: Regression & Platform Integrity (igraem.kz)', () => {
  beforeAll(async () => {
    // Убедимся, что Prisma Client успешно подключен к базе данных
    await prisma.$connect();
  });

  afterAll(async () => {
    // Корректно закрываем соединение после выполнения всех тестов
    await prisma.$disconnect();
  });

  // ==========================================================
  // 1. Health & Grounds Module
  // ==========================================================
  describe('1. Health & Grounds Module', () => {
    it('GET /api/grounds should return 200 and an array of sports grounds', async () => {
      const response = await request(app).get('/api/grounds');

      expect(response.status).toBe(200);
      expect(response.body).toHaveProperty('success', true);
      expect(Array.isArray(response.body.data)).toBe(true);

      if (response.body.data.length > 0) {
        const firstGround = response.body.data[0];
        expect(firstGround).toHaveProperty('id');
        expect(firstGround).toHaveProperty('name');
        expect(firstGround).toHaveProperty('latitude');
        expect(firstGround).toHaveProperty('longitude');
        expect(firstGround).toHaveProperty('type');
      }
    });

    it('GET /api/v1/grounds should also be accessible via v1 prefix', async () => {
      const response = await request(app).get('/api/v1/grounds');

      expect(response.status).toBe(200);
      expect(response.body).toHaveProperty('success', true);
      expect(Array.isArray(response.body.data)).toBe(true);
    });

    it('GET /api/grounds/available should return available courts for booking', async () => {
      const response = await request(app).get('/api/grounds/available');

      expect(response.status).toBe(200);
      expect(response.body).toHaveProperty('success', true);
      expect(Array.isArray(response.body.data)).toBe(true);
    });
  });

  // ==========================================================
  // 2. Events & Tournaments Module
  // ==========================================================
  describe('2. Events & Tournaments Module', () => {
    it('GET /api/events should return 200 and list of approved tournaments', async () => {
      const response = await request(app).get('/api/events');

      expect(response.status).toBe(200);
      expect(response.body).toHaveProperty('success', true);
      expect(Array.isArray(response.body.data)).toBe(true);
    });

    it('GET /api/v1/events/approved should return 200 and confirm events module integrity', async () => {
      const response = await request(app).get('/api/v1/events/approved');

      expect(response.status).toBe(200);
      expect(response.body).toHaveProperty('success', true);
      expect(Array.isArray(response.body.data)).toBe(true);
    });

    it('POST /api/events/apply without auth should return 401 Unauthorized', async () => {
      const response = await request(app)
        .post('/api/events/apply')
        .send({ title: 'Тестовый турнир без авторизации' });

      expect(response.status).toBe(401);
      expect(response.body).toHaveProperty('success', false);
    });
  });

  // ==========================================================
  // 3. Bookings & TTLock Access Module
  // ==========================================================
  describe('3. Bookings & TTLock Access Module', () => {
    it('GET /api/bookings/occupied should return 200 and list of occupied slots', async () => {
      const response = await request(app).get('/api/bookings/occupied');

      expect(response.status).toBe(200);
      expect(response.body).toHaveProperty('success', true);
      expect(Array.isArray(response.body.data)).toBe(true);
    });

    it('GET /api/locks/status should return 200 and lock hardware status data', async () => {
      const response = await request(app).get('/api/locks/status');

      expect(response.status).toBe(200);
      expect(response.body).toHaveProperty('success', true);
      expect(response.body.data).toBeDefined();
    });

    it('POST /api/locks/open without auth token should return 401 Unauthorized', async () => {
      const response = await request(app)
        .post('/api/locks/open')
        .send({ ground_id: 'some-ground-id' });

      expect(response.status).toBe(401);
      expect(response.body).toHaveProperty('success', false);
    });

    it('GET /api/locks/active-access without auth should return 401 Unauthorized', async () => {
      const response = await request(app).get('/api/locks/active-access');

      expect(response.status).toBe(401);
      expect(response.body).toHaveProperty('success', false);
    });
  });

  // ==========================================================
  // 4. Matchmaking (Pickup Lobbies) Module
  // ==========================================================
  describe('4. Matchmaking (Pickup Lobbies) Module', () => {
    it('GET /api/lobbies should return 200 and an array of lobbies', async () => {
      const response = await request(app).get('/api/lobbies');

      expect(response.status).toBe(200);
      expect(response.body).toHaveProperty('success', true);
      expect(Array.isArray(response.body.data)).toBe(true);
      expect(response.body).toHaveProperty('count');
    });

    it('GET /api/lobbies?sportType=football should filter lobbies by sport', async () => {
      const response = await request(app).get('/api/lobbies?sportType=football');

      expect(response.status).toBe(200);
      expect(response.body).toHaveProperty('success', true);
      expect(Array.isArray(response.body.data)).toBe(true);
      // Все возвращенные элементы должны иметь sportType === 'football' (в любом регистре)
      response.body.data.forEach((lobby: any) => {
        expect(lobby.sportType.toLowerCase()).toBe('football');
      });
    });

    it('POST /api/lobbies without auth should return 401 Unauthorized', async () => {
      const response = await request(app)
        .post('/api/lobbies')
        .send({
          sportType: 'football',
          title: 'Попытка создания лобби без токена',
          skillLevel: 'AMATEUR',
          targetPlayers: 10,
        });

      expect(response.status).toBe(401);
      expect(response.body).toHaveProperty('success', false);
    });

    it('sanitizeAndValidateInput should block SQL injection patterns', () => {
      const res = sanitizeAndValidateInput("SELECT * FROM users WHERE password = '123'", {
        fieldName: 'Название сбора',
        required: true,
      });
      expect(res.isValid).toBe(false);
      expect(res.error).toContain('недопустимые символы');
    });

    it('sanitizeAndValidateInput should block HTML/XSS injection patterns', () => {
      const res = sanitizeAndValidateInput("<script>alert('xss')</script>", {
        fieldName: 'Название сбора',
        required: true,
      });
      expect(res.isValid).toBe(false);
      expect(res.error).toContain('недопустимые символы');
    });

    it('sanitizeAndValidateInput should validate length constraints', () => {
      const shortRes = sanitizeAndValidateInput('ab', {
        fieldName: 'Название сбора',
        minLength: 3,
        maxLength: 80,
      });
      expect(shortRes.isValid).toBe(false);

      const validRes = sanitizeAndValidateInput('Играем в футбол в воскресенье', {
        fieldName: 'Название сбора',
        minLength: 3,
        maxLength: 80,
      });
      expect(validRes.isValid).toBe(true);
      expect(validRes.sanitized).toBe('Играем в футбол в воскресенье');
    });
  });

  // ==========================================================
  // 5. Prisma Schema & Database Integrity
  // ==========================================================
  describe('5. Prisma Schema & Database Integrity', () => {
    it('PostgreSQL connection should execute raw SQL query', async () => {
      const result = await prisma.$queryRaw`SELECT 1 as is_alive`;
      expect(result).toBeDefined();
      expect(Array.isArray(result)).toBe(true);
      expect((result as any)[0].is_alive).toBe(1);
    });

    it('User table should be queryable', async () => {
      const count = await prisma.user.count();
      expect(typeof count).toBe('number');
      expect(count).toBeGreaterThanOrEqual(0);
    });

    it('Ground table should be queryable', async () => {
      const count = await prisma.ground.count();
      expect(typeof count).toBe('number');
      expect(count).toBeGreaterThanOrEqual(0);
    });

    it('Booking table should be queryable', async () => {
      const count = await prisma.booking.count();
      expect(typeof count).toBe('number');
      expect(count).toBeGreaterThanOrEqual(0);
    });

    it('Event table should be queryable', async () => {
      const count = await prisma.event.count();
      expect(typeof count).toBe('number');
      expect(count).toBeGreaterThanOrEqual(0);
    });

    it('PickupLobby, LobbyParticipant, LobbyMessage, InAppNotification tables should be queryable', async () => {
      const [lobbiesCount, participantsCount, messagesCount, notifCount] = await Promise.all([
        prisma.pickupLobby.count(),
        prisma.lobbyParticipant.count(),
        prisma.lobbyMessage.count(),
        prisma.inAppNotification.count(),
      ]);

      expect(typeof lobbiesCount).toBe('number');
      expect(typeof participantsCount).toBe('number');
      expect(typeof messagesCount).toBe('number');
      expect(typeof notifCount).toBe('number');
    });
  });

  // ==========================================================
  // 6. Admin RBAC & Route Security
  // ==========================================================
  describe('6. Admin RBAC & Route Security', () => {
    it('GET /api/v1/admin/events without token should return 401 Unauthorized', async () => {
      const response = await request(app).get('/api/v1/admin/events');
      expect(response.status).toBe(401);
      expect(response.body).toHaveProperty('success', false);
    });

    it('GET /api/v1/admin/stats without token should return 401 Unauthorized', async () => {
      const response = await request(app).get('/api/v1/admin/stats');
      expect(response.status).toBe(401);
      expect(response.body).toHaveProperty('success', false);
    });

    it('POST /api/v1/admin/bookings/test/cancel without token should return 401 Unauthorized', async () => {
      const response = await request(app).post('/api/v1/admin/bookings/test/cancel');
      expect(response.status).toBe(401);
      expect(response.body).toHaveProperty('success', false);
    });
  });
});
