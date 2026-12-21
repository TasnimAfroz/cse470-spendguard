import { DeclineCode } from '../../common/enums';
import { ReceiptsService } from '../../receipts/receipts.service';
import { AuthorizationContext, AuthorizationHandler, CheckOutcome } from './authorization-handler';

const fmt = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * F14 – a new link in the Chain of Responsibility.
 * A card holder with a receipt past its deadline cannot spend until they upload it.
 * Nothing is frozen: as soon as the receipt is uploaded, the next charge passes again.
 */
export class ReceiptComplianceHandler extends AuthorizationHandler {
  readonly name = 'Receipts up to date';
  readonly overridable = true; // F13 policy rule
  constructor(private readonly receipts: ReceiptsService) { super(); }

  protected async check(ctx: AuthorizationContext): Promise<CheckOutcome> {
    const { count, oldest } = await this.receipts.overdueFor(ctx.m, ctx.tenantId, ctx.card!.holderId);
    if (count === 0 || !oldest) return { passed: true, detail: 'No overdue receipts' };
    const when = oldest.chargedAt.toISOString().slice(0, 10);
    return {
      passed: false,
      code: DeclineCode.RECEIPTS_OVERDUE,
      detail: `The card holder has ${count} overdue receipt${count > 1 ? 's' : ''} (oldest: ${oldest.merchantName} ${fmt(oldest.amount)} on ${when}). Upload ${count > 1 ? 'them' : 'it'} on the Receipts page to unblock the card.`,
    };
  }
}
