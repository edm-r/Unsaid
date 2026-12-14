import { randomUUID } from 'expo-crypto';

import { voiceCaptureNative, type CaptureEvent, type CaptureRequest } from './voice-native';
import type {
  DurableVoice,
  VoiceCaptureCallbacks,
  VoiceCaptureController,
  VoiceCaptureState,
  VoiceErrorCode,
  VoiceScope,
} from './voice-types';

type CaptureNative = typeof voiceCaptureNative;
type Session = {
  request: CaptureRequest;
  phase: VoiceCaptureState['phase'];
  cancelled: boolean;
  committed: boolean;
  delivered: boolean;
  start: Promise<void>;
  stop?: Promise<DurableVoice | null>;
};

const errors = new Set<VoiceErrorCode>([
  'VOICE_PERMISSION_REQUIRED', 'VOICE_CAPTURE_UNAVAILABLE', 'VOICE_CAPTURE_INTERRUPTED',
  'VOICE_EMPTY_RECORDING', 'VOICE_LOCAL_STORAGE_FAILED', 'VOICE_INVALID_SCOPE',
  'VOICE_DURABLE_RECOVERY_REQUIRED',
  'VOICE_INVALID_FILE', 'VOICE_ACCESS_REVOKED', 'VOICE_PLAYBACK_UNAVAILABLE',
]);

const safeError = (value: unknown): VoiceErrorCode => {
  const code = value && typeof value === 'object' && 'code' in value ? value.code : undefined;
  if (typeof code === 'string' && errors.has(code as VoiceErrorCode)) return code as VoiceErrorCode;
  const message = value instanceof Error ? value.message : '';
  return errors.has(message as VoiceErrorCode) ? message as VoiceErrorCode : 'VOICE_CAPTURE_UNAVAILABLE';
};

/** One gesture owns one native capture and at most one durable outbox notification. */
export function createVoiceCapture(
  callbacks: VoiceCaptureCallbacks,
  implementation: CaptureNative = voiceCaptureNative,
  uuid: () => string = randomUUID,
): VoiceCaptureController {
  let current: Session | undefined;
  let disposed = false;
  const idle = () => callbacks.onState?.({ phase: 'idle', durationMs: 0, metering: 0 });
  const report = (error: unknown, operationId?: string) => callbacks.onError?.(safeError(error), operationId);

  const deliver = async (session: Session, voice: DurableVoice): Promise<void> => {
    const expected = session.request;
    if (voice.operationId !== expected.operationId || voice.accountId !== expected.accountId ||
      voice.coupleId !== expected.coupleId || voice.discussionId !== expected.discussionId) {
      throw new Error('VOICE_INVALID_SCOPE');
    }
    if (session.cancelled || session.delivered) return;
    // Set before invoking user code: an event and stop response may race.
    session.delivered = true;
    await callbacks.onCommitted(voice);
  };

  const finish = (session: Session, commit: boolean): Promise<DurableVoice | null> => {
    if (session.stop) return session.stop;
    session.committed = commit;
    if (commit) {
      session.phase = 'committing';
      callbacks.onState?.({ phase: 'committing', durationMs: 0, metering: 0 });
    }
    session.stop = (async () => {
      await session.start;
      const voice = await implementation.stop(session.request.captureId, commit && !session.cancelled);
      if (voice && !session.cancelled) await deliver(session, voice);
      return voice;
    })().catch((error: unknown) => { report(error, session.request.operationId); return null; }).finally(() => {
      if (current === session) { current = undefined; idle(); }
    });
    return session.stop;
  };

  const subscription = implementation.subscribe((event: CaptureEvent) => {
    const session = current;
    if (!session || session.request.captureId !== event.captureId || session.cancelled) return;
    if (event.type === 'state') {
      if (!session.committed) callbacks.onState?.({
        phase: session.phase === 'starting' ? 'starting' : event.phase,
        durationMs: event.durationMs,
        metering: event.metering,
      });
    } else if (event.type === 'committed') {
      // The native duration cap is the same explicit held gesture, finalized once.
      session.committed = true;
      session.phase = 'committing';
      callbacks.onState?.({ phase: 'committing', durationMs: event.voice.durationMs, metering: 0 });
      const delivered = deliver(session, event.voice).then(() => event.voice).catch((error: unknown) => {
        report(error, session.request.operationId);
        return null;
      }).finally(() => {
        if (current === session) { current = undefined; idle(); }
      });
      session.stop ??= delivered;
    } else {
      session.cancelled = true;
      report(new Error(event.code), session.request.operationId);
      void finish(session, false);
    }
  });

  return {
    async pressIn(scope: VoiceScope) {
      if (disposed || current) return;
      const session: Session = {
        request: { ...scope, captureId: uuid(), operationId: uuid() },
        phase: 'starting', cancelled: false, committed: false, delivered: false,
        start: Promise.resolve(),
      };
      current = session;
      callbacks.onState?.({ phase: 'starting', durationMs: 0, metering: 0 });
      session.start = (async () => {
        const permission = await implementation.getPermission();
        if (session.cancelled || disposed) return;
        if (permission.status !== 'granted') throw new Error('VOICE_PERMISSION_REQUIRED');
        await implementation.start(session.request);
        if (session.cancelled || disposed) return;
        session.phase = 'recording';
        callbacks.onState?.({ phase: 'recording', durationMs: 0, metering: 0 });
      })();
      try { await session.start; }
      catch (error) {
        session.cancelled = true;
        report(error, session.request.operationId);
        if (current === session) { current = undefined; idle(); }
      }
    },
    async release() {
      const session = current;
      if (!session) return null;
      if (session.phase === 'starting') session.cancelled = true;
      return finish(session, !session.cancelled);
    },
    async cancel() {
      const session = current;
      if (!session || session.committed) return;
      session.cancelled = true;
      await finish(session, false);
    },
    async dispose() {
      disposed = true;
      const session = current;
      if (session && !session.committed) {
        session.cancelled = true;
        await finish(session, false);
      } else if (session?.stop) await session.stop;
      subscription.remove();
    },
  };
}
