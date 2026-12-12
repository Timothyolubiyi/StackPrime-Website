import { buildApp } from './app.js';
import { config } from './config.js';
import { prisma } from './lib/db.js';
import { redis } from './lib/redis.js';
import { scheduleDueMonitoringRuns } from './services/sp-fast-monitoring-scheduler.js';
import { recoverExpiredMonitoringRuns } from './services/sp-fast-monitoring-recovery.js';

const app = await buildApp();

const MONITORING_SCHEDULER_INTERVAL_MS = 15_000;

let schedulerTimer: ReturnType<typeof setInterval> | undefined;
let schedulerInFlight: Promise<void> | undefined;
let schedulerStopping = false;
let shutdownPromise: Promise<void> | undefined;

function runMonitoringScheduler() {
  if (schedulerStopping || schedulerInFlight) return;

  const task = (async () => {
    try {
      const recovered = await recoverExpiredMonitoringRuns(prisma);
      const result = await scheduleDueMonitoringRuns(prisma);

      if (result.created > 0 || result.skippedInvalidExecutor > 0 || recovered.requeued > 0 || recovered.timedOut > 0) {
        app.log.info({ ...result, ...recovered }, 'SP Fast monitoring scheduler completed');
      }
    } catch (error) {
      app.log.error({ err: error }, 'SP Fast monitoring scheduler failed');
    }
  })();

  schedulerInFlight = task;

  void task.finally(() => {
    if (schedulerInFlight === task) {
      schedulerInFlight = undefined;
    }
  });
}

function startMonitoringScheduler() {
  if (schedulerTimer || schedulerStopping) return;

  app.log.info('Starting SP Fast monitoring scheduler');

  runMonitoringScheduler();

  schedulerTimer = setInterval(
    runMonitoringScheduler,
    MONITORING_SCHEDULER_INTERVAL_MS,
  );

  schedulerTimer.unref?.();
}

async function stopMonitoringScheduler() {
  schedulerStopping = true;

  if (schedulerTimer) {
    clearInterval(schedulerTimer);
    schedulerTimer = undefined;
  }

  if (schedulerInFlight) {
    await schedulerInFlight;
  }

  app.log.info('SP Fast monitoring scheduler stopped');
}

async function shutdown(signal: string) {
  if (shutdownPromise) return shutdownPromise;

  shutdownPromise = (async () => {
    app.log.info({ signal }, 'shutting down');

    try {
      await stopMonitoringScheduler();
      await app.close();
      await prisma.$disconnect();
      redis.disconnect();
    } finally {
      process.exit(0);
    }
  })();

  return shutdownPromise;
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

await app.listen({ port: config.PORT, host: '0.0.0.0' });

startMonitoringScheduler();
