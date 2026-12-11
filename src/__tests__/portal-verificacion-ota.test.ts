import { describe, it, expect, vi, beforeEach } from 'vitest';

const state = vi.hoisted(() => ({
  contact: { phone: null as string | null, guestName: 'Beatriz', channel: 'Expedia' as string | null, failed: false, found: true },
  livePhone: '541151733980' as string | null | undefined,
  liveCalls: 0,
}));

vi.mock('@/lib/guest-phone', () => ({ resolveBookingContact: async () => state.contact }));
vi.mock('@/lib/guest-live-phone', () => ({ fetchLiveBookingPhone: async () => { state.liveCalls++; return state.livePhone; } }));
vi.mock('@/lib/beds24-public-cache', () => ({ reserveBeds24Lookup: () => true }));
vi.mock('@/lib/public-rate-limit', () => ({ rateLimitResponse: async () => null }));
vi.mock('@/lib/guest-throttle', () => ({ tryVerifyAttempt: async () => true, clearVerifyFailures: async () => {}, refundVerifyAttempt: async () => {} }));

import { POST } from '@/app/api/public/reserva/verify/route';

const verify = async (last4: string) => {
  const res = await POST(new Request('https://app.local/api/public/reserva/verify', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: '97008404', last4 }),
  }));
  return { status: res.status, body: await res.json() };
};

beforeEach(() => {
  process.env.SESSION_SECRET = 'prueba-secreto';
  state.contact = { phone: null, guestName: 'Beatriz', channel: 'Expedia', failed: false, found: true };
  state.livePhone = '541151733980';
  state.liveCalls = 0;
});

describe('Verificación del portal en reservas de OTA', () => {
  it('sin teléfono en la app no se pide verificar con el número falso de Beds24: el portal queda abierto', async () => {
    const { status, body } = await verify('3980');
    expect(state.liveCalls).toBe(0);
    expect(status).toBe(400);
    expect(body.code).toBe('no_phone');
  });

  it('con el número que dio el huésped, pide los 4 últimos dígitos del NUEVO', async () => {
    state.contact.phone = '525519583547';
    expect((await verify('3547')).status).toBe(200);
  });

  it('los dígitos del número anterior (el falso) ya no sirven', async () => {
    state.contact.phone = '525519583547';
    const { status, body } = await verify('3980');
    expect(status).toBe(401);
    expect(body.code).toBe('wrong');
  });

  it('las reservas directas siguen consultando Beds24 si la app no tiene teléfono, como siempre', async () => {
    state.contact.channel = 'Directo';
    state.livePhone = '525512345678';
    expect((await verify('5678')).status).toBe(200);
    expect(state.liveCalls).toBe(1);
  });

  it('las escritas a mano con PAGADO A/B también siguen como directas', async () => {
    state.contact.channel = 'Airbnb';
    state.contact.guestName = 'Juan PAGADO A';
    state.livePhone = '525512345678';
    expect((await verify('5678')).status).toBe(200);
    expect(state.liveCalls).toBe(1);
  });
});
