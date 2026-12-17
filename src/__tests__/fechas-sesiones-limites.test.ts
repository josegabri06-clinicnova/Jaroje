import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// La base de datos "no responde", al instante y sin salir a la red. En GitHub las variables de Supabase apuntan a una
// dirección inventada: cada intento del límite esperaba a la red y una prueba podía pasar de los 5 s.
vi.mock('@/lib/supabase-admin', () => {
  const down = async () => ({ data: null, error: new Error('base no disponible (prueba)') });
  return { supabaseAdmin: { rpc: down, from: () => ({ delete: () => ({ eq: down }) }) } };
});


// ───────── Fechas del hotel (hora de México, sin horario de verano) ─────────
describe('fecha del hotel (hotelDate / hotelToday)', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('a las 17:59 y a las 18:01 del hotel (UTC-6) ya es de noche pero sigue siendo el mismo día', async () => {
    const { hotelDate } = await import('@/lib/hotel-date');
    expect(hotelDate(new Date('2026-12-06T23:59:00Z'))).toBe('2026-12-06'); // 17:59 en el hotel
    expect(hotelDate(new Date('2026-12-07T00:01:00Z'))).toBe('2026-12-06'); // 18:01 en el hotel: en UTC ya es "mañana", aquí no
  });

  it('cambia de día a la medianoche del hotel, no a la de UTC', async () => {
    const { hotelDate } = await import('@/lib/hotel-date');
    expect(hotelDate(new Date('2026-12-07T05:59:00Z'))).toBe('2026-12-06');
    expect(hotelDate(new Date('2026-12-07T06:00:00Z'))).toBe('2026-12-07');
  });

  it('hotelToday suma días de calendario, también cruzando mes y año', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-31T20:00:00Z')); // 14:00 del 31 de diciembre en el hotel
    const { hotelToday } = await import('@/lib/hotel-date');
    expect(hotelToday()).toBe('2026-12-31');
    expect(hotelToday(1)).toBe('2027-01-01');
    expect(hotelToday(-31)).toBe('2026-11-30');
  });
});

