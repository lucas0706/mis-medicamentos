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

function dose(id, medicationId, scheduledAt) {
  return { id, medication_id: medicationId, scheduled_at: scheduledAt };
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

test('hides disabled reminders for today and future dates', () => {
  const doses = [
    dose('disabled-today', 'disabled', dayAt(0, 12)),
    dose('disabled-tomorrow', 'disabled', dayAt(1, 12)),
  ];
  const medications = new Map([
    [
      'disabled',
      medication({ reminders_enabled: 0 }),
    ],
  ]);

  assert.deepEqual(getVisibleScheduledDoses(doses, medications), []);
});

test('shows only enabled medication doses when statuses are mixed', () => {
  const doses = [
    dose('active-today', 'active', dayAt(0, 12)),
    dose('suspended-today', 'suspended', dayAt(0, 13)),
    dose('active-tomorrow', 'active', dayAt(1, 12)),
    dose('suspended-tomorrow', 'suspended', dayAt(1, 13)),
  ];
  const medications = new Map([
    [
      'active',
      medication(),
    ],
    [
      'suspended',
      medication({
        reminders_enabled: 0,
        reminder_suspension_reason: 'manual',
      }),
    ],
  ]);

  assert.deepEqual(
    getVisibleScheduledDoses(doses, medications).map(({ id }) => id),
    ['active-today', 'active-tomorrow']
  );
});

test('reactivation exposes only doses scheduled at or after activation', () => {
  const doses = [
    dose('before-reactivation', 'medication', dayAt(0, 12)),
    dose('at-reactivation', 'medication', dayAt(1, 12)),
    dose('after-reactivation', 'medication', dayAt(1, 13)),
  ];
  const medications = new Map([
    [
      'medication',
      medication({ reminders_enabled_since: dayAt(1, 12) }),
    ],
  ]);

  assert.deepEqual(
    getVisibleScheduledDoses(doses, medications).map(({ id }) => id),
    ['after-reactivation']
  );
});

test('does not treat SOS medications as scheduled reminder doses', () => {
  const doses = [dose('sos', 'as-needed', dayAt(0, 12))];
  const medications = new Map([
    [
      'as-needed',
      medication({ frequency_type: 'as_needed' }),
    ],
  ]);

  assert.deepEqual(getVisibleScheduledDoses(doses, medications), []);
});

test('keeps taken doses visible through manual, stock, and disabled states', () => {
  const doses = [
    { ...dose('taken-manual', 'manual', dayAt(0, 9)), status: 'taken' },
    { ...dose('pending-manual', 'manual', dayAt(0, 12)), status: 'pending' },
    { ...dose('taken-stock', 'stock', dayAt(0, 10)), status: 'taken' },
    { ...dose('pending-stock', 'stock', dayAt(0, 13)), status: 'pending' },
    { ...dose('taken-disabled', 'disabled', dayAt(0, 11)), status: 'taken' },
    { ...dose('pending-disabled', 'disabled', dayAt(0, 14)), status: 'pending' },
  ];
  const medications = new Map([
    ['manual', medication({ reminder_suspension_reason: 'manual' })],
    ['stock', medication({ reminder_suspension_reason: 'stock' })],
    ['disabled', medication({ reminders_enabled: 0 })],
  ]);

  assert.deepEqual(
    getVisibleScheduledDoses(doses, medications).map(({ id }) => id),
    ['taken-manual', 'taken-stock', 'taken-disabled']
  );
});
