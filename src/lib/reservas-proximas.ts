/** Pestaña "Próximas" de Reservas: las confirmadas que todavía no han llegado, de la entrada más cercana a la más lejana */

type Arrival = {
  status?: string | null;
  check_in?: string | null;
  is_checked_in?: boolean | null;
  checked_in?: boolean | null;
  is_checked_out?: boolean | null;
};

/**
 * Confirmada, con la entrada hoy o después, y sin haber hecho el check-in (ni el check-out) todavía.
 * Quien ya está "En casa", las pendientes, las canceladas y los bloqueos no entran. `today` es el día de hoy del hotel (aaaa-mm-dd).
 */
export const isUpcomingArrival = (r: Arrival, today: string): boolean =>
  r.status === 'confirmed' &&
  !r.is_checked_in && r.checked_in !== true && !r.is_checked_out &&
  !!r.check_in && r.check_in >= today;

/** Días que faltan para la entrada (0 = hoy) */
export const daysUntilArrival = (checkIn: string, today: string): number =>
  Math.round((Date.parse(`${checkIn}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);

export const arrivalLabel = (days: number): string =>
  days <= 0 ? 'Entra hoy' : days === 1 ? 'Entra mañana' : `Entra en ${days} días`;
