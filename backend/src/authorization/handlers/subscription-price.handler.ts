import { CardType, DeclineCode } from '../../common/enums';
import { AuthorizationContext, AuthorizationHandler, CheckOutcome } from './authorization-handler';

const fmt = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pct = (charged: number, expected: number) => `${charged > expected ? '+' : ''}${(((charged - expected) / expected) * 100).toFixed(1)}%`;

/**
 * F16 – a new link in the Chain of Responsibility, right before the per-transaction limit.
 * A SUBSCRIPTION card has an agreed price (its per-transaction limit, set by the F5 Factory).
 *  - higher than agreed → declined with a clear reason, and a price-change event is opened;
 *  - lower than agreed  → approved, but flagged so someone checks whether the plan changed.
 * The event itself is saved by AuthorizationService once the transaction id exists.
 */
export class SubscriptionPriceHandler extends AuthorizationHandler {
  readonly name = 'Subscription price unchanged';
  readonly overridable = true; // F13 policy rule

  protected async check(ctx: AuthorizationContext): Promise<CheckOutcome> {
    const card = ctx.card!;
    if (card.type !== CardType.SUBSCRIPTION) return { passed: true, detail: 'Not a subscription card' };
    const agreed = card.rules.perTransactionLimit;
    if (!agreed) return { passed: true, detail: 'No agreed price on this card' };
    const charged = ctx.amount;
    const merchant = card.rules.allowedMerchants?.[0] ?? ctx.request.merchantName;
    if (charged > agreed + 0.005) {
      ctx.drift = { kind: 'PRICE_INCREASE', expected: agreed, charged };
      return {
        passed: false,
        code: DeclineCode.SUBSCRIPTION_PRICE_CHANGED,
        detail: `${merchant} raised the price: agreed ${fmt(agreed)}, charged ${fmt(charged)} (${pct(charged, agreed)}). A manager must accept the new price on the Subscriptions page.`,
      };
    }
    if (charged < agreed - 0.005) {
      ctx.drift = { kind: 'PRICE_DECREASE', expected: agreed, charged };
      return { passed: true, detail: `Below the agreed price ${fmt(agreed)} (${pct(charged, agreed)}): allowed, but flagged for review` };
    }
    return { passed: true, detail: `Matches the agreed price ${fmt(agreed)}` };
  }
}
