import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { NotesRealtimeService } from './notes-realtime.service.js';

@Module({ imports: [AuthModule], providers: [NotesRealtimeService], exports: [NotesRealtimeService] })
export class RealtimeModule {}
