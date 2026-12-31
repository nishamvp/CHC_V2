import { INestApplicationContext, Logger } from '@nestjs/common';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import { Redis } from 'ioredis';
import type { Server, ServerOptions } from 'socket.io';

export class RedisIoAdapter extends IoAdapter {
  private readonly pub = new Redis({
    host: process.env.REDIS_HOST ?? '127.0.0.1',
    port: Number(process.env.REDIS_PORT ?? 6380),
    password: process.env.REDIS_PASSWORD,
  });
  private readonly sub = this.pub.duplicate();

  constructor(app: INestApplicationContext) {
    super(app);
    const logger = new Logger(RedisIoAdapter.name);
    for (const client of [this.pub, this.sub]) {
      client.on('error', (e) => logger.error(e.message));
    }
  }

  createIOServer(port: number, options?: ServerOptions): Server {
    const server: Server = super.createIOServer(port, {
      ...options,
      transports: ['websocket'],
      allowRequest: (req, callback) => {
        const { origin } = req.headers; // browsers always send it
        callback(null, !origin || origin === process.env.WEB_ORIGIN);
      },
    } as ServerOptions);
    server.adapter(createAdapter(this.pub, this.sub));
    return server;
  }

  async dispose() {
    await Promise.all([this.pub.quit(), this.sub.quit()]);
  }
}
