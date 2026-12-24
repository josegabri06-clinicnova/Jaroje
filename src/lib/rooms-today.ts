import { getLocalDateStr } from '@/lib/hotel-date';
import { UNIT_TO_ROOM, UNIT_TO_ROOM_600 } from '@/lib/room-names';
import { ROOM_ROWS, ROOMS } from '@/lib/rooms';

/** A qué habitación corresponde una reserva y en qué estado operativo está cada una hoy (Panel, Recepción y Limpieza) */

const BEDS24_ROOM_MAP: Record<string, string> = {
  '685321': '101', '685322': '102', '685323': '103', '685324': '104', '685325': '105', '685326': '106', '685327': '107',
  '685312': '201', '685318': '202', '685314': '203', '685315': '204', '685316': '205', '685317': '206',
  '685531': '301', '685532': '302', '685533': '303', '685534': '304', '685535': '305', '685536': '306',
  '679093': '401', '679008': '401', '679087': '402',
};

const BEDS24_UNIT_MAP: Record<string, Record<string, string>> = {
  '679077': { '1': '301', '2': '302', '3': '303', '4': '304', '5': '305', '6': '306' },
  '679087': { '1': '402' },
  '679091': { '1': '201', '2': '202', '3': '203', '4': '204', '5': '205', '6': '206' },
  '679092': { '1': '101', '2': '102', '3': '103', '4': '104', '5': '105', '6': '106', '7': '107' },
  '679093': { '1': '401' },
  '679008': { '1': '401' },
};

// Quita los rangos de categoría ("(101-107)") para no confundir el nombre de la categoría con una habitación
const withoutRanges = (text: string) => text.replace(/\(?\d{3}\s*-\s*\d{3}\)?/g, '');

/**
 * ¿El texto nombra esa habitación? Se llama miles de veces por pantalla (cada reserva con cada habitación): la expresión regular solo
 * se construye si el número aparece en el texto, que es lo que casi nunca pasa.
 */
const mentionsRoom = (text: string, roomNum: string) =>
  text.includes(roomNum) && new RegExp(`\\b${roomNum}\\b`).test(withoutRanges(text));

export function matchesRoomNumber(r: any, roomNum: string): boolean {
  if (!r || !roomNum) return false;

  const roomId = String(r.roomId || r.room_id || '');
  const unitId = String(r.unitId || r.unit_id || '');

  // 1. Id individual de Beds24 (685321 -> 101, 679093 -> 401…) o categoría + unidad
  if (roomId && BEDS24_ROOM_MAP[roomId] === roomNum) return true;
  if (roomId && unitId && BEDS24_UNIT_MAP[roomId]?.[unitId] === roomNum) return true;

  // 2. Habitaciones locales 500-507 y 601-607 (por unidad)
  const isLocal600 = roomId === '685543';
  const isLocal500 = (r.isLocal && !isLocal600) || roomId === '685542';
  if (unitId) {
    if (isLocal600 && UNIT_TO_ROOM_600[unitId] === roomNum) return true;
    if (isLocal500 && UNIT_TO_ROOM[unitId] === roomNum) return true;
    if ((isLocal500 || isLocal600) && unitId === roomNum) return true;
  }

  // 3. Número escrito en el nombre de la habitación
  const room = String(r.room || '');
  const roomName = String(r.room_name || '');
  if (mentionsRoom(room, roomNum) || mentionsRoom(roomName, roomNum)) return true;

  // 4. Caso especial: Casa Vacacional (401)
  if (roomNum === '401') {
    const text = `${room} ${roomName}`.toLowerCase();
    if (text.includes('casa') || text.includes('vacacional')) return true;
  }

  // 5. Habitaciones de un grupo
  return Array.isArray(r.groupRooms) && r.groupRooms.some((gr: any) => {
    const gRoomId = String(gr.roomId || gr.room_id || '');
    const gUnitId = String(gr.unitId || gr.unit_id || '');
    if (gRoomId && BEDS24_ROOM_MAP[gRoomId] === roomNum) return true;
    if (gRoomId && gUnitId && BEDS24_UNIT_MAP[gRoomId]?.[gUnitId] === roomNum) return true;
    const name = String(gr.name || gr.roomId || gr.unitId || '');
    return mentionsRoom(name, roomNum) || (roomNum === '401' && name.toLowerCase().includes('casa'));
  });
}

