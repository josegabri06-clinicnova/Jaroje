/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const db = vi.hoisted(() => ({ tables: {} as Record<string, any[]>, failAccountList: false }));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/session', () => ({ getSessionFromRequest: async () => ({ role: 'admin' }) }));
vi.mock('@/lib/beds24', () => ({ getBeds24Token: async () => 'token' }));
vi.mock('@/lib/supabase-admin', () => {
  const from = (table: string) => {
    const filters: ((r: any) => boolean)[] = [];
    let op: 'select' | 'update' | 'delete' | 'insert' = 'select';
    let payload: any;
    let single = false;
    let columns = '';
    const run = () => {
      if (table === 'accounts' && columns === 'id, group_type' && db.failAccountList) return { data: null, error: { message: 'sin conexión' } };
      const rows = (db.tables[table] ||= []);
      if (op === 'insert') { rows.push(...[].concat(payload)); return { data: null, error: null }; }
      const found = rows.filter((r) => filters.every((f) => f(r)));
      if (op === 'update') found.forEach((r) => Object.assign(r, payload));
      if (op === 'delete') db.tables[table] = rows.filter((r) => !found.includes(r));
      return { data: single ? found[0] ?? null : found.map((r) => ({ ...r })), error: null };
    };
    const q: any = {
      select: (c?: string) => ((columns ||= c || ''), q), order: () => q, range: () => q,
      eq: (c: string, v: any) => (filters.push((r) => String(r[c]) === String(v)), q),
      in: (c: string, v: any[]) => (filters.push((r) => v.map(String).includes(String(r[c]))), q),
      ilike: (c: string, v: string) => (filters.push((r) => String(r[c] || '').toLowerCase().includes(v.replace(/%/g, '').toLowerCase())), q),
      gte: (c: string, v: number) => (filters.push((r) => Number(r[c]) >= v), q),
      lte: (c: string, v: number) => (filters.push((r) => Number(r[c]) <= v), q),
      single: () => ((single = true), q),
      maybeSingle: () => ((single = true), q),
      update: (p: any) => ((op = 'update'), (payload = p), q),
      insert: (p: any) => ((op = 'insert'), (payload = p), q),
      delete: () => ((op = 'delete'), q),
      then: (ok: any, ko: any) => Promise.resolve(run()).then(ok, ko),
    };
    return q;
  };
  return { supabaseAdmin: { from } };
});

import { balanceEffect } from '@/lib/ota-accounts';
import { deleteCancelledReservationFinances } from '@/lib/finances';
import { POST as restore } from '@/app/api/finances/restore-cancelled/route';

const accumulator = { group_type: 'COMISIONES' };
const bank = { group_type: 'BANCOS' };
const commission = 'Ana López (ID: 80000001) - Hab 301 - Comisión Booking.com';
const tax = 'Ana López (ID: 80000001) - Hab 301 - Retención de Impuestos Airbnb';

describe('cuánto cambió el saldo', () => {
  const effect = (type: string, description: string, account: object) => balanceEffect({ type, amount: 200, description }, account);

  it('un ingreso suma y un gasto resta', () => {
    expect(effect('ingreso', 'Anticipo', bank)).toBe(200);
    expect(effect('gasto', 'Gas', bank)).toBe(-200);
  });
  it('los cargos de comisión e impuestos de una OTA sumaron', () => {
    expect(effect('gasto', commission, accumulator)).toBe(200);
    expect(effect('gasto', tax, accumulator)).toBe(200);
  });
  it('también después de que Finanzas reordene la descripción al editarlo', () => {
    expect(effect('gasto', 'Hab 301 - Ana López - (ID: 80000001) -  - Comisión Airbnb', accumulator)).toBe(200);
  });
  it('pagar la comisión a mano resta', () => {
    expect(effect('gasto', 'Pago comisión Booking de octubre', accumulator)).toBe(-200);
    expect(effect('gasto', 'S05 - Comisión Booking', accumulator)).toBe(-200);
  });
  it('un cargo pasado a una cuenta de dinero resta de ella', () => {
    expect(effect('gasto', commission, bank)).toBe(-200);
  });
});

/** Saldos tal como quedan tras registrar en el check-in: neto al banco, comisión e impuestos acumulados */
function checkIn() {
  const row = (id: string, type: string, amount: number, description: string, account_id: string) =>
    ({ id, type, amount, category: 'x', description, account_id, date: '2026-12-01', payment_method: 'transferencia' });
  db.failAccountList = false;
  db.tables = {
    beds24_reservations: [{ id: '80000001', channel: 'Booking.com', check_in: '2027-06-01', guest_name: 'Ana López', status: 'cancelled', deposit: 0 }],
    local_reservas: [],
    finances: [
      row('f1', 'ingreso', 700, 'Cobro [Reserva B24: 80000001]', 'hsbc'),
      row('f2', 'gasto', 200, commission, 'com'),
      row('f3', 'gasto', 100, tax, 'imp'),
    ],
    accounts: [
      { id: 'hsbc', group_type: 'BANCOS', balance: 1700 },
      { id: 'com', group_type: 'COMISIONES', balance: 1200 },
      { id: 'imp', group_type: 'COMISIONES', balance: 600 },
    ],
    employee_logs: [],
  };
}
const balances = () => db.tables.accounts.map((a) => a.balance);
const cancel = () => deleteCancelledReservationFinances('80000001', 'x', '2026-12-01T18:00:00Z');
const reactivate = async () => (await restore(new Request('http://x', { method: 'POST', body: JSON.stringify({ ids: ['80000001'], restore: true }) }))).json();
const numberLogs = () => db.tables.employee_logs.forEach((l, i) => (l.id = i + 1));

describe('cancelar y reactivar una reserva de OTA', () => {
  beforeEach(() => {
    checkIn();
    vi.stubGlobal('fetch', vi.fn(async () => new Response('[]')));
  });

  it('al cancelar las tres cuentas vuelven a como estaban antes del check-in', async () => {
    await cancel();
    expect(balances()).toEqual([1000, 1000, 500]);
  });
  it('al reactivar vuelven a como estaban tras el check-in', async () => {
    await cancel();
    numberLogs();
    await reactivate();
    expect(balances()).toEqual([1700, 1200, 600]);
  });
  it('una cancelación registrada antes de este cambio se restaura como se quitó', async () => {
    // Antes la cancelación volvía a sumar la comisión y no guardaba el cambio de saldo
    db.tables.finances = [];
    db.tables.accounts[1].balance = 1400;
    db.tables.employee_logs = [{
      id: 1, action: 'finanzas_revertidas_cancelacion', room: 'Reserva 80000001',
      details: JSON.stringify({ records: [{ id: 'f2', type: 'gasto', amount: 200, category: 'Comisiones', description: commission, account_id: 'com', date: '2026-12-01' }] }),
    }];
    await reactivate();
    expect(db.tables.accounts[1].balance).toBe(1200);
  });
  it('si no se pueden leer las cuentas, no se toca nada', async () => {
    db.failAccountList = true;
    expect((await cancel()).success).toBe(false);
    expect(db.tables.finances).toHaveLength(3);
    expect(balances()).toEqual([1700, 1200, 600]);
  });
});
