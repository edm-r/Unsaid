import type { ZodType } from 'zod';
import { z } from 'zod';
import { idempotencyKeySchema } from '@unsaid/contracts';
import { DomainError } from './domain-error.js';

export function parse<T>(schema: ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body);
  if (!result.success) {
    const fields = result.error.issues.map((issue) => ({
      field: ['email', 'code', 'nickname', 'expectedVersion', 'refreshToken', 'content', 'cursor', 'limit'].includes(String(issue.path[0])) ? String(issue.path[0]) : 'request',
      rule: 'INVALID',
    }));
    throw new DomainError('VALIDATION_ERROR', 400, undefined, fields);
  }
  return result.data;
}
export function requestKey(value: string | undefined): string { return parse(idempotencyKeySchema, value); }
export function resourceId(value: string): string { return parse(z.uuid(), value); }
