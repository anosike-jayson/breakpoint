import Button from '@atlaskit/button/new';
import SectionMessage, { SectionMessageAction } from '@atlaskit/section-message';
import Spinner from '@atlaskit/spinner';
import { useCallback, useEffect, useState } from 'react';
import { call, type CauseSummary, type Fix, type GapDetail } from './api';
import { LikelyRelease } from './LikelyRelease';
import { causeName, count, date, fixText, money, plural } from './format';

interface CaseDetail {
  openedAt: number;
  run: { id: string; asOf: number } | null;
  causes: CauseSummary[];
  fix: Fix | null;
}

function FixCheck({ fix }: { fix: Fix }) {
  const { label, detail } = fixText(fix);
  const appearance = { verified: 'success', recurring: 'error', waiting: 'information' } as const;
  return <SectionMessage appearance={appearance[fix.status]} title={label}><p>{detail}</p></SectionMessage>;
}

function Payments({ runId, cause }: { runId: string; cause: CauseSummary }) {
  const [gaps, setGaps] = useState<GapDetail[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async (from: number) => {
    setBusy(true);
    setError('');
    try {
      const more = await call<GapDetail[]>('gaps', { runId, cause: cause.no, from });
      setGaps((old) => [...old.slice(0, from), ...more]);
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  }, [runId, cause.no]);

  return (
    <div className="stack tight">
      {gaps.length > 0 && (
        <div className="payments">
          <table>
            <thead><tr><th>Payment</th><th className="num">Difference</th></tr></thead>
            <tbody>
              {gaps.map((g) => (
                <tr key={g.no}>
                  <td className="wrap">{g.ref}<div className="subtle">{date(g.at)}</div></td>
                  <td className="num">{money(g.impact, cause.currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {error && <SectionMessage appearance="error"><p>{error}</p></SectionMessage>}
      {gaps.length < cause.gaps && (
        <div>
          <Button spacing="compact" isLoading={busy} onClick={() => load(gaps.length)}>
            {gaps.length ? `Show more (${count(cause.gaps - gaps.length)} left)` : `Show ${plural(cause.gaps, 'payment')}`}
          </Button>
        </div>
      )}
    </div>
  );
}

export function Panel() {
  const [data, setData] = useState<CaseDetail | null | undefined>();
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setError('');
    try {
      setData(await call<CaseDetail | null>('case'));
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  if (error) {
    return <SectionMessage appearance="error" actions={<SectionMessageAction onClick={load}>Try again</SectionMessageAction>}><p>{error}</p></SectionMessage>;
  }
  if (data === undefined) return <Spinner label="Loading case" />;
  if (data === null) {
    return (
      <p className="subtle">
        This work item isn't a Breakpoint case. Cases are opened from the Breakpoint page in this space, one for each cause of payment gaps.
      </p>
    );
  }
  if (!data.run) return <p>There are no results yet. Import files on the Breakpoint page to see this case.</p>;
  const check = data.fix && <FixCheck fix={data.fix} />;
  const hint = !data.fix && <p className="subtle">When the fix is released, mark this work item Done. Breakpoint will then check newer payouts to confirm the gaps stopped.</p>;
  if (!data.causes.length) return <div className="stack panel">{check}<p>The latest results have no gaps for this case.</p>{hint}</div>;

  const { id: runId, asOf } = data.run;
  return (
    <div className="stack panel">
      {check}
      {data.causes.map((c) => (
        <section key={c.no} className="stack tight">
          <strong>{causeName(c)}</strong>
          <dl>
            <dt>Payments</dt><dd>{count(c.gaps)}</dd>
            <dt>Difference</dt><dd>{money(c.impact, c.currency)}</dd>
            <dt>Provider</dt><dd>{c.provider}</dd>
            <dt>First seen</dt><dd>{date(c.startedAt)}</dd>
            <dt>Last seen</dt><dd>{date(c.lastAt)}</dd>
          </dl>
          <LikelyRelease key={`release-${runId}-${c.no}`} cause={c.no} />
          <Payments key={`${runId}-${c.no}`} runId={runId} cause={c} />
        </section>
      ))}
      <p className="subtle">From payouts up to {date(asOf)}.</p>
      {hint}
    </div>
  );
}
