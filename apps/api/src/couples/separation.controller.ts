import { Body, Controller, Get, Headers, Param, Post, Req, UseGuards } from '@nestjs/common';
import { confirmSeparationSchema } from '@unsaid/contracts';
import { AuthGuard, type AuthenticatedRequest } from '../auth/auth.guard.js';
import { RateLimitService } from '../auth/rate-limit.service.js';
import { parse, requestKey, resourceId } from '../common/validation.js';
import { SeparationService } from './separation.service.js';

@Controller('v1/couples/:coupleId/separation') @UseGuards(AuthGuard)
export class SeparationController {
  constructor(private readonly separation: SeparationService, private readonly limits: RateLimitService) {}
  @Get()
  read(@Req() request: AuthenticatedRequest, @Param('coupleId') coupleId: string) {
    return this.separation.read(request.auth, resourceId(coupleId));
  }
  @Post()
  async confirm(@Req() request: AuthenticatedRequest, @Param('coupleId') coupleId: string,
    @Body() body: unknown, @Headers('idempotency-key') key?: string) {
    const input = parse(confirmSeparationSchema, body); const operationId = requestKey(key);
    await this.limits.check('separation-confirm-user', request.auth.userId, 20, 60);
    return this.separation.confirm(request.auth, resourceId(coupleId), input, operationId);
  }
}
