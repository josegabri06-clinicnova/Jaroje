/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

// API de solo lectura para Excel: quién entra, qué no puede salir nunca y que los datos lleguen completos.
type Row = Record<string, any>;
const h = vi.hoisted(() => ({
  role: null as string | null,
  db: {} as Record<string, Row[]>,
  writes: [] as string[],
  fail: '' as string,
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/session', () => ({
  SESSION_COOKIE_NAME: 'jaroje_session',
  verifySessionToken: async () => (h.role ? { role: h.role } : null),
  getSessionFromRequest: async () => (h.role ? { role: h.role } : null),
}));
vi.mock('@/lib/supabase-admin', () => {
  const from = (table: string) => {
    const filters: Array<(r: Row) => boolean> = [];
    const orders: string[] = [];
    let range: [number, number] | null = null;
    let op: 'select' | 'delete' | 'update' | 'upsert' | 'insert' = 'select';
    let payload: any = null;
    const run = () => {
      if (h.fail === table) return { data: null, error: { message: 'caída de prueba' } };
      const all = (h.db[table] ||= []);
      const match = all.filter((r) => filters.every((f) => f(r)));
      if (op === 'select') {
        const sorted = [...match].sort((a, b) => {
          for (const c of orders) if (a[c] !== b[c]) return a[c] < b[c] ? -1 : 1;
          return 0;
        });
        // Como Supabase: nunca más de 1.000 filas por respuesta
        return { data: range ? sorted.slice(range[0], range[1] + 1) : sorted.slice(0, 1000), error: null };
      }
      h.writes.push(`${op} ${table}`);
      if (op === 'delete') h.db[table] = all.filter((r) => !match.includes(r));
      if (op === 'update') match.forEach((r) => Object.assign(r, payload));
      if (op === 'upsert') h.db[table] = [...all.filter((r) => r.key !== payload.key), payload];
      if (op === 'insert') all.push(...payload);
      return { data: null, error: null };
    };
    const q: any = {
      select: () => q,
      eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), q),
      in: (c: string, v: unknown[]) => (filters.push((r) => v.includes(r[c])), q),
      gte: (c: string, v: string) => (filters.push((r) => Date.parse(r[c]) >= Date.parse(v)), q),
      lte: (c: string, v: string) => (filters.push((r) => Date.parse(r[c]) <= Date.parse(v)), q),
      lt: (c: string, v: string) => (filters.push((r) => Date.parse(r[c]) < Date.parse(v)), q),
      order: (c: string) => (orders.push(c), q),
      range: (a: number, b: number) => ((range = [a, b]), q),
      maybeSingle: async () => {
        const res = run();
        return { data: res.data?.[0] ?? null, error: res.error };
      },
      delete: () => ((op = 'delete'), q),
      update: (v: any) => ((op = 'update'), (payload = v), q),
      upsert: (v: any) => ((op = 'upsert'), (payload = v), q),
      insert: (v: any) => ((op = 'insert'), (payload = v), q),
      then: (ok: any, ko: any) => Promise.resolve(run()).then(ok, ko),
    };
    return q;
  };
  return { supabaseAdmin: { from, rpc: async () => ({ data: null, error: new Error('sin función') }) } };
});

import { GET as tabla } from '@/app/api/reportes/[tabla]/route';
import { GET as catalogo } from '@/app/api/reportes/route';
import { DELETE as revocar, GET as estado, POST as generar } from '@/app/api/settings/reportes-key/route';
import { REPORTES, celdaCsv } from '@/lib/reportes';
import { claveValida } from '@/lib/reportes-key';
import { proxy as middleware } from '@/proxy';

let ip = 0;
let clave = '';
const basic = (pass: string, user = 'excel') => `Basic ${Buffer.from(`${user}:${pass}`).toString('base64')}`;
const request = (path: string, auth?: string, from = `10.0.0.${ip}`) =>
  new Request(`https://jaroje.test${path}`, { headers: { 'x-forwarded-for': from, ...(auth ? { authorization: auth } : {}) } });
const leer = (name: string, query = '', auth = basic(clave)) =>
  tabla(request(`/api/reportes/${name}${query}`, auth), { params: Promise.resolve({ tabla: name }) });
const filas = async (name: string, query = '') => {
  const res = await leer(name, query ? `${query}&formato=json` : '?formato=json');
  expect(res.status).toBe(200);
  return (await res.json()) as { filas: number; datos: Row[] };
};

beforeEach(async () => {
  h.db = {};
  h.writes = [];
  h.fail = '';
  h.role = 'admin';
  ip++;
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
  clave = (await (await generar(request('/api/settings/reportes-key'))).json()).clave;
  h.role = null;
});

