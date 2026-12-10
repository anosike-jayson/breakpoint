import { describe, expect, it } from 'vitest';
import { group, match, normalize, parseDate, parseMoney, rank, totals, verify, type Kind, type Release, type Side, type Txn } from '../src/engine';
import expected from '../samples/expected.json';
import * as S from '../samples/generate';

const DAY = 86_400_000, T0 = Date.parse('2026-12-01T00:00:00Z');
let n = 0;
const tx = (side: Side, ref: string, o: Partial<Txn> = {}): Txn => ({
  id: `${side}:${n++}`, side, provider: 'p', ref, kind: 'payment' as Kind, currency: 'NGN', amount: 1000, fee: 15, at: T0, ...o,
});
const opts = { asOf: T0 + 10 * DAY, settlementMs: DAY, ledgerFrom: 0 };
const types = (l: Txn[], p: Txn[], o = {}) => match(l, p, { ...opts, ...o }).gaps.map((g) => g.type);

describe('reading files', () => {
  it('parses money exactly', () => {
    expect(parseMoney('0.29', 2, 'major')).toBe(29);
    expect(parseMoney('1,234,567.5', 2, 'major')).toBe(123456750);
    expect(parseMoney('500', 0, 'major')).toBe(500);
    expect(parseMoney('125050', 2, 'minor')).toBe(125050);
    expect(parseMoney('-3.10', 2, 'major')).toBe(-310);
    for (const bad of ['', 'abc', '1.234', '1,23', '12,50', '1e3']) expect(() => parseMoney(bad, 2, 'major')).toThrow();
  });
  it('refuses ambiguous or impossible dates', () => {
    expect(parseDate('2026-12-01 10:00:00')).toBe(T0 + 36e6);
    expect(parseDate('2026-12-01T01:00:00+0100')).toBe(T0);
    for (const bad of ['03/04/2026', '2026-02-30', '2026-12-01 25:00', '']) expect(() => parseDate(bad)).toThrow();
  });
  it('reports bad rows with their line number', () => {
    const r = { reference: 'a', amount: '10', fee: '', currency: 'ngn', type: 'payment', paid_at: '2026-12-01' };
    const out = normalize([r, { ...r, amount: 'x' }, { ...r, amount: '-5' }], S.MAPPING, 'ledger', 'p');
    expect(out.txns.map((t) => [t.kind, t.amount, t.fee])).toEqual([['payment', 1000, null], ['refund', 500, null]]);
    expect(out.errors.map((e) => e.row)).toEqual([3]);
  });
});

describe('matching', () => {
  it('finds each kind of gap', () => {
    expect(types([tx('ledger', 'a')], [tx('payout', 'a')])).toEqual([]);
    expect(types([], [tx('payout', 'a')])).toEqual(['missing_from_ledger']);
    expect(types([tx('ledger', 'a')], [])).toEqual(['missing_from_payout']);
    expect(types([tx('ledger', 'a')], [tx('payout', 'a', { amount: 900 })])).toEqual(['wrong_amount']);
    expect(types([tx('ledger', 'a')], [tx('payout', 'a', { fee: 20 })])).toEqual(['wrong_fee']);
    expect(types([tx('ledger', 'a'), tx('ledger', 'a')], [tx('payout', 'a')])).toEqual(['duplicate']);
    expect(types([], [tx('payout', 'a', { kind: 'refund' })])).toEqual(['refund_not_recorded']);
  });
  it('spots amounts off by 100x', () => {
    expect(match([tx('ledger', 'a')], [tx('payout', 'a', { amount: 100000 })], opts).gaps[0]!.pattern).toBe('off by 100x');
  });
  it('ignores a fee the file does not give', () => {
    expect(types([tx('ledger', 'a', { fee: null })], [tx('payout', 'a')])).toEqual([]);
  });
  it('lines up several partial refunds on one reference', () => {
    const r = (s: Side, amount: number) => tx(s, 'a', { kind: 'refund', amount });
    expect(types([r('ledger', 300), r('ledger', 200)], [r('payout', 200), r('payout', 300)])).toEqual([]);
    expect(types([r('ledger', 300)], [r('payout', 300), r('payout', 300)])).toEqual(['refund_not_recorded']);
  });
  it('waits for the settlement window', () => {
    const m = match([tx('ledger', 'a')], [], { ...opts, asOf: T0 + DAY / 2 });
    expect([m.pending.length, m.gaps.length]).toEqual([1, 0]);
    expect(types([tx('ledger', 'a')], [], { asOf: T0 + DAY })).toEqual(['missing_from_payout']);
  });
  it('does not blame the ledger for payments before it starts', () => {
    expect(match([], [tx('payout', 'a')], { ...opts, ledgerFrom: T0 + 1 }).outOfRange).toHaveLength(1);
  });
  it('never adds currencies together', () => {
    const m = match([], [tx('payout', 'a'), tx('payout', 'b', { currency: 'USD' })], opts);
    expect(totals(m.gaps)).toEqual({ NGN: 1000, USD: 1000 });
    expect(group(m.gaps)).toHaveLength(2);
  });
  it('suggests a match only when there is one choice, and waits for a person', () => {
    const l = tx('ledger', 'x'), p = tx('payout', 'y', { at: T0 + 60000 });
    const m = match([l], [p], opts);
    expect(m.suggestions).toEqual([{ ledgerId: l.id, payoutId: p.id }]);
    expect(m.gaps).toHaveLength(2);
    expect(match([l], [p], { ...opts, confirmed: m.suggestions })).toMatchObject({ matched: 1, gaps: [] });
    expect(match([l], [p, tx('payout', 'z')], opts).suggestions).toEqual([]);
  });
});

