import { describe, it, expect, vi, beforeEach } from 'vitest';

/** Como la base real: ninguna respuesta pasa de 1.000 filas */
const tables: Record<string, Record<string, unknown>[]> = {};
vi.mock('@/lib/supabase-admin', () => ({
  supabaseAdmin: {
    from: (table: string) => {
      let from = 0;
      let to = Infinity;
      const query: Record<string, unknown> = {};
      for (const name of ['select', 'or', 'neq', 'eq', 'in', 'not', 'gte', 'lte', 'order', 'limit']) query[name] = () => query;
      query.range = (a: number, b: number) => { from = a; to = b; return query; };
      query.then = (resolve: (v: unknown) => unknown) =>
        resolve({ data: (tables[table] || []).slice(from, Math.min(to + 1, from + 1000)), error: null });
      return query;
    },
  },
}));

import { GET } from '@/app/api/reservas/route';

const CHANNELS = ['Directo', 'Airbnb', 'Booking.com', 'Expedia'];
const day = (n: number) => new Date(Date.UTC(2025, 0, 1 + n)).toISOString().slice(0, 10);

beforeEach(() => {
  tables.local_reservas = [];
  tables.beds24_reservations = Array.from({ length: 2300 }, (_, i) => ({
    id: String(10_000_000 + i),
    check_in: day(i % 700),
    check_out: day((i % 700) + 2),
    guest_name: i === 2100 ? 'Reserva PRUEBA' : `Huésped ${i}`,
    channel: CHANNELS[i % 4],
    status: i % 3 === 0 ? 'cancelled' : 'confirmed',
    room_id: '679077',
    room: String(301 + (i % 6)),
    room_name: `Condominio (${301 + (i % 6)})`,
    price: 1000,
  }));
});

const get = async (params: string) => {
  const res = await GET(new Request(`http://app.test/api/reservas?${params}`));
  return (await res.json()).data as { id: string; channel?: string; guest_name: string }[];
};

describe('reservas para Finanzas', () => {
  it('con canceladas llegan todas, aunque pasen de 1.000', async () => {
    expect(await get('includeCancelled=true')).toHaveLength(2300);
  });

  it('la vista de Finanzas trae todo Booking, Airbnb y Expedia y las de prueba, y nada más', async () => {
    const data = await get('vista=finanzas');
    expect(data.filter((b) => /booking|airbnb|expedia/i.test(b.channel || ''))).toHaveLength(1725);
    // De las de prueba solo viaja lo necesario para excluirlas
    expect(data.filter((b) => !b.channel)).toEqual([{ id: '10002100', guest_name: 'Reserva PRUEBA' }]);
    expect(data).toHaveLength(1726);
  });
});
