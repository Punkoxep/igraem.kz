import { prisma } from '../config/prisma';
import { ENV } from '../config/env';
import { TTLockService, TTLockHealthCheckResult } from './ttlockService';
import { dispatchLockAlerts, LockAlert } from './lockAlertHook';
import { getLocalNow } from '../utils/dateUtils';

export type FleetHealthStatus = 'ok' | 'warning' | 'critical';

export interface FleetLockView {
  id: string;
  ttlock_lock_id: string;
  lock_name: string | null;
  lock_alias: string | null;
  battery_level: number | null;
  has_gateway: boolean;
  gateway_online: boolean | null;
  gateway_name: string | null;
  is_present_in_cloud: boolean;
  consecutive_failures: number;
  wifi_online: boolean | null;
  last_online_at: string | null;
  last_checked_at: string | null;
  last_synced_at: string | null;
  last_error: string | null;
  boundGrounds: { id: string; name: string; status: string }[];
  status: FleetHealthStatus;
  alerts: LockAlert[];
}

export interface FleetSnapshot {
  totalLocks: number;
  boundLocks: number;
  healthyLocks: number;
  builtInWifiLocks: number;
  gatewaysOnline: number;
  lowBatteryCount: number;
  alertsCount: number;
  lastSyncedAt: string | null;
  tokenStatus: {
    hasToken: boolean;
    expiresAt: string | null;
  };
  locks: FleetLockView[];
}

function isWithinQuietHours(quietRange: string): boolean {
  const match = /^(\d{2}):(\d{2})\s*[-–]\s*(\d{2}):(\d{2})$/.exec((quietRange || '').trim());
  if (!match) return false;
  const startMin = parseInt(match[1], 10) * 60 + parseInt(match[2], 10);
  const endMin = parseInt(match[3], 10) * 60 + parseInt(match[4], 10);
  const { timeStr } = getLocalNow();
  const [hh, mm] = timeStr.split(':').map(Number);
  const nowMin = (hh || 0) * 60 + (mm || 0);
  if (startMin <= endMin) {
    return nowMin >= startMin && nowMin < endMin;
  }
  return nowMin >= startMin || nowMin < endMin;
}

function computeLockHealth(
  lock: {
    ttlock_lock_id: string;
    lock_name: string | null;
    lock_alias: string | null;
    battery_level: number | null;
    has_gateway: boolean;
    gateway_online: boolean | null;
    wifi_online: boolean | null;
    is_present_in_cloud: boolean;
    consecutive_failures: number;
    last_error: string | null;
  },
  boundGrounds: { id: string; name: string; status: string }[]
): { status: FleetHealthStatus; alerts: LockAlert[] } {
  const alerts: LockAlert[] = [];
  const lockLabel = (lock.lock_alias || lock.lock_name || `Lock ${lock.ttlock_lock_id}`).trim();
  const activeBoundGrounds = boundGrounds.filter((g) => g.status === 'ACTIVE');
  const isStagingOrMaintenanceOnly = boundGrounds.length > 0 && activeBoundGrounds.length === 0;
  const groundNames = (activeBoundGrounds.length > 0 ? activeBoundGrounds : boundGrounds).map((g) => g.name);

  // Сетевое питание 12/24 В даёт 100% или null — не поднимаем LOW_BATTERY при null или 100
  if (lock.battery_level !== null && lock.battery_level !== 100 && lock.battery_level <= 20) {
    alerts.push({
      code: 'LOW_BATTERY',
      severity: 'warning',
      lockId: lock.ttlock_lock_id,
      lockLabel,
      boundGrounds: groundNames,
      message: `Низкий уровень питания/резерва: ${lock.battery_level}%`,
    });
  }

  // Не поднимаем LOCK_OFFLINE для замков, привязанных только к STAGING / MAINTENANCE (ящик в пути/сборке)
  if (activeBoundGrounds.length > 0 && (lock.wifi_online === false || lock.consecutive_failures >= 2)) {
    alerts.push({
      code: 'LOCK_OFFLINE',
      severity: 'critical',
      lockId: lock.ttlock_lock_id,
      lockLabel,
      boundGrounds: groundNames,
      message: 'Замок офлайн — проверьте блок питания 12/24В и Wi-Fi на площадке',
    });
  }

  // Алерт GATEWAY_OFFLINE выставляем ТОЛЬКО для замков со внешним шлюзом (has_gateway === true) на ACTIVE-площадках
  if (activeBoundGrounds.length > 0 && lock.has_gateway === true && lock.gateway_online === false) {
    alerts.push({
      code: 'GATEWAY_OFFLINE',
      severity: 'critical',
      lockId: lock.ttlock_lock_id,
      lockLabel,
      boundGrounds: groundNames,
      message: 'Привязанный Wi-Fi шлюз офлайн',
    });
  }

  if (!lock.is_present_in_cloud) {
    alerts.push({
      code: 'MISSING_IN_CLOUD',
      severity: 'critical',
      lockId: lock.ttlock_lock_id,
      lockLabel,
      boundGrounds: groundNames,
      message: 'Замок больше не возвращается из TTLock Cloud',
    });
  }

  if (!isStagingOrMaintenanceOnly && lock.consecutive_failures >= 3) {
    alerts.push({
      code: 'CONSECUTIVE_FAILURES',
      severity: 'critical',
      lockId: lock.ttlock_lock_id,
      lockLabel,
      boundGrounds: groundNames,
      message: `Серия сбоев открытия подряд: ${lock.consecutive_failures}`,
    });
  }

  let status: FleetHealthStatus = 'ok';
  if (alerts.some((a) => a.severity === 'critical')) {
    status = 'critical';
  } else if (
    alerts.length > 0 ||
    (lock.battery_level !== null && lock.battery_level !== 100 && lock.battery_level <= 35) ||
    (!isStagingOrMaintenanceOnly && Boolean(lock.last_error))
  ) {
    status = 'warning';
  }

  return { status, alerts };
}

