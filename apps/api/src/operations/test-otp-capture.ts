import { createHash } from 'node:crypto';

// Only the two test accounts explicitly designated by the owner. Their addresses
// are supplied through SSH stdin, not committed into this operator utility.
const TEST_ACCOUNT_HASHES = new Set([
  '2ba7f527b9c26bf566a81737d6f6de9e23d6c5665a2657383e1ea70823a9dbeb',
  'efe4583830ef920c78030a64a60dde4c8cd88ff46cc87d54c8fdd88dd821d442',
]);

export function captureRequest(input: unknown, revision: string): { email: string } {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) throw Error('Invalid capture request');
  const value = input as Record<string, unknown>;
  if (Object.keys(value).sort().join(',') !== 'email,revision' || value.revision !== revision
    || !/^[a-f0-9]{40}$/.test(revision) || typeof value.email !== 'string') throw Error('Invalid capture request');
  const email = value.email.trim().toLowerCase();
  if (!TEST_ACCOUNT_HASHES.has(createHash('sha256').update(email).digest('hex'))) throw Error('Test account not allowed');
  return { email };
}

export interface CapturableChallenge {
  id: string;
  deliveryEnvelope: string | null;
  delivery: string;
  mailAcceptedAt: Date | null;
  invalidatedAt: Date | null;
  consumedAt: Date | null;
  expiresAt: Date;
}

/** Keeps a code in process memory only, and releases it only after SMTP accepted
 * the same live challenge. Polling may miss an envelope already purged by the
 * worker; that must time out, never create a permanent capture/backdoor. */
export async function captureNextCode(options: {
  findCurrent: () => Promise<CapturableChallenge | null>;
  decrypt: (id: string, envelope: string) => { code: string };
  now: () => number;
  pause: () => Promise<void>;
}): Promise<{ challengeId: string; code: string }> {
  const deadline = options.now() + 120_000;
  let captured: { challengeId: string; code: string } | undefined;
  while (options.now() < deadline) {
    const challenge = await options.findCurrent();
    if (!challenge || challenge.invalidatedAt || challenge.consumedAt || challenge.expiresAt.getTime() <= options.now()) {
      captured = undefined;
    } else {
      if (captured?.challengeId !== challenge.id) captured = undefined;
      if (challenge.deliveryEnvelope) {
        const payload = options.decrypt(challenge.id, challenge.deliveryEnvelope);
        if (!/^\d{6}$/.test(payload.code)) throw Error('Invalid test code');
        captured = { challengeId: challenge.id, code: payload.code };
      }
      if (challenge.delivery === 'FAILED' || challenge.delivery === 'CLOSED') captured = undefined;
      if (captured && challenge.delivery === 'ACCEPTED' && challenge.mailAcceptedAt) return captured;
    }
    await options.pause();
  }
  throw Error('Test capture timed out');
}
