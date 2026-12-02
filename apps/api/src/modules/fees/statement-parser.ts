import { parse as parseCsv } from 'csv-parse/sync';
import ExcelJS from 'exceljs';
import type { StatementMapping } from '@school/shared';

/**
 * Reads a bank / wallet statement (CSV or Excel .xlsx) into a header row and data rows.
 * Statements usually start with a few lines of account details, so the table's header row is found by its column names.
 */
export type Sheet = { headers: string[]; rows: Record<string, string>[] };
export type Txn = { rowNo: number; date: string; description: string; reference: string | null; amount: number };

const norm = (h: string) => h.toLowerCase().replace(/[^a-z0-9/]+/g, ' ').trim();

const DATE_WORDS = ['transaction date', 'txn date', 'tran date', 'trans date', 'posting date', 'post date', 'booking date', 'date', 'value date', 'date time', 'transaction date time'];
const DESC_WORDS = ['description', 'narration', 'particulars', 'details', 'transaction details', 'transaction description', 'remarks', 'memo', 'narrative', 'purpose'];
const REF_WORDS = ['reference', 'reference no', 'ref', 'ref no', 'cheque no', 'chq no', 'cheque', 'instrument no', 'transaction id', 'trx id', 'tid', 'rrn', 'stan', 'ref number'];
const TYPE_WORDS = ['dr/cr', 'cr/dr', 'type', 'drcr', 'crdr', 'debit/credit', 'transaction type', 'txn type'];

const isCredit = (h: string) =>
  !/debit|card|balance/.test(h) && (/credit|deposit|money in|paid in|received/.test(h) || h === 'cr' || h === 'cr amount');
const isDebit = (h: string) => !/credit|balance/.test(h) && (/debit|withdraw|money out|paid out/.test(h) || h === 'dr' || h === 'dr amount');
const isAmount = (h: string) => /amount/.test(h) && !/balance/.test(h) && !isCredit(h) && !isDebit(h);

const pick = (headers: string[], words: string[]) => {
  const n = headers.map(norm);
  for (const w of words) {
    const i = n.indexOf(w);
    if (i >= 0) return headers[i];
  }
  for (const w of words) {
    const i = n.findIndex((h) => h.includes(w));
    if (i >= 0) return headers[i];
  }
  return undefined;
};

export function detectMapping(headers: string[]): StatementMapping {
  const n = headers.map(norm);
  const credit = headers[n.findIndex(isCredit)];
  const debit = headers[n.findIndex(isDebit)];
  const amount = credit ? undefined : headers[n.findIndex(isAmount)];
  const m: StatementMapping = {
    date: pick(headers, DATE_WORDS),
    description: pick(headers, DESC_WORDS),
    reference: pick(headers, REF_WORDS),
    credit,
    debit,
    amount,
    type: amount ? pick(headers, TYPE_WORDS) : undefined,
  };
  for (const k of Object.keys(m) as (keyof StatementMapping)[]) if (!m[k]) delete m[k];
  return m;
}

const headerScore = (cells: string[]) => {
  const n = cells.map(norm).filter(Boolean);
  let s = 0;
  if (n.some((h) => DATE_WORDS.includes(h) || h.includes('date'))) s += 2;
  if (n.some((h) => isCredit(h) || isAmount(h))) s += 2;
  if (n.some((h) => DESC_WORDS.some((w) => h.includes(w)))) s += 1;
  if (n.some(isDebit)) s += 1;
  return s;
};

function toTable(matrix: string[][]): Sheet {
  const limit = Math.min(matrix.length, 40);
  let hi = -1;
  for (let i = 0; i < limit; i++) {
    if (headerScore(matrix[i]) >= 4) {
      hi = i;
      break;
    }
  }
  if (hi < 0) hi = matrix.findIndex((r) => r.filter((c) => c.trim()).length >= 3);
  if (hi < 0) return { headers: [], rows: [] };
  const seen = new Map<string, number>();
  const headers = matrix[hi].map((h, i) => {
    let name = h.trim() || `Column ${i + 1}`;
    const c = seen.get(name) ?? 0;
    seen.set(name, c + 1);
    if (c) name = `${name} (${c + 1})`;
    return name;
  });
  const rows = matrix
    .slice(hi + 1)
    .filter((r) => r.some((c) => c.trim()))
    .map((r) => Object.fromEntries(headers.map((h, i) => [h, (r[i] ?? '').trim()])));
  return { headers, rows };
}

const cellText = (v: ExcelJS.CellValue): string => {
  if (v == null) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'object') {
    if ('richText' in v) return v.richText.map((t) => t.text).join('');
    if ('result' in v) return cellText(v.result as ExcelJS.CellValue);
    if ('text' in v) return String((v as any).text);
    return '';
  }
  return String(v);
};

