import { DeclineCode } from '../../common/enums';
import { OverridesService } from '../../overrides/overrides.service';
import { AuthorizationContext, AuthorizationHandler, CheckOutcome } from './authorization-handler';

/**
 * F13 – a new link in the Chain of Responsibility.
 * Runs after the safety checks (card, CVV, status) and the currency conversion, before every policy rule.
 * No code typed → passes and changes nothing. A valid code → later policy rules may be overridden.
 * A wrong / expired / too-small code → declined (it is never ignored silently).
 */
export class OverrideCodeHandler extends AuthorizationHandler {
  readonly name = 'Emergency override code';
  constructor(private readonly overrides: OverridesService) { super(); }

  protected async check(ctx: AuthorizationContext): Promise<CheckOutcome> {
    const code = ctx.request.overrideCode;
    if (!code) return { passed: true, detail: 'No override code given: all rules apply' };
    const r = await this.overrides.checkCode(ctx.m, ctx.card!.id, code, ctx.amount, ctx.request.merchantName);
    if (!r.ok) return { passed: false, code: DeclineCode.OVERRIDE_CODE_INVALID, detail: r.reason };
    ctx.override = { id: r.override.id, reason: r.override.reason, maxAmount: r.override.maxAmount, createdByName: r.createdByName };
    return { passed: true, detail: `Valid code from ${r.createdByName}: "${r.override.reason}". Policy rules below may be overridden.` };
  }
}
