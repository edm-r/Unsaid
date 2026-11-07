import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { ChatController } from './chat.controller.js';
import { ChatService } from './chat.service.js';
import { MediaController } from '../media/media.controller.js';
import { MediaStorageService } from '../media/media-storage.service.js';
import { VoiceService } from '../media/voice.service.js';
import { ChatWorker } from './chat-worker.js';

@Module({ imports: [AuthModule], controllers: [ChatController, MediaController],
  providers: [ChatService, MediaStorageService, VoiceService, ChatWorker], exports: [ChatService, MediaStorageService, ChatWorker] })
export class DiscussionsModule {}
