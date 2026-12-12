import Button from '@atlaskit/button/new';
import Heading from '@atlaskit/heading';
import SectionMessage from '@atlaskit/section-message';
import Spinner from '@atlaskit/spinner';
import { router } from '@forge/bridge';
import { Fragment, useEffect, useState } from 'react';
import { call, type CaseLink, type CauseSummary, type GapDetail, type Run } from './api';
import { causeName, count, date, fixText, money, plural, time } from './format';

function Gaps({ run, cause }: { run: Run; cause: CauseSummary }) {
  const [gaps, setGaps] = useState<GapDetail[]>([]);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');

  const load = async (from: number) => {
    setBusy(true);
    setError('');
    try {
      const more = await call<GapDetail[]>('gaps', { runId: run.id, cause: cause.no, from });
      setGaps((old) => [...old.slice(0, from), ...more]);
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  };
  useEffect(() => { void load(0); }, [run.id, cause.no]);

  const fee = cause.type === 'wrong_fee';
  const cell = (v: number | null) => (v === null ? 'None' : money(v, cause.currency));
  return (
    <div className="detail">
      {gaps.length > 0 && (
        <table>
          <thead>
            <tr>
              <th>Reference</th>
              <th>Date</th>
              <th className="num">{fee ? 'Fee in your ledger' : 'In your ledger'}</th>
              <th className="num">{fee ? 'Fee in the payout' : 'In the payout'}</th>
              <th className="num">Difference</th>
            </tr>
          </thead>
          <tbody>
            {gaps.map((g) => (
              <tr key={g.no}>
                <td>{g.ref}</td>
                <td>{time(g.at)}</td>
                <td className="num">{cell(fee ? g.ledgerFee : g.ledgerAmount)}</td>
                <td className="num">{cell(fee ? g.payoutFee : g.payoutAmount)}</td>
                <td className="num">{money(g.impact, cause.currency)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {error && <SectionMessage appearance="error"><p>{error}</p></SectionMessage>}
      {busy && <Spinner label="Loading payments" />}
      {!busy && (error || gaps.length < cause.gaps) && (
        <Button spacing="compact" onClick={() => load(gaps.length)}>
          {error ? 'Try again' : `Show more (${count(cause.gaps - gaps.length)} left)`}
        </Button>
      )}
    </div>
  );
}

function Tile({ label, values }: { label: string; values: string[] }) {
  return (
    <div className="tile">
      <div className="subtle">{label}</div>
      {values.map((v) => <div key={v} className={values.length > 1 ? 'tile-value small' : 'tile-value'}>{v}</div>)}
    </div>
  );
}

interface ResultsProps {
  run: Run;
  causes: CauseSummary[];
  canOpenCases: boolean;
  busy: boolean;
  onChange: () => Promise<void>;
}

export function Results({ run, causes, canOpenCases, busy, onChange }: ResultsProps) {
  const [open, setOpen] = useState<number | null>(null);
  const [opening, setOpening] = useState<number | null>(null);
  const [error, setError] = useState('');
  useEffect(() => setOpen(null), [run.id]);

  const openCase = async (cause: CauseSummary) => {
    setOpening(cause.no);
    setError('');
    try {
      await call<CaseLink>('openCase', { runId: run.id, cause: cause.no });
      await onChange();
    } catch (e) {
      setError((e as Error).message);
    }
    setOpening(null);
  };

  const totals = new Map<string, number>();
  for (const c of causes) totals.set(c.currency, (totals.get(c.currency) ?? 0) + c.impact);
  return (
    <div className="stack">
      {run.waitingFor.map((w) => (
        <SectionMessage key={w.provider} appearance="information" title={`${w.provider} needs one more file`}>
          <p>Import {w.side === 'ledger' ? 'your ledger' : 'the payout report'} so Breakpoint can compare them.</p>
        </SectionMessage>
      ))}
      {run.compared > 0 && (
        <div className="stack tight">
          <div className="tiles">
            <Tile label="Compared" values={[count(run.compared)]} />
            <Tile label="Matched" values={[count(run.matched)]} />
            <Tile label="Gaps" values={[count(run.gaps)]} />
            <Tile label="Total difference" values={totals.size ? [...totals].map(([c, n]) => money(n, c)) : ['None']} />
          </div>
          <p className="subtle">
            Payouts up to {date(run.asOf)}.
            {run.pending > 0 && ` ${plural(run.pending, 'payment is', 'payments are')} too recent to judge.`}
            {run.outOfRange > 0 && ` ${plural(run.outOfRange, 'payout is', 'payouts are')} outside your ledger's dates, so not checked.`}
          </p>
        </div>
      )}
      {run.compared === 0 && run.waitingFor.length === 0 && (
        <SectionMessage appearance="information" title="Nothing could be checked yet">
          <p>
            {run.pending > 0 && `${plural(run.pending, 'payment is', 'payments are')} too recent to judge. Import a newer payout report to check them. `}
            {run.outOfRange > 0 && `${plural(run.outOfRange, 'payout is', 'payouts are')} outside your ledger's dates. Import a ledger that covers the same days. `}
            {run.pending === 0 && run.outOfRange === 0 && 'Check that both files cover the same days and the same currency.'}
          </p>
        </SectionMessage>
      )}
      {run.compared > 0 && causes.length === 0 && (
        <SectionMessage appearance="success" title="No gaps found"><p>Everything that could be checked matches.</p></SectionMessage>
      )}
      {causes.length > 0 && (
        <section className="stack tight">
          <Heading size="medium" as="h2">{plural(causes.length, 'cause')}</Heading>
          {error && <SectionMessage appearance="error"><p>{error}</p></SectionMessage>}
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  <th>Cause</th>
                  <th>Provider</th>
                  <th className="num">Gaps</th>
                  <th className="num">Difference</th>
                  <th>First seen</th>
                  <th>Last seen</th>
                  <th>Case</th>
                </tr>
              </thead>
              <tbody>
                {causes.map((c) => (
                  <Fragment key={c.no}>
                    <tr>
                      <td>
                        <button type="button" className="link" aria-expanded={open === c.no} onClick={() => setOpen(open === c.no ? null : c.no)}>
                          <span aria-hidden="true" className={open === c.no ? 'chevron open' : 'chevron'}>›</span>
                          {causeName(c)}
                        </button>
                      </td>
                      <td>{c.provider}</td>
                      <td className="num">{count(c.gaps)}</td>
                      <td className="num">{money(c.impact, c.currency)}</td>
                      <td>{date(c.startedAt)}</td>
                      <td>{date(c.lastAt)}</td>
                      <td className="nowrap">
                        {c.case && (
                          <button type="button" className="link" onClick={() => router.open(`/browse/${c.case!.key}`)}>
                            {c.case.key}{c.case.fix ? ` (${fixText(c.case.fix).label})` : c.case.status && ` (${c.case.status})`}
                          </button>
                        )}
                        {!c.case && canOpenCases && (
                          <Button spacing="compact" isDisabled={busy || opening !== null} isLoading={opening === c.no} onClick={() => openCase(c)}>Open case</Button>
                        )}
                        {!c.case && !canOpenCases && <span className="subtle">No case yet</span>}
                      </td>
                    </tr>
                    {open === c.no && <tr><td colSpan={7} className="detail-cell"><Gaps run={run} cause={c} /></td></tr>}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
