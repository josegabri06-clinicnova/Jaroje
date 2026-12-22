import { NextResponse } from 'next/server';
import { supabaseAdmin as supabase } from '@/lib/supabase-admin';
import { fetchAllRows } from '@/lib/fetch-all-rows';
import { addDays, buildWeek, mondayOf, type Punch } from '@/lib/attendance';
import { hotelToday } from '@/lib/hotel-date';

export const dynamic = 'force-dynamic';

/** Horas de una semana. Solo administrador (lo exige el middleware) */
export async function GET(req: Request) {
  const asked = new URL(req.url).searchParams.get('day') || '';
  const monday = mondayOf(/^20\d{2}-\d{2}-\d{2}$/.test(asked) && !Number.isNaN(Date.parse(asked)) ? asked : hotelToday());
  const now = new Date().toLocaleString('sv-SE', { timeZone: 'America/Mexico_City' });

  const [punches, latest] = await Promise.all([
    // Un día antes y uno después, para los turnos que cruzan la medianoche
    fetchAllRows<Punch>((from, to) => supabase
      .from('fichajes')
      .select('employee_num, device_name, punched_at, punch')
      .gte('punched_at', `${addDays(monday, -1)}T00:00:00`)
      .lt('punched_at', `${addDays(monday, 8)}T00:00:00`)
      .order('punched_at').order('id')
      .range(from, to)),
    supabase.from('fichajes').select('created_at').order('id', { ascending: false }).limit(1),
  ]);

  if (punches.error || latest.error) {
    console.error('[Checador] Error al leer fichajes:', punches.error || latest.error);
    return NextResponse.json({ success: false, error: 'No se pudieron leer los fichajes.' }, { status: 500 });
  }
  return NextResponse.json({
    success: true,
    monday,
    // El semáforo (trabajando / salió) solo tiene sentido en la semana en curso
    current: monday === mondayOf(hotelToday()),
    lastReceived: latest.data?.[0]?.created_at || null,
    employees: buildWeek(punches.data || [], monday, now),
  });
}
