/**
 * Forma ÚNICA de la fila que se guarda en `beds24_reservations` (la copia de las reservas de Beds24).
 *
 * La escriben tres caminos: el aviso de Beds24 (una reserva), el listado completo y la sincronización por rango de Analytics.
 * Si cada uno la arma a su manera, la misma reserva cambia de precio o de habitación según quién la guardó la última vez.
 */

import { cleanGuestEmail } from '@/lib/guest-email';

/** Ajuste (`settings`) con la hora del último listado completo guardado: dice que la copia está al día aunque nada haya cambiado */
export const MIRROR_SYNC_KEY = 'beds24_mirror_synced_at';

export interface MappedBeds24Booking {
  id: string | number;
  masterId?: string | number | null;
  check_in: string;
  check_out: string;
  guest_name: string;
  guest_phone: string | null;
  guest_email: string | null;
  status: string;
  channel: string;
  room_name: string;
  /** Nombre físico de la habitación ("301"); se guarda también en `unit_id` */
  room: string;
  room_id: string | number | null | undefined;
  /** Precio de Beds24 más el impuesto de hospedaje (ISH) */
  price_estimate: number;
  deposit: number;
  balance: number;
  num_adult: number;
  num_child: number;
  notes: string | null;
  invoiceItems?: any[];
  actualPaid: number;
  commission?: number;
  rate_description?: string;
  comments?: string | null;
  booking_time: string | null;
  cancelled_at?: string | null;
}

export function toReservationRow(mb: MappedBeds24Booking) {
  // La comisión, la descripción de la tarifa y la fecha de cancelación viajan como un elemento aparte dentro de las facturas
  let invoiceItems: any[] = Array.isArray(mb.invoiceItems) ? mb.invoiceItems : [];
  if (Number(mb.commission || 0) > 0 || mb.rate_description || mb.cancelled_at) {
    invoiceItems = [
      ...invoiceItems.filter((it: any) => it.metaType !== 'beds24_commission_info'),
      {
        metaType: 'beds24_commission_info',
        commission: Number(mb.commission || 0),
        rateDescription: mb.rate_description || '',
        comments: mb.comments || '',
        ...(mb.cancelled_at ? { cancelTime: mb.cancelled_at } : {}),
      },
    ];
  }

  // En las canceladas `updated_at` es la fecha de cancelación (la lista de canceladas recientes se filtra por él)
  let updatedAt = new Date().toISOString();
  if (mb.status === 'cancelled') {
    const cancelledAt = Date.parse(String(mb.cancelled_at || ''));
    if (!isNaN(cancelledAt)) updatedAt = new Date(cancelledAt).toISOString();
    else if (mb.check_out && new Date(mb.check_out).getTime() < Date.now()) updatedAt = new Date(mb.check_out).toISOString();
  }

  return {
    id: String(mb.id),
    master_id: mb.masterId || null,
    check_in: mb.check_in,
    check_out: mb.check_out,
    guest_name: mb.guest_name,
    guest_phone: mb.guest_phone || null,
    guest_email: cleanGuestEmail(mb.guest_email),
    status: mb.status,
    channel: mb.channel,
    room_name: mb.room_name,
    room: mb.room,
    room_id: String(mb.room_id || ''),
    unit_id: String(mb.room || ''),
    price: mb.price_estimate,
    deposit: mb.deposit,
    balance: mb.balance,
    num_adult: mb.num_adult,
    num_child: mb.num_child,
    notes: mb.notes,
    invoice_items: invoiceItems,
    actual_paid: mb.actualPaid,
    created_at: mb.booking_time || null,
    updated_at: updatedAt,
  };
}
