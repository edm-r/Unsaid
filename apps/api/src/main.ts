import { ConfigService } from './config/config.service.js';
import { operationalLog } from './common/operational-log.js';
import { createApp } from './create-app.js';

async function main() {
  const app = await createApp();
  await app.listen(app.get(ConfigService).values.port, '0.0.0.0');
  const server = app.getHttpServer();
  server.requestTimeout = 15000;
  server.headersTimeout = 20000;
  server.keepAliveTimeout = 5000;
  operationalLog('api_started');
}

void main().catch(() => {
  operationalLog('api_start_failed');
  process.exit(1);
});
