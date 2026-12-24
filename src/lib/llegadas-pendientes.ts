import { hotelToday } from '@/lib/hotel-date';
import { compareByRoom, isBlockReservation } from '@/lib/rooms';

/** Reserva que miran el Panel, la Recepción y el Calendario para saber quién entra y quién sale (solo los campos que usan) */
export type ArrivalStay = {
  check_in: string;
  check_out: string;
  status?: string | null;
  channel?: string | null;
  guest_name?: string | null;
  checked_in?: boolean;
  checked_out?: boolean;
};

const CANCELLED = ['cancelled', 'cancelado', '0'];
const isGuestStay = (r: ArrivalStay) => !CANCELLED.includes(String(r.status)) && !isBlockReservation(r);

/**
 * Llegada pendiente de check-in: la reserva está en vigor hoy (entra hoy o antes y aún no ha salido), no está cancelada ni es un
 * bloqueo, y todavía no hizo el check-in. Es la misma cuenta del "Llegan hoy · N pendientes" del Panel.
 */
export function isPendingArrival(r: ArrivalStay, today: string): boolean {
  return r.check_out >= today && r.check_in <= today && !r.checked_in && !r.checked_out && isGuestStay(r);
}

/** Movimiento del día, ordenado por habitación. Las salidas pendientes incluyen las olvidadas de los últimos 5 días. */
export function getDayMovements<T extends ArrivalStay>(reservas: T[], today: string) {
  const stays = reservas.filter(isGuestStay).sort(compareByRoom);
  const oldest = hotelToday(-5);
  return {
    arrivals: stays.filter(r => r.check_in === today),
    departures: stays.filter(r => r.check_out === today),
    inHouse: stays.filter(r => r.checked_in && r.check_out > today),
    pendingArrivals: stays.filter(r => isPendingArrival(r, today)),
    pendingDepartures: stays.filter(r => r.checked_in && !r.checked_out && r.check_out <= today && r.check_out >= oldest),
  };
}

/** "5 pendientes", "1 pendiente" o "Sin pendientes" */
export function pendingArrivalsLabel(count: number): string {
  if (count <= 0) return 'Sin pendientes';
  return `${count} pendiente${count === 1 ? '' : 's'}`;
}
