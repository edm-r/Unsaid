import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { ActivityService } from './activity.service.js';
import { PushDevicesService } from './push-devices.service.js';
import { NotificationsController } from './notifications.controller.js';
import { NotificationsConfig } from './notifications-config.js';
import { NotificationsWorker } from './notifications-worker.js';

@Module({ imports: [AuthModule], controllers: [NotificationsController], providers: [ActivityService, PushDevicesService, NotificationsConfig, NotificationsWorker],
  exports: [ActivityService, PushDevicesService, NotificationsConfig, NotificationsWorker] })
export class NotificationsModule {}
