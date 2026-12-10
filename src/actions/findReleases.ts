import api, { NeedsAuthenticationError, route } from '@forge/api';
import { deploymentsFor } from '../releases';

export async function findReleases({ workItemKey }: { workItemKey?: string }, context: { installContext: string }) {
  const key = workItemKey?.trim().toUpperCase() ?? '';
  if (!/^[A-Z][A-Z0-9_]+-\d+$/.test(key)) return { ok: false, message: 'Give a Jira work item key, such as BD-1.' };

  const item = await api.asUser().requestJira(route`/rest/api/3/issue/${key}?fields=summary`);
  if (!item.ok) return { ok: false, message: `Jira answered with status ${item.status} for ${key}.` };
  const { id } = (await item.json()) as { id: string };

  try {
    const { deployments, more, partial } = await deploymentsFor(context.installContext.split('/').pop()!, id);
    return { ok: true, workItemKey: key, releases: deployments, more, ...(partial && { warning: "Some releases couldn't be read." }) };
  } catch (e) {
    if (e instanceof NeedsAuthenticationError) throw e;
    return { ok: false, message: (e as Error).message };
  }
}
