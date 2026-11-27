import type { ApiErrorCode } from '@unsaid/contracts';

export class ApiFailure extends Error {
  constructor(
    readonly code: ApiErrorCode | 'NETWORK_UNAVAILABLE' | 'INVALID_RESPONSE' | 'SECURE_STORAGE_UNAVAILABLE' | 'LOCAL_STORAGE_UNAVAILABLE' | 'LOCAL_CLEANUP_UNAVAILABLE' | 'STALE_SESSION',
    readonly status = 0,
    readonly retryAt?: string,
    readonly serverNow?: string,
  ) {
    // Only a safe, predefined code is ever carried by an error. Never retain a response body.
    super(code);
  }
}

export function isTemporaryFailure(error: unknown): boolean {
  return error instanceof ApiFailure && (error.code === 'NETWORK_UNAVAILABLE' || error.code === 'SERVICE_UNAVAILABLE'
    || error.code === 'RATE_LIMITED' || error.status >= 500 || error.status === 408);
}

const publicCodes = new Set<ApiErrorCode>([
  'VALIDATION_ERROR', 'OTP_INVALID_OR_EXPIRED', 'SESSION_EXPIRED', 'SESSION_REVOKED',
  'REFRESH_ALREADY_ROTATED', 'IDEMPOTENCY_CONFLICT', 'IDEMPOTENCY_KEY_EXPIRED',
  'NICKNAME_VERSION_CONFLICT', 'ALREADY_LINKED', 'SELF_INVITATION', 'INVITATION_UNAVAILABLE',
  'COUPLE_NOT_READY', 'COUPLE_ACCESS_REVOKED', 'RATE_LIMITED', 'SERVICE_UNAVAILABLE',
  'NOT_FOUND', 'REQUEST_FAILED',
  'NOTE_UNAVAILABLE', 'NOTE_ACTION_FORBIDDEN', 'NOTE_VERSION_CONFLICT', 'NOTE_NOT_EDITABLE',
  'NOTE_NOT_SHAREABLE', 'SCHEDULE_NOT_FUTURE', 'SCHEDULE_TIME_INVALID', 'DISCUSSION_UNAVAILABLE',
  'MESSAGE_UNAVAILABLE', 'VOICE_UPLOAD_UNAVAILABLE', 'VOICE_UPLOAD_CONFLICT', 'VOICE_UPLOAD_INCOMPLETE', 'VOICE_INVALID', 'MEDIA_RANGE_INVALID',
  'ACTIVITY_UNAVAILABLE', 'PREFERENCE_VERSION_CONFLICT', 'PUSH_DEVICE_UNAVAILABLE',
]);

export type RequestOptions = { method?: 'GET' | 'POST' | 'PUT' | 'DELETE'; body?: unknown; binary?: Uint8Array; signal?: AbortSignal; token?: string; key?: string };
export type Transport = <T>(path: string, options?: RequestOptions) => Promise<T>;

export function createTransport(baseUrl: string, fetcher: typeof fetch = fetch): Transport {
  const url = new URL(baseUrl);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
    throw new Error('HTTPS_API_URL_REQUIRED');
  }
  return async <T>(path: string, options: RequestOptions = {}): Promise<T> => {
    if (!path.startsWith('/') || path.includes('://')) throw new Error('INVALID_API_PATH');
    if (options.binary && (options.body !== undefined || options.binary.byteLength < 1 || options.binary.byteLength > 262_144)) throw new ApiFailure('INVALID_RESPONSE');
    const controller = new AbortController();
    const cancel = () => controller.abort();
    options.signal?.addEventListener('abort', cancel, { once: true });
    if (options.signal?.aborted) controller.abort();
    const timeout = setTimeout(() => controller.abort(), 15_000);
    try {
      const response = await fetcher(`${baseUrl.replace(/\/$/, '')}/v1${path}`, {
        method: options.method ?? 'GET',
        headers: {
          Accept: 'application/json',
          ...(options.binary ? { 'Content-Type': 'application/octet-stream' } : options.body === undefined ? {} : { 'Content-Type': 'application/json' }),
          ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
          ...(options.key ? { 'Idempotency-Key': options.key } : {}),
        },
        ...(options.binary ? { body: Uint8Array.from(options.binary).buffer } : options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
        signal: controller.signal,
      });
      if (response.status === 204 && response.ok) return undefined as T;
      const data = await response.json().catch(() => null);
      if (!response.ok) {
        const proposed = data?.error?.code as ApiErrorCode;
        throw new ApiFailure(publicCodes.has(proposed) ? proposed : 'REQUEST_FAILED', response.status,
          typeof data?.error?.retryAt === 'string' ? data.error.retryAt : undefined,
          typeof data?.serverNow === 'string' ? data.serverNow : undefined);
      }
      if (data === null) throw new ApiFailure('INVALID_RESPONSE');
      return data as T;
    } catch (error) {
      if (error instanceof ApiFailure) throw error;
      throw new ApiFailure('NETWORK_UNAVAILABLE');
    } finally {
      clearTimeout(timeout);
      options.signal?.removeEventListener('abort', cancel);
    }
  };
}

