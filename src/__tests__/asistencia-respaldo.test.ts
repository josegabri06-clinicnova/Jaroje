/* eslint-disable @typescript-eslint/no-explicit-any */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// El envío del checador guarda los turnos en `asistencia` sin poner nunca en riesgo el guardado de los fichajes.
type Row = Record<string, any>;
const h = vi.hoisted(() => ({ db: {} as Record<string, Row[]>, failAsistencia: false }));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase-admin', () => {
  const from = (table: string) => {
    const filters: Array<(r: Row) => boolean> = [];
    const orders: string[] = [];
    let range: [number, number] | null = null;
    let op: 'select' | 'upsert' | 'delete' = 'select';
    let payload: Row[] = [];
    let conflict = '';
    const run = () => {
      if (table === 'asistencia' && h.failAsistencia) return { data: null, error: { message: 'relation "asistencia" does not exist' } };
      const all = (h.db[table] ||= []);
      if (op === 'upsert') {
        for (const row of payload) {
          const keys = conflict.split(',');
          const i = all.findIndex(r => keys.every(k => r[k] === row[k]));
          if (i >= 0) all[i] = { ...all[i], ...row }; else all.push({ id: all.length + 1, ...row });
        }
        return { data: payload.map(r => ({ id: 1, ...r })), error: null };
      }
      if (op === 'delete') {
        h.db[table] = all.filter(r => !filters.every(f => f(r)));
        return { data: null, error: null };
      }
      const sorted = all.filter(r => filters.every(f => f(r))).sort((a, b) => {
        for (const c of orders) if (a[c] !== b[c]) return a[c] < b[c] ? -1 : 1;
        return 0;
      });
      return { data: range ? sorted.slice(range[0], range[1] + 1) : sorted, error: null };
    };
    const q: any = {
      select: () => q,
      eq: (c: string, v: unknown) => (filters.push(r => r[c] === v), q),
      in: (c: string, v: unknown[]) => (filters.push(r => v.includes(r[c])), q),
      gte: (c: string, v: string) => (filters.push(r => String(r[c]).replace(' ', 'T') >= v), q),
      lte: (c: string, v: string) => (filters.push(r => String(r[c]).replace(' ', 'T') <= v), q),
      lt: (c: string, v: string) => (filters.push(r => String(r[c]).replace(' ', 'T') < v), q),
      order: (c: string) => (orders.push(c), q),
      range: (a: number, b: number) => ((range = [a, b]), q),
      delete: () => ((op = 'delete'), q),
      upsert: (rows: Row[], opts: { onConflict: string }) => ((op = 'upsert'), (payload = rows), (conflict = opts.onConflict), q),
      then: (ok: any, ko: any) => Promise.resolve(run()).then(ok, ko),
    };
    return q;
  };
  return { supabaseAdmin: { from } };
});

import { POST } from '@/app/api/checador/sync/route';

const KEY = 'clave-de-prueba-123456789012';
const send = (punches: unknown[]) =>
  POST(new Request('http://x/api/checador/sync', { method: 'POST', headers: { 'x-checador-key': KEY }, body: JSON.stringify({ serial: 'ABC12345', punches }) }));
const punch = (at: string, type: number, n = '103') => ({ n, name: `${n} INES`, at, type });
const turnos = () => (h.db.asistencia || []).map(r => `${r.employee_num} ${r.work_date} ${r.entry_time}-${r.exit_time} ${r.status}`).sort();

beforeEach(() => {
  h.db = {};
  h.failAsistencia = false;
  process.env.CHECADOR_KEY = KEY;
  vi.spyOn(console, 'error').mockImplementation(() => {});
  // Fecha fija: un turno sin salida es "en curso" solo durante unas horas, y los datos del test son del 21-22 dic
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-22T08:00:00'));
});

afterEach(() => {
  vi.useRealTimers();
});

describe('respaldo de asistencia en cada envío del checador', () => {
  it('guarda el turno completo y, al llegar la salida de uno en curso, actualiza la misma fila', async () => {
    await send([punch('2026-12-21 22:00:00', 0)]);
    expect(turnos()).toEqual(['103 2026-12-21 22:00-null en_curso']);
    await send([punch('2026-12-22 06:00:00', 1)]);
    expect(turnos()).toEqual(['103 2026-12-21 22:00-06:00 completo']);
    expect(h.db.asistencia).toHaveLength(1);
  });

  it('repetir el mismo envío no duplica nada', async () => {
    const batch = [punch('2026-12-21 08:00:00', 0), punch('2026-12-21 16:00:00', 1)];
    await send(batch);
    await send(batch);
    expect(h.db.asistencia).toHaveLength(1);
    expect(h.db.fichajes).toHaveLength(2);
  });

  it('un empleado dentro de un turno se recalcula aunque no llegue un fichaje suyo', async () => {
    h.db.fichajes = [{ id: 1, device_serial: 'X', employee_num: '110', device_name: '110 LUIS', punched_at: '2020-01-01 08:00:00', punch: 0 }];
    h.db.asistencia = [{ id: 1, clave: '110|2020-01-01|E08:00', employee_num: '110', employee_name: 'LUIS', work_date: '2020-01-01', entry_time: '08:00', exit_date: null, exit_time: null, minutes: 0, status: 'en_curso' }];
    await send([punch('2026-12-21 08:00:00', 0)]);
    expect(h.db.asistencia.find(r => r.employee_num === '110')?.status).toBe('revisar');
  });

  it('una salida repetida cambia la clave del turno suelto y no deja la fila anterior en la tabla', async () => {
    await send([punch('2026-12-21 16:00:00', 1)]);
    expect(h.db.asistencia.map(r => r.clave)).toEqual(['103|2026-12-21|S16:00']);
    await send([punch('2026-12-21 16:03:00', 1)]);
    expect(h.db.asistencia.map(r => r.clave)).toEqual(['103|2026-12-21|S16:03']);
  });

  it('un envío grande (400 días de turnos) los guarda todos', async () => {
    const batch: unknown[] = [];
    for (let d = 0; d < 400; d++) {
      const day = new Date(Date.UTC(2025, 0, 1 + d)).toISOString().slice(0, 10);
      batch.push(punch(`${day} 08:00:00`, 0), punch(`${day} 16:00:00`, 1));
    }
    await send(batch.slice(0, 800));
    expect(h.db.asistencia).toHaveLength(400);
    expect(h.db.asistencia.every(r => r.status === 'completo')).toBe(true);
  });

  it('si la tabla asistencia falla, los fichajes se guardan y el checador recibe éxito', async () => {
    h.failAsistencia = true;
    const res = await send([punch('2026-12-21 08:00:00', 0)]);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ success: true, added: 1 });
    expect(h.db.fichajes).toHaveLength(1);
  });
});
