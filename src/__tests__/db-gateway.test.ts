import { describe, expect, it } from 'vitest';
import { evaluateDbRequest, type GatewayInput } from '@/lib/db-gateway';

// La pasarela /api/db es lo único que separa la base de datos del navegador: deniega por defecto y filtra por rol.
const call = (over: Partial<GatewayInput> & { query?: string }): ReturnType<typeof evaluateDbRequest> =>
  evaluateDbRequest({
    role: 'admin',
    method: 'GET',
    segments: ['rest', 'v1', 'checkins'],
    search: new URLSearchParams(over.query ?? ''),
    accept: null,
    prefer: null,
    bodyText: null,
    ...over,
  });

const denied = (r: ReturnType<typeof call>, status?: number) => {
  expect(r.ok).toBe(false);
  if (!r.ok && status) expect(r.status).toBe(status);
};

describe('pasarela de base de datos: quién entra y por dónde', () => {
  it('un rol desconocido o vacío no pasa', () => {
    denied(call({ role: '' }), 403);
    denied(call({ role: 'superadmin' }), 403);
    denied(call({ role: 'anon' }), 403);
  });

  it('solo acepta /rest/v1/<tabla>: nada de rpc, storage ni auth', () => {
    denied(call({ segments: ['rpc', 'throttle_hit'] }), 404);
    denied(call({ segments: ['storage', 'v1', 'object', 'x'] }), 404);
    denied(call({ segments: ['auth', 'v1', 'user'] }), 404);
    denied(call({ segments: ['rest', 'v1'] }), 404);
    denied(call({ segments: ['rest', 'v1', 'tasks', 'extra'] }), 404);
  });

  it('una tabla que no está en la lista se niega, aunque exista en la base', () => {
    for (const table of ['conversations', 'guest_verify_attempts', 'whatsapp_logs', 'beds24_auth', 'beds24_reservations', 'webauthn_credentials']) {
      denied(call({ segments: ['rest', 'v1', table] }), 403);
    }
  });

  it('un nombre de tabla con caracteres raros se rechaza antes de mirar permisos', () => {
    denied(call({ segments: ['rest', 'v1', 'tasks;drop'] }), 400);
    denied(call({ segments: ['rest', 'v1', 'Tasks'] }), 400);
  });

  it('métodos que no existen en la pasarela', () => {
    denied(call({ method: 'PUT', bodyText: '{}' }), 405);
    denied(call({ method: 'OPTIONS' }), 405);
  });
});

describe('pasarela de base de datos: permisos por rol', () => {
  it('Limpieza y Mantenimiento no ven finanzas ni cuentas', () => {
    for (const role of ['staff_limpieza', 'staff_mantenimiento', 'staff_inventario']) {
      denied(call({ role, segments: ['rest', 'v1', 'finances'] }), 403);
      denied(call({ role, segments: ['rest', 'v1', 'accounts'] }), 403);
    }
  });

  it('Recepción ve cuentas pero no ve finanzas ni borra cuentas', () => {
    expect(call({ role: 'recepcion', segments: ['rest', 'v1', 'accounts'] }).ok).toBe(true);
    denied(call({ role: 'recepcion', segments: ['rest', 'v1', 'finances'] }), 403);
    denied(call({ role: 'recepcion', method: 'DELETE', segments: ['rest', 'v1', 'accounts'], query: 'id=eq.1' }), 403);
  });

  it('el administrador sí ve finanzas', () => {
    expect(call({ role: 'admin', segments: ['rest', 'v1', 'finances'] }).ok).toBe(true);
  });

  it('solo el administrador borra tareas', () => {
    const del = (role: string) => call({ role, method: 'DELETE', segments: ['rest', 'v1', 'tasks'], query: 'id=eq.5' });
    denied(del('staff_limpieza'), 403);
    denied(del('recepcion'), 403);
    expect(del('admin').ok).toBe(true);
  });

  it('un cambio o borrado sin filtro (masivo) se rechaza siempre', () => {
    denied(call({ method: 'DELETE' }), 400);
    denied(call({ method: 'PATCH', bodyText: '{"status":"x"}' }), 400);
  });

  it('la limpieza no puede vaciar el inventario entero; una fila por id sí', () => {
    denied(call({ role: 'staff_limpieza', method: 'DELETE', segments: ['rest', 'v1', 'inventory'], query: 'quantity=gt.0' }), 403);
    expect(call({ role: 'staff_limpieza', method: 'DELETE', segments: ['rest', 'v1', 'inventory'], query: 'id=eq.7' }).ok).toBe(true);
    expect(call({ role: 'admin', method: 'DELETE', segments: ['rest', 'v1', 'inventory'], query: 'quantity=gt.0' }).ok).toBe(true);
  });
});

