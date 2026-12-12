import type { Kind, Side, Txn } from './types';

export const MAX_ROWS = 20_000;

export interface Mapping {
  ref: string;
  amount: string;
  currency: string;
  at: string;
  fee?: string;
  kind?: string;
  unit: 'major' | 'minor';
  refundValues?: string[];
}

export interface RowError { row: number; message: string }

export function exponentOf(currency: string): number {
  return new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2;
}

export function parseMoney(raw: string, exponent: number, unit: 'major' | 'minor'): number {
  const s = raw.trim();
  const m = /^(-?)(\d+|\d{1,3}(?:,\d{3})+)(?:\.(\d+))?$/.exec(s);
  if (!m) throw new Error(`"${raw}" isn't an amount`);
  const whole = m[2]!.replace(/,/g, '');
  const frac = (m[3] ?? '').replace(/0+$/, '');
  const places = unit === 'major' ? exponent : 0;
  if (frac.length > places) throw new Error(`"${raw}" has too many decimal places`);
  const n = Number(whole + frac.padEnd(places, '0'));
  if (!Number.isSafeInteger(n)) throw new Error(`"${raw}" is too large`);
  return m[1] && n !== 0 ? -n : n;
}

export function parseDate(raw: string): number {
  const m = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2})(:\d{2}(?:\.\d+)?)?\s*(Z|[+-]\d{2}:?\d{2})?)?$/.exec(raw.trim());
  if (!m) throw new Error(`"${raw}" isn't a date like 2026-12-07 14:30`);
  const day = new Date(`${m[1]}T00:00:00Z`);
  if (Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== m[1]) throw new Error(`"${raw}" isn't a real date`);
  const zone = (m[4] ?? 'Z').replace(/^([+-]\d{2})(\d{2})$/, '$1:$2');
  const t = Date.parse(`${m[1]}T${m[2] ?? '00:00'}${m[3] ?? ':00'}${zone}`);
  if (Number.isNaN(t)) throw new Error(`"${raw}" isn't a real time`);
  return t;
}

export function normalize(rows: Record<string, string>[], map: Mapping, side: Side, provider: string) {
  if (rows.length > MAX_ROWS) {
    throw new Error(`This file has ${rows.length.toLocaleString('en')} rows, and the limit is ${MAX_ROWS.toLocaleString('en')}. Split it into smaller files, for example one per week.`);
  }
  const txns: Txn[] = [];
  const errors: RowError[] = [];
  const refunds = new Set((map.refundValues ?? ['refund']).map((v) => v.toLowerCase()));
  rows.forEach((r, i) => {
    try {
      const ref = (r[map.ref] ?? '').trim();
      if (!ref) throw new Error('No reference');
      const currency = (r[map.currency] ?? '').trim().toUpperCase();
      if (!/^[A-Z]{3}$/.test(currency)) throw new Error(`"${currency}" isn't a currency code`);
      const exp = exponentOf(currency);
      const raw = parseMoney(r[map.amount] ?? '', exp, map.unit);
      const feeCell = map.fee ? (r[map.fee] ?? '').trim() : '';
      const kind: Kind =
        raw < 0 || (map.kind && refunds.has((r[map.kind] ?? '').trim().toLowerCase())) ? 'refund' : 'payment';
      txns.push({
        id: `${side}:${i}`, side, provider, ref, kind, currency,
        amount: Math.abs(raw),
        fee: feeCell ? Math.abs(parseMoney(feeCell, exp, map.unit)) : null,
        at: parseDate(r[map.at] ?? ''),
      });
    } catch (e) {
      errors.push({ row: i + 2, message: (e as Error).message });
    }
  });
  return { txns, errors };
}
