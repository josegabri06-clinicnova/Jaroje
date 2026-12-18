/**
 * Reglas y cálculos de Beds24 que NO necesitan servidor: tarifas, temporadas, capacidad, reparto OTA, grupos y teléfonos.
 * Las pantallas (navegador) importan de aquí. `beds24.ts` lleva la conexión con Beds24 y la base de datos y solo se usa en el servidor:
 * si una pantalla lo importa, el navegador descargaría también la clave de servicio, WhatsApp y toda la librería de Supabase.
 * Este archivo no debe importar nada del servidor (supabase-admin, fetch a Beds24, variables de entorno).
 */
import { OTA_MULTIPLIERS, OTA_PROMO_FACTOR, airbnbTaxFor } from '@/lib/ota-multipliers';
import { isVirtualPhone } from '@/lib/virtual-phone';
import { BOOKING_RETENTION_RATE } from '@/lib/analytics-metrics';
import { isDummyOrInvalidEmail, cleanGuestEmail } from '@/lib/guest-email';

export { isDummyOrInvalidEmail, cleanGuestEmail };


// ─── SERVICIO CENTRALIZADO DE BEDS24 JAROJE ─────────────────────────────────────
// Fuente de verdad para reservas del Hotel Condominios Jaroje.
// Centraliza las tarifas, cálculo de temporadas, refresh de tokens y mapeo de unidades.

// Precios BASE por noche (sin impuestos) · Impuesto: 16% IVA + 3% estatal = 19%
export const JAROJE_PRICES: Record<string, Record<string, number>> = {
  // --- Habitación DOBLE (Antigua y nuevas 301-306) ---
  '679077': { baja: 1345, media: 1597, media_alta: 1681, alta: 1849 },
  '685531': { baja: 1345, media: 1597, media_alta: 1681, alta: 1849 },
  '685532': { baja: 1345, media: 1597, media_alta: 1681, alta: 1849 },
  '685533': { baja: 1345, media: 1597, media_alta: 1681, alta: 1849 },
  '685534': { baja: 1345, media: 1597, media_alta: 1681, alta: 1849 },
  '685535': { baja: 1345, media: 1597, media_alta: 1681, alta: 1849 },
  '685536': { baja: 1345, media: 1597, media_alta: 1681, alta: 1849 },

  // --- Apartamento Premier de 1 dormitorio (402) ---
  '679087': { baja: 2017, media: 2395, media_alta: 2521, alta: 2773 },

  // --- Apartamento Premier de 2 dormitorios (Antigua y nuevas 201-206) ---
  '679091': { baja: 2689, media: 3193, media_alta: 3361, alta: 3697 },
  '685312': { baja: 2689, media: 3193, media_alta: 3361, alta: 3697 },
  '685318': { baja: 2689, media: 3193, media_alta: 3361, alta: 3697 },
  '685314': { baja: 2689, media: 3193, media_alta: 3361, alta: 3697 },
  '685315': { baja: 2689, media: 3193, media_alta: 3361, alta: 3697 },
  '685316': { baja: 2689, media: 3193, media_alta: 3361, alta: 3697 },
  '685317': { baja: 2689, media: 3193, media_alta: 3361, alta: 3697 },

  // --- Apartamento Premier de 3 dormitorios (Antigua y nuevas 101-107) ---
  '679092': { baja: 4034, media: 4790, media_alta: 5042, alta: 5546 },
  '685321': { baja: 4034, media: 4790, media_alta: 5042, alta: 5546 },
  '685322': { baja: 4034, media: 4790, media_alta: 5042, alta: 5546 },
  '685323': { baja: 4034, media: 4790, media_alta: 5042, alta: 5546 },
  '685324': { baja: 4034, media: 4790, media_alta: 5042, alta: 5546 },
  '685325': { baja: 4034, media: 4790, media_alta: 5042, alta: 5546 },
  '685326': { baja: 4034, media: 4790, media_alta: 5042, alta: 5546 },
  '685327': { baja: 4034, media: 4790, media_alta: 5042, alta: 5546 },

  // --- Casa Vacacional (Antigua 679093 y nueva 679008) ---
  '679093': { baja: 5378, media: 6387, media_alta: 6723, alta: 7395 },
  '679008': { baja: 5378, media: 6387, media_alta: 6723, alta: 7395 },

  // --- Habitación 500 (tarifa fija: $672.50 base, +19% impuestos se aplica después) ---
  '685542': { baja: 672.50, media: 672.50, media_alta: 672.50, alta: 672.50 },

  // --- Condominio 2 Dormitorios (601-607) ---
  '685543': { baja: 2689, media: 3193, media_alta: 3361, alta: 3697 },
};

