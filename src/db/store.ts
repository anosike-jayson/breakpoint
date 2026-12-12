import { randomUUID } from 'node:crypto';
import { sql } from '@forge/sql';
import { MAX_ROWS, type GapType, type Reconciliation, type Side, type Txn, type TxnFile } from '../engine';
import { chunk, packTimes, unpackTimes } from './codec';
import { ensureSchema } from './schema';

const WRITE_ROWS = 500;
const READ_ROWS = 5_000;
export const MAX_SPACE_ROWS = 80_000;

export type NewTxn = Pick<Txn, 'ref' | 'kind' | 'currency' | 'amount' | 'fee' | 'at'>;

export interface NewFile {
  spaceId: string;
  side: Side;
  provider: string;
  name: string;
  hash: string;
  rowCount: number;
  coversTo: number | null;
  uploadedBy: string;
}

interface FileRow {
  id: string;
  side: Side;
  provider: string;
  name: string;
  status: 'uploading' | 'ready';
  row_count: number;
  ready_at: string | null;
  covers_to: string | null;
}

type Value = string | number | null;

async function read<T>(query: string, ...params: Value[]): Promise<T[]> {
  await ensureSchema();
  return (await sql.prepare<T>(query).bindParams(...params).execute()).rows as T[];
}

async function write(query: string, ...params: Value[]): Promise<void> {
  await ensureSchema();
  await sql.prepare(query).bindParams(...params).execute();
}

async function insert(table: string, columns: string[], rows: Value[][], suffix = ''): Promise<void> {
  const one = `(${columns.map(() => '?').join(',')})`;
  for (const part of chunk(rows, WRITE_ROWS)) {
    await write(
      `INSERT INTO ${table} (${columns.join(',')}) VALUES ${part.map(() => one).join(',')} ${suffix}`,
      ...part.flat(),
    );
  }
}

async function getFile(spaceId: string, fileId: string): Promise<FileRow> {
  const [file] = await read<FileRow>('SELECT * FROM files WHERE id = ? AND space_id = ?', fileId, spaceId);
  if (!file) throw new Error('That file is not in this space.');
  return file;
}

export async function startFile(f: NewFile): Promise<{ id: string; alreadyImported: boolean }> {
  if (!/^[0-9a-f]{64}$/.test(f.hash)) throw new Error('The file hash is not valid.');
  if (!Number.isInteger(f.rowCount) || f.rowCount < 1 || f.rowCount > MAX_ROWS) {
    throw new Error(`A file needs between 1 and ${MAX_ROWS} rows.`);
  }
  if (f.coversTo !== null && !Number.isSafeInteger(f.coversTo)) throw new Error('The end date is not valid.');
  if (!f.provider.trim() || f.provider.length > 64) throw new Error('The provider name must be 1 to 64 characters.');
  const provider = f.provider.trim();
  await write(
    `INSERT INTO files (id, space_id, side, provider, name, hash, status, row_count, uploaded_by, created_at, covers_to)
     VALUES (?, ?, ?, ?, ?, ?, 'uploading', ?, ?, ?, ?) ON DUPLICATE KEY UPDATE id = id`,
    randomUUID(), f.spaceId, f.side, provider, f.name.slice(0, 255), f.hash, f.rowCount, f.uploadedBy, Date.now(), f.coversTo,
  );
  const [file] = await read<FileRow>(
    'SELECT * FROM files WHERE space_id = ? AND side = ? AND provider = ? AND hash = ?', f.spaceId, f.side, provider, f.hash,
  );
  if (!file) throw new Error('The file could not be saved.');
  return { id: file.id, alreadyImported: file.status === 'ready' };
}

export async function addRows(spaceId: string, fileId: string, firstRow: number, txns: NewTxn[]): Promise<void> {
  const file = await getFile(spaceId, fileId);
  if (file.status !== 'uploading') throw new Error('That file has already been imported.');
  if (!Number.isInteger(firstRow) || firstRow < 0 || firstRow + txns.length > file.row_count) {
    throw new Error('Those rows are outside the file.');
  }
  for (const t of txns) if (t.ref.length > 191) throw new Error('A payment reference is longer than 191 characters.');
  await insert(
    'txns',
    ['file_id', 'row_no', 'ref', 'kind', 'currency', 'amount', 'fee', 'at_ms'],
    txns.map((t, i) => [fileId, firstRow + i, t.ref, t.kind, t.currency, t.amount, t.fee, t.at]),
    `ON DUPLICATE KEY UPDATE ref = VALUES(ref), kind = VALUES(kind), currency = VALUES(currency),
     amount = VALUES(amount), fee = VALUES(fee), at_ms = VALUES(at_ms)`,
  );
}

