import { FormEvent, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client';
import type { CreatedOverride, OverrideRow, OverrideStatus } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { Badge, dateTime, Empty, ErrorBox, Field, Modal, money, Notice, PageHeader, useLoad, useSubmit } from '../components/ui';

const STATUS_LABEL: Record<OverrideStatus, string> = { ACTIVE: 'Active', USED: 'Used', EXPIRED: 'Expired', REVOKED: 'Revoked' };
const STATUS_TONE: Record<OverrideStatus, string> = { ACTIVE: 'green', USED: 'blue', EXPIRED: 'gray', REVOKED: 'gray' };

/** F13 – Emergency admin override: a one-time code that lets one urgent payment past the company's policy rules. */
export default function OverridesPage() {
  const { me, hasRole } = useAuth();
  const isAdmin = hasRole('FINANCE_ADMIN');
  const [tab, setTab] = useState<'active' | 'all'>('active');
  const { data, error, reload } = useLoad(() => api.overrides());
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<CreatedOverride | null>(null);
  const [revoking, setRevoking] = useState<OverrideRow | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const rows = data ?? [];
  const shown = tab === 'active' ? rows.filter((r) => r.status === 'ACTIVE') : rows;

  return (
    <>
      <PageHeader
        feature="F13 · Emergency admin override"
        title="Emergency overrides"
        subtitle="A one-time 6-digit code for one card and one urgent payment. The Finance Admin confirms with their password, and every step is written to the audit log."
        actions={isAdmin && <button className="btn btn-primary" onClick={() => setCreating(true)}>New override</button>}
      />
      <ErrorBox errors={error} />
      {notice && <Notice kind="success">{notice}</Notice>}

      <section className="panel">
        <div className="grid-2">
          <div>
            <div className="strong">The code can let through</div>
            <p className="muted small">Per-transaction, daily and monthly limits · allowed days and hours · merchant category and merchant lock · subscription price (F16) · department budget (F11) · overdue receipts (F14)</p>
          </div>
          <div>
            <div className="strong">The code never skips</div>
            <p className="muted small">Card number, expiry and CVV · frozen, terminated or expired cards · the department wallet balance. It works once, up to its maximum amount, and expires after at most 24 hours. Five wrong codes revoke it.</p>
          </div>
        </div>
      </section>

      <div className="chips">
        <button className={`chip ${tab === 'active' ? 'on' : ''}`} onClick={() => setTab('active')}>Active ({rows.filter((r) => r.status === 'ACTIVE').length})</button>
        <button className={`chip ${tab === 'all' ? 'on' : ''}`} onClick={() => setTab('all')}>All ({rows.length})</button>
      </div>

      <section className="panel flush">
        {data && shown.length === 0 && <Empty>{tab === 'active' ? 'No active overrides.' : 'No overrides yet.'}</Empty>}
        {shown.length > 0 && (
          <table className="table">
            <thead><tr><th>Card</th><th>Allows</th><th>Reason</th><th>Valid until</th><th>Status</th><th /></tr></thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.id} className={r.status === 'EXPIRED' || r.status === 'REVOKED' ? 'row-dim' : ''}>
                  <td>{r.cardNickname}<div className="muted small mono">•••• {r.cardLast4} · {r.holderName}</div><div className="muted small">{r.departmentName}</div></td>
                  <td className="nowrap">one payment up to <span className="strong">{money(r.maxAmount)}</span><div className="muted small">{r.merchantName ? `only at ${r.merchantName}` : 'any merchant'}</div></td>
                  <td className="small" style={{ maxWidth: 280 }}>{r.reason}<div className="muted">by {r.createdBy} · {dateTime(r.createdAt)}</div></td>
                  <td className="small nowrap">{dateTime(r.expiresAt)}</td>
                  <td>
                    <Badge value={STATUS_LABEL[r.status]} tone={STATUS_TONE[r.status]} />
                    {r.status === 'USED' && r.usedAt && <div className="muted small">{r.usedMerchant} {money(r.usedAmount)} · {dateTime(r.usedAt)}</div>}
                    {r.status === 'REVOKED' && <div className="muted small">{r.revokedBy ? `by ${r.revokedBy}` : ''}{r.revokeNote ? ` “${r.revokeNote}”` : ''}</div>}
                    {r.status === 'ACTIVE' && r.failedAttempts > 0 && <div className="muted small">{r.failedAttempts} wrong code{r.failedAttempts > 1 ? 's' : ''} typed</div>}
                  </td>
                  <td className="row-actions">{r.canRevoke && <button className="btn btn-sm btn-danger-ghost" onClick={() => setRevoking(r)}>Revoke</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      {!isAdmin && <p className="muted small">Only the Finance Admin can create or revoke overrides. {me?.role === 'EMPLOYEE' ? 'You see the overrides on your own cards.' : ''}</p>}

      {creating && <CreateForm onClose={() => setCreating(false)} onCreated={(c) => { setCreating(false); setCreated(c); reload(); }} />}
      {created && <CodeReveal created={created} onClose={() => setCreated(null)} />}
      {revoking && <RevokeForm row={revoking} onClose={() => setRevoking(null)} onDone={() => { setRevoking(null); setNotice('Override revoked. The code no longer works.'); reload(); }} />}
    </>
  );
}

function CreateForm({ onClose, onCreated }: { onClose: () => void; onCreated: (c: CreatedOverride) => void }) {
  const cards = useLoad(() => api.cards({ status: 'ACTIVE' }));
  const [f, setF] = useState({ cardId: '', reason: '', maxAmount: '', merchantName: '', validForHours: '4', confirmPassword: '' });
  const { busy, errors, run } = useSubmit();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    run(async () => {
      const c = await api.createOverride({
        cardId: f.cardId, reason: f.reason, maxAmount: Number(f.maxAmount), merchantName: f.merchantName.trim() || undefined,
        validForHours: Number(f.validForHours), confirmPassword: f.confirmPassword,
      });
      onCreated(c);
    });
  };
  return (
    <Modal title="New emergency override" onClose={onClose}>
      <form onSubmit={submit}>
        <ErrorBox errors={errors ?? cards.error} />
        <Field label="Card">
          <select value={f.cardId} onChange={(e) => setF({ ...f, cardId: e.target.value })} required>
            <option value="">— choose an active card —</option>
            {cards.data?.map((c) => <option key={c.id} value={c.id}>{c.nickname} · •••• {c.last4} ({c.holderName})</option>)}
          </select>
        </Field>
        <Field label="Reason" hint="Kept in the audit log. Say what the emergency is.">
          <textarea rows={2} value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} required minLength={10} maxLength={300} placeholder="e.g. Server down; emergency replacement part from a new supplier" />
        </Field>
        <div className="grid-3">
          <Field label="Max amount (BDT)"><input type="number" min="0.01" step="0.01" value={f.maxAmount} onChange={(e) => setF({ ...f, maxAmount: e.target.value })} required /></Field>
          <Field label="Only at merchant" hint="Optional"><input value={f.merchantName} onChange={(e) => setF({ ...f, merchantName: e.target.value })} maxLength={80} placeholder="any" /></Field>
          <Field label="Valid for">
            <select value={f.validForHours} onChange={(e) => setF({ ...f, validForHours: e.target.value })}>
              {[1, 2, 4, 8, 12, 24].map((h) => <option key={h} value={h}>{h} hour{h > 1 ? 's' : ''}</option>)}
            </select>
          </Field>
        </div>
        <Field label="Your password" hint="Confirms that it is really you creating the override">
          <input type="password" value={f.confirmPassword} onChange={(e) => setF({ ...f, confirmPassword: e.target.value })} required autoComplete="current-password" />
        </Field>
        <div className="modal-actions"><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={busy}>Create code</button></div>
      </form>
    </Modal>
  );
}

function CodeReveal({ created, onClose }: { created: CreatedOverride; onClose: () => void }) {
  const o = created.override;
  return (
    <Modal title="Override code" onClose={onClose}>
      <Notice kind="warning">This code is shown only once. Give it to the card holder directly (for example by phone).</Notice>
      <div className="code-reveal" aria-label="Override code">{created.code}</div>
      <dl className="dl">
        <dt>Card</dt><dd>{o.cardNickname} · •••• {o.cardLast4}</dd>
        <dt>Allows</dt><dd>one payment up to {money(o.maxAmount)}{o.merchantName ? ` at ${o.merchantName}` : ''}</dd>
        <dt>Valid until</dt><dd>{dateTime(o.expiresAt)}</dd>
      </dl>
      <p className="muted small">At checkout the holder types it into “Emergency override code” in the <Link to="/simulator">payment simulator</Link>.</p>
      <div className="modal-actions"><button className="btn btn-primary" onClick={onClose}>I have noted the code</button></div>
    </Modal>
  );
}

function RevokeForm({ row, onClose, onDone }: { row: OverrideRow; onClose: () => void; onDone: () => void }) {
  const [note, setNote] = useState('');
  const { busy, errors, run } = useSubmit();
  const submit = (e: FormEvent) => { e.preventDefault(); run(async () => { await api.revokeOverride(row.id, note || undefined); onDone(); }); };
  return (
    <Modal title="Revoke override" onClose={onClose}>
      <form onSubmit={submit}>
        <ErrorBox errors={errors} />
        <p>The code for <span className="strong">{row.cardNickname}</span> (•••• {row.cardLast4}, {row.holderName}) will stop working immediately.</p>
        <Field label="Note (optional)"><input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} /></Field>
        <div className="modal-actions"><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn btn-danger" disabled={busy}>Revoke</button></div>
      </form>
    </Modal>
  );
}
