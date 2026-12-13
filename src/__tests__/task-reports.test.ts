/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi } from 'vitest';
import { hasStayReport, isGuestReport } from '../lib/task-reports';

// Base falsa: anota los filtros pedidos y devuelve las filas indicadas
function fakeDb(rows: any[], error: { message: string } | null = null) {
  const calls: string[] = [];
  const query: any = {
    then: (resolve: any) => resolve({ data: error ? null : rows, error }),
  };
  for (const m of ['select', 'eq', 'neq', 'gte', 'lte']) {
    query[m] = (...args: any[]) => { calls.push(`${m} ${args.join(' ')}`); return query; };
  }
  return { db: { from: (t: string) => { calls.push(`from ${t}`); return query; } }, calls };
}

describe('Reportes de huéspedes', () => {
  it('se reconocen por quién los reportó, sea cual sea el lugar', () => {
    expect(isGuestReport({ reported_by: 'Huésped: Ana (Reserva: 1)' })).toBe(true);
    expect(isGuestReport({ reported_by: 'LUCEIDI (106)' })).toBe(false);
    expect(isGuestReport({ reported_by: null })).toBe(false);
  });
});

describe('Encuesta: reporte de avería durante la estancia', () => {
  it('detecta un reporte de la misma habitación', async () => {
    const { db } = fakeDb([{ room: 'Hab 302' }, { room: '202' }]);
    expect(await hasStayReport(db, '202', '2026-12-10', '2026-12-12')).toBe(true);
  });

  it('ignora otras habitaciones y zonas comunes', async () => {
    const { db } = fakeDb([{ room: '302' }, { room: 'General' }, { room: null }]);
    expect(await hasStayReport(db, '202', '2026-12-10', '2026-12-12')).toBe(false);
  });

  it('solo mira reportes del personal o huéspedes, no de limpieza, dentro de la estancia (hora del hotel)', async () => {
    const { db, calls } = fakeDb([]);
    await hasStayReport(db, '202', '2026-12-10', '2026-12-12');
    expect(calls).toEqual([
      'from tasks',
      'select room',
      'eq direction staff_to_admin',
      'neq type limpieza',
      'gte created_at 2026-12-10T00:00:00-06:00',
      'lte created_at 2026-12-12T23:59:59-06:00',
    ]);
  });

  it('si la base falla no bloquea el envío', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { db } = fakeDb([], { message: 'sin conexión' });
    expect(await hasStayReport(db, '202', '2026-12-10', '2026-12-12')).toBe(false);
  });

  it('sin habitación o sin fechas no consulta', async () => {
    const { db, calls } = fakeDb([{ room: '202' }]);
    expect(await hasStayReport(db, '', '2026-12-10', '2026-12-12')).toBe(false);
    expect(await hasStayReport(db, '202', '', '2026-12-12')).toBe(false);
    expect(calls).toEqual([]);
  });
});
