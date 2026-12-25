'use client';

import { useState, useEffect, useMemo, useRef, Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { ArrowLeft, ArrowRight, Building, Calendar, Check, Clock, Loader2, MessageCircle, ShieldCheck, X } from 'lucide-react';
import { getNextDayStr, getNightsBetweenDates, hotelToday, portalDates } from '@/lib/hotel-date';
import { ROOM_CATALOG } from '@/lib/room-catalog';
import { MyStayCard, type MyStay } from '@/components/MyStayCard';
import { BottomSheet } from '@/components/ui/BottomSheet';
import { PortalHero } from '@/components/PortalHero';
import { EXTRA_GUEST_FEE, RoomCard, type QuoteItem } from './RoomCard';
import { TEXTS } from './texts';
import { BUTTON, BUTTON_BASE, CARD, GuestCounter, INPUT, LABEL, Notice, Row } from './ui';
import { sendJson } from '@/lib/send-json';

type Quantities = Record<string, number>;

/** "12 ene 2027" / "Jan 12, 2027" */
function formatDay(day: string, lang: 'es' | 'en'): string {
  const at = Date.parse(`${day}T00:00:00Z`);
  if (Number.isNaN(at)) return day || '';
  return new Intl.DateTimeFormat(lang === 'en' ? 'en-US' : 'es-MX', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(at);
}

const ROOM_ALIASES: Record<string, string> = {
  '2dorm': '2rec', '2hab': '2rec', '3dorm': '3rec', '3hab': '3rec', '1dorm': '1rec', '1hab': '1rec', std: 'doble', estandar: 'doble', villa: 'casa'
};
/** Clave del tipo de habitación, aceptando los nombres antiguos que aún llevan algunos enlaces */
const normalizeRoomKey = (key: string): string => {
  const clean = key.toLowerCase().trim();
  return ROOM_ALIASES[clean] || clean;
};
const catalogRoom = (key: string) => ROOM_CATALOG.find(room => room.key === key);

/** Habitaciones del enlace: "2rec:1,doble:2" */
function parseRooms(param: string): [string, number][] {
  return param.split(',').flatMap(item => {
    const [key, quantity] = item.split(':');
    const qty = parseInt(quantity, 10);
    return key && qty > 0 ? [[normalizeRoomKey(key), qty] as [string, number]] : [];
  });
}

function ReservarContent() {
  const searchParams = useSearchParams();
  const phoneParam = searchParams.get('phone') || searchParams.get('p') || '';
  const langParam = searchParams.get('lang') || 'es';
  const actionParam = searchParams.get('action') || '';
  const stepParam = searchParams.get('step') || '';
  const checkInParam = searchParams.get('checkIn') || searchParams.get('in') || '';
  const checkOutParam = searchParams.get('checkOut') || searchParams.get('out') || '';
  const adultsParam = searchParams.get('adults') || searchParams.get('a') || '';
  const childrenParam = searchParams.get('children') || searchParams.get('c') || '';
  const roomsParam = searchParams.get('rooms') || searchParams.get('r') || '';
  const extrasParam = searchParams.get('extras') || searchParams.get('extra') || '';
  const quoteIdParam = searchParams.get('quoteId') || searchParams.get('q') || '';

  const isDirectReserveFlow = Boolean(
    actionParam === 'reserve' ||
    stepParam === 'reserve' ||
    stepParam === 'confirm' ||
    quoteIdParam ||
    (roomsParam && (phoneParam || quoteIdParam))
  );

  const [lang, setLang] = useState<'es' | 'en'>(langParam === 'en' ? 'en' : 'es');

  // Por defecto, una noche a partir de mañana. "Hoy" es el de México, no el del teléfono: un huésped en España ya está en el día
  // siguiente cuando en el hotel todavía es hoy. Beds24 solo permite reservar noches hasta 365 días desde hoy.
  const [dates] = useState(portalDates);

  const [checkIn, setCheckIn] = useState(checkInParam || dates.checkIn);
  const [checkOut, setCheckOut] = useState(checkOutParam || getNextDayStr(checkInParam) || dates.checkOut);

  // La salida, como pronto, el día siguiente a la llegada
  const minCheckOut = getNextDayStr(checkIn) || hotelToday(1);
  const isInvalidDateRange = !getNextDayStr(checkIn) || !getNextDayStr(checkOut) || checkIn >= checkOut;
  const stayNights = isInvalidDateRange ? 0 : getNightsBetweenDates(checkIn, checkOut);

  // Al elegir la llegada, la salida se pone un día después
  const handleCheckInChange = (newIn: string) => {
    setCheckIn(newIn);
    setCheckOut(prev => getNextDayStr(newIn) || prev);
  };
  const handleCheckOutChange = (newOut: string) => setCheckOut(newOut && newOut <= checkIn ? minCheckOut : newOut);

  const [adults, setAdults] = useState(() => {
    const p = parseInt(adultsParam, 10);
    return !isNaN(p) && p > 0 ? p : 2;
  });
  const [children, setChildren] = useState(() => {
    const p = parseInt(childrenParam, 10);
    return !isNaN(p) && p >= 0 ? p : 0;
  });

  const [loading, setLoading] = useState(true);
  const [quotes, setQuotes] = useState<QuoteItem[]>([]);

  // Unidades elegidas de cada tipo de habitación
  const [selectedRooms, setSelectedRooms] = useState<Quantities>(() => Object.fromEntries(parseRooms(roomsParam)));
  // Huéspedes adicionales de cada tipo (0 por defecto). Los que trae el enlace se reparten según lo que admite cada habitación
  const [extraByRoom, setExtraByRoom] = useState<Quantities>(() => {
    const initial: Quantities = {};
    let remaining = parseInt(extrasParam, 10) || 0;
    parseRooms(roomsParam).forEach(([key, qty]) => {
      const room = catalogRoom(key);
      const give = room ? Math.min(remaining, (room.maxCapacity - room.capacity) * qty) : 0;
      if (give > 0) {
        initial[key] = give;
        remaining -= give;
      }
    });
    return initial;
  });

  const [availabilityNotice, setAvailabilityNotice] = useState('');
  // Habitaciones de la cotización que ya no tienen disponibilidad (se nombran en el aviso para que el cliente lo entienda)
  const [lostRooms, setLostRooms] = useState<string[]>([]);
  // Copia de la selección actual para poder evaluarla fuera de las funciones de actualización de React
  const selectedRoomsRef = useRef(selectedRooms);
  useEffect(() => { selectedRoomsRef.current = selectedRooms; }, [selectedRooms]);

  // Modal de reserva y estado de confirmación
  const [isModalOpen, setIsModalOpen] = useState<boolean>(() => isDirectReserveFlow);
  const [guestName, setGuestName] = useState('');
  const [guestLastName, setGuestLastName] = useState('');
  const [showContactFields, setShowContactFields] = useState(false);
  const [guestPhone, setGuestPhone] = useState(phoneParam);
  const [guestEmail, setGuestEmail] = useState('');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');

  // ── Flujo de Cotización y Confirmación de 2 Pasos con WhatsApp ──
  const [pendingQuote, setPendingQuote] = useState<any | null>(null);
  const [isConfirmStep, setIsConfirmStep] = useState<boolean>(() => isDirectReserveFlow);
  const [quoteSending, setQuoteSending] = useState(false);
  const [quoteSentToast, setQuoteSentToast] = useState(false);
  const [isPhoneModalOpen, setIsPhoneModalOpen] = useState(false);

  // Pantalla de éxito
  const [bookingSuccess, setBookingSuccess] = useState<any | null>(null);
  const [myStays, setMyStays] = useState<MyStay[]>([]);
  const [activeTab, setActiveTab] = useState<'booking' | 'stays'>('booking');

  const t = TEXTS[lang];

  // Caché en memoria para cotizaciones y cancelador de peticiones en vuelo (stale requests)
  // La caché caduca a los 60 s: precios y disponibilidad no deben mostrarse viejos si el cliente deja la pestaña abierta
  const QUOTES_CACHE_TTL_MS = 60 * 1000;
  const quotesCacheRef = useRef<Map<string, { data: any; ts: number }>>(new Map());
  const abortControllerRef = useRef<AbortController | null>(null);

  // Aplica los datos de cotización en el estado local de forma coherente
  const applyQuoteData = (data: any) => {
    setQuotes(data.quotes || []);

    // Validar la disponibilidad en vivo de las habitaciones preseleccionadas (se evalúa aquí, no dentro de un
    // setState, para saber con certeza qué habitaciones se perdieron y poder avisar al cliente)
    if (data.quotes && Array.isArray(data.quotes)) {
      const roomLabel = (key: string): string => {
        const room = catalogRoom(key);
        return (lang === 'en' ? room?.name_en : room?.name) || key;
      };
      const lost: string[] = [];
      const keepAvailable = (wanted: Quantities): Quantities => {
        const kept: Quantities = {};
        Object.entries(wanted).forEach(([key, qty]) => {
          const available = data.quotes.find((x: any) => x.key === key)?.availableUnitsCount || 0;
          if (available >= qty) {
            kept[key] = qty;
          } else {
            if (available > 0) kept[key] = available;
            lost.push(available > 0
              ? `${roomLabel(key)} (${lang === 'en' ? `only ${available} left` : `solo quedan ${available}`})`
              : roomLabel(key));
          }
        });
        return kept;
      };

      const currentSelection = selectedRoomsRef.current;
      if (Object.keys(currentSelection).length > 0) {
        const kept = keepAvailable(currentSelection);
        selectedRoomsRef.current = kept;
        setSelectedRooms(kept);
      }

      // Si existe cotización pendiente previa asociada a este teléfono SOLO si el usuario viene del botón de confirmar cotización
      if (isDirectReserveFlow && data.pendingQuote && data.pendingQuote.status === 'pending_name') {
        setPendingQuote(data.pendingQuote);
        if (data.pendingQuote.phone && !guestPhone) {
          setGuestPhone(data.pendingQuote.phone);
        }
        // Sincronizar selectedRooms con los alojamientos del pendingQuote respetando la disponibilidad real
        if (Object.keys(currentSelection).length === 0 && Array.isArray(data.pendingQuote.rooms) && data.pendingQuote.rooms.length > 0) {
          const wanted: Quantities = {};
          data.pendingQuote.rooms.forEach((r: any) => {
            const k = normalizeRoomKey(r.key || '');
            wanted[k] = (wanted[k] || 0) + Number(r.quantity || 1);
          });
          const kept = keepAvailable(wanted);
          selectedRoomsRef.current = kept;
          setSelectedRooms(kept);
        }
      } else if (!isDirectReserveFlow) {
        // Si el usuario entra por navegación general al portal, no forzar ninguna cotización previa fantasma
        setPendingQuote(null);
      }

      setLostRooms(lost);
      setAvailabilityNotice(lost.length === 0 ? '' : lang === 'en'
        ? 'One or more previously selected accommodations are no longer fully available for these dates.'
        : 'Uno o más alojamientos seleccionados previamente ya no tienen disponibilidad completa para estas fechas. Por favor verifique las opciones disponibles.');
    }
  };

  // Consultar cotización y reservas existentes con caché en memoria y cancelación de carreras
  const fetchQuotes = async () => {
    // Cancelar siempre la petición en curso (también si ahora se sirve desde caché), para que una respuesta
    // vieja de otras fechas no pise los resultados actuales
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }

    if (isInvalidDateRange) {
      setQuotes([]);
      setLoading(false);
      return;
    }

    const cacheKey = `${checkIn}_${checkOut}_${phoneParam}`;
    const cached = quotesCacheRef.current.get(cacheKey);
    if (cached && Date.now() - cached.ts < QUOTES_CACHE_TTL_MS) {
      applyQuoteData(cached.data);
      setLoading(false);
      return;
    }
    quotesCacheRef.current.delete(cacheKey);

    const controller = new AbortController();
    abortControllerRef.current = controller;

    setLoading(true);
    try {
      const url = `/api/public/cotizar?checkIn=${checkIn}&checkOut=${checkOut}&phone=${encodeURIComponent(phoneParam)}`;
      const res = await fetch(url, { signal: controller.signal });
      const data = await res.json();

      if (data.success) {
        quotesCacheRef.current.set(cacheKey, { data, ts: Date.now() });
        applyQuoteData(data);
      } else {
        setQuotes([]);
        setAvailabilityNotice(data.code !== 'RATES_UNAVAILABLE' && data.error || t.ratesError);
      }
    } catch (err: any) {
      if (err.name === 'AbortError') {
        return; // Petición cancelada porque el usuario cambió de fecha rápidamente
      }
      console.error("Error fetching quotes:", err);
      setQuotes([]);
      setAvailabilityNotice(t.ratesError);
    } finally {
      if (abortControllerRef.current === controller) {
        setLoading(false);
      }
    }
  };

  // "Mi estancia": estancias confirmadas de ESTE dispositivo. El servidor las deduce de sus cookies firmadas. Si el enlace trae un
  // teléfono, solo se enseñan las de ese teléfono (el servidor solo FILTRA: no busca reservas por él), para que quien abre el enlace
  // de un cliente desde un dispositivo que ya había usado el portal no vea reservas de otros.
  // Una sola consulta al abrir la página, aparte de las cotizaciones (no se repite al cambiar fechas).
  useEffect(() => {
    const ctrl = new AbortController();
    const qs = phoneParam.trim() ? `?phone=${encodeURIComponent(phoneParam.trim())}` : '';
    fetch(`/api/public/mi-estancia${qs}`, { cache: 'no-store', signal: ctrl.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (d?.success && Array.isArray(d.stays) && d.stays.length > 0) setMyStays(d.stays); })
      .catch(() => {});
    return () => ctrl.abort();
  }, [phoneParam]);

  useEffect(() => {
    fetchQuotes();
  }, [checkIn, checkOut, phoneParam, isDirectReserveFlow]);

  // Manejo de contadores + / - para habitaciones
  const handleUpdateQuantity = (key: string, delta: number, maxAvailable: number) => {
    setLostRooms([]);
    setSelectedRooms(prev => {
      const current = prev[key] || 0;
      const next = Math.max(0, Math.min(maxAvailable, current + delta));
      return { ...prev, [key]: next };
    });
    if (selectedRooms[key] !== undefined && Math.max(0, (selectedRooms[key] || 0) + delta) === 0) {
      setExtraByRoom(prev => ({ ...prev, [key]: 0 }));
    }
  };

  // Cambiar huéspedes adicionales de un tipo de habitación (sin forzar nunca)
  const handleUpdateExtra = (key: string, delta: number, maxForKey: number) => {
    setExtraByRoom(prev => {
      const current = prev[key] || 0;
      const next = Math.max(0, Math.min(maxForKey, current + delta));
      return { ...prev, [key]: next };
    });
  };

  // Limpiar y resetear completamente la selección de habitaciones
  const handleClearSelection = () => {
    setLostRooms([]);
    setSelectedRooms({});
    setExtraByRoom({});
    setPendingQuote(null);
    setIsConfirmStep(false);
  };

  // Cerrar el resumen; `goToRooms` además lleva a la lista de habitaciones
  const closeModal = () => {
    setIsModalOpen(false);
    setIsConfirmStep(false);
    setShowContactFields(false);
  };
  const goToRooms = () => {
    closeModal();
    setTimeout(() => document.getElementById('accommodations-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 100);
  };

  const totalGuests = adults + children;

  // Cálculo del total seleccionado con desglose transparente y personas extras
  const selectionSummary = useMemo(() => {
    let totalRooms = 0;
    let baseLodgingTotal = 0;
    let totalBaseCapacity = 0;
    let totalMaxCapacity = 0;
    let extraGuests = 0;
    const selectedList: { quote: QuoteItem; quantity: number }[] = [];

    quotes.forEach(q => {
      const qty = selectedRooms[q.key] || 0;
      if (qty > 0) {
        totalRooms += qty;
        baseLodgingTotal += q.totalPrice * qty;
        totalBaseCapacity += (q.capacity || 4) * qty;
        totalMaxCapacity += (q.maxCapacity || q.capacity || 4) * qty;
        selectedList.push({ quote: q, quantity: qty });
      }
    });

    // Huéspedes que no caben en la capacidad estándar de lo seleccionado: solo entonces se permite alojarlos como adicionales.
    // Los adicionales NO suman personas al total de arriba: son parte de ellas y nunca pueden superar este número.
    const neededExtras = Math.max(0, totalGuests - totalBaseCapacity);
    let remainingExtras = neededExtras;
    selectedList.forEach(({ quote: q, quantity: qty }) => {
      const maxExtraForKey = Math.max(0, (q.maxCapacity || q.capacity || 4) - (q.capacity || 4)) * qty;
      const give = Math.min(Math.max(0, extraByRoom[q.key] || 0), maxExtraForKey, remainingExtras);
      extraGuests += give;
      remainingExtras -= give;
    });

    const nights = quotes[0]?.nights || selectedList[0]?.quote?.nights || stayNights;
    const maxAvailableExtras = Math.max(0, totalMaxCapacity - totalBaseCapacity);

    const extraGuestsFee = extraGuests * EXTRA_GUEST_FEE * nights;
    const grandTotal = baseLodgingTotal + extraGuestsFee;
    const deposit = Math.round(grandTotal * 0.5);
    const balanceRemaining = grandTotal - deposit;

    return {
      totalRooms,
      nights,
      baseLodgingTotal,
      extraGuests,
      neededExtras,
      maxAvailableExtras,
      extraGuestsFee,
      grandTotal,
      deposit,
      balanceRemaining,
      totalBaseCapacity,
      totalMaxCapacity,
      selectedList
    };
  }, [quotes, selectedRooms, stayNights, extraByRoom, totalGuests]);

  // Si ya no sobra gente (cambió el nº de huéspedes o se añadió otra habitación), los adicionales vuelven a 0 / se recortan
  useEffect(() => {
    const assigned = Object.values(extraByRoom).reduce((sum, n) => sum + (n || 0), 0);
    if (assigned === 0) return;
    if (selectionSummary.totalRooms === 0) return;
    if (assigned <= selectionSummary.neededExtras) return;
    let remaining = selectionSummary.neededExtras;
    setExtraByRoom(prev => {
      const next: Quantities = {};
      Object.entries(prev).forEach(([k, v]) => {
        const keep = Math.min(v || 0, remaining);
        remaining -= keep;
        if (keep > 0) next[k] = keep;
      });
      return next;
    });
  }, [selectionSummary.neededExtras, selectionSummary.totalRooms, extraByRoom]);

  // Resumen activo que respalda pendingQuote si fue restaurado antes de que carguen las cotizaciones
  const activeSummary = useMemo(() => {
    if (selectionSummary.totalRooms > 0) {
      return selectionSummary;
    }
    if (isDirectReserveFlow && isConfirmStep && pendingQuote && Array.isArray(pendingQuote.rooms) && pendingQuote.rooms.length > 0) {
      let totalRooms = 0;
      let baseLodgingTotal = 0;
      let totalBaseCapacity = 0;
      let totalMaxCapacity = 0;
      const selectedList: { quote: QuoteItem; quantity: number }[] = [];
      const nights = Number(pendingQuote.nights || stayNights);

      pendingQuote.rooms.forEach((r: any) => {
        const requestedQty = Number(r.quantity || 1);
        const matchingCat = quotes.find(q => q.key === r.key);
        // Si las cotizaciones en tiempo real ya cargaron y no hay unidades disponibles, no considerarla
        if (quotes.length > 0 && matchingCat && (matchingCat.availableUnitsCount || 0) < requestedQty) {
          const avail = Math.max(0, matchingCat.availableUnitsCount || 0);
          if (avail === 0) return;
        }
        const qty = quotes.length > 0 && matchingCat
          ? Math.min(requestedQty, matchingCat.availableUnitsCount || 0)
          : requestedQty;

        totalRooms += qty;
        const room = catalogRoom(r.key) || ROOM_CATALOG[ROOM_CATALOG.length - 1];
        const baseCap = matchingCat?.capacity || room.capacity;
        const maxCap = matchingCat?.maxCapacity || room.maxCapacity;
        totalBaseCapacity += baseCap * qty;
        totalMaxCapacity += maxCap * qty;

        const pricePerNight = Number(r.pricePerNight || matchingCat?.pricePerNight || 0);
        const itemTotalPrice = Number(r.totalPrice || (pricePerNight * nights));
        baseLodgingTotal += itemTotalPrice * qty;

        selectedList.push({
          quote: matchingCat || {
            key: r.key,
            roomId: r.roomId || '',
            name: r.name || room.name,
            name_en: r.name_en || room.name_en,
            capacity: baseCap,
            maxCapacity: maxCap,
            availableUnitsCount: 1,
            nights,
            pricePerNight,
            totalPrice: itemTotalPrice
          },
          quantity: qty
        });
      });

      const maxAvailableExtras = Math.max(0, totalMaxCapacity - totalBaseCapacity);
      const extraGuests = pendingQuote.extraGuests !== undefined
        ? Math.min(Math.max(0, Number(pendingQuote.extraGuests) || 0), maxAvailableExtras)
        : 0;

      const extraGuestsFee = extraGuests * EXTRA_GUEST_FEE * nights;
      const grandTotal = pendingQuote.totalAmount ? Number(pendingQuote.totalAmount) : (baseLodgingTotal + extraGuestsFee);
      const deposit = pendingQuote.depositRequired ? Number(pendingQuote.depositRequired) : Math.round(grandTotal * 0.5);
      const balanceRemaining = grandTotal - deposit;

      return {
        totalRooms,
        nights,
        baseLodgingTotal,
        extraGuests,
        neededExtras: Math.max(0, totalGuests - totalBaseCapacity),
        maxAvailableExtras,
        extraGuestsFee,
        grandTotal,
        deposit,
        balanceRemaining,
        totalBaseCapacity,
        totalMaxCapacity,
        selectedList
      };
    }
    return selectionSummary;
  }, [selectionSummary, pendingQuote, quotes, stayNights, totalGuests, isDirectReserveFlow, isConfirmStep]);

  const coveredCapacity = activeSummary.totalRooms > 0 ? (activeSummary.totalBaseCapacity + (activeSummary.extraGuests || 0)) : 0;
  const pendingGuests = activeSummary.totalRooms > 0 ? Math.max(0, totalGuests - coveredCapacity) : 0;
  const isOverCapacity = pendingGuests > 0;
  const overMax = totalGuests > activeSummary.totalMaxCapacity;
  const overCapacityMessage = lang === 'en'
    ? `You have selected ${totalGuests} guests, but ${overMax
        ? `the maximum occupancy of your selected accommodations is ${activeSummary.totalMaxCapacity}.`
        : `your selected accommodations and extras only cover ${coveredCapacity} guests.`}`
    : `Ha seleccionado ${totalGuests} huéspedes pero ${overMax
        ? `la ocupación máxima de las habitaciones que ha seleccionado es ${activeSummary.totalMaxCapacity}.`
        : `su selección de habitaciones y adicionales solo cubre ${coveredCapacity} personas.`}`;

  // Limpiar automáticamente la alerta de indisponibilidad cuando el cliente seleccione otra opción viable
  useEffect(() => {
    if (!availabilityNotice) return;
    if (lostRooms.length > 0) return; // hay habitaciones perdidas: el aviso se mantiene hasta que el cliente modifique su selección
    if (selectionSummary.totalRooms > 0 && !isOverCapacity) {
      // Verificar que todas las habitaciones elegidas cuenten con disponibilidad real confirmada
      const allAvailable = selectionSummary.selectedList.every(
        item => item.quantity > 0 && (item.quote.availableUnitsCount || 0) >= item.quantity
      );
      if (allAvailable) {
        setAvailabilityNotice('');
      }
    }
  }, [selectionSummary.totalRooms, isOverCapacity, selectionSummary.selectedList, availabilityNotice, lostRooms]);

  // Enviar cotización por WhatsApp (Paso 1 del flujo)
  const handleRequestQuote = async () => {
    if (isInvalidDateRange) {
      setSubmitError(t.invalidDatesError);
      return;
    }

    const phoneToUse = guestPhone.trim() || phoneParam.trim();
    if (!phoneToUse) {
      setIsPhoneModalOpen(true);
      return;
    }

    if (activeSummary.totalRooms === 0) {
      setSubmitError(t.pickRoomError);
      return;
    }
    if (isOverCapacity) {
      setSubmitError(overCapacityMessage);
      return;
    }

    setQuoteSending(true);
    setSubmitError('');

    try {
      const payloadRooms = activeSummary.selectedList.map(item => ({
        key: item.quote.key,
        name: lang === 'en' ? item.quote.name_en : item.quote.name,
        quantity: item.quantity,
        pricePerNight: item.quote.pricePerNight,
        totalPrice: item.quote.totalPrice
      }));

      const res = await sendJson('/api/public/cotizacion', {
        phone: phoneToUse,
        lang,
        checkIn,
        checkOut,
        nights: activeSummary.nights,
        adults,
        children,
        totalGuests,
        rooms: payloadRooms,
        baseLodgingTotal: activeSummary.baseLodgingTotal,
        extraGuests: activeSummary.extraGuests,
        extraGuestsFee: activeSummary.extraGuestsFee,
        totalAmount: activeSummary.grandTotal,
        depositRequired: activeSummary.deposit,
        balanceRemaining: activeSummary.balanceRemaining
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Error al enviar cotización');
      }

      setPendingQuote(data.quoteData);
      setQuoteSentToast(true);
      setTimeout(() => setQuoteSentToast(false), 6000);
    } catch (err: any) {
      console.error("Error requesting quote:", err);
      setSubmitError(err.message || 'Error al enviar cotización a WhatsApp. Intenta de nuevo.');
    } finally {
      setQuoteSending(false);
    }
  };

  // Enviar confirmación y bloqueo a Beds24 (Paso 2 del flujo)
  const handleConfirmBooking = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isInvalidDateRange) {
      setSubmitError(t.invalidDatesError);
      return;
    }
    if (activeSummary.totalRooms === 0) {
      setSubmitError(t.pickRoomError);
      return;
    }
    if (isOverCapacity) {
      setSubmitError(overCapacityMessage);
      return;
    }
    if (!guestName.trim() || !guestLastName.trim()) {
      setSubmitError(lang === 'en' ? 'Please enter your first name and last names.' : 'Por favor ingresa tu nombre y apellidos.');
      return;
    }
    if (!guestPhone.trim()) {
      setSubmitError(lang === 'en' ? 'Please enter your phone number.' : 'Por favor ingresa tu número de teléfono.');
      return;
    }

    setSubmitting(true);
    setSubmitError('');

    try {
      const payloadRooms = activeSummary.selectedList.map(item => ({
        key: item.quote.key,
        quantity: item.quantity,
        pricePerNight: item.quote.pricePerNight,
        totalPrice: item.quote.totalPrice
      }));

      const res = await sendJson('/api/public/reservar', {
        guestName: `${guestName.trim()} ${guestLastName.trim()}`,
        guestPhone: guestPhone.trim(),
        guestEmail: guestEmail.trim(),
        checkIn,
        checkOut,
        adults,
        children,
        rooms: payloadRooms,
        notes: notes.trim(),
        totalAmount: activeSummary.grandTotal,
        depositRequired: activeSummary.deposit,
        extraGuests: activeSummary.extraGuests,
        extraGuestsFee: activeSummary.extraGuestsFee,
        lang
      });

      const data = await res.json();

      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Error al procesar la reservación');
      }

      // La disponibilidad cambió con esta reserva: descartar las cotizaciones guardadas
      quotesCacheRef.current.clear();
      setBookingSuccess(data);
      setIsModalOpen(false);
      setIsConfirmStep(false);
      setPendingQuote(null);
    } catch (err: any) {
      console.error("Error submitting booking:", err);
      setSubmitError(err.message || 'Error al procesar la reserva. Por favor intenta de nuevo.');
      // Tras un fallo (p. ej. habitación ya ocupada) se vuelve a consultar la disponibilidad real
      quotesCacheRef.current.clear();
      fetchQuotes();
    } finally {
      setSubmitting(false);
    }
  };

  const en = lang === 'en';
  const noun = (n: number) => (n === 1 ? t.night : t.nights);
  const cannotBook = isOverCapacity || isInvalidDateRange;
  const showStays = activeTab === 'stays' && myStays.length > 0;
  // Las habitaciones se ven desde el primer momento; con la respuesta del servidor se quedan las que ha cotizado
  const waiting = loading && quotes.length === 0;
  const visibleRooms = waiting ? ROOM_CATALOG : ROOM_CATALOG.filter(room => quotes.some(q => q.key === room.key));
  const lostRoomsText = lostRooms.length > 0 && `${en ? 'No longer available: ' : 'Ya no hay disponibilidad de: '}${lostRooms.join(', ')}.`;

  return (
    <div className={`min-h-screen bg-app text-zinc-900 antialiased ${activeSummary.totalRooms > 0 ? 'pb-32' : 'pb-16'}`}>
      {!bookingSuccess && (
        <PortalHero title={t.hotelName} subtitle={t.portalTitle} right={
          <button type="button" onClick={() => setLang(en ? 'es' : 'en')} aria-label={en ? 'Cambiar a español' : 'Switch to English'}
            className="rounded-full border border-zinc-200 bg-white px-4 py-2.5 text-[13px] font-bold text-zinc-800 cursor-pointer active:scale-95 transition-transform">
            {en ? 'Español' : 'English'}
          </button>
        } />
      )}

      <main className="max-w-xl mx-auto px-4 pt-5 space-y-5">
        {/* "Mi estancia" solo aparece si este dispositivo tiene estancias confirmadas */}
        {myStays.length > 0 && !bookingSuccess && (
          <div className="flex gap-1 rounded-full bg-zinc-200/60 p-1">
            {([['stays', Building, `${t.myStayTab} (${myStays.length})`], ['booking', Calendar, t.bookNewTab]] as const).map(([tab, Icon, label]) => (
              <button key={tab} type="button" onClick={() => setActiveTab(tab)} aria-pressed={activeTab === tab}
                className={`flex-1 rounded-full px-3 py-2.5 text-[13px] font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                  activeTab === tab ? 'bg-white text-brand shadow-xs' : 'text-zinc-600'
                }`}>
                <Icon size={15} /> {label}
              </button>
            ))}
          </div>
        )}

        {bookingSuccess ? (
          /* ── Habitaciones bloqueadas ── */
          <div className="space-y-5 pt-2">
            <div className="rounded-3xl border border-emerald-200 bg-emerald-50 p-6 text-center">
              <img src="/logo-jaroje.png" alt="Condominios Jaroje" width={71} height={48} className="mx-auto h-12 w-auto" />
              <div className="mx-auto mt-4 flex h-14 w-14 items-center justify-center rounded-full bg-emerald-700 text-white"><Check size={30} strokeWidth={3} /></div>
              <h2 className="mt-4 font-display text-[28px] leading-tight text-emerald-950">{t.lockSuccessTitle}</h2>
              <p className="mt-2 text-[14px] font-medium text-emerald-800">{t.lockSuccessDesc}</p>
              <p className="mt-4 inline-block rounded-full border border-emerald-200 bg-white px-4 py-2 text-[13px] font-bold text-emerald-900">
                {t.bookingIdLabel} {bookingSuccess.masterBookingId}
              </p>
            </div>

            <Notice tone="amber" icon={Clock}>{t.timeRemainingBanner}</Notice>

            <dl className={`${CARD} space-y-3 text-[14px]`}>
              {([
                [t.checkInLabel, formatDay(bookingSuccess.checkIn, lang)],
                [t.checkOutLabel, formatDay(bookingSuccess.checkOut, lang)],
                [en ? 'Accommodations' : 'Alojamientos', bookingSuccess.rooms.join(', ')],
                [en ? 'Total for stay' : 'Total de la estancia', `$${bookingSuccess.totalAmount.toLocaleString('es-MX')} MXN`],
              ]).map(([label, value]) => (
                <div key={label} className="flex justify-between gap-4 border-b border-zinc-100 pb-3">
                  <dt className="text-zinc-600">{label}</dt>
                  <dd className="text-right font-bold">{value}</dd>
                </div>
              ))}
              <div className="flex items-center justify-between gap-4 text-brand">
                <dt className="font-bold">{en ? 'Required deposit (50%)' : 'Anticipo requerido (50%)'}</dt>
                <dd className="text-[19px] font-bold whitespace-nowrap">${bookingSuccess.depositRequired.toLocaleString('es-MX')} MXN</dd>
              </div>
            </dl>

            <div className="space-y-3">
              <a href={bookingSuccess.portalUrl} className={`${BUTTON} bg-brand text-white`}>{t.goToPortal} <ArrowRight size={17} /></a>
              <a href="https://wa.me/529581168698" className={`${BUTTON} border border-emerald-700 bg-white text-emerald-800`}>
                <MessageCircle size={18} /> {en ? 'Return to WhatsApp chat' : 'Volver a la conversación en WhatsApp'}
              </a>
            </div>
          </div>
        ) : showStays ? (
          <div className="space-y-4">
            <p className="px-1 text-[14px] font-medium text-zinc-600">{t.myStayBanner}</p>
            {myStays.map(stay => (
              <MyStayCard
                key={stay.id}
                stay={stay}
                dates={`${formatDay(stay.check_in, lang)} → ${formatDay(stay.check_out, lang)}`}
                href={`/public/reserva/${stay.id}${en ? '?lang=en' : ''}`}
                labels={{ inHouse: t.stayInHouse, upcoming: t.stayUpcoming, viewPortal: t.viewPortalLink }}
              />
            ))}
          </div>
        ) : (
          <>
            {/* ── Fechas y huéspedes ── */}
            <section className={`${CARD} space-y-4`}>
              <div className="flex items-center justify-between gap-3">
                <h2 className="font-display text-[23px] leading-none">{t.datesTitle}</h2>
                {stayNights > 0 && (
                  <span className="shrink-0 rounded-full bg-indigo-50 px-3 py-1 text-[13px] font-bold text-brand">{stayNights} {noun(stayNights)}</span>
                )}
              </div>
              <div className="grid grid-cols-2 gap-3">
                <label className={LABEL}>
                  {t.checkInLabel}
                  <input type="date" min={dates.today} max={dates.maxCheckIn} value={checkIn} onChange={e => handleCheckInChange(e.target.value)} className={`${INPUT} mt-1.5`} />
                </label>
                <label className={LABEL}>
                  {t.checkOutLabel}
                  <input type="date" min={minCheckOut} max={dates.maxCheckOut} value={checkOut} onChange={e => handleCheckOutChange(e.target.value)} className={`${INPUT} mt-1.5`} />
                </label>
              </div>
              {isInvalidDateRange && <Notice tone="rose">{t.invalidDatesError}</Notice>}
              <div className="grid grid-cols-2 gap-3">
                <GuestCounter label={t.adultsLabel} value={adults} min={1} max={200} onChange={setAdults} />
                <GuestCounter label={t.childrenLabel} value={children} min={0} max={100} onChange={setChildren} />
              </div>
            </section>

            {/* ── Alojamientos ── */}
            <section id="accommodations-section" className="space-y-4 scroll-mt-20">
              <div className="flex items-center justify-between gap-3 px-1 pt-1">
                <h2 className="font-display text-[25px] leading-none">{t.availableRooms}</h2>
                {loading && quotes.length > 0 && (
                  <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-brand"><Loader2 size={14} className="animate-spin" /> {t.updating}</span>
                )}
              </div>

              {/* Alguna habitación de las que ya tenía elegidas ha dejado de estar libre, o no se pudieron cargar las tarifas */}
              {availabilityNotice && (
                <Notice tone="amber" onClose={() => { setAvailabilityNotice(''); setLostRooms([]); }}>
                  {availabilityNotice}
                  {lostRoomsText && <strong className="mt-1 block">{lostRoomsText}</strong>}
                </Notice>
              )}

              {visibleRooms.length === 0 && !availabilityNotice && !isInvalidDateRange && (
                <p className={`${CARD} text-center text-[14px] font-medium text-zinc-600`}>{t.soldOut}</p>
              )}
              <div className={`space-y-5 transition-opacity ${loading && !waiting ? 'opacity-50 pointer-events-none' : ''}`}>
                {visibleRooms.map((room, i) => (
                  <RoomCard
                    key={room.key}
                    room={room}
                    quote={quotes.find(q => q.key === room.key)}
                    lang={lang}
                    t={t}
                    first={i === 0}
                    qty={selectedRooms[room.key] || 0}
                    extraSelected={extraByRoom[room.key] || 0}
                    neededExtras={selectionSummary.neededExtras}
                    totalExtras={selectionSummary.extraGuests}
                    onQuantity={(delta, max) => handleUpdateQuantity(room.key, delta, max)}
                    onExtra={(delta, max) => handleUpdateExtra(room.key, delta, max)}
                  />
                ))}
              </div>
            </section>
          </>
        )}
      </main>

      {/* ── Barra inferior con lo elegido ── */}
      {activeSummary.totalRooms > 0 && !bookingSuccess && !showStays && (
        <div className="fixed inset-x-0 bottom-0 z-40 border-t border-zinc-200 bg-white px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <div className="max-w-xl mx-auto">
            {isOverCapacity && (
              <p className="pb-2 text-center text-[13px] font-bold text-amber-800">{en ? 'Guests to accommodate:' : 'Huéspedes por acomodar:'} {pendingGuests}</p>
            )}
            <div className="flex items-center gap-3">
              <button type="button" onClick={handleClearSelection} className="shrink-0 px-2 py-3 text-[14px] font-semibold text-zinc-600 underline underline-offset-4 cursor-pointer">
                {en ? 'Clear' : 'Limpiar'}
              </button>
              <p className="flex-1 text-right leading-tight">
                <span className="block text-[17px] font-bold tabular-nums">${activeSummary.grandTotal.toLocaleString('es-MX')}</span>
                <span className="block text-[12px] font-medium text-zinc-500">MXN · {activeSummary.nights} {noun(activeSummary.nights)}</span>
              </p>
              <button type="button" disabled={cannotBook} onClick={() => { setIsConfirmStep(true); setIsModalOpen(true); }}
                className={`${BUTTON_BASE} px-6 bg-brand text-white`}>
                {en ? 'Next' : 'Siguiente'} <ArrowRight size={17} />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Resumen, datos de contacto y confirmación ── */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 bg-app overflow-y-auto overscroll-contain" role="dialog" aria-modal="true">
          <div className="w-full max-w-lg mx-auto px-5 pt-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] space-y-5">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h2 className="font-display text-[26px] leading-none">{isConfirmStep ? t.confirmPendingQuoteTitle : t.summaryTitle}</h2>
                {isConfirmStep && <p className="mt-1.5 text-[13px] font-semibold text-emerald-700">{t.confirmPendingQuoteBadge}</p>}
              </div>
              <button type="button" onClick={closeModal} aria-label={en ? 'Close' : 'Cerrar'}
                className="shrink-0 w-11 h-11 rounded-full bg-zinc-100 text-zinc-700 flex items-center justify-center cursor-pointer active:scale-95 transition-transform">
                <X size={19} />
              </button>
            </div>

            <button type="button" onClick={closeModal} className={`${BUTTON} border border-zinc-300 bg-white text-zinc-800`}>
              <ArrowLeft size={17} /> {en ? 'Modify booking' : 'Modificar reserva'}
            </button>

            {(availabilityNotice || (!loading && activeSummary.totalRooms === 0)) && (
              <Notice tone="amber">
                <strong className="block text-[14px]">{t.availabilityModalTitle}</strong>
                <span className="mt-1 block">{t.availabilityModalDesc}</span>
                {lostRoomsText && <strong className="mt-1 block">{lostRoomsText}</strong>}
                <button type="button" onClick={goToRooms} className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-amber-700 px-4 py-2.5 text-[13px] font-bold text-white cursor-pointer">
                  {t.chooseAvailableBtn} <ArrowRight size={14} />
                </button>
              </Notice>
            )}

            {loading ? (
              <div className={`${CARD} flex flex-col items-center gap-3 py-10 text-center`}>
                <Loader2 className="h-8 w-8 animate-spin text-brand" />
                <p className="text-[14px] font-bold">{en ? 'Checking your quote and live rates…' : 'Verificando tu cotización y las tarifas…'}</p>
              </div>
            ) : (
              <div className={`${CARD} space-y-4 text-[14px]`}>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="font-bold">{en ? 'Total for stay' : 'Total de la estancia'}</p>
                    <ul className="mt-1 text-[13px] font-medium text-emerald-700">
                      <li>✓ {en ? 'Taxes included' : 'Impuestos incluidos'}</li>
                      <li>✓ {en ? 'Jaroje Member Rate applied' : 'Tarifa de Miembro Jaroje aplicada'}</li>
                    </ul>
                  </div>
                  <p className="text-right text-[20px] font-bold whitespace-nowrap tabular-nums">
                    ${activeSummary.grandTotal.toLocaleString('es-MX')} MXN
                    {activeSummary.totalRooms === 0 && <span className="block text-[12px] text-amber-800">{en ? '(No rooms selected)' : '(Sin habitaciones)'}</span>}
                  </p>
                </div>
                <div className="flex items-center justify-between gap-3 rounded-2xl bg-emerald-50 p-3.5 font-bold text-emerald-900">
                  <span>{en ? 'Deposit required to hold your booking (50%)' : 'Anticipo requerido para bloquear (50%)'}</span>
                  <span className="whitespace-nowrap text-[16px] tabular-nums">${activeSummary.deposit.toLocaleString('es-MX')} MXN</span>
                </div>

                <Row label={en ? 'Dates' : 'Fechas'}>
                  {formatDay(checkIn, lang)} {en ? 'to' : 'al'} {formatDay(checkOut, lang)} ({activeSummary.nights} {noun(activeSummary.nights)})
                </Row>
                <Row label={en ? 'Guests' : 'Huéspedes'}>
                  {totalGuests} ({adults} {t.adultsLabel.toLowerCase()}{children > 0 ? `, ${children} ${t.childrenLabel.toLowerCase()}` : ''})
                </Row>

                <div className="space-y-3 border-t border-zinc-100 pt-3">
                  <p className="font-medium text-zinc-600">{en ? 'Selected accommodations' : 'Alojamientos seleccionados'}</p>
                  {activeSummary.selectedList.length === 0 ? (
                    <div className="flex items-center justify-between gap-3 font-semibold text-amber-900">
                      {t.noRoomsSelectedTitle}
                      <button type="button" onClick={goToRooms} className="font-bold text-brand underline underline-offset-4 cursor-pointer">{t.selectRoomAction}</button>
                    </div>
                  ) : activeSummary.selectedList.map(({ quote, quantity }) => (
                    <div key={quote.key} className="flex items-start justify-between gap-3">
                      <div>
                        <p className="font-bold">{quantity} × {en ? quote.name_en : quote.name}</p>
                        <p className="text-[13px] text-zinc-600">${quote.pricePerNight.toLocaleString('es-MX')} MXN / {t.night} × {quote.nights} {noun(quote.nights)}</p>
                      </div>
                      <p className="whitespace-nowrap font-bold tabular-nums">${(quote.totalPrice * quantity).toLocaleString('es-MX')} MXN</p>
                    </div>
                  ))}
                </div>

                <div className="space-y-2.5 border-t border-zinc-100 pt-3">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="font-bold">{en ? 'Extra guests' : 'Personas adicionales'}: {activeSummary.extraGuests}</p>
                      <p className="text-[13px] text-zinc-600">
                        {activeSummary.extraGuests > 0
                          ? `$${EXTRA_GUEST_FEE} MXN / ${t.night} × ${activeSummary.extraGuests} × ${activeSummary.nights} ${noun(activeSummary.nights)}`
                          : en ? 'Included in base capacity (no extra charge)' : 'Incluidas en la capacidad base (sin cargo extra)'}
                      </p>
                    </div>
                    <p className="whitespace-nowrap font-bold tabular-nums">{activeSummary.extraGuestsFee > 0 ? '+' : ''}${activeSummary.extraGuestsFee.toLocaleString('es-MX')} MXN</p>
                  </div>
                  {activeSummary.maxAvailableExtras > 0 && <Notice tone="amber">{t.noExtraBeds}</Notice>}
                </div>

                <Row label={en ? 'Lodging subtotal (incl. 16% VAT + 3% ISH)' : 'Subtotal habitaciones (incluye 16% IVA + 3% ISH)'}>
                  ${activeSummary.baseLodgingTotal.toLocaleString('es-MX')} MXN
                </Row>
              </div>
            )}

            {/* Si lo que falta es sitio porque se ocuparon habitaciones, ya lo explica el aviso de disponibilidad */}
            {isOverCapacity && lostRooms.length === 0 && <Notice tone="rose">{overCapacityMessage}</Notice>}

            <form onSubmit={handleConfirmBooking} noValidate className="space-y-4">
              {showContactFields && (
                <div id="contact-fields" className={`${CARD} space-y-4`}>
                  <p className="text-[13px] font-medium text-zinc-600">
                    {en ? 'Enter your name and last names as they appear on your official ID.' : 'Ingresa tu nombre y apellidos tal como aparecen en tu identificación oficial.'}
                  </p>
                  <label className={LABEL}>
                    {en ? 'First name' : 'Nombre'} *
                    <input type="text" required autoFocus autoComplete="given-name" value={guestName} onChange={e => setGuestName(e.target.value)}
                      placeholder={en ? 'e.g. John Charles' : 'Ej. Juan Carlos'} className={`${INPUT} mt-1.5`} />
                  </label>
                  <label className={LABEL}>
                    {en ? 'Last names' : 'Apellidos'} *
                    <input type="text" required autoComplete="family-name" value={guestLastName} onChange={e => setGuestLastName(e.target.value)}
                      placeholder={en ? 'e.g. Smith Brown' : 'Ej. Pérez Morales'} className={`${INPUT} mt-1.5`} />
                  </label>
                  <label className={LABEL}>
                    {t.phone} *
                    <input type="tel" required autoComplete="tel" value={guestPhone} onChange={e => setGuestPhone(e.target.value)} placeholder="+52 958 123 4567" className={`${INPUT} mt-1.5`} />
                  </label>
                  <label className={LABEL}>
                    {t.email}
                    <input type="email" autoComplete="email" value={guestEmail} onChange={e => setGuestEmail(e.target.value)} placeholder={en ? 'name@email.com' : 'ejemplo@correo.com'} className={`${INPUT} mt-1.5`} />
                  </label>
                  <label className={LABEL}>
                    {t.comments}
                    <textarea rows={2} value={notes} onChange={e => setNotes(e.target.value)} placeholder={t.notesPlaceholder} className={`${INPUT} mt-1.5`} />
                  </label>
                </div>
              )}

              {submitError && <Notice tone="rose">{submitError}</Notice>}

              {activeSummary.totalRooms === 0 ? (
                <button type="button" onClick={goToRooms} className={`${BUTTON} bg-brand text-white`}><ArrowLeft size={17} /> {t.chooseAvailableBtn}</button>
              ) : (
                <div className="space-y-3">
                  {showContactFields ? (
                    <button type="submit" disabled={submitting || cannotBook || !guestName.trim() || !guestLastName.trim()} className={`${BUTTON} bg-emerald-700 text-white`}>
                      {submitting ? <><Loader2 size={17} className="animate-spin" /> {t.locking}</> : <>{t.confirmLockBtn} <ArrowRight size={17} className="shrink-0" /></>}
                    </button>
                  ) : (
                    <button type="button" disabled={cannotBook} className={`${BUTTON} bg-emerald-700 text-white`}
                      onClick={() => {
                        setShowContactFields(true);
                        setTimeout(() => document.getElementById('contact-fields')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50);
                      }}>
                      {t.directLockBtn} <ArrowRight size={17} className="shrink-0" />
                    </button>
                  )}
                  <button type="button" disabled={quoteSending || cannotBook} onClick={handleRequestQuote} className={`${BUTTON} border border-brand bg-white text-brand`}>
                    {quoteSending ? <><Loader2 size={17} className="animate-spin" /> {t.quoteSending}</> : <><MessageCircle size={17} /> {en ? 'Quote without holding' : 'Cotizar sin bloquear'}</>}
                  </button>
                </div>
              )}

              <Notice tone="emerald" icon={ShieldCheck}>{isConfirmStep ? t.confirmPendingQuoteDesc : t.guaranteeDesc}</Notice>
            </form>
          </div>
        </div>
      )}

      {/* ── Aviso de cotización enviada ── */}
      {quoteSentToast && (
        <div role="status" className="fixed inset-x-4 top-4 z-50 mx-auto flex max-w-md items-center gap-3 rounded-2xl bg-emerald-800 p-4 text-white shadow-xl animate-in fade-in slide-in-from-top-4">
          <Check size={20} strokeWidth={3} className="shrink-0" />
          <div className="flex-1 text-[13px]">
            <p className="font-bold">{en ? 'Quote sent to your WhatsApp!' : '¡Cotización enviada a tu WhatsApp!'}</p>
            <p className="font-medium text-emerald-100">{en ? 'Check your chat, or enter your name below to lock for 24 hours.' : 'Revisa tu chat, o ingresa tu nombre abajo para bloquear 24 horas.'}</p>
          </div>
          <button type="button" onClick={() => setQuoteSentToast(false)} aria-label={en ? 'Close' : 'Cerrar'} className="shrink-0 w-9 h-9 rounded-full flex items-center justify-center cursor-pointer"><X size={17} /></button>
        </div>
      )}

      {/* ── Pedir el WhatsApp si no venía en el enlace ── */}
      {isPhoneModalOpen && (
        <BottomSheet title={t.phoneModalTitle} onClose={() => setIsPhoneModalOpen(false)} className="space-y-4">
          <p className="text-[14px] font-medium text-zinc-600">{t.phoneModalDesc}</p>
          <input type="tel" autoFocus autoComplete="tel" aria-label={t.phone} value={guestPhone} onChange={e => setGuestPhone(e.target.value)} placeholder="+52 958 123 4567" className={INPUT} />
          <button type="button" disabled={!guestPhone.trim() || quoteSending || isInvalidDateRange} className={`${BUTTON} bg-brand text-white`}
            onClick={() => {
              setIsPhoneModalOpen(false);
              handleRequestQuote();
            }}>
            {t.sendQuoteBtn} <ArrowRight size={17} />
          </button>
        </BottomSheet>
      )}
    </div>
  );
}

/** Lo que se ve mientras llega el código de la página: va en el propio HTML, con las habitaciones y sus fotos ya a la vista */
function PortalShell() {
  const t = TEXTS.es;
  return (
    <div className="min-h-screen bg-app text-zinc-900 antialiased pb-16">
      <PortalHero title={t.hotelName} subtitle={t.portalTitle} right={<div className="h-[42px] w-[83px] rounded-full border border-zinc-200 bg-white" />} />
      <main className="max-w-xl mx-auto px-4 pt-5 space-y-5">
        <section className={`${CARD} h-[252px]`}>
          <h2 className="font-display text-[23px] leading-none">{t.datesTitle}</h2>
          <div className="mt-6 h-[165px] rounded-2xl bg-zinc-100 animate-pulse" />
        </section>
        <section className="space-y-4">
          <h2 className="px-1 pt-1 font-display text-[25px] leading-none">{t.availableRooms}</h2>
          <div className="space-y-5">
            {ROOM_CATALOG.map((room, i) => <RoomCard key={room.key} room={room} lang="es" t={t} first={i === 0} />)}
          </div>
        </section>
      </main>
    </div>
  );
}

export default function ReservarPage() {
  return (
    <Suspense fallback={<PortalShell />}>
      <ReservarContent />
    </Suspense>
  );
}
