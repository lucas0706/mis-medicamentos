import { Platform } from 'react-native';
import type { SQLiteDatabase } from 'expo-sqlite';
import { getDatabase } from './database';
import {
  cancelMedicationReminders,
  syncMedicationRemindersAfterChange,
} from '../services/reminderSync';

export type MedicationFrequency =
  | 'daily'
  | 'interval'
  | 'specific_days'
  | 'as_needed';

export type MedicationForm =
  | 'tablet'
  | 'oval'
  | 'capsule'
  | 'drops'
  | 'syrup'
  | 'sachet';

export type MedicationColor =
  | 'white'
  | 'blue'
  | 'green'
  | 'red'
  | 'yellow'
  | 'purple';

export interface Medication {
  id: string;
  name: string;
  dosage: string;
  form: MedicationForm;
  color: MedicationColor;
  notes: string | null;
  stock_quantity: number;
  low_stock_threshold: number;
  start_date: string | null;
  end_date: string | null;
  frequency_type: MedicationFrequency;
  interval_hours: number | null;
  active: number;
  created_at: string;
  updated_at: string;
}

export interface MedicationInput {
  name: string;
  dosage: string;
  form?: MedicationForm;
  color?: MedicationColor;
  notes?: string | null;
  stock_quantity?: number;
  low_stock_threshold?: number;
  start_date?: string | null;
  end_date?: string | null;
  frequency_type?: MedicationFrequency;
  interval_hours?: number | null;
  active?: boolean;
}

function generateId(): string {
  return `${Date.now().toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 11)}`;
}

async function withMedicationTransaction(
  db: SQLiteDatabase,
  task: (transaction: SQLiteDatabase) => Promise<void>
): Promise<void> {
  if (Platform.OS === 'web') {
    await db.withTransactionAsync(() => task(db));
    return;
  }

  await db.withExclusiveTransactionAsync(task);
}

function validateMedication(input: MedicationInput): void {
  if (!input.name.trim()) {
    throw new Error('El nombre del medicamento es obligatorio.');
  }

  if (!input.dosage.trim()) {
    throw new Error('La dosis es obligatoria.');
  }

  const stock = input.stock_quantity ?? 0;
  const threshold = input.low_stock_threshold ?? 5;

  if (!Number.isFinite(stock) || stock < 0) {
    throw new Error('El stock no puede ser negativo.');
  }

  if (!Number.isFinite(threshold) || threshold < 0) {
    throw new Error('El umbral de stock no puede ser negativo.');
  }

  if (
    input.frequency_type === 'interval' &&
    (!input.interval_hours ||
      !Number.isInteger(input.interval_hours) ||
      input.interval_hours <= 0)
  ) {
    throw new Error('El intervalo debe ser un número entero positivo.');
  }
}

