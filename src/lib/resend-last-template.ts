// Solo servidor: al cambiar el teléfono de una reserva, se le envía al número nuevo la última plantilla que ya le tocaba.
import 'server-only';
import { supabaseAdmin as supabase } from '@/lib/supabase-admin';
import { hotelDate } from '@/lib/hotel-date';
import { maskPhone } from '@/lib/log-mask';
import { isDummyOrInvalidPhone } from '@/lib/beds24-pure';
import { mirrorRowToBooking } from '@/lib/beds24-mirror';
import { lastDueTemplate, type DueTemplate } from '@/lib/last-due-template';
import {
  sendTemplate1_SolicitudRecibida,
  sendTemplate3_ReservacionConfirmada,
  sendTemplate5_PreparacionLlegada,
  sendTemplate6_BienvenidaCheckin,
  sendTemplate_Recordatorio7Dias,
} from '@/lib/whatsapp';

const COLUMNS = 'id, master_id, actual_paid, check_in, check_out, guest_name, guest_phone, guest_email, status, channel, room_name, room, room_id, price, deposit, balance, notes, num_adult, num_child, created_at';
const MAX_IDS = 30;
export const PHONE_CHANGE_ACTION = 'plantilla_reenviada_cambio_telefono';

const digits = (value: unknown) => String(value ?? '').replace(/\D/g, '');

const SENDERS: Record<DueTemplate, (booking: ReturnType<typeof mirrorRowToBooking>) => Promise<{ success: boolean; error?: string; data?: { deduplicated?: boolean } }>> = {
  solicitud_recibida: b => sendTemplate1_SolicitudRecibida(b),
  reservacion_confirmada: b => sendTemplate3_ReservacionConfirmada(b),
  recordatorio_7_dias: b => sendTemplate_Recordatorio7Dias(b),
  preparacion_llegada: b => sendTemplate5_PreparacionLlegada(b),
  bienvenida_checkin: b => sendTemplate6_BienvenidaCheckin(b),
};

/** Hora del hotel (0–23) */
const hotelHour = () => Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Mexico_City', hour: '2-digit', hour12: false }).format(new Date())) % 24;

/** Envía a la reserva la última plantilla que ya le tocaba, al teléfono que tiene guardado ahora. Nunca lanza error. */
export async function resendLastDueTemplate(reservationId: string): Promise<{ sent: DueTemplate | null; reason?: string }> {
  try {
    const { data: row, error } = await supabase.from('beds24_reservations').select(COLUMNS).eq('id', reservationId).maybeSingle();
    if (error || !row) return { sent: null, reason: 'reserva no encontrada' };
    if (isDummyOrInvalidPhone(row.guest_phone)) return { sent: null, reason: 'sin teléfono válido' };

    const { data: checkin } = await supabase.from('checkins').select('status').eq('reservation_id', reservationId.toLowerCase()).maybeSingle();
    const template = lastDueTemplate({
      status: row.status,
      channel: row.channel,
      price: row.price,
      deposit: row.deposit,
      actualPaid: row.actual_paid,
      checkIn: row.check_in,
      checkOut: row.check_out,
      checkedIn: checkin?.status === 'checked_in',
      checkedOut: checkin?.status === 'checked_out',
    }, hotelDate(), hotelHour());
    if (!template) return { sent: null, reason: 'no le toca ninguna plantilla ahora' };

    const result = await SENDERS[template](mirrorRowToBooking(row));
    const alreadySent = Boolean(result.data?.deduplicated);
    await supabase.from('employee_logs').insert([{
      employee_num: 'SIS',
      employee_name: 'Sistema',
      department: 'admin',
      module: 'recepcion',
      action: PHONE_CHANGE_ACTION,
      room: row.room_name || null,
      details: JSON.stringify({
        text: `Cambió el teléfono de ${row.guest_name || 'la reserva'} (ID: ${reservationId}). ` + (result.success
          ? (alreadySent ? `La plantilla ${template} ya se le había enviado: no se repite.` : `Se envió la plantilla ${template} al ${maskPhone(row.guest_phone)}.`)
          : `No se pudo enviar la plantilla ${template}: ${result.error || 'error desconocido'}.`),
        bookingId: reservationId,
        template,
      }),
    }]);
    return { sent: result.success && !alreadySent ? template : null, reason: result.success ? undefined : result.error };
  } catch (err) {
    console.error(`[Cambio de teléfono] No se pudo reenviar la plantilla de la reserva ${reservationId}:`, err);
    return { sent: null, reason: 'error' };
  }
}

async function storedPhones(ids: string[]): Promise<Map<string, string | null>> {
  const { data, error } = await supabase.from('beds24_reservations').select('id, guest_phone').in('id', ids);
  if (error) throw error;
  return new Map((data || []).map((r: { id: string | number; guest_phone: string | null }) => [String(r.id), r.guest_phone]));
}

/**
 * Envuelve la edición de una reserva: si la edición cambia el teléfono de reservas de Beds24, a cada número nuevo (una vez por
 * número, aunque lo compartan las habitaciones de un grupo) se le envía la última plantilla que ya le tocaba.
 * No cambia la respuesta de la edición ni puede hacerla fallar.
 */
export async function withPhoneChangeResend(req: Request, handler: (req: Request) => Promise<Response>): Promise<Response> {
  let before: Map<string, string | null> | null = null;
  let ids: string[] = [];
  try {
    const body = await req.clone().json().catch(() => null);
    if (body && body.phone !== undefined && !body.preview && body.action !== 'reactivate') {
      ids = [...new Set([body.id, ...(Array.isArray(body.groupBookings) ? body.groupBookings.map((m: { id?: unknown }) => m?.id) : [])]
        .map(id => String(id ?? '').trim()).filter(id => /^\d{7,15}$/.test(id)))].slice(0, MAX_IDS);
      if (ids.length) before = await storedPhones(ids);
    }
  } catch (err) {
    console.error('[Cambio de teléfono] No se pudo leer el teléfono anterior:', err);
    before = null;
  }

  const response = await handler(req);
  if (!before || !response.ok) return response;

  try {
    const after = await storedPhones(ids);
    const toSend = new Map<string, string>(); // número nuevo → primera reserva que lo tiene
    for (const id of ids) {
      const phone = after.get(id);
      if (!phone || isDummyOrInvalidPhone(phone) || digits(phone) === digits(before.get(id))) continue;
      if (!toSend.has(digits(phone))) toSend.set(digits(phone), id);
    }
    for (const id of toSend.values()) await resendLastDueTemplate(id);
  } catch (err) {
    console.error('[Cambio de teléfono] No se pudo enviar la plantilla al número nuevo:', err);
  }
  return response;
}
