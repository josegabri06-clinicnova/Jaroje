import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { hotelToday } from '@/lib/hotel-date';

type Row = Record<string, unknown>;

const s = vi.hoisted(() => ({ tables: {} as Record<string, Record<string, unknown>[]>, paused: false, whatsapp: [] as string[], whatsappWait: null as Promise<void> | null }));

vi.mock('@/lib/supabase-admin', () => ({
  supabaseAdmin: {
    from: (table: string) => {
      const tests: ((r: Row) => boolean)[] = [];
      let added: Row[] | null = null;
      const run = () => {
        const all = (s.tables[table] ||= []);
        if (added) { all.push(...added.map(r => ({ created_at: new Date().toISOString(), ...r }))); return { data: null, error: null }; }
        return { data: all.filter(r => tests.every(t => t(r))), error: null };
      };
      const chain: Row = {
        select: () => chain, order: () => chain, limit: () => chain, upsert: () => chain, update: () => chain,
        eq: (c: string, v: unknown) => { tests.push(r => String(r[c]) === String(v)); return chain; },
        neq: (c: string, v: unknown) => { tests.push(r => String(r[c]) !== String(v)); return chain; },
        in: (c: string, v: unknown[]) => { tests.push(r => v.map(String).includes(String(r[c]))); return chain; },
        insert: (v: Row | Row[]) => { added = [v].flat(); return chain; },
        then: (ok: (v: unknown) => unknown, ko: (e: unknown) => unknown) => Promise.resolve().then(run).then(ok, ko),
      };
      return chain;
    },
  },
}));
vi.mock('@/lib/whatsapp', () => ({
  sendTemplate_AlojamientoListo: async (b: { id: string }) => { s.whatsapp.push(b.id); await s.whatsappWait; return { success: true }; },
  sendTemplate3_ReservacionConfirmada: async () => ({ success: true }),
  isWhatsAppAutomationsPaused: async () => s.paused,
  normalizePhone: (p: string) => p,
  detectLanguageFromPhone: () => 'es',
}));
vi.mock('@/lib/beds24', async (original) => ({
  ...(await original<typeof import('@/lib/beds24')>()),
  getBeds24Token: async () => 'x',
}));

import { POST } from '@/app/api/room-status/route';

const today = hotelToday();
/** Reserva que llega hoy a la 201 */
const stay = (extra: Row = {}) => ({
  id: '97000001', channel: 'Airbnb', status: 'confirmed', room_id: '685312', check_in: today, check_out: '2099-01-01',
  guest_name: 'Ana López', guest_phone: '5215511112222', deposit: 0, ...extra,
});

let posted: { bookingId: number; message: string }[] = [];
let beds24Ok = true;

const clean = async () => {
  const res = await POST(new Request('http://x/api/room-status', { method: 'POST', body: JSON.stringify({ room_number: '201', status: 'limpia' }) }));
  return res.json();
};

describe('al marcar una habitación como limpia, las reservas de OTA reciben el aviso en su mensajería', () => {
  beforeEach(() => {
    s.tables = { beds24_reservations: [stay()] };
    s.paused = false;
    s.whatsapp = [];
    s.whatsappWait = null;
    posted = [];
    beds24Ok = true;
    vi.stubGlobal('fetch', async (url: string, init?: { body?: string }) => {
      expect(url).toBe('https://api.beds24.com/v2/bookings/messages');
      posted.push(...JSON.parse(init!.body!));
      return Response.json([{ success: beds24Ok }]);
    });
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('sale por WhatsApp y por la OTA, con enlace al portal en Airbnb', async () => {
    expect((await clean()).success).toBe(true);
    expect(s.whatsapp).toEqual(['97000001']);
    expect(posted).toHaveLength(1);
    expect(posted[0].bookingId).toBe(97000001);
    expect(posted[0].message).toContain('limpio, desinfectado y listo');
    expect(posted[0].message).toContain('http');
    expect(s.tables.ota_messages_log).toMatchObject([{ booking_id: '97000001', template_type: 'alojamiento_listo', status: 'sent' }]);
  });

  it('en Booking.com va sin enlaces', async () => {
    s.tables.beds24_reservations = [stay({ channel: 'Booking.com' })];
    await clean();
    expect(posted[0].message).not.toContain('http');
  });

  it('sin teléfono no hay WhatsApp, pero la OTA sí lo recibe', async () => {
    s.tables.beds24_reservations = [stay({ guest_phone: null })];
    await clean();
    expect(s.whatsapp).toEqual([]);
    expect(posted).toHaveLength(1);
  });

  it('volver a marcarla limpia no repite el mensaje de la OTA', async () => {
    await clean();
    await clean();
    expect(posted).toHaveLength(1);
  });

  it('no repite el que ya salió con el envío automático', async () => {
    s.tables.ota_messages_log = [{ id: 1, booking_id: '97000001', template_type: 'alojamiento_listo', status: 'sent' }];
    await clean();
    expect(posted).toEqual([]);
  });

  it('con los mensajes en pausa no se envía ni se anota como fallido', async () => {
    s.paused = true;
    await clean();
    expect(posted).toEqual([]);
    expect(s.tables.ota_messages_log ?? []).toEqual([]);
  });

  it.each([
    ['directa con anticipo', { channel: 'Directo', deposit: 500 }],
    ['de Google con anticipo', { channel: 'Google', deposit: 500 }],
    ['de OTA sin confirmar', { status: 'request' }],
    ['que llega otro día', { check_in: '2099-01-01' }],
    ['cancelada', { status: 'cancelled' }],
  ])('una reserva %s no recibe nada en la mensajería', async (_, extra) => {
    s.tables.beds24_reservations = [stay(extra)];
    await clean();
    expect(posted).toEqual([]);
  });

  it('una reserva local nunca se envía a Beds24, aunque su canal diga OTA', async () => {
    s.tables.beds24_reservations = [];
    s.tables.local_reservas = [{ id: 12, channel: 'Airbnb', status: 'confirmed', room: '201', check_in: today, check_out: '2099-01-01', phone: '5215511112222' }];
    await clean();
    expect(s.whatsapp).toEqual(['12']);
    expect(posted).toEqual([]);
  });

  it('si Beds24 rechaza el mensaje, la habitación queda limpia igual y se anota el fallo', async () => {
    beds24Ok = false;
    expect((await clean()).success).toBe(true);
    expect(s.tables.ota_messages_log).toMatchObject([{ status: 'failed' }]);
  });

  it('la OTA no espera a que termine el WhatsApp, y la respuesta espera a los dos', async () => {
    let release = () => {};
    s.whatsappWait = new Promise<void>(resolve => { release = resolve; });
    let done = false;
    const request = clean().then(() => { done = true; });
    await vi.waitFor(() => expect(s.tables.ota_messages_log).toHaveLength(1));
    expect(done).toBe(false);
    release();
    await request;
    expect(done).toBe(true);
  });

  it('si el WhatsApp falla de golpe, la OTA lo recibe igual', async () => {
    s.whatsappWait = Promise.reject(new Error('Meta caído'));
    s.whatsappWait.catch(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await clean()).success).toBe(true);
    expect(posted).toHaveLength(1);
  });
});
