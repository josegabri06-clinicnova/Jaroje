/**
 * Límite de peticiones para rutas públicas que envían mensajes o consultan datos (por IP).
 * Cuenta cada petición dentro de una ventana; al pasar el máximo bloquea esa IP unos minutos.
 * El contador vive en la base de datos (vale entre todas las copias del servidor; ver throttleHit en guest-throttle.ts).
 */
import { NextResponse } from 'next/server';
import { throttleHit } from '@/lib/guest-throttle';
import { clientIp } from '@/lib/server-pins';

/** Devuelve una respuesta 429 si esta IP superó el límite de ese grupo; null si puede continuar */
export async function rateLimitResponse(req: Request, group: string, opts: { max: number; windowMs: number; lockMs: number }) {
  if (await throttleHit(`rl:${group}:${clientIp(req)}`, opts)) return null;
  return NextResponse.json(
    { success: false, error: 'Demasiados intentos. Espera unos minutos e inténtalo de nuevo.', code: 'rate_limited' },
    { status: 429, headers: { 'Cache-Control': 'no-store', 'Retry-After': String(Math.ceil(opts.lockMs / 1000)) } }
  );
}
