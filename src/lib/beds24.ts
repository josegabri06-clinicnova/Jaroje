// Solo servidor: las pantallas importan las reglas sin servidor de beds24-pure.ts
import 'server-only';
import { supabaseAdmin as supabase } from './supabase-admin';
import { normalizePhone } from '@/lib/phone';
import { maskPhone } from '@/lib/log-mask';
import { trackBeds24, beds24FetchTracked } from '@/lib/beds24-credits';
import { mapBeds24Status } from '@/lib/beds24-status';
import { toReservationRow, MIRROR_SYNC_KEY } from '@/lib/beds24-row';
import { protectOtaContacts } from '@/lib/guest-phone-guard';
import { OTA_MULTIPLIERS, OTA_PROMO_FACTOR, airbnbTaxFor } from '@/lib/ota-multipliers';
import { hasPhoneExtension, isVirtualPhone } from '@/lib/virtual-phone';
import { getSeason, JAROJE_PRICES, getParentMapping, areBookingsInSameGroup, detectAndAdjustGroupGuests, getDirectTotalForStay, getBeds24RoomIdAndUnit, getRoomMetadata, getUnitName, getCapacityRules, isDummyOrInvalidPhone, isDummyOrInvalidEmail, cleanGuestEmail } from '@/lib/beds24-pure';
// Las pantallas importan estas funciones de beds24-pure.ts; se reexportan aquí para no tocar a quienes ya las usan desde el servidor.
export { JAROJE_PRICES, JAROJE_CATALOG, getUnitName, getBeds24RoomIdAndUnit, getParentMapping, getSeason, getRoomMetadata, getGroupExtraGuestFee, getCapacityRules, getDirectStayBreakdown, getDirectTotalForStay, computeOtaSplit, isDummyOrInvalidPhone, isDummyOrInvalidEmail, cleanGuestEmail, extractGroupRoomsFromNotes, areBookingsInSameGroup, detectAndAdjustGroupGuests } from '@/lib/beds24-pure';
export type { DirectStayBreakdown } from '@/lib/beds24-pure';

// Resolver el ID de habitación hijo específico de Beds24 a partir del ID padre y el unitId
export function getChildRoomId(parentId: string | null | undefined, unitId: string | null | undefined): string | null {
  const pId = String(parentId || '');
  const uId = String(unitId || '1');

  const parentToChild: Record<string, Record<string, string>> = {
    // --- 101 a 107 -> Padre: 679092 ---
    '679092': {
      '1': '685321', '2': '685322', '3': '685323', '4': '685324', '5': '685325', '6': '685326', '7': '685327'
    },
    // --- 201 a 206 -> Padre: 679091 ---
    '679091': {
      '1': '685312', '2': '685318', '3': '685314', '4': '685315', '5': '685316', '6': '685317'
    },
    // --- 301 a 306 -> Padre: 679077 ---
    '679077': {
      '1': '685531', '2': '685532', '3': '685533', '4': '685534', '5': '685535', '6': '685536'
    },
    // --- 401 -> Padre: 679093 ---
    '679093': {
      '1': '679008'
    },
    // --- 402 -> Padre: 679087 ---
    '679087': {
      '1': '679087'
    },
    // --- 500 -> Padre: 685542 ---
    '685542': {
      '1': '685542', '2': '685542', '3': '685542', '4': '685542', '5': '685542', '6': '685542', '7': '685542', '8': '685542'
    },
    // --- 600 -> Padre: 685543 ---
    '685543': {
      '1': '685543', '2': '685543', '3': '685543', '4': '685543', '5': '685543', '6': '685543', '7': '685543'
    }
  };

  return parentToChild[pId]?.[uId] || null;
}

export function getAllChildRoomIds(parentId: string | null | undefined): string[] {
  const pId = String(parentId || '');
  if (!pId) return [];
  const parentToChild: Record<string, Record<string, string>> = {
    '679092': {
      '1': '685321', '2': '685322', '3': '685323', '4': '685324', '5': '685325', '6': '685326', '7': '685327'
    },
    '679091': {
      '1': '685312', '2': '685318', '3': '685314', '4': '685315', '5': '685316', '6': '685317'
    },
    '679077': {
      '1': '685531', '2': '685532', '3': '685533', '4': '685534', '5': '685535', '6': '685536'
    },
    '679093': {
      '1': '679008'
    },
    '679087': {
      '1': '679087'
    },
    '685542': {
      '1': '685542', '2': '685542', '3': '685542', '4': '685542', '5': '685542', '6': '685542', '7': '685542', '8': '685542'
    },
    '685543': {
      '1': '685543', '2': '685543', '3': '685543', '4': '685543', '5': '685543', '6': '685543', '7': '685543'
    }
  };
  const mapping = parentToChild[pId];
  if (!mapping) return [pId];
  return Array.from(new Set(Object.values(mapping)));
}

// Descuento por longitud de estancia (Length of Stay) en Beds24
export function getLengthOfStayMultiplier(nights: number, customDiscounts?: { nights7?: number; nights15?: number; nights30?: number }): number {
  const d7 = customDiscounts?.nights7 !== undefined ? (1 - customDiscounts.nights7 / 100) : 0.85;
  const d15 = customDiscounts?.nights15 !== undefined ? (1 - customDiscounts.nights15 / 100) : 0.75;
  const d30 = customDiscounts?.nights30 !== undefined ? (1 - customDiscounts.nights30 / 100) : 0.60;

  if (nights >= 30) return d30;
  if (nights >= 15) return d15;
  if (nights >= 7) return d7;
  return 1.00;                   // Sin descuento (1-6 noches)
}

/**
 * Precio por noche que paga el cliente en el portal de venta (canal Directo): tarifa base de Beds24 con el descuento por
 * estancia larga (15% desde 7 noches, 25% desde 15, 40% desde 30) más IVA 16% + ISH 3%. Es la misma cuenta que hace
 * "Nueva reserva" en la webapp (nueva/page.tsx). Los tramos son fijos a propósito: así el portal y la webapp nunca divergen.
 * La cotización, el aviso y el cobro final usan esta única función.
 */
export function getPublicNightlyPrice(basePricePerNight: number, nights: number): number {
  return Math.round(basePricePerNight * getLengthOfStayMultiplier(nights) * 1.19);
}

// Modificador por canal
export function getChannelMultiplier(
  referer: string, 
  customMultipliers?: { airbnb?: number; booking?: number; google?: number; expedia?: number; directo?: number }
): number {
  const r = String(referer || '').toLowerCase();
  const multAirbnb = customMultipliers?.airbnb !== undefined ? customMultipliers.airbnb : OTA_MULTIPLIERS.airbnb;
  const multBooking = customMultipliers?.booking !== undefined ? customMultipliers.booking : OTA_MULTIPLIERS.booking;
  const multGoogle = customMultipliers?.google !== undefined ? customMultipliers.google : OTA_MULTIPLIERS.google;
  const multExpedia = customMultipliers?.expedia !== undefined ? customMultipliers.expedia : OTA_MULTIPLIERS.expedia;
  const multDirecto = customMultipliers?.directo !== undefined ? customMultipliers.directo : 1.00;

  if (r.includes('airbnb')) return multAirbnb;
  if (r.includes('booking')) return multBooking;
  if (r.includes('google')) return multGoogle;
  if (r.includes('expedia')) return multExpedia;
  return multDirecto; // Directo / WhatsApp / API
}

// Calcular precio real estimado
export function getRealPrice(
  roomId: string | null | undefined, 
  dateStr: string | null | undefined, 
  referer: string,
  beds24RatesMap?: Record<string, Record<string, number>>,
  unitId?: string | null | undefined,
  dynamicSettings?: any
): number {
  let id = String(roomId || '');

  // Habitación 500 (roomId 685542, unitId 1): 50% de la tarifa dinámica de la Habitación Doble (679077)
  if (id === '685542' && String(unitId || '') === '1') {
    // Intentar obtener el 50% de la tarifa dinámica de la doble
    if (beds24RatesMap && dateStr) {
      const doubleRates = beds24RatesMap['679077'] || {};
      const doubleRate = doubleRates[dateStr] || 0;
      if (doubleRate > 0) {
        return Math.ceil(doubleRate * 0.5 * 100) / 100;
      }
      // Buscar en las habitaciones doble hijas (685531-685536)
      const dobleIds = ['685531','685532','685533','685534','685535','685536'];
      for (const did of dobleIds) {
        if (beds24RatesMap[did] && beds24RatesMap[did][dateStr]) {
          return Math.ceil(beds24RatesMap[did][dateStr] * 0.5 * 100) / 100;
        }
      }
    }
    // Fallback estático: 50% del precio estático de la doble según temporada
    const season = getSeason(dateStr);
    const doublePrices = JAROJE_PRICES['679077'];
    if (doublePrices) {
      return Math.ceil(doublePrices[season] * 0.5 * 100) / 100;
    }
    return 1000; // fallback absoluto
  }

  // Mapear 685542 (Apartamentos Nuevos 501-507) a 679077 (Habitación Doble)
  if (id === '685542') {
    id = '679077';
  }

  // Mapear 685543 (Condominios 601-607) a 679091 (Apartamento 2 dormitorios)
  if (id === '685543') {
    id = '679091';
  }

  // Si nos pasan un ID padre y un unitId, intentar resolver al ID hijo específico
  if (unitId) {
    const childId = getChildRoomId(id, unitId);
    if (childId) {
      id = childId;
    }
  }
  
  // 1. Intentar obtener tarifa dinámica de Beds24
  if (beds24RatesMap && dateStr && beds24RatesMap[id] && beds24RatesMap[id][dateStr]) {
    const dynamicPrice = beds24RatesMap[id][dateStr];
    const parentMapping = getParentMapping(id, unitId);
    const parentId = parentMapping.roomId;
    const customMultipliers = dynamicSettings?.[parentId]?.multipliers || dynamicSettings?.[id]?.multipliers;
    const multiplier = getChannelMultiplier(referer, customMultipliers);
    return Math.ceil(dynamicPrice * multiplier * 100) / 100;
  }

  // Si no se encuentra tarifa en el ID de la unidad hijo, intentar buscar en el ID del padre
  if (beds24RatesMap && dateStr) {
    const parentMapping = getParentMapping(id, unitId);
    const parentId = parentMapping.roomId;
    if (parentId !== id && beds24RatesMap[parentId] && beds24RatesMap[parentId][dateStr]) {
      const dynamicPrice = beds24RatesMap[parentId][dateStr];
      const customMultipliers = dynamicSettings?.[parentId]?.multipliers;
      const multiplier = getChannelMultiplier(referer, customMultipliers);
      return Math.ceil(dynamicPrice * multiplier * 100) / 100;
    }
  }

  // 2. Fallback al catálogo estático si no hay tarifa dinámica o falla la conexión
  const prices = JAROJE_PRICES[id];
  if (!prices) {
    // Si es un ID de unidad hijo y no tiene precio estático propio, usar el del padre
    const parentMapping = getParentMapping(id, unitId);
    const parentPrices = JAROJE_PRICES[parentMapping.roomId];
    if (parentPrices) {
      const season = getSeason(dateStr);
      const base = parentPrices[season];
      const customMultipliers = dynamicSettings?.[parentMapping.roomId]?.multipliers;
      const multiplier = getChannelMultiplier(referer, customMultipliers);
      return Math.ceil(base * multiplier * 100) / 100;
    }
    return 2000;
  }
  const season = getSeason(dateStr);
  const base = prices[season];
  const customMultipliers = dynamicSettings?.[id]?.multipliers;
  const multiplier = getChannelMultiplier(referer, customMultipliers);
  return Math.ceil(base * multiplier * 100) / 100;
}

// ─── TOKEN CACHE (en memoria, previene race conditions en serverless) ────────
// En Vercel cada función serverless tiene su propia instancia,
// pero dentro de la MISMA instancia esto evita llamadas simultáneas.
let _cachedToken: string | null = null;
let _cachedTokenExpiry: number = 0; // timestamp en ms
let _refreshPromise: Promise<string> | null = null; // mutex de refresh

// Auto-refresh del token de autenticación Beds24 con persistencia en Supabase
export async function getBeds24Token(force: boolean = false): Promise<string> {
  // Si ya tenemos un refresh en curso, esperar a que termine (previene race conditions)
  if (_refreshPromise) {
    return _refreshPromise;
  }

  // Si el token en caché sigue válido (con 5 min de margen), devolverlo directamente
  const now = Date.now();
  if (!force && _cachedToken && _cachedTokenExpiry > now + 5 * 60 * 1000) {
    return _cachedToken;
  }

  // Iniciar refresh (con mutex para evitar llamadas paralelas)
  _refreshPromise = _doRefresh(force).finally(() => {
    _refreshPromise = null;
  });
  return _refreshPromise;
}

async function _doRefresh(force: boolean = false): Promise<string> {
  let tempToken: string | null = null;
  let refreshToken: string | null = null;

  // 1. Leer tokens desde Supabase
  try {
    const { data, error } = await supabase
      .from('beds24_auth')
      .select('temp_token, refresh_token, updated_at')
      .eq('id', 1)
      .single();

    if (!error && data) {
      tempToken = data.temp_token;
      refreshToken = data.refresh_token;

      // Si el token en DB fue actualizado en los últimos 20 minutos, probablemente sigue válido
      // (los tokens de Beds24 duran típicamente 24h, pero el timestamp nos da un hint)
      if (!force && tempToken && data.updated_at) {
        const updatedAt = new Date(data.updated_at).getTime();
        const minutesSinceUpdate = (Date.now() - updatedAt) / (1000 * 60);
        // Los tokens de Beds24 duran 24h. Si tiene menos de 20h de antigüedad, usarlo directamente
        // sin llamar al endpoint de refresh (el refresh token también puede caducar).
        if (minutesSinceUpdate < 20 * 60) {
          _cachedToken = tempToken;
          // Calcular cuánto tiempo queda (máx 23h desde la actualización)
          const remainingMs = Math.max(0, (23 * 60 - minutesSinceUpdate) * 60 * 1000);
          _cachedTokenExpiry = Date.now() + remainingMs;
          console.log(`[Beds24 Auth] Token de Supabase válido (actualizado hace ${Math.round(minutesSinceUpdate)} min)`);
          return tempToken;
        }
        console.log(`[Beds24 Auth] Token de Supabase tiene ${Math.round(minutesSinceUpdate / 60)}h — intentando refrescar.`);
      }
    }
  } catch (err) {
    console.error('[Beds24 Auth] Error al leer tokens de Supabase:', err);
  }

  if (!refreshToken) {
    throw new Error('TOKEN_EXPIRED');
  }

  // 3. Refrescar el token usando el refreshToken
  console.log('[Beds24 Auth] Solicitando nuevo token a Beds24...');
  let refreshRes = await fetch('https://api.beds24.com/v2/authentication/token', {
    method: 'GET',
    headers: { 'refreshToken': refreshToken },
    cache: 'no-store'
  });

  if (!refreshRes.ok) {
    const errText = await refreshRes.text().catch(() => String(refreshRes.status));
    console.error(`[Beds24 Auth] Refresh falló ${refreshRes.status}: ${errText}`);
    
    if (refreshRes.status === 401 || refreshRes.status === 403) {
      // Concurrencia en serverless: un contenedor paralelo podría haber refrescado ya el token.
      // Esperamos un momento y re-verificamos Supabase antes de lanzar error definitivo.
      console.log('[Beds24 Auth] 401/403 detectado, verificando si otro proceso ya renovó el token...');
      await new Promise(resolve => setTimeout(resolve, 500 + Math.random() * 1000));
      
      try {
        const { data: dbCheck, error: dbError } = await supabase
          .from('beds24_auth')
          .select('temp_token, refresh_token, updated_at')
          .eq('id', 1)
          .single();
          
        if (!dbError && dbCheck && dbCheck.updated_at) {
          const updatedAt = new Date(dbCheck.updated_at).getTime();
          const minutesSinceUpdate = (Date.now() - updatedAt) / (1000 * 60);
          
          if (minutesSinceUpdate < 5) {
            console.log(`[Beds24 Auth] ✅ Concurrencia resuelta: otro proceso renovó el token hace ${Math.round(minutesSinceUpdate * 60)}s.`);
            _cachedToken = dbCheck.temp_token;
            _cachedTokenExpiry = Date.now() + 23 * 60 * 60 * 1000;
            if (dbCheck.temp_token) {
              return dbCheck.temp_token;
            }
          }
        }
      } catch (checkErr) {
        console.error('[Beds24 Auth] Error al re-verificar tokens de Supabase:', checkErr);
      }
      
      throw new Error('REFRESH_TOKEN_EXPIRED');
    }
    throw new Error('TOKEN_EXPIRED');
  }

  const refreshData = await refreshRes.json();

  if (!refreshData.token) {
    console.error('[Beds24 Auth] Refresh no devolvió token:', JSON.stringify(refreshData));
    if (refreshData.error || refreshData.message?.toLowerCase().includes('expired')) {
      throw new Error('REFRESH_TOKEN_EXPIRED');
    }
    throw new Error('TOKEN_EXPIRED');
  }

  const newTempToken = refreshData.token as string;
  const newRefreshToken = (refreshData.refreshToken || refreshData.refresh_token || refreshToken) as string;

  console.log('[Beds24 Auth] ✅ Token refrescado exitosamente.');

  // 4. Guardar en Supabase inmediatamente
  try {
    const { error: upsertError } = await supabase
      .from('beds24_auth')
      .upsert({
        id: 1,
        temp_token: newTempToken,
        refresh_token: newRefreshToken,
        updated_at: new Date().toISOString()
      });

    if (upsertError) {
      console.error('[Beds24 Auth] Error al guardar en Supabase:', upsertError.message);
    } else {
      console.log('[Beds24 Auth] Tokens guardados en Supabase.');
    }
  } catch (err) {
    console.error('[Beds24 Auth] Excepción al guardar en Supabase:', err);
  }

  // 5. Actualizar caché en memoria (válido 23 horas para tokens de Beds24 que duran 24h)
  _cachedToken = newTempToken;
  _cachedTokenExpiry = Date.now() + 23 * 60 * 60 * 1000;

  // Guardado local en caché de memoria del proceso

  return newTempToken;
}