// Nombres canónicos por roomId para el catálogo de display
export const JAROJE_CATALOG: Record<string, any> = {
  // --- Habitación DOBLE (Antigua y nuevas 301-306) ---
  '679077': { nombre: 'Habitación Doble', capacidad: 4, camas: '2 camas dobles', amenities: 'WiFi, AC, Alberca, 5min playa', categoria: 'Estándar' },
  '685531': { nombre: 'Habitación DOBLE 301', capacidad: 4, camas: '2 camas dobles', amenities: 'WiFi, AC, Alberca, 5min playa', categoria: 'Estándar' },
  '685532': { nombre: 'Habitación DOBLE 302', capacidad: 4, camas: '2 camas dobles', amenities: 'WiFi, AC, Alberca, 5min playa', categoria: 'Estándar' },
  '685533': { nombre: 'Habitación DOBLE 303', capacidad: 4, camas: '2 camas dobles', amenities: 'WiFi, AC, Alberca, 5min playa', categoria: 'Estándar' },
  '685534': { nombre: 'Habitación DOBLE 304', capacidad: 4, camas: '2 camas dobles', amenities: 'WiFi, AC, Alberca, 5min playa', categoria: 'Estándar' },
  '685535': { nombre: 'Habitación DOBLE 305', capacidad: 4, camas: '2 camas dobles', amenities: 'WiFi, AC, Alberca, 5min playa', categoria: 'Estándar' },
  '685536': { nombre: 'Habitación DOBLE 306', capacidad: 4, camas: '2 camas dobles', amenities: 'WiFi, AC, Alberca, 5min playa', categoria: 'Estándar' },

  // --- Apartamento Premier de 1 dormitorio (402) ---
  '679087': { nombre: 'Apartamento de 1 dormitorio', capacidad: 4, camas: '1 King o 2 Matrimoniales', amenities: 'Cocina equipada, Terraza, Alberca, Jardín, WiFi, AC', categoria: 'Condominio' },

  // --- Apartamento Premier de 2 dormitorios (Antigua y nuevas 201-206) ---
  '679091': { nombre: 'Apartamento de 2 dormitorios', capacidad: 6, camas: '1 King, 2 Matrimoniales', amenities: 'Cocina completa, Alberca, 5min playa, 2min plaza', categoria: 'Condominio' },
  '685312': { nombre: 'Apartamento 201', capacidad: 6, camas: '1 King, 2 Matrimoniales', amenities: 'Cocina completa, Alberca, 5min playa, 2min plaza', categoria: 'Condominio' },
  '685318': { nombre: 'Apartamento 202', capacidad: 6, camas: '1 King, 2 Matrimoniales', amenities: 'Cocina completa, Alberca, 5min playa, 2min plaza', categoria: 'Condominio' },
  '685314': { nombre: 'Apartamento 203', capacidad: 6, camas: '1 King, 2 Matrimoniales', amenities: 'Cocina completa, Alberca, 5min playa, 2min plaza', categoria: 'Condominio' },
  '685315': { nombre: 'Apartamento 204', capacidad: 6, camas: '1 King, 2 Matrimoniales', amenities: 'Cocina completa, Alberca, 5min playa, 2min plaza', categoria: 'Condominio' },
  '685316': { nombre: 'Apartamento 205', capacidad: 6, camas: '1 King, 2 Matrimoniales', amenities: 'Cocina completa, Alberca, 5min playa, 2min plaza', categoria: 'Condominio' },
  '685317': { nombre: 'Apartamento 206', capacidad: 6, camas: '1 King, 2 Matrimoniales', amenities: 'Cocina completa, Alberca, 5min playa, 2min plaza', categoria: 'Condominio' },

  // --- Apartamento Premier de 3 dormitorios (Antigua y nuevas 101-107) ---
  '679092': { nombre: 'Apartamento de 3 dormitorios', capacidad: 8, camas: '1 King, 4 Matrimoniales', amenities: 'Cocina completa, Alberca, Ubicación inigualable, 3 Baños', categoria: 'Condominio' },
  '685321': { nombre: 'Apartamento 101', capacidad: 8, camas: '1 King, 4 Matrimoniales', amenities: 'Cocina completa, Alberca, Ubicación inigualable, 3 Baños', categoria: 'Condominio' },
  '685322': { nombre: 'Apartamento 102', capacidad: 8, camas: '1 King, 4 Matrimoniales', amenities: 'Cocina completa, Alberca, Ubicación inigualable, 3 Baños', categoria: 'Condominio' },
  '685323': { nombre: 'Apartamento 103', capacidad: 8, camas: '1 King, 4 Matrimoniales', amenities: 'Cocina completa, Alberca, Ubicación inigualable, 3 Baños', categoria: 'Condominio' },
  '685324': { nombre: 'Apartamento 104', capacidad: 8, camas: '1 King, 4 Matrimoniales', amenities: 'Cocina completa, Alberca, Ubicación inigualable, 3 Baños', categoria: 'Condominio' },
  '685325': { nombre: 'Apartamento 105', capacidad: 8, camas: '1 King, 4 Matrimoniales', amenities: 'Cocina completa, Alberca, Ubicación inigualable, 3 Baños', categoria: 'Condominio' },
  '685326': { nombre: 'Apartamento 106', capacidad: 8, camas: '1 King, 4 Matrimoniales', amenities: 'Cocina completa, Alberca, Ubicación inigualable, 3 Baños', categoria: 'Condominio' },
  '685327': { nombre: 'Apartamento 107', capacidad: 8, camas: '1 King, 4 Matrimoniales', amenities: 'Cocina completa, Alberca, Ubicación inigualable, 3 Baños', categoria: 'Condominio' },

  // --- Casa Vacacional y Habitación 500 (Sencilla) ---
  '679093': { nombre: 'Casa Vacacional de 3 dormitorios', capacidad: 12, camas: '2 King, 3 Matrimoniales', amenities: 'Casa completa, 12 personas, 5min playa', categoria: 'Casa' },
  '679008': { nombre: 'Casa Vacacional de 3 dormitorios', capacidad: 12, camas: '2 King, 3 Matrimoniales', amenities: 'Casa completa, 12 personas, 5min playa', categoria: 'Casa' },
  // Habitación 500 – Sencilla (unitId 1)
  '685542': { nombre: 'Habitación Sencilla (500)', capacidad: 2, camas: '2 camas individuales tipo litera', amenities: 'Baño privado, Mini split, Smart TV, WiFi. Planta baja.', categoria: 'Estándar' },
  // Habitaciones 501-507 – Dobles (unitId 2-8)
  '685542_501': { nombre: 'Habitación Doble (501-507)', capacidad: 4, camas: '2 camas dobles', amenities: 'WiFi, AC, Alberca, 5min playa', categoria: 'Estándar' },
  // Condominios 601-607 – 2 Dormitorios (unitId 1-7)
  '685543': { nombre: 'Condominio 2 Dormitorios (601-607)', capacidad: 6, camas: '1 King, 2 Matrimoniales', amenities: 'Cocina completa, Alberca, 5min playa, 2min plaza, 2 Baños', categoria: 'Condominio' },

  // Fallbacks genéricos
  'default_1': { nombre: 'Habitación Doble', capacidad: 2, camas: '2 Dobles', amenities: 'WiFi, AC', categoria: 'Estándar' },
  'default_2': { nombre: 'Apartamento de 1 dormitorio', capacidad: 4, camas: '2 Matrimoniales', amenities: 'Cocina, WiFi, AC', categoria: 'Condominio' },
  'default_3': { nombre: 'Apartamento de 2 dormitorios', capacidad: 6, camas: '1 King, 2 Matrimoniales', amenities: 'Cocina completa, 2 Baños', categoria: 'Condominio' },
  'default_4': { nombre: 'Apartamento de 3 dormitorios', capacidad: 8, camas: '1 King, 4 Matrimoniales', amenities: 'Cocina completa, 3 Baños', categoria: 'Condominio' },
  'default_5': { nombre: 'Casa Vacacional de 3 dormitorios', capacidad: 12, camas: '2 King, 3 Matrimoniales', amenities: 'Casa completa, Premium', categoria: 'Casa' },
};

// Resolver el número físico de habitación/unidad (ej. "101", "302") según el roomId de Beds24
export function getUnitName(roomId: string | null | undefined, unitId: string | null | undefined): string | null {
  const id = String(roomId || '');
  const uId = String(unitId || '');

  const specificRooms: Record<string, string> = {
    // 101 - 107
    '685321': '101', '685322': '102', '685323': '103', '685324': '104', '685325': '105', '685326': '106', '685327': '107',
    // 201 - 206
    '685312': '201', '685318': '202', '685314': '203', '685315': '204', '685316': '205', '685317': '206',
    // 301 - 306
    '685531': '301', '685532': '302', '685533': '303', '685534': '304', '685535': '305', '685536': '306',
    // 401 & 402 & 500
    '679093': '401', '679008': '401', // Casa Vacacional
    '679087': '402',                  // Apartamento Premier de 1 dormitorio
  };

  if (specificRooms[id]) return specificRooms[id];

  // Fallback a los mapeos antiguos por unidades virtuales
  const oldUnitMap: Record<string, Record<string, string>> = {
    '679077': { '1': '301', '2': '302', '3': '303', '4': '304', '5': '305', '6': '306' },
    '679087': { '1': '402' },
    '679091': { '1': '201', '2': '202', '3': '203', '4': '204', '5': '205', '6': '206' },
    '679092': { '1': '101', '2': '102', '3': '103', '4': '104', '5': '105', '6': '106', '7': '107' },
    '679093': { '1': '401' },
    '685542': { '1': '500', '2': '501', '3': '502', '4': '503', '5': '504', '6': '505', '7': '506', '8': '507' },
    '685543': { '1': '601', '2': '602', '3': '603', '4': '604', '5': '605', '6': '606', '7': '607' }
  };

  return oldUnitMap[id]?.[uId] || null;
}

