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
  const [tick, setTick] = useState(0);
  const reference = useRef({ serverNow, offset: serverNow ? Date.parse(serverNow) - Date.now() : 0 });
  if (reference.current.serverNow !== serverNow) reference.current = { serverNow, offset: serverNow ? Date.parse(serverNow) - Date.now() : 0 };
  useEffect(() => { const id = setInterval(() => setTick((value) => value + 1), 1000); return () => clearInterval(id); }, []);
  void tick;
  const remaining = deadline ? Math.ceil((Date.parse(deadline) - Date.now() - reference.current.offset) / 1000) : 0;
  return Number.isFinite(remaining) ? Math.max(0, remaining) : 0;
}
