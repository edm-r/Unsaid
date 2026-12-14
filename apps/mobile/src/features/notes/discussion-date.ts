import { focusManager } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

/** Presentation only: the server still owns every opening/access instant. */
export function discussionDateLabel(openedAt: string, now: number, timeZone?: string) {
  const format = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', timeZone });
  const date = format.format(new Date(openedAt));
  return date === format.format(new Date(now)) ? 'Aujourd’hui' : date;
}

export function useDiscussionDateLabel(openedAt?: string) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!openedAt) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const update = () => {
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
      if (!focusManager.isFocused()) return;
      const current = Date.now();
      setNow(current);
      // Local calendar arithmetic follows 23/25-hour DST days as well.
      const midnight = new Date(current);
      midnight.setHours(24, 0, 0, 0);
      timer = setTimeout(update, Math.max(1, midnight.getTime() - current));
    };
    const unsubscribe = focusManager.subscribe(update);
    update();
    return () => { unsubscribe(); if (timer !== undefined) clearTimeout(timer); };
  }, [openedAt]);
  return openedAt ? discussionDateLabel(openedAt, now) : '';
}