export function getBeds24RoomIdAndUnit(physicalRoomName: string | null | undefined): { roomId: string, unitId: string } | null {
  let name = String(physicalRoomName || '').trim();
  name = name.replace(/^(habitación|habitacion|hab\.|hab)\s+/i, '').trim();
  const map: Record<string, { roomId: string, unitId: string }> = {
    '101': { roomId: '679092', unitId: '1' },
    '102': { roomId: '679092', unitId: '2' },
    '103': { roomId: '679092', unitId: '3' },
    '104': { roomId: '679092', unitId: '4' },
    '105': { roomId: '679092', unitId: '5' },
    '106': { roomId: '679092', unitId: '6' },
    '107': { roomId: '679092', unitId: '7' },
    '201': { roomId: '679091', unitId: '1' },
    '202': { roomId: '679091', unitId: '2' },
    '203': { roomId: '679091', unitId: '3' },
    '204': { roomId: '679091', unitId: '4' },
    '205': { roomId: '679091', unitId: '5' },
    '206': { roomId: '679091', unitId: '6' },
    '301': { roomId: '679077', unitId: '1' },
    '302': { roomId: '679077', unitId: '2' },
    '303': { roomId: '679077', unitId: '3' },
    '304': { roomId: '679077', unitId: '4' },
    '305': { roomId: '679077', unitId: '5' },
    '306': { roomId: '679077', unitId: '6' },
    '401': { roomId: '679093', unitId: '1' },
    '402': { roomId: '679087', unitId: '1' },
    '500': { roomId: '685542', unitId: '1' },
    '501': { roomId: '685542', unitId: '2' },
    '502': { roomId: '685542', unitId: '3' },
    '503': { roomId: '685542', unitId: '4' },
    '504': { roomId: '685542', unitId: '5' },
    '505': { roomId: '685542', unitId: '6' },
    '506': { roomId: '685542', unitId: '7' },
    '507': { roomId: '685542', unitId: '8' },
    '601': { roomId: '685543', unitId: '1' },
    '602': { roomId: '685543', unitId: '2' },
    '603': { roomId: '685543', unitId: '3' },
    '604': { roomId: '685543', unitId: '4' },
    '605': { roomId: '685543', unitId: '5' },
    '606': { roomId: '685543', unitId: '6' },
    '607': { roomId: '685543', unitId: '7' },
  };
  return map[name] || null;
}


// Mapear los nuevos Room IDs específicos de Beds24 a sus equivalentes antiguos (padre + unidad virtual)
// Esto evita romper la lógica de ocupación y disponibilidad que utiliza el panel de recepción
export function getParentMapping(roomId: string | null | undefined, unitId: string | null | undefined): { roomId: string, unitId: string } {
  const id = String(roomId || '');
  const uId = String(unitId || '1');

  const childToParent: Record<string, { roomId: string, unitId: string }> = {
    // --- 101 a 107 -> Padre: 679092 ---
    '685321': { roomId: '679092', unitId: '1' },
    '685322': { roomId: '679092', unitId: '2' },
    '685323': { roomId: '679092', unitId: '3' },
    '685324': { roomId: '679092', unitId: '4' },
    '685325': { roomId: '679092', unitId: '5' },
    '685326': { roomId: '679092', unitId: '6' },
    '685327': { roomId: '679092', unitId: '7' },

    // --- 201 a 206 -> Padre: 679091 ---
    '685312': { roomId: '679091', unitId: '1' },
    '685318': { roomId: '679091', unitId: '2' },
    '685314': { roomId: '679091', unitId: '3' },
    '685315': { roomId: '679091', unitId: '4' },
    '685316': { roomId: '679091', unitId: '5' },
    '685317': { roomId: '679091', unitId: '6' },

    // --- 301 a 306 -> Padre: 679077 ---
    '685531': { roomId: '679077', unitId: '1' },
    '685532': { roomId: '679077', unitId: '2' },
    '685533': { roomId: '679077', unitId: '3' },
    '685534': { roomId: '679077', unitId: '4' },
    '685535': { roomId: '679077', unitId: '5' },
    '685536': { roomId: '679077', unitId: '6' },

    // --- 401 -> Padre: 679093 ---
    '679008': { roomId: '679093', unitId: '1' },

    // --- 402 -> Padre: 679087 ---
    '679087': { roomId: '679087', unitId: '1' },
  };

  return childToParent[id] || { roomId: id, unitId: uId };
}

// Detección de temporada (Huatulco/México)
export function getSeason(
  dateStr: string | null | undefined,
  dbRanges?: { season: string; from: string; to: string }[]
): 'baja' | 'media' | 'media_alta' | 'alta' {
  if (!dateStr) return 'media';

  // Si se proveen rangos personalizados de la base de datos, usarlos como prioridad
  if (dbRanges && Array.isArray(dbRanges) && dbRanges.length > 0) {
    const matched = dbRanges.find(r => dateStr >= r.from && dateStr <= r.to);
    if (matched) {
      return matched.season as 'baja' | 'media' | 'media_alta' | 'alta';
    }
    return 'baja'; // Por defecto si no está en ningún rango personalizado
  }

  // Fallback a las fechas verificadas por el usuario por defecto (2026-2027)
  // TEMPORADA ALTA
  if (
    (dateStr >= '2026-12-18' && dateStr <= '2027-01-08') ||
    (dateStr >= '2027-03-19' && dateStr <= '2027-04-03') ||
    (dateStr >= '2027-12-17' && dateStr <= '2028-01-07')
  ) {
    return 'alta';
  }

  // TEMPORADA MEDIA-ALTA
  if (
    (dateStr >= '2026-07-15' && dateStr <= '2026-08-17') ||
    (dateStr >= '2027-07-16' && dateStr <= '2027-08-13')
  ) {
    return 'media_alta';
  }

  // TEMPORADA MEDIA
  if (
    (dateStr >= '2026-09-12' && dateStr <= '2026-09-16') ||
    (dateStr >= '2026-10-30' && dateStr <= '2026-12-17') ||
    (dateStr >= '2027-05-14' && dateStr <= '2027-05-15') ||
    (dateStr >= '2027-09-15' && dateStr <= '2027-09-18') ||
    (dateStr >= '2027-10-29' && dateStr <= '2027-12-16')
  ) {
    return 'media';
  }

  // Si es del periodo 2026-2027 y no cayó en ninguna de las anteriores, es BAJA
  if (dateStr >= '2026-01-01' && dateStr <= '2028-01-07') {
    return 'baja';
  }

  // Fallback genérico mensual para otros años futuros (2028+)
  const d = new Date(dateStr + 'T12:00:00');
  const month = d.getMonth() + 1; // 1-12
  const day = d.getDate();

  // Temporada Alta: Navidad/Año Nuevo (20 dic - 10 ene) + Semana Santa
  if ((month === 12 && day >= 20) || (month === 1 && day <= 10)) return 'alta';
  if ((month === 3 && day >= 22) || (month === 4 && day <= 7)) return 'alta';

  // Temporada Media-Alta: Julio 15 - Agosto 16, Diciembre 15 - 19
  if ((month === 7 && day >= 15) || (month === 8 && day <= 16)) return 'media_alta';
  if (month === 12 && day >= 15 && day <= 19) return 'media_alta';

  // Temporada Media: Jan 11 to Easter-start, Aug 17-31, Sep 12-15, Nov 1 - Dec 14
  if (month === 1 && day >= 11) return 'media';
  if (month === 2) return 'media';
  if (month === 3 && day < 22) return 'media';
  if (month === 8 && day >= 17 && day <= 31) return 'media';
  if (month === 9 && day >= 12 && day <= 15) return 'media';
  if (month === 11 || (month === 12 && day <= 14)) return 'media';

  return 'baja';
}

