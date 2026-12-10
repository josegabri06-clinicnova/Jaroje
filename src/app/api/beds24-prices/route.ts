import { writeRatesToMirror } from '@/lib/rates-mirror';
import { NextResponse } from 'next/server';
import { supabaseAdmin as supabase } from '@/lib/supabase-admin';
import { getBeds24Token, getSeason, getAllChildRoomIds } from '@/lib/beds24';
import { OTA_MULTIPLIERS, OTA_PROMO_FACTOR, airbnbTaxFor } from '@/lib/ota-multipliers';
import { hotelToday } from '@/lib/hotel-date';
import { loadPriceFloorContext } from '@/lib/price-floors-server';
import { floorOverrideOrReject } from '@/lib/price-pin-server';
import {
  PRICE_FLOORS_KEY, datesInclusive, findRateViolations, describeViolations, validatePriceFloorsInput,
  changedSeasonPriceViolations, changedDiscountViolations,
} from '@/lib/price-floors';

export const dynamic = 'force-dynamic';

const TAX_FACTOR = 1.19;

// Cache en memoria para evitar saturar el rate limit de Beds24 en peticiones recurrentes
let _cachedPricesResponse: any = null;
let _cachedPricesTimestamp: number = 0;
const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutos de caché en memoria para máxima velocidad

// Hora del último cambio de precios (fila `prices_changed_at` de settings). Cada copia del servidor tiene su propia caché, así
// que antes de servirla se comprueba esta marca: si alguien guardó precios después de armar la caché, se descarta.
async function pricesChangedAt(): Promise<number> {
  const { data } = await supabase.from('settings').select('value').eq('key', 'prices_changed_at').maybeSingle();
  return Number(data?.value) || 0;
}
async function markPricesChanged() {
  _cachedPricesResponse = null;
  _cachedPricesTimestamp = 0;
  await supabase.from('settings').upsert({ key: 'prices_changed_at', value: String(Date.now()) }, { onConflict: 'key' });
}

const ROOMS: { id: string; name: string; icon: string }[] = [
  { id: '679077', name: 'Habitación Doble', icon: '🛏️' },
  { id: '679087', name: 'Apartamento 1 dorm.', icon: '🏠' },
  { id: '679091', name: 'Apartamento 2 dorm.', icon: '🏠' },
  { id: '679092', name: 'Apartamento 3 dorm.', icon: '🏡' },
  { id: '679093', name: 'Casa Vacacional 3 dorm.', icon: '🏖️' },
];

const SEASON_LABELS: Record<string, string> = {
  alta:       'Temporada Alta',
  media_alta: 'Temporada Media-Alta',
  media:      'Temporada Media',
  baja:       'Temporada Baja',
};

const SEASON_BADGE: Record<string, string> = {
  alta:       'rose',
  media_alta: 'orange',
  media:      'amber',
  baja:       'sky',
};

