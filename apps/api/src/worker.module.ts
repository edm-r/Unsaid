import { Module } from '@nestjs/common';
import { NotesModule } from './notes/notes.module.js';
import { DiscussionsModule } from './discussions/discussions.module.js';
import { NotificationsModule } from './notifications/notifications.module.js';

@Module({ imports: [NotesModule, DiscussionsModule, NotificationsModule] })
export class WorkerModule {}