export class TTLockSyncService {
  private static syncPromise: Promise<FleetSnapshot> | null = null;
  private static pingPromise: Promise<{ checked: number; skippedFresh: number; quietHours: boolean }> | null = null;
  private static schedulerStarted: boolean = false;
  private static lastOnlineGatewayCount: number | null = null;

  /**
   * Синхронизация всего парка замков и шлюзов из TTLock Cloud в таблицу `smart_locks`
   * под защитой single-flight mutex.
   */
  public static async syncFleetWithCloud(): Promise<FleetSnapshot> {
    if (this.syncPromise) {
      return this.syncPromise;
    }

    const runSync = (async (): Promise<FleetSnapshot> => {
      const [{ locks }, gateways] = await Promise.all([
        TTLockService.listAllLocks({ forceRefresh: true }),
        TTLockService.listAllGateways(),
      ]);

      this.lastOnlineGatewayCount = gateways.filter((g) => g.isOnline).length;

      // Экономия лимитов на 100+ площадках: не опрашиваем /v3/gateway/listLock если шлюзов 0
      const gatewayByLockId = new Map<string, { gatewayOnline: boolean; gatewayName: string }>();
      if (gateways.length > 0) {
        for (const gw of gateways) {
          try {
            const bound = await TTLockService.listGatewayLocks(gw.gatewayId);
            for (const b of bound) {
              const existing = gatewayByLockId.get(b.lockId);
              // Предпочитаем онлайн-шлюз, если у замка несколько шлюзов
              if (!existing || (!existing.gatewayOnline && gw.isOnline)) {
                gatewayByLockId.set(b.lockId, {
                  gatewayOnline: gw.isOnline,
                  gatewayName: gw.gatewayName,
                });
              }
            }
          } catch (err: any) {
            console.warn(`[TTLockSyncService] Не удалось получить список замков шлюза ${gw.gatewayId}:`, err?.message || err);
          }
        }
      }

      const now = new Date();
      const cloudLockIds = new Set<string>();

      for (const lock of locks) {
        cloudLockIds.add(lock.lockId);
        const gwInfo = gatewayByLockId.get(lock.lockId) || null;
        const hasGateway = Boolean(lock.hasGateway) || Boolean(gwInfo);
        const gatewayOnline = hasGateway ? (gwInfo ? gwInfo.gatewayOnline : null) : null;
        const gatewayName = gwInfo ? gwInfo.gatewayName : null;

        await prisma.smartLock.upsert({
          where: { ttlock_lock_id: lock.lockId },
          update: {
            lock_name: lock.lockName || null,
            lock_alias: lock.lockAlias || null,
            battery_level: Number.isFinite(lock.electricQuantity) ? lock.electricQuantity : null,
            has_gateway: hasGateway,
            gateway_online: gatewayOnline,
            gateway_name: gatewayName,
            is_present_in_cloud: true,
            last_synced_at: now,
          },
          create: {
            ttlock_lock_id: lock.lockId,
            lock_name: lock.lockName || null,
            lock_alias: lock.lockAlias || null,
            battery_level: Number.isFinite(lock.electricQuantity) ? lock.electricQuantity : null,
            has_gateway: hasGateway,
            gateway_online: gatewayOnline,
            gateway_name: gatewayName,
            is_present_in_cloud: true,
            consecutive_failures: 0,
            last_synced_at: now,
          },
        });
      }

      // Замки, пропавшие из облака, не удаляются молча — помечаются is_present_in_cloud = false
      const cloudIdArray = Array.from(cloudLockIds);
      await prisma.smartLock.updateMany({
        where: cloudIdArray.length > 0 ? { ttlock_lock_id: { notIn: cloudIdArray } } : {},
        data: {
          is_present_in_cloud: false,
          last_synced_at: now,
        },
      });

      const snapshot = await this.getFleetSnapshot();
      const allAlerts = snapshot.locks.flatMap((l) => l.alerts);
      await dispatchLockAlerts(allAlerts);

      return snapshot;
    })().finally(() => {
      if (this.syncPromise === runSync) {
        this.syncPromise = null;
      }
    });

    this.syncPromise = runSync;
    return runSync;
  }

