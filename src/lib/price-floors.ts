/**
 * Precios mínimos de seguridad: lo menos que puede costar una noche de cada tipo de habitación en cada temporada.
 * No cambian los precios: solo impiden guardar o enviar a Beds24 una tarifa por debajo del mínimo.
 *
 * - Se guardan en `settings` con la clave `price_floors`, por tipo de habitación (id padre de Beds24) y temporada.
 * - Los mínimos son CON impuestos (lo que paga el huésped en venta directa). Las tarifas de Beds24 van SIN impuestos,
 *   así que se comparan como las muestra la app: tarifa × 1.19 redondeada a pesos enteros (1,601.74 cuenta como 1,602).
 * - Un tipo o temporada sin mínimo no tiene restricción.
 *
 * Sin dependencias de servidor: la pantalla de Precios y las rutas usan las mismas reglas.
 */
import { getParentMapping, getSeason } from '@/lib/beds24-pure';

export type Season = 'baja' | 'media' | 'media_alta' | 'alta';
export type PriceFloors = Record<string, Partial<Record<Season, number>>>;
export type SeasonRange = { season: string; from: string; to: string };
export type FloorViolation = { date: string; season: Season; floor: number; price: number };

export const PRICE_FLOORS_KEY = 'price_floors';
/** Cabecera con el PIN de administrador que autoriza un precio por debajo del mínimo */
export const PRICE_PIN_HEADER = 'x-price-pin';
/** Acción con la que queda anotado en el Historial */
export const PRICE_OVERRIDE_ACTION = 'precio_bajo_minimo_autorizado';
/**
 * Habitación gratis ya confirmada: precio 0 explícito en una reserva directa. No hay anticipo que pedirle al huésped.
 * Sin precio (vacío) no cuenta, y Expedia sigue su propio cobro.
 */
export function isFreeConfirmedStay(price: unknown, status: unknown, channel: unknown): boolean {
  return price !== null && price !== undefined && price !== '' && Number(price) === 0
    && String(status || '').toLowerCase() === 'confirmed'
    && !String(channel || '').toLowerCase().includes('expedia');
}
/** Los errores de mínimo se pueden autorizar con PIN; los de datos no válidos (fechas, precio) nunca */
export const isBelowFloorError = (message: string) => /mínimo/i.test(message);
export const SEASONS: Season[] = ['baja', 'media', 'media_alta', 'alta'];
export const SEASON_LABELS: Record<Season, string> = { baja: 'Baja', media: 'Media', media_alta: 'Media-alta', alta: 'Alta' };
/** IVA 16% + ISH 3%: lo mismo que suma la app al precio directo */
export const GUEST_TAX = 1.19;
const MAX_FLOOR = 1_000_000;

/** Tipos de habitación que pueden llevar mínimo (id padre en Beds24) */
export const FLOOR_ROOM_TYPES: { id: string; name: string }[] = [
  { id: '679077', name: 'Habitación Doble (301–306)' },
  { id: '679087', name: 'Apartamento 1 dormitorio (402)' },
  { id: '679091', name: 'Apartamento 2 dormitorios (201–206)' },
  { id: '679092', name: 'Apartamento 3 dormitorios (101–107)' },
  { id: '679093', name: 'Casa Vacacional (401)' },
  { id: '685542', name: 'Habitación 500' },
  { id: '685543', name: 'Condominio 2 dormitorios (601–607)' },
];

const isSeason = (s: unknown): s is Season => SEASONS.includes(s as Season);
const validFloor = (n: unknown) => typeof n === 'number' && Number.isFinite(n) && n > 0 && n <= MAX_FLOOR;

