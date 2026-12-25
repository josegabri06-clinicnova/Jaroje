import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

type Row = Record<string, unknown>;

const s = vi.hoisted(() => ({ tables: {} as Record<string, Record<string, unknown>[]> }));

/** Supabase en memoria: una columna que no existe no encaja con ninguna fila, como en la base real */
vi.mock('@/lib/supabase-admin', () => ({
  supabaseAdmin: {
    from: (table: string) => {
      const tests: ((r: Row) => boolean)[] = [];
      let single = false;
      let patch: Row | null = null;
      let remove = false;
      let added: Row[] | null = null;
      const run = () => {
        const all = (s.tables[table] ||= []);
        if (added) { all.push(...added); return { data: null, error: null }; }
        const rows = all.filter(r => tests.every(t => t(r)));
        if (remove) s.tables[table] = all.filter(r => !rows.includes(r));
        if (patch) rows.forEach(r => Object.assign(r, patch));
        return { data: single ? (rows[0] ? { ...rows[0] } : null) : rows.map(r => ({ ...r })), error: null };
      };
      const chain: Row = {
        select: () => chain,
        eq: (c: string, v: unknown) => { tests.push(r => c in r && String(r[c]) === String(v)); return chain; },
        neq: (c: string, v: unknown) => { tests.push(r => String(r[c]) !== String(v)); return chain; },
        ilike: (c: string, v: string) => { tests.push(r => String(r[c] ?? '').includes(v.replace(/%/g, ''))); return chain; },
        in: (c: string, v: unknown[]) => { tests.push(r => v.map(String).includes(String(r[c]))); return chain; },
        gte: (c: string, v: number) => { tests.push(r => Number(r[c]) >= v); return chain; },
        lte: (c: string, v: number) => { tests.push(r => Number(r[c]) <= v); return chain; },
        maybeSingle: () => { single = true; return chain; },
        single: () => { single = true; return chain; },
        insert: (v: Row | Row[]) => { added = [v].flat(); return chain; },
        update: (v: Row) => { patch = v; return chain; },
        delete: () => { remove = true; return chain; },
        then: (ok: (v: unknown) => unknown, ko: (e: unknown) => unknown) => Promise.resolve().then(run).then(ok, ko),
      };
      return chain;
    },
  },
}));
vi.mock('@/lib/session', () => ({ getSessionFromRequest: async () => ({ role: 'admin' }) }));
vi.mock('@/lib/whatsapp', () => ({ sendTemplate4_DisponibilidadLiberada: async () => ({ success: true }) }));
vi.mock('@/lib/beds24', async (original) => ({
  ...(await original<typeof import('@/lib/beds24')>()),
  getBeds24Token: async () => 'x',
  syncBeds24BookingLocal: async () => {},
  clearBeds24Cache: () => {},
}));

import { DELETE } from '@/app/api/reservas/route';
import { deleteCancelledReservationFinances } from '@/lib/finances';
import { replaceBookingId } from '@/lib/finance-ids';

const stay = { check_in: '2027-03-10', check_out: '2027-03-12' };
const b24 = (id: number, deposit: number) =>
  ({ id, deposit, price: 3000, firstName: 'Ana', lastName: 'López', phone: '5215511112222', arrival: stay.check_in, departure: stay.check_out, status: 'confirmed' });

/** Beds24 simulado: devuelve la reserva, sus hermanas del mismo día y el resultado de cada cambio */
function fakeBeds24(cancelled: ReturnType<typeof b24>, siblings: ReturnType<typeof b24>[], results = [true, true]) {
  vi.stubGlobal('fetch', async (url: string, init?: { method?: string }) => {
    if (init?.method === 'POST') return Response.json(results.map(success => ({ success })));
    return Response.json({ success: true, data: url.includes('?id=') ? [cancelled] : [cancelled, ...siblings] });
  });
}

const cancel = (id: number) => DELETE(new Request(`http://x/api/reservas?id=${id}`, { method: 'DELETE' }));
const owners = () => s.tables.transfer_receipts.map(r => r.booking_id);
const receiptsOf = (id: number) => [
  { id: 'r1', booking_id: String(id), status: 'approved' },
  { id: 'r2', booking_id: String(id), status: 'pending' },
  { id: 'r3', booking_id: '999', status: 'approved' },
];

