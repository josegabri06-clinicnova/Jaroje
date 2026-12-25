import { getCapacityRules } from '@/lib/beds24-pure';

/** Tarifa por noche (sin impuestos) de cada categoría si no hay ningún precio cargado. La usan Nueva reserva y Recepción. */
export const FALLBACK_PRICES: Record<string, Record<string, number>> = {
  '679077': { baja: 1345, media: 1597, media_alta: 1681, alta: 1849 },
  '679087': { baja: 2017, media: 2395, media_alta: 2521, alta: 2773 },
  '679091': { baja: 2689, media: 3193, media_alta: 3361, alta: 3697 },
  '679092': { baja: 4034, media: 4790, media_alta: 5042, alta: 5546 },
  '679093': { baja: 5378, media: 6387, media_alta: 6723, alta: 7395 },
  '685542': { baja: 1345, media: 1597, media_alta: 1681, alta: 1849 },
  '685543': { baja: 2689, media: 3193, media_alta: 3361, alta: 3697 },
};

/** Reparte a los huéspedes entre las habitaciones: un adulto en cada una, luego hasta la capacidad base y después hasta la máxima */
export function distributeGuestsInRooms(rooms: any[], numAdults: number, numChildren: number, capacitySettings: Record<string, any> | null) {
  let adultsLeft = Math.max(0, numAdults);
  let childrenLeft = Math.max(0, numChildren);

  const roomsWithCap = rooms.map(rm => {
    const cap = getCapacityRules(rm.roomId || rm.room, capacitySettings || undefined);
    return {
      roomId: rm.roomId || rm.room,
      unitId: rm.unitId || rm.unit_id || '',
      name: rm.name || 'Habitación',
      max: cap.max,
      base: cap.base,
      adults: 0,
      children: 0
    };
  });

  // Paso 1: Cada habitación seleccionada requiere al menos 1 adulto si hay adultos disponibles
  roomsWithCap.forEach(r => {
    if (adultsLeft > 0) {
      r.adults = 1;
      adultsLeft--;
    }
  });

  // Paso 2: Distribuir adultos hasta el límite BASE de cada habitación
  for (const r of roomsWithCap) {
    const currentTotal = r.adults + r.children;
    const spaceToBase = r.base - currentTotal;
    if (spaceToBase > 0 && adultsLeft > 0) {
      const toAdd = Math.min(spaceToBase, adultsLeft);
      r.adults += toAdd;
      adultsLeft -= toAdd;
    }
  }

  // Paso 3: Distribuir niños hasta el límite BASE de cada habitación
  for (const r of roomsWithCap) {
    const currentTotal = r.adults + r.children;
    const spaceToBase = r.base - currentTotal;
    if (spaceToBase > 0 && childrenLeft > 0) {
      const toAdd = Math.min(spaceToBase, childrenLeft);
      r.children += toAdd;
      childrenLeft -= toAdd;
    }
  }

  // Paso 4: Si todavía quedan adultos, distribuirlos hasta el límite MAX de cada habitación
  for (const r of roomsWithCap) {
    const currentTotal = r.adults + r.children;
    const spaceToMax = r.max - currentTotal;
    if (spaceToMax > 0 && adultsLeft > 0) {
      const toAdd = Math.min(spaceToMax, adultsLeft);
      r.adults += toAdd;
      adultsLeft -= toAdd;
    }
  }

  // Paso 5: Si todavía quedan niños, distribuirlos hasta el límite MAX de cada habitación
  for (const r of roomsWithCap) {
    const currentTotal = r.adults + r.children;
    const spaceToMax = r.max - currentTotal;
    if (spaceToMax > 0 && childrenLeft > 0) {
      const toAdd = Math.min(spaceToMax, childrenLeft);
      r.children += toAdd;
      childrenLeft -= toAdd;
    }
  }

  // Paso 6: Si quedan excedentes por sobrecupo, sumarlos a la última habitación
  if (adultsLeft > 0 && roomsWithCap.length > 0) {
    roomsWithCap[roomsWithCap.length - 1].adults += adultsLeft;
  }
  if (childrenLeft > 0 && roomsWithCap.length > 0) {
    roomsWithCap[roomsWithCap.length - 1].children += childrenLeft;
  }

  return roomsWithCap;
}
