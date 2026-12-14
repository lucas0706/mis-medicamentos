import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import ts from 'typescript';

const source = await readFile(
  new URL('../src/utils/reminderVisibility.ts', import.meta.url),
  'utf8'
);
const javascript = ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.ES2022,
    target: ts.ScriptTarget.ES2022,
  },
}).outputText;
const { getVisibleScheduledDoses } = await import(
  `data:text/javascript;base64,${Buffer.from(javascript).toString('base64')}`
);

function dayAt(offset, hour) {
  const date = new Date();
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() + offset);
  date.setHours(hour);
  return date.toISOString();
}

function dose(id, medicationId, scheduledAt, status = 'pending') {
  return { id, medication_id: medicationId, scheduled_at: scheduledAt, status };
}

function medication(overrides = {}) {
  return {
    frequency_type: 'daily',
    active: 1,
    reminders_enabled: 1,
    reminders_enabled_since: null,
    reminder_suspension_reason: 'none',
    ...overrides,
  };
}

test('keeps pending doses visible when reminders are disabled', () => {
  const doses = [
    dose('disabled-today', 'disabled', dayAt(0, 7)),
    dose('disabled-tomorrow', 'disabled', dayAt(1, 7)),
  ];
  const medications = new Map([
    ['disabled', medication({ reminders_enabled: 0 })],
  ]);

  assert.deepEqual(
    getVisibleScheduledDoses(doses, medications).map(({ id }) => id),
    ['disabled-today', 'disabled-tomorrow']
  );
});

test('keeps pending doses visible during manual suspension and after reactivation', () => {
  const doses = [
    dose('before-reactivation', 'manual', dayAt(0, 7)),
    dose('after-reactivation', 'active', dayAt(0, 20)),
  ];
  const medications = new Map([
    [
      'manual',
      medication({
        reminders_enabled: 0,
        reminder_suspension_reason: 'manual',
      }),
    ],
    [
      'active',
      medication({ reminders_enabled_since: dayAt(0, 12) }),
    ],
  ]);

  assert.deepEqual(
    getVisibleScheduledDoses(doses, medications).map(({ id }) => id),
    ['before-reactivation', 'after-reactivation']
  );
});

test('hides pending doses for inactive and stock-suspended medications', () => {
  const doses = [
    dose('inactive', 'inactive', dayAt(0, 8)),
    dose('stock', 'stock', dayAt(0, 9)),
  ];
  const medications = new Map([
    ['inactive', medication({ active: 0 })],
    ['stock', medication({ reminder_suspension_reason: 'stock' })],
  ]);

  assert.deepEqual(getVisibleScheduledDoses(doses, medications), []);
});

test('keeps a pending one-time dose visible on its scheduled date', () => {
  const doses = [dose('once-pending', 'once', dayAt(1, 9))];
  const medications = new Map([
    ['once', medication({ frequency_type: 'once' })],
  ]);

  assert.deepEqual(
    getVisibleScheduledDoses(doses, medications).map(({ id }) => id),
    ['once-pending']
  );
});

test('does not treat SOS medications as scheduled reminder doses', () => {
  const doses = [dose('sos', 'as-needed', dayAt(0, 12))];
  const medications = new Map([
    ['as-needed', medication({ frequency_type: 'as_needed' })],
  ]);

  assert.deepEqual(getVisibleScheduledDoses(doses, medications), []);
});

test('keeps taken and skipped doses visible through inactive, stock, manual and disabled states', () => {
  const doses = [
    dose('taken-manual', 'manual', dayAt(0, 9), 'taken'),
    dose('skipped-stock', 'stock', dayAt(0, 10), 'skipped'),
    dose('taken-disabled', 'disabled', dayAt(0, 11), 'taken'),
    dose('taken-inactive', 'inactive', dayAt(0, 12), 'taken'),
  ];
  const medications = new Map([
    ['manual', medication({ reminder_suspension_reason: 'manual' })],
    ['stock', medication({ reminder_suspension_reason: 'stock' })],
    ['disabled', medication({ reminders_enabled: 0 })],
    ['inactive', medication({ active: 0 })],
  ]);

  assert.deepEqual(
    getVisibleScheduledDoses(doses, medications).map(({ id }) => id),
    ['taken-manual', 'skipped-stock', 'taken-disabled', 'taken-inactive']
  );
});
