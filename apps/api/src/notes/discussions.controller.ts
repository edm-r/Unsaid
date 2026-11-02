import { Controller, Get, Param, Req, UseGuards } from '@nestjs/common';
import { AuthGuard, type AuthenticatedRequest } from '../auth/auth.guard.js';
import { resourceId } from '../common/validation.js';
import { NotesService } from './notes.service.js';

@Controller('v1/couples/:coupleId/discussions') @UseGuards(AuthGuard)
export class DiscussionsController {
  constructor(private readonly notes: NotesService) {}

  @Get(':discussionId')
  read(@Param('coupleId') coupleId: string, @Param('discussionId') discussionId: string, @Req() request: AuthenticatedRequest) {
    return this.notes.discussion(request.auth, resourceId(coupleId), resourceId(discussionId));
  }
}
