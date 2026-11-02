import { HttpException } from '@nestjs/common';
import type { ApiErrorCode } from '@unsaid/contracts';

export class DomainError extends HttpException {
  constructor(readonly code: ApiErrorCode, status: number, readonly retryAt?: Date,
    readonly fields?: { field: string; rule: string }[]) {
    super(code, status);
  }
}