export async function finishFile(spaceId: string, fileId: string): Promise<void> {
  const file = await getFile(spaceId, fileId);
  if (file.status === 'ready') return;
  const [saved] = await read<{ n: number | string }>('SELECT COUNT(*) AS n FROM txns WHERE file_id = ?', fileId);
  if (Number(saved?.n) !== file.row_count) throw new Error(`Only ${saved?.n} of ${file.row_count} rows were saved.`);
  await write(`UPDATE files SET status = 'ready', ready_at = ? WHERE id = ? AND status = 'uploading'`, Date.now(), fileId);
}

async function readyFiles(spaceId: string): Promise<FileRow[]> {
  return read<FileRow>(`SELECT * FROM files WHERE space_id = ? AND status = 'ready' ORDER BY ready_at, id`, spaceId);
}

export async function listFiles(spaceId: string) {
  return (await readyFiles(spaceId)).map((f) => ({
    id: f.id, side: f.side, provider: f.provider, name: f.name, rows: f.row_count, importedAt: Number(f.ready_at),
  }));
}

type TxnRow = { row_no: number; ref: string; kind: Txn['kind']; currency: string; amount: string; fee: string | null; at_ms: string };

export async function loadFiles(spaceId: string): Promise<TxnFile[]> {
  const files = await readyFiles(spaceId);
  const total = files.reduce((n, f) => n + f.row_count, 0);
  if (total > MAX_SPACE_ROWS) {
    throw new Error(
      `This space has ${total.toLocaleString('en')} payments imported, and Breakpoint can match up to ${MAX_SPACE_ROWS.toLocaleString('en')}. Delete all data and import fewer weeks at a time.`,
    );
  }
  const out: TxnFile[] = [];
  for (const f of files) {
    const txns: Txn[] = [];
    for (let from = 0; from < f.row_count; from += READ_ROWS) {
      const rows = await read<TxnRow>(
        `SELECT row_no, ref, kind, currency, amount, fee, at_ms FROM txns
         WHERE file_id = ? AND row_no >= ? AND row_no < ? ORDER BY row_no`,
        f.id, from, from + READ_ROWS,
      );
      for (const r of rows) {
        txns.push({
          id: `${f.id}:${r.row_no}`, side: f.side, provider: f.provider, ref: r.ref, kind: r.kind, currency: r.currency,
          amount: Number(r.amount), fee: r.fee === null ? null : Number(r.fee), at: Number(r.at_ms),
        });
      }
    }
    if (txns.length !== f.row_count) throw new Error(`Only ${txns.length} of ${f.row_count} rows of ${f.name} could be read.`);
    out.push({ id: f.id, side: f.side, provider: f.provider, coversTo: f.covers_to === null ? undefined : Number(f.covers_to), txns });
  }
  return out;
}

export async function beginRun(spaceId: string): Promise<string> {
  const id = randomUUID();
  await write(
    `INSERT INTO runs (id, space_id, status, started_at, as_of, compared, matched, gap_count, pending, out_of_range, waiting_for, judged_at)
     VALUES (?, ?, 'queued', ?, 0, 0, 0, 0, 0, 0, '[]', '')`,
    id, spaceId, Date.now(),
  );
  return id;
}

export async function failRun(spaceId: string, id: string, message: string): Promise<void> {
  await write(`UPDATE runs SET status = 'failed', error = ? WHERE id = ? AND space_id = ?`, message.slice(0, 500), id, spaceId);
}

