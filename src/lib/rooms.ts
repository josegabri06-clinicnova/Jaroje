/**
 * Lista de habitaciones del hotel y cómo se nombran. A qué habitación corresponde una reserva y en qué estado está hoy cada una va
 * aparte, en rooms-today.ts, para que las pantallas que solo necesitan la lista no descarguen esa parte.
 */

/** Categorías con sus habitaciones, en el orden en que se muestran. `isLocal`: no están en Beds24. */
export const ROOM_ROWS: { label: string; rooms: string[]; isLocal?: boolean }[] = [
  { label: 'Apartamentos de 3 dormitorios (101-107)', rooms: ['101', '102', '103', '104', '105', '106', '107'] },
  { label: 'Apartamentos de 2 dormitorios (201-206)', rooms: ['201', '202', '203', '204', '205', '206'] },
  { label: 'Unidades Especiales (401-402)', rooms: ['401', '402'] },
  { label: 'Habitaciones Dobles (301-306)', rooms: ['301', '302', '303', '304', '305', '306'] },
  { label: 'Apartamentos Nuevos (500-507)', rooms: ['500', '501', '502', '503', '504', '505', '506', '507'], isLocal: true },
  { label: 'Condominios 2 Dormitorios (601-607)', rooms: ['601', '602', '603', '604', '605', '606', '607'], isLocal: true },
];

/** Todas las habitaciones, de menor a mayor */
export const ROOMS: string[] = ROOM_ROWS.flatMap(row => row.rooms).sort();

export const PHYSICAL_ROOM_GROUPS = ROOM_ROWS.map(({ label, rooms }) => ({ category: label, rooms }));

/** Lugares que se pueden elegir al reportar una incidencia */
export const MTTO_LOCATIONS = ['General', ...ROOMS, 'Cocina', 'Recepción', 'Alberca'];

export const getRoomCategoryLabel = (roomNum: string) =>
  ROOM_ROWS.find(row => row.rooms.includes(roomNum))?.label || `Habitación ${roomNum}`;

export function isBlockReservation(r: any): boolean {
  if (!r) return false;
  return r.status === 'black'
    || String(r.channel || '').toLowerCase() === 'bloqueo'
    || String(r.guest_name || '').toLowerCase().startsWith('bloqueo');
}

/** Unidad para mostrar: "Habitación Doble (101)" -> "101", "Habitación 504" -> "504"; si no hay número, el texto tal cual */
export function getUnitDisplay(room: string): string {
  if (!room) return '';
  return room.match(/\(([^)]+)\)/)?.[1] ?? room.match(/(\d+)\s*$/)?.[1] ?? room;
}

/** Orden por número de habitación; las reservas sin número van al final */
export function compareByRoom(a: any, b: any): number {
  const num = (r: any) => parseInt(getUnitDisplay(r.room_name || r.room || '').replace(/\D/g, ''), 10) || 9999;
  return num(a) - num(b);
}

/** ¿Las dos habitaciones son de la misma categoría? Admite el nombre completo de la reserva ("Apartamento… (301)") */
export function isSameRoomCategory(room1: string, room2: string): boolean {
  const categoryOf = (name: string) => {
    const number = (name.match(/\b(\d{3})\b/) || name.match(/(\d+)/))?.[1];
    return PHYSICAL_ROOM_GROUPS.find(group => number && group.rooms.includes(number))?.category;
  };
  const category = categoryOf(room1);
  return !!category && category === categoryOf(room2);
}

/** Número (o código) de habitación que aparece en un nombre */
export function extractRoomNumber(roomName: string | null | undefined): string | null {
  if (!roomName) return null;
  const str = String(roomName).trim();

  // 1. Entre paréntesis: "Apartamento de 3 dormitorios (301)" -> "301"
  const parenMatch = str.match(/\(([^)]+)\)/);
  if (parenMatch && parenMatch[1].trim()) {
    return parenMatch[1].trim();
  }

  // 2. Un número de habitación suelto: 101, 202…
  const digitMatch = str.match(/\b([1-5]\d{2}[a-zA-Z]?|\d{3,4})\b/);
  if (digitMatch) {
    return digitMatch[1];
  }

  // 3. Otros códigos: "Hab 101", "PH-1", "A-102"
  const genericMatch = str.match(/(?:hab(?:itación)?|depto|apto|condo|ph|unit|unidad)?\s*[-#]?\s*([a-zA-Z0-9_-]{2,8})/i);
  if (genericMatch && genericMatch[1] && !['de', 'el', 'la', 'los', 'las', 'general', 'sin', 'del'].includes(genericMatch[1].toLowerCase())) {
    return genericMatch[1];
  }

  return null;
}