/** Lee el valor guardado (texto JSON u objeto). Ignora lo que no sea un mínimo válido de un tipo conocido. */
export function parsePriceFloors(value: unknown): PriceFloors {
  let raw: unknown = value;
  if (typeof raw === 'string') {
    try { raw = JSON.parse(raw); } catch { return {}; }
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: PriceFloors = {};
  for (const { id } of FLOOR_ROOM_TYPES) {
    const row = (raw as Record<string, unknown>)[id];
    if (!row || typeof row !== 'object') continue;
    const clean: Partial<Record<Season, number>> = {};
    for (const s of SEASONS) {
      const v = Number((row as Record<string, unknown>)[s]);
      if (validFloor(v)) clean[s] = Math.round(v);
    }
    if (Object.keys(clean).length) out[id] = clean;
  }
  return out;
}

/**
 * Valida lo que manda la pantalla para guardar. Devuelve el error legible o los mínimos limpios.
 * Acepta celdas vacías (sin mínimo); rechaza números raros en lugar de ignorarlos en silencio.
 */
export function validatePriceFloorsInput(input: unknown): { ok: true; floors: PriceFloors } | { ok: false; error: string } {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { ok: false, error: 'Formato de mínimos no válido.' };
  const known = new Set(FLOOR_ROOM_TYPES.map(t => t.id));
  for (const [id, row] of Object.entries(input as Record<string, unknown>)) {
    if (!known.has(id)) return { ok: false, error: `Tipo de habitación desconocido: ${id}.` };
    if (!row || typeof row !== 'object' || Array.isArray(row)) return { ok: false, error: 'Formato de mínimos no válido.' };
    for (const [season, v] of Object.entries(row as Record<string, unknown>)) {
      if (!isSeason(season)) return { ok: false, error: `Temporada desconocida: ${season}.` };
      if (v === null || v === undefined || v === '') continue;
      if (!validFloor(Number(v))) return { ok: false, error: `Mínimo no válido en ${roomTypeName(id)} (${SEASON_LABELS[season]}): ${String(v)}.` };
    }
  }
  return { ok: true, floors: parsePriceFloors(input) };
}

export const roomTypeName = (roomId: string) => FLOOR_ROOM_TYPES.find(t => t.id === roomId)?.name || `Habitación ${roomId}`;

/** Tipo de habitación (id padre) al que pertenece cualquier id de Beds24, padre o hijo */
export const floorRoomKey = (roomId: string | number) => getParentMapping(String(roomId), '1').roomId;

/** Precio que ve el huésped en venta directa, en pesos enteros */
export const guestPrice = (raw: number) => Math.round(raw * GUEST_TAX);

/** Tarifa sin impuestos más baja que respeta el mínimo (a centavos) */
export const minRawForFloor = (floor: number) => {
  const raw = Math.ceil((floor / GUEST_TAX) * 100) / 100;
  return guestPrice(raw) >= floor ? raw : raw + 0.01;
};

/** Mínimo de un tipo en una temporada, o null */
export function seasonFloor(floors: PriceFloors, roomId: string | number, season: Season): number | null {
  return floors[floorRoomKey(roomId)]?.[season] ?? null;
}

/** Mínimo (con impuestos) de una noche concreta, o null si no hay */
export function nightFloor(floors: PriceFloors, roomId: string | number, date: string, ranges: SeasonRange[]) {
  const season = getSeason(date, ranges);
  const floor = seasonFloor(floors, roomId, season);
  return floor === null ? null : { season, floor };
}

/** Noches entre dos fechas, ambas incluidas (así son los rangos del calendario de Beds24) */
export function datesInclusive(from: string, to: string, maxDays = 800): string[] {
  const out: string[] = [];
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  if (isNaN(start) || isNaN(end) || end < start) return out;
  for (let t = start; t <= end && out.length < maxDays; t += 86_400_000) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}

/** Noches de una tarifa sin impuestos que quedarían por debajo del mínimo */
export function findRateViolations(
  floors: PriceFloors, roomId: string | number, priceRaw: number, dates: string[], ranges: SeasonRange[]
): FloorViolation[] {
  if (!floors[floorRoomKey(roomId)]) return [];
  const price = guestPrice(priceRaw);
  const out: FloorViolation[] = [];
  for (const date of dates) {
    const nf = nightFloor(floors, roomId, date, ranges);
    if (nf && price < nf.floor) out.push({ date, season: nf.season, floor: nf.floor, price });
  }
  return out;
}

/**
 * Descuento por estancia larga (15% desde 7 noches, 25% desde 15, 40% desde 30): el mismo que aplican Nueva reserva y el portal
 * (getDirectStayBreakdown / getPublicNightlyPrice). El mínimo de una RESERVA lo respeta: el descuento puede bajar del mínimo por noche.
 */
export function longStayMultiplier(nights: number): number {
  if (nights >= 30) return 0.6;
  if (nights >= 15) return 0.75;
  if (nights >= 7) return 0.85;
  return 1;
}

export type StayFloor = { total: number; nights: number; discountPct: number };

/** Mínimo del total de una estancia (con impuestos): suma de los mínimos de cada noche con el descuento por estancia larga. null si no hay mínimo. */
export function stayFloor(
  floors: PriceFloors, roomId: string | number, checkIn: string, checkOut: string, ranges: SeasonRange[]
): StayFloor | null {
  if (!floors[floorRoomKey(roomId)] || !(checkIn < checkOut)) return null;
  const nights = datesInclusive(checkIn, checkOut).slice(0, -1); // la noche de salida no se cobra
  if (nights.length === 0) return null;
  const m = longStayMultiplier(nights.length);
  const sum = nights.reduce((acc, d) => acc + (nightFloor(floors, roomId, d, ranges)?.floor ?? 0), 0);
  if (sum <= 0) return null;
  return { total: Math.round(sum * m), nights: nights.length, discountPct: Math.round((1 - m) * 100) };
}

/**
 * Error legible si el total de una reserva queda por debajo de su mínimo, o null si vale (o no hay mínimo).
 * Margen de 1 peso por noche: los totales de la app redondean cada noche y no deben chocar con su propio mínimo por centavos.
 */
export function stayPriceError(
  floors: PriceFloors, roomId: string | number, checkIn: string, checkOut: string, ranges: SeasonRange[], price: number
): string | null {
  const sf = stayFloor(floors, roomId, checkIn, checkOut, ranges);
  if (!sf || price >= sf.total - sf.nights) return null;
  const detail = sf.discountPct > 0 ? `, ya con el ${sf.discountPct}% de descuento por estancia larga` : '';
  return `${roomTypeName(floorRoomKey(roomId))}: el precio de esta reserva (${fmtMoney(Math.round(price))}) está por debajo del mínimo permitido ` +
    `para ${sf.nights} ${sf.nights === 1 ? 'noche' : 'noches'} del ${checkIn} al ${checkOut} (${fmtMoney(sf.total)}${detail}).`;
}

export type StaySnapshot = { roomId: string | number | null; checkIn: string; checkOut: string; price: number };

/**
 * Cambio de precio, fechas o habitación de una reserva EXISTENTE. Muchas reservas se hicieron antes de existir los mínimos
 * (estancias largas, residentes, acuerdos especiales) y no se deben romper. Se permite si el precio nuevo cumple el mínimo de
 * la estancia, o si NO EMPEORA la reserva respecto al mínimo (lo que sube el precio cubre lo que sube el mínimo):
 *  - mismo precio, mismas fechas, otra habitación del mismo tipo: siempre se puede;
 *  - extender una reserva antigua barata: las noches añadidas pagan al menos su mínimo;
 *  - bajar el precio por debajo del mínimo: no.
 * Margen de 1 peso por noche por los redondeos de la app. null si se permite.
 */
export function editedStayPriceError(floors: PriceFloors, ranges: SeasonRange[], before: StaySnapshot, after: StaySnapshot): string | null {
  if (!after.roomId) return null;
  const next = stayFloor(floors, after.roomId, after.checkIn, after.checkOut, ranges);
  if (!next || after.price >= next.total - next.nights) return null;
  const prev = before.roomId ? stayFloor(floors, before.roomId, before.checkIn, before.checkOut, ranges) : null;
  const required = before.price + next.total - (prev?.total ?? 0);
  if (after.price >= required - next.nights) return null;
  const minimum = Math.min(next.total, required);
  const room = roomTypeName(floorRoomKey(after.roomId));
  return `${room}: con este cambio el precio de la reserva sería ${fmtMoney(Math.round(after.price))} y lo mínimo permitido es ${fmtMoney(Math.round(minimum))}` +
    (required < next.total
      ? ` (su precio actual de ${fmtMoney(Math.round(before.price))} más el mínimo de lo que cambia).`
      : ` para ${next.nights} ${next.nights === 1 ? 'noche' : 'noches'} del ${after.checkIn} al ${after.checkOut}.`);
}

/** Tarifa sin impuestos que se puede enviar a Beds24 para esa noche: la propia, o la mínima si quedaba por debajo */
export function clampRawToFloor(floors: PriceFloors, roomId: string | number, date: string, ranges: SeasonRange[], raw: number): number {
  const nf = nightFloor(floors, roomId, date, ranges);
  if (!nf || guestPrice(raw) >= nf.floor) return raw;
  return minRawForFloor(nf.floor);
}

const parseMaybeJson = (v: unknown): unknown => {
  if (typeof v !== 'string') return v;
  try { return JSON.parse(v); } catch { return null; }
};
const fmtMoney = (n: number) => `$${n.toLocaleString('es-MX')}`;

/**
 * Tarifas de temporada (sin impuestos) que se quieren guardar y quedan por debajo del mínimo. Solo se revisan las que CAMBIAN
 * respecto a lo guardado: así una tarifa antigua no impide guardar otra distinta (la sincronización ya no la deja bajar del mínimo).
 */
export function changedSeasonPriceViolations(next: unknown, prev: unknown, floors: PriceFloors): string[] {
  const nextObj = parseMaybeJson(next), prevObj = parseMaybeJson(prev);
  if (!nextObj || typeof nextObj !== 'object') return [];
  const before = (prevObj && typeof prevObj === 'object' ? prevObj : {}) as Record<string, Record<string, unknown>>;
  const out: string[] = [];
  for (const [roomId, row] of Object.entries(nextObj as Record<string, Record<string, unknown>>)) {
    if (!row || typeof row !== 'object') continue;
    for (const [season, value] of Object.entries(row)) {
      if (!isSeason(season)) continue;
      const raw = Number(value);
      if (!Number.isFinite(raw) || raw === Number(before[roomId]?.[season])) continue;
      const floor = seasonFloor(floors, roomId, season);
      if (floor !== null && guestPrice(raw) < floor) {
        out.push(`${roomTypeName(floorRoomKey(roomId))} · temporada ${SEASON_LABELS[season].toLowerCase()}: el precio al huésped sería ${fmtMoney(guestPrice(raw))} y el mínimo es ${fmtMoney(floor)}.`);
      }
    }
  }
  return out;
}

/** Tarifas especiales nuevas o modificadas que dejan alguna noche (desde hoy) por debajo del mínimo */
export function changedDiscountViolations(
  next: unknown, prev: unknown, floors: PriceFloors, ranges: SeasonRange[], today: string
): string[] {
  const nextList = parseMaybeJson(next), prevList = parseMaybeJson(prev);
  if (!Array.isArray(nextList)) return [];
  const before = new Map<string, string>();
  if (Array.isArray(prevList)) for (const d of prevList) if (d?.id) before.set(String(d.id), JSON.stringify(d));
  const out: string[] = [];
  for (const d of nextList) {
    if (!d || typeof d !== 'object') continue;
    if (d.id && before.get(String(d.id)) === JSON.stringify(d)) continue;
    const raw = Number(d.priceRaw);
    if (!Number.isFinite(raw) || !Array.isArray(d.rooms) || typeof d.from !== 'string' || typeof d.to !== 'string') continue;
    const dates = datesInclusive(d.from < today ? today : d.from, d.to);
    for (const roomId of d.rooms) {
      const v = findRateViolations(floors, String(roomId), raw, dates, ranges);
      if (v.length) out.push(describeViolations(String(roomId), v));
    }
  }
  return out;
}

/** Mensaje legible: qué habitación, en qué temporadas y fechas, y cuál es el mínimo */
export function describeViolations(roomId: string | number, violations: FloorViolation[]): string {
  const bySeason = new Map<Season, FloorViolation[]>();
  for (const v of violations) bySeason.set(v.season, [...(bySeason.get(v.season) || []), v]);
  const fmt = fmtMoney;
  const parts = Array.from(bySeason.entries()).map(([season, list]) => {
    const first = list[0].date, last = list[list.length - 1].date;
    const when = first === last ? `el ${first}` : `${list.length} noches entre el ${first} y el ${last}`;
    return `temporada ${SEASON_LABELS[season].toLowerCase()} (mínimo ${fmt(list[0].floor)}): ${when}`;
  });
  return `${roomTypeName(floorRoomKey(roomId))}: el precio al huésped sería ${fmt(violations[0].price)}, por debajo del mínimo en ${parts.join('; ')}.`;
}