describe('quién puede leer', () => {
  it('sin clave creada no entra nadie', async () => {
    h.db.settings = [];
    expect((await leer('reservas', '', basic('lo-que-sea'))).status).toBe(401);
  });

  it('sin cabecera pide credenciales; con clave o usuario mal, 401', async () => {
    const res = await leer('reservas', '', '');
    expect(res.status).toBe(401);
    expect(res.headers.get('www-authenticate')).toContain('Basic');
    expect((await leer('reservas', '', basic('mala'))).status).toBe(401);
    expect((await leer('reservas', '', basic(clave, 'admin'))).status).toBe(401);
    expect((await leer('reservas', '', `Bearer ${clave}`)).status).toBe(401);
    expect((await catalogo(request('/api/reportes'))).status).toBe(401);
    expect((await leer('reservas')).status).toBe(200);
  });

  it('una sesión de la app no sirve: hace falta la clave', async () => {
    h.role = 'admin';
    expect((await leer('reservas', '', '')).status).toBe(401);
  });

  it('frena a quien insiste con claves malas', async () => {
    const codes = [];
    for (let i = 0; i < 12; i++) codes.push((await leer('reservas', '', basic(`mala-${i}`))).status);
    expect(codes.filter((c) => c === 401)).toHaveLength(10);
    expect(codes.filter((c) => c === 429)).toHaveLength(2);
  });

  it('revocar o generar otra anula la clave anterior', async () => {
    const vieja = clave;
    h.role = 'admin';
    const nueva = (await (await generar(request('/x'))).json()).clave;
    expect(await claveValida(basic(vieja))).toBe(false);
    expect(await claveValida(basic(nueva))).toBe(true);
    await revocar(request('/x'));
    expect(await claveValida(basic(nueva))).toBe(false);
  });

  it('en la base solo queda la huella y la gestión es solo del administrador', async () => {
    expect(JSON.stringify(h.db.settings)).not.toContain(clave);
    for (const role of [null, 'recepcion', 'staff_limpieza', 'staff_inventario']) {
      h.role = role;
      for (const action of [estado, generar, revocar]) expect((await action(request('/x'))).status).toBe(403);
    }
    expect(await claveValida(basic(clave))).toBe(true);
  });

  it('el middleware solo abre /api/reportes; la gestión de la clave sigue protegida', async () => {
    const status = async (path: string, role: string | null) => {
      h.role = role;
      const headers = role ? { cookie: 'jaroje_session=x' } : undefined;
      return (await middleware(new NextRequest(`https://jaroje.test${path}`, { headers }))).status;
    };
    expect(await status('/api/reportes', null)).toBe(200);
    expect(await status('/api/reportes/reservas', null)).toBe(200);
    expect(await status('/api/reportesx', null)).toBe(401);
    expect(await status('/api/reservas', null)).toBe(401);
    expect(await status('/api/settings/reportes-key', null)).toBe(401);
    expect(await status('/api/settings/reportes-key', 'recepcion')).toBe(403);
  });

  it('leer no escribe nada en los datos', async () => {
    h.writes = [];
    for (const name of Object.keys(REPORTES)) await (await leer(name)).text();
    expect(h.writes.filter((w) => !w.endsWith(' settings'))).toEqual([]);
  });
});

