/**
 * Reserva de un envío automático de plantilla de WhatsApp: como máximo uno cada 24 h por teléfono y plantilla, aunque Meta
 * reintente el aviso (webhook) y lo atiendan dos copias del servidor a la vez. La comprobación de whatsapp_logs no basta: el
 * registro se escribe después de enviar, y el reintento llega antes. Quien reserva primero envía; el resto no.
 * Si el envío no sale (error, pausa), se libera para que se pueda reintentar.
 */
import { throttleHit, throttleClear } from '@/lib/guest-throttle';

const DAY = 24 * 60 * 60_000;
const key = (phone: string, template: string) => `wa:${template}:${phone}`;

/** true = este proceso puede enviar; false = otro ya lo reservó en las últimas 24 h */
export function claimTemplateSend(phone: string, template: string): Promise<boolean> {
  return throttleHit(key(phone, template), { max: 1, windowMs: DAY, lockMs: DAY });
}

export function releaseTemplateClaim(phone: string, template: string): Promise<void> {
  return throttleClear(key(phone, template));
}
