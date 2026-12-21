import { BudgetsService } from '../../budgets/budgets.service';
import { AuthorizationContext, AuthorizationHandler, CheckOutcome } from './authorization-handler';

/**
 * F11 – a new link in the Chain of Responsibility.
 * Runs after the card's own limits and before the wallet balance check:
 * even if the wallet has money, the department may not spend more than its budget for the period.
 */
export class DepartmentBudgetHandler extends AuthorizationHandler {
  readonly name = 'Department budget for the period';
  readonly overridable = true; // F13 policy rule
  constructor(private readonly budgets: BudgetsService) { super(); }

  protected async check(ctx: AuthorizationContext): Promise<CheckOutcome> {
    return this.budgets.checkCharge(ctx.m, ctx.card!.departmentId, ctx.timezone, ctx.amount);
  }
}
