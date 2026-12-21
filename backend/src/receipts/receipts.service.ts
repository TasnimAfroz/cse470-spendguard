import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { createHash } from 'crypto';
import { DataSource, EntityManager } from 'typeorm';
import { AccountingService } from '../accounting/accounting.service';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../common/auth.decorators';
import { ReceiptState, ReceiptStatus, Role } from '../common/enums';
import { isFinance } from '../common/scope';
import { OcrService } from './ocr/ocr.service';
import { scoreReceipt } from './ocr/receipt-matcher';
import { Receipt } from './receipt.entity';
import { MAX_RECEIPT_BYTES, UploadReceiptDto } from './receipts.dto';

/** Magic numbers: the file must really be the image type it claims to be. */
const MAGIC: Record<string, (b: Buffer) => boolean> = {
  'image/png': (b) => b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  'image/jpeg': (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
};

const STATE_ORDER = `CASE state WHEN 'OVERDUE' THEN 0 WHEN 'REJECTED' THEN 1 WHEN 'MISSING' THEN 2 WHEN 'IN_REVIEW' THEN 3 ELSE 4 END`;

interface ReceiptRow {
  transactionId: string; holderId: string; departmentId: string; state: ReceiptState;
  receiptId: string | null; receiptStatus: ReceiptStatus | null;
}

/** F14 – Receipt Submission & Compliance, using F15's OCR matching (business logic). */
@Injectable()
export class ReceiptsService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly audit: AuditService,
    private readonly ocr: OcrService,
    private readonly accounting: AccountingService, // F19: closed months are locked
  ) {}

  /**
   * Every APPROVED charge of at least the company threshold, with its latest receipt and its state.
   * The state is worked out here, in one place, from the deadline and the latest receipt.
   */
  private baseQuery(user: AuthUser, params: unknown[]) {
    params.push(user.tenantId);
    let scope = '';
    if (user.role === Role.EMPLOYEE) { params.push(user.userId); scope = `AND t.holder_id = $${params.length}`; }
    else if (user.role === Role.DEPARTMENT_MANAGER) { params.push(user.departmentId, user.userId); scope = `AND (t.department_id = $${params.length - 1} OR t.holder_id = $${params.length})`; }
    return `
      SELECT t.id AS "transactionId", t.created_at AS "chargedAt", t.amount::float AS amount, t.currency,
             t.original_amount::float AS "originalAmount", t.original_currency AS "originalCurrency",
             t.merchant_name AS "merchantName", t.merchant_category AS "merchantCategory",
             t.card_id AS "cardId", c.nickname AS "cardNickname", t.card_last4 AS "cardLast4",
             t.holder_id AS "holderId", h.name AS "holderName", t.department_id AS "departmentId", d.name AS "departmentName",
             t.created_at + make_interval(days => tn.receipt_deadline_days) AS "dueAt",
             r.id AS "receiptId", r.status AS "receiptStatus", r.match_score AS "matchScore", r.created_at AS "uploadedAt", r.review_note AS "reviewNote",
             CASE WHEN r.status IN ('AUTO_MATCHED', 'APPROVED') THEN 'ACCEPTED'
                  WHEN r.status = 'NEEDS_REVIEW' THEN 'IN_REVIEW'
                  WHEN now() > t.created_at + make_interval(days => tn.receipt_deadline_days) THEN 'OVERDUE'
                  WHEN r.status = 'REJECTED' THEN 'REJECTED'
                  ELSE 'MISSING' END AS state
        FROM card_transactions t
        JOIN tenants tn ON tn.id = t.tenant_id
        LEFT JOIN virtual_cards c ON c.id = t.card_id
        LEFT JOIN users h ON h.id = t.holder_id
        LEFT JOIN departments d ON d.id = t.department_id
        LEFT JOIN LATERAL (SELECT * FROM receipts x WHERE x.transaction_id = t.id ORDER BY x.created_at DESC LIMIT 1) r ON true
       WHERE t.tenant_id = $1 AND t.status = 'APPROVED' AND t.amount >= tn.receipt_required_above ${scope}`;
  }

  // ================= queries =================

  async list(user: AuthUser, state?: ReceiptState) {
    const params: unknown[] = [];
    const base = this.baseQuery(user, params);
    params.push(state ?? null);
    const rows: (ReceiptRow & Record<string, unknown>)[] = await this.dataSource.query(
      `SELECT * FROM (${base}) b WHERE ($${params.length}::text IS NULL OR state = $${params.length})
        ORDER BY ${STATE_ORDER}, "chargedAt" DESC LIMIT 300`,
      params,
    );
    const [settings] = await this.dataSource.query(
      'SELECT receipt_required_above::float AS "requiredAbove", receipt_deadline_days AS "deadlineDays" FROM tenants WHERE id = $1', [user.tenantId],
    );
    return { settings, rows: rows.map((r) => ({ ...r, actions: this.rowActions(user, r) })) };
  }

  /** One line per card holder: how many receipts are accepted, waiting, missing and overdue. */
  async compliance(user: AuthUser) {
    const params: unknown[] = [];
    const base = this.baseQuery(user, params);
    return this.dataSource.query(
      `SELECT "holderId", MAX("holderName") AS "holderName", MAX("departmentName") AS "departmentName",
              COUNT(*)::int AS required,
              COUNT(*) FILTER (WHERE state = 'ACCEPTED')::int AS accepted,
              COUNT(*) FILTER (WHERE state = 'IN_REVIEW')::int AS "inReview",
              COUNT(*) FILTER (WHERE state IN ('MISSING', 'REJECTED'))::int AS missing,
              COUNT(*) FILTER (WHERE state = 'OVERDUE')::int AS overdue,
              ROUND(100.0 * COUNT(*) FILTER (WHERE state = 'ACCEPTED') / COUNT(*))::int AS "compliancePercent"
         FROM (${base}) b
        GROUP BY "holderId"
        ORDER BY overdue DESC, missing DESC, "holderName"`,
      params,
    );
  }

  async detail(user: AuthUser, id: string) {
    const [r] = await this.dataSource.query(
      `SELECT r.id, r.status, r.file_name AS "fileName", r.mime_type AS "mimeType", r.size_bytes AS "sizeBytes",
              r.ocr_text AS "ocrText", r.ocr_confidence AS "ocrConfidence", r.ocr_amount::float AS "ocrAmount", r.ocr_date AS "ocrDate",
              r.match_score AS "matchScore", r.score_breakdown AS "scoreBreakdown",
              r.review_note AS "reviewNote", r.reviewed_at AS "reviewedAt", rv.name AS "reviewedBy",
              r.created_at AS "uploadedAt", up.name AS "uploadedBy",
              t.id AS "transactionId", t.created_at AS "chargedAt", t.amount::float AS amount, t.currency,
              t.original_amount::float AS "originalAmount", t.original_currency AS "originalCurrency", t.merchant_name AS "merchantName",
              t.card_last4 AS "cardLast4", c.nickname AS "cardNickname", t.holder_id AS "holderId", h.name AS "holderName",
              t.department_id AS "departmentId", d.name AS "departmentName"
         FROM receipts r
         JOIN card_transactions t ON t.id = r.transaction_id
         LEFT JOIN virtual_cards c ON c.id = t.card_id
         LEFT JOIN users h ON h.id = t.holder_id
         LEFT JOIN departments d ON d.id = t.department_id
         JOIN users up ON up.id = r.uploaded_by_id
         LEFT JOIN users rv ON rv.id = r.reviewed_by_id
        WHERE r.id = $1 AND r.tenant_id = $2`,
      [id, user.tenantId],
    );
    if (!r || !this.canSee(user, r)) throw new NotFoundException('Receipt not found');
    return {
      ...r,
      actions: {
        approve: r.status === ReceiptStatus.NEEDS_REVIEW && this.canReview(user, r),
        reject: [ReceiptStatus.NEEDS_REVIEW, ReceiptStatus.AUTO_MATCHED].includes(r.status) && this.canReview(user, r),
      },
    };
  }

  async file(user: AuthUser, id: string) {
    const r = await this.dataSource.getRepository(Receipt).createQueryBuilder('r').addSelect('r.data')
      .where('r.id = :id AND r.tenantId = :t', { id, t: user.tenantId }).getOne();
    if (!r) throw new NotFoundException('Receipt not found');
    const [tx] = await this.dataSource.query('SELECT holder_id AS "holderId", department_id AS "departmentId" FROM card_transactions WHERE id = $1', [r.transactionId]);
    if (!tx || !this.canSee(user, tx)) throw new NotFoundException('Receipt not found');
    return r;
  }

  // ================= commands =================

  /**
   * F14 upload + F15 OCR match. The OCR runs before the database transaction (it takes a moment),
   * then every rule is checked again inside the transaction with the charge row locked.
   */
  async upload(user: AuthUser, dto: UploadReceiptDto) {
    const data = Buffer.from(dto.dataBase64, 'base64');
    if (!data.length) throw new BadRequestException('The file is empty');
    if (data.length > MAX_RECEIPT_BYTES) throw new BadRequestException('The image must be at most 5 MB');
    if (!MAGIC[dto.mimeType]?.(data)) throw new BadRequestException(`The file is not a real ${dto.mimeType === 'image/png' ? 'PNG' : 'JPEG'} image`);
    const sha256 = createHash('sha256').update(data).digest('hex');

    await this.dataSource.transaction((m) => this.assertCanUpload(m, user, dto.transactionId, sha256));
    const ocr = await this.ocr.read(data).catch(() => ({ text: '', confidence: 0 }));

    return this.dataSource.transaction(async (m) => {
      const tx = await this.assertCanUpload(m, user, dto.transactionId, sha256);
      const breakdown = scoreReceipt({
        text: ocr.text,
        expectedAmounts: [tx.amount, ...(tx.originalAmount ? [tx.originalAmount] : [])],
        merchantName: tx.merchantName,
        chargeDate: tx.chargeDate,
      });
      const receipt = await m.save(m.create(Receipt, {
        tenantId: user.tenantId, transactionId: tx.id, uploadedById: user.userId,
        fileName: dto.fileName.trim(), mimeType: dto.mimeType, sizeBytes: data.length, data, sha256,
        status: breakdown.autoMatched ? ReceiptStatus.AUTO_MATCHED : ReceiptStatus.NEEDS_REVIEW,
        ocrText: ocr.text, ocrConfidence: ocr.confidence, ocrAmount: breakdown.amount.found, ocrDate: breakdown.date.found,
        matchScore: breakdown.total, scoreBreakdown: breakdown,
      }));
      await this.audit.log({
        tenantId: user.tenantId, actorId: user.userId, action: breakdown.autoMatched ? 'RECEIPT_AUTO_MATCHED' : 'RECEIPT_NEEDS_REVIEW',
        entityType: 'Receipt', entityId: receipt.id, details: { transactionId: tx.id, score: breakdown.total, merchant: tx.merchantName, amount: tx.amount },
      }, m);
      return receipt.id;
    }).then((id) => this.detail(user, id));
  }

  async approve(user: AuthUser, id: string, note?: string) {
    return this.review(user, id, 'approve', note);
  }

  async reject(user: AuthUser, id: string, note: string) {
    return this.review(user, id, 'reject', note);
  }

  private async review(user: AuthUser, id: string, action: 'approve' | 'reject', note?: string) {
    await this.dataSource.transaction(async (m) => {
      const r = await m.findOne(Receipt, { where: { id, tenantId: user.tenantId }, lock: { mode: 'pessimistic_write' } });
      if (!r) throw new NotFoundException('Receipt not found');
      const [tx] = await m.query('SELECT holder_id AS "holderId", department_id AS "departmentId", created_at AS "chargedAt" FROM card_transactions WHERE id = $1', [r.transactionId]);
      if (!this.canSee(user, tx)) throw new NotFoundException('Receipt not found');
      await this.assertMonthOpen(m, user.tenantId, tx.chargedAt);
      if (tx.holderId === user.userId) throw new ForbiddenException('You cannot review a receipt for your own card');
      if (!this.canReview(user, tx)) throw new ForbiddenException('Only the department manager or finance can review receipts');
      const allowed = action === 'approve' ? [ReceiptStatus.NEEDS_REVIEW] : [ReceiptStatus.NEEDS_REVIEW, ReceiptStatus.AUTO_MATCHED];
      if (!allowed.includes(r.status)) throw new BadRequestException(`Cannot ${action} a receipt that is ${r.status.replace('_', ' ').toLowerCase()}`);
      const from = r.status;
      r.status = action === 'approve' ? ReceiptStatus.APPROVED : ReceiptStatus.REJECTED;
      r.reviewedById = user.userId;
      r.reviewedAt = new Date();
      r.reviewNote = note?.trim() || null;
      await m.save(r);
      await this.audit.log({
        tenantId: user.tenantId, actorId: user.userId, action: action === 'approve' ? 'RECEIPT_APPROVED' : 'RECEIPT_REJECTED',
        entityType: 'Receipt', entityId: r.id, details: { from, note: r.reviewNote },
      }, m);
    });
    return this.detail(user, id);
  }

  // ================= used by the authorization chain (F8) =================

  /** Overdue receipts of a card holder: approved charges past the deadline with no accepted or waiting receipt. */
  async overdueFor(m: EntityManager, tenantId: string, holderId: string): Promise<{ count: number; oldest: { merchantName: string; amount: number; chargedAt: Date } | null }> {
    const rows = await m.query(
      `SELECT t.merchant_name AS "merchantName", t.amount::float AS amount, t.created_at AS "chargedAt", COUNT(*) OVER ()::int AS n
         FROM card_transactions t JOIN tenants tn ON tn.id = t.tenant_id
        WHERE t.tenant_id = $1 AND t.holder_id = $2 AND t.status = 'APPROVED' AND t.amount >= tn.receipt_required_above
          AND now() > t.created_at + make_interval(days => tn.receipt_deadline_days)
          AND NOT EXISTS (SELECT 1 FROM receipts r WHERE r.transaction_id = t.id AND r.status IN ('AUTO_MATCHED', 'NEEDS_REVIEW', 'APPROVED'))
        ORDER BY t.created_at ASC LIMIT 1`,
      [tenantId, holderId],
    );
    if (!rows.length) return { count: 0, oldest: null };
    return { count: rows[0].n, oldest: { merchantName: rows[0].merchantName, amount: rows[0].amount, chargedAt: rows[0].chargedAt } };
  }

  // ================= rules =================

  private async assertCanUpload(m: EntityManager, user: AuthUser, transactionId: string, sha256: string) {
    const [tx] = await m.query(
      `SELECT t.id, t.status, t.amount::float AS amount, t.original_amount::float AS "originalAmount", t.merchant_name AS "merchantName",
              t.holder_id AS "holderId", t.department_id AS "departmentId", tn.receipt_required_above::float AS "requiredAbove", t.created_at AS "chargedAt",
              to_char(t.created_at AT TIME ZONE tn.timezone, 'YYYY-MM-DD') AS "chargeDate"
         FROM card_transactions t JOIN tenants tn ON tn.id = t.tenant_id
        WHERE t.id = $1 AND t.tenant_id = $2
        FOR UPDATE OF t`,
      [transactionId, user.tenantId],
    );
    if (!tx || !this.canSee(user, tx)) throw new NotFoundException('Transaction not found');
    if (tx.holderId !== user.userId && !isFinance(user)) throw new ForbiddenException('Only the card holder (or finance) can upload the receipt');
    if (tx.status !== 'APPROVED') throw new BadRequestException('Only approved charges need a receipt');
    if (tx.amount < tx.requiredAbove) throw new BadRequestException(`Charges below ${tx.requiredAbove.toFixed(2)} do not need a receipt`);
    await this.assertMonthOpen(m, user.tenantId, tx.chargedAt);
    const current = await m.query(`SELECT status FROM receipts WHERE transaction_id = $1 AND status <> 'REJECTED' LIMIT 1`, [tx.id]);
    if (current.length) throw new ConflictException(`This charge already has a receipt (${String(current[0].status).replace('_', ' ').toLowerCase()})`);
    const [dup] = await m.query(
      `SELECT t.merchant_name AS "merchantName", t.amount::float AS amount
         FROM receipts r JOIN card_transactions t ON t.id = r.transaction_id
        WHERE r.tenant_id = $1 AND r.sha256 = $2 AND r.transaction_id <> $3 AND r.status <> 'REJECTED' LIMIT 1`,
      [user.tenantId, sha256, tx.id],
    );
    if (dup) throw new ConflictException(`This exact image is already the receipt for ${dup.merchantName} (${dup.amount.toFixed(2)}). One receipt cannot cover two charges.`);
    return tx as { id: string; amount: number; originalAmount: number | null; merchantName: string; chargeDate: string };
  }

  /** F19: receipts of a charge in a closed accounting month cannot change any more. */
  private async assertMonthOpen(m: EntityManager, tenantId: string, chargedAt: Date) {
    const closed = await this.accounting.isClosedAt(m, tenantId, chargedAt);
    if (closed) throw new ConflictException(`${closed} is closed in accounting (F19). Ask the Finance Admin to re-open it first.`);
  }

  private canSee(user: AuthUser, tx: { holderId: string; departmentId: string }) {
    if (isFinance(user)) return true;
    if (tx.holderId === user.userId) return true;
    return user.role === Role.DEPARTMENT_MANAGER && tx.departmentId === user.departmentId;
  }

  private canReview(user: AuthUser, tx: { holderId: string; departmentId: string }) {
    if (tx.holderId === user.userId) return false; // four-eyes rule
    return isFinance(user) || (user.role === Role.DEPARTMENT_MANAGER && tx.departmentId === user.departmentId);
  }

  private rowActions(user: AuthUser, r: ReceiptRow) {
    return {
      upload: [ReceiptState.MISSING, ReceiptState.OVERDUE, ReceiptState.REJECTED].includes(r.state) && (r.holderId === user.userId || isFinance(user)),
      review: r.receiptStatus === ReceiptStatus.NEEDS_REVIEW && this.canReview(user, r),
      view: r.receiptId !== null,
    };
  }
}
