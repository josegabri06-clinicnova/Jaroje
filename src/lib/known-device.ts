/**
 * Dispositivos conocidos para el PIN. Al entrar con el PIN correcto, ese navegador recibe una cookie firmada para ese rol.
 * No da acceso a nada: solo sirve para que su límite de intentos sea propio y no el compartido de los desconocidos, así un
 * ataque desde fuera (que agota el límite compartido) no deja sin entrar a los móviles del hotel.
 */
import crypto from 'crypto';
import type { NextResponse } from 'next/server';

const DEVICE_COOKIE_SECONDS = 180 * 24 * 60 * 60; // 180 días; se renueva en cada entrada

export const deviceCookieName = (role: string) => `jd_${role}`;

function sign(data: string): string | null {
  const secret = process.env.SESSION_SECRET?.trim()
    || (process.env.NODE_ENV !== 'production' ? process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() : undefined);
  return secret ? crypto.createHmac('sha256', secret).update(`device:${data}`).digest('base64url') : null;
}

/** Identificador del dispositivo si trae una cookie válida y vigente para ese rol; si no, null */
export function readKnownDevice(req: Request, role: string, nowSeconds = Math.floor(Date.now() / 1000)): string | null {
  const name = `${deviceCookieName(role)}=`;
  const raw = (req.headers.get('cookie') || '').split(';').map((c) => c.trim()).find((c) => c.startsWith(name));
  if (!raw) return null;
  const [id, exp, signature] = raw.slice(name.length).split('.');
  if (!id || !signature || !(Number(exp) > nowSeconds)) return null;
  const expected = sign(`${role}:${id}:${exp}`);
  if (!expected || expected.length !== signature.length) return null;
  return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(signature)) ? id : null;
}

export function rememberDevice(res: NextResponse, role: string, deviceId: string | null, nowSeconds = Math.floor(Date.now() / 1000)): void {
  const id = deviceId || crypto.randomUUID();
  const exp = nowSeconds + DEVICE_COOKIE_SECONDS;
  const signature = sign(`${role}:${id}:${exp}`);
  if (!signature) return;
  res.cookies.set({
    name: deviceCookieName(role),
    value: `${id}.${exp}.${signature}`,
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: DEVICE_COOKIE_SECONDS,
  });
}