// Obtener todas las reservas de Beds24 consumiendo su paginación de forma iterativa y segura (SaaS B2B)
export async function fetchAllRawBeds24Bookings(arrivalFrom: string, arrivalTo: string, includeCancelled: boolean = false, includeInvoiceItems: boolean = true, origin: string = 'sin-etiqueta', onlyActive: boolean = false): Promise<any[]> {
  let beds24Token = await getBeds24Token();
  // Medición de créditos (solo registra; ver beds24-credits.ts): una fila por listado completo, con todas sus páginas
  const tracker = trackBeds24(origin, 'listado', {
    desde: arrivalFrom, hasta: arrivalTo, dias: Math.round((Date.parse(arrivalTo) - Date.parse(arrivalFrom)) / 86_400_000),
    con_facturas: includeInvoiceItems, con_canceladas: includeCancelled,
  });

  const doFetchAttempt = async (token: string) => {
    const fetchPage = async (apiUrl: string) => {
      let bookings: any[] = [];
      let url = apiUrl;
      let hasNextPage = true;

      while (hasNextPage) {
        let res = await fetch(url, {
          method: 'GET',
          headers: { 'token': token, 'Content-Type': 'application/json' },
          cache: 'no-store'
        });
        tracker.add(res);

        if (res.status === 429) {
          console.warn('[Beds24 GET] Rate limit (429) detectado. Reintentando en 2.5 segundos...');
          await new Promise(r => setTimeout(r, 2500));
          res = await fetch(url, {
            method: 'GET',
            headers: { 'token': token, 'Content-Type': 'application/json' },
            cache: 'no-store'
          });
          tracker.add(res);
        }

        if (res.status === 401 || res.status === 403) {
          throw new Error('TOKEN_EXPIRED');
        }

        if (!res.ok) {
          throw new Error(`Error BEDS24 ${res.status}: ${await res.text()}`);
        }

        const dataB24 = await res.json();
        if (dataB24.data && Array.isArray(dataB24.data)) {
          bookings = bookings.concat(dataB24.data);
        }

        // Seguir el enlace de la siguiente página si existe
        if (dataB24.pages && dataB24.pages.nextPageExists && dataB24.pages.nextPageLink) {
          url = dataB24.pages.nextPageLink;
          if (url.startsWith('/')) {
            url = `https://api.beds24.com${url}`;
          }
        } else {
          hasNextPage = false;
        }
      }
      return bookings;
    };

    const baseUrl = `https://api.beds24.com/v2/bookings?arrivalFrom=${arrivalFrom}&arrivalTo=${arrivalTo}&limit=99${includeInvoiceItems ? '&includeInvoiceItems=true' : ''}`;
    if (includeCancelled) {
      // Llamadas en paralelo con tolerancia a fallos
      const [activeBookings, cancelledBookings] = await Promise.all([
        fetchPage(baseUrl).catch(err => {
          console.error("[Beds24 API] Fallo al obtener activas:", err);
          throw err;
        }),
        fetchPage(`${baseUrl}&status=cancelled`).catch(err => {
          console.warn("[Beds24 API] Fallo silencioso al obtener canceladas:", err);
          return [];
        })
      ]);

      const combined = [...activeBookings];
      const activeIds = new Set(activeBookings.map(b => String(b.id)));
      cancelledBookings.forEach(b => {
        if (!activeIds.has(String(b.id))) {
          combined.push(b);
        }
      });
      return combined;
    } else if (onlyActive) {
      // Solo reservas activas: sin la segunda cadena de peticiones para las canceladas del último mes (ahorra créditos).
      // Para quien solo necesita saber qué habitaciones están ocupadas (búsquedas públicas), las canceladas no cuentan.
      return await fetchPage(baseUrl).catch(err => {
        console.error("[Beds24 API] Fallo al obtener activas:", err);
        throw err;
      });
    } else {
      const oneMonthAgoIso = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString().split('.')[0] + 'Z';
      const [activeBookings, recentCancelledBookings] = await Promise.all([
        fetchPage(baseUrl).catch(err => {
          console.error("[Beds24 API] Fallo al obtener activas:", err);
          throw err;
        }),
        fetchPage(`${baseUrl}&status=cancelled&modifiedFrom=${oneMonthAgoIso}`).catch(err => {
          console.warn("[Beds24 API] Fallo silencioso al obtener canceladas del último mes:", err);
          return [];
        })
      ]);

      const combined = [...activeBookings];
      const activeIds = new Set(activeBookings.map(b => String(b.id)));
      recentCancelledBookings.forEach(b => {
        if (!activeIds.has(String(b.id))) {
          combined.push(b);
        }
      });
      return combined;
    }
  };

  try {
    return await doFetchAttempt(beds24Token);
  } catch (err: any) {
    if (err.message === 'TOKEN_EXPIRED') {
      console.warn('[Beds24 API] Token expirado detectado en fetch. Intentando autorefresco forzado de token...');
      beds24Token = await getBeds24Token(true);
      return await doFetchAttempt(beds24Token);
    }
    throw err;
  } finally {
    await tracker.flush();
  }
}

// Obtener mapa de tarifas diarias desde Beds24 API v2 (para el rango de fechas solicitado)
export async function fetchBeds24RatesMap(
  token: string, 
  fromDateStr: string, 
  toDateStr: string,
  origin: string = 'sin-etiqueta'
): Promise<Record<string, Record<string, number>>> {
  const ratesMap: Record<string, Record<string, number>> = {};
  const tracker = trackBeds24(origin, 'tarifas', { desde: fromDateStr, hasta: toDateStr });
  try {
    const res = await fetch(`https://api.beds24.com/v2/inventory/rooms/calendar?from=${fromDateStr}&to=${toDateStr}&includePrices=true`, {
      method: 'GET',
      headers: { 'token': token },
      cache: 'no-store'
    });
    tracker.add(res);
    if (!res.ok) {
      console.warn(`[Beds24 Rates] API responded with status ${res.status}`);
      return ratesMap;
    }
    const json = await res.json();
    const calData: any[] = Array.isArray(json) ? json : (json.data || []);

    calData.forEach((roomItem: any) => {
      const roomId = String(roomItem.roomId);
      ratesMap[roomId] = {};
      if (Array.isArray(roomItem.calendar)) {
        roomItem.calendar.forEach((range: any) => {
          const dailyPrice = range.price1 || range.price || 0;
          if (dailyPrice > 0 && range.from && range.to) {
            // En UTC (no en la hora local del servidor): con la hora local las fechas se corrían un día en servidores fuera de UTC
            const start = new Date(range.from + 'T00:00:00Z');
            const end = new Date(range.to + 'T00:00:00Z');
            if (!isNaN(start.getTime()) && !isNaN(end.getTime())) {
              const current = new Date(start);
              while (current <= end) {
                const dateStr = current.toISOString().split('T')[0];
                ratesMap[roomId][dateStr] = Number(dailyPrice);
                current.setUTCDate(current.getUTCDate() + 1);
              }
            }
          }
        });
      }
    });
  } catch (err: any) {
    console.warn(`[Beds24 Rates] Fallback to static catalog due to network or API error: ${err.message}`);
  } finally {
    await tracker.flush();
  }
  return ratesMap;
}

// Calcular la tarifa diaria promedio dinámicamente sumando las tarifas de cada noche de estancia
export function getAverageRatesForDates(
  roomId: string | null | undefined,
  arrival: string | null | undefined,
  departure: string | null | undefined,
  referer: string,
  beds24RatesMap: Record<string, Record<string, number>>,
  unitId?: string | null | undefined,
  dynamicSettings?: any,
  applyStayDiscount: boolean = false
): number {
  if (!arrival || !departure) {
    return getRealPrice(roomId, arrival, referer, beds24RatesMap, unitId, dynamicSettings);
  }

  const id = String(roomId || '');
  const start = new Date(arrival);
  const end = new Date(departure);

  if (isNaN(start.getTime()) || isNaN(end.getTime()) || start.getTime() >= end.getTime()) {
    return getRealPrice(roomId, arrival, referer, beds24RatesMap, unitId, dynamicSettings);
  }

  let totalSum = 0;
  let daysCount = 0;

  const current = new Date(start);
  while (current < end) {
    const currentDateStr = current.toISOString().split('T')[0];
    const dailyPrice = getRealPrice(id, currentDateStr, referer, beds24RatesMap, unitId, dynamicSettings);
    totalSum += dailyPrice;
    daysCount++;
    current.setDate(current.getDate() + 1);
  }

  const averageBase = daysCount > 0 ? Math.ceil((totalSum / daysCount) * 100) / 100 : getRealPrice(roomId, arrival, referer, beds24RatesMap, unitId, dynamicSettings);
  
  if (applyStayDiscount) {
    const parentMapping = getParentMapping(id, unitId);
    const parentId = parentMapping.roomId;
    const customDiscounts = dynamicSettings?.[parentId]?.discounts || dynamicSettings?.[id]?.discounts;
    const discountMultiplier = getLengthOfStayMultiplier(daysCount, customDiscounts);
    return Math.ceil(averageBase * discountMultiplier * 100) / 100;
  }

  return averageBase;
}

export interface TaxInfo {
  iva: number;
  ish: number;
  otros: number;
  total: number;
}

export function extractTaxesFromInvoice(invoiceItems: any[], bookingId?: string | number): TaxInfo {
  let iva = 0;
  let ish = 0;
  let otros = 0;

  if (!invoiceItems || !Array.isArray(invoiceItems)) {
    return { iva, ish, otros, total: 0 };
  }

  invoiceItems.forEach(item => {
    if (bookingId) {
      const itemBookingId = String(item.bookingId || item.bookId || '');
      if (itemBookingId && itemBookingId !== String(bookingId)) {
        return;
      }
    }
    const qty = Number(item.qty || 0);
    const price = Number(item.price || 0);
    const lineTotal = qty * price;
    const desc = (item.description || '').toLowerCase();
    
    // Solo procesar cargos (qty > 0)
    if (qty > 0) {
      // 1. Detección por descripción de línea (impuestos separados)
      if (desc.includes('iva') || desc.includes('vat')) {
        iva += lineTotal;
      } else if (desc.includes('ish') || desc.includes('hospedaje') || desc.includes('lodging')) {
        ish += lineTotal;
      } else if (desc.includes('tax') || desc.includes('impuesto')) {
        if (desc.includes('16')) {
          iva += lineTotal;
        } else if (desc.includes('3')) {
          ish += lineTotal;
        } else {
          otros += lineTotal;
        }
      } else {
        // 2. Detección por tasa de impuesto (VAT/Tax Rate en la misma línea del cargo)
        const vatRate = Number(item.vatRate || item.taxRate || 0);
        if (vatRate === 16) {
          iva += lineTotal - (lineTotal / 1.16);
        } else if (vatRate === 3) {
          ish += lineTotal - (lineTotal / 1.03);
        } else if (vatRate > 0) {
          otros += lineTotal - (lineTotal / (1 + vatRate / 100));
        }
      }
    }
  });

  return {
    iva: Math.round(iva),
    ish: Math.round(ish),
    otros: Math.round(otros),
    total: Math.round(iva + ish + otros)
  };
}

export interface OtaDetails {
  expectedPayout: number;
  hostFee: number;
}

export function extractOtaDetails(invoiceItems: any[], bookingId?: string | number): OtaDetails {
  let expectedPayout = 0;
  let hostFee = 0;

  if (invoiceItems && Array.isArray(invoiceItems)) {
    invoiceItems.forEach((item: any) => {
      if (bookingId) {
        const itemBookingId = String(item.bookingId || item.bookId || '');
        if (itemBookingId && itemBookingId !== String(bookingId)) {
          return;
        }
      }
      const desc = String(item.description || item.desc || '').toLowerCase();
      const qty = item.qty !== undefined ? Number(item.qty) : 1;
      const price = item.price !== undefined ? Number(item.price) : 0;
      const amount = item.amount !== undefined ? Number(item.amount) : (qty * price);

      if (desc.includes('expected payout') || desc.includes('expected_payout')) {
        expectedPayout += amount;
      } else if (desc.includes('host fee') || desc.includes('host_fee') || desc.includes('comisión') || desc.includes('comision')) {
        hostFee += Math.abs(amount);
      }
    });
  }

  return {
    expectedPayout: Math.round(expectedPayout * 100) / 100,
    hostFee: Math.round(hostFee * 100) / 100
  };
}

const ANTICIPO_METHODS = ['efectivo', 'tarjeta', 'transferencia'];

/** Marca que llevan en Beds24 los cobros registrados desde la app */
export const APP_PAYMENT_MARK = '[Jaroje OS]';

/**
 * Línea de Payments de Beds24 para un anticipo registrado en la app. Devuelve null si el importe o el método no son válidos.
 * La descripción no puede contener las palabras que isInvoicePayment trata como descuento.
 */
