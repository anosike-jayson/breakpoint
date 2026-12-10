import api, { route } from '@forge/api';

export type Permission = 'BROWSE_PROJECTS' | 'CREATE_ISSUES' | 'ADMINISTER_PROJECTS' | 'ADD_COMMENTS';
export type Access = Record<Permission, boolean>;

export class UserError extends Error {}

const ALL: Permission[] = ['BROWSE_PROJECTS', 'CREATE_ISSUES', 'ADMINISTER_PROJECTS', 'ADD_COMMENTS'];
const NONE: Access = { BROWSE_PROJECTS: false, CREATE_ISSUES: false, ADMINISTER_PROJECTS: false, ADD_COMMENTS: false };

export async function accessTo(spaceId: string): Promise<Access> {
  const res = await api.asUser().requestJira(route`/rest/api/3/mypermissions?projectId=${spaceId}&permissions=${ALL.join(',')}`);
  if (!res.ok) return NONE;
  const { permissions: p } = (await res.json()) as { permissions: Record<Permission, { havePermission: boolean } | undefined> };
  return Object.fromEntries(ALL.map((k) => [k, p[k]?.havePermission === true])) as Access;
}

async function require(spaceId: string, needs: Permission): Promise<Access> {
  const access = await accessTo(spaceId);
  if (!access.BROWSE_PROJECTS || !access[needs]) throw new UserError("You don't have permission to do that in this space.");
  return access;
}

const SPACE_KEY = /^[A-Z][A-Z0-9_]{0,49}$/;
const ITEM_KEY = /^[A-Z][A-Z0-9_]{0,49}-\d{1,12}$/;

export async function space(key: string | undefined, needs: Permission = 'BROWSE_PROJECTS') {
  const k = key?.trim().toUpperCase() ?? '';
  if (!SPACE_KEY.test(k)) throw new UserError('Give a Jira space key, such as BD.');
  const res = await api.asUser().requestJira(route`/rest/api/3/project/${k}`);
  if (!res.ok) throw new UserError(`Couldn't find a Jira space with the key ${k} that you can see.`);
  const { id } = (await res.json()) as { id: string };
  await require(id, needs);
  return { spaceId: String(id), spaceKey: k };
}

export async function workItem(key: string | undefined, needs: Permission = 'BROWSE_PROJECTS') {
  const k = key?.trim().toUpperCase() ?? '';
  if (!ITEM_KEY.test(k)) throw new UserError('Give a Jira work item key, such as BD-3.');
  const res = await api.asUser().requestJira(route`/rest/api/3/issue/${k}?fields=project,status`);
  if (!res.ok) throw new UserError(`Couldn't find a work item with the key ${k} that you can see.`);
  const item = (await res.json()) as { id: string; key: string; fields: { project: { id: string; key: string }; status?: { name?: string } } };
  await require(item.fields.project.id, needs);
  return {
    issueId: String(item.id), key: item.key, status: item.fields.status?.name ?? '',
    spaceId: String(item.fields.project.id), spaceKey: item.fields.project.key,
  };
}
