import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Auth, Perm, SchoolAuth } from '../../common/auth';
import { AiService } from './ai.service';

@Controller('ai')
export class AiController {
  constructor(private svc: AiService) {}

  @Get('status')
  @Perm('ai.use')
  status(@Auth() auth: SchoolAuth) {
    return this.svc.status(auth);
  }

  @Post('chat')
  @Perm('ai.use')
  @HttpCode(200)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  chat(@Auth() auth: SchoolAuth, @Body() body: unknown) {
    return this.svc.chat(auth, body);
  }
}