function run(files: { ledger: Record<string, string>[]; payout: Record<string, string>[] }) {
  const l = normalize(files.ledger, S.MAPPING, 'ledger', S.PROVIDER), p = normalize(files.payout, S.MAPPING, 'payout', S.PROVIDER);
  expect([...l.errors, ...p.errors]).toEqual([]);
  return match(l.txns, p.txns, {
    asOf: Math.max(...p.txns.map((t) => t.at)) + 2 * DAY, settlementMs: DAY, ledgerFrom: Math.min(...l.txns.map((t) => t.at)) - DAY,
  });
}

describe('sample data', () => {
  const m = run(S.firstImport()), causes = group(m.gaps), top = causes[0]!;
  const ranked = (rel: Release[]) => rank(top, top.gaps.map((g) => g.at), m.judgedAt, rel);

  it('gives exactly the expected numbers', () => {
    const e = expected.first;
    expect({ compared: m.judgedAt.length, matched: m.matched, gaps: m.gaps.length, pending: m.pending.length })
      .toEqual({ compared: e.compared, matched: e.matched, gaps: e.gaps, pending: e.pending });
    expect(causes).toHaveLength(4);
    expect(Object.fromEntries(causes.map((c) => [c.type, c.gaps.length]))).toEqual(e.causes);
  });
  it('names the right release, with the evidence', () => {
    const r = ranked(S.releases);
    expect(r.verdict).toBe('likely');
    expect(r.candidates[0]!).toMatchObject({
      release: { key: expected.first.likelyRelease }, gapsBefore: expected.first.gapsBefore, gapsAfter: expected.first.gapsAfter,
    });
  });
  it('admits when no release explains it, or several could', () => {
    expect(ranked([]).verdict).toBe('none');
    expect(ranked(S.releases.filter((r) => r.key === 'PAY-198' || !r.production)).verdict).toBe('none');
    expect(ranked([...S.releases, { key: 'X', name: 'x', at: S.RELEASE_AT + 60000, production: true }]).verdict).toBe('several');
  });
  it('confirms the fix, or says it came back', () => {
    const ok = run(S.secondImport()), bad = run(S.secondImport(true));
    const check = (x: typeof ok) => verify(top.fingerprint, S.FIXED_AT, x.gaps, x.judgedAt);
    expect(check(ok).status).toBe(expected.afterFix.missing_from_ledger);
    expect(check(bad)).toMatchObject({ status: 'recurring', newGaps: 9 });
    expect(verify(top.fingerprint, S.FIXED_AT, [], []).status).toBe('waiting');
  });
  it('reports old gaps as still open after a fix', () => {
    expect(verify(top.fingerprint, S.FIXED_AT, m.gaps, m.judgedAt).stillOpen).toBe(38);
  });
});

it('handles 20,000 rows a side quickly', () => {
  const mk = (s: Side) => Array.from({ length: 20000 }, (_, i) => tx(s, s === 'ledger' || i % 50 ? `r${i}` : `q${i}`, { at: T0 + i * 1000, amount: 1000 + (i % 7) }));
  const l = mk('ledger'), p = mk('payout'), t = Date.now();
  expect(match(l, p, opts).matched).toBe(19600);
  expect(Date.now() - t).toBeLessThan(3000);
});

describe('masking references', () => {
  it('keeps only the last 4 characters of long references', async () => {
    const { maskRef } = await import('../src/engine');
    expect(maskRef('PSK_2026_000123456')).toBe('••••3456');
    expect(maskRef('ref12345')).toBe('••••');
    expect(maskRef('')).toBe('••••');
  });
});

describe('fix checks', () => {
  it('waits for enough payments, then verifies, unless gaps came back', async () => {
    const { fixStatus, fixText } = await import('../src/engine');
    const after = (n: number) => Array.from({ length: n }, (_, i) => S.FIXED_AT + i);
    expect(fixStatus(S.FIXED_AT, 0, after(49)).status).toBe('waiting');
    expect(fixStatus(S.FIXED_AT, 0, [S.FIXED_AT - 1, ...after(50)])).toEqual({ status: 'verified', newGaps: 0, txnsSinceFix: 50 });
    expect(fixStatus(S.FIXED_AT, 2, after(10)).status).toBe('recurring');
    const fix = { fixedAt: S.FIXED_AT, sampleDate: true, newGaps: 0, checked: 700, needed: 50 };
    expect(fixText({ ...fix, status: 'verified' })).toEqual({
      label: 'Verified', detail: 'Fixed on 10 Dec 2026 (sample fix date). No new gaps in 700 payments checked since.',
    });
    expect(fixText({ ...fix, status: 'recurring', newGaps: 1 }).detail).toContain('1 new gap happened since');
  });
});
