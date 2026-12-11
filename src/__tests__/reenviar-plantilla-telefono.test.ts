import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

type Row = Record<string, unknown>;

const db = vi.hoisted(() => ({
  phoneReads: [] as Row[][],       // respuestas sucesivas de la lectura de teléfonos (antes y después de editar)
  row: null as Row | null,         // la reserva completa
  checkin: null as Row | null,
  logs: [] as Row[],
  sends: [] as { template: string; id: string; phone: string }[],
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase-admin', () => ({
  supabaseAdmin: {
    from: (table: string) => {
      const chain: Record<string, unknown> = {
        select: () => chain,
        eq: () => chain,
        in: async () => ({ data: db.phoneReads.shift() ?? [], error: null }),
        maybeSingle: async () => ({ data: table === 'checkins' ? db.checkin : db.row, error: null }),
        insert: async (rows: Row[]) => { db.logs.push(...rows); return { error: null }; },
      };
      return chain;
    },
  },
}));

vi.mock('@/lib/whatsapp', () => {
  const sender = (template: string) => async (booking: { id: string; guest_phone: string }) => {
    db.sends.push({ template, id: booking.id, phone: booking.guest_phone });
    return { success: true, data: {} };
  };
  return {
    sendTemplate1_SolicitudRecibida: sender('solicitud_recibida'),
    sendTemplate3_ReservacionConfirmada: sender('reservacion_confirmada'),
    sendTemplate5_PreparacionLlegada: sender('preparacion_llegada'),
    sendTemplate6_BienvenidaCheckin: sender('bienvenida_checkin'),
    sendTemplate_Recordatorio7Dias: sender('recordatorio_7_dias'),
  };
});

import { lastDueTemplate } from '@/lib/last-due-template';
import { withPhoneChangeResend } from '@/lib/resend-last-template';

const FALSE_AR = '541151733980';
const REAL_MX = '525519583547';

describe('Última plantilla que ya le tocaba a la reserva', () => {
  const expedia = { status: 'pending', channel: 'Expedia', price: 9885.92, deposit: 0, checkIn: '2026-12-18', checkOut: '2026-12-22' };

  it('Expedia sin pago a 7 días del check-in: el recordatorio (caso de la reserva 97008404)', () => {
    expect(lastDueTemplate(expedia, '2026-12-11', 13)).toBe('recordatorio_7_dias');
    expect(lastDueTemplate(expedia, '2026-12-14', 8)).toBe('recordatorio_7_dias');
  });

  it('el día 7 antes de las 10:00 todavía no toca el recordatorio: le toca la confirmación', () => {
    expect(lastDueTemplate(expedia, '2026-12-11', 9)).toBe('reservacion_confirmada');
    expect(lastDueTemplate(expedia, '2026-12-10', 20)).toBe('reservacion_confirmada');
  });

  it('Expedia que ya dio anticipo no recibe el recordatorio', () => {
    expect(lastDueTemplate({ ...expedia, deposit: 500, actualPaid: 500 }, '2026-12-13', 12)).toBe('reservacion_confirmada');
  });

  it('el día anterior desde las 18:00: preparación de la llegada', () => {
    expect(lastDueTemplate(expedia, '2026-12-17', 17)).toBe('recordatorio_7_dias');
    expect(lastDueTemplate(expedia, '2026-12-17', 18)).toBe('preparacion_llegada');
  });

  it('el día de la llegada no se envía nada: el check-in guarda el teléfono y envía su propia bienvenida', () => {
    expect(lastDueTemplate(expedia, '2026-12-18', 9)).toBeNull();
    expect(lastDueTemplate(expedia, '2026-12-18', 16)).toBeNull();
  });

  it('reserva directa: solicitud si no hay anticipo, confirmación con el 50 %', () => {
    const direct = { status: 'request', channel: 'Directo', price: 4000, deposit: 0, checkIn: '2026-12-30', checkOut: '2027-01-02' };
    expect(lastDueTemplate(direct, '2026-12-11', 12)).toBe('solicitud_recibida');
    expect(lastDueTemplate({ ...direct, status: 'confirmed', deposit: 2000 }, '2026-12-11', 12)).toBe('reservacion_confirmada');
    expect(lastDueTemplate({ ...direct, status: 'confirmed', deposit: 1000 }, '2026-12-11', 12)).toBe('solicitud_recibida');
  });

  it('Airbnb y Booking ya vienen pagadas: confirmación', () => {
    expect(lastDueTemplate({ status: 'confirmed', channel: 'Booking.com', price: 5000, checkIn: '2026-12-30', checkOut: '2027-01-02' }, '2026-12-11', 12))
      .toBe('reservacion_confirmada');
  });

  it('ya en el hotel: solo la bienvenida y solo al llegar', () => {
    const inHouse = { ...expedia, checkIn: '2026-12-11', checkOut: '2026-12-14', checkedIn: true };
    expect(lastDueTemplate(inHouse, '2026-12-11', 15)).toBe('bienvenida_checkin');
    expect(lastDueTemplate({ ...inHouse, checkIn: '2026-12-08' }, '2026-12-11', 15)).toBeNull();
  });

  it('canceladas, bloqueos, ya salidas y quien no llegó: ninguna', () => {
    expect(lastDueTemplate({ ...expedia, status: 'cancelled' }, '2026-12-11', 13)).toBeNull();
    expect(lastDueTemplate({ ...expedia, status: 'black' }, '2026-12-11', 13)).toBeNull();
    expect(lastDueTemplate({ ...expedia, checkedOut: true }, '2026-12-19', 13)).toBeNull();
    expect(lastDueTemplate({ ...expedia, checkIn: '2026-12-01', checkOut: '2026-12-05' }, '2026-12-11', 13)).toBeNull();
    expect(lastDueTemplate({ ...expedia, checkIn: '2026-12-10', checkOut: '2026-12-13' }, '2026-12-11', 13)).toBeNull();
  });
});

