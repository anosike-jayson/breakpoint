import { invoke } from '@forge/bridge';
import type { GapType, Side, Txn } from '../../../src/engine';

export interface ImportedFile { id: string; side: Side; provider: string; name: string; rows: number; importedAt: number }
export interface Job { id: string; status: 'queued' | 'ready' | 'failed'; error: string | null }
export interface Run {
  id: string; asOf: number; compared: number; matched: number; gaps: number; pending: number; outOfRange: number;
  waitingFor: { provider: string; side: Side }[];
}
export interface CauseSummary {
  no: number; fingerprint: string; type: GapType; provider: string; currency: string; pattern: string;
  startedAt: number; lastAt: number; impact: number; gaps: number;
  case?: CaseLink | null;
}
export interface Fix { status: 'verified' | 'recurring' | 'waiting'; fixedAt: number; sampleDate: boolean; newGaps: number; checked: number; needed: number }
export interface CaseLink { issueId: string; key: string; status: string; doneAt: number | null; fix?: Fix | null }
export interface GapDetail {
  no: number; ref: string; at: number; impact: number;
  ledgerAmount: number | null; payoutAmount: number | null; ledgerFee: number | null; payoutFee: number | null;
}
export interface Overview {
  canImport: boolean; canDelete: boolean; files: ImportedFile[]; job: Job | null; run: Run | null; causes: CauseSummary[];
}

export async function call<T>(name: string, payload: Record<string, unknown> = {}): Promise<T> {
  const r = (await invoke(name, payload)) as unknown as { ok: true; data: T } | { ok: false; message: string };
  if (!r?.ok) throw new Error(r?.message ?? 'Something went wrong. Please try again.');
  return r.data;
}

const BATCH = 1_000;

export interface Upload { side: Side; provider: string; name: string; coversTo: number | null; txns: Txn[] }

export async function upload(files: Upload[], onProgress: (done: number) => void): Promise<void> {
  const total = files.reduce((n, f) => n + f.txns.length, 0);
  let done = 0;
  for (const f of files) {
    const rows = f.txns.map(({ ref, kind, currency, amount, fee, at }) => ({ ref, kind, currency, amount, fee, at }));
    const bytes = new TextEncoder().encode(JSON.stringify([rows, f.coversTo]));
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    const hash = [...digest].map((b) => b.toString(16).padStart(2, '0')).join('');
    const { id, alreadyImported } = await call<{ id: string; alreadyImported: boolean }>('startFile', {
      side: f.side, provider: f.provider, name: f.name, hash, rowCount: rows.length, coversTo: f.coversTo,
    });
    if (!alreadyImported) {
      for (let i = 0; i < rows.length; i += BATCH) {
        await call('addRows', { fileId: id, firstRow: i, txns: rows.slice(i, i + BATCH) });
        onProgress((done + Math.min(i + BATCH, rows.length)) / total);
      }
      await call('finishFile', { fileId: id });
    }
    done += rows.length;
    onProgress(done / total);
  }
  await call('match');
}
