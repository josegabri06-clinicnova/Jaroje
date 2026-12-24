import { getBeds24RoomIdAndUnit } from '@/lib/beds24-pure';

/**
 * Qué reserva ocupa cada habitación cada noche: de cada habitación, una casilla por día (en el orden de `days`) con su reserva o null.
 * Recorre las reservas una sola vez. Si dos coinciden la misma noche se queda la primera de la lista. Las canceladas no ocupan.
 */
export function getRoomOccupancy(reservas: any[], rooms: string[], days: string[]): Map<string, (any | null)[]> {
  const occupancy = new Map<string, (any | null)[]>();
  const roomByUnit = new Map<string, string>();
  for (const room of rooms) {
    occupancy.set(room, days.map(() => null));
    const unit = getBeds24RoomIdAndUnit(room);
    if (unit) roomByUnit.set(`${unit.roomId}|${unit.unitId}`, room);
  }

  const lastDay = days[days.length - 1];
  for (const r of reservas) {
    if (r.status === 'cancelled' || r.status === 'cancelado' || String(r.status) === '0') continue;
    // Fuera de los días visibles: no hace falta averiguar su habitación
    if (!(r.check_in <= lastDay && r.check_out > days[0])) continue;

    // Por su unidad de Beds24 y por el número de habitación que aparece en su nombre
    const names = `${r.room || ''} | ${r.room_name || ''}`;
    const number = (names.match(/\((\d{3})\)/) || names.match(/(\d{3})$/) || names.match(/\b(\d{3})\b/))?.[1];
    const matches = new Set([
      r.roomId && r.unitId ? roomByUnit.get(`${r.roomId}|${r.unitId}`) : undefined,
      number,
      String(r.room || '').trim(),
      String(r.room_name || '').trim(),
    ]);
    for (const room of matches) {
      const nights = room && occupancy.get(room);
      if (!nights) continue;
      days.forEach((day, i) => {
        if (!nights[i] && r.check_in <= day && r.check_out > day) nights[i] = r;
      });
    }
  }
  return occupancy;
}
