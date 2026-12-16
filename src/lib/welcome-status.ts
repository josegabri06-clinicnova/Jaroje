/**
 * ¿A qué huéspedes ya alojados no les consta que les llegara la bienvenida de check-in por WhatsApp?
 * Es la raya naranja con «!» del calendario.
 */

/** Plantillas de bienvenida: la app registra el nombre interno o el de Meta */
export const WELCOME_TEMPLATES = ['bienvenida_checkin', 'bienvenida_checkin_v2'];

export interface WelcomeLog {
  reservation_id: string | null;
  template_name: string | null;
  phone: string | null;
  sent_at: string | null;
  status: string | null;
}

export interface CheckedInStay {
  reservation_id: string;
  check_in_date: string | null;
}

const key = (id: unknown) => String(id ?? '').trim().toLowerCase();

export const phoneKey = (phone: unknown) => {
  const digits = String(phone ?? '').replace(/\D/g, '');
  return digits.length >= 10 ? digits.slice(-10) : '';
};

/**
 * Bienvenida enviada con el botón «Copiar y Enviar Manual» de la reserva. Sale por el WhatsApp de quien la envía, así que
 * la app no puede saber si llegó: se da por enviada al pulsar el botón. El texto del registro lo escribe
 * reservas/page.tsx: «Copiada para <teléfono> · bienvenida_checkin · <huésped> (ID: <reserva>) [ES]».
 * Sin teléfono («Copiada sin teléfono») no se abre WhatsApp y no cuenta.
 */
export function manualWelcome(entry: { details: string | null; created_at: string | null }): WelcomeLog | null {
  const m = String(entry.details || '').match(/^Copiada para (\d+) · bienvenida_checkin · .*\(ID: ([^)]+)\)/);
  return m
    ? { reservation_id: m[2], template_name: WELCOME_TEMPLATES[0], phone: m[1], sent_at: entry.created_at, status: 'delivered' }
    : null;
}

/** Solo entregada o leída: «enviada» todavía no dice que haya llegado */
const arrived = (log: WelcomeLog) => ['delivered', 'read'].includes(String(log.status || '').toLowerCase());

/**
 * @param stays huéspedes con check-in hecho y sin salida
 * @param logs  envíos de bienvenida (de estas reservas y de otras con el mismo teléfono) y cualquier otro envío de
 *              estas reservas, que solo sirve para saber su teléfono
 */
export function staysWithoutWelcome(stays: CheckedInStay[], logs: WelcomeLog[]): string[] {
  const welcomes = logs.filter(l => WELCOME_TEMPLATES.includes(String(l.template_name || '')));
  const sentAt = (l: WelcomeLog) => Date.parse(l.sent_at || '') || 0;

  return stays.map(s => key(s.reservation_id)).filter((id, i) => {
    if (!id) return false;
    const own = welcomes.filter(l => key(l.reservation_id) === id);
    if (own.some(arrived)) return false;

    // Varias habitaciones del mismo huésped: el mensaje (o el reenvío) puede salir a nombre de otra de ellas. Vale si
    // llegó al mismo teléfono en esta estancia y después del último intento de esta reserva
    const phones = new Set(logs.filter(l => key(l.reservation_id) === id).map(l => phoneKey(l.phone)).filter(Boolean));
    const since = Math.max(
      Date.parse(`${stays[i].check_in_date || ''}T00:00:00Z`) - 24 * 60 * 60 * 1000,
      ...own.map(sentAt),
    );
    return !welcomes.some(l => arrived(l) && phones.has(phoneKey(l.phone)) && sentAt(l) >= since);
  });
}