export async function readSheet(buffer: Buffer, fileName: string): Promise<Sheet> {
  const lower = fileName.toLowerCase();
  const isZip = buffer.length > 4 && buffer[0] === 0x50 && buffer[1] === 0x4b; // .xlsx files are zip archives
  if (lower.endsWith('.xls') && !isZip) throw new Error('Old Excel (.xls) files cannot be read. In Excel use File → Save As → "Excel Workbook (.xlsx)" or CSV.');
  if (lower.endsWith('.pdf')) throw new Error('PDF statements cannot be read. Download the statement as Excel or CSV from your bank’s internet banking.');
  if (isZip || lower.endsWith('.xlsx')) {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer as any);
    const ws = wb.worksheets.find((w) => w.actualRowCount > 0);
    if (!ws) return { headers: [], rows: [] };
    const matrix: string[][] = [];
    ws.eachRow({ includeEmpty: false }, (row) => {
      const vals: string[] = [];
      row.eachCell({ includeEmpty: true }, (cell, col) => (vals[col - 1] = cellText(cell.value)));
      matrix.push(Array.from(vals, (x) => x ?? ''));
    });
    return toTable(matrix);
  }
  const text = buffer.toString('utf8');
  const delimiter = (text.split('\n').slice(0, 20).join('\n').match(/\t/g)?.length ?? 0) > 5 ? '\t' : text.includes(';') && !text.includes(',') ? ';' : ',';
  const matrix = parseCsv(buffer, { relax_column_count: true, skip_empty_lines: true, bom: true, delimiter, relax_quotes: true }) as string[][];
  return toTable(matrix);
}

const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
const iso = (y: number, m: number, d: number) => {
  if (y < 100) y += 2000;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return dt.toISOString().slice(0, 10);
};

/** Pakistani statements are day-first (05/12/2026 = 5 December). */
export function parseDate(raw: string): string | null {
  const s = raw.trim();
  if (!s) return null;
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (m) return iso(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})\b/);
  if (m) return iso(+m[3], +m[2], +m[1]);
  m = s.match(/^(\d{1,2})[-/.\s]([A-Za-z]{3,9})[-/.,\s]+(\d{2,4})\b/);
  if (m && MONTHS[m[2].slice(0, 3).toLowerCase()]) return iso(+m[3], MONTHS[m[2].slice(0, 3).toLowerCase()], +m[1]);
  m = s.match(/^([A-Za-z]{3,9})[-/.\s]+(\d{1,2}),?[-/.\s]+(\d{2,4})\b/);
  if (m && MONTHS[m[1].slice(0, 3).toLowerCase()]) return iso(+m[3], MONTHS[m[1].slice(0, 3).toLowerCase()], +m[2]);
  if (/^\d{5}(\.\d+)?$/.test(s)) {
    // Excel serial date
    const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(Number(s)) * 86_400_000);
    return d.toISOString().slice(0, 10);
  }
  return null;
}

/** Returns paisa (can be negative), or null if the cell is not a number. */
export function parseAmount(raw: string): number | null {
  let s = raw.trim();
  if (!s || s === '-' || s === '—') return null;
  let sign = 1;
  if (/^\(.*\)$/.test(s)) {
    sign = -1;
    s = s.slice(1, -1);
  }
  if (/\bdr\.?$/i.test(s)) sign = -1;
  s = s.replace(/pkr|rs\.?|\bcr\.?$|\bdr\.?$|,|\s/gi, '');
  if (s.startsWith('-')) {
    sign *= -1;
    s = s.slice(1);
  }
  s = s.replace(/^\+/, '');
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  return sign * Math.round(Number(s) * 100);
}

const CREDIT_TYPE = /^(cr|c|credit|deposit|received|receive|in|incoming|money in)\b/i;

/** Turns sheet rows into incoming (credit) transactions. Debits and unreadable rows are skipped and counted. */
export function extractCredits(sheet: Sheet, m: StatementMapping) {
  const txns: Txn[] = [];
  let skipped = 0;
  let debits = 0;
  sheet.rows.forEach((r, i) => {
    const date = parseDate(r[m.date!] ?? '');
    let amount: number | null = null;
    if (m.credit) {
      const c = parseAmount(r[m.credit] ?? '');
      if (c && c > 0) amount = c;
      else if (m.debit && (parseAmount(r[m.debit] ?? '') ?? 0) !== 0) return void debits++;
    } else if (m.amount) {
      const a = parseAmount(r[m.amount] ?? '');
      if (a != null) {
        if (m.type) {
          if (CREDIT_TYPE.test((r[m.type] ?? '').trim())) amount = Math.abs(a);
          else if (a !== 0) return void debits++;
        } else if (a > 0) amount = a;
        else if (a < 0) return void debits++;
      }
    }
    if (!date || !amount) return void skipped++;
    txns.push({
      rowNo: i + 1,
      date,
      description: [m.description ? r[m.description] : ''].join('').replace(/\s+/g, ' ').trim().slice(0, 500),
      reference: m.reference ? (r[m.reference] || '').trim().slice(0, 100) || null : null,
      amount,
    });
  });
  return { txns, skipped, debits };
}