describe('qué sale y qué no', () => {
  it('los ajustes no incluyen PIN, llaves, tokens ni la agenda personal', async () => {
    const secretos = ['pin_admin', 'pin_recepcion', 'admin_recovery_key', 'whatsapp_token', 'whatsapp_phone_id', 'excluded_personal_contacts', 'reception_wa_group_url'];
    h.db.settings.push(...secretos.map((key) => ({ key, value: 'SECRETO' })), { key: 'price_floors', value: '{"a":1}' });
    const out = await filas('ajustes');
    expect(out.datos.map((r) => r.ajuste)).toEqual(['price_floors']);
    for (const name of Object.keys(REPORTES)) expect(await (await leer(name)).text()).not.toContain('SECRETO');
  });

  it('ninguna tabla lee las de seguridad', () => {
    const tablas = Object.values(REPORTES).flatMap((r) => r.sources.map((s) => s.table));
    for (const prohibida of ['beds24_auth', 'user_passkeys', 'guest_verify_attempts', 'beds24_call_log']) expect(tablas).not.toContain(prohibida);
    for (const s of Object.values(REPORTES).flatMap((r) => r.sources)) expect(s.select).not.toContain('*');
  });

  it('las columnas declaradas coinciden con las que se calculan', () => {
    for (const r of Object.values(REPORTES)) {
      for (const s of r.sources) if (!s.expand) expect(s.columns).toHaveLength(r.columns.length);
    }
  });

  it('tapa la contraseña del WiFi y el código del portón en las conversaciones', async () => {
    h.db.conversations = [{
      id: 1, guest_name: 'Ana', guest_phone: '5215550000001', timestamp: '2026-12-02T10:00:00Z',
      messages: [
        { role_bot: 'Contraseña: HUXX2025\nPortón: 3456', timestamp: '2026-12-02T10:00:00Z' },
        { role_guest: 'gracias, mi reserva es 93456123', timestamp: '2026-11-01T10:00:00Z' },
      ],
    }];
    const out = await filas('conversaciones');
    expect(out.datos[0].mensaje).toBe('Contraseña: ••••\nPortón: ••••');
    expect(out.datos[1]).toMatchObject({ autor: 'Huésped', mensaje: 'gracias, mi reserva es 93456123' });
    expect((await filas('conversaciones', '?desde=2026-12-01')).datos).toHaveLength(1);
  });

  it('las reservas incluyen las habitaciones 500 y 600 y filtran por entrada', async () => {
    h.db.beds24_reservations = [{ id: '1', room: '101', check_in: '2026-12-01', check_out: '2026-12-04', status: 'confirmed' }];
    h.db.local_reservas = [
      { id: 7, room_id: '685542', unit_id: '1', check_in: '2026-12-10', check_out: '2026-12-11' },
      { id: 8, room_id: '685543', unit_id: '7', check_in: '2027-01-02', check_out: '2027-01-05' },
    ];
    const todas = await filas('reservas');
    expect(todas.datos.map((r) => r.habitacion)).toEqual(['101', '500', '607']);
    expect(todas.datos.map((r) => r.noches)).toEqual([3, 1, 3]);
    expect((await filas('reservas', '?desde=2026-12-05&hasta=2026-12-31')).datos.map((r) => r.id_reserva)).toEqual([7]);
  });

  it('entrega más de 1.000 filas completas y en hora del hotel', async () => {
    h.db.employee_logs = Array.from({ length: 2500 }, (_, i) => ({ id: i, created_at: '2026-12-12T18:30:00Z', employee_num: '100', details: 'x' }));
    const res = await leer('historial_empleados');
    const lines = (await res.text()).split('\r\n').filter(Boolean);
    expect(lines).toHaveLength(2501);
    expect(lines[1]).toContain('2026-12-12 12:30:00');
  });

  it('si la base falla a mitad no entrega un archivo incompleto', async () => {
    h.fail = 'finances';
    expect((await leer('movimientos')).status).toBe(500);
  });

  it('CSV: con BOM, comillas, sin saltos de línea y sin fórmulas', async () => {
    h.db.inventory = [{ id: 1, item_name: '=HYPERLINK("x")', category: 'a,b', stock: -2, min_stock: null, last_updated_by: 'línea1\nlínea2' }];
    const res = await leer('inventario');
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(new TextDecoder().decode(bytes).split('\r\n')[1]).toBe(`"'=HYPERLINK(""x"")","a,b",-2,,línea1 | línea2,`);
    expect(celdaCsv('+52 958 116 8698')).toBe('+52 958 116 8698');
    expect(celdaCsv('@usuario')).toBe("'@usuario");
  });

  it('tabla desconocida, formato o fecha inválidos', async () => {
    expect((await leer('settings')).status).toBe(404);
    expect((await leer('__proto__')).status).toBe(404);
    expect((await leer('reservas', '?formato=xml')).status).toBe(400);
    expect((await leer('reservas', '?desde=2026-02-30')).status).toBe(400);
    expect((await leer('reservas', '?hasta=ayer')).status).toBe(400);
  });

  it('asistencia: un turno por fila con entrada, salida, horas y estado, filtrado por día de la entrada', async () => {
    h.db.asistencia = [
      { id: 1, work_date: '2026-12-21', employee_num: '103', employee_name: 'INES', entry_time: '07:56:00', exit_date: '2026-12-21', exit_time: '16:15:00', minutes: 499, status: 'completo' },
      { id: 2, work_date: '2026-12-22', employee_num: '103', employee_name: 'INES', entry_time: '07:50:00', exit_date: null, exit_time: null, minutes: 0, status: 'en_curso' },
      { id: 3, work_date: '2026-12-10', employee_num: '110', employee_name: 'LUIS', entry_time: '08:00:00', exit_date: null, exit_time: null, minutes: 0, status: 'revisar' },
    ];
    const todo = await filas('asistencia');
    expect(todo.filas).toBe(3);
    const rango = await filas('asistencia', '?desde=2026-12-21&hasta=2026-12-22');
    expect(rango.datos).toEqual([
      { fecha: '2026-12-21', codigo: '103', empleado: 'INES', entrada: '07:56:00', fecha_salida: '2026-12-21', salida: '16:15:00', minutos: 499, horas: 8.32, estado: 'Completo' },
      { fecha: '2026-12-22', codigo: '103', empleado: 'INES', entrada: '07:50:00', fecha_salida: null, salida: null, minutos: 0, horas: null, estado: 'Trabajando' },
    ]);
  });
});
