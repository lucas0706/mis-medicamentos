import * as SQLite from 'expo-sqlite';

const DATABASE_NAME = 'mis-medicamentos.db';

let databaseInstance: SQLite.SQLiteDatabase | null = null;
let initializationPromise: Promise<SQLite.SQLiteDatabase> | null = null;
let transactionQueue: Promise<void> = Promise.resolve();

export function withDatabaseTransaction<T>(
  db: SQLite.SQLiteDatabase,
  task: (transaction: SQLite.SQLiteDatabase) => Promise<T>,
  options: {
    transaction?: SQLite.SQLiteDatabase;
    exclusive?: boolean;
  } = {}
): Promise<T> {
  if (options.transaction) {
    return task(options.transaction);
  }

  const pendingTransaction = transactionQueue.then(async () => {
    let result!: T;
    if (options.exclusive) {
      await db.withExclusiveTransactionAsync(async (transaction) => {
        result = await task(transaction);
      });
    } else {
      await db.withTransactionAsync(async () => {
        result = await task(db);
      });
    }

    return result;
  });

  transactionQueue = pendingTransaction.then(
    () => undefined,
    () => undefined
  );

  return pendingTransaction;
}

async function addColumnIfMissing(
  db: SQLite.SQLiteDatabase,
  table: string,
  column: string,
  definition: string
): Promise<void> {
  const columns = await db.getAllAsync<{ name: string }>(
    `PRAGMA table_info(${table})`
  );

  if (!columns.some((item) => item.name === column)) {
    await db.execAsync(
      `ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`
    );
  }
}

async function migrateMedicationFrequencyCycleConstraint(
  db: SQLite.SQLiteDatabase
): Promise<void> {
  const table = await db.getFirstAsync<{ sql: string | null }>(
    "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'medications'"
  );

  // Las instalaciones nuevas ya incluyen 'once' en la restricción.
  if (table?.sql?.includes("'once'")) return;

  await db.execAsync('PRAGMA foreign_keys = OFF');
  try {
    await withDatabaseTransaction(db, async (transaction) => {
      await transaction.execAsync(`
        CREATE TABLE medications_rebuild (
          id TEXT PRIMARY KEY NOT NULL,
          name TEXT NOT NULL,
          dosage TEXT NOT NULL,
          form TEXT NOT NULL DEFAULT 'tablet',
          color TEXT NOT NULL DEFAULT 'white',
          secondary_color TEXT,
          notes TEXT,
          stock_quantity REAL NOT NULL DEFAULT 0,
          track_stock INTEGER NOT NULL DEFAULT 1,
          suspend_reminders_on_empty_stock INTEGER NOT NULL DEFAULT 0
            CHECK (suspend_reminders_on_empty_stock IN (0, 1)),
          reminder_suspension_reason TEXT NOT NULL DEFAULT 'none'
            CHECK (reminder_suspension_reason IN ('none', 'manual', 'stock')),
          reminders_enabled INTEGER NOT NULL DEFAULT 1
            CHECK (reminders_enabled IN (0, 1)),
          reminders_enabled_since TEXT,
          low_stock_threshold REAL NOT NULL DEFAULT 5,
          start_date TEXT,
          end_date TEXT,
          frequency_type TEXT NOT NULL DEFAULT 'daily'
            CHECK (frequency_type IN ('daily','interval','specific_days','as_needed')),
          frequency_cycle TEXT NOT NULL DEFAULT 'none'
            CHECK (frequency_cycle IN ('none', 'weekly', 'monthly', 'once')),
          interval_hours INTEGER,
          active INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        INSERT INTO medications_rebuild (
          id, name, dosage, form, color, secondary_color, notes,
          stock_quantity, track_stock, suspend_reminders_on_empty_stock,
          reminder_suspension_reason, reminders_enabled, reminders_enabled_since,
          low_stock_threshold, start_date, end_date, frequency_type,
          frequency_cycle, interval_hours, active, created_at, updated_at
        )
        SELECT
          id, name, dosage, form, color, secondary_color, notes,
          stock_quantity, track_stock, suspend_reminders_on_empty_stock,
          reminder_suspension_reason, reminders_enabled, reminders_enabled_since,
          low_stock_threshold, start_date, end_date, frequency_type,
          frequency_cycle, interval_hours, active, created_at, updated_at
        FROM medications;

        DROP TABLE medications;
        ALTER TABLE medications_rebuild RENAME TO medications;
      `);

      const violations = await transaction.getAllAsync<{ table: string }>(
        'PRAGMA foreign_key_check'
      );
      if (violations.length > 0) {
        throw new Error(
          `La migración de frecuencias encontró ${violations.length} referencias foráneas inválidas.`
        );
      }
    });
  } finally {
    await db.execAsync('PRAGMA foreign_keys = ON');
  }
}

