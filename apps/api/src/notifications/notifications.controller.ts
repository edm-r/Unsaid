import { Body, Controller, Delete, Get, Param, Put, Query, Req, UseGuards } from '@nestjs/common';
import { emptyBodySchema, listActivitySchema, registerPushDeviceSchema, updateNotificationPreferencesSchema } from '@unsaid/contracts';
import { AuthGuard, type AuthenticatedRequest } from '../auth/auth.guard.js';
import { RateLimitService } from '../auth/rate-limit.service.js';
import { parse, resourceId } from '../common/validation.js';
import { ActivityService } from './activity.service.js';
import { PushDevicesService } from './push-devices.service.js';

@Controller('v1/me') @UseGuards(AuthGuard)
export class NotificationsController {
  constructor(private readonly activity: ActivityService, private readonly devices: PushDevicesService, private readonly rate: RateLimitService) {}
  @Get('activity')
  list(@Req() request: AuthenticatedRequest, @Query() query: unknown) { return this.activity.list(request.auth, parse(listActivitySchema, query)); }
  @Put('activity/:id/read')
  read(@Req() request: AuthenticatedRequest, @Param('id') id: string, @Body() body: unknown) {
    parse(emptyBodySchema, body); return this.activity.read(request.auth, resourceId(id));
  }
  @Get('activity/:id/open')
  open(@Req() request: AuthenticatedRequest, @Param('id') id: string) { return this.activity.open(request.auth, resourceId(id)); }
  @Get('notification-preferences')
  preferences(@Req() request: AuthenticatedRequest) { return this.devices.preferences(request.auth); }
  @Put('notification-preferences')
  async updatePreferences(@Req() request: AuthenticatedRequest, @Body() body: unknown) {
    const input = parse(updateNotificationPreferencesSchema, body); await this.rate.check('push-preferences', request.auth.userId, 30, 60);
    return this.devices.updatePreferences(request.auth, input);
  }
  @Put('push-devices/:id')
  async register(@Req() request: AuthenticatedRequest, @Param('id') id: string, @Body() body: unknown) {
    const input = parse(registerPushDeviceSchema, body); const installationId = resourceId(id).toLowerCase();
    await this.rate.check('push-device', request.auth.userId, 30, 60); return this.devices.register(request.auth, installationId, input);
  }
  @Delete('push-devices/:id')
  async remove(@Req() request: AuthenticatedRequest, @Param('id') id: string) {
    await this.rate.check('push-device', request.auth.userId, 30, 60); return this.devices.remove(request.auth, resourceId(id).toLowerCase());
  }
}
