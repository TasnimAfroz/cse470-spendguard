import { FormEvent, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../api/client';
import { LIMIT_FIELD, LIMIT_TYPE_LABEL, type CardRow, type LimitRequestRow, type LimitRequestStatus, type LimitType } from '../api/types';
import { Badge, dateTime, Empty, ErrorBox, Field, Modal, money, Notice, PageHeader, useLoad, useSubmit } from '../components/ui';

const STATUS_LABEL: Record<LimitRequestStatus, string> = {
  PENDING_MANAGER: 'Waiting for manager', PENDING_FINANCE: 'Waiting for finance', APPROVED: 'Active',
  REJECTED: 'Rejected', CANCELLED: 'Cancelled', REVERTED: 'Ended',
};
const STATUS_TONE: Record<LimitRequestStatus, string> = {
  PENDING_MANAGER: 'amber', PENDING_FINANCE: 'amber', APPROVED: 'green', REJECTED: 'red', CANCELLED: 'gray', REVERTED: 'gray',
};
type Tab = 'mine' | 'open' | 'all';
const isoDay = (offsetDays: number) => new Date(Date.now() + offsetDays * 86_400_000).toISOString().slice(0, 10);

/** F12 – Limit increase requests: ask for a temporary higher limit, approve, escalate, and revert automatically. */
export default function LimitRequestsPage() {
  const [params, setParams] = useSearchParams();
  const { data, error, reload } = useLoad(() => api.limitRequests());
  const [tab, setTab] = useState<Tab>('mine');
  const [creating, setCreating] = useState<string | null>(params.get('new'));
  const [deciding, setDeciding] = useState<{ row: LimitRequestRow; kind: 'approve' | 'reject' | 'end' } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const { errors, run } = useSubmit();

  useEffect(() => { if (params.get('new')) setParams({}, { replace: true }); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const rows = data?.requests ?? [];
  const actionable = rows.filter((r) => r.actions.approve || r.actions.reject);
  const shown = tab === 'mine' ? actionable : tab === 'open' ? rows.filter((r) => ['PENDING_MANAGER', 'PENDING_FINANCE', 'APPROVED'].includes(r.status)) : rows;
  useEffect(() => { if (data && actionable.length === 0 && tab === 'mine') setTab('open'); }, [data]); // eslint-disable-line react-hooks/exhaustive-deps

  const cancel = (r: LimitRequestRow) => run(async () => { await api.cancelLimitRequest(r.id); setNotice('Request cancelled.'); await reload(); });

  return (
    <>
      <PageHeader
        feature="F12 · Limit increase requests"
        title="Limit requests"
        subtitle={data ? `Ask for a temporary higher card limit. The department manager approves; above ${money(data.escalationThreshold)} finance must approve too. The old limit comes back on the end date.` : undefined}
        actions={<button className="btn btn-primary" onClick={() => setCreating('')}>New request</button>}
      />
      <ErrorBox errors={error ?? errors} />
      {notice && <Notice kind="success">{notice}</Notice>}

      <div className="chips">
        <button className={`chip ${tab === 'mine' ? 'on' : ''}`} onClick={() => setTab('mine')}>Waiting for me ({actionable.length})</button>
        <button className={`chip ${tab === 'open' ? 'on' : ''}`} onClick={() => setTab('open')}>Open</button>
        <button className={`chip ${tab === 'all' ? 'on' : ''}`} onClick={() => setTab('all')}>All ({rows.length})</button>
      </div>

      <section className="panel flush">
        {data && shown.length === 0 && <Empty>{tab === 'mine' ? 'Nothing is waiting for your decision.' : 'No requests here.'}</Empty>}
        {shown.length > 0 && (
          <table className="table">
            <thead><tr><th>Card</th><th>Limit</th><th>Why</th><th>Until</th><th>Status</th><th /></tr></thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.id} className={['REJECTED', 'CANCELLED', 'REVERTED'].includes(r.status) ? 'row-dim' : ''}>
                  <td>{r.cardNickname}<div className="muted small mono">•••• {r.cardLast4} · {r.holderName}</div><div className="muted small">{r.departmentName}</div></td>
                  <td className="nowrap">{LIMIT_TYPE_LABEL[r.limitType]}<div className="small">{money(r.originalLimit, '')} → <span className="strong">{money(r.requestedLimit, '')}</span></div>{r.escalated && <div className="muted small">above threshold · needs finance</div>}</td>
                  <td className="small" style={{ maxWidth: 260 }}>{r.justification}<div className="muted">by {r.requesterName} · {dateTime(r.createdAt)}</div></td>
                  <td className="small nowrap">{dateTime(r.endsAt)}</td>
                  <td>
                    <Badge value={STATUS_LABEL[r.status]} tone={STATUS_TONE[r.status]} />
                    <Steps r={r} />
                    {r.decisionNote && <div className="muted small">“{r.decisionNote}”</div>}
                  </td>
                  <td className="row-actions">
                    {r.actions.approve && <button className="btn btn-sm btn-primary" onClick={() => setDeciding({ row: r, kind: 'approve' })}>Approve</button>}
                    {r.actions.reject && <button className="btn btn-sm btn-danger-ghost" onClick={() => setDeciding({ row: r, kind: 'reject' })}>Reject</button>}
                    {r.actions.cancel && <button className="btn btn-sm" onClick={() => cancel(r)}>Cancel</button>}
                    {r.actions.end && <button className="btn btn-sm" onClick={() => setDeciding({ row: r, kind: 'end' })}>End now</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {creating !== null && data && (
        <CreateForm cardId={creating} threshold={data.escalationThreshold} onClose={() => setCreating(null)}
          onSaved={(r) => { setCreating(null); setNotice(r.status === 'APPROVED' ? 'Request approved; the higher limit is active now.' : `Request sent: ${STATUS_LABEL[r.status].toLowerCase()}.`); reload(); }} />
      )}
      {deciding && <DecisionForm {...deciding} onClose={() => setDeciding(null)} onDone={(msg) => { setDeciding(null); setNotice(msg); reload(); }} />}
    </>
  );
}

/** Small progress line: manager step, finance step (only when escalated), active, ended. */
function Steps({ r }: { r: LimitRequestRow }) {
  const parts: string[] = [];
  if (r.managerDecisionBy) parts.push(`manager: ${r.managerDecisionBy}`);
  if (r.financeDecisionBy && r.financeDecisionBy !== r.managerDecisionBy) parts.push(`finance: ${r.financeDecisionBy}`);
  if (r.revertedAt) parts.push(`ended ${dateTime(r.revertedAt)}`);
  return parts.length ? <div className="muted small">{parts.join(' · ')}</div> : null;
}

function CreateForm({ cardId, threshold, onClose, onSaved }: { cardId: string; threshold: number; onClose: () => void; onSaved: (r: LimitRequestRow) => void }) {
  const cards = useLoad(() => api.cards());
  const live = (cards.data ?? []).filter((c) => c.status === 'ACTIVE' || c.status === 'FROZEN');
  const [f, setF] = useState({ cardId, limitType: '' as LimitType | '', requestedLimit: '', endsAt: isoDay(7), justification: '' });
  const { busy, errors, run } = useSubmit();
  const card: CardRow | undefined = live.find((c) => c.id === f.cardId);
  const types = (Object.keys(LIMIT_FIELD) as LimitType[]).filter((t) => card && card.rules[LIMIT_FIELD[t]]);
  const limitType = (f.limitType && types.includes(f.limitType) ? f.limitType : types[0]) as LimitType | undefined;
  const current = card && limitType ? card.rules[LIMIT_FIELD[limitType]] : null;
  const escalates = Number(f.requestedLimit) > threshold;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    run(async () => {
      // End of the chosen day in the user's local time.
      const end = new Date(`${f.endsAt}T23:59:00`);
      const r = await api.createLimitRequest({ cardId: f.cardId, limitType: limitType!, requestedLimit: Number(f.requestedLimit), justification: f.justification, endsAt: end.toISOString() });
      onSaved(r);
    });
  };
  return (
    <Modal title="Request a temporary limit increase" onClose={onClose}>
      <form onSubmit={submit}>
        <ErrorBox errors={errors ?? cards.error} />
        <Field label="Card">
          <select value={f.cardId} onChange={(e) => setF({ ...f, cardId: e.target.value, limitType: '' })} required>
            <option value="">— choose a card —</option>
            {live.map((c) => <option key={c.id} value={c.id}>{c.nickname} · •••• {c.last4} ({c.holderName})</option>)}
          </select>
        </Field>
        {card && types.length === 0 && <Notice kind="warning">This card has no per-transaction, daily or monthly limit, so there is nothing to increase.</Notice>}
        {card && types.length > 0 && (
          <>
            <div className="grid-2">
              <Field label="Limit">
                <select value={limitType} onChange={(e) => setF({ ...f, limitType: e.target.value as LimitType })}>
                  {types.map((t) => <option key={t} value={t}>{LIMIT_TYPE_LABEL[t]}</option>)}
                </select>
              </Field>
              <Field label="New limit (BDT)" hint={`Now ${money(current)}`}>
                <input type="number" min={(current ?? 0) + 1} step="0.01" value={f.requestedLimit} onChange={(e) => setF({ ...f, requestedLimit: e.target.value })} required />
              </Field>
            </div>
            <Field label="Until (last day)" hint="At most 90 days. The old limit returns automatically after this day.">
              <input type="date" min={isoDay(1)} max={isoDay(90)} value={f.endsAt} onChange={(e) => setF({ ...f, endsAt: e.target.value })} required />
            </Field>
            <Field label="Why do you need it?"><textarea rows={3} value={f.justification} onChange={(e) => setF({ ...f, justification: e.target.value })} required minLength={10} maxLength={500} placeholder="e.g. Annual cloud contract renewal is due this month" /></Field>
            {f.requestedLimit && (escalates
              ? <Notice kind="warning">Above {money(threshold)}: after the department manager, finance must approve too.</Notice>
              : <p className="muted small">The department manager can approve this alone.</p>)}
          </>
        )}
        <div className="modal-actions"><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={busy || !card || !types.length}>Send request</button></div>
      </form>
    </Modal>
  );
}

function DecisionForm({ row, kind, onClose, onDone }: { row: LimitRequestRow; kind: 'approve' | 'reject' | 'end'; onClose: () => void; onDone: (msg: string) => void }) {
  const [note, setNote] = useState('');
  const { busy, errors, run } = useSubmit();
  const goesToFinance = kind === 'approve' && row.status === 'PENDING_MANAGER' && row.escalated;
  const title = { approve: 'Approve request', reject: 'Reject request', end: 'End the increase now' }[kind];
  const submit = (e: FormEvent) => {
    e.preventDefault();
    run(async () => {
      if (kind === 'approve') await api.approveLimitRequest(row.id, note || undefined);
      if (kind === 'reject') await api.rejectLimitRequest(row.id, note);
      if (kind === 'end') await api.endLimitRequest(row.id, note || undefined);
      onDone(kind === 'reject' ? 'Request rejected.' : kind === 'end' ? 'The increase ended and the old limit is back.' : 'Request approved.');
    });
  };
  return (
    <Modal title={title} onClose={onClose}>
      <form onSubmit={submit}>
        <ErrorBox errors={errors} />
        <p><span className="strong">{row.cardNickname}</span> (•••• {row.cardLast4}, {row.holderName}): {LIMIT_TYPE_LABEL[row.limitType].toLowerCase()} limit {money(row.originalLimit, '')} → {money(row.requestedLimit, '')} until {dateTime(row.endsAt)}.</p>
        {goesToFinance && <Notice kind="info">This is above the company threshold, so after your approval it goes to finance.</Notice>}
        {kind === 'approve' && !goesToFinance && <Notice kind="info">The higher limit becomes active on the card immediately.</Notice>}
        {kind === 'end' && <Notice kind="info">The card's limit goes back to {money(row.originalLimit, '')} now.</Notice>}
        <Field label={kind === 'reject' ? 'Reason (required)' : 'Note (optional)'}>
          <input value={note} onChange={(e) => setNote(e.target.value)} required={kind === 'reject'} minLength={kind === 'reject' ? 3 : 0} maxLength={300} />
        </Field>
        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className={`btn ${kind === 'reject' ? 'btn-danger' : 'btn-primary'}`} disabled={busy}>{title}</button>
        </div>
      </form>
    </Modal>
  );
}
