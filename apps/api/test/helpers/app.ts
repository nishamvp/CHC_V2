import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import { ZodValidationPipe } from 'nestjs-zod';
import cookieParser from 'cookie-parser';
import { AppModule } from '../../src/app.module';
import { StorageProvider } from '../../src/modules/storage/storage.provider';
import { FakeStorageProvider } from './fake-storage';

export async function createApp(
  configure?: (app: INestApplication) => void,
): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
  })
    .overrideProvider(StorageProvider)
    .useValue(new FakeStorageProvider())
    .overrideGuard(ThrottlerGuard)
    .useValue({ canActivate: () => true }) // rate limiting is tested separately
    .compile();
  const app = moduleRef.createNestApplication();
  app.use(cookieParser());
  app.useGlobalPipes(new ZodValidationPipe());
  configure?.(app); // e.g. a WebSocket adapter, which must be set before init
  await app.init();
  return app;
}
