import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

// Firma de empleado: quién firma dónde, que no se herede la firma de otra persona y qué puede leer cada perfil.
const h = vi.hoisted(() => ({
  role: null as string | null,
  catalog: [
    { employee_num: '100', full_name: 'ANA RECEPCION', department: 'recepcion', phone: '5215550000001' },
    { employee_num: '103', full_name: 'BEA LIMPIEZA', department: 'limpieza', phone: '5215550000002' },
  ],
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/session', () => ({
  SESSION_COOKIE_NAME: 'jaroje_session',
  verifySessionToken: async () => (h.role ? { role: h.role } : null),
}));
vi.mock('@/lib/supabase-admin', () => ({
  supabaseAdmin: {
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { value: JSON.stringify(h.catalog) }, error: null }) }) }) }),
  },
}));

import {
  clearAllActiveEmployees,
  employeeModuleOf,
  getActiveEmployee,
  getOperatorForLog,
  peekActiveEmployee,
  setActiveEmployee,
} from '@/lib/auth';
import { GET as directory } from '@/app/api/employees/directory/route';
import { proxy as middleware } from '@/proxy';

const store = new Map<string, string>();
const ana = { employee_num: '100', full_name: 'ANA RECEPCION', department: 'recepcion' as const };
const bea = { employee_num: '103', full_name: 'BEA LIMPIEZA', department: 'limpieza' as const };
const HOUR = 3_600_000;

beforeEach(() => {
  store.clear();
  vi.useFakeTimers();
  vi.stubGlobal('window', { dispatchEvent: () => true });
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('firma de empleado', () => {
  it('solo firman al entrar recepción, limpieza y mantenimiento', () => {
    expect(employeeModuleOf('recepcion')).toBe('recepcion');
    expect(employeeModuleOf('staff_limpieza')).toBe('limpieza');
    expect(employeeModuleOf('staff_mantenimiento')).toBe('mantenimiento');
    expect(employeeModuleOf('admin')).toBeNull();
    expect(employeeModuleOf('staff_inventario')).toBeNull();
    expect(employeeModuleOf(null)).toBeNull();
  });

  it('mirar la firma no la renueva: caduca a la hora', () => {
    setActiveEmployee(ana, 'recepcion');
    vi.advanceTimersByTime(HOUR - 1000);
    expect(peekActiveEmployee('recepcion')?.employee_num).toBe('100');
    vi.advanceTimersByTime(2000);
    expect(peekActiveEmployee('recepcion')).toBeNull();
    expect(getActiveEmployee('recepcion')).toBeNull();
  });

  it('al entrar o salir de un perfil no queda ninguna firma', () => {
    setActiveEmployee(ana, 'recepcion');
    setActiveEmployee(bea, 'limpieza');
    clearAllActiveEmployees();
    expect(peekActiveEmployee('recepcion')).toBeNull();
    expect(peekActiveEmployee('limpieza')).toBeNull();
  });

  it('en el historial, recepción nunca usa la firma de limpieza', () => {
    store.set('jaroje_role', 'recepcion');
    setActiveEmployee(bea, 'limpieza');
    expect(getOperatorForLog()).toMatchObject({ employee_num: '999', full_name: 'Recepción' });
    setActiveEmployee(ana, 'recepcion');
    expect(getOperatorForLog()).toMatchObject({ employee_num: '100', module: 'recepcion' });
  });
});

describe('directorio de empleados', () => {
  const call = async (role: string | null, path: string, method = 'GET') => {
    h.role = role;
    const res = await middleware(new NextRequest(`http://localhost${path}`, { method, headers: { cookie: 'jaroje_session=x' } }));
    return res.status;
  };

  it('no devuelve teléfonos', async () => {
    const body = await (await directory()).json();
    expect(body.data).toHaveLength(2);
    expect(Object.keys(body.data[0]).sort()).toEqual(['department', 'employee_num', 'full_name']);
  });

  it('lo leen administrador, recepción, limpieza y mantenimiento', async () => {
    for (const role of ['admin', 'recepcion', 'staff_limpieza', 'staff_mantenimiento']) {
      expect(await call(role, '/api/employees/directory')).toBe(200);
    }
  });

  it('sin sesión o desde inventario, no', async () => {
    expect(await call(null, '/api/employees/directory')).toBe(401);
    expect(await call('staff_inventario', '/api/employees/directory')).toBe(403);
  });

  it('el catálogo completo y cualquier escritura siguen siendo del administrador', async () => {
    for (const role of ['recepcion', 'staff_limpieza', 'staff_mantenimiento']) {
      expect(await call(role, '/api/employees')).toBe(403);
      expect(await call(role, '/api/employees', 'POST')).toBe(403);
      expect(await call(role, '/api/employees/directory', 'POST')).toBe(403);
      expect(await call(role, '/api/employees/directory/x')).toBe(403);
    }
    expect(await call('admin', '/api/employees', 'POST')).toBe(200);
  });
});
