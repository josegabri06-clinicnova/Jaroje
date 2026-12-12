import { NextResponse } from 'next/server';
import { getSessionFromRequest } from '@/lib/session';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { crearClave, estadoClave, revocarClave } from '@/lib/reportes-key';

export const dynamic = 'force-dynamic';

// Gestión de la clave de la API de reportes (Excel). Solo con sesión de administrador.
async function handle(req: Request, action: () => Promise<Record<string, unknown>>) {
  const session = await getSessionFromRequest(req);
  if (session?.role !== 'admin') {
    return NextResponse.json({ success: false, error: 'Se requieren privilegios de administrador.' }, { status: 403 });
  }
  try {
    return NextResponse.json({ success: true, ...(await action()) }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    console.error('[reportes-key]', (err as Error).message);
    return NextResponse.json({ success: false, error: 'No se pudo completar la operación.' }, { status: 500 });
  }
}

async function registrar(action: string, details: string) {
  const { error } = await supabaseAdmin.from('employee_logs').insert([{
    employee_num: 'ADM', employee_name: 'Administrador', department: 'admin', module: 'admin', action, details,
  }]);
  if (error) console.warn('[reportes-key] No se anotó en el historial:', error.message);
}

export const GET = (req: Request) => handle(req, async () => ({ ...(await estadoClave()) }));

export const POST = (req: Request) =>
  handle(req, async () => {
    const clave = await crearClave();
    await registrar('api_reportes_clave_generada', 'Se generó una clave nueva de acceso para Excel');
    return { clave, ...(await estadoClave()) };
  });

export const DELETE = (req: Request) =>
  handle(req, async () => {
    await revocarClave();
    await registrar('api_reportes_clave_revocada', 'Se revocó el acceso para Excel');
    return { ...(await estadoClave()) };
  });
