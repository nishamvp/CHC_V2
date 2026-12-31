import { InjectQueue } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import { Queue } from 'bullmq';
import { PrismaService } from '../../database/prisma.service';

@Injectable()
export class EmailDispatcher {
  constructor(
    private readonly prisma: PrismaService,
    @InjectQueue('email') private readonly queue: Queue,
  ) {}

  async dispatch() {
    const stale = new Date(Date.now() - 10 * 60_000);
    const rows = await this.prisma.emailDelivery.findMany({
      where: {
        status: 'PENDING',
        OR: [{ queuedAt: null }, { queuedAt: { lt: stale } }],
      },
      orderBy: { queuedAt: { sort: 'asc', nulls: 'first' } },
      take: 100,
      select: { id: true },
    });
    if (!rows.length) return;

    await this.queue.addBulk(
      rows.map(({ id }) => ({
        name: 'send',
        data: { deliveryId: id },
        opts: {
          jobId: id, // a job that already exists is not added twice
          attempts: 11, // about 8.5 hours of retries
          backoff: { type: 'exponential', delay: 30_000 },
          removeOnComplete: true,
          removeOnFail: true,
        },
      })),
    );
    await this.prisma.emailDelivery.updateMany({
      where: { id: { in: rows.map((r) => r.id) } },
      data: { queuedAt: new Date() },
    });
  }
}
