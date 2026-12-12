import api, { route } from '@forge/api';
import * as sample from '../samples/generate';
import * as db from './db/store';
import { causeName, count, date, fixStatus, money, NEEDED_SINCE_FIX, plural, streamOfFingerprint, type FixStatus } from './engine';

export type CauseSummary = Awaited<ReturnType<typeof db.listCauses>>[number];
type Run = NonNullable<Awaited<ReturnType<typeof db.latestRun>>>;
export interface Fix { status: FixStatus; fixedAt: number; sampleDate: boolean; newGaps: number; checked: number; needed: number }
export interface CaseLink { issueId: string; key: string; status: string; doneAt: number | null; fix?: Fix | null; summary?: string }

interface Issue {
  id: string;
  key: string;
  fields?: {
    summary?: string;
    status?: { name?: string; statusCategory?: { key?: string } };
    resolutiondate?: string | null;
    statuscategorychangedate?: string | null;
  };
}

function doneAt(x: Issue): number | null {
  if (x.fields?.status?.statusCategory?.key !== 'done') return null;
  const at = [x.fields.resolutiondate, x.fields.statuscategorychangedate].map((d) => Date.parse(d ?? '')).find((t) => !Number.isNaN(t));
  return at ?? Date.now();
}

const JSON_HEADERS = { Accept: 'application/json', 'Content-Type': 'application/json' };

export const sameCause = (kase: db.Case, cause: CauseSummary) =>
  kase.fingerprint === cause.fingerprint && kase.firstAt <= cause.lastAt && kase.lastAt >= cause.startedAt;

async function fetchIssues(as: 'user' | 'app', ids: string[]): Promise<Map<string, CaseLink>> {
  const found = new Map<string, CaseLink>();
  for (let i = 0; i < ids.length; i += 100) {
    const client = as === 'user' ? api.asUser() : api.asApp();
    const res = await client.requestJira(route`/rest/api/3/issue/bulkfetch`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ issueIdsOrKeys: ids.slice(i, i + 100), fields: ['summary', 'status', 'resolutiondate', 'statuscategorychangedate'] }),
    });
    if (!res.ok) throw new Error(`Jira couldn't list the cases (status ${res.status}).`);
    for (const x of ((await res.json()) as { issues?: Issue[] }).issues ?? []) {
      found.set(x.id, { issueId: x.id, key: x.key, status: x.fields?.status?.name ?? '', doneAt: doneAt(x), summary: x.fields?.summary });
    }
  }
  return found;
}

const providerOf = (fingerprint: string) => fingerprint.split('|')[1];

async function fixOf(spaceId: string, run: Run, kase: db.Case, link: CaseLink): Promise<Fix | null> {
  if (link.doneAt === null) return null;
  const sampleDate = providerOf(kase.fingerprint) === sample.PROVIDER;
  const fixedAt = sampleDate ? sample.FIXED_AT : link.doneAt;
  const newGaps = await db.gapsSince(spaceId, run.id, kase.fingerprint, fixedAt);
  const judged = run.judgedBy ? (run.judgedBy[streamOfFingerprint(kase.fingerprint)] ?? []) : run.judgedAt;
  const f = fixStatus(fixedAt, newGaps, judged);
  return { status: f.status, fixedAt, sampleDate, newGaps, checked: f.txnsSinceFix, needed: NEEDED_SINCE_FIX };
}

const cameBack = (kase: db.Case, fix: Fix | null | undefined, cause: CauseSummary) =>
  !!fix && kase.fingerprint === cause.fingerprint && cause.lastAt >= fix.fixedAt;

export async function linkCases(spaceId: string, run: Run, causes: CauseSummary[]): Promise<(CauseSummary & { case: CaseLink | null })[]> {
  const cases = causes.length ? (await db.listCases(spaceId)).filter((c) => c.issueId) : [];
  const issues = cases.length ? await fetchIssues('user', cases.map((c) => c.issueId!)) : new Map<string, CaseLink>();
  const linked = cases.flatMap((kase) => {
    const link = issues.get(kase.issueId!);
    return link && causes.some((c) => c.fingerprint === kase.fingerprint) ? [{ kase, link }] : [];
  });
  const fixes = new Map(await Promise.all(linked.map(async ({ kase, link }) => [kase.id, await fixOf(spaceId, run, kase, link)] as const)));
  return causes.map((cause) => {
    const hit = linked.find(({ kase }) => sameCause(kase, cause)) ?? linked.find(({ kase }) => cameBack(kase, fixes.get(kase.id), cause));
    if (!hit) return { ...cause, case: null };
    const { issueId, key, status, doneAt: done } = hit.link;
    return { ...cause, case: { issueId, key, status, doneAt: done, fix: fixes.get(hit.kase.id) ?? null } };
  });
}

const text = (t: string) => ({ type: 'text', text: t });
const paragraph = (t: string) => ({ type: 'paragraph', content: [text(t)] });
const bullet = (t: string) => ({ type: 'listItem', content: [paragraph(t)] });