async function migrateDoseLogMedicationReference(
  db: SQLite.SQLiteDatabase
): Promise<void> {
  const columns = await db.getAllAsync<{
    name: string;
    notnull: number;
  }>('PRAGMA table_info(dose_logs)');
  const medicationId = columns.find((column) => column.name === 'medication_id');
  const foreignKeys = await db.getAllAsync<{
    from: string;
    on_delete: string;
    table: string;
  }>('PRAGMA foreign_key_list(dose_logs)');
  const medicationForeignKey = foreignKeys.find(
    (foreignKey) =>
      foreignKey.from === 'medication_id' &&
      foreignKey.table === 'medications'
  );

  if (
    medicationId?.notnull === 0 &&
    columns.find((column) => column.name === 'dose_amount')?.notnull === 0 &&
    columns.find((column) => column.name === 'dose_unit')?.notnull === 0 &&
    medicationForeignKey?.on_delete.toUpperCase() === 'SET NULL'
  ) {
    return;
  }

  await db.execAsync('PRAGMA foreign_keys = OFF');
  try {
    await withDatabaseTransaction(db, async (transaction) => {
      await transaction.execAsync(`
        CREATE TABLE dose_logs_rebuild (
          id TEXT PRIMARY KEY NOT NULL,
          medication_id TEXT,
          scheduled_at TEXT NOT NULL,
          taken_at TEXT,
          status TEXT NOT NULL DEFAULT 'pending'
            CHECK (status IN ('pending', 'taken', 'skipped')),
          dose_amount REAL,
          dose_unit TEXT,
          units_per_dose REAL NOT NULL DEFAULT 1,
          medication_name_snapshot TEXT,
          medication_color_snapshot TEXT,
          secondary_color_snapshot TEXT,
          dose_type TEXT CHECK (
            dose_type IS NULL OR dose_type IN ('scheduled', 'as_needed')
          ),
          stock_deducted REAL NOT NULL DEFAULT 0,
          notes TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          FOREIGN KEY (medication_id) REFERENCES medications(id) ON DELETE SET NULL,
          UNIQUE (medication_id, scheduled_at),
          CHECK (dose_amount IS NULL OR dose_amount > 0),
          CHECK (units_per_dose > 0)
        )
      `);

      await transaction.runAsync(
        `INSERT INTO dose_logs_rebuild (
          id,
          medication_id,
          scheduled_at,
          taken_at,
          status,
          dose_amount,
          dose_unit,
          units_per_dose,
          medication_name_snapshot,
          medication_color_snapshot,
          secondary_color_snapshot,
          dose_type,
          stock_deducted,
          notes,
          created_at,
          updated_at
        )
        SELECT
          id,
          medication_id,
          scheduled_at,
          taken_at,
          status,
          dose_amount,
          dose_unit,
          units_per_dose,
          medication_name_snapshot,
          medication_color_snapshot,
          secondary_color_snapshot,
          dose_type,
          stock_deducted,
          notes,
          created_at,
          updated_at
        FROM dose_logs`
      );

      await transaction.execAsync(`
        DROP TABLE dose_logs;
        ALTER TABLE dose_logs_rebuild RENAME TO dose_logs;

        CREATE INDEX idx_dose_logs_date ON dose_logs(scheduled_at);
        CREATE INDEX idx_dose_logs_taken_at ON dose_logs(taken_at);
        CREATE INDEX idx_dose_logs_medication ON dose_logs(medication_id);
      `);

      const violations = await transaction.getAllAsync<{
        table: string;
      }>('PRAGMA foreign_key_check');
      if (violations.length > 0) {
        throw new Error(
          `La migración de tomas encontró ${violations.length} referencias foráneas inválidas.`
        );
      }
    });
  } finally {
    await db.execAsync('PRAGMA foreign_keys = ON');
  }
}