export async function completeRun(spaceId: string, id: string, r: Reconciliation): Promise<void> {
  const [run] = await read<{ started_at: string }>('SELECT started_at FROM runs WHERE id = ? AND space_id = ?', id, spaceId);
  if (!run) return;
  await write('DELETE FROM gaps WHERE run_id = ?', id);
  await write('DELETE FROM causes WHERE run_id = ?', id);
  await insert(
    'causes',
    ['run_id', 'cause_no', 'fingerprint', 'type', 'provider', 'currency', 'pattern', 'first_at', 'last_at', 'impact', 'gap_count'],
    r.causes.map((c, i) => [id, i, c.fingerprint, c.type, c.provider, c.currency, c.pattern, c.startedAt, c.lastAt, c.impact, c.gaps.length]),
  );
  await insert(
    'gaps',
    ['run_id', 'cause_no', 'gap_no', 'ref', 'at_ms', 'impact', 'ledger_amount', 'payout_amount', 'ledger_fee', 'payout_fee'],
    r.causes.flatMap((c, i) => c.gaps.map((g, j): Value[] => [
      id, i, j, g.ref, g.at, g.impact,
      g.ledger?.amount ?? null, g.payout?.amount ?? null, g.ledger?.fee ?? null, g.payout?.fee ?? null,
    ])),
  );
  const gapCount = r.causes.reduce((n, c) => n + c.gaps.length, 0);
  await write(
    `UPDATE runs SET status = 'ready', error = NULL, as_of = ?, compared = ?, matched = ?, gap_count = ?, pending = ?,
     out_of_range = ?, waiting_for = ?, judged_at = ?, judged_by = ? WHERE id = ?`,
    r.asOf, r.judgedAt.length, r.matched, gapCount, r.pending, r.outOfRange, JSON.stringify(r.waitingFor), packTimes(r.judgedAt),
    JSON.stringify(Object.fromEntries(Object.entries(r.judgedBy).map(([s, t]) => [s, packTimes(t)]))), id,
  );
  await deleteRuns(await read<{ id: string }>('SELECT id FROM runs WHERE space_id = ? AND started_at < ?', spaceId, Number(run.started_at)));
}

export async function latestJob(spaceId: string) {
  const [r] = await read<{ id: string; status: 'queued' | 'ready' | 'failed'; started_at: string; error: string | null }>(
    'SELECT id, status, started_at, error FROM runs WHERE space_id = ? ORDER BY started_at DESC, id DESC LIMIT 1', spaceId,
  );
  if (!r) return null;
  const stuck = r.status === 'queued' && Date.now() - Number(r.started_at) > 10 * 60_000;
  return { id: r.id, status: stuck ? ('failed' as const) : r.status, error: stuck ? 'Matching took too long.' : r.error };
}

async function deleteRuns(runs: { id: string }[]): Promise<void> {
  for (const { id } of runs) {
    await write('DELETE FROM gaps WHERE run_id = ?', id);
    await write('DELETE FROM causes WHERE run_id = ?', id);
    await write('DELETE FROM runs WHERE id = ?', id);
  }
}

type RunRow = Record<'id' | 'as_of' | 'waiting_for' | 'judged_at', string> & { judged_by: string | null } &
  Record<'compared' | 'matched' | 'gap_count' | 'pending' | 'out_of_range', number>;

export async function latestRun(spaceId: string) {
  const [r] = await read<RunRow>(
    `SELECT * FROM runs WHERE space_id = ? AND status = 'ready' ORDER BY started_at DESC, id DESC LIMIT 1`, spaceId,
  );
  if (!r) return null;
  return {
    id: r.id, asOf: Number(r.as_of), compared: r.compared, matched: r.matched, gaps: r.gap_count, pending: r.pending,
    outOfRange: r.out_of_range, waitingFor: JSON.parse(r.waiting_for) as Reconciliation['waitingFor'],
    judgedAt: unpackTimes(r.judged_at),
    judgedBy: r.judged_by
      ? Object.fromEntries(Object.entries(JSON.parse(r.judged_by) as Record<string, string>).map(([s, t]) => [s, unpackTimes(t)]))
      : null,
  };
}

type CauseRow = { type: GapType } & Record<'fingerprint' | 'provider' | 'currency' | 'pattern' | 'first_at' | 'last_at' | 'impact', string> &
  Record<'cause_no' | 'gap_count', number>;

export async function listCauses(spaceId: string, runId: string) {
  const rows = await read<CauseRow>(
    `SELECT c.* FROM causes c JOIN runs r ON r.id = c.run_id WHERE r.space_id = ? AND r.id = ? ORDER BY c.cause_no`, spaceId, runId,
  );
  return rows.map((c) => ({
    no: c.cause_no, fingerprint: c.fingerprint, type: c.type, provider: c.provider, currency: c.currency, pattern: c.pattern,
    startedAt: Number(c.first_at), lastAt: Number(c.last_at), impact: Number(c.impact), gaps: c.gap_count,
  }));
}

