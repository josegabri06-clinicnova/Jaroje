import { describe, it, expect, vi, beforeEach } from 'vitest';

const state = vi.hoisted(() => ({ role: 'admin' as string | null, locked: false, logs: [] as { action: string }[] }));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/session', () => ({ getSessionFromRequest: async () => (state.role ? { role: state.role } : null) }));
vi.mock('@/lib/login-throttle', () => ({ tryPinAttempt: async () => !state.locked, pinAttemptSucceeded: async () => {} }));
vi.mock('@/lib/server-pins', () => ({ getExpectedPin: async () => '4321', safeEqual: (a: string, b: string) => a === b, clientIp: () => '1.1.1.1' }));
vi.mock('@/lib/supabase-admin', () => ({
  supabaseAdmin: { from: () => ({ insert: async (rows: { action: string }[]) => { state.logs.push(...rows); return { error: null }; } }) },
}));

import { floorOverrideOrReject } from '@/lib/price-pin-server';
import { isBelowFloorError, isFreeConfirmedStay } from '@/lib/price-floors';
import { createPricePinFetch } from '@/lib/price-pin-fetch';

const MESSAGE = 'Habitación Doble: el precio está por debajo del mínimo permitido.';
const request = (pin?: string) => new Request('https://app.local/api/reservas', { method: 'POST', headers: pin ? { 'x-price-pin': pin } : {} });

describe('Bajar del precio mínimo con PIN', () => {
  beforeEach(() => { state.role = 'admin'; state.locked = false; state.logs = []; });

  it('sin PIN rechaza y le pide el PIN al administrador', async () => {
    const res = await floorOverrideOrReject(request(), MESSAGE);
    expect(res?.status).toBe(400);
    expect(await res?.json()).toMatchObject({ pinRequired: true, code: 'PRICE_BELOW_FLOOR', error: MESSAGE });
    expect(state.logs).toHaveLength(0);
  });

  it('con el PIN correcto autoriza y lo anota en el Historial', async () => {
    expect(await floorOverrideOrReject(request('4321'), MESSAGE)).toBeNull();
    expect(state.logs.map(l => l.action)).toEqual(['precio_bajo_minimo_autorizado']);
  });

  it('la comprobación previa no anota nada', async () => {
    expect(await floorOverrideOrReject(request('4321'), MESSAGE, { log: false })).toBeNull();
    expect(state.logs).toHaveLength(0);
  });

  it('con PIN incorrecto no autoriza', async () => {
    const res = await floorOverrideOrReject(request('0000'), MESSAGE);
    expect(res?.status).toBe(401);
    expect(await res?.json()).toMatchObject({ pinRequired: true, pinWrong: true });
    expect(state.logs).toHaveLength(0);
  });

  it('en la sesión de recepción el mínimo bloquea aunque conozca el PIN', async () => {
    state.role = 'recepcion';
    const res = await floorOverrideOrReject(request('4321'), MESSAGE);
    expect(res?.status).toBe(400);
    expect((await res?.json()).pinRequired).toBeUndefined();
    expect(state.logs).toHaveLength(0);
  });

  it('tras demasiados fallos se bloquea', async () => {
    state.locked = true;
    const res = await floorOverrideOrReject(request('4321'), MESSAGE);
    expect(res?.status).toBe(403);
    expect((await res?.json()).pinRequired).toBeUndefined();
  });

  it('los datos no válidos no se pueden autorizar con PIN', () => {
    expect(isBelowFloorError(MESSAGE)).toBe(true);
    expect(isBelowFloorError('Precio no válido.')).toBe(false);
    expect(isBelowFloorError('Fechas no válidas.')).toBe(false);
  });
});

describe('Pantalla: pedir el PIN y repetir el guardado', () => {
  // Servidor de mentira: pide el PIN salvo que llegue 4321
  const server = () => vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    const pin = new Headers(init?.headers).get('x-price-pin');
    if (pin === '4321') return Response.json({ success: true });
    return Response.json({ success: false, pinRequired: true, pinWrong: Boolean(pin), floorMessage: MESSAGE }, { status: pin ? 401 : 400 });
  });
  const save = (f: typeof fetch, url = '/api/reservas') => f(url, { method: 'POST', body: '{}' });

  it('pide el PIN, reintenta, y en las siguientes habitaciones del grupo no vuelve a preguntar', async () => {
    const base = server();
    const askPin = vi.fn(async () => '4321');
    const f = createPricePinFetch(base as unknown as typeof fetch, askPin, 'https://app.local');
    expect((await save(f)).ok).toBe(true);
    expect((await save(f)).ok).toBe(true);
    expect(askPin).toHaveBeenCalledTimes(1);
    expect(base).toHaveBeenCalledTimes(3);
  });

  it('con PIN incorrecto vuelve a preguntar; al cancelar devuelve el rechazo', async () => {
    const askPin = vi.fn().mockResolvedValueOnce('0000').mockResolvedValueOnce(null);
    const f = createPricePinFetch(server() as unknown as typeof fetch, askPin, 'https://app.local');
    const res = await save(f);
    expect(res.ok).toBe(false);
    expect((await res.json()).floorMessage).toBe(MESSAGE);
    expect(askPin.mock.calls.map(c => c[1])).toEqual([false, true]);
  });

  it('el PIN recordado caduca aunque se siga usando', async () => {
    vi.useFakeTimers();
    const askPin = vi.fn(async () => '4321');
    const f = createPricePinFetch(server() as unknown as typeof fetch, askPin, 'https://app.local');
    await save(f);
    vi.advanceTimersByTime(60_000);
    await save(f);
    vi.advanceTimersByTime(40_000);
    await save(f);
    expect(askPin).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });

  it('no toca las lecturas ni otras rutas', async () => {
    const base = server();
    const askPin = vi.fn(async () => '4321');
    const f = createPricePinFetch(base as unknown as typeof fetch, askPin, 'https://app.local');
    await f('/api/reservas?t=1');
    await save(f, '/api/tasks');
    expect(askPin).not.toHaveBeenCalled();
  });
});

describe('Habitación gratis', () => {
  it('confirmada con precio 0 no espera anticipo', () => {
    expect(isFreeConfirmedStay(0, 'confirmed', 'Directo')).toBe(true);
    expect(isFreeConfirmedStay('0', 'confirmed', 'Recepción')).toBe(true);
  });

  it('no cuenta si no hay precio, si no está confirmada o si es Expedia', () => {
    expect(isFreeConfirmedStay(undefined, 'confirmed', 'Directo')).toBe(false);
    expect(isFreeConfirmedStay('', 'confirmed', 'Directo')).toBe(false);
    expect(isFreeConfirmedStay(0, 'request', 'Directo')).toBe(false);
    expect(isFreeConfirmedStay(0, 'confirmed', 'Expedia')).toBe(false);
    expect(isFreeConfirmedStay(1500, 'confirmed', 'Directo')).toBe(false);
  });
});
