import type { Cause, Release } from './types';

const HOUR = 3_600_000, DAY = 24 * HOUR;
const BEFORE = 7 * DAY, AFTER = 2 * DAY, MIN_BASELINE = 50, MIN_GAPS = 3;

export interface Candidate {
  release: Release;
  gapsBefore: number; txnsBefore: number;
  gapsAfter: number; txnsAfter: number;
  hoursToFirstGap: number;
}

export interface Ranking {
  verdict: 'likely' | 'several' | 'none';
  candidates: Candidate[];
}

export function rank(cause: Pick<Cause, 'startedAt'>, gapTimes: number[], judgedAt: number[], releases: Release[]): Ranking {
  const count = (xs: number[], from: number, to: number) => xs.filter((x) => x >= from && x < to).length;
  const rateAfter = (c: Candidate) => (c.txnsAfter ? c.gapsAfter / c.txnsAfter : 0);

  const candidates = releases
    .filter((r) => r.production && r.at <= cause.startedAt && cause.startedAt - r.at <= AFTER)
    .map((release): Candidate => ({
      release,
      gapsBefore: count(gapTimes, release.at - BEFORE, release.at),
      txnsBefore: count(judgedAt, release.at - BEFORE, release.at),
      gapsAfter: count(gapTimes, release.at, release.at + AFTER),
      txnsAfter: count(judgedAt, release.at, release.at + AFTER),
      hoursToFirstGap: (cause.startedAt - release.at) / HOUR,
    }))
    .filter((c) =>
      c.txnsBefore >= MIN_BASELINE && c.gapsAfter >= MIN_GAPS &&
      rateAfter(c) >= 3 * (c.gapsBefore / c.txnsBefore))
    .sort((a, b) => rateAfter(b) - rateAfter(a) || a.hoursToFirstGap - b.hoursToFirstGap);

  const [first, second] = candidates;
  if (!first) return { verdict: 'none', candidates };
  const tied = second && rateAfter(second) >= 0.9 * rateAfter(first);
  return { verdict: tied ? 'several' : 'likely', candidates };
}