// ───────── Sesiones del personal ─────────
describe('sesiones del personal', () => {
  const SECRET = 'x'.repeat(40);
  let versions: Array<{ key: string; value: string }>;
  let dbDown: boolean;

  beforeEach(async () => {
    vi.resetModules();
    versions = [];
    dbDown = false;
    vi.stubEnv('SESSION_SECRET', SECRET);
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://supabase.test');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'service-key');
    vi.stubGlobal('fetch', vi.fn(async () => {
      if (dbDown) throw new Error('sin conexión');
      return { ok: true, json: async () => versions } as unknown as Response;
    }));
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.useRealTimers(); });

  it('una sesión recién creada es válida y recuerda su rol', async () => {
    const s = await import('@/lib/session');
    const token = await s.createSessionToken('recepcion');
    expect((await s.verifySessionToken(token))?.role).toBe('recepcion');
  });

  it('un token alterado, truncado o vacío no vale', async () => {
    const s = await import('@/lib/session');
    const token = await s.createSessionToken('recepcion');
    const [h, p, sig] = token.split('.');
    const admin = Buffer.from(JSON.stringify({ role: 'admin', iat: 1, exp: 9999999999 })).toString('base64url');
    expect(await s.verifySessionToken(`${h}.${admin}.${sig}`)).toBeNull(); // cambiar el rol rompe la firma
    // Se cambia el PRIMER carácter de la firma: los últimos bits de un base64 no cuentan y a veces el cambio no alteraba nada (prueba intermitente)
    expect(await s.verifySessionToken(`${h}.${p}.${sig[0] === 'A' ? 'B' : 'A'}${sig.slice(1)}`)).toBeNull();
    expect(await s.verifySessionToken(`${h}.${p}`)).toBeNull();
    expect(await s.verifySessionToken('')).toBeNull();
    expect(await s.verifySessionToken('basura')).toBeNull();
  });

  it('un token firmado con otro secreto no vale', async () => {
    const s = await import('@/lib/session');
    const token = await s.createSessionToken('admin');
    vi.resetModules();
    vi.stubEnv('SESSION_SECRET', 'y'.repeat(40));
    const other = await import('@/lib/session');
    expect(await other.verifySessionToken(token)).toBeNull();
  });

  it('caduca a los 7 días', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-01T12:00:00Z'));
    const s = await import('@/lib/session');
    const token = await s.createSessionToken('recepcion');
    vi.setSystemTime(new Date('2026-12-08T11:59:00Z'));
    expect(await s.verifySessionToken(token)).not.toBeNull();
    vi.setSystemTime(new Date('2026-12-08T12:01:00Z'));
    expect(await s.verifySessionToken(token)).toBeNull();
  });

  it('subir la versión de un rol cierra solo las sesiones de ese rol', async () => {
    const s = await import('@/lib/session');
    const rec = await s.createSessionToken('recepcion');
    const adm = await s.createSessionToken('admin');
    versions = [{ key: 'session_version_recepcion', value: '1000' }];
    s.forgetSessionVersions();
    expect(await s.verifySessionToken(rec)).toBeNull();
    expect(await s.verifySessionToken(adm)).not.toBeNull();
    // quien vuelve a entrar recibe una sesión nueva que sí vale
    expect(await s.verifySessionToken(await s.createSessionToken('recepcion'))).not.toBeNull();
  });

  it('si la base no responde se deja pasar (una caída no debe dejar a todo el hotel fuera)', async () => {
    const s = await import('@/lib/session');
    const token = await s.createSessionToken('recepcion');
    s.forgetSessionVersions();
    dbDown = true;
    expect(await s.verifySessionToken(token)).not.toBeNull();
  });

  it('consulta las versiones una sola vez por ventana de 15 s', async () => {
    const s = await import('@/lib/session');
    const token = await s.createSessionToken('recepcion');
    s.forgetSessionVersions();
    const f = vi.mocked(fetch);
    f.mockClear();
    await s.verifySessionToken(token);
    await s.verifySessionToken(token);
    await s.verifySessionToken(token);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('en producción exige SESSION_SECRET: no cae a la llave de servicio de Supabase', async () => {
    vi.resetModules();
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('SESSION_SECRET', '');
    const s = await import('@/lib/session');
    await expect(s.createSessionToken('admin')).rejects.toThrow(/SESSION_SECRET/);
  });
});

// ───────── Cookie del portal del huésped ─────────
describe('acceso del huésped a su reserva', () => {
  beforeEach(() => { vi.resetModules(); vi.stubEnv('SESSION_SECRET', 'z'.repeat(40)); });
  afterEach(() => { vi.unstubAllEnvs(); });

  it('la cookie vale para su reserva y para ninguna otra', async () => {
    const g = await import('@/lib/guest-auth');
    const t = await g.createGuestToken('12345');
    expect(await g.verifyGuestToken(t, '12345')).toBe(true);
    expect(await g.verifyGuestToken(t, '12346')).toBe(false);
    expect(await g.verifyGuestToken('', '12345')).toBe(false);
    expect(await g.verifyGuestToken(undefined, '12345')).toBe(false);
  });

  it('un token de huésped nunca vale como sesión del personal', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://supabase.test');
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => [] }) as unknown as Response));
    const g = await import('@/lib/guest-auth');
    const s = await import('@/lib/session');
    expect(await s.verifySessionToken(await g.createGuestToken('12345'))).toBeNull();
    vi.unstubAllGlobals();
  });

  it('caduca a los 180 días', async () => {
    const g = await import('@/lib/guest-auth');
    const now = 1_800_000_000;
    const t = await g.createGuestToken('1', now);
    expect(await g.verifyGuestToken(t, '1', now + 179 * 86400)).toBe(true);
    expect(await g.verifyGuestToken(t, '1', now + 181 * 86400)).toBe(false);
  });

  it('el número de reserva se normaliza y se rechaza lo que no es un número', async () => {
    const g = await import('@/lib/guest-auth');
    expect(g.normalizeBookingId('#12345')).toBe('12345');
    expect(g.normalizeBookingId('abc')).toBeNull();
    expect(g.normalizeBookingId('0')).toBeNull();
    expect(g.normalizeBookingId(undefined)).toBeNull();
  });
});