describe('Al cambiar el teléfono de una reserva', () => {
  const reservation: Row = {
    id: '97008404', status: 'pending', channel: 'Expedia', guest_name: 'Beatriz Hernandez', guest_phone: REAL_MX,
    check_in: '2026-12-18', check_out: '2026-12-22', price: 9885.92, deposit: 0, actual_paid: 0, room_name: 'Habitación Doble (303)',
  };
  const edit = (body: Row) => new Request('https://app.local/api/reservas', { method: 'PUT', body: JSON.stringify(body) });
  const ok = vi.fn(async () => new Response(JSON.stringify({ success: true }), { status: 200 }));

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-11T19:00:00Z')); // 13:00 en el hotel
    db.phoneReads = []; db.row = reservation; db.checkin = null; db.logs = []; db.sends = [];
    ok.mockClear();
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => vi.useRealTimers());

  it('se envía al número nuevo la última plantilla que tocaba, y queda anotado', async () => {
    db.phoneReads = [[{ id: '97008404', guest_phone: FALSE_AR }], [{ id: '97008404', guest_phone: REAL_MX }]];
    const res = await withPhoneChangeResend(edit({ id: '97008404', phone: REAL_MX }), ok);
    expect(res.status).toBe(200);
    expect(db.sends).toEqual([{ template: 'recordatorio_7_dias', id: '97008404', phone: REAL_MX }]);
    expect(db.logs[0]).toMatchObject({ action: 'plantilla_reenviada_cambio_telefono' });
  });

  it('si el teléfono es el mismo, no se envía nada', async () => {
    db.phoneReads = [[{ id: '97008404', guest_phone: REAL_MX }], [{ id: '97008404', guest_phone: REAL_MX }]];
    await withPhoneChangeResend(edit({ id: '97008404', phone: '+52 55 1958 3547' }), ok);
    expect(db.sends).toHaveLength(0);
  });

  it('una edición sin teléfono, una vista previa o una reactivación no se vigilan', async () => {
    await withPhoneChangeResend(edit({ id: '97008404', notes: 'hola' }), ok);
    await withPhoneChangeResend(edit({ id: '97008404', phone: REAL_MX, preview: true }), ok);
    await withPhoneChangeResend(edit({ id: '97008404', phone: REAL_MX, action: 'reactivate' }), ok);
    expect(ok).toHaveBeenCalledTimes(3);
    expect(db.sends).toHaveLength(0);
  });

  it('si la edición falla, no se envía nada', async () => {
    db.phoneReads = [[{ id: '97008404', guest_phone: FALSE_AR }], [{ id: '97008404', guest_phone: REAL_MX }]];
    const failing = vi.fn(async () => new Response('{}', { status: 400 }));
    const res = await withPhoneChangeResend(edit({ id: '97008404', phone: REAL_MX }), failing);
    expect(res.status).toBe(400);
    expect(db.sends).toHaveLength(0);
  });

  it('un grupo con el mismo número nuevo recibe un solo mensaje', async () => {
    db.phoneReads = [
      [{ id: '97008404', guest_phone: FALSE_AR }, { id: '97008405', guest_phone: FALSE_AR }],
      [{ id: '97008404', guest_phone: REAL_MX }, { id: '97008405', guest_phone: REAL_MX }],
    ];
    await withPhoneChangeResend(edit({ id: '97008404', phone: REAL_MX, groupBookings: [{ id: '97008404' }, { id: '97008405' }] }), ok);
    expect(db.sends).toHaveLength(1);
  });

  it('si la reserva no tiene ninguna plantilla pendiente, no se envía', async () => {
    db.phoneReads = [[{ id: '97008404', guest_phone: FALSE_AR }], [{ id: '97008404', guest_phone: REAL_MX }]];
    db.row = { ...reservation, status: 'cancelled' };
    await withPhoneChangeResend(edit({ id: '97008404', phone: REAL_MX }), ok);
    expect(db.sends).toHaveLength(0);
  });

  it('un teléfono nuevo no válido no dispara nada', async () => {
    db.phoneReads = [[{ id: '97008404', guest_phone: FALSE_AR }], [{ id: '97008404', guest_phone: '1111111111' }]];
    await withPhoneChangeResend(edit({ id: '97008404', phone: '1111111111' }), ok);
    expect(db.sends).toHaveLength(0);
  });
});
