import { FormEvent, Fragment, useState } from 'react';
import { api } from '../api/client';
import type { AuditEntry, AuditVerify } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import { Badge, dateTime, Empty, ErrorBox, Field, Notice, PageHeader, useLoad, useSubmit } from '../components/ui';

const shortHash = (h: string) => `${h.slice(0, 10)}…${h.slice(-6)}`;
const summary = (d: Record<string, unknown>) =>
  Object.entries(d).filter(([, v]) => v !== null && typeof v !== 'object').slice(0, 4).map(([k, v]) => `${k}: ${v}`).join(' · ');

/** F20 – Tamper-evident audit trail: every action is chained by SHA-256; verification proves nothing was changed. */
export default function AuditPage() {
  const { hasRole } = useAuth();
  const isAdmin = hasRole('FINANCE_ADMIN');
  const [f, setF] = useState({ action: '', entityType: '', from: '', to: '' });
  const [page, setPage] = useState(1);
  const { data, error, reload } = useLoad(() => api.audit({ ...f, page: String(page) }), [JSON.stringify(f), page]);
  const [open, setOpen] = useState<string | null>(null);
  const [result, setResult] = useState<AuditVerify | null>(null);
  const [note, setNote] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const { busy, errors, run } = useSubmit();

  const verify = () => run(async () => setResult(await api.verifyAudit()));
  const saveCheckpoint = (e: FormEvent) => {
    e.preventDefault();
    run(async () => { await api.saveCheckpoint(note || undefined); setNote(''); setNotice('Checkpoint saved. Copy the head hash somewhere outside SpendGuard too.'); setResult(await api.verifyAudit()); reload(); });
  };
  const set = (k: keyof typeof f, v: string) => { setPage(1); setF({ ...f, [k]: v }); };

  return (
    <>
      <PageHeader feature="F20 · Tamper-evident audit trail" title="Audit trail"
        subtitle="Every action is written once and chained: each entry stores the SHA-256 hash of the one before it. The database refuses changes, and verification shows if anyone got round that." />
      <ErrorBox errors={error ?? errors} />
      {notice && <Notice kind="success">{notice}</Notice>}

      <section className={`panel ${result ? (result.intact ? 'verify-ok' : 'verify-bad') : ''}`}>
        <div className="panel-head">
          <h2>Chain verification</h2>
          <button className="btn btn-primary" onClick={verify} disabled={busy}>{busy ? 'Checking…' : 'Verify chain'}</button>
        </div>
        {!result && <p className="muted small">Recomputes the hash of every entry from the first one and checks each link and every saved checkpoint.</p>}
        {result && (
          <>
            {result.intact
              ? <p><Badge value="Intact" tone="green" /> All {result.entries} entries and {result.checkpoints.length} checkpoint{result.checkpoints.length === 1 ? '' : 's'} check out ({result.tookMs} ms).</p>
              : <p><Badge value="Tampering detected" tone="red" /> {result.problemCount} problem{result.problemCount === 1 ? '' : 's'} in {result.entries} entries.</p>}
            {result.problems.length > 0 && (
              <table className="table"><thead><tr><th>Entry</th><th>Action</th><th>Problem</th></tr></thead>
                <tbody>{result.problems.map((p) => <tr key={`${p.seq}${p.problem}`}><td className="mono">#{p.seq}</td><td>{p.action}<div className="muted small">{dateTime(p.createdAt)}</div></td><td><Badge value={p.problem} tone="red" /><div className="small">{p.explanation}</div></td></tr>)}</tbody></table>
            )}
            {result.head && <dl className="dl mt"><dt>Head of chain</dt><dd>#{result.head.seq} · <span className="hash">{result.head.hash}</span></dd></dl>}
            {result.checkpoints.length > 0 && (
              <>
                <h3>Checkpoints</h3>
                <table className="table"><tbody>{result.checkpoints.map((c) => (
                  <tr key={c.id}><td>{c.ok ? <Badge value="matches" tone="green" /> : <Badge value="does not match" tone="red" />}</td><td className="mono">#{c.seq}</td><td className="hash">{shortHash(c.hash)}</td><td className="small">{c.note ?? ''}<div className="muted">{c.createdBy}, {dateTime(c.createdAt)}</div></td></tr>
                ))}</tbody></table>
              </>
            )}
            {isAdmin && (
              <form onSubmit={saveCheckpoint} className="inline-fields mt">
                <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} placeholder="Checkpoint note, e.g. Before the semester audit" aria-label="Checkpoint note" />
                <button className="btn" disabled={busy}>Save checkpoint</button>
              </form>
            )}
          </>
        )}
      </section>

      <section className="panel">
        <div className="grid-4" style={{ alignItems: 'end' }}>
          <Field label="Action">
            <select value={f.action} onChange={(e) => set('action', e.target.value)}>
              <option value="">All actions</option>
              {data?.actions.map((a) => <option key={a} value={a}>{a}</option>)}
            </select>
          </Field>
          <Field label="About">
            <select value={f.entityType} onChange={(e) => set('entityType', e.target.value)}>
              <option value="">Everything</option>
              {data?.entityTypes.map((a) => <option key={a} value={a}>{a}</option>)}
            </select>
          </Field>
          <Field label="From"><input type="date" value={f.from} onChange={(e) => set('from', e.target.value)} /></Field>
          <Field label="To"><input type="date" value={f.to} onChange={(e) => set('to', e.target.value)} /></Field>
        </div>
        <button className="btn btn-sm" onClick={() => run(() => api.exportAudit(f))}>Export CSV</button>
      </section>

      <section className="panel flush">
        {data && data.items.length === 0 && <Empty>No entries match.</Empty>}
        {data && data.items.length > 0 && (
          <table className="table">
            <thead><tr><th>#</th><th>When</th><th>Who</th><th>Action</th><th>Details</th><th>Hash</th></tr></thead>
            <tbody>
              {data.items.map((e: AuditEntry) => (
                <Fragment key={e.seq}>
                  <tr onClick={() => setOpen(open === e.seq ? null : e.seq)} style={{ cursor: 'pointer' }}>
                    <td className="mono">{e.seq}</td>
                    <td className="small nowrap">{dateTime(e.createdAt)}</td>
                    <td className="small">{e.actorName}</td>
                    <td><span className="strong small">{e.action}</span><div className="muted small">{e.entityType}</div></td>
                    <td className="small" style={{ maxWidth: 320 }}>{summary(e.details)}</td>
                    <td className="hash">{shortHash(e.hash)}</td>
                  </tr>
                  {open === e.seq && (
                    <tr><td colSpan={6}>
                      <dl className="dl">
                        <dt>Entity</dt><dd className="small">{e.entityType} {e.entityId ?? ''}</dd>
                        <dt>Previous hash</dt><dd className="hash">{e.prevHash}</dd>
                        <dt>This hash</dt><dd className="hash">{e.hash}</dd>
                      </dl>
                      <pre className="json">{JSON.stringify(e.details, null, 2)}</pre>
                    </td></tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        )}
        {data && data.totalPages > 1 && (
          <div className="pager pad" style={{ padding: '10px 16px', display: 'flex', gap: 8, alignItems: 'center' }}>
            <button className="btn btn-sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Newer</button>
            <span className="small muted">Page {data.page} of {data.totalPages} · {data.total} entries</span>
            <button className="btn btn-sm" disabled={page >= data.totalPages} onClick={() => setPage(page + 1)}>Older</button>
          </div>
        )}
      </section>
    </>
  );
}
