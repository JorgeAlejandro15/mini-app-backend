import { Controller, Get, Header } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { SkipAllThrottle } from '../../common/http/throttle.decorators';
import type { HealthResponse, LivenessResponse } from './health.service';
import { HealthService } from './health.service';

@ApiTags('health')
@SkipThrottle()
@Controller('health')
export class HealthController {
  constructor(private readonly health: HealthService) {}

  @Get('live')
  @SkipAllThrottle()
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({
    description: 'Liveness del proceso',
    schema: { example: { status: 'ok', uptimeSeconds: 1234 } },
  })
  live(): LivenessResponse {
    return this.health.live();
  }

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ description: 'Estado del backend' })
  check(): Promise<HealthResponse> {
    return this.health.check();
  }
}
