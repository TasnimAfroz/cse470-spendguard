import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { LimitRequestStatus } from '../../common/enums';

/**
 * DESIGN PATTERN: State (F12).
 * Each status of a limit-increase request is a class that knows which actions are legal from it
 * and what the next status is. The service never writes if/else chains on the status:
 * it asks the current state object, which returns the next status or throws.
 *
 *   PENDING_MANAGER ──approve──▶ APPROVED            (requested limit ≤ company threshold)
 *   PENDING_MANAGER ──approve──▶ PENDING_FINANCE     (above threshold: escalated)
 *   PENDING_FINANCE ──approve──▶ APPROVED            (finance only)
 *   PENDING_*       ──reject───▶ REJECTED     ──cancel──▶ CANCELLED (requester)
 *   APPROVED        ──revert───▶ REVERTED            (end date passed, or ended early)
 */
export interface ApproveContext {
  /** The requested limit is above the company's escalation threshold. */
  needsFinance: boolean;
  /** The person approving has a finance role. */
  byFinance: boolean;
}

export abstract class LimitRequestState {
  abstract readonly status: LimitRequestStatus;

  approve(_ctx: ApproveContext): LimitRequestStatus { return this.illegal('approve'); }
  reject(): LimitRequestStatus { return this.illegal('reject'); }
  cancel(): LimitRequestStatus { return this.illegal('cancel'); }
  revert(): LimitRequestStatus { return this.illegal('end'); }

  /** True while someone still has to decide. */
  get isPending() { return false; }

  protected illegal(action: string): never {
    throw new BadRequestException(`Cannot ${action} a request that is ${this.status.replace('_', ' ').toLowerCase()}`);
  }
}

export class PendingManagerState extends LimitRequestState {
  readonly status = LimitRequestStatus.PENDING_MANAGER;
  get isPending() { return true; }
  approve(ctx: ApproveContext) {
    // Finance can approve both steps at once; a manager's approval escalates when above the threshold.
    if (ctx.byFinance || !ctx.needsFinance) return LimitRequestStatus.APPROVED;
    return LimitRequestStatus.PENDING_FINANCE;
  }
  reject() { return LimitRequestStatus.REJECTED; }
  cancel() { return LimitRequestStatus.CANCELLED; }
}

export class PendingFinanceState extends LimitRequestState {
  readonly status = LimitRequestStatus.PENDING_FINANCE;
  get isPending() { return true; }
  approve(ctx: ApproveContext) {
    if (!ctx.byFinance) throw new ForbiddenException('This request is above the company threshold and needs a finance approval');
    return LimitRequestStatus.APPROVED;
  }
  reject() { return LimitRequestStatus.REJECTED; }
  cancel() { return LimitRequestStatus.CANCELLED; }
}

export class ApprovedState extends LimitRequestState {
  readonly status = LimitRequestStatus.APPROVED;
  revert() { return LimitRequestStatus.REVERTED; }
}

/** REJECTED, CANCELLED and REVERTED are final: every action is illegal. */
export class ClosedState extends LimitRequestState {
  constructor(readonly status: LimitRequestStatus) { super(); }
}

export function limitRequestStateOf(status: LimitRequestStatus): LimitRequestState {
  switch (status) {
    case LimitRequestStatus.PENDING_MANAGER: return new PendingManagerState();
    case LimitRequestStatus.PENDING_FINANCE: return new PendingFinanceState();
    case LimitRequestStatus.APPROVED: return new ApprovedState();
    default: return new ClosedState(status);
  }
}
