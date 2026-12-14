// Solo servidor: bajar del precio mínimo con PIN.
import 'server-only';
import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { getSessionFromRequest } from '@/lib/session';
import { tryPinAttempt, pinAttemptSucceeded } from '@/lib/login-throttle';
import { getExpectedPin, safeEqual, clientIp } from '@/lib/server-pins';
import { PRICE_PIN_HEADER, PRICE_OVERRIDE_ACTION } from '@/lib/price-floors';

type Options = {
  /** false en las comprobaciones previas, que no guardan nada */
  log?: boolean;
  /** Campos extra de la respuesta de error que espera quien llama */
  body?: Record<string, unknown>;
};

/**
 * Para una petición que deja un precio por debajo del mínimo (`message` lo describe).
 * Devuelve null si se autoriza (sesión de administrador + PIN de administrador en la cabecera) y lo anota en el Historial;
 * si no, la respuesta de error. `pinRequired` le dice a la pantalla que pida el PIN: solo se manda a un administrador,
 * así que en el resto de sesiones el mínimo sigue bloqueando sin excepción.
 * Mismo límite de intentos que el resto de PIN.
 */
export async function floorOverrideOrReject(req: Request, message: string, options: Options = {}): Promise<NextResponse | null> {
  const reject = (status: number, error: string, extra: Record<string, unknown> = {}) =>
    NextResponse.json({ success: false, error, code: 'PRICE_BELOW_FLOOR', ...options.body, ...extra }, { status });

  const session = await getSessionFromRequest(req);
  if (session?.role !== 'admin') return reject(400, message);

  const pin = req.headers.get(PRICE_PIN_HEADER)?.trim() || '';
  if (!pin) return reject(400, message, { pinRequired: true, floorMessage: message });

  const ip = clientIp(req);
  if (!(await tryPinAttempt('admin', ip, 'sesion-admin'))) {
    // 403 y no 429: un 429 haría saltar en pantalla el aviso de límite de Beds24
    return reject(403, 'Demasiados intentos de PIN fallidos. Inténtalo más tarde.');
  }
  const expected = await getExpectedPin('admin');
  if (!expected || !safeEqual(pin, expected)) {
    return reject(401, 'PIN incorrecto.', { pinRequired: true, pinWrong: true, floorMessage: message });
  }
  await pinAttemptSucceeded('admin', ip, 'sesion-admin');

  if (options.log !== false) await logOverride(message);
  return null;
}

async function logOverride(message: string) {
  try {
    await supabaseAdmin.from('employee_logs').insert([{
      employee_num: '001',
      employee_name: 'Administrador',
      department: 'administracion',
      module: 'recepcion',
      action: PRICE_OVERRIDE_ACTION,
      room: 'Precios',
      details: JSON.stringify({ text: `Precio por debajo del mínimo autorizado con PIN. ${message}` }),
      created_at: new Date().toISOString(),
    }]);
  } catch (e) {
    console.error('[price-pin] No se pudo anotar en el historial:', e);
  }
}