const isCancelled = (r: any) => r.status === 'cancelled' || r.status === 'cancelado';
const dayOf = (value: unknown) => String(value || '').split('T')[0].split(' ')[0];
const checkInDay = (r: any) => dayOf(r.check_in || r.arrival);
const checkOutDay = (r: any) => dayOf(r.check_out || r.departure);

export type RoomOperationalStatus =
  | 'disponible' | 'en_limpieza' | 'limpia' | 'sucio_checkout' | 'limpieza_programada' | 'ocupada' | 'salida_hoy' | 'limpieza_profunda';

/** Estado de la habitación hoy, a partir de lo guardado en la base (`dbStatus`) y de las reservas */
export function getRoomOperationalStatus(
  roomNum: string,
  dbStatus: string, // 'disponible' | 'en_limpieza' | 'limpia' | 'sucio_checkout'
  activeReservations: any[],
  todayStr: string,
  lastUpdatedAt?: string
): RoomOperationalStatus {
  if (dbStatus === 'limpieza_profunda') return 'limpieza_profunda';

  // Solo las reservas de esta habitación: así cada regla de abajo no vuelve a recorrer todas
  const stays = activeReservations.filter(r => !isCancelled(r) && matchesRoomNumber(r, roomNum));

  const isUpdatedToday = (lastUpdatedAt ? getLocalDateStr(new Date(lastUpdatedAt)) : '') === todayStr;
  const isCleanedToday = isUpdatedToday && dbStatus === 'limpia';
  const isEnLimpieza = dbStatus === 'en_limpieza';

  // Cambio manual hecho hoy: manda sobre lo calculado
  if (isUpdatedToday) {
    if (dbStatus === 'disponible' && !stays.some(r => r.checked_in && !r.checked_out)) return 'disponible';
    if (dbStatus === 'en_limpieza') return 'en_limpieza';
    if (dbStatus === 'sucio_checkout') return 'sucio_checkout';
  }

  // 1. Salida hoy
  const salida = stays.find(r => checkOutDay(r) === todayStr);
  if (salida) {
    // Todavía no hace check-out -> rojo claro
    if (!salida.checked_out) return isEnLimpieza ? 'en_limpieza' : 'salida_hoy';
    // Ya salió y se limpió hoy: depende de si entra alguien hoy
    if (isCleanedToday) {
      const llegadas = stays.filter(r => checkInDay(r) === todayStr);
      if (llegadas.some(r => !r.checked_in)) return 'limpia'; // azul: lista para el check-in pendiente
      return llegadas.length > 0 ? 'ocupada' : 'disponible';
    }
    // Ya salió y está sucia -> rojo fuerte
    return isEnLimpieza ? 'en_limpieza' : 'sucio_checkout';
  }

  // 2. Estancia en curso o que entra hoy
  const actual = stays.find(r => {
    const out = checkOutDay(r);
    return (r.checked_in || (checkInDay(r) <= todayStr && out > todayStr)) && out >= todayStr;
  });
  if (actual) {
    // Entra hoy y aún no hace check-in
    if (checkInDay(actual) === todayStr && !actual.checked_in) {
      if (['limpia', 'disponible', 'limpieza_programada'].includes(dbStatus)) return 'limpia';
      return dbStatus === 'en_limpieza' ? 'en_limpieza' : 'sucio_checkout';
    }
    // Ya está alojado: amarillo si hoy le toca servicio y no se ha hecho; si no, gris
    return !isCleanedToday && isRoomStayoverServiceScheduled(roomNum, stays, todayStr) ? 'limpieza_programada' : 'ocupada';
  }

  // 3. Sin reservas: lo que quedó marcado a mano, o libre
  if (dbStatus === 'sucio_checkout') return 'sucio_checkout';
  return isEnLimpieza ? 'en_limpieza' : 'disponible';
}

