import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { RecipientsService } from './recipients.service';

const BATCH = 50;
const MAX_ATTEMPTS = 10;

@Injectable()
export class OutboxRelayService {
  private readonly logger = new Logger(OutboxRelayService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly recipients: RecipientsService,
  ) {}

  async run() {
    for (let i = 0; i < BATCH; i++) {
      if (!(await this.processOne())) break;
    }
  }

  // One transaction per event, so one bad event doesn't block the others
  private async processOne(): Promise<boolean> {
    let eventId: string | undefined;
    try {
      return await this.prisma.$transaction(async (tx) => {
        const rows = await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM "OutboxEvent"
          WHERE "processedAt" IS NULL
            AND attempts < ${MAX_ATTEMPTS}
            AND "availableAt" <= (now() AT TIME ZONE 'UTC')
          ORDER BY "createdAt"
          LIMIT 1
          FOR UPDATE SKIP LOCKED`;
        if (!rows.length) return false;
        eventId = rows[0].id;

        const event = await tx.outboxEvent.findUniqueOrThrow({
          where: { id: eventId },
        });
        const userIds = await this.recipients.resolve(event);

        await tx.notification.createMany({
          data: userIds.map((userId) => ({
            organizationId: event.organizationId,
            userId,
            requestId: event.requestId,
            eventId: event.id,
            type: event.type,
          })),
          skipDuplicates: true,
        });
        await tx.outboxEvent.update({
          where: { id: event.id },
          data: { processedAt: new Date(), lastError: null },
        });
        return true;
      });
    } catch (error) {
      if (!eventId) throw error;
      this.logger.error(`Outbox event ${eventId} failed`, error);
      await this.prisma.outboxEvent.update({
        where: { id: eventId },
        data: {
          attempts: { increment: 1 },
          lastError: String(error).slice(0, 500),
          availableAt: new Date(Date.now() + 60_000),
        },
      });
      return true;
    }
  }
}
