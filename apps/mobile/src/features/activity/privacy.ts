import type { QueryClient } from '@tanstack/react-query';

let version = 0;
const listeners = new Set<() => void>();
export const activityPrivacy = {
  snapshot: () => version,
  subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
};
/** No resource IDs enter the client activity projection. Purge the whole collection conservatively. */
export function clearActivityQueries(client: QueryClient) {
  ++version; // Fence outstanding reads before notifying React or cancelling requests.
  for (const query of client.getQueryCache().findAll({ queryKey: ['activity'] })) {
    void client.cancelQueries({ queryKey: query.queryKey, exact: true });
    query.setState({ data: undefined, dataUpdatedAt: 0, error: null, status: 'pending', fetchStatus: 'idle' });
    client.removeQueries({ queryKey: query.queryKey, exact: true });
  }
  for (const listener of listeners) listener();
}
