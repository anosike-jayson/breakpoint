import type { Mapping, Release } from '../src/engine';

const MIN = 60_000, DAY = 86_400_000;
export const RELEASE_AT = Date.parse('2026-12-07T13:25:13Z');
export const START = RELEASE_AT - 11 * DAY - 9 * 60 * MIN;
export const FIXED_AT = START + 14 * DAY;
export const PROVIDER = 'Sample Pay';
export const MAPPING: Mapping = {
  ref: 'reference', amount: 'amount', fee: 'fee', currency: 'currency', kind: 'type', at: 'paid_at', unit: 'major',
};

type Row = Record<string, string>;
const money = (minor: number) => `${Math.floor(minor / 100)}.${String(minor % 100).padStart(2, '0')}`;
const row = (reference: string, type: string, amount: number, fee: number, at: number): Row => ({
  reference, type, amount: money(amount), fee: money(fee), currency: 'NGN', paid_at: new Date(at).toISOString(),
});
function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const spread = (n: number, k: number) => new Set(Array.from({ length: k }, (_, i) => Math.floor(((i + 0.5) * n) / k)));

function base(count: number, from: number, days: number, prefix: string, seed: number) {
  const r = rng(seed);
  return Array.from({ length: count }, (_, i) => {
    const amount = 50_000 + Math.floor(r() * 4_950_000);
    return {
      ref: `${prefix}${String(i + 1).padStart(5, '0')}`,
      kind: i % 40 === 20 ? 'refund' : 'payment',
      amount, fee: Math.floor((amount * 15) / 1000),
      at: from + Math.floor(((i + r() * 0.9) * days * DAY) / count),
    };
  });
}

export function firstImport() {
  const all = base(1994, START, 14, 'SP-A', 7);
  const pick = (f: (t: (typeof all)[number]) => boolean, k: number) => {
    const pool = all.filter(f);
    return new Set([...spread(pool.length, k)].map((i) => pool[i]!.ref));
  };
  const lost = pick((t) => t.kind === 'payment' && t.at >= RELEASE_AT + 20 * MIN && t.at < RELEASE_AT + 2 * DAY, 38);
  const clean = (t: (typeof all)[number]) => t.kind === 'payment' && t.at < RELEASE_AT;
  const fee = pick((t) => clean(t), 12);
  const dup = pick((t) => clean(t) && !fee.has(t.ref), 6);
  const refund = pick((t) => t.kind === 'refund', 4);

  const ledger: Row[] = [], payout: Row[] = [];
  for (const t of all) {
    payout.push(row(t.ref, t.kind, t.amount, fee.has(t.ref) ? t.fee + 5_000 : t.fee, t.at));
    if (lost.has(t.ref) || refund.has(t.ref)) continue;
    ledger.push(row(t.ref, t.kind, t.amount, t.fee, t.at));
    if (dup.has(t.ref)) ledger.push(row(t.ref, t.kind, t.amount, t.fee, t.at + 2 * MIN));
  }
  return { ledger, payout };
}

export function secondImport(broken = false) {
  const all = base(700, FIXED_AT, 7, 'SP-B', 11);
  const payments = all.filter((t) => t.kind === 'payment');
  const lost = new Set(broken ? [...spread(payments.length, 9)].map((i) => payments[i]!.ref) : []);
  const payout = all.map((t) => row(t.ref, t.kind, t.amount, t.fee, t.at));
  return { ledger: payout.filter((r) => !lost.has(r.reference!)), payout };
}

export const releases: Release[] = [
  { key: 'PAY-198', name: 'Sample: new receipt emails', at: START + 4 * DAY, production: true },
  { key: 'PAY-209', name: 'Sample: faster balance lookup', at: RELEASE_AT - 36 * 60 * MIN, production: true },
  { key: 'PAY-214', name: 'Sample: move payment webhooks to the new queue', at: RELEASE_AT, production: true },
  { key: 'PAY-216', name: 'Sample: queue retry tuning', at: RELEASE_AT + 5 * MIN, production: false },
  { key: 'PAY-219', name: 'Sample: dashboard colours', at: RELEASE_AT + DAY, production: true },
];
