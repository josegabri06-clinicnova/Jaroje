/* eslint-disable @typescript-eslint/no-explicit-any */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// "Recibimiento nuevamente": a los 11 meses de la SALIDA (antes, a los 5 meses de la entrada). Se prueba el cron completo con datos simulados.
type Row = Record<string, any>;
const h = vi.hoisted(() => ({
  db: {} as Record<string, Row[]>,
  old: [] as Row[],
  oldReads: [] as string[],
  sent: [] as Row[],
  other: [] as string[],
}));

vi.mock('@/lib/supabase-admin', () => {
  const from = (table: string) => {
    let op: 'select' | 'insert' = 'select';
    let payload: Row[] = [];
    const q: any = new Proxy({}, {
      get: (_t, prop: string) => {
        if (prop === 'then') return (ok: any, ko: any) => Promise.resolve(run()).then(ok, ko);
        if (prop === 'insert') return (rows: Row[]) => ((op = 'insert'), (payload = rows), q);
        if (prop === 'maybeSingle' || prop === 'single') return async () => ({ data: null, error: null });
        return () => q;
      },
    });
    const run = () => {
      if (op === 'insert') { (h.db[table] ||= []).push(...payload); return { data: payload, error: null }; }
      return { data: [...(h.db[table] || [])], error: null };
    };
    return q;
  };
  return { supabaseAdmin: { from, rpc: async () => ({ data: null, error: null }) } };
});
vi.mock('@/lib/beds24', () => ({
  getBeds24Bookings: async () => [],
  getBeds24Token: async () => 'x',
  clearBeds24Cache: () => {},
  areBookingsInSameGroup: () => false,
  extractPhoneFromBookingData: () => null,
  updateBeds24BookingPhone: async () => {},
}));
vi.mock('@/lib/beds24-mirror', () => ({
  readBeds24BookingsFromMirror: async () => [],
  readBeds24BookingsCheckingOutOn: async (day: string) => { h.oldReads.push(day); return h.old; },
}));
vi.mock('@/lib/beds24-messages', () => ({
  isOtaChannel: (c: string) => /airbnb|booking|expedia/i.test(c),
  sendOfficialOtaTemplate: async () => ({ success: true }),
  isDummyOrInvalidPhone: () => false,
}));
vi.mock('@/lib/whatsapp', () => {
  const other = (name: string) => async () => { h.other.push(name); return { success: true }; };
  return {
    isWhatsAppAutomationsPaused: async () => false,
    normalizePhone: (p: string) => String(p).replace(/\D/g, ''),
    detectLanguageFromPhone: () => 'es',
    sendTemplate10_RecibimientoNuevamente: async (b: Row) => { h.sent.push(b); return { success: true }; },
    sendTemplate1_SolicitudRecibida: other('1'), sendTemplate2_UltimoAviso: other('2'), sendTemplate3_ReservacionConfirmada: other('3'),
    sendTemplate4_DisponibilidadLiberada: other('4'), sendTemplate5_PreparacionLlegada: other('5'), sendTemplate6_BienvenidaCheckin: other('6'),
    sendTemplate7_SeguimientoSatisfaccion: other('7'), sendTemplate8_SalidaCheckout: other('8'), sendTemplate9_ComparteExperiencia: other('9'),
    sendTemplate_AlojamientoListo: other('listo'), sendTemplate_Recordatorio7Dias: other('7dias'),
  };
});

import { GET } from '@/app/api/cron/whatsapp/route';

