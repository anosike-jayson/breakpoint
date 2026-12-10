import { fingerprintOf, type Gap } from './types';

const MIN_TXNS = 50;

export type FixStatus = 'verified' | 'recurring' | 'waiting';

export const NEEDED_SINCE_FIX = MIN_TXNS;

export function fixStatus(fixedAt: number, newGaps: number, judgedAt: number[]) {
  const txnsSinceFix = judgedAt.filter((t) => t >= fixedAt).length;
  const status: FixStatus = newGaps > 0 ? 'recurring' : txnsSinceFix >= MIN_TXNS ? 'verified' : 'waiting';
  return { status, newGaps, txnsSinceFix };
}

export function verify(fingerprint: string, fixedAt: number, gaps: Gap[], judgedAt: number[]) {
  const same = gaps.filter((g) => fingerprintOf(g) === fingerprint);
  const newGaps = same.filter((g) => g.at >= fixedAt).length;
  return { ...fixStatus(fixedAt, newGaps, judgedAt), stillOpen: same.length - newGaps };
}
