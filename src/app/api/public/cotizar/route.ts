import { NextResponse } from 'next/server';
import { supabaseAdmin as supabase } from '@/lib/supabase-admin';
import { 
  getParentMapping,
  getBeds24Token,
  getAverageRatesForDates,
  getPublicNightlyPrice,
  getChildRoomId
} from '@/lib/beds24';
import { publicBookings, publicRates, PublicBeds24BusyError } from '@/lib/beds24-public-cache';
import { normalizePhone, findConversationsByPhone } from '@/lib/whatsapp';
import { rateLimitResponse } from '@/lib/public-rate-limit';
import { checkBookingWindow } from '@/lib/booking-window';
import { RatesUnavailableError, assertRatesLoaded, getMissingRateNights } from '@/lib/rates-guard';
import { ROOM_CATALOG, type CatalogRoom } from '@/lib/room-catalog';

export const dynamic = 'force-dynamic';

/** Lo que se cuenta de cada tipo de habitación (la portada y su miniatura ya las tiene la página) */
const publicFields = ({ cover: _cover, blur: _blur, ...room }: CatalogRoom) => room;

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const checkIn = searchParams.get('checkIn');
    const checkOut = searchParams.get('checkOut');
    const rawPhone = searchParams.get('phone') || '';

    // Límite por IP: 60 búsquedas por minuto (un visitante normal no se acerca; un script sí). Protege CPU y base de datos;
    // las consultas a Beds24 se protegen aparte con la memoria compartida (beds24-public-cache).
    const limitedGeneral = await rateLimitResponse(req, 'cotizar', { max: 60, windowMs: 60_000, lockMs: 60_000 });
    if (limitedGeneral) return limitedGeneral;

    // La búsqueda de la cotización pendiente por teléfono, además, 300 / 15 min por IP (la Wi-Fi del hotel comparte IP)
    if (rawPhone) {
      const limited = await rateLimitResponse(req, 'cotizar-phone', { max: 300, windowMs: 15 * 60_000, lockMs: 10 * 60_000 });
      if (limited) return limited;
    }

    // 1. Si se proporciona teléfono, recuperar su cotización pendiente. El teléfono NO sirve para buscar reservas: no identifica
    // a nadie y el portal del huésped se protege aparte (verificación de los 4 últimos dígitos).
    let pendingQuote: any = null;
    if (rawPhone) {
      const cleanPhone = normalizePhone(rawPhone);
      // Buscar si hay una cotización pendiente reciente (últimas 24 horas) para este teléfono
      await (async () => {
        try {
          const { primary, duplicates } = await findConversationsByPhone(cleanPhone);
          const allMsgs = [primary, ...duplicates]
            .filter(Boolean)
            .flatMap(c => (Array.isArray(c.messages) ? c.messages : []));

          if (allMsgs.length > 0) {
            const oneDayAgo = Date.now() - 24 * 60 * 60 * 1000;
            const pendingList = allMsgs
              .filter(m => m?.quote_data && m.quote_data.status === 'pending_name')
              .sort((a, b) => new Date(b.quote_data.createdAt || b.timestamp || 0).getTime() - new Date(a.quote_data.createdAt || a.timestamp || 0).getTime());

            if (pendingList.length > 0) {
              const latest = pendingList[0];
              const quoteTime = new Date(latest.quote_data.createdAt || latest.timestamp || 0).getTime();
              if (quoteTime > oneDayAgo) {
                pendingQuote = latest.quote_data;
              }
            }
          }
        } catch (qErr) {
          console.warn("[Cotizar API] Error buscando pendingQuote:", qErr);
        }
      })();
    }

    // Si no se pasaron fechas, retornar información general de categorías y reservas existentes
    if (!checkIn || !checkOut) {
      return NextResponse.json({
        success: true,
        pendingQuote,
        categories: ROOM_CATALOG.map(publicFields)
      });
    }

    const cleanCheckIn = String(checkIn || '').split('T')[0].split(' ')[0].trim();
    const cleanCheckOut = String(checkOut || '').split('T')[0].split(' ')[0].trim();

    const dIn = new Date(`${cleanCheckIn}T00:00:00Z`);
    const dOut = new Date(`${cleanCheckOut}T00:00:00Z`);
    const diffTime = dOut.getTime() - dIn.getTime();
    const diffDays = Math.round(diffTime / (1000 * 60 * 60 * 24));

    if (diffDays <= 0 || isNaN(diffDays) || cleanCheckIn >= cleanCheckOut) {
      return NextResponse.json({ error: 'La fecha de check-out debe ser posterior a la fecha de check-in (mínimo 1 noche)' }, { status: 400 });
    }

    const nights = diffDays;

    const windowCheck = checkBookingWindow(cleanCheckIn, cleanCheckOut);
    if (!windowCheck.ok) {
      return NextResponse.json({ error: windowCheck.error, code: 'OUT_OF_BOOKING_WINDOW' }, { status: 400 });
    }

    // 2-3. Consultar en paralelo: reservas reales de Beds24, tarifas de Beds24 (canal 'Directo'),
    // pricing_unit_settings y reservas locales de Supabase (antes se pedían una tras otra de forma secuencial).
    // Solo hacen falta las reservas que puedan solaparse con la estancia: llegada hasta 180 días antes del check-in
    // y antes del check-out (sin detalle de facturación `includeInvoiceItems: false`, que reduce el payload un 80%).
    const [bookingsRaw, ratesResult, dynamicSettings, localBookings] = await Promise.all([
      publicBookings(cleanCheckIn, cleanCheckOut),
      (async () => {
        try {
          return await publicRates(getBeds24Token, cleanCheckIn, cleanCheckOut);
        } catch (ratesErr) {
          console.warn("[Cotizar API] Failed to fetch Beds24 calendar rates:", ratesErr);
          return {} as Record<string, Record<string, number>>;
        }
      })(),
      (async () => {
        try {
          const { data: settingsData } = await supabase
            .from('settings')
            .select('value')
            .eq('key', 'pricing_unit_settings')
            .maybeSingle();
          if (settingsData?.value) {
            return typeof settingsData.value === 'string' ? JSON.parse(settingsData.value) : settingsData.value;
          }
        } catch (errSettings) {
          console.warn("[Cotizar API] Error loading pricing_unit_settings:", errSettings);
        }
        return null as any;
      })(),
      (async () => {
        try {
          const { data } = await supabase
            .from('local_reservas')
            .select('check_in, check_out, room_id, unit_id')
            .neq('status', 'cancelled');
          return data || [];
        } catch (localDbErr) {
          console.warn("[Cotizar API] Error reading local_reservas:", localDbErr);
          return [] as any[];
        }
      })()
    ]);

    const beds24RatesMap = ratesResult;
    assertRatesLoaded(beds24RatesMap);

    // 4. Calcular ocupación real por categoría
    const categoryStats: Record<string, { assignedUnits: Set<string>; unassignedCount: number }> = {};

    ROOM_CATALOG.forEach(cat => {
      categoryStats[cat.roomId] = { assignedUnits: new Set<string>(), unassignedCount: 0 };
    });

    const bookings = Array.isArray(bookingsRaw) ? bookingsRaw : [];
    bookings.forEach((b: any) => {
      if (String(b.status) !== '0' && b.status !== 'cancelled') {
        const bIn = String(b.arrival || '').split('T')[0].split(' ')[0].trim();
        const bOut = String(b.departure || '').split('T')[0].split(' ')[0].trim();
        // Dos estancias se solapan si y solo si bIn < cleanCheckOut && bOut > cleanCheckIn
        if (bIn && bOut && bIn < cleanCheckOut && bOut > cleanCheckIn) {
          if (b.roomId) {
            const parent = getParentMapping(b.roomId, b.unitId);
            const stats = categoryStats[parent.roomId];
            if (stats) {
              const uId = String(b.unitId ?? '').trim();
              if (uId && uId !== '0') {
                stats.assignedUnits.add(parent.unitId);
              } else {
                stats.unassignedCount++;
              }
            }
          }
        }
      }
    });

    // Reservas locales de Supabase (cargadas concurrentemente arriba)
    (localBookings || []).forEach((b: any) => {
      const bIn = String(b.check_in || '').split('T')[0].split(' ')[0].trim();
      const bOut = String(b.check_out || '').split('T')[0].split(' ')[0].trim();
      if (bIn && bOut && bIn < cleanCheckOut && bOut > cleanCheckIn) {
        const parent = getParentMapping(b.room_id, b.unit_id);
        const stats = categoryStats[parent.roomId];
        if (stats) {
          const uId = String(b.unit_id ?? '').trim();
          if (uId && uId !== '0') {
            stats.assignedUnits.add(parent.unitId);
          } else {
            stats.unassignedCount++;
          }
        }
      }
    });

    // 5. Construir respuesta detallada con tarifas netas directas y disponibilidad
    const quotes = ROOM_CATALOG.flatMap(cat => {
      const stats = categoryStats[cat.roomId];
      const occupiedCount = (stats?.assignedUnits.size || 0) + (stats?.unassignedCount || 0);
      const availableUnitsCount = Math.max(0, cat.totalUnits - occupiedCount);

      // Calcular tarifa neta por noche (canal 'Directo') y aplicar multiplicador de impuestos (IVA 16% + ISH 3% = 1.19)
      const firstUnitId = '1'; // todas las unidades de un tipo tienen el mismo precio
      const missingNights = getMissingRateNights(beds24RatesMap, cat.roomId, firstUnitId, cleanCheckIn, cleanCheckOut);
      if (missingNights.length > 0) {
        console.error(`[Cotizar API] Sin tarifa en Beds24 para ${cat.name} en: ${missingNights.join(', ')}. Categoría omitida para no mostrar un precio incorrecto.`);
        return [];
      }
      const childId = getChildRoomId(cat.roomId, firstUnitId) || cat.roomId;
      const basePricePerNight = getAverageRatesForDates(
        childId,
        checkIn,
        checkOut,
        'Directo',
        beds24RatesMap,
        firstUnitId,
        dynamicSettings
      );

      const TAX_MULTIPLIER = 1.19;
      const pricePerNight = getPublicNightlyPrice(basePricePerNight, nights);
      const totalPrice = Math.round(pricePerNight * nights);
      const depositRequired = Math.round(totalPrice * 0.5);

      return [{
        ...publicFields(cat),
        availableUnitsCount,
        isAvailable: availableUnitsCount > 0,
        nights,
        basePricePerNight,
        taxMultiplier: TAX_MULTIPLIER,
        pricePerNight,
        totalPrice,
        depositRequired,
        currency: 'MXN'
      }];
    });

    return NextResponse.json({
      success: true,
      checkIn,
      checkOut,
      nights,
      pendingQuote,
      quotes
    });

  } catch (error: any) {
    // Beds24 sin créditos, caído o con el presupuesto público agotado: aviso amable y 503. Nunca se enseña al visitante el texto del error de Beds24.
    const isBeds24Problem = error instanceof PublicBeds24BusyError || /BEDS24|TOKEN_EXPIRED/i.test(String(error?.message ?? ''));
    if (error instanceof RatesUnavailableError || isBeds24Problem) {
      if (isBeds24Problem) console.warn('[Cotizar API] Beds24 no disponible:', String(error?.message ?? '').slice(0, 120));
      return NextResponse.json({ error: error instanceof RatesUnavailableError || error instanceof PublicBeds24BusyError ? error.message : new RatesUnavailableError().message, code: 'RATES_UNAVAILABLE' }, { status: 503 });
    }
    console.error("[Cotizar API] Error general:", error);
    return NextResponse.json({ error: 'Error calculando cotización' }, { status: 500 });
  }
}
