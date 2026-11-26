import { Injectable } from '@nestjs/common';
import { readFileSync } from 'node:fs';

export function pushSettings(environment: NodeJS.ProcessEnv = process.env) {
  if (environment.UNSAID_PUSH_ENABLED !== undefined && !['0', '1'].includes(environment.UNSAID_PUSH_ENABLED)) throw Error('Invalid push configuration');
  const enabled = environment.UNSAID_PUSH_ENABLED === '1';
  let accessToken: string | undefined;
  if (environment.EXPO_PUSH_ACCESS_TOKEN_FILE) {
    try { accessToken = readFileSync(environment.EXPO_PUSH_ACCESS_TOKEN_FILE, 'utf8').replace(/\r?\n$/, ''); }
    catch { throw Error('Push credential file unavailable'); }
    if (!/^[A-Za-z0-9_.-]{20,2048}$/.test(accessToken)) throw Error('Invalid push credential file');
  }
  // An operator explicitly enables the provider after configuring project FCM/APNs.
  // Tokens at rest reuse AuthConfig's mounted AES-GCM envelope key with a separate AAD domain.
  return { enabled, accessToken };
}
@Injectable()
export class NotificationsConfig { readonly values = pushSettings(); }
