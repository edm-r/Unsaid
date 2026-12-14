import { randomUUID } from 'expo-crypto';
import { useEffect, useRef, useState } from 'react';
import { ApiFailure } from '@/api/client';

/** Retain an operation key across uncertain network failures; never log its body. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const active = useRef(true);
  const lock = useRef(false);
  const pending = useRef<{ fingerprint: string; key: string } | null>(null);
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  async function run<T>(fingerprint: string, operation: (key: string, isCurrent: () => boolean) => Promise<T>, onSuccess?: (result: T) => void) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true); setError(null);
    if (pending.current?.fingerprint !== fingerprint) pending.current = { fingerprint, key: randomUUID() };
    try {
      const result = await operation(pending.current.key, () => active.current);
      pending.current = null;
      if (active.current) onSuccess?.(result);
    } catch (failure) {
      if (failure instanceof ApiFailure && failure.status >= 400 && failure.status < 500) pending.current = null;
      if (active.current) setError(failure);
    } finally {
      lock.current = false;
      if (active.current) setBusy(false);
    }
  }
  return { busy, error, run, clearError: () => setError(null) };
}

export function useServerCountdown(deadline?: string, serverNow?: string) {
  const [clock, setClock] = useState(() => { const now = Date.now(); return { serverNow, sampledAt: now, now }; });
  useEffect(() => {
    const sampledAt = Date.now();
    const id = setInterval(() => setClock({ serverNow, sampledAt, now: Date.now() }), 1000);
    return () => clearInterval(id);
  }, [serverNow]);
  const effectiveNow = serverNow ? Date.parse(serverNow) + (clock.serverNow === serverNow ? clock.now - clock.sampledAt : 0) : clock.now;
  const remaining = deadline ? Math.ceil((Date.parse(deadline) - effectiveNow) / 1000) : 0;
  return Number.isFinite(remaining) ? Math.max(0, remaining) : 0;
}
