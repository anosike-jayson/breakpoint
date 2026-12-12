import Button from '@atlaskit/button/new';
import Heading from '@atlaskit/heading';
import ProgressBar from '@atlaskit/progress-bar';
import SectionMessage from '@atlaskit/section-message';
import Select from '@atlaskit/select';
import Textfield from '@atlaskit/textfield';
import { useId, useMemo, useState, type ChangeEvent } from 'react';
import { normalize, type Mapping, type Side } from '../../../src/engine';
import { upload, type Upload } from './api';
import { COLUMNS, guess, readCsv, sameCsv, toMapping, type Column, type Csv } from './csv';
import { count, date, plural } from './format';

const DAY = 86_400_000;

interface Draft {
  csv: Csv;
  columns: Partial<Record<Column, string>>;
  unit: Mapping['unit'];
  until: string;
}

function check(draft: Draft | null, side: Side, provider: string) {
  if (!draft) return null;
  const mapping = toMapping(draft.columns, draft.unit);
  if (!mapping) return { txns: [], errors: [], problem: 'Choose the missing columns.', coversTo: null, end: 0 };
  try {
    const { txns, errors } = normalize(draft.csv.rows, mapping, side, provider);
    const last = txns.reduce((max, t) => Math.max(max, t.at), -Infinity);
    const stated = draft.until ? Date.parse(`${draft.until}T00:00:00Z`) + DAY - 1 : -Infinity;
    const problem = txns.length ? null : 'None of the rows could be read. Check the columns above.';
    return { txns, errors, problem, coversTo: stated > last ? stated : null, end: Math.max(last, stated) };
  } catch (e) {
    return { txns: [], errors: [], problem: (e as Error).message, coversTo: null, end: 0 };
  }
}

const UNITS: { label: string; value: Mapping['unit'] }[] = [
  { label: '1250.50', value: 'major' },
  { label: '125050 (kobo)', value: 'minor' },
];

interface FileCardProps {
  title: string;
  hint: string;
  draft: Draft | null;
  result: ReturnType<typeof check>;
  onChange: (d: Draft | null) => void;
}

function FileCard({ title, hint, draft, result, onChange }: FileCardProps) {
  const id = useId();
  const [error, setError] = useState('');

  const pick = async (e: ChangeEvent<HTMLInputElement>) => {
    const input = e.target;
    const file = input.files?.[0];
    if (!file) return;
    setError('');
    try {
      const csv = await readCsv(file);
      onChange({ csv, columns: guess(csv.headers), unit: 'major', until: '' });
    } catch (err) {
      onChange(null);
      setError((err as Error).message);
    }
    input.value = '';
  };

  const options = (draft?.csv.headers ?? []).map((h) => ({ label: h, value: h }));
  return (
    <section className="card">
      <Heading size="small" as="h3">{title}</Heading>
      <p className="subtle">{hint}</p>
      <input id={`${id}-file`} className="file-input" type="file" accept=".csv,text/csv" aria-label={`${title} CSV`} onChange={pick} />
      <label className="file-label" htmlFor={`${id}-file`}>{draft ? 'Choose a different CSV' : 'Choose a CSV'}</label>
      {error && <SectionMessage appearance="error"><p>{error}</p></SectionMessage>}
      {draft && (
        <>
          <p><strong>{draft.csv.name}</strong>: {plural(draft.csv.rows.length, 'row')}</p>
          <div className="grid">
            {COLUMNS.map(({ key, label, required }) => (
              <div key={key}>
                <label htmlFor={`${id}-${key}`}>{label}{required ? '' : ' (optional)'}</label>
                <Select
                  inputId={`${id}-${key}`}
                  options={options}
                  isClearable={!required}
                  placeholder="Choose a column"
                  spacing="compact"
                  value={options.find((o) => o.value === draft.columns[key]) ?? null}
                  onChange={(o) => onChange({ ...draft, columns: { ...draft.columns, [key]: o?.value } })}
                />
              </div>
            ))}
            <div>
              <label htmlFor={`${id}-unit`}>Amounts look like</label>
              <Select
                inputId={`${id}-unit`}
                options={UNITS}
                spacing="compact"
                value={UNITS.find((u) => u.value === draft.unit)}
                onChange={(o) => o && onChange({ ...draft, unit: o.value })}
              />
            </div>
            <div>
              <label htmlFor={`${id}-until`}>Complete up to (optional)</label>
              <Textfield
                id={`${id}-until`}
                type="date"
                isCompact
                value={draft.until}
                onChange={(e) => onChange({ ...draft, until: e.currentTarget.value })}
              />
            </div>
          </div>
          {result?.problem && <SectionMessage appearance="warning"><p>{result.problem}</p></SectionMessage>}
          {result && !result.problem && <p role="status">{plural(result.txns.length, 'row')} ready, up to {date(result.end)}.</p>}
          {result && result.errors.length > 0 && (
            <SectionMessage appearance="warning" title={`${plural(result.errors.length, 'row')} can't be read`}>
              <ul>{result.errors.slice(0, 5).map((e) => <li key={e.row}>Row {e.row}: {e.message}</li>)}</ul>
              {result.errors.length > 5 && <p>And {count(result.errors.length - 5)} more.</p>}
              <p>If you skip them, their payments may show up as gaps.</p>
            </SectionMessage>
          )}
        </>
      )}
    </section>
  );
}

