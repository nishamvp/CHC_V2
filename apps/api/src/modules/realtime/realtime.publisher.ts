import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { Emitter } from '@socket.io/redis-emitter';
import { Redis } from 'ioredis';

@Injectable()
export class RealtimePublisher implements OnModuleDestroy {
  private readonly logger = new Logger(RealtimePublisher.name);
  private readonly redis = new Redis({
    host: process.env.REDIS_HOST ?? '127.0.0.1',
    port: Number(process.env.REDIS_PORT ?? 6380),
    password: process.env.REDIS_PASSWORD,
  });
  // The emitter doesn't await publish, so failures are caught here
  private readonly emitter = new Emitter({
    publish: (channel: string, message: Buffer) =>
      this.redis
        .publish(channel, message)
        .catch((e: Error) => this.logger.warn(e.message)),
  });

  constructor() {
    this.redis.on('error', (e) => this.logger.error(e.message));
  }

  publish(userId: string, payload: object) {
    this.emitter.to(`user:${userId}`).emit('notification', payload);
  }

  async onModuleDestroy() {
    await this.redis.quit();
  }
  disconnectUser(userId: string) {
    this.emitter.in(`user:${userId}`).disconnectSockets();
  }

  disconnectSession(sessionId: string) {
    this.emitter.in(`session:${sessionId}`).disconnectSockets();
  }
}
