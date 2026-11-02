import { Body, Controller, Get, Headers, Post, Put, Req, UseGuards } from '@nestjs/common';
import { acceptInvitationSchema, emptyBodySchema, setPartnerNicknameSchema } from '@unsaid/contracts';
import { AuthGuard, type AuthenticatedRequest } from '../auth/auth.guard.js';
import { RateLimitService } from '../auth/rate-limit.service.js';
import { parse, requestKey } from '../common/validation.js';
import { CouplesService } from './couples.service.js';

@Controller('v1') @UseGuards(AuthGuard)
export class CouplesController {
  constructor(private readonly couples: CouplesService, private readonly limits: RateLimitService) {}

  @Get('me/bootstrap')
  read(@Req() request: AuthenticatedRequest) { return this.couples.read(request.auth.userId); }

  @Post('couple/invitations')
  async generate(@Body() body: unknown, @Headers('idempotency-key') key: string | undefined, @Req() request: AuthenticatedRequest) {
    parse(emptyBodySchema, body);
    const intent = requestKey(key);
    await this.limits.check('invitation-generate-user', request.auth.userId, 20, 60);
    await this.limits.check('invitation-generate-origin', request.ip ?? 'unknown', 60, 60);
    return this.couples.generate(request.auth.userId, intent);
  }

  @Post('couple/invitations/accept')
  async accept(@Body() body: unknown, @Headers('idempotency-key') key: string | undefined, @Req() request: AuthenticatedRequest) {
    const input = parse(acceptInvitationSchema, body);
    await this.limits.check('invitation-user', request.auth.userId, 20, 3600);
    await this.limits.check('invitation-origin', request.ip ?? 'unknown', 60, 3600);
    return this.couples.accept(request.auth.userId, input.code, requestKey(key));
  }

  @Put('couple/partner-nickname')
  async nickname(@Body() body: unknown, @Headers('idempotency-key') key: string | undefined, @Req() request: AuthenticatedRequest) {
    const input = parse(setPartnerNicknameSchema, body);
    const intent = requestKey(key);
    await this.limits.check('nickname-write-user', request.auth.userId, 30, 60);
    await this.limits.check('nickname-write-origin', request.ip ?? 'unknown', 90, 60);
    return this.couples.setNickname(request.auth.userId, input, intent);
  }
}