async function migrateOptionalScheduleDoseFields(
  db: SQLite.SQLiteDatabase
): Promise<void> {
  const columns = await db.getAllAsync<{ name: string; notnull: number }>(
    'PRAGMA table_info(medication_schedules)'
  );
  const amount = columns.find((column) => column.name === 'dose_amount');
  const unit = columns.find((column) => column.name === 'dose_unit');
  if (amount?.notnull === 0 && unit?.notnull === 0) return;

  await db.execAsync('PRAGMA foreign_keys = OFF');
  try {
    await withDatabaseTransaction(db, async (transaction) => {
      await transaction.execAsync(`
        CREATE TABLE medication_schedules_rebuild (
          id TEXT PRIMARY KEY NOT NULL,
          medication_id TEXT NOT NULL,
          weekday INTEGER,
          day_of_month INTEGER
            CHECK (day_of_month IS NULL OR (day_of_month >= 1 AND day_of_month <= 31)),
          hour INTEGER NOT NULL,
          minute INTEGER NOT NULL,
          dose_amount REAL,
          dose_unit TEXT,
          units_per_dose REAL NOT NULL DEFAULT 1,
          enabled INTEGER NOT NULL DEFAULT 1,
          FOREIGN KEY (medication_id) REFERENCES medications(id) ON DELETE SET NULL,
          CHECK (weekday IS NULL OR (weekday >= 1 AND weekday <= 7)),
          CHECK (hour >= 0 AND hour <= 23),
          CHECK (minute >= 0 AND minute <= 59),
          CHECK (dose_amount IS NULL OR dose_amount > 0),
          CHECK (units_per_dose > 0)
        );

        INSERT INTO medication_schedules_rebuild (
          id, medication_id, weekday, day_of_month, hour, minute,
          dose_amount, dose_unit, units_per_dose, enabled
        )
        SELECT
          id, medication_id, weekday, day_of_month, hour, minute,
          dose_amount, dose_unit, units_per_dose, enabled
        FROM medication_schedules;

        DROP TABLE medication_schedules;
        ALTER TABLE medication_schedules_rebuild RENAME TO medication_schedules;
        CREATE INDEX IF NOT EXISTS idx_schedules_medication
          ON medication_schedules(medication_id);
      `);
      const violations = await transaction.getAllAsync<{ table: string }>(
        'PRAGMA foreign_key_check'
      );
      if (violations.length > 0) {
        throw new Error(
          `La migración de horarios encontró ${violations.length} referencias foráneas inválidas.`
        );
      }
    });
  } finally {
    await db.execAsync('PRAGMA foreign_keys = ON');
  }
}