// Obtener metadata de la habitación
export function getRoomMetadata(roomId: string | null | undefined, roomName: string | null | undefined) {
  const id = String(roomId || '');
  const lowerName = String(roomName || '').toLowerCase();

  if (id === '685542') {
    if (
      lowerName.includes('doble') || 
      lowerName.includes('501') || 
      lowerName.includes('502') || 
      lowerName.includes('503') || 
      lowerName.includes('504') || 
      lowerName.includes('505') || 
      lowerName.includes('506') || 
      lowerName.includes('507')
    ) {
      return JAROJE_CATALOG['685542_501'];
    }
    return JAROJE_CATALOG['685542'];
  }

  if (id === '685543') {
    return JAROJE_CATALOG['685543'];
  }

  if (JAROJE_CATALOG[id]) return JAROJE_CATALOG[id];
  if (lowerName.includes('estándar') || lowerName.includes('estandar') || lowerName.includes('standard')) return JAROJE_CATALOG['default_1'];
  if (lowerName.includes('3') && lowerName.includes('rec')) return JAROJE_CATALOG['default_4'];
  if (lowerName.includes('2') && lowerName.includes('rec')) return JAROJE_CATALOG['default_3'];
  if (lowerName.includes('casa') || lowerName.includes('lujo')) return JAROJE_CATALOG['default_5'];
  return JAROJE_CATALOG['default_2'];
}

/**
 * Cargo por huéspedes extra de un GRUPO de habitaciones, con la misma regla que el portal de venta: se cobra sobre el
 * total del grupo (huéspedes - capacidad base de todas las habitaciones), con tope en la capacidad máxima. Un huésped
 * "extra" que cabe en otra habitación del grupo no se cobra. Devuelve la variación de extras y de dinero entre los
 * huéspedes de antes y los de ahora, o null si los datos no son válidos.
 */
export function getGroupExtraGuestFee(
  members: { roomId: any; oldGuests: number; newGuests: number }[],
  nights: number,
  capacitySettings?: Record<string, any>
): { deltaExtras: number; fee: number; extraPrice: number } | null {
  if (!members.length || !(nights > 0)) return null;
  let base = 0, max = 0, oldTotal = 0, newTotal = 0;
  for (const m of members) {
    const rules = getCapacityRules(m.roomId, capacitySettings);
    base += rules.base; max += rules.max; oldTotal += m.oldGuests; newTotal += m.newGuests;
  }
  if (![base, max, oldTotal, newTotal].every(Number.isFinite)) return null;
  const extraPrice = capacitySettings?.extra_guest_price !== undefined ? Number(capacitySettings.extra_guest_price) : 500;
  if (!(extraPrice > 0)) return null;
  // Más huéspedes guardados que el máximo del grupo: dato antiguo, no es un cambio real de ocupación
  if (oldTotal > max) return { deltaExtras: 0, fee: 0, extraPrice };
  const maxExtras = Math.max(0, max - base);
  const oldExtras = Math.min(Math.max(0, oldTotal - base), maxExtras);
  const newExtras = Math.min(Math.max(0, newTotal - base), maxExtras);
  return { deltaExtras: newExtras - oldExtras, fee: (newExtras - oldExtras) * extraPrice * nights, extraPrice };
}

/**
 * Retorna las reglas de capacidad de una habitación específica por su nombre o ID.
 */
export function getCapacityRules(
  roomNameOrId: any,
  customSettings?: Record<string, { base: number; max: number }>
): { base: number; max: number } {
  const rStr = String(roomNameOrId || '');
  if (rStr.includes(',')) {
    const parts = rStr.split(',').map(p => p.trim()).filter(Boolean);
    let totalBase = 0;
    let totalMax = 0;
    for (const part of parts) {
      const cap = getCapacityRules(part, customSettings);
      totalBase += cap.base;
      totalMax += cap.max;
    }
    if (totalMax > 0) {
      return { base: totalBase, max: totalMax };
    }
  }

  // Resolver el ID de habitación padre si es un ID de Beds24
  const parent = getParentMapping(roomNameOrId, undefined);
  const standardizedId = parent.roomId;

  const r = String(standardizedId || roomNameOrId || '').toLowerCase().trim();

  if (customSettings && r) {
    // Para las habitaciones locales 500-507 (roomId 685542), distinguir por unitId si viene en el ID
    // unitId 1 = hab 500, unitId 2-8 = hab 501-507
    if (roomNameOrId === '685542' || standardizedId === '685542') {
      // Sin unitId adicional, consultar la key '685542_501' (las dobles) porque
      // cuando se llama con solo el roomId, se asume el grupo 501-507
      if (customSettings['685542_501']) return customSettings['685542_501'];
      return { base: 4, max: 4 };
    }
    if (customSettings[standardizedId]) {
      return customSettings[standardizedId];
    }
    if (customSettings[roomNameOrId]) {
      return customSettings[roomNameOrId];
    }
    for (const key of Object.keys(customSettings)) {
      const k = key.toLowerCase().trim();
      if (k && (r === k || r.includes(k) || (k.length > 3 && k.includes(r)))) {
        return customSettings[key];
      }
    }
  }
  // Soporte para IDs virtuales de las locales 500-507 y 601-607
  if (r === '685542_500') {
    return { base: 2, max: 2 };
  }
  if (r === '685542_501' || r === '685542_501_507') {
    return { base: 4, max: 4 };
  }
  if (r === '685543') {
    return { base: 6, max: 8 };
  }
  // 500 es de 2 huéspedes únicamente
  if (r.includes('500')) {
    return { base: 2, max: 2 };
  }
  // 501-507 o el tipo 685542 es de 4 huéspedes (sin opción a adicionales)
  if (r === '685542' || r.includes('501') || r.includes('502') || r.includes('503') || r.includes('504') || r.includes('505') || r.includes('506') || r.includes('507')) {
    return { base: 4, max: 4 };
  }
  // 601-607 o el tipo 685543 es de 6 a 8 huéspedes (Condominios 2 dormitorios)
  if (r === '685543' || r.includes('601') || r.includes('602') || r.includes('603') || r.includes('604') || r.includes('605') || r.includes('606') || r.includes('607')) {
    return { base: 6, max: 8 };
  }
  if (r === '679077' || r.includes('doble') || r.includes('301') || r.includes('302') || r.includes('303') || r.includes('304') || r.includes('305') || r.includes('306')) {
    return { base: 4, max: 4 };
  }
  if (r === '679087' || r.includes('1 dormitorio') || r.includes('402')) {
    return { base: 4, max: 4 };
  }
  if (r === '679091' || r.includes('2 dormitorios') || r.includes('201') || r.includes('202') || r.includes('203') || r.includes('204') || r.includes('205') || r.includes('206')) {
    return { base: 6, max: 8 };
  }
  if (r === '679093' || r.includes('casa') || r.includes('401')) {
    return { base: 12, max: 16 };
  }
  if (r === '679092' || r.includes('3 dormitorios') || r.includes('101') || r.includes('102') || r.includes('103') || r.includes('104') || r.includes('105') || r.includes('106') || r.includes('107')) {
    return { base: 10, max: 12 };
  }
  return { base: 6, max: 8 }; // default fallback
}

