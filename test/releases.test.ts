import { describe, expect, it, vi } from 'vitest';

vi.mock('@forge/api', () => ({ default: {}, route: () => '', NeedsAuthenticationError: class extends Error {} }));
vi.mock('../src/db/store', () => ({}));
vi.mock('../src/cases', () => ({}));

const { readDeployments, toRelease } = await import('../src/releases');
const good = {
  id: '1', displayName: 'Fix', state: 'SUCCESSFUL', createdAt: '2026-12-07T13:25:13.000Z',
  url: 'https://api.github.com/repos/a/b/deployments/9', environment: { type: 'PRODUCTION' },
};

describe('toRelease', () => {
  it('reads a production deployment and links to its page', () => {
    expect(toRelease('BD-1', good)).toEqual({
      key: 'BD-1', name: 'Fix', at: Date.parse(good.createdAt), production: true, url: 'https://github.com/a/b/deployments',
    });
  });
  it('skips failed or undated deployments, and unsafe links', () => {
    expect(toRelease('BD-1', { ...good, state: 'FAILED' })).toBeNull();
    expect(toRelease('BD-1', { ...good, createdAt: undefined })).toBeNull();
    expect(toRelease('BD-1', { ...good, url: 'javascript:alert(1)' })?.url).toBeUndefined();
    expect(toRelease('BD-1', { ...good, environment: { type: 'STAGING' } })?.production).toBe(false);
  });
});

describe('readDeployments', () => {
  const body = (edges: unknown, errors?: { message: string }[]) =>
    ({ data: { jiraWorkItemLinkedExternalDeployments: { edges } }, errors }) as Parameters<typeof readDeployments>[0];
  const errors = [{ message: 'null node' }];

  it('keeps good releases when another is broken', () => {
    expect(readDeployments(body([null, { node: null }, { node: good }], errors))).toEqual({ deployments: [good], more: false, partial: true });
  });
  it('fails when an error leaves nothing readable', () => {
    expect(() => readDeployments(body(null, errors))).toThrow('null node');
    expect(() => readDeployments(body([null], errors))).toThrow('null node');
    expect(() => readDeployments({ data: {} })).toThrow('no result');
  });
  it('accepts a work item with no releases', () => {
    expect(readDeployments(body([]))).toEqual({ deployments: [], more: false, partial: false });
  });
});