export async function getDatabase(): Promise<SQLite.SQLiteDatabase> {
  if (databaseInstance) return databaseInstance;
  if (initializationPromise) return initializationPromise;

  initializationPromise = (async () => {
    const db = await SQLite.openDatabaseAsync(DATABASE_NAME);

    await db.execAsync(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS medications (
        id TEXT PRIMARY KEY NOT NULL,
        name TEXT NOT NULL,
        dosage TEXT NOT NULL,
        form TEXT NOT NULL DEFAULT 'tablet',
        color TEXT NOT NULL DEFAULT 'white',
        secondary_color TEXT,
        notes TEXT,
        stock_quantity REAL NOT NULL DEFAULT 0,
        track_stock INTEGER NOT NULL DEFAULT 1,
        suspend_reminders_on_empty_stock INTEGER NOT NULL DEFAULT 0
          CHECK (suspend_reminders_on_empty_stock IN (0, 1)),
        reminder_suspension_reason TEXT NOT NULL DEFAULT 'none'
          CHECK (reminder_suspension_reason IN ('none', 'manual', 'stock')),
        reminders_enabled INTEGER NOT NULL DEFAULT 1
          CHECK (reminders_enabled IN (0, 1)),
        reminders_enabled_since TEXT,
        low_stock_threshold REAL NOT NULL DEFAULT 5,
        start_date TEXT,
        end_date TEXT,
        frequency_type TEXT NOT NULL DEFAULT 'daily'
          CHECK (frequency_type IN ('daily','interval','specific_days','as_needed')),
        frequency_cycle TEXT NOT NULL DEFAULT 'none'
          CHECK (frequency_cycle IN ('none', 'weekly', 'monthly', 'once')),
        interval_hours INTEGER,
        active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS medication_schedules (
        id TEXT PRIMARY KEY NOT NULL,
        medication_id TEXT NOT NULL,
        weekday INTEGER,
        day_of_month INTEGER
          CHECK (day_of_month IS NULL OR (day_of_month >= 1 AND day_of_month <= 31)),
        hour INTEGER NOT NULL,
        minute INTEGER NOT NULL,
        dose_amount REAL,
        dose_unit TEXT,
        units_per_dose REAL NOT NULL DEFAULT 1,
        enabled INTEGER NOT NULL DEFAULT 1,
        FOREIGN KEY (medication_id) REFERENCES medications(id) ON DELETE SET NULL,
        CHECK (weekday IS NULL OR (weekday >= 1 AND weekday <= 7)),
        CHECK (hour >= 0 AND hour <= 23),
        CHECK (minute >= 0 AND minute <= 59),
        CHECK (dose_amount IS NULL OR dose_amount > 0),
        CHECK (units_per_dose > 0)
      );

      CREATE TABLE IF NOT EXISTS dose_logs (
        id TEXT PRIMARY KEY NOT NULL,
        medication_id TEXT,
        scheduled_at TEXT NOT NULL,
        taken_at TEXT,
        status TEXT NOT NULL DEFAULT 'pending'
          CHECK (status IN ('pending', 'taken', 'skipped')),
        dose_amount REAL,
        dose_unit TEXT,
        units_per_dose REAL NOT NULL DEFAULT 1,
        medication_name_snapshot TEXT,
        medication_color_snapshot TEXT,
        secondary_color_snapshot TEXT,
        dose_type TEXT CHECK (
          dose_type IS NULL OR dose_type IN ('scheduled', 'as_needed')
        ),
        stock_deducted REAL NOT NULL DEFAULT 0,
        notes TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (medication_id) REFERENCES medications(id) ON DELETE SET NULL,
        UNIQUE (medication_id, scheduled_at),
        CHECK (dose_amount IS NULL OR dose_amount > 0),
        CHECK (units_per_dose > 0)
      );

      CREATE TABLE IF NOT EXISTS notification_reminders (
        id TEXT PRIMARY KEY NOT NULL,
        medication_id TEXT NOT NULL,
        dose_id TEXT REFERENCES dose_logs(id) ON DELETE CASCADE,
        notification_id TEXT NOT NULL UNIQUE,
        scheduled_at TEXT NOT NULL,
        reminder_type TEXT NOT NULL DEFAULT 'dose',
        status TEXT NOT NULL DEFAULT 'scheduled'
          CHECK (status IN ('scheduled', 'delivered', 'cancelled', 'completed')),
        created_at TEXT NOT NULL,
        FOREIGN KEY (medication_id) REFERENCES medications(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_schedules_medication
        ON medication_schedules(medication_id);

      CREATE INDEX IF NOT EXISTS idx_dose_logs_date
        ON dose_logs(scheduled_at);

      CREATE INDEX IF NOT EXISTS idx_dose_logs_taken_at
        ON dose_logs(taken_at);

      CREATE INDEX IF NOT EXISTS idx_dose_logs_medication
        ON dose_logs(medication_id);

      CREATE INDEX IF NOT EXISTS idx_reminders_medication
        ON notification_reminders(medication_id);

      CREATE INDEX IF NOT EXISTS idx_reminders_notification
        ON notification_reminders(notification_id);
    `);

    // Migraciones para instalaciones anteriores.
    await addColumnIfMissing(
      db,
      'medications',
      'track_stock',
      'INTEGER NOT NULL DEFAULT 1'
    );

    await addColumnIfMissing(db, 'medications', 'secondary_color', 'TEXT');

    await addColumnIfMissing(
      db,
      'medications',
      'suspend_reminders_on_empty_stock',
      'INTEGER NOT NULL DEFAULT 0 CHECK (suspend_reminders_on_empty_stock IN (0, 1))'
    );

    await addColumnIfMissing(
      db,
      'medications',
      'reminder_suspension_reason',
      "TEXT NOT NULL DEFAULT 'none' CHECK (reminder_suspension_reason IN ('none', 'manual', 'stock'))"
    );

    await addColumnIfMissing(
      db,
      'medications',
      'reminders_enabled',
      'INTEGER NOT NULL DEFAULT 1 CHECK (reminders_enabled IN (0, 1))'
    );

    await addColumnIfMissing(
      db,
      'medications',
      'reminders_enabled_since',
      'TEXT'
    );

    await addColumnIfMissing(
      db,
      'medications',
      'frequency_cycle',
      "TEXT NOT NULL DEFAULT 'none'"
    );

    await addColumnIfMissing(
      db,
      'medication_schedules',
      'day_of_month',
      'INTEGER'
    );

    await addColumnIfMissing(
      db,
      'medication_schedules',
      'units_per_dose',
      'REAL NOT NULL DEFAULT 1'
    );

    await addColumnIfMissing(
      db,
      'medication_schedules',
      'dose_amount',
      'REAL'
    );

    await addColumnIfMissing(
      db,
      'medication_schedules',
      'dose_unit',
      'TEXT'
    );

    await addColumnIfMissing(
      db,
      'dose_logs',
      'units_per_dose',
      'REAL NOT NULL DEFAULT 1'
    );

    await addColumnIfMissing(
      db,
      'dose_logs',
      'dose_amount',
      'REAL'
    );

    await addColumnIfMissing(
      db,
      'dose_logs',
      'dose_unit',
      'TEXT'
    );

    await addColumnIfMissing(
      db,
      'dose_logs',
      'medication_name_snapshot',
      'TEXT'
    );

    await addColumnIfMissing(
      db,
      'dose_logs',
      'medication_color_snapshot',
      'TEXT'
    );

    await addColumnIfMissing(
      db,
      'dose_logs',
      'secondary_color_snapshot',
      'TEXT'
    );

    await addColumnIfMissing(
      db,
      'dose_logs',
      'dose_type',
      "TEXT CHECK (dose_type IS NULL OR dose_type IN ('scheduled', 'as_needed'))"
    );

    await db.execAsync(`
      UPDATE dose_logs
      SET medication_name_snapshot = COALESCE(
            medication_name_snapshot,
            (SELECT name FROM medications
             WHERE medications.id = dose_logs.medication_id)
          ),
          medication_color_snapshot = COALESCE(
            medication_color_snapshot,
            (SELECT color FROM medications
             WHERE medications.id = dose_logs.medication_id)
          ),
          secondary_color_snapshot = COALESCE(
            secondary_color_snapshot,
            (SELECT secondary_color FROM medications
             WHERE medications.id = dose_logs.medication_id)
          ),
          dose_type = COALESCE(
            dose_type,
            (SELECT CASE
              WHEN frequency_type = 'as_needed' THEN 'as_needed'
              ELSE 'scheduled'
            END
            FROM medications
            WHERE medications.id = dose_logs.medication_id)
          )
      WHERE EXISTS (
        SELECT 1 FROM medications
        WHERE medications.id = dose_logs.medication_id
      )
        AND (
          medication_name_snapshot IS NULL
          OR medication_color_snapshot IS NULL
          OR secondary_color_snapshot IS NULL
          OR dose_type IS NULL
        );
    `);

    await migrateMedicationFrequencyCycleConstraint(db);\n\n    await migrateOptionalScheduleDoseFields(db);
    await migrateDoseLogMedicationReference(db);

    await addColumnIfMissing(
      db,
      'notification_reminders',
      'dose_id',
      'TEXT REFERENCES dose_logs(id) ON DELETE CASCADE'
    );

    await db.execAsync(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_reminders_dose
      ON notification_reminders(dose_id)
      WHERE dose_id IS NOT NULL;
    `);

    databaseInstance = db;
    return db;
  })();

  try {
    return await initializationPromise;
  } catch (error) {
    initializationPromise = null;
    throw error;
  }
}
