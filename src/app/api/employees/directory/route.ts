import { NextResponse } from 'next/server';
import { loadEmployees } from '@/lib/employees-server';

export const dynamic = 'force-dynamic';

// GET — Directorio para firmar turno (Recepción, Limpieza y Mantenimiento). El middleware decide quién entra.
// Solo salen código, nombre y departamento: el catálogo completo (con teléfonos) sigue siendo exclusivo del administrador.
export async function GET() {
  const { data } = await loadEmployees();
  return NextResponse.json({
    success: true,
    data: data.map((e) => ({ employee_num: e.employee_num, full_name: e.full_name, department: e.department })),
  });
}
