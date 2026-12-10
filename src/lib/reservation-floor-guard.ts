// Solo servidor: barrera de precio mínimo para las reservas que crea o modifica el personal (opción "bloqueo total").
import 'server-only';
import { supabaseAdmin as supabase } from '@/lib/supabase-admin';
import { loadPriceFloorContext } from '@/lib/price-floors-server';
import { editedStayPriceError, stayPriceError } from '@/lib/price-floors';
import { getBeds24RoomIdAndUnit } from '@/lib/beds24-pure';
import { keepsOtaPrice } from '@/lib/channels';

const hasPrice = (p: unknown) => p !== undefined && p !== null && p !== '';
const isDate = (d: unknown): d is string => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d);
const MAX_ROOMS = 30;

export type StayPriceCheck = { roomId: string | number; price: unknown };

/**
 * Reservas nuevas (una habitación o un grupo con las mismas fechas): errores de las que quedan por debajo del mínimo.
 * Una habitación sin precio no se revisa: Beds24 le pone su tarifa, que ya respeta el mínimo.
 * Si no se pueden leer los mínimos se lanza el error: no se crea una reserva sin poder comprobarla.
 */
export async function newReservationsFloorErrors(checkIn: unknown, checkOut: unknown, rooms: StayPriceCheck[]): Promise<string[]> {
  const priced = rooms.filter(r => hasPrice(r.price));
  if (priced.length === 0) return [];
  if (!isDate(checkIn) || !isDate(checkOut) || checkIn >= checkOut) return ['Fechas no válidas.'];
  if (priced.length > MAX_ROOMS) return ['Demasiadas habitaciones.'];
  const { floors, ranges } = await loadPriceFloorContext();
  const errors: string[] = [];
  for (const r of priced) {
    const price = Number(r.price);
    const error = Number.isFinite(price) && price >= 0 ? stayPriceError(floors, r.roomId, checkIn, checkOut, ranges, price) : 'Precio no válido.';
    if (error) errors.push(error);
  }
  return errors;
}

type Edit = { id: unknown; price: unknown; checkIn?: string; checkOut?: string; roomName?: string };
type Current = { id: string | number; room_id: string | null; check_in: string; check_out: string; price: number | string | null; channel: string | null };

/** Datos actuales de las reservas (copia de Beds24 y reservas locales) en dos consultas */
async function findCurrent(ids: string[]): Promise<Map<string, Current>> {
  const out = new Map<string, Current>();
  const cols = 'id, room_id, check_in, check_out, price, channel';
  const numeric = ids.filter(id => /^\d+$/.test(id)).map(Number);
  const [b24, local] = await Promise.all([
    supabase.from('beds24_reservations').select(cols).in('id', ids),
    numeric.length ? supabase.from('local_reservas').select(cols).in('id', numeric) : Promise.resolve({ data: [], error: null }),
  ]);
  if (b24.error) throw b24.error;
  if (local.error) throw local.error;
  for (const row of (local.data || []) as Current[]) out.set(String(row.id), row);
  for (const row of (b24.data || []) as Current[]) out.set(String(row.id), row); // la copia de Beds24 manda si el id coincide
  return out;
}

/**
 * Cambios de precio en reservas EXISTENTES (una reserva o las habitaciones de un grupo).
 *
 * Muchas reservas se hicieron antes de existir los mínimos (estancias largas, residentes, acuerdos especiales) y no se deben
 * romper: un cambio se permite si el precio nuevo cumple el mínimo de la estancia, o si NO EMPEORA la reserva respecto al
 * mínimo (lo que sube el precio cubre lo que sube el mínimo). Así, en una reserva antigua barata:
 *  - editar nombre, huéspedes, notas, anticipo o cambiarla a otra habitación del mismo tipo con el mismo precio: siempre se puede;
 *  - extenderla: las noches añadidas tienen que pagar al menos su mínimo;
 *  - bajarle el precio: no.
 * Las reservas de Airbnb, Booking y Expedia no se revisan (su precio lo fija la plataforma).
 * Si la base no responde no se frena nada: los cambios del día a día (check-in, notas) no pueden quedar bloqueados por esto.
 */
export async function editedReservationsFloorError(edits: Edit[]): Promise<string | null> {
  const candidates = edits.filter(e => hasPrice(e.price) && e.id !== undefined && e.id !== null);
  if (candidates.length === 0) return null;
  if (candidates.length > MAX_ROOMS) return 'Demasiadas habitaciones.';
  let ctx: Awaited<ReturnType<typeof loadPriceFloorContext>>;
  let current: Map<string, Current>;
  try {
    ctx = await loadPriceFloorContext();
    if (Object.keys(ctx.floors).length === 0) return null;
    current = await findCurrent(candidates.map(e => String(e.id)));
  } catch (e) {
    console.error('[Precio mínimo] No se pudo comprobar el cambio de precio; se deja pasar:', e);
    return null;
  }

  for (const e of candidates) {
    const price = Number(e.price);
    if (!Number.isFinite(price) || price < 0) return 'Precio no válido.';
    const cur = current.get(String(e.id));
    if (!cur || keepsOtaPrice(cur.channel)) continue;
    const checkIn = isDate(e.checkIn) ? e.checkIn : cur.check_in;
    const checkOut = isDate(e.checkOut) ? e.checkOut : cur.check_out;
    const roomId = (e.roomName ? getBeds24RoomIdAndUnit(e.roomName)?.roomId : null) || cur.room_id;
    if (!roomId) continue;

    const error = editedStayPriceError(ctx.floors, ctx.ranges,
      { roomId: cur.room_id, checkIn: cur.check_in, checkOut: cur.check_out, price: Number(cur.price || 0) },
      { roomId, checkIn, checkOut, price });
    if (error) return error;
  }
  return null;
}

