import { Module } from '@nestjs/common';
import { NotesModule } from './notes/notes.module.js';
import { DiscussionsModule } from './discussions/discussions.module.js';

@Module({ imports: [NotesModule, DiscussionsModule] })
export class WorkerModule {}
