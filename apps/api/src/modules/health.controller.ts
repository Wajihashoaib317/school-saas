import { Controller, Get } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { Public } from '../common/auth';
import { DbService } from '../db/db.service';

@Controller('health')
export class HealthController {
  constructor(private db: DbService) {}

  @Public()
  @SkipThrottle()
  @Get()
  async health() {
    await this.db.pool.query('SELECT 1');
    return { status: 'ok', time: new Date().toISOString() };
  }
}
