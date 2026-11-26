import type { Activity, ActivityDestination, ActivityKind, ActivityPage, Bootstrap } from '@unsaid/contracts';
import { z } from 'zod';

const payloadSchema = z.object({ schemaVersion: z.literal(1), activityId: z.uuid() }).strict();
export function activityIdFromPayload(payload: unknown): string | null {
  const parsed = payloadSchema.safeParse(payload);
  return parsed.success ? parsed.data.activityId : null;
}
export const activityCopy: Record<ActivityKind, string> = {
  INVITATION_ACCEPTED: 'Votre lien est créé. Votre espace vous attend.',
  NOTE_DEPOSITED: 'Une nouvelle note a été déposée dans votre espace.',
  SHARE_REQUESTED: 'Une demande de partage t’attend.',
  NOTE_REVEALED: 'Une note est partagée. Votre discussion est ouverte.',
  MESSAGE_RECEIVED: 'Un nouveau message t’attend dans votre discussion.',
  CLOSURE_REQUESTED: 'Ton partenaire souhaite clôturer une discussion.',
  COUPLE_ENDED: 'Votre liaison a pris fin. Ton espace est prêt pour la suite.',
};
export function activityTime(createdAt: string, now: number): string {
  const date = new Date(createdAt);
  if (now - date.getTime() < 60_000) return 'À l’instant';
  if (now - date.getTime() < 3_600_000) return `Il y a ${Math.max(1, Math.floor((now - date.getTime()) / 60_000))} min`;
  return new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(date);
}
/** A cursor read must not resurrect an item removed from a newer first page. */
export function mergeActivityPage(previous: ActivityPage | undefined, next: ActivityPage, append: boolean): ActivityPage {
  if (!previous || !append) return previous && previous.revision > next.revision ? previous : next;
  if (previous.revision !== next.revision) return previous;
  const items = new Map<string, Activity>();
  for (const item of [...previous.items, ...next.items]) {
    const known = items.get(item.id);
    items.set(item.id, known?.readAt && !item.readAt ? known : item);
  }
  return { ...next, items: [...items.values()] };
}
export function destinationMatchesBootstrap(destination: ActivityDestination, bootstrap: Bootstrap): boolean {
  if (destination.screen === 'CONNECTION') return bootstrap.gate !== 'READY';
  return bootstrap.gate === 'READY' && bootstrap.couple?.id === destination.coupleId;
}
