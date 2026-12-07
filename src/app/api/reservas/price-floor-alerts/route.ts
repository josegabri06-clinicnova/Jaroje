import { NextResponse } from 'next/server';
import { getSessionFromRequest } from '@/lib/session';
import { supabaseAdmin as supabase } from '@/lib/supabase-admin';
import { loadPriceFloorContext } from '@/lib/price-floors-server';
import { findOtaFloorAlerts, OTA_FLOOR_ALERTS_SINCE, type OtaStayRow } from '@/lib/ota-floor-alerts';
import { hotelDate } from '@/lib/hotel-date';

export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store' };
const REVIEWS_TABLE = 'price_floor_reviews';
const forbidden = () => NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403, headers: NO_STORE });

/**
 * Reservas de Airbnb, Booking y Expedia que entraron por debajo del precio mínimo y el gerente aún no ha revisado.
 * Solo lectura. Administración y recepción (el middleware ya pide sesión; aquí se vuelve a comprobar el rol).
 */
export async function GET(req: Request) {
  const session = await getSessionFromRequest(req);
  if (!session || (session.role !== 'admin' && session.role !== 'recepcion')) return forbidden();
  try {
    const today = hotelDate();
    const [ctx, rowsRes] = await Promise.all([
      loadPriceFloorContext(),
      supabase.from('beds24_reservations')
        .select('id, channel, room_id, check_in, check_out, price, status, created_at')
        .gte('created_at', OTA_FLOOR_ALERTS_SINCE)
        .gte('check_out', today)
        .or('channel.ilike.%airbnb%,channel.ilike.%booking%,channel.ilike.%expedia%')
        .limit(2000),
    ]);
    if (rowsRes.error) throw rowsRes.error;
    const rows = (rowsRes.data || []) as OtaStayRow[];
    if (rows.length === 0 || Object.keys(ctx.floors).length === 0) {
      return NextResponse.json({ success: true, items: [] }, { headers: NO_STORE });
    }

    const candidates = findOtaFloorAlerts(rows, ctx.floors, ctx.ranges, { today });
    if (candidates.length === 0) return NextResponse.json({ success: true, items: [] }, { headers: NO_STORE });

    const reviewedRes = await supabase.from(REVIEWS_TABLE).select('reservation_id').in('reservation_id', candidates.map(a => a.reservationId));
    if (reviewedRes.error) throw reviewedRes.error;
    const reviewed = new Set((reviewedRes.data || []).map((r: { reservation_id: string }) => String(r.reservation_id)));
    return NextResponse.json({ success: true, items: candidates.filter(a => !reviewed.has(a.reservationId)) }, { headers: NO_STORE });
  } catch (err) {
    console.error('[Aviso precio mínimo OTA] Error:', (err as Error)?.message);
    return NextResponse.json({ success: false, error: 'No se pudo consultar' }, { status: 500, headers: NO_STORE });
  }
}

/** El gerente marca un aviso como revisado y deja de salir. Solo administración. */
export async function POST(req: Request) {
  const session = await getSessionFromRequest(req);
  if (!session || session.role !== 'admin') return forbidden();
  let reservationId = '';
  try {
    const body = await req.json();
    reservationId = String(body?.reservationId ?? '').trim();
  } catch { /* cuerpo no válido */ }
  if (!/^[\w-]{1,64}$/.test(reservationId)) {
    return NextResponse.json({ success: false, error: 'Reserva no válida' }, { status: 400, headers: NO_STORE });
  }
  const { error } = await supabase.from(REVIEWS_TABLE)
    .upsert({ reservation_id: reservationId, reviewed_at: new Date().toISOString() }, { onConflict: 'reservation_id' });
  if (error) {
    console.error('[Aviso precio mínimo OTA] No se pudo marcar como revisado:', error.message);
    return NextResponse.json({ success: false, error: 'No se pudo guardar' }, { status: 500, headers: NO_STORE });
  }
  return NextResponse.json({ success: true }, { headers: NO_STORE });
}
