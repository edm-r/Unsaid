import { Body, Controller, Get, Headers, HttpCode, Param, Post, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { emptyBodySchema, refreshSessionSchema, requestOtpSchema, verifyOtpSchema } from '@unsaid/contracts';
import { parse, requestKey, resourceId } from '../common/validation.js';
import { AuthService } from './auth.service.js';
import { RateLimitService } from './rate-limit.service.js';
import { AuthGuard, type AuthenticatedRequest } from './auth.guard.js';

@Controller('v1/auth')
export class AuthController {
  constructor(private readonly auth: AuthService, private readonly limits: RateLimitService) {}

  @Post('otp/challenges') @HttpCode(202)
  async request(@Body() body: unknown, @Headers('idempotency-key') key: string | undefined, @Req() request: Request) {
    const input = parse(requestOtpSchema, body);
    await this.limits.check('otp-request', request.ip ?? 'unknown', 30, 3600);
    return this.auth.request(input.email, requestKey(key));
  }

  @Get('otp/challenges/:id')
  async status(@Param('id') id: string, @Req() request: Request) {
    await this.limits.check('otp-status', request.ip ?? 'unknown', 180, 60);
    return this.auth.challengeStatus(resourceId(id));
  }

  @Post('otp/challenges/:id/resend') @HttpCode(202)
  async resend(@Param('id') id: string, @Body() body: unknown, @Headers('idempotency-key') key: string | undefined, @Req() request: Request) {
    parse(emptyBodySchema, body);
    await this.limits.check('otp-request', request.ip ?? 'unknown', 30, 3600);
    return this.auth.resend(resourceId(id), requestKey(key));
  }

  @Post('otp/challenges/:id/verify') @HttpCode(200)
  async verify(@Param('id') id: string, @Body() body: unknown, @Headers('idempotency-key') key: string | undefined, @Req() request: Request) {
    const input = parse(verifyOtpSchema, body);
    await this.limits.check('otp-verify', request.ip ?? 'unknown', 30, 60);
    return this.auth.verify(resourceId(id), input.code, requestKey(key));
  }

  @Post('session/refresh') @HttpCode(200)
  async refresh(@Body() body: unknown, @Headers('idempotency-key') key: string | undefined, @Req() request: Request) {
    const input = parse(refreshSessionSchema, body);
    await this.limits.check('session-refresh', request.ip ?? 'unknown', 120, 60);
    return this.auth.refresh(input.refreshToken, requestKey(key));
  }

  @Post('session/logout') @HttpCode(204) @UseGuards(AuthGuard)
  async logout(@Body() body: unknown, @Req() request: AuthenticatedRequest) {
    parse(emptyBodySchema, body);
    await this.auth.logout(request.auth.sessionId);
  }

  @Post('session/revoke') @HttpCode(204)
  async revoke(@Body() body: unknown, @Req() request: Request) {
    const input = parse(refreshSessionSchema, body);
    await this.limits.check('session-revoke', request.ip ?? 'unknown', 120, 60);
    await this.auth.revoke(input.refreshToken);
  }
}