function describe(cause: CauseSummary) {
  return {
    type: 'doc',
    version: 1,
    content: [
      paragraph(`Breakpoint found ${plural(cause.gaps, 'gap')} between the payment ledger and the ${cause.provider} payout report.`),
      {
        type: 'bulletList',
        content: [
          bullet(`Problem: ${causeName(cause)}`),
          bullet(`Payments affected: ${count(cause.gaps)}`),
          bullet(`Total difference: ${money(cause.impact, cause.currency)}`),
          bullet(`First seen: ${date(cause.startedAt)}`),
          bullet(`Last seen: ${date(cause.lastAt)}`),
        ],
      },
      paragraph('These are the numbers from when this case was opened. The title is updated after each import. Open the Breakpoint panel on this work item for the latest, and the payments affected.'),
    ],
  };
}

async function problem(res: { status: number; json: () => Promise<unknown> }): Promise<string> {
  const body = (await res.json().catch(() => ({}))) as { errorMessages?: string[]; errors?: Record<string, string> };
  const detail = [...(body.errorMessages ?? []), ...Object.entries(body.errors ?? {}).map(([k, v]) => `${k}: ${v}`)].join(' ');
  return `Jira couldn't create the case. ${detail || `It answered with status ${res.status}.`}`;
}

async function pickWorkType(spaceId: string): Promise<string> {
  const res = await api.asUser().requestJira(route`/rest/api/3/issue/createmeta/${spaceId}/issuetypes?maxResults=200`);
  if (!res.ok) throw new Error(await problem(res));
  const { issueTypes = [] } = (await res.json()) as { issueTypes?: { id: string; name: string; subtask: boolean }[] };
  const usable = issueTypes.filter((t) => !t.subtask);
  const type = usable.find((t) => t.name === 'Bug') ?? usable.find((t) => t.name === 'Task') ?? usable[0];
  if (!type) throw new Error("You can't create any work types in this space.");
  return type.id;
}

const titleFor = (cause: CauseSummary) =>
  `${cause.provider}: ${causeName(cause)} (${plural(cause.gaps, 'payment')}, ${money(cause.impact, cause.currency)})`.slice(0, 255);

async function createIssue(spaceId: string, cause: CauseSummary): Promise<CaseLink> {
  const res = await api.asUser().requestJira(route`/rest/api/3/issue`, {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({
      fields: {
        project: { id: spaceId },
        issuetype: { id: await pickWorkType(spaceId) },
        summary: titleFor(cause),
        description: describe(cause),
      },
    }),
  });
  if (!res.ok) throw new Error(await problem(res));
  const { id, key } = (await res.json()) as { id: string; key: string };
  return { issueId: id, key, status: '', doneAt: null };
}

export async function openCase(spaceId: string, accountId: string, runId: string, causeNo: number): Promise<CaseLink> {
  const run = await db.latestRun(spaceId);
  if (!run || run.id !== runId) throw new Error('These results are out of date. Reload the page and try again.');
  const cause = (await db.listCauses(spaceId, runId)).find((c) => c.no === causeNo);
  if (!cause) throw new Error("That cause isn't in the latest results.");
  const [current] = await linkCases(spaceId, run, [cause]);
  if (current?.case) return current.case;

  for (const old of (await db.listCases(spaceId)).filter((c) => sameCause(c, cause))) {
    if (old.issueId) {
      const link = (await fetchIssues('app', [old.issueId])).get(old.issueId);
      if (link) return link;
    } else if (Date.now() - old.createdAt < 60_000) {
      throw new Error('Someone is already opening this case. Reload the page in a minute.');
    }
    await db.deleteCase(old.id);
  }

  const caseId = await db.reserveCase(spaceId, accountId, cause);
  if (!caseId) throw new Error('Someone is already opening this case. Reload the page in a minute.');
  let link: CaseLink;
  try {
    link = await createIssue(spaceId, cause);
  } catch (e) {
    await db.deleteCase(caseId);
    throw e;
  }
  await db.attachIssue(caseId, link.issueId);
  return link;
}

export async function refreshTitles(spaceId: string): Promise<void> {
  const run = await db.latestRun(spaceId);
  const cases = (await db.listCases(spaceId)).filter((c) => c.issueId);
  if (!run || !cases.length) return;
  const causes = await db.listCauses(spaceId, run.id);
  const issues = await fetchIssues('app', cases.map((c) => c.issueId!));
  for (const kase of cases) {
    const link = issues.get(kase.issueId!);
    if (!link) continue;
    const fix = await fixOf(spaceId, run, kase, link);
    const cause = causes.find((c) => sameCause(kase, c)) ?? causes.find((c) => cameBack(kase, fix, c));
    const title = cause && titleFor(cause);
    if (!title || title === link.summary) continue;
    const res = await api.asApp().requestJira(route`/rest/api/3/issue/${link.issueId}`, {
      method: 'PUT',
      headers: JSON_HEADERS,
      body: JSON.stringify({ fields: { summary: title } }),
    });
    if (!res.ok) console.error('refreshTitles', link.key, res.status, await res.text());
  }
}

export async function caseForIssue(spaceId: string, issueId: string) {
  const kase = (await db.listCases(spaceId)).find((c) => c.issueId === issueId);
  if (!kase) return null;
  const link = (await fetchIssues('user', [issueId])).get(issueId);
  if (!link) return null;
  const run = await db.latestRun(spaceId);
  if (!run) return { openedAt: kase.createdAt, run: null, causes: [], fix: null };
  const fix = await fixOf(spaceId, run, kase, link);
  const causes = (await db.listCauses(spaceId, run.id)).filter((c) => sameCause(kase, c) || cameBack(kase, fix, c));
  return { openedAt: kase.createdAt, run: { id: run.id, asOf: run.asOf }, causes, fix };
}
