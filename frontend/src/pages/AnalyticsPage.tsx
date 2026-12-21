import { useMemo, useState } from 'react';
import { api } from '../api/client';
import { CATEGORY_LABEL, type Analytics } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { Empty, ErrorBox, PageHeader, money, useLoad } from '../components/ui';

const pad = (n: number) => String(n).padStart(2, '0');
const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const short = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(Math.round(n)));
const dayLabel = (s: string) => new Date(`${s}T00:00:00`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });

function presets() {
  const now = new Date();
  const first = new Date(now.getFullYear(), now.getMonth(), 1);
  const lastMonthEnd = new Date(first.getTime() - 86_400_000);
  const qStart = new Date(now.getFullYear(), Math.floor(now.getMonth() / 3) * 3, 1);
  return [
    { key: 'month', label: 'This month', from: ymd(first), to: ymd(now) },
    { key: 'last', label: 'Last month', from: ymd(new Date(lastMonthEnd.getFullYear(), lastMonthEnd.getMonth(), 1)), to: ymd(lastMonthEnd) },
    { key: '30', label: 'Last 30 days', from: ymd(new Date(now.getTime() - 29 * 86_400_000)), to: ymd(now) },
    { key: 'quarter', label: 'This quarter', from: ymd(qStart), to: ymd(now) },
  ];
}

/** F18 – Spend analytics dashboard: where the money went, compared with the period before. */
export default function AnalyticsPage() {
  const { hasRole } = useAuth();
  const isFinanceUser = hasRole('FINANCE_ADMIN', 'FINANCE_MANAGER');
  const ranges = useMemo(presets, []);
  const [range, setRange] = useState(ranges[0]);
  const [departmentId, setDepartmentId] = useState('');
  const depts = useLoad(() => (isFinanceUser ? api.departments() : Promise.resolve([])), [isFinanceUser]);
  const { data, error, loading } = useLoad(() => api.analytics({ from: range.from, to: range.to, departmentId: departmentId || undefined }), [range.key, departmentId]);

  return (
    <>
      <PageHeader feature="F18 · Spend analytics" title="Analytics"
        subtitle={isFinanceUser ? 'Company-wide spending from approved card charges, in the company timezone.' : 'Spending of your department from approved card charges.'} />

      <div className="filters" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 14 }}>
        <div className="chips" style={{ margin: 0 }}>
          {ranges.map((r) => <button key={r.key} className={`chip ${range.key === r.key ? 'on' : ''}`} onClick={() => setRange(r)}>{r.label}</button>)}
        </div>
        {isFinanceUser && (
          <select value={departmentId} onChange={(e) => setDepartmentId(e.target.value)} aria-label="Department" style={{ width: 'auto' }}>
            <option value="">All departments</option>
            {depts.data?.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        )}
        {data && <span className="muted small">{dayLabel(data.range.from)} – {dayLabel(data.range.to)} · compared with {dayLabel(data.previousRange.from)} – {dayLabel(data.previousRange.to)}</span>}
      </div>
      <ErrorBox errors={error} />
      {loading && !data && <p className="muted">Loading…</p>}
      {data && <Dashboard a={data} />}
    </>
  );
}

function Dashboard({ a }: { a: Analytics }) {
  const t = a.totals;
  const cur = a.baseCurrency;
  return (
    <>
      <div className="stats">
        <div className="stat">
          <div className="stat-label">Spent (approved)</div>
          <div className="stat-value">{money(t.approvedAmount, cur)}</div>
          <div className="muted small">{t.changePercent === null ? 'nothing in the period before' : `${t.changePercent > 0 ? '▲' : t.changePercent < 0 ? '▼' : ''} ${Math.abs(t.changePercent)}% vs ${money(t.previousApprovedAmount, '')} before`}</div>
        </div>
        <div className="stat"><div className="stat-label">Approved charges</div><div className="stat-value">{t.approvedCount}</div><div className="muted small">average {money(t.averageCharge, '')} · {t.cardsUsed} card{t.cardsUsed === 1 ? '' : 's'} used</div></div>
        <div className="stat"><div className="stat-label">Declined attempts</div><div className="stat-value">{t.declinedCount}</div><div className="muted small">{t.declineRate}% of all attempts</div></div>
        <div className="stat"><div className="stat-label">Paid abroad (F10)</div><div className="stat-value">{money(a.foreign.reduce((s, f) => s + f.amount, 0), cur)}</div><div className="muted small">{a.foreign.map((f) => money(f.originalAmount, f.currency)).join(' · ') || 'no foreign charges'}</div></div>
      </div>

      <section className="panel"><div className="panel-head"><h2>Spending per day</h2><span className="muted small">hover a bar for details</span></div><DailyChart a={a} /></section>

      <div className="grid-2 gap-lg">
        <section className="panel"><h2>By department</h2><HBars rows={a.byDepartment.map((d) => ({ label: d.name, value: d.amount, sub: `${d.count} charge${d.count === 1 ? '' : 's'} · wallet ${money(d.walletBalance, '')}` }))} cur={cur} /></section>
        <section className="panel"><h2>By category</h2><HBars rows={a.byCategory.map((c) => ({ label: CATEGORY_LABEL[c.category] ?? c.category, value: c.amount, sub: `${c.count} charge${c.count === 1 ? '' : 's'}` }))} cur={cur} /></section>
        <section className="panel"><h2>Top merchants</h2><HBars rows={a.topMerchants.map((m) => ({ label: m.merchant, value: m.amount, sub: `${m.count}×` }))} cur={cur} /></section>
        <section className="panel">
          <h2>Top spenders</h2>
          {a.topSpenders.length === 0 ? <Empty>No approved charges.</Empty> : (
            <table className="table"><thead><tr><th>Card holder</th><th className="num">Charges</th><th className="num">Spent</th></tr></thead>
              <tbody>{a.topSpenders.map((s) => <tr key={s.holderId}><td>{s.name}<div className="muted small">{s.departmentName}</div></td><td className="num">{s.count}</td><td className="num">{money(s.amount, '')}</td></tr>)}</tbody></table>
          )}
        </section>
      </div>

      <section className="panel">
        <h2>Why payments were declined</h2>
        <HBars rows={a.declineReasons.map((d) => ({ label: d.code.replace(/_/g, ' ').toLowerCase(), value: d.count, sub: '' }))} count />
      </section>
    </>
  );
}

