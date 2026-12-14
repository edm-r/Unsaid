import { Body, Controller, Get, Headers, Param, Post, Req, UseGuards } from '@nestjs/common';
import { confirmClosureSchema } from '@unsaid/contracts';
import { AuthGuard, type AuthenticatedRequest } from '../auth/auth.guard.js';
import { RateLimitService } from '../auth/rate-limit.service.js';
import { parse, requestKey, resourceId } from '../common/validation.js';
import { ClosureService } from './closure.service.js';

@Controller('v1/couples/:coupleId/discussions/:discussionId/closure') @UseGuards(AuthGuard)
export class ClosureController {
  constructor(private readonly closure: ClosureService, private readonly rate: RateLimitService) {}
  @Get()
  read(@Req() request: AuthenticatedRequest, @Param('coupleId') coupleId: string, @Param('discussionId') discussionId: string) {
    return this.closure.read(request.auth, resourceId(coupleId), resourceId(discussionId));
  }
  @Post()
  async confirm(@Req() request: AuthenticatedRequest, @Param('coupleId') coupleId: string,
    @Param('discussionId') discussionId: string, @Body() body: unknown, @Headers('idempotency-key') key?: string) {
    const input = parse(confirmClosureSchema, body); const operationId = requestKey(key);
    await this.rate.check('closure-confirm-user', request.auth.userId, 30, 60);
    return this.closure.confirm(request.auth, resourceId(coupleId), resourceId(discussionId), input, operationId);
  }
}
