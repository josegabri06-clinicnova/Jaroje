/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const db = vi.hoisted(() => ({ tables: {} as Record<string, any[]>, session: 'admin' as string }));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/session', () => ({ getSessionFromRequest: async () => ({ role: db.session }) }));
vi.mock('@/lib/beds24', () => ({ getBeds24Token: async () => 'token' }));
vi.mock('@/lib/supabase-admin', () => {
  const from = (table: string) => {
    const filters: ((r: any) => boolean)[] = [];
    let op: 'select' | 'update' | 'delete' | 'insert' = 'select';
    let payload: any;
    let single = false;
    const run = () => {
      const rows = (db.tables[table] ||= []);
      if (op === 'insert') { rows.push(...[].concat(payload)); return { data: null, error: null }; }
      const found = rows.filter((r) => filters.every((f) => f(r)));
      if (op === 'update') found.forEach((r) => Object.assign(r, payload));
      if (op === 'delete') db.tables[table] = rows.filter((r) => !found.includes(r));
      return { data: single ? found[0] ?? null : found.map((r) => ({ ...r })), error: null };
    };
    const q: any = {
      select: () => q, order: () => q, range: () => q,
      eq: (c: string, v: any) => (filters.push((r) => String(r[c]) === String(v)), q),
      in: (c: string, v: any[]) => (filters.push((r) => v.map(String).includes(String(r[c]))), q),
      ilike: (c: string, v: string) => (filters.push((r) => String(r[c] || '').toLowerCase().includes(v.replace(/%/g, '').toLowerCase())), q),
      gte: (c: string, v: number) => (filters.push((r) => Number(r[c]) >= v), q),
      lte: (c: string, v: number) => (filters.push((r) => Number(r[c]) <= v), q),
      single: () => ((single = true), q),
      update: (p: any) => ((op = 'update'), (payload = p), q),
      insert: (p: any) => ((op = 'insert'), (payload = p), q),
      delete: () => ((op = 'delete'), q),
      maybeSingle: () => ((single = true), q),
      then: (ok: any, ko: any) => Promise.resolve(run()).then(ok, ko),
    };
    return q;
  };
  return { supabaseAdmin: { from } };
});

import { refundsOnCancel, isTestGuest } from '@/lib/cancellation-policy';
import { isTestFinance } from '@/lib/finance-ids';
import { deleteCancelledReservationFinances } from '@/lib/finances';
import { POST as restore } from '@/app/api/finances/restore-cancelled/route';

const on = (day: string) => `${day}T18:00:00Z`;
const refunds = (channel: string, cancelledOn: string) => refundsOnCancel({ channel, checkIn: '2026-12-31', cancelledAt: on(cancelledOn) });

describe('plazos de devolución', () => {
  it('directa: siempre se devuelve, incluso el mismo día', () => {
    for (const channel of ['Directo', 'WhatsApp', 'Walk-in', 'Google']) expect(refunds(channel, '2026-12-31')).toBe(true);
  });
  it.each([['Airbnb', '2026-12-18', '2026-12-19'], ['Booking.com', '2026-12-28', '2026-12-29'], ['Expedia', '2026-12-24', '2026-12-25']])(
    '%s: hasta el %s devuelve y desde el %s ya no', (channel, last, late) => {
      expect(refunds(channel, last)).toBe(true);
      expect(refunds(channel, late)).toBe(false);
    });
  it('cuenta el día del hotel, no el de UTC', () => {
    // 29 dic 03:00 UTC todavía es 28 dic en México
    expect(refundsOnCancel({ channel: 'Booking.com', checkIn: '2026-12-31', cancelledAt: '2026-12-29T03:00:00Z' })).toBe(true);
  });
});

