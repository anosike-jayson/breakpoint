import api, { NeedsAuthenticationError, route } from '@forge/api';
import Resolver from '@forge/resolver';
import { caseForIssue, linkCases, openCase } from './cases';
import * as db from './db/store';
import type { Side } from './engine';
import { queueMatch } from './matchJob';
import { likelyRelease } from './releases';

type Permission = 'BROWSE_PROJECTS' | 'CREATE_ISSUES' | 'ADMINISTER_PROJECTS';
type Access = Record<Permission, boolean>;
type Call = { cloudId: string; spaceId: string; issueId: string; accountId: string; access: Access };

class UserError extends Error {}

async function accessTo(spaceId: string): Promise<Access> {
  const res = await api.asUser().requestJira(
    route`/rest/api/3/mypermissions?projectId=${spaceId}&permissions=BROWSE_PROJECTS,CREATE_ISSUES,ADMINISTER_PROJECTS`,
  );
  if (!res.ok) return { BROWSE_PROJECTS: false, CREATE_ISSUES: false, ADMINISTER_PROJECTS: false };
  const { permissions: p } = (await res.json()) as { permissions: Record<Permission, { havePermission: boolean } | undefined> };
  const has = (k: Permission) => p[k]?.havePermission === true;
  return { BROWSE_PROJECTS: has('BROWSE_PROJECTS'), CREATE_ISSUES: has('CREATE_ISSUES'), ADMINISTER_PROJECTS: has('ADMINISTER_PROJECTS') };
}

const definitions = new Resolver();

function define<P>(name: string, needs: Permission, run: (call: Call, payload: P) => Promise<unknown>) {
  definitions.define(name, async ({ payload, context }: { payload: P; context: Record<string, any> }) => {
    try {
      const spaceId = String(context.extension?.project?.id ?? '');
      if (!/^\d+$/.test(spaceId)) throw new UserError('Open Breakpoint from a Jira space.');
      const access = await accessTo(spaceId);
      if (!access.BROWSE_PROJECTS || !access[needs]) throw new UserError("You don't have permission to do that in this space.");
      return { ok: true, data: (await run({ cloudId: String(context.cloudId), spaceId, issueId: String(context.extension?.issue?.id ?? ''), accountId: String(context.accountId), access }, payload)) ?? null };
    } catch (e) {
      if (e instanceof NeedsAuthenticationError) throw e;
      console.error(name, e);
      const known = e instanceof UserError || (e instanceof Error && e.constructor === Error);
      return { ok: false, message: known ? (e as Error).message : 'Something went wrong. Please try again.' };
    }
  });
}

function checkTxn(t: db.NewTxn): db.NewTxn {
  const amount = (n: unknown) => Number.isSafeInteger(n) && (n as number) >= 0;
  const good =
    typeof t?.ref === 'string' && t.ref.length > 0 && (t.kind === 'payment' || t.kind === 'refund') &&
    /^[A-Z]{3}$/.test(t.currency) && amount(t.amount) && (t.fee === null || amount(t.fee)) && Number.isSafeInteger(t.at);
  if (!good) throw new UserError('Some rows in the file are not valid.');
  return { ref: t.ref, kind: t.kind, currency: t.currency, amount: t.amount, fee: t.fee, at: t.at };
}

define('overview', 'BROWSE_PROJECTS', async ({ spaceId, access }) => {
  const [files, job, latest] = await Promise.all([db.listFiles(spaceId), db.latestJob(spaceId), db.latestRun(spaceId)]);
  const causes = latest ? await linkCases(spaceId, await db.listCauses(spaceId, latest.id)) : [];
  const run = latest && { ...latest, judgedAt: undefined };
  return { canImport: access.CREATE_ISSUES, canDelete: access.ADMINISTER_PROJECTS, files, job, run, causes };
});

define<{ runId: string; cause: number; from: number }>('gaps', 'BROWSE_PROJECTS', ({ spaceId }, { runId, cause, from }) =>
  db.listGaps(spaceId, String(runId), Number(cause), Number(from), 50));

define<{ side: Side; provider: string; name: string; hash: string; rowCount: number; coversTo: number | null }>(
  'startFile', 'CREATE_ISSUES', ({ spaceId, accountId }, f) => {
    if (f.side !== 'ledger' && f.side !== 'payout') throw new UserError('That kind of file is not supported.');
    return db.startFile({
      spaceId, side: f.side, provider: String(f.provider), name: String(f.name), hash: String(f.hash),
      rowCount: f.rowCount, coversTo: f.coversTo ?? null, uploadedBy: accountId,
    });
  });

define<{ fileId: string; firstRow: number; txns: db.NewTxn[] }>('addRows', 'CREATE_ISSUES', ({ spaceId }, p) => {
  if (!Array.isArray(p.txns) || p.txns.length > 1_000) throw new UserError('Too many rows were sent at once.');
  return db.addRows(spaceId, String(p.fileId), p.firstRow, p.txns.map(checkTxn));
});

define<{ fileId: string }>('finishFile', 'CREATE_ISSUES', ({ spaceId }, p) => db.finishFile(spaceId, String(p.fileId)));

define<{ runId: string; cause: number }>('openCase', 'CREATE_ISSUES', ({ spaceId, accountId }, p) =>
  openCase(spaceId, accountId, String(p.runId), Number(p.cause)));

define('case', 'BROWSE_PROJECTS', ({ spaceId, issueId }) => caseForIssue(spaceId, issueId));

define<{ cause: number }>('release', 'BROWSE_PROJECTS', ({ cloudId, spaceId, issueId }, p) =>
  likelyRelease(cloudId, spaceId, issueId, Number(p.cause)));

define('match', 'CREATE_ISSUES', ({ spaceId }) => queueMatch(spaceId));

define('deleteData', 'ADMINISTER_PROJECTS', ({ spaceId }) => db.deleteSpaceData(spaceId));

export const resolver = definitions.getDefinitions();
