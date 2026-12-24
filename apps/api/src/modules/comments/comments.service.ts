import { ForbiddenException, Injectable } from '@nestjs/common';
import type { CreateCommentDto } from '@repo/shared';
import { PrismaService } from '../../database/prisma.service';
import { CaslAbilityFactory } from '../../casl/casl-ability.factory';
import { findRequestOrThrow } from '../requests/request.helper';
import { addOutboxEvent } from '../notifications/outbox';

@Injectable()
export class CommentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly abilityFactory: CaslAbilityFactory,
  ) {}

  async create(
    organizationId: string,
    authorId: string,
    data: CreateCommentDto,
  ) {
    const request = await findRequestOrThrow(
      organizationId,
      data.requestId,
      this.prisma,
    );
    await this.abilityFactory.assertCan(authorId, 'view', 'Request', request);

    if (data.visibility === 'DEPT_ONLY') {
      const internal = await this.abilityFactory.can(
        authorId,
        ['reply', 'review'],
        'Request',
        request,
      );
      if (!internal)
        throw new ForbiddenException(
          'Only the department can write internal notes',
        );
    }
    return this.prisma.$transaction(async (tx) => {
      const comment = await tx.comment.create({
        data: { ...data, organizationId, authorId },
      });
      await addOutboxEvent(tx, {
        organizationId,
        requestId: request.id,
        actorId: authorId,
        assigneeId: request.assignedStaffId,
        commentId: comment.id,
        type: 'COMMENT_ADDED',
      });
      return comment;
    });
  }

  async findByRequest(
    organizationId: string,
    userId: string,
    requestId: string,
  ) {
    const request = await findRequestOrThrow(
      organizationId,
      requestId,
      this.prisma,
    );
    await this.abilityFactory.assertCan(userId, 'view', 'Request', request);

    // Internal notes are for people who can reply to or review this request
    const internal = await this.abilityFactory.can(
      userId,
      ['reply', 'review'],
      'Request',
      request,
    );
    return this.prisma.comment.findMany({
      where: {
        requestId,
        organizationId,
        ...(internal ? {} : { visibility: 'ALL' }),
      },
      orderBy: { createdAt: 'asc' },
    });
  }
}
