'use client';

import React, { useState, useEffect } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import PhoneRequestCard from './PhoneRequestCard';
import {
  User,
  MapPin, Check,
  CreditCard,
  FileText,
  Clock, Users,
  Compass,
  AlertTriangle,
  Upload,
  Loader2,
  ChevronLeft,
  ChevronRight,
  X,
  Home,
  Info,
  MessageSquare, ReceiptText,
  Lock, type LucideIcon
} from 'lucide-react';
import { COMMON_PHOTOS, getRoomPhotos } from '@/lib/room-photos';
import { getRoomTypeKey } from '@/lib/room-type';
import { format, parseISO } from 'date-fns';
import { es } from 'date-fns/locale';
import { HOTEL_MAPS_URL } from '@/lib/hotel-location';
import { toUploadFile } from '@/lib/compress-image';
import { sendJson } from '@/lib/send-json';
import { PortalHero } from '@/components/PortalHero';
import { MessageScreen, messageActionClass } from '@/components/MessageScreen';

const TITLE = 'font-display text-[22px] leading-tight text-zinc-900';

function SectionTitle({ icon: Icon, children }: { icon: LucideIcon; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-2.5 border-b border-zinc-100 pb-3">
      <Icon size={19} className="shrink-0 text-brand" />
      <h3 className={TITLE}>{children}</h3>
    </div>
  );
}

// Mapeo de fichas técnicas por tipo de habitación
const ROOM_FEATURES: Record<string, { title: string; capacity: number; features: string[] }> = {
  '1rec': {
    title: 'Condominio de 1 dormitorio',
    capacity: 4,
    features: [
      'Capacidad máxima 4 personas',
      '1 dormitorio con aire acondicionado y Smart TV',
      '2 camas matrimoniales',
      'WiFi de alta velocidad',
      '1 baño completo con agua caliente',
      'Comedor para 4 personas, cocina equipada y Terraza privada'
    ]
  },
  '2rec': {
    title: 'Condominio de 2 dormitorios',
    capacity: 6,
    features: [
      'Capacidad máxima 6 personas (+2 con costo adicional)',
      '2 dormitorios con aire acondicionado y Smart TV',
      'Dormitorio principal con 2 camas matrimoniales',
      'Dormitorio secundario con 1 cama King Size',
      'WiFi de alta velocidad',
      '1 baño completo con agua caliente',
      'Sala con sofá tipo escuadra y ventilador de techo',
      'Comedor para 6 personas',
      'Cocina totalmente equipada con barra desayunadora',
      'Patio de lavado (no incluye lavadora ni secadora)'
    ]
  },
  '3rec': {
    title: 'Condominio de 3 dormitorios',
    capacity: 10,
    features: [
      'Capacidad máxima 10 personas (+2 con costo adicional)',
      '3 dormitorios con aire acondicionado y Smart TV',
      'Dormitorio principal con 1 cama king size',
      '2 dormitorios secundarios con 2 camas matrimoniales cada uno',
      'WiFi de alta velocidad',
      '2 baños completos con agua caliente',
      'Sala con sofá tipo escuadra y ventilador de techo',
      'Comedor para 10 personas',
      'Cocina totalmente equipada con barra desayunadora',
      'Patio de lavado (no incluye lavadora ni secadora)'
    ]
  },
  'doble': {
    title: 'Habitación Doble',
    capacity: 4,
    features: [
      'Capacidad máxima 4 personas',
      '1 dormitorio con aire acondicionado y Smart TV',
      '2 camas matrimoniales',
      'WiFi de alta velocidad',
      '1 baño completo con agua caliente',
      'Frigobar - Microondas - Cafetera (Sin cocina)'
    ]
  },
  'casa': {
    title: 'Casa de Lujo',
    capacity: 12,
    features: [
      'Capacidad máxima 12 personas (+4 con costo adicional)',
      'PLANTA ALTA: 3 dormitorios con aire acondicionado, baño privado y Smart TV',
      'Dormitorio principal con 2 camas queen, 2 individuales y tina de hidromasaje',
      'Dormitorio 2 con 2 camas queen',
      'Dormitorio 3 con 1 cama king',
      'WiFi de alta velocidad',
      '3 baños completos',
      'Sala de estar',
      'PLANTA BAJA: Comedor para 12 personas',
      'Cocina totalmente equipada con antecomedor para 8 personas',
      'Sala completa',
      'Aire acondicionado en planta baja',
      '1/2 baño planta baja',
      'Patio de lavado (no incluye lavadora ni secadora)'
    ]
  }
};

const ROOM_PHOTOS: Record<string, string[]> = {
  'doble': getRoomPhotos('doble', 5),
  '1rec': getRoomPhotos('1rec', 7),
  '2rec': getRoomPhotos('2rec', 11),
  '3rec': getRoomPhotos('3rec', 15),
  'casa': getRoomPhotos('casa', 18)
};




const ROOM_FEATURES_EN: Record<string, { title: string; capacity: number; features: string[] }> = {
  '1rec': {
    title: '1-Bedroom Condominium',
    capacity: 4,
    features: [
      'Maximum capacity: 4 guests',
      '1 bedroom with A/C and Smart TV',
      '2 double beds',
      'High-speed WiFi',
      '1 full bathroom with hot water',
      'Dining table for 4, equipped kitchen & private terrace'
    ]
  },
  '2rec': {
    title: '2-Bedroom Condominium',
    capacity: 6,
    features: [
      'Maximum capacity: 6 guests (+2 with extra charge)',
      '2 bedrooms with A/C and Smart TV',
      'Master bedroom with 2 double beds',
      'Second bedroom with 1 King Size bed',
      'High-speed WiFi',
      '1 full bathroom with hot water',
      'Living room with L-shaped sofa and ceiling fan',
      'Dining table for 6',
      'Fully equipped kitchen with breakfast bar',
      'Laundry patio (washer/dryer not included)'
    ]
  },
  '3rec': {
    title: '3-Bedroom Condominium',
    capacity: 10,
    features: [
      'Maximum capacity: 10 guests (+2 with extra charge)',
      '3 bedrooms with A/C and Smart TV',
      'Master bedroom with 1 King Size bed',
      '2 secondary bedrooms with 2 double beds each',
      'High-speed WiFi',
      '2 full bathrooms with hot water',
      'Living room with L-shaped sofa and ceiling fan',
      'Dining table for 10',
      'Fully equipped kitchen with breakfast bar',
      'Laundry patio (washer/dryer not included)'
    ]
  },
  'doble': {
    title: 'Double Room',
    capacity: 4,
    features: [
      'Maximum capacity: 4 guests',
      '1 bedroom with A/C and Smart TV',
      '2 double beds',
      'High-speed WiFi',
      '1 full bathroom with hot water',
      'Mini-fridge - Microwave - Coffee maker (No kitchen)'
    ]
  },
  'casa': {
    title: 'Luxury House',
    capacity: 12,
    features: [
      'Maximum capacity: 12 guests (+4 with extra charge)',
      'UPPER FLOOR: 3 bedrooms with A/C, private bathroom & Smart TV',
      'Master bedroom with 2 Queen beds, 2 twin beds & hot tub',
      'Bedroom 2 with 2 Queen beds',
      'Bedroom 3 with 1 King bed',
      'High-speed WiFi',
      '3 full bathrooms',
      'Living area',
      'GROUND FLOOR: Dining table for 12',
      'Fully equipped kitchen with breakfast nook for 8',
      'Full living room',
      'A/C on the ground floor',
      'Half bath on the ground floor',
      'Laundry patio (washer/dryer not included)'
    ]
  }
};


const TRANSLATIONS = {
  es: {
    subtitle: 'Tu paraíso en Huatulco, Oaxaca',

    stateTitle: 'Estado de la Reservación',
    partialPaymentTitle: 'Saldo Pendiente',
    partialPaymentDesc: (deposit: string, balance: string) => `Has cubierto tu anticipo de $${deposit} MXN. Recuerda liquidar el saldo restante de $${balance} MXN antes de tu llegada o en recepción durante tu check-in.`,

    summaryTitle: 'Detalles de tu reservación',
    guest: 'Huésped',
    bookingId: 'ID de Reserva',
    accommodation: 'Alojamiento (El número del departamento se asigna al llegar)',
    unregisteredGuestNote: '($500 MXN por persona adicional · por noche)',
    checkin: 'Fecha de Llegada',
    checkinTime: '(Check-in: 3:00 PM)',
    checkout: 'Fecha de Salida',
    checkoutTime: '(Check-out: 12:00 PM)',
    nights: (n: number) => `${n} noche${n !== 1 ? 's' : ''}`,
    guests: (g: number) => `${g} persona${g !== 1 ? 's' : ''}`,

    accountTitle: 'Resumen de pagos',
    totalEstancia: 'Total de la estancia:',
    anticipoRecibido: 'Anticipo Recibido:',
    saldoRestante: 'Saldo pendiente:',
    anticipoRequerido: 'Anticipo Requerido (50%):',
    anticipoDepositado: 'Anticipo depositado:',

    paymentTitle: 'Formas de Pago',
    paymentTitlePending: 'Liquidar Saldo Pendiente',
    selectAmount: 'Selecciona el monto a abonar:',
    anticipoSelector: 'Anticipo',
    totalSelector: 'Total (100%)',
    amountSelected: 'Monto a pagar seleccionado',
    optionCard: 'Opción 1: Tarjeta de Crédito / Débito',
    payWithCard: 'Pagar con Tarjeta',
    optionTransfer: 'Opción 2: Transferencia o Depósito Bancario',
    payWithTransfer: 'Pagar por Transferencia Bancaria',
    uploadTransferReceipt: 'Subir Comprobante de Transferencia',
    transferNote: 'Obtén la cuenta CLABE oficial y sube tu comprobante para validación inmediata.',

    featuresTitle: 'Características del Alojamiento',

    photosTitle: 'Galería de Imágenes',
    tapToZoom: '🔍 Toca cualquier imagen para abrir en pantalla completa',
    stayGuideBtn: 'GUÍA DE ALOJAMIENTO Y FOTOS',
    wifiInfoBtn: 'WiFi, claves e información',
    stayPolicies: '🚫 Políticas Básicas',
    policyPets: 'No se admiten mascotas bajo ningún concepto.',
    policySmoke: 'Espacio 100% libre de humo (solo permitido fumar en áreas exteriores designadas).',
    policyHours: 'El horario de entrada es de 3:00 PM a 8:00 PM. Salida a las 12:00 PM.',
    locationDesc: 'Hotel y Condominios Jaroje\nCalle Mixie, Manzana 3, Lote 4 Sector M, Bahía de Santa Cruz Huatulco\nSanta María Huatulco, Oaxaca, C.P. 70987.',
    talkReception: 'Hablar con nosotros',
    footerRights: '© 2026 Condominios Jaroje. Todos los derechos reservados.',
    footerHelp: '¿Necesitas ayuda? Escríbenos a nuestro WhatsApp oficial: 958 587 8554',
    lightboxOf: 'of',
    lightboxControls: 'Toca a los lados para navegar • Condominios Jaroje',

    // Incidencias

    maintenanceBtn: '🛠 Reportar un problema',
    maintenanceTitle: 'Reportar Incidencia de Mantenimiento',
    maintenanceTypeLabel: '¿Dónde está el problema?',
    maintenanceDescPlaceholder: 'Describe detalladamente el problema para poder ayudarte...',
    sendReport: 'Enviar Reporte',
    reportSuccess: '¡Reporte enviado con éxito! El personal de mantenimiento lo revisará de inmediato.',
    dniTitle: 'Check-in digital',
    dniSubtitle: 'Para completar tu check-in digital y agilizar tu llegada, por favor sube una foto de tu identificación oficial (DNI, INE o Pasaporte).',
    dniUploadButton: 'Sube tu Identificación',
    dniUploading: 'Subiendo identificación...',
    dniSuccess: 'Identificación registrada correctamente ✅',
    dniSuccessDesc: 'Hemos recibido tu identificación. Tu check-in digital está completo.',
    dniChangeButton: 'Cambiar Identificación 🔄',
    verifyTitle: 'Verifica que eres tú',
    verifyDesc: 'Para ver o cambiar tus documentos, escribe los 4 últimos dígitos del teléfono utilizado para tu reserva.',
    verifyButton: 'Verificar',
    verifying: 'Verificando…',
    verifyWrong: 'Los dígitos no coinciden.',
    verifyLocked: 'Demasiados intentos. Inténtalo de nuevo más tarde.',
    verifyNoPhone: 'Para ver o cambiar tus documentos usa el mismo dispositivo con el que los subiste.',
    verifyNeeded: 'Verifica tu identidad para cambiar este documento.',
  },
  en: {
    subtitle: 'Your paradise in Huatulco, Oaxaca',

    stateTitle: 'Reservation Status',
    partialPaymentTitle: 'Balance Due',
    partialPaymentDesc: (deposit: string, balance: string) => `You have paid your deposit of $${deposit} MXN. Please remember to settle the remaining balance of $${balance} MXN before your arrival or at the front desk during check-in.`,

    summaryTitle: 'Your Reservation Details',
    guest: 'Guest',
    bookingId: 'Reservation ID',
    accommodation: 'Accommodation (Apartment number is assigned upon arrival)',
    unregisteredGuestNote: '($500 MXN per extra guest · per night)',
    checkin: 'Arrival Date',
    checkinTime: '(Check-in: 3:00 PM)',
    checkout: 'Departure Date',
    checkoutTime: '(Check-out: 12:00 PM)',
    nights: (n: number) => `${n} night${n !== 1 ? 's' : ''}`,
    guests: (g: number) => `${g} guest${g !== 1 ? 's' : ''}`,

    accountTitle: 'Payment Summary',
    totalEstancia: 'Total stay amount:',
    anticipoRecibido: 'Deposit Received:',
    saldoRestante: 'Balance due:',
    anticipoRequerido: 'Required Deposit (50%):',
    anticipoDepositado: 'Deposit paid:',

    paymentTitle: 'Payment Methods',
    paymentTitlePending: 'Settle Remaining Balance',
    selectAmount: 'Select Payment Amount:',
    anticipoSelector: 'Deposit',
    totalSelector: 'Total (100%)',
    amountSelected: 'Selected payment amount',
    optionCard: 'Option 1: Credit / Debit Card',
    payWithCard: 'Pay with Card',
    optionTransfer: 'Option 2: Bank Transfer or Cash Deposit',
    payWithTransfer: 'Pay by Bank Transfer',
    uploadTransferReceipt: 'Upload Transfer Receipt',
    transferNote: 'Obtain the official bank details and upload your receipt for immediate verification.',

    featuresTitle: 'Accommodation Features',

    photosTitle: 'Photo Gallery',
    tapToZoom: '🔍 Tap any image to open in full screen',
    stayGuideBtn: 'ACCOMMODATION GUIDE AND PHOTOS',
    wifiInfoBtn: 'WiFi, keys & info',
    stayPolicies: '🚫 Basic Policies',
    policyPets: 'No pets allowed under any circumstances.',
    policySmoke: '100% Smoke-free space (only smoking in designated outdoor areas permitted).',
    policyHours: 'Check-in time is from 3:00 PM to 8:00 PM. Check-out is at 12:00 PM.',
    locationDesc: 'Hotel & Condominios Jaroje\nCalle Mixie, Manzana 3, Lote 4 Sector M, Bahía de Santa Cruz Huatulco\nSanta María Huatulco, Oaxaca, C.P. 70987.',
    talkReception: 'Talk with us',
    footerRights: '© 2026 Condominios Jaroje. All rights reserved.',
    footerHelp: 'Need help? Write to our official WhatsApp: +52 958 587 8554',
    lightboxOf: 'of',
    lightboxControls: 'Tap the sides to navigate • Condominios Jaroje',

    // New translations for guest modification and maintenance incidents

    maintenanceBtn: '🛠 Report a problem',
    maintenanceTitle: 'Report a Maintenance Issue',
    maintenanceTypeLabel: 'Where is the issue?',
    maintenanceDescPlaceholder: 'Describe the problem in detail so we can help you...',
    sendReport: 'Submit Report',
    reportSuccess: 'Report submitted successfully! The maintenance staff will review it shortly.',
    dniTitle: 'Digital check-in',
    dniSubtitle: 'To complete your digital check-in and speed up your arrival, please upload a photo of your official ID (DNI, INE, or Passport).',
    dniUploadButton: 'Upload your ID',
    dniUploading: 'Uploading ID...',
    dniSuccess: 'ID successfully registered ✅',
    dniSuccessDesc: 'We have received your ID. Your digital check-in is complete.',
    dniChangeButton: 'Change ID 🔄',
    verifyTitle: 'Verify it is you',
    verifyDesc: 'To view or change your documents, please enter the last 4 digits of the phone number used for your reservation.',
    verifyButton: 'Verify',
    verifying: 'Verifying…',
    verifyWrong: 'The digits do not match.',
    verifyLocked: 'Too many attempts. Please try again later.',
    verifyNoPhone: 'To view or change your documents, use the same device you uploaded them from.',
    verifyNeeded: 'Verify your identity to change this document.',
  }
};