// Ahora: 3 abril 2027, 11:00 en México (17:00 UTC). 11 meses antes (330 días): 8 mayo 2026
const NOW = '2027-04-03T17:00:00Z';
const day = (offset: number, from = '2027-04-03') => new Date(Date.parse(`${from}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);
const DUE = day(-330);
const run = () => GET(new Request('http://x/api/cron/whatsapp', { headers: { 'x-cron-secret': 'secreto-de-prueba' } }));
const stay = (extra: Row = {}): Row => ({
  id: 'old-1', guest_name: 'Ana Pérez', guest_phone: '5215512345678', channel: 'Directo', status: 'confirmed',
  check_in: day(-333), check_out: DUE, room_name: 'Habitación 101', nights: 3, price_estimate: 3000, deposit: 3000, ...extra,
});
const local = (id: string, extra: Row = {}): Row => ({ id, guest_name: 'Luis Gómez', phone: '5215598765432', channel: 'Recepción', status: 'confirmed', check_in: day(-333), check_out: DUE, room_id: 1, unit_id: '1', price: 1000, deposit: 1000, ...extra });
const at = (iso: string) => vi.setSystemTime(new Date(iso));

beforeEach(() => {
  h.db = {}; h.old = []; h.oldReads = []; h.sent = []; h.other = [];
  process.env.CRON_SECRET = 'secreto-de-prueba';
  vi.useFakeTimers({ toFake: ['Date'] });
  at(NOW);
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('fidelización a los 11 meses de la salida', () => {
  it('lee las reservas que salieron hace 330 días y les envía el mensaje una vez, anotando la clave _11m', async () => {
    h.old = [stay()];
    await run();
    expect(h.oldReads).toEqual([DUE]);
    expect(h.sent.map(b => b.id)).toEqual(['old-1']);
    expect(h.db.whatsapp_logs?.map(l => l.template_name)).toEqual(['recibimiento_nuevamente_11m']);
  });

  it('la reserva leída aparte no pasa por ninguna otra regla (confirmación, avisos, bienvenida…)', async () => {
    h.old = [stay()];
    await run();
    expect(h.other).toEqual([]);
  });

  it('si el cron vuelve a correr el mismo día no se envía otra vez', async () => {
    h.old = [stay()];
    await run();
    await run();
    await run();
    expect(h.sent).toHaveLength(1);
  });

  it('fuera de la franja de 10:00 a 14:00 no se envía ni se lee nada', async () => {
    h.old = [stay()];
    at('2027-04-03T15:00:00Z'); // 09:00 México
    await run();
    at('2027-04-03T20:30:00Z'); // 14:30 México
    await run();
    expect(h.sent).toEqual([]);
    expect(h.oldReads).toEqual([]);
  });

  it('no se envía a reservas de prueba ni a quienes no tienen teléfono', async () => {
    h.old = [stay({ id: 'prueba-1', guest_name: 'Cliente PRUEBA' }), stay({ id: 'sin-tel', guest_phone: null })];
    await run();
    expect(h.sent).toEqual([]);
  });

  it('solo a estancias confirmadas: no a pendientes, solicitudes ni bloqueos de habitación', async () => {
    h.old = [stay({ id: 'p', status: 'pending' }), stay({ id: 'b', status: 'black', guest_name: 'Bloqueo' }), stay({ id: 'r', status: 'request' })];
    h.db.local_reservas = [local('l-sol', { status: 'request' }), local('l-blo', { status: 'black', channel: 'Bloqueo' })];
    await run();
    expect(h.sent).toEqual([]);
  });

  it('una reserva local (recepción) con la salida de hace 11 meses también lo recibe, y solo una vez', async () => {
    h.db.local_reservas = [local('loc-1')];
    await run();
    await run();
    expect(h.sent.map(b => b.id)).toEqual(['loc-1']);
  });

  it('el día antes o después no se envía; tampoco a los 5 ni a los 10 meses de la entrada, como se hacía antes', async () => {
    h.db.local_reservas = [
      local('antes', { check_out: day(-331), check_in: day(-334) }),
      local('despues', { check_out: day(-329), check_in: day(-332) }),
      local('cinco-meses', { check_in: day(-150), check_out: day(-147) }),
      local('diez-meses', { check_in: day(-300), check_out: day(-297) }),
    ];
    await run();
    expect(h.sent).toEqual([]);
  });

  it('una reserva que ya está en la lista normal no se envía dos veces', async () => {
    h.db.local_reservas = [local('7')];
    h.old = [stay({ id: 7 })];
    await run();
    expect(h.sent).toHaveLength(1);
  });

  it('si falla la lectura de reservas antiguas, el cron sigue y no envía nada', async () => {
    h.old = null as any;
    const res = await run();
    expect(res.status).toBe(200);
    expect(h.sent).toEqual([]);
  });
});
