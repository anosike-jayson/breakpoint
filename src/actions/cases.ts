import api, { NeedsAuthenticationError, route } from '@forge/api';
import { space, UserError, workItem } from '../access';
import { caseForIssue, linkCases, type CauseSummary } from '../cases';
import * as db from '../db/store';
import { causeName, date, fixText, money, maskRef, time } from '../engine';
import { likelyRelease } from '../releases';

type Context = { installContext?: string };
type Where = { jira?: { issueKey?: string; projectKey?: string } };
type Input<T> = T & { context?: Where };

const MAX_GAPS = 50;
const MAX_FINDING = 2_000;

async function respond(name: string, run: () => Promise<Record<string, unknown>>) {
  try {
    return { ok: true, ...(await run()) };
  } catch (e) {
    if (e instanceof NeedsAuthenticationError) throw e;
    console.error(name, e);
    const known = e instanceof UserError || (e instanceof Error && e.constructor === Error);
    return { ok: false, message: known ? (e as Error).message : 'Something went wrong. Please try again.' };
  }
}

const itemKey = (p: Input<{ workItemKey?: string }>) => p.workItemKey || p.context?.jira?.issueKey;
const spaceKey = (p: Input<{ spaceKey?: string }>) => p.spaceKey || p.context?.jira?.projectKey;

function describeCause(c: CauseSummary) {
  return {
    cause: c.no,
    problem: causeName(c),
    provider: c.provider,
    payments: c.gaps,
    difference: money(c.impact, c.currency),
    firstSeen: date(c.startedAt),
    lastSeen: date(c.lastAt),
  };
}

async function openCase(key: string | undefined, needs?: 'ADD_COMMENTS') {
  const item = await workItem(key, needs);
  const kase = await caseForIssue(item.spaceId, item.issueId);
  if (!kase) throw new UserError(`${item.key} isn't a Breakpoint case.`);
  return { item, kase };
}

function pickCause(causes: CauseSummary[], wanted: number | undefined, key: string) {
  if (!causes.length) throw new UserError(`${key} no longer matches the latest results. The gaps may have stopped.`);
  if (wanted === undefined || wanted === null || String(wanted) === '') return causes[0]!;
  const cause = causes.find((c) => c.no === Number(wanted));
  if (!cause) throw new UserError(`${key} has no cause number ${wanted}. Its causes are ${causes.map((c) => c.no).join(', ')}.`);
  return cause;
}

export const listCases = (p: Input<{ spaceKey?: string }>) =>
  respond('list-cases', async () => {
    const { spaceId, spaceKey: key } = await space(spaceKey(p));
    const run = await db.latestRun(spaceId);
    if (!run) return { spaceKey: key, results: null, message: 'There are no results yet. Import a ledger file and a payout file on the Breakpoint page.' };
    const causes = await linkCases(spaceId, run, await db.listCauses(spaceId, run.id));
    const totals = new Map<string, number>();
    for (const c of causes) totals.set(c.currency, (totals.get(c.currency) ?? 0) + c.impact);
    return {
      spaceKey: key,
      resultsUpTo: time(run.asOf),
      paymentsCompared: run.compared,
      matched: run.matched,
      gaps: run.gaps,
      totalDifference: [...totals].map(([currency, minor]) => money(minor, currency)),
      causes: causes.map((c) => ({
        ...describeCause(c), workItem: c.case?.key ?? null, workItemStatus: c.case?.status ?? null,
        fixCheck: c.case?.fix ? fixText(c.case.fix) : null,
      })),
    };
  });

export const getCase = (p: Input<{ workItemKey?: string }>) =>
  respond('get-case', async () => {
    const { item, kase } = await openCase(itemKey(p));
    return {
      workItem: item.key,
      status: item.status,
      openedOn: date(kase.openedAt),
      resultsUpTo: kase.run ? time(kase.run.asOf) : null,
      fixCheck: kase.fix ? fixText(kase.fix) : 'Not marked done in Jira yet.',
      causes: kase.causes.map(describeCause),
      note: kase.causes.length ? undefined : 'This case has no gaps in the latest results.',
    };
  });

export const getCaseTransactions = (p: Input<{ workItemKey?: string; cause?: number; from?: number }>) =>
  respond('get-case-transactions', async () => {
    const { item, kase } = await openCase(itemKey(p));
    const cause = pickCause(kase.causes, p.cause, item.key);
    const from = Math.max(0, Math.floor(Number(p.from) || 0));
    const gaps = await db.listGaps(item.spaceId, kase.run!.id, cause.no, from, MAX_GAPS);
    const amount = (n: number | null) => (n === null ? null : money(n, cause.currency));
    return {
      workItem: item.key,
      ...describeCause(cause),
      showing: gaps.length ? `${from + 1} to ${from + gaps.length} of ${cause.gaps}` : `none of ${cause.gaps}`,
      next: from + gaps.length < cause.gaps ? from + gaps.length : null,
      referencesMasked: true,
      transactions: gaps.map((g) => ({
        reference: maskRef(g.ref),
        at: time(g.at),
        difference: money(g.impact, cause.currency),
        ledgerAmount: amount(g.ledgerAmount),
        payoutAmount: amount(g.payoutAmount),
        ledgerFee: amount(g.ledgerFee),
        payoutFee: amount(g.payoutFee),
      })),
    };
  });

export const findLikelyRelease = (p: Input<{ workItemKey?: string; cause?: number }>, context: Context = {}) =>
  respond('find-likely-release', async () => {
    const { item, kase } = await openCase(itemKey(p));
    const cause = pickCause(kase.causes, p.cause, item.key);
    const cloudId = (context.installContext ?? '').split('/').pop() ?? '';
    const found = await likelyRelease(cloudId, item.spaceId, item.issueId, cause.no);
    const shown = found.candidates.slice(0, found.verdict === 'likely' ? 1 : 3);
    return {
      workItem: item.key,
      cause: cause.no,
      verdict: { likely: 'likely release', several: 'several possible releases', none: 'no clear release' }[found.verdict],
      madeUpSampleRelease: found.sample,
      releases: shown.map((c) => ({
        name: c.release.name,
        workItem: found.sample ? null : c.release.key,
        releasedAt: time(c.release.at),
        gapsInThe7DaysBefore: c.gapsBefore,
        gapsInThe2DaysAfter: c.gapsAfter,
        url: found.sample ? null : c.release.url ?? null,
      })),
      checked: found.checked,
    };
  });

export const addFinding = (p: Input<{ workItemKey?: string; finding?: string }>) =>
  respond('add-finding', async () => {
    const finding = String(p.finding ?? '').trim();
    if (!finding) throw new UserError('Write the finding to add.');
    if (finding.length > MAX_FINDING) throw new UserError(`Keep the finding under ${MAX_FINDING} characters.`);
    const { item } = await openCase(itemKey(p), 'ADD_COMMENTS');
    const res = await api.asUser().requestJira(route`/rest/api/3/issue/${item.issueId}/comment`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        body: {
          type: 'doc',
          version: 1,
          content: [
            { type: 'paragraph', content: [{ type: 'text', text: 'Finding added through Breakpoint', marks: [{ type: 'strong' }] }] },
            ...finding.split(/\n{2,}/).map((t) => ({ type: 'paragraph', content: [{ type: 'text', text: t }] })),
          ],
        },
      }),
    });
    if (!res.ok) throw new Error(`Jira couldn't add the comment (status ${res.status}).`);
    return { workItem: item.key, added: true };
  });
