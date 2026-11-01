import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '../config/config.service.js';
import { HealthService } from './health.service.js';

@Controller('health')
export class HealthController {
  constructor(private readonly health: HealthService, private readonly config: ConfigService) {}

  @Get('live')
  live() { return { service: 'unsaid-api', status: 'ok', revision: this.config.values.revision }; }

  @Get('ready')
  async ready() {
    if (!await this.health.ready()) throw new ServiceUnavailableException();
    return { service: 'unsaid-api', status: 'ok', revision: this.config.values.revision };
  }
}
