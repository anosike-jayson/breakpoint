import Button from '@atlaskit/button/new';
import EmptyState from '@atlaskit/empty-state';
import Modal, { ModalBody, ModalFooter, ModalHeader, ModalTitle, ModalTransition } from '@atlaskit/modal-dialog';
import ProgressBar from '@atlaskit/progress-bar';
import SectionMessage, { SectionMessageAction } from '@atlaskit/section-message';
import Spinner from '@atlaskit/spinner';
import { useCallback, useEffect, useState } from 'react';
import * as sample from '../../../samples/generate';
import { normalize, type Side } from '../../../src/engine';
import { call, upload, type Overview } from './api';
import { count, date, plural } from './format';
import { Import } from './Import';
import { Results } from './Results';

export function App() {
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState('');
  const [importing, setImporting] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [polls, setPolls] = useState(0);

  const load = useCallback(async () => {
    try {
      setData(await call<Overview>('overview'));
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
    setPolls((n) => n + 1);
  }, []);
  useEffect(() => { void load(); }, [load]);

  const matching = data?.job?.status === 'queued';
  useEffect(() => {
    if (!matching) return;
    const timer = setTimeout(load, 2_000);
    return () => clearTimeout(timer);
  }, [polls, matching, load]);

  const attempt = async (work: () => Promise<unknown>) => {
    try {
      await work();
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const loadSample = (week: 'first' | 'fixed' | 'broken') => attempt(async () => {
    setProgress(0);
    try {
      const files = week === 'first' ? sample.firstImport() : sample.secondImport(week === 'broken');
      await upload((['ledger', 'payout'] as Side[]).map((side) => ({
        side,
        provider: sample.PROVIDER,
        name: week === 'first' ? `Sample ${side}.csv` : `Sample ${side}, week 3${week === 'broken' ? ', bug back' : ''}.csv`,
        coversTo: null,
        txns: normalize(files[side], sample.MAPPING, side, sample.PROVIDER).txns,
      })), setProgress);
    } finally {
      setProgress(null);
    }
  });

  const deleteAll = async () => {
    setDeleting(true);
    await attempt(() => call('deleteData'));
    setDeleting(false);
    setConfirming(false);
  };

  if (!data) {
    return (
      <main>
        {error ? (
          <SectionMessage
            appearance="error"
            title="Breakpoint couldn't load"
            actions={<SectionMessageAction onClick={load}>Try again</SectionMessageAction>}
          >
            <p>{error}</p>
          </SectionMessage>
        ) : (
          <div className="center"><Spinner size="large" label="Loading Breakpoint" /></div>
        )}
      </main>
    );
  }

  const busy = progress !== null || matching;
  const empty = !data.files.length && !data.run && !busy;
  const hasSample = data.files.some((f) => f.provider === sample.PROVIDER);
  const hasNextWeek = data.files.some((f) => f.provider === sample.PROVIDER && f.name.includes('week 3'));
  return (
    <main className="stack">
      <header className="row between">
        <p className="subtle">Finds gaps between your payment ledger and your provider's payouts.</p>
        {!importing && !empty && (
          <div className="row">
            {data.canImport && <Button appearance="primary" isDisabled={busy} onClick={() => setImporting(true)}>Import files</Button>}
            {data.canDelete && <Button isDisabled={busy} onClick={() => setConfirming(true)}>Delete all data</Button>}
          </div>
        )}
      </header>

      {error && <SectionMessage appearance="error"><p>{error}</p></SectionMessage>}
      {progress !== null && (
        <div className="stack tight" role="status">
          <p>Loading sample payments…</p>
          <ProgressBar ariaLabel="Loading sample payments" value={progress} />
        </div>
      )}

      {importing && (
        <Import
          providers={[...new Set(data.files.map((f) => f.provider))]}
          onCancel={() => setImporting(false)}
          onDone={() => { setImporting(false); void load(); }}
        />
      )}
      {!importing && (
        <>
          {matching && <div className="row" role="status"><Spinner size="small" /><span>Matching payments…</span></div>}
          {data.job?.status === 'failed' && (
            <SectionMessage
              appearance="error"
              title="Matching didn't finish"
              actions={data.canImport ? <SectionMessageAction onClick={() => attempt(() => call('match'))}>Try again</SectionMessageAction> : undefined}
            >
              <p>{data.job.error}</p>
              {!data.canImport && <p>Ask someone who can create work items in this space to try again.</p>}
            </SectionMessage>
          )}
          {empty && (
            <EmptyState
              header="Find where the money went missing"
              description={data.canImport
                ? "Import your ledger and your provider's payout report, or try it with made-up sample payments."
                : 'Nothing has been imported yet. Ask someone who can create work items in this space to import files.'}
              primaryAction={data.canImport ? <Button appearance="primary" onClick={() => setImporting(true)}>Import files</Button> : undefined}
              secondaryAction={data.canImport ? <Button onClick={() => loadSample('first')}>Load sample data</Button> : undefined}
            />
          )}
          {hasSample && !busy && (
            <SectionMessage appearance="discovery" title="You're looking at made-up sample payments">
              <p>
                {hasNextWeek
                  ? "Next week's sample payments are loaded. Open the case to see whether the fix held."
                  : 'To see the fix check, open the first case, mark it Done in Jira, then load next week. Choose whether the fix worked or the bug came back.'}
              </p>
              {data.canImport && !hasNextWeek && (
                <div className="row top-gap">
                  <Button isDisabled={busy} onClick={() => loadSample('fixed')}>Next week: fix worked</Button>
                  <Button isDisabled={busy} onClick={() => loadSample('broken')}>Next week: bug came back</Button>
                </div>
              )}
            </SectionMessage>
          )}
          {data.run && <Results run={data.run} causes={data.causes} canOpenCases={data.canImport} busy={busy} onChange={load} />}
          {data.files.length > 0 && (
            <details>
              <summary>{plural(data.files.length, 'imported file')}</summary>
              <div className="scroll">
                <table>
                  <thead><tr><th>File</th><th>Type</th><th>Provider</th><th className="num">Rows</th><th>Imported</th></tr></thead>
                  <tbody>
                    {data.files.map((f) => (
                      <tr key={f.id}>
                        <td>{f.name}</td>
                        <td>{f.side === 'ledger' ? 'Ledger' : 'Payout report'}</td>
                        <td>{f.provider}</td>
                        <td className="num">{count(f.rows)}</td>
                        <td>{date(f.importedAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          )}
        </>
      )}

      <ModalTransition>
        {confirming && (
          <Modal onClose={() => !deleting && setConfirming(false)}>
            <ModalHeader hasCloseButton><ModalTitle appearance="danger">Delete all Breakpoint data?</ModalTitle></ModalHeader>
            <ModalBody>This permanently deletes the imported files and results in this space. Your Jira work items stay.</ModalBody>
            <ModalFooter>
              <Button appearance="subtle" isDisabled={deleting} onClick={() => setConfirming(false)}>Cancel</Button>
              <Button appearance="danger" isLoading={deleting} onClick={deleteAll}>Delete all data</Button>
            </ModalFooter>
          </Modal>
        )}
      </ModalTransition>
    </main>
  );
}
