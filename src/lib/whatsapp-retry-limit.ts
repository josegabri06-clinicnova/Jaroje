// Límite de reintentos de las plantillas automáticas de WhatsApp (solo servidor), con la regla de send-retry-policy.ts.
// Los envíos manuales del personal no pasan por aquí.
import { supabaseAdmin as supabase } from '@/lib/supabase-admin';
import { MAX_SEND_ATTEMPTS, retryBlockReason } from '@/lib/send-retry-policy';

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

export const hasRetryLimit = (templateName: string) => AUTOMATIC_TEMPLATES.has(baseName(templateName));

/**
 * ¿Se puede intentar ahora este envío automático? Cuenta los intentos fallidos guardados en whatsapp_logs, tanto los que Meta
 * rechaza al momento como los que informa después como no entregados. Devuelve el motivo si no se puede, o null si se puede.
 * Si no se puede consultar el historial tampoco se envía: se evaluará de nuevo en la siguiente ejecución.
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
    return query.order('sent_at', { ascending: false }).limit(MAX_SEND_ATTEMPTS);
  };

  const results = await Promise.all([
    failedToPhone(COUNT_WINDOW_MS, reservationId),
    failedToPhone(PHONE_WINDOW_MS) // otras habitaciones del grupo
  ]);
  if (results.some(r => r.error)) return 'No se pudo consultar el historial de intentos';
  const failed = new Map(results.flatMap(r => r.data || []).map(row => [String(row.id), Date.parse(row.sent_at)]));
  return retryBlockReason([...failed.values()]);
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
