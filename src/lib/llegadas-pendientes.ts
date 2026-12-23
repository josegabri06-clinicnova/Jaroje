/** Reserva que mira el Panel y el Calendario para saber quién falta por llegar (solo los campos que usa) */
export type ArrivalStay = {
  check_in: string;
  check_out: string;
  status?: string | null;
  channel?: string | null;
  guest_name?: string | null;
  checked_in?: boolean;
  checked_out?: boolean;
};

/** Bloqueo de habitación: no es un huésped */
export function isBlockStay(r: ArrivalStay | null | undefined): boolean {
  if (!r) return false;
  return r.status === 'black'
    || String(r.channel || '').toLowerCase() === 'bloqueo'
    || String(r.guest_name || '').toLowerCase().startsWith('bloqueo');
}

/**
 * Llegada pendiente de check-in: la reserva está en vigor hoy (entra hoy o antes y aún no ha salido), no está cancelada ni es un
 * bloqueo, y todavía no hizo el check-in. Es la misma cuenta del "Llegan hoy · N pendientes" del Panel.
 */
export function isPendingArrival(r: ArrivalStay, today: string): boolean {
  return r.check_out >= today && r.check_in <= today && !r.checked_in && !r.checked_out && r.status !== 'cancelled' && !isBlockStay(r);
}

/** "5 pendientes", "1 pendiente" o "Sin pendientes" */
export function pendingArrivalsLabel(count: number): string {
  if (count <= 0) return 'Sin pendientes';
  return `${count} pendiente${count === 1 ? '' : 's'}`;
}