// ───────── Límites de intentos (PIN, portal, rutas públicas, plantillas) ─────────
describe('límite de intentos (respaldo en memoria si la base no responde)', () => {
  // La base "no responde" (simulada arriba): el contador compartido falla y se usa el de memoria de esa instancia.
  // El módulo avisa de ello por consola en cada intento; aquí se silencia. Cada prueba usa claves propias para no mezclarse.
  beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}); });
  afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

  it('100 intentos simultáneos: solo pasan los 5 permitidos', async () => {
    const { throttleHit } = await import('@/lib/guest-throttle');
    const r = await Promise.all(Array.from({ length: 100 }, () => throttleHit('t:rafaga', { max: 5, windowMs: 900_000, lockMs: 900_000 })));
    expect(r.filter(Boolean)).toHaveLength(5);
  });

  it('un acierto limpia el contador; devolver un intento deja uno libre', async () => {
    const { throttleHit, throttleClear, throttleRelease } = await import('@/lib/guest-throttle');
    const o = { max: 2, windowMs: 900_000, lockMs: 900_000 };
    expect(await throttleHit('t:a', o)).toBe(true);
    expect(await throttleHit('t:a', o)).toBe(true);
    expect(await throttleHit('t:a', o)).toBe(false);
    await throttleClear('t:a');
    expect(await throttleHit('t:a', o)).toBe(true);  // 1 de 2
    await throttleRelease('t:a');                      // devuelve ese intento: vuelve a haber 2 libres
    expect(await throttleHit('t:a', o)).toBe(true);
    expect(await throttleHit('t:a', o)).toBe(true);
    expect(await throttleHit('t:a', o)).toBe(false);
  });

  it('pasado el bloqueo se puede volver a intentar', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-06T12:00:00Z'));
    const { throttleHit } = await import('@/lib/guest-throttle');
    const o = { max: 1, windowMs: 60_000, lockMs: 120_000 };
    expect(await throttleHit('t:b', o)).toBe(true);
    expect(await throttleHit('t:b', o)).toBe(false);
    vi.setSystemTime(new Date('2026-12-06T12:01:59Z'));
    expect(await throttleHit('t:b', o)).toBe(false);
    vi.setSystemTime(new Date('2026-12-06T12:02:01Z'));
    expect(await throttleHit('t:b', o)).toBe(true);
  });

  it('los contadores de claves distintas no se mezclan', async () => {
    const { throttleHit } = await import('@/lib/guest-throttle');
    const o = { max: 1, windowMs: 900_000, lockMs: 900_000 };
    expect(await throttleHit('t:x', o)).toBe(true);
    expect(await throttleHit('t:y', o)).toBe(true);
    expect(await throttleHit('t:x', o)).toBe(false);
  });

  it('portal: una misma reserva probada desde 10 IPs distintas solo permite 8 intentos', async () => {
    const { tryVerifyAttempt } = await import('@/lib/guest-throttle');
    const r: boolean[] = [];
    for (let i = 0; i < 10; i++) r.push(await tryVerifyAttempt('555', `10.0.0.${i}`));
    expect(r.filter(Boolean)).toHaveLength(8);
  });

  it('portal: una misma IP probando reservas distintas se frena a los 5 intentos', async () => {
    const { tryVerifyAttempt } = await import('@/lib/guest-throttle');
    const r: boolean[] = [];
    for (let i = 0; i < 8; i++) r.push(await tryVerifyAttempt(`b${i}`, '10.9.9.9'));
    expect(r.filter(Boolean)).toHaveLength(5);
  });

  it('PIN: 5 intentos por IP; un acierto limpia esa IP y devuelve el intento del rol', async () => {
    const { tryPinAttempt, pinAttemptSucceeded } = await import('@/lib/login-throttle');
    const r: boolean[] = [];
    for (let i = 0; i < 7; i++) r.push(await tryPinAttempt('recepcion', '1.1.1.1'));
    expect(r.filter(Boolean)).toHaveLength(5);
    await pinAttemptSucceeded('recepcion', '1.1.1.1');
    expect(await tryPinAttempt('recepcion', '1.1.1.1')).toBe(true);
  });

  it('PIN: quien cambia de IP en cada intento se frena a los 30 al día por rol', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-06T12:00:00Z'));
    const { tryPinAttempt } = await import('@/lib/login-throttle');
    const r: boolean[] = [];
    for (let i = 0; i < 40; i++) r.push(await tryPinAttempt('admin', `2.2.2.${i}`));
    expect(r.filter(Boolean)).toHaveLength(30);
    vi.setSystemTime(new Date('2026-12-07T11:00:00Z'));
    expect(await tryPinAttempt('admin', '2.2.3.1')).toBe(false); // horas después sigue bloqueado
    vi.setSystemTime(new Date('2026-12-07T12:00:01Z'));
    expect(await tryPinAttempt('admin', '2.2.3.2')).toBe(true);
  });

  it('PIN: un ataque desde fuera no bloquea al dispositivo conocido, que tiene su propio tope', async () => {
    const { tryPinAttempt, pinAttemptSucceeded, unlockRole } = await import('@/lib/login-throttle');
    for (let i = 0; i < 40; i++) await tryPinAttempt('admin', `3.3.3.${i}`);
    expect(await tryPinAttempt('admin', '4.4.4.4')).toBe(false);
    expect(await tryPinAttempt('admin', '4.4.4.5', 'movil-1')).toBe(true);
    await pinAttemptSucceeded('admin', '4.4.4.5', 'movil-1');
    const r: boolean[] = [];
    for (let i = 0; i < 25; i++) r.push(await tryPinAttempt('admin', `5.5.5.${i}`, 'movil-1'));
    expect(r.filter(Boolean)).toHaveLength(20);
    await unlockRole('admin'); // PIN nuevo: se levanta el bloqueo compartido
    expect(await tryPinAttempt('admin', '4.4.4.6')).toBe(true);
  });

  it('dispositivo conocido: la cookie firmada vale solo para su rol y mientras no caduque', async () => {
    vi.stubEnv('SESSION_SECRET', 'secreto-de-prueba');
    const { NextResponse } = await import('next/server');
    const { rememberDevice, readKnownDevice, deviceCookieName } = await import('@/lib/known-device');
    const res = NextResponse.json({});
    rememberDevice(res, 'recepcion', null, 1000);
    const value = res.cookies.get(deviceCookieName('recepcion'))!.value;
    const req = (cookie: string) => new Request('https://x.test', { headers: { cookie } });
    expect(readKnownDevice(req(`jd_recepcion=${value}`), 'recepcion', 2000)).toBe(value.split('.')[0]);
    expect(readKnownDevice(req(`jd_admin=${value}`), 'admin', 2000)).toBeNull();
    expect(readKnownDevice(req(`jd_recepcion=${value}x`), 'recepcion', 2000)).toBeNull();
    expect(readKnownDevice(req(`jd_recepcion=${value}`), 'recepcion', 1000 + 181 * 86400)).toBeNull();
    vi.unstubAllEnvs();
  });

  it('plantillas de WhatsApp: una por teléfono y plantilla; si no sale se libera', async () => {
    const { claimTemplateSend, releaseTemplateClaim } = await import('@/lib/send-claim');
    expect(await claimTemplateSend('529511111111', 'wifi_informacion')).toBe(true);
    expect(await claimTemplateSend('529511111111', 'wifi_informacion')).toBe(false); // el reintento de Meta no repite el envío
    expect(await claimTemplateSend('529511111111', 'portal_huesped_link')).toBe(true); // otra plantilla, otro envío
    expect(await claimTemplateSend('529522222222', 'wifi_informacion')).toBe(true); // otro teléfono
    await releaseTemplateClaim('529511111111', 'wifi_informacion');
    expect(await claimTemplateSend('529511111111', 'wifi_informacion')).toBe(true);
  });
});
