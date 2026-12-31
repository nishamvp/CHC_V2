import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { CaslAbilityFactory } from '../../casl/casl-ability.factory';
import { PrismaService } from '../../database/prisma.service';
import { MailProvider } from '../mail/mail.provider';
import { requestEmail } from '../mail/request-email.template';

@Processor('email', { concurrency: 5 })
export class EmailProcessor extends WorkerHost {
  private readonly logger = new Logger(EmailProcessor.name);
  private readonly appUrl = process.env.APP_URL;

  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailProvider,
    private readonly abilityFactory: CaslAbilityFactory,
  ) {
    super();
    if (!this.appUrl) throw new Error('APP_URL is required');
  }

  async process(job: Job<{ deliveryId: string }>) {
    const delivery = await this.prisma.emailDelivery.findUnique({
      where: { id: job.data.deliveryId },
      include: { notification: true },
    });
    if (!delivery || delivery.status !== 'PENDING') return;

    const { organizationId, notification } = delivery;
    const user = await this.prisma.user.findFirst({
      where: { id: notification.userId, organizationId, isActive: true },
    });
    const request = await this.prisma.request.findFirst({
      where: { id: notification.requestId, organizationId },
    });

    // Access may have changed since the notification was created
    if (
      !user?.email ||
      !request ||
      !(await this.abilityFactory.can(user.id, 'view', 'Request', request))
    ) {
      await this.update(delivery.id, {
        status: 'FAILED',
        lastError: 'skipped: no eligible recipient',
      });
      return;
    }

    try {
      await this.mail.send({
        to: user.email,
        messageId: `<${delivery.id}@chc>`,
        ...requestEmail({
          requestNo: request.requestNo,
          headline: 'A request you are involved in was updated',
          url: `${this.appUrl}/requests/${request.id}`,
        }),
      });
    } catch (error) {
      const last = job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
      await this.update(delivery.id, {
        attempts: { increment: 1 },
        lastError: String(error).slice(0, 500),
        ...(last && { status: 'FAILED' as const }),
      });
      throw error; // BullMQ schedules the retry
    }

    await this.update(delivery.id, {
      status: 'SENT',
      sentAt: new Date(),
      attempts: { increment: 1 },
      lastError: null,
    });
  }

  private update(
    id: string,
    data: Parameters<PrismaService['emailDelivery']['update']>[0]['data'],
  ) {
    return this.prisma.emailDelivery.update({ where: { id }, data });
  }

  @OnWorkerEvent('error')
  onError(error: Error) {
    this.logger.error(error.message);
  }
}