/**
 * Calcula el monto total sugerido de una renta directa basándose en fechas, habitación
 * y reglas/temporadas (incluyendo impuesto 19% e huéspedes adicionales).
 */
export interface DirectStayBreakdown {
  roomName: string;
  roomType: string;
  checkIn: string;
  checkOut: string;
  nights: number;
  rateName: string;
  isDiscount: boolean;
  basePricePerNight: number;
  taxPerNight: number;
  totalPerNight: number;
  totalGuests: number;
  baseCapacity: number;
  extraGuests: number;
  extraGuestPricePerNight: number;
  extraGuestsSurchargePerNight: number;
  longStayDiscountPercent: number;
  subtotalBaseStay: number;
  subtotalTaxStay: number;
  totalDirect: number;
  channel: string;
  channelMultiplier: number;
  channelLabel: string;
  finalTotal: number;
  summaryFormula: string;
}

/**
 * Obtiene el desglose detallado del cálculo de tarifa para una estancia
 * incluyendo el nombre de la tarifa/temporada aplicada, impuestos, noches y personas extras.
 */
export function getDirectStayBreakdown(
  roomName: string, // ej. '102'
  checkIn: string,
  checkOut: string,
  rulesList?: any[],
  numAdults: number = 1,
  numChildren: number = 0,
  capacitySettings?: Record<string, any>,
  tempDiscounts?: any[],
  seasonBasePrices?: Record<string, any>,
  seasonRanges?: any[],
  channel: string = 'Directo',
  otaMultipliers: { airbnb?: number; booking?: number; google?: number; expedia?: number } = OTA_MULTIPLIERS
): DirectStayBreakdown | null {
  const roomB24 = getBeds24RoomIdAndUnit(roomName);
  if (!roomB24) return null;

  const checkInDate = new Date(checkIn + 'T12:00:00');
  const checkOutDate = new Date(checkOut + 'T12:00:00');
  const nights = Math.max(1, Math.round((checkOutDate.getTime() - checkInDate.getTime()) / (1000 * 60 * 60 * 24)));

  let discountMult = 1.0;
  let longStayDiscountPercent = 0;
  if (nights >= 30) { discountMult = 0.60; longStayDiscountPercent = 40; }
  else if (nights >= 15) { discountMult = 0.75; longStayDiscountPercent = 25; }
  else if (nights >= 7) { discountMult = 0.85; longStayDiscountPercent = 15; }

  const capRules = getCapacityRules(roomName, capacitySettings);
  const totalGuests = numAdults + numChildren;
  const extraGuests = Math.max(0, totalGuests - capRules.base);
  const extraGuestPrice = capacitySettings?.extra_guest_price !== undefined ? Number(capacitySettings.extra_guest_price) : 500;
  const surchargePerNight = extraGuests * extraGuestPrice;

  const parentRoom = getParentMapping(roomB24.roomId, roomB24.unitId);
  const roomMeta = getRoomMetadata(parentRoom.roomId || roomB24.roomId, null);

  let totalDirect = 0;
  let subtotalBaseStay = 0;
  let subtotalTaxStay = 0;
  let appliedRateName = '';
  let isDiscount = false;
  let sampleBasePricePerNight = 0;
  let sampleTaxPerNight = 0;
  let sampleTotalPerNight = 0;

  for (let i = 0; i < nights; i++) {
    const curr = new Date(checkInDate);
    curr.setDate(curr.getDate() + i);
    const dateStr = curr.toISOString().split('T')[0];

    let priceUsed = 0;
    let currentRateName = '';
    let currentIsDiscount = false;

    // 1. Verificar si hay un descuento temporal / tarifa especial activa para este cuarto y fecha
    if (tempDiscounts && Array.isArray(tempDiscounts) && tempDiscounts.length > 0) {
      const activeDiscount = tempDiscounts.find((d: any) => {
        const roomList = Array.isArray(d.rooms) ? d.rooms : (Array.isArray(d.room_ids) ? d.room_ids : []);
        const matchRoom = roomList.includes(roomB24.roomId) || roomList.includes(parentRoom.roomId);
        return matchRoom && dateStr >= d.from && dateStr <= d.to;
      });

      if (activeDiscount) {
        priceUsed = Number(
          activeDiscount.priceRaw !== undefined ? activeDiscount.priceRaw :
          activeDiscount.price !== undefined ? activeDiscount.price :
          activeDiscount.price_base !== undefined ? activeDiscount.price_base :
          activeDiscount.priceBase !== undefined ? activeDiscount.priceBase :
          activeDiscount.priceHuesped !== undefined ? activeDiscount.priceHuesped : 0
        );
        currentRateName = activeDiscount.label || activeDiscount.name || 'Tarifa Especial (Descuento)';
        currentIsDiscount = true;
      }
    }

    // 2. Reglas de Supabase con fecha explícita (tarifa especial o temporada con rango propio).
    //    Son excepciones puntuales; mandan sobre el precio de temporada.
    const ruleMatchesRoom = (rule: any) => rule.room_type_id === roomB24.roomId || rule.room_type_id === parentRoom.roomId;
    const currentSeason = getSeason(dateStr, seasonRanges);
    let currentSeasonTitle = 'Temporada Baja';
    if (currentSeason === 'media') currentSeasonTitle = 'Temporada Media';
    else if (currentSeason === 'media_alta') currentSeasonTitle = 'Temporada Media-Alta';
    else if (currentSeason === 'alta') currentSeasonTitle = 'Temporada Alta';

    if (priceUsed <= 0 && rulesList && Array.isArray(rulesList) && rulesList.length > 0) {
      const specialRule = rulesList.find(rule => 
        ruleMatchesRoom(rule) && 
        rule.rule_type === 'special' && 
        rule.start_date <= dateStr && 
        rule.end_date >= dateStr
      );

      const datedSeasonalRule = rulesList.find(rule => 
        ruleMatchesRoom(rule) && 
        rule.rule_type === 'seasonal' && 
        rule.start_date && 
        rule.end_date &&
        rule.start_date <= dateStr && 
        rule.end_date >= dateStr
      );

      if (specialRule) {
        priceUsed = Number(specialRule.price);
        currentRateName = specialRule.name || 'Tarifa Especial';
        currentIsDiscount = true;
      } else if (datedSeasonalRule) {
        priceUsed = Number(datedSeasonalRule.price);
        currentRateName = datedSeasonalRule.name || 'Temporada Estacional';
      }
    }

    // 2b. Precio de temporada que se edita en la pantalla de Precios (settings.season_base_prices).
    //     Es la FUENTE DE VERDAD: es lo que se envía a Beds24 al guardar, así que el recálculo debe usar lo mismo.
    if (priceUsed <= 0) {
      const editedSeasonPrice = Number(
        seasonBasePrices?.[parentRoom.roomId]?.[currentSeason] ??
        seasonBasePrices?.[roomB24.roomId]?.[currentSeason] ?? 0
      );
      if (editedSeasonPrice > 0) {
        priceUsed = editedSeasonPrice;
        currentRateName = currentSeasonTitle;
      }
    }

    // 2c. Respaldo: reglas de pricing_rules por nombre de temporada o tarifa base
    if (priceUsed <= 0 && rulesList && Array.isArray(rulesList) && rulesList.length > 0) {
      const namedSeasonalRule = rulesList.find(rule => 
        ruleMatchesRoom(rule) && 
        rule.rule_type === 'seasonal' && 
        (!rule.start_date || !rule.end_date) &&
        rule.name === currentSeasonTitle
      );

      const baseRule = rulesList.find(rule => 
        ruleMatchesRoom(rule) && 
        rule.rule_type === 'base'
      );

      if (namedSeasonalRule) {
        priceUsed = Number(namedSeasonalRule.price);
        currentRateName = namedSeasonalRule.name || 'Temporada Estacional';
      } else if (baseRule) {
        priceUsed = Number(baseRule.price);
        currentRateName = baseRule.name || 'Tarifa Base';
      }
    }

    // 3. Fallback a temporada configurada en seasonBasePrices o JAROJE_PRICES
    if (priceUsed <= 0) {
      const season = getSeason(dateStr, seasonRanges);
      let seasonTitle = 'Temporada Baja';
      if (season === 'media') seasonTitle = 'Temporada Media';
      else if (season === 'media_alta') seasonTitle = 'Temporada Media-Alta';
      else if (season === 'alta') seasonTitle = 'Temporada Alta';

      priceUsed = seasonBasePrices?.[parentRoom.roomId]?.[season] || 
                  seasonBasePrices?.[roomB24.roomId]?.[season] || 
                  JAROJE_PRICES[parentRoom.roomId]?.[season] || 
                  JAROJE_PRICES[roomB24.roomId]?.[season] || 
                  2000;
      currentRateName = seasonTitle;
    }

    if (!appliedRateName) {
      appliedRateName = currentRateName;
      isDiscount = currentIsDiscount;
    }

    const nightBase = Math.round(priceUsed * discountMult) + surchargePerNight;
    const nightTax = Math.round(nightBase * 0.19);
    const nightTotal = nightBase + nightTax;

    subtotalBaseStay += nightBase;
    subtotalTaxStay += nightTax;
    totalDirect += nightTotal;

    if (i === 0) {
      sampleBasePricePerNight = nightBase;
      sampleTaxPerNight = nightTax;
      sampleTotalPerNight = nightTotal;
    }
  }

  // Multiplicadores de canal
  let channelMultiplier = 1.0;
  let channelLabel = 'Directo (1.0x)';
  const channelLower = String(channel || '').toLowerCase();
  if (channelLower.includes('airbnb')) {
    channelMultiplier = otaMultipliers.airbnb || OTA_MULTIPLIERS.airbnb;
    channelLabel = `Airbnb (+${Math.round((channelMultiplier - 1) * 100)}%)`;
  } else if (channelLower.includes('booking')) {
    channelMultiplier = otaMultipliers.booking || OTA_MULTIPLIERS.booking;
    channelLabel = `Booking.com (+${Math.round((channelMultiplier - 1) * 100)}%)`;
  } else if (channelLower.includes('google')) {
    channelMultiplier = otaMultipliers.google || OTA_MULTIPLIERS.google;
    channelLabel = `Google Ads (+${Math.round((channelMultiplier - 1) * 100)}%)`;
  } else if (channelLower.includes('expedia')) {
    channelMultiplier = otaMultipliers.expedia || OTA_MULTIPLIERS.expedia;
    channelLabel = `Expedia (+${Math.round((channelMultiplier - 1) * 100)}%)`;
  }

  const isAirbnbChannel = channelLower.includes('airbnb');
  const isBookingChannel = channelLower.includes('booking');
  const isGoogleChannel = channelLower.includes('google');
  const isExpediaChannel = channelLower.includes('expedia');

  const airbnbTax = airbnbTaxFor(parentRoom.roomId);
  let finalTotal = totalDirect;
  if (isAirbnbChannel) {
    finalTotal = Math.round(subtotalBaseStay * (otaMultipliers.airbnb || OTA_MULTIPLIERS.airbnb) * airbnbTax);
  } else if (isBookingChannel) {
    finalTotal = Math.round(subtotalBaseStay * (otaMultipliers.booking || OTA_MULTIPLIERS.booking) * 1.19 * OTA_PROMO_FACTOR);
  } else if (isGoogleChannel) {
    finalTotal = Math.round(subtotalBaseStay * (otaMultipliers.google || OTA_MULTIPLIERS.google));
  } else if (isExpediaChannel) {
    finalTotal = Math.round(subtotalBaseStay * (otaMultipliers.expedia || OTA_MULTIPLIERS.expedia) * OTA_PROMO_FACTOR);
  } else if (channelMultiplier !== 1.0) {
    finalTotal = Math.round(totalDirect * channelMultiplier);
  }

  let summaryFormula = `${nights} ${nights === 1 ? 'noche' : 'noches'} × $${sampleTotalPerNight.toLocaleString('es-MX')} MXN`;
  if (isAirbnbChannel) {
    summaryFormula += ` × ${channelMultiplier} (Airbnb * ${channelMultiplier} MUL * ${airbnbTax} TAX) = $${finalTotal.toLocaleString('es-MX')} MXN`;
  } else if (isBookingChannel) {
    summaryFormula += ` × ${channelMultiplier} (Booking * ${channelMultiplier} MUL * 1.19 TAX - 10% Promoción) = $${finalTotal.toLocaleString('es-MX')} MXN`;
  } else if (isGoogleChannel) {
    summaryFormula += ` × ${channelMultiplier} (Google * ${channelMultiplier} MUL) = $${finalTotal.toLocaleString('es-MX')} MXN`;
  } else if (isExpediaChannel) {
    summaryFormula += ` × ${channelMultiplier} (Expedia * ${channelMultiplier} MUL - 10% Promoción) = $${finalTotal.toLocaleString('es-MX')} MXN`;
  } else if (channelMultiplier !== 1.0) {
    summaryFormula += ` × ${channelMultiplier} (${channelLabel}) = $${finalTotal.toLocaleString('es-MX')} MXN`;
  } else {
    summaryFormula += ` = $${finalTotal.toLocaleString('es-MX')} MXN`;
  }

  return {
    roomName,
    roomType: roomMeta?.nombre || `Habitación ${roomName}`,
    checkIn,
    checkOut,
    nights,
    rateName: appliedRateName || 'Tarifa Estándar',
    isDiscount,
    basePricePerNight: sampleBasePricePerNight,
    taxPerNight: sampleTaxPerNight,
    totalPerNight: sampleTotalPerNight,
    totalGuests,
    baseCapacity: capRules.base,
    extraGuests,
    extraGuestPricePerNight: extraGuestPrice,
    extraGuestsSurchargePerNight: surchargePerNight,
    longStayDiscountPercent,
    subtotalBaseStay,
    subtotalTaxStay,
    totalDirect,
    channel: channel || 'Directo',
    channelMultiplier,
    channelLabel,
    finalTotal,
    summaryFormula
  };
}

