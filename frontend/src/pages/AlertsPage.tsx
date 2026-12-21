import { FormEvent, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client';
import { RULE_LABEL, type AlertOutcome, type AlertRow } from '../api/types';
import { Badge, dateTime, Empty, ErrorBox, Field, Modal, money, Notice, PageHeader, useLoad, useSubmit } from '../components/ui';

type Tab = 'open' | 'all';

/** F17 – Anomaly detection & alerts: every charge attempt is checked by five rules; suspicious ones raise an alert. */
export default function AlertsPage() {
  const { data, error, reload } = useLoad(() => api.alerts());
  const [tab, setTab] = useState<Tab>('open');
  const [resolving, setResolving] = useState<AlertRow | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const { errors, run } = useSubmit();

  const rows = data ?? [];
  const open = rows.filter((a) => a.status !== 'RESOLVED');
  const shown = tab === 'open' ? open : rows;
  const count = (s: string) => open.filter((a) => a.severity === s).length;
  const acknowledge = (a: AlertRow) => run(async () => { await api.acknowledgeAlert(a.id); setNotice('Marked as being looked at.'); await reload(); });

  return (
    <>
      <PageHeader
        feature="F17 · Anomaly detection & alerts"
        title="Alerts"
        subtitle="Every payment attempt is checked by five rules right after the decision. Five declines in ten minutes freeze the card automatically."
      />
      <ErrorBox errors={error ?? errors} />
      {notice && <Notice kind="success">{notice}</Notice>}

      <div className="stats">
        <div className="stat"><div className="stat-label">Open: high</div><div className="stat-value">{count('HIGH')}</div></div>
        <div className="stat"><div className="stat-label">Open: medium</div><div className="stat-value">{count('MEDIUM')}</div></div>
        <div className="stat"><div className="stat-label">Open: low</div><div className="stat-value">{count('LOW')}</div></div>
        <div className="stat"><div className="stat-label">Resolved</div><div className="stat-value">{rows.length - open.length}</div></div>
      </div>

      <details className="panel">
        <summary className="strong">The five rules (Strategy pattern)</summary>
        <ul className="small mt">
          <li><span className="strong">Repeated declines</span> (high): 3 declines on one card within 10 minutes, for example a guessed CVV. At 5 the card is frozen.</li>
          <li><span className="strong">Unusual amount</span> (medium, high at 5×): a charge at least 3× the card's average of its last 10 charges.</li>
          <li><span className="strong">Rapid spending</span> (medium): 4 or more approved charges on one card within 10 minutes.</li>
          <li><span className="strong">Night-time charge</span> (low): approved between 00:00 and 05:00 company time.</li>
          <li><span className="strong">Override used</span> (low): an emergency override (F13) let a charge through, so it is reviewed afterwards.</li>
        </ul>
      </details>

      <div className="chips">
        <button className={`chip ${tab === 'open' ? 'on' : ''}`} onClick={() => setTab('open')}>Open ({open.length})</button>
        <button className={`chip ${tab === 'all' ? 'on' : ''}`} onClick={() => setTab('all')}>All ({rows.length})</button>
      </div>

      <section className="panel flush">
        {data && shown.length === 0 && <Empty>{tab === 'open' ? 'No open alerts.' : 'No alerts yet.'}</Empty>}
        {shown.length > 0 && (
          <table className="table">
            <thead><tr><th>Alert</th><th>Card</th><th>Charge</th><th>Seen</th><th>Status</th><th /></tr></thead>
            <tbody>
              {shown.map((a) => (
                <tr key={a.id} className={`sev-${a.severity} ${a.status === 'RESOLVED' ? 'row-dim' : ''}`}>
                  <td style={{ maxWidth: 380 }}>
                    <Badge value={a.severity} /> <span className="strong">{RULE_LABEL[a.rule]}</span>
                    <div className="small">{a.message}</div>
                    {a.autoFrozeCard && <div className="small"><Badge value="Card frozen automatically" tone="blue" /></div>}
                  </td>
                  <td><Link to={`/cards/${a.cardId}`}>{a.cardNickname}</Link><div className="muted small mono">•••• {a.cardLast4} · {a.holderName}</div><div className="muted small">{a.departmentName} · card {a.cardStatus.toLowerCase()}</div></td>
                  <td className="nowrap">{money(a.amount, a.currency)}<div className="muted small">{a.merchantName} · {a.chargeStatus.toLowerCase()}</div></td>
                  <td className="small nowrap">{dateTime(a.lastSeenAt)}{a.occurrences > 1 && <div className="muted">{a.occurrences} times</div>}</td>
                  <td>
                    <Badge value={a.status} />
                    {a.outcome && <div className="small"><Badge value={a.outcome} /></div>}
                    {a.handledBy && <div className="muted small">by {a.handledBy}{a.note ? `: “${a.note}”` : ''}</div>}
                  </td>
                  <td className="row-actions">
                    {a.actions.acknowledge && <button className="btn btn-sm" onClick={() => acknowledge(a)}>Looking at it</button>}
                    {a.actions.resolve && <button className="btn btn-sm btn-primary" onClick={() => setResolving(a)}>Resolve</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      <p className="muted small">The department manager or finance handles alerts. Nobody can resolve an alert about their own card.</p>

      {resolving && <ResolveForm row={resolving} onClose={() => setResolving(null)} onDone={(msg) => { setResolving(null); setNotice(msg); reload(); }} />}
    </>
  );
}

function ResolveForm({ row, onClose, onDone }: { row: AlertRow; onClose: () => void; onDone: (msg: string) => void }) {
  const [outcome, setOutcome] = useState<AlertOutcome>('LEGITIMATE');
  const [note, setNote] = useState('');
  const { busy, errors, run } = useSubmit();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    run(async () => {
      const r = await api.resolveAlert(row.id, outcome, note);
      onDone(outcome === 'FRAUD' ? (r.cardFrozen ? 'Marked as misuse. The card is now frozen.' : 'Marked as misuse. The card was already not active.') : 'Resolved as legitimate.');
    });
  };
  return (
    <Modal title="Resolve alert" onClose={onClose}>
      <form onSubmit={submit}>
        <ErrorBox errors={errors} />
        <p><Badge value={row.severity} /> <span className="strong">{RULE_LABEL[row.rule]}</span>: {row.message}</p>
        <Field label="What did you find?">
          <select value={outcome} onChange={(e) => setOutcome(e.target.value as AlertOutcome)}>
            <option value="LEGITIMATE">The spending was fine (false alarm)</option>
            <option value="FRAUD">Misuse or fraud: freeze the card</option>
          </select>
        </Field>
        {outcome === 'FRAUD' && <Notice kind="warning">The card {row.cardNickname} (•••• {row.cardLast4}) will be frozen. Unfreeze or terminate it on the card page.</Notice>}
        {outcome === 'LEGITIMATE' && row.autoFrozeCard && row.cardStatus === 'FROZEN' && <Notice kind="info">The card is still frozen from the automatic freeze. Unfreeze it on the <Link to={`/cards/${row.cardId}`}>card page</Link> if it should work again.</Notice>}
        <Field label="Note (required)"><input value={note} onChange={(e) => setNote(e.target.value)} required minLength={3} maxLength={300} placeholder="e.g. Called Lamia: she mistyped the CVV" /></Field>
        <div className="modal-actions"><button type="button" className="btn" onClick={onClose}>Cancel</button><button className={`btn ${outcome === 'FRAUD' ? 'btn-danger' : 'btn-primary'}`} disabled={busy}>Resolve</button></div>
      </form>
    </Modal>
  );
}