export function anticipoPaymentItem(payment: { amount?: unknown; method?: unknown } | null | undefined) {
  const amount = Math.round(Number(payment?.amount) * 100) / 100;
  const method = String(payment?.method || '').toLowerCase();
  if (!Number.isFinite(amount) || amount <= 0 || !ANTICIPO_METHODS.includes(method)) return null;
  return { type: 'payment', amount, description: `Anticipo ${method.toUpperCase()} ${APP_PAYMENT_MARK}` };
}

type InvoiceLine = { bookingId?: unknown; type?: string; description?: string; lineTotal?: unknown; amount?: unknown };
type BookingPayments = { id?: unknown; deposit?: unknown; invoiceItems?: InvoiceLine[] };

/**
 * Depósito que queda tras cobrar un anticipo nuevo en UNA reserva, partiendo de lo que hay en Beds24 en ese momento.
 * Solo SUMA lo cobrado: la base es el deposit actual y, si está a 0, los pagos ya anotados (lo mismo que muestra la app).
 */
export function depositAfterPayment(booking: BookingPayments, amount: number): number {
  const base = Number(booking.deposit || 0) > 0 ? Number(booking.deposit) : paidInInvoice(booking);
  return Math.round((base + amount) * 100) / 100;
}

/** Suma de los pagos anotados en Payments de una reserva de Beds24 */
export function paidInInvoice(booking: Omit<BookingPayments, 'deposit'>): number {
  return (booking.invoiceItems || [])
    .filter(item => !item.bookingId || String(item.bookingId) === String(booking.id))
    .filter(isInvoicePayment)
    .reduce((sum, item) => sum + Math.abs(Number(item.lineTotal ?? item.amount ?? 0)), 0);
}

/**
 * Total de los campos deposit de un grupo. Si todas las habitaciones repiten la misma cifra y la suma supera el precio del grupo,
 * Beds24 está repitiendo el anticipo total en cada una: se cuenta una sola vez.
 */
export function depositsInGroupTotal(deposits: number[], totalPrice: number): number {
  const nonZero = deposits.filter(d => d > 0);
  const sum = nonZero.reduce((total, d) => total + d, 0);
  const repeated = nonZero.length > 1 && nonZero.every(d => d === nonZero[0]) && sum > totalPrice;
  return repeated ? nonZero[0] : sum;
}

/**
 * ¿La reserva tiene un anticipo anotado en Payments por la app? Cuenta "Registrar anticipo", Nueva reserva y Editar
 * (anticipoPaymentItem) y los pagos del portal aprobados ("Abono por transferencia bancaria").
 */
export function hasAppAnticipo(booking: { hasAppAnticipo?: boolean; invoiceItems?: InvoiceLine[] }): boolean {
  return booking.hasAppAnticipo === true || (booking.invoiceItems || []).some(item =>
    item.type === 'payment' && /^(Anticipo (EFECTIVO|TARJETA|TRANSFERENCIA) \[Jaroje OS\]$|Abono por transferencia bancaria)/.test(item.description || ''));
}

/**
 * Total pagado de un grupo. Los pagos (Payments) y el campo deposit describen el mismo dinero, así que no se suman.
 * Regla de siempre: si hay pagos, mandan los pagos; si no, los depósitos. Las reservas existentes se siguen viendo igual.
 * Solo en venta directa y con un anticipo anotado por la app se toma el mayor, para no perder los anticipos que estaban
 * únicamente en deposit.
 */
export function groupPaidTotal(paid: number, deposits: number, isOta: boolean, withAppAnticipo: boolean): number {
  if (!isOta && withAppAnticipo) return Math.max(paid, deposits);
  return paid > 0 ? paid : deposits;
}

/**
 * Determina si un ítem de la factura de Beds24 representa un PAGO real del huésped
 * vs un cargo, impuesto, descuento, cupón o voucher.
 */
export function isInvoicePayment(item: any): boolean {
  if (!item) return false;
  const type = String(item.type || '').toLowerCase().trim();
  const desc = String(item.description || '').toLowerCase().trim();

  // Cobros registrados por la app (check-in, anticipos): son dinero recibido diga lo que diga el texto que escriba el personal
  if (type === 'payment' && desc.includes(APP_PAYMENT_MARK.toLowerCase())) return true;

  // Si la descripción o el tipo explícitamente indican descuento/cupón/voucher/promoción/código.
  // "bono" solo cuenta si empieza palabra: "Abono por transferencia" es dinero cobrado, y tomarlo por descuento
  // restaba el anticipo dos veces (la reserva aparecía sin deuda y con el total rebajado).
  const isDiscount = type === 'discount' || /\bbono/.test(desc) ||
    ['descuento', 'cupon', 'cupón', 'voucher', 'discount', 'promo', 'promocion', 'promoción', 'codigo', 'código', 'rebate', 'oferta'].some(w => desc.includes(w));
  
  if (isDiscount) return false;
  
  // En Beds24, solo type === 'payment' representa dinero real recibido
  return type === 'payment';
}

// Variables globales de caché para evitar cuellos de botella bajo concurrencia multi-usuario
let cachedBookingsPromise: Promise<any[]> | null = null;
let cachedAllBookingsPromise: Promise<any[]> | null = null;
let lastKnownBookingsCache: any[] = [];
let lastKnownAllBookingsCache: any[] = [];
let cacheTimestamp = 0;
let cacheAllTimestamp = 0;
const CACHE_TTL_MS = 90000; // 90 segundos de ciclo de vida (TTL) para soportar múltiples usuarios concurrentes sin saturar Beds24

/**
 * Determina si el precio de Beds24 ya fue ajustado por staySync.
 * Si es así, significa que ya incluye ISH e IVA y no debe sumarse de nuevo.
 */
export async function checkIfOtaIsAlreadyAdjusted(
  b: any,
  priceVal: number,
  channel: string,
  rulesList: any[],
  capacitySettings: any,
  otaMultipliers: { airbnb: number; booking: number; google?: number; expedia?: number },
  allBookings?: any[]
): Promise<boolean> {
  const isOTA = ['Airbnb', 'Booking.com', 'Expedia', 'Google Ads', 'Google'].includes(channel);
  if (!isOTA) return false;

  try {
    const cleanRoomNum = String(b.roomName || '').replace(/[^0-9]/g, '');
    
    let numAdults = Number(b.numAdult || 1);
    let numChildren = Number(b.numChild || 0);

    // Si la reserva pertenece a un grupo, debemos redistribuir huéspedes de forma proporcional 
    if (b.arrival && b.departure) {
      let group: any[] = [];

      if (allBookings && allBookings.length > 0) {
        const targetName = `${b.firstName || ''} ${b.lastName || ''}`.trim().toLowerCase();
        const targetPhone = (b.phone || b.mobile || b.guestPhone || '').trim();

        group = allBookings.filter((sib: any) => {
          return areBookingsInSameGroup(b, sib);
        });
      } else {
        // Consultar hermanos de Supabase de forma rápida
        const { data: siblings } = await supabase
          .from('beds24_reservations')
          .select('*')
          .eq('check_in', b.arrival)
          .eq('check_out', b.departure);

        if (siblings && siblings.length > 0) {
          group = siblings.filter((sib: any) => {
            return areBookingsInSameGroup(b, sib);
          }).map(sib => ({
            id: sib.id,
            numAdult: sib.num_adult,
            numChild: sib.num_child,
            roomName: sib.room || sib.room_name || ''
          }));

          // Añadir el elemento actual si no está en la lista de hermanos
          if (!group.some(g => String(g.id) === String(b.id))) {
            group.push({
              id: b.id,
              numAdult: b.numAdult,
              numChild: b.numChild,
              roomName: b.roomName || b.room || ''
            });
          }
        }
      }

      if (group.length > 1) {
        const adjustedResult = detectAndAdjustGroupGuests(group, capacitySettings);
        const currentAdjusted = adjustedResult.members.find((m: any) => String(m.id) === String(b.id));
        if (currentAdjusted) {
          numAdults = currentAdjusted.display_num_adult;
          numChildren = currentAdjusted.display_num_child;
        }
      }
    }

    const calculatedTotal = getDirectTotalForStay(
      cleanRoomNum,
      b.arrival,
      b.departure,
      rulesList,
      numAdults,
      numChildren,
      capacitySettings
    );

    let expectedPrice = calculatedTotal;
    const channelLower = channel.toLowerCase();
    if (channelLower.includes('airbnb')) {
      const airbnbRoom = getBeds24RoomIdAndUnit(cleanRoomNum);
      const airbnbTax = airbnbTaxFor(airbnbRoom ? getParentMapping(airbnbRoom.roomId, airbnbRoom.unitId).roomId : '');
      expectedPrice = Math.round((calculatedTotal / 1.19) * airbnbTax * (otaMultipliers.airbnb || OTA_MULTIPLIERS.airbnb));
    } else if (channelLower.includes('booking')) {
      expectedPrice = Math.round(calculatedTotal * (otaMultipliers.booking || OTA_MULTIPLIERS.booking) * OTA_PROMO_FACTOR);
    } else if (channelLower.includes('google')) {
      expectedPrice = Math.round((calculatedTotal / 1.19) * (otaMultipliers.google || OTA_MULTIPLIERS.google));
    } else if (channelLower.includes('expedia')) {
      expectedPrice = Math.round((calculatedTotal / 1.19) * (otaMultipliers.expedia || OTA_MULTIPLIERS.expedia) * OTA_PROMO_FACTOR);
    }

    const diff = Math.abs(priceVal - expectedPrice);
    if (diff < 5.0) {
      console.log(`[checkIfOtaIsAlreadyAdjusted] Reserva ${b.id} coincide con tarifa staySync (${expectedPrice}). Marcando como ajustada.`);
      return true;
    }
  } catch (err) {
    console.error("[checkIfOtaIsAlreadyAdjusted] Error:", err);
  }

  return false;
}

// Función para limpiar/invalidar el caché de Beds24 (útil tras POST/PUT/DELETE)
export function clearBeds24Cache() {
  console.log("[Beds24 Cache] Invalidando y limpiando la caché global de reservas.");
  cachedBookingsPromise = null;
  cachedAllBookingsPromise = null;
  cacheTimestamp = 0;
  cacheAllTimestamp = 0;
}

// Obtener y mapear reservas activas (Backend Server-Side) con caché
export async function getBeds24Bookings(
  fast: boolean = true,
  includeCancelled: boolean = false,
  bypassCache: boolean = false,
  origin: string = 'sin-etiqueta'
): Promise<any[]> {
  const now = Date.now();
  if (includeCancelled) {
    if (!bypassCache && cachedAllBookingsPromise && (now - cacheAllTimestamp < CACHE_TTL_MS)) {
      console.log("[Beds24 Cache] Reutilizando promesa de caché activa (con canceladas).");
      return cachedAllBookingsPromise;
    }
    cacheAllTimestamp = now;
    cachedAllBookingsPromise = (async () => {
      try {
        const result = await doFetchAndMapBeds24Bookings(fast, true, undefined, origin);
        if (Array.isArray(result) && result.length > 0) {
          lastKnownAllBookingsCache = result;
        }
        return result;
      } catch (err) {
        cachedAllBookingsPromise = null;
        cacheAllTimestamp = 0;
        if (lastKnownAllBookingsCache.length > 0) {
          console.warn("[Beds24 Cache Warning] Reutilizando última reserva conocida tras límite de peticiones API.");
          return lastKnownAllBookingsCache;
        }
        throw err;
      }
    })();
    return cachedAllBookingsPromise;
  } else {
    if (!bypassCache && cachedBookingsPromise && (now - cacheTimestamp < CACHE_TTL_MS)) {
      console.log("[Beds24 Cache] Reutilizando promesa de caché activa.");
      return cachedBookingsPromise;
    }
    cacheTimestamp = now;
    cachedBookingsPromise = (async () => {
      try {
        const result = await doFetchAndMapBeds24Bookings(fast, false, undefined, origin);
        if (Array.isArray(result) && result.length > 0) {
          lastKnownBookingsCache = result;
        }
        return result;
      } catch (err) {
        cachedBookingsPromise = null;
        cacheTimestamp = 0;
        if (lastKnownBookingsCache.length > 0) {
          console.warn("[Beds24 Cache Warning] Reutilizando última reserva conocida tras límite de peticiones API.");
          return lastKnownBookingsCache;
        }
        throw err;
      }
    })();
    return cachedBookingsPromise;
  }
}

// ── Reservas de UNA fecha de llegada (portal del huésped) ────────────────────────────────────────────────────────────────────────
// Una reserva y sus "hermanas" de grupo comparten siempre la fecha de llegada (areBookingsInSameGroup lo exige), así que para
// mostrar el portal basta con pedir esa fecha en vez de las ~1.700 reservas de -180 a +1.000 días, que se bajan de 99 en 99 y,
// además, reescriben la copia de Supabase. Solo lectura. Caché de 90 s por fecha, igual que la del listado completo.
const arrivalCache = new Map<string, { ts: number; promise: Promise<any[]> }>();

export async function getBeds24BookingsForArrival(arrivalDate: string, origin: string = 'sin-etiqueta'): Promise<any[]> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(arrivalDate)) throw new Error('Fecha de llegada no válida');
  const now = Date.now();
  const hit = arrivalCache.get(arrivalDate);
  if (hit && now - hit.ts < CACHE_TTL_MS) return hit.promise;

  for (const [k, v] of arrivalCache) if (now - v.ts >= CACHE_TTL_MS) arrivalCache.delete(k);
  if (arrivalCache.size >= 50) arrivalCache.delete(arrivalCache.keys().next().value as string);

  const promise = doFetchAndMapBeds24Bookings(true, false, arrivalDate, origin).catch((err) => {
    arrivalCache.delete(arrivalDate); // un fallo no se guarda: el siguiente intento vuelve a pedir
    throw err;
  });
  arrivalCache.set(arrivalDate, { ts: now, promise });
  return promise;
}

/** ¿La fecha cae dentro de la ventana que cubre el listado completo (-180 a +1.000 días)? Fuera de ella el listado completo no la trae. */
export function isWithinFullListingWindow(arrivalDate: string): boolean {
  const t = Date.parse(arrivalDate + 'T00:00:00Z');
  if (isNaN(t)) return false;
  const day = 24 * 60 * 60 * 1000;
  const today = Date.now();
  return t >= today - 180 * day && t <= today + 1000 * day;
}

