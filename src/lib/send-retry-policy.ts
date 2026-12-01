// Regla única de reintentos para los mensajes automáticos (plantillas de WhatsApp y bandeja de las OTA):
// 3 envíos como máximo en unos 30 minutos (el primero y 2 reintentos) y después nunca más.

export const MAX_SEND_ATTEMPTS = 3;
/** Espera entre intentos. Algo menos de 15 min para que el cron (cada 5) reintente a los 15 y 30 y no a los 20 y 40 */
export const RETRY_WAIT_MS = 14 * 60_000;
/** Pasado este plazo desde el primer fallo ya no se reintenta (30 min más el margen del cron) */
export const RETRY_DEADLINE_MS = 45 * 60_000;

/** Motivo por el que no se puede volver a intentar ahora, o null si se puede. `failedAt`: momentos (ms) de los intentos fallidos */
export function retryBlockReason(failedAt: number[], now: number = Date.now()): string | null {
  if (failedAt.length === 0) return null;
  if (failedAt.length >= MAX_SEND_ATTEMPTS) return `Límite alcanzado: ${MAX_SEND_ATTEMPTS} intentos fallidos, no se reintenta más`;
  if (now - Math.min(...failedAt) > RETRY_DEADLINE_MS) return 'Pasó el plazo de reintentos, no se reintenta más';
  if (now - Math.max(...failedAt) < RETRY_WAIT_MS) return 'Falló hace poco: se espera antes de reintentar';
  return null;
}
