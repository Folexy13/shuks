import http from 'node:http';
import { env, getIntegrationsInventory } from './config/env.js';
import { createApp } from './app.js';
import { geoCache } from './lib/redis.js';
import { wsHub } from './lib/ws-hub.js';
import { logger } from './lib/logger.js';

async function bootstrap() {
  await geoCache.init();

  const app = createApp();
  const server = http.createServer(app);
  wsHub.attach(server);

  const inventory = getIntegrationsInventory(env);
  const missingSummary = inventory.providers
    .filter((p) => p.status === 'sandbox')
    .map((p) => p.name);

  server.listen(env.port, () => {
    logger.info(
      {
        port: env.port,
        mode: inventory.mode,
        sandboxProviders: missingSummary,
      },
      'Shuks API server ready'
    );
  });
}

bootstrap().catch((err) => {
  logger.fatal({ err: err instanceof Error ? err.message : 'Bootstrap failure' }, 'API failed to start');
  process.exit(1);
});
