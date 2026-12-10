import { prisma } from '../config/prisma';
import { TTLockUnlockResponse } from './ttlockService';

export type LockAccessTrigger = 'booking' | 'qr' | 'admin' | 'simulator' | 'admin_bench';
export type LockAccessMode = 'cloud' | 'offline_passcode' | 'error';

export interface RecordLockAccessLogInput {
  userId?: string | null;
  groundId?: string | null;
  groundName?: string | null;
  ttlockLockId?: string | null;
  trigger: LockAccessTrigger;
  doorUnlocked: boolean;
  mode: LockAccessMode;
  errcode?: number | null;
  errorMessage?: string | null;
  latencyMs?: number | null;
}

export function extractLockLogFields(
  unlockResult?: TTLockUnlockResponse | null,
  fallbackError?: string | null
): {
  doorUnlocked: boolean;
  mode: LockAccessMode;
  errcode: number | null;
  errorMessage: string | null;
  latencyMs: number | null;
} {
  if (!unlockResult) {
    return {
      doorUnlocked: false,
      mode: 'error',
      errcode: null,
      errorMessage: fallbackError || 'Неизвестная ошибка открытия замка',
      latencyMs: null,
    };
  }

  const isCloudUnlocked = unlockResult.success && unlockResult.mode === 'online_cloud';
  const mode: LockAccessMode = isCloudUnlocked
    ? 'cloud'
    : unlockResult.mode === 'offline_passcode' || unlockResult.mode === 'offline_ekey'
    ? 'offline_passcode'
    : 'error';

  const rawCode = unlockResult.errcode ?? unlockResult.rawResponse?.errcode;
  const errcode = typeof rawCode === 'number' && !Number.isNaN(rawCode) ? rawCode : null;

  const errorMessage = isCloudUnlocked
    ? null
    : (unlockResult.errorMessage || unlockResult.rawResponse?.reason || unlockResult.message || fallbackError || null);

  const latencyMs =
    typeof unlockResult.latencyMs === 'number' && Number.isFinite(unlockResult.latencyMs)
      ? Math.max(0, Math.round(unlockResult.latencyMs))
      : null;

  return {
    doorUnlocked: isCloudUnlocked,
    mode,
    errcode,
    errorMessage,
    latencyMs,
  };
}

/**
 * Безопасная запись попытки открытия замка в таблицу `lock_access_logs`.
 * Ошибка записи аудита никогда не должна ломать ответ пользователю.
 */
export async function recordLockAccessLog(input: RecordLockAccessLogInput): Promise<void> {
  try {
    await prisma.lockAccessLog.create({
      data: {
        user_id: input.userId || null,
        ground_id: input.groundId || null,
        ground_name: input.groundName || null,
        ttlock_lock_id: input.ttlockLockId && input.ttlockLockId.trim() ? input.ttlockLockId.trim() : null,
        trigger: input.trigger,
        door_unlocked: Boolean(input.doorUnlocked),
        mode: input.mode,
        errcode: typeof input.errcode === 'number' ? input.errcode : null,
        error_message: input.errorMessage ? String(input.errorMessage).slice(0, 500) : null,
        latency_ms: typeof input.latencyMs === 'number' ? Math.max(0, Math.round(input.latencyMs)) : null,
      },
    });
  } catch (err: any) {
    console.error('[LockAccessLogService] Failed to write lock_access_logs entry:', err?.message || err);
  }
}
