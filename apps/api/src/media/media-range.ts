import { DomainError } from '../common/domain-error.js';

export function mediaRange(value: string | undefined, total: number): { start: number; end: number } | null {
  if (value === undefined) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(value);
  if (!match || (!match[1] && !match[2]) || match[1]!.length > 16 || match[2]!.length > 16) throw new DomainError('MEDIA_RANGE_INVALID', 416);
  const start = match[1] ? Number(match[1]) : Math.max(0, total - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(total - 1, Number(match[2])) : total - 1;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= total || (!match[1] && Number(match[2]) === 0)) {
    throw new DomainError('MEDIA_RANGE_INVALID', 416);
  }
  return { start, end };
}