/**
 * Calcula el costo total de una estancia basado en la habitación física, fechas,
 * y reglas/temporadas (incluyendo impuesto 19% e huéspedes adicionales).
 */
export function getDirectTotalForStay(
  roomName: string, // ej. '102'
  checkIn: string,
  checkOut: string,
  rulesList?: any[],
  numAdults: number = 1,
  numChildren: number = 0,
  capacitySettings?: Record<string, any>,
  tempDiscounts?: any[],
  seasonBasePrices?: Record<string, any>,
  seasonRanges?: any[]
): number {
  const breakdown = getDirectStayBreakdown(
    roomName,
    checkIn,
    checkOut,
    rulesList,
    numAdults,
    numChildren,
    capacitySettings,
    tempDiscounts,
    seasonBasePrices,
    seasonRanges
  );
  return breakdown ? breakdown.totalDirect : 0;
}

/**
 * Retorna el desglose neto + comisión OTA para una reserva Airbnb/Booking.
 */
export function computeOtaSplit(
  totalAmount: number,
  channel: string,
  roomName: string,
  checkIn: string,
  checkOut: string,
  rulesList?: any[],
  numAdults: number = 1,
  numChildren: number = 0,
  deposit: number = 0,
  priceWithoutTax: boolean = false
): {
  isOTA: boolean;
  netRevenue: number;
  commission: number;
  taxesRetained: number;
  channelLabel: string;
} {
  const ch = (channel || '').toLowerCase();
  const isAirbnb = ch.includes('airbnb');
  const isBooking = ch.includes('booking');

  // Expedia NO se reparte: es "hotel collect" (el huésped paga al hotel el total, Expedia no retiene impuestos y cobra su comisión
  // aparte, con factura a fin de mes). Se registra como una reserva directa; el gasto de la comisión se anota al pagar la factura.
  if (isAirbnb || isBooking) {
    const channelLabel = isAirbnb ? 'Airbnb' : 'Booking.com';
    
    let netRevenue = totalAmount;
    let commission = 0;
    let taxesRetained = 0;

    if (isAirbnb && deposit > 0 && deposit < totalAmount) {
      netRevenue = deposit;
      commission = Number((totalAmount - deposit).toFixed(2));
      taxesRetained = 0;
    } else if (isBooking) {
      // Booking.com en México: Tarifa base sin impuestos (16% IVA + 3% ISH = 19%). Hay reservas cuyo precio ya es la
      // base (ver bookingPriceExcludesTax): no se les descuenta impuesto y el 3,1% va sobre la base más el 19%
      const roomRate = priceWithoutTax ? totalAmount : Number((totalAmount / 1.19).toFixed(2));
      const bookingBaseComm = roomRate * 0.18;
      const cardProcessing = (priceWithoutTax ? totalAmount * 1.19 : totalAmount) * 0.031;
      // +16% IVA sobre comisión y cargo por servicio de pagos (según factura mensual de Booking.com B.V.)
      // Sin impuestos en el precio se redondea antes del IVA, como en effectiveOtaCommission: así coinciden al centavo
      const fees = bookingBaseComm + cardProcessing;
      commission = Number(((priceWithoutTax ? Math.round(fees * 100) / 100 : fees) * 1.16).toFixed(2));
      // Booking deposita lo que paga el huésped menos sus cargos y la retención (12% de la tarifa), no menos todo el 19%
      taxesRetained = priceWithoutTax ? 0 : Number(((totalAmount / 1.19) * BOOKING_RETENTION_RATE).toFixed(2));
      netRevenue = Number((totalAmount - commission - taxesRetained).toFixed(2));
    } else {
      // Airbnb sin sus cifras (reservas anotadas a mano): proporciones reales de 76 reservas que sí las traen. Del total,
      // Airbnb deposita el 70,61 % y cobra el 15,34 % de comisión (71,80 % y 15,59 % en la Habitación Doble, 301 a 306);
      // el resto son impuestos retenidos. Las tres partes suman siempre el total.
      const isDouble = /doble|\b30[1-6]\b/i.test(roomName || '');
      netRevenue = Number((totalAmount * (isDouble ? 0.718 : 0.7061)).toFixed(2));
      commission = Number((totalAmount * (isDouble ? 0.1559 : 0.1534)).toFixed(2));
      taxesRetained = Number((totalAmount - netRevenue - commission).toFixed(2));
    }

    return {
      isOTA: true,
      netRevenue,
      commission,
      taxesRetained,
      channelLabel
    };
  }

  return { isOTA: false, netRevenue: totalAmount, commission: 0, taxesRetained: 0, channelLabel: '' };
}

