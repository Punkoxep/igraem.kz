export type LockAlertCode =
  | 'LOW_BATTERY'
  | 'LOCK_OFFLINE'
  | 'GATEWAY_OFFLINE'
  | 'MISSING_IN_CLOUD'
  | 'CONSECUTIVE_FAILURES';

export type LockAlertSeverity = 'warning' | 'critical';

export interface LockAlert {
  code: LockAlertCode;
  severity: LockAlertSeverity;
  lockId: string;
  lockLabel: string;
  boundGrounds: string[];
  message: string;
}

export type LockAlertHandler = (alerts: LockAlert[]) => Promise<void> | void;

const registeredHandlers: LockAlertHandler[] = [];
let lastDispatchedAlerts: LockAlert[] = [];

/**
 * Точка расширения для будущих каналов оповещения (например, Telegram-бот или внешний webhook).
 * На текущем этапе Telegram-интеграция не подключается.
 */
export function registerLockAlertHandler(handler: LockAlertHandler): void {
  registeredHandlers.push(handler);
}

export function getLastDispatchedLockAlerts(): LockAlert[] {
  return lastDispatchedAlerts;
}

/**
 * Чистый хук диспетчеризации алертов парка замков TTLock.
 * Логирует структурированное предупреждение без вывода секретов/токенов и передаёт
 * список алертов зарегистрированным обработчикам.
 */
export async function dispatchLockAlerts(alerts: LockAlert[]): Promise<void> {
  lastDispatchedAlerts = alerts;
  if (!Array.isArray(alerts) || alerts.length === 0) {
    return;
  }

  console.warn(
    `[LockAlertHook] Обнаружено предупреждений по парку замков: ${alerts.length}`,
    alerts.map((a) => ({
      code: a.code,
      severity: a.severity,
      lockId: a.lockId,
      lockLabel: a.lockLabel,
      boundGrounds: a.boundGrounds,
      message: a.message,
    }))
  );

  for (const handler of registeredHandlers) {
    try {
      await handler(alerts);
    } catch (err: any) {
      console.error('[LockAlertHook] Ошибка внешнего обработчика алертов:', err?.message || err);
    }
  }
}