type GapRow = Record<'ref' | 'at_ms' | 'impact', string> &
  Record<'ledger_amount' | 'payout_amount' | 'ledger_fee' | 'payout_fee', string | null> & { gap_no: number };

export async function listGaps(spaceId: string, runId: string, causeNo: number, from = 0, count = 100) {
  const rows = await read<GapRow>(
    `SELECT g.* FROM gaps g JOIN runs r ON r.id = g.run_id
     WHERE r.space_id = ? AND g.run_id = ? AND g.cause_no = ? AND g.gap_no >= ? AND g.gap_no < ? ORDER BY g.gap_no`,
    spaceId, runId, causeNo, from, from + count,
  );
  const num = (v: string | null) => (v === null ? null : Number(v));
  return rows.map((g) => ({
    no: g.gap_no, ref: g.ref, at: Number(g.at_ms), impact: Number(g.impact),
    ledgerAmount: num(g.ledger_amount), payoutAmount: num(g.payout_amount), ledgerFee: num(g.ledger_fee), payoutFee: num(g.payout_fee),
  }));
}

export async function gapTimes(spaceId: string, runId: string, causeNo: number): Promise<number[]> {
  const rows = await read<{ at_ms: string }>(
    'SELECT g.at_ms FROM gaps g JOIN runs r ON r.id = g.run_id WHERE r.space_id = ? AND g.run_id = ? AND g.cause_no = ?',
    spaceId, runId, causeNo,
  );
  return rows.map((g) => Number(g.at_ms));
}

export async function gapsSince(spaceId: string, runId: string, fingerprint: string, since: number): Promise<number> {
  const [row] = await read<{ n: number | string }>(
    `SELECT COUNT(*) AS n FROM gaps g
     JOIN causes c ON c.run_id = g.run_id AND c.cause_no = g.cause_no
     JOIN runs r ON r.id = g.run_id
     WHERE r.space_id = ? AND g.run_id = ? AND c.fingerprint = ? AND g.at_ms >= ?`,
    spaceId, runId, fingerprint, since,
  );
  return Number(row?.n ?? 0);
}

export interface Case {
  id: string;
  issueId: string | null;
  fingerprint: string;
  firstAt: number;
  lastAt: number;
  createdAt: number;
}

export async function listCases(spaceId: string): Promise<Case[]> {
  const rows = await read<Record<'id' | 'fingerprint' | 'first_at' | 'last_at' | 'created_at', string> & { issue_id: string | null }>(
    'SELECT * FROM cases WHERE space_id = ? ORDER BY created_at DESC', spaceId,
  );
  return rows.map((c) => ({
    id: c.id, issueId: c.issue_id, fingerprint: c.fingerprint,
    firstAt: Number(c.first_at), lastAt: Number(c.last_at), createdAt: Number(c.created_at),
  }));
}

export async function reserveCase(
  spaceId: string, accountId: string, cause: { fingerprint: string; startedAt: number; lastAt: number },
): Promise<string | null> {
  const id = randomUUID();
  await write(
    `INSERT INTO cases (id, space_id, fingerprint, first_at, last_at, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE id = id`,
    id, spaceId, cause.fingerprint, cause.startedAt, cause.lastAt, accountId, Date.now(),
  );
  const [mine] = await read<{ id: string }>('SELECT id FROM cases WHERE id = ?', id);
  return mine ? id : null;
}

export async function attachIssue(caseId: string, issueId: string): Promise<void> {
  await write('UPDATE cases SET issue_id = ? WHERE id = ?', issueId, caseId);
}

export async function deleteCase(caseId: string): Promise<void> {
  await write('DELETE FROM cases WHERE id = ?', caseId);
}

export async function deleteSpaceData(spaceId: string): Promise<void> {
  await write('DELETE FROM cases WHERE space_id = ?', spaceId);
  await deleteRuns(await read<{ id: string }>('SELECT id FROM runs WHERE space_id = ?', spaceId));
  for (const { id } of await read<{ id: string }>('SELECT id FROM files WHERE space_id = ?', spaceId)) {
    await write('DELETE FROM txns WHERE file_id = ?', id);
    await write('DELETE FROM files WHERE id = ?', id);
  }
}