// Realizar la llamada HTTP real y procesar el mapeado
// `onlyArrival` (AAAA-MM-DD): versión de SOLO LECTURA para el portal del huésped. Pide a Beds24 únicamente las reservas con esa fecha
// de llegada y NO toca nada más: ni reescribe la copia `beds24_reservations`, ni cancela reservas "desaparecidas", ni borra finanzas,
// ni cambia la lista de la habitación 500. Esos efectos dependen de haber visto el listado completo y solo deben ocurrir con él.
async function doFetchAndMapBeds24Bookings(fast: boolean = false, includeCancelled: boolean = false, onlyArrival?: string, origin: string = 'sin-etiqueta'): Promise<any[]> {
  const today = new Date();
  const fromDate = new Date(today);
  fromDate.setDate(today.getDate() - 180);
  let arrivalFrom = fromDate.toISOString().split('T')[0];

  const toDate = new Date(today);
  toDate.setDate(today.getDate() + 1000);
  let arrivalTo = toDate.toISOString().split('T')[0];

  if (onlyArrival) {
    arrivalFrom = onlyArrival;
    arrivalTo = onlyArrival;
  }

  // 1. Obtener token y reservas raw
  const token = await getBeds24Token();
  const bookingsArray = await fetchAllRawBeds24Bookings(arrivalFrom, arrivalTo, includeCancelled, true, origin);

  // Cargar dynamicSettings de precios
  let dynamicSettings: any = null;
  try {
    const { data: settingsData } = await supabase
      .from('settings')
      .select('value')
      .eq('key', 'pricing_unit_settings')
      .maybeSingle();
    if (settingsData && settingsData.value) {
      dynamicSettings = typeof settingsData.value === 'string' ? JSON.parse(settingsData.value) : settingsData.value;
    }
  } catch (err) {
    console.error("Error al obtener dynamicSettings en getBeds24Bookings:", err);
  }

  // 2. Obtener tarifas de calendario dinámicas de Beds24 (de hoy a 540 días en adelante)
  const ratesToDate = new Date(today);
  ratesToDate.setDate(today.getDate() + 540);
  const ratesTo = ratesToDate.toISOString().split('T')[0];
  const beds24RatesMap = fast ? {} : await fetchBeds24RatesMap(token, arrivalFrom, ratesTo, origin);

  const ROOM_MAP = [
    { roomId: '679077', units: [{ unitId: '1', name: '301' }, { unitId: '2', name: '302' }, { unitId: '3', name: '303' }, { unitId: '4', name: '304' }, { unitId: '5', name: '305' }, { unitId: '6', name: '306' }] },
    { roomId: '679087', units: [{ unitId: '1', name: '402' }] },
    { roomId: '679091', units: [{ unitId: '1', name: '201' }, { unitId: '2', name: '202' }, { unitId: '3', name: '203' }, { unitId: '4', name: '204' }, { unitId: '5', name: '205' }, { unitId: '6', name: '206' }] },
    { roomId: '679092', units: [{ unitId: '1', name: '101' }, { unitId: '2', name: '102' }, { unitId: '3', name: '103' }, { unitId: '4', name: '104' }, { unitId: '5', name: '105' }, { unitId: '6', name: '106' }, { unitId: '7', name: '107' }] },
    { roomId: '679093', units: [{ unitId: '1', name: '401' }] }
  ];

  const unitMap: Record<string, Record<string, string>> = {};
  ROOM_MAP.forEach(r => {
    unitMap[r.roomId] = {};
    r.units.forEach(u => {
      unitMap[r.roomId][u.unitId] = u.name;
    });
  });

  // Excluir roomId 685542 (habitaciones 500-507: son locales, no de Beds24)
  // Excluir "Unallocated": reservas sin unitId asignado (unitId = 0, nulo o vacío)
  const LOCAL_ROOM_ID = '685542';

  // --- Capturar reservas OTA de la habitación 500 para auto-sync a locales ---
  // unitId=1 es la 500 en Beds24. Cuando una OTA (Airbnb/Booking) reserva ahí,
  // la clonamos a una habitación local 501-507 disponible.
  const otaRoom500Bookings = bookingsArray.filter((b: any) => {
    if (String(b.status) === '0' || b.status === 'cancelled') return false;
    const rId = String(b.roomId || '').trim();
    if (rId !== LOCAL_ROOM_ID) return false;
    const uId = String(b.unitId ?? '').trim();
    if (!uId || uId === '0') return false; // Excluir unallocated
    return true;
  }).map((b: any) => {
    const rawSource = String(`${b.referer || ''} ${b.source || ''} ${b.apiSource || ''} ${b.apiReference || ''}`).toLowerCase();
    const guestNameUpper = `${b.firstName || ''} ${b.lastName || ''}`.toUpperCase();
    const isOTA = rawSource.includes('airbnb') || rawSource.includes('booking') || rawSource.includes('expedia')
      || guestNameUpper.includes('PAGADO A') || guestNameUpper.includes('PAGADO B');

    let channel = 'Directo';
    if (rawSource.includes('airbnb') || guestNameUpper.includes('PAGADO A')) channel = 'Airbnb';
    else if (rawSource.includes('booking') || guestNameUpper.includes('PAGADO B')) channel = 'Booking.com';
    else if (rawSource.includes('expedia')) channel = 'Expedia';
    else if (rawSource.includes('walk-in')) channel = 'Walk-in';
    else if (rawSource.includes('whatsapp') || rawSource.includes('n8n')) channel = 'WhatsApp';
    else if (rawSource.includes('google') || rawSource.includes('gpa') || rawSource.includes('hpa')) channel = 'Google';
    else if (rawSource.includes('jaroje') || rawSource.includes('condominiosjaroje')) channel = 'Directo'; // escritas a mano en Beds24 con la cuenta del hotel
    else if (rawSource.includes('beds24')) channel = 'Google'; // Booking Page de Beds24

    const arrivalDate = b.arrival ? new Date(b.arrival) : null;
    const departureDate = b.departure ? new Date(b.departure) : null;
    const nights = (arrivalDate && departureDate)
      ? Math.max(1, Math.round((departureDate.getTime() - arrivalDate.getTime()) / (1000 * 60 * 60 * 24)))
      : 1;

    return {
      beds24_id: String(b.id),
      guest_name: `${b.firstName || ''}${b.lastName ? ' ' + b.lastName : ''}`.trim() || 'Huésped',
      check_in: b.arrival,
      check_out: b.departure,
      price: b.price !== undefined ? Number(b.price) : 0,
      deposit: b.deposit !== undefined ? Number(b.deposit) : 0,
      phone: normalizePhone(b.phone || b.mobile || b.guestPhone || b.guestMobile || '', b.country2 || b.country || b.guestCountry2 || b.guestCountry),
      num_adult: b.numAdult ? Number(b.numAdult) : 1,
      num_child: b.numChild ? Number(b.numChild) : 0,
      notes: b.info || b.notes || '',
      channel,
      nights,
      unit_id: String(b.unitId || '1'),
      isOTA
    };
  });

  // Almacenar en variable de módulo para que route.ts pueda accederla (solo con el listado completo: uno parcial la vaciaría)
  if (!onlyArrival) _lastOtaRoom500Bookings = otaRoom500Bookings;

  // Cargar pricing rules, capacitySettings y otaMultipliers de la base de datos
  let rulesList: any[] = [];
  let capacitySettings: any = null;
  let otaMultipliers = { ...OTA_MULTIPLIERS };

  try {
    const { data: rulesData } = await supabase.from('pricing_rules').select('*');
    if (rulesData) rulesList = rulesData;
  } catch (err) {
    console.error("Error al obtener pricing_rules:", err);
  }

  try {
    const { data: settingsRow } = await supabase
      .from('settings')
      .select('value')
      .eq('key', 'capacity_settings')
      .maybeSingle();
    if (settingsRow && settingsRow.value) {
      capacitySettings = typeof settingsRow.value === 'string' ? JSON.parse(settingsRow.value) : settingsRow.value;
    }
  } catch (err) {
    console.error("Error al obtener capacity_settings:", err);
  }

  try {
    const { data: otaRow } = await supabase
      .from('settings')
      .select('value')
      .eq('key', 'ota_multipliers')
      .maybeSingle();
    if (otaRow && otaRow.value) {
      const parsed = typeof otaRow.value === 'string' ? JSON.parse(otaRow.value) : otaRow.value;
      if (parsed.airbnb) otaMultipliers.airbnb = Number(parsed.airbnb);
      if (parsed.booking) otaMultipliers.booking = Number(parsed.booking);
      if (parsed.google) otaMultipliers.google = Number(parsed.google);
      if (parsed.expedia) otaMultipliers.expedia = Number(parsed.expedia);
    }
  } catch (err) {
    console.error("Error al obtener ota_multipliers:", err);
  }

  const filteredBookings = bookingsArray
    .filter((b: any) => {
      if (!includeCancelled && (String(b.status) === '0' || b.status === 'cancelled')) {
        // Permitir pasar si fue modificada/cancelada en el último mes (30 días)
        if (b.modifiedTime) {
          const modTime = new Date(b.modifiedTime).getTime();
          const oneMonthAgo = Date.now() - 30 * 24 * 60 * 60 * 1000;
          if (modTime >= oneMonthAgo) {
            return true;
          }
        }
        return false;
      }
      const rId = String(b.roomId || '').trim();
      // Excluir habitaciones locales 500-507 y 601-607 que Beds24 no gestiona
      if (rId === LOCAL_ROOM_ID || rId === '685543') return false;
      return true;
    });

  const mappedBookings = await Promise.all(
    filteredBookings.map(async (b: any) => {
      const arrivalDate = b.arrival ? new Date(b.arrival) : null;
      const departureDate = b.departure ? new Date(b.departure) : null;
      const nights = (arrivalDate && departureDate)
        ? Math.max(1, Math.round((departureDate.getTime() - arrivalDate.getTime()) / (1000 * 60 * 60 * 24)))
        : 1;

      const rawSource = String(`${b.referer || ''} ${b.source || ''} ${b.apiSource || ''} ${b.apiReference || ''}`).toLowerCase();
      const guestNameUpper = `${b.firstName || ''} ${b.lastName || ''}`.toUpperCase();

      let channel = 'Directo';
      if (rawSource.includes('airbnb') || guestNameUpper.includes('PAGADO A')) channel = 'Airbnb';
      else if (rawSource.includes('booking') || guestNameUpper.includes('PAGADO B')) channel = 'Booking.com';
      else if (rawSource.includes('expedia')) channel = 'Expedia';
      else if (rawSource.includes('walk-in')) channel = 'Walk-in';
      else if (rawSource.includes('whatsapp') || rawSource.includes('n8n') || rawSource.includes('wapp')) channel = 'WhatsApp';
      else if (rawSource.includes('google') || rawSource.includes('gpa') || rawSource.includes('hpa')) channel = 'Google';
      else if (rawSource.includes('jaroje') || rawSource.includes('condominiosjaroje')) channel = 'Directo'; // escritas a mano en Beds24 con la cuenta del hotel
      else if (rawSource.includes('beds24')) channel = 'Google'; // Booking Page de Beds24

      const isOTA = ['Airbnb', 'Booking.com', 'Expedia'].includes(channel);

      const roomData = getRoomMetadata(b.roomId, b.roomName);
      let pricePerNight = (b.price !== undefined && b.price !== null && b.price !== '') ? (Number(b.price) / nights) : null;
      const hasInvoiceItems = Array.isArray(b.invoiceItems) && b.invoiceItems.length > 0;
      if (!isOTA && pricePerNight === null) {
        pricePerNight = getAverageRatesForDates(String(b.roomId), b.arrival, b.departure, rawSource, beds24RatesMap, String(b.unitId || ''), dynamicSettings, true);
      } else if (isOTA && pricePerNight === null) {
        pricePerNight = 0;
      }
      pricePerNight = Number((pricePerNight ?? 0).toFixed(2));
      const baseRevenue = Number(((b.price !== undefined && b.price !== null && b.price !== '') ? Number(b.price) : (pricePerNight * nights)).toFixed(2));
      let ishVal = 0;
      if (b.rateDescription) {
        const ishMatch = b.rateDescription.match(/(?:ISH|Lodging Tax|Impuesto sobre.*hospedaje)[^\n]*?(\d+(?:\.\d+)?)\s*(?:MXN|USD|\$)/i);
        if (ishMatch) {
          ishVal = Number(ishMatch[1]);
        }
      }
      const totalRevenue = baseRevenue + ishVal;

      const unitName = getUnitName(b.roomId, b.unitId);
      const displayRoomName = unitName 
        ? (roomData.nombre.includes(unitName) ? roomData.nombre : `${roomData.nombre} (${unitName})`)
        : roomData.nombre;

      const taxInfo = extractTaxesFromInvoice(b.invoiceItems, b.id);
      const otaDetails = extractOtaDetails(b.invoiceItems, b.id);

      // Calcular pagos registrados en invoiceItems (Beds24)
      let actualPaid = 0;
      let totalInvoiceCharges = 0;
      if (b.invoiceItems && Array.isArray(b.invoiceItems)) {
        b.invoiceItems.forEach((item: any) => {
          const itemBookingId = String(item.bookingId || item.bookId || '');
          if (itemBookingId && itemBookingId !== String(b.id)) {
            return;
          }
          const lineTotal = item.lineTotal !== undefined ? Number(item.lineTotal) : (Number(item.qty || 0) * Number(item.price || 0));
          if (isInvoicePayment(item)) {
            actualPaid += Math.abs(lineTotal);
          } else {
            totalInvoiceCharges += lineTotal;
          }
        });
      }

      // Para reservas OTA (Airbnb, Booking, Expedia), totalInvoiceCharges representa el payout de la OTA,
      // no el precio total de la reserva pagado por el huésped. Usamos totalRevenue directamente.
      // Sin embargo, si la reserva fue reasignada y ajustada por nuestra app (por lo que ya incluye impuestos y recargos),
      // o si totalInvoiceCharges es igual a baseRevenue, NO debemos sumar de nuevo ishVal.
      const otaIsAlreadyAdjusted = await checkIfOtaIsAlreadyAdjusted(
        b,
        baseRevenue,
        channel,
        rulesList,
        capacitySettings,
        otaMultipliers,
        bookingsArray
      );
      const isProtectedOta = ['airbnb', 'booking', 'expedia'].some(ota => channel.toLowerCase().includes(ota));
      const calculatedCharges = isOTA 
        ? (isProtectedOta ? totalRevenue : (otaIsAlreadyAdjusted || totalInvoiceCharges === baseRevenue ? baseRevenue : totalRevenue)) 
        : (totalInvoiceCharges > 0 ? totalInvoiceCharges : totalRevenue);
      const calculatedBalance = Math.max(0, calculatedCharges - actualPaid);

      // Airbnb cobra el 100% online por adelantado: con un pago registrado en Beds24 el huésped ya pagó todo.
// (Payments solo trae el payout; la comisión y el ISH los retiene Airbnb: payout + comisión + ISH = total).
// Booking ya registra el pago completo, por eso no entra en esta regla.
      // (el campo 'deposit' de Beds24 en estas OTAs no refleja el pago real).
      const isCollectOtaChannel = /airbnb/i.test(String(channel || ''));
      const depositVal = (isCollectOtaChannel && actualPaid > 0)
        ? Math.max(actualPaid, calculatedCharges)
        : ((b.deposit !== undefined && Number(b.deposit) > 0) ? Number(b.deposit) : (actualPaid > 0 ? actualPaid : 0));
      // Para reservas OTA canal-collect, el saldo restante al huésped en el hotel siempre es 0
      const balanceVal = isOTA 
        ? ((actualPaid > 0 || depositVal > 0) ? 0 : Math.max(0, calculatedCharges - depositVal)) 
        : Math.max(0, calculatedCharges - depositVal);

      return {
        id: b.id || Math.random().toString(),
        masterId: b.masterId || null,
        actualPaid: actualPaid,
        rawDeposit: b.deposit !== undefined ? Number(b.deposit) : 0,
        check_in: b.arrival,
        check_out: b.departure,
        guest_name: `${b.firstName || ''}${b.lastName ? ' ' + b.lastName : ''}`.trim() || 'Huésped',
        guest_phone: extractPhoneFromBookingData(b) || null,
        guest_email: cleanGuestEmail(b.email),
        // Una reserva de Airbnb/Booking/Expedia con pago registrado en Payments se guarda confirmada (ver lib/beds24-status.ts)
        status: mapBeds24Status(b.status, { channel, actualPaid }),
        source: 'beds24',
        channel: channel,
        room_name: displayRoomName,
        room: unitName || '',
        room_id: b.roomId,
        nights: nights,
        price_estimate: totalRevenue,
        price_per_night: pricePerNight,
        deposit: depositVal,
        balance: balanceVal,
        notes: b.info || b.notes || null,
        num_adult: b.numAdult ? Number(b.numAdult) : 1,
        num_child: b.numChild ? Number(b.numChild) : 0,
        rooms: { name: roomData.nombre },
        taxes: taxInfo,
        expected_payout: otaDetails.expectedPayout,
        host_fee: otaDetails.hostFee,
        commission: (b.commission !== undefined && b.commission !== null && b.commission !== '') ? Number(b.commission) : 0,
        rate_description: b.rateDescription || '',
        comments: b.comments || b.info || b.notes || null,
        booking_time: b.bookingTime || b.arrival || null,
        cancelled_at: (b.status === '0' || b.status === 'cancelled') ? (b.cancelTime || b.modifiedTime || null) : null,
        invoiceItems: b.invoiceItems || []
      };
    }));

  if (!onlyArrival && mappedBookings.length > 0) {
    try {
      // En las reservas de OTA el contacto que trae Beds24 es falso: manda el de la app (también para quien recibe este listado)
      await protectOtaContacts(mappedBookings);
      const upsertRows = mappedBookings.map((mb: any) => {
        const row = toReservationRow(mb);
        mb.invoiceItems = row.invoice_items; // quien pidió el listado recibe las mismas facturas que se guardan
        return row;
      });

      await keepStoredPhones(upsertRows);

      let allSaved = true;
      for (let i = 0; i < upsertRows.length; i += 50) {
        const chunk = upsertRows.slice(i, i + 50);
        const { error } = await supabase.from('beds24_reservations').upsert(chunk, { onConflict: 'id' });
        if (error) {
          allSaved = false;
          console.error(`[Beds24 Sync Lote] Error al guardar bloque de reservas en Supabase:`, error);
        }
      }
      console.log(`[Beds24 Sync Lote] Sincronizadas ${upsertRows.length} reservas en Supabase.`);

      // La base descarta las filas sin cambios, así que `updated_at` ya no sirve para saber si la copia está al día: se anota aquí
      if (allSaved) {
        const syncedAt = new Date().toISOString();
        const { error } = await supabase.from('settings').upsert({ key: MIRROR_SYNC_KEY, value: syncedAt, updated_at: syncedAt }, { onConflict: 'key' });
        if (error) console.warn('[Beds24 Sync Lote] No se pudo anotar la hora de la sincronización:', error.message);
      }

      // --- AUTOLIMPIEZA DE CANCELADAS/ELIMINADAS (CON VENTANA DE GRACIA + VERIFICACIÓN INDIVIDUAL EN BEDS24) ---
      const activeIds = new Set(mappedBookings.filter(b => b.status !== 'cancelled').map(b => String(b.id)));
      const mappedCancelledIds = new Set(mappedBookings.filter(b => b.status === 'cancelled').map(b => String(b.id)));

      const { data: dbActiveInRange, error: dbErr } = await supabase
        .from('beds24_reservations')
        .select('id, guest_name, check_in, created_at, updated_at')
        .neq('status', 'cancelled')
        .gte('check_in', arrivalFrom)
        .lte('check_in', arrivalTo);

      if (!dbErr && dbActiveInRange) {
        const rawGoneBookings = dbActiveInRange.filter(dbB => !activeIds.has(String(dbB.id)));

        if (rawGoneBookings.length > 0) {
          const GRACE_WINDOW_MS = 10 * 60 * 1000;
          const nowMs = Date.now();

          const candidatesToVerify = rawGoneBookings.filter((dbB: any) => {
            const idStr = String(dbB.id);
            // Si ya vino explícitamente cancelada en el lote actual, pasa directo a verificación/limpieza
            if (mappedCancelledIds.has(idStr)) return true;

            if (!/^\d+$/.test(idStr)) {
              return false;
            }

            const createdMs = dbB.created_at ? Date.parse(dbB.created_at) : NaN;
            const updatedMs = dbB.updated_at ? Date.parse(dbB.updated_at) : NaN;
            const latestTouchMs = Math.max(
              isNaN(createdMs) ? 0 : createdMs,
              isNaN(updatedMs) ? 0 : updatedMs
            );

            if (latestTouchMs > 0 && (nowMs - latestTouchMs) < GRACE_WINDOW_MS) {
              console.log(`[Beds24 Sync Lote] 🛡️ Reserva reciente protegida por ventana de gracia (<10 min): ${dbB.guest_name} (ID: ${idStr})`);
              return false;
            }
            return true;
          });

          const confirmedGoneBookings: any[] = [];

          if (candidatesToVerify.length > 0) {
            // Dividir entre ya marcadas como canceladas en este fetch vs candidatas a comprobar 1 a 1 en Beds24
            const needRemoteCheck: any[] = [];
            for (const cand of candidatesToVerify) {
              if (mappedCancelledIds.has(String(cand.id))) {
                confirmedGoneBookings.push(cand);
              } else {
                needRemoteCheck.push(cand);
              }
            }

            if (needRemoteCheck.length > 0) {
              let verifyToken = await getBeds24Token();
              const verifyChunk = async (chunkIds: string[], token: string): Promise<any[] | null> => {
                const query = chunkIds.map(id => `id=${encodeURIComponent(id)}`).join('&');
                const verifyUrl = `https://api.beds24.com/v2/bookings?${query}&includeCancelled=true`;
                let res = await beds24FetchTracked(
                  `${origin}:verify_gone`,
                  'verificacion',
                  verifyUrl,
                  {
                    method: 'GET',
                    headers: { 'token': token, 'Content-Type': 'application/json' },
                    cache: 'no-store'
                  },
                  { ids: chunkIds }
                );
                if (res.status === 429) {
                  await new Promise(r => setTimeout(r, 2500));
                  res = await beds24FetchTracked(
                    `${origin}:verify_gone_reintento`,
                    'verificacion',
                    verifyUrl,
                    {
                      method: 'GET',
                      headers: { 'token': token, 'Content-Type': 'application/json' },
                      cache: 'no-store'
                    },
                    { ids: chunkIds }
                  );
                }
                if (res.status === 401 || res.status === 403) {
                  throw new Error('TOKEN_EXPIRED');
                }
                if (!res.ok) {
                  console.warn(`[Beds24 Sync Lote] ⚠️ Verificación directa Beds24 falló con HTTP ${res.status}. Se aborta cancelación preventiva para proteger finanzas.`);
                  return null;
                }
                const json = await res.json();
                if (!json || json.success !== true || !Array.isArray(json.data)) {
                  console.warn(`[Beds24 Sync Lote] ⚠️ Respuesta inesperada verificando IDs en Beds24. Se protege DB y finanzas.`);
                  return null;
                }
                return json.data;
              };

              for (let i = 0; i < needRemoteCheck.length; i += 20) {
                const chunk = needRemoteCheck.slice(i, i + 20);
                const chunkIds = chunk.map((c: any) => String(c.id));
                let remoteRows: any[] | null = null;
                try {
                  remoteRows = await verifyChunk(chunkIds, verifyToken);
                } catch (verErr: any) {
                  if (verErr?.message === 'TOKEN_EXPIRED') {
                    try {
                      verifyToken = await getBeds24Token(true);
                      remoteRows = await verifyChunk(chunkIds, verifyToken);
                    } catch (retryErr) {
                      console.warn('[Beds24 Sync Lote] ⚠️ Error reintentando verificación tras refrescar token:', retryErr);
                      remoteRows = null;
                    }
                  } else {
                    console.warn('[Beds24 Sync Lote] ⚠️ Error de red verificando IDs en Beds24:', verErr);
                    remoteRows = null;
                  }
                }

                // Fail-safe: si no pudimos verificar con certeza ante Beds24, NO cancelar ni revertir finanzas
                if (!remoteRows) continue;

                const remoteMap = new Map(remoteRows.map((rb: any) => [String(rb.id), rb]));
                for (const cand of chunk) {
                  const idStr = String(cand.id);
                  const remote = remoteMap.get(idStr);
                  if (!remote || String(remote.status) === '0' || remote.status === 'cancelled') {
                    confirmedGoneBookings.push(cand);
                  } else {
                    console.log(`[Beds24 Sync Lote] 🛡️ Reserva ${cand.guest_name} (ID: ${idStr}) sigue ACTIVA en Beds24 (status=${remote.status}, arrival=${remote.arrival}). Protegida contra falsa cancelación.`);
                  }
                }
              }
            }
          }

          if (confirmedGoneBookings.length > 0) {
            console.log(`[Beds24 Sync Lote] 🔍 Confirmadas ${confirmedGoneBookings.length} reservas canceladas/eliminadas en Beds24:`, confirmedGoneBookings.map(b => `${b.guest_name} (ID: ${b.id})`));

            const goneIds = confirmedGoneBookings.map(b => String(b.id));
            const { error: updateErr } = await supabase
              .from('beds24_reservations')
              .update({ status: 'cancelled', updated_at: new Date().toISOString() })
              .in('id', goneIds);

            if (updateErr) {
              console.error(`[Beds24 Sync Lote] Error al actualizar estado de reservas canceladas/eliminadas:`, updateErr);
            } else {
              // Limpiar y revertir transacciones en Finanzas únicamente para reservas confirmadas como canceladas
              for (const goneId of goneIds) {
                try {
                  const { deleteCancelledReservationFinances } = await import('@/lib/finances');
                  await deleteCancelledReservationFinances(goneId, 'Reserva confirmada cancelada/eliminada en Beds24');
                } catch (finErr) {
                  console.error(`[Beds24 Sync Lote] Error limpiando finanzas para reserva ${goneId}:`, finErr);
                }
              }
            }
          }
        }
      }
    } catch (upsertErr) {
      console.error("[Beds24 Sync Lote] Excepción al sincronizar en lote con Supabase:", upsertErr);
    }
  }

  return mappedBookings;
}

