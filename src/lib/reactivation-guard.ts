/**
 * Guardas puras de seguridad, validación de IDs, caducidad de Último Aviso tras reactivación
 * y detección de conflictos de habitación (anti-sobreventa) al reactivar reservas canceladas.
 */

import { keepsOtaPrice } from '@/lib/channels';

const SAFE_RESERVATION_ID_RE = /^(?:loc_|walkin_)?[0-9a-zA-Z-]{1,36}$/;
const SAFE_BEDS24_NUMERIC_ID_RE = /^\d{1,15}$/;

export const MAX_REACTIVATE_BATCH = 30;

export const OTA_REACTIVATION_MESSAGE = 'Esta reserva la canceló la plataforma (Airbnb, Booking o Expedia) y no se puede reactivar. Si el huésped va a venir, crea una reserva nueva.';

/**
 * Reserva que pertenece a una plataforma: reactivarla bloquearía la habitación sin que la plataforma la considere viva.
 * Las que el personal escribió a mano con "PAGADO A…/PAGADO B…" en el nombre son reservas propias y sí se reactivan.
 */
export function isPlatformBooking(channel: unknown, guestName?: unknown): boolean {
  const name = String(guestName || '').toUpperCase();
  if (name.includes('PAGADO A') || name.includes('PAGADO B')) return false;
  return keepsOtaPrice(String(channel || ''));
}

/** Valida que un ID de reserva (Beds24 numérico, local o UUID) sea seguro y sin caracteres de inyección PostgREST. */
export function isSafeReservationId(id: unknown): boolean {
  if (typeof id !== 'string' && typeof id !== 'number') return false;
  const s = String(id).trim();
  return SAFE_RESERVATION_ID_RE.test(s);
}

/** Valida que un ID de Beds24 (`id` o `master_id`) sea estrictamente numérico positivo. */
export function isSafeBeds24Id(id: unknown): boolean {
  if (typeof id !== 'string' && typeof id !== 'number') return false;
  const s = String(id).trim();
  return SAFE_BEDS24_NUMERIC_ID_RE.test(s) && Number(s) > 0;
}

/**
 * Determina si un registro de `ultimo_aviso` sigue vigente para la cancelación automática a las 3 horas.
 * - Si `lastNoticeSentFlag` es explícitamente `false` (reseteado al reactivar), NO es válido.
 * - Si existe una reactivación (`reactivatedAt`) posterior o igual a `sentAt`, el aviso pertenece al ciclo anterior y se ignora.
 */
export function isNoticeActiveForAutoCancel(params: {
  sentAt?: string | null;
  reactivatedAt?: string | null;
  lastNoticeSentFlag?: boolean | null;
}): boolean {
  const { sentAt, reactivatedAt, lastNoticeSentFlag } = params;
  if (!sentAt) return false;
  const sentMs = Date.parse(String(sentAt));
  if (!Number.isFinite(sentMs)) return false;

  if (lastNoticeSentFlag === false) return false;

  if (reactivatedAt) {
    const reactMs = Date.parse(String(reactivatedAt));
    if (Number.isFinite(reactMs) && reactMs >= sentMs) {
      return false;
    }
  }

  return true;
}

export interface ReactivationRoomSlot {
  id: string;
  room: string;
  room_name?: string | null;
  check_in: string;
  check_out: string;
  guest_name?: string | null;
  status?: string | null;
}

export interface RoomConflictInfo {
  targetId: string;
  room: string;
  conflictingId: string;
  conflictingGuest: string;
  conflictingCheckIn: string;
  conflictingCheckOut: string;
  conflictingStatus: string;
}

/**
 * Habitación física de una fila de `beds24_reservations`: `room` (p. ej. "305"); si falta, el número entre paréntesis del
 * nombre ("Habitación Doble (305)"); y solo como último recurso `unit_id` si parece un número de habitación. `unit_id` a veces es
 * el índice de la unidad dentro de su tipo ("1"), que se repetiría entre tipos distintos y daría choques falsos.
 */
export function physicalRoomOfRow(row: { room?: string | null; room_name?: string | null; unit_id?: string | number | null }): string {
  const fromRoomOrName = normalizePhysicalRoom(row.room, row.room_name);
  if (fromRoomOrName) return fromRoomOrName;
  const unit = String(row.unit_id ?? '').trim();
  return /^[1-6]\d{2}$/.test(unit) ? unit : '';
}

function normalizePhysicalRoom(room?: string | null, roomName?: string | null): string {
  const direct = String(room || '').trim();
  if (direct) return direct;
  const name = String(roomName || '').trim();
  const match = name.match(/\(([^)]+)\)/) || name.match(/\b([1-6]\d{2})\b/);
  return match ? match[1].trim() : '';
}

/**
 * Detecta si alguna de las habitaciones que se intentan reactivar ya fue ocupada en esas mismas fechas
 * por otra reserva activa (confirmada, pendiente o bloqueo).
 */
export function findReactivationRoomConflicts(
  targets: ReactivationRoomSlot[],
  activeReservations: ReactivationRoomSlot[]
): RoomConflictInfo[] {
  const targetIdSet = new Set(targets.map(t => String(t.id)));
  const conflicts: RoomConflictInfo[] = [];

  for (const target of targets) {
    const targetRoom = normalizePhysicalRoom(target.room, target.room_name);
    if (!targetRoom || !target.check_in || !target.check_out) continue;

    for (const other of activeReservations) {
      const otherId = String(other.id);
      if (targetIdSet.has(otherId)) continue;

      const st = String(other.status || '').toLowerCase();
      if (st === 'cancelled' || st === '0') continue;

      const otherRoom = normalizePhysicalRoom(other.room, other.room_name);
      if (!otherRoom || otherRoom !== targetRoom) continue;
      if (!other.check_in || !other.check_out) continue;

      // Solapamiento estricto de noches: [check_in, check_out)
      if (other.check_in < target.check_out && other.check_out > target.check_in) {
        conflicts.push({
          targetId: String(target.id),
          room: targetRoom,
          conflictingId: otherId,
          conflictingGuest: String(other.guest_name || 'Huésped').trim() || 'Huésped',
          conflictingCheckIn: other.check_in,
          conflictingCheckOut: other.check_out,
          conflictingStatus: other.status || 'active',
        });
      }
    }
  }

  return conflicts;
}
