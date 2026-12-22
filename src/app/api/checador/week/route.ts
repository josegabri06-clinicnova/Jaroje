import { NextResponse } from 'next/server';
import { supabaseAdmin as supabase } from '@/lib/supabase-admin';
import { fetchAllRows } from '@/lib/fetch-all-rows';
import { addDays, buildRange, daysBetween, mondayOf, type Punch } from '@/lib/attendance';
import { hotelToday } from '@/lib/hotel-date';

export const dynamic = 'force-dynamic';

const MAX_DAYS = 93;
const validDay = (value: string | null): value is string => !!value && /^20\d{2}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)) && new Date(`${value}T00:00:00Z`).toISOString().startsWith(value);

/** Horas entre dos fechas (`from` y `to`, ambas incluidas); sin ellas, la semana en curso. Solo administrador (lo exige el middleware) */
export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  const fromParam = params.get('from');
  const toParam = params.get('to');
  let from: string;
  let to: string;
  if (fromParam === null && toParam === null) {
    from = mondayOf(hotelToday());
    to = addDays(from, 6);
  } else {
    if (!validDay(fromParam) || !validDay(toParam) || fromParam > toParam) {
      return NextResponse.json({ success: false, error: 'Fechas no válidas: la fecha inicial debe ser anterior o igual a la final.' }, { status: 400 });
    }
    if (daysBetween(fromParam, toParam) > MAX_DAYS) {
      return NextResponse.json({ success: false, error: `El rango no puede pasar de ${MAX_DAYS} días (unos 3 meses).` }, { status: 400 });
    }
    from = fromParam;
    to = toParam;
  }
  const now = new Date().toLocaleString('sv-SE', { timeZone: 'America/Mexico_City' });

  const [punches, latest] = await Promise.all([
    // Un día antes y uno después, para los turnos que cruzan la medianoche
    fetchAllRows<Punch>((start, end) => supabase
      .from('fichajes')
      .select('employee_num, device_name, punched_at, punch')
      .gte('punched_at', `${addDays(from, -1)}T00:00:00`)
      .lt('punched_at', `${addDays(to, 2)}T00:00:00`)
      .order('punched_at').order('id')
      .range(start, end)),
    supabase.from('fichajes').select('created_at').order('id', { ascending: false }).limit(1),
  ]);

  if (punches.error || latest.error) {
    console.error('[Checador] Error al leer fichajes:', punches.error || latest.error);
    return NextResponse.json({ success: false, error: 'No se pudieron leer los fichajes.' }, { status: 500 });
  }
  return NextResponse.json({
    success: true,
    from,
    to,
    // El semáforo (trabajando / salió) solo tiene sentido si el rango incluye hoy
    current: from <= hotelToday() && hotelToday() <= to,
    lastReceived: latest.data?.[0]?.created_at || null,
    employees: buildRange(punches.data || [], from, to, now),
  });
}
