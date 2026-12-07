import { fingerprintOf, type Cause, type Gap } from './types';

const DAY = 86_400_000;

export function group(gaps: Gap[], quietMs = 5 * DAY): Cause[] {
  const buckets = new Map<string, Gap[]>();
  for (const g of gaps) {
    const f = fingerprintOf(g);
    const b = buckets.get(f);
    if (b) b.push(g); else buckets.set(f, [g]);
  }
  const causes: Cause[] = [];
  for (const [fingerprint, list] of buckets) {
    list.sort((a, b) => a.at - b.at);
    let cur: Cause | undefined;
    for (const g of list) {
      if (!cur || g.at - cur.lastAt > quietMs) {
        cur = {
          id: `${fingerprint}@${g.at}`, fingerprint, type: g.type, provider: g.provider, currency: g.currency,
          pattern: g.pattern, startedAt: g.at, lastAt: g.at, impact: 0, gaps: [],
        };
        causes.push(cur);
      }
      cur.gaps.push(g); cur.lastAt = g.at; cur.impact += g.impact;
    }
  }
  return causes.sort((a, b) => b.gaps.length - a.gaps.length);
}

export function totals(gaps: Gap[]): Record<string, number> {
  const t: Record<string, number> = {};
  for (const g of gaps) t[g.currency] = (t[g.currency] ?? 0) + g.impact;
  return t;
}
