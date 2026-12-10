import app from './app';
import { ENV } from './config/env';
import { CronService } from './services/cronService';
import { TTLockSyncService } from './services/ttlockSyncService';
import { ensureDefaultCitiesAndGroundLinks } from './services/citySeedService';

const PORT = ENV.PORT || 3000;

app.listen(PORT, () => {
  console.log(`=======================================================`);
  console.log(`🚀 Sports Ground Sharing Backend is running!`);
  console.log(`📱 Mobile Web App: http://localhost:5173 (or http://localhost:${PORT})`);
  console.log(`📊 Admin & Test Dashboard (TTLock Mock, Gateways, IIN): http://localhost:${PORT}/admin`);
  console.log(`=======================================================`);

  // Initialize TTLock Gateway Health Cron Monitoring, Automated No-Show Worker, 30-min Booking Reminders & 08:01 Passage Mode Cron
  CronService.initGatewayMonitoring();
  CronService.initNoShowAutoCheck();
  CronService.initBookingRemindersCron();
  CronService.initLobbyRemindersCron();
  CronService.initExpiredLobbiesCron();
  CronService.initExpiredTournamentsCron();
  CronService.initPassageModeCron();
  TTLockSyncService.startBackgroundSyncScheduler();
  ensureDefaultCitiesAndGroundLinks().catch((err) => {
    console.warn('[CitySeedService] Ошибка инициализации городов при старте:', err?.message || err);
  });
});
