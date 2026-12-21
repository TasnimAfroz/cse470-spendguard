import type { ReceiptDetail, ScorePart } from '../api/types';
import { Badge, money } from './ui';

/** F15 – shows what OCR read from a receipt and how the match score was built (amount 50 + merchant 30 + date 20). */
export default function ReceiptMatchView({ r }: { r: ReceiptDetail }) {
  const b = r.scoreBreakdown;
  return (
    <div>
      <div className="score-total">
        <span className="stat-value">{r.matchScore}<span className="muted small"> / 100</span></span>
        <Badge value={r.status} />
        {b && <span className="muted small">auto-match needs {b.threshold}+ and a matching amount</span>}
      </div>
      {b && (
        <div>
          <ScoreRow label="Amount" part={b.amount} />
          <ScoreRow label="Merchant" part={b.merchant} />
          <ScoreRow label="Date" part={b.date} />
        </div>
      )}
      <dl className="dl mt">
        <dt>Charge</dt><dd>{money(r.amount, r.currency)}{r.originalCurrency ? ` (${money(r.originalAmount, r.originalCurrency)})` : ''} at {r.merchantName}</dd>
        <dt>Read total</dt><dd>{r.ocrAmount !== null ? money(r.ocrAmount, '') : 'not found'}</dd>
        <dt>Read date</dt><dd>{r.ocrDate ?? 'not found'}</dd>
        <dt>OCR confidence</dt><dd>{r.ocrConfidence}%</dd>
      </dl>
      <details>
        <summary className="small">Text read from the image</summary>
        <pre className="ocr-text">{r.ocrText || '(no text could be read)'}</pre>
      </details>
    </div>
  );
}

function ScoreRow({ label, part }: { label: string; part: ScorePart }) {
  const pct = Math.round((part.score / part.max) * 100);
  return (
    <div className="score-row">
      <span className="strong small">{label}</span>
      <div>
        <div className="bar"><div className={`bar-fill ${pct === 100 ? 'ok' : pct > 0 ? 'mid' : ''}`} style={{ width: `${pct}%` }} /></div>
        <div className="muted small">{part.note}</div>
      </div>
      <span className="num small">{part.score}/{part.max}</span>
    </div>
  );
}
