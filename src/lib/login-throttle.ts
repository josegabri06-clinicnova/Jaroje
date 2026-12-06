/**
 * Límite de intentos al introducir un PIN (login y comprobación del PIN de administrador).
 * Cada intento se cuenta ANTES de comprobar el PIN, en una sola operación de la base (ver guest-throttle.ts), así una ráfaga
 * de peticiones simultáneas no se cuela. Dos barreras:
 *  - por IP: 5 intentos en 15 min -> bloqueo de 15 min. Un acierto limpia el contador de esa IP.
 *  - por rol (secreto compartido, aunque el atacante cambie de IP): 20 intentos en 1 h -> bloqueo de 15 min.
 *    Un acierto devuelve su intento, así que solo los fallos gastan este contador.
 */
import { throttleHit, throttleRelease, throttleClear, type HitOptions } from '@/lib/guest-throttle';

const BY_IP: HitOptions = { max: 5, windowMs: 15 * 60_000, lockMs: 15 * 60_000 };
const BY_ROLE: HitOptions = { max: 20, windowMs: 60 * 60_000, lockMs: 15 * 60_000 };

const ipKey = (ip: string) => `pin:ip:${ip}`;
const roleKey = (role: string) => `pin:role:${role}`;

/** Cuenta un intento de PIN. true = puede comprobarlo; false = bloqueado (no comprobar). */
export async function tryPinAttempt(role: string, ip: string): Promise<boolean> {
  if (!(await throttleHit(ipKey(ip), BY_IP))) return false;
  return throttleHit(roleKey(role), BY_ROLE);
}

/** PIN correcto: se limpia el contador de la IP y se devuelve el intento del rol */
export async function pinAttemptSucceeded(role: string, ip: string): Promise<void> {
  await Promise.all([throttleClear(ipKey(ip)), throttleRelease(roleKey(role))]);
}
