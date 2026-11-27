import { useQuery, useQueryClient } from '@tanstack/react-query';
import { activityOpenResponseSchema, activityPageSchema, activityReadResponseSchema, notificationPreferencesSchema, pushDeviceResponseSchema, type ActivityPage, type Bootstrap } from '@unsaid/contracts';
import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type PropsWithChildren } from 'react';
import { Alert, AppState, Platform } from 'react-native';
import { ApiFailure, errorMessage } from '@/api/client';
import { useAuth, useBootstrap } from '@/auth/provider';
import { useProtection } from '@/features/protection/provider';
import { useSeparationPending } from '@/features/couples/use-couple-separation';
import { activityIdFromPayload, destinationMatchesBootstrap, mergeActivityPage } from './data';
import { devicePermission, expoToken, installationId, type DevicePermission } from './native';
import { activityPrivacy } from './privacy';

function decode<T>(schema: { safeParse(value: unknown): { success: boolean; data?: T } }, raw: unknown): T {
  const result = schema.safeParse(raw);
  if (!result.success) throw new ApiFailure('INVALID_RESPONSE');
  return result.data!;
}
export function ActivityProvider({ children }: PropsWithChildren) {
  const auth = useAuth();
  const bootstrap = useBootstrap();
  const protection = useProtection();
  const client = useQueryClient();
  const account = auth.snapshot.accountId;
  const generation = auth.snapshot.generation;
  const couple = bootstrap.data?.couple?.id ?? null;
  const separating = useSeparationPending(couple);
  const privacyVersion = useSyncExternalStore(activityPrivacy.subscribe, activityPrivacy.snapshot, activityPrivacy.snapshot);
  const scope = `${generation}:${account ?? ''}:${couple ?? ''}:${separating}:${privacyVersion}`;
  const activeScope = useRef(scope);
  const currentProtection = useRef(protection);
  useLayoutEffect(() => { currentProtection.current = protection; }, [protection]);
  const [foreground, setForeground] = useState(AppState.currentState === 'active');
  const [permission, setPermission] = useState<DevicePermission | null>(null);
  const [binding, setBinding] = useState<{ scope: string; registered: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [pending, setPending] = useState<{ id: string; scope: string } | null>(null);
  const [extra, setExtra] = useState<ActivityPage>();
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const mutation = useRef(false);
  const paging = useRef(false);
  const registering = useRef<{ scope: string; promise: Promise<void> } | null>(null);
  const opening = useRef(false);
  const openVersion = useRef(0);
  const scopeCurrent = useCallback(() => {
    const current = auth.session.snapshot();
    const canonical = client.getQueryData<Bootstrap>(['bootstrap', generation]);
    return activeScope.current === scope && activityPrivacy.snapshot() === privacyVersion && current.status === 'signedIn' && current.accountId === account && current.generation === generation
      && !!canonical && canonical.self.id === account && (canonical.couple?.id ?? null) === couple && (!couple || !auth.outbox.separationPending(couple));
  }, [auth.session, auth.outbox, client, generation, account, couple, scope, privacyVersion]);
  const assertCurrent = useCallback(() => { if (!scopeCurrent()) throw new ApiFailure('STALE_SESSION'); }, [scopeCurrent]);
  const key = ['activity', generation, account, couple, separating, privacyVersion] as const;
  const preferenceKey = ['notification-preferences', generation, account, privacyVersion] as const;
  const enabled = auth.initialReady && !auth.initialError && !auth.pendingAccountPurge && !separating && auth.snapshot.status === 'signedIn' && !!account && bootstrap.data?.self.id === account;
  const activity = useQuery({ queryKey: key, enabled: enabled && foreground, gcTime: 0,
    queryFn: async () => { assertCurrent(); const result = decode(activityPageSchema, await auth.session.request('/me/activity')); assertCurrent(); return mergeActivityPage(client.getQueryData(key), result, false); },
    refetchInterval: 5_000, refetchIntervalInBackground: false,
  });
  const preferences = useQuery({ queryKey: preferenceKey, enabled: enabled && foreground, gcTime: 0,
    queryFn: async () => {
      assertCurrent(); const result = decode(notificationPreferencesSchema, await auth.session.request('/me/notification-preferences')); assertCurrent();
      const known = client.getQueryData<import('@unsaid/contracts').NotificationPreferences>(preferenceKey);
      return known && known.version > result.version ? known : result;
    },
    refetchInterval: 30_000, refetchIntervalInBackground: false,
  });
  const page = !enabled ? undefined : activity.data && extra?.revision === activity.data.revision ? mergeActivityPage(activity.data, extra, true) : activity.data;
  useLayoutEffect(() => {
    const previous = activeScope.current;
    activeScope.current = scope;
    if (previous !== scope) {
      ++openVersion.current; opening.current = false;
      setExtra(undefined); setPending(null); setPermission(null); setBinding(null); setError(null); setBusy(false); setOpeningId(null); setLoadingMore(false);
      client.removeQueries({ queryKey: ['activity'], predicate: query => query.queryKey[1] !== generation || query.queryKey[2] !== account || query.queryKey[3] !== couple || query.queryKey[4] !== separating || query.queryKey[5] !== privacyVersion });
      client.removeQueries({ queryKey: ['notification-preferences'], predicate: query => query.queryKey[1] !== generation || query.queryKey[2] !== account || query.queryKey[3] !== privacyVersion });
    }
    return () => { activeScope.current = 'disposed'; };
  }, [scope, client, generation, account, couple, separating, privacyVersion]);
  const register = useCallback(async () => {
    if (registering.current?.scope === scope) return registering.current.promise;
    const task = (async () => {
      assertCurrent();
      setBinding({ scope, registered: false });
      const allowed = await devicePermission(); assertCurrent(); setPermission(allowed);
      const id = await installationId(); assertCurrent();
      const token = allowed.permission === 'GRANTED' ? await expoToken() : null; assertCurrent();
      if (Platform.OS !== 'android' && Platform.OS !== 'ios') throw new ApiFailure('PUSH_DEVICE_UNAVAILABLE');
      const result = decode(pushDeviceResponseSchema, await auth.session.request(`/me/push-devices/${id}`, { method: 'PUT', body: { platform: Platform.OS, permission: allowed.permission, token } }));
      assertCurrent();
      if (result.installationId !== id || result.permission !== allowed.permission || (allowed.permission === 'GRANTED' && !result.registered)) throw new ApiFailure('INVALID_RESPONSE');
      setBinding({ scope, registered: result.registered && result.permission === 'GRANTED' });
    })();
    const owned = { scope, promise: task };
    registering.current = owned;
    try { await task; } finally { if (registering.current === owned) registering.current = null; }
  }, [assertCurrent, auth.session, scope]);
  useEffect(() => {
    if (!enabled || !foreground) return;
    let active = true;
    void devicePermission().then(value => { if (active && scopeCurrent()) setPermission(value); }).catch(() => { if (active && scopeCurrent()) setError(new ApiFailure('PUSH_DEVICE_UNAVAILABLE')); });
    if (preferences.data?.pushEnabled && preferences.data.deliveryAvailable) void register().catch(cause => { if (active && scopeCurrent()) setError(cause); });
    return () => { active = false; };
  }, [enabled, foreground, scopeCurrent, preferences.data?.pushEnabled, preferences.data?.deliveryAvailable, register]);
  useEffect(() => {
    const listener = AppState.addEventListener('change', state => setForeground(state === 'active'));
    return () => listener.remove();
  }, []);
  useEffect(() => {
    // Foreground activity is shown in the centre; do not present duplicate banners.
    Notifications.setNotificationHandler({ handleNotification: async () => ({ shouldPlaySound: false, shouldSetBadge: false, shouldShowBanner: false, shouldShowList: false }) });
    const receive = (response: Notifications.NotificationResponse) => {
      if (!enabled) return;
      const id = activityIdFromPayload(response.notification.request.content.data);
      if (response.actionIdentifier === Notifications.DEFAULT_ACTION_IDENTIFIER && id && scopeCurrent()) setPending({ id, scope });
      Notifications.clearLastNotificationResponse();
    };
    const tapped = Notifications.addNotificationResponseReceivedListener(receive);
    const received = Notifications.addNotificationReceivedListener(() => { if (scopeCurrent()) void client.invalidateQueries({ queryKey: ['activity', generation, account] }); });
    const rotated = Notifications.addPushTokenListener(() => { if (scopeCurrent() && preferences.data?.pushEnabled) void register().catch(cause => { if (scopeCurrent()) setError(cause); }); });
    // Wait for the restored, verified account before consuming a cold-start tap.
    if (enabled) { const last = Notifications.getLastNotificationResponse(); if (last) receive(last); }
    return () => { tapped.remove(); received.remove(); rotated.remove(); };
  }, [enabled, scope, scopeCurrent, client, generation, account, register, preferences.data?.pushEnabled]);
  const openActivity = useCallback(async (id: string, fromNotification = false) => {
    if (opening.current || !scopeCurrent()) return false;
    if (!currentProtection.current.canInteract()) { setPending({ id, scope }); return false; }
    const version = ++openVersion.current;
    const valid = () => scopeCurrent() && openVersion.current === version;
    const requireCurrent = () => { if (!valid()) throw new ApiFailure('STALE_SESSION'); };
    opening.current = true; setOpeningId(id); setError(null);
    try {
      const fresh = await bootstrap.refetch(); requireCurrent();
      if (fresh.error) throw fresh.error;
      if (!fresh.data) throw new ApiFailure('INVALID_RESPONSE');
      if (!currentProtection.current.canInteract()) { setPending({ id, scope }); return false; }
      const result = decode(activityOpenResponseSchema, await auth.session.request(`/me/activity/${id}/open`)); requireCurrent();
      if (!currentProtection.current.canInteract()) { setPending({ id, scope }); return false; }
      const canonical = client.getQueryData<Bootstrap>(['bootstrap', generation]);
      if (!canonical || !destinationMatchesBootstrap(result.destination, canonical)) throw new ApiFailure('ACTIVITY_UNAVAILABLE');
      decode(activityReadResponseSchema, await auth.session.request(`/me/activity/${id}/read`, { method: 'PUT', body: {} })); requireCurrent();
      if (!currentProtection.current.canInteract()) { setPending({ id, scope }); return false; }
      setPending(null);
      void client.invalidateQueries({ queryKey: ['activity', generation, account] });
      if (result.destination.screen === 'CONNECTION') router.push('/connection');
      else if (result.destination.screen === 'SPACE') router.push('/space');
      else router.push({ pathname: '/discussion', params: { coupleId: result.destination.coupleId, discussionId: result.destination.discussionId } });
      return true;
    } catch (cause) {
      if (valid()) {
        setError(cause); setPending(null);
        if (fromNotification && currentProtection.current.canInteract() && AppState.currentState === 'active') Alert.alert('Ouvrir cette activité', errorMessage(cause));
      }
      return false;
    }
    finally { if (valid()) { opening.current = false; setOpeningId(null); } }
  }, [scopeCurrent, scope, bootstrap, auth.session, client, generation, account]);
  function cancelOpen() { ++openVersion.current; opening.current = false; setOpeningId(null); setPending(null); }
  useEffect(() => {
    let active = true;
    if (pending?.scope === scope && foreground && protection.snapshot.access === 'open') void Promise.resolve().then(() => { if (active) void openActivity(pending.id, true); });
    return () => { active = false; };
  }, [pending, scope, foreground, protection.snapshot.access, openActivity]);
  async function setPushEnabled(pushEnabled: boolean) {
    if (mutation.current || !scopeCurrent() || !protection.canInteract() || !preferences.data) return;
    mutation.current = true; setBusy(true); setError(null);
    try {
      if (pushEnabled) {
        if (!preferences.data.deliveryAvailable) throw new ApiFailure('SERVICE_UNAVAILABLE');
        const allowed = await devicePermission(true); assertCurrent(); setPermission(allowed);
        if (allowed.permission !== 'GRANTED') return;
        await register(); assertCurrent();
      }
      const next = decode(notificationPreferencesSchema, await auth.session.request('/me/notification-preferences', { method: 'PUT', body: { pushEnabled, expectedVersion: preferences.data.version } })); assertCurrent();
      client.setQueryData(preferenceKey, next);
    } catch (cause) { if (scopeCurrent()) { setError(cause); await preferences.refetch(); } }
    finally { mutation.current = false; if (scopeCurrent()) setBusy(false); }
  }
  async function loadMore() {
    if (!page?.nextCursor || paging.current || !scopeCurrent()) return;
    paging.current = true; setLoadingMore(true);
    try {
      const next = decode(activityPageSchema, await auth.session.request(`/me/activity?cursor=${page.nextCursor}`)); assertCurrent();
      if (next.revision !== page.revision) { setExtra(undefined); await activity.refetch(); }
      else setExtra(mergeActivityPage(page, next, true));
    } catch (cause) { if (scopeCurrent()) setError(cause); }
    finally { paging.current = false; if (scopeCurrent()) setLoadingMore(false); }
  }
  return <Context.Provider value={{ activity, preferences, page, permission, registered: binding?.scope === scope && binding.registered, busy, error, openingId, loadingMore, cancelOpen, openActivity, setPushEnabled, loadMore, clearError: () => setError(null) }}>{children}</Context.Provider>;
}
type ContextValue = {
  activity: { isPending: boolean; isFetching: boolean; error: unknown; refetch(): Promise<unknown> };
  preferences: { data?: import('@unsaid/contracts').NotificationPreferences; isPending: boolean; error: unknown; refetch(): Promise<unknown> };
  page?: ActivityPage; permission: DevicePermission | null; registered: boolean; busy: boolean; error: unknown;
  openingId: string | null; loadingMore: boolean; cancelOpen(): void;
  openActivity(id: string): Promise<boolean>; setPushEnabled(enabled: boolean): Promise<void>; loadMore(): Promise<void>; clearError(): void;
};
const Context = createContext<ContextValue | null>(null);
export function useActivity() { const value = useContext(Context); if (!value) throw new Error('ACTIVITY_PROVIDER_REQUIRED'); return value; }
