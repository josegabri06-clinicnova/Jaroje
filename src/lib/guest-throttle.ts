/**
 * Control de intentos (PIN, llave de recuperación, últimos 4 dígitos del teléfono del portal, límites de rutas públicas y
 * reserva de envíos de plantillas). Todo pasa por `throttleHit`: cuenta UN intento en una sola operación de la base de datos
 * (función `throttle_hit`, ver estado-en-memoria.sql), así las peticiones simultáneas se cuentan una a una y el límite vale
 * entre todas las copias del servidor. Las filas viven en `guest_verify_attempts` (sin políticas: solo la clave de servicio).
 */

interface ThrottleEntry { fails: number; windowStart: number; lockedUntil: number }

export interface HitOptions { max: number; windowMs: number; lockMs: number }

// Carga diferida: así este módulo se puede probar sin la conexión a la base de datos
const admin = async () => (await import('@/lib/supabase-admin')).supabaseAdmin;

// Respaldo en memoria si la base no responde (o aún no existe la función): el control sigue, solo dentro de esa instancia
const fallback = new Map<string, ThrottleEntry>();

// Sin ningún "await" entre leer y escribir: dentro de una misma instancia las peticiones simultáneas tampoco se cuelan
function memoryHit(key: string, opts: HitOptions): boolean {
  const now = Date.now();
  let e = fallback.get(key) ?? { fails: 0, windowStart: now, lockedUntil: 0 };
  if (e.lockedUntil > now) return false;
  if (now - e.windowStart >= opts.windowMs || e.lockedUntil > 0) e = { fails: 0, windowStart: now, lockedUntil: 0 };
  e.fails += 1;
  e.lockedUntil = e.fails > opts.max ? now + opts.lockMs : 0;
  fallback.set(key, e);
  if (fallback.size > 5000) fallback.delete(fallback.keys().next().value as string);
  return e.fails <= opts.max;
}

/**
 * Cuenta UN intento y dice si se permite (true) o está bloqueado (false). Se llama ANTES de comprobar la credencial:
 * un intento permitido cuenta hasta que se libere (`throttleRelease`) o se limpie (`throttleClear`).
 */
export async function throttleHit(key: string, opts: HitOptions): Promise<boolean> {
  try {
    const { data, error } = await (await admin()).rpc('throttle_hit', { p_key: key, p_max: opts.max, p_window_ms: opts.windowMs, p_lock_ms: opts.lockMs });
    if (error) throw error;
    return data === true;
  } catch {
    return memoryHit(key, opts);
  }
}

/** Devuelve un intento al contador (acierto del PIN: no debe gastar el límite compartido del rol) */
export async function throttleRelease(key: string): Promise<void> {
  try {
    const { error } = await (await admin()).rpc('throttle_release', { p_key: key });
    if (error) throw error;
  } catch {
    const e = fallback.get(key);
    if (e && e.lockedUntil <= Date.now()) fallback.set(key, { ...e, fails: Math.max(0, e.fails - 1) });
  }
}

/** Borra el contador de esa clave (acierto, o envío que no llegó a salir) */
export async function throttleClear(key: string): Promise<void> {
  try {
    const { error } = await (await admin()).from('guest_verify_attempts').delete().eq('key', key);
    if (error) throw error;
  } catch { /* sin tabla */ }
  fallback.delete(key);
}

// Portal del huésped: por IP (5 intentos / 15 min, bloqueo 15 min) y por reserva (8 / hora, bloqueo 1 hora). Cuenta antes de comprobar.
const VERIFY_BY_IP: HitOptions = { max: 5, windowMs: 15 * 60_000, lockMs: 15 * 60_000 };
const VERIFY_BY_BOOKING: HitOptions = { max: 8, windowMs: 60 * 60_000, lockMs: 60 * 60_000 };

/** true = puede intentar (ya contado); false = bloqueado */
export async function tryVerifyAttempt(bookingId: string, ip: string): Promise<boolean> {
  if (!(await throttleHit(`verify:ip:${ip}`, VERIFY_BY_IP))) return false;
  return throttleHit(`verify:booking:${bookingId}`, VERIFY_BY_BOOKING);
}

/** Devuelve el intento contado cuando no fue un fallo del huésped (no se pudo verificar, reserva sin teléfono) */
export async function refundVerifyAttempt(bookingId: string, ip: string): Promise<void> {
  await Promise.all([throttleRelease(`verify:ip:${ip}`), throttleRelease(`verify:booking:${bookingId}`)]);
}

/** Acierto: se limpian los contadores de esa reserva y de esa IP */
export async function clearVerifyFailures(bookingId: string, ip: string): Promise<void> {
  await Promise.all([throttleClear(`verify:ip:${ip}`), throttleClear(`verify:booking:${bookingId}`)]);
}
