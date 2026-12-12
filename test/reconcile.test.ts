import { describe, expect, it } from 'vitest';
import { chunk, packTimes, unpackTimes } from '../src/db/codec';
import { currentTxns, normalize, reconcile, streamOfFingerprint, type Side, type Txn, type TxnFile } from '../src/engine';
import expected from '../samples/expected.json';
import * as S from '../samples/generate';

const T0 = Date.parse('2026-12-01T00:00:00Z');
const file = (id: string, side: Side, rows: [ref: string, at: number, more?: Partial<Txn>][]): TxnFile => ({
  id, side, provider: 'p',
  txns: rows.map(([ref, at, more], i) => ({
    id: `${id}:${i}`, side, provider: 'p', ref, kind: 'payment', currency: 'NGN', amount: 1000, fee: 15, at: T0 + at, ...more,
  })),
});
const refs = (files: TxnFile[]) => currentTxns(files).map((t) => t.ref).sort();

describe('combining files', () => {
  it('does not count the same rows twice', () => {
    const rows: [string, number][] = [['a', 0], ['b', 1], ['c', 2]];
    expect(refs([file('1', 'ledger', rows), file('2', 'ledger', rows)])).toEqual(['a', 'b', 'c']);
  });
  it('uses the newest file for the period it covers', () => {
    const old = file('1', 'ledger', [['a', 0], ['b', 1], ['c', 2], ['d', 3]]);
    const now = file('2', 'ledger', [['b', 1, { amount: 500 }], ['d', 3], ['e', 4]]);
    expect(refs([old, now])).toEqual(['a', 'b', 'd', 'e']);
    expect(currentTxns([old, now]).find((t) => t.ref === 'b')!.amount).toBe(500);
  });
  it('keeps other currencies, kinds and sides', () => {
    const first = file('1', 'ledger', [['usd', 1, { currency: 'USD' }], ['refund', 1, { kind: 'refund' }]]);
    expect(refs([first, file('2', 'payout', [['x', 1]]), file('3', 'ledger', [['n1', 0], ['n2', 2]])]))
      .toEqual(['n1', 'n2', 'refund', 'usd', 'x']);
  });
  it('waits until both files are there', () => {
    expect(reconcile([file('1', 'payout', [['a', 0]])])).toMatchObject({ causes: [], waitingFor: [{ provider: 'p', side: 'ledger' }] });
  });
  it('clears a gap when a later file fixes it', () => {
    const payout = file('1', 'payout', [['a', 0], ['b', 1], ['c', 2]]);
    const broken = file('2', 'ledger', [['a', 0], ['c', 2]]);
    const fixed = file('3', 'ledger', [['a', 0], ['b', 1], ['c', 2]]);
    expect(reconcile([payout, broken]).causes).toHaveLength(1);
    expect(reconcile([payout, broken, fixed])).toMatchObject({ causes: [], matched: 3 });
  });
  it('does not call later payouts missing when the ledger ends early', () => {
    const payout = file('1', 'payout', [['a', 0], ['b', 1], ['c', 5]]);
    const ledger = file('2', 'ledger', [['a', 0], ['b', 1]]);
    expect(reconcile([payout, ledger])).toMatchObject({ causes: [], outOfRange: 1 });
    expect(reconcile([payout, { ...ledger, coversTo: T0 + 9 }]).causes).toHaveLength(1);
  });
  it('keeps checked payments apart by provider and currency', () => {
    const of = (provider: string, side: Side, currency: string, n: number): TxnFile => ({
      id: `${provider}-${side}-${currency}`, side, provider,
      txns: Array.from({ length: n }, (_, i) => ({
        id: `${provider}-${side}-${currency}:${i}`, side, provider, ref: `${currency}${i}`, kind: 'payment' as const, currency, amount: 1000, fee: 15, at: T0 + i,
      })),
    });
    const r = reconcile([of('a', 'ledger', 'NGN', 3), of('a', 'payout', 'NGN', 3), of('a', 'ledger', 'USD', 2), of('a', 'payout', 'USD', 2), of('b', 'ledger', 'NGN', 4), of('b', 'payout', 'NGN', 4)]);
    expect(Object.fromEntries(Object.entries(r.judgedBy).map(([s, t]) => [s, t.length]))).toEqual({ 'a|NGN': 3, 'a|USD': 2, 'b|NGN': 4 });
    expect(r.judgedAt).toHaveLength(9);
    expect(streamOfFingerprint('wrong_fee|a|USD|charged more')).toBe('a|USD');
  });
  it('gives the expected sample numbers', () => {
    const f = S.firstImport();
    const of = (side: Side): TxnFile => ({ id: side, side, provider: S.PROVIDER, txns: normalize(f[side], S.MAPPING, side, S.PROVIDER).txns });
    const r = reconcile([of('ledger'), of('payout')]);
    const e = expected.first;
    expect({ compared: r.judgedAt.length, matched: r.matched, pending: r.pending }).toEqual({ compared: e.compared, matched: e.matched, pending: e.pending });
    expect(Object.fromEntries(r.causes.map((c) => [c.type, c.gaps.length]))).toEqual(e.causes);
  });
});

describe('saving', () => {
  it('packs times without losing any', () => {
    const times = [T0 + 5, T0, T0, T0 + 86_400_000];
    expect(unpackTimes(packTimes(times))).toEqual([...times].sort((a, b) => a - b));
    expect(unpackTimes(packTimes([]))).toEqual([]);
  });
  it('splits rows into batches', () => {
    expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
  });
});