// Dobles y 500: servicio diario. El resto, cada dos días.
const isDailyServiceRoom = (roomNum: string) => /^[35]0/.test(roomNum);

/** ¿Hoy le toca limpieza de estancia a esa habitación? */
export function isRoomStayoverServiceScheduled(roomNum: string, activeReservations: any[], todayStr: string): boolean {
  if (!ROOMS.includes(roomNum)) return false;
  const stay = activeReservations.find(r =>
    !isCancelled(r) && String(r.status) !== '0' && r.checked_in && !r.checked_out
    && checkInDay(r) <= todayStr && checkOutDay(r) > todayStr && matchesRoomNumber(r, roomNum));
  const checkIn = stay ? checkInDay(stay) : '';
  if (checkIn.length !== 10) return false;

  const days = Math.round((Date.parse(`${todayStr}T12:00:00Z`) - Date.parse(`${checkIn}T12:00:00Z`)) / 86_400_000);
  // Cada dos días: la llegada es el día 1 y el servicio toca los días 3, 5, 7…
  return isDailyServiceRoom(roomNum) ? days >= 1 : days >= 2 && days % 2 === 0;
}

/** Situación de una habitación hoy, ya calculada: lo que necesitan el tablero, sus contadores y las fichas */
export interface RoomToday {
  room: string;
  /** Lo guardado en la base */
  dbStatus: string;
  /** Lo que se muestra */
  operStatus: RoomOperationalStatus;
  updatedAt: string | null;
  updatedBy: string | null;
  /** Hoy le toca limpieza de estancia */
  serviceToday: boolean;
  /** Se vende en Beds24 (las locales 500 y 600 no cuentan para disponibles ni ocupación) */
  sellable: boolean;
  /** Alguna reserva ocupa la noche de hoy */
  takenTonight: boolean;
}

const LOCAL_ROOMS = new Set(ROOM_ROWS.filter(row => row.isLocal).flatMap(row => row.rooms));

/** Situación de todas las habitaciones, en el orden de `ROOMS`. Se calcula una sola vez por carga de datos (ver `useRoomsToday`). */
export function getRoomsToday(reservations: any[], roomStatuses: any[], todayStr: string): RoomToday[] {
  // Las canceladas y las que no tocan el día de hoy no cambian nada (salvo que el huésped siga registrado como alojado)
  const relevant = reservations.filter(r =>
    !isCancelled(r) && (r.checked_in || (checkInDay(r) <= todayStr && checkOutDay(r) >= todayStr)));
  const saved = new Map(roomStatuses.map(rs => [String(rs.room_number), rs]));

  return ROOMS.map(room => {
    const row = saved.get(room);
    const dbStatus = row?.status ?? 'disponible';
    const stays = relevant.filter(r => matchesRoomNumber(r, room));
    return {
      room,
      dbStatus,
      operStatus: getRoomOperationalStatus(room, dbStatus, stays, todayStr, row?.updated_at),
      updatedAt: row?.updated_at ?? null,
      updatedBy: row?.updated_by ?? null,
      serviceToday: isRoomStayoverServiceScheduled(room, stays, todayStr),
      sellable: !LOCAL_ROOMS.has(room),
      takenTonight: stays.some(r => checkInDay(r) <= todayStr && checkOutDay(r) > todayStr),
    };
  });
}

/** Los cuatro contadores del tablero: qué habitaciones entran en cada uno */
export const ROOM_KPIS = {
  disponibles: (r: RoomToday) => r.sellable && !r.takenTonight,
  programada: (r: RoomToday) => r.operStatus === 'limpieza_programada' || r.operStatus === 'limpieza_profunda',
  checkout: (r: RoomToday) => r.operStatus === 'sucio_checkout' || r.operStatus === 'salida_hoy',
  terminada: (r: RoomToday) => r.operStatus === 'limpia',
};
export type RoomKpi = keyof typeof ROOM_KPIS;
