import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from '../../database/prisma.service';
import { StorageProvider } from '../storage/storage.provider';
import { PENDING_WINDOW_MS } from './attachment-utils';

const BATCH_SIZE = 100;

@Injectable()
export class AttachmentCleanupService {
  private readonly logger = new Logger(AttachmentCleanupService.name);
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageProvider,
  ) {}

  @Cron(CronExpression.EVERY_30_MINUTES)
  async scheduled() {
    try {
      const removed = await this.purgeStale();
      if (removed > 0) this.logger.log(`Removed ${removed} abandoned uploads`);
    } catch (err) {
      this.logger.error('Attachment cleanup failed', err as Error);
    }
  }

  // Returns how many abandoned uploads were removed
  async purgeStale(
    opts: { now?: Date; organizationId?: string } = {},
  ): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    let removed = 0;
    try {
      const cutoff = new Date(
        (opts.now ?? new Date()).getTime() - PENDING_WINDOW_MS,
      );
      for (;;) {
        const rows = await this.prisma.attachment.findMany({
          where: {
            status: 'PENDING',
            createdAt: { lt: cutoff },
            ...(opts.organizationId
              ? { organizationId: opts.organizationId }
              : {}),
          },
          select: { id: true, storageKey: true },
          orderBy: { createdAt: 'asc' },
          take: BATCH_SIZE,
        });
        if (rows.length === 0) break;

        let progress = 0;
        for (const row of rows) {
          try {
            // Object first: if this fails the row stays and the next run retries
            await this.storage.delete(row.storageKey);
            await this.prisma.attachment.deleteMany({
              where: { id: row.id, status: 'PENDING' },
            });
            progress++;
          } catch {
            this.logger.warn(`Could not remove abandoned upload ${row.id}`);
          }
        }
        removed += progress;
        if (progress === 0 || rows.length < BATCH_SIZE) break;
      }
      return removed;
    } finally {
      this.running = false;
    }
  }
}
