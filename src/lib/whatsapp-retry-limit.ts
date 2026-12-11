// Límite de reintentos de las plantillas automáticas de WhatsApp (solo servidor), con la regla de send-retry-policy.ts.
// Los envíos manuales del personal no pasan por aquí.
import { supabaseAdmin as supabase } from '@/lib/supabase-admin';
import { MAX_WHATSAPP_ATTEMPTS, retryBlockReason } from '@/lib/send-retry-policy';

const COUNT_WINDOW_MS = 60 * 24 * 60 * 60_000; // misma ventana que usa el cron para no repetir mensajes
// Las habitaciones de un grupo comparten teléfono: sus fallos recientes cuentan juntos, para no insistir 3 veces por habitación
const PHONE_WINDOW_MS = 24 * 60 * 60_000;

/** Plantillas que el sistema envía solo y volvería a intentar (cron y webhook). El resto se comporta como siempre. */
const AUTOMATIC_TEMPLATES = new Set([
  'solicitud_recibida',
  'reservacion_confirmada',
  'recordatorio_7_dias',
  'preparacion_llegada',
  'alojamiento_listo',
  'bienvenida_checkin',
  'seguimiento_satisfaccion',
  'salida_checkout',
  'comparte_experiencia',
  'recibimiento_nuevamente',
  'disponibilidad_liberada'
]);

const baseName = (templateName: string) => templateName.replace(/_v2$/, '');

/** "This message was not delivered to maintain healthy ecosystem engagement": Meta no entrega a ese número; insistir no sirve */
const META_ECOSYSTEM_ERROR = 131049;

/**
 * ¿Meta ya rechazó con ese error un envío a este teléfono en alguna de estas reservas? El código del error solo queda en
 * los mensajes de la conversación (lo guarda el webhook de estados). Lanza error si no se puede consultar.
 *
 * El bloqueo cae si DESPUÉS del último rechazo a ese número le llegó algún mensaje (entregado o leído): Meta limita mensajes
 * sueltos, no el número, y el huésped sí está recibiendo.
 */
export async function isMetaBlocked(phone: string, reservationIds: string[]): Promise<boolean> {
  const last10 = phone.replace(/\D/g, '').slice(-10);
  if (last10.length < 7 || reservationIds.length === 0) return false;
  const results = await Promise.all(reservationIds.map(reservationId => supabase
    .from('conversations')
    .select('id')
    .ilike('guest_phone', `%${last10}`)
    .contains('messages', JSON.stringify([{ reservation_id: reservationId, error_code: META_ECOSYSTEM_ERROR }]))
    .limit(1)));
  const failed = results.find(r => r.error);
  if (failed?.error) throw new Error(failed.error.message);
  const blockedIds = reservationIds.filter((_, i) => (results[i].data || []).length > 0);
  if (blockedIds.length === 0) return false;

  // Momento del último rechazo de Meta a este número en esas reservas
  const { data: conversations, error } = await supabase
    .from('conversations')
    .select('messages')
    .ilike('guest_phone', `%${last10}`)
    .limit(5);
  if (error) throw new Error(error.message);
  let lastRejected = 0;
  for (const conversation of conversations || []) {
    for (const m of (Array.isArray(conversation.messages) ? conversation.messages : []) as Record<string, unknown>[]) {
      if (Number(m?.error_code) !== META_ECOSYSTEM_ERROR || !blockedIds.includes(String(m?.reservation_id))) continue;
      const at = Date.parse(String(m.failed_at ?? m.sent_at ?? ''));
      // Sin fecha no se sabe si fue antes o después: se mantiene el bloqueo
      if (Number.isNaN(at)) return true;
      lastRejected = Math.max(lastRejected, at);
    }
  }
  if (lastRejected === 0) return true;

  const { data: reached, error: reachedError } = await supabase
    .from('whatsapp_logs')
    .select('id')
    .ilike('phone', `%${last10}`)
    .in('status', ['delivered', 'read'])
    .gt('sent_at', new Date(lastRejected).toISOString())
    .limit(1);
  if (reachedError) throw new Error(reachedError.message);
  return (reached || []).length === 0;
}

export const hasRetryLimit = (templateName: string) => AUTOMATIC_TEMPLATES.has(baseName(templateName));

/**
 * ¿Se puede intentar ahora este envío automático? Devuelve el motivo si no se puede, o null si se puede.
 * 1. Cualquier plantilla: si Meta ya bloqueó un envío a ese número en esta reserva (error 131049), no se envía más.
 * 2. Plantillas con límite: cuenta los intentos fallidos guardados en whatsapp_logs, tanto los que Meta rechaza al momento
 *    como los que informa después como no entregados. Si no se puede consultar el historial tampoco se envían.
 */
export async function automaticRetryBlock(reservationId: string, phone: string, templateName: string): Promise<string | null> {
  const base = baseName(templateName);
  // Siempre del mismo número: los fallos a un número equivocado (p. ej. virtual) no impiden enviar al correcto cuando llegue
  const failedToPhone = (windowMs: number, onlyReservation?: string) => {
    let query = supabase
      .from('whatsapp_logs')
      .select('id, sent_at')
      .eq('phone', phone)
      .in('template_name', [base, `${base}_v2`])
      .eq('status', 'failed')
      .gte('sent_at', new Date(Date.now() - windowMs).toISOString());
    if (onlyReservation) query = query.eq('reservation_id', onlyReservation);
    return query.order('sent_at', { ascending: false }).limit(MAX_WHATSAPP_ATTEMPTS);
  };

  const limited = hasRetryLimit(templateName);
  const unknown = 'No se pudo consultar el historial de intentos';
  try {
    // Las habitaciones de un grupo comparten teléfono: también cuenta el bloqueo visto en otra reserva en las últimas 24 h
    const { data: group, error } = await supabase
      .from('whatsapp_logs')
      .select('reservation_id')
      .eq('phone', phone)
      .eq('status', 'failed')
      .gte('sent_at', new Date(Date.now() - PHONE_WINDOW_MS).toISOString())
      .limit(50);
    if (error) throw new Error(error.message);
    const ids = new Set([reservationId, ...(group || []).map(row => String(row.reservation_id))]);
    if (await isMetaBlocked(phone, [...ids])) return 'Meta bloqueó el envío a este número (error 131049), no se reintenta';
  } catch {
    // Las plantillas sin límite (pagos, enlaces…) no se vuelven a evaluar solas: ante un fallo de consulta se envían
    return limited ? unknown : null;
  }
  if (!limited) return null;

  const results = await Promise.all([
    failedToPhone(COUNT_WINDOW_MS, reservationId),
    failedToPhone(PHONE_WINDOW_MS) // otras habitaciones del grupo
  ]);
  if (results.some(r => r.error)) return unknown;
  const failed = new Map(results.flatMap(r => r.data || []).map(row => [String(row.id), Date.parse(row.sent_at)]));
  return retryBlockReason([...failed.values()], Date.now(), MAX_WHATSAPP_ATTEMPTS);
}

/**
 * Cierra el candado de un envío que no salió. En las plantillas automáticas se queda como 'failed' para contarlo
 * (antes se borraba y el cron lo repetía sin fin); en el resto se borra, como siempre.
 */
export async function closeFailedSend(logId: string | null, keepAsFailed: boolean): Promise<void> {
  if (!logId) return;
  try {
    const table = supabase.from('whatsapp_logs');
    await (keepAsFailed ? table.update({ status: 'failed' }) : table.delete()).eq('id', logId);
  } catch (_) {}
}
