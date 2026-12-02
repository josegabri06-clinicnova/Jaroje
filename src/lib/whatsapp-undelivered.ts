// Envíos automáticos de WhatsApp que ya no se van a reintentar y nunca llegaron (solo servidor). Sirve para avisar al personal en
// Reservas y que contacte al huésped por otra vía (chat de la OTA o llamada). No escribe nada: solo lee whatsapp_logs y las reservas.
import { supabaseAdmin as supabase } from '@/lib/supabase-admin';
import { MAX_SEND_ATTEMPTS, RETRY_DEADLINE_MS } from '@/lib/send-retry-policy';
import { hasRetryLimit } from '@/lib/whatsapp-retry-limit';

const LOOKBACK_MS = 14 * 24 * 60 * 60_000;
const MAX_ALERTS = 50;
const CHUNK = 150;

export interface UndeliveredAlert {
  reservationId: string;
  template: string;
  attempts: number;
  lastFailedAt: string;
}

export interface UndeliveredLog {
  reservation_id: string | null;
  template_name: string | null;
  phone: string | null;
  sent_at: string;
  status: string | null;
}

const baseTemplate = (name: string) => name.replace(/_v2$/, '');
const phoneKey = (phone: unknown) => String(phone ?? '').replace(/\D/g, '').slice(-10);

/**
 * Por cada reserva y plantilla automática: avisa si el sistema ya agotó los intentos (3 fallos, o pasó el plazo de reintentos)
 * al teléfono ACTUAL de la reserva y la plantilla nunca se entregó. Los fallos a un teléfono anterior no cuentan (el huésped
 * pudo cambiarlo) y cualquier envío correcto de esa plantilla a la reserva apaga el aviso.
 * `reservations`: solo las reservas vigentes, con su teléfono actual.
 */
export function findUndelivered(
  logs: UndeliveredLog[],
  reservations: { id: string; phone: string | null }[],
  now: number = Date.now()
): UndeliveredAlert[] {
  const currentPhone = new Map(reservations.map(r => [String(r.id), phoneKey(r.phone)]));
  const groups = new Map<string, { reservationId: string; template: string; delivered: boolean; failed: number[] }>();

  for (const log of logs) {
    const reservationId = String(log.reservation_id ?? '');
    const template = baseTemplate(String(log.template_name ?? ''));
    const phone = currentPhone.get(reservationId);
    if (!reservationId || !template || phone === undefined || phone.length < 7 || !hasRetryLimit(template)) continue;

    const key = `${reservationId}|${template}`;
    const group = groups.get(key) ?? { reservationId, template, delivered: false, failed: [] };
    groups.set(key, group);

    if (String(log.status ?? '').toLowerCase() !== 'failed') group.delivered = true;
    else if (phoneKey(log.phone) === phone) {
      const at = Date.parse(log.sent_at);
      if (!Number.isNaN(at)) group.failed.push(at);
    }
  }

  const alerts: UndeliveredAlert[] = [];
  for (const g of groups.values()) {
    if (g.delivered || g.failed.length === 0) continue;
    const exhausted = g.failed.length >= MAX_SEND_ATTEMPTS || now - Math.min(...g.failed) > RETRY_DEADLINE_MS;
    if (!exhausted) continue;
    alerts.push({ reservationId: g.reservationId, template: g.template, attempts: g.failed.length, lastFailedAt: new Date(Math.max(...g.failed)).toISOString() });
  }
  return alerts.sort((a, b) => b.lastFailedAt.localeCompare(a.lastFailedAt)).slice(0, MAX_ALERTS);
}

const chunks = <T,>(items: T[], size: number): T[][] => Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, i * size + size));

/** Lee los datos y devuelve los avisos vigentes. Lanza error si no se puede consultar la base. */
export async function loadUndelivered(now: number = Date.now()): Promise<UndeliveredAlert[]> {
  const failed = await supabase
    .from('whatsapp_logs')
    .select('reservation_id, template_name, phone, sent_at, status')
    .eq('status', 'failed')
    .gte('sent_at', new Date(now - LOOKBACK_MS).toISOString())
    .order('sent_at', { ascending: false })
    .limit(2000);
  if (failed.error) throw new Error(failed.error.message);

  const candidateIds = [...new Set((failed.data || []).map(l => String(l.reservation_id ?? '')).filter(id => /^\d{1,12}$/.test(id)))];
  if (candidateIds.length === 0) return [];

  // Solo reservas vigentes (no canceladas ni bloqueos, con salida hoy o después)
  const today = new Date(now).toISOString().slice(0, 10);
  const reservations: { id: string; phone: string | null }[] = [];
  for (const ids of chunks(candidateIds, CHUNK)) {
    const [b24, local] = await Promise.all([
      supabase.from('beds24_reservations').select('id, guest_phone').in('id', ids).gte('check_out', today).neq('status', 'cancelled').neq('status', 'black'),
      supabase.from('local_reservas').select('id, phone').in('id', ids).gte('check_out', today).neq('status', 'cancelled'),
    ]);
    if (b24.error || local.error) throw new Error((b24.error || local.error)!.message);
    reservations.push(...(b24.data || []).map(r => ({ id: String(r.id), phone: r.guest_phone })));
    reservations.push(...(local.data || []).map(r => ({ id: String(r.id), phone: r.phone })));
  }
  if (reservations.length === 0) return [];

  // Envíos correctos de esas reservas (apagan el aviso de su plantilla)
  const logs: UndeliveredLog[] = (failed.data || []) as UndeliveredLog[];
  for (const ids of chunks(reservations.map(r => r.id), CHUNK)) {
    const ok = await supabase
      .from('whatsapp_logs')
      .select('reservation_id, template_name, phone, sent_at, status')
      .in('reservation_id', ids)
      .or('status.is.null,status.neq.failed');
    if (ok.error) throw new Error(ok.error.message);
    logs.push(...((ok.data || []) as UndeliveredLog[]));
  }
  return findUndelivered(logs, reservations, now);
}
