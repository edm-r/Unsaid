import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { ChatController } from './chat.controller.js';
import { ChatService } from './chat.service.js';
import { MediaController } from '../media/media.controller.js';
import { MediaStorageService } from '../media/media-storage.service.js';
import { VoiceService } from '../media/voice.service.js';
import { ChatWorker } from './chat-worker.js';
import { ClosureController } from './closure.controller.js';
import { ClosureService } from './closure.service.js';
import { ClosureWorker } from './closure-worker.js';
import { DeletionLedgerService } from './deletion-ledger.service.js';

@Module({ imports: [AuthModule], controllers: [ChatController, MediaController, ClosureController],
  providers: [ChatService, MediaStorageService, VoiceService, ChatWorker, ClosureService, ClosureWorker, DeletionLedgerService],
  exports: [ChatService, MediaStorageService, ChatWorker, ClosureService, ClosureWorker, DeletionLedgerService] })
export class DiscussionsModule {}
