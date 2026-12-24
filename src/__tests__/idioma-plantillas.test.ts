/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, describe, expect, it, vi } from 'vitest';

// Idioma de las plantillas de Meta: hispanohablantes en español, el resto en inglés.
const h = vi.hoisted(() => ({
  writes: [] as { table: string; op: string; payload: any }[],
  settings: null as null | { language: string; mute_notifications: boolean },
  sent: [] as any[],
  types: [] as string[],
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase-admin', () => {
  const from = (table: string) => {
    let single = false;
    let inserted = false;
    const q: any = new Proxy({}, {
      get(_t, prop: string) {
        if (prop === 'then') {
          const data = table === 'booking_portal_settings' && single ? h.settings
            : inserted ? (single ? { id: 1 } : [{ id: 1 }])
            : single ? null : [];
          return (ok: any, ko: any) => Promise.resolve({ data, error: null }).then(ok, ko);
        }
        return (payload?: any) => {
          if (prop === 'maybeSingle' || prop === 'single') single = true;
          if (prop === 'insert' || prop === 'upsert' || prop === 'update') {
            inserted = true;
            h.writes.push({ table, op: prop, payload });
          }
          return q;
        };
      },
    });
    return q;
  };
  return { supabaseAdmin: { from, rpc: async () => ({ data: null, error: null }) } };
});
vi.mock('@/lib/beds24', () => ({
  getBeds24Token: async () => 'token-de-prueba',
  clearBeds24Cache: () => {},
  fetchAllRawBeds24Bookings: async () => [],
  getParentMapping: (roomId: unknown, unitId: unknown) => ({ roomId, unitId }),
  getChildRoomId: () => null,
  syncBeds24BookingLocal: async () => {},
  fetchBeds24RatesMap: async () => ({}),
  getAverageRatesForDates: () => ({}),
  getPublicNightlyPrice: () => 1000,
}));
vi.mock('@/lib/public-rate-limit', () => ({ rateLimitResponse: async () => null }));
vi.mock('@/lib/rates-guard', () => ({
  RatesUnavailableError: class extends Error {},
  assertRatesLoaded: () => {},
  getMissingRateNights: () => [],
}));
vi.mock('@/lib/price-floors-server', () => ({ loadPriceFloorContext: async () => ({}) }));
vi.mock('@/lib/price-floors', () => ({ stayPriceError: () => null }));
vi.mock('@/lib/booking-window', () => ({ checkBookingWindow: () => ({ ok: true }) }));

process.env.WHATSAPP_TOKEN = 'prueba';
process.env.WHATSAPP_PHONE_ID = '000';
process.env.SESSION_SECRET = 'secreto-solo-de-pruebas-0123456789';

import { detectLanguageFromPhone } from '@/lib/phone';
import { detectLanguageFromPhone as desdeWhatsapp, sendTemplate3_ReservacionConfirmada, sendTemplate_AnticipoAprobado, sendTemplate_PagoTotalAprobado, sendWhatsAppTemplate } from '@/lib/whatsapp';
import { POST as reservar } from '@/app/api/public/reservar/route';

/** Meta acepta todo salvo los idiomas indicados; Beds24 devuelve una reserva creada */
function fakeFetch(rejected: string[] = []) {
  return vi.fn(async (url: any, init?: any) => {
    if (String(url).includes('beds24')) return new Response(JSON.stringify([{ success: true, new: { id: 555 } }]));
    const body = init?.body ? JSON.parse(init.body) : {};
    if (body.type) h.types.push(body.type);
    if (body.type === 'template') h.sent.push(body.template);
    if (rejected.includes(body.template?.language?.code)) {
      return new Response(JSON.stringify({ error: { message: 'idioma no disponible' } }), { status: 400 });
    }
    return new Response(JSON.stringify({ messages: [{ id: 'wamid.prueba' }] }));
  });
}

const chatText = () => JSON.stringify(h.writes.filter((w) => w.table === 'conversations').map((w) => w.payload));

beforeEach(() => {
  h.writes = [];
  h.sent = [];
  h.types = [];
  h.settings = null;
  vi.stubGlobal('fetch', fakeFetch());
});

describe('idioma según el teléfono', () => {
  it.each([
    ['+1 (305) 555-0100', 'en'],
    ['447911123456', 'en'],
    ['5215512345678', 'es'],
    ['5512345678', 'es'],
    ['+34 600 123 456', 'es'],
    ['+1 809 555 0100', 'es'],
    ['', 'es'],
  ])('%s -> %s', (phone, lang) => {
    expect(detectLanguageFromPhone(phone)).toBe(lang);
    expect(desdeWhatsapp(phone)).toBe(lang);
  });
});

describe('plantilla enviada y copia en el chat', () => {
  it('a un número extranjero sale la plantilla en inglés y el chat la muestra en inglés', async () => {
    const res = await sendWhatsAppTemplate('13055550101', 'bienvenido_cliente_whatsaap_v4', [], ['13055550101'], undefined, 'url');
    expect(res.success).toBe(true);
    expect(h.sent.map((t) => t.language.code)).toEqual(['en']);
    expect(chatText()).toContain('Welcome to Condominios Jaroje');
  });

  it('a un número de México sale en español', async () => {
    await sendWhatsAppTemplate('525512345602', 'salida_checkout', ['Ana']);
    expect(h.sent.map((t) => t.language.code)).toEqual(['es']);
    expect(chatText()).toContain('Muy buenos días');
  });

  it('si Meta rechaza el inglés y sale en español, el chat muestra lo que de verdad se envió', async () => {
    vi.stubGlobal('fetch', fakeFetch(['en']));
    const res = await sendWhatsAppTemplate('13055550103', 'salida_checkout', ['Ana']);
    expect(res.success).toBe(true);
    expect(h.sent.map((t) => t.language.code)).toEqual(['en', 'es']);
    expect(chatText()).toContain('Muy buenos días');
    expect(chatText()).not.toContain('Very good morning');
  });
});

describe('si Meta rechaza una plantilla no se manda texto libre', () => {
  it.each([
    ['reserva confirmada', () => sendTemplate3_ReservacionConfirmada({ id: '701', guest_name: 'Ana', phone: '13055550111' })],
    ['anticipo aprobado', () => sendTemplate_AnticipoAprobado({ phone: '13055550112', bookingId: '702', guestName: 'Ana', amount: 500, balance: 500, bypassPause: true })],
    ['pago total aprobado', () => sendTemplate_PagoTotalAprobado({ phone: '13055550113', bookingId: '703', guestName: 'Ana', amount: 1000, bypassPause: true })],
  ])('%s: devuelve el fallo y solo intenta plantillas', async (_caso, send) => {
    vi.stubGlobal('fetch', fakeFetch(['en', 'es', 'es_MX']));
    const res = await send();
    expect(res.success).toBe(false);
    expect(h.types.length).toBeGreaterThan(0);
    expect(h.types.filter((t) => t !== 'template')).toEqual([]);
  });

  it('el aviso de anticipo rechazado en inglés sale con la plantilla en español', async () => {
    vi.stubGlobal('fetch', fakeFetch(['en']));
    const res = await sendTemplate_AnticipoAprobado({ phone: '13055550114', bookingId: '704', guestName: 'Ana', amount: 500, balance: 500, bypassPause: true });
    expect(res.success).toBe(true);
    expect(h.sent.map((t) => t.language.code)).toEqual(['en', 'es']);
  });
});

describe('reserva hecha en la web', () => {
  const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
  const book = async (guestPhone: string, lang?: string) => {
    const res = await reservar(new Request('http://localhost/api/public/reservar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ guestName: 'Ana Prueba', guestPhone, checkIn: day(10), checkOut: day(12), adults: 2, rooms: [{ key: 'doble', quantity: 1 }], lang }),
    }));
    expect(res.status).toBe(200);
    return h.writes.find((w) => w.table === 'booking_portal_settings')?.payload.language;
  };

  it.each([
    ['extranjero con la página en inglés', '+13055550104', 'en', 'en'],
    ['extranjero que dejó la página en español', '+13055550105', 'es', 'en'],
    ['mexicano con la página en español', '+525512345606', 'es', 'es'],
    ['mexicano que eligió inglés', '+525512345607', 'en', 'en'],
  ])('%s', async (_caso, phone, pageLang, saved) => {
    expect(await book(phone, pageLang)).toBe(saved);
  });
});