describe('al cancelar una habitación de un grupo, sus comprobantes siguen al anticipo', () => {
  beforeEach(() => {
    s.tables = { local_reservas: [], beds24_reservations: [{ id: '97000001', channel: 'Directo', guest_name: 'Ana López' }], transfer_receipts: receiptsOf(97000001) };
  });
  afterEach(() => vi.unstubAllGlobals());

  it('pasan a la habitación que continúa', async () => {
    fakeBeds24(b24(97000001, 1000), [b24(97000002, 500)]);
    expect((await cancel(97000001)).status).toBe(200);
    expect(owners()).toEqual(['97000002', '97000002', '999']);
  });

  it.each([['la cancelación', [true, false]], ['el traspaso del anticipo', [false, true]]])(
    'no se mueven si Beds24 rechaza %s', async (_, results) => {
      fakeBeds24(b24(97000001, 1000), [b24(97000002, 500)], results);
      await cancel(97000001);
      expect(owners()).toEqual(['97000001', '97000001', '999']);
    });

  it.each([['sin otra habitación en el grupo', 1000, []], ['sin anticipo que traspasar', 0, [b24(97000002, 500)]]])(
    'se quedan donde están %s', async (_, deposit, siblings) => {
      fakeBeds24(b24(97000001, deposit), siblings);
      expect((await cancel(97000001)).status).toBe(200);
      expect(owners()).toEqual(['97000001', '97000001', '999']);
    });

  describe('y sus ingresos', () => {
    const income = (id: number, amount: number) =>
      ({ id: `f${id}`, type: 'ingreso', amount, account_id: 'banco', description: `Ana López (ID: ${id}) - Abono por transferencia` });
    const finances = () => s.tables.finances.map(f => [f.id, f.amount, String(f.description).match(/ID: (\d+)/)?.[1]]);
    const balance = () => s.tables.accounts[0].balance;
    beforeEach(() => {
      s.tables.finances = [income(97000001, 1000), income(97000002, 500)];
      s.tables.accounts = [{ id: 'banco', group_type: 'BANCOS', balance: 1500 }];
    });

    it('pasan a la habitación que continúa y la sincronización de la cancelada ya no los borra', async () => {
      fakeBeds24(b24(97000001, 1000), [b24(97000002, 500)]);
      await cancel(97000001);
      // Lo que hacen después el aviso de Beds24 y la sincronización
      await deleteCancelledReservationFinances('97000001', 'sincronización');
      expect(finances()).toEqual([['f97000001', 1000, '97000002'], ['f97000002', 500, '97000002']]);
      expect(balance()).toBe(1500);
    });

    it('se devuelven todos al cancelar después la última habitación', async () => {
      fakeBeds24(b24(97000001, 1000), [b24(97000002, 500)]);
      await cancel(97000001);
      s.tables.beds24_reservations.push({ id: '97000002', channel: 'Directo', guest_name: 'Ana López' });
      fakeBeds24(b24(97000002, 1500), []);
      await cancel(97000002);
      expect(finances()).toEqual([]);
      expect(balance()).toBe(0);
    });

    it('se devuelven como antes si no hay otra habitación', async () => {
      fakeBeds24(b24(97000001, 1000), []);
      await cancel(97000001);
      expect(finances()).toEqual([['f97000002', 500, '97000002']]);
      expect(balance()).toBe(500);
    });

    it('no se tocan si Beds24 rechaza la cancelación', async () => {
      fakeBeds24(b24(97000001, 1000), [b24(97000002, 500)], [true, false]);
      expect((await cancel(97000001)).status).toBe(400);
      expect(finances()).toEqual([['f97000001', 1000, '97000001'], ['f97000002', 500, '97000002']]);
      expect(balance()).toBe(1500);
    });

    it('en un número corto solo se cambia la reserva, no la habitación', () => {
      expect(replaceBookingId('Ana (ID: 105) - Hab 105 (105)', '105', '106')).toBe('Ana (ID: 106) - Hab 105 (105)');
    });
  });

  it('también en las reservas registradas solo en la app', async () => {
    const local = (id: number, deposit: number) => ({ id, deposit, ...stay, guest_name: 'Ana López', phone: '5215511112222', channel: 'Directo', status: 'confirmed' });
    s.tables.local_reservas = [local(501, 1000), local(502, 0)];
    s.tables.transfer_receipts = receiptsOf(501);
    expect((await cancel(501)).status).toBe(200);
    expect(owners()).toEqual(['502', '502', '999']);
  });
});
