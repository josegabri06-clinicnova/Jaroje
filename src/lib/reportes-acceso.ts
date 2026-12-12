import 'server-only';
import { NextResponse } from 'next/server';
import { claveValida } from '@/lib/reportes-key';
import { throttleHit } from '@/lib/guest-throttle';
import { clientIp } from '@/lib/server-pins';

const MINUTES_15 = 15 * 60_000;
/** Claves equivocadas por conexión. La clave tiene 256 bits (no se puede adivinar): esto solo frena el martilleo */
const FAILS = { max: 10, windowMs: MINUTES_15, lockMs: MINUTES_15 };
/** Consultas buenas por conexión y hora, para que un Excel mal configurado no frene la app */
const USES = { max: 300, windowMs: 60 * 60_000, lockMs: MINUTES_15 };

const reject = (status: number, error: string, extra: Record<string, string> = {}) =>
  NextResponse.json({ success: false, error }, { status, headers: { 'Cache-Control': 'no-store', ...extra } });

const CHALLENGE = { 'WWW-Authenticate': 'Basic realm="Jaroje reportes", charset="UTF-8"' };

/** null = puede leer; si no, la respuesta de rechazo */
export async function rechazo(req: Request): Promise<NextResponse | null> {
  const header = req.headers.get('authorization') || '';
  // Sin credenciales es el primer paso normal de Excel: pide la clave y no cuenta como fallo
  if (!header) return reject(401, 'Se requiere la clave de reportes.', CHALLENGE);

  const ip = clientIp(req);
  if (!(await claveValida(header))) {
    if (!(await throttleHit(`reportes:fallo:${ip}`, FAILS))) return reject(429, 'Demasiados intentos. Espera 15 minutos.', { 'Retry-After': '900' });
    return reject(401, 'Clave incorrecta o revocada.', CHALLENGE);
  }
  if (!(await throttleHit(`reportes:uso:${ip}`, USES))) return reject(429, 'Demasiadas consultas. Espera unos minutos.', { 'Retry-After': '900' });
  return null;
}
