import { Injectable } from '@nestjs/common';
import { runtimeConfig } from './runtime-config.js';

@Injectable()
export class ConfigService {
  readonly values = runtimeConfig();
}
