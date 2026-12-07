// Aviso (no bloqueo) de reservas de Airbnb, Booking y Expedia que entran por debajo del precio mínimo. El precio lo fija la
// plataforma, así que no se puede rechazar: solo se avisa en Reservas para que el gerente revise la tarifa de esa OTA.
import { keepsOtaPrice } from '@/lib/channels';
import { stayFloor, type PriceFloors, type SeasonRange } from '@/lib/price-floors';

/** Desde cuándo hay mínimos (hora del hotel): las reservas anteriores se cerraron con otros precios y no se avisan. */
export const OTA_FLOOR_ALERTS_SINCE = '2026-12-06T00:00:00-06:00';

export type OtaStayRow = {
  id: string | number;
  channel: string | null;
  room_id: string | null;
  check_in: string;
  check_out: string;
  price: number | string | null;
  status?: string | null;
  created_at?: string | null;
};

export type OtaFloorAlert = { reservationId: string; channel: string; price: number; floor: number; nights: number };

/**
 * Reservas de OTA vigentes por debajo del mínimo de su estancia (misma regla que las directas: suma de mínimos por noche con el
 * descuento por estancia larga y 1 peso de margen por noche). No avisa de:
 *  - reservas canceladas, ya terminadas o creadas antes de existir los mínimos;
 *  - reservas sin precio todavía (Beds24 aún no lo recibió: sería una falsa alarma);
 *  - tipos de habitación sin mínimo;
 *  - las que el gerente ya marcó como revisadas.
 */
export function findOtaFloorAlerts(
  rows: OtaStayRow[], floors: PriceFloors, ranges: SeasonRange[],
  opts: { today: string; reviewed?: ReadonlySet<string>; since?: string }
): OtaFloorAlert[] {
  const since = Date.parse(opts.since ?? OTA_FLOOR_ALERTS_SINCE);
  const alerts: OtaFloorAlert[] = [];
  for (const r of rows) {
    const id = String(r.id);
    const price = Number(r.price);
    const status = String(r.status ?? '').toLowerCase();
    if (!keepsOtaPrice(r.channel) || !r.room_id || !(price > 0)) continue;
    if (status === 'cancelled' || status === 'black' || !(r.check_out >= opts.today)) continue;
    const created = Date.parse(String(r.created_at ?? ''));
    if (Number.isNaN(created) || created < since || opts.reviewed?.has(id)) continue;
    const sf = stayFloor(floors, r.room_id, r.check_in, r.check_out, ranges);
    if (!sf || price >= sf.total - sf.nights) continue;
    alerts.push({ reservationId: id, channel: String(r.channel), price: Math.round(price), floor: sf.total, nights: sf.nights });
  }
  return alerts;
}
