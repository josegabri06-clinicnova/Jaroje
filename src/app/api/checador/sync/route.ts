import { NextResponse } from 'next/server';
import { supabaseAdmin as supabase } from '@/lib/supabase-admin';
import { timingSafeEqualString } from '@/lib/session';
import { guardarAsistencia } from '@/lib/attendance-backup';
import { addDays } from '@/lib/attendance';

export const dynamic = 'force-dynamic';

/**
 * Recibe los fichajes que envía el programa del PC del hotel (tools/checador). No usa sesión: exige la clave
 * CHECADOR_KEY en una cabecera. Solo añade fichajes; repetir el mismo envío no duplica nada.
 */
const MAX_PUNCHES = 1000;

/** "aaaa-mm-dd hh:mm:ss" de un día que existe (el 31 de febrero haría fallar la base) */
function isDateTime(at: string): boolean {
  if (!/^20\d{2}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(at)) return false;
  const time = Date.parse(`${at.replace(' ', 'T')}Z`);
  return !Number.isNaN(time) && new Date(time).toISOString().slice(0, 19) === at.replace(' ', 'T');
}

export async function POST(req: Request) {
  const key = process.env.CHECADOR_KEY || '';
  if (key.length < 24) {
    return NextResponse.json({ success: false, error: 'Falta configurar CHECADOR_KEY en el servidor.' }, { status: 503 });
  }
  if (!(await timingSafeEqualString(req.headers.get('x-checador-key') || '', key))) {
    return NextResponse.json({ success: false, error: 'Clave incorrecta.' }, { status: 401 });
  }

  const body = await req.json().catch(() => null);
  const serial = String(body?.serial || '');
  const punches: unknown[] = Array.isArray(body?.punches) ? body.punches : [];
  if (!/^[A-Za-z0-9]{4,40}$/.test(serial) || punches.length === 0 || punches.length > MAX_PUNCHES) {
    return NextResponse.json({ success: false, error: 'Envío no válido.' }, { status: 400 });
  }

  // Un registro estropeado se salta y se cuenta: si tumbara el envío entero, se repetiría para siempre y no llegaría nada más
  const rows = [];
  for (const item of punches) {
    const p = item as { n?: unknown; name?: unknown; at?: unknown; type?: unknown };
    const num = String(p?.n ?? '');
    const at = String(p?.at ?? '');
    const type = Number(p?.type);
    if (!/^\d{1,10}$/.test(num) || !isDateTime(at) || !Number.isInteger(type) || type < 0 || type > 255) continue;
    rows.push({ device_serial: serial, employee_num: num, device_name: String(p?.name ?? '').slice(0, 60), punched_at: at, punch: type });
  }
  const skipped = punches.length - rows.length;
  if (skipped) console.warn(`[Checador] ${skipped} fichaje(s) no válidos, no se guardan.`);
  if (rows.length === 0) return NextResponse.json({ success: true, received: 0, added: 0, skipped });

  const { data, error } = await supabase
    .from('fichajes')
    .upsert(rows, { onConflict: 'device_serial,employee_num,punched_at', ignoreDuplicates: true })
    .select('id');
  if (error) {
    console.error('[Checador] Error al guardar fichajes:', error.message);
    return NextResponse.json({ success: false, error: 'No se pudieron guardar los fichajes.' }, { status: 500 });
  }

  // Respaldo de los turnos para Excel. Si falla (p. ej. la tabla aún no existe) solo se avisa en el registro: los fichajes ya están guardados
  try {
    const days = rows.map(r => r.punched_at.slice(0, 10)).sort();
    await guardarAsistencia([...new Set(rows.map(r => r.employee_num))], addDays(days[0], -1), days[days.length - 1]);
  } catch (err) {
    console.error('[Checador] No se pudo actualizar la tabla asistencia:', (err as Error).message);
  }
  return NextResponse.json({ success: true, received: rows.length, added: data?.length || 0, skipped });
}