/**
 * Detecta si un teléfono es ficticio, dummy o inválido (común en OTAs como Expedia o Booking.com)
 */
export function isDummyOrInvalidPhone(
  phone?: string | null,
  rawContext?: string | null,
  channel?: string | null
): boolean {
  if (!phone) return true;
  const digits = String(phone).replace(/\D/g, '');
  if (digits.length < 8) return true;
  if (/^(\d)\1+$/.test(digits)) return true; // ej: 11111111111, 0000000000, 9999999999
  if (digits === '1234567890' || digits === '0123456789' || digits === '9876543210') return true;
  if (isVirtualPhone(phone)) return true; // Intermediario de una OTA (ver virtual-phone.ts)

  // Si se provee contexto (apiMessage, notes, comments), verificar si coincide con Room Reservation Id
  if (rawContext) {
    const match = String(rawContext).match(/Room\s*R?servation\s*Id:\s*(\d+)/i);
    if (match && match[1] && (digits === match[1] || digits.endsWith(match[1]))) {
      return true;
    }
  }

  // Booking.com inyecta Room Reservation IDs (10 dígitos empezando usualmente por 63-67) con prefijo de país (ej: 16617041257, 526615795904)
  const ch = String(channel || '').toLowerCase();
  if (ch.includes('booking') && /^(?:1|52|34|44|33|39|49)?(6[3-7]\d{8})$/.test(digits)) {
    return true;
  }

  return false;
}

/**
 * Extrae y normaliza las habitaciones listadas en la etiqueta de grupo de las notas:
 * Ej: "(Grupo: Habs 105, 204, 304)" -> ["105", "204", "304"]
 */
export function extractGroupRoomsFromNotes(notes: string | null | undefined): string[] | null {
  if (!notes) return null;
  const match = notes.match(/\(Grupo:\s*(?:Habs?\s*)?([^\)]+)\)/i);
  if (match && match[1]) {
    const rooms = match[1]
      .split(/[\s,]+/)
      .map(r => r.replace(/[^0-9a-zA-Z]/g, '').trim())
      .filter(Boolean);
    return rooms.length > 0 ? rooms : null;
  }
  return null;
}

/**
 * Determina con alta precisión y de forma infalible si dos reservaciones pertenecen al MISMO grupo.
 * Evita mezclar reservas independientes mientras garantiza que las reservas grupales permanezcan
 * consolidadas incluso tras cancelaciones, reasignaciones o actualizaciones parciales.
 */
