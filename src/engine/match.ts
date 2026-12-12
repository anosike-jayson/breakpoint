import { streamOf, type Gap, type GapType, type Txn } from './types';

const HOUR = 3_600_000;

export interface MatchOptions {
  asOf: number;
  settlementMs: number;
  ledgerFrom: number;
  ledgerTo?: number;
  confirmed?: { ledgerId: string; payoutId: string }[];
}

export interface MatchResult {
  matched: number;
  gaps: Gap[];
  pending: Txn[];
  outOfRange: Txn[];
  suggestions: { ledgerId: string; payoutId: string }[];
  judgedAt: number[];
  judgedBy: Record<string, number[]>;
}

const byTime = (a: Txn, b: Txn) => a.at - b.at;

export function match(ledger: Txn[], payout: Txn[], o: MatchOptions): MatchResult {
  const out: MatchResult = { matched: 0, gaps: [], pending: [], outOfRange: [], suggestions: [], judgedAt: [], judgedBy: {} };

  const judged = (t: Txn) => {
    out.judgedAt.push(t.at);
    (out.judgedBy[streamOf(t)] ??= []).push(t.at);
  };
  const add = (type: GapType, l: Txn | undefined, p: Txn | undefined, impact: number, pattern = 'any') => {
    const t = (p ?? l)!;
    out.gaps.push({ type, provider: t.provider, currency: t.currency, ref: t.ref, at: t.at, impact, pattern, ledger: l, payout: p });
    judged(t);
  };
  const pair = (l: Txn, p: Txn) => {
    if (l.amount !== p.amount) {
      const x100 = l.amount === p.amount * 100 || p.amount === l.amount * 100;
      add('wrong_amount', l, p, Math.abs(l.amount - p.amount), x100 ? 'off by 100x' : 'varied');
    } else if (l.fee !== null && p.fee !== null && l.fee !== p.fee) {
      add('wrong_fee', l, p, Math.abs(l.fee - p.fee), p.fee > l.fee ? 'charged more' : 'charged less');
    } else {
      out.matched++;
      judged(p);
    }
  };

  const L = new Map(ledger.map((t) => [t.id, t]));
  const P = new Map(payout.map((t) => [t.id, t]));
  for (const c of o.confirmed ?? []) {
    const l = L.get(c.ledgerId), p = P.get(c.payoutId);
    if (!l || !p) continue;
    L.delete(l.id); P.delete(p.id);
    pair(l, p);
  }

  const groups = new Map<string, { l: Txn[]; p: Txn[] }>();
  const put = (t: Txn) => {
    const k = JSON.stringify([t.provider, t.currency, t.kind, t.ref]);
    let g = groups.get(k);
    if (!g) groups.set(k, (g = { l: [], p: [] }));
    (t.side === 'ledger' ? g.l : g.p).push(t);
  };
  L.forEach(put); P.forEach(put);

  for (const g of groups.values()) {
    g.l.sort(byTime); g.p.sort(byTime);
    let pairs = 0;
    const restL: Txn[] = [];
    for (const l of g.l) {
      const i = g.p.findIndex((p) => p.amount === l.amount);
      if (i < 0) { restL.push(l); continue; }
      pair(l, g.p.splice(i, 1)[0]!); pairs++;
    }
    const restP = g.p;
    while (restL.length && restP.length) { pair(restL.shift()!, restP.shift()!); pairs++; }

    let seenL = pairs, seenP = pairs;
    for (const l of restL) {
      if (l.kind === 'payment' && seenL++ > 0) add('duplicate', l, undefined, l.amount, 'in ledger');
      else if (l.at + o.settlementMs > o.asOf) out.pending.push(l);
      else add('missing_from_payout', l, undefined, l.amount, l.kind);
    }
    for (const p of restP) {
      if (p.kind === 'payment' && seenP++ > 0) add('duplicate', undefined, p, p.amount, 'in payout');
      else if (p.at < o.ledgerFrom || p.at > (o.ledgerTo ?? Infinity)) out.outOfRange.push(p);
      else add(p.kind === 'refund' ? 'refund_not_recorded' : 'missing_from_ledger', undefined, p, p.amount);
    }
  }

  const freeP = out.gaps.filter((g) => g.type === 'missing_from_ledger' || g.type === 'refund_not_recorded').map((g) => g.payout!);
  const freeL = [...out.gaps.filter((g) => g.type === 'missing_from_payout').map((g) => g.ledger!), ...out.pending];
  const index = new Map<string, Txn[]>();
  const ak = (t: Txn) => JSON.stringify([t.provider, t.currency, t.kind, t.amount]);
  for (const t of [...freeP, ...freeL]) index.set(ak(t), [...(index.get(ak(t)) ?? []), t]);
  const near = (t: Txn) => (index.get(ak(t)) ?? []).filter((u) => u.side !== t.side && Math.abs(u.at - t.at) <= HOUR);
  for (const l of freeL) {
    const c = near(l);
    if (c.length === 1 && near(c[0]!).length === 1) out.suggestions.push({ ledgerId: l.id, payoutId: c[0]!.id });
  }
  return out;
}
