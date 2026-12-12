import { NextResponse } from 'next/server';
import { REPORTES } from '@/lib/reportes';
import { rechazo } from '@/lib/reportes-acceso';

export const dynamic = 'force-dynamic';

// GET — Catálogo: qué tablas hay, sus columnas y su dirección
export async function GET(req: Request) {
  const denied = await rechazo(req);
  if (denied) return denied;

  const { origin } = new URL(req.url);
  return NextResponse.json(
    {
      filtros: 'desde=AAAA-MM-DD, hasta=AAAA-MM-DD, formato=csv (por defecto) o json',
      tablas: Object.entries(REPORTES).map(([tabla, r]) => ({
        tabla,
        descripcion: r.descripcion,
        direccion: `${origin}/api/reportes/${tabla}`,
        columnas: r.columns.join(', '),
      })),
    },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}
