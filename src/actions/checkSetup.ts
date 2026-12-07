import api, { route } from '@forge/api';

export async function checkSetup() {
  const res = await api.asUser().requestJira(route`/rest/api/3/project/search?maxResults=1`);
  if (!res.ok) return { ok: false, message: `Jira answered with status ${res.status}.` };
  const { total } = (await res.json()) as { total: number };
  return { ok: true, jiraSpacesVisible: total };
}