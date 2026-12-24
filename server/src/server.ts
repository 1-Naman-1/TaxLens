import { createApp } from './app.js';
import { getEnv } from './config/env.js';
import { connectToDatabase, disconnectFromDatabase } from './db/mongo.js';
import { log } from './utils/logger.js';

async function startServer(): Promise<void> {
  const env = getEnv();
  await connectToDatabase();

  const app = createApp();
  const server = app.listen(env.PORT, () => {
    log('info', 'server_listening', {
      port: env.PORT,
      nodeEnv: env.NODE_ENV,
    });
  });

  const shutdown = async (signal: string) => {
    log('info', 'shutdown_initiated', { signal });
    server.close(async () => {
      await disconnectFromDatabase();
      process.exit(0);
    });
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

startServer().catch((err) => {
  log('error', 'server_startup_failed', {
    error: err instanceof Error ? err : new Error(String(err)),
  });
  process.exit(1);
});
