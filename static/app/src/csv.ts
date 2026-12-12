import Papa from 'papaparse';
import type { Mapping } from '../../../src/engine';

export interface Csv { name: string; headers: string[]; rows: Record<string, string>[] }
export type Column = 'ref' | 'amount' | 'currency' | 'at' | 'fee' | 'kind';

export const COLUMNS: { key: Column; label: string; required: boolean }[] = [
  { key: 'ref', label: 'Payment reference', required: true },
  { key: 'amount', label: 'Amount', required: true },
  { key: 'currency', label: 'Currency', required: true },
  { key: 'at', label: 'Date', required: true },
  { key: 'fee', label: 'Fee', required: false },
  { key: 'kind', label: 'Payment or refund', required: false },
];

const NAMES: Record<Column, string[]> = {
  ref: ['reference', 'ref', 'transactionreference', 'paymentreference', 'sourceid', 'source', 'transactionid', 'paymentid', 'id'],
  amount: ['amount', 'gross', 'grossamount', 'transactionamount', 'amountpaid', 'total'],
  currency: ['currency', 'currencycode'],
  at: ['paidat', 'transactiondate', 'paymentdate', 'created', 'createdat', 'createdutc', 'date', 'datetime', 'timestamp'],
  fee: ['fee', 'fees', 'transactionfee', 'providerfee', 'charges'],
  kind: ['type', 'kind', 'transactiontype', 'reportingcategory'],
};

const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

export function guess(headers: string[]): Partial<Record<Column, string>> {
  const out: Partial<Record<Column, string>> = {};
  for (const { key } of COLUMNS) {
    for (const name of NAMES[key]) {
      const hit = headers.find((h) => plain(h) === name);
      if (hit) {
        out[key] = hit;
        break;
      }
    }
  }
  return out;
}

export function toMapping(c: Partial<Record<Column, string>>, unit: Mapping['unit']): Mapping | null {
  if (!c.ref || !c.amount || !c.currency || !c.at) return null;
  return { ref: c.ref, amount: c.amount, currency: c.currency, at: c.at, fee: c.fee, kind: c.kind, unit };
}

export function sameCsv(a: Csv, b: Csv): boolean {
  if (a.rows.length !== b.rows.length || a.headers.join('\n') !== b.headers.join('\n')) return false;
  return a.rows.every((row, i) => a.headers.every((h) => row[h] === b.rows[i]![h]));
}

export function readCsv(file: File): Promise<Csv> {
  return new Promise((resolve, reject) => {
    Papa.parse<Record<string, string>>(file, {
      header: true,
      skipEmptyLines: 'greedy',
      transformHeader: (h) => h.replace(/^﻿/, '').trim(),
      complete: ({ data, meta, errors }) => {
        const broken = errors.find((e) => e.type === 'Quotes');
        if (broken) reject(new Error(`This file has a quote mark out of place near row ${(broken.row ?? 0) + 2}.`));
        else if (!meta.fields?.length || !data.length) reject(new Error('This file has no rows. Choose a CSV with a header row.'));
        else resolve({ name: file.name, headers: meta.fields, rows: data });
      },
      error: () => reject(new Error("This file couldn't be read. Choose a CSV file.")),
    });
  });
}
