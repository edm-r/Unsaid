import { Injectable } from '@nestjs/common';
import { AuthCrypto, readKeyFile } from './auth-crypto.js';

function integer(name: string, fallback: number, min: number, max: number): number {
  const value = process.env[name] === undefined ? fallback : Number(process.env[name]);
  if (!Number.isSafeInteger(value) || value < min || value > max) throw new Error(`Invalid ${name}`);
  return value;
}

@Injectable()
export class AuthConfig {
  readonly crypto: AuthCrypto;
  readonly otpTtl = integer('AUTH_OTP_TTL_SECONDS', 600, 60, 1800);
  readonly otpAttempts = integer('AUTH_OTP_MAX_ATTEMPTS', 5, 1, 10);
  readonly resendSeconds = integer('AUTH_OTP_RESEND_SECONDS', 60, 1, 3600);
  readonly requestsPerHour = integer('AUTH_OTP_REQUESTS_PER_HOUR', 5, 1, 30);
  readonly accessTtl = integer('AUTH_ACCESS_TTL_SECONDS', 300, 60, 900);
  readonly refreshTtl = integer('AUTH_REFRESH_TTL_SECONDS', 2592000, 3600, 2592000);
  readonly replayTtl = integer('AUTH_REFRESH_REPLAY_SECONDS', 120, 30, 300);

  constructor() {
    const codeFile = process.env.AUTH_CODE_HMAC_KEY_FILE;
    const envelopeFile = process.env.AUTH_ENVELOPE_KEY_FILE;
    if (!codeFile || !envelopeFile) throw new Error('Authentication secret files are required');
    this.crypto = new AuthCrypto(readKeyFile(codeFile), readKeyFile(envelopeFile));
  }
}
