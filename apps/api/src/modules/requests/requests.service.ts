import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { CreateRequestDto } from '@repo/shared';
import { PrismaService } from '../../database/prisma.service';
import { ALLOWED_TRANSITIONS, TRANSITION_RULES } from './request-workflow';
import { Prisma, RequestStatus } from '@prisma/client';
import { findRequestOrThrow } from './request.helper';
import { CaslAbilityFactory } from 'src/casl/casl-ability.factory';
import type {
  CreateRequestWithCustomerDto,
  ListRequestsQueryDto as ListRequestsQuery,
} from '@repo/shared';
import { addOutboxEvent } from '../notifications/outbox';
import { CustomersService } from '../customers/customers.service';

const dubaiYear = () =>
  Number(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Dubai',
      year: 'numeric',
    }).format(new Date()),
  );
const LIST_SELECT = {
  id: true,
  requestNo: true,
  status: true,
  typeOfRequest: true,
  channel: true,
  departmentId: true,
  subDepartmentId: true,
  assignedStaffId: true,
  createdAt: true,
  updatedAt: true,
  customer: { select: { id: true, name: true, phone: true } },
} satisfies Prisma.RequestSelect;

@Injectable()
export class RequestsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly abilityFactory: CaslAbilityFactory,
    private readonly customers: CustomersService,
  ) {}
  async list(organizationId: string, userId: string, query: ListRequestsQuery) {
    const scope = await this.abilityFactory.getScope(userId, 'request.view');
    if (!scope.all && scope.departmentIds.length === 0) {
      return { items: [], nextCursor: null };
    }

    // Every filter is ANDed, so a department filter can never widen what the user may see
    const filters: Prisma.RequestWhereInput[] = [{ organizationId }];
    if (!scope.all) filters.push({ departmentId: { in: scope.departmentIds } });
    if (query.status) filters.push({ status: query.status });
    if (query.departmentId) filters.push({ departmentId: query.departmentId });

    const rows = await this.prisma.request.findMany({
      where: { AND: filters },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
      select: LIST_SELECT,
    });

    const hasMore = rows.length > query.limit;
    const items = hasMore ? rows.slice(0, query.limit) : rows;
    return { items, nextCursor: hasMore ? items[items.length - 1].id : null };
  }

  async getById(organizationId: string, userId: string, requestId: string) {
    const request = await this.prisma.request.findFirst({
      where: { id: requestId, organizationId },
      include: {
        customer: {
          select: { id: true, name: true, nameAr: true, phone: true },
        },
        department: { select: { id: true, name: true, nameAr: true } },
        events: {
          orderBy: { createdAt: 'asc' },
          select: {
            id: true,
            fromStatus: true,
            toStatus: true,
            note: true,
            createdAt: true,
            actor: { select: { id: true, username: true } },
          },
        },
      },
    });
    // Not found and not allowed look the same, so nobody learns what exists
    if (
      !request ||
      !(await this.abilityFactory.can(userId, 'view', 'Request', request))
    ) {
      throw new NotFoundException('Request not found');
    }
    return request;
  }
  // Reusable: the one place a status change actually happens
  private async applyTransition(
    tx: Prisma.TransactionClient,
    request: { id: string; organizationId: string; status: RequestStatus },
    actorId: string,
    toStatus: RequestStatus,
    note?: string,
    extraData: Prisma.RequestUncheckedUpdateManyInput = {},
  ) {
    const allowed = ALLOWED_TRANSITIONS[request.status];
    if (!allowed.includes(toStatus)) {
      throw new BadRequestException(
        `Cannot move from ${request.status} to ${toStatus}`,
      );
    }

    const result = await tx.request.updateMany({
      where: {
        id: request.id,
        organizationId: request.organizationId,
        status: request.status,
      },
      data: { ...extraData, status: toStatus },
    });
    if (result.count !== 1) {
      throw new ConflictException(
        'This request was updated by another user. Refresh and try again.',
      );
    }

    await tx.requestEvent.create({
      data: {
        requestId: request.id,
        actorId,
        fromStatus: request.status,
        toStatus,
        note,
      },
    });

    return tx.request.findUniqueOrThrow({ where: { id: request.id } });
  }
  async create(
    organizationId: string,
    createdById: string,
    data: CreateRequestDto,
  ) {
    await this.abilityFactory.assertCan(createdById, 'create', 'Request', {
      departmentId: data.departmentId,
    });
    return this.prisma.$transaction((tx) =>
      this.createInTx(tx, organizationId, createdById, data),
    );
  }
  async createWithCustomer(
    organizationId: string,
    createdById: string,
    data: CreateRequestWithCustomerDto,
  ) {
    await this.abilityFactory.assertCan(createdById, 'create', 'Request', {
      departmentId: data.request.departmentId,
    });
    return this.prisma.$transaction(async (tx) => {
      const customer = await this.customers.createInTx(
        tx,
        organizationId,
        data.customer,
      );
      const request = await this.createInTx(tx, organizationId, createdById, {
        ...data.request,
        customerId: customer.id,
      });
      return { customer, request };
    });
  }

  // Callers must check the create permission before calling this
  private async createInTx(
    tx: Prisma.TransactionClient,
    organizationId: string,
    createdById: string,
    data: CreateRequestDto,
  ) {
    // Confirm submitted records belong to this organization.
    const customer = await tx.customer.findFirst({
      where: { id: data.customerId, organizationId },
    });
    if (!customer) {
      throw new NotFoundException('Customer not found');
    }

    const department = await tx.department.findFirst({
      where: { id: data.departmentId, organizationId },
    });
    if (!department) {
      throw new NotFoundException('Department not found');
    }

    if (data.subDepartmentId) {
      const subDepartment = await tx.subDepartment.findFirst({
        where: {
          id: data.subDepartmentId,
          departmentId: data.departmentId,
          organizationId,
        },
      });
      if (!subDepartment) {
        throw new NotFoundException(
          'Subdepartment does not belong to the selected department',
        );
      }
    }

    const year = dubaiYear();

    // Create this organization's sequence row for the year if it does not exist.
    await tx.$executeRaw`
      INSERT INTO request_number_sequences
        ("organizationId", "year", "lastNumber", "updatedAt")
      VALUES
        (${organizationId}, ${year}, 0, NOW())
      ON CONFLICT ("organizationId", "year") DO NOTHING
    `;

    // Atomic database increment: safe even when two users create requests together.
    const sequenceRows = await tx.$queryRaw<{ lastNumber: number }[]>`
      UPDATE request_number_sequences
      SET "lastNumber" = "lastNumber" + 1,
          "updatedAt" = NOW()
      WHERE "organizationId" = ${organizationId}
        AND "year" = ${year}
      RETURNING "lastNumber"
    `;

    const nextNumber = sequenceRows[0].lastNumber;
    const requestNo = `CHC-${year}-${nextNumber.toString().padStart(5, '0')}`;

    const request = await tx.request.create({
      data: {
        ...data,
        organizationId,
        createdById,
        requestNo,
        status: 'NEW',
      },
    });

    await tx.requestEvent.create({
      data: {
        requestId: request.id,
        actorId: createdById,
        fromStatus: null,
        toStatus: 'NEW',
        note: 'Request created',
      },
    });

    await addOutboxEvent(tx, {
      organizationId,
      requestId: request.id,
      actorId: createdById,
      type: 'REQUEST_CREATED',
    });

    return request;
  }

  async transition(
    organizationId: string,
    requestId: string,
    actorId: string,
    toStatus: RequestStatus,
    note?: string,
  ) {
    const request = await findRequestOrThrow(
      organizationId,
      requestId,
      this.prisma,
    );

    const rule = TRANSITION_RULES[toStatus];
    if (!rule.action) {
      throw new BadRequestException(
        rule.blockedMessage ?? 'This status change is not allowed',
      );
    }

    await this.abilityFactory.assertCan(
      actorId,
      rule.action,
      'Request',
      request,
    );

    // Staff submit their own work; a head may also submit on their behalf
    if (rule.assigneeOnly && request.assignedStaffId !== actorId) {
      await this.abilityFactory.assertCan(
        actorId,
        'review',
        'Request',
        request,
      );
    }
    if (rule.noteRequired && !note?.trim()) {
      throw new BadRequestException(
        'A written reason is required for this change',
      );
    }

    return this.prisma.$transaction(async (tx) => {
      let updated = await this.applyTransition(
        tx,
        request,
        actorId,
        toStatus,
        note,
      );

      // Rejected work goes straight back to the staff member who sent it
      if (toStatus === 'REJECTED_BY_HOS' && updated.assignedStaffId) {
        const stillMember = await tx.departmentMembership.findFirst({
          where: {
            userId: updated.assignedStaffId,
            departmentId: updated.departmentId,
            organizationId,
            user: { isActive: true },
          },
        });
        if (stillMember) {
          updated = await this.applyTransition(
            tx,
            updated,
            actorId,
            'IN_PROGRESS',
            'Returned to staff after rejection',
          );
        }
      }

      await addOutboxEvent(tx, {
        organizationId,
        requestId,
        actorId,
        assigneeId: updated.assignedStaffId,
        type: 'STATUS_CHANGED',
      });
      return updated;
    });
  }
  async assignStaff(
    organizationId: string,
    requestId: string,
    staffId: string,
    actorId: string,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const request = await findRequestOrThrow(organizationId, requestId, tx);
      await this.abilityFactory.assertCan(
        actorId,
        'assign',
        'Request',
        request,
      );
      if (request.status === 'IN_PROGRESS') {
        throw new BadRequestException(
          'This request is already assigned. Use the reassign action to change the staff member.',
        );
      }

      const membership = await tx.departmentMembership.findFirst({
        where: {
          userId: staffId,
          departmentId: request.departmentId,
          organizationId,
          user: { isActive: true },
        },
      });
      if (!membership) {
        throw new BadRequestException(
          "This staff member is not an active member of the request's department",
        );
      }

      const updated = await this.applyTransition(
        tx,
        request,
        actorId,
        'IN_PROGRESS',
        'Assigned to staff',
        { assignedStaffId: staffId },
      );

      await addOutboxEvent(tx, {
        organizationId,
        requestId,
        actorId,
        assigneeId: staffId,
        type: 'REQUEST_ASSIGNED',
      });

      return updated;
    });
  }
  async reassignStaff(
    organizationId: string,
    requestId: string,
    staffId: string,
    actorId: string,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const request = await findRequestOrThrow(organizationId, requestId, tx);
      await this.abilityFactory.assertCan(
        actorId,
        'assign',
        'Request',
        request,
      );

      if (request.status !== 'IN_PROGRESS') {
        throw new BadRequestException(
          'Only a request that is in progress can be reassigned',
        );
      }
      if (request.assignedStaffId === staffId) {
        throw new BadRequestException(
          'This staff member is already assigned to the request',
        );
      }

      const membership = await tx.departmentMembership.findFirst({
        where: {
          userId: staffId,
          departmentId: request.departmentId,
          organizationId,
          user: { isActive: true },
        },
      });
      if (!membership) {
        throw new BadRequestException(
          "This staff member is not an active member of the request's department",
        );
      }

      // Only succeeds if nobody changed the request since we read it
      const result = await tx.request.updateMany({
        where: {
          id: requestId,
          organizationId,
          status: 'IN_PROGRESS',
          assignedStaffId: request.assignedStaffId,
        },
        data: { assignedStaffId: staffId },
      });
      if (result.count !== 1) {
        throw new ConflictException(
          'This request was updated by another user. Refresh and try again.',
        );
      }

      const people = await tx.user.findMany({
        where: {
          id: {
            in: [staffId, request.assignedStaffId].filter(
              (id): id is string => !!id,
            ),
          },
        },
        select: { id: true, username: true },
      });
      const nameOf = (id: string | null) =>
        people.find((p) => p.id === id)?.username ?? 'nobody';

      await tx.requestEvent.create({
        data: {
          requestId,
          actorId,
          fromStatus: 'IN_PROGRESS',
          toStatus: 'IN_PROGRESS',
          note: `Reassigned from ${nameOf(request.assignedStaffId)} to ${nameOf(staffId)}`,
        },
      });

      await addOutboxEvent(tx, {
        // add this
        organizationId,
        requestId,
        actorId,
        assigneeId: staffId,
        type: 'REQUEST_ASSIGNED',
      });

      return tx.request.findUniqueOrThrow({ where: { id: requestId } });
    });
  }
}