// Variable de módulo para almacenar las reservas OTA de habitación 500
let _lastOtaRoom500Bookings: any[] = [];

/** Devuelve las reservas OTA de Beds24 que llegaron a la habitación 500 */
export function getOtaRoom500Bookings(): any[] {
  return _lastOtaRoom500Bookings;
}

// Enviar tarifas actualizadas directamente al calendario de Beds24
export async function pushRatesToBeds24(ratesPayload: any[]): Promise<any> {
  const token = await getBeds24Token();
  
  const res = await fetch('https://api.beds24.com/v2/inventory/rooms/calendar', {
    method: 'POST',
    headers: {
      'token': token,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(ratesPayload),
    cache: 'no-store'
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Beds24 rechazó la actualización de tarifas: ${errText}`);
  }

  const json = await res.json();
  return json;
}

// Registrar un pago por transferencia en Beds24 como un ítem de factura (negativo)
/**
 * Expedia llega en "New (Confirmed)" y ya está confirmada para el hotel aunque no haya pagado nada. Un pago por debajo del 50 %
 * no debe devolverla a "request" (como sí ocurre con una reserva directa): conserva el estado que ya tiene en Beds24.
 * En la aplicación se muestra "confirmada" en cuanto hay un pago registrado (ver lib/beds24-status.ts).
 */
function isExpediaBeds24Booking(b: any): boolean {
  return /expedia/i.test(`${b?.channel || ''} ${b?.referer || ''} ${b?.source || ''} ${b?.apiSource || ''}`);
}

/**
 * ¿La reserva viene de una OTA (Airbnb, Booking.com, Expedia, Vrbo, Agoda)? Las demás son de venta directa.
 * Ante la duda (canal desconocido) se trata como directa solo si no menciona ninguna OTA.
 */
export function isOtaBeds24Booking(b: any): boolean {
  return /airbnb|expedia|vrbo|agoda|booking\.com/i.test(`${b?.channel || ''} ${b?.referer || ''} ${b?.source || ''} ${b?.apiSource || ''}`);
}

export async function addBeds24Payment(bookId: number | string, amount: number, description: string = 'Pago por transferencia'): Promise<boolean> {
  const token = await getBeds24Token();
  // 1. Obtener la reserva actual para conocer el valor del campo 'deposit', 'price' y 'status' previos
  let currentDeposit = 0;
  let bookingPrice = 0;
  let currentStatus = 'request';
  let isExpedia = false;
  let isOtaBooking = false;
  try {
    const getRes = await fetch(`https://api.beds24.com/v2/bookings?id=${bookId}`, {
      headers: { 'token': token },
      cache: 'no-store'
    });
    if (getRes.ok) {
      const getData = await getRes.json();
      if (getData && getData.success && Array.isArray(getData.data) && getData.data.length > 0) {
        currentDeposit = Number(getData.data[0].deposit || 0);
        bookingPrice = Number(getData.data[0].price || 0);
        currentStatus = getData.data[0].status || 'request';
        isExpedia = isExpediaBeds24Booking(getData.data[0]);
        isOtaBooking = isOtaBeds24Booking(getData.data[0]);
      }
    }
  } catch (e) {
    console.error(`[Beds24 API] Error fetching booking for deposit calculation:`, e);
  }

  // Fallback a Supabase si no se obtuvo el precio desde Beds24
  if (!bookingPrice) {
    try {
      const { data: dbB } = await supabase
        .from('beds24_reservations')
        .select('price, status, channel')
        .eq('id', String(bookId))
        .maybeSingle();
      if (dbB) {
        bookingPrice = Number(dbB.price || 0);
        if (dbB.status) currentStatus = dbB.status;
        if (!isExpedia) isExpedia = isExpediaBeds24Booking(dbB);
        if (!isOtaBooking) isOtaBooking = isOtaBeds24Booking(dbB);
      }
    } catch (_) {}
  }

  const newDeposit = currentDeposit + Number(amount);
  const is50PercentMet = (bookingPrice > 0)
    ? (newDeposit >= (bookingPrice * 0.5 - 0.01))
    : (newDeposit > 0);
  // Venta directa: cualquier comprobante aprobado (30 %, 40 %, 50 %…) confirma la reserva. Las OTA mantienen su regla (50 %).
  const confirmOnAnyPayment = !isOtaBooking && Number(amount) > 0;
  const targetStatus = (is50PercentMet || confirmOnAnyPayment)
    ? 'confirmed'
    : (currentStatus === 'confirmed' ? 'confirmed' : 'request');

  const payload = [
    {
      id: Number(bookId),
      bookId: Number(bookId),
      // Expedia con menos del 50 %: no se toca el estado (conserva el suyo). Con el 50 % o más se confirma como en cualquier reserva.
      ...((isExpedia && !is50PercentMet) ? {} : { status: targetStatus }),
      deposit: newDeposit,
      invoiceItems: [
        {
          description,
          type: 'payment',
          amount: Number(amount)
        }
      ]
    }
  ];

  console.log(`[Beds24 API] Adding payment of ${amount} to booking ${bookId} (previous deposit: ${currentDeposit}, new deposit: ${newDeposit})`);
  const res = await fetch('https://api.beds24.com/v2/bookings', {
    method: 'POST',
    headers: {
      'token': token,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(payload),
    cache: 'no-store'
  });

  if (!res.ok) {
    const errText = await res.text();
    console.error(`[Beds24 API] Error adding payment: ${errText}`);
    return false;
  }

  const data = await res.json();
  console.log(`[Beds24 API] Add payment response:`, JSON.stringify(data));
  
  if (data && data.success === false) {
    console.error(`[Beds24 API] Add payment failed (root success false):`, data.error || data.message || 'Unknown error');
    return false;
  }
  
  if (data && Array.isArray(data.data)) {
    const firstResult = data.data[0];
    if (firstResult && firstResult.success === false) {
      console.error(`[Beds24 API] Add payment failed for booking:`, JSON.stringify(firstResult.errors || firstResult.message));
      return false;
    }
  }
  
  clearBeds24Cache();
  return true;
}

/**
 * Registrar un pago en Beds24 detectando si la reserva pertenece a un grupo de condominios.
 * Si pertenece a un grupo, distribuye el monto proporcionalmente al saldo pendiente de cada unidad.
 */
export async function addBeds24GroupPayment(
  bookId: number | string,
  totalAmount: number,
  description: string = 'Pago por transferencia'
): Promise<boolean> {
  try {
    const token = await getBeds24Token();
    const resTarget = await fetch(`https://api.beds24.com/v2/bookings?id=${bookId}&includeInvoice=true`, {
      headers: { 'token': token },
      cache: 'no-store'
    });
    if (!resTarget.ok) return addBeds24Payment(bookId, totalAmount, description);
    const jsonTarget = await resTarget.json();
    if (!jsonTarget.success || !jsonTarget.data || jsonTarget.data.length === 0) {
      return addBeds24Payment(bookId, totalAmount, description);
    }

    const targetB = jsonTarget.data[0];
    const targetName = `${targetB.firstName || ''} ${targetB.lastName || ''}`.trim().toLowerCase();
    const targetPhone = (targetB.phone || targetB.mobile || targetB.guestPhone || '').trim();

    const resSiblings = await fetch(`https://api.beds24.com/v2/bookings?arrivalFrom=${targetB.arrival}&arrivalTo=${targetB.arrival}&includeInvoice=true`, {
      headers: { 'token': token },
      cache: 'no-store'
    });
    if (!resSiblings.ok) return addBeds24Payment(bookId, totalAmount, description);
    const jsonSiblings = await resSiblings.json();
    const allArrival = jsonSiblings.data || [];

    const isOTA = (bookingObj: any) => {
      const channel = String(`${bookingObj.referer || ''} ${bookingObj.source || ''} ${bookingObj.apiSource || ''}`).toLowerCase();
      return ['booking.com', 'airbnb', 'expedia'].some(c => channel.includes(c));
    };
    const targetIsOta = isOTA(targetB);

    const group = allArrival.filter((b: any) => {
      if (b.departure !== targetB.departure) return false;
      if (String(b.status) === '0' || b.status === 'cancelled') return false;

      const bIsOta = isOTA(b);
      if (targetIsOta !== bIsOta) return false;

      const bName = `${b.firstName || ''} ${b.lastName || ''}`.trim().toLowerCase();
      const bPhone = (b.phone || b.mobile || b.guestPhone || '').trim();
      const sameName = bName && targetName && (bName.includes(targetName) || targetName.includes(bName));
      const samePhone = bPhone && targetPhone && (bPhone.includes(targetPhone) || targetPhone.includes(bPhone));

      return (targetIsOta || bIsOta) ? !!sameName : !!samePhone;
    });

    if (group.length <= 1) {
      return addBeds24Payment(bookId, totalAmount, description);
    }

    console.log(`[Beds24 Group Payment] Group detected (${group.length} condos). Distributing $${totalAmount}`);
    let groupTotalBalance = 0;
    const items = group.map((b: any) => {
      const price = Number(b.price || 0);
      const dep = Number(b.deposit || 0);
      const bal = Math.max(0, price - dep);
      groupTotalBalance += bal;
      return { b, price, dep, bal };
    });

    let allSuccess = true;
    for (const item of items) {
      const prop = groupTotalBalance > 0 ? (item.bal / groupTotalBalance) : (1 / items.length);
      const shareAmount = Math.round(totalAmount * prop * 100) / 100;
      if (shareAmount <= 0) continue;

      const newDep = item.dep + shareAmount;
      const is50PercentMet = (item.price > 0)
        ? (newDep >= (item.price * 0.5 - 0.01))
        : (newDep > 0);
      // Venta directa: cualquier comprobante aprobado confirma la reserva (las OTA mantienen su regla del 50 %)
      const confirmOnAnyPayment = !isOtaBeds24Booking(item.b) && shareAmount > 0;
      const targetStatus = (is50PercentMet || confirmOnAnyPayment)
        ? 'confirmed'
        : (item.b.status === 'confirmed' ? 'confirmed' : 'request');

      const payload = [
        {
          id: Number(item.b.id),
          bookId: Number(item.b.id),
          ...((isExpediaBeds24Booking(item.b) && !is50PercentMet) ? {} : { status: targetStatus }),
          deposit: newDep,
          invoiceItems: [
            {
              description: `${description} (Grupo ${items.length} habs)`,
              type: 'payment',
              amount: shareAmount
            }
          ]
        }
      ];

      const postRes = await fetch('https://api.beds24.com/v2/bookings', {
        method: 'POST',
        headers: { 'token': token, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        cache: 'no-store'
      });
      if (!postRes.ok) allSuccess = false;
    }

    // Sincronizar todas las habitaciones del grupo en la base de datos local
    try {
      const groupIds = group.map((b: any) => String(b.id));
      const idsQuery = groupIds.map((id: string) => `id=${encodeURIComponent(id)}`).join('&');
      const resUpdated = await beds24FetchTracked(
        'grupo:sync_abono',
        'reserva-grupo',
        `https://api.beds24.com/v2/bookings?${idsQuery}&includeInvoice=true`,
        {
          headers: { 'token': token },
          cache: 'no-store'
        },
        { ids: groupIds }
      );
      if (resUpdated.ok) {
        const jsonUpdated = await resUpdated.json();
        if (jsonUpdated.success && Array.isArray(jsonUpdated.data)) {
          for (const rawB of jsonUpdated.data) {
            await syncBeds24BookingLocal(rawB);
          }
          console.log(`[Beds24 Group Payment] Sincronizados de forma síncrona en Supabase: ${groupIds.join(',')}`);
        }
      }
    } catch (syncErr) {
      console.error("[Beds24 Group Payment] Error al sincronizar grupo tras abono:", syncErr);
    }

    clearBeds24Cache();
    return allSuccess;
  } catch (err) {
    console.error("[Beds24 Group Payment Error]:", err);
    return addBeds24Payment(bookId, totalAmount, description);
  }
}



/** Descripción de la línea de factura del cargo por huéspedes extra (la misma que crea el portal de venta) */
export const EXTRA_GUEST_CHARGE_LABEL = 'Huéspedes adicionales';

/**
 * Diferencia de precio total al pasar de oldGuests a newGuests en una estancia directa. En venta directa el huésped
 * extra cuesta 500 con el impuesto ya incluido. Positiva si hay más huéspedes extra, negativa si hay menos.
 */
export function getExtraGuestPriceDelta(
  roomNameOrId: any,
  oldGuests: number,
  newGuests: number,
  nights: number,
  capacitySettings?: Record<string, any>
): number {
  const { base, max } = getCapacityRules(roomNameOrId, capacitySettings);
  // Si los huéspedes guardados superan la capacidad máxima son datos de grupo/antiguos: no es un cambio real de ocupación
  if (oldGuests > max) return 0;
  const extraDelta = Math.max(0, newGuests - base) - Math.max(0, oldGuests - base);
  if (!Number.isFinite(extraDelta) || extraDelta === 0 || !(nights > 0)) return 0;
  const extraPrice = capacitySettings?.extra_guest_price !== undefined ? Number(capacitySettings.extra_guest_price) : 500;
  const delta = extraDelta * extraPrice * nights;
  return Number.isFinite(delta) ? delta : 0;
}

/**
 * Reparte el total de una reserva directa entre la línea de habitación y la línea de "Huéspedes adicionales", igual
 * que el portal de venta. La línea de extras es el registro de lo que realmente se cobró por huéspedes extra: solo se
 * mueve por el cambio de huéspedes de esta edición (no se deduce de la ocupación, porque un extra puede haberse
 * regalado). Devuelve null si el precio enviado no es el actual más el recargo de este cambio (p. ej. tarifa editada
 * a mano): en ese caso quien llama debe dejar el comportamiento de siempre.
 */
export function splitExtraGuestCharge(args: {
  price: number;
  currentPrice: number;
  existingExtraAmount: number;
  oldGuests: number;
  newGuests: number;
  roomId: any;
  nights: number;
  capacitySettings?: Record<string, any>;
}): { roomAmount: number; extraAmount: number; extraGuests: number; extraPrice: number } | null {
  const { price, currentPrice, existingExtraAmount, oldGuests, newGuests, roomId, nights, capacitySettings } = args;
  if (![price, currentPrice, existingExtraAmount, oldGuests, newGuests, nights].every(Number.isFinite) || nights <= 0) return null;
  const delta = getExtraGuestPriceDelta(roomId, oldGuests, newGuests, nights, capacitySettings);
  if (Math.abs(price - (currentPrice + delta)) > 1) return null;
  const extraPrice = capacitySettings?.extra_guest_price !== undefined ? Number(capacitySettings.extra_guest_price) : 500;
  if (!(extraPrice > 0)) return null;
  const extraAmount = Math.min(Math.max(0, existingExtraAmount + delta), price);
  return {
    roomAmount: price - extraAmount,
    extraAmount,
    extraGuests: extraAmount > 0 ? Math.round(extraAmount / (extraPrice * nights)) : 0,
    extraPrice
  };
}

/**
 * Reparte la variación de cargo de huéspedes extra (fee) entre las habitaciones del grupo. Si sube, se carga a la
 * habitación con más huéspedes por encima de su base. Si baja, solo se devuelve lo que está realmente cobrado en las
 * líneas de "Huéspedes adicionales" (de mayor a menor): un extra regalado o no cobrado no baja el precio.
 */
export function allocateGroupExtraFee(
  members: { id: string; guestsOverBase: number; price: number; extraAmount: number }[],
  fee: number
): { id: string; price: number; extraAmount: number }[] {
  const out = members.map(m => ({ id: m.id, price: m.price, extraAmount: m.extraAmount }));
  if (!Number.isFinite(fee) || fee === 0 || !out.length) return out;
  if (fee > 0) {
    let j = 0;
    members.forEach((m, i) => { if (m.guestsOverBase > members[j].guestsOverBase) j = i; });
    out[j].price += fee;
    out[j].extraAmount += fee;
    return out;
  }
  let reduce = -fee;
  const order = out.map((_, i) => i).sort((a, b) => out[b].extraAmount - out[a].extraAmount);
  for (const i of order) {
    if (reduce <= 0) break;
    const take = Math.min(reduce, out[i].extraAmount);
    out[i].extraAmount -= take;
    out[i].price -= take;
    reduce -= take;
  }
  return out;
}

/** Extrae con máxima precisión números telefónicos de cualquier objeto de reserva de Beds24/OTAs */
export function extractPhoneFromBookingData(b: any): string | null {
  if (!b) return null;

  // Contexto textual completo para detectar Room Reservation ID o referencias
  const contextText = [
    b.apiMessage,
    b.notes,
    b.comments,
    b.guestComments,
    b.info,
    b.message,
    b.groupNote
  ].filter(Boolean).join(' ');

  const roomResMatch = contextText.match(/Room\s*R?servation\s*Id:\s*(\d+)/i);
  const roomReservationId = roomResMatch ? roomResMatch[1] : null;

  const bookingIdStr = String(b.id || '').replace(/\D/g, '');
  const masterIdStr = String(b.masterId || '').replace(/\D/g, '');
  const apiRefStr = String(b.apiReference || '').replace(/\D/g, '');

  const isCandidateDummy = (candPhone: string): boolean => {
    if (!candPhone) return true;
    const digits = candPhone.replace(/\D/g, '');
    if (digits.length < 8) return true;
    if (/^(\d)\1+$/.test(digits)) return true; // 11111111111, 0000000000
    if (digits === '1234567890' || digits === '0123456789' || digits === '9876543210') return true;
    if (isVirtualPhone(candPhone)) return true; // Intermediario de una OTA (ver virtual-phone.ts)

    if (bookingIdStr && (digits === bookingIdStr || digits.endsWith(bookingIdStr))) return true;
    if (masterIdStr && (digits === masterIdStr || digits.endsWith(masterIdStr))) return true;
    if (apiRefStr && apiRefStr.length >= 6 && (digits === apiRefStr || digits.endsWith(apiRefStr))) return true;

    if (roomReservationId && (digits === roomReservationId || digits.endsWith(roomReservationId))) {
      return true;
    }

    const channelLower = String(b.channel || b.referer || b.apiSource || '').toLowerCase();
    if (channelLower.includes('booking') && /^(?:1|52|34|44|33|39|49)?(6[3-7]\d{8})$/.test(digits)) {
      return true;
    }

    return false;
  };

  // 1. Campos telefónicos explícitos
  const explicitCandidates = [
    b.phone,
    b.mobile,
    b.guestPhone,
    b.guestMobile,
    b.phone1,
    b.phone2,
    b.telephone
  ];
  for (const cand of explicitCandidates) {
    // La extensión se mira antes de normalizar: después quedaría pegada al número
    if (cand && !hasPhoneExtension(cand)) {
      const norm = normalizePhone(String(cand), b.country2 || b.country || b.guestCountry2 || b.guestCountry);
      const digits = norm.replace(/\D/g, '');
      if (digits.length >= 9 && !isCandidateDummy(norm)) {
        return norm;
      }
    }
  }

  // 2. Extraer de campos de texto (notes, comments, messages, infoItems)
  const textPool: string[] = [];
  if (b.notes) textPool.push(String(b.notes));
  if (b.comments) textPool.push(String(b.comments));
  if (b.guestComments) textPool.push(String(b.guestComments));
  if (b.message) textPool.push(String(b.message));
  if (b.apiMessage) textPool.push(String(b.apiMessage));
  if (b.custom1) textPool.push(String(b.custom1));
  if (b.custom2) textPool.push(String(b.custom2));
  if (b.custom3) textPool.push(String(b.custom3));
  if (b.custom4) textPool.push(String(b.custom4));
  if (b.custom5) textPool.push(String(b.custom5));

  if (Array.isArray(b.messages)) {
    b.messages.forEach((m: any) => {
      if (m && (m.message || m.text || m.body)) {
        textPool.push(String(m.message || m.text || m.body));
      }
    });
  }

  if (Array.isArray(b.infoItems)) {
    b.infoItems.forEach((it: any) => {
      if (it && it.text) textPool.push(String(it.text));
    });
  }

  const rawFullText = textPool.join(' ');
  if (!rawFullText.trim()) return null;

  // Pre-sanitizar caracteres unicode, espacios duros y guiones no estándar para que cualquier regex los detecte
  const fullText = rawFullText
    .replace(/[\u200B-\u200D\uFEFF\u202A-\u202E]/g, '')
    .replace(/[\u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]/g, ' ')
    .replace(/[\u2010-\u2015\u2212]/g, '-');

  // Patrón A: Palabras clave (tel, cel, whats, wapp, contacto, numero, etc.)
  const kwMatch = fullText.match(/(?:tel|cel|phone|whats|wapp|m[oó]vil|contacto|n[uú]mero|num|wa\.me)[\s:=]*([+\d\s().-]{8,25})/i);
  if (kwMatch && kwMatch[1]) {
    const rawCandidate = kwMatch[1].trim();
    const norm = normalizePhone(rawCandidate, b.country2 || b.country || b.guestCountry2 || b.guestCountry);
    const digits = norm.replace(/\D/g, '');
    if (digits.length >= 9 && !isCandidateDummy(norm)) {
      return norm;
    }
  }

  // Patrón B: Formato internacional con signo +
  const intlMatches = fullText.match(/\+\d{1,3}[\s.-]?\(?\d{2,4}\)?[\s.-]?\d{3,4}[\s.-]?\d{3,4}/g);
  if (intlMatches) {
    for (const rawCandidate of intlMatches) {
      const norm = normalizePhone(rawCandidate, b.country2 || b.country || b.guestCountry2 || b.guestCountry);
      const digits = norm.replace(/\D/g, '');
      if (digits.length >= 9 && !isCandidateDummy(norm)) {
        return norm;
      }
    }
  }

  // Patrón B2: Formato internacional flexible con espacios o separadores libres (ej: +34 639 36 79 30 o +52 1 958 116 8698)
  const flexibleIntlMatches = fullText.match(/(?:\+|00)\s*(?:\d[\s().-]*){8,16}\d/g);
  if (flexibleIntlMatches) {
    for (const rawCandidate of flexibleIntlMatches) {
      const digits = rawCandidate.replace(/\D/g, '');
      if (digits.length >= 9 && digits.length <= 16 && !isCandidateDummy(rawCandidate)) {
        const norm = normalizePhone(rawCandidate, b.country2 || b.country || b.guestCountry2 || b.guestCountry);
        if (norm && !isCandidateDummy(norm)) {
          return norm;
        }
      }
    }
  }

  // Patrón C: Formato mexicano estándar de 10 dígitos (ej: 958 116 8698 o 55 1234 5678)
  const mxMatches = fullText.match(/\b([2-9]\d{2}[\s.-]?\d{3}[\s.-]?\d{4})\b/g);
  if (mxMatches) {
    for (const rawCandidate of mxMatches) {
      const norm = normalizePhone(rawCandidate, b.country2 || b.country || b.guestCountry2 || b.guestCountry || 'MX');
      const digits = norm.replace(/\D/g, '');
      if (digits.length >= 10 && !isCandidateDummy(norm)) {
        return norm;
      }
    }
  }

  // Patrón D: Secuencias continuas de 10 a 13 dígitos que no sean el ID de reserva
  const seqMatches = fullText.match(/\b\d{10,13}\b/g);
  if (seqMatches) {
    for (const rawCandidate of seqMatches) {
      const norm = normalizePhone(rawCandidate, b.country2 || b.country || b.guestCountry2 || b.guestCountry);
      const digits = norm.replace(/\D/g, '');
      if (digits.length >= 10 && !isCandidateDummy(norm)) {
        return norm;
      }
    }
  }

  return null;
}

/** Actualiza el teléfono de una reserva directamente en la API de Beds24 (siempre en formato canónico de dígitos puros) */
export async function updateBeds24BookingPhone(bookingId: string | number, phone: string): Promise<boolean> {
  if (!bookingId || !phone) return false;
  try {
    const token = await getBeds24Token();
    const cleanId = Number(String(bookingId).replace(/\D/g, ''));
    if (!cleanId) return false;

    // Normalizar a dígitos puros (ej: 14188064416) para que ninguna OTA o Beds24 atore plantillas
    const cleanPhone = normalizePhone(phone);
    if (!cleanPhone) return false;

    const payload = [{ id: cleanId, phone: cleanPhone, mobile: cleanPhone }];
    const res = await fetch('https://api.beds24.com/v2/bookings', {
      method: 'POST',
      headers: {
        'token': token,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(payload),
      cache: 'no-store'
    });

    if (res.ok) {
      console.log(`[Beds24 API] ✅ Teléfono ${maskPhone(phone)} sincronizado con éxito para reserva ${bookingId}`);
      return true;
    } else {
      const errText = await res.text();
      console.warn(`[Beds24 API] Fallo al actualizar teléfono para reserva ${bookingId}:`, errText);
      return false;
    }
  } catch (err) {
    console.error(`[Beds24 API] Error actualizando teléfono en Beds24:`, err);
    return false;
  }
}

/** Guarda el correo de contacto en una o varias reservas de Beds24 (solo ese campo). true solo si Beds24 acepta todas. */
export async function updateBeds24BookingEmail(bookingIds: (string | number)[], email: string): Promise<boolean> {
  const payload = bookingIds.map(id => ({ id: Number(id), email })).filter(p => p.id > 0);
  if (payload.length === 0 || !email) return false;
  try {
    const token = await getBeds24Token();
    const res = await fetch('https://api.beds24.com/v2/bookings', {
      method: 'POST',
      headers: { 'token': token, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      cache: 'no-store'
    });
    const json = await res.json().catch(() => null);
    const results: Array<{ success?: boolean }> = Array.isArray(json) ? json : (Array.isArray(json?.data) ? json.data : []);
    if (res.ok && !results.some(r => r?.success === false)) return true;
    console.warn(`[Beds24 API] No se pudo guardar el correo (reservas ${payload.map(p => p.id).join(', ')}): HTTP ${res.status}`);
    return false;
  } catch (err) {
    console.error('[Beds24 API] Error guardando el correo:', (err as Error)?.message);
    return false;
  }
}

/**
 * Mapea e inserta una reserva de Beds24 en la tabla local de Supabase 'beds24_reservations'.
 * Beds24 es la fuente de verdad: esta función siempre guarda lo que Beds24 devuelve.
 *
 * `overrides.phone` existe solo para el caso de "acabamos de escribir este valor en Beds24 nosotros
 * mismos, en esta misma petición, y vamos a releer Beds24 de inmediato": Beds24 tarda en propagar
 * internamente sus propias escrituras, así que una lectura hecha milisegundos después de nuestro POST
 * puede devolver el valor anterior. En ese caso concreto confiamos en lo que acabamos de enviarle a
 * Beds24 (no en lo que Supabase ya tenía) en lugar de re-preguntarle algo que todavía no actualizó.
 * El resto de sincronizaciones (lote, rango nocturno, webhooks entrantes) no pasan este parámetro y
 * siguen tomando a Beds24 como autoridad sin condiciones.
 */
export async function syncBeds24BookingLocal(b: any, overrides?: { phone?: string }): Promise<any> {
  const arrivalDate = b.arrival ? new Date(b.arrival) : null;
  const departureDate = b.departure ? new Date(b.departure) : null;
  const nights = (arrivalDate && departureDate)
    ? Math.max(1, Math.round((departureDate.getTime() - arrivalDate.getTime()) / (1000 * 60 * 60 * 24)))
    : 1;

  const rawSource = String(`${b.referer || ''} ${b.source || ''} ${b.apiSource || ''} ${b.apiReference || ''}`).toLowerCase();
  const guestNameUpper = `${b.firstName || ''} ${b.lastName || ''}`.toUpperCase();

  let channel = 'Directo';
  if (rawSource.includes('airbnb') || guestNameUpper.includes('PAGADO A')) channel = 'Airbnb';
  else if (rawSource.includes('booking') || guestNameUpper.includes('PAGADO B')) channel = 'Booking.com';
  else if (rawSource.includes('expedia')) channel = 'Expedia';
  else if (rawSource.includes('walk-in')) channel = 'Walk-in';
  else if (rawSource.includes('whatsapp') || rawSource.includes('n8n') || rawSource.includes('wapp')) channel = 'WhatsApp';
  else if (rawSource.includes('google') || rawSource.includes('gpa') || rawSource.includes('hpa')) channel = 'Google';
  else if (rawSource.includes('jaroje') || rawSource.includes('condominiosjaroje')) channel = 'Directo'; // escritas a mano en Beds24 con la cuenta del hotel
  else if (rawSource.includes('beds24')) channel = 'Google';

  const roomData = getRoomMetadata(b.roomId, b.roomName);
  const unitName = getUnitName(b.roomId, b.unitId);
  const displayRoomName = unitName 
    ? (roomData.nombre.includes(unitName) ? roomData.nombre : `${roomData.nombre} (${unitName})`)
    : roomData.nombre;

  // Calcular pagos registrados en invoiceItems (Beds24)
  let actualPaid = 0;
  let totalInvoiceCharges = 0;
  if (b.invoiceItems && Array.isArray(b.invoiceItems)) {
    b.invoiceItems.forEach((item: any) => {
      const itemBookingId = String(item.bookingId || item.bookId || '');
      if (itemBookingId && itemBookingId !== String(b.id)) {
        return;
      }
      const qty = Number(item.qty || 0);
      const price = Number(item.price || 0);
      const lineTotal = item.lineTotal !== undefined ? Number(item.lineTotal) : (qty * price);
      if (isInvoicePayment(item)) {
        actualPaid += Math.abs(lineTotal);
      } else {
        totalInvoiceCharges += lineTotal;
      }
    });
  }

  const priceVal = (b.price !== undefined && b.price !== null && b.price !== '') ? Number(b.price) : 0;
  let ishVal = 0;
  if (b.rateDescription) {
    const ishMatch = b.rateDescription.match(/(?:ISH|Lodging Tax|Impuesto sobre.*hospedaje)[^\n]*?(\d+(?:\.\d+)?)\s*(?:MXN|USD|\$)/i);
    if (ishMatch) {
      ishVal = Number(ishMatch[1]);
    }
  }
  const finalPriceVal = priceVal + ishVal;

  // Cargar pricing rules, capacitySettings y otaMultipliers de la base de datos
  let rulesList: any[] = [];
  let capacitySettings: any = null;
  let otaMultipliers = { ...OTA_MULTIPLIERS };

  try {
    const { data: rulesData } = await supabase.from('pricing_rules').select('*');
    if (rulesData) rulesList = rulesData;
  } catch (err) {
    console.error("Error al obtener pricing_rules:", err);
  }

  try {
    const { data: settingsRow } = await supabase
      .from('settings')
      .select('value')
      .eq('key', 'capacity_settings')
      .maybeSingle();
    if (settingsRow && settingsRow.value) {
      capacitySettings = typeof settingsRow.value === 'string' ? JSON.parse(settingsRow.value) : settingsRow.value;
    }
  } catch (err) {
    console.error("Error al obtener capacity_settings:", err);
  }

  try {
    const { data: otaRow } = await supabase
      .from('settings')
      .select('value')
      .eq('key', 'ota_multipliers')
      .maybeSingle();
    if (otaRow && otaRow.value) {
      const parsed = typeof otaRow.value === 'string' ? JSON.parse(otaRow.value) : otaRow.value;
      if (parsed.airbnb) otaMultipliers.airbnb = Number(parsed.airbnb);
      if (parsed.booking) otaMultipliers.booking = Number(parsed.booking);
      if (parsed.google) otaMultipliers.google = Number(parsed.google);
      if (parsed.expedia) otaMultipliers.expedia = Number(parsed.expedia);
    }
  } catch (err) {
    console.error("Error al obtener ota_multipliers:", err);
  }

  const isOTA = ['Airbnb', 'Booking.com', 'Expedia'].includes(channel);

  const otaIsAlreadyAdjusted = await checkIfOtaIsAlreadyAdjusted(
    b,
    priceVal,
    channel,
    rulesList,
    capacitySettings,
    otaMultipliers
  );

  // Para reservas OTA (Airbnb, Booking, Expedia), totalInvoiceCharges representa el payout de la OTA,
  // no el precio total de la reserva pagado por el huésped. Usamos finalPriceVal directamente.
  // Sin embargo, si la reserva fue reasignada y ajustada por nuestra app, o si totalInvoiceCharges es exactamente igual al price de Beds24 (priceVal),
  // no debemos sumar de nuevo ishVal de la rateDescription estática.
  const isProtectedOta = ['airbnb', 'booking', 'expedia'].some(ota => channel.toLowerCase().includes(ota));
  const calculatedCharges = isOTA 
    ? (isProtectedOta ? finalPriceVal : (otaIsAlreadyAdjusted || totalInvoiceCharges === priceVal ? priceVal : finalPriceVal)) 
    : (totalInvoiceCharges > 0 ? totalInvoiceCharges : finalPriceVal);
  const calculatedBalance = Math.max(0, calculatedCharges - actualPaid);

  // Airbnb cobra el 100% online por adelantado: con un pago registrado en Beds24 el huésped ya pagó todo.
// (Payments solo trae el payout; la comisión y el ISH los retiene Airbnb: payout + comisión + ISH = total).
// Booking ya registra el pago completo, por eso no entra en esta regla.
  // (el campo 'deposit' de Beds24 en estas OTAs no refleja el pago real).
  const isCollectOtaChannel = /airbnb/i.test(String(channel || ''));
  const depositVal = (isCollectOtaChannel && actualPaid > 0)
    ? Math.max(actualPaid, calculatedCharges)
    : ((b.deposit !== undefined && Number(b.deposit) > 0) ? Number(b.deposit) : (actualPaid > 0 ? actualPaid : 0));
  // Para reservas OTA canal-collect, el saldo restante al huésped en el hotel siempre es 0
  const balanceVal = isOTA 
    ? ((actualPaid > 0 || depositVal > 0) ? 0 : Math.max(0, calculatedCharges - depositVal)) 
    : Math.max(0, calculatedCharges - depositVal);

  let phone = extractPhoneFromBookingData(b);
  let email = cleanGuestEmail(b.email);

  // Si Beds24 no devuelve teléfono o correo real (p. ej. envía un proxy de OTA), conservar lo real que ya tuviéramos en Supabase
  if ((!phone || !email) && b.id) {
    try {
      const { data: prevDb } = await supabase
        .from('beds24_reservations')
        .select('guest_phone, guest_email')
        .eq('id', String(b.id))
        .maybeSingle();
      if (!phone) {
        const candidateDb = prevDb?.guest_phone;
        if (candidateDb && !isDummyOrInvalidPhone(candidateDb, b.notes || b.comments || b.apiMessage, channel)) {
          phone = candidateDb;
        }
      }
      if (!email) {
        const candidateEmail = cleanGuestEmail(prevDb?.guest_email);
        if (candidateEmail) email = candidateEmail;
      }
    } catch (_) {}
  }

  // En las reservas de OTA el contacto que trae Beds24 es falso: manda el de la app
  if (b.id) {
    const holder = [{
      id: String(b.id),
      channel,
      guest_name: `${b.firstName || ''} ${b.lastName || ''}`.trim(),
      guest_phone: phone as string | null,
      guest_email: email as string | null,
    }];
    await protectOtaContacts(holder);
    phone = holder[0].guest_phone;
    email = holder[0].guest_email;
  }

  if (overrides?.phone !== undefined) {
    phone = overrides.phone;
  }

  // Una reserva de Airbnb/Booking/Expedia con pago registrado en Payments se guarda confirmada (ver lib/beds24-status.ts)
  const dbStatus = mapBeds24Status(b.status, { channel, actualPaid });

  // Misma forma de fila que el listado completo (precio = precio de Beds24 + ISH; unidad = nombre de la habitación)
  const row = toReservationRow({
    id: b.id,
    masterId: b.masterId,
    check_in: b.arrival,
    check_out: b.departure,
    guest_name: `${b.firstName || ''}${b.lastName ? ' ' + b.lastName : ''}`.trim() || 'Huésped',
    guest_phone: phone || null,
    guest_email: email,
    status: dbStatus,
    channel,
    room_name: displayRoomName,
    room: unitName || '',
    room_id: b.roomId,
    price_estimate: finalPriceVal,
    deposit: depositVal,
    balance: balanceVal,
    num_adult: b.numAdult ? Number(b.numAdult) : 1,
    num_child: b.numChild ? Number(b.numChild) : 0,
    notes: b.info || b.notes || null,
    invoiceItems: b.invoiceItems,
    actualPaid,
    commission: Number(b.commission || 0),
    rate_description: b.rateDescription || '',
    comments: b.comments || b.info || b.notes || null,
    booking_time: b.bookingTime || b.arrival || null,
    cancelled_at: dbStatus === 'cancelled' ? (b.cancelTime || b.modifiedTime || null) : null,
  });
  b.invoiceItems = row.invoice_items;

  const { data, error } = await supabase.from('beds24_reservations').upsert(row);

  if (error) {
    console.error(`[Supabase Sync] Error al hacer upsert de B24:${b.id}:`, error);
  } else if (dbStatus === 'cancelled') {
    // Si la reserva está cancelada, limpiar y revertir automáticamente sus transacciones en Finanzas
    try {
      const { deleteCancelledReservationFinances } = await import('@/lib/finances');
      await deleteCancelledReservationFinances(String(b.id), 'Sincronización de reserva cancelada desde Beds24', b.cancelTime || b.modifiedTime);
    } catch (finErr) {
      console.error(`[Supabase Sync] Error limpiando finanzas para reserva cancelada ${b.id}:`, finErr);
    }

    // Si la reserva tiene teléfono y su fecha de salida es actual/futura, notificar cancelación por WhatsApp (con deduplicación atómica)
    const isFutureOrCurrent = !b.departure || new Date(b.departure).getTime() >= Date.now() - 24 * 60 * 60 * 1000;
    if (phone && isFutureOrCurrent) {
      try {
        const { sendTemplate4_DisponibilidadLiberada } = await import('@/lib/whatsapp');
        const normalizedBooking = {
          id: b.id,
          guest_name: `${b.firstName || ''}${b.lastName ? ' ' + b.lastName : ''}`.trim() || (b.guestName || 'Huésped'),
          phone: phone
        };
        await sendTemplate4_DisponibilidadLiberada(normalizedBooking, false);
      } catch (waErr) {
        console.error(`[Supabase Sync] Error enviando WhatsApp de cancelación para reserva ${b.id}:`, waErr);
      }
    }
  }
  return { data, error };
}

/**
 * Si Beds24 no trae un teléfono o correo válido (vacío o intermediario de una OTA), se conserva el real que ya teníamos guardado,
 * p. ej. el que el huésped o recepción registraron. Nunca se recuperan teléfonos ni correos intermediarios/falsos de OTAs.
 */
export async function keepStoredPhones(rows: { id: string; guest_phone: string | null; guest_email?: string | null; channel?: string | null }[]): Promise<void> {
  const missing = rows.filter(r => !r.guest_phone || !r.guest_email);
  try {
    for (let i = 0; i < missing.length; i += 100) {
      const chunk = missing.slice(i, i + 100);
      const { data, error } = await supabase.from('beds24_reservations').select('id, guest_phone, guest_email').in('id', chunk.map(r => r.id));
      if (error) {
        console.error('[Beds24 Sync] No se pudieron leer los contactos guardados:', error.message);
        continue;
      }
      const stored = new Map((data || []).map((p: { id: string | number; guest_phone?: string | null; guest_email?: string | null }) => [String(p.id), p]));
      for (const row of chunk) {
        const prev = stored.get(row.id);
        if (!prev) continue;
        if (!row.guest_phone && prev.guest_phone && !isDummyOrInvalidPhone(prev.guest_phone, null, row.channel)) {
          row.guest_phone = prev.guest_phone;
        }
        if (!row.guest_email) {
          const validEmail = cleanGuestEmail(prev.guest_email);
          if (validEmail) row.guest_email = validEmail;
        }
      }
    }
  } catch (err) {
    console.error('[Beds24 Sync] Error conservando contactos guardados:', err);
  }
}

// Sincronizar un rango histórico específico de reservas de Beds24 en Supabase
export async function syncBeds24ReservationsRange(
  fromDateStr: string,
  toDateStr: string
): Promise<{ success: boolean; count: number }> {
  console.log(`[Beds24 Range Sync] Iniciando sincronización desde ${fromDateStr} hasta ${toDateStr}...`);
  const token = await getBeds24Token();
  const bookingsArray = await fetchAllRawBeds24Bookings(fromDateStr, toDateStr, true);

  let dynamicSettings: any = null;
  try {
    const { data: settingsData } = await supabase
      .from('settings')
      .select('value')
      .eq('key', 'pricing_unit_settings')
      .maybeSingle();
    if (settingsData && settingsData.value) {
      dynamicSettings = typeof settingsData.value === 'string' ? JSON.parse(settingsData.value) : settingsData.value;
    }
  } catch (err) {
    console.error("[Beds24 Range Sync] Error al obtener dynamicSettings:", err);
  }

  const ROOM_MAP = [
    { roomId: '679077', units: [{ unitId: '1', name: '301' }, { unitId: '2', name: '302' }, { unitId: '3', name: '303' }, { unitId: '4', name: '304' }, { unitId: '5', name: '305' }, { unitId: '6', name: '306' }] },
    { roomId: '679087', units: [{ unitId: '1', name: '402' }] },
    { roomId: '679091', units: [{ unitId: '1', name: '201' }, { unitId: '2', name: '202' }, { unitId: '3', name: '203' }, { unitId: '4', name: '204' }, { unitId: '5', name: '205' }, { unitId: '6', name: '206' }] },
    { roomId: '679092', units: [{ unitId: '1', name: '101' }, { unitId: '2', name: '102' }, { unitId: '3', name: '103' }, { unitId: '4', name: '104' }, { unitId: '5', name: '105' }, { unitId: '6', name: '106' }, { unitId: '7', name: '107' }] },
    { roomId: '679093', units: [{ unitId: '1', name: '401' }] }
  ];

  const unitMap: Record<string, Record<string, string>> = {};
  ROOM_MAP.forEach(r => {
    unitMap[r.roomId] = {};
    r.units.forEach(u => {
      unitMap[r.roomId][u.unitId] = u.name;
    });
  });

  const LOCAL_ROOM_ID = '685542';

  // Cargar pricing rules, capacitySettings y otaMultipliers de la base de datos
  let rulesList: any[] = [];
  let capacitySettings: any = null;
  let otaMultipliers = { ...OTA_MULTIPLIERS };

  try {
    const { data: rulesData } = await supabase.from('pricing_rules').select('*');
    if (rulesData) rulesList = rulesData;
  } catch (err) {
    console.error("Error al obtener pricing_rules en syncBeds24ReservationsRange:", err);
  }

  try {
    const { data: settingsRow } = await supabase
      .from('settings')
      .select('value')
      .eq('key', 'capacity_settings')
      .maybeSingle();
    if (settingsRow && settingsRow.value) {
      capacitySettings = typeof settingsRow.value === 'string' ? JSON.parse(settingsRow.value) : settingsRow.value;
    }
  } catch (err) {
    console.error("Error al obtener capacity_settings en syncBeds24ReservationsRange:", err);
  }

  try {
    const { data: otaRow } = await supabase
      .from('settings')
      .select('value')
      .eq('key', 'ota_multipliers')
      .maybeSingle();
    if (otaRow && otaRow.value) {
      const parsed = typeof otaRow.value === 'string' ? JSON.parse(otaRow.value) : otaRow.value;
      if (parsed.airbnb) otaMultipliers.airbnb = Number(parsed.airbnb);
      if (parsed.booking) otaMultipliers.booking = Number(parsed.booking);
      if (parsed.google) otaMultipliers.google = Number(parsed.google);
      if (parsed.expedia) otaMultipliers.expedia = Number(parsed.expedia);
    }
  } catch (err) {
    console.error("Error al obtener ota_multipliers en syncBeds24ReservationsRange:", err);
  }

  const filteredBookings = bookingsArray
    .filter((b: any) => {
      const rId = String(b.roomId || '').trim();
      if (rId === LOCAL_ROOM_ID || rId === '685543') return false;
      return true;
    });

  const mappedBookings = await Promise.all(
    filteredBookings.map(async (b: any) => {
      const arrivalDate = b.arrival ? new Date(b.arrival) : null;
      const departureDate = b.departure ? new Date(b.departure) : null;
      const nights = (arrivalDate && departureDate)
        ? Math.max(1, Math.round((departureDate.getTime() - arrivalDate.getTime()) / (1000 * 60 * 60 * 24)))
        : 1;

      const rawSource = String(`${b.referer || ''} ${b.source || ''} ${b.apiSource || ''} ${b.apiReference || ''}`).toLowerCase();
      const guestNameUpper = `${b.firstName || ''} ${b.lastName || ''}`.toUpperCase();

      let channel = 'Directo';
      if (rawSource.includes('airbnb') || guestNameUpper.includes('PAGADO A')) channel = 'Airbnb';
      else if (rawSource.includes('booking') || guestNameUpper.includes('PAGADO B')) channel = 'Booking.com';
      else if (rawSource.includes('expedia')) channel = 'Expedia';
      else if (rawSource.includes('walk-in')) channel = 'Walk-in';
      else if (rawSource.includes('whatsapp') || rawSource.includes('n8n') || rawSource.includes('wapp')) channel = 'WhatsApp';
      else if (rawSource.includes('google') || rawSource.includes('gpa') || rawSource.includes('hpa')) channel = 'Google';
      else if (rawSource.includes('jaroje') || rawSource.includes('condominiosjaroje')) channel = 'Directo'; // escritas a mano en Beds24 con la cuenta del hotel
      else if (rawSource.includes('beds24')) channel = 'Google';

      const isOTA = ['Airbnb', 'Booking.com', 'Expedia'].includes(channel);

      const roomData = getRoomMetadata(b.roomId, b.roomName);
      let pricePerNight = (b.price !== undefined && b.price !== null && b.price !== '') ? (Number(b.price) / nights) : null;
      if (!isOTA && pricePerNight === null) {
        pricePerNight = getAverageRatesForDates(String(b.roomId), b.arrival, b.departure, rawSource, {}, String(b.unitId || ''), dynamicSettings, true);
      } else if (isOTA && pricePerNight === null) {
        pricePerNight = 0;
      }
      pricePerNight = Number((pricePerNight ?? 0).toFixed(2));
      const baseRevenue = Number(((b.price !== undefined && b.price !== null && b.price !== '') ? Number(b.price) : (pricePerNight * nights)).toFixed(2));
      let ishVal = 0;
      if (b.rateDescription) {
        const ishMatch = b.rateDescription.match(/(?:ISH|Lodging Tax|Impuesto sobre.*hospedaje)[^\n]*?(\d+(?:\.\d+)?)\s*(?:MXN|USD|\$)/i);
        if (ishMatch) {
          ishVal = Number(ishMatch[1]);
        }
      }
      const totalRevenue = baseRevenue + ishVal;

      const unitName = getUnitName(b.roomId, b.unitId);
      const displayRoomName = unitName 
        ? (roomData.nombre.includes(unitName) ? roomData.nombre : `${roomData.nombre} (${unitName})`)
        : roomData.nombre;

      const taxInfo = extractTaxesFromInvoice(b.invoiceItems, b.id);
      const otaDetails = extractOtaDetails(b.invoiceItems, b.id);

      let actualPaid = 0;
      let totalInvoiceCharges = 0;
      if (b.invoiceItems && Array.isArray(b.invoiceItems)) {
        b.invoiceItems.forEach((item: any) => {
          const itemBookingId = String(item.bookingId || item.bookId || '');
          if (itemBookingId && itemBookingId !== String(b.id)) {
            return;
          }
          const lineTotal = item.lineTotal !== undefined ? Number(item.lineTotal) : (Number(item.qty || 0) * Number(item.price || 0));
          if (isInvoicePayment(item)) {
            actualPaid += Math.abs(lineTotal);
          } else {
            totalInvoiceCharges += lineTotal;
          }
        });
      }

      // Para reservas OTA (Airbnb, Booking, Expedia), totalInvoiceCharges representa el payout de la OTA,
      // no el precio total de la reserva pagado por el huésped. Usamos totalRevenue directamente.
      // Sin embargo, si la reserva fue reasignada y ajustada por nuestra app (por lo que ya incluye impuestos y recargos),
      // o si totalInvoiceCharges es igual a baseRevenue, NO debemos sumar de nuevo ishVal.
      const otaIsAlreadyAdjusted = await checkIfOtaIsAlreadyAdjusted(
        b,
        baseRevenue,
        channel,
        rulesList,
        capacitySettings,
        otaMultipliers,
        bookingsArray
      );
      const isProtectedOta = ['airbnb', 'booking', 'expedia'].some(ota => channel.toLowerCase().includes(ota));
      const calculatedCharges = isOTA 
        ? (isProtectedOta ? totalRevenue : (otaIsAlreadyAdjusted || totalInvoiceCharges === baseRevenue ? baseRevenue : totalRevenue)) 
        : (totalInvoiceCharges > 0 ? totalInvoiceCharges : totalRevenue);
      const calculatedBalance = Math.max(0, calculatedCharges - actualPaid);

      // Airbnb cobra el 100% online por adelantado: con un pago registrado en Beds24 el huésped ya pagó todo.
// (Payments solo trae el payout; la comisión y el ISH los retiene Airbnb: payout + comisión + ISH = total).
// Booking ya registra el pago completo, por eso no entra en esta regla.
      // (el campo 'deposit' de Beds24 en estas OTAs no refleja el pago real).
      const isCollectOtaChannel = /airbnb/i.test(String(channel || ''));
      const depositVal = (isCollectOtaChannel && actualPaid > 0)
        ? Math.max(actualPaid, calculatedCharges)
        : ((b.deposit !== undefined && Number(b.deposit) > 0) ? Number(b.deposit) : (actualPaid > 0 ? actualPaid : 0));
      // Para reservas OTA canal-collect, el saldo restante al huésped en el hotel siempre es 0
      const balanceVal = isOTA 
        ? ((actualPaid > 0 || depositVal > 0) ? 0 : Math.max(0, calculatedCharges - depositVal)) 
        : Math.max(0, calculatedCharges - depositVal);

      const dbStatus = mapBeds24Status(b.status, { channel, actualPaid });

      return {
        id: b.id || Math.random().toString(),
        masterId: b.masterId || null,
        actualPaid: actualPaid,
        rawDeposit: b.deposit !== undefined ? Number(b.deposit) : 0,
        check_in: b.arrival,
        check_out: b.departure,
        guest_name: `${b.firstName || ''}${b.lastName ? ' ' + b.lastName : ''}`.trim() || 'Huésped',
        guest_phone: extractPhoneFromBookingData(b) || null,
        guest_email: cleanGuestEmail(b.email),
        status: dbStatus,
        source: 'beds24',
        channel: channel,
        room_name: displayRoomName,
        room: unitName || '',
        room_id: b.roomId,
        nights: nights,
        price_estimate: totalRevenue,
        price_per_night: pricePerNight,
        deposit: depositVal,
        balance: balanceVal,
        notes: b.info || b.notes || null,
        num_adult: b.numAdult ? Number(b.numAdult) : 1,
        num_child: b.numChild ? Number(b.numChild) : 0,
        rooms: { name: roomData.nombre },
        taxes: taxInfo,
        expected_payout: otaDetails.expectedPayout,
        host_fee: otaDetails.hostFee,
        commission: (b.commission !== undefined && b.commission !== null && b.commission !== '') ? Number(b.commission) : 0,
        rate_description: b.rateDescription || '',
        comments: b.comments || b.info || b.notes || null,
        booking_time: b.bookingTime || b.arrival || null,
        cancelled_at: (b.status === '0' || b.status === 'cancelled') ? (b.cancelTime || b.modifiedTime || null) : null,
        invoiceItems: b.invoiceItems || []
      };
    }));

  if (mappedBookings.length > 0) {
    await protectOtaContacts(mappedBookings);
    const upsertRows = mappedBookings.map(toReservationRow);

    await keepStoredPhones(upsertRows);

    for (let i = 0; i < upsertRows.length; i += 50) {
      const chunk = upsertRows.slice(i, i + 50);
      const { error } = await supabase.from('beds24_reservations').upsert(chunk, { onConflict: 'id' });
      if (error) {
        console.error(`[Beds24 Range Sync Lote] Error al guardar bloque de reservas:`, error);
      }
    }
    console.log(`[Beds24 Range Sync Lote] Sincronizadas exitosamente ${upsertRows.length} reservas en Supabase.`);
  }

  return { success: true, count: mappedBookings.length };
}

