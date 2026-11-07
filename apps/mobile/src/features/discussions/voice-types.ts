/** No native path, encryption key, bearer token or audio samples enter the outbox. */
export type VoiceScope = {
  accountId: string;
  coupleId: string;
  discussionId: string;
};

export type VoicePurgeScope = Pick<VoiceScope, 'accountId'> & Partial<Omit<VoiceScope, 'accountId'>>;

export type VoiceChunk = { index: number; byteSize: number; sha256: string };

export type DurableVoice = VoiceScope & {
  token: string;
  operationId: string;
  byteSize: number;
  sha256: string;
  durationMs: number;
  mime: 'audio/ogg';
  codec: 'opus';
  channels: 1;
  chunks: VoiceChunk[];
};

export type VoicePermission = {
  status: 'granted' | 'denied' | 'undetermined';
  canAskAgain: boolean;
};

export type VoiceErrorCode =
  | 'VOICE_PERMISSION_REQUIRED'
  | 'VOICE_CAPTURE_UNAVAILABLE'
  | 'VOICE_CAPTURE_INTERRUPTED'
  | 'VOICE_EMPTY_RECORDING'
  | 'VOICE_LOCAL_STORAGE_FAILED'
  | 'VOICE_DURABLE_RECOVERY_REQUIRED'
  | 'VOICE_INVALID_SCOPE'
  | 'VOICE_INVALID_FILE'
  | 'VOICE_ACCESS_REVOKED'
  | 'VOICE_PLAYBACK_UNAVAILABLE';

export type VoiceCaptureState = {
  phase: 'idle' | 'starting' | 'recording' | 'committing';
  durationMs: number;
  /** Normalized amplitude only; never exposes PCM or encoded bytes to the UI. */
  metering: number;
};

export type VoiceCaptureCallbacks = {
  onState?: (state: VoiceCaptureState) => void;
  /** The only notification from which the UI may enqueue this operation. */
  onCommitted: (voice: DurableVoice) => void | Promise<void>;
  onError?: (code: VoiceErrorCode, operationId?: string) => void;
};

export type VoiceCaptureController = {
  /** Permission must already be granted. This never opens the system dialog. */
  pressIn(scope: VoiceScope): Promise<void>;
  /** Releasing before start completed cancels; the return value must not enqueue again. */
  release(): Promise<DurableVoice | null>;
  cancel(): Promise<void>;
  dispose(): Promise<void>;
};

export type VoiceRange = { base64: string; byteSize: number; sha256: string };

export type VoicePlaybackSource =
  | { type: 'local'; token: string }
  | {
      type: 'remote';
      url: string;
      /** Kept in native memory, attached to every Range request; never placed in a URL. */
      authorization: string;
      byteSize: number;
      sha256: string;
      durationMs: number;
    };

export type VoicePlaybackRequest = {
  playbackId: string;
  scope: VoiceScope;
  source: VoicePlaybackSource;
};

export type VoicePlaybackState = {
  playbackId: string;
  phase: 'loading' | 'playing' | 'paused' | 'buffering' | 'finished' | 'stopped';
  positionMs: number;
  durationMs: number;
  needsAuth: boolean;
  error?: VoiceErrorCode;
};

export const VOICE_CHUNK_BYTES = 262_144;
export const VOICE_MAX_BYTES = 5 * 1024 * 1024;
export const VOICE_MAX_DURATION_MS = 15 * 60 * 1000;
