import { focusManager, onlineManager, useQueryClient } from '@tanstack/react-query';
import { useEffect, useLayoutEffect, useRef } from 'react';
import { io, type Socket } from 'socket.io-client';
import { z } from 'zod';
import { coupleLifecycleChangedSchema, discussionLifecycleChangedSchema, messagesChangedSchema } from '@unsaid/contracts';
import { useAuth } from '@/auth/provider';
import { reconcileClosure } from '@/features/discussions/closure';
import type { ClosureResponse } from '@unsaid/contracts';
import { notesKey } from './data';
import { useNoteScope } from './queries';

const changedSchema = z.object({ coupleId: z.uuid(), version: z.number().int().nonnegative() }).strict();
export function noteInvalidation(value: unknown, coupleId: string, lastVersion: number): number | null {
  const parsed = changedSchema.safeParse(value);
  return parsed.success && parsed.data.coupleId === coupleId && parsed.data.version > lastVersion ? parsed.data.version : null;
}

/** Sockets only invalidate memory. Reconnect/foreground always re-read REST. */
export function useNotesRealtime(coupleId: string) {
  const scope = useNoteScope(coupleId);
  const { outbox } = useAuth();
  const client = useQueryClient();
  const current = useRef(scope);
  useLayoutEffect(() => { current.current = scope; });
  useEffect(() => {
    if (!scope.allowed) return;
    let stopped = false;
    let socket: Socket | null = null;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let attempt = 0;
    let version = -1;
    const active = () => !stopped && current.current.isCurrent() && focusManager.isFocused() && onlineManager.isOnline();
    const refresh = () => {
      if (!active()) return;
      void client.invalidateQueries({ queryKey: notesKey(scope.generation, coupleId) }).catch(() => undefined);
      void client.invalidateQueries({ queryKey: ['discussion', scope.generation, coupleId] }).catch(() => undefined);
      void client.invalidateQueries({ queryKey: ['messages', scope.generation, coupleId] }).catch(() => undefined);
      void client.invalidateQueries({ queryKey: ['closure', scope.generation, coupleId] }).catch(() => undefined);
      void client.invalidateQueries({ queryKey: ['bootstrap', scope.generation] }).catch(() => undefined);
    };
    const disconnect = () => {
      if (retry) clearTimeout(retry);
      retry = undefined;
      socket?.removeAllListeners();
      socket?.disconnect();
      socket = null;
    };
    const schedule = () => {
      if (!active() || retry) return;
      retry = setTimeout(() => { retry = undefined; connect(); }, Math.min(30_000, 1000 * 2 ** Math.min(attempt++, 5)));
    };
    const connect = () => {
      if (!active() || socket?.connected) return;
      disconnect();
      const candidate = socket = io(process.env.EXPO_PUBLIC_API_URL ?? 'https://13.62.247.76', {
        path: '/v1/realtime', transports: ['websocket'], autoConnect: false,
        forceNew: true, reconnection: false, timeout: 10_000,
        auth: (callback) => {
          void scope.session.realtimeCredential(scope.generation).then((accessToken) => {
            if (active() && socket === candidate) callback({ coupleId, accessToken });
          }).catch(() => { if (socket === candidate) { disconnect(); schedule(); } });
        },
      });
      candidate.on('connect', () => {
        if (!active() || socket !== candidate) { candidate.disconnect(); return; }
        attempt = 0; version = -1; refresh();
      });
      candidate.on('notes:changed', (value: unknown) => {
        if (!active() || socket !== candidate) return;
        const next = noteInvalidation(value, coupleId, version);
        if (next !== null) { version = next; refresh(); }
      });
      candidate.on('messages:changed', (value: unknown) => {
        if (!active() || socket !== candidate) return;
        const event = messagesChangedSchema.safeParse(value);
        if (!event.success || event.data.coupleId !== coupleId) return;
        // Invalidation contains no private text/audio. The REST read is scoped
        // and reauthorized, including after a reconnect or a missed event.
        void client.invalidateQueries({ queryKey: ['messages', scope.generation, coupleId, event.data.discussionId] }).catch(() => undefined);
      });
      candidate.on('discussions:lifecycle', (value: unknown) => {
        if (!active() || socket !== candidate) return;
        const event = discussionLifecycleChangedSchema.safeParse(value);
        if (!event.success || event.data.coupleId !== coupleId) return;
        // A socket can only request an authorized read. It cannot manufacture
        // either consent or a deletion barrier on the device.
        void outbox.readDiscussionClosure(event.data.discussionId).then(result => {
          if (!active() || socket !== candidate) return;
          client.setQueryData<ClosureResponse>(['closure', scope.generation, coupleId, event.data.discussionId], previous => reconcileClosure(previous, result));
          refresh();
        }).catch(() => undefined);
      });
      candidate.on('couples:lifecycle', (value: unknown) => {
        if (!active() || socket !== candidate) return;
        const event = coupleLifecycleChangedSchema.safeParse(value);
        if (!event.success || event.data.coupleId !== coupleId) return;
        // Hints carry no private history and cannot manufacture a separation.
        // The authenticated REST result installs the local deletion barrier.
        void outbox.readCoupleSeparation(coupleId, scope.generation).catch(() => {
          void client.invalidateQueries({ queryKey: ['bootstrap', scope.generation] }).catch(() => undefined);
        });
      });
      candidate.on('connect_error', schedule);
      candidate.on('disconnect', () => { refresh(); schedule(); });
      candidate.connect();
    };
    const reconcile = () => { if (active()) void outbox.reconcileDiscussionClosures().catch(() => undefined); };
    const update = () => { if (active()) { refresh(); connect(); reconcile(); } else disconnect(); };
    const scan = setInterval(reconcile, 15_000);
    const focus = focusManager.subscribe(update);
    const online = onlineManager.subscribe(update);
    update();
    return () => { stopped = true; clearInterval(scan); focus(); online(); disconnect(); };
  }, [client, coupleId, outbox, scope.allowed, scope.generation, scope.session]);
}
