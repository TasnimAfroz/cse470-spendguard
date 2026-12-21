import { FormEvent, useState } from 'react';
import { api } from '../api/client';
import type { FxQuote, FxRateRow } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { Badge, dateTime, Empty, ErrorBox, Field, Modal, money, PageHeader, useLoad, useSubmit } from '../components/ui';

/** Local "YYYY-MM-DDTHH:mm" for a datetime-local input. */
const localInput = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);

/** F10 – Multi-currency: the exchange rates used to convert foreign card charges into BDT. */
export default function FxRatesPage() {
  const { isFinance } = useAuth();
  const { data, error, reload } = useLoad(() => api.fxRates());
  const [editing, setEditing] = useState<FxRateRow | 'new' | null>(null);
  const { errors, run } = useSubmit();
  const base = data?.baseCurrency ?? 'BDT';

  const remove = (r: FxRateRow) => {
    if (!window.confirm(`Remove the ${r.currency} rate? Charges in ${r.currency} will be declined until a new rate is set.`)) return;
    run(async () => { await api.removeFxRate(r.currency); await reload(); });
  };

  return (
    <>
      <PageHeader
        feature="F10 · Multi-currency conversion"
        title="Exchange rates"
        subtitle={`Card limits and wallets are kept in ${base}. A charge in another currency is converted with these rates (plus the FX fee) before any limit is checked.`}
        actions={isFinance && <button className="btn btn-primary" onClick={() => setEditing('new')}>Add currency</button>}
      />
      <ErrorBox errors={error ?? errors} />

      <section className="panel flush">
        {data && data.rates.length === 0 && <Empty>No foreign currencies yet. Charges in any currency other than {base} are declined.</Empty>}
        {data && data.rates.length > 0 && (
          <table className="table">
            <thead><tr><th>Currency</th><th className="num">Rate</th><th className="num">FX fee</th><th className="num">Effective rate</th><th>Published</th><th>Status</th>{isFinance && <th />}</tr></thead>
            <tbody>
              {data.rates.map((r) => (
                <tr key={r.id} className={r.stale ? 'row-dim' : ''}>
                  <td className="strong mono">{r.currency}</td>
                  <td className="num">{r.rateToBase} {base}</td>
                  <td className="num">{r.markupPercent}%</td>
                  <td className="num strong">{r.effectiveRate} {base}</td>
                  <td className="small">{dateTime(r.asOf)}<div className="muted">valid {r.validForHours} h · until {dateTime(r.expiresAt)}</div></td>
                  <td>{r.stale ? <Badge value="STALE" tone="red" /> : <Badge value="FRESH" tone="green" />}</td>
                  {isFinance && (
                    <td className="row-actions">
                      <button className="btn btn-sm" onClick={() => setEditing(r)}>{r.stale ? 'Refresh' : 'Edit'}</button>
                      <button className="btn btn-sm btn-danger-ghost" onClick={() => remove(r)}>Remove</button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <div className="grid-2 gap-lg">
        <Calculator rates={data?.rates ?? []} base={base} />
        <section className="panel">
          <h2>How a foreign charge is handled</h2>
          <ol className="steps-list">
            <li>The merchant charges, for example, USD 10.</li>
            <li>The currency-conversion check in the payment chain looks up the USD rate.</li>
            <li>No rate, or a rate older than its validity window, declines the charge (FX rate unavailable / stale).</li>
            <li>Otherwise USD 10 × rate × (1 + fee) becomes the {base} amount.</li>
            <li>Every later check (per-transaction, daily, monthly, department budget, wallet) uses that {base} amount.</li>
          </ol>
        </section>
      </div>

      {editing && <RateForm base={base} rate={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />}
    </>
  );
}

function Calculator({ rates, base }: { rates: FxRateRow[]; base: string }) {
  const [currency, setCurrency] = useState('');
  const [amount, setAmount] = useState('100');
  const [quote, setQuote] = useState<FxQuote | null>(null);
  const { busy, errors, run } = useSubmit();
  const cur = currency || rates[0]?.currency || '';
  const submit = (e: FormEvent) => { e.preventDefault(); run(async () => setQuote(await api.fxQuote(cur, Number(amount)))); };
  return (
    <form className="panel" onSubmit={submit}>
      <h2>Conversion calculator</h2>
      <ErrorBox errors={errors} />
      {rates.length === 0 ? <p className="muted small">Add a currency first.</p> : (
        <>
          <div className="inline-fields">
            <input type="number" min="0.01" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} required />
            <select value={cur} onChange={(e) => setCurrency(e.target.value)}>{rates.map((r) => <option key={r.currency}>{r.currency}</option>)}</select>
            <button className="btn" disabled={busy}>Convert</button>
          </div>
          {quote && (quote.stale
            ? <p className="decline-reason mt">{quote.message}</p>
            : <p className="mt"><span className="strong">{money(quote.amount, quote.currency)} = {money(quote.baseAmount, base)}</span><br /><span className="muted small">{quote.rate} {base} + {quote.markupPercent}% fee = {quote.effectiveRate} {base} per {quote.currency}</span></p>)}
        </>
      )}
    </form>
  );
}

function RateForm({ base, rate, onClose, onSaved }: { base: string; rate: FxRateRow | null; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({
    currency: rate?.currency ?? '',
    rateToBase: rate ? String(rate.rateToBase) : '',
    markupPercent: rate ? String(rate.markupPercent) : '2.5',
    validForHours: rate ? String(rate.validForHours) : '24',
    asOf: localInput(new Date()),
  });
  const { busy, errors, run } = useSubmit();
  const effective = Number(f.rateToBase) * (1 + Number(f.markupPercent || 0) / 100);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    run(async () => {
      await api.setFxRate(f.currency.toUpperCase(), {
        rateToBase: Number(f.rateToBase), markupPercent: Number(f.markupPercent || 0),
        validForHours: Number(f.validForHours), asOf: new Date(f.asOf).toISOString(),
      });
      onSaved();
    });
  };
  return (
    <Modal title={rate ? `Update ${rate.currency} rate` : 'Add a currency'} onClose={onClose}>
      <form onSubmit={submit}>
        <ErrorBox errors={errors} />
        <Field label="Currency code" hint="ISO code such as USD, EUR, GBP, INR">
          <input value={f.currency} onChange={(e) => setF({ ...f, currency: e.target.value.toUpperCase() })} disabled={!!rate} required pattern="[A-Za-z]{3}" maxLength={3} />
        </Field>
        <div className="grid-2">
          <Field label={`Rate (${base} per 1 unit)`}><input type="number" min="0.000001" step="0.000001" value={f.rateToBase} onChange={(e) => setF({ ...f, rateToBase: e.target.value })} required /></Field>
          <Field label="FX fee (%)"><input type="number" min="0" max="20" step="0.01" value={f.markupPercent} onChange={(e) => setF({ ...f, markupPercent: e.target.value })} /></Field>
          <Field label="Rate published at" hint="e.g. the bank's rate sheet time"><input type="datetime-local" value={f.asOf} onChange={(e) => setF({ ...f, asOf: e.target.value })} required /></Field>
          <Field label="Valid for (hours)" hint="After this the rate is stale"><input type="number" min="1" max="720" value={f.validForHours} onChange={(e) => setF({ ...f, validForHours: e.target.value })} required /></Field>
        </div>
        {f.rateToBase && <p className="muted small">Effective rate: {effective.toFixed(4)} {base} per {f.currency || 'unit'}.</p>}
        <div className="modal-actions"><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={busy}>Save rate</button></div>
      </form>
    </Modal>
  );
}
