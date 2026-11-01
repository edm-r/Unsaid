// Operator CLI only. Excluded from the public API runtime image and not imported
// by AppModule. Run the Compose test-capture operations profile over SSH; its
// logging driver is disabled. Stdout must be consumed privately by the runner.
import 'reflect-metadata';
import { AuthConfig } from '../auth/auth-config.js';
import { ConfigService } from '../config/config.service.js';
import { DatabaseService } from '../database/database.service.js';
import { captureNextCode, captureRequest } from './test-otp-capture.js';

async function main() {
  if (process.env.UNSAID_OPERATOR_TEST_CAPTURE !== '1' || process.stdin.isTTY || process.stdout.isTTY) {
    throw Error('Operator pipe required');
  }
  let source = '';
  for await (const chunk of process.stdin) {
    source += String(chunk);
    if (source.length > 1024) throw Error('Invalid capture request');
  }
  const configuration = new ConfigService();
  const request = captureRequest(JSON.parse(source), configuration.values.revision);
  const auth = new AuthConfig();
  const database = new DatabaseService(configuration);
  try {
    const result = await database.client.$queryRaw<{ now: Date }[]>`SELECT clock_timestamp() AS now`;
    const startedAt = result[0]?.now;
    if (!startedAt) throw Error('Database clock unavailable');
    // Runner waits for this event before requesting a NEW OTP in the app.
    process.stdout.write(JSON.stringify({ event: 'ready' }) + '\n');
    const captured = await captureNextCode({
      findCurrent: () => database.client.otpChallenge.findFirst({
        where: { email: request.email, createdAt: { gte: startedAt } },
        orderBy: { createdAt: 'desc' },
        select: { id: true, deliveryEnvelope: true, delivery: true, mailAcceptedAt: true,
          invalidatedAt: true, consumedAt: true, expiresAt: true },
      }),
      decrypt: (id, envelope) => auth.crypto.decrypt<{ code: string }>('otp-delivery', id, envelope),
      now: Date.now,
      pause: () => new Promise((resolve) => setTimeout(resolve, 100)),
    });
    process.stdout.write(JSON.stringify({ event: 'captured', ...captured }) + '\n');
  } finally {
    await database.onApplicationShutdown();
  }
}

const watchdog = setTimeout(() => {
  process.stderr.write('Operator test capture timed out.\n');
  process.exit(1);
}, 120_000);
void main().catch(() => {
  process.stderr.write('Operator test capture failed; no code displayed.\n');
  process.exitCode = 1;
}).finally(() => clearTimeout(watchdog));
