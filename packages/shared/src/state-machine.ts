import type { TripAction, TripStatus, UserRole } from './schemas.js';

export interface TransitionResult {
  allowed: boolean;
  nextStatus?: TripStatus;
  reason?: string;
}

const VALID_TRANSITIONS: Record<TripAction, { from: TripStatus[]; to: TripStatus; roles: UserRole[] }> = {
  ACCEPT: {
    from: ['REQUESTED', 'OFFERED', 'SCHEDULED'],
    to: 'ACCEPTED',
    roles: ['DRIVER', 'OPERATOR', 'ADMIN'],
  },
  ARRIVED: {
    from: ['ACCEPTED'],
    to: 'DRIVER_ARRIVED',
    roles: ['DRIVER', 'OPERATOR', 'ADMIN'],
  },
  START: {
    from: ['ACCEPTED', 'DRIVER_ARRIVED'],
    to: 'IN_PROGRESS',
    roles: ['DRIVER', 'OPERATOR', 'ADMIN'],
  },
  COMPLETE: {
    from: ['IN_PROGRESS'],
    to: 'COMPLETED',
    roles: ['DRIVER', 'OPERATOR', 'ADMIN'],
  },
  CANCEL: {
    from: ['SCHEDULED', 'REQUESTED', 'OFFERED', 'ACCEPTED', 'DRIVER_ARRIVED'],
    to: 'CANCELLED',
    roles: ['PASSENGER', 'DRIVER', 'OPERATOR', 'ADMIN'],
  },
};

export function evaluateTripTransition(
  currentStatus: TripStatus,
  action: TripAction,
  actorRole: UserRole
): TransitionResult {
  const rule = VALID_TRANSITIONS[action];
  if (!rule) {
    return { allowed: false, reason: `Unknown trip action: ${action}` };
  }
  if (!rule.roles.includes(actorRole)) {
    return {
      allowed: false,
      reason: `Role ${actorRole} is not permitted to perform action ${action}`,
    };
  }
  if (!rule.from.includes(currentStatus)) {
    return {
      allowed: false,
      reason: `Cannot perform ${action} from trip status ${currentStatus}`,
    };
  }
  return { allowed: true, nextStatus: rule.to };
}

export function isActiveTripStatus(status: TripStatus): boolean {
  return (
    status === 'SCHEDULED' ||
    status === 'REQUESTED' ||
    status === 'OFFERED' ||
    status === 'ACCEPTED' ||
    status === 'DRIVER_ARRIVED' ||
    status === 'IN_PROGRESS'
  );
}
