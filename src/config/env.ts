import dotenv from 'dotenv';
import crypto from 'crypto';
dotenv.config();

function requireEnv(name: string): string {
  const val = process.env[name];
  if (!val || !val.trim()) {
    throw new Error(`[ENV] Missing required environment variable: ${name}. Check your .env configuration.`);
  }
  return val.trim();
}

const rawPassword = process.env.TTLOCK_PASSWORD || '';
const passwordMd5 =
  process.env.TTLOCK_PASSWORD_MD5 ||
  (rawPassword ? crypto.createHash('md5').update(rawPassword).digest('hex').toLowerCase() : '');

export const ENV = {
  PORT: process.env.PORT || '3000',
  TZ: process.env.TZ || 'Asia/Almaty',
  DATABASE_URL: requireEnv('DATABASE_URL'),
  JWT_SECRET: requireEnv('JWT_SECRET'),
  JWT_EXPIRES_IN: process.env.JWT_EXPIRES_IN || '7d',
  TTLOCK_MOCK: process.env.TTLOCK_MOCK === 'true',
  TTLOCK_LOCK_ID: process.env.TTLOCK_LOCK_ID || '',
  TTLOCK_MAC_ADDRESS: process.env.TTLOCK_MAC_ADDRESS || '',
  TTLOCK_CLIENT_ID: process.env.TTLOCK_CLIENT_ID || '',
  TTLOCK_CLIENT_SECRET: process.env.TTLOCK_CLIENT_SECRET || '',
  TTLOCK_ACCESS_TOKEN: process.env.TTLOCK_ACCESS_TOKEN || '',
  TTLOCK_USERNAME: process.env.TTLOCK_USERNAME || '',
  TTLOCK_PASSWORD: rawPassword,
  TTLOCK_PASSWORD_MD5: passwordMd5,
  TTLOCK_API_URL: process.env.TTLOCK_API_URL || 'https://api.ttlock.com',
  TTLOCK_SYNC_INTERVAL_MIN: Math.max(1, parseInt(process.env.TTLOCK_SYNC_INTERVAL_MIN || '15', 10) || 15),
  TTLOCK_PING_INTERVAL_MIN: Math.max(5, parseInt(process.env.TTLOCK_PING_INTERVAL_MIN || '180', 10) || 180),
  TTLOCK_PING_QUIET_HOURS: (process.env.TTLOCK_PING_QUIET_HOURS || '00:00-07:00').trim(),
  CRON_GATEWAY_MONITOR: process.env.CRON_GATEWAY_MONITOR || '*/3 * * * *',
  VAPID_PUBLIC_KEY: process.env.VAPID_PUBLIC_KEY || '',
  VAPID_PRIVATE_KEY: process.env.VAPID_PRIVATE_KEY || '',
  VAPID_SUBJECT: process.env.VAPID_SUBJECT || 'mailto:support@igraem.kz',
  RESEND_API_KEY: process.env.RESEND_API_KEY || '',
  EMAIL_FROM: process.env.EMAIL_FROM || 'IGRAEM.KZ <noreply@igraem.kz>',
  FRONTEND_URL: process.env.FRONTEND_URL || 'https://igraem.kz',
  GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID || '',
  GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET || '',
};