  /**
   * Сводка и список замков из таблицы `smart_locks` с привязанными площадками и состоянием токена.
   */
  public static async getFleetSnapshot(): Promise<FleetSnapshot> {
    const [smartLocks, grounds, tokenStatus] = await Promise.all([
      prisma.smartLock.findMany({
        orderBy: [{ is_present_in_cloud: 'desc' }, { lock_alias: 'asc' }, { ttlock_lock_id: 'asc' }],
      }),
      prisma.ground.findMany({
        where: { ttlock_lock_id: { not: null } },
        select: { id: true, name: true, status: true, ttlock_lock_id: true },
      }),
      TTLockService.getTokenMetadata(),
    ]);

    const groundsByLockId = new Map<string, { id: string; name: string; status: string }[]>();
    for (const g of grounds) {
      const lid = g.ttlock_lock_id ? String(g.ttlock_lock_id).trim() : '';
      if (!lid) continue;
      const list = groundsByLockId.get(lid) || [];
      list.push({ id: g.id, name: g.name, status: g.status || 'ACTIVE' });
      groundsByLockId.set(lid, list);
    }

    let boundLocks = 0;
    let healthyLocks = 0;
    let builtInWifiLocks = 0;
    let lowBatteryCount = 0;
    let alertsCount = 0;
    let maxSyncedMs = 0;
    const uniqueOnlineGateways = new Set<string>();

    const locks: FleetLockView[] = smartLocks.map((lock) => {
      const boundGrounds = groundsByLockId.get(lock.ttlock_lock_id) || [];
      if (boundGrounds.length > 0) boundLocks++;
      if (!lock.has_gateway) builtInWifiLocks++;
      if (lock.battery_level !== null && lock.battery_level !== 100 && lock.battery_level <= 20) lowBatteryCount++;
      if (lock.has_gateway && lock.gateway_online === true) {
        uniqueOnlineGateways.add(lock.gateway_name || lock.ttlock_lock_id);
      }
      if (lock.last_synced_at) {
        const ms = lock.last_synced_at.getTime();
        if (ms > maxSyncedMs) maxSyncedMs = ms;
      }

      const { status, alerts } = computeLockHealth(lock, boundGrounds);
      if (status === 'ok') healthyLocks++;
      alertsCount += alerts.length;

      return {
        id: lock.id,
        ttlock_lock_id: lock.ttlock_lock_id,
        lock_name: lock.lock_name,
        lock_alias: lock.lock_alias,
        battery_level: lock.battery_level,
        has_gateway: lock.has_gateway,
        gateway_online: lock.gateway_online,
        gateway_name: lock.gateway_name,
        is_present_in_cloud: lock.is_present_in_cloud,
        consecutive_failures: lock.consecutive_failures,
        wifi_online: lock.wifi_online ?? null,
        last_online_at: lock.last_online_at ? lock.last_online_at.toISOString() : null,
        last_checked_at: lock.last_checked_at ? lock.last_checked_at.toISOString() : null,
        last_synced_at: lock.last_synced_at ? lock.last_synced_at.toISOString() : null,
        last_error: lock.last_error,
        boundGrounds,
        status,
        alerts,
      };
    });

    const gatewaysOnline =
      this.lastOnlineGatewayCount !== null ? this.lastOnlineGatewayCount : uniqueOnlineGateways.size;

    return {
      totalLocks: locks.length,
      boundLocks,
      healthyLocks,
      builtInWifiLocks,
      gatewaysOnline,
      lowBatteryCount,
      alertsCount,
      lastSyncedAt: maxSyncedMs > 0 ? new Date(maxSyncedMs).toISOString() : null,
      tokenStatus,
      locks,
    };
  }