describe('pasarela de base de datos: ajustes (settings)', () => {
  const settings = (role: string, query: string) => call({ role, segments: ['rest', 'v1', 'settings'], query });

  it('los PIN, la llave de recuperación y la agenda de excluidos no salen NUNCA, ni para el administrador', () => {
    for (const key of ['pin_admin', 'pin_recepcion', 'pin_limpieza', 'pin_mantenimiento', 'pin_inventario', 'admin_recovery_key', 'excluded_person', 'session_version_recepcion']) {
      for (const role of ['admin', 'recepcion', 'staff_limpieza', 'staff_mantenimiento', 'staff_inventario']) {
        denied(settings(role, `key=eq.${key}`), 403);
      }
    }
  });

  it('pedir todos los ajustes de una vez (sin clave) se rechaza', () => {
    denied(settings('admin', 'select=*'), 403);
    denied(settings('admin', 'key=neq.pin_admin'), 403);
  });

  it('pedir varias claves en una sola petición: basta una prohibida para negar todo', () => {
    denied(settings('admin', 'key=in.(capacity_settings,pin_admin)'), 403);
  });

  it('las claves permitidas se leen solo con el rol que les toca', () => {
    expect(settings('recepcion', 'key=eq.capacity_settings').ok).toBe(true);
    denied(settings('staff_limpieza', 'key=eq.capacity_settings'), 403);
    denied(settings('recepcion', 'key=eq.default_transfer_account'), 403);
    expect(settings('admin', 'key=eq.default_transfer_account').ok).toBe(true);
  });

  it('no se pueden borrar ajustes', () => {
    denied(call({ role: 'admin', method: 'DELETE', segments: ['rest', 'v1', 'settings'], query: 'key=eq.capacity_settings' }), 403);
  });

  it('escribir un ajuste: solo las claves y roles de la lista, y sin renombrar la clave', () => {
    const write = (role: string, key: string, body: object, query = `key=eq.${key}`) =>
      call({ role, method: 'PATCH', segments: ['rest', 'v1', 'settings'], query, bodyText: JSON.stringify(body) });
    expect(write('admin', 'disable_automatic_whatsapp', { value: 'true' }).ok).toBe(true);
    denied(write('recepcion', 'disable_automatic_whatsapp', { value: 'true' }), 403);
    denied(write('admin', 'pin_admin', { value: '0000' }), 403);
    denied(write('admin', 'disable_automatic_whatsapp', { key: 'pin_admin', value: 'x' }), 403);
  });

  it('insertar o "upsert" un ajuste prohibido se rechaza', () => {
    const upsert = (role: string, rows: object[]) =>
      call({ role, method: 'POST', segments: ['rest', 'v1', 'settings'], query: 'on_conflict=key', bodyText: JSON.stringify(rows) });
    expect(upsert('admin', [{ key: 'inventory_categories', value: '[]' }]).ok).toBe(true);
    denied(upsert('admin', [{ key: 'pin_admin', value: '1111' }]), 403);
    denied(upsert('admin', [{ key: 'inventory_categories', value: '[]' }, { key: 'pin_admin', value: '1111' }]), 403);
    denied(call({ role: 'admin', method: 'POST', segments: ['rest', 'v1', 'settings'], query: 'on_conflict=value', bodyText: '[{"key":"inventory_categories"}]' }), 400);
  });
});

describe('pasarela de base de datos: forma de la consulta', () => {
  it('rechaza operadores lógicos y relaciones no previstas', () => {
    denied(call({ query: 'or=(status.eq.a,status.eq.b)' }), 400);
    denied(call({ query: 'select=*,secret_table(*)' }), 400);
    denied(call({ query: 'select=id&status=ilike.%25x' }), 400);
  });

  it('rechaza límites enormes, parámetros repetidos y demasiados parámetros', () => {
    denied(call({ query: 'limit=99999' }), 400);
    denied(call({ query: 'limit=1&limit=2' }), 400);
    const many = Array.from({ length: 31 }, (_, i) => `c${i}=eq.1`).join('&');
    denied(call({ query: many }), 400);
  });

  it('rechaza valores con caracteres de control', () => {
    denied(call({ query: 'status=eq.a%0Ab' }), 400);
  });

  it('una consulta normal pasa y solo reenvía lo validado', () => {
    const r = call({ query: 'select=id,room&status=eq.pending&order=created_at.desc&limit=50' });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.table).toBe('checkins');
      expect(r.op).toBe('select');
      expect(r.headers.Accept).toBe('application/json');
      expect(Object.keys(r.headers)).toEqual(['Accept']);
    }
  });

  it('un insert sin cuerpo, con cuerpo roto o con demasiadas filas se rechaza', () => {
    const insert = (bodyText: string | null) => call({ role: 'admin', method: 'POST', bodyText });
    denied(insert(null), 400);
    denied(insert('{roto'), 400);
    denied(insert(JSON.stringify(Array.from({ length: 501 }, () => ({ a: 1 })))), 400);
    denied(insert('[1,2]'), 400);
    expect(insert('{"title":"x"}').ok).toBe(true);
  });

  it('una lectura con cuerpo se rechaza', () => {
    denied(call({ bodyText: '{"x":1}' }), 400);
  });
});
