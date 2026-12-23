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
import {
  buildStorageKey,
  matchesSignature,
  sanitizeFilename,
  SIGNATURE_BYTES,
} from './attachment-utils';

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
  async confirm(organizationId: string, userId: string, attachmentId: string) {
    // Only the uploader can confirm; everyone else sees "not found"
    const attachment = await this.prisma.attachment.findFirst({
      where: { id: attachmentId, organizationId, uploadedById: userId },
    });
    if (!attachment) throw new NotFoundException('Attachment not found');

    const request = await findRequestOrThrow(
      organizationId,
      attachment.requestId,
      this.prisma,
    );
    await this.abilityFactory.assertCan(userId, 'view', 'Request', request);

    if (attachment.status === 'CONFIRMED') return this.toResponse(attachment);

    if (attachment.createdAt.getTime() < Date.now() - PENDING_WINDOW_MS) {
      await this.discard(attachment);
      throw new BadRequestException('Upload expired, request a new upload');
    }

    const info = await this.storage.head(attachment.storageKey);
    if (!info) {
      // Not uploaded yet: keep the row so the browser can still finish
      throw new BadRequestException('File has not been uploaded');
    }

    const storedType = (info.contentType ?? '')
      .split(';')[0]
      .trim()
      .toLowerCase();
    if (info.size !== attachment.size || storedType !== attachment.mime) {
      await this.discard(attachment);
      throw new BadRequestException(
        'Uploaded file does not match what was declared',
      );
    }

    const head = await this.storage.readRange(
      attachment.storageKey,
      0,
      SIGNATURE_BYTES - 1,
    );
    if (!matchesSignature(attachment.mime, head)) {
      await this.discard(attachment);
      throw new BadRequestException('File content does not match its type');
    }

    await this.prisma.attachment.updateMany({
      where: { id: attachment.id, status: 'PENDING' },
      data: { status: 'CONFIRMED', confirmedAt: new Date() },
    });
    const confirmed = await this.prisma.attachment.findUniqueOrThrow({
      where: { id: attachment.id },
    });
    return this.toResponse(confirmed);
  }

  private async discard(attachment: { id: string; storageKey: string }) {
    await this.storage.delete(attachment.storageKey);
    await this.prisma.attachment.deleteMany({
      where: { id: attachment.id, status: 'PENDING' },
    });
  }

  private toResponse(a: {
    id: string;
    requestId: string;
    commentId: string | null;
    filename: string;
    mime: string;
    size: number;
    status: string;
    confirmedAt: Date | null;
  }) {
    return {
      id: a.id,
      requestId: a.requestId,
      commentId: a.commentId,
      filename: a.filename,
      mime: a.mime,
      size: a.size,
      status: a.status,
      confirmedAt: a.confirmedAt,
    };
  }
  private async canSeeInternal(userId: string, request: object) {
    return this.abilityFactory.can(
      userId,
      ['reply', 'review'],
      'Request',
      request,
    );
  }

  async list(organizationId: string, userId: string, requestId: string) {
    const request = await findRequestOrThrow(
      organizationId,
      requestId,
      this.prisma,
    );
    await this.abilityFactory.assertCan(userId, 'view', 'Request', request);

    const internal = await this.canSeeInternal(userId, request);
    return this.prisma.attachment.findMany({
      where: {
        requestId,
        organizationId,
        status: 'CONFIRMED',
        ...(internal
          ? {}
          : { OR: [{ commentId: null }, { comment: { visibility: 'ALL' } }] }),
      },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        commentId: true,
        filename: true,
        mime: true,
        size: true,
        uploadedById: true,
        confirmedAt: true,
      },
    });
  }

  async getDownload(
    organizationId: string,
    userId: string,
    attachmentId: string,
  ) {
    const attachment = await this.prisma.attachment.findFirst({
      where: { id: attachmentId, organizationId, status: 'CONFIRMED' },
      include: { comment: { select: { visibility: true } } },
    });
    if (!attachment) throw new NotFoundException('Attachment not found');

    const request = await findRequestOrThrow(
      organizationId,
      attachment.requestId,
      this.prisma,
    );
    await this.abilityFactory.assertCan(userId, 'view', 'Request', request);

    if (
      attachment.comment?.visibility === 'DEPT_ONLY' &&
      !(await this.canSeeInternal(userId, request))
    ) {
      throw new NotFoundException('Attachment not found');
    }

    const url = await this.storage.presignDownload({
      key: attachment.storageKey,
      filename: attachment.filename,
      contentType: attachment.mime,
    });
    return {
      url,
      filename: attachment.filename,
      mime: attachment.mime,
      size: attachment.size,
    };
  }
}
