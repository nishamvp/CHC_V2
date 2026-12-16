import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  ATTACHMENT_MAX_BYTES,
  ATTACHMENT_MAX_PER_REQUEST,
  isAllowedAttachmentType,
} from '@repo/shared';
import { PrismaService } from '../../database/prisma.service';
import { CaslAbilityFactory } from '../../casl/casl-ability.factory';
import { findRequestOrThrow } from '../requests/request.helper';
import { StorageProvider } from '../storage/storage.provider';
import { buildStorageKey, sanitizeFilename } from './attachment-utils';

export interface RequestUploadInput {
  filename: string;
  mime: string;
  size: number;
  commentId?: string;
}

const PENDING_WINDOW_MS = 60 * 60 * 1000;

@Injectable()
export class AttachmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly abilityFactory: CaslAbilityFactory,
    private readonly storage: StorageProvider,
  ) {}

  async requestUpload(
    organizationId: string,
    userId: string,
    requestId: string,
    input: RequestUploadInput,
  ) {
    if (
      !Number.isInteger(input.size) ||
      input.size < 1 ||
      input.size > ATTACHMENT_MAX_BYTES
    ) {
      throw new BadRequestException('File size is not allowed');
    }
    if (!isAllowedAttachmentType(input.mime, input.filename)) {
      throw new BadRequestException('File type is not allowed');
    }

    const request = await findRequestOrThrow(
      organizationId,
      requestId,
      this.prisma,
    );
    await this.abilityFactory.assertCan(userId, 'view', 'Request', request);

    // Creator can attach to their own request; staff need reply or review
    const isCreator = request.createdById === userId;
    const isStaff = await this.abilityFactory.can(
      userId,
      ['reply', 'review'],
      'Request',
      request,
    );
    if (!isCreator && !isStaff) {
      throw new ForbiddenException('You cannot attach files to this request');
    }

    // A file on a comment belongs to that comment's author, in this request
    if (input.commentId) {
      const comment = await this.prisma.comment.findFirst({
        where: { id: input.commentId, requestId, organizationId },
        select: { authorId: true },
      });
      if (!comment || comment.authorId !== userId) {
        throw new NotFoundException('Comment not found');
      }
    }

    // Abandoned PENDING rows only count for an hour
    const used = await this.prisma.attachment.count({
      where: {
        requestId,
        organizationId,
        OR: [
          { status: 'CONFIRMED' },
          { createdAt: { gt: new Date(Date.now() - PENDING_WINDOW_MS) } },
        ],
      },
    });
    if (used >= ATTACHMENT_MAX_PER_REQUEST) {
      throw new BadRequestException('This request has reached its file limit');
    }

    // Presigning is local, so a failure here leaves no orphan row
    const storageKey = buildStorageKey(organizationId, requestId);
    const upload = await this.storage.presignUpload({
      key: storageKey,
      contentType: input.mime,
      size: input.size,
    });
    const attachment = await this.prisma.attachment.create({
      data: {
        organizationId,
        requestId,
        commentId: input.commentId ?? null,
        uploadedById: userId,
        storageKey,
        filename: sanitizeFilename(input.filename),
        mime: input.mime,
        size: input.size,
      },
      select: { id: true },
    });
    return { attachmentId: attachment.id, upload };
  }
}
