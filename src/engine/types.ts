export type Side = 'ledger' | 'payout';
export type Kind = 'payment' | 'refund';

export interface Txn {
  id: string;
  side: Side;
  provider: string;
  ref: string;
  kind: Kind;
  currency: string;
  amount: number;
  fee: number | null;
  at: number;
}

export type GapType =
  | 'missing_from_ledger'
  | 'missing_from_payout'
  | 'wrong_amount'
  | 'wrong_fee'
  | 'duplicate'
  | 'refund_not_recorded';

export interface Gap {
  type: GapType;
  provider: string;
  currency: string;
  ref: string;
  at: number;
  impact: number;
  pattern: string;
  ledger?: Txn;
  payout?: Txn;
}

export interface Cause {
  id: string;
  fingerprint: string;
  type: GapType;
  provider: string;
  currency: string;
  pattern: string;
  startedAt: number;
  lastAt: number;
  impact: number;
  gaps: Gap[];
}

export interface Release {
  key: string;
  name: string;
  at: number;
  production: boolean;
  url?: string;
}

export const fingerprintOf = (g: Pick<Gap, 'type' | 'provider' | 'currency' | 'pattern'>) =>
  [g.type, g.provider, g.currency, g.pattern].join('|');

export const streamOf = (t: { provider: string; currency: string }) => `${t.provider}|${t.currency}`;

export const streamOfFingerprint = (fingerprint: string) => {
  const [, provider = '', currency = ''] = fingerprint.split('|');
  return streamOf({ provider, currency });
};
