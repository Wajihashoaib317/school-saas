import { Logger } from '@nestjs/common';
import { createApp } from './app.factory';
import { config } from './config';

async function bootstrap() {
  const app = await createApp();
  await app.listen(config.PORT, config.HOST);
  new Logger('Bootstrap').log(`API listening on http://localhost:${config.PORT}/api/v1`);
}
bootstrap();
