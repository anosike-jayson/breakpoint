import { group } from './group';
import { match } from './match';
import type { Cause, Gap, Side, Txn } from './types';

const DAY = 86_400_000;

export interface TxnFile {
  id: string;
  side: Side;
  provider: string;
  coversTo?: number;
  txns: Txn[];
}

export interface Reconciliation {
  asOf: number;
  matched: number;
  pending: number;
  outOfRange: number;
  judgedAt: number[];
  judgedBy: Record<string, number[]>;
  causes: Cause[];
  waitingFor: { provider: string; side: Side }[];
}

export function currentTxns(filesOldestFirst: TxnFile[]): Txn[] {
  const covered = new Map<string, { from: number; to: number }[]>();
  const kept: Txn[] = [];
  for (const file of [...filesOldestFirst].reverse()) {
    const windows = new Map<string, { from: number; to: number }>();
    for (const t of file.txns) {
      const key = JSON.stringify([file.side, file.provider, t.currency, t.kind]);
      const w = windows.get(key);
      if (w) {
        w.from = Math.min(w.from, t.at);
        w.to = Math.max(w.to, t.at);
      } else windows.set(key, { from: t.at, to: t.at });
      if (!covered.get(key)?.some((c) => t.at >= c.from && t.at <= c.to)) kept.push(t);
    }
    for (const [key, w] of windows) covered.set(key, [...(covered.get(key) ?? []), w]);
  }
  return kept;
}

export function reconcile(filesOldestFirst: TxnFile[], settlementMs = DAY): Reconciliation {
  const out: Reconciliation = { asOf: 0, matched: 0, pending: 0, outOfRange: 0, judgedAt: [], judgedBy: {}, causes: [], waitingFor: [] };
  const providers = new Map<string, Record<Side, Txn[]>>();
  for (const t of currentTxns(filesOldestFirst)) {
    let p = providers.get(t.provider);
    if (!p) providers.set(t.provider, (p = { ledger: [], payout: [] }));
    p[t.side].push(t);
  }

  const endOf = (side: Side, provider: string, txns: Txn[]) => {
    const stated = filesOldestFirst.filter((f) => f.side === side && f.provider === provider).map((f) => f.coversTo ?? -Infinity);
    return Math.max(...stated, txns.reduce((max, t) => Math.max(max, t.at), -Infinity));
  };

  let gaps: Gap[] = [];
  for (const [provider, { ledger, payout }] of providers) {
    if (!ledger.length || !payout.length) {
      out.waitingFor.push({ provider, side: ledger.length ? 'payout' : 'ledger' });
      continue;
    }
    const asOf = endOf('payout', provider, payout);
    const ledgerTo = endOf('ledger', provider, ledger);
    const ledgerFrom = ledger.reduce((min, t) => Math.min(min, t.at), Infinity);
    const m = match(ledger, payout, { asOf, settlementMs, ledgerFrom, ledgerTo });
    out.asOf = Math.max(out.asOf, asOf);
    out.matched += m.matched;
    out.pending += m.pending.length;
    out.outOfRange += m.outOfRange.length;
    out.judgedAt = out.judgedAt.concat(m.judgedAt);
    for (const [stream, times] of Object.entries(m.judgedBy)) out.judgedBy[stream] = (out.judgedBy[stream] ?? []).concat(times);
    gaps = gaps.concat(m.gaps);
  }
  out.judgedAt.sort((a, b) => a - b);
  for (const times of Object.values(out.judgedBy)) times.sort((a, b) => a - b);
  out.causes = group(gaps);
  return out;
}