export function errorMessage(error: unknown): string {
  if (!(error instanceof ApiFailure)) return 'Une erreur est survenue. Réessaie.';
  switch (error.code) {
    case 'NETWORK_UNAVAILABLE': return 'Connexion indisponible. Vérifie ton réseau et réessaie.';
    case 'LOCAL_STORAGE_UNAVAILABLE': return 'La note n’a pas pu être enregistrée sur cet appareil. Libère de l’espace ou réessaie. Ton texte est encore ici.';
    case 'LOCAL_CLEANUP_UNAVAILABLE': return 'Le nettoyage sécurisé de cet appareil n’a pas pu être terminé. Libère de l’espace ou réessaie après avoir déverrouillé l’appareil.';
    case 'SECURE_STORAGE_UNAVAILABLE': return 'Le stockage sécurisé est indisponible. Réessaie pour protéger ta session.';
    case 'OTP_INVALID_OR_EXPIRED': return 'Ce code ne correspond pas ou a expiré. Réessaie ou demande un nouveau code.';
    case 'INVITATION_UNAVAILABLE': return 'Ce code ne correspond pas. Vérifie-le et réessaie.';
    case 'SELF_INVITATION': return 'Ce code est le tien. Saisis celui de ton partenaire.';
    case 'ALREADY_LINKED': return 'Ton lien a changé. Nous actualisons votre espace.';
    case 'NICKNAME_VERSION_CONFLICT': return 'Ce surnom a été modifié ailleurs. Vérifie sa nouvelle valeur avant de réessayer.';
    case 'RATE_LIMITED': return 'Patiente un peu avant de réessayer.';
    case 'SESSION_REVOKED': case 'SESSION_EXPIRED': return 'Ta session a expiré. Connecte-toi à nouveau.';
    case 'COUPLE_NOT_READY': return 'Vous devez terminer votre liaison et choisir vos deux surnoms.';
    case 'COUPLE_ACCESS_REVOKED': return 'Votre lien a changé. Actualise ton espace.';
    case 'SERVICE_UNAVAILABLE': return 'Le service est momentanément indisponible. Réessaie dans un instant.';
    case 'REFRESH_ALREADY_ROTATED': return 'La session a été renouvelée ailleurs. Réessaie ou reconnecte-toi.';
    case 'IDEMPOTENCY_KEY_EXPIRED': return 'Cette demande a expiré. Recommence pour continuer.';
    case 'NOTE_UNAVAILABLE': return 'Cette note n’est plus accessible. Retrouve tes notes dans votre espace.';
    case 'NOTE_ACTION_FORBIDDEN': return 'Cette action n’est pas disponible pour cette note.';
    case 'NOTE_VERSION_CONFLICT': return 'Cette note a été modifiée ailleurs. Recharge sa version actuelle avant de la modifier.';
    case 'NOTE_NOT_EDITABLE': return 'Cette note ne peut plus être modifiée.';
    case 'NOTE_NOT_SHAREABLE': return 'Cette note est déjà partagée ou programmée. Actualise ton espace.';
    case 'SCHEDULE_NOT_FUTURE': return 'Choisis une date et une heure à venir.';
    case 'SCHEDULE_TIME_INVALID': return 'Cette heure ne correspond pas au fuseau choisi. Choisis à nouveau le moment du partage.';
    case 'DISCUSSION_UNAVAILABLE': return 'Cette discussion n’est pas accessible. Retrouve tes notes dans votre espace.';
    case 'ACTIVITY_UNAVAILABLE': return 'Cette activité n’est plus accessible. Actualise ton espace.';
    case 'PREFERENCE_VERSION_CONFLICT': return 'Ce réglage a changé sur un autre appareil. Vérifie sa valeur avant de réessayer.';
    case 'PUSH_DEVICE_UNAVAILABLE': return 'Les alertes ne peuvent pas être activées sur cet appareil pour le moment. Réessaie.';
    default: return 'La demande n’a pas abouti. Réessaie.';
  }
}
