import api, { route } from '@forge/api';
import * as db from './db/store';
import { causeName, count, date, money, plural } from './engine';

export type CauseSummary = Awaited<ReturnType<typeof db.listCauses>>[number];
export interface CaseLink { issueId: string; key: string; status: string }

interface Issue { id: string; key: string; fields?: { status?: { name?: string } } }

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
      body: JSON.stringify({ issueIdsOrKeys: ids.slice(i, i + 100), fields: ['status'] }),
    });
    if (!res.ok) throw new Error(`Jira couldn't list the cases (status ${res.status}).`);
    for (const x of ((await res.json()) as { issues?: Issue[] }).issues ?? []) {
      found.set(x.id, { issueId: x.id, key: x.key, status: x.fields?.status?.name ?? '' });
    }
  }
  return found;
}

export async function linkCases(spaceId: string, causes: CauseSummary[]): Promise<(CauseSummary & { case: CaseLink | null })[]> {
  const cases = causes.length ? (await db.listCases(spaceId)).filter((c) => c.issueId) : [];
  const issues = cases.length ? await fetchIssues('user', cases.map((c) => c.issueId!)) : new Map<string, CaseLink>();
  return causes.map((cause) => {
    const links = cases.filter((c) => sameCause(c, cause)).map((c) => issues.get(c.issueId!));
    return { ...cause, case: links.find((l) => l) ?? null };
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
      paragraph('These are the numbers from when this case was opened. Open the Breakpoint panel on this work item for the latest, and the payments affected.'),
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

async function createIssue(spaceId: string, cause: CauseSummary): Promise<CaseLink> {
  const res = await api.asUser().requestJira(route`/rest/api/3/issue`, {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({
      fields: {
        project: { id: spaceId },
        issuetype: { id: await pickWorkType(spaceId) },
        summary: `${cause.provider}: ${causeName(cause)} (${plural(cause.gaps, 'payment')}, ${money(cause.impact, cause.currency)})`.slice(0, 255),
        description: describe(cause),
      },
    }),
  });
  if (!res.ok) throw new Error(await problem(res));
  const { id, key } = (await res.json()) as { id: string; key: string };
  return { issueId: id, key, status: '' };
}

export async function openCase(spaceId: string, accountId: string, runId: string, causeNo: number): Promise<CaseLink> {
  const run = await db.latestRun(spaceId);
  if (!run || run.id !== runId) throw new Error('These results are out of date. Reload the page and try again.');
  const cause = (await db.listCauses(spaceId, runId)).find((c) => c.no === causeNo);
  if (!cause) throw new Error("That cause isn't in the latest results.");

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

export async function caseForIssue(spaceId: string, issueId: string) {
  const res = await api.asUser().requestJira(route`/rest/api/3/issue/${issueId}?fields=project`);
  if (!res.ok) return null;
  const kase = (await db.listCases(spaceId)).find((c) => c.issueId === issueId);
  if (!kase) return null;
  const run = await db.latestRun(spaceId);
  const causes = run ? (await db.listCauses(spaceId, run.id)).filter((c) => sameCause(kase, c)) : [];
  return { openedAt: kase.createdAt, run: run && { id: run.id, asOf: run.asOf }, causes };
}
