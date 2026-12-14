/**
 * Límite de intentos al introducir un PIN (login y comprobación del PIN de administrador).
 * Cada intento se cuenta ANTES de comprobar el PIN, en una sola operación de la base (ver guest-throttle.ts), así una ráfaga
 * de peticiones simultáneas no se cuela. Siempre hay un tope por IP (5 intentos en 15 min -> bloqueo de 15 min; un acierto lo
 * limpia) y además uno de estos dos:
 *  - quien no es de confianza (cualquiera, aunque cambie de IP): comparte un tope por rol de 30 fallos en 24 h. Con un PIN de
 *    4 cifras, adivinarlo a ese ritmo lleva meses. Un acierto devuelve su intento, así que solo los fallos lo gastan.
 *  - quien es de confianza (dispositivo que ya entró con ese PIN, o sesión del personal ya iniciada): tiene su propio tope de
 *    20 en 24 h, que se limpia al acertar. Así un ataque desde fuera no deja sin entrar al hotel.
 */
import { throttleHit, throttleRelease, throttleClear, type HitOptions } from '@/lib/guest-throttle';

const DAY = 24 * 60 * 60_000;
const BY_IP: HitOptions = { max: 5, windowMs: 15 * 60_000, lockMs: 15 * 60_000 };
const BY_ROLE: HitOptions = { max: 30, windowMs: DAY, lockMs: DAY };
const BY_TRUSTED: HitOptions = { max: 20, windowMs: DAY, lockMs: DAY };

const ipKey = (ip: string) => `pin:ip:${ip}`;
const roleKey = (role: string) => `pin:role:${role}`;
const trustedKey = (role: string, trusted: string) => `pin:trusted:${role}:${trusted}`;

/** Cuenta un intento de PIN. true = puede comprobarlo; false = bloqueado (no comprobar). */
export async function tryPinAttempt(role: string, ip: string, trusted?: string | null): Promise<boolean> {
  if (!(await throttleHit(ipKey(ip), BY_IP))) return false;
  return trusted ? throttleHit(trustedKey(role, trusted), BY_TRUSTED) : throttleHit(roleKey(role), BY_ROLE);
}

/** PIN correcto: se limpia el contador de la IP y el propio; a los desconocidos se les devuelve el intento del rol */
export async function pinAttemptSucceeded(role: string, ip: string, trusted?: string | null): Promise<void> {
  await Promise.all([throttleClear(ipKey(ip)), trusted ? throttleClear(trustedKey(role, trusted)) : throttleRelease(roleKey(role))]);
}

/** El administrador puso un PIN nuevo: se quita el bloqueo compartido de ese rol */
export async function unlockRole(role: string): Promise<void> {
  await throttleClear(roleKey(role));
}
