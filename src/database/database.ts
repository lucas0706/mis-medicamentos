import * as SQLite from 'expo-sqlite';

const DATABASE_NAME = 'mis-medicamentos.db';

let databaseInstance: SQLite.SQLiteDatabase | null = null;
let initializationPromise: Promise<SQLite.SQLiteDatabase> | null = null;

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
        notes TEXT,
        stock_quantity REAL NOT NULL DEFAULT 0,
        low_stock_threshold REAL NOT NULL DEFAULT 5,
        start_date TEXT,
        end_date TEXT,
        frequency_type TEXT NOT NULL DEFAULT 'daily'
          CHECK (frequency_type IN ('daily','interval','specific_days','as_needed')),
        interval_hours INTEGER,
        active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS medication_schedules (
        id TEXT PRIMARY KEY NOT NULL,
        medication_id TEXT NOT NULL,
        weekday INTEGER,
        hour INTEGER NOT NULL,
        minute INTEGER NOT NULL,
        dose_amount REAL NOT NULL DEFAULT 1,
        dose_unit TEXT NOT NULL DEFAULT 'unidad',
        units_per_dose REAL NOT NULL DEFAULT 1,
        enabled INTEGER NOT NULL DEFAULT 1,
        FOREIGN KEY (medication_id) REFERENCES medications(id) ON DELETE CASCADE,
        CHECK (weekday IS NULL OR (weekday >= 1 AND weekday <= 7)),
        CHECK (hour >= 0 AND hour <= 23),
        CHECK (minute >= 0 AND minute <= 59),
        CHECK (dose_amount > 0),
        CHECK (units_per_dose > 0)
      );

      CREATE TABLE IF NOT EXISTS dose_logs (
        id TEXT PRIMARY KEY NOT NULL,
        medication_id TEXT NOT NULL,
        scheduled_at TEXT NOT NULL,
        taken_at TEXT,
        status TEXT NOT NULL DEFAULT 'pending'
          CHECK (status IN ('pending', 'taken', 'skipped')),
        dose_amount REAL NOT NULL DEFAULT 1,
        dose_unit TEXT NOT NULL DEFAULT 'unidad',
        units_per_dose REAL NOT NULL DEFAULT 1,
        stock_deducted REAL NOT NULL DEFAULT 0,
        notes TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (medication_id) REFERENCES medications(id) ON DELETE CASCADE,
        UNIQUE (medication_id, scheduled_at),
        CHECK (dose_amount > 0),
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
      'medication_schedules',
      'units_per_dose',
      'REAL NOT NULL DEFAULT 1'
    );

    await addColumnIfMissing(
      db,
      'medication_schedules',
      'dose_amount',
      'REAL NOT NULL DEFAULT 1'
    );

    await addColumnIfMissing(
      db,
      'medication_schedules',
      'dose_unit',
      "TEXT NOT NULL DEFAULT 'unidad'"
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
      'REAL NOT NULL DEFAULT 1'
    );

    await addColumnIfMissing(
      db,
      'dose_logs',
      'dose_unit',
      "TEXT NOT NULL DEFAULT 'unidad'"
    );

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
