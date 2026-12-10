import api, { NeedsAuthenticationError, route } from '@forge/api';
import * as sample from '../samples/generate';
import { caseForIssue } from './cases';
import * as db from './db/store';
import { rank, type Ranking, type Release } from './engine';

const DAY = 86_400_000;
const MAX_ITEMS = 50;
const AT_ONCE = 10;
const TIME_LIMIT = 14_000;
const TRIES = 3;

const QUERY = `query Breakpoint_releases($id: ID!) {
  jiraWorkItemLinkedExternalDeployments(id: $id, first: 25) {
    edges {
      node {
        ... on ExternalDeployment {
          id
          displayName
          state
          url
          createdAt
          lastUpdatedAt
          environment { displayName type }
        }
      }
    }
    pageInfo { hasNextPage }
  }
}`;

export interface Deployment {
  id?: string;
  displayName?: string;
  state?: string;
  url?: string;
  createdAt?: string;
  lastUpdatedAt?: string;
  environment?: { displayName?: string; type?: string };
}

export type Response = {
  data?: {
    jiraWorkItemLinkedExternalDeployments?: {
      edges?: ({ node?: Deployment | null } | null)[] | null;
      pageInfo?: { hasNextPage?: boolean };
    } | null;
  };
  errors?: { message: string }[];
};

export function readDeployments(body: Response): { deployments: Deployment[]; more: boolean; partial: boolean } {
  const found = body.data?.jiraWorkItemLinkedExternalDeployments;
  const failed = Boolean(body.errors?.length);
  if (!found || (failed && !found.edges?.some((e) => e?.node?.id))) {
    throw new Error(body.errors?.map((e) => e.message).join('; ') || 'Teamwork Graph returned no result.');
  }
  const edges = found.edges ?? [];
  return {
    deployments: edges.flatMap((e) => (e?.node?.id ? [e.node] : [])),
    more: found.pageInfo?.hasNextPage ?? false,
    partial: failed || edges.some((e) => !e?.node),
  };
}

async function askOnce(cloudId: string, issueId: string): Promise<ReturnType<typeof readDeployments>> {
  const res = await api.asUser().requestTeamworkGraph(QUERY, { id: `ari:cloud:jira:${cloudId}:issue/${issueId}` }, 'Breakpoint_releases');
  if (!res.ok) throw new Error(`Teamwork Graph answered with status ${res.status}.`);
  const body = (await res.json()) as Response;
  if (body.errors?.length) console.error('teamworkGraph', issueId, JSON.stringify({ hasData: Boolean(body.data?.jiraWorkItemLinkedExternalDeployments), edges: body.data?.jiraWorkItemLinkedExternalDeployments?.edges?.length, errors: body.errors }));
  return readDeployments(body);
}

export async function deploymentsFor(cloudId: string, issueId: string) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await askOnce(cloudId, issueId);
    } catch (e) {
      if (e instanceof NeedsAuthenticationError) throw e;
      console.error('deploymentsFor', issueId, e);
      if (attempt === TRIES) throw new Error("Atlassian's release service isn't answering. Try again in a few minutes.");
      await new Promise((done) => setTimeout(done, attempt * 500));
    }
  }
}

export function toRelease(key: string, d: Deployment): Release | null {
  const at = Date.parse(d.createdAt ?? '');
  if (d.state !== 'SUCCESSFUL' || Number.isNaN(at)) return null;
  const url = d.url?.replace(/^https:\/\/api\.github\.com\/repos\/([^/]+\/[^/]+)\/deployments\/\d+$/, 'https://github.com/$1/deployments');
  return {
    key,
    name: d.displayName || key,
    at,
    production: d.environment?.type === 'PRODUCTION',
    url: url?.startsWith('https://') ? url : undefined,
  };
}

async function recentItems(spaceId: string, since: number): Promise<{ items: { id: string; key: string }[]; more: boolean }> {
  const day = new Date(since).toISOString().slice(0, 10);
  const res = await api.asUser().requestJira(route`/rest/api/3/search/jql`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      jql: `project = ${spaceId} AND updated >= "${day}" ORDER BY updated DESC`,
      fields: ['summary'],
      maxResults: MAX_ITEMS,
    }),
  });
  if (!res.ok) throw new Error(`Jira couldn't list recent work items (status ${res.status}).`);
  const body = (await res.json()) as { issues?: { id: string; key: string }[]; nextPageToken?: string };
  return { items: body.issues ?? [], more: Boolean(body.nextPageToken) };
}

async function spaceReleases(cloudId: string, spaceId: string, since: number) {
  const { items, more } = await recentItems(spaceId, since);
  const found = new Map<string, Release>();
  const deadline = Date.now() + TIME_LIMIT;
  let incomplete = more, done = 0, failed = 0;
  for (let i = 0; i < items.length; i += AT_ONCE) {
    if (Date.now() > deadline) {
      incomplete = true;
      break;
    }
    const part = items.slice(i, i + AT_ONCE);
    const results = await Promise.allSettled(part.map((item) => deploymentsFor(cloudId, item.id)));
    results.forEach((settled, j) => {
      if (settled.status === 'rejected') {
        if (settled.reason instanceof NeedsAuthenticationError) throw settled.reason;
        failed++;
        return;
      }
      const r = settled.value;
      if (r.partial) failed++;
      else done++;
      incomplete ||= r.more;
      for (const d of r.deployments) {
        const release = toRelease(part[j]!.key, d);
        if (release) found.set(d.id!, release);
      }
    });
  }
  return { releases: [...found.values()], items: done, failed, incomplete };
}

export interface LikelyRelease extends Ranking {
  sample: boolean;
  checked: { items: number; releases: number; failed: number; incomplete: boolean };
}

export async function likelyRelease(cloudId: string, spaceId: string, issueId: string, causeNo: number): Promise<LikelyRelease> {
  const kase = await caseForIssue(spaceId, issueId);
  const cause = kase?.causes.find((c) => c.no === causeNo);
  const run = await db.latestRun(spaceId);
  if (!cause || !run || run.id !== kase?.run?.id) throw new Error('These results are out of date. Reload the page and try again.');
  const gapTimes = await db.gapTimes(spaceId, run.id, causeNo);
  const isSample = cause.provider === sample.PROVIDER;

  let live: Awaited<ReturnType<typeof spaceReleases>> = { releases: [], items: 0, failed: 0, incomplete: false };
  try {
    live = await spaceReleases(cloudId, spaceId, cause.startedAt - 14 * DAY);
  } catch (e) {
    if (e instanceof NeedsAuthenticationError || !isSample) throw e;
    console.error('likelyRelease', e);
  }
  const checked = {
    items: live.items,
    releases: live.releases.filter((r) => r.production).length,
    failed: live.failed,
    incomplete: live.incomplete,
  };
  const ranking = rank(cause, gapTimes, run.judgedAt, live.releases);
  if (ranking.verdict === 'none' && isSample) {
    const made = rank(cause, gapTimes, run.judgedAt, sample.releases);
    if (made.verdict !== 'none') return { ...made, sample: true, checked };
  }
  if (ranking.verdict === 'none' && live.failed > 0) throw new Error("Atlassian's release service isn't answering. Try again in a few minutes.");
  return { ...ranking, sample: false, checked };
}