export function Import({ providers, onDone, onCancel }: { providers: string[]; onDone: () => void; onCancel: () => void }) {
  const id = useId();
  const [provider, setProvider] = useState('');
  const [ledger, setLedger] = useState<Draft | null>(null);
  const [payout, setPayout] = useState<Draft | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState('');

  const name = provider.trim();
  const l = useMemo(() => check(ledger, 'ledger', name), [ledger, name]);
  const p = useMemo(() => check(payout, 'payout', name), [payout, name]);
  const chosen = [l, p].filter((r) => r !== null);
  const twice = useMemo(() => !!ledger && !!payout && sameCsv(ledger.csv, payout.csv), [ledger, payout]);
  const ready = name.length > 0 && chosen.length > 0 && chosen.every((r) => !r.problem) && !twice;
  const skipped = chosen.reduce((n, r) => n + r.errors.length, 0);
  const late = l && p && !l.problem && !p.problem ? p.txns.filter((t) => t.at > l.end).length : 0;

  const start = async () => {
    const files: Upload[] = [];
    if (ledger && l) files.push({ side: 'ledger', provider: name, name: ledger.csv.name, coversTo: l.coversTo, txns: l.txns });
    if (payout && p) files.push({ side: 'payout', provider: name, name: payout.csv.name, coversTo: p.coversTo, txns: p.txns });
    setError('');
    setProgress(0);
    try {
      await upload(files, setProgress);
      onDone();
    } catch (e) {
      setError((e as Error).message);
      setProgress(null);
    }
  };

  return (
    <div className="stack">
      <Heading size="medium" as="h2">Import files</Heading>
      <div className="narrow">
        <label htmlFor={`${id}-provider`}>Payment provider</label>
        <Textfield
          id={`${id}-provider`}
          list={`${id}-providers`}
          maxLength={64}
          value={provider}
          placeholder={providers.length ? 'Choose or type a provider' : 'For example, Paystack'}
          aria-describedby={`${id}-provider-hint`}
          onChange={(e) => setProvider(e.currentTarget.value)}
        />
        <datalist id={`${id}-providers`}>{providers.map((x) => <option key={x} value={x} />)}</datalist>
        {providers.length > 0 && (
          <div className="row top-gap" id={`${id}-provider-hint`}>
            <span className="subtle">Already imported:</span>
            {providers.map((x) => (
              <Button key={x} spacing="compact" appearance={x === name ? 'primary' : 'default'} onClick={() => setProvider(x)}>{x}</Button>
            ))}
          </div>
        )}
      </div>
      <div className="columns">
        <FileCard title="Your ledger" hint="The payments your own system recorded." draft={ledger} result={l} onChange={setLedger} />
        <FileCard title="Payout report" hint="The payments your provider reported." draft={payout} result={p} onChange={setPayout} />
      </div>
      <p className="subtle">
        Each file replaces anything imported earlier for the same dates, currency and provider. Set “Complete up to” only if a file
        covers days after its last payment.
      </p>
      {twice && (
        <SectionMessage appearance="error" title="You chose the same file twice">
          <p>Your ledger and the payout report are identical. Choose your own records as the ledger and your provider's report as the payout report.</p>
        </SectionMessage>
      )}
      {late > 0 && l && (
        <SectionMessage appearance="information" title="Your ledger ends before the payout report">
          <p>It ends on {date(l.end)}, so {plural(late, 'later payout')} won't be checked yet.</p>
        </SectionMessage>
      )}
      {error && (
        <SectionMessage appearance="error" title="The import didn't finish">
          <p>{error} You can try again; nothing will be counted twice.</p>
        </SectionMessage>
      )}
      {progress !== null && <ProgressBar ariaLabel="Uploading files" value={progress} />}
      <div className="row">
        <Button appearance="primary" isDisabled={!ready} isLoading={progress !== null} onClick={start}>
          {name ? `Import as ${name}` : 'Import and match'}{skipped ? `, skipping ${plural(skipped, 'row')}` : ''}
        </Button>
        <Button appearance="subtle" isDisabled={progress !== null} onClick={onCancel}>Cancel</Button>
      </div>
    </div>
  );
}
