import 'server-only';
import { supabaseAdmin as supabase } from '@/lib/supabase-admin';
import { fetchAllRows } from '@/lib/fetch-all-rows';
import { addDays, buildAsistencia, type Punch } from '@/lib/attendance';

const CHUNK = 500;

/**
 * Guarda en la tabla `asistencia` los turnos (entrada y salida) de los empleados a partir de sus fichajes. Es un respaldo
 * ya calculado para Excel: la fuente de verdad sigue siendo `fichajes`, así que se puede volver a calcular cuando se quiera.
 * Repetirlo no duplica nada (cada turno tiene su `clave`). Devuelve cuántos turnos escribió.
 */
export async function guardarAsistencia(employees: string[], from: string, to: string): Promise<number> {
  // Quien sigue "en curso" puede haber terminado su turno sin fichaje nuevo (pasa a "por revisar"): se recalcula también
  const open = await supabase.from('asistencia').select('employee_num, work_date').eq('status', 'en_curso');
  if (open.error) throw new Error(open.error.message);
  const people = new Set(employees);
  let start = from;
  for (const row of open.data || []) {
    people.add(String(row.employee_num));
    if (row.work_date < start) start = row.work_date;
  }
  if (people.size === 0) return 0;

  const list = [...people];
  const punches = await fetchAllRows<Punch>((a, b) => supabase
    .from('fichajes')
    .select('employee_num, device_name, punched_at, punch')
    .in('employee_num', list)
    // Un día antes y dos después, para emparejar los turnos que cruzan la medianoche
    .gte('punched_at', `${addDays(start, -1)}T00:00:00`)
    .lt('punched_at', `${addDays(to, 2)}T00:00:00`)
    .order('punched_at').order('id')
    .range(a, b));
  if (punches.error) throw new Error(String((punches.error as { message?: string }).message || punches.error));

  const now = new Date().toLocaleString('sv-SE', { timeZone: 'America/Mexico_City' });
  const updated_at = new Date().toISOString();
  const rows = buildAsistencia(punches.data || [], start, to, now).map(r => ({ ...r, updated_at }));

  // Si un fichaje cambia la clave de un turno (p. ej. una salida repetida), la fila anterior ya no corresponde a nada: se quita.
  // Solo se miran los empleados y días recalculados arriba, que es justo lo que `rows` cubre
  const existing = await fetchAllRows<{ clave: string }>((a, b) => supabase
    .from('asistencia')
    .select('clave')
    .in('employee_num', list)
    .gte('work_date', start)
    .lte('work_date', to)
    .order('id')
    .range(a, b));
  if (existing.error) throw new Error(String((existing.error as { message?: string }).message || existing.error));
  const fresh = new Set(rows.map(r => r.clave));
  const stale = (existing.data || []).map(r => r.clave).filter(clave => !fresh.has(clave));

  // Por tandas: tras una caída del programa puede llegar el historial de muchos días de golpe
  for (let i = 0; i < rows.length; i += CHUNK) {
    const saved = await supabase.from('asistencia').upsert(rows.slice(i, i + CHUNK), { onConflict: 'clave' });
    if (saved.error) throw new Error(saved.error.message);
  }
  for (let i = 0; i < stale.length; i += CHUNK) {
    const removed = await supabase.from('asistencia').delete().in('clave', stale.slice(i, i + CHUNK));
    if (removed.error) throw new Error(removed.error.message);
  }
  return rows.length;
}