describe('reservas de prueba', () => {
  it('se reconocen por el nombre', () => {
    expect(isTestGuest('Florentino PRUEBA 3')).toBe(true);
    expect(isTestGuest('josegaprueba2')).toBe(true);
    expect(isTestGuest('Ana López')).toBe(false);
  });
  it('sus movimientos no cuentan, salvo que compartan con una reserva real', () => {
    const tests = new Set(['11111111', '93']);
    expect(isTestFinance('C301 [Reserva B24: 11111111]', tests)).toBe(true);
    expect(isTestFinance('Cobro [Reserva Local: 93]', tests)).toBe(true);
    expect(isTestFinance('Grupo [Reservas B24: 11111111, 22222222]', tests)).toBe(false);
    expect(isTestFinance('Prueba de la alberca', tests)).toBe(false);
  });
});

function seed(channel: string, checkIn: string, guest = 'Ana López') {
  db.tables = {
    beds24_reservations: [{ id: '80000001', channel, check_in: checkIn, guest_name: guest, status: 'cancelled', deposit: 0 }],
    local_reservas: [],
    finances: [{ id: 'f1', type: 'ingreso', amount: 500, category: 'Anticipo', description: 'Anticipo [Reserva B24: 80000001]', account_id: 'a1', date: '2026-12-01', payment_method: 'efectivo' }],
    accounts: [{ id: 'a1', name: 'Caja', balance: 1500 }],
    employee_logs: [],
  };
}
const balance = () => db.tables.accounts[0].balance;

describe('cobros al cancelar', () => {
  it('directa: se quitan de Finanzas y del saldo', async () => {
    seed('Directo', '2026-12-31');
    await deleteCancelledReservationFinances('80000001', 'x', on('2026-12-31'));
    expect(db.tables.finances).toHaveLength(0);
    expect(balance()).toBe(1000);
  });
  it('Airbnb fuera de plazo: el dinero se queda', async () => {
    seed('Airbnb', '2026-12-31');
    const res = await deleteCancelledReservationFinances('80000001', 'x', on('2026-12-30'));
    expect(res).toMatchObject({ success: true, deletedCount: 0 });
    expect(db.tables.finances).toHaveLength(1);
    expect(balance()).toBe(1500);
  });
  it('una reserva de prueba se borra aunque esté fuera de plazo', async () => {
    seed('Airbnb', '2026-12-31', 'Prueba jg');
    await deleteCancelledReservationFinances('80000001', 'x', on('2026-12-30'));
    expect(db.tables.finances).toHaveLength(0);
  });
});

describe('recuperar cobros al reactivar', () => {
  const call = async (body: object) => (await restore(new Request('http://x', { method: 'POST', body: JSON.stringify({ ids: ['80000001'], ...body }) }))).json();

  beforeEach(async () => {
    db.session = 'admin';
    seed('Directo', '2026-12-31');
    await deleteCancelledReservationFinances('80000001', 'x', on('2026-12-30'));
    db.tables.employee_logs.forEach((l, i) => (l.id = i + 1));
    vi.stubGlobal('fetch', vi.fn(async () => new Response('[]')));
  });

  it('cuenta, devuelve movimiento, saldo y anticipo, y no lo repite', async () => {
    expect(await call({ preview: true })).toEqual({ count: 1, total: 500 });
    expect(await call({ restore: true })).toEqual({ restored: 1, failed: 0 });
    expect(await call({ restore: true })).toEqual({ restored: 0, failed: 0 });
    expect(db.tables.finances).toEqual([expect.objectContaining({ id: 'f1', amount: 500, payment_method: 'efectivo' })]);
    expect(balance()).toBe(1500);
    expect(db.tables.beds24_reservations[0].deposit).toBe(500);
  });
  it('si el dinero se devolvió, no se vuelve a ofrecer', async () => {
    await call({ restore: false });
    expect(await call({ preview: true })).toEqual({ count: 0, total: 0 });
    expect(balance()).toBe(1000);
  });
  it('solo administración', async () => {
    db.session = 'recepcion';
    expect(await call({ preview: true })).toEqual({ error: 'No autorizado.' });
  });
});
