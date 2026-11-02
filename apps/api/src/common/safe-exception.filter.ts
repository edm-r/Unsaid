import { ArgumentsHost, Catch, ExceptionFilter, HttpException } from '@nestjs/common';
import type { Response } from 'express';
import type { ApiErrorCode } from '@unsaid/contracts';
import { operationalLog } from './operational-log.js';
import { DomainError } from './domain-error.js';

@Catch()
export class SafeExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();
    let status = exception instanceof HttpException ? exception.getStatus() : 500;
    const driverCode = typeof exception === 'object' && exception !== null && 'code' in exception ? String(exception.code) : '';
    if (['P1000', 'P1001', 'P1002', 'P1017', 'P2024', 'ECONNREFUSED'].includes(driverCode)) status = 503;
    let code: ApiErrorCode = status === 503 ? 'SERVICE_UNAVAILABLE' : status === 404 ? 'NOT_FOUND' : 'REQUEST_FAILED';
    if (exception instanceof DomainError) code = exception.code;
    if (status >= 500) operationalLog('http_request_failed');
    if (exception instanceof DomainError && exception.retryAt) {
      response.setHeader('Retry-After', Math.max(1, Math.ceil((exception.retryAt.getTime() - Date.now()) / 1000)));
    }
    response.status(status).json({
      error: {
        code,
        ...(exception instanceof DomainError && exception.retryAt ? { retryAt: exception.retryAt.toISOString() } : {}),
        ...(exception instanceof DomainError && exception.fields ? { fields: exception.fields } : {}),
      },
      requestId: String(response.getHeader('X-Request-Id') ?? ''),
      serverNow: new Date().toISOString(),
    });
  }
}
