import { Module } from '@nestjs/common';
import { StorageModule } from '../storage/storage.module';
import { AttachmentsController } from './attachments.controller';
import { AttachmentsService } from './attachments.service';
import { AttachmentCleanupService } from './attachment-cleanup.service';

@Module({
  imports: [StorageModule],
  providers: [AttachmentsService, AttachmentCleanupService],
  controllers: [AttachmentsController],
})
export class AttachmentsModule {}
