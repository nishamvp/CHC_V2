import type { Prisma } from "@prisma/client"; 

type OutboxInput = Pick<
  Prisma.OutboxEventUncheckedCreateInput,
  | 'organizationId'
  | 'requestId'
  | 'actorId'
  | 'assigneeId'
  | 'commentId'
  | 'type'
>;

// Accepts only a transaction client, so the event commits or rolls back with the change
export function addOutboxEvent(
  tx: Prisma.TransactionClient,
  data: OutboxInput,
) {
  return tx.outboxEvent.create({ data });
}
