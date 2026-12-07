import { fingerprintOf, type Gap } from './types';

const MIN_TXNS = 50;

export type FixStatus = 'verified' | 'recurring' | 'waiting';

export function verify(fingerprint: string, fixedAt: number, gaps: Gap[], judgedAt: number[]) {
  const same = gaps.filter((g) => fingerprintOf(g) === fingerprint);
  const newGaps = same.filter((g) => g.at >= fixedAt).length;
  const txnsSinceFix = judgedAt.filter((t) => t >= fixedAt).length;
  const status: FixStatus = newGaps > 0 ? 'recurring' : txnsSinceFix >= MIN_TXNS ? 'verified' : 'waiting';
  return { status, newGaps, txnsSinceFix, stillOpen: same.length - newGaps };
}
