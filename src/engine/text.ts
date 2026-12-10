import type { GapType } from './types';

export function money(minor: number, currency: string): string {
  const f = new Intl.NumberFormat('en', { style: 'currency', currency, currencyDisplay: 'code' });
  return f.format(minor / 10 ** (f.resolvedOptions().maximumFractionDigits ?? 2)).replace(/ /g, ' ');
}

export const count = (n: number) => n.toLocaleString('en');
export const plural = (n: number, one: string, many = `${one}s`) => `${count(n)} ${n === 1 ? one : many}`;
export const date = (t: number) =>
  new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
export const time = (t: number) =>
  `${new Date(t).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' })} UTC`;

export function maskRef(ref: string): string {
  const tail = ref.length > 8 ? ref.slice(-4) : '';
  return `••••${tail}`;
}

export function fixText(f: { status: 'verified' | 'recurring' | 'waiting'; fixedAt: number; sampleDate: boolean; newGaps: number; checked: number; needed: number }) {
  const on = `${date(f.fixedAt)}${f.sampleDate ? ' (sample fix date)' : ''}`;
  switch (f.status) {
    case 'verified': return { label: 'Verified', detail: `Fixed on ${on}. No new gaps in ${plural(f.checked, 'payment')} checked since.` };
    case 'recurring': return { label: 'Recurring', detail: `Marked fixed on ${on}, but ${plural(f.newGaps, 'new gap')} happened since.` };
    case 'waiting': return { label: 'Waiting to verify', detail: `Fixed on ${on}. ${count(f.checked)} of the ${count(f.needed)} payments needed to verify the fix have been checked. Import newer payouts.` };
  }
}

export function causeName(c: { type: GapType; pattern: string }): string {
  switch (c.type) {
    case 'missing_from_ledger': return 'Paid out, but missing from your ledger';
    case 'missing_from_payout': return c.pattern === 'refund' ? 'Refund in your ledger, but not in the payout' : 'In your ledger, but not paid out';
    case 'wrong_amount': return c.pattern === 'off by 100x' ? 'Amounts are off by 100 times' : "Amounts don't match";
    case 'wrong_fee': return c.pattern === 'charged more' ? 'Provider charged a higher fee' : 'Provider charged a lower fee';
    case 'duplicate': return c.pattern === 'in ledger' ? 'Recorded twice in your ledger' : 'Paid out twice';
    case 'refund_not_recorded': return 'Refund missing from your ledger';
  }
}
