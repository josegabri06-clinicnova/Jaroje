import { supabaseAdmin } from '@/lib/supabase-admin';
import { isVirtualPhone } from '@/lib/virtual-phone';

const OTA_CHANNEL = /airbnb|expedia|booking\.com|vrbo|agoda/i;

export interface BookingContact {
  phone: string | null;
  guestName: string | null;
  /** Canal de la reserva de Beds24 (null si no es de Beds24) */
  channel: string | null;
  /** true si alguna consulta falló: no se puede asegurar que la reserva no tenga teléfono */
  failed: boolean;
  /** true si la reserva existe en alguna de las tablas locales */
  found: boolean;
}

/**
 * Teléfono y nombre registrados de una reserva (para verificar al huésped). Solo servidor.
 * Reservas directas: local_reservas. Beds24 y OTA: copia en beds24_reservations.guest_phone, donde se guarda el
 * teléfono que se pide al hacer el check-in.
 */
export async function resolveBookingContact(bookingId: string): Promise<BookingContact> {
  const id = Number(bookingId);
  if (!Number.isSafeInteger(id) || id <= 0) return { phone: null, guestName: null, channel: null, failed: false, found: false };
  let failed = false;
  let found = false;
  let guestName: string | null = null;

  const local = await supabaseAdmin.from('local_reservas').select('phone, guest_name').eq('id', id).maybeSingle();
  if (local.error) failed = true;
  if (local.data) found = true;
  if (local.data?.guest_name) guestName = local.data.guest_name;
  if (local.data?.phone) return { phone: local.data.phone, guestName, channel: null, failed: false, found: true };

  const byNote = await supabaseAdmin.from('local_reservas').select('phone, guest_name').like('notes', `%B24:${id}%`).limit(1);
  if (byNote.error) failed = true;
  if (byNote.data?.[0]) found = true;
  if (!guestName && byNote.data?.[0]?.guest_name) guestName = byNote.data[0].guest_name;
  // Un número intermediario copiado de la OTA no sirve: se decide abajo con la reserva de Beds24 y su canal
  const copied = byNote.data?.[0]?.phone;
  if (copied && !isVirtualPhone(copied)) return { phone: copied, guestName, channel: null, failed: false, found: true };

  const b24 = await supabaseAdmin.from('beds24_reservations').select('guest_phone, guest_name, channel').eq('id', String(id)).maybeSingle();
  if (b24.error) failed = true;
  if (b24.data) found = true;
  if (!guestName && b24.data?.guest_name) guestName = b24.data.guest_name;

  // En una OTA, un número intermediario equivale a no tener teléfono: el huésped no lo conoce y no podría verificarse con él.
  // En venta directa no se aplica: allí el número lo dio el huésped o recepción y se sigue pidiendo.
  const stored = b24.data?.guest_phone || null;
  const virtual = !!stored && OTA_CHANNEL.test(String(b24.data?.channel || '')) && isVirtualPhone(stored);

  return { phone: virtual ? null : stored, guestName, channel: b24.data?.channel ?? null, failed, found };
}

export async function resolveBookingPhone(bookingId: string): Promise<string | null> {
  return (await resolveBookingContact(bookingId)).phone;
}

/**
 * Número de Beds24 de una reserva local (va en sus notas como "B24:<id>"). El portal puede abrirse con cualquiera de los dos
 * números de la misma reserva: la cookie del huésped se emite para el de la dirección, y los comprobantes se guardan con el local.
 */
export async function resolveB24Alias(localId: string): Promise<string | null> {
  const id = Number(localId);
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  const { data } = await supabaseAdmin.from('local_reservas').select('notes').eq('id', id).maybeSingle();
  const m = /B24:(\d{1,15})/.exec(String(data?.notes ?? ''));
  return m ? m[1] : null;
}
