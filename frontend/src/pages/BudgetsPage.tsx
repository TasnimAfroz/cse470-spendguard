import { FormEvent, useState } from 'react';
import { api } from '../api/client';
import type { BudgetPeriodType, BudgetRow, RolloverMode } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { Badge, dateTime, Empty, ErrorBox, Field, Modal, money, Notice, PageHeader, useLoad, useSubmit } from '../components/ui';

const PERIOD_LABEL: Record<BudgetPeriodType, string> = { MONTHLY: 'Monthly', QUARTERLY: 'Quarterly' };
const ROLLOVER_LABEL: Record<RolloverMode, string> = { RESET: 'Reset each period', CARRY_OVER: 'Carry unspent over' };
const day = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });

/** F11 – Department budget periods & rollover. */
export default function BudgetsPage() {
  const { isFinance } = useAuth();
  const { data, error, reload } = useLoad(() => api.budgets());
  const [editing, setEditing] = useState<BudgetRow | null>(null);
  const [history, setHistory] = useState<BudgetRow | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const { errors, run } = useSubmit();

  const closeNow = (row: BudgetRow) => {
    if (!window.confirm(`Close the current ${row.budget!.periodType.toLowerCase()} period of ${row.departmentName} now? A new period starts immediately.`)) return;
    run(async () => {
      const r = await api.closeBudgetPeriod(row.departmentId);
      setNotice(`${row.departmentName}: period closed with ${money(r.closed.spent)} spent; ${money(r.closed.carriedOut)} carried into the new period.`);
      await reload();
    });
  };
  const remove = (row: BudgetRow) => {
    if (!window.confirm(`Remove the budget of ${row.departmentName}? Its cards will only be limited by their own limits and the wallet.`)) return;
    run(async () => { await api.removeBudget(row.departmentId); await reload(); });
  };

  return (
    <>
      <PageHeader feature="F11 · Department budget periods & rollover" title="Budgets"
        subtitle="The wallet holds a department's money; the budget caps how much of it may be spent per month or quarter. Card payments over the cap are declined." />
      <ErrorBox errors={error ?? errors} />
      {notice && <Notice kind="success">{notice}</Notice>}

      <section className="panel flush">
        {data && data.length === 0 && <Empty>No departments.</Empty>}
        {data && data.length > 0 && (
          <table className="table">
            <thead><tr><th>Department</th><th>Budget</th><th style={{ width: '32%' }}>Used this period</th><th>Period</th><th /></tr></thead>
            <tbody>
              {data.map((row) => {
                const b = row.budget;
                return (
                  <tr key={row.departmentId}>
                    <td className="strong">{row.departmentName} <span className="mono muted small">{row.departmentCode}</span></td>
                    <td>
                      {b ? <>{money(b.capAmount)}
                        <div className="muted small">{PERIOD_LABEL[b.periodType]} · {ROLLOVER_LABEL[b.rolloverMode].toLowerCase()}</div>
                        {b.carriedIn > 0 && <div className="small pos">+{money(b.carriedIn)} carried in</div>}</>
                        : <span className="muted">No cap</span>}
                    </td>
                    <td>
                      {b && (
                        <>
                          <div className="spend-label"><span>{money(b.spent)} <span className="muted">of {money(b.allowed, '')}</span></span><span className="muted">{b.percentUsed}%</span></div>
                          <div className="bar"><div className={`bar-fill ${b.percentUsed >= 90 ? 'hot' : ''}`} style={{ width: `${Math.min(100, b.percentUsed)}%` }} /></div>
                          <div className="muted small mt">{money(b.remaining)} left</div>
                        </>
                      )}
                    </td>
                    <td className="small">{b ? <>{day(b.periodStart)} – {day(b.periodEnd)}<div className="muted">resets automatically at the end</div></> : '—'}</td>
                    <td className="row-actions">
                      {b && <button className="btn btn-sm" onClick={() => setHistory(row)}>History</button>}
                      {isFinance && <button className="btn btn-sm" onClick={() => setEditing(row)}>{b ? 'Edit' : 'Set budget'}</button>}
                      {isFinance && b && <button className="btn btn-sm" onClick={() => closeNow(row)}>Close period now</button>}
                      {isFinance && b && <button className="btn btn-sm btn-danger-ghost" onClick={() => remove(row)}>Remove</button>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>
      {!isFinance && <p className="muted small">Only finance can set or change budgets.</p>}

      {editing && <BudgetForm row={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />}
      {history && <HistoryModal row={history} onClose={() => setHistory(null)} />}
    </>
  );
}

function BudgetForm({ row, onClose, onSaved }: { row: BudgetRow; onClose: () => void; onSaved: () => void }) {
  const b = row.budget;
  const [f, setF] = useState({ periodType: b?.periodType ?? 'MONTHLY' as BudgetPeriodType, capAmount: b ? String(b.capAmount) : '', rolloverMode: b?.rolloverMode ?? 'RESET' as RolloverMode });
  const { busy, errors, run } = useSubmit();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    run(async () => { await api.setBudget(row.departmentId, { ...f, capAmount: Number(f.capAmount) }); onSaved(); });
  };
  return (
    <Modal title={`${b ? 'Edit' : 'Set'} budget · ${row.departmentName}`} onClose={onClose}>
      <form onSubmit={submit}>
        <ErrorBox errors={errors} />
        <Field label="Period">
          <select value={f.periodType} onChange={(e) => setF({ ...f, periodType: e.target.value as BudgetPeriodType })}>
            <option value="MONTHLY">Monthly (calendar month)</option><option value="QUARTERLY">Quarterly (Jan–Mar, Apr–Jun, …)</option>
          </select>
        </Field>
        {b && f.periodType !== b.periodType && <Notice kind="warning">Changing the period closes the current one now and starts a fresh {f.periodType.toLowerCase()} period without carry-over.</Notice>}
        <Field label="Spending cap per period (BDT)"><input type="number" min="1" step="0.01" value={f.capAmount} onChange={(e) => setF({ ...f, capAmount: e.target.value })} required /></Field>
        <Field label="At the end of a period">
          <select value={f.rolloverMode} onChange={(e) => setF({ ...f, rolloverMode: e.target.value as RolloverMode })}>
            <option value="RESET">Reset: unspent budget is dropped</option>
            <option value="CARRY_OVER">Carry over: unspent budget is added to the next period</option>
          </select>
        </Field>
        <div className="modal-actions"><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={busy}>Save budget</button></div>
      </form>
    </Modal>
  );
}

function HistoryModal({ row, onClose }: { row: BudgetRow; onClose: () => void }) {
  const { data, error } = useLoad(() => api.budgetHistory(row.departmentId), [row.departmentId]);
  const CLOSED: Record<string, string> = { AUTO: 'Period ended', MANUAL: 'Closed early', CHANGED: 'Period type changed' };
  return (
    <Modal title={`Budget history · ${row.departmentName}`} onClose={onClose} wide>
      <ErrorBox errors={error} />
      {data && data.length === 0 && <Empty>No closed periods yet. The first one closes at the end of the current period.</Empty>}
      {data && data.length > 0 && (
        <table className="table">
          <thead><tr><th>Period</th><th className="num">Cap</th><th className="num">Carried in</th><th className="num">Spent</th><th className="num">Left over</th><th className="num">Carried out</th><th>Closed</th></tr></thead>
          <tbody>
            {data.map((p) => (
              <tr key={p.id}>
                <td className="small">{day(p.periodStart)} – {day(p.periodEnd)}<div className="muted">{PERIOD_LABEL[p.periodType]}</div></td>
                <td className="num">{money(p.capAmount, '')}</td>
                <td className="num">{money(p.carriedIn, '')}</td>
                <td className="num">{money(p.spent, '')}</td>
                <td className="num">{money(p.leftover, '')}</td>
                <td className="num strong">{money(p.carriedOut, '')}</td>
                <td className="small"><Badge value={p.closedBy} tone={p.closedBy === 'AUTO' ? 'green' : 'blue'} /><div className="muted">{CLOSED[p.closedBy]} · {dateTime(p.closedAt)}</div></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Modal>
  );
}
