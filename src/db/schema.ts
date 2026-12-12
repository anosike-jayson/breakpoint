import { migrationRunner, sql } from '@forge/sql';

migrationRunner
  .enqueue('v001_files', `CREATE TABLE IF NOT EXISTS files (
    id CHAR(36) NOT NULL,
    space_id VARCHAR(32) NOT NULL,
    side VARCHAR(8) NOT NULL,
    provider VARCHAR(64) NOT NULL,
    name VARCHAR(255) NOT NULL,
    hash CHAR(64) NOT NULL,
    status VARCHAR(12) NOT NULL,
    row_count INT NOT NULL,
    uploaded_by VARCHAR(128) NOT NULL,
    created_at BIGINT NOT NULL,
    ready_at BIGINT NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uq_files_content (space_id, side, provider, hash),
    KEY ix_files_ready (space_id, status, ready_at)
  )`)
  .enqueue('v002_txns', `CREATE TABLE IF NOT EXISTS txns (
    file_id CHAR(36) NOT NULL,
    row_no INT NOT NULL,
    ref VARCHAR(191) NOT NULL,
    kind VARCHAR(8) NOT NULL,
    currency CHAR(3) NOT NULL,
    amount BIGINT NOT NULL,
    fee BIGINT NULL,
    at_ms BIGINT NOT NULL,
    PRIMARY KEY (file_id, row_no)
  )`)
  .enqueue('v003_runs', `CREATE TABLE IF NOT EXISTS runs (
    id CHAR(36) NOT NULL,
    space_id VARCHAR(32) NOT NULL,
    status VARCHAR(12) NOT NULL,
    started_at BIGINT NOT NULL,
    as_of BIGINT NOT NULL,
    compared INT NOT NULL,
    matched INT NOT NULL,
    gap_count INT NOT NULL,
    pending INT NOT NULL,
    out_of_range INT NOT NULL,
    waiting_for TEXT NOT NULL,
    judged_at MEDIUMTEXT NOT NULL,
    PRIMARY KEY (id),
    KEY ix_runs_latest (space_id, status, started_at)
  )`)
  .enqueue('v004_causes', `CREATE TABLE IF NOT EXISTS causes (
    run_id CHAR(36) NOT NULL,
    cause_no INT NOT NULL,
    fingerprint VARCHAR(255) NOT NULL,
    type VARCHAR(32) NOT NULL,
    provider VARCHAR(64) NOT NULL,
    currency CHAR(3) NOT NULL,
    pattern VARCHAR(32) NOT NULL,
    first_at BIGINT NOT NULL,
    last_at BIGINT NOT NULL,
    impact BIGINT NOT NULL,
    gap_count INT NOT NULL,
    PRIMARY KEY (run_id, cause_no)
  )`)
  .enqueue('v005_gaps', `CREATE TABLE IF NOT EXISTS gaps (
    run_id CHAR(36) NOT NULL,
    cause_no INT NOT NULL,
    gap_no INT NOT NULL,
    ref VARCHAR(191) NOT NULL,
    at_ms BIGINT NOT NULL,
    impact BIGINT NOT NULL,
    ledger_amount BIGINT NULL,
    payout_amount BIGINT NULL,
    ledger_fee BIGINT NULL,
    payout_fee BIGINT NULL,
    PRIMARY KEY (run_id, cause_no, gap_no)
  )`)
  .enqueue('v006_files_covers_to', 'ALTER TABLE files ADD COLUMN IF NOT EXISTS covers_to BIGINT NULL')
  .enqueue('v007_runs_error', 'ALTER TABLE runs ADD COLUMN IF NOT EXISTS error VARCHAR(500) NULL')
  .enqueue('v008_cases', `CREATE TABLE IF NOT EXISTS cases (
    id CHAR(36) NOT NULL,
    space_id VARCHAR(32) NOT NULL,
    issue_id VARCHAR(32) NULL,
    fingerprint VARCHAR(255) NOT NULL,
    first_at BIGINT NOT NULL,
    last_at BIGINT NOT NULL,
    created_by VARCHAR(128) NOT NULL,
    created_at BIGINT NOT NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uq_cases_cause (space_id, fingerprint, first_at)
  )`)
  .enqueue('v009_runs_judged_by', 'ALTER TABLE runs ADD COLUMN IF NOT EXISTS judged_by MEDIUMTEXT NULL');

async function pending(): Promise<boolean> {
  const { rows } = await sql.executeRaw<{ name: string }>('SELECT name FROM __migrations');
  const done = new Set(rows.map((r) => r.name));
  return migrationRunner.getEnqueued().some((m) => !done.has(m.name));
}

let ready: Promise<void> | undefined;

export function ensureSchema(): Promise<void> {
  ready ??= (async () => {
    if (await pending().catch(() => true)) await migrationRunner.run();
  })().catch((e) => {
    ready = undefined;
    throw e;
  });
  return ready;
}
