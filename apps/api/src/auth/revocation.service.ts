import { Injectable, type BeforeApplicationShutdown } from '@nestjs/common';

/** One API process today. Cross-process/state changes also fail closed on the
 * bounded authorizer; never retain a DB lock for the duration of an audio GET. */
@Injectable()
export class RevocationService implements BeforeApplicationShutdown {
  private readonly streams = new Map<string, Set<() => void>>();
  private readonly discussions = new Map<string, Set<() => void>>();
  private readonly couples = new Map<string, Set<() => void>>();
  private readonly lifecycleListeners = new Set<(coupleId: string) => void>();
  revokeSession(sessionId: string) {
    for (const abort of this.streams.get(sessionId) ?? []) abort();
  }
  revokeDiscussion(discussionId: string) {
    for (const abort of this.discussions.get(discussionId) ?? []) abort();
  }
  revokeCouple(coupleId: string) { for (const abort of this.couples.get(coupleId) ?? []) abort(); }
  onCoupleEnded(listener: (coupleId: string) => void) {
    this.lifecycleListeners.add(listener); return () => { this.lifecycleListeners.delete(listener); };
  }
  notifyCoupleEnded(coupleId: string) { for (const listener of this.lifecycleListeners) listener(coupleId); }
  beforeApplicationShutdown() { for (const id of this.streams.keys()) this.revokeSession(id); }
  watch(sessionId: string, check: () => Promise<void>, abort: () => void, discussionId?: string, coupleId?: string) {
    const group = this.streams.get(sessionId) ?? new Set();
    if (group.size >= 4 || [...this.streams.values()].reduce((sum, set) => sum + set.size, 0) >= 128) return null;
    group.add(abort); this.streams.set(sessionId, group);
    const discussion = discussionId ? this.discussions.get(discussionId) ?? new Set<() => void>() : undefined;
    if (discussionId && discussion) { discussion.add(abort); this.discussions.set(discussionId, discussion); }
    const couple = coupleId ? this.couples.get(coupleId) ?? new Set<() => void>() : undefined;
    if (coupleId && couple) { couple.add(abort); this.couples.set(coupleId, couple); }
    let closed = false; let checking = false;
    const timer = setInterval(() => {
      if (closed || checking) return;
      checking = true;
      const deadline = setTimeout(abort, 2000); deadline.unref();
      void check().catch(abort).finally(() => { clearTimeout(deadline); checking = false; });
    }, 500);
    timer.unref();
    return () => {
      closed = true; clearInterval(timer); group.delete(abort); if (!group.size) this.streams.delete(sessionId);
      if (discussionId && discussion) { discussion.delete(abort); if (!discussion.size) this.discussions.delete(discussionId); }
      if (coupleId && couple) { couple.delete(abort); if (!couple.size) this.couples.delete(coupleId); }
    };
  }
}