export async function createMedication(
  input: MedicationInput
): Promise<string> {
  validateMedication(input);

  const db = await getDatabase();
  const id = generateId();
  const now = new Date().toISOString();

  await db.runAsync(
    `INSERT INTO medications (
      id,
      name,
      dosage,
      form,
      color,
      notes,
      stock_quantity,
      low_stock_threshold,
      start_date,
      end_date,
      frequency_type,
      interval_hours,
      active,
      created_at,
      updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    input.name.trim(),
    input.dosage.trim(),
    input.form ?? 'tablet',
    input.color ?? 'white',
    input.notes ?? null,
    input.stock_quantity ?? 0,
    input.low_stock_threshold ?? 5,
    input.start_date ?? null,
    input.end_date ?? null,
    input.frequency_type ?? 'daily',
    input.interval_hours ?? null,
    input.active === false ? 0 : 1,
    now,
    now
  );

  return id;
}

export async function getMedicationById(
  id: string
): Promise<Medication | null> {
  const db = await getDatabase();

  return await db.getFirstAsync<Medication>(
    'SELECT * FROM medications WHERE id = ?',
    id
  );
}

export async function getAllMedications(): Promise<Medication[]> {
  const db = await getDatabase();

  return await db.getAllAsync<Medication>(
    'SELECT * FROM medications ORDER BY active DESC, name COLLATE NOCASE ASC'
  );
}

export async function getActiveMedications(): Promise<Medication[]> {
  const db = await getDatabase();

  return await db.getAllAsync<Medication>(
    `SELECT * FROM medications
     WHERE active = 1
     ORDER BY name COLLATE NOCASE ASC`
  );
}

export async function updateMedication(
  id: string,
  input: MedicationInput
): Promise<void> {
  validateMedication(input);

  const db = await getDatabase();
  const current = await db.getFirstAsync<{
    name: string;
    dosage: string;
    start_date: string | null;
    end_date: string | null;
    frequency_type: MedicationFrequency;
    interval_hours: number | null;
    active: number;
  }>(
    `SELECT name, dosage, start_date, end_date,
            frequency_type, interval_hours, active
     FROM medications
     WHERE id = ?`,
    id
  );

  if (!current) {
    throw new Error('No se encontró el medicamento para actualizar.');
  }

  const active = input.active === false ? 0 : 1;
  const reminderConfigurationChanged =
    current.name !== input.name.trim() ||
    current.dosage !== input.dosage.trim() ||
    current.start_date !== (input.start_date ?? null) ||
    current.end_date !== (input.end_date ?? null) ||
    current.frequency_type !== (input.frequency_type ?? 'daily') ||
    current.interval_hours !== (input.interval_hours ?? null) ||
    current.active !== active;

  if (reminderConfigurationChanged) {
    await cancelMedicationReminders(id);
  }

  const now = new Date().toISOString();

  let updated = false;
  await withMedicationTransaction(db, async (transaction) => {
    const result = await transaction.runAsync(
      `UPDATE medications SET
        name = ?,
        dosage = ?,
        form = ?,
        color = ?,
        notes = ?,
        stock_quantity = ?,
        low_stock_threshold = ?,
        start_date = ?,
        end_date = ?,
        frequency_type = ?,
        interval_hours = ?,
        active = ?,
        updated_at = ?
      WHERE id = ?`,
      input.name.trim(),
      input.dosage.trim(),
      input.form ?? 'tablet',
      input.color ?? 'white',
      input.notes ?? null,
      input.stock_quantity ?? 0,
      input.low_stock_threshold ?? 5,
      input.start_date ?? null,
      input.end_date ?? null,
      input.frequency_type ?? 'daily',
      input.interval_hours ?? null,
      active,
      now,
      id
    );
    updated = result.changes > 0;
  });

  if (!updated) {
    throw new Error('No se encontró el medicamento para actualizar.');
  }

  if (reminderConfigurationChanged) {
    await syncMedicationRemindersAfterChange('actualizar un medicamento');
  }
}

export async function deleteMedication(id: string): Promise<void> {
  const db = await getDatabase();

  await cancelMedicationReminders(id);

  const result = await db.runAsync(
    'DELETE FROM medications WHERE id = ?',
    id
  );

  if (result.changes === 0) {
    throw new Error('No se encontró el medicamento para eliminar.');
  }

  await syncMedicationRemindersAfterChange('eliminar un medicamento');
}

export async function updateMedicationStock(
  id: string,
  quantityChange: number
): Promise<number> {
  if (!Number.isFinite(quantityChange) || quantityChange === 0) {
    throw new Error('El cambio de stock debe ser un número distinto de cero.');
  }

  const db = await getDatabase();
  let newStock = 0;

  await withMedicationTransaction(db, async (transaction) => {
    const medication = await transaction.getFirstAsync<{
      stock_quantity: number;
    }>(
      'SELECT stock_quantity FROM medications WHERE id = ?',
      id
    );

    if (!medication) {
      throw new Error('No se encontró el medicamento.');
    }

    newStock = medication.stock_quantity + quantityChange;

    const result = await transaction.runAsync(
      `UPDATE medications
       SET stock_quantity = stock_quantity + ?,
           updated_at = ?
       WHERE id = ? AND stock_quantity + ? >= 0`,
      quantityChange,
      new Date().toISOString(),
      id,
      quantityChange
    );

    if (result.changes === 0) {
      throw new Error('No hay stock suficiente para esta operación.');
    }
  });

  return newStock;
}

export async function getLowStockMedications(): Promise<Medication[]> {
  const db = await getDatabase();

  return await db.getAllAsync<Medication>(
    `SELECT * FROM medications
     WHERE active = 1
       AND stock_quantity <= low_stock_threshold
     ORDER BY stock_quantity ASC`
  );
}
