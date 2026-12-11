import { Queue, type AsyncEvent } from '@forge/events';
import { reconcile } from './engine';
import { refreshTitles } from './cases';
import * as db from './db/store';

type Job = { spaceId: string; runId: string };

const queue = new Queue<Job>({ key: 'match-queue' });

export async function queueMatch(spaceId: string): Promise<string> {
  const runId = await db.beginRun(spaceId);
  try {
    await queue.push({ body: { spaceId, runId }, concurrency: { key: spaceId, limit: 1 } });
  } catch (e) {
    await db.failRun(spaceId, runId, 'Matching could not be started.');
    throw e;
  }
  return runId;
}

export async function runMatch(event: AsyncEvent<Job>): Promise<void> {
  const { spaceId, runId } = event.body;
  try {
    await db.completeRun(spaceId, runId, reconcile(await db.loadFiles(spaceId)));
  } catch (e) {
    console.error('Matching failed', e);
    await db.failRun(spaceId, runId, e instanceof Error ? e.message : 'Matching failed.');
    return;
  }
  try {
    await refreshTitles(spaceId);
  } catch (e) {
    console.error('Updating case titles failed', e);
  }
}