  /**
   * Read-only проверка конкретного замка и обновление его состояния в `smart_locks`.
   */
  public static async checkSingleLock(lockId: string): Promise<{
    check: TTLockHealthCheckResult;
    lock: FleetLockView | null;
  }> {
    const cleanId = String(lockId || '').trim();
    const check = await TTLockService.checkLockStatus(cleanId);
    const now = new Date();

    const updateData: Record<string, any> = {
      has_gateway: check.hasGateway,
      gateway_online: check.hasGateway ? check.gatewayOnline : null,
      gateway_name: check.gatewayName,
      last_checked_at: now,
      last_synced_at: now,
    };
    if (check.electricQuantity !== null) {
      updateData.battery_level = check.electricQuantity;
    }

    const existingRow = await prisma.smartLock.findUnique({
      where: { ttlock_lock_id: cleanId },
      select: { consecutive_failures: true },
    });

    if (check.errcode !== null && check.errcode !== 0) {
      const nextFailures = (existingRow?.consecutive_failures || 0) + 1;
      updateData.consecutive_failures = nextFailures;
      updateData.last_error = `API Error ${check.errcode}: ${check.errorMessage || 'Check failed'}`.slice(0, 500);
      if (nextFailures >= 2) {
        updateData.wifi_online = false;
      }
    } else if (!check.reachable) {
      const nextFailures = (existingRow?.consecutive_failures || 0) + 1;
      updateData.consecutive_failures = nextFailures;
      updateData.last_error = check.errorMessage ? String(check.errorMessage).slice(0, 500) : 'Нет связи с замком';
      if (nextFailures >= 2) {
        updateData.wifi_online = false;
      }
    } else {
      updateData.wifi_online = true;
      updateData.last_online_at = now;
      updateData.last_error = null;
      updateData.consecutive_failures = 0;
    }

    await prisma.smartLock
      .updateMany({
        where: { ttlock_lock_id: cleanId },
        data: updateData,
      })
      .catch(() => {});

    const snapshot = await this.getFleetSnapshot();
    const lock = snapshot.locks.find((l) => l.ttlock_lock_id === cleanId) || null;
    return { check, lock };
  }

