import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import ts from 'typescript';

const source = await readFile(
  new URL('../src/database/medicationFrequency.ts', import.meta.url),
  'utf8'
);
const javascript = ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.ES2022,
    target: ts.ScriptTarget.ES2022,
  },
}).outputText;
const { toStoredFrequency, fromStoredFrequency } = await import(
  `data:text/javascript;base64,${Buffer.from(javascript).toString('base64')}`
);

test('stores one-time frequency without changing the stored frequency type', () => {
  assert.deepEqual(toStoredFrequency('once'), {
    frequency_type: 'daily',
    frequency_cycle: 'once',
  });
});

test('restores one-time frequency from its stored cycle', () => {
  assert.equal(fromStoredFrequency('daily', 'once'), 'once');
});

test('keeps legacy SOS frequency readable', () => {
  assert.equal(fromStoredFrequency('as_needed', 'none'), 'as_needed');
});