// Descuentos LOS hardcoded desde las capturas de Beds24 (usados cuando fixedPrices devuelve vacío)
const FALLBACK_TIERS: Record<string, { minStay: number; maxStay: number; offsetPct: number; name: string }[]> = {
  '679077': [
    { name: 'Estándar 1-6 noches', minStay: 1,  maxStay: 6,   offsetPct: 0   },
    { name: 'Estándar 7-14 noches',minStay: 7,  maxStay: 14,  offsetPct: -15 },
    { name: 'Estándar 15-29 noch', minStay: 15, maxStay: 29,  offsetPct: -25 },
    { name: 'Estándar +29 noches', minStay: 30, maxStay: 100, offsetPct: -40 },
  ],
  '679087': [
    { name: 'Condo 1R 1-6 noches',  minStay: 1,  maxStay: 6,   offsetPct: 0   },
    { name: 'Condo 1R 7-14 noches', minStay: 7,  maxStay: 14,  offsetPct: -15 },
    { name: 'Condo 1R 15-29 noch',  minStay: 15, maxStay: 29,  offsetPct: -25 },
    { name: 'Condo 1R +29 noches',  minStay: 30, maxStay: 100, offsetPct: -40 },
  ],
  '679091': [
    { name: 'Condo 2R 1-6 noches',  minStay: 1,  maxStay: 6,   offsetPct: 0   },
    { name: 'Condo 2R 7-14 noches', minStay: 7,  maxStay: 14,  offsetPct: -15 },
    { name: 'Condo 2R 15-29 noch',  minStay: 15, maxStay: 29,  offsetPct: -25 },
    { name: 'Condo 2R +29 noches',  minStay: 30, maxStay: 100, offsetPct: -40 },
  ],
  '679092': [
    { name: 'Condo 3R 1-6 noches',  minStay: 1,  maxStay: 6,   offsetPct: 0   },
    { name: 'Condo 3R 7-14 noches', minStay: 7,  maxStay: 14,  offsetPct: -15 },
    { name: 'Condo 3R 15-29 noch',  minStay: 15, maxStay: 29,  offsetPct: -25 },
    { name: 'Condo 3R +29 noches',  minStay: 30, maxStay: 100, offsetPct: -40 },
  ],
  '679093': [
    { name: 'Casa Lujo 1-6 noches',  minStay: 1,  maxStay: 6,   offsetPct: 0   },
    { name: 'Casa Lujo 7-14 noch',   minStay: 7,  maxStay: 14,  offsetPct: -15 },
    { name: 'Casa Lujo 15-29 noch',  minStay: 15, maxStay: 29,  offsetPct: -25 },
    { name: 'Casa Lujo +29 noches',  minStay: 30, maxStay: 100, offsetPct: -40 },
  ],
};

/** Devuelve la fecha media de un rango para detectar la temporada */
function getMidDate(from: string, to: string): string {
  const f = new Date(from + 'T12:00:00');
  const t = new Date(to + 'T12:00:00');
  const mid = new Date((f.getTime() + t.getTime()) / 2);
  return mid.toISOString().split('T')[0];
}

/** Formatea una fecha ISO (YYYY-MM-DD) como "15 dic 2026" o "6 ene 2027" */
function fmtDate(iso: string) {
  const d = new Date(iso + 'T12:00:00');
  const day = d.getDate();
  const month = d.toLocaleDateString('es-MX', { month: 'short' }).replace('.', '');
  const year = d.getFullYear();
  return `${day} ${month} ${year}`;
}

function buildTiers(
  roomId: string,
  baseRaw: number,
  fallbackTiers: { minStay: number; maxStay: number; offsetPct: number; name: string }[],
  multipliers: { airbnb: number; booking: number; google?: number; expedia?: number }
) {
  const multGoogle = multipliers.google !== undefined ? multipliers.google : OTA_MULTIPLIERS.google;
  const multExpedia = multipliers.expedia !== undefined ? multipliers.expedia : OTA_MULTIPLIERS.expedia;
  return fallbackTiers.map(ft => {
    const tierRaw = baseRaw > 0 ? baseRaw * (1 + ft.offsetPct / 100) : 0;
    return {
      name: ft.name,
      minStay: ft.minStay,
      maxStay: ft.maxStay,
      offsetPct: ft.offsetPct,
      priceRaw:     Math.round(tierRaw * 100) / 100,
      priceDirecto: tierRaw > 0 ? Math.round(tierRaw * TAX_FACTOR) : 0,
      priceAirbnb:  tierRaw > 0 ? Math.round(tierRaw * (multipliers.airbnb || OTA_MULTIPLIERS.airbnb) * airbnbTaxFor(roomId)) : 0,
      priceBooking: tierRaw > 0 ? Math.round(tierRaw * (multipliers.booking || OTA_MULTIPLIERS.booking) * TAX_FACTOR * OTA_PROMO_FACTOR) : 0,
      priceGoogle:  tierRaw > 0 ? Math.round(tierRaw * multGoogle) : 0,
      priceExpedia: tierRaw > 0 ? Math.round(tierRaw * (multipliers.expedia || OTA_MULTIPLIERS.expedia) * OTA_PROMO_FACTOR) : 0,
    };
  });
}

