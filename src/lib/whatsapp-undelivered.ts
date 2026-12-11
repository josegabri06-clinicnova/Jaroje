// Envíos automáticos de WhatsApp que ya no se van a reintentar y nunca llegaron (solo servidor). Sirve para avisar al personal en
// Reservas y que contacte al huésped por otra vía (chat de la OTA o llamada). No escribe nada: solo lee whatsapp_logs y las reservas.
import { supabaseAdmin as supabase } from '@/lib/supabase-admin';
import { MAX_WHATSAPP_ATTEMPTS, RETRY_DEADLINE_MS } from '@/lib/send-retry-policy';
import { hasRetryLimit, isMetaBlocked } from '@/lib/whatsapp-retry-limit';
import { hotelDate } from '@/lib/hotel-date';

const MAX_ALERTS = 50;
const CHUNK = 150;
const PAGE = 1000;
/** Estados con los que consta que el mensaje llegó al teléfono ('sent' solo indica que Meta lo aceptó) */
const REACHED = ['delivered', 'read'];
const LOG_COLUMNS = 'reservation_id, template_name, phone, sent_at, status';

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
 * Por cada reserva y plantilla automática: avisa si el sistema ya no va a reintentar (2 fallos, pasó el plazo de reintentos,
 * o Meta bloqueó el número: reservas en `blocked`)
 * al teléfono ACTUAL de la reserva y la plantilla nunca se entregó. Los fallos a un teléfono anterior no cuentan (el huésped
 * pudo cambiarlo). El aviso se apaga con un envío correcto de esa plantilla a la reserva; con un envío correcto de ESA MISMA
 * plantilla a ese teléfono después del último fallo, aunque se haya registrado en otra reserva (un grupo envía un solo mensaje y lo
 * anota en una habitación); o cuando CUALQUIER plantilla enviada a ese teléfono después del último fallo consta como entregada
 * o leída.
 * No caduca por antigüedad: dura mientras la reserva siga vigente.
 * `reservations`: solo las reservas vigentes, con su teléfono actual.
 */
export function findUndelivered(
  logs: UndeliveredLog[],
  reservations: { id: string; phone: string | null }[],
  now: number = Date.now(),
  max: number = MAX_ALERTS,
  blocked: ReadonlySet<string> = new Set()
): UndeliveredAlert[] {
  const currentPhone = new Map(reservations.map(r => [String(r.id), phoneKey(r.phone)]));
  const groups = new Map<string, { reservationId: string; template: string; delivered: boolean; failed: number[] }>();

  // Momento del último envío correcto (no fallido) de cada plantilla a cada teléfono, en cualquier reserva. 'sending' es un candado
  // de un envío en curso, no un envío correcto.
  const lastSent = new Map<string, number>();
  for (const log of logs) {
    const status = String(log.status ?? '').toLowerCase();
    if (status === 'failed' || status === 'sending') continue;
    const key = `${baseTemplate(String(log.template_name ?? ''))}|${phoneKey(log.phone)}`;
    const at = Date.parse(log.sent_at);
    if (!Number.isNaN(at) && at > (lastSent.get(key) ?? 0)) lastSent.set(key, at);
  }

  // Momento del último mensaje que consta como recibido en cada teléfono
  const lastReached = new Map<string, number>();
  for (const log of logs) {
    if (!REACHED.includes(String(log.status ?? '').toLowerCase())) continue;
    const key = phoneKey(log.phone);
    const at = Date.parse(log.sent_at);
    if (!Number.isNaN(at) && at > (lastReached.get(key) ?? 0)) lastReached.set(key, at);
  }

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
    const exhausted = blocked.has(g.reservationId) || g.failed.length >= MAX_WHATSAPP_ATTEMPTS || now - Math.min(...g.failed) > RETRY_DEADLINE_MS;
    if (!exhausted) continue;
    // Un grupo envía un solo mensaje y lo anota en una habitación: ese envío correcto cuenta para todas las del mismo teléfono
    if ((lastSent.get(`${g.template}|${currentPhone.get(g.reservationId)}`) ?? 0) > Math.max(...g.failed)) continue;
    if ((lastReached.get(currentPhone.get(g.reservationId)!) ?? 0) > Math.max(...g.failed)) continue;
    alerts.push({ reservationId: g.reservationId, template: g.template, attempts: g.failed.length, lastFailedAt: new Date(Math.max(...g.failed)).toISOString() });
  }
  return alerts.sort((a, b) => b.lastFailedAt.localeCompare(a.lastFailedAt)).slice(0, max);
}

const chunks = <T,>(items: T[], size: number): T[][] => Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, i * size + size));

/** Lee todas las páginas de una consulta (la base devuelve como máximo 1000 filas por petición) */
async function readAll<T>(page: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    const batch = (data || []) as T[];
    rows.push(...batch);
    if (batch.length < PAGE) return rows;
  }
}

/** Lee los datos y devuelve los avisos vigentes. Lanza error si no se puede consultar la base. */
export async function loadUndelivered(now: number = Date.now()): Promise<UndeliveredAlert[]> {
  // Solo reservas vigentes (no canceladas ni bloqueos, con salida hoy o después)
  const today = hotelDate(now);
  const [b24, local] = await Promise.all([
    readAll<{ id: string; guest_phone: string | null }>((from, to) => supabase.from('beds24_reservations').select('id, guest_phone')
      .gte('check_out', today).neq('status', 'cancelled').neq('status', 'black').order('id').range(from, to)),
    readAll<{ id: string; phone: string | null }>((from, to) => supabase.from('local_reservas').select('id, phone')
      .gte('check_out', today).neq('status', 'cancelled').order('id').range(from, to)),
  ]);
  const reservations = [
    ...b24.map(r => ({ id: String(r.id), phone: r.guest_phone })),
    ...local.map(r => ({ id: String(r.id), phone: r.phone })),
  ];
  if (reservations.length === 0) return [];

  // Envíos de esas reservas: fallidos y correctos, sin límite de antigüedad
  const logs = (await Promise.all(chunks(reservations.map(r => r.id), CHUNK).map(ids =>
    readAll<UndeliveredLog>((from, to) => supabase.from('whatsapp_logs').select(LOG_COLUMNS)
      .in('reservation_id', ids).order('id').range(from, to))
  ))).flat();

  // Bloqueos de Meta con fallos tan recientes que aún no cuentan como agotados (los anteriores ya avisan por el plazo)
  const recent = new Map(logs
    .filter(l => l.status === 'failed' && l.reservation_id && l.phone && now - Date.parse(l.sent_at) <= RETRY_DEADLINE_MS)
    .map(l => [String(l.reservation_id), String(l.phone)]));
  const blocked = new Set<string>();
  await Promise.all([...recent].map(async ([id, phone]) => {
    if (await isMetaBlocked(phone, [id])) blocked.add(id);
  }));

  // Sin tope todavía: primero se apagan avisos por teléfono y solo al final se recorta a MAX_ALERTS
  const alerts = findUndelivered(logs, reservations, now, Infinity, blocked);
  if (alerts.length === 0) return [];

  // Mensajes recibidos después del primero de esos fallos, de cualquier reserva o sin reserva: pueden apagar avisos por teléfono
  const since = alerts[alerts.length - 1].lastFailedAt;
  const reached = await readAll<UndeliveredLog>((from, to) => supabase.from('whatsapp_logs').select(LOG_COLUMNS)
    .in('status', REACHED).gt('sent_at', since).order('id').range(from, to));
  return findUndelivered([...logs, ...reached], reservations, now, MAX_ALERTS, blocked);
}
