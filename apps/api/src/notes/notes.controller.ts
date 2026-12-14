import { Body, Controller, Get, Headers, Param, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import { createNoteSchema, emptyBodySchema, listNotesSchema, scheduleNoteSchema, shareNoteSchema, updateNoteSchema } from '@unsaid/contracts';
import { AuthGuard, type AuthenticatedRequest } from '../auth/auth.guard.js';
import { RateLimitService } from '../auth/rate-limit.service.js';
import { parse, requestKey, resourceId } from '../common/validation.js';
import { NotesService } from './notes.service.js';

@Controller('v1/couples/:coupleId/notes') @UseGuards(AuthGuard)
export class NotesController {
  constructor(private readonly notes: NotesService, private readonly limits: RateLimitService) {}

  private async limit(request: AuthenticatedRequest, action: string, user: number, origin: number) {
    await this.limits.check(`note-${action}-user`, request.auth.userId, user, 60);
    await this.limits.check(`note-${action}-origin`, request.ip ?? 'unknown', origin, 60);
  }

  @Get()
  list(@Param('coupleId') coupleId: string, @Query() query: unknown, @Req() request: AuthenticatedRequest) {
    return this.notes.list(request.auth, resourceId(coupleId), parse(listNotesSchema, query));
  }

  @Get(':noteId')
  read(@Param('coupleId') coupleId: string, @Param('noteId') noteId: string, @Req() request: AuthenticatedRequest) {
    return this.notes.read(request.auth, resourceId(coupleId), resourceId(noteId));
  }

  @Post()
  async create(@Param('coupleId') coupleId: string, @Body() body: unknown, @Headers('idempotency-key') key: string | undefined, @Req() request: AuthenticatedRequest) {
    const input = parse(createNoteSchema, body);
    const intent = requestKey(key);
    const couple = resourceId(coupleId);
    await this.limit(request, 'create', 20, 60);
    return this.notes.create(request.auth, couple, input, intent);
  }

  @Put(':noteId')
  async update(@Param('coupleId') coupleId: string, @Param('noteId') noteId: string, @Body() body: unknown, @Headers('idempotency-key') key: string | undefined, @Req() request: AuthenticatedRequest) {
    const input = parse(updateNoteSchema, body);
    const intent = requestKey(key);
    const couple = resourceId(coupleId);
    const note = resourceId(noteId);
    await this.limit(request, 'update', 30, 90);
    return this.notes.update(request.auth, couple, note, input, intent);
  }

  @Post(':noteId/share-request')
  async requestShare(@Param('coupleId') coupleId: string, @Param('noteId') noteId: string, @Body() body: unknown, @Headers('idempotency-key') key: string | undefined, @Req() request: AuthenticatedRequest) {
    parse(emptyBodySchema, body);
    const intent = requestKey(key);
    const couple = resourceId(coupleId);
    const note = resourceId(noteId);
    await this.limit(request, 'request', 30, 90);
    return this.notes.requestShare(request.auth, couple, note, intent);
  }


  @Post(':noteId/share')
  async share(@Param('coupleId') coupleId: string, @Param('noteId') noteId: string, @Body() body: unknown, @Headers('idempotency-key') key: string | undefined, @Req() request: AuthenticatedRequest) {
    const input = parse(shareNoteSchema, body);
    const intent = requestKey(key);
    await this.limit(request, 'share', 20, 60);
    return this.notes.share(request.auth, resourceId(coupleId), resourceId(noteId), input, intent);
  }

  @Post(':noteId/schedule')
  async schedule(@Param('coupleId') coupleId: string, @Param('noteId') noteId: string, @Body() body: unknown, @Headers('idempotency-key') key: string | undefined, @Req() request: AuthenticatedRequest) {
    const input = parse(scheduleNoteSchema, body);
    const intent = requestKey(key);
    await this.limit(request, 'schedule', 20, 60);
    return this.notes.schedule(request.auth, resourceId(coupleId), resourceId(noteId), input, intent);
  }
}
