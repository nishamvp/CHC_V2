import { RequestStatus } from '@prisma/client';

export const ALLOWED_TRANSITIONS: Readonly<
  Record<RequestStatus, readonly RequestStatus[]>
> = {
  NEW: [
    RequestStatus.PENDING_ASSIGNMENT,
    RequestStatus.REJECTED,
    RequestStatus.CLOSED,
  ],
  PENDING_ASSIGNMENT: [
    RequestStatus.IN_PROGRESS,
    RequestStatus.HOS_HANDLING,
    RequestStatus.REJECTED,
    RequestStatus.CLOSED,
  ],
  IN_PROGRESS: [
    RequestStatus.PENDING_HOS_REVIEW,
    RequestStatus.REJECTED,
    RequestStatus.CLOSED,
  ],
  HOS_HANDLING: [
    RequestStatus.REPLIED_TO_CHC,
    RequestStatus.REJECTED,
    RequestStatus.CLOSED,
  ],
  PENDING_HOS_REVIEW: [
    RequestStatus.REPLIED_TO_CHC,
    RequestStatus.REJECTED_BY_HOS,
    RequestStatus.REJECTED,
    RequestStatus.CLOSED,
  ],
  REJECTED_BY_HOS: [
    RequestStatus.IN_PROGRESS,
    RequestStatus.REJECTED,
    RequestStatus.CLOSED,
  ],
  REPLIED_TO_CHC: [
    RequestStatus.COMPLETED,
    RequestStatus.REJECTED,
    RequestStatus.CLOSED,
  ],
  COMPLETED: [RequestStatus.REOPENED, RequestStatus.CLOSED],
  REOPENED: [
    RequestStatus.IN_PROGRESS,
    RequestStatus.PENDING_ASSIGNMENT,
    RequestStatus.CLOSED,
  ],
  REJECTED: [],
  CLOSED: [],
};
export type TransitionRule = {
  action?: 'create' | 'reply' | 'review' | 'close' | 'reopen';
  assigneeOnly?: boolean;
  noteRequired?: boolean;
  blockedMessage?: string;
};

// Rules are keyed by the status being moved TO
export const TRANSITION_RULES: Readonly<Record<RequestStatus, TransitionRule>> =
  {
    NEW: { blockedMessage: 'A request cannot be moved back to NEW' },
    PENDING_ASSIGNMENT: { action: 'create' }, // CHC sends it to the department
    IN_PROGRESS: {
      blockedMessage: 'Use the assign action to put a request in progress',
    },
    HOS_HANDLING: { action: 'review' }, // the head takes it personally
    PENDING_HOS_REVIEW: { action: 'reply', assigneeOnly: true }, // staff submit their work
    REJECTED_BY_HOS: { action: 'review', noteRequired: true },
    REPLIED_TO_CHC: { action: 'review' },
    COMPLETED: { action: 'close' },
    REOPENED: { action: 'reopen', noteRequired: true },
    REJECTED: { action: 'close', noteRequired: true },
    CLOSED: { action: 'close', noteRequired: true },
  };
