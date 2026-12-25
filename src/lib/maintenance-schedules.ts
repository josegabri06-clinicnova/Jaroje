import { createDbClient } from '@/lib/db-client';

const supabase = createDbClient();

/** Trabajo de mantenimiento que se repite: la app crea la tarea cuando llega su fecha */
export interface MaintenanceSchedule {
  id: string;
  room: string;
  description: string;
  /** "1 week", "3 months", "1 year"… */
  period: string;
  last_triggered: string | null;
  next_trigger: string;
}

const KEY = 'maintenance_schedules';

export async function loadSchedules(): Promise<MaintenanceSchedule[]> {
  const { data, error } = await supabase.from('settings').select('value').eq('key', KEY).maybeSingle();
  if (error) throw error;
  if (!data?.value) return [];
  return (typeof data.value === 'string' ? JSON.parse(data.value) : data.value) || [];
}

export async function saveSchedules(list: MaintenanceSchedule[]) {
  const { error } = await supabase.from('settings').upsert({ key: KEY, value: JSON.stringify(list) }, { onConflict: 'key' });
  if (error) throw error;
}

/** Siguiente fecha: `from` + el periodo; si el periodo no se entiende, un mes después */
export function nextTrigger(period: string, from = new Date()): string {
  const [amount, unit = 'month'] = period.split(' ');
  const n = parseInt(amount) || 1;
  const next = new Date(from);
  if (unit.startsWith('day')) next.setDate(next.getDate() + n);
  else if (unit.startsWith('week')) next.setDate(next.getDate() + n * 7);
  else if (unit.startsWith('year')) next.setFullYear(next.getFullYear() + n);
  else next.setMonth(next.getMonth() + (unit.startsWith('month') ? n : 1));
  return next.toISOString();
}

/** La programación después de haber creado su tarea ahora */
export const afterTrigger = (item: MaintenanceSchedule): MaintenanceSchedule => {
  const now = new Date();
  return { ...item, last_triggered: now.toISOString(), next_trigger: nextTrigger(item.period, now) };
};

/** Cómo queda firmada la tarea: por defecto la creó el sistema; la cuenta de Mantenimiento marca las que ella fuerza */
export interface TaskOrigin { tag: string; reportedBy: string }
export const SYSTEM_ORIGIN: TaskOrigin = { tag: '[PROGRAMADO]', reportedBy: 'Sistema' };
export const STAFF_FORCED_ORIGIN: TaskOrigin = { tag: '[FORZADO MANUAL]', reportedBy: 'Mantenimiento' };

/** Crea la tarea de una programación y devuelve su id */
export async function createScheduledTask(item: MaintenanceSchedule, origin = SYSTEM_ORIGIN): Promise<string> {
  const { data, error } = await supabase.from('tasks').insert([{
    room: item.room,
    description: `${origin.tag} ${item.description}`,
    type: 'mantenimiento',
    status: 'nuevo',
    reported_by: origin.reportedBy,
    direction: 'admin_to_staff',
  }]).select();
  if (error) throw error;
  return data?.[0]?.id || '';
}

/**
 * Crea las tareas cuya fecha ya llegó y guarda la siguiente de cada una. Devuelve la lista al día.
 * `onCreated` anota cada tarea en el historial.
 */
export async function runDueSchedules(
  list: MaintenanceSchedule[],
  onCreated: (item: MaintenanceSchedule, taskId: string) => Promise<void>,
): Promise<MaintenanceSchedule[]> {
  const endOfToday = new Date().setHours(23, 59, 59, 999);
  const updated: MaintenanceSchedule[] = [];
  for (const item of list) {
    if (!(new Date(item.next_trigger).getTime() <= endOfToday)) {
      updated.push(item);
      continue;
    }
    try {
      const taskId = await createScheduledTask(item);
      await onCreated(item, taskId);
      updated.push(afterTrigger(item));
    } catch (err) {
      console.error('Error al disparar tarea programada:', err);
      updated.push(item);
    }
  }
  if (updated.some((item, i) => item !== list[i])) {
    try {
      await saveSchedules(updated);
    } catch (err) {
      console.error('Error al guardar programaciones actualizadas:', err);
    }
  }
  return updated;
}