/**
 * GET /api/beds24-prices
 *
 * Lee el calendario completo de Beds24 (540 días) para cada habitación.
 * Devuelve todos los rangos de fechas con sus precios (1 rango por temporada).
 * También lee las reglas de descuento por estancia (LOS) de fixedPrices.
 *
 * Respuesta por habitación:
 *   id, name, icon, multipliers,
 *   seasonBlocks: [{ from, to, season, seasonLabel, badge, priceRaw, priceDirecto, priceAirbnb, priceBooking, tiers }]
 */
export async function GET() {
  try {
    // Si la respuesta en memoria sigue vigente (< 60s), devolverla inmediatamente sin gastar créditos Beds24
    if (_cachedPricesResponse && Date.now() - _cachedPricesTimestamp < CACHE_TTL_MS && (await pricesChangedAt()) <= _cachedPricesTimestamp) {
      return NextResponse.json(_cachedPricesResponse);
    }
    const buildStartedAt = Date.now();

    const token = await getBeds24Token();

    // 1. Multiplicadores OTA y Rangos de Temporadas desde Supabase
    const [{ data: settingsRow }, { data: seasonRow }] = await Promise.all([
      supabase
        .from('settings')
        .select('value')
        .eq('key', 'ota_multipliers')
        .maybeSingle(),
      supabase
        .from('settings')
        .select('value')
        .eq('key', 'season_ranges')
        .maybeSingle()
    ]);

    const multipliers: { airbnb: number; booking: number; google: number; expedia: number } = settingsRow?.value
      ? (typeof settingsRow.value === 'string'
          ? JSON.parse(settingsRow.value)
          : settingsRow.value)
      : { ...OTA_MULTIPLIERS };

    if (!multipliers.google) multipliers.google = OTA_MULTIPLIERS.google;
    if (!multipliers.expedia) multipliers.expedia = OTA_MULTIPLIERS.expedia;

    const seasonRanges = seasonRow?.value
      ? (typeof seasonRow.value === 'string'
          ? JSON.parse(seasonRow.value)
          : seasonRow.value)
      : [];

    const { data: capacityRow } = await supabase
      .from('settings')
      .select('value')
      .eq('key', 'capacity_settings')
      .maybeSingle();

    const capacitySettings = capacityRow?.value
      ? (typeof capacityRow.value === 'string' ? JSON.parse(capacityRow.value) : capacityRow.value)
      : null;

    // 2. Leer 540 días de calendario (para cubrir todas las temporadas)
    const startDate = hotelToday();
    const endDate = hotelToday(540);

    const roomIdParams = ROOMS.map(r => `roomId=${r.id}`).join('&');

    const [calRes, fixedRes] = await Promise.all([
      fetch(
        `https://api.beds24.com/v2/inventory/rooms/calendar?from=${startDate}&to=${endDate}&${roomIdParams}&includePrices=true`,
        { headers: { token }, cache: 'no-store' }
      ),
      fetch(
        `https://api.beds24.com/v2/inventory/fixedPrices?${roomIdParams}`,
        { headers: { token }, cache: 'no-store' }
      ),
    ]);

    if (!calRes.ok) {
      const t = await calRes.text();
      return NextResponse.json({ success: false, error: `Calendar error ${calRes.status}: ${t}` }, { status: 502 });
    }

    const calJson = await calRes.json();
    const calData: any[] = Array.isArray(calJson) ? calJson : (calJson.data || []);

    // fixedPrices: LOS discount rules por roomId
    let fixedPricesData: any[] = [];
    if (fixedRes.ok) {
      const fixedJson = await fixedRes.json();
      fixedPricesData = Array.isArray(fixedJson) ? fixedJson : (fixedJson.data || []);
    }

    // Agrupar rangos del calendario por roomId
    const calendarByRoom: Record<string, { from: string; to: string; price1: number }[]> = {};
    for (const entry of calData) {
      const roomId = String(entry.roomId || '');
      const ranges: { from: string; to: string; price1: number }[] = (entry.calendar || [])
        .filter((r: any) => r.price1 !== undefined && r.price1 !== null && Number(r.price1) > 0)
        .map((r: any) => ({ from: r.from, to: r.to, price1: Number(r.price1) }));
      if (ranges.length > 0) {
        calendarByRoom[roomId] = ranges;
      }
    }

    // Agrupar fixedPrices LOS rules por roomId
    const losByRoom: Record<string, any[]> = {};
    for (const fp of fixedPricesData) {
      const roomId = String(fp.roomId || '');
      if (!losByRoom[roomId]) losByRoom[roomId] = [];
      losByRoom[roomId].push(fp);
    }

    // Construir resultado por habitación
    const rooms = ROOMS.map(room => {
      const calRanges = calendarByRoom[room.id] || [];
      const fallbackTiers = FALLBACK_TIERS[room.id] || [];

      // Obtener LOS tiers para esta habitación (desde fixedPrices o fallback)
      const apiLos = losByRoom[room.id] || [];
      const losSource = apiLos.length > 0 ? 'beds24' : 'fallback';

      // Si no hay rangos del calendario, devolver un bloque vacío
      if (calRanges.length === 0) {
        return {
          id: room.id,
          name: room.name,
          icon: room.icon,
          seasonBlocks: [],
          tiers: buildTiers(room.id, 0, fallbackTiers, multipliers),
          losSource,
          hasCalendarData: false,
        };
      }

      // Convertir rangos del calendario en "season blocks"
      const seasonBlocks = calRanges
        .sort((a, b) => a.from.localeCompare(b.from))
        .map(range => {
          const midDate = getMidDate(range.from, range.to);
          const season = getSeason(midDate, seasonRanges);
          const priceRaw = range.price1;

          return {
            from: range.from,
            to: range.to,
            fromLabel: fmtDate(range.from),
            toLabel: fmtDate(range.to),
            season,
            seasonLabel: SEASON_LABELS[season] || 'Temporada',
            badge: SEASON_BADGE[season] || 'zinc',
            priceRaw,
            priceDirecto: Math.round(priceRaw * TAX_FACTOR),
            priceAirbnb:  Math.round(priceRaw * (multipliers.airbnb || OTA_MULTIPLIERS.airbnb) * airbnbTaxFor(room.id)),
            priceBooking: Math.round(priceRaw * (multipliers.booking || OTA_MULTIPLIERS.booking) * TAX_FACTOR * OTA_PROMO_FACTOR),
            priceGoogle:  Math.round(priceRaw * (multipliers.google || OTA_MULTIPLIERS.google)),
            priceExpedia: Math.round(priceRaw * (multipliers.expedia || OTA_MULTIPLIERS.expedia) * OTA_PROMO_FACTOR),
          };
        });

      // LOS tiers calculados sobre el primer bloque (como referencia)
      const firstPrice = seasonBlocks[0]?.priceRaw ?? 0;
      const tiers = buildTiers(room.id, firstPrice, fallbackTiers, multipliers);

      return {
        id: room.id,
        name: room.name,
        icon: room.icon,
        seasonBlocks,
        tiers,
        losSource,
        hasCalendarData: true,
      };
    });

    const responsePayload = {
      success: true,
      rooms,
      multipliers,
      capacitySettings,
      startDate,
      endDate,
    };

    _cachedPricesResponse = responsePayload;
    _cachedPricesTimestamp = buildStartedAt; // un cambio ocurrido mientras se armaba la respuesta la invalida

    return NextResponse.json(responsePayload);

  } catch (err: any) {
    if (err.message === 'TOKEN_EXPIRED' || err.message === 'REFRESH_TOKEN_EXPIRED') {
      return NextResponse.json({ success: false, error: err.message }, { status: 401 });
    }
    console.error('beds24-prices GET error:', err);
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}

/**
 * PUT /api/beds24-prices
 * Actualiza el precio de un rango de fechas específico en Beds24.
 * Body: { roomId: string, priceRaw: number, from: string, to: string }
 *
 * Si no se especifican from/to, aplica desde hoy hasta +540 días.
 */
export async function PUT(req: Request) {
  try {
    // Invalidar caché tras modificación
    _cachedPricesResponse = null;
    _cachedPricesTimestamp = 0;

    const body = await req.json();
    const { roomId, priceRaw } = body;

    if (!roomId || typeof priceRaw !== 'number' || priceRaw <= 0) {
      return NextResponse.json(
        { success: false, error: 'Se requieren: roomId y priceRaw (> 0)' },
        { status: 400 }
      );
    }

    const token = await getBeds24Token();

    // Si viene body.ranges, se construye un array con cada rango y el mismo precio
    const calendarEntries = body.ranges && Array.isArray(body.ranges)
      ? body.ranges.map((r: any) => ({
          from: r.from,
          to: r.to,
          price1: Math.round(priceRaw * 100) / 100,
        }))
      : [{
          from: body.from || hotelToday(),
          to: body.to || hotelToday(540),
          price1: Math.round(priceRaw * 100) / 100,
        }];

    // Barrera de precios mínimos: ninguna noche (desde hoy) puede quedar por debajo del mínimo de su temporada
    const isDate = (d: unknown) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d);
    if (!calendarEntries.every((e: { from: unknown; to: unknown }) => isDate(e.from) && isDate(e.to) && String(e.from) <= String(e.to))) {
      return NextResponse.json({ success: false, error: 'Fechas no válidas.' }, { status: 400 });
    }
    const today = hotelToday();
    const floorCtx = await loadPriceFloorContext();
    const nights = calendarEntries.flatMap((e: { from: string; to: string }) => datesInclusive(e.from < today ? today : e.from, e.to));
    const violations = findRateViolations(floorCtx.floors, String(roomId), priceRaw, nights, floorCtx.ranges);
    // Por debajo del mínimo solo con el PIN de administrador
    if (violations.length > 0) {
      const rejected = await floorOverrideOrReject(req, describeViolations(String(roomId), violations));
      if (rejected) return rejected;
    }

    const roomIdsToUpdate = getAllChildRoomIds(roomId);
    if (!roomIdsToUpdate.includes(roomId)) {
      roomIdsToUpdate.push(roomId);
    }

    const payload = roomIdsToUpdate.map((id) => ({
      roomId: Number(id),
      calendar: calendarEntries
    }));

    const res = await fetch('https://api.beds24.com/v2/inventory/rooms/calendar', {
      method: 'POST',
      headers: { token, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      cache: 'no-store',
    });

    if (!res.ok) {
      const errText = await res.text();
      return NextResponse.json(
        { success: false, error: `Beds24 error ${res.status}: ${errText}` },
        { status: 502 }
      );
    }

    // La copia de tarifas del portal de venta refleja al momento lo que acaba de aceptar Beds24 (sin consultas ni créditos)
    await writeRatesToMirror(payload);

    await markPricesChanged();
    return NextResponse.json({ success: true, roomId, priceRaw, ranges: calendarEntries });

  } catch (err: any) {
    if (err.message === 'TOKEN_EXPIRED' || err.message === 'REFRESH_TOKEN_EXPIRED') {
      return NextResponse.json({ success: false, error: err.message }, { status: 401 });
    }
    console.error('beds24-prices PUT error:', err);
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}

/**
 * POST /api/beds24-prices
 * Guarda los multiplicadores OTA en Supabase.
 */
export async function POST(req: Request) {
  try {
    // Invalidar caché tras modificación
    _cachedPricesResponse = null;
    _cachedPricesTimestamp = 0;

    const body = await req.json();
    const { airbnb, booking, google, expedia, capacitySettings, temp_discounts, season_base_prices, price_floors } = body;

    // Precios mínimos (con impuestos) por tipo de habitación y temporada
    if (price_floors !== undefined) {
      const check = validatePriceFloorsInput(price_floors);
      if (!check.ok) return NextResponse.json({ success: false, error: check.error }, { status: 400 });
      const { error } = await supabase
        .from('settings')
        .upsert({ key: PRICE_FLOORS_KEY, value: check.floors }, { onConflict: 'key' });
      if (error) throw error;
    }

    // Antes de guardar tarifas de temporada o especiales, se comprueba que las que cambian no bajan del mínimo
    if (season_base_prices || temp_discounts) {
      const [floorCtx, stored] = await Promise.all([
        loadPriceFloorContext(),
        supabase.from('settings').select('key, value').in('key', ['season_base_prices', 'temp_discounts']),
      ]);
      if (stored.error) throw stored.error;
      const prev = (key: string) => stored.data?.find(r => r.key === key)?.value;
      const problems = [
        ...(season_base_prices ? changedSeasonPriceViolations(season_base_prices, prev('season_base_prices'), floorCtx.floors) : []),
        ...(temp_discounts ? changedDiscountViolations(temp_discounts, prev('temp_discounts'), floorCtx.floors, floorCtx.ranges, hotelToday()) : []),
      ];
      if (problems.length > 0) {
        const rejected = await floorOverrideOrReject(req, problems.join('\n'));
        if (rejected) return rejected;
      }
    }

    if (capacitySettings) {
      const { error } = await supabase
        .from('settings')
        .upsert(
          { key: 'capacity_settings', value: capacitySettings },
          { onConflict: 'key' }
        );
      if (error) throw error;
    }

    if (typeof airbnb === 'number' || typeof booking === 'number' || typeof google === 'number' || typeof expedia === 'number') {
      const { data: currentOta } = await supabase.from('settings').select('value').eq('key', 'ota_multipliers').maybeSingle();
      const current = currentOta?.value ? (typeof currentOta.value === 'string' ? JSON.parse(currentOta.value) : currentOta.value) : { ...OTA_MULTIPLIERS };
      const updatedOta = {
        airbnb: typeof airbnb === 'number' ? airbnb : (current.airbnb || OTA_MULTIPLIERS.airbnb),
        booking: typeof booking === 'number' ? booking : (current.booking || OTA_MULTIPLIERS.booking),
        google: typeof google === 'number' ? google : (current.google || OTA_MULTIPLIERS.google),
        expedia: typeof expedia === 'number' ? expedia : (current.expedia || OTA_MULTIPLIERS.expedia),
      };
      const { error } = await supabase
        .from('settings')
        .upsert(
          { key: 'ota_multipliers', value: JSON.stringify(updatedOta) },
          { onConflict: 'key' }
        );
      if (error) throw error;
    }

    if (temp_discounts) {
      const { error } = await supabase
        .from('settings')
        .upsert(
          { key: 'temp_discounts', value: temp_discounts },
          { onConflict: 'key' }
        );
      if (error) throw error;
    }

    if (season_base_prices) {
      const { error } = await supabase
        .from('settings')
        .upsert(
          { key: 'season_base_prices', value: season_base_prices },
          { onConflict: 'key' }
        );
      if (error) throw error;
    }

    await markPricesChanged();
    return NextResponse.json({ success: true });
  } catch (err: any) {
    console.error('beds24-prices POST error:', err);
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}