function getCapacityRulesForSingle(roomNameOrId: string) {
  const r = (roomNameOrId || '').toLowerCase();

  // Reglas de capacidad definidas por el hotel:
  // - Habitación doble / Apt. 1 dormitorio: base 4, max 4 (sin personas extra permitidas)
  // - Apt. 2 dormitorios: base 6, max 8 (+2 extras a $500/persona/noche)
  // - Apt. 3 dormitorios: base 10, max 12 (+2 extras a $500/persona/noche)
  // - Casa vacacional: base 12, max 16 (+4 extras a $500/persona/noche)

  // Casa vacacional (va primero para no confundir con 401→casa)
  if (r.includes('casa') || r.includes('401') || r.includes('679093')) {
    return { base: 12, max: 16 };
  }
  // 3 dormitorios
  if (r.includes('3 dormitorios') || r.includes('679092') || r.includes('3rec') ||
      /\b(101|102|103|104|105|106|107)\b/.test(r)) {
    return { base: 10, max: 12 };
  }
  // 2 dormitorios
  if (r.includes('2 dormitorios') || r.includes('679091') || r.includes('2rec') ||
      /\b(201|202|203|204|205|206)\b/.test(r)) {
    return { base: 6, max: 8 };
  }
  // 1 dormitorio / Loft
  if (r.includes('1 dormitorio') || r.includes('679087') || r.includes('1rec') || r.includes('loft') ||
      /\b402\b/.test(r)) {
    return { base: 4, max: 4 };
  }
  // Habitaciones dobles (300-306)
  if (r.includes('doble') || r.includes('679077') ||
      /\b(301|302|303|304|305|306)\b/.test(r)) {
    return { base: 4, max: 4 };
  }
  // Habitación Sencilla (500)
  if (/\b500\b/.test(r) || r.includes('685542_500')) {
    return { base: 2, max: 2 };
  }
  // Unidades 501-507 (Habitaciones dobles / 1 dormitorio en el edificio 500)
  if (/\b(501|502|503|504|505|506|507)\b/.test(r) || r.includes('685542')) {
    return { base: 4, max: 4 };
  }
  // Unidades 601-607 (Condominios 2 dormitorios)
  if (/\b(601|602|603|604|605|606|607)\b/.test(r) || r.includes('685543')) {
    return { base: 6, max: 8 };
  }
  // Fallback: tratar como 2 dormitorios
  return { base: 6, max: 8 };
}

