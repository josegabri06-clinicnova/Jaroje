import { NextResponse } from 'next/server';
import { getSessionFromRequest } from '@/lib/session';
import { GUEST_ACCESS_CODES, POOL_HOURS } from '@/lib/access-codes';

export const dynamic = 'force-dynamic';

/**
 * Claves de WiFi y portón para los mensajes que el personal envía a mano desde Reservas. Solo administrador y recepción:
 * así las claves ya no están escritas en el JavaScript que descarga el navegador, y hay una sola copia (access-codes.ts).
 */
export async function GET(req: Request) {
  const session = await getSessionFromRequest(req);
  if (session?.role !== 'admin' && session?.role !== 'recepcion') {
    return NextResponse.json({ success: false, error: 'No autorizado.' }, { status: 403 });
  }
  return NextResponse.json({ success: true, codes: GUEST_ACCESS_CODES, poolHours: POOL_HOURS }, { headers: { 'Cache-Control': 'no-store' } });
}