export function areBookingsInSameGroup(a: any, b: any): boolean {
  if (!a || !b) return false;
  const aIdStr = String(a.id || '');
  const bIdStr = String(b.id || '');
  if (aIdStr && bIdStr && aIdStr === bIdStr) return false;

  // 1. REGLA DE CANCELACIÓN: Nunca mezclar reservas activas con canceladas
  const aCancelled = a.status === 'cancelled' || String(a.status) === '0';
  const bCancelled = b.status === 'cancelled' || String(b.status) === '0';
  if (aCancelled !== bCancelled) return false;

  // 2. REGLA DE FECHAS: Check-in y check-out deben coincidir exactamente
  const aIn = a.check_in || a.arrival;
  const aOut = a.check_out || a.departure;
  const bIn = b.check_in || b.arrival;
  const bOut = b.check_out || b.departure;
  if (!aIn || !bIn || aIn !== bIn || aOut !== bOut) return false;

  // 3. REGLA DE CANAL: Mismo canal (Directo no se mezcla con Booking/Airbnb)
  const aCh = String(a.channel || '').toLowerCase().trim();
  const bCh = String(b.channel || '').toLowerCase().trim();
  if (aCh !== bCh) return false;

  // 4. REGLA DE HABITACIÓN DISTINTA: No pueden ser la misma habitación física
  const cleanRoomNumber = (r: any) => {
    const raw = String(r?.room || r?.room_name || r?.roomName || '');
    const numMatch = raw.match(/\(([^)]+)\)/) || raw.match(/\b([1-5]\d{2}|\d{3})\b/);
    return numMatch ? (numMatch[1] || numMatch[0]).toLowerCase().trim() : raw.toLowerCase().trim();
  };
  const aRoomNum = cleanRoomNumber(a);
  const bRoomNum = cleanRoomNumber(b);
  if (aRoomNum && bRoomNum && aRoomNum === bRoomNum) return false;

  // 5. MASTER ID (Beds24 / Supabase)
  const aMasterId = a.master_id ? String(a.master_id) : (a.masterId ? String(a.masterId) : null);
  const bMasterId = b.master_id ? String(b.master_id) : (b.masterId ? String(b.masterId) : null);
  if (aMasterId && bMasterId && aMasterId === bMasterId) {
    return true;
  }
  if (aMasterId && (bIdStr === aMasterId)) return true;
  if (bMasterId && (aIdStr === bMasterId)) return true;

  // 6. ETIQUETA EXPLÍCITA DE GRUPO EN NOTAS / OBSERVACIONES
  const aNotes = a.notes || a.comments || a.info || '';
  const bNotes = b.notes || b.comments || b.info || '';
  const aRooms = extractGroupRoomsFromNotes(aNotes);
  const bRooms = extractGroupRoomsFromNotes(bNotes);

  if (aRooms && bRooms) {
    const aRoomsSorted = [...aRooms].sort().join(',');
    const bRoomsSorted = [...bRooms].sort().join(',');
    if (aRoomsSorted === bRoomsSorted) return true;
    if (aRooms.some(r => bRooms.includes(r))) return true;
  }
  if (aRooms && bRoomNum && aRooms.includes(bRoomNum)) return true;
  if (bRooms && aRoomNum && bRooms.includes(aRoomNum)) return true;

  // 7. CRITERIO PRINCIPAL DE GRUPO: Mismo titular y mismo teléfono
  const cleanStr = (s: any) => String(s || '').toLowerCase().trim().replace(/\s+/g, ' ');
  const aName = cleanStr(a.guest_name || `${a.firstName || ''} ${a.lastName || ''}`);
  const bName = cleanStr(b.guest_name || `${b.firstName || ''} ${b.lastName || ''}`);

  if (aName && bName && aName.length >= 3 && aName === bName) {
    // Si ambos tienen teléfono registrado, verificar que no sean teléfonos completamente diferentes
    const cleanDigits = (p: any) => String(p || '').replace(/\D/g, '');
    const aDigits = cleanDigits(a.guest_phone || a.phone || a.mobile || '');
    const bDigits = cleanDigits(b.guest_phone || b.phone || b.mobile || '');
    
    if (aDigits && bDigits && aDigits.length >= 7 && bDigits.length >= 7) {
      if (aDigits !== bDigits && !aDigits.endsWith(bDigits) && !bDigits.endsWith(aDigits)) {
        return false;
      }
    }
    return true;
  }

  return false;
}

/**
 * Detecta si una reservación grupal tiene el número de huéspedes replicado en cada habitación,
 * y de ser así, distribuye los huéspedes de manera proporcional entre las habitaciones del grupo.
 */
export function detectAndAdjustGroupGuests(
  members: any[],
  customSettings?: any
): {
  isReplicated: boolean;
  members: any[];
  groupTotalAdults: number;
  groupTotalChildren: number;
} {
  if (!members || members.length <= 1) {
    return {
      isReplicated: false,
      members: (members || []).map(m => ({
        ...m,
        display_num_adult: Number(m.num_adult || m.numAdult || 1),
        display_num_child: Number(m.num_child || m.numChild || 0)
      })),
      groupTotalAdults: (members || []).reduce((sum, m) => sum + Number(m.num_adult || m.numAdult || 1), 0),
      groupTotalChildren: (members || []).reduce((sum, m) => sum + Number(m.num_child || m.numChild || 0), 0)
    };
  }

  const counts = members.map(m => Number(m.num_adult || m.numAdult || 1));
  const uniqueCounts = [...new Set(counts)];
  
  let isReplicated = false;
  const commonValue = counts[0];
  
  if (uniqueCounts.length === 1 && commonValue > 1) {
    const hasExceeded = members.some(m => {
      const roomKey = m.room_name || m.roomName || m.room || '';
      const max = getCapacityRules(roomKey, customSettings).max;
      return commonValue > max;
    });
    if (hasExceeded) {
      isReplicated = true;
    }
  }

  if (isReplicated) {
    const groupTotalAdults = commonValue;
    const groupTotalChildren = Number(members[0].num_child || members[0].numChild || 0);
    
    const roomCaps = members.map(m => {
      const roomKey = m.room_name || m.roomName || m.room || '';
      return getCapacityRules(roomKey, customSettings);
    });
    const totalMaxCap = roomCaps.reduce((sum, c) => sum + c.max, 0);
    
    let distributedMembers: any[] = [];
    if (groupTotalAdults >= totalMaxCap) {
      distributedMembers = members.map((m, idx) => {
        const cap = roomCaps[idx];
        return {
          ...m,
          display_num_adult: cap.max,
          display_num_child: 0,
          is_replicated_estimate: true
        };
      });
    } else {
      let remaining = groupTotalAdults;
      const allocated = members.map(() => 0);
      
      for (let i = 0; i < members.length; i++) {
        const base = roomCaps[i].base;
        const take = Math.min(base, remaining);
        allocated[i] = take;
        remaining -= take;
      }
      
      if (remaining > 0) {
        for (let i = 0; i < members.length; i++) {
          const max = roomCaps[i].max;
          const current = allocated[i];
          const take = Math.min(max - current, remaining);
          allocated[i] += take;
          remaining -= take;
        }
      }
      
      if (remaining > 0) {
        allocated[0] += remaining;
      }
      
      distributedMembers = members.map((m, idx) => {
        return {
          ...m,
          display_num_adult: allocated[idx],
          display_num_child: 0,
          is_replicated_estimate: true
        };
      });
    }
    
    return {
      isReplicated: true,
      members: distributedMembers,
      groupTotalAdults,
      groupTotalChildren
    };
  }
  
  return {
    isReplicated: false,
    members: members.map(m => ({
      ...m,
      display_num_adult: Number(m.num_adult || m.numAdult || 1),
      display_num_child: Number(m.num_child || m.numChild || 0)
    })),
    groupTotalAdults: counts.reduce((sum, c) => sum + c, 0),
    groupTotalChildren: members.reduce((sum, m) => sum + Number(m.num_child || m.numChild || 0), 0)
  };
}
