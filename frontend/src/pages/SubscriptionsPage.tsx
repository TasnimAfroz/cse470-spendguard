import { FormEvent, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client';
import type { DriftEventRow } from '../api/types';
import { Badge, dateTime, Empty, ErrorBox, Field, Modal, money, Notice, PageHeader, useLoad, useSubmit } from '../components/ui';

const FLAG_LABEL = { PRICE_CHANGED: 'Price changed', UNUSED: 'Unused' } as const;

/** F16 – Subscription drift detection: price changes and subscriptions nobody uses any more. */
export default function SubscriptionsPage() {
  const subs = useLoad(() => api.subscriptions());
  const events = useLoad(() => api.driftEvents());
  const [tab, setTab] = useState<'open' | 'all'>('open');
  const [deciding, setDeciding] = useState<{ row: DriftEventRow; kind: 'accept' | 'dismiss' } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const live = (subs.data ?? []).filter((s) => s.status === 'ACTIVE' || s.status === 'FROZEN');
  const monthly = live.reduce((t, s) => t + (s.agreedPrice ?? 0), 0);
  const evRows = events.data ?? [];
  const open = evRows.filter((e) => e.status === 'OPEN');
  const shown = tab === 'open' ? open : evRows;

  return (
    <>
      <PageHeader
        feature="F16 · Subscription drift detection"
        title="Subscriptions"
        subtitle="Every subscription card has an agreed monthly price. A higher charge is declined until a manager accepts the new price; a lower one is approved but flagged. Subscriptions with no charge for 35 days are flagged as possibly unused."
      />
      <ErrorBox errors={subs.error ?? events.error} />
      {notice && <Notice kind="success">{notice}</Notice>}

      <div className="stats">
        <div className="stat"><div className="stat-label">Active subscriptions</div><div className="stat-value">{live.length}</div></div>
        <div className="stat"><div className="stat-label">Agreed cost per month</div><div className="stat-value">{money(monthly)}</div></div>
        <div className="stat"><div className="stat-label">Price changes to decide</div><div className="stat-value">{open.length}</div></div>
        <div className="stat"><div className="stat-label">Possibly unused</div><div className="stat-value">{live.filter((s) => s.flags.includes('UNUSED')).length}</div></div>
      </div>

      <section className="panel flush">
        <div className="panel-head pad"><h2>Price changes</h2>
          <div className="chips" style={{ margin: 0 }}>
            <button className={`chip ${tab === 'open' ? 'on' : ''}`} onClick={() => setTab('open')}>Open ({open.length})</button>
            <button className={`chip ${tab === 'all' ? 'on' : ''}`} onClick={() => setTab('all')}>All ({evRows.length})</button>
          </div>
        </div>
        {events.data && shown.length === 0 && <Empty>{tab === 'open' ? 'No price changes waiting.' : 'No price changes detected yet.'}</Empty>}
        {shown.length > 0 && (
          <table className="table">
            <thead><tr><th>Subscription</th><th>Change</th><th>Charge</th><th>Detected</th><th>Status</th><th /></tr></thead>
            <tbody>
              {shown.map((e) => (
                <tr key={e.id} className={e.status !== 'OPEN' ? 'row-dim' : ''}>
                  <td>{e.merchant}<div className="muted small">{e.cardNickname} · <span className="mono">•••• {e.cardLast4}</span> · {e.holderName}</div></td>
                  <td className="nowrap">{money(e.expectedAmount, '')} → <span className="strong">{money(e.chargedAmount, '')}</span><div className={`small ${e.changePercent > 0 ? 'up' : 'pos'}`}>{e.changePercent > 0 ? '+' : ''}{e.changePercent}%</div></td>
                  <td><Badge value={e.kind === 'PRICE_INCREASE' ? 'Increase' : 'Decrease'} tone={e.kind === 'PRICE_INCREASE' ? 'red' : 'blue'} /><div className="muted small">{e.chargeStatus === 'DECLINED' ? 'declined' : 'approved'}{e.attempts > 1 ? ` · ${e.attempts} attempts` : ''}</div></td>
                  <td className="small nowrap">{dateTime(e.detectedAt)}</td>
                  <td>
                    <Badge value={e.status === 'OPEN' ? 'Open' : e.status === 'ACCEPTED' ? 'New price accepted' : 'Dismissed'} tone={e.status === 'OPEN' ? 'amber' : e.status === 'ACCEPTED' ? 'green' : 'gray'} />
                    {e.resolvedBy && <div className="muted small">by {e.resolvedBy}{e.note ? `: “${e.note}”` : ''}</div>}
                  </td>
                  <td className="row-actions">
                    {e.actions.accept && <button className="btn btn-sm btn-primary" onClick={() => setDeciding({ row: e, kind: 'accept' })}>Accept new price</button>}
                    {e.actions.dismiss && <button className="btn btn-sm" onClick={() => setDeciding({ row: e, kind: 'dismiss' })}>Keep old price</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="panel flush">
        <div className="panel-head pad"><h2>Subscription cards</h2><Link to="/cards" className="small">Issue a subscription card (F5) →</Link></div>
        {subs.data && subs.data.length === 0 && <Empty>No subscription cards.</Empty>}
        {subs.data && subs.data.length > 0 && (
          <table className="table">
            <thead><tr><th>Service</th><th className="num">Agreed price</th><th>Last charge</th><th className="num">Spent so far</th><th>Flags</th></tr></thead>
            <tbody>
              {subs.data.map((s) => (
                <tr key={s.cardId} className={s.status === 'ACTIVE' || s.status === 'FROZEN' ? '' : 'row-dim'}>
                  <td><Link to={`/cards/${s.cardId}`}>{s.merchant}</Link><div className="muted small">{s.nickname} · <span className="mono">•••• {s.last4}</span> · {s.holderName} · {s.departmentName}</div></td>
                  <td className="num">{money(s.agreedPrice)}<div className="muted small">{money(s.annualCost, '')} a year</div></td>
                  <td className="small">{s.lastChargedAt ? <>{money(s.lastAmount)}<div className="muted">{dateTime(s.lastChargedAt)}</div></> : <span className="muted">never charged</span>}</td>
                  <td className="num">{money(s.spent)}<div className="muted small">{s.charges} charge{s.charges === 1 ? '' : 's'}</div></td>
                  <td>
                    <div className="flag-list">
                      {s.status !== 'ACTIVE' && <Badge value={s.status} />}
                      {s.flags.map((f) => <Badge key={f} value={FLAG_LABEL[f]} tone={f === 'PRICE_CHANGED' ? 'red' : 'amber'} />)}
                      {s.status === 'ACTIVE' && s.flags.length === 0 && <span className="muted small">OK</span>}
                    </div>
                    {s.flags.includes('UNUSED') && <div className="muted small">no charge for {s.idleDays} days: still needed?</div>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {deciding && <DecisionForm {...deciding} onClose={() => setDeciding(null)} onDone={(msg) => { setDeciding(null); setNotice(msg); subs.reload(); events.reload(); }} />}
    </>
  );
}

function DecisionForm({ row, kind, onClose, onDone }: { row: DriftEventRow; kind: 'accept' | 'dismiss'; onClose: () => void; onDone: (msg: string) => void }) {
  const [note, setNote] = useState('');
  const { busy, errors, run } = useSubmit();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    run(async () => {
      if (kind === 'accept') await api.acceptDrift(row.id, note || undefined);
      else await api.dismissDrift(row.id, note || undefined);
      onDone(kind === 'accept' ? `${row.merchant}'s new price ${money(row.chargedAmount)} is now the agreed price.` : `Kept the agreed price ${money(row.expectedAmount)}.`);
    });
  };
  return (
    <Modal title={kind === 'accept' ? 'Accept the new price' : 'Keep the old price'} onClose={onClose}>
      <form onSubmit={submit}>
        <ErrorBox errors={errors} />
        <p><span className="strong">{row.merchant}</span> ({row.cardNickname}, •••• {row.cardLast4}): agreed {money(row.expectedAmount)}, charged {money(row.chargedAmount)} ({row.changePercent > 0 ? '+' : ''}{row.changePercent}%).</p>
        {kind === 'accept'
          ? <Notice kind="info">The card's per-transaction and monthly limits change to {money(row.chargedAmount)}. The change is saved in the card's rule history (F6). The merchant must charge again for the payment to go through.</Notice>
          : <Notice kind="info">The agreed price stays {money(row.expectedAmount)}. {row.kind === 'PRICE_INCREASE' ? 'Higher charges keep being declined.' : ''}</Notice>}
        <Field label="Note (optional)"><input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} placeholder={kind === 'accept' ? 'e.g. Vendor raised plan prices from January' : 'e.g. Ask the vendor about the old plan'} /></Field>
        <div className="modal-actions"><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={busy}>{kind === 'accept' ? 'Accept new price' : 'Keep old price'}</button></div>
      </form>
    </Modal>
  );
}
