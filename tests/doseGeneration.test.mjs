import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import ts from 'typescript';

const source = await readFile(
  new URL('../src/utils/doseGeneration.ts', import.meta.url),
  'utf8'
);
const javascript = ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.ES2022,
    target: ts.ScriptTarget.ES2022,
  },
}).outputText;
const { isMedicationEligibleForDoseGeneration } = await import(
  `data:text/javascript;base64,${Buffer.from(javascript).toString('base64')}`
);

const medication = (overrides = {}) => ({
  frequency_type: 'daily',
  frequency_cycle: 'none',
  active: 1,
  reminders_enabled: 1,
  reminder_suspension_reason: 'none',
  ...overrides,
});

test('generates scheduled doses when reminders are disabled', () => {
  assert.equal(
    isMedicationEligibleForDoseGeneration(medication({ reminders_enabled: 0 })),
    true
  );
});

test('generates scheduled doses during manual reminder suspension', () => {
  assert.equal(
    isMedicationEligibleForDoseGeneration(
      medication({ reminder_suspension_reason: 'manual' })
    ),
    true
  );
});

test('does not generate scheduled doses during stock suspension', () => {
  assert.equal(
    isMedicationEligibleForDoseGeneration(
      medication({ reminder_suspension_reason: 'stock' })
    ),
    false
  );
});

test('does not generate scheduled doses for inactive medications', () => {
  assert.equal(
    isMedicationEligibleForDoseGeneration(medication({ active: 0 })),
    false
  );
});

test('does not generate scheduled doses for one-time medications', () => {
  assert.equal(
    isMedicationEligibleForDoseGeneration(
      medication({ frequency_cycle: 'once' })
    ),
    false
  );
});

test('does not generate scheduled doses for SOS medications', () => {
  assert.equal(
    isMedicationEligibleForDoseGeneration(
      medication({ frequency_type: 'as_needed' })
    ),
    false
  );
});
