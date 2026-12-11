/**
 * Teléfono y correo de las reservas de Airbnb, Booking y Expedia.
 *
 * Los datos de contacto que mandan las OTAs a Beds24 son falsos (números intermediarios, correos de reenvío). Por eso a esas
 * reservas se les pide el teléfono al huésped por el chat de la OTA, y solo valen tres orígenes, que se guardan en la copia de la app:
 *  - el que el huésped escribe en el chat de la OTA,
 *  - el que escribe en el portal del huésped,
 *  - el que pone el personal desde la app.
 * Lo que traiga Beds24 para esas reservas se ignora: no se guarda ni se usa para enviar mensajes.
 *
 * Además, si WhatsApp responde "no entregable" (131026) dos veces a un número, ese número se quita y se le pide el suyo al huésped.
 */
import { supabaseAdmin as supabase } from '@/lib/supabase-admin';
import { isDummyOrInvalidPhone } from '@/lib/beds24-pure';
import { cleanGuestEmail } from '@/lib/guest-email';
import { isPlatformBooking } from '@/lib/reactivation-guard';

export const CAPTURED_PHONE_TYPE = 'ota_guest_reply_captured';
export const UNDELIVERABLE_PHONE_TYPE = 'ota_phone_undeliverable';
/** Error de Meta: "Message Undeliverable" (el número no recibe WhatsApp) */
export const UNDELIVERABLE_CODE = '131026';

const digits = (value: unknown) => String(value ?? '').replace(/\D/g, '');

export type ContactRow = {
  id: string | number;
  channel?: string | null;
  guest_name?: string | null;
  guest_phone?: string | null;
  guest_email?: string | null;
};

/**
 * Teléfono que le corresponde a una reserva de OTA: el guardado en la app; si no hay (o es intermediario), el que dio el huésped
 * en el chat; si tampoco, ninguno. Nunca el que trae Beds24.
 */
export function chooseOtaPhone(args: { stored?: string | null; captured?: string | null }): string | null {
  if (args.stored && !isDummyOrInvalidPhone(args.stored)) return args.stored;
  if (args.captured && !isDummyOrInvalidPhone(args.captured)) return args.captured;
  return null;
}

/** Último teléfono capturado (chat o portal) de cada reserva de `ids`. Una consulta por bloque de 200. */
async function capturedPhones(ids: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (let i = 0; i < ids.length; i += 200) {
    const chunk = ids.slice(i, i + 200);
    const { data, error } = await supabase
      .from('ota_messages_log')
      .select('booking_id, response_payload, created_at')
      .eq('template_type', CAPTURED_PHONE_TYPE)
      .in('booking_id', chunk)
      .order('created_at', { ascending: false });
    if (error) throw error;
    for (const row of data || []) {
      const phone = (row.response_payload as { detectedPhone?: unknown } | null)?.detectedPhone;
      if (!out.has(String(row.booking_id)) && typeof phone === 'string' && digits(phone).length >= 8) out.set(String(row.booking_id), phone);
    }
  }
  return out;
}

/**
 * Antes de guardar lo que trajo Beds24: en las reservas de Airbnb, Booking y Expedia el teléfono y el correo se sustituyen por los
 * de la app (ver arriba). Las demás reservas no se tocan. Si no se puede consultar la app, esas reservas quedan sin contacto
 * (nunca con el de la OTA). Devuelve cuántas reservas cambió.
 */
export async function protectOtaContacts(rows: ContactRow[]): Promise<number> {
  const platform = rows.filter(r => isPlatformBooking(r.channel, r.guest_name));
  if (platform.length === 0) return 0;

  const ids = platform.map(r => String(r.id));
  const stored = new Map<string, { phone: string | null; email: string | null }>();
  let captured = new Map<string, string>();
  try {
    for (let i = 0; i < ids.length; i += 200) {
      const { data, error } = await supabase
        .from('beds24_reservations')
        .select('id, guest_phone, guest_email')
        .in('id', ids.slice(i, i + 200));
      if (error) throw error;
      for (const r of (data || []) as { id: string | number; guest_phone: string | null; guest_email: string | null }[]) {
        stored.set(String(r.id), { phone: r.guest_phone, email: r.guest_email });
      }
    }
    // El capturado solo hace falta si la app se quedó sin el número
    const needCaptured = ids.filter(id => isDummyOrInvalidPhone(stored.get(id)?.phone));
    if (needCaptured.length > 0) captured = await capturedPhones(needCaptured);
  } catch (err) {
    console.error('[Contacto OTA] No se pudo consultar la app; las reservas de OTA se guardan sin contacto de la OTA:', err);
  }

  let changed = 0;
  for (const row of platform) {
    const id = String(row.id);
    const mine = stored.get(id);
    const phone = chooseOtaPhone({ stored: mine?.phone, captured: captured.get(id) });
    const email = cleanGuestEmail(mine?.email);
    if (phone !== (row.guest_phone ?? null) || email !== (row.guest_email ?? null)) changed++;
    row.guest_phone = phone;
    row.guest_email = email;
  }
  return changed;
}

/**
 * Meta avisó que un WhatsApp a `recipient` no se pudo entregar (131026). Si la reserva es de una OTA, el número no es el que dio el
 * huésped y ya fallaron dos envíos, se deja de usar: la reserva queda sin teléfono y se le pide su WhatsApp por el chat de la OTA.
 * Devuelve true si se quitó el número.
 */
export async function dropUndeliverableOtaPhone(reservationId: string, recipient: string): Promise<boolean> {
  try {
    const id = String(reservationId || '').trim();
    const phone = digits(recipient);
    if (!/^\d+$/.test(id) || phone.length < 8) return false;

    const { data: row, error } = await supabase
      .from('beds24_reservations')
      .select('id, channel, guest_name, guest_phone')
      .eq('id', id)
      .maybeSingle();
    if (error || !row || !isPlatformBooking(row.channel, row.guest_name) || digits(row.guest_phone) !== phone) return false;

    // El que dio el huésped no se quita
    const captured = await capturedPhones([id]);
    if (digits(captured.get(id)) === phone) return false;

    const { count } = await supabase
      .from('whatsapp_logs')
      .select('id', { count: 'exact', head: true })
      .eq('reservation_id', id)
      .eq('status', 'failed')
      .ilike('phone', `%${phone.slice(-10)}`);
    if ((count ?? 0) < 2) return false;

    await supabase.from('ota_messages_log').insert([{
      booking_id: id,
      channel: row.channel,
      guest_name: row.guest_name || null,
      message: 'Teléfono que WhatsApp no pudo entregar: se deja de usar y se le pide su WhatsApp al huésped.',
      template_type: UNDELIVERABLE_PHONE_TYPE,
      status: 'sent',
      response_payload: { phone: row.guest_phone },
    }]);
    await supabase
      .from('beds24_reservations')
      .update({ guest_phone: null, updated_at: new Date().toISOString() })
      .eq('id', id)
      .eq('guest_phone', row.guest_phone);
    console.log(`[Teléfono] Reserva ${id}: el número no recibe WhatsApp; se quita para pedirle el suyo al huésped.`);
    return true;
  } catch (err) {
    console.error('[Teléfono] No se pudo revisar el número no entregable:', err);
    return false;
  }
}
