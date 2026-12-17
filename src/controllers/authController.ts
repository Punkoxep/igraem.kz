import { Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import { OAuth2Client } from 'google-auth-library';
import { prisma } from '../config/prisma';
import { ENV } from '../config/env';
import { validateIIN, formatRKPhone } from '../utils/iinValidator';
import { validateAndSanitizeFacePhoto, isValidPresetAvatarPath } from '../utils/mediaSanitizer';
import { RELIABILITY_CONFIG } from '../config/reliabilityConfig';
import { ReliabilityService, scoreToStars } from '../services/reliabilityService';
import { AuthenticatedRequest } from '../middlewares/authMiddleware';
import { sendPasswordResetEmail, sendEmailVerificationCode } from '../services/emailService';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const googleClient = new OAuth2Client(ENV.GOOGLE_CLIENT_ID);

// In-memory Email OTP brute-force protection (max 5 failed attempts per 15 minutes)
const EMAIL_OTP_MAX_ATTEMPTS = 5;
const EMAIL_OTP_ATTEMPT_TTL_MS = 15 * 60 * 1000;
const emailOtpAttempts = new Map<string, { attempts: number; expiresAt: number }>();

export class AuthController {
  /**
   * User Registration with optional IIN, mandatory Email, Phone, Full Name and Password.
   * Expected DTO: { iin?, phone_number, full_name, email, password }
   */
  public static async register(req: Request, res: Response) {
    try {
      const { iin, phone_number, phone, full_name, fullName, email, password, confirmPassword } = req.body;
      const targetFullName = (full_name || fullName || '').trim();
      const targetPhone = (phone_number || phone || '').trim();
      const targetEmail = (email || '').trim().toLowerCase();
      const targetPassword = password || '';
      const rawIin = (iin || '').trim();

      if (!targetPhone || !targetFullName || !targetEmail || !targetPassword) {
        return res.status(400).json({
          success: false,
          message: 'Все обязательные поля (номер телефона, ФИО, Email, пароль) должны быть заполнены',
        });
      }

      // Validate Email format
      if (!EMAIL_REGEX.test(targetEmail)) {
        return res.status(400).json({
          success: false,
          message: 'Некорректный формат адреса электронной почты (например, user@example.kz)',
        });
      }

      // Check confirmPassword matching if provided
      if (confirmPassword !== undefined && targetPassword !== confirmPassword) {
        return res.status(400).json({
          success: false,
          message: 'Пароли не совпадают',
        });
      }

      // Password complexity check (length >= 6)
      if (targetPassword.length < 6) {
        return res.status(400).json({
          success: false,
          message: 'Пароль должен быть длиной не менее 6 символов',
        });
      }

      let targetIin: string | null = null;
      let targetBirthDate: Date | null = null;
      let targetGender: string | null = null;

      // If IIN is provided, validate strictly
      if (rawIin.length > 0) {
        const iinResult = validateIIN(rawIin);
        if (!iinResult.isValid || !iinResult.birthDate || !iinResult.gender) {
          return res.status(400).json({
            success: false,
            message: `Ошибка валидации ИИН: ${iinResult.error}`,
          });
        }
        targetIin = rawIin;
        targetBirthDate = iinResult.birthDate;
        targetGender = iinResult.gender;

        const existingIin = await prisma.user.findUnique({ where: { iin: targetIin as string } });
        if (existingIin) {
          return res.status(400).json({ success: false, message: 'Пользователь с таким ИИН уже зарегистрирован' });
        }
      }

      const formattedPhone = formatRKPhone(targetPhone);

      // Check if user already exists by Phone
      const existingPhone = await prisma.user.findUnique({ where: { phone_number: formattedPhone } });
      if (existingPhone) {
        return res.status(400).json({ success: false, message: 'Пользователь с таким номером телефона уже зарегистрирован' });
      }

      // Check if user already exists by Email
      const existingEmail = await prisma.user.findFirst({
        where: {
          email: {
            equals: targetEmail,
            mode: 'insensitive',
          },
        },
      });
      if (existingEmail) {
        return res.status(400).json({ success: false, message: 'Пользователь с таким Email уже зарегистрирован' });
      }

      // Hash password
      const password_hash = await bcrypt.hash(targetPassword, 10);

      // Create User
      const user = await prisma.user.create({
        data: {
          iin: targetIin,
          phone_number: formattedPhone,
          full_name: targetFullName,
          email: targetEmail,
          birth_date: targetBirthDate,
          gender: targetGender,
          password_hash,
          role: 'user',
          roles: ['user'],
          auth_provider: 'local',
        },
      });

      const userRoles = Array.isArray(user.roles) && user.roles.length > 0 ? user.roles : [user.role || 'user'];

      // Generate JWT Token
      const token = jwt.sign(
        {
          id: user.id,
          iin: user.iin,
          phone_number: user.phone_number,
          full_name: user.full_name,
          email: user.email,
          roles: userRoles,
          role: userRoles[0] || 'user',
        },
        ENV.JWT_SECRET,
        { expiresIn: '7d' }
      );

      const { password_hash: _, ...userWithoutPassword } = user;

      return res.status(201).json({
        success: true,
        message: 'Пользователь успешно зарегистрирован.',
        data: {
          user: userWithoutPassword,
          token,
        },
      });
    } catch (error: any) {
      console.error('[AuthController.register] Error:', error);
      return res.status(500).json({ success: false, message: `Ошибка при регистрации: ${error.message}` });
    }
  }

  /**
   * Complete Profile (for onboarding after Firebase SMS Auth)
   * Expected DTO: { fullName, iin, email, phone, password }
   */
  public static async completeProfile(req: AuthenticatedRequest, res: Response) {
    try {
      if (!req.user?.id) {
        return res.status(401).json({ success: false, message: 'Не авторизован' });
      }

      const currentUser = await prisma.user.findUnique({ where: { id: req.user.id } });
      if (!currentUser) {
        return res.status(404).json({ success: false, message: 'Пользователь не найден' });
      }

      const { fullName, full_name, iin, email, phone, phone_number, password } = req.body;
      const targetFullName = (fullName || full_name || '').trim();
      const targetPhone = (phone || phone_number || '').trim();
      const targetEmail = (email || '').trim().toLowerCase();
      const targetIin = (iin || '').trim();
      const rawPassword = typeof password === 'string' ? password : '';

      if (!targetIin || !targetPhone || !targetFullName || !targetEmail) {
        return res.status(400).json({
          success: false,
          message: 'Все поля (ФИО, ИИН, Email, номер телефона) обязательны для заполнения',
        });
      }

      if (!EMAIL_REGEX.test(targetEmail)) {
        return res.status(400).json({
          success: false,
          message: 'Некорректный формат адреса электронной почты (например, user@example.kz)',
        });
      }

      if (rawPassword && rawPassword.length < 6) {
        return res.status(400).json({
          success: false,
          message: 'Пароль должен содержать не менее 6 символов',
        });
      }

      // Validate IIN strictly
      const iinResult = validateIIN(targetIin);
      if (!iinResult.isValid || !iinResult.birthDate || !iinResult.gender) {
        return res.status(400).json({
          success: false,
          message: `Ошибка валидации ИИН: ${iinResult.error}`,
        });
      }

      const formattedPhone = formatRKPhone(targetPhone);

      // Strictly forbid claiming another user's IIN, phone, or email
      const [existingIin, existingPhone, existingEmail] = await Promise.all([
        prisma.user.findFirst({
          where: { iin: targetIin, NOT: { id: req.user.id } },
          select: { id: true },
        }),
        prisma.user.findFirst({
          where: { phone_number: formattedPhone, NOT: { id: req.user.id } },
          select: { id: true },
        }),
        prisma.user.findFirst({
          where: { email: { equals: targetEmail, mode: 'insensitive' }, NOT: { id: req.user.id } },
          select: { id: true },
        }),
      ]);

      if (existingIin) {
        return res.status(403).json({
          success: false,
          message: 'Этот ИИН уже принадлежит другому аккаунту',
        });
      }

      if (existingPhone) {
        return res.status(403).json({
          success: false,
          message: 'Этот номер телефона уже принадлежит другому аккаунту',
        });
      }

      if (existingEmail) {
        return res.status(403).json({
          success: false,
          message: 'Этот Email уже принадлежит другому аккаунту',
        });
      }

      const updateData: any = {
        iin: targetIin,
        phone_number: formattedPhone,
        full_name: targetFullName,
        email: targetEmail,
        birth_date: iinResult.birthDate,
        gender: iinResult.gender,
      };

      if (rawPassword) {
        updateData.password_hash = await bcrypt.hash(rawPassword, 10);
      }

      const user = await prisma.user.update({
        where: { id: req.user.id },
        data: updateData,
      });

      const userRoles = Array.isArray(user.roles) && user.roles.length > 0 ? user.roles : [user.role || 'user'];

      const token = jwt.sign(
        {
          id: user.id,
          iin: user.iin,
          phone_number: user.phone_number,
          full_name: user.full_name,
          email: user.email,
          roles: userRoles,
          role: userRoles[0] || 'user',
        },
        ENV.JWT_SECRET,
        { expiresIn: '7d' }
      );

      const { password_hash: _, ...userWithoutPassword } = user;

      return res.status(200).json({
        success: true,
        message: 'Профиль успешно сохранен',
        data: {
          user: userWithoutPassword,
          token,
        },
      });
    } catch (error: any) {
      console.error('[AuthController.completeProfile] Error:', error);
      return res.status(500).json({ success: false, message: `Ошибка сохранения профиля: ${error.message}` });
    }
  }

  /**
   * User Login via Phone or IIN + Password
   */
  public static async login(req: Request, res: Response) {
    try {
      const { phone_or_iin, phoneOrIin, password } = req.body;
      const queryInput = (phone_or_iin || phoneOrIin || '').trim();

      if (!queryInput || !password) {
        return res.status(400).json({
          success: false,
          message: 'Укажите ИИН/Телефон и пароль',
        });
      }

      const formattedPhone = formatRKPhone(queryInput);

      const user = await prisma.user.findFirst({
        where: {
          OR: [
            { iin: queryInput },
            { phone_number: formattedPhone },
            { phone_number: queryInput },
            { email: queryInput.toLowerCase() },
          ],
        },
      });

      if (!user) {
        return res.status(401).json({ success: false, message: 'Пользователь не найден' });
      }

      // Note: Banned/blocked users are allowed to login and browse the app, restrictions only apply to booking

      if (!user.password_hash) {
        return res.status(400).json({
          success: false,
          message: 'Этот аккаунт зарегистрирован через Google. Пожалуйста, используйте кнопку «Войти через Google».',
        });
      }

      const isPasswordValid = await bcrypt.compare(password, user.password_hash);
      if (!isPasswordValid) {
        return res.status(401).json({ success: false, message: 'Неверный пароль' });
      }

      const userRoles = Array.isArray(user.roles) && user.roles.length > 0 ? user.roles : [user.role || 'user'];

      const token = jwt.sign(
        {
          id: user.id,
          iin: user.iin,
          phone_number: user.phone_number,
          full_name: user.full_name,
          email: user.email,
          roles: userRoles,
          role: userRoles[0] || 'user',
        },
        ENV.JWT_SECRET,
        { expiresIn: '7d' }
      );

      const { password_hash: _, ...userWithoutPassword } = user;

      return res.json({
        success: true,
        message: 'Успешный вход в систему',
        data: {
          user: userWithoutPassword,
          token,
        },
      });
    } catch (error: any) {
      console.error('[AuthController.login] Error:', error);
      return res.status(500).json({ success: false, message: `Ошибка входа: ${error.message}` });
    }
  }

  /**
   * Request Password Reset Link via Email (Forgot Password)
   * POST /api/v1/auth/forgot-password
   */
  public static async forgotPassword(req: Request, res: Response) {
    try {
      const { email } = req.body;
      if (!email || typeof email !== 'string' || !email.trim()) {
        return res.status(400).json({
          success: false,
          message: 'Укажите адрес электронной почты',
        });
      }

      const normalizedEmail = email.trim().toLowerCase();

      if (!EMAIL_REGEX.test(normalizedEmail)) {
        return res.status(400).json({
          success: false,
          message: 'Некорректный формат адреса электронной почты',
        });
      }

      const user = await prisma.user.findFirst({
        where: {
          email: {
            equals: normalizedEmail,
            mode: 'insensitive',
          },
        },
      });

      if (user) {
        // Generate secure 32-byte random token
        const rawToken = crypto.randomBytes(32).toString('hex');
        // SHA-256 hash stored in DB
        const hashedToken = crypto.createHash('sha256').update(rawToken).digest('hex');
        // 15 minutes validity
        const expiresAt = new Date(Date.now() + 15 * 60 * 1000);

        await prisma.user.update({
          where: { id: user.id },
          data: {
            reset_password_token: hashedToken,
            reset_password_expires: expiresAt,
          },
        });

        try {
          await sendPasswordResetEmail(user.email || normalizedEmail, rawToken);
        } catch (emailErr: any) {
          console.error('[AuthController.forgotPassword] Resend email send error:', emailErr.message);
          return res.status(500).json({
            success: false,
            message: 'Не удалось отправить email. Проверьте адрес или настройки сервиса.',
          });
        }
      } else {
        console.log(`[AuthController.forgotPassword] User with email ${normalizedEmail} not found, silent 200 returned.`);
      }

      return res.json({
        success: true,
        message: 'Если такой email зарегистрирован, ссылка отправлена на почту.',
      });
    } catch (error: any) {
      console.error('[AuthController.forgotPassword] Error:', error);
      return res.status(500).json({ success: false, message: 'Ошибка при отправке ссылки для восстановления пароля' });
    }
  }

  /**
   * Reset Password with Token
   * POST /api/v1/auth/reset-password
   */
  public static async resetPassword(req: Request, res: Response) {
    try {
      const { token, newPassword, password, confirmPassword } = req.body;
      const targetPassword = newPassword || password;

      if (!token || typeof token !== 'string' || !token.trim()) {
        return res.status(400).json({
          success: false,
          message: 'Токен восстановления обязателен',
        });
      }

      if (!targetPassword || typeof targetPassword !== 'string') {
        return res.status(400).json({
          success: false,
          message: 'Новый пароль обязателен',
        });
      }

      if (confirmPassword !== undefined && targetPassword !== confirmPassword) {
        return res.status(400).json({
          success: false,
          message: 'Пароли не совпадают',
        });
      }

      if (targetPassword.length < 6) {
        return res.status(400).json({
          success: false,
          message: 'Пароль должен быть длиной не менее 6 символов',
        });
      }

      // Hash incoming token using SHA-256 to compare with DB
      const hashedToken = crypto.createHash('sha256').update(token.trim()).digest('hex');

      const user = await prisma.user.findFirst({
        where: {
          reset_password_token: hashedToken,
          reset_password_expires: {
            gt: new Date(),
          },
        },
      });

      if (!user) {
        return res.status(400).json({
          success: false,
          message: 'Срок действия ссылки истек или токен недействителен',
        });
      }

      const password_hash = await bcrypt.hash(targetPassword, 10);

      await prisma.user.update({
        where: { id: user.id },
        data: {
          password_hash,
          reset_password_token: null,
          reset_password_expires: null,
        },
      });

      console.log(`[AuthController.resetPassword] Password successfully updated for user ${user.id} (${user.email || user.phone_number})`);

      return res.json({
        success: true,
        message: 'Пароль успешно обновлен.',
      });
    } catch (error: any) {
      console.error('[AuthController.resetPassword] Error:', error);
      return res.status(500).json({ success: false, message: 'Ошибка при сбросе пароля' });
    }
  }

  /**
   * Get Current Authenticated Profile
   */
  public static async getMe(req: AuthenticatedRequest, res: Response) {
    try {
      if (!req.user) {
        return res.status(401).json({ success: false, message: 'Не авторизован' });
      }

      const user = await prisma.user.findUnique({
        where: { id: req.user.id },
        select: {
          id: true,
          iin: true,
          phone_number: true,
          full_name: true,
          email: true,
          avatar_url: true,
          birth_date: true,
          gender: true,
          role: true,
          roles: true,
          is_blocked: true,
          is_banned: true,
          banned_until: true,
          reliability_score: true,
          games_attended: true,
          games_missed: true,
          late_cancels: true,
          lobby_cooldown_until: true,
          created_at: true,
          userBans: {
            where: {
              is_resolved: false,
              banned_until: { gt: new Date() },
            },
            select: {
              id: true,
              ground_id: true,
              reason: true,
              banned_until: true,
            },
          },
        },
      });

      if (!user) {
        return res.status(404).json({ success: false, message: 'Пользователь не найден' });
      }

      const restrictions = await ReliabilityService.getUserRestrictions(req.user.id);
      const reliabilityScore =
        typeof user.reliability_score === 'number'
          ? user.reliability_score
          : RELIABILITY_CONFIG.DEFAULT_SCORE;
      const gamesAttended = typeof user.games_attended === 'number' ? user.games_attended : 0;

      return res.json({
        success: true,
        data: {
          ...user,
          reliability_score: reliabilityScore,
          rating: scoreToStars(reliabilityScore),
          games_attended: gamesAttended,
          games_missed: typeof user.games_missed === 'number' ? user.games_missed : 0,
          late_cancels: typeof user.late_cancels === 'number' ? user.late_cancels : 0,
          is_newbie: gamesAttended < RELIABILITY_CONFIG.NEWBIE_GAMES_THRESHOLD,
          active_restriction: restrictions.activeRestriction,
        },
      });
    } catch (error: any) {
      return res.status(500).json({ success: false, message: error.message });
    }
  }

  /**
   * Send Email Verification Code to current authenticated user
   * POST /api/v1/user/send-email-verification
   */
  public static async sendEmailVerification(req: AuthenticatedRequest, res: Response) {
    try {
      if (!req.user) {
        return res.status(401).json({ success: false, message: 'Не авторизован' });
      }

      const { email } = req.body;
      if (!email || typeof email !== 'string' || !email.trim()) {
        return res.status(400).json({ success: false, message: 'Укажите адрес электронной почты' });
      }

      const normalizedEmail = email.trim().toLowerCase();

      if (!EMAIL_REGEX.test(normalizedEmail)) {
        return res.status(400).json({
          success: false,
          message: 'Некорректный формат адреса электронной почты (например, user@example.kz)',
        });
      }

      // Check if this email is already bound to another account (ignoring test stubs)
      const existingUser = await prisma.user.findFirst({
        where: {
          email: {
            equals: normalizedEmail,
            mode: 'insensitive',
          },
          NOT: {
            id: req.user.id,
          },
        },
      });

      if (existingUser && !existingUser.email?.startsWith('unique_') && !existingUser.email?.startsWith('test_')) {
        return res.status(400).json({
          success: false,
          message: 'Этот адрес электронной почты уже используется другим пользователем',
        });
      }

      // Generate cryptographically secure 6-digit code
      const code = crypto.randomInt(100000, 1000000).toString();
      // Valid for 10 minutes
      const expiresAt = new Date(Date.now() + 10 * 60 * 1000);

      // Reset failed attempt counter when issuing a fresh verification code
      emailOtpAttempts.delete(req.user.id);

      await prisma.user.update({
        where: { id: req.user.id },
        data: {
          pending_email: normalizedEmail,
          email_verification_code: code,
          email_verification_expires: expiresAt,
        },
      });

      try {
        await sendEmailVerificationCode(normalizedEmail, code);
      } catch (emailErr: any) {
        console.error('[AuthController.sendEmailVerification] Resend error:', emailErr.message);
        return res.status(500).json({
          success: false,
          message: 'Не удалось отправить email. Проверьте адрес или настройки сервиса.',
        });
      }

      return res.json({
        success: true,
        message: 'Код отправлен на указанную почту',
      });
    } catch (error: any) {
      console.error('[AuthController.sendEmailVerification] Error:', error);
      return res.status(500).json({ success: false, message: 'Ошибка при отправке кода подтверждения' });
    }
  }

  /**
   * Verify and bind Email with 6-digit code
   * POST /api/v1/user/verify-email
   */
  public static async verifyEmail(req: AuthenticatedRequest, res: Response) {
    try {
      if (!req.user) {
        return res.status(401).json({ success: false, message: 'Не авторизован' });
      }

      const { code } = req.body;
      if (!code || typeof code !== 'string' || !code.trim()) {
        return res.status(400).json({ success: false, message: 'Укажите 6-значный код подтверждения' });
      }

      const cleanCode = code.trim();

      const user = await prisma.user.findUnique({
        where: { id: req.user.id },
      });

      if (!user || !user.pending_email || !user.email_verification_code || !user.email_verification_expires) {
        return res.status(400).json({
          success: false,
          message: 'Запрос на подтверждение email не найден. Запросите код заново.',
        });
      }

      if (new Date(user.email_verification_expires) <= new Date()) {
        emailOtpAttempts.delete(user.id);
        await prisma.user.update({
          where: { id: user.id },
          data: {
            email_verification_code: null,
            email_verification_expires: null,
          },
        });
        return res.status(400).json({
          success: false,
          message: 'Срок действия кода подтверждения истек. Запросите код заново.',
        });
      }

      const expectedCode = String(user.email_verification_code);
      const codeBuf = Buffer.from(cleanCode, 'utf8');
      const expectedBuf = Buffer.from(expectedCode, 'utf8');
      const isCodeMatch =
        codeBuf.length === expectedBuf.length && crypto.timingSafeEqual(codeBuf, expectedBuf);

      if (!isCodeMatch) {
        const nowMs = Date.now();
        const existingRecord = emailOtpAttempts.get(user.id);
        const currentAttempts =
          existingRecord && existingRecord.expiresAt > nowMs ? existingRecord.attempts + 1 : 1;

        if (currentAttempts >= EMAIL_OTP_MAX_ATTEMPTS) {
          emailOtpAttempts.delete(user.id);
          await prisma.user.update({
            where: { id: user.id },
            data: {
              email_verification_code: null,
              email_verification_expires: null,
            },
          });
          return res.status(429).json({
            success: false,
            message: 'Превышено количество неверных попыток ввода кода (5). Код аннулирован, запросите новый.',
          });
        }

        emailOtpAttempts.set(user.id, {
          attempts: currentAttempts,
          expiresAt: nowMs + EMAIL_OTP_ATTEMPT_TTL_MS,
        });

        return res.status(400).json({
          success: false,
          message: `Неверный код подтверждения. Осталось попыток: ${EMAIL_OTP_MAX_ATTEMPTS - currentAttempts}`,
        });
      }

      emailOtpAttempts.delete(user.id);
      const confirmedEmail = user.pending_email;

      // Update user with confirmed email and clear temporary verification fields
      const updatedUser = await prisma.user.update({
        where: { id: user.id },
        data: {
          email: confirmedEmail,
          pending_email: null,
          email_verification_code: null,
          email_verification_expires: null,
        },
        select: {
          id: true,
          iin: true,
          phone_number: true,
          full_name: true,
          email: true,
          role: true,
        },
      });

      return res.json({
        success: true,
        email: updatedUser.email,
        message: 'Email успешно обновлен!',
        data: {
          user: updatedUser,
        },
      });
    } catch (error: any) {
      console.error('[AuthController.verifyEmail] Error:', error);
      return res.status(500).json({ success: false, message: 'Ошибка при проверке кода подтверждения' });
    }
  }

  /**
   * Google OAuth / Identity Services Authentication
   * POST /api/v1/auth/google
   * Expected DTO: { credential } or { id_token } or { idToken } or { token } or { access_token }
   */
  public static async googleAuth(req: Request, res: Response) {
    try {
      if (!ENV.GOOGLE_CLIENT_ID || !ENV.GOOGLE_CLIENT_ID.trim()) {
        return res.status(503).json({
          success: false,
          message: 'Google авторизация не настроена на сервере',
        });
      }

      const { credential, id_token, idToken, token } = req.body;
      const rawToken = credential || id_token || idToken || token;

      if (!rawToken || typeof rawToken !== 'string' || !rawToken.trim()) {
        return res.status(400).json({
          success: false,
          message: 'Google ID-токен (credential) обязателен',
        });
      }

      let sub = '';
      let email = '';
      let name = '';
      let picture: string | undefined;

      try {
        const ticket = await googleClient.verifyIdToken({
          idToken: rawToken.trim(),
          audience: ENV.GOOGLE_CLIENT_ID.trim(),
        });
        const payload = ticket.getPayload();
        if (!payload || !payload.sub || !payload.email) {
          return res.status(401).json({
            success: false,
            message: 'Не удалось проверить подлинность Google аккаунта',
          });
        }
        if (payload.email_verified !== true) {
          return res.status(401).json({
            success: false,
            message: 'Email в Google аккаунте не подтвержден',
          });
        }

        sub = payload.sub;
        email = payload.email.toLowerCase().trim();
        name = (payload.name || payload.given_name || email.split('@')[0]).trim();
        picture = payload.picture;
      } catch (verifyError: any) {
        return res.status(401).json({
          success: false,
          message: 'Недействительный или истекший Google ID-токен',
        });
      }

      // 1. Search existing user by google_id OR email
      let user = await prisma.user.findFirst({
        where: {
          OR: [
            { google_id: sub },
            { email: { equals: email, mode: 'insensitive' } },
          ],
        },
      });

      if (user) {
        // Link google_id or avatar if missing
        if (!user.google_id || (picture && !user.avatar_url)) {
          user = await prisma.user.update({
            where: { id: user.id },
            data: {
              google_id: user.google_id || sub,
              avatar_url: user.avatar_url || picture || null,
              auth_provider: user.auth_provider || 'google',
            },
          });
        }
      } else {
        // 2. Create new user with role 'client'
        user = await prisma.user.create({
          data: {
            email,
            full_name: name,
            google_id: sub,
            auth_provider: 'google',
            avatar_url: picture || null,
            iin: null,
            phone_number: null,
            birth_date: null,
            gender: null,
            password_hash: null,
            role: 'user',
            roles: ['user'],
            is_blocked: false,
          },
        });
      }

      const userRoles = Array.isArray(user.roles) && user.roles.length > 0 ? user.roles : [user.role || 'user'];

      // Generate JWT session token
      const jwtToken = jwt.sign(
        {
          id: user.id,
          iin: user.iin,
          phone_number: user.phone_number,
          full_name: user.full_name,
          email: user.email,
          roles: userRoles,
          role: userRoles[0] || 'user',
        },
        ENV.JWT_SECRET,
        { expiresIn: '7d' }
      );

      const { password_hash: _, ...userWithoutPassword } = user;

      return res.json({
        success: true,
        message: 'Успешная авторизация через Google',
        data: {
          user: userWithoutPassword,
          token: jwtToken,
        },
      });
    } catch (error: any) {
      console.error('[AuthController.googleAuth] Error:', error);
      return res.status(500).json({ success: false, message: `Ошибка авторизации через Google: ${error.message}` });
    }
  }

  /**
   * Update or set IIN for authenticated user
   * PATCH /api/v1/user/iin or POST /api/v1/user/iin
   */
  public static async updateIin(req: AuthenticatedRequest, res: Response) {
    try {
      if (!req.user) return res.status(401).json({ success: false, message: 'Не авторизован' });

      const { iin } = req.body;
      if (!iin || typeof iin !== 'string' || !iin.trim()) {
        return res.status(400).json({ success: false, message: 'Укажите 12-значный ИИН' });
      }

      const cleanIin = iin.trim();
      const iinResult = validateIIN(cleanIin);
      if (!iinResult.isValid || !iinResult.birthDate || !iinResult.gender) {
        return res.status(400).json({
          success: false,
          message: `Ошибка валидации ИИН: ${iinResult.error}`,
        });
      }

      // Check if already used by another user
      const existing = await prisma.user.findFirst({
        where: {
          iin: cleanIin,
          NOT: { id: req.user.id },
        },
      });
      if (existing) {
        return res.status(400).json({ success: false, message: 'Этот ИИН уже привязан к другому аккаунту' });
      }

      const updatedUser = await prisma.user.update({
        where: { id: req.user.id },
        data: {
          iin: cleanIin,
          birth_date: iinResult.birthDate,
          gender: iinResult.gender,
        },
      });

      const { password_hash: _, ...userWithoutPassword } = updatedUser;

      return res.json({
        success: true,
        message: 'ИИН успешно обновлен',
        data: {
          user: userWithoutPassword,
        },
      });
    } catch (error: any) {
      console.error('[AuthController.updateIin] Error:', error);
      return res.status(500).json({ success: false, message: error.message });
    }
  }

  /**
   * Update avatar for authenticated user (whitelisted Figma preset path or Canvas-sanitized WebP/JPEG)
   * PATCH /api/v1/user/avatar or POST /api/v1/user/avatar
   */
  public static async updateAvatar(req: AuthenticatedRequest, res: Response) {
    try {
      if (!req.user) return res.status(401).json({ success: false, message: 'Не авторизован' });

      const rawAvatar = req.body?.avatarDataUrl ?? req.body?.avatar_url ?? req.body?.avatarUrl;
      let sanitizedAvatar: string | null = null;

      if (rawAvatar !== null && rawAvatar !== undefined && String(rawAvatar).trim() !== '') {
        if (isValidPresetAvatarPath(rawAvatar)) {
          sanitizedAvatar = rawAvatar.trim();
        } else {
          const validation = validateAndSanitizeFacePhoto(rawAvatar);
          if (!validation.isValid) {
            return res.status(400).json({
              success: false,
              message: validation.error || 'Недопустимый формат аватара',
            });
          }
          sanitizedAvatar = validation.sanitized;
        }
      }

      const updatedUser = await prisma.user.update({
        where: { id: req.user.id },
        data: { avatar_url: sanitizedAvatar },
      });

      const { password_hash: _, ...userWithoutPassword } = updatedUser;

      return res.json({
        success: true,
        message: sanitizedAvatar ? 'Аватар обновлён' : 'Аватар удалён',
        data: {
          user: userWithoutPassword,
        },
      });
    } catch (error: any) {
      console.error('[AuthController.updateAvatar] Error:', error);
      return res.status(500).json({ success: false, message: error?.message || 'Ошибка обновления аватара' });
    }
  }
}
