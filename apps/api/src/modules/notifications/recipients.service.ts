import { Injectable } from '@nestjs/common';
import type { OutboxEvent } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { CaslAbilityFactory } from '../../casl/casl-ability.factory';

@Injectable()
export class RecipientsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly abilityFactory: CaslAbilityFactory,
  ) {}

  async resolve(event: OutboxEvent): Promise<string[]> {
    const { organizationId, requestId, actorId, assigneeId, commentId } = event;

    const request = await this.prisma.request.findFirst({
      where: { id: requestId, organizationId },
    });
    if (!request) return [];

    let internalOnly = false;
    if (commentId) {
      const comment = await this.prisma.comment.findFirst({
        where: { id: commentId, requestId, organizationId },
        select: { visibility: true },
      });
      if (!comment) return []; // unknown comment: notify nobody
      internalOnly = comment.visibility === 'DEPT_ONLY';
    }

    const heads = await this.prisma.departmentMembership.findMany({
      where: {
        organizationId,
        departmentId: request.departmentId,
        position: 'HOS',
        OR: [
          { subDepartmentId: null },
          ...(request.subDepartmentId
            ? [{ subDepartmentId: request.subDepartmentId }]
            : []),
        ],
      },
      select: { userId: true },
    });

    const candidates = new Set(
      [request.createdById, assigneeId, ...heads.map((h) => h.userId)].filter(
        (id): id is string => !!id && id !== actorId,
      ),
    );

    const active = await this.prisma.user.findMany({
      where: { id: { in: [...candidates] }, organizationId, isActive: true },
      select: { id: true },
    });

    const allowed: string[] = [];
    for (const { id } of active) {
      const canView = await this.abilityFactory.can(
        id,
        'view',
        'Request',
        request,
      );
      if (!canView) continue;
      if (
        internalOnly &&
        !(await this.abilityFactory.can(
          id,
          ['reply', 'review'],
          'Request',
          request,
        ))
      )
        continue;
      allowed.push(id);
    }
    return allowed;
  }
}
