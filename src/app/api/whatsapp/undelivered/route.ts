import { NextResponse } from 'next/server';
import { getSessionFromRequest } from '@/lib/session';
import { loadUndelivered } from '@/lib/whatsapp-undelivered';

export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store' };

/**
 * Reservas con plantillas automáticas de WhatsApp que no llegaron y ya no se reintentan (para avisar en Reservas).
 * Solo lectura. Solo administración y recepción (el middleware ya pide sesión; aquí se vuelve a comprobar el rol).
 */
export async function GET(req: Request) {
  const session = await getSessionFromRequest(req);
  if (!session || (session.role !== 'admin' && session.role !== 'recepcion')) {
    return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403, headers: NO_STORE });
  }
  try {
    return NextResponse.json({ success: true, items: await loadUndelivered() }, { headers: NO_STORE });
  } catch (err) {
    console.error('[WhatsApp Undelivered] Error:', (err as Error)?.message);
    return NextResponse.json({ success: false, error: 'No se pudo consultar' }, { status: 500, headers: NO_STORE });
  }
}