/** One series (approved spending per day): single colour, no legend; hover shows the exact figures. */
function DailyChart({ a }: { a: Analytics }) {
  const [hover, setHover] = useState<number | null>(null);
  const [asTable, setAsTable] = useState(false);
  const W = 760, H = 220, L = 44, B = 24, T = 10;
  const max = Math.max(1, ...a.daily.map((d) => d.approved));
  const step = (W - L) / a.daily.length;
  const bw = Math.max(2, step - 2); // 2px gap between bars
  const y = (v: number) => T + (H - T - B) * (1 - v / max);
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * max);
  const every = Math.ceil(a.daily.length / 10);
  const h = hover !== null ? a.daily[hover] : null;
  if (a.daily.every((d) => d.approved === 0 && d.declined === 0)) return <Empty>No card activity in this period.</Empty>;
  return (
    <div>
      <div className="small" style={{ minHeight: 20 }} aria-live="polite">
        {h ? <><span className="strong">{dayLabel(h.date)}</span>: {money(h.approved, a.baseCurrency)} approved · {h.declined} declined</> : <span className="muted">&nbsp;</span>}
      </div>
      {asTable ? (
        <table className="table"><thead><tr><th>Day</th><th className="num">Approved</th><th className="num">Declined</th></tr></thead>
          <tbody>{a.daily.filter((d) => d.approved || d.declined).map((d) => <tr key={d.date}><td>{dayLabel(d.date)}</td><td className="num">{money(d.approved, '')}</td><td className="num">{d.declined}</td></tr>)}</tbody></table>
      ) : (
        <svg className="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Approved spending per day" onMouseLeave={() => setHover(null)}>
          {ticks.map((v, i) => (
            <g key={i}><line className="grid" x1={L} x2={W} y1={y(v)} y2={y(v)} /><text className="axis-label" x={L - 6} y={y(v) + 4} textAnchor="end">{short(v)}</text></g>
          ))}
          {a.daily.map((d, i) => {
            const x = L + i * step + 1;
            const top = y(d.approved);
            const height = H - B - top;
            return (
              <g key={d.date} onMouseEnter={() => setHover(i)}>
                <rect x={x - 1} y={T} width={step} height={H - B - T} fill="transparent" />
                {d.approved > 0 && <path className="bar" opacity={hover === null || hover === i ? 1 : 0.45}
                  d={`M${x},${H - B} V${top + Math.min(4, height)} q0,-${Math.min(4, height)} ${Math.min(4, bw / 2)},-${Math.min(4, height)} H${x + bw - Math.min(4, bw / 2)} q${Math.min(4, bw / 2)},0 ${Math.min(4, bw / 2)},${Math.min(4, height)} V${H - B} Z`} />}
                {i % every === 0 && <text className="axis-label" x={x + bw / 2} y={H - 6} textAnchor="middle">{dayLabel(d.date).slice(0, 2)}</text>}
              </g>
            );
          })}
        </svg>
      )}
      <button className="link-btn small" onClick={() => setAsTable(!asTable)}>{asTable ? 'Show as chart' : 'Show as table'}</button>
    </div>
  );
}

function HBars({ rows, cur, count }: { rows: { label: string; value: number; sub: string }[]; cur?: string; count?: boolean }) {
  if (!rows.length || rows.every((r) => r.value === 0)) return <Empty>Nothing in this period.</Empty>;
  const max = Math.max(...rows.map((r) => r.value));
  return (
    <div className="hbars">
      {rows.map((r) => (
        <div className="hbar" key={r.label} title={`${r.label}: ${count ? r.value : money(r.value, cur)}`}>
          <div><div>{r.label}</div>{r.sub && <div className="muted small">{r.sub}</div>}</div>
          <div className="hbar-track"><div className="hbar-fill" style={{ width: `${max ? (100 * r.value) / max : 0}%` }} /></div>
          <div className="num">{count ? r.value : money(r.value, '')}</div>
        </div>
      ))}
    </div>
  );
}
