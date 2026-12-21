/**
 * F15 – OCR Receipt Matching: the scoring rules.
 * A pure function (no database, no OCR engine), so it is easy to test and to explain:
 *
 *   amount    50 points   the receipt's total equals the charge (in BDT or the merchant's currency)
 *   merchant  30 points   the merchant name appears on the receipt
 *   date      20 points   a date on the receipt is the charge date (±2 days gives half)
 *
 * A receipt is AUTO-MATCHED when the total is at least 80 AND the amount matched;
 * otherwise a manager reviews it. The breakdown is stored so the View can show why.
 */

export const AUTO_MATCH_THRESHOLD = 80;
export const MIN_AMOUNT_SCORE_FOR_AUTO = 40;

export interface MatchInput {
  text: string;
  /** Amounts the receipt may show: the BDT amount, and the original foreign amount for FX charges. */
  expectedAmounts: number[];
  merchantName: string;
  /** Charge date as YYYY-MM-DD in the company timezone. */
  chargeDate: string;
}

export interface ScorePart { score: number; max: number; note: string }
export interface ScoreBreakdown {
  amount: ScorePart & { found: number | null };
  merchant: ScorePart;
  date: ScorePart & { found: string | null };
  total: number;
  threshold: number;
  autoMatched: boolean;
}

const TOTAL_LINE = /(grand\s*total|total|amount\s*due|amount\s*paid|balance\s*due|paid)/i;
// 12,500.00 · 12500.00 · 12500 · 2,626.05 · 21.00
const NUMBER = /(?<![\d.,A-Za-z])(\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)(?![\d,]*\d)/g;

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

export function parseAmounts(line: string): number[] {
  const out: number[] = [];
  for (const m of line.matchAll(NUMBER)) {
    const n = Number(m[1].replace(/,/g, ''));
    if (Number.isFinite(n) && n > 0) out.push(n);
  }
  return out;
}

/** Finds dates written as 2026-12-18, 18/12/2026, 18-12-2026, 18.12.2026, 18 Dec 2026, Dec 18, 2026. Returns YYYY-MM-DD. */
export function parseDates(text: string): string[] {
  const found: string[] = [];
  const pad = (n: number) => String(n).padStart(2, '0');
  const push = (y: number, mo: number, d: number) => {
    if (y >= 2000 && y <= 2100 && mo >= 1 && mo <= 12 && d >= 1 && d <= 31) found.push(`${y}-${pad(mo)}-${pad(d)}`);
  };
  for (const m of text.matchAll(/\b(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\b/g)) push(+m[1], +m[2], +m[3]);
  for (const m of text.matchAll(/\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})\b/g)) push(+m[3], +m[2], +m[1]); // day first (Bangladesh/UK style)
  for (const m of text.matchAll(/\b(\d{1,2})[\s-]+([A-Za-z]{3})[A-Za-z]*[\s-,]+(\d{4})\b/g)) push(+m[3], MONTHS.indexOf(m[2].toLowerCase()) + 1, +m[1]);
  for (const m of text.matchAll(/\b([A-Za-z]{3})[A-Za-z]*\s+(\d{1,2}),?\s+(\d{4})\b/g)) push(+m[3], MONTHS.indexOf(m[1].toLowerCase()) + 1, +m[2]);
  return [...new Set(found)];
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/** Edit distance, used so one misread letter ("Flgma") still counts as the merchant. */
function distance(a: string, b: string): number {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return dp[a.length][b.length];
}

const daysBetween = (a: string, b: string) => Math.round(Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000);
const fmt = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function scoreReceipt(input: MatchInput): ScoreBreakdown {
  const lines = input.text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const same = (x: number) => input.expectedAmounts.some((e) => Math.abs(x - e) < 0.005);
  const near = (x: number) => input.expectedAmounts.some((e) => Math.abs(x - e) <= e * 0.01);

  // ---- amount (50) ----
  const totalLineAmounts = lines.filter((l) => TOTAL_LINE.test(l)).flatMap(parseAmounts);
  const allAmounts = lines.flatMap(parseAmounts);
  const expectedText = input.expectedAmounts.map(fmt).join(' or ');
  let amount: ScoreBreakdown['amount'];
  if (totalLineAmounts.some(same)) amount = { score: 50, max: 50, found: totalLineAmounts.find(same)!, note: `Total matches the charge (${expectedText})` };
  else if (allAmounts.some(same)) amount = { score: 40, max: 50, found: allAmounts.find(same)!, note: 'The charged amount appears on the receipt, but not on a "total" line' };
  else if (totalLineAmounts.some(near)) amount = { score: 25, max: 50, found: totalLineAmounts.find(near)!, note: 'Total is within 1% of the charge (rounding or a small fee?)' };
  else {
    const shown = totalLineAmounts.length ? Math.max(...totalLineAmounts) : null;
    amount = { score: 0, max: 50, found: shown, note: shown !== null ? `Total on the receipt is ${fmt(shown)}, the charge was ${expectedText}` : 'No total amount could be read' };
  }

  // ---- merchant (30) ----
  const text = norm(input.text);
  const merchant = norm(input.merchantName);
  const words = input.text.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 3);
  const merchantWords = input.merchantName.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 3);
  let merchantPart: ScorePart;
  if (merchant && text.includes(merchant)) merchantPart = { score: 30, max: 30, note: `"${input.merchantName}" appears on the receipt` };
  else if (merchant.length >= 5 && words.some((w) => distance(w, merchant) <= 1)) merchantPart = { score: 25, max: 30, note: `"${input.merchantName}" appears with one misread letter` };
  else if (merchantWords.some((mw) => words.includes(mw))) merchantPart = { score: 15, max: 30, note: `Part of "${input.merchantName}" appears on the receipt` };
  else merchantPart = { score: 0, max: 30, note: `"${input.merchantName}" was not found on the receipt` };

  // ---- date (20) ----
  const dates = parseDates(input.text);
  const closest = dates.sort((a, b) => daysBetween(a, input.chargeDate) - daysBetween(b, input.chargeDate))[0] ?? null;
  let date: ScoreBreakdown['date'];
  if (!closest) date = { score: 0, max: 20, found: null, note: 'No date could be read' };
  else if (closest === input.chargeDate) date = { score: 20, max: 20, found: closest, note: 'Same day as the charge' };
  else if (daysBetween(closest, input.chargeDate) <= 2) date = { score: 10, max: 20, found: closest, note: `${daysBetween(closest, input.chargeDate)} day(s) from the charge date ${input.chargeDate}` };
  else date = { score: 0, max: 20, found: closest, note: `Receipt date ${closest} is far from the charge date ${input.chargeDate}` };

  const total = amount.score + merchantPart.score + date.score;
  return {
    amount, merchant: merchantPart, date, total, threshold: AUTO_MATCH_THRESHOLD,
    autoMatched: total >= AUTO_MATCH_THRESHOLD && amount.score >= MIN_AMOUNT_SCORE_FOR_AUTO,
  };
}
