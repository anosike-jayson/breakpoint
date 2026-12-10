import Button from '@atlaskit/button/new';
import Spinner from '@atlaskit/spinner';
import { router } from '@forge/bridge';
import { useCallback, useEffect, useState } from 'react';
import type { Candidate, Ranking } from '../../../src/engine';
import { call } from './api';
import { plural, time } from './format';

interface Found extends Ranking {
  sample: boolean;
  checked: { items: number; releases: number; failed: number; incomplete: boolean };
}

function Evidence({ c, sample }: { c: Candidate; sample: boolean }) {
  const { release } = c;
  return (
    <div>
      <div className="wrap">{release.name}</div>
      <div className="subtle">{time(release.at)}</div>
      <div>{plural(c.gapsBefore, 'gap')} in the 7 days before this release, {c.gapsAfter} in the 2 days after.</div>
      {!sample && (
        <div className="row">
          <button type="button" className="link" onClick={() => router.open(`/browse/${release.key}`)}>{release.key}</button>
          {release.url && <button type="button" className="link" onClick={() => router.open(release.url!)}>View deployment</button>}
        </div>
      )}
    </div>
  );
}

export function LikelyRelease({ cause }: { cause: number }) {
  const [found, setFound] = useState<Found | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setError('');
    try {
      setFound(await call<Found>('release', { cause }));
    } catch (e) {
      setError((e as Error).message);
    }
  }, [cause]);
  useEffect(() => { void load(); }, [load]);

  if (error) {
    return (
      <div className="stack tight">
        <p>Couldn't check releases. {error}</p>
        <div><Button spacing="compact" onClick={load}>Try again</Button></div>
      </div>
    );
  }
  if (!found) return <div className="row" role="status"><Spinner size="small" /><span>Checking releases…</span></div>;

  const { items, releases, failed, incomplete } = found.checked;
  const title = { likely: 'Likely release', several: 'Possible releases', none: 'No clear release' }[found.verdict];
  return (
    <div className="stack tight">
      <strong>{title}</strong>
      {found.candidates.slice(0, found.verdict === 'likely' ? 1 : 3).map((c) => (
        <Evidence key={`${c.release.key}-${c.release.at}`} c={c} sample={found.sample} />
      ))}
      {found.sample ? (
        <p className="subtle">Made-up release, shown because this is sample data.</p>
      ) : (
        <p className="subtle">
          Checked {plural(releases, 'production release')} linked to {plural(items, 'recent work item')} in this space.
          {failed > 0 && ` Couldn't fully check ${plural(failed, 'other')}.`}
          {incomplete && ' There were more than Breakpoint can check.'}
        </p>
      )}
    </div>
  );
}
