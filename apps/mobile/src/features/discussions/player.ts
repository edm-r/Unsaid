import { randomUUID } from 'expo-crypto';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useAuth } from '@/auth/provider';
import { useNoteScope } from '@/features/notes/queries';
import { useProtection } from '@/features/protection/provider';
import { playVoiceAsync, seekVoiceAsync, stopVoiceAsync, subscribeVoicePlayback } from './voice-native';
import type { VoicePlaybackSource, VoicePlaybackState, VoiceScope } from './voice-types';

type Source = { type: 'local'; token: string } | { type: 'remote'; messageId: string; byteSize: number; sha256: string; durationMs: number };
/** One player per visible discussion, stopped before navigation, recording or scope loss. */
export function useVoicePlayer(coupleId: string, discussionId: string) {
  const { outbox, snapshot } = useAuth();
  const { canInteract, subscribeLocked } = useProtection();
  const client = useQueryClient();
  const scope = useNoteScope(coupleId);
  const [state, setState] = useState<VoicePlaybackState | null>(null);
  const [messageId, setMessageId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const active = useRef<{ playbackId: string; messageId: string; scope: VoiceScope; source: Source; refreshing: boolean; lastRefresh: number; credential?: string; startAt: number; ended: boolean } | null>(null);
  const live = useRef(true);
  const current = useRef(scope);
  useLayoutEffect(() => { current.current = scope; });
  const available = () => live.current && current.current.isCurrent() && outbox.allowsDiscussion(discussionId) && canInteract();
  const release = async (playbackId: string) => {
    await stopVoiceAsync(playbackId).catch(() => undefined);
    await outbox.cleanupVoiceFiles().catch(() => undefined);
  };
  const stop = async () => {
    const previous = active.current; active.current = null;
    if (live.current) { setState(null); setMessageId(null); }
    if (previous) await release(previous.playbackId);
  };
  const latestStop = useRef(stop);
  useLayoutEffect(() => { latestStop.current = stop; });
  const start = async (request: NonNullable<typeof active.current>, renew = false) => {
    let source: VoicePlaybackSource;
    if (request.source.type === 'local') source = request.source;
    else {
      const token = await current.current.session.realtimeCredential(current.current.generation, renew ? request.credential : undefined);
      request.credential = token;
      const base = process.env.EXPO_PUBLIC_API_URL ?? 'https://13.62.247.76';
      source = { type: 'remote', byteSize: request.source.byteSize, sha256: request.source.sha256, durationMs: request.source.durationMs,
        url: `${base.replace(/\/$/, '')}/v1/couples/${encodeURIComponent(coupleId)}/discussions/${encodeURIComponent(discussionId)}/messages/${encodeURIComponent(request.source.messageId)}/audio`,
        authorization: `Bearer ${token}` };
    }
    if (!available() || active.current !== request) return;
    await playVoiceAsync({ playbackId: request.playbackId, scope: request.scope, source });
    if (available() && active.current === request && request.startAt > 0) await seekVoiceAsync(request.playbackId, request.startAt);
  };
  const handler = useRef<(event: VoicePlaybackState) => void>(() => undefined);
  const handle = (event: VoicePlaybackState) => {
    const request = active.current;
    if (!request || event.playbackId !== request.playbackId || !available()) return;
    if (!request.ended && (event.phase === 'finished' || event.phase === 'stopped')) {
      request.ended = true;
      // Close/join the native reader before retrying its durable ACK cleanup.
      void release(request.playbackId);
    }
    setState(event);
    if (event.needsAuth && request.source.type === 'remote' && !request.refreshing && Date.now() - request.lastRefresh >= 30_000) {
      request.refreshing = true; request.lastRefresh = Date.now(); request.startAt = event.positionMs;
      void start(request, true).catch(() => { if (available() && active.current === request) { setError('La lecture de ce vocal est indisponible.'); void stop(); } })
        .finally(() => { request.refreshing = false; });
    } else if (event.error) {
      setError(event.error === 'VOICE_ACCESS_REVOKED' ? 'Ce vocal n’est plus accessible.' : 'La lecture de ce vocal est indisponible.');
      if (event.error === 'VOICE_ACCESS_REVOKED') {
        // A denied media read is not proof that the whole thread was deleted.
        // Reauthorize its metadata immediately; that canonical refusal owns purge.
        void client.invalidateQueries({ queryKey: ['discussion', current.current.generation, coupleId, discussionId] }).catch(() => undefined);
        void client.invalidateQueries({ queryKey: ['messages', current.current.generation, coupleId, discussionId] }).catch(() => undefined);
        void client.invalidateQueries({ queryKey: ['bootstrap', current.current.generation] }).catch(() => undefined);
      }
      void stop();
    }
  };
  useLayoutEffect(() => { handler.current = handle; });
  useEffect(() => {
    live.current = true;
    let subscription: { remove(): void } | undefined;
    // Native module loading is lazy: a malformed incoming note cannot open the
    // microphone, and a missing module is reported only when voice is requested.
    try { subscription = subscribeVoicePlayback(event => handler.current(event)); } catch { /* Full native builds must supply the module. */ }
    const app = AppState.addEventListener('change', next => { if (next !== 'active') void latestStop.current(); });
    const locked = subscribeLocked(() => { void latestStop.current(); });
    return () => { live.current = false; subscription?.remove(); app.remove(); locked(); void latestStop.current(); };
    // Each mounted route owns one player; token/scope checks use current refs.
  }, [coupleId, discussionId, scope.generation, subscribeLocked]);
  async function play(id: string, source: Source, startAt = 0) {
    if (!available() || !snapshot.accountId) return;
    await stop(); if (!available()) return;
    const request = { playbackId: randomUUID(), messageId: id, scope: { accountId: snapshot.accountId, coupleId, discussionId }, source, refreshing: false, lastRefresh: -Infinity, startAt, ended: false };
    active.current = request; setMessageId(id); setError(null);
    setState({ playbackId: request.playbackId, phase: 'loading', positionMs: 0, durationMs: source.type === 'remote' ? source.durationMs : 0, needsAuth: false });
    try { await start(request); }
    catch { if (available() && active.current === request) { setError('La lecture de ce vocal est indisponible.'); await stop(); } }
  }
  async function seek(id: string, source: Source, positionMs: number) {
    const request = active.current;
    if (request?.messageId === id && !request.ended && available()) {
      try { await seekVoiceAsync(request.playbackId, positionMs); } catch { if (available()) setError('La lecture de ce vocal est indisponible.'); }
    } else await play(id, source, positionMs);
  }
  return { state, messageId, error, play, stop, seek };
}
