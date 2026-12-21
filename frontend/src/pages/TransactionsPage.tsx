import { FormEvent, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api/client';
import { CATEGORIES, CATEGORY_LABEL, DECLINE_CODES, type HistoryFilter, type HistoryRow } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { Badge, dateTime, Empty, ErrorBox, Field, Modal, money, PageHeader, useLoad, ChainList } from '../components/ui';

const EMPTY: HistoryFilter = { from: '', to: '', status: '', declineCode: '', departmentId: '', cardId: '', merchant: '', category: '', minAmount: '', maxAmount: '', currency: '', sort: 'newest' };
const KEYS = Object.keys(EMPTY) as (keyof HistoryFilter)[];

/** Shows the merchant's own amount next to the BDT amount for foreign charges (F10). */
export function AmountCell({ t }: { t: Pick<HistoryRow, 'amount' | 'currency' | 'originalAmount' | 'originalCurrency'> }) {
  return (
    <>
      {money(t.amount, t.currency)}
      {t.originalCurrency && t.originalCurrency !== t.currency && <div className="muted small">{money(t.originalAmount, t.originalCurrency)}</div>}
    </>
  );
}

/** F9 – Transaction History & Search. Filters live in the URL, so a filtered view can be bookmarked or shared. */
export default function TransactionsPage() {
  const { isFinance, hasRole } = useAuth();
  const [params, setParams] = useSearchParams();
  const applied: HistoryFilter = Object.fromEntries(KEYS.map((k) => [k, params.get(k) ?? EMPTY[k]])) as HistoryFilter;
  const page = params.get('page') ?? '1';
  const [draft, setDraft] = useState<HistoryFilter>(applied);
  const [openId, setOpenId] = useState<string | null>(null);

  const list = useLoad(() => api.history({ ...applied, page, pageSize: '20' }), [params.toString()]);
  const depts = useLoad(() => (isFinance ? api.departments() : Promise.resolve([])), [isFinance]);
  const cards = useLoad(() => api.cards());

  const apply = (f: HistoryFilter, p = '1') => {
    const next = new URLSearchParams();
    for (const k of KEYS) if (f[k]) next.set(k, String(f[k]));
    if (p !== '1') next.set('page', p);
    setParams(next);
  };
  const submit = (e: FormEvent) => { e.preventDefault(); apply(draft); };
  const reset = () => { setDraft(EMPTY); apply(EMPTY); };
  const set = (k: keyof HistoryFilter, v: string) => setDraft((d) => ({ ...d, [k]: v }));
  const scope = isFinance ? 'every department' : hasRole('DEPARTMENT_MANAGER') ? 'your department' : 'your cards';
  const d = list.data;

  return (
    <>
      <PageHeader feature="F9 · Transaction history & search" title="Transactions" subtitle={`Every payment attempt on ${scope}, approved or declined, with the full rule check of each one.`} />

      <form className="panel" onSubmit={submit}>
        <div className="grid-4">
          <Field label="From"><input type="date" value={draft.from} onChange={(e) => set('from', e.target.value)} /></Field>
          <Field label="To"><input type="date" value={draft.to} onChange={(e) => set('to', e.target.value)} /></Field>
          <Field label="Result">
            <select value={draft.status} onChange={(e) => set('status', e.target.value)}>
              <option value="">Approved and declined</option><option value="APPROVED">Approved</option><option value="DECLINED">Declined</option>
            </select>
          </Field>
          <Field label="Decline reason">
            <select value={draft.declineCode} onChange={(e) => set('declineCode', e.target.value)}>
              <option value="">Any</option>
              {DECLINE_CODES.map((c) => <option key={c} value={c}>{c.replace(/_/g, ' ').toLowerCase()}</option>)}
            </select>
          </Field>
          <Field label="Merchant"><input value={draft.merchant} onChange={(e) => set('merchant', e.target.value)} placeholder="e.g. aws" /></Field>
          <Field label="Category">
            <select value={draft.category} onChange={(e) => set('category', e.target.value)}>
              <option value="">Any</option>
              {CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}
            </select>
          </Field>
          <Field label="Card">
            <select value={draft.cardId} onChange={(e) => set('cardId', e.target.value)}>
              <option value="">Any card</option>
              {cards.data?.map((c) => <option key={c.id} value={c.id}>{c.nickname} · •••• {c.last4}</option>)}
            </select>
          </Field>
          {isFinance ? (
            <Field label="Department">
              <select value={draft.departmentId} onChange={(e) => set('departmentId', e.target.value)}>
                <option value="">All departments</option>
                {depts.data?.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </select>
            </Field>
          ) : (
            <Field label="Foreign currency"><input value={draft.currency} onChange={(e) => set('currency', e.target.value.toUpperCase())} placeholder="e.g. USD" maxLength={3} /></Field>
          )}
          <Field label="Min amount (BDT)"><input type="number" min="0" step="0.01" value={draft.minAmount} onChange={(e) => set('minAmount', e.target.value)} /></Field>
          <Field label="Max amount (BDT)"><input type="number" min="0" step="0.01" value={draft.maxAmount} onChange={(e) => set('maxAmount', e.target.value)} /></Field>
          {isFinance && <Field label="Foreign currency"><input value={draft.currency} onChange={(e) => set('currency', e.target.value.toUpperCase())} placeholder="e.g. USD" maxLength={3} /></Field>}
          <Field label="Sort">
            <select value={draft.sort} onChange={(e) => set('sort', e.target.value)}>
              <option value="newest">Newest first</option><option value="oldest">Oldest first</option>
              <option value="amount_desc">Largest amount</option><option value="amount_asc">Smallest amount</option>
            </select>
          </Field>
        </div>
        <div className="modal-actions">
          <button type="button" className="btn" onClick={reset}>Clear filters</button>
          <button className="btn btn-primary">Search</button>
        </div>
      </form>

      <ErrorBox errors={list.error} />
      {d && (
        <div className="stats">
          <div className="stat"><div className="stat-label">Matching attempts</div><div className="stat-value">{d.total}</div></div>
          <div className="stat"><div className="stat-label">Approved</div><div className="stat-value">{d.summary.approvedCount}</div></div>
          <div className="stat"><div className="stat-label">Approved spend</div><div className="stat-value">{money(d.summary.approvedAmount)}</div></div>
          <div className="stat"><div className="stat-label">Declined</div><div className="stat-value">{d.summary.declinedCount}</div></div>
        </div>
      )}

      <section className="panel flush">
        {d && d.items.length === 0 && <Empty>No transactions match these filters.</Empty>}
        {d && d.items.length > 0 && (
          <table className="table clickable">
            <thead><tr><th>When</th><th>Card</th><th>Merchant</th><th>Department</th><th className="num">Amount</th><th>Result</th></tr></thead>
            <tbody>
              {d.items.map((t) => (
                <tr key={t.id} onClick={() => setOpenId(t.id)} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && setOpenId(t.id)}>
                  <td className="nowrap small">{dateTime(t.createdAt)}</td>
                  <td>{t.cardNickname ?? <span className="muted">unknown card</span>}<div className="muted small mono">•••• {t.cardLast4}{t.holderName ? ` · ${t.holderName}` : ''}</div></td>
                  <td>{t.merchantName}<div className="muted small">{CATEGORY_LABEL[t.merchantCategory]}</div></td>
                  <td>{t.departmentName ?? '—'}</td>
                  <td className="num"><AmountCell t={t} /></td>
                  <td><Badge value={t.status} />{t.declineMessage && <div className="muted small">{t.declineMessage}</div>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {d && d.totalPages > 1 && (
          <div className="pager">
            <button className="btn btn-sm" disabled={d.page <= 1} onClick={() => apply(applied, String(d.page - 1))}>← Previous</button>
            <span className="muted small">Page {d.page} of {d.totalPages}</span>
            <button className="btn btn-sm" disabled={d.page >= d.totalPages} onClick={() => apply(applied, String(d.page + 1))}>Next →</button>
          </div>
        )}
      </section>

      {openId && <TransactionDetail id={openId} onClose={() => setOpenId(null)} />}
    </>
  );
}

function TransactionDetail({ id, onClose }: { id: string; onClose: () => void }) {
  const { data: t, error } = useLoad(() => api.historyDetail(id), [id]);
  return (
    <Modal title="Transaction" onClose={onClose} wide>
      <ErrorBox errors={error} />
      {t && (
        <>
          <div className="verdict">
            <Badge value={t.status} />
            <span className="verdict-amount">{money(t.amount, t.currency)}</span>
            <span className="muted">at {t.merchantName} · {dateTime(t.createdAt)}</span>
          </div>
          {t.status === 'DECLINED' && <p className="decline-reason"><span className="mono">{t.declineCode}</span><br />{t.declineMessage}</p>}
          <dl className="dl">
            <dt>Card</dt><dd>{t.cardNickname ?? 'unknown'} · •••• {t.cardLast4}{t.cardStatus ? ` (${t.cardStatus.toLowerCase()} now)` : ''}</dd>
            <dt>Holder</dt><dd>{t.holderName ?? '—'}{t.departmentName ? ` · ${t.departmentName}` : ''}</dd>
            <dt>Category</dt><dd>{CATEGORY_LABEL[t.merchantCategory]}</dd>
            {t.originalCurrency && <><dt>Charged as</dt><dd>{money(t.originalAmount, t.originalCurrency)}{t.fxRate ? ` at ${t.fxRate} BDT per ${t.originalCurrency} (fee included)` : ' (not converted)'}</dd></>}
            {t.ledgerEntry && <><dt>Wallet</dt><dd>Debited {money(t.ledgerEntry.amount)} · balance after {money(t.ledgerEntry.balanceAfter)}</dd></>}
            {t.override && <><dt>Override (F13)</dt><dd>“{t.override.reason}” · code from {t.override.createdBy}, up to {money(t.override.maxAmount)}</dd></>}
            {t.status === 'APPROVED' && <><dt>Receipt (F14)</dt><dd>{t.receipt ? <><Badge value={t.receipt.status} /> score {t.receipt.matchScore}/100 · <Link to="/receipts">open receipts</Link></> : <Link to="/receipts">none uploaded yet</Link>}</dd></>}
            <dt>Sent by</dt><dd>{t.requestedBy ?? '—'} (payment simulator)</dd>
            <dt>Reference</dt><dd className="mono small">{t.id}</dd>
          </dl>
          <h3>Rule checks</h3>
          <ChainList trace={t.checkTrace} />
          {t.status === 'DECLINED' && <p className="muted small">The chain stops at the first failed check; later checks did not run.</p>}
        </>
      )}
    </Modal>
  );
}
