import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { NotesController } from './notes.controller.js';
import { NoteOutboxService } from './note-outbox.service.js';
import { DiscussionsController } from './discussions.controller.js';
import { NotesService } from './notes.service.js';

@Module({ imports: [AuthModule], controllers: [NotesController, DiscussionsController], providers: [NotesService, NoteOutboxService], exports: [NotesService, NoteOutboxService] })
export class NotesModule {}
