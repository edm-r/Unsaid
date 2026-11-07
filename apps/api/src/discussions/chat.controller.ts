import { Body, Controller, Get, Headers, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { listMessagesSchema, sendTextSchema } from '@unsaid/contracts';
import { AuthGuard, type AuthenticatedRequest } from '../auth/auth.guard.js';
import { RateLimitService } from '../auth/rate-limit.service.js';
import { parse, requestKey, resourceId } from '../common/validation.js';
import { ChatService } from './chat.service.js';

@Controller('v1/couples/:coupleId/discussions/:discussionId/messages') @UseGuards(AuthGuard)
export class ChatController {
  constructor(private readonly chat: ChatService, private readonly rate: RateLimitService) {}
  @Get()
  list(@Req() request: AuthenticatedRequest, @Param('coupleId') coupleId: string,
    @Param('discussionId') discussionId: string, @Query() query: unknown) {
    return this.chat.list(request.auth, resourceId(coupleId), resourceId(discussionId), parse(listMessagesSchema, query));
  }
  @Post()
  async send(@Req() request: AuthenticatedRequest, @Param('coupleId') coupleId: string,
    @Param('discussionId') discussionId: string, @Body() body: unknown, @Headers('idempotency-key') key?: string) {
    const input = parse(sendTextSchema, body); const operationId = requestKey(key);
    await this.rate.check('chat-send-user', request.auth.userId, 120, 60);
    await this.rate.check('chat-send-origin', request.ip ?? 'unknown', 360, 60);
    return this.chat.sendText(request.auth, resourceId(coupleId), resourceId(discussionId), input, operationId);
  }
}
