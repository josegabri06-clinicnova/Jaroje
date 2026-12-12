// Solo servidor: candado anti-sobreventa. Una habitación no puede tener dos reservas activas en las mismas noches.
import 'server-only';
import { supabaseAdmin as supabase } from '@/lib/supabase-admin';
import { physicalRoomName } from '@/lib/room-names';
import { getUnitName } from '@/lib/beds24-pure';
import {
  findReactivationRoomConflicts,
  physicalRoomOfRow,
  type ReactivationRoomSlot,
  type RoomConflictInfo,
} from '@/lib/reactivation-guard';

/** Categorías de habitaciones locales (500-507 y 601-607): su número físico sale de la unidad */
const LOCAL_ROOM_IDS = new Set(['685542', '685543']);
const day = (value: unknown) => String(value ?? '').slice(0, 10);
const roomNumberOf = (text: unknown) => /(\d{3})/.exec(String(text ?? ''))?.[1] ?? '';

type B24Row = { id: string | number; room: string | null; unit_id: string | null; room_name: string | null; check_in: string; check_out: string; guest_name: string | null; status: string | null };
type LocalRow = { id: string | number; room_id: string | null; unit_id: string | null; check_in: string; check_out: string; guest_name: string | null; status: string | null };

/** Reservas no canceladas (incluye pendientes y bloqueos) que tocan el periodo. Lanza error si no se puede consultar. */
async function loadActiveSlots(minIn: string, maxOut: string): Promise<ReactivationRoomSlot[]> {
  const [b24, local] = await Promise.all([
    supabase
      .from('beds24_reservations')
      .select('id, room, unit_id, room_name, check_in, check_out, guest_name, status')
      .neq('status', 'cancelled')
      .lt('check_in', maxOut)
      .gt('check_out', minIn),
    supabase
      .from('local_reservas')
      .select('id, room_id, unit_id, check_in, check_out, guest_name, status')
      .neq('status', 'cancelled')
      .lt('check_in', maxOut)
      .gt('check_out', minIn),
  ]);
  if (b24.error) throw new Error(b24.error.message);
  if (local.error) throw new Error(local.error.message);
  return [
    ...((b24.data || []) as B24Row[]).map(r => ({
      id: String(r.id),
      room: physicalRoomOfRow(r),
      room_name: r.room_name,
      check_in: r.check_in,
      check_out: r.check_out,
      guest_name: r.guest_name,
      status: r.status,
    })),
    ...((local.data || []) as LocalRow[]).map(r => {
      const room = physicalRoomName(r.room_id, r.unit_id);
      return { id: String(r.id), room, room_name: `Habitación ${room}`, check_in: r.check_in, check_out: r.check_out, guest_name: r.guest_name, status: r.status };
    }),
  ];
}

/** Choques de las habitaciones y fechas pedidas con las reservas activas. Lanza error si no se puede consultar. */
export async function roomConflicts(targets: ReactivationRoomSlot[]): Promise<RoomConflictInfo[]> {
  const valid = targets.filter(t => t.room && t.check_in && t.check_out);
  if (valid.length === 0) return [];
  const minIn = valid.map(t => t.check_in).sort()[0];
  const maxOut = valid.map(t => t.check_out).sort().slice(-1)[0];
  return findReactivationRoomConflicts(valid, await loadActiveSlots(minIn, maxOut));
}

/** Habitación física que se va a reservar. '' si no se puede saber (en ese caso no se comprueba). */
export function newReservationRoom(roomId: unknown, unitId: unknown): string {
  return LOCAL_ROOM_IDS.has(String(roomId)) ? physicalRoomName(roomId, unitId) : (getUnitName(String(roomId ?? ''), String(unitId ?? '')) || '');
}

/** ¿La habitación y fechas de una reserva nueva chocan con alguna reserva activa? */
export async function createRoomConflicts(args: { roomId: unknown; unitId: unknown; checkIn: unknown; checkOut: unknown; guestName?: string | null }): Promise<RoomConflictInfo[]> {
  const room = newReservationRoom(args.roomId, args.unitId);
  if (!room) return [];
  return roomConflicts([{ id: 'nueva', room, check_in: day(args.checkIn), check_out: day(args.checkOut), guest_name: args.guestName ?? null }]);
}

const isCancelled = (status: unknown) => ['cancelled', '0'].includes(String(status ?? '').toLowerCase());

/** Estado actual de varias reservas (Beds24 o locales) en solo dos consultas. Las inexistentes o canceladas no aparecen: no ocupan nada. */
async function currentSlots(ids: string[]): Promise<Map<string, ReactivationRoomSlot>> {
  const out = new Map<string, ReactivationRoomSlot>();
  const localIds = ids.filter(id => /^\d{1,6}$/.test(id)).map(Number);
  const [b24, local] = await Promise.all([
    supabase.from('beds24_reservations').select('id, room, unit_id, room_name, check_in, check_out, guest_name, status').in('id', ids),
    localIds.length
      ? supabase.from('local_reservas').select('id, room_id, unit_id, check_in, check_out, guest_name, status').in('id', localIds)
      : Promise.resolve({ data: [] as LocalRow[], error: null }),
  ]);
  if (b24.error) throw new Error(b24.error.message);
  if (local.error) throw new Error(local.error.message);
  for (const r of (local.data || []) as LocalRow[]) {
    if (isCancelled(r.status)) continue;
    const room = physicalRoomName(r.room_id, r.unit_id);
    out.set(String(r.id), { id: String(r.id), room, room_name: `Habitación ${room}`, check_in: day(r.check_in), check_out: day(r.check_out), guest_name: r.guest_name, status: r.status });
  }
  for (const r of (b24.data || []) as B24Row[]) {
    // La copia de Beds24 manda si el mismo número existe en las dos tablas
    out.delete(String(r.id));
    if (isCancelled(r.status)) continue;
    out.set(String(r.id), { id: String(r.id), room: physicalRoomOfRow(r), room_name: r.room_name, check_in: day(r.check_in), check_out: day(r.check_out), guest_name: r.guest_name, status: r.status });
  }
  return out;
}

/** ¿Alguna de estas reservas cambiaría su día de llegada a `checkIn`? Lanza error si no se puede consultar. */
export async function changesCheckIn(ids: string[], checkIn: string): Promise<boolean> {
  const currents = await currentSlots(ids);
  return [...currents.values()].some(current => current.check_in !== day(checkIn));
}

/**
 * Edición de una o varias reservas (reasignar habitación, cambiar o alargar fechas): solo se comprueba lo que CAMBIA, así que
 * editar notas, huéspedes o teléfono nunca se bloquea. `roomName` solo vale para una reserva suelta. Lanza error si no se puede consultar.
 */
export async function editRoomConflicts(args: { ids: string[]; roomName?: string; checkIn?: string; checkOut?: string }): Promise<RoomConflictInfo[]> {
  const targets: ReactivationRoomSlot[] = [];
  const currents = await currentSlots(args.ids);
  for (const id of args.ids) {
    const current = currents.get(id);
    if (!current) continue;
    const room = (args.ids.length === 1 && args.roomName ? roomNumberOf(args.roomName) : '') || current.room;
    const check_in = args.checkIn ? day(args.checkIn) : current.check_in;
    const check_out = args.checkOut ? day(args.checkOut) : current.check_out;
    if (room === current.room && check_in === current.check_in && check_out === current.check_out) continue;
    targets.push({ ...current, room, room_name: room ? `Habitación ${room}` : current.room_name, check_in, check_out });
  }
  return roomConflicts(targets);
}
