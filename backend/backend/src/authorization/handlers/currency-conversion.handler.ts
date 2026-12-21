import { FxService } from '../../fx/fx.service';
import { AuthorizationContext, AuthorizationHandler, CheckOutcome } from './authorization-handler';

const fmt = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * F10 – a new link in the Chain of Responsibility.
 * Runs BEFORE every limit and balance check, so all later handlers compare
 * the converted base-currency amount (ctx.amount) against limits set in BDT.
 * A missing or stale rate stops the chain.
 */
export class CurrencyConversionHandler extends AuthorizationHandler {
  readonly name = 'Currency conversion';
  constructor(private readonly fx: FxService) { super(); }

  protected async check(ctx: AuthorizationContext): Promise<CheckOutcome> {
    const currency = ctx.request.currency ?? ctx.baseCurrency;
    const amount = ctx.request.amount;
    if (currency === ctx.baseCurrency) {
      ctx.amount = amount;
      return { passed: true, detail: `Paid in ${ctx.baseCurrency}, no conversion` };
    }
    // Uses the real clock (not the simulator's test time) – a rate's freshness is a fact about today.
    const c = await this.fx.convert(ctx.m, ctx.tenantId, ctx.baseCurrency, currency, amount, new Date());
    if (!c.ok) return { passed: false, code: c.code, detail: c.message };
    ctx.amount = c.baseAmount;
    ctx.fx = { currency, originalAmount: amount, rate: c.rate, markupPercent: c.markupPercent, effectiveRate: c.effectiveRate };
    return {
      passed: true,
      detail: `${currency} ${fmt(amount)} × ${c.rate} + ${c.markupPercent}% fee = ${ctx.baseCurrency} ${fmt(c.baseAmount)}`,
    };
  }
}
