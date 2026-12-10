import { NextResponse } from 'next/server';
import { newReservationsFloorErrors, type StayPriceCheck } from '@/lib/reservation-floor-guard';
import { floorOverrideOrReject } from '@/lib/price-pin-server';
import { isBelowFloorError } from '@/lib/price-floors';

export const dynamic = 'force-dynamic';

/**
 * POST /api/reservas/price-check — comprueba el precio mínimo de TODAS las habitaciones de una reserva nueva antes de crear
 * ninguna (Nueva reserva y walk-in crean un grupo habitación por habitación: así no queda un grupo a medias).
 * Body: { checkIn, checkOut, rooms: [{ roomId, price }] }. Respuesta: { ok, errors }.
 * Al crear cada habitación, POST /api/reservas lo vuelve a comprobar.
 */
export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => null);
    const rooms: StayPriceCheck[] = Array.isArray(body?.rooms)
      ? body.rooms.map((r: { roomId?: unknown; price?: unknown }) => ({ roomId: String(r?.roomId ?? ''), price: r?.price }))
      : [];
    if (rooms.length === 0 || rooms.some(r => !/^\d+$/.test(String(r.roomId)))) {
      return NextResponse.json({ ok: false, errors: ['Habitaciones no válidas.'] }, { status: 400 });
    }
    const errors = await newReservationsFloorErrors(body?.checkIn, body?.checkOut, rooms);
    if (errors.length && errors.every(isBelowFloorError)) {
      // El administrador puede autorizarlo con su PIN. Aquí no se anota: se anota al guardar la reserva.
      const rejected = await floorOverrideOrReject(req, errors.join('\n\n'), { log: false, body: { ok: false, errors } });
      return rejected ?? NextResponse.json({ ok: true, errors: [] });
    }
    return NextResponse.json({ ok: errors.length === 0, errors });
  } catch (err) {
    console.error('[price-check] Error:', err);
    return NextResponse.json({ ok: false, errors: ['No se pudo comprobar el precio mínimo. Inténtalo de nuevo.'] }, { status: 500 });
  }
}
