import api, { route } from '@forge/api';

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

type Response = {
  data?: {
    jiraWorkItemLinkedExternalDeployments?: {
      edges?: { node?: Record<string, unknown> }[];
      pageInfo?: { hasNextPage?: boolean };
    } | null;
  };
  errors?: { message: string }[];
};

export async function findReleases({ workItemKey }: { workItemKey?: string }, context: { installContext: string }) {
  const key = workItemKey?.trim().toUpperCase() ?? '';
  if (!/^[A-Z][A-Z0-9_]+-\d+$/.test(key)) return { ok: false, message: 'Give a Jira work item key, such as BD-1.' };

  const item = await api.asUser().requestJira(route`/rest/api/3/issue/${key}?fields=summary`);
  if (!item.ok) return { ok: false, message: `Jira answered with status ${item.status} for ${key}.` };
  const { id } = (await item.json()) as { id: string };

  const cloudId = context.installContext.split('/').pop();
  const res = await api.asUser().requestTeamworkGraph(QUERY, { id: `ari:cloud:jira:${cloudId}:issue/${id}` }, 'Breakpoint_releases');
  if (!res.ok) return { ok: false, message: `Teamwork Graph answered with status ${res.status}.` };

  const body = (await res.json()) as Response;
  if (body.errors?.length) return { ok: false, message: body.errors.map((e) => e.message).join('; ') };
  const found = body.data?.jiraWorkItemLinkedExternalDeployments;
  if (!found) return { ok: false, message: 'Teamwork Graph returned no result.' };
  return {
    ok: true,
    workItemKey: key,
    releases: (found.edges ?? []).flatMap((e) => (e.node ? [e.node] : [])),
    more: found.pageInfo?.hasNextPage ?? false,
  };
}
