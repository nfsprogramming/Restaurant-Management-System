import { createApp } from './app.js';
import { pingDatabase, prisma } from './config/database.js';
import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { setShuttingDown } from './services/readiness.service.js';

async function main(): Promise<void> {
  const dbOk = await pingDatabase(5000);
  if (!dbOk) {
    logger.error(
      'Cannot connect to DATABASE_URL — refusing to start. Check your .env configuration.',
    );
    process.exit(1);
  }
  logger.info('database connected');

  const app = createApp();
  const server = app.listen(env.PORT, () => {
    logger.info({ port: env.PORT }, 'server listening');
  });

  const shutdown = (signal: string): void => {
    setShuttingDown(true);
    logger.info({ signal }, 'shutting down');
    const forceExit = setTimeout(() => process.exit(1), 10_000);
    forceExit.unref();
    server.close(async () => {
      await prisma.$disconnect().catch((err: unknown) => {
        logger.error({ err }, 'error while disconnecting prisma');
      });
      logger.info('shutdown complete');
      process.exit(0);
    });
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('unhandledRejection', (reason) => {
    logger.fatal({ err: reason }, 'unhandled rejection — exiting');
    process.exit(1);
  });
  process.on('uncaughtException', (err) => {
    logger.fatal({ err }, 'uncaught exception — exiting');
    process.exit(1);
  });
}

main().catch((err: unknown) => {
  logger.fatal({ err }, 'startup failed');
  process.exit(1);
});