  /**
   * Экономичный фоновый heartbeat для привязанных Wi-Fi замков с питанием 12/24 В:
   * - не выполняется в тихие часы (например, 00:00–07:00 Asia/Almaty);
   * - пропускает замки, чей `last_online_at` свежее `TTLOCK_PING_INTERVAL_MIN`;
   * - опрашивает оставшиеся последовательно (concurrency 1) без физического открытия двери.
   */
  public static async pingBoundLocksEconomically(): Promise<{
    checked: number;
    skippedFresh: number;
    quietHours: boolean;
  }> {
    if (this.pingPromise) {
      return this.pingPromise;
    }

    const runPing = (async () => {
      if (isWithinQuietHours(ENV.TTLOCK_PING_QUIET_HOURS)) {
        return { checked: 0, skippedFresh: 0, quietHours: true };
      }

      // Пингуем ТОЛЬКО замки, привязанные хотя бы к одной площадке в статусе ACTIVE
      // (коробки в STAGING/MAINTENANCE в дороге или на стенде не опрашиваются)
      const boundGrounds = await prisma.ground.findMany({
        where: {
          ttlock_lock_id: { not: null },
          status: 'ACTIVE',
        },
        select: { ttlock_lock_id: true },
      });
      const boundIds = Array.from(
        new Set(
          boundGrounds
            .map((g) => (g.ttlock_lock_id ? String(g.ttlock_lock_id).trim() : ''))
            .filter(Boolean)
        )
      );

      if (boundIds.length === 0) {
        return { checked: 0, skippedFresh: 0, quietHours: false };
      }

      const locks = await prisma.smartLock.findMany({
        where: {
          ttlock_lock_id: { in: boundIds },
          is_present_in_cloud: true,
        },
        select: {
          ttlock_lock_id: true,
          last_online_at: true,
        },
        orderBy: { last_online_at: 'asc' },
      });

      const freshCutoffMs = Date.now() - ENV.TTLOCK_PING_INTERVAL_MIN * 60 * 1000;
      let checked = 0;
      let skippedFresh = 0;

      for (const lock of locks) {
        if (lock.last_online_at && lock.last_online_at.getTime() >= freshCutoffMs) {
          skippedFresh++;
          continue;
        }
        try {
          await this.checkSingleLock(lock.ttlock_lock_id);
          checked++;
        } catch (err: any) {
          console.warn(`[TTLockSyncService] Ошибка heartbeat-проверки замка ${lock.ttlock_lock_id}:`, err?.message || err);
        }
        await new Promise((r) => setTimeout(r, 400));
      }

      if (checked > 0) {
        const snapshot = await this.getFleetSnapshot();
        const alerts = snapshot.locks.flatMap((l) => l.alerts);
        await dispatchLockAlerts(alerts);
      }

      return { checked, skippedFresh, quietHours: false };
    })().finally(() => {
      if (this.pingPromise === runPing) {
        this.pingPromise = null;
      }
    });

    this.pingPromise = runPing;
    return runPing;
  }

  /**
   * Фоновый планировщик синхронизации парка замков (пассивный синк + экономичный Wi-Fi heartbeat).
   */
  public static startBackgroundSyncScheduler(): void {
    if (this.schedulerStarted || ENV.TTLOCK_MOCK || process.env.NODE_ENV === 'test') {
      return;
    }
    this.schedulerStarted = true;

    const intervalMinutes = ENV.TTLOCK_SYNC_INTERVAL_MIN;
    const intervalMs = intervalMinutes * 60 * 1000;
    const pingIntervalMin = ENV.TTLOCK_PING_INTERVAL_MIN;
    const pingIntervalMs = pingIntervalMin * 60 * 1000;

    const initialTimer = setTimeout(() => {
      this.syncFleetWithCloud().catch((err: any) => {
        console.warn('[TTLockSyncService] Начальная фоновая синхронизация не удалась:', err?.message || err);
      });
    }, 10 * 1000);
    if (typeof initialTimer.unref === 'function') initialTimer.unref();

    const recurringTimer = setInterval(() => {
      this.syncFleetWithCloud().catch((err: any) => {
        console.warn('[TTLockSyncService] Периодическая синхронизация не удалась:', err?.message || err);
      });
    }, intervalMs);
    if (typeof recurringTimer.unref === 'function') recurringTimer.unref();

    const initialPingTimer = setTimeout(() => {
      this.pingBoundLocksEconomically().catch((err: any) => {
        console.warn('[TTLockSyncService] Начальный heartbeat замков не удался:', err?.message || err);
      });
    }, 30 * 1000);
    if (typeof initialPingTimer.unref === 'function') initialPingTimer.unref();

    const recurringPingTimer = setInterval(() => {
      this.pingBoundLocksEconomically().catch((err: any) => {
        console.warn('[TTLockSyncService] Периодический heartbeat замков не удался:', err?.message || err);
      });
    }, pingIntervalMs);
    if (typeof recurringPingTimer.unref === 'function') recurringPingTimer.unref();

    console.log(
      `[TTLockSyncService] Мониторинг запущен: пассивный синк=${intervalMinutes} мин, Wi-Fi heartbeat=${pingIntervalMin} мин (тихие часы: ${ENV.TTLOCK_PING_QUIET_HOURS}).`
    );
  }
}
