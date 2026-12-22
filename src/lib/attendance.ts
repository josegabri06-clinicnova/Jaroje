/**
 * Fichajes del checador convertidos en turnos y horas. Sin dependencias.
 *
 * Las horas son siempre la hora local del hotel, sin zona: "2026-12-18T07:52:45" (así las guarda el checador).
 * Nunca se inventan horas: un turno sin entrada o sin salida queda "revisar" y no suma.
 */

/** Un turno puede cruzar la medianoche, pero no durar más que esto: pasado ese tiempo es un olvido */
export const MAX_SHIFT_HOURS = 18;
/** Dos fichajes iguales y seguidos (dedo puesto dos veces) cuentan como uno */
const REPEAT_MINUTES = 5;

export type Punch = { employee_num: string; punched_at: string; punch: number; device_name?: string | null };

export type Shift = {
  date: string; // día en que empezó (o el de la salida suelta)
  in: string | null; // HH:MM
  out: string | null;
  minutes: number;
  status: 'completo' | 'en_curso' | 'revisar';
};

/**
 * Dónde está ahora el empleado según su último fichaje: 'trabajando' (entró y aún no ha fichado la salida), 'salio' (ya fichó la
 * salida) o 'revisar' (una entrada sin salida de hace demasiado tiempo: seguramente olvidó fichar, no se sabe si sigue dentro).
 */
export type Presence = 'trabajando' | 'salio' | 'revisar';

export type EmployeeWeek = { employee_num: string; name: string; minutes: number; toReview: number; presence: Presence; shifts: Shift[] };

const ms = (at: string) => Date.parse(`${at.slice(0, 19).replace(' ', 'T')}Z`);
// Del checador: 0 entrada, 3 vuelta de descanso, 4 entrada extra. Los demás (1, 2, 5) son salidas
const isEntry = (punch: number) => punch === 0 || punch === 3 || punch === 4;

export const addDays = (day: string, n: number) => new Date(ms(`${day}T00:00:00`) + n * 86_400_000).toISOString().slice(0, 10);

/** Lunes de la semana de un día aaaa-mm-dd */
export const mondayOf = (day: string) => addDays(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7));

/** Turnos de UN empleado. `now` es la hora local del hotel */
export function buildShifts(punches: Punch[], now: string): Shift[] {
  const clean: Punch[] = [];
  for (const p of [...punches].sort((a, b) => ms(a.punched_at) - ms(b.punched_at))) {
    const last = clean[clean.length - 1];
    if (last && isEntry(last.punch) === isEntry(p.punch) && ms(p.punched_at) - ms(last.punched_at) <= REPEAT_MINUTES * 60_000) {
      if (!isEntry(p.punch)) clean[clean.length - 1] = p; // de salidas repetidas vale la última
      continue;
    }
    clean.push(p);
  }

  const shifts: Shift[] = [];
  const limit = MAX_SHIFT_HOURS * 3_600_000;
  const add = (from: Punch | null, to: Punch | null) => {
    const complete = !!from && !!to;
    const running = !!from && !to && ms(now) - ms(from.punched_at) <= limit;
    shifts.push({
      date: (from || to)!.punched_at.slice(0, 10),
      in: from ? from.punched_at.slice(11, 16) : null,
      out: to ? to.punched_at.slice(11, 16) : null,
      minutes: complete ? Math.floor((ms(to.punched_at) - ms(from.punched_at)) / 60_000) : 0,
      status: complete ? 'completo' : running ? 'en_curso' : 'revisar',
    });
  };

  let open: Punch | null = null;
  for (const p of clean) {
    if (isEntry(p.punch)) {
      if (open) add(open, null);
      open = p;
    } else if (open && ms(p.punched_at) - ms(open.punched_at) <= limit) {
      add(open, p);
      open = null;
    } else {
      if (open) add(open, null);
      open = null;
      add(null, p);
    }
  }
  if (open) {
    add(open, null);
  }
  // Una entrada seguida de otra entrada no está "en curso": solo puede estarlo el último turno
  return shifts.map((s, i) => (s.status === 'en_curso' && i < shifts.length - 1 ? { ...s, status: 'revisar' as const } : s));
}

/** Días que abarca un rango aaaa-mm-dd, ambos extremos incluidos */
export const daysBetween = (from: string, to: string) => Math.round((ms(`${to}T00:00:00`) - ms(`${from}T00:00:00`)) / 86_400_000) + 1;

/**
 * Horas de todos los empleados entre dos días (ambos incluidos). `punches` debe traer también el día anterior y el siguiente,
 * para emparejar los turnos que cruzan la medianoche.
 */
export function buildRange(punches: Punch[], from: string, to: string, now: string): EmployeeWeek[] {
  const byEmployee = new Map<string, Punch[]>();
  for (const p of punches) {
    const list = byEmployee.get(p.employee_num);
    if (list) list.push(p); else byEmployee.set(p.employee_num, [p]);
  }

  const week: EmployeeWeek[] = [];
  for (const [employee_num, list] of byEmployee) {
    const all = buildShifts(list, now);
    const shifts = all.filter(s => s.date >= from && s.date <= to);
    const last = all[all.length - 1];
    const presence: Presence = last?.out ? 'salio' : last?.status === 'en_curso' ? 'trabajando' : 'revisar';
    // Quien sigue dentro de un turno que empezó antes del rango (noche anterior) también sale, aunque aún no tenga horas en él
    if (shifts.length === 0 && presence !== 'trabajando') continue;
    week.push({
      employee_num,
      // El checador guarda algunos nombres con el número delante ("103 INES")
      name: (list.find(p => p.device_name)?.device_name || '').replace(new RegExp(`^${employee_num}\\s+`), '') || `Empleado ${employee_num}`,
      minutes: shifts.reduce((sum, s) => sum + s.minutes, 0),
      toReview: shifts.filter(s => s.status === 'revisar').length,
      presence,
      shifts,
    });
  }
  return week.sort((a, b) => Number(a.employee_num) - Number(b.employee_num));
}

/** Semana (lunes a domingo) de todos los empleados */
export const buildWeek = (punches: Punch[], monday: string, now: string) => buildRange(punches, monday, addDays(monday, 6), now);
