import { Request, Response, NextFunction } from 'express';

export interface RateLimiterOptions {
  windowMs: number;
  max: number;
  message: string;
  keyGenerator?: (req: Request) => string;
}

interface RateLimitEntry {
  count: number;
  resetAt: number;
}

const allStores: Map<string, RateLimitEntry>[] = [];

// Periodic cleanup across all stores every 5 minutes (unref'd so tests/exit are never blocked)
const cleanupInterval = setInterval(() => {
  const now = Date.now();
  for (const store of allStores) {
    for (const [key, entry] of store.entries()) {
      if (entry.resetAt <= now) {
        store.delete(key);
      }
    }
  }
}, 5 * 60 * 1000);
if (typeof cleanupInterval.unref === 'function') {
  cleanupInterval.unref();
}

/**
 * Clears all in-memory rate-limit counters (intended for isolated security tests).
 */
export function resetRateLimitStores(): void {
  for (const store of allStores) {
    store.clear();
  }
}

function getClientIp(req: Request): string {
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

/**
 * Creates a zero-dependency in-memory fixed-window Express rate limiter.
 * Dynamically respects `process.env.DISABLE_RATE_LIMIT === 'true'`.
 */
export function createRateLimiter(options: RateLimiterOptions) {
  const store = new Map<string, RateLimitEntry>();
  allStores.push(store);

  return (req: Request, res: Response, next: NextFunction) => {
    if (process.env.DISABLE_RATE_LIMIT === 'true') {
      return next();
    }

    const now = Date.now();
    const key = options.keyGenerator ? options.keyGenerator(req) : getClientIp(req);
    let entry = store.get(key);

    if (!entry || entry.resetAt <= now) {
      entry = { count: 1, resetAt: now + options.windowMs };
      store.set(key, entry);
    } else {
      entry.count += 1;
    }

    const remaining = Math.max(0, options.max - entry.count);
    const resetSeconds = Math.ceil((entry.resetAt - now) / 1000);

    res.setHeader('RateLimit-Limit', String(options.max));
    res.setHeader('RateLimit-Remaining', String(remaining));
    res.setHeader('RateLimit-Reset', String(resetSeconds));

    if (entry.count > options.max) {
      res.setHeader('Retry-After', String(Math.max(1, resetSeconds)));
      return res.status(429).json({
        success: false,
        error: 'TOO_MANY_REQUESTS',
        message: options.message,
      });
    }

    return next();
  };
}

/**
 * Auth / registration / password reset / OTP routes: 15 requests per 15 min per IP.
 */
export const authRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 15,
  keyGenerator: (req) => `auth:${getClientIp(req)}`,
  message: 'Слишком много запросов аутентификации. Повторите попытку позже.',
});

/**
 * TTLock unlock & complete booking routes: 10 requests per minute per authenticated user (or IP).
 */
export const lockRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: 10,
  keyGenerator: (req) => `lock:${(req as any).user?.id || getClientIp(req)}`,
  message: 'Слишком много запросов к замку. Подождите 1 минуту и повторите попытку.',
});

/**
 * Issue reports & pickup lobby creation: 15 requests per 15 min per user (or IP).
 */
export const createContentRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 15,
  keyGenerator: (req) => `content:${(req as any).user?.id || getClientIp(req)}`,
  message: 'Слишком много созданных запросов. Повторите попытку через несколько минут.',
});
