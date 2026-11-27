import { Module } from '@nestjs/common';
import { AuthModule } from './auth/auth.module.js';
import { FoundationModule } from './foundation.module.js';
import { HealthController } from './health/health.controller.js';
import { NotesModule } from './notes/notes.module.js';
import { RealtimeModule } from './realtime/realtime.module.js';
import { DiscussionsModule } from './discussions/discussions.module.js';
import { NotificationsModule } from './notifications/notifications.module.js';

@Module({ imports: [FoundationModule, AuthModule, NotesModule, RealtimeModule, DiscussionsModule, NotificationsModule], controllers: [HealthController] })
export class AppModule {}