function extractCleanBookingId(raw: any): string {
  // 1. Probar primero con el parámetro directo raw
  let str = '';
  if (raw) {
    str = Array.isArray(raw) ? raw[0] : String(raw);
  }
  
  try {
    str = decodeURIComponent(str);
  } catch (e) {}

  // Quitar placeholders de plantilla {{1}} o %7B%7B1%7D%7D
  let cleaned = str.replace(/(\{\{1\}\}|%7B%7B1%7D%7D)/gi, '').trim();
  cleaned = cleaned.split('?')[0].split('&')[0].split('#')[0].trim();

  // Si encontramos dígitos directos (número de reservación, ya sea local 1-999 o Beds24 8 dígitos)
  const directMatch = cleaned.match(/^\d+$/) || cleaned.match(/\d+/);
  if (directMatch) {
    return directMatch[0];
  }

  // 2. Fallback exhaustivo a window.location (pathname, searchParams, full href)
  if (typeof window !== 'undefined') {
    const fullHref = window.location.href;
    const search = window.location.search;
    const pathname = window.location.pathname;

    // Buscar en search params estándar: ?id=..., ?bookingId=..., ?booking_id=..., ?reservation_id=...
    try {
      const urlParams = new URLSearchParams(search);
      const searchId = urlParams.get('id') || urlParams.get('bookingId') || urlParams.get('booking_id') || urlParams.get('reservation_id');
      if (searchId) {
        const m = searchId.match(/\d+/);
        if (m) return m[0];
      }

      // Buscar si el parámetro action o cualquier otro parámetro contiene el ID (ej: ?action=maintenance93052195)
      for (const [key, value] of urlParams.entries()) {
        if (key === 'lang') continue;
        const m = value.match(/\d+/);
        if (m) return m[0];
      }
    } catch (e) {}

    // Buscar en los segmentos del pathname (ej: /public/reserva/94)
    const pathParts = pathname.split('/').filter(Boolean);
    for (let i = pathParts.length - 1; i >= 0; i--) {
      let part = pathParts[i];
      try { part = decodeURIComponent(part); } catch (e) {}
      part = part.replace(/(\{\{1\}\}|%7B%7B1%7D%7D)/gi, '');
      const m = part.match(/\d+/);
      if (m && part !== 'public' && part !== 'reserva') return m[0];
    }

    // Como último recurso, escanear la URL completa buscando después de /reserva/
    try {
      const decodedHref = decodeURIComponent(fullHref);
      const reservaPart = decodedHref.split(/\/reserva\//i)[1];
      if (reservaPart) {
        const m = reservaPart.split('?')[0].match(/\d+/);
        if (m) return m[0];
      }
      const allNumbers = decodedHref.match(/\d+/g);
      if (allNumbers && allNumbers.length > 0) {
        return allNumbers[0];
      }
    } catch (e) {}
  }

  return '';
}

function checkIsMaintenanceAction(queryAction: string | null | undefined, rawId: any): boolean {
  if (queryAction && queryAction.toLowerCase().includes('maintenance')) return true;
  if (typeof window !== 'undefined') {
    const href = window.location.href.toLowerCase();
    if (href.includes('action=maintenance') || href.includes('action%3dmaintenance') || href.includes('maintenance')) return true;
  }
  const rawStr = String(rawId || '').toLowerCase();
  if (rawStr.includes('action=maintenance') || rawStr.includes('action%3dmaintenance') || rawStr.includes('maintenance')) return true;
  return false;
}

function checkInitialLanguage(queryLang: string | null | undefined, rawId: any): 'es' | 'en' {
  if (queryLang === 'en' || queryLang === 'es') return queryLang as 'es' | 'en';
  if (typeof window !== 'undefined') {
    const href = window.location.href;
    if (href.includes('lang=en') || href.includes('lang%3Den')) return 'en';
    if (href.includes('lang=es') || href.includes('lang%3Des')) return 'es';
  }
  const rawStr = String(rawId || '');
  if (rawStr.includes('lang=en') || rawStr.includes('lang%3Den')) return 'en';
  return 'es';
}

export default function PublicReservaPage() {
  const params = useParams();
  const rawId = params?.id;
  const id = extractCleanBookingId(rawId);
  const searchParams = useSearchParams();
  const queryLang = searchParams?.get('lang');
  const queryAction = searchParams?.get('action');

  const [booking, setBooking] = useState<any | null>(null);
  const isUSD = booking?.guest_name?.toUpperCase().includes('(US DOLLARS)');
  const curr = isUSD ? 'USD' : 'MXN';
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [paymentSplit, setPaymentSplit] = useState<'50' | '100'>('50');
  const [lang, setLang] = useState<'es' | 'en'>(() => checkInitialLanguage(queryLang, rawId));

  // En las reservas en dólares, los importes de los textos también van en dólares
  const t = React.useMemo(() => {
    const texts: typeof TRANSLATIONS.es = TRANSLATIONS[lang];
    if (!isUSD) return texts;
    const inUsd = (text: string) => text.replace(/500 MXN/g, '25 USD').replace(/MXN/g, 'USD');
    return Object.fromEntries(Object.entries(texts).map(([key, text]) => [
      key, typeof text === 'function' ? (...args: unknown[]) => inUsd((text as (...a: unknown[]) => string)(...args)) : inUsd(text),
    ])) as unknown as typeof TRANSLATIONS.es;
  }, [lang, isUSD]);

  // Sincronizar idioma si cambia el parámetro de búsqueda
  useEffect(() => {
    if (queryLang === 'en' || queryLang === 'es') {
      setLang(queryLang as 'es' | 'en');
    }
  }, [queryLang]);

  // Estados para Modal de Edición de Huéspedes

  // Estados para Modal de Mantenimiento
  const [showMaintenanceModal, setShowMaintenanceModal] = useState(false);
  const [maintenanceType, setMaintenanceType] = useState('otro');
  const [maintenanceDesc, setMaintenanceDesc] = useState('');
  const [isSubmittingMaintenance, setIsSubmittingMaintenance] = useState(false);
  const [maintenanceError, setMaintenanceError] = useState('');
  const [showWiseGuide, setShowWiseGuide] = useState(false);
  const [usdPaymentMethod, setUsdPaymentMethod] = useState<'wise' | 'paypal'>('wise');
  const [maintenanceSuccess, setMaintenanceSuccess] = useState(false);
  const [showWifiInfo, setShowWifiInfo] = useState(false);
  const [showCancellationPolicies, setShowCancellationPolicies] = useState(false);
  const [showPaymentBreakdown, setShowPaymentBreakdown] = useState(false);

  // Estados para Solicitud de Factura
  const [showFacturaModal, setShowFacturaModal] = useState(false);
  const [facturaEmail, setFacturaEmail] = useState('');
  const [facturaCfdi, setFacturaCfdi] = useState('');
  const [facturaNotes, setFacturaNotas] = useState('');
  const [facturaPdf, setFacturaPdf] = useState<File | null>(null);
  const [facturaPdfName, setFacturaPdfName] = useState('');
  const [facturaSubmitting, setFacturaSubmitting] = useState(false);
  const [facturaSuccess, setFacturaSuccess] = useState(false);
  const [facturaError, setFacturaError] = useState('');
  const [facturaWhatsappMsg, setFacturaWhatsappMsg] = useState('');

  const CFDI_OPTIONS = [
    'G01 - Adquisición de mercancias',
    'G02 - Devoluciones, descuentos o bonificaciones',
    'G03 - Gastos en general',
    'I01 - Construcciones',
    'I02 - Mobilario y equipo de oficina por inversiones',
    'I03 - Equipo de transporte',
    'I04 - Equipo de computo y accesorios',
    'I05 - Dados, troqueles, moldes, matrices y herramental',
    'I06 - Comunicaciones telefónicas',
    'I07 - Comunicaciones satelitales',
    'I08 - Otra maquinaria y equipo',
    'D01 - Honorarios médicos, dentales y gastos hospitalarios',
    'D02 - Gastos médicos por incapacidad o discapacidad',
    'D03 - Gastos funerales',
    'D04 - Donativos',
    'D05 - Intereses reales efectivamente pagados por créditos hipotecarios (casa habitación)',
    'D06 - Aportaciones voluntarias al SAR',
    'D07 - Primas por seguros de gastos médicos',
    'D08 - Gastos de transportación escolar obligatoria',
    'D09 - Depósitos en cuentas para el ahorro, primas que tengan como base planes de pensiones',
    'D10 - Pagos por servicios educativos (colegiaturas)',
    'P01 - Por definir',
    'S01 - Sin efectos fiscales',
    'CP01 - Pagos',
    'CN01 - Nómina'
  ];

  const handleFacturaPdfChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.type !== 'application/pdf') {
      setFacturaError('Solo se aceptan archivos PDF.');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setFacturaError('El archivo no debe superar los 10 MB.');
      return;
    }
    setFacturaPdf(file);
    setFacturaPdfName(file.name);
    setFacturaError('');
  };

  const handleSubmitFactura = async () => {
    if (!facturaCfdi) { setFacturaError('Por favor selecciona el Uso del CFDI.'); return; }
    if (!facturaEmail) { setFacturaError('Por favor ingresa tu correo electrónico.'); return; }
    if (!facturaPdf) { setFacturaError('Por favor adjunta tu Constancia de Situación Fiscal (PDF).'); return; }
    if (!booking) return;

    setFacturaSubmitting(true);
    setFacturaError('');
    try {
      // 1. Subir PDF
      const formData = new FormData();
      formData.append('file', facturaPdf);
      formData.append('reservationId', String(booking.id));
      const uploadRes = await fetch('/api/public/reserva/factura', { method: 'POST', body: formData });
      const uploadJson = await uploadRes.json();
      if (!uploadJson.success) throw new Error(uploadJson.error || 'Error subiendo PDF');

      const pdfUrl = uploadJson.url;

      // 2. Guardar registro en billing_requests (via el mismo endpoint con JSON)
      await sendJson('/api/public/reserva/factura', {
        reservationId: String(booking.id),
        guestName: booking.guest_name,
        roomName: booking.room_name,
        amount: booking.deposit || booking.price || 0,
        email: facturaEmail,
        cfdiUse: facturaCfdi,
        pdfUrl,
        notes: facturaNotes
      }, 'PUT');

      // 3. Generar mensaje de WhatsApp
      const waMsgLines = [
        '📑 SOLICITUD DE FACTURA',
        '',
        `1. Constancia: ${typeof pdfUrl === 'string' && pdfUrl.startsWith('/') ? window.location.origin + pdfUrl : pdfUrl}`,
        `2. Correo: ${facturaEmail}`,
        `3. Uso del CFDI: ${facturaCfdi}`,
        `4. Total pagado: $${(booking.deposit || booking.price || 0).toLocaleString('es-MX')} ${curr}`,
        `5. Habitación: ${booking.room_name}`,
        `6. Observaciones: ${facturaNotes || '(Ninguna)'}`,
        '',
        '⏳ En un plazo de 48 hrs hábiles recibirás tu factura.',
        '❌ NO REFACTURAMOS'
      ];
      setFacturaWhatsappMsg(encodeURIComponent(waMsgLines.join('\n')));
      setFacturaSuccess(true);
    } catch (err: any) {
      setFacturaError(err.message || 'Error al enviar la solicitud. Intenta de nuevo.');
    } finally {
      setFacturaSubmitting(false);
    }
  };

  const changeLanguage = async (newLang: 'es' | 'en') => {
    setLang(newLang);
    if (!id) return;
    try {
      await sendJson('/api/public/reserva/change-language', { id: String(id), language: newLang });
    } catch (e) {
      console.error("Error updating language preference:", e);
    }
  };


  const [uploadedUrl, setUploadedUrl] = useState<string | null>(null);

  // Estados para carga de DNI/Pasaporte
  const [uploadingDni, setUploadingDni] = useState(false);
  const [uploadedDniUrl, setUploadedDniUrl] = useState<string | null>(null);
  const [dniUploadError, setDniUploadError] = useState<string | null>(null);
  const [zoomImage, setZoomImage] = useState<string | null>(null);

  // Verificación del huésped con los últimos 4 dígitos de su teléfono (da una cookie firmada de esta reserva)
  const [reloadKey, setReloadKey] = useState(0);
  const [verifyLast4, setVerifyLast4] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [verifyError, setVerifyError] = useState<string | null>(null);

  const handleVerify = async () => {
    if (verifyLast4.length !== 4 || !id) return;
    setVerifying(true);
    setVerifyError(null);
    try {
      const res = await sendJson('/api/public/reserva/verify', { id: String(id), last4: verifyLast4 });
      const json = await res.json().catch(() => ({}));
      if (res.ok && json.success) {
        setVerifyLast4('');
        setReloadKey(k => k + 1); // se vuelve a pedir la reserva: ya llega con sus archivos
      } else {
        setVerifyError(json.code === 'locked' ? t.verifyLocked : json.code === 'no_phone' ? t.verifyNoPhone : t.verifyWrong);
      }
    } catch {
      setVerifyError(t.verifyWrong);
    } finally {
      setVerifying(false);
    }
  };

  const renderVerifyBox = () => {
    if (!booking?.needs_verification) return null;
    if (!booking.verify_available) {
      return <p className="text-[11px] text-zinc-500 leading-relaxed font-medium">{t.verifyNoPhone}</p>;
    }
    return (
      <div className="bg-indigo-50/60 border border-indigo-100 rounded-xl p-4 space-y-2.5">
        <h4 className="text-[12px] font-extrabold text-indigo-900 uppercase tracking-wide">{t.verifyTitle}</h4>
        <p className="text-[11.5px] text-zinc-600 leading-relaxed">{t.verifyDesc}</p>
        <div className="flex gap-2">
          <input
            type="text"
            inputMode="numeric"
            autoComplete="off"
            maxLength={4}
            value={verifyLast4}
            onChange={e => { setVerifyLast4(e.target.value.replace(/\D/g, '')); setVerifyError(null); }}
            placeholder="0000"
            className="w-24 text-center tracking-[0.3em] font-mono text-sm bg-white border border-indigo-200 rounded-xl px-3 py-2.5 outline-none focus:ring-2 focus:ring-indigo-300"
          />
          <button
            type="button"
            onClick={handleVerify}
            disabled={verifying || verifyLast4.length !== 4}
            className="px-4 py-2.5 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-bold rounded-xl transition-colors"
          >
            {verifying ? t.verifying : t.verifyButton}
          </button>
        </div>
        {verifyError && <p className="text-[11px] text-red-600 font-semibold">{verifyError}</p>}
      </div>
    );
  };

  const handleDniChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0 && id) {
      const file = e.target.files[0];
      setDniUploadError(null);
      setUploadingDni(true);

      try {
        const fileToUpload = await toUploadFile(file);

        const formData = new FormData();
        formData.append('id', String(id));
        formData.append('file', fileToUpload);

        const res = await fetch('/api/public/reserva/dni', {
          method: 'POST',
          body: formData
        });
        const json = await res.json();
        if (res.ok && json.success) {
          setUploadedDniUrl(json.url);
          setReloadKey(k => k + 1); // la cookie de este dispositivo ya autoriza: se recarga para ver y cambiar su archivo
        } else {
          setDniUploadError(json.code === 'verification_required' ? t.verifyNeeded : (json.error || (lang === 'en' ? 'An error occurred uploading your ID.' : 'Ocurrió un error al subir la identificación.')));
          if (json.code === 'verification_required') setReloadKey(k => k + 1);
        }
      } catch (err) {
        setDniUploadError(lang === 'en' ? 'Network error uploading ID.' : 'Error de red al intentar subir la identificación.');
      } finally {
        setUploadingDni(false);
      }
    }
  };

  // Estados para Lightbox de fotos
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [activePhotoIndex, setActivePhotoIndex] = useState(0);


  useEffect(() => {
    const cleanId = id || extractCleanBookingId(rawId);
    if (!cleanId) {
      const timer = setTimeout(() => {
        setIsLoading(false);
        setError('No se pudo encontrar el ID de la reservación.');
      }, 1000);
      return () => clearTimeout(timer);
    }

    let isMounted = true;

    const fetchBooking = async () => {
      try {
        const res = await fetch(`/api/public/reserva?id=${cleanId}`, { cache: 'no-store' });
        const json = await res.json();
        if (!isMounted) return;

        if (res.ok && json.success) {
          setBooking(json.data);
          if (json.data.portal_settings?.language) {
            setLang(json.data.portal_settings.language);
          }
          // Si ya existe un recibo previo subido, guardarlo en el estado
          if (json.data.receipt_url) {
            setUploadedUrl(json.data.receipt_url);
          }
          if (json.data.document_url && json.data.document_url !== 'null' && json.data.document_url !== 'undefined') {
            setUploadedDniUrl(json.data.document_url);
          }
        } else {
          setError(json.error || 'No se pudo cargar la información de la reservación.');
        }
      } catch (e) {
        if (isMounted) {
          setError('Error de conexión al cargar la reservación.');
        }
      } finally {
        if (isMounted) {
          setIsLoading(false);
        }
      }
    };
    fetchBooking();

    return () => {
      isMounted = false;
    };
  }, [id, rawId, reloadKey]);

  // Auto-abrir modal de mantenimiento si viene con ?action=maintenance
  useEffect(() => {
    if (!booking || booking.status === 'cancelled') return;

    const isMaintenanceAction = checkIsMaintenanceAction(queryAction, rawId);

    if (isMaintenanceAction) {
      const roomNum = booking.room_name?.match(/\((\d+)\)/)?.[1] || booking.room_name?.replace(/\D/g, '') || '';
      setMaintenanceType(lang === 'en' ? `My Room (${roomNum})` : `Mi Habitación (${roomNum})`);
      setMaintenanceDesc('');
      setMaintenanceError('');
      setMaintenanceSuccess(false);
      setShowMaintenanceModal(true);
    }
  }, [queryAction, rawId, booking, lang]);


  const formatDateStr = (dateStr: string) => {
    if (!dateStr) return '—';
    try {
      return format(
        parseISO(dateStr),
        lang === 'en' ? "MMMM dd, yyyy" : "dd 'de' MMMM, yyyy",
        lang === 'en' ? undefined : { locale: es }
      );
    } catch (e) {
      return dateStr;
    }
  };

  const handleOpenLightbox = (index: number) => {
    setActivePhotoIndex(index);
    setLightboxOpen(true);
  };

  const handleNextPhoto = (photos: string[], e: React.MouseEvent) => {
    e.stopPropagation();
    setActivePhotoIndex((prev) => (prev + 1) % photos.length);
  };

  const handlePrevPhoto = (photos: string[], e: React.MouseEvent) => {
    e.stopPropagation();
    setActivePhotoIndex((prev) => (prev - 1 + photos.length) % photos.length);
  };


  if (isLoading) {
    return (
      <div className="min-h-screen bg-app flex flex-col items-center justify-center p-6 text-center">
        <div className="w-12 h-12 border-4 border-indigo-600/30 border-t-indigo-600 rounded-full animate-spin mb-4" />
        <p className="text-zinc-600 font-medium text-sm">
          {lang === 'en' ? 'Loading your reservation details...' : 'Cargando los detalles de tu reservación...'}
        </p>
      </div>
    );
  }

  if (error || !booking) {
    return (
      <MessageScreen
        title={lang === 'en' ? 'We could not open your reservation' : 'No pudimos abrir tu reservación'}
        action={<a href="https://wa.me/529581168698" target="_blank" rel="noopener noreferrer" className={messageActionClass}>{lang === 'en' ? 'Contact us on WhatsApp' : 'Escríbenos por WhatsApp'}</a>}
      >
        {error || (lang === 'en' ? 'The requested reservation does not exist or has been cancelled.' : 'La reservación solicitada no existe o ha sido cancelada.')}
      </MessageScreen>
    );
  }

  // Portal bloqueado: la reserva tiene un teléfono y este dispositivo aún no lo ha verificado.
  // El servidor no envía nada de la reserva (solo el nombre de pila); aquí solo se pide verificar.
  if ((booking as any).locked) {
    const firstName = (booking as any).guest_first_name as string | undefined;
    return (
      <div className="min-h-screen bg-app flex flex-col items-center justify-center p-6 max-w-md mx-auto">
        <div className="w-full bg-white border border-zinc-100 rounded-3xl shadow-sm p-6 space-y-4 text-center">
          <h1 className="font-display text-[28px] leading-tight text-zinc-900">
            {lang === 'en' ? `Hello${firstName ? `, ${firstName}` : ''}!` : `¡Hola${firstName ? `, ${firstName}` : ''}!`}
          </h1>
          <p className="text-zinc-600 text-sm">
            {lang === 'en'
              ? 'To see your reservation, first confirm that it is you.'
              : 'Para ver tu reservación, primero confirma que eres tú.'}
          </p>
          <div className="text-left">{renderVerifyBox()}</div>
        </div>
      </div>
    );
  }

  // --- MÁQUINA DE ESTADOS DINÁMICA ---
  let currentState: 'solicitud' | 'pago_pendiente' | 'confirmada' | 'checkin_pendiente' | 'hospedado' | 'finalizada' | 'liberada' = 'solicitud';
  let statusMessage = '';

  const isCancelled = booking.status === 'cancelled';
  const isCheckedIn = booking.is_checked_in;
  const isCheckedOut = booking.is_checked_out;
  const hasPaid = Number(booking.deposit || 0) > 0;
  const rawStatus = String(booking.status || '').toLowerCase().trim();
  const isRequestStatus = rawStatus === 'request';
  const isBedsConfirmed = rawStatus === 'confirmed' || rawStatus === '1';


  const rawChannel = (booking.channel || '').toLowerCase();
  const rawName = (booking.guest_name || '').toLowerCase();
  const rawSource = ((booking as any).source || (booking as any).apiSource || (booking as any).referer || '').toLowerCase();

  // Es OTA únicamente si el canal oficial o la fuente es una agencia de viajes externa (Airbnb, Booking.com, VRBO, Expedia, etc.)
  // IMPORTANTE: NO buscar la subcadena genérica 'booking' dentro del nombre del huésped ni en notas genéricas,
  // porque palabras como 'overbooking', 'booking engine' o 'direct booking' no son de la plataforma Booking.com.
  const isOta = (
    rawChannel.includes('airbnb') ||
    rawChannel.includes('vrbo') ||
    rawChannel.includes('expedia') ||
    rawChannel.includes('homeaway') ||
    rawChannel.includes('agoda') ||
    (rawChannel.includes('booking') && !rawChannel.includes('overbooking') && !rawChannel.includes('direct')) ||
    rawSource.includes('airbnb') ||
    rawSource.includes('vrbo') ||
    rawSource.includes('expedia') ||
    rawSource.includes('booking.com') ||
    rawName.includes('pagado a') ||
    rawName.includes('pagado b') ||
    rawName.includes('booking.com')
  ) && !rawName.includes('overbooking') && !rawChannel.includes('google');

  // Expedia cobra en el hotel: el huésped puede reservar sin pagar y liquida después (portal o check-in). Por eso, a diferencia de
  // Airbnb/Booking (que llegan pagadas), en el portal debe poder ver su saldo y pagarlo por tarjeta o transferencia como en una reserva directa.
  const isExpedia = isOta && (rawChannel.includes('expedia') || rawSource.includes('expedia'));
  const isPrepaidOta = isOta && !isExpedia;

  // Solo se considera confirmada si:
  // 1. Es OTA (prepagada / garantizada por canal), O
  // 2. NO está en estado 'request', está confirmada en Beds24 y tiene algún anticipo aprobado (en venta directa cualquier comprobante aprobado la confirma)
  const isConfirmed = isOta || (!isRequestStatus && hasPaid && isBedsConfirmed);

  // Fechas clave
  const checkInDate = booking.check_in ? new Date(booking.check_in) : null;
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  let checkInLimit = null;
  if (checkInDate) {
    checkInLimit = new Date(checkInDate.getTime());
    checkInLimit.setDate(checkInLimit.getDate() - 1); // 1 día antes
  }

  // Horas desde la creación
  let hoursSinceCreation = 0;
  if (booking.booking_time) {
    const createdDate = new Date(booking.booking_time);
    hoursSinceCreation = (new Date().getTime() - createdDate.getTime()) / (1000 * 60 * 60);
  }

  if (isCancelled) {
    currentState = 'liberada';
    statusMessage = lang === 'en'
      ? 'This reservation has been cancelled and the room availability has been released.'
      : 'Esta reservación ha sido cancelada y la disponibilidad de la habitación ha sido liberada.';
  } else if (isCheckedOut || (isCheckedIn && checkInDate && today > new Date(booking.check_out))) {
    currentState = 'finalizada';
    statusMessage = lang === 'en'
      ? 'Thank you for staying with us! We hope to see you again soon in Huatulco. Have a safe trip back!'
      : '¡Gracias por hospedarte con nosotros! Esperamos verte de nuevo muy pronto en Huatulco. ¡Buen viaje de regreso!';
  } else if (isCheckedIn) {
    currentState = 'hospedado';
    statusMessage = lang === 'en'
      ? 'Welcome to Condominios Jaroje! We hope you are enjoying your stay. If you need anything, our team is at your service.'
      : '¡Bienvenido a Condominios Jaroje! Esperamos que estés disfrutando de tu estancia. Si necesitas algo, nuestro equipo está a tu disposición.';
  } else if (isConfirmed) {
    currentState = 'checkin_pendiente';
    if (checkInLimit && today >= checkInLimit) {
      statusMessage = lang === 'en'
        ? 'Your room is almost ready. Upon arrival, the front desk staff will help you complete your digital registration and contract signing.'
        : 'Tu habitación está casi lista. A tu llegada, el personal de recepción te ayudará a completar tu registro y firma digital de contrato.';
    } else {
      statusMessage = lang === 'en'
        ? 'Your stay is confirmed! Everything is ready for your arrival. We will send you check-in instructions one day before your entry.'
        : '¡Tu estancia está confirmada! Todo está listo para tu llegada. Te enviaremos las instrucciones de check-in un día antes de tu entrada.';
    }
  } else {
    currentState = 'pago_pendiente';
    if (hoursSinceCreation > 2) {
      statusMessage = lang === 'en'
        ? 'Your reservation is awaiting payment. Please upload your deposit receipt to avoid automatic cancellation of your reservation.'
        : 'Tu reservación está pendiente de pago. Por favor, sube tu comprobante de anticipo para evitar la cancelación automática de tu estancia.';
    } else {
      statusMessage = lang === 'en'
        ? 'We have received your reservation request. To secure your stay, please make your deposit payment in the next few hours.'
        : 'Hemos recibido tu solicitud de reservación. Para asegurar tu estancia, realiza el depósito de anticipo en las próximas horas.';
    }
  }

  // Pasos de la barra de progreso
  const steps = [
    { label: lang === 'en' ? 'Request received' : 'Solicitud recibida', state: 'solicitud' },
    { label: lang === 'en' ? 'Awaiting Deposit' : 'Pago pendiente', state: 'pago_pendiente' },
    { label: lang === 'en' ? 'Booking confirmed' : 'Reservación confirmada', state: 'confirmada' },
    { label: lang === 'en' ? 'Check-in pending' : 'Check-in pendiente', state: 'checkin_pendiente' },
    { label: lang === 'en' ? 'In-house' : 'Hospedado', state: 'hospedado' },
    { label: lang === 'en' ? 'Completed' : 'Finalizada', state: 'finalizada' }
  ];

  const activeIndex = steps.findIndex(s => s.state === currentState);

  // Características del tipo de habitación según el idioma seleccionado
  const roomTypeKey = getRoomTypeKey(booking.room_name);
  const featuresData = lang === 'en'
    ? (ROOM_FEATURES_EN[roomTypeKey] || ROOM_FEATURES_EN['doble'])
    : (ROOM_FEATURES[roomTypeKey] || ROOM_FEATURES['doble']);

  // Fotos y descripciones del Carrusel: Fotos individuales de la propiedad seguidas de las fotos de áreas comunes
  const roomSpecificPhotos = ROOM_PHOTOS[roomTypeKey] || ROOM_PHOTOS['doble'];
  const photos = [...roomSpecificPhotos, ...COMMON_PHOTOS];
  const captions = Array(photos.length).fill('');

  const anticipoRequerido = Math.ceil(booking.price * 0.5 * 100) / 100;

  // Cargo extra por huéspedes adicionales ($500 MXN por persona × noche sobre la capacidad base)
  // - OTAs (Airbnb, Booking, Expedia): precio fijo, sin cargo extra adicional
  // - Directo (local 500-507 o Beds24 Directo): booking.price = tarifa base × noches
  //   El sistema tiene las reglas de capacidad por habitación y calcula el extra automáticamente
  const EXTRA_GUEST_CHARGE = isUSD ? 25 : 500;
  const extraChargesTotal = (() => {
    if (isOta) return 0; // OTAs: tarifa fija negociada con la plataforma

    // Para reservas directas (Beds24 o locales): usar rooms_detail si existe (grupos),
    // si no, usar num_adult/num_child del booking completo
    if (booking.rooms_detail && booking.rooms_detail.length > 0) {
      // Grupo: sumar huéspedes y capacidad base de todas las habitaciones
      const totalGroupGuests = booking.rooms_detail.reduce((sum: number, r: any) => sum + (r.num_adult || 0) + (r.num_child || 0), 0);
      const totalGroupBaseCapacity = booking.rooms_detail.reduce((sum: number, r: any) => sum + getCapacityRulesForSingle(r.room_name || '').base, 0);
      const groupExtraGuests = Math.max(0, totalGroupGuests - totalGroupBaseCapacity);
      // $500 por persona extra × número de noches
      return groupExtraGuests * EXTRA_GUEST_CHARGE * (booking.nights || 1);
    } else {
      // Reserva individual (local o Beds24 sin rooms_detail)
      const totalGuests = (booking.num_adult || 0) + (booking.num_child || 0);
      const baseCapacity = getCapacityRulesForSingle(booking.room_name || '').base;
      const extraGuests = Math.max(0, totalGuests - baseCapacity);
      // $500 por persona extra × número de noches
      return extraGuests * EXTRA_GUEST_CHARGE * (booking.nights || 1);
    }
  })();
  const totalConExtras = booking.price;
  const basePriceWithoutExtras = Math.max(0, booking.price - extraChargesTotal);
  const anticipoConExtras = Math.ceil(totalConExtras * 0.5 * 100) / 100;



  return (
    <div className="min-h-screen bg-app text-zinc-900 pb-16 font-sans">
      <PortalHero title="Condominios Jaroje" subtitle={t.subtitle} right={
        <button type="button" onClick={() => changeLanguage(lang === 'es' ? 'en' : 'es')} className="cursor-pointer rounded-full border border-zinc-200 bg-white px-4 py-2.5 text-[13px] font-bold text-zinc-800">
          {lang === 'es' ? 'English' : 'Español'}
        </button>
      } />

      <main className="max-w-md mx-auto px-4 mt-6 space-y-5">

        {/* 1. BARRA DE PROGRESO */}
        {currentState === 'liberada' ? (
          <div className="bg-rose-50 border border-rose-200 rounded-2xl p-5 text-center shadow-sm space-y-4">
            <div className="w-12 h-12 bg-rose-100 text-rose-600 rounded-full flex items-center justify-center mx-auto mb-3 border border-rose-100">
              <AlertTriangle size={24} />
            </div>
            <h3 className="text-rose-900 font-extrabold text-base tracking-tight uppercase">
              {lang === 'en' ? 'Availability Released' : 'Disponibilidad Liberada'}
            </h3>
            <p className="text-rose-700 text-xs mt-1.5 leading-relaxed">{statusMessage}</p>

            {/* Botón Reservar Nuevamente */}
            <div className="pt-1 border-t border-rose-100">
              <p className="text-[11px] text-rose-600 font-semibold mb-2.5">
                {lang === 'en'
                  ? 'Would you like to book again with us?'
                  : '¿Te gustaría hospedarte nuevamente con nosotros?'}
              </p>
              <a
                href={booking.phone ? `https://jaroje-app.vercel.app/public/reservar?phone=${encodeURIComponent(booking.phone)}` : "https://jaroje-app.vercel.app/public/reservar"}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center gap-2 w-full py-3.5 bg-indigo-600 hover:bg-indigo-700 text-white font-extrabold text-[13px] rounded-xl shadow-md transition-all active:scale-[0.98] cursor-pointer"
              >
                🏨 {lang === 'en' ? 'Book Again' : 'Reservar Nuevamente'}
              </a>
              <p className="text-[11px] text-rose-500 mt-2 italic">
                {lang === 'en'
                  ? 'Check availability and rates directly on our booking page.'
                  : 'Consulta disponibilidad y tarifas directamente en nuestra página de reservas.'}
              </p>
            </div>
          </div>
        ) : (
          <div className="bg-white rounded-2xl p-5 border border-zinc-200/60 shadow-sm">
            <p className="text-[12px] font-semibold text-zinc-500">{t.stateTitle} · {lang === 'en' ? 'step' : 'paso'} {activeIndex + 1} {lang === 'en' ? 'of' : 'de'} {steps.length}</p>
            <p className={`${TITLE} mt-1`}>{steps[activeIndex]?.label}</p>
            <ol className="mt-3 flex gap-1.5" aria-hidden="true">
              {steps.map((step, idx) => (
                <li key={step.state} className={`h-1.5 flex-1 rounded-full ${idx < activeIndex ? 'bg-brand' : idx === activeIndex ? 'bg-gold' : 'bg-zinc-200'}`} />
              ))}
            </ol>
            {steps[activeIndex + 1] && (
              <p className="mt-2.5 text-[12px] font-medium text-zinc-500">{lang === 'en' ? 'Next' : 'Después'}: {steps[activeIndex + 1].label}</p>
            )}
          </div>
        )}

        {/* 2. MENSAJE SEGÚN EL ESTADO */}
        {currentState !== 'liberada' && (
          <div className="bg-indigo-50 border border-indigo-100 rounded-2xl p-4">
            <p className="text-zinc-800 text-[13px] leading-relaxed font-semibold">
              {statusMessage}
            </p>
          </div>
        )}

        {/* Reserva de OTA sin teléfono: se le ofrece dejar su WhatsApp (opcional) */}
        {booking.needs_phone && currentState !== 'liberada' && !booking.is_checked_out && (
          <PhoneRequestCard
            bookingId={String(booking.id)}
            lang={lang}
            onSaved={codes => setBooking((prev: object) => ({ ...prev, access_codes: codes }))}
          />
        )}

        {/* ALERTA DE PAGO PARCIAL / SALDO PENDIENTE (Solo para reservas directas) */}
        {currentState !== 'liberada' && !isPrepaidOta && booking.deposit > 0 && booking.balance > 0 && (
          <div className="bg-amber-50 border border-amber-200/30 rounded-2xl p-4 flex gap-3 text-amber-900 text-xs shadow-sm">
            <AlertTriangle size={18} className="text-amber-600 shrink-0 mt-0.5 animate-pulse" />
            <div className="space-y-1">
              <span className="font-extrabold block text-amber-950 uppercase tracking-wide">{t.partialPaymentTitle}</span>
              <p className="leading-relaxed opacity-95">
                {t.partialPaymentDesc(booking.deposit.toLocaleString('es-MX'), booking.balance.toLocaleString('es-MX'))}
              </p>
            </div>
          </div>
        )}

        {/* 3. RESUMEN DE LA ESTANCIA */}
        <div className="bg-white rounded-2xl p-5 border border-zinc-200/60 shadow-sm space-y-4">
          <SectionTitle icon={FileText}>{t.summaryTitle}</SectionTitle>

          <div className="grid grid-cols-2 gap-3 text-xs">
            <div className="bg-zinc-50 p-2.5 rounded-xl border border-zinc-100">
              <span className="text-zinc-500 font-semibold block">{t.guest}</span>
              <strong className="text-zinc-900 font-bold text-[13px] block mt-0.5">{booking.guest_name}</strong>
            </div>
            <div className="bg-zinc-50 p-2.5 rounded-xl border border-zinc-100">
              <span className="text-zinc-500 font-semibold block">{t.bookingId}</span>
              <strong className="text-zinc-900 font-bold text-[13px] block mt-0.5 flex items-center gap-1.5 flex-wrap">
                <span>{booking.id}</span>
                {booking.channel && (
                  <span className="text-[11px] bg-zinc-200/80 text-zinc-600 font-extrabold px-1.5 py-0.5 rounded-md border border-zinc-300/35 uppercase tracking-wide">
                    {booking.channel}
                  </span>
                )}
              </strong>
            </div>
            <div className="bg-zinc-50 p-2.5 rounded-xl border border-zinc-100 col-span-2">
              <span className="text-zinc-500 font-semibold block">{t.accommodation}</span>
              {/* Desglose por habitación */}
              {booking.rooms_detail && booking.rooms_detail.length > 1 ? (
                <div className="mt-1.5 space-y-2">
                  {(() => {
                    const totalGroupGuests = booking.rooms_detail.reduce((sum: number, r: any) => sum + (r.num_adult || 0) + (r.num_child || 0), 0);
                    const totalGroupBaseCapacity = booking.rooms_detail.reduce((sum: number, r: any) => sum + getCapacityRulesForSingle(r.room_name || '').base, 0);
                    const groupExtraGuests = Math.max(0, totalGroupGuests - totalGroupBaseCapacity);

                    let extraGuestsToDistribute = groupExtraGuests;

                    return booking.rooms_detail.map((room: any, idx: number) => {
                      const totalGuests = (room.num_adult || 0) + (room.num_child || 0);
                      const baseCapacity = getCapacityRulesForSingle(room.room_name || '').base;
                      const EXTRA_CHARGE = EXTRA_GUEST_CHARGE;

                      let roomExtraGuests = 0;
                      if (groupExtraGuests > 0 && totalGuests > baseCapacity) {
                        roomExtraGuests = Math.min(extraGuestsToDistribute, totalGuests - baseCapacity);
                        extraGuestsToDistribute -= roomExtraGuests;
                      }
                      const extraCharge = roomExtraGuests * EXTRA_CHARGE;

                      return (
                        <div key={idx} className="bg-white rounded-lg border border-zinc-200 px-3 py-2">
                          <div className="flex items-start gap-2">
                            <span className="text-[15px] mt-0.5 shrink-0">🛏️</span>
                            <div className="flex-1">
                              <strong style={{ wordBreak: 'break-word', overflowWrap: 'anywhere' }} className="text-zinc-900 font-bold text-[12px] leading-tight block">
                                {room.room_name}
                              </strong>
                              <div className="flex items-center gap-1 mt-0.5">
                                <Users size={10} className="text-zinc-400 shrink-0" />
                                <span className="text-zinc-600 font-semibold text-[11px]">
                                  {totalGuests} {lang === 'en' ? 'guest(s)' : 'huésped(es)'}
                                </span>
                              </div>
                            </div>
                          </div>
                          {/* Mostrar badge de cargo extra para todas las reservas directas (no OTA) */}
                          {!isOta && extraCharge > 0 && (
                            <div className="mt-1.5 flex items-center gap-1.5 bg-amber-50 border border-amber-200 rounded-md px-2 py-1">
                              <AlertTriangle size={10} className="text-amber-500 shrink-0" />
                              <span className="text-amber-700 text-[11px] font-semibold">
                                {lang === 'en'
                                  ? `${roomExtraGuests} extra guest(s) · +$${extraCharge.toLocaleString('es-MX')} ${curr}`
                                  : `${roomExtraGuests} huésped(es) extra · +$${extraCharge.toLocaleString('es-MX')} ${curr}`}
                              </span>
                            </div>
                          )}
                        </div>
                      );
                    });
                  })()}
                </div>
              ) : (
                <strong className="text-zinc-900 font-bold text-[13px] block mt-0.5">
                  {booking.room_name.replace(/\s*\(\d+\)\s*$/, '').trim()}
                </strong>
              )}
            </div>
            <div className="bg-zinc-50 p-2.5 rounded-xl border border-zinc-100">
              <span className="text-zinc-500 font-semibold block">{t.checkin}</span>
              <span className="text-zinc-900 font-bold text-[11.5px] block mt-0.5">{formatDateStr(booking.check_in)}</span>
              <span className="text-zinc-500 text-[11px] mt-0.5 block">{t.checkinTime}</span>
            </div>
            <div className="bg-zinc-50 p-2.5 rounded-xl border border-zinc-100">
              <span className="text-zinc-500 font-semibold block">{t.checkout}</span>
              <span className="text-zinc-900 font-bold text-[11.5px] block mt-0.5">{formatDateStr(booking.check_out)}</span>
              <span className="text-zinc-500 text-[11px] mt-0.5 block">{t.checkoutTime}</span>
            </div>
            <div className="bg-zinc-50 p-2.5 rounded-xl border border-zinc-100">
              <span className="text-zinc-500 font-semibold block">{lang === 'en' ? 'Nights' : 'Estancia'}</span>
              <strong className="text-zinc-900 font-bold text-[13px] block mt-0.5">{t.nights(booking.nights)}</strong>
            </div>
            <div className="bg-zinc-50 p-3 rounded-xl border border-zinc-100 flex flex-col justify-between min-h-[110px]">
              <div>
                <span className="text-zinc-500 font-semibold block mb-1">
                  {lang === 'en' ? 'Registered Guests' : 'Huéspedes registrados'}
                </span>
                <span className="text-zinc-900 font-bold text-[13px] block">
                  {t.guests(booking.num_adult + booking.num_child)}
                </span>
                {/* Nota de cargo extra: visible para todas las reservas directas (no OTA) */}
                {!isOta && (
                  <span className="text-zinc-700 text-[11px] font-normal mt-1 block leading-tight">
                    {t.unregisteredGuestNote}
                  </span>
                )}
              </div>
              {/* Sin botón de editar huéspedes: el huésped ya no puede cambiar el número de personas desde el portal
                  (cambiarlo bajaba la tarifa por error). Los cambios los hace recepción. */}
            </div>

            {booking.notes && booking.notes.trim() && (
              <div className="bg-amber-50/70 border border-amber-200/80 rounded-2xl p-3.5 text-left col-span-2 mt-1 space-y-1">
                <span className="text-[11px] font-extrabold text-amber-800 uppercase tracking-widest block">
                  {lang === 'en' ? '📝 Special Instructions / Observations' : '📝 Observaciones de tu Reservación'}
                </span>
                <p className="text-[11.5px] font-semibold text-amber-950 whitespace-pre-line leading-relaxed">
                  {booking.notes}
                </p>
              </div>
            )}
          </div>
        </div>

        {/* 4. ESTADO DE CUENTA (Expedia incluida: cobra en el hotel) */}
        {!isPrepaidOta && (
          <div className="bg-white rounded-2xl p-5 border border-zinc-200/60 shadow-sm space-y-3.5">
            <SectionTitle icon={Clock}>{t.accountTitle}</SectionTitle>

            {/* Desglose de Pagos Colapsable */}
            {booking && booking.rooms_detail && booking.rooms_detail.length > 0 && (
              <div className="border border-zinc-100 rounded-xl overflow-hidden bg-zinc-50/50">
                <button
                  type="button"
                  onClick={() => setShowPaymentBreakdown(!showPaymentBreakdown)}
                  className="w-full flex justify-between items-center px-4 py-2.5 text-left text-xs font-black text-zinc-700 hover:bg-zinc-100/60 transition-colors select-none"
                >
                  <span className="flex items-center gap-1.5">
                    💵 {lang === 'en' ? 'Payment Breakdown' : 'Desglose de pagos'}
                  </span>
                  <span className="text-[11px] text-zinc-400">
                    {showPaymentBreakdown ? '▲ ' + (lang === 'en' ? 'Hide' : 'Ocultar') : '▼ ' + (lang === 'en' ? 'Show' : 'Mostrar')}
                  </span>
                </button>

                {showPaymentBreakdown && (
                  <div className="p-3.5 pt-0 border-t border-zinc-100 bg-white divide-y divide-zinc-100 text-[11px] md:text-xs">
                    {booking.rooms_detail.map((room: any, idx: number) => {
                      const roomNights = booking.nights || 1;
                      const roomPrice = room.price || 0;

                      // Calcular cargo por persona extra si aplica
                      const totalGuests = (room.num_adult || 0) + (room.num_child || 0);
                      const baseCapacity = getCapacityRulesForSingle(room.room_name || '').base;
                      const EXTRA_CHARGE = 500;
                      const extraGuests = Math.max(0, totalGuests - baseCapacity);
                      const roomExtraCharge = extraGuests * EXTRA_CHARGE * roomNights;

                      // Si el precio en Beds24 ya incluye el cargo extra, la tarifa base es (roomPrice - roomExtraCharge)
                      const roomBasePrice = (roomExtraCharge > 0 && roomPrice > roomExtraCharge)
                        ? (roomPrice - roomExtraCharge)
                        : roomPrice;
                      const dailyRate = Math.round(roomBasePrice / roomNights);
                      const totalRoomWithExtras = roomBasePrice + roomExtraCharge;

                      const detailText = lang === 'en'
                        ? `${roomNights} ${roomNights === 1 ? 'night' : 'nights'} x $${dailyRate.toLocaleString('es-MX')}${roomExtraCharge > 0 ? ` + extra pax (${extraGuests} x $${EXTRA_GUEST_CHARGE} x ${roomNights} n.)` : ''}`
                        : `${roomNights} ${roomNights === 1 ? 'noche' : 'noches'} x $${dailyRate.toLocaleString('es-MX')}${roomExtraCharge > 0 ? ` + pax extra (${extraGuests} x $${EXTRA_GUEST_CHARGE} x ${roomNights} n.)` : ''}`;

                      const basePrice = Number((totalRoomWithExtras / 1.19).toFixed(2));
                      const vatAmount = Number((basePrice * 0.16).toFixed(2));
                      const lodgingTaxAmount = Number((totalRoomWithExtras - basePrice - vatAmount).toFixed(2));

                      return (
                        <div key={idx} className="py-2.5 first:pt-1 last:pb-1 flex flex-col gap-1 border-b border-zinc-100/60 last:border-b-0">
                          <div className="flex justify-between items-start gap-4">
                            <div className="flex flex-col min-w-0">
                              <span className="font-semibold text-zinc-900 leading-snug truncate">
                                🏨 {room.room_name}
                              </span>
                              <span className="text-[11px] text-zinc-500 leading-normal">
                                {detailText}
                              </span>
                            </div>
                            <span className="font-extrabold text-zinc-900 text-right shrink-0 mt-0.5">
                              ${totalRoomWithExtras.toLocaleString('es-MX')} {curr}
                            </span>
                          </div>

                          {/* Desglose de Impuestos Incluidos */}
                          <div className="mt-1 pl-4 border-l border-zinc-200 space-y-0.5 text-[11px] text-zinc-400 w-full max-w-[280px]">
                            <div className="flex justify-between w-full">
                              <span>{lang === 'en' ? 'Base Rate (excl. tax)' : 'Tarifa base (sin imp.)'}</span>
                              <span className="font-medium">${basePrice.toLocaleString('es-MX', { minimumFractionDigits: 2 })} {curr}</span>
                            </div>
                            <div className="flex justify-between w-full">
                              <span>{lang === 'en' ? 'VAT (16% included)' : 'IVA (16% incluido)'}</span>
                              <span className="font-medium">${vatAmount.toLocaleString('es-MX', { minimumFractionDigits: 2 })} {curr}</span>
                            </div>
                            <div className="flex justify-between w-full">
                              <span>{lang === 'en' ? 'Lodging Tax (3% included)' : 'Imp. Hospedaje (3% incluido)'}</span>
                              <span className="font-medium">${lodgingTaxAmount.toLocaleString('es-MX', { minimumFractionDigits: 2 })} {curr}</span>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            <div className="space-y-2 text-sm">
              <div className="flex justify-between items-center text-zinc-600">
                <span>{t.totalEstancia}</span>
                <strong className="text-zinc-900 font-extrabold">
                  ${(extraChargesTotal > 0 ? basePriceWithoutExtras : booking.price).toLocaleString('es-MX')} {curr}
                </strong>
              </div>
              {extraChargesTotal > 0 && (
                <div className="flex justify-between items-center text-amber-700 bg-amber-50 px-3 py-2 rounded-xl border border-amber-100 font-semibold">
                  <span className="flex items-center gap-1.5">
                    <AlertTriangle size={12} className="text-amber-500 shrink-0" />
                    {lang === 'en' ? 'Extra guests charge' : 'Cargo huéspedes extra'}
                  </span>
                  <strong className="font-black">+${extraChargesTotal.toLocaleString('es-MX')} {curr}</strong>
                </div>
              )}
              {extraChargesTotal > 0 && (
                <div className="flex justify-between items-center text-zinc-800 border-t border-dashed border-zinc-200 pt-2">
                  <span className="font-bold">{lang === 'en' ? 'Total (with extras):' : 'Total con cargos extra:'}</span>
                  <strong className="text-zinc-900 font-black text-base">${totalConExtras.toLocaleString('es-MX')} {curr}</strong>
                </div>
              )}
              {isPrepaidOta ? (
                <div className="flex justify-between items-center text-emerald-700 font-semibold bg-emerald-50 px-3 py-2.5 rounded-xl border border-emerald-100">
                  <span className="flex items-center gap-1.5">
                    <Check size={15} className="text-emerald-600" />
                    <span>{lang === 'en' ? `Payment managed by ${booking.channel || 'OTA'}` : `Pago gestionado vía ${booking.channel || 'OTA'}`}</span>
                  </span>
                  <strong className="font-extrabold text-emerald-800 text-xs uppercase tracking-wide">
                    {lang === 'en' ? 'Covered' : 'Cubierto ✓'}
                  </strong>
                </div>
              ) : hasPaid ? (
                <>
                  <div className="flex justify-between items-center text-emerald-600 font-semibold bg-emerald-50 px-3 py-2 rounded-xl border border-emerald-100">
                    <span className="flex items-center gap-1">{t.anticipoRecibido}</span>
                    <strong className="font-black">${booking.deposit.toLocaleString('es-MX')} {curr}</strong>
                  </div>
                  <div className="flex justify-between items-center text-zinc-800 pt-2 border-t border-dashed border-zinc-200">
                    <span className="font-bold">{t.saldoRestante}</span>
                    <strong className={`font-black text-lg ${totalConExtras - booking.deposit > 0 ? 'text-rose-600' : 'text-emerald-600'}`}>
                      ${(Math.max(0, totalConExtras - booking.deposit)).toLocaleString('es-MX')} {curr}
                    </strong>
                  </div>
                </>
              ) : (
                <>
                  <div className="flex justify-between items-center text-indigo-600 font-semibold bg-indigo-50/50 px-3 py-2 rounded-xl border border-indigo-100/80">
                    <span>{t.anticipoRequerido}</span>
                    <strong className="font-black">${(extraChargesTotal > 0 ? anticipoConExtras : anticipoRequerido).toLocaleString('es-MX')} {curr}</strong>
                  </div>
                  <div className="flex justify-between items-center text-zinc-500">
                    <span>{t.anticipoDepositado}</span>
                    <strong className="font-bold">$0 {curr}</strong>
                  </div>
                  <div className="flex justify-between items-center text-zinc-800 pt-2 border-t border-dashed border-zinc-200">
                    <span className="font-bold">{t.saldoRestante}</span>
                    <strong className="text-rose-600 font-black text-lg">${totalConExtras.toLocaleString('es-MX')} {curr}</strong>
                  </div>
                </>
              )}
            </div>
          </div>
        )}

        {/* 5. PAGO / CARGA DE COMPROBANTE (Solo cuando aplica saldo pendiente) */}
        {!isPrepaidOta && booking.balance > 0 && currentState !== 'liberada' && !isCheckedOut && (() => {
          const targetAmount = booking.deposit === 0
            ? (paymentSplit === '50' ? Math.ceil(booking.price * 0.5 * 100) / 100 : Number(booking.price.toFixed(2)))
            : Number(booking.balance.toFixed(2));
          const paymentType = booking.deposit === 0
            ? (paymentSplit === '50' ? 'anticipo' : 'total')
            : 'saldo';
          const totalBookingPrice = Number(booking.price || 0);

          return (
            <div className="bg-white rounded-2xl p-5 border border-zinc-200/60 shadow-sm space-y-4">
              <SectionTitle icon={CreditCard}>{hasPaid ? t.paymentTitlePending : t.paymentTitle}</SectionTitle>

              {/* Selector de Anticipo o Total (solo si no ha abonado nada) */}
              {booking.deposit === 0 && (
                <div className="space-y-2">
                  <span className="text-[11px] font-extrabold uppercase text-zinc-400 tracking-wider block">{t.selectAmount}</span>
                  <div className="grid grid-cols-2 gap-2 bg-zinc-50 p-1 rounded-xl border border-zinc-200/40 shadow-inner">
                    <button
                      onClick={() => setPaymentSplit('50')}
                      className={`py-2 px-3 rounded-lg text-xs font-black transition-all flex flex-col items-center justify-center ${paymentSplit === '50'
                          ? 'bg-indigo-600 text-white shadow-md'
                          : 'text-zinc-600 hover:text-zinc-950 bg-transparent'
                        }`}
                    >
                      <span>{t.anticipoSelector}</span>
                      <span className={`text-[11px] opacity-90 mt-0.5 ${paymentSplit === '50' ? 'text-indigo-200' : 'text-zinc-500'}`}>
                        ${(Math.ceil(booking.price * 0.5 * 100) / 100).toLocaleString('es-MX', { minimumFractionDigits: 2 })} {curr}
                      </span>
                    </button>
                    <button
                      onClick={() => setPaymentSplit('100')}
                      className={`py-2 px-3 rounded-lg text-xs font-black transition-all flex flex-col items-center justify-center ${paymentSplit === '100'
                          ? 'bg-indigo-600 text-white shadow-md'
                          : 'text-zinc-600 hover:text-zinc-950 bg-transparent'
                        }`}
                    >
                      <span>{t.totalSelector}</span>
                      <span className={`text-[11px] opacity-90 mt-0.5 ${paymentSplit === '100' ? 'text-indigo-200' : 'text-zinc-500'}`}>
                        ${Number(booking.price.toFixed(2)).toLocaleString('es-MX', { minimumFractionDigits: 2 })} {curr}
                      </span>
                    </button>
                  </div>
                </div>
              )}



              {/* Monto seleccionado explicito */}
              <div className="bg-indigo-50/40 border border-indigo-100/50 rounded-xl p-3.5 text-center">
                <span className="text-[11px] font-extrabold text-indigo-600 uppercase tracking-wider block">{t.amountSelected}</span>
                <span className="text-xl font-black text-indigo-950">
                  ${targetAmount.toLocaleString('es-MX', { minimumFractionDigits: 2 })} {curr}
                </span>
              </div>

              {/* Métodos de Pago */}
              {isUSD ? (
                (() => {
                  const paypalFee = Math.round(targetAmount * 0.05 * 100) / 100;
                  const paypalTotal = Math.round((targetAmount + paypalFee) * 100) / 100;

                  return (
                    <div className="space-y-3.5">
                      {/* Selector de Método USD (Wise vs PayPal) */}
                      <div className="space-y-1.5">
                        <span className="text-[11px] font-extrabold uppercase text-indigo-600 tracking-wider block">
                          {lang === 'en' ? 'Select Payment Method (USD)' : 'Selecciona Método de Pago (USD)'}
                        </span>
                        <div className="grid grid-cols-2 gap-2 bg-zinc-100/80 p-1 rounded-xl border border-zinc-200/60 shadow-inner">
                          <button
                            type="button"
                            onClick={() => setUsdPaymentMethod('wise')}
                            className={`py-2 px-3 rounded-lg text-xs font-black transition-all flex flex-col items-center justify-center cursor-pointer ${
                              usdPaymentMethod === 'wise'
                                ? 'bg-[#00A650] text-white shadow-md'
                                : 'text-zinc-600 hover:text-zinc-950 bg-transparent'
                            }`}
                          >
                            <span className="flex items-center gap-1">
                              <span>WISE</span>
                              <span className={`text-[11px] font-extrabold px-1.5 rounded-full ${
                                usdPaymentMethod === 'wise' ? 'bg-white/20 text-white' : 'bg-emerald-100 text-emerald-800'
                              }`}>
                                0% FEE
                              </span>
                            </span>
                            <span className={`text-[11px] opacity-90 mt-0.5 ${usdPaymentMethod === 'wise' ? 'text-emerald-100' : 'text-zinc-500'}`}>
                              ${targetAmount.toLocaleString('es-MX', { minimumFractionDigits: 2 })} USD
                            </span>
                          </button>

                          <button
                            type="button"
                            onClick={() => setUsdPaymentMethod('paypal')}
                            className={`py-2 px-3 rounded-lg text-xs font-black transition-all flex flex-col items-center justify-center cursor-pointer ${
                              usdPaymentMethod === 'paypal'
                                ? 'bg-[#0070BA] text-white shadow-md'
                                : 'text-zinc-600 hover:text-zinc-950 bg-transparent'
                            }`}
                          >
                            <span className="flex items-center gap-1">
                              <span>PAYPAL</span>
                              <span className={`text-[11px] font-extrabold px-1.5 rounded-full ${
                                usdPaymentMethod === 'paypal' ? 'bg-white/20 text-white' : 'bg-amber-100 text-amber-900'
                              }`}>
                                +5% FEE
                              </span>
                            </span>
                            <span className={`text-[11px] opacity-90 mt-0.5 ${usdPaymentMethod === 'paypal' ? 'text-blue-100' : 'text-zinc-500'}`}>
                              ${paypalTotal.toLocaleString('es-MX', { minimumFractionDigits: 2 })} USD
                            </span>
                          </button>
                        </div>
                      </div>

                      {usdPaymentMethod === 'wise' ? (
                        <div className="space-y-2">
                          <span className="text-[11px] font-extrabold uppercase text-[#00A650] tracking-wider block">
                            {lang === 'en' ? 'Option 1: Wise Payment (No Extra Fee)' : 'Opción 1: Pago vía Wise (Sin Comisión Extra)'}
                          </span>
                          <a
                            href="https://wise.com/pay/me/rolandod148"
                            target="_blank"
                            rel="noopener noreferrer"
                            className="w-full bg-[#00A650] hover:bg-[#008f43] text-white font-bold text-sm py-3.5 rounded-xl shadow-md transition-all flex items-center justify-center gap-2 cursor-pointer"
                          >
                            <Check size={18} />
                            {lang === 'en' ? 'Pay via Wise (USD) ↗' : 'Pagar vía Wise (USD) ↗'}
                          </a>
                          <a
                            href={`/public/pago-transferencia?id=${booking.id}&amount=${targetAmount}&total=${totalBookingPrice}&paymentType=${paymentType}&name=${encodeURIComponent(booking.guest_name || '')}&phone=${encodeURIComponent(booking.phone || booking.guest_phone || booking.mobile || '')}&lang=${lang}&method=wise`}
                            className="w-full mt-2 bg-[#18181b] hover:bg-[#27272a] text-white font-bold text-xs py-2.5 rounded-xl transition-all flex items-center justify-center gap-1.5 cursor-pointer shadow-sm"
                          >
                            <Upload size={14} className="text-zinc-200" />
                            {lang === 'en' ? 'Upload Wise Receipt' : 'Subir Comprobante de Wise'}
                          </a>
                          <p className="text-[11px] text-zinc-500 italic text-center mt-1">
                            {lang === 'en'
                              ? 'Please complete your payment on Wise using the green button above, then upload your transaction screenshot or receipt.'
                              : 'Por favor realiza tu pago en Wise usando el botón verde de arriba, y luego sube tu comprobante o captura de pantalla.'}
                          </p>

                          {/* Wise Step-by-Step Guide Accordion */}
                          <div className="mt-4 border border-emerald-200 bg-emerald-50/20 rounded-xl overflow-hidden transition-all shadow-sm">
                            <button
                              onClick={() => setShowWiseGuide(!showWiseGuide)}
                              type="button"
                              className="w-full px-4 py-3 flex items-center justify-between text-left hover:bg-emerald-50/40 transition-colors cursor-pointer"
                            >
                              <div className="flex items-center gap-2">
                                <Info size={15} className="text-emerald-600" />
                                <span className="text-[11px] font-black text-emerald-950 uppercase tracking-wider">
                                  {lang === 'en' ? 'Wise Payment Guide' : 'Guía de Pago por Wise'}
                                </span>
                              </div>
                              <span className="text-emerald-700 text-xs font-bold">
                                {showWiseGuide ? '▲' : '▼'}
                              </span>
                            </button>

                            {showWiseGuide && (
                              <div className="px-4 pb-4 pt-1 text-xs text-zinc-700 space-y-3.5 border-t border-emerald-100 bg-white">
                                <div className="space-y-2">
                                  <p className="font-extrabold text-zinc-900 mt-1">
                                    {lang === 'en' ? 'How to open a Wise account and make the transfer:' : 'Cómo abrir una cuenta de Wise y hacer la transferencia:'}
                                  </p>
                                  <ol className="list-decimal pl-4 space-y-2 text-[11px] text-zinc-600">
                                    <li>
                                      {lang === 'en' ? (
                                        <>Go to <a href="https://wise.com/pay/me/rolandod148" target="_blank" rel="noopener noreferrer" className="text-emerald-600 hover:text-emerald-700 underline font-black">wise.com/pay/me/rolandod148</a> or download the Wise app.</>
                                      ) : (
                                        <>Ve a <a href="https://wise.com/pay/me/rolandod148" target="_blank" rel="noopener noreferrer" className="text-emerald-600 hover:text-emerald-700 underline font-black">wise.com/pay/me/rolandod148</a> o descarga la app de Wise.</>
                                      )}
                                    </li>
                                    <li>
                                      {lang === 'en' 
                                        ? 'Create a free account and complete the identity verification.' 
                                        : 'Crea una cuenta gratuita y completa la verificación de identidad.'}
                                    </li>
                                    <li>
                                      {lang === 'en' 
                                        ? 'Add funds to Wise using either a credit/debit card, or a bank account (lower fees).' 
                                        : 'Agrega fondos a Wise usando una tarjeta de crédito/débito o cuenta bancaria (menor comisión).'}
                                    </li>
                                    <li>
                                      {lang === 'en' 
                                        ? 'Once your account is ready, select Send money.' 
                                        : 'Cuando tu cuenta esté lista, selecciona Enviar dinero.'}
                                    </li>
                                    <li>
                                      {lang === 'en' 
                                        ? 'Choose to send the payment in USD (our prices are in USD).' 
                                        : 'Elige enviar el pago en USD (nuestras tarifas están en USD).'}
                                    </li>
                                    <li>
                                      {lang === 'en' ? (
                                        <>Enter my Wise bank details: <a href="https://wise.com/pay/me/rolandod148" target="_blank" rel="noopener noreferrer" className="text-emerald-600 hover:text-emerald-700 underline font-black">wise.com/pay/me/rolandod148</a></>
                                      ) : (
                                        <>Ingresa mis datos bancarios de Wise: <a href="https://wise.com/pay/me/rolandod148" target="_blank" rel="noopener noreferrer" className="text-emerald-600 hover:text-emerald-700 underline font-black">wise.com/pay/me/rolandod148</a></>
                                      )}
                                    </li>
                                    <li>
                                      {lang === 'en' 
                                        ? 'Confirm the transfer.' 
                                        : 'Confirma la transferencia.'}
                                    </li>
                                  </ol>
                                </div>

                                <div className="bg-emerald-50/30 rounded-lg p-3 border border-emerald-100/50 space-y-1.5">
                                  <p className="font-extrabold text-emerald-950 flex items-center gap-1">
                                    <span>✨</span>
                                    <span>{lang === 'en' ? 'Why Wise?' : '¿Por qué Wise?'}</span>
                                  </p>
                                  <ul className="list-disc pl-4 space-y-1 text-[11px] text-emerald-900/90">
                                    <li>
                                      <strong>{lang === 'en' ? 'Very low and transparent fees:' : 'Comisiones muy bajas y transparentes:'}</strong> {lang === 'en' ? 'No hidden markups.' : 'Sin comisiones ocultas.'}
                                    </li>
                                    <li>
                                      <strong>{lang === 'en' ? 'Real exchange rate:' : 'Tipo de cambio real:'}</strong> {lang === 'en' ? 'Mid-market rate.' : 'El tipo de cambio real del mercado.'}
                                    </li>
                                    <li>
                                      <strong>{lang === 'en' ? 'Fast transfers:' : 'Transferencias rápidas:'}</strong> {lang === 'en' ? 'Often completed on the same day.' : 'A menudo completadas el mismo día.'}
                                    </li>
                                    <li>
                                      <strong>{lang === 'en' ? 'Convenient funding:' : 'Fácil de fondear:'}</strong> {lang === 'en' ? 'You can pay using a card or bank account.' : 'Puedes pagar usando una tarjeta o cuenta bancaria.'}
                                    </li>
                                  </ul>
                                </div>

                                <p className="text-[11px] text-zinc-500 italic mt-2 text-center">
                                  {lang === 'en'
                                    ? 'If you have any questions during the process, feel free to let me know — I will be happy to assist.'
                                    : 'Si tienes alguna duda durante el proceso, no dudes en contactarme; con gusto te ayudaré.'}
                                </p>
                              </div>
                            )}
                          </div>
                        </div>
                      ) : (
                        <div className="space-y-3">
                          <span className="text-[11px] font-extrabold uppercase text-[#0070BA] tracking-wider block">
                            {lang === 'en' ? 'Option 2: PayPal Payment (+5% Fee)' : 'Opción 2: Pago vía PayPal (+5% Comisión)'}
                          </span>

                          {/* Breakdown de Comisión de PayPal */}
                          <div className="bg-blue-50/60 border border-blue-100 rounded-xl p-3.5 space-y-2 text-left shadow-2xs">
                            <div className="flex justify-between items-center text-xs text-zinc-600">
                              <span>{lang === 'en' ? 'Reservation payment:' : 'Abono a reservación:'}</span>
                              <span className="font-bold text-zinc-900">${targetAmount.toLocaleString('es-MX', { minimumFractionDigits: 2 })} USD</span>
                            </div>
                            <div className="flex justify-between items-center text-xs text-amber-800">
                              <span className="flex items-center gap-1">
                                <span>{lang === 'en' ? 'Processing fee (5%):' : 'Cargo por procesamiento (5%):'}</span>
                              </span>
                              <span className="font-bold">+${paypalFee.toLocaleString('es-MX', { minimumFractionDigits: 2 })} USD</span>
                            </div>
                            <div className="border-t border-blue-200/70 pt-2 flex justify-between items-center text-sm font-black text-zinc-900">
                              <span>{lang === 'en' ? 'Total to pay in PayPal:' : 'Total a pagar en PayPal:'}</span>
                              <span className="text-[#0070BA] font-extrabold text-base">${paypalTotal.toLocaleString('es-MX', { minimumFractionDigits: 2 })} USD</span>
                            </div>
                          </div>

                          {/* Botón de Pago PayPal */}
                          <a
                            href="https://www.paypal.me/livehuatulco"
                            target="_blank"
                            rel="noopener noreferrer"
                            className="w-full bg-[#0070BA] hover:bg-[#005ea6] text-white font-bold text-sm py-3.5 rounded-xl shadow-md transition-all flex items-center justify-center gap-2 cursor-pointer"
                          >
                            <CreditCard size={18} />
                            {lang === 'en' 
                              ? `Pay via PayPal ($${paypalTotal.toLocaleString('es-MX', { minimumFractionDigits: 2 })} USD) ↗` 
                              : `Pagar vía PayPal ($${paypalTotal.toLocaleString('es-MX', { minimumFractionDigits: 2 })} USD) ↗`}
                          </a>

                          {/* Botón de Subir Comprobante PayPal */}
                          <a
                            href={`/public/pago-transferencia?id=${booking.id}&amount=${targetAmount}&total=${totalBookingPrice}&paymentType=${paymentType}&fee=${paypalFee}&name=${encodeURIComponent(booking.guest_name || '')}&phone=${encodeURIComponent(booking.phone || booking.guest_phone || booking.mobile || '')}&lang=${lang}&method=paypal`}
                            className="w-full mt-2 bg-[#18181b] hover:bg-[#27272a] text-white font-bold text-xs py-2.5 rounded-xl transition-all flex items-center justify-center gap-1.5 cursor-pointer shadow-sm"
                          >
                            <Upload size={14} className="text-zinc-200" />
                            {lang === 'en' ? 'Upload PayPal Receipt' : 'Subir Comprobante de PayPal'}
                          </a>

                          <p className="text-[11px] text-zinc-500 italic text-center mt-1">
                            {lang === 'en'
                              ? 'Please complete your payment on PayPal using the blue button above, then upload your transaction screenshot or receipt.'
                              : 'Por favor realiza tu pago en PayPal usando el botón azul de arriba, y luego sube tu comprobante o captura de pantalla.'}
                          </p>

                          {/* Mandatory Notice Banner */}
                          <div className="bg-amber-50/90 border border-amber-200 rounded-xl p-3.5 text-left text-xs text-amber-950 space-y-2 shadow-2xs mt-3">
                            <div className="flex items-start gap-2.5">
                              <Info size={17} className="text-amber-600 shrink-0 mt-0.5" />
                              <div className="space-y-1.5 leading-relaxed text-[11.5px]">
                                {lang === 'en' ? (
                                  <>
                                    <p className="font-semibold text-amber-950">
                                      Please note that payments made via PayPal or in cash in U.S. dollars (USD) are subject to an additional 5% processing fee.
                                    </p>
                                    <p className="text-amber-900">
                                      This fee does not apply to payments made through WISE.
                                    </p>
                                    <p className="text-amber-800 font-medium">
                                      Thank you for your understanding.
                                    </p>
                                  </>
                                ) : (
                                  <>
                                    <p className="font-semibold text-amber-950">
                                      Ten en cuenta que los pagos realizados a través de PayPal o en efectivo en dólares estadounidenses (USD) están sujetos a un cargo adicional del 5% por procesamiento.
                                    </p>
                                    <p className="text-amber-900">
                                      Este cargo no aplica a los pagos realizados a través de WISE.
                                    </p>
                                    <p className="text-amber-800 font-medium">
                                      Gracias por tu comprensión.
                                    </p>
                                  </>
                                )}
                              </div>
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })()
              ) : (
                <>
                  {/* Método 1: Tarjeta */}
                  {(booking.portal_settings?.show_card_payment !== false) && (
                    <>
                      <div className="space-y-2">
                        <span className="text-[11px] font-extrabold uppercase text-indigo-600 tracking-wider block">{t.optionCard}</span>
                        <a
                          href="https://link.mercadopago.com.mx/jaroje"
                          target="_blank"
                          rel="noopener noreferrer"
                          className="w-full bg-[#00A650] hover:bg-[#008f43] text-white font-bold text-sm py-3.5 rounded-xl shadow-md transition-all flex items-center justify-center gap-2 cursor-pointer"
                        >
                          <CreditCard size={18} />
                          {t.payWithCard}
                        </a>
                        <a
                          href={`/public/pago-transferencia?id=${booking.id}&amount=${targetAmount}&total=${totalBookingPrice}&paymentType=${paymentType}&name=${encodeURIComponent(booking.guest_name || '')}&phone=${encodeURIComponent(booking.phone || booking.guest_phone || booking.mobile || '')}&lang=${lang}&method=mercadopago`}
                          className="w-full mt-2 bg-zinc-100 hover:bg-zinc-200 border border-zinc-200 text-zinc-800 font-bold text-xs py-2.5 rounded-xl transition-all flex items-center justify-center gap-1.5 cursor-pointer shadow-xs"
                        >
                          <Upload size={14} className="text-zinc-600" />
                          {lang === 'en' ? 'Upload Card Receipt' : 'Subir Comprobante de Tarjeta'}
                        </a>
                      </div>

                      <div className="relative flex py-1 items-center">
                        <div className="flex-grow border-t border-zinc-200"></div>
                        <span className="flex-shrink mx-4 text-zinc-400 text-xs font-bold uppercase">{lang === 'en' ? 'or' : 'ó'}</span>
                        <div className="flex-grow border-t border-zinc-200"></div>
                      </div>
                    </>
                  )}

                  {/* Método 2: Transferencia */}
                  <div className="space-y-2 pt-2">
                    <span className="text-[11px] font-extrabold uppercase text-zinc-600 tracking-wider block">{t.optionTransfer}</span>
                    <a
                      href={`/public/pago-transferencia?id=${booking.id}&amount=${targetAmount}&total=${totalBookingPrice}&paymentType=${paymentType}&name=${encodeURIComponent(booking.guest_name || '')}&phone=${encodeURIComponent(booking.phone || booking.guest_phone || booking.mobile || '')}&lang=${lang}`}
                      className="w-full bg-[#18181b] hover:bg-[#27272a] text-white font-bold text-sm py-3.5 rounded-xl shadow-md transition-all flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <FileText size={18} />
                      {t.payWithTransfer}
                    </a>
                    <a
                      href={`/public/pago-transferencia?id=${booking.id}&amount=${targetAmount}&total=${totalBookingPrice}&paymentType=${paymentType}&name=${encodeURIComponent(booking.guest_name || '')}&phone=${encodeURIComponent(booking.phone || booking.guest_phone || booking.mobile || '')}&lang=${lang}#subir-comprobante`}
                      className="w-full mt-2 bg-zinc-100 hover:bg-zinc-200 border border-zinc-200 text-zinc-800 font-bold text-xs py-2.5 rounded-xl transition-all flex items-center justify-center gap-1.5 cursor-pointer shadow-xs"
                    >
                      <Upload size={14} className="text-zinc-600" />
                      {t.uploadTransferReceipt}
                    </a>
                    <p className="text-[11px] text-zinc-500 italic text-center mt-1">{t.transferNote}</p>
                  </div>
                </>
              )}
            </div>
          );
        })()}

        {/* SECCIÓN HISTORIAL DE COMPROBANTES DE TRANSFERENCIA (Solo si hay comprobantes subidos) */}
        {booking && booking.transfer_receipts && booking.transfer_receipts.length > 0 && (
          <div className="bg-white rounded-2xl p-5 border border-zinc-200/60 shadow-sm space-y-4">
            <SectionTitle icon={FileText}>{lang === 'en' ? 'Payment receipts' : 'Tus comprobantes'}</SectionTitle>
            {renderVerifyBox()}

            <div className="space-y-3">
              {booking.transfer_receipts.map((r: any) => {
                const dateVal = r.created_at ? new Date(r.created_at).toLocaleDateString(lang === 'en' ? 'en-US' : 'es-MX', {
                  day: '2-digit',
                  month: 'short',
                  hour: '2-digit',
                  minute: '2-digit'
                }) : '';

                return (
                  <div key={r.id} className="p-3.5 rounded-xl border border-zinc-200/80 bg-zinc-50/50 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex flex-col">
                        <span className="text-[11px] font-extrabold uppercase tracking-wider text-zinc-400 leading-none mb-1">
                          {r.status === 'approved' 
                            ? (lang === 'en' ? 'Approved Amount' : 'Monto Aprobado')
                            : (lang === 'en' ? 'Declared Amount' : 'Monto Declarado')}
                        </span>
                        <span className={`text-xs font-black ${r.status === 'approved' ? 'text-emerald-800 font-black' : 'text-zinc-900'}`}>
                          {curr}${Number(r.amount || 0).toLocaleString('es-MX', { minimumFractionDigits: 2 })}
                        </span>
                        {dateVal && (
                          <span className="text-[11px] text-zinc-400 font-bold mt-0.5">
                            {dateVal}
                          </span>
                        )}
                      </div>
                      
                      {/* Badge de estado */}
                      {r.status === 'pending' && (
                        <span className="px-2.5 py-1 bg-amber-50 border border-amber-200 text-amber-700 font-black uppercase text-[11px] rounded-full flex items-center gap-1 select-none">
                          <span className="w-1.5 h-1.5 rounded-full bg-amber-600 animate-pulse" />
                          {lang === 'en' ? 'In Review' : 'En revisión'}
                        </span>
                      )}
                      {r.status === 'approved' && (
                        <span className="px-2.5 py-1 bg-emerald-50 border border-emerald-200 text-emerald-700 font-black uppercase text-[11px] rounded-full flex items-center gap-1 select-none">
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-600" />
                          {lang === 'en' ? 'Approved' : 'Aprobado'}
                        </span>
                      )}
                      {r.status === 'rejected' && (
                        <span className="px-2.5 py-1 bg-rose-50 border border-rose-200 text-rose-700 font-black uppercase text-[11px] rounded-full flex items-center gap-1 select-none">
                          <span className="w-1.5 h-1.5 rounded-full bg-rose-600" />
                          {lang === 'en' ? 'Rejected' : 'Rechazado'}
                        </span>
                      )}
                    </div>

                    {/* Nota o Motivo de rechazo */}
                    {r.status === 'rejected' && r.notes && (
                      <div className="bg-rose-50/30 border border-rose-100 p-2.5 rounded-lg text-[11.5px] text-rose-800 font-semibold leading-relaxed">
                        <strong>{lang === 'en' ? 'Reason:' : 'Motivo:'}</strong> {r.notes}
                      </div>
                    )}

                    {r.status === 'pending' && (
                      <p className="text-[11px] text-zinc-500 font-semibold leading-snug">
                        {lang === 'en' 
                          ? 'We are verifying your transfer. Your booking status is safe.'
                          : 'Estamos validando tu transferencia. Tu reservación está protegida de cancelación.'}
                      </p>
                    )}

                    {r.status === 'approved' && (
                      <p className="text-[11px] text-emerald-700 font-semibold leading-snug">
                        {lang === 'en' 
                          ? 'This payment has been successfully confirmed and applied to your booking.'
                          : 'Este pago ha sido confirmado y aplicado a tu reservación exitosamente.'}
                      </p>
                    )}

                    {r.receipt_url && (

                    <div className="pt-1.5 flex items-center justify-between border-t border-zinc-200/40 mt-1">
                      <a
                        href={r.receipt_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[11px] font-bold text-indigo-600 hover:text-indigo-800 flex items-center gap-1 cursor-pointer select-none"
                      >
                        <FileText size={12} />
                        {lang === 'en' ? 'View Document' : 'Ver Comprobante'}
                      </a>
                    </div>

                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* SECCIÓN REGISTRO DE IDENTIFICACIÓN / DNI */}
        {booking && currentState !== 'liberada' && (
          <div className="bg-white rounded-2xl p-5 border border-zinc-200/60 shadow-sm space-y-4">
            <div className="flex items-center gap-3 border-b border-zinc-100 pb-2.5">
              <div className="w-10 h-10 rounded-full bg-indigo-50 flex items-center justify-center shrink-0">
                <User size={20} className="text-indigo-600" />
              </div>
              <div>
                <h3 className={TITLE}>
                  {t.dniTitle}
                </h3>
                <p className="text-[11px] text-zinc-500 font-medium leading-tight mt-0.5">
                  {lang === 'en' ? 'Complete your digital check-in' : 'Completa tu check-in digital'}
                </p>
              </div>
            </div>

            {!isOta && !hasPaid && !uploadedUrl ? (
              <div className="bg-amber-50 border border-amber-200/80 rounded-xl p-4.5 text-center space-y-2">
                <div className="w-10 h-10 rounded-full bg-amber-100 flex items-center justify-center mx-auto mb-2 text-amber-700">
                  <Lock size={20} />
                </div>
                <h4 className="text-[13px] font-bold text-amber-900 uppercase tracking-wide">
                  {lang === 'en' ? 'Payment Required' : 'Pago Requerido'}
                </h4>
                <p className="text-[11.5px] text-amber-800 leading-relaxed font-semibold">
                  {lang === 'en'
                    ? 'Please complete your deposit or stay payment to enable registering your official ID. Once confirmed, the upload option will appear here.'
                    : 'Por favor realiza el pago del anticipo o de tu estancia para habilitar el registro de tu identificación oficial. Una vez confirmado, aparecerá la opción para subir tu documento.'}
                </p>
              </div>
            ) : uploadedDniUrl ? (
              <div className="bg-emerald-50/50 border border-emerald-100 rounded-xl p-4 space-y-3">
                <div className="flex items-center gap-2 text-emerald-700 font-bold text-xs select-none">
                  <Check size={16} className="shrink-0" />
                  <span>{t.dniSuccess}</span>
                </div>
                <p className="text-[11px] text-zinc-600 leading-relaxed">
                  {t.dniSuccessDesc}
                </p>
                {!/^(https?:|blob:|data:|\/api\/)/i.test(uploadedDniUrl) ? null : (uploadedDniUrl.toLowerCase().endsWith('.pdf') || uploadedDniUrl.toLowerCase().includes('.pdf')) ? (
                  <div className="flex flex-col items-center justify-center p-5 bg-zinc-50 border border-zinc-200 rounded-xl space-y-2 max-w-xs mx-auto">
                    <FileText size={36} className="text-zinc-400" />
                    <span className="text-[11px] font-bold text-zinc-700">{lang === 'en' ? 'PDF Document' : 'Documento PDF'}</span>
                    <a
                      href={uploadedDniUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-3 py-1 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-[11px] font-extrabold rounded-lg transition-colors border border-indigo-100 shadow-xs cursor-pointer"
                    >
                      {lang === 'en' ? 'Open PDF' : 'Abrir PDF'}
                    </a>
                  </div>
                ) : (
                  <div 
                    onClick={() => setZoomImage(uploadedDniUrl)}
                    className="relative rounded-xl overflow-hidden border border-zinc-200 shadow-sm max-w-xs mx-auto cursor-zoom-in-95 hover:brightness-95 transition-all bg-white"
                  >
                    <img
                      src={uploadedDniUrl}
                      alt="Guest ID / Passport"
                      className="w-full h-36 object-cover bg-zinc-50"
                    />
                  </div>
                )}
                {booking?.needs_verification ? renderVerifyBox() : (
                <div className="pt-1 text-center">
                  <label className="inline-flex items-center gap-1.5 px-4 py-2 bg-white hover:bg-zinc-50 text-zinc-700 hover:text-zinc-900 font-bold rounded-xl text-xs transition-all border border-zinc-200 cursor-pointer shadow-xs">
                    <Upload size={13} className="text-zinc-500" />
                    <span>{t.dniChangeButton}</span>
                    <input
                      type="file"
                      accept="image/*,application/pdf"
                      onChange={handleDniChange}
                      className="hidden"
                      disabled={uploadingDni}
                    />
                  </label>
                </div>
                )}
              </div>
            ) : (booking.is_checked_in || booking.is_checked_out) ? (
              <div className="bg-emerald-50/50 border border-emerald-100 rounded-xl p-4 space-y-2">
                <div className="flex items-center gap-2 text-emerald-700 font-bold text-xs select-none">
                  <Check size={16} className="shrink-0" />
                  <span>{lang === 'en' ? 'Check-in Completed ✅' : 'Check-in Completado ✅'}</span>
                </div>
                <p className="text-[11px] text-zinc-600 leading-relaxed font-medium">
                  {lang === 'en' 
                    ? 'Your registration has been completed by reception. Welcome to Condominios Jaroje!' 
                    : 'Tu registro ha sido completado por la recepción. ¡Bienvenido a Condominios Jaroje!'}
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                <p className="text-[12.5px] text-zinc-600 leading-relaxed font-medium">
                  {t.dniSubtitle}
                </p>

                {dniUploadError && (
                  <div className="bg-red-50 border border-red-100 text-red-700 text-xs p-3.5 rounded-xl font-semibold leading-relaxed">
                    ⚠️ {dniUploadError}
                  </div>
                )}

                <label className="w-full h-14 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-sm rounded-xl shadow-md transition-all flex items-center justify-center gap-2 cursor-pointer select-none">
                  {uploadingDni ? (
                    <>
                      <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                      <span>{t.dniUploading}</span>
                    </>
                  ) : (
                    <>
                      <Upload size={16} />
                      <span>{t.dniUploadButton}</span>
                    </>
                  )}
                  <input
                    type="file"
                    accept="image/*,application/pdf"
                    onChange={handleDniChange}
                    className="hidden"
                    disabled={uploadingDni}
                  />
                </label>
              </div>
            )}
          </div>
        )}

        {/* BOTÓN SOLICITAR FACTURA — visible cuando ya hay anticipo registrado */}
        {booking && Number(booking.deposit || 0) > 0 && (
          <div className="bg-white rounded-2xl p-5 border border-indigo-100 shadow-sm">
            <div className="flex items-center gap-3 mb-3">
              <div className="w-10 h-10 rounded-full bg-indigo-50 flex items-center justify-center shrink-0">
                <ReceiptText size={20} className="text-indigo-600" />
              </div>
              <div>
                <h3 className={TITLE}>
                  {lang === 'en' ? 'Invoice Request' : 'Solicitar Factura'}
                </h3>
                <p className="text-[11px] text-zinc-500 font-medium leading-tight mt-0.5">
                  {lang === 'en' ? 'Upload your Constancia and we will send you your CFDI in 48 hrs.' : 'Sube tu Constancia de Situación Fiscal y te enviamos tu CFDI en 48 hrs hábiles.'}
                </p>
              </div>
            </div>
            <button
              onClick={() => {
                setFacturaEmail('');
                setFacturaCfdi('');
                setFacturaNotas('');
                setFacturaPdf(null);
                setFacturaPdfName('');
                setFacturaSuccess(false);
                setFacturaError('');
                setFacturaWhatsappMsg('');
                setShowFacturaModal(true);
              }}
              className="w-full py-3.5 bg-indigo-600 hover:bg-indigo-700 text-white font-extrabold text-sm rounded-xl shadow-md transition-all flex items-center justify-center gap-2 cursor-pointer active:scale-[0.98]"
            >
              <ReceiptText size={17} />
              {lang === 'en' ? 'Request Invoice' : 'Solicitar Factura'}
            </button>
            <p className="text-[11px] text-zinc-400 text-center mt-2 italic">❌ NO REFACTURAMOS</p>
          </div>
        )}

        {/* 6. CARACTERÍSTICAS DEL ALOJAMIENTO */}
        <div className="bg-white rounded-2xl p-5 border border-zinc-200/60 shadow-sm space-y-4">
          <SectionTitle icon={Home}>{t.featuresTitle}</SectionTitle>

          <div className="space-y-3.5">
            <div className="bg-zinc-50 border border-zinc-200/40 rounded-xl p-3 flex items-center text-xs">
              <span className="text-zinc-700 font-extrabold uppercase tracking-wide">
                {featuresData.title}
              </span>
            </div>

            <ul className="grid grid-cols-1 gap-2 text-xs text-zinc-600">
              {featuresData.features.map((feature, index) => (
                <li key={index} className="flex items-start gap-2 bg-zinc-50 border border-zinc-100 p-2.5 rounded-xl">
                  <span className="text-indigo-600 mt-0.5 font-bold leading-none">•</span>
                  <span className="font-medium text-zinc-700">{feature}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>

        {/* 7. CARRUSEL DE FOTOGRAFÍAS */}
        <div className="bg-white rounded-2xl p-5 border border-zinc-200/60 shadow-sm space-y-4">
          <SectionTitle icon={Compass}>{t.photosTitle}</SectionTitle>

          <div className="relative group">
            <div className="flex gap-3 overflow-x-auto snap-x no-scrollbar pb-2 px-1">
              {photos.map((src, index) => (
                <div
                  key={index}
                  onClick={() => handleOpenLightbox(index)}
                  className="flex-shrink-0 w-64 h-44 rounded-2xl overflow-hidden snap-center relative cursor-pointer border border-zinc-200/70 shadow-sm hover:scale-[1.02] transition-transform duration-300"
                >
                  <img src={src} alt="Alojamiento" className="w-full h-full object-cover" loading="lazy" decoding="async" />
                </div>
              ))}
            </div>
            <p className="text-[11px] text-zinc-400 text-center mt-1.5 italic">{t.tapToZoom}</p>
          </div>
        </div>

        {/* 8. INFORMACIÓN PARA TU ESTANCIA */}
        <div className="bg-white rounded-2xl p-5 border border-zinc-200/60 shadow-sm space-y-3.5">
          <SectionTitle icon={Info}>{lang === 'en' ? 'Stay Information' : 'Información para tu estancia'}</SectionTitle>

          <div className="space-y-3 text-xs leading-relaxed text-zinc-600">
            {/* WiFi Block */}
            {isConfirmed ? (
              <>
                <button
                  onClick={() => setShowWifiInfo(!showWifiInfo)}
                  className="w-full py-3 bg-zinc-100 hover:bg-zinc-200 text-zinc-800 font-bold rounded-xl text-center flex items-center justify-center gap-2 border border-zinc-300/40 transition-all cursor-pointer select-none"
                >
                  <span>📶</span>
                  {t.wifiInfoBtn}
                  <span className="text-[11px] text-zinc-400">
                    {showWifiInfo ? '▲' : '▼'}
                  </span>
                </button>
                {showWifiInfo && (
                  <div className="bg-zinc-50 border border-zinc-200 rounded-xl p-4.5 space-y-4 animate-in fade-in slide-in-from-top-3 duration-200">
                    {/* Wi-Fi & Keys Section */}
                    <div className="space-y-2 text-left">
                      <h4 className="font-extrabold text-zinc-900 text-[11px] uppercase tracking-wider flex items-center gap-1.5 border-b border-zinc-200 pb-1">
                        🔑 {lang === 'en' ? 'Access & Credentials' : 'Acceso y Claves'}
                      </h4>
                      {booking.access_codes ? (
                      <div className="grid grid-cols-3 gap-2 text-[11px]">
                        <div className="bg-white p-2 rounded-lg border border-zinc-200 text-center">
                          <span className="text-zinc-500 block text-[11px] font-semibold uppercase">{lang === 'en' ? 'WiFi Network' : 'Red WiFi'}</span>
                          <strong className="text-zinc-900 font-extrabold select-all">{booking.access_codes.wifiNetwork}</strong>
                        </div>
                        <div className="bg-white p-2 rounded-lg border border-zinc-200 text-center">
                          <span className="text-zinc-500 block text-[11px] font-semibold uppercase">{lang === 'en' ? 'Password' : 'Contraseña'}</span>
                          <strong className="text-zinc-900 font-extrabold select-all">{booking.access_codes.wifiPassword}</strong>
                        </div>
                        <div className="bg-white p-2 rounded-lg border border-zinc-200 text-center">
                          <span className="text-zinc-500 block text-[11px] font-semibold uppercase">{lang === 'en' ? 'Gate Code' : 'Código de Portón'}</span>
                          <strong className="text-zinc-900 font-extrabold select-all">{booking.access_codes.gateCode}</strong>
                        </div>
                      </div>
                      ) : (
                        <p className="bg-amber-50 border border-amber-200 rounded-lg p-3 text-[12px] font-bold text-amber-900">
                          {booking.needs_phone && !booking.is_checked_out
                            ? (lang === 'en' ? 'Register your WhatsApp to see the access codes.' : 'Registra tu WhatsApp para ver las claves de acceso.')
                            : (lang === 'en' ? 'Message us to receive your access codes.' : 'Escríbenos para recibir tus claves de acceso.')}
                        </p>
                      )}
                    </div>

                    {/* Important Info Section */}
                    <div className="space-y-2 text-left">
                      <h4 className="font-extrabold text-zinc-900 text-[11px] uppercase tracking-wider flex items-center gap-1.5 border-b border-zinc-200 pb-1">
                        ℹ️ {lang === 'en' ? 'Important Information' : 'Información importante'}
                      </h4>
                      <ul className="space-y-1.5 pl-1 text-[11.5px] text-zinc-700">
                        <li className="flex items-start gap-1.5">
                          <span className="text-zinc-400 shrink-0">•</span>
                          <span>{lang === 'en' ? 'Dry towels available at reception.' : 'Toallas secas disponibles en recepción.'}</span>
                        </li>
                        <li className="flex items-start gap-1.5">
                          <span className="text-zinc-400 shrink-0">•</span>
                          <span>{lang === 'en' ? 'Exclusive access for registered guests.' : 'Acceso exclusivo para huéspedes registrados.'}</span>
                        </li>
                        <li className="flex items-start gap-1.5">
                          <span className="text-zinc-400 shrink-0">•</span>
                          <span>{lang === 'en' ? 'The hotel is not responsible for valuables.' : 'El hotel no se hace responsable por objetos de valor.'}</span>
                        </li>
                        <li className="flex items-start gap-1.5">
                          <span className="text-zinc-400 shrink-0">•</span>
                          <span>{lang === 'en' ? 'Parking subject to availability.' : 'Estacionamiento sujeto a disponibilidad.'}</span>
                        </li>
                      </ul>
                    </div>

                    {/* Schedules Section */}
                    <div className="space-y-2 text-left">
                      <h4 className="font-extrabold text-zinc-900 text-[11px] uppercase tracking-wider flex items-center gap-1.5 border-b border-zinc-200 pb-1">
                        ⏰ {lang === 'en' ? 'Schedules' : 'Horarios'}
                      </h4>
                      <div className="grid grid-cols-3 gap-2 text-[11px] text-zinc-700">
                        <div className="bg-white p-2 rounded-lg border border-zinc-200 text-center flex flex-col justify-center">
                          <span className="text-zinc-500 block text-[11px] font-semibold uppercase">{lang === 'en' ? 'Pool' : 'Alberca'}</span>
                          <span className="font-bold text-zinc-800 leading-tight">9:00 – 22:00</span>
                        </div>
                        <div className="bg-white p-2 rounded-lg border border-zinc-200 text-center flex flex-col justify-center">
                          <span className="text-zinc-500 block text-[11px] font-semibold uppercase">{lang === 'en' ? 'Reception' : 'Recepción'}</span>
                          <span className="font-bold text-zinc-800 leading-tight">8:00 – 20:00</span>
                        </div>
                        <div className="bg-white p-2 rounded-lg border border-zinc-200 text-center flex flex-col justify-center">
                          <span className="text-zinc-500 block text-[11px] font-semibold uppercase">WhatsApp</span>
                          <span className="font-bold text-zinc-800 leading-tight">9:00 – 16:00</span>
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </>
            ) : (
              <div className="bg-amber-50/60 border border-amber-100 rounded-xl p-3 mt-2 text-center">
                <span className="text-amber-800 text-[11px] font-bold block">
                  {lang === 'en'
                    ? '📶 Wi-Fi details and access codes will be enabled automatically once your deposit is registered.'
                    : '📶 Los datos de Wi-Fi y claves se habilitarán automáticamente una vez registrado tu anticipo.'}
                </span>
              </div>
            )}

            {/* Políticas de Cancelación (Solo para reservas DIRECTAS y GOOGLE) */}
            {!isOta && (
              <>
                <button
                  onClick={() => setShowCancellationPolicies(!showCancellationPolicies)}
                  className="w-full py-3 bg-zinc-100 hover:bg-zinc-200 text-zinc-800 font-bold rounded-xl text-center flex items-center justify-center gap-2 border border-zinc-300/40 transition-all cursor-pointer select-none mt-2"
                >
                  <span>📋</span>
                  {lang === 'en' ? 'Cancellation Policies' : 'Políticas de Cancelación'}
                  <span className="text-[11px] text-zinc-400">
                    {showCancellationPolicies ? '▲' : '▼'}
                  </span>
                </button>
                {showCancellationPolicies && (
                  <div className="bg-amber-50/70 border border-amber-200/80 rounded-xl p-4 space-y-2 text-left animate-in fade-in slide-in-from-top-3 duration-200 mt-2">
                    <h4 className="font-extrabold text-amber-950 text-[12px] uppercase tracking-wider flex items-center gap-1.5 border-b border-amber-200/60 pb-1.5">
                      ❗ {lang === 'en' ? 'CANCELLATION POLICY' : 'POLÍTICA DE CANCELACIONES'}
                    </h4>
                    <div className="text-[11.5px] leading-relaxed text-amber-900 space-y-2 font-medium">
                      <p className="flex items-start gap-1.5 font-semibold text-amber-950">
                        <span className="shrink-0">🔹</span>
                        <span>{lang === 'en' ? 'Free date changes up to 3 days prior to check-in (subject to availability).' : 'Cambio de fechas sin penalización: hasta 3 días antes (sujeto a disponibilidad).'}</span>
                      </p>
                      <div className="space-y-1 pt-1">
                        <span className="font-bold block text-amber-950">
                          🔹 {lang === 'en' ? 'Cancellation terms:' : 'Cancelación con:'}
                        </span>
                        <ul className="pl-4 space-y-1 list-disc text-amber-900">
                          <li><strong>+15 {lang === 'en' ? 'days prior' : 'días antes'}:</strong> {lang === 'en' ? '15% penalty of total booking amount' : 'penalización 15% del total de su reservación'}</li>
                          <li><strong>{lang === 'en' ? 'Between 15 and 5 days' : 'Entre 15 y 5 días'}:</strong> {lang === 'en' ? '30% penalty of total booking amount' : 'penalización 30% del total de su reservación'}</li>
                          <li><strong>-5 {lang === 'en' ? 'days prior' : 'días antes'}:</strong> {lang === 'en' ? '50% penalty of total booking amount' : 'penalización 50% del total de su reservación'}</li>
                        </ul>
                      </div>
                    </div>
                  </div>
                )}
              </>
            )}

            <div className="bg-zinc-50 border border-zinc-200/50 rounded-xl p-3 space-y-2 mt-2">
              <h4 className="font-extrabold text-zinc-900 uppercase text-[11px] tracking-wide">{t.stayPolicies}</h4>
              <ul className="list-disc pl-4 space-y-1">
                <li>{t.policyPets}</li>
                <li>{t.policySmoke}</li>
                <li>{t.policyHours}</li>
              </ul>
            </div>
          </div>
        </div>

        {/* 9. CÓMO LLEGAR */}
        <div className="bg-white rounded-2xl p-5 border border-zinc-200/60 shadow-sm space-y-3.5">
          <SectionTitle icon={MapPin}>{lang === 'en' ? 'Location & Directions' : 'Ubicación y Cómo Llegar'}</SectionTitle>

          <div className="space-y-3 text-xs">
            <p className="text-zinc-600 leading-relaxed whitespace-pre-line">{t.locationDesc}</p>
            <a
              href={HOTEL_MAPS_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full py-3.5 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl text-center flex items-center justify-center gap-2 shadow-md transition-all cursor-pointer"
            >
              <MapPin size={16} />
              {lang === 'en' ? 'Open in Google Maps' : 'Abrir en Google Maps'}
            </a>
          </div>
        </div>

        {/* 10. BOTONES DE ACCIÓN FINAL */}
        <div className="pt-2 flex flex-col gap-2.5">
          <a
            href="https://wa.me/529581168698"
            target="_blank"
            rel="noopener noreferrer"
            className="w-full bg-[#25D366] hover:bg-[#20ba5a] text-white font-extrabold text-sm py-4 rounded-xl shadow-md hover:shadow-lg transition-all flex items-center justify-center gap-2 cursor-pointer text-center"
          >
            <MessageSquare size={18} />
            {t.talkReception}
          </a>
          {booking.status !== 'cancelled' && (
            <button
              onClick={() => {
                setMaintenanceDesc('');
                const roomNum = booking.room_name.match(/\((\d+)\)/)?.[1] || booking.room_name.replace(/\D/g, '') || '';
                setMaintenanceType(lang === 'en' ? `My Room (${roomNum})` : `Mi Habitación (${roomNum})`);
                setMaintenanceError('');
                setMaintenanceSuccess(false);
                setShowMaintenanceModal(true);
              }}
              className="w-full bg-zinc-800 hover:bg-zinc-700 text-white font-extrabold text-sm py-4 rounded-xl shadow-md hover:shadow-lg transition-all flex items-center justify-center gap-2 cursor-pointer text-center border border-zinc-700"
            >
              {t.maintenanceBtn}
            </button>
          )}
          <a
            href="https://www.condominiosjaroje.com"
            target="_blank"
            rel="noopener noreferrer"
            className="w-full bg-zinc-100 hover:bg-zinc-200 text-zinc-800 font-extrabold text-sm py-4 rounded-xl shadow-md hover:shadow-lg transition-all flex items-center justify-center gap-2 cursor-pointer text-center border border-zinc-300"
          >
            <Compass size={18} className="text-zinc-600" />
            {t.stayGuideBtn}
          </a>
        </div>

      </main>

      {/* MODAL SOLICITAR FACTURA */}
      {showFacturaModal && booking && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 p-0 sm:p-4">
          <div className="bg-white w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden max-h-[95vh] flex flex-col">
            {/* Header */}
            <div className="flex items-center justify-between px-5 py-4 border-b border-zinc-100 bg-indigo-600 text-white">
              <div className="flex items-center gap-2.5">
                <ReceiptText size={20} />
                <span className="font-extrabold text-[14px] uppercase tracking-wider">
                  {lang === 'en' ? 'Invoice Request' : 'Solicitar Factura'}
                </span>
              </div>
              <button onClick={() => setShowFacturaModal(false)} className="p-1.5 rounded-full bg-white/20 hover:bg-white/30 transition-all cursor-pointer">
                <X size={16} />
              </button>
            </div>

            <div className="overflow-y-auto flex-1 px-5 py-4 space-y-4">
              {!facturaSuccess ? (
                <>
                  {/* Info prellenada */}
                  <div className="bg-indigo-50 border border-indigo-100 rounded-xl p-3 space-y-1.5 text-[11.5px]">
                    <div className="flex justify-between">
                      <span className="text-zinc-500 font-semibold">Habitación:</span>
                      <span className="font-bold text-zinc-900">{booking.room_name}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-zinc-500 font-semibold">Total pagado:</span>
                      <span className="font-extrabold text-indigo-700">${(booking.deposit || booking.price || 0).toLocaleString('es-MX')} {curr}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-zinc-500 font-semibold">Check-in:</span>
                      <span className="font-bold text-zinc-900">{booking.check_in}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-zinc-500 font-semibold">Check-out:</span>
                      <span className="font-bold text-zinc-900">{booking.check_out}</span>
                    </div>
                  </div>

                  {/* Correo electrónico */}
                  <div className="space-y-1.5">
                    <label className="text-[11px] font-extrabold text-zinc-700 uppercase tracking-wider block">
                      📧 Correo electrónico *
                    </label>
                    <input
                      type="email"
                      value={facturaEmail}
                      onChange={e => setFacturaEmail(e.target.value)}
                      placeholder="tu@correo.com"
                      className="w-full border border-zinc-200 rounded-xl px-3.5 py-2.5 text-[13px] font-medium focus:outline-none focus:ring-2 focus:ring-indigo-400 focus:border-transparent"
                    />
                  </div>

                  {/* Uso del CFDI */}
                  <div className="space-y-1.5">
                    <label className="text-[11px] font-extrabold text-zinc-700 uppercase tracking-wider block">
                      💼 Uso del CFDI *
                    </label>
                    <select
                      value={facturaCfdi}
                      onChange={e => setFacturaCfdi(e.target.value)}
                      className="w-full border border-zinc-200 rounded-xl px-3.5 py-2.5 text-[12.5px] font-medium focus:outline-none focus:ring-2 focus:ring-indigo-400 bg-white"
                    >
                      <option value="">-- Selecciona el uso del CFDI --</option>
                      {CFDI_OPTIONS.map(opt => (
                        <option key={opt} value={opt}>{opt}</option>
                      ))}
                    </select>
                  </div>

                  {/* Constancia Situación Fiscal PDF */}
                  <div className="space-y-1.5">
                    <label className="text-[11px] font-extrabold text-zinc-700 uppercase tracking-wider block">
                      📎 Constancia de Situación Fiscal (PDF) *
                    </label>
                    <label className={`flex items-center gap-3 w-full border-2 border-dashed rounded-xl px-4 py-3 cursor-pointer transition-all ${facturaPdfName ? 'border-emerald-300 bg-emerald-50' : 'border-zinc-200 hover:border-indigo-300 hover:bg-indigo-50/50'}`}>
                      <Upload size={18} className={facturaPdfName ? 'text-emerald-600' : 'text-zinc-400'} />
                      <div className="flex-1 min-w-0">
                        {facturaPdfName ? (
                          <span className="text-[11.5px] font-bold text-emerald-700 truncate block">{facturaPdfName}</span>
                        ) : (
                          <span className="text-[11.5px] font-semibold text-zinc-500">Toca aquí para seleccionar tu PDF</span>
                        )}
                        <span className="text-[11px] text-zinc-400 block mt-0.5">Máx. 10 MB · Solo PDF</span>
                      </div>
                      <input type="file" accept=".pdf,application/pdf" className="hidden" onChange={handleFacturaPdfChange} />
                    </label>
                  </div>

                  {/* Observaciones */}
                  <div className="space-y-1.5">
                    <label className="text-[11px] font-extrabold text-zinc-700 uppercase tracking-wider block">
                      📝 Observaciones (opcional)
                    </label>
                    <textarea
                      value={facturaNotes}
                      onChange={e => setFacturaNotas(e.target.value)}
                      placeholder="Ej: Hospedaje del 25 al 26 de julio 2026, incluir RFC en leyenda..."
                      rows={3}
                      className="w-full border border-zinc-200 rounded-xl px-3.5 py-2.5 text-[12.5px] font-medium focus:outline-none focus:ring-2 focus:ring-indigo-400 resize-none"
                    />
                  </div>

                  {/* Aviso importante */}
                  <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 text-[11px] text-amber-800 font-semibold leading-relaxed">
                    ⏳ Recibirás tu factura en un plazo de <strong>48 horas hábiles</strong> por este medio.<br />
                    <span className="text-red-600 font-extrabold">❌ NO REFACTURAMOS.</span>
                  </div>

                  {facturaError && (
                    <div className="bg-red-50 border border-red-200 rounded-xl px-3 py-2.5 text-[11.5px] text-red-700 font-semibold">
                      ⚠️ {facturaError}
                    </div>
                  )}

                  <button
                    onClick={handleSubmitFactura}
                    disabled={facturaSubmitting}
                    className="w-full py-4 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white font-extrabold text-sm rounded-xl shadow-md transition-all flex items-center justify-center gap-2 cursor-pointer active:scale-[0.98]"
                  >
                    {facturaSubmitting ? <Loader2 size={18} className="animate-spin" /> : <ReceiptText size={18} />}
                    {facturaSubmitting ? 'Enviando datos...' : 'Enviar Solicitud de Factura'}
                  </button>
                </>
              ) : (
                /* ÉXITO */
                <div className="space-y-4 py-2">
                  <div className="flex flex-col items-center gap-2 text-center">
                    <div className="w-16 h-16 rounded-full bg-emerald-100 flex items-center justify-center">
                      <Check size={32} className="text-emerald-600" />
                    </div>
                  </div>

                  {/* Datos confirmados */}
                  <div className="bg-zinc-50 border border-zinc-100 rounded-xl p-3.5 space-y-2 text-[11.5px]">
                    <div className="flex gap-2"><span className="text-zinc-500 w-20 shrink-0">Correo:</span><span className="font-bold text-zinc-900">{facturaEmail}</span></div>
                    <div className="flex gap-2"><span className="text-zinc-500 w-20 shrink-0">CFDI:</span><span className="font-bold text-zinc-900">{facturaCfdi}</span></div>
                    <div className="flex gap-2"><span className="text-zinc-500 w-20 shrink-0">Habitación:</span><span className="font-bold text-zinc-900">{booking.room_name}</span></div>
                    <div className="flex gap-2"><span className="text-zinc-500 w-20 shrink-0">Monto:</span><span className="font-extrabold text-indigo-700">${(booking.deposit || booking.price || 0).toLocaleString('es-MX')} {curr}</span></div>
                    {facturaNotes && <div className="flex gap-2"><span className="text-zinc-500 w-20 shrink-0">Obs.:</span><span className="font-bold text-zinc-900">{facturaNotes}</span></div>}
                  </div>

                  {/* Botón WhatsApp */}
                  <a
                    href={`https://wa.me/529581168698?text=${facturaWhatsappMsg}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full py-4 bg-[#25D366] hover:bg-[#20ba5a] text-white font-extrabold text-sm rounded-xl shadow-md transition-all flex items-center justify-center gap-2 cursor-pointer text-center"
                  >
                    <MessageSquare size={18} />
                    💬 Enviar Solicitud por WhatsApp
                  </a>
                  
                  <div className="space-y-1.5 text-center">
                    <p className="text-[12px] text-zinc-800 font-bold">
                      Recibirás tu factura en un plazo de 48 horas hábiles.
                    </p>
                    <p className="text-[11px] text-zinc-400 italic">
                      El botón abrirá WhatsApp con todos los datos de tu solicitud prellenados.
                    </p>
                  </div>

                  <button
                    onClick={() => setShowFacturaModal(false)}
                    className="w-full py-3 bg-zinc-100 hover:bg-zinc-200 text-zinc-700 font-extrabold text-sm rounded-xl transition-all cursor-pointer"
                  >
                    Cerrar
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Footer */}
      <footer className="text-center text-zinc-500 text-[11px] mt-12 px-4 space-y-1">
        <p>{t.footerRights}</p>
        <p>{t.footerHelp}</p>
      </footer>

      {/* MODAL LIGHTBOX DE FOTOGRAFÍAS */}
      {lightboxOpen && (
        <div className="fixed inset-0 bg-black/95 z-50 flex flex-col justify-between p-4 md:p-8">
          {/* Botón Cerrar */}
          <div className="flex justify-end">
            <button
              onClick={() => setLightboxOpen(false)}
              className="text-white/80 hover:text-white p-2 rounded-full bg-white/10 hover:bg-white/20 transition-all cursor-pointer"
            >
              <X size={20} />
            </button>
          </div>

          {/* Visor de imagen */}
          <div className="flex-grow flex items-center justify-center relative">
            <button
              onClick={(e) => handlePrevPhoto(photos, e)}
              className="absolute left-2 md:left-6 text-white/80 hover:text-white p-3 rounded-full bg-white/10 hover:bg-white/20 transition-all cursor-pointer select-none"
            >
              <ChevronLeft size={24} />
            </button>

            <div className="max-w-4xl max-h-[70vh] flex flex-col items-center">
              <img
                src={photos[activePhotoIndex]}
                alt={captions[activePhotoIndex]}
                className="max-w-full max-h-[65vh] object-contain rounded-lg shadow-2xl"
              />
              <span className="text-white/90 text-sm font-semibold mt-4 text-center select-none bg-black/40 px-4 py-1.5 rounded-full">
                {activePhotoIndex + 1} {t.lightboxOf} {photos.length}
              </span>
            </div>

            <button
              onClick={(e) => handleNextPhoto(photos, e)}
              className="absolute right-2 md:right-6 text-white/80 hover:text-white p-3 rounded-full bg-white/10 hover:bg-white/20 transition-all cursor-pointer select-none"
            >
              <ChevronRight size={24} />
            </button>
          </div>

          <div className="text-center text-zinc-500 text-[11px] pb-2">
            {t.lightboxControls}
          </div>
        </div>
      )}

      {/* MODAL INCIDENCIA MANTENIMIENTO */}
      {showMaintenanceModal && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border border-zinc-200 animate-in fade-in zoom-in-95 duration-200">
            <div className="flex justify-between items-center border-b border-zinc-100 pb-3">
              <h3 className={TITLE}>{t.maintenanceTitle}</h3>
              <button
                onClick={() => setShowMaintenanceModal(false)}
                className="text-zinc-400 hover:text-zinc-600 p-1.5 rounded-full hover:bg-zinc-100 transition-all cursor-pointer animate-none"
              >
                <X size={18} />
              </button>
            </div>

            <div className="mt-4 space-y-4">
              {maintenanceSuccess ? (
                <div className="text-center py-6 space-y-3">
                  <div className="w-12 h-12 bg-green-100 text-green-600 rounded-full flex items-center justify-center mx-auto text-xl font-bold">✓</div>
                  <p className="text-zinc-800 font-extrabold text-sm">{t.reportSuccess}</p>
                  <button
                    onClick={() => setShowMaintenanceModal(false)}
                    className="px-6 py-2 bg-zinc-800 text-white text-xs font-bold rounded-xl hover:bg-zinc-950 transition-all cursor-pointer mt-2"
                  >
                    {lang === 'en' ? 'Close' : 'Cerrar'}
                  </button>
                </div>
              ) : (
                <>
                  {/* Ubicación */}
                  <div className="space-y-1">
                    <label className="text-[11px] uppercase font-bold tracking-wider text-zinc-500 block">
                      {t.maintenanceTypeLabel}
                    </label>
                    {(() => {
                      const roomNum = booking?.room_name?.match(/\((\d+)\)/)?.[1] || booking?.room_name?.replace(/\D/g, '') || '';
                      const roomOptionVal = lang === 'en' ? `My Room (${roomNum})` : `Mi Habitación (${roomNum})`;
                      return (
                        <select
                          value={maintenanceType}
                          onChange={(e) => setMaintenanceType(e.target.value)}
                          className="w-full bg-zinc-50 border border-zinc-200 rounded-xl p-3 text-xs text-zinc-800 focus:outline-none focus:border-indigo-500 font-bold transition-all cursor-pointer"
                        >
                          <option value={roomOptionVal}>{roomOptionVal}</option>
                          <option value="Alberca">{lang === 'en' ? 'Pool 🏊‍♂️' : 'Alberca 🏊‍♂️'}</option>
                          <option value="Patio / Jardín">{lang === 'en' ? 'Patio / Garden 🏡' : 'Patio / Jardín 🏡'}</option>
                          <option value="Entrada / Pasillos">{lang === 'en' ? 'Entrance / Corridors 🚪' : 'Entrada / Pasillos 🚪'}</option>
                          <option value="Estacionamiento">{lang === 'en' ? 'Parking 🚗' : 'Estacionamiento 🚗'}</option>
                          <option value="Otro">{lang === 'en' ? 'Other place 📍' : 'Otro lugar 📍'}</option>
                        </select>
                      );
                    })()}
                  </div>

                  {/* Descripción */}
                  <div className="space-y-1">
                    <label className="text-[11px] uppercase font-bold tracking-wider text-zinc-500 block">
                      {lang === 'en' ? 'Details' : 'Detalles del Reporte'}
                    </label>
                    <textarea
                      value={maintenanceDesc}
                      onChange={(e) => setMaintenanceDesc(e.target.value)}
                      placeholder={t.maintenanceDescPlaceholder}
                      rows={4}
                      className="w-full bg-zinc-50 border border-zinc-200 rounded-xl p-3 text-xs text-zinc-800 focus:outline-none focus:border-indigo-500 font-medium transition-all"
                    />
                  </div>

                  {maintenanceError && (
                    <div className="text-red-600 bg-red-50 border border-red-200 p-3 rounded-2xl text-xs font-bold flex items-center gap-1.5">
                      <AlertTriangle size={14} className="shrink-0" />
                      <span>{maintenanceError}</span>
                    </div>
                  )}

                  {/* Botones */}
                  <div className="flex gap-2.5 pt-2">
                    <button
                      type="button"
                      onClick={() => setShowMaintenanceModal(false)}
                      className="flex-1 py-3 bg-zinc-100 hover:bg-zinc-200 text-zinc-800 font-bold rounded-xl text-center text-xs transition-all cursor-pointer"
                    >
                      {lang === 'en' ? 'Cancel' : 'Cancelar'}
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        if (!maintenanceDesc.trim()) {
                          setMaintenanceError(lang === 'en' ? 'Please provide details.' : 'Por favor ingresa los detalles del problema.');
                          return;
                        }
                        setMaintenanceError('');
                        setIsSubmittingMaintenance(true);
                        try {
                          const res = await sendJson('/api/public/reserva/report-maintenance', {
                            bookingId: booking.id,
                            type: maintenanceType,
                            description: maintenanceDesc
                          });
                          const json = await res.json();
                          if (json.success) {
                            setMaintenanceSuccess(true);
                          } else {
                            setMaintenanceError(json.error || 'Error al enviar reporte');
                          }
                        } catch (e: any) {
                          setMaintenanceError(e.message || 'Error de conexión');
                        } finally {
                          setIsSubmittingMaintenance(false);
                        }
                      }}
                      disabled={isSubmittingMaintenance}
                      className="flex-1 py-3 bg-indigo-600 hover:bg-indigo-700 text-white font-extrabold rounded-xl text-center text-xs shadow-md hover:shadow-lg transition-all flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer"
                    >
                      {isSubmittingMaintenance && <Loader2 className="animate-spin" size={14} />}
                      {t.sendReport}
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}
      {zoomImage && (
        <div 
          className="fixed inset-0 z-[300] bg-black/95 flex items-center justify-center p-4 animate-in fade-in duration-200"
          onClick={() => setZoomImage(null)}
        >
          <button 
            type="button"
            onClick={() => setZoomImage(null)}
            className="absolute top-4 right-4 w-10 h-10 bg-white/10 hover:bg-white/20 text-white rounded-full flex items-center justify-center cursor-pointer transition-all active:scale-95 shadow-md"
          >
            <X size={20} strokeWidth={2.5} />
          </button>
          <img 
            src={zoomImage} 
            alt="Zoomed DNI" 
            className="max-w-full max-h-[85vh] object-contain rounded-xl shadow-2xl animate-in zoom-in-95 duration-200" 
            onClick={(e) => e.stopPropagation()} 
          />
        </div>
      )}
    </div>
  );
}
