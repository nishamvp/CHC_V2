import {
  InjectQueue,
  OnWorkerEvent,
  Processor,
  WorkerHost,
} from '@nestjs/bullmq';
import { Logger, OnModuleInit } from '@nestjs/common';
import { Queue } from 'bullmq';
import { OutboxRelayService } from './outbox-relay.service';

@Processor('notifications')
export class OutboxProcessor extends WorkerHost implements OnModuleInit {
  private readonly logger = new Logger(OutboxProcessor.name);

  constructor(
    @InjectQueue('notifications') private readonly queue: Queue,
    private readonly relay: OutboxRelayService,
  ) {
    super();
  }

  async onModuleInit() {
    await this.queue.upsertJobScheduler(
      'outbox-relay',
      { every: 5000 },
      { name: 'relay', opts: { removeOnComplete: 10, removeOnFail: 100 } },
    );
  }

  async process() {
    await this.relay.run();
  }

  @OnWorkerEvent('error')
  onError(error: Error) {
    this.logger.error(error.message);
  }
}
