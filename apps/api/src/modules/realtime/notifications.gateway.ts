import { JwtService } from '@nestjs/jwt';
import {
  OnGatewayConnection,
  OnGatewayInit,
  WebSocketGateway,
} from '@nestjs/websockets';
import type { Server, Socket } from 'socket.io';
import { PrismaService } from '../../database/prisma.service';

@WebSocketGateway()
export class NotificationsGateway
  implements OnGatewayInit, OnGatewayConnection
{
  constructor(
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
  ) {}

  afterInit(server: Server) {
    server.use(async (socket, next) => {
      try {
        const token: unknown = socket.handshake.auth?.token;
        if (typeof token !== 'string') throw new Error('no token');
        const { sub, exp, sid } = await this.jwt.verifyAsync<{
          sub: string;
          exp: number;
          sid?: string;
        }>(token);
        const user = await this.prisma.user.findUnique({
          where: { id: sub },
          select: { isActive: true, mustChangePassword: true },
        });
        if (!user?.isActive || user.mustChangePassword)
          throw new Error('not allowed');
        socket.data = { userId: sub, exp, sid };
        next();
      } catch {
        next(new Error('Unauthorized'));
      }
    });
  }

  handleConnection(socket: Socket) {
    const { userId, exp, sid } = socket.data as {
      userId: string;
      exp: number;
      sid?: string;
    };
    void socket.join(`user:${userId}`);
    if (sid) void socket.join(`session:${sid}`);
    const timer = setTimeout(
      () => socket.disconnect(true),
      exp * 1000 - Date.now(),
    );
    socket.once('disconnect', () => clearTimeout(timer));
  }
}
