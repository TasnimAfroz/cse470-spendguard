import { ChangeEvent, FormEvent, useEffect, useState } from 'react';
import { api } from '../api/client';
import { CATEGORY_LABEL, type ReceiptDetail, type ReceiptRowItem, type ReceiptState } from '../api/types';
import { useAuth } from '../auth/AuthContext';
import ReceiptMatchView from '../components/ReceiptMatchView';
import { Badge, dateTime, Empty, ErrorBox, Field, Modal, money, Notice, PageHeader, useLoad, useSubmit } from '../components/ui';

const STATE_LABEL: Record<ReceiptState, string> = { MISSING: 'Missing', OVERDUE: 'Overdue', IN_REVIEW: 'In review', ACCEPTED: 'Accepted', REJECTED: 'Rejected' };
type Tab = 'todo' | 'review' | 'all';

/** F14 – Receipt submission & compliance (with F15 OCR matching). */
export default function ReceiptsPage() {
  const { hasRole } = useAuth();
  const isApprover = hasRole('FINANCE_ADMIN', 'FINANCE_MANAGER', 'DEPARTMENT_MANAGER');
  const { data, error, reload } = useLoad(() => api.receipts());
  const compliance = useLoad(() => (isApprover ? api.receiptCompliance() : Promise.resolve([])), [isApprover]);
  const [tab, setTab] = useState<Tab>('todo');
  const [uploading, setUploading] = useState<ReceiptRowItem | null>(null);
  const [viewing, setViewing] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const rows = data?.rows ?? [];
  const todo = rows.filter((r) => r.actions.upload);
  const review = rows.filter((r) => r.actions.review);
  const shown = tab === 'todo' ? todo : tab === 'review' ? review : rows;
  useEffect(() => { if (data && todo.length === 0) setTab(review.length ? 'review' : 'all'); }, [data]); // eslint-disable-line react-hooks/exhaustive-deps
  const count = (s: ReceiptState) => rows.filter((r) => r.state === s).length;
  const refresh = () => { reload(); compliance.reload(); };

  return (
    <>
      <PageHeader
        feature="F14 · Receipt compliance  ·  F15 · OCR matching"
        title="Receipts"
        subtitle={data ? `Approved charges of ${money(data.settings.requiredAbove)} or more need a receipt within ${data.settings.deadlineDays} days. OCR reads each receipt and matches it to the charge; unclear ones go to the department manager. While a receipt is overdue, the holder's cards are declined.` : undefined}
      />
      <ErrorBox errors={error} />
      {notice && <Notice kind="success">{notice}</Notice>}

      <div className="stats">
        <div className="stat"><div className="stat-label">Overdue</div><div className="stat-value">{count('OVERDUE')}</div></div>
        <div className="stat"><div className="stat-label">Missing (within deadline)</div><div className="stat-value">{count('MISSING') + count('REJECTED')}</div></div>
        <div className="stat"><div className="stat-label">Waiting for review</div><div className="stat-value">{count('IN_REVIEW')}</div></div>
        <div className="stat"><div className="stat-label">Accepted</div><div className="stat-value">{count('ACCEPTED')}</div></div>
      </div>

      <div className="chips">
        <button className={`chip ${tab === 'todo' ? 'on' : ''}`} onClick={() => setTab('todo')}>To upload ({todo.length})</button>
        {isApprover && <button className={`chip ${tab === 'review' ? 'on' : ''}`} onClick={() => setTab('review')}>Waiting for my review ({review.length})</button>}
        <button className={`chip ${tab === 'all' ? 'on' : ''}`} onClick={() => setTab('all')}>All ({rows.length})</button>
      </div>

      <section className="panel flush">
        {data && shown.length === 0 && <Empty>{tab === 'todo' ? 'No receipts to upload.' : tab === 'review' ? 'Nothing is waiting for your review.' : 'No charges need a receipt yet.'}</Empty>}
        {shown.length > 0 && (
          <table className="table">
            <thead><tr><th>Charge</th><th>Card</th><th className="num">Amount</th><th>Due</th><th>Receipt</th><th /></tr></thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.transactionId}>
                  <td>{r.merchantName}<div className="muted small">{CATEGORY_LABEL[r.merchantCategory]} · {dateTime(r.chargedAt)}</div></td>
                  <td>{r.cardNickname}<div className="muted small mono">•••• {r.cardLast4} · {r.holderName}</div></td>
                  <td className="num">{money(r.amount, r.currency)}{r.originalCurrency && <div className="muted small">{money(r.originalAmount, r.originalCurrency)}</div>}</td>
                  <td className="small nowrap">{dateTime(r.dueAt)}</td>
                  <td>
                    <Badge value={STATE_LABEL[r.state]} tone={{ MISSING: 'amber', OVERDUE: 'red', IN_REVIEW: 'amber', ACCEPTED: 'green', REJECTED: 'red' }[r.state]} />
                    {r.receiptStatus && <div className="muted small">{r.receiptStatus === 'AUTO_MATCHED' ? 'auto-matched' : r.receiptStatus.replace('_', ' ').toLowerCase()} · score {r.matchScore}</div>}
                    {r.state === 'REJECTED' && r.reviewNote && <div className="muted small">“{r.reviewNote}”</div>}
                  </td>
                  <td className="row-actions">
                    {r.actions.upload && <button className="btn btn-sm btn-primary" onClick={() => setUploading(r)}>Upload</button>}
                    {r.actions.review && <button className="btn btn-sm btn-primary" onClick={() => setViewing(r.receiptId)}>Review</button>}
                    {r.actions.view && !r.actions.review && <button className="btn btn-sm" onClick={() => setViewing(r.receiptId)}>View</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {isApprover && (
        <section className="panel flush">
          <div className="panel-head pad"><h2>Compliance by card holder</h2><span className="muted small">A holder with an overdue receipt cannot spend</span></div>
          <ErrorBox errors={compliance.error} />
          {compliance.data && compliance.data.length === 0 && <Empty>No charges need receipts yet.</Empty>}
          {compliance.data && compliance.data.length > 0 && (
            <table className="table">
              <thead><tr><th>Holder</th><th className="num">Needed</th><th className="num">Accepted</th><th className="num">In review</th><th className="num">Missing</th><th className="num">Overdue</th><th style={{ width: 160 }}>Compliance</th></tr></thead>
              <tbody>
                {compliance.data.map((c) => (
                  <tr key={c.holderId}>
                    <td>{c.holderName}<div className="muted small">{c.departmentName}</div></td>
                    <td className="num">{c.required}</td><td className="num">{c.accepted}</td><td className="num">{c.inReview}</td><td className="num">{c.missing}</td>
                    <td className="num">{c.overdue > 0 ? <Badge value={`${c.overdue} · cards blocked`} tone="red" /> : 0}</td>
                    <td><div className="bar"><div className={`bar-fill ${c.compliancePercent === 100 ? 'ok' : 'mid'}`} style={{ width: `${c.compliancePercent}%` }} /></div><div className="muted small">{c.compliancePercent}%</div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      )}

      {uploading && <UploadForm row={uploading} onClose={() => setUploading(null)} onDone={(r) => { setUploading(null); setViewing(r.id); setNotice(r.status === 'AUTO_MATCHED' ? `Receipt matched automatically (score ${r.matchScore}/100).` : `Receipt uploaded. Score ${r.matchScore}/100, so a manager will review it.`); refresh(); }} />}
      {viewing && <ReceiptModal id={viewing} onClose={() => setViewing(null)} onChanged={(msg) => { setNotice(msg); refresh(); }} />}
    </>
  );
}

const readAsBase64 = (file: File) => new Promise<string>((resolve, reject) => {
  const fr = new FileReader();
  fr.onload = () => resolve(String(fr.result).split(',')[1] ?? '');
  fr.onerror = () => reject(new Error('Could not read the file'));
  fr.readAsDataURL(file);
});

function UploadForm({ row, onClose, onDone }: { row: ReceiptRowItem; onClose: () => void; onDone: (r: ReceiptDetail) => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const { busy, errors, setErrors, run } = useSubmit();
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  const pick = (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0] ?? null;
    setErrors(null);
    if (f && !['image/png', 'image/jpeg'].includes(f.type)) { setErrors(['Choose a PNG or JPEG image (a photo or screenshot of the receipt).']); return; }
    if (f && f.size > 5 * 1024 * 1024) { setErrors(['The image must be at most 5 MB.']); return; }
    setFile(f);
    setPreview(f ? URL.createObjectURL(f) : null);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!file) return;
    run(async () => {
      const r = await api.uploadReceipt({ transactionId: row.transactionId, fileName: file.name, mimeType: file.type, dataBase64: await readAsBase64(file) });
      onDone(r);
    });
  };
  return (
    <Modal title="Upload receipt" onClose={onClose}>
      <form onSubmit={submit}>
        <ErrorBox errors={errors} />
        <p><span className="strong">{row.merchantName}</span> · {money(row.amount, row.currency)}{row.originalCurrency ? ` (${money(row.originalAmount, row.originalCurrency)})` : ''} · {dateTime(row.chargedAt)} · •••• {row.cardLast4}</p>
        <div className="dropzone">
          <input type="file" accept="image/png,image/jpeg" onChange={pick} aria-label="Receipt image" />
          {preview && <div><img src={preview} alt="Receipt preview" /></div>}
        </div>
        <p className="muted small">OCR reads the total, merchant name and date and compares them with the charge. A clear photo or screenshot works best.</p>
        <div className="modal-actions"><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={busy || !file}>{busy ? 'Reading receipt…' : 'Upload and match'}</button></div>
      </form>
    </Modal>
  );
}

function ReceiptModal({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: (msg: string) => void }) {
  const { data: r, error, reload } = useLoad(() => api.receipt(id), [id]);
  const [img, setImg] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const { busy, errors, run } = useSubmit();
  useEffect(() => {
    let url: string | null = null;
    api.receiptImageUrl(id).then((u) => { url = u; setImg(u); }).catch(() => setImg(null));
    return () => { if (url) URL.revokeObjectURL(url); };
  }, [id]);

  const decide = (kind: 'approve' | 'reject') => run(async () => {
    if (kind === 'approve') await api.approveReceipt(id, note || undefined);
    else await api.rejectReceipt(id, note);
    await reload();
    onChanged(kind === 'approve' ? 'Receipt approved.' : 'Receipt rejected. The holder must upload a new one.');
  });

  return (
    <Modal title="Receipt" onClose={onClose} wide>
      <ErrorBox errors={error ?? errors} />
      {r && (
        <>
          <div className="receipt-view">
            <div>
              {img ? <img className="receipt-img" src={img} alt={`Receipt for ${r.merchantName}`} /> : <div className="receipt-img receipt-img-empty muted small">Loading image…</div>}
              <p className="muted small">{r.fileName} · uploaded by {r.uploadedBy}, {dateTime(r.uploadedAt)}</p>
            </div>
            <div>
              <p className="small"><span className="strong">{r.cardNickname}</span> · •••• {r.cardLast4} · {r.holderName} · {r.departmentName}</p>
              <ReceiptMatchView r={r} />
              {r.reviewedBy && <p className="small mt">Reviewed by {r.reviewedBy}{r.reviewedAt ? `, ${dateTime(r.reviewedAt)}` : ''}{r.reviewNote ? `: “${r.reviewNote}”` : ''}</p>}
            </div>
          </div>
          {(r.actions.approve || r.actions.reject) && (
            <div className="mt">
              <Field label={r.actions.approve ? 'Note (required when rejecting)' : 'Reason for rejecting (spot check)'}>
                <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} placeholder={r.status === 'NEEDS_REVIEW' ? 'e.g. Amount differs because of a coupon; OK' : ''} />
              </Field>
              <div className="modal-actions">
                {r.actions.reject && <button className="btn btn-danger-ghost" disabled={busy || note.trim().length < 3} onClick={() => decide('reject')}>Reject</button>}
                {r.actions.approve && <button className="btn btn-primary" disabled={busy} onClick={() => decide('approve')}>Approve receipt</button>}
              </div>
            </div>
          )}
        </>
      )}
    </Modal>
  );
}
