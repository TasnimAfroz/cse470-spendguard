import { FormEvent, Fragment, useState } from 'react';
import { api, saveText } from '../api/client';
import type { PeriodRow, PeriodVerify } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { Badge, dateTime, ErrorBox, Field, Modal, money, Notice, PageHeader, useLoad, useSubmit } from '../components/ui';

const lastDay = (p: string) => { const [y, m] = p.split('-').map(Number); return new Date(y, m, 0).getDate(); };

/** F19 – Accounting export & period close: a double-entry journal per month, closed with a checksum. */
export default function AccountingPage() {
  const { hasRole } = useAuth();
  const isAdmin = hasRole('FINANCE_ADMIN');
  const { data, error, reload } = useLoad(() => api.periods());
  const [closing, setClosing] = useState<PeriodRow | null>(null);
  const [reopening, setReopening] = useState<PeriodRow | null>(null);
  const [verified, setVerified] = useState<PeriodVerify | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const { errors, run } = useSubmit();
  const today = new Date().toISOString().slice(0, 10);
  const [range, setRange] = useState({ from: `${today.slice(0, 7)}-01`, to: today });

  const download = (p: PeriodRow) => run(() => api.exportJournal(`${p.period}-01`, `${p.period}-${lastDay(p.period)}`));
  const verify = (p: PeriodRow) => run(async () => setVerified(await api.verifyPeriod(p.period)));

  return (
    <>
      <PageHeader feature="F19 · Accounting export & period close" title="Accounting"
        subtitle="Every wallet movement becomes a double-entry journal line. Close a finished month to lock it: its receipts cannot change any more, and its journal gets a SHA-256 checksum." />
      <ErrorBox errors={error ?? errors} />
      {notice && <Notice kind="success">{notice}</Notice>}

      <section className="panel flush">
        <table className="table">
          <thead><tr><th>Month</th><th>Status</th><th className="num">Card spend</th><th className="num">Money in / moved</th><th className="num">Journal</th><th /></tr></thead>
          <tbody>
            {data?.map((p) => (
              <tr key={p.period} className={p.status === 'CLOSED' ? 'period-closed' : ''}>
                <td className="strong">{p.label}{p.current && <div className="muted small">current month</div>}</td>
                <td>
                  <Badge value={p.status} />
                  {p.status === 'CLOSED' && <div className="muted small">by {p.closedBy}, {p.closedAt && dateTime(p.closedAt)}</div>}
                  {p.status === 'REOPENED' && <div className="muted small">by {p.reopenedBy}: “{p.reopenReason}”</div>}
                </td>
                <td className="num">{money(p.summary.cardSpend)}<div className="muted small">{p.summary.cardCharges} charge{p.summary.cardCharges === 1 ? '' : 's'}</div></td>
                <td className="num small">in {money(p.summary.deposits, '')}<div className="muted">allocated {money(p.summary.allocations, '')}</div></td>
                <td className="num small">{p.summary.entries} entries<div className={p.summary.balanced ? 'muted' : 'up'}>{p.summary.balanced ? 'debits = credits' : 'NOT balanced'}</div></td>
                <td className="row-actions">
                  {p.status !== 'CLOSED' && !p.current && <button className="btn btn-sm btn-primary" onClick={() => setClosing(p)}>Review & close</button>}
                  {p.status === 'CLOSED' && <button className="btn btn-sm" onClick={() => verify(p)}>Check checksum</button>}
                  <button className="btn btn-sm" onClick={() => download(p)}>CSV</button>
                  {p.status === 'CLOSED' && isAdmin && <button className="btn btn-sm btn-danger-ghost" onClick={() => setReopening(p)}>Re-open</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="panel">
        <h2>Export any date range</h2>
        <p className="muted small">The same journal for any days, for your accounting software. Open months are exported as they are right now.</p>
        <div className="grid-3" style={{ alignItems: 'end' }}>
          <Field label="From"><input type="date" value={range.from} max={range.to} onChange={(e) => setRange({ ...range, from: e.target.value })} /></Field>
          <Field label="To"><input type="date" value={range.to} min={range.from} onChange={(e) => setRange({ ...range, to: e.target.value })} /></Field>
          <div className="field"><button className="btn btn-primary" onClick={() => run(() => api.exportJournal(range.from, range.to))}>Download CSV</button></div>
        </div>
        <p className="muted small">Columns: entry_no, date, account, debit, credit, kind, department, card, holder, merchant, category, original amount and currency (F10), receipt status (F14), reference.</p>
      </section>

      {closing && <CloseForm row={closing} onClose={() => setClosing(null)} onDone={(msg) => { setClosing(null); setNotice(msg); reload(); }} />}
      {reopening && <ReopenForm row={reopening} onClose={() => setReopening(null)} onDone={(msg) => { setReopening(null); setNotice(msg); reload(); }} />}
      {verified && (
        <Modal title={`Checksum of ${verified.period}`} onClose={() => setVerified(null)}>
          {verified.match
            ? <Notice kind="success">The journal is exactly the same as when the month was closed.</Notice>
            : <Notice kind="warning">The journal is different from the one that was closed. Something in this month changed after closing.</Notice>}
          <dl className="dl">
            <dt>At closing</dt><dd className="hash">{verified.stored}</dd>
            <dt>Now</dt><dd className="hash">{verified.current}</dd>
          </dl>
          <div className="modal-actions"><button className="btn" onClick={() => saveText(verified.csv, verified.filename)}>Download this CSV</button><button className="btn btn-primary" onClick={() => setVerified(null)}>Done</button></div>
        </Modal>
      )}
    </>
  );
}

function CloseForm({ row, onClose, onDone }: { row: PeriodRow; onClose: () => void; onDone: (msg: string) => void }) {
  const { data: p, error, loading } = useLoad(() => api.periodPreview(row.period), [row.period]);
  const [ack, setAck] = useState(false);
  const [note, setNote] = useState('');
  const { busy, errors, run } = useSubmit();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    run(async () => { await api.closePeriod(row.period, ack, note || undefined); onDone(`${row.label} is closed.`); });
  };
  return (
    <Modal title={`Close ${row.label}`} onClose={onClose} wide>
      <ErrorBox errors={error ?? errors} />
      {loading && <p className="muted">Checking the month…</p>}
      {p && (
        <form onSubmit={submit}>
          <div className="grid-2 gap-lg">
            <div>
              <h3>Journal</h3>
              <dl className="dl">
                <dt>Entries</dt><dd>{p.summary.entries}</dd>
                <dt>Deposits</dt><dd>{money(p.summary.deposits)}</dd>
                <dt>Allocated</dt><dd>{money(p.summary.allocations)}</dd>
                <dt>Reclaimed</dt><dd>{money(p.summary.reclaims)}</dd>
                <dt>Card spend</dt><dd>{money(p.summary.cardSpend)} ({p.summary.cardCharges} charges)</dd>
                <dt>Debits / credits</dt><dd>{money(p.summary.debits, '')} / {money(p.summary.credits, '')} {p.summary.balanced ? <Badge value="balanced" tone="green" /> : <Badge value="not balanced" tone="red" />}</dd>
              </dl>
            </div>
            <div>
              <h3>Expenses by category</h3>
              {Object.keys(p.summary.byCategory).length === 0 ? <p className="muted small">No card spending.</p> : (
                <dl className="dl">{Object.entries(p.summary.byCategory).map(([k, v]) => <Fragment key={k}><dt>{k}</dt><dd>{money(v)}</dd></Fragment>)}</dl>
              )}
            </div>
          </div>
          {p.issues.blocking.length > 0 && <div className="alert alert-error"><span className="strong">This month cannot be closed yet:</span><ul>{p.issues.blocking.map((b) => <li key={b}>{b}</li>)}</ul></div>}
          {p.issues.blocking.length === 0 && p.issues.warnings.length > 0 && (
            <div className="alert alert-warning">
              <span className="strong">Please confirm:</span>
              <ul>{p.issues.warnings.map((w) => <li key={w}>{w}</li>)}</ul>
              <label className="check-inline"><input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} /> I understand; close anyway (this is saved with the month)</label>
            </div>
          )}
          {p.canClose && p.issues.warnings.length === 0 && <Notice kind="success">Everything is in order.</Notice>}
          <Field label="Note (optional)"><input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} /></Field>
          <p className="muted small">After closing, receipts of this month cannot be uploaded, approved or rejected, and the journal's checksum is stored.</p>
          <div className="modal-actions">
            <button type="button" className="btn" onClick={onClose}>Cancel</button>
            <button className="btn btn-primary" disabled={busy || !p.canClose || (p.issues.warnings.length > 0 && !ack)}>Close {row.label}</button>
          </div>
        </form>
      )}
    </Modal>
  );
}

function ReopenForm({ row, onClose, onDone }: { row: PeriodRow; onClose: () => void; onDone: (msg: string) => void }) {
  const [reason, setReason] = useState('');
  const { busy, errors, run } = useSubmit();
  const submit = (e: FormEvent) => { e.preventDefault(); run(async () => { await api.reopenPeriod(row.period, reason); onDone(`${row.label} is open again.`); }); };
  return (
    <Modal title={`Re-open ${row.label}`} onClose={onClose}>
      <form onSubmit={submit}>
        <ErrorBox errors={errors} />
        <Notice kind="warning">Receipts of this month can change again until it is closed once more. The re-opening is recorded in the audit trail (F20).</Notice>
        <Field label="Reason (required)"><input value={reason} onChange={(e) => setReason(e.target.value)} required minLength={5} maxLength={300} placeholder="e.g. Auditor asked to correct a receipt" /></Field>
        <div className="modal-actions"><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn btn-danger" disabled={busy}>Re-open</button></div>
      </form>
    </Modal>
  );
}
