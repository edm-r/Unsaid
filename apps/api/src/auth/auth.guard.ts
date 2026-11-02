import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { DomainError } from '../common/domain-error.js';
import { AuthService } from './auth.service.js';

export type AuthenticatedRequest = Request & { auth: { userId: string; sessionId: string } };
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly auth: AuthService) {}
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const header = request.headers.authorization;
    if (!header?.startsWith('Bearer ')) throw new DomainError('SESSION_EXPIRED', 401);
    request.auth = await this.auth.authenticate(header.slice(7));
    return true;
  }
}
