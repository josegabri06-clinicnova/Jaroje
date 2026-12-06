import { NextResponse } from 'next/server';
import { getSessionFromRequest } from '@/lib/session';
import { ALL_ROLES, revokeSessions } from '@/lib/session-revoke';

export const dynamic = 'force-dynamic';

/**
 * "Cerrar sesiones": solo administrador. `role` = un rol, o 'todos' para todos los roles menos el administrador
 * (así quien lo pulsa no se queda fuera de Ajustes). 'admin' solo si se pide expresamente.
 */
export async function POST(req: Request) {
  const session = await getSessionFromRequest(req);
  if (!session || session.role !== 'admin') {
    return NextResponse.json({ success: false, error: 'Se requieren privilegios de administrador.' }, { status: 403 });
  }
  const { role } = (await req.json().catch(() => ({}))) ?? {};
  const roles = role === 'todos'
    ? ALL_ROLES.filter(r => r !== 'admin')
    : ALL_ROLES.filter(r => r === role);
  if (roles.length === 0) {
    return NextResponse.json({ success: false, error: 'Rol inválido.' }, { status: 400 });
  }
  const closed = await revokeSessions(roles);
  if (closed === 0) {
    return NextResponse.json({ success: false, error: 'No se pudieron cerrar las sesiones.' }, { status: 500 });
  }
  return NextResponse.json({ success: true, roles });
}
