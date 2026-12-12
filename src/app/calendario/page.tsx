"use client";

import { useState, useEffect, useMemo, useRef } from 'react';
import { format, addDays, subDays, isToday, parseISO } from 'date-fns';
import { es } from 'date-fns/locale';
import {
  ChevronLeft, ChevronRight, RefreshCw, CalendarDays, UserPlus, X, BedDouble,
  ArrowDownLeft, ArrowUpRight, Moon, Phone, CheckCircle2, User, Camera, Upload, Wallet, Plus,
  Sparkles, Wrench, AlertTriangle, Send, Package, Minus, ShieldAlert, Lock, Unlock, Calendar, Users,
  CircleDot, ChevronDown, LogIn, FileText, AlertCircle, Trash2, Loader2, CreditCard, Copy, MessageCircle, Check, Clock, Home
} from 'lucide-react';
import { useRouter } from 'next/navigation';
import { createDbClient } from '@/lib/db-client';
import { getActiveEmployee, verifyAdminPin, getRole, getOperatorForLog } from '@/lib/auth';
import { uploadGuestFile } from '@/lib/files-client';
import { sendGroupDeposit, groupDepositWarning } from '@/lib/group-deposit-client';
import { AnticipoComprobante, EMPTY_PROOF, isProofComplete, splitDepositIncrease, registerDepositIncome } from '@/components/AnticipoComprobante';
import { VoucherPicker, methodRequiresVoucher } from '@/components/VoucherPicker';
import { getBeds24RoomIdAndUnit, getDirectTotalForStay, computeOtaSplit, getCapacityRules, areBookingsInSameGroup } from '@/lib/beds24-pure';
import { isBeforeHotelToday, PAST_DATE_MESSAGE } from '@/lib/hotel-date';
import { CHANNEL_COLLECT_OTAS, CHANNEL_STYLES, channelKey, getCalendarFirstName, keepsOtaPrice, type ChannelKey } from '@/lib/channels';
import { ChannelPill } from '@/components/ui/ChannelPill';
import { StatTile } from '@/components/ui/StatTile';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { buildCheckInSummaryMessage, RECEPTION_WA_GROUP_URL, copyToClipboard, openWhatsAppUrl } from '@/lib/checkin-summary';
import { PhoneWithCountrySelect } from '@/components/PhoneWithCountrySelect';
import { GuestContactField } from '@/components/GuestContactField';
import { findOtaNetAccount, addToAccountBalance } from '@/lib/ota-accounts';

// Base de datos a través de la pasarela del servidor (/api/db): requiere sesión y no usa la clave pública de Supabase
const supabase = createDbClient();


// ─── ROOM STRUCTURE ──────────────────────────────────────────────────────────
const ROOM_GROUPS = [
  { label: 'Condo 3R', color: '#f59e0b', bg: '#fffbeb', rooms: ['101','102','103','104','105','106','107'] },
  { label: 'Condo 2R', color: '#0ea5e9', bg: '#f0f9ff', rooms: ['201','202','203','204','205','206'] },
  { label: 'Especial', color: '#10b981', bg: '#f0fdf4', rooms: ['401','402'] },
  { label: 'Estándar', color: '#6366f1', bg: '#eef2ff', rooms: ['301','302','303','304','305','306'] },
  { label: 'Nuevos', color: '#a855f7', bg: '#faf5ff', rooms: ['500','501','502','503','504','505','506','507'], isLocal: true },
  { label: 'Condo 2R (600)', color: '#0284c7', bg: '#e0f2fe', rooms: ['601','602','603','604','605','606','607'], isLocal: true },
];

const PHYSICAL_ROOM_GROUPS = [
  {
    category: 'Apartamentos de 3 dormitorios (101-107)',
    rooms: ['101', '102', '103', '104', '105', '106', '107']
  },
  {
    category: 'Apartamentos de 2 dormitorios (201-206)',
    rooms: ['201', '202', '203', '204', '205', '206']
  },
  {
    category: 'Unidades Especiales (401-402)',
    rooms: ['401', '402']
  },
  {
    category: 'Habitaciones Dobles (301-306)',
    rooms: ['301', '302', '303', '304', '305', '306']
  },
  {
    category: 'Apartamentos Nuevos (500-507)',
    rooms: ['500', '501', '502', '503', '504', '505', '506', '507']
  },
  {
    category: 'Condominios 2 Dormitorios (601-607)',
    rooms: ['601', '602', '603', '604', '605', '606', '607']
  }
];

const isSameRoomCategory = (room1: string, room2: string) => {
  const cleanRoom = (r: string) => {
    const match = r.match(/\b(\d{3})\b/) || r.match(/(\d+)/);
    return match ? match[1] : r.replace(/[^0-9]/g, '').trim();
  };
  const r1 = cleanRoom(room1);
  const r2 = cleanRoom(room2);
  
  const cat1 = PHYSICAL_ROOM_GROUPS.find(group => group.rooms.includes(r1))?.category;
  const cat2 = PHYSICAL_ROOM_GROUPS.find(group => group.rooms.includes(r2))?.category;
  
  return cat1 && cat2 && cat1 === cat2;
};

const ALL_ROOMS = ROOM_GROUPS.flatMap(g => g.rooms);

const ROOM_TO_BEDS24: Record<string, { roomId: string; unitId: string }> = {
  // --- Estándar (Doble 301-306) ---
  '301': { roomId: '679077', unitId: '1' },
  '302': { roomId: '679077', unitId: '2' },
  '303': { roomId: '679077', unitId: '3' },
  '304': { roomId: '679077', unitId: '4' },
  '305': { roomId: '679077', unitId: '5' },
  '306': { roomId: '679077', unitId: '6' },
  // --- Condo 2R (Apartamento Premier 201-206) ---
  '201': { roomId: '679091', unitId: '1' },
  '202': { roomId: '679091', unitId: '2' },
  '203': { roomId: '679091', unitId: '3' },
  '204': { roomId: '679091', unitId: '4' },
  '205': { roomId: '679091', unitId: '5' },
  '206': { roomId: '679091', unitId: '6' },
  // --- Condo 3R (Apartamento Premier 101-107) ---
  '101': { roomId: '679092', unitId: '1' },
  '102': { roomId: '679092', unitId: '2' },
  '103': { roomId: '679092', unitId: '3' },
  '104': { roomId: '679092', unitId: '4' },
  '105': { roomId: '679092', unitId: '5' },
  '106': { roomId: '679092', unitId: '6' },
  '107': { roomId: '679092', unitId: '7' },
  // --- Condo 1R (Apartamento Premier 402) ---
  '402': { roomId: '679087', unitId: '1' },
  // --- Casa Lujo (Casa Vacacional 401) ---
  '401': { roomId: '679093', unitId: '1' },
  // --- Nuevos (500-507) ---
  '500': { roomId: '685542', unitId: '1' },
  '501': { roomId: '685542', unitId: '2' },
  '502': { roomId: '685542', unitId: '3' },
  '503': { roomId: '685542', unitId: '4' },
  '504': { roomId: '685542', unitId: '5' },
  '505': { roomId: '685542', unitId: '6' },
  '506': { roomId: '685542', unitId: '7' },
  '507': { roomId: '685542', unitId: '8' },
  // --- Condominio 2 Dormitorios (601-607) ---
  '601': { roomId: '685543', unitId: '1' },
  '602': { roomId: '685543', unitId: '2' },
  '603': { roomId: '685543', unitId: '3' },
  '604': { roomId: '685543', unitId: '4' },
  '605': { roomId: '685543', unitId: '5' },
  '606': { roomId: '685543', unitId: '6' },
  '607': { roomId: '685543', unitId: '7' },
};

const COLS = 10; // days to show
const ENVELOPES = Array.from({ length: 99 }, (_, i) => `S${String(i + 1).padStart(2, '0')}`);

// ─── HELPERS ─────────────────────────────────────────────────────────────────
function roomGroupOf(room: string) {
  return ROOM_GROUPS.find(g => g.rooms.includes(room));
}

function getBookingForRoomDay(
  reservas: any[],
  room: string,
  dayStr: string
): any | null {
  const b24 = ROOM_TO_BEDS24[room];

  return reservas.find(r => {
    // Ignorar reservas canceladas en el calendario
    if (r.status === 'cancelled' || r.status === 'cancelado' || String(r.status) === '0') {
      return false;
    }

    // 1. Coincidencia exacta por roomId y unitId de Beds24 si existen
    if (b24 && r.roomId && r.unitId) {
      if (String(r.roomId) === b24.roomId && String(r.unitId) === b24.unitId) {
        return r.check_in <= dayStr && r.check_out > dayStr;
      }
    }

    // 2. Coincidencia exacta por número de habitación física (ej: '101')
    const matchSource = `${r.room || ''} | ${r.room_name || ''}`;
    const match = matchSource.match(/\((\d{3})\)/) || matchSource.match(/(\d{3})$/) || matchSource.match(/\b(\d{3})\b/);
    const extractedRoom = match ? match[1] : null;

    const isMatch = (extractedRoom === room) || 
                    (String(r.room || '').trim() === room) || 
                    (String(r.room_name || '').trim() === room);

    return isMatch && r.check_in <= dayStr && r.check_out > dayStr;
  }) || null;
}

function getLocalDateStr(date: Date = new Date()): string {
  try {
    const formatter = new Intl.DateTimeFormat('fr-CA', {
      timeZone: 'America/Mexico_City',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    });
    return formatter.format(date);
  } catch (e) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }
}

function getNextDayStr(dateStr: string): string {
  if (!dateStr) return '';
  const d = new Date(dateStr + 'T12:00:00');
  d.setDate(d.getDate() + 1);
  return getLocalDateStr(d);
}

function addDaysToDateStr(dateStr: string, days: number): string {
  if (!dateStr) return '';
  const d = new Date(dateStr + 'T12:00:00');
  d.setDate(d.getDate() + days);
  return getLocalDateStr(d);
}

function getNightsBetweenDates(checkIn: string, checkOut: string): number {
  if (!checkIn || !checkOut) return 1;
  const d1 = new Date(checkIn + 'T12:00:00');
  const d2 = new Date(checkOut + 'T12:00:00');
  const diffTime = Math.abs(d2.getTime() - d1.getTime());
  return Math.ceil(diffTime / (1000 * 60 * 60 * 24)) || 1;
}

async function compressImage(file: File): Promise<string> {
  return new Promise(resolve => {
    const reader = new FileReader();
    reader.onload = e => {
      const img = new Image();
      img.onload = () => {
        const MAX = 900;
        let w = img.width, h = img.height;
        if (w > MAX || h > MAX) {
          if (w > h) {
            h = (h * MAX) / w;
            w = MAX;
          } else {
            w = (w * MAX) / h;
            h = MAX;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        canvas.getContext('2d')!.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', 0.75));
      };
      img.src = e.target!.result as string;
    };
    reader.readAsDataURL(file);
  });
}

function fmtCurrency(amount: number, guestName?: string) {
  const isUSD = guestName?.toUpperCase().includes('(US DOLLARS)');
  const rounded = Math.round(amount || 0);
  return (isUSD ? 'USD$' : 'MX$') + rounded.toLocaleString('es-MX', { minimumFractionDigits: 0, maximumFractionDigits: 0 });
}

const getUnitDisplay = (roomStr: string) => {
  if (!roomStr) return '';
  const parenMatch = roomStr.match(/\(([^)]+)\)/);
  if (parenMatch) return parenMatch[1];
  const numMatch = roomStr.match(/(\d+)\s*$/);
  if (numMatch) return numMatch[1];
  return roomStr;
};

const getReservaStatusColor = (booking: any, todayStr: string) => {
  const isCheckedIn = booking.checked_in || booking.is_checked_in;
  const isCheckedOut = booking.checked_out || booking.is_checked_out;
  
  if (isCheckedOut) {
    return {
      bg: '#f4f4f5', // gray-100 (Salida completada)
      border: '#71717a', // gray-500
      text: '#3f3f46' // gray-700
    };
  }
  if (booking.check_out === todayStr) {
    return {
      bg: '#fef3c7', // amber-100 (Sale hoy pendiente)
      border: '#d97706', // amber-600
      text: '#92400e' // amber-800
    };
  }
  if (isCheckedIn) {
    return {
      bg: '#dbeafe', // blue-100 (En casa)
      border: '#2563eb', // blue-600
      text: '#1e40af' // blue-800
    };
  }
  // Default/Llegan / Future
  return {
    bg: '#d1fae5', // emerald-100 (Llega hoy / Reserva futura)
    border: '#10b981', // emerald-500
    text: '#065f46' // emerald-800
  };
};


// Colorear las barras por canal (como el resto de la app) o por estado de la estancia (en casa, llega, sale, completada).
// Se recuerda en el dispositivo.
type ColorMode = 'canal' | 'estado';
const COLOR_MODE_KEY = 'jaroje_calendar_color_mode';
const LEGEND_CHANNELS: ChannelKey[] = ['booking', 'airbnb', 'expedia', 'directo', 'walkin'];

/** Línea vertical del día de hoy (atraviesa la columna de arriba abajo) */
function TodayLine() {
  return <span aria-hidden className="pointer-events-none absolute inset-y-0 left-1/2 -translate-x-1/2 w-[2px] bg-rose-400/70 z-[2]" />;
}

// ─── COMPONENT ───────────────────────────────────────────────────────────────
export default function CalendarPage() {
  const router = useRouter();
  const todayStr = format(new Date(), 'yyyy-MM-dd');
  // La página solo se pinta en el navegador (AuthGuard la monta tras comprobar el rol), así que se puede leer localStorage aquí
  const [colorMode, setColorModeState] = useState<ColorMode>(() =>
    typeof window !== 'undefined' && localStorage.getItem(COLOR_MODE_KEY) === 'estado' ? 'estado' : 'canal');
  const setColorMode = (mode: ColorMode) => {
    setColorModeState(mode);
    try { localStorage.setItem(COLOR_MODE_KEY, mode); } catch { /* modo privado: solo para esta visita */ }
  };
  const [startDate, setStartDate] = useState(() => {
    if (typeof window !== 'undefined') {
      const saved = sessionStorage.getItem('jaroje_calendar_start_date');
      if (saved) {
        const parsed = new Date(saved);
        if (!isNaN(parsed.getTime())) {
          return parsed;
        }
      }
    }
    const d = subDays(new Date(), 1);
    d.setHours(0, 0, 0, 0);
    return d;
  });
  const [reservas, setReservas] = useState<any[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [selectedReserva, setSelectedReserva] = useState<any | null>(null);
  const [panelRoom, setPanelRoom] = useState<{ room: string; date: Date } | null>(null);
  const [kpiModalType, setKpiModalType] = useState<'encasa' | 'llegan' | 'salen' | null>(null);
  const [accounts, setAccounts] = useState<any[]>([]);
  const [pricingSettings, setPricingSettings] = useState<Record<string, any>>({}); // Multiplicadores por roomId desde Beds24/Supabase

  // Modal Check-In / Detalles states
  const [showCheckInModal, setShowCheckInModal] = useState(false);
  const [paymentMode, setPaymentMode] = useState<'efectivo' | 'tarjeta' | 'transferencia' | null>(null);
  const [paymentAmount, setPaymentAmount] = useState('');
  const [paymentDescription, setPaymentDescription] = useState('');
  const [selectedAccountId, setSelectedAccountId] = useState<string>('');
  const [selectedEnvelope, setSelectedEnvelope] = useState<string>('');
  const [isSplitPayment, setIsSplitPayment] = useState(false);
  const [paymentMode2, setPaymentMode2] = useState<'efectivo' | 'tarjeta' | 'transferencia' | null>(null);
  const [paymentAmount2, setPaymentAmount2] = useState('');
  const [selectedAccountId2, setSelectedAccountId2] = useState<string>('');
  const [selectedEnvelope2, setSelectedEnvelope2] = useState<string>('');
  const [paymentDescription2, setPaymentDescription2] = useState('');
  const [dniPreview, setDniPreview] = useState<string | null>(null);
  const [dniFile, setDniFile] = useState<File | null>(null);
  const [dniUploadLoading, setDniUploadLoading] = useState<boolean>(false);
  const [voucherPreview, setVoucherPreview] = useState<string | null>(null);
  const [voucherFile, setVoucherFile] = useState<File | null>(null);
  const [voucherUploadLoading, setVoucherUploadLoading] = useState<boolean>(false);
  const [checkInSummaryModal, setCheckInSummaryModal] = useState<{ show: boolean; text: string; reservationTitle: string; copied: boolean } | null>(null);
  const [zoomImage, setZoomImage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const fileVoucherRef = useRef<HTMLInputElement>(null);
  const fileVoucherGalleryRef = useRef<HTMLInputElement>(null);

  // Gestos táctiles para deslizar fechas en el calendario
  const touchStartX = useRef<number | null>(null);
  const touchStartY = useRef<number | null>(null);

  // States for editing reservation
  const [editedGuestName, setEditedGuestName] = useState('');
  const [editedPhone, setEditedPhone] = useState('');
  const [editedAdults, setEditedAdults] = useState(1);
  const [editedChildren, setEditedChildren] = useState(0);
  const [editedPrice, setEditedPrice] = useState('');
  const [editedDailyRate, setEditedDailyRate] = useState('');
  const [capacitySettings, setCapacitySettings] = useState<Record<string, any> | null>(null);

  // Capacidad base/máxima por habitación y precio del huésped extra (misma configuración que usa Recepción)
  useEffect(() => {
    supabase.from('settings').select('value').eq('key', 'capacity_settings').maybeSingle().then(({ data }: any) => {
      try {
        if (data?.value) setCapacitySettings(typeof data.value === 'string' ? JSON.parse(data.value) : data.value);
      } catch (e) {
        console.error('Error al parsear capacity_settings:', e);
      }
    });
  }, []);

  // Al cambiar adultos/niños en la edición, suma o resta al total el recargo por huésped extra (500 por noche con el
  // impuesto incluido), igual que Recepción. Solo reservas individuales directas: las de grupo fijan el precio por
  // habitación y las OTAs lo fija el canal. Parte del total que hay en pantalla, así respeta ediciones manuales.
  const adjustEditedPriceForGuests = (newAdults: number, newChildren: number) => {
    if (!selectedReserva || groupBookings.length > 1) return;
    const channel = String(selectedReserva.channel || '').toLowerCase();
    if (['airbnb', 'booking', 'expedia', 'vrbo', 'agoda', 'google'].some(c => channel.includes(c))) return;
    const rules = getCapacityRules(selectedReserva.room, capacitySettings || undefined);
    const prevPax = editedAdults + editedChildren;
    // Dato antiguo con más personas que el máximo de la habitación: no es un cambio real de ocupación
    if (prevPax > rules.max) return;
    const delta = Math.max(0, newAdults + newChildren - rules.base) - Math.max(0, prevPax - rules.base);
    if (delta === 0) return;
    const extraPrice = capacitySettings?.extra_guest_price !== undefined ? Number(capacitySettings.extra_guest_price) : 500;
    const nights = selectedReserva.nights || 1;
    const newPrice = Math.max(0, Math.round(Number(editedPrice || 0) + delta * extraPrice * nights));
    setEditedPrice(String(newPrice));
    setEditedDailyRate(String(Math.round(newPrice / nights)));
  };
  const [editedDeposit, setEditedDeposit] = useState('');
  const [editProof, setEditProof] = useState(EMPTY_PROOF);
  const [editedNotes, setEditedNotes] = useState('');
  const [isSavingChanges, setIsSavingChanges] = useState(false);
  const [isEditingRes, setIsEditingRes] = useState(false);
  const [savingPhoneOnly, setSavingPhoneOnly] = useState(false);
  const [phoneSavedSuccess, setPhoneSavedSuccess] = useState(false);

  const handleSavePhoneOnly = async () => {
    if (!selectedReserva) return;
    setSavingPhoneOnly(true);
    try {
      const rawVal = editedPhone.trim();
      const primaryId = selectedReserva.id;

      // Sincronizar vía API PUT /api/reservas para Beds24
      try {
        await fetch('/api/reservas', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: primaryId,
            phone: rawVal,
            b24BookingId: selectedReserva.b24_booking_id || selectedReserva.booking_id
          })
        });
      } catch (apiErr) {
        console.warn("Error sincronizando teléfono con Beds24 desde calendario:", apiErr);
      }

      // 3. Actualizar estado local
      setSelectedReserva((prev: any) => prev ? { ...prev, guest_phone: rawVal, phone: rawVal, mobile: rawVal } : null);
      setReservas(prev => prev.map(r => r.id === primaryId ? { ...r, guest_phone: rawVal, phone: rawVal, mobile: rawVal } : r));

      setPhoneSavedSuccess(true);
      setTimeout(() => setPhoneSavedSuccess(false), 2500);
    } catch (err: any) {
      console.error("Error guardando teléfono desde calendario:", err);
      alert("Error al guardar teléfono: " + (err.message || 'Error desconocido'));
    } finally {
      setSavingPhoneOnly(false);
    }
  };

  const [abonoPaymentMode, setAbonoPaymentMode] = useState<'efectivo' | 'tarjeta' | 'transferencia' | null>(null);
  const [abonoAccountId, setAbonoAccountId] = useState('');
  const [registerAbonoInFinances, setRegisterAbonoInFinances] = useState(true);

  // States for abono (anticipo)
  const [showAbonoFlow, setShowAbonoFlow] = useState(false);
  const [abonoAmount, setAbonoAmount] = useState('');
  const [abonoVoucher, setAbonoVoucher] = useState<File | null>(null);
  const [abonoFlowPaymentMethod, setAbonoFlowPaymentMethod] = useState<'efectivo' | 'tarjeta' | 'transferencia' | null>(null);
  const [abonoFlowAccountId, setAbonoFlowAccountId] = useState('');
  // Número de sobre (S01-S99), obligatorio cuando el abono es en efectivo
  const [abonoFlowEnvelope, setAbonoFlowEnvelope] = useState('');
  const [abonoFlowLoading, setAbonoFlowLoading] = useState(false);
  const [abonoGrupalMode, setAbonoGrupalMode] = useState(false);

  // States for unlocking price
  const [showPinModal, setShowPinModal] = useState(false);
  const [pinInput, setPinInput] = useState('');
  const [isPriceUnlocked, setIsPriceUnlocked] = useState(false);

  // States for reassigning
  const [isReassigning, setIsReassigning] = useState(false);
  const [targetRoomName, setTargetRoomName] = useState('');
  const [reassignLoading, setReassignLoading] = useState(false);
  const [reassignedPrice, setReassignedPrice] = useState<string>('');
  const [reassignedDailyRate, setReassignedDailyRate] = useState<string>('');
  const [previewBreakdown, setPreviewBreakdown] = useState<any>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [isCategoryChanged, setIsCategoryChanged] = useState(false);
  const [availableRooms, setAvailableRooms] = useState<Record<string, boolean>>({});
  const [loadingAvailability, setLoadingAvailability] = useState(false);
  const [isDailyRateEdited, setIsDailyRateEdited] = useState(false);
  const [typedNights, setTypedNights] = useState<string>('');
  const [showPaymentFlow, setShowPaymentFlow] = useState(false);
  const [userRole, setUserRole] = useState<string | null>(null);

  useEffect(() => {
    if (showPaymentFlow && selectedReserva) {
      const isFuture = selectedReserva.check_in && selectedReserva.check_in > todayStr;
      if (selectedReserva.dni_image && !(userRole === 'recepcion' && isFuture)) {
        setDniPreview(selectedReserva.dni_image);
      } else {
        setDniPreview(null);
      }
    }
  }, [showPaymentFlow, selectedReserva, userRole, todayStr]);



  const fetchData = async (bypassCache = false) => {
    window.dispatchEvent(new Event('refresh-start'));
    setIsLoading(true);
    try {
      const [r, chk, acc, psRes] = await Promise.all([
        fetch(`/api/reservas?bypassCache=${bypassCache ? 'true' : 'false'}&t=` + Date.now()),
        supabase.from('checkins').select('*'),
        supabase.from('accounts').select('*').order('sort_index', { ascending: true }).order('name', { ascending: true }),
        supabase.from('settings').select('value').eq('key', 'pricing_unit_settings').maybeSingle()
      ]);
      const json = await r.json();

      let checkinMap: Record<string, any> = {};
      if (chk.data) {
        chk.data.forEach(c => {
          if (c.reservation_id) {
            checkinMap[String(c.reservation_id).toLowerCase().trim()] = c;
          }
        });
      }

      if (json.success && json.data) {
        const merged = json.data.map((res: any) => {
          const resIdStr = String(res.id).toLowerCase().trim();
          const isChIn = checkinMap[resIdStr]?.status === 'checked_in';
          const isChOut = checkinMap[resIdStr]?.status === 'checked_out';
          const isSettled = isChIn || isChOut;

          const priceVal = Number(res.price_estimate || res.price || 0);
          const isOta = res.channel && CHANNEL_COLLECT_OTAS.some((c: string) => res.channel.toLowerCase().includes(c));
          const depositVal = isSettled 
            ? priceVal 
            : Number(res.deposit || 0);
          const balanceVal = (isOta || isSettled) ? 0 : (res.balance !== undefined ? Number(res.balance) : Math.max(0, priceVal - depositVal));

          return {
            ...res,
            room: res.room_name || res.room || 'Sin asignar',
            checked_in: isChIn,
            checked_out: isChOut,
            dni_image: checkinMap[resIdStr]?.document_url,
            deposit: depositVal,
            balance: balanceVal
          };
        });
        setReservas(merged);
      }
      if (acc.data) {
        setAccounts(acc.data);
      }
      // Cargar multiplicadores de canal desde Supabase (configurados en módulo de Precios)
      if (psRes.data && psRes.data.value) {
        try {
          const parsed = typeof psRes.data.value === 'string' ? JSON.parse(psRes.data.value) : psRes.data.value;
          setPricingSettings(parsed || {});
        } catch (e) {
          console.error('Error al parsear pricing_unit_settings:', e);
        }
      }
    } catch (e) {
      console.error(e);
    } finally {
      setIsLoading(false);
      window.dispatchEvent(new Event('refresh-end'));
    }
  };

  const fetchDataRef = useRef(fetchData);
  fetchDataRef.current = fetchData;

  useEffect(() => {
    fetchData();
    setUserRole(localStorage.getItem('jaroje_role'));

    const handleRefresh = () => {
      fetchDataRef.current(true);
    };
    window.addEventListener('refresh-data', handleRefresh);
    return () => {
      window.removeEventListener('refresh-data', handleRefresh);
    };
  }, []);

  useEffect(() => {
    if (startDate) {
      sessionStorage.setItem('jaroje_calendar_start_date', startDate.toISOString());
    }
  }, [startDate]);

  useEffect(() => {
    if (selectedReserva?.check_in && selectedReserva?.check_out) {
      setTypedNights(String(getNightsBetweenDates(selectedReserva.check_in, selectedReserva.check_out)));
    } else {
      setTypedNights('');
    }
  }, [selectedReserva?.check_in, selectedReserva?.check_out]);

  useEffect(() => {
    if (isReassigning && selectedReserva?.check_in && selectedReserva?.check_out) {
      const fetchReassignAvailability = async () => {
        setLoadingAvailability(true);
        try {
          const res = await fetch(`/api/availability?checkIn=${selectedReserva.check_in}&checkOut=${selectedReserva.check_out}&t=${Date.now()}`);
          const json = await res.json();
          if (json.success && json.inventory) {
            const availMap: Record<string, boolean> = {};
            json.inventory.forEach((cat: any) => {
              cat.units.forEach((u: any) => {
                availMap[String(u.name)] = u.isAvailable;
              });
            });
            setAvailableRooms(availMap);
          }
        } catch (err) {
          console.error("Error al obtener disponibilidad para reasignar:", err);
        } finally {
          setLoadingAvailability(false);
        }
      };
      fetchReassignAvailability();
    }
  }, [isReassigning, selectedReserva]);

  // Efecto para recargar tarifas y detectar cambio de categoría en reasignación
  useEffect(() => {
    if (isReassigning && selectedReserva && targetRoomName) {
      // Las reservas de Airbnb/Booking/Expedia mantienen su precio al cambiar de habitación
      const changed = !keepsOtaPrice(selectedReserva.channel) && !isSameRoomCategory(`${selectedReserva.room || ''} ${selectedReserva.room_name || ''}`, targetRoomName);
      setIsCategoryChanged(changed);
      const resNights = Math.max(1, selectedReserva.nights || (selectedReserva.check_in && selectedReserva.check_out ? Math.round((new Date(selectedReserva.check_out + 'T12:00:00').getTime() - new Date(selectedReserva.check_in + 'T12:00:00').getTime()) / (1000 * 60 * 60 * 24)) : 1));

      if (changed) {
        const fetchPreview = async () => {
          setPreviewLoading(true);
          try {
            const res = await fetch('/api/reservas', {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                id: selectedReserva.id,
                roomName: targetRoomName,
                preview: true
              })
            });
            const data = await res.json();
            if (data.success && data.recalculated_price !== undefined) {
              const daily = data.breakdown?.totalPerNight || Math.round(data.recalculated_price / resNights);
              setReassignedDailyRate(String(daily));
              setReassignedPrice(String(data.recalculated_price));
              setPreviewBreakdown(data.breakdown || null);
            } else {
              const currentTotal = Number(selectedReserva.price_estimate || selectedReserva.price || 0);
              setReassignedDailyRate(String(Math.round(currentTotal / resNights)));
              setReassignedPrice(String(currentTotal));
              setPreviewBreakdown(null);
            }
          } catch (err) {
            console.error("Error al obtener preview de precio:", err);
            const currentTotal = Number(selectedReserva.price_estimate || selectedReserva.price || 0);
            setReassignedDailyRate(String(Math.round(currentTotal / resNights)));
            setReassignedPrice(String(currentTotal));
            setPreviewBreakdown(null);
          } finally {
            setPreviewLoading(false);
          }
        };
        fetchPreview();
      } else {
        setReassignedDailyRate('');
        setReassignedPrice('');
        setPreviewBreakdown(null);
      }
    } else {
      setIsCategoryChanged(false);
      setReassignedDailyRate('');
      setReassignedPrice('');
      setPreviewBreakdown(null);
    }
  }, [targetRoomName, selectedReserva, isReassigning]);

  useEffect(() => {
    if (selectedReserva) {
      setEditedGuestName(selectedReserva.guest_name || '');
      setEditedPhone(selectedReserva.guest_phone || selectedReserva.phone || selectedReserva.mobile || '');
      setEditedAdults(Number(selectedReserva.num_adult || 1));
      setEditedChildren(Number(selectedReserva.num_child || 0));
      const priceEstimate = selectedReserva.price_estimate || 0;
      const nights = selectedReserva.nights || 1;
      setEditedPrice(String(priceEstimate));
      setEditedDailyRate(String(Math.round(priceEstimate / nights)));
      setEditedDeposit(String(selectedReserva.deposit || '0'));
      setEditProof(EMPTY_PROOF);
      setEditedNotes(selectedReserva.notes || '');
      setIsReassigning(false);
      setTargetRoomName('');
      setAbonoPaymentMode(null);
      setAbonoAccountId('');
      setRegisterAbonoInFinances(true);

      setShowAbonoFlow(false);
      setAbonoAmount('');
      setAbonoFlowPaymentMethod(null);
      setAbonoFlowAccountId('');
      setAbonoGrupalMode(false);
      setShowPaymentFlow(false);
      setIsEditingRes(false);
    } else {
      setEditedGuestName('');
      setPaymentAmount('');
      setPaymentAmount2('');
      setPaymentMode2(null);
      setSelectedAccountId2('');
      setPaymentDescription2('');
      setIsSplitPayment(false);
      setEditedPhone('');
      setEditedAdults(1);
      setEditedChildren(0);
      setEditedPrice('');
      setEditedDailyRate('');
      setEditedDeposit('');
      setEditedNotes('');
      setIsReassigning(false);
      setTargetRoomName('');
      setAbonoPaymentMode(null);
      setAbonoAccountId('');
      setRegisterAbonoInFinances(true);

      setShowAbonoFlow(false);
      setAbonoAmount('');
      setAbonoFlowPaymentMethod(null);
      setAbonoFlowAccountId('');
      setAbonoGrupalMode(false);
      setShowPaymentFlow(false);
      setIsEditingRes(false);
    }
  }, [selectedReserva]);

  useEffect(() => {
    if (!abonoPaymentMode) {
      setAbonoAccountId('');
      return;
    }
    const compatible = accounts.filter(acc => {
      const isUSD = selectedReserva?.guest_name?.toUpperCase().includes('(US DOLLARS)');
      if (isUSD) {
        const isUSDAcc = acc.currency?.toUpperCase() === 'USD';
        if (!isUSDAcc) return false;
        
        const name = acc.name.trim().toUpperCase();
        if (abonoPaymentMode === 'efectivo') {
          return name.includes('EFE') || name.includes('CASH') || name.includes('DLL');
        }
        return !name.includes('EFE') && !name.includes('CASH');
      } else {
        const name = acc.name.trim().toUpperCase();
        if (abonoPaymentMode === 'efectivo') {
          return name === 'EFECTIVO';
        }
        if (abonoPaymentMode === 'tarjeta') {
          return name === 'HSBC FISCAL' || name === 'MERCADO PAGO';
        }
        if (abonoPaymentMode === 'transferencia') {
          return acc.group_type === 'BANCOS' || acc.group_type === 'EXTRANJERO';
        }
        return false;
      }
    });

    if (compatible.length > 0) {
      setAbonoAccountId(compatible[0].id);
    } else {
      setAbonoAccountId('');
    }
  }, [abonoPaymentMode, accounts, selectedReserva]);

  useEffect(() => {
    if (!abonoFlowPaymentMethod) {
      setAbonoFlowAccountId('');
      return;
    }
    const compatible = accounts.filter(acc => {
      const isUSD = selectedReserva?.guest_name?.toUpperCase().includes('(US DOLLARS)');
      if (isUSD) {
        const isUSDAcc = acc.currency?.toUpperCase() === 'USD';
        if (!isUSDAcc) return false;
        
        const name = acc.name.trim().toUpperCase();
        if (abonoFlowPaymentMethod === 'efectivo') {
          return name.includes('EFE') || name.includes('CASH') || name.includes('DLL');
        }
        return !name.includes('EFE') && !name.includes('CASH');
      } else {
        const name = acc.name.trim().toUpperCase();
        if (abonoFlowPaymentMethod === 'efectivo') {
          return name === 'EFECTIVO';
        }
        if (abonoFlowPaymentMethod === 'tarjeta') {
          return name === 'HSBC FISCAL' || name === 'MERCADO PAGO';
        }
        if (abonoFlowPaymentMethod === 'transferencia') {
          return acc.group_type === 'BANCOS' || acc.group_type === 'EXTRANJERO';
        }
        return false;
      }
    });

    if (compatible.length > 0) {
      setAbonoFlowAccountId(compatible[0].id);
    } else {
      setAbonoFlowAccountId('');
    }
  }, [abonoFlowPaymentMethod, accounts, selectedReserva]);

  useEffect(() => {
    if (!paymentMode) {
      setSelectedAccountId('');
      return;
    }
    const isUSD = (selectedReserva?.guest_name || '').toUpperCase().includes('(US DOLLARS)');
    const compatible = accounts.filter(acc => {
      if (isUSD) {
        const isUSDAcc = acc.currency?.toUpperCase() === 'USD';
        if (!isUSDAcc) return false;
        
        const name = acc.name.trim().toUpperCase();
        if (paymentMode === 'efectivo') {
          return name.includes('EFE') || name.includes('CASH') || name.includes('DLL');
        }
        return !name.includes('EFE') && !name.includes('CASH');
      } else {
        const name = acc.name.trim().toUpperCase();
        if (paymentMode === 'efectivo') {
          return name === 'EFECTIVO';
        }
        if (paymentMode === 'tarjeta') {
          return name === 'HSBC FISCAL' || name === 'MERCADO PAGO';
        }
        if (paymentMode === 'transferencia') {
          return acc.group_type === 'BANCOS' || acc.group_type === 'EXTRANJERO';
        }
        return false;
      }
    });

    if (compatible.length > 0) {
      if (isUSD && paymentMode === 'efectivo') {
        const efeUsd = compatible.find(a => a.name.trim().toUpperCase() === 'EFE USD') || compatible[0];
        setSelectedAccountId(efeUsd.id);
      } else {
        setSelectedAccountId(compatible[0].id);
      }
    } else {
      if (isUSD && paymentMode === 'efectivo') {
        const fallbackEfe = accounts.find(a => a.name.trim().toUpperCase() === 'EFE USD' || a.name.trim().toUpperCase() === 'EFECTIVO');
        setSelectedAccountId(fallbackEfe?.id || '');
      } else {
        setSelectedAccountId('');
      }
    }
  }, [paymentMode, accounts, selectedReserva]);

  useEffect(() => {
    if (!paymentMode2) {
      setSelectedAccountId2('');
      return;
    }
    const isUSD = (selectedReserva?.guest_name || '').toUpperCase().includes('(US DOLLARS)');
    const compatible = accounts.filter(acc => {
      if (isUSD) {
        const isUSDAcc = acc.currency?.toUpperCase() === 'USD';
        if (!isUSDAcc) return false;
        
        const name = acc.name.trim().toUpperCase();
        if (paymentMode2 === 'efectivo') {
          return name.includes('EFE') || name.includes('CASH') || name.includes('DLL');
        }
        return !name.includes('EFE') && !name.includes('CASH');
      } else {
        const name = acc.name.trim().toUpperCase();
        if (paymentMode2 === 'efectivo') {
          return name === 'EFECTIVO';
        }
        if (paymentMode2 === 'tarjeta') {
          return name === 'HSBC FISCAL' || name === 'MERCADO PAGO';
        }
        if (paymentMode2 === 'transferencia') {
          return acc.group_type === 'BANCOS' || acc.group_type === 'EXTRANJERO';
        }
        return false;
      }
    });

    if (compatible.length > 0) {
      setSelectedAccountId2(compatible[0].id);
    } else {
      setSelectedAccountId2('');
    }
  }, [paymentMode2, accounts, selectedReserva]);

  useEffect(() => {
    if (showCheckInModal && selectedReserva && selectedReserva.id !== 'walkin') {
      const isUSD = (selectedReserva.guest_name || '').toUpperCase().includes('(US DOLLARS)');
      if (isUSD) {
        setPaymentMode('efectivo');
        setIsSplitPayment(false);
      }
      const balanceVal = selectedReserva.balance !== undefined
        ? selectedReserva.balance
        : (selectedReserva.price_estimate || 0) - (selectedReserva.deposit || 0);
      setPaymentAmount(balanceVal > 0 ? String(balanceVal) : '');
    }
  }, [showCheckInModal, selectedReserva]);

  const handleUnlockPrice = async () => {
    if (await verifyAdminPin(pinInput)) {
      setIsPriceUnlocked(true);
      setShowPinModal(false);
      setPinInput('');
    } else {
      alert('PIN Incorrecto');
    }
  };

  const handleDniUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    
    const b64 = await compressImage(file);
    setDniPreview(b64);
    setDniFile(file);

    if (selectedReserva && selectedReserva.checked_in) {
      setDniUploadLoading(true);
      try {
        const newDniUrl = await uploadGuestFile(file, `dni_${selectedReserva.id}`);

        const cleanId = String(selectedReserva.id).toLowerCase().trim();
        const { data: existingCheckin } = await supabase
          .from('checkins')
          .select('reservation_id')
          .eq('reservation_id', cleanId)
          .maybeSingle();

        if (existingCheckin) {
          const { error: updateErr } = await supabase
            .from('checkins')
            .update({ document_url: newDniUrl })
            .eq('reservation_id', cleanId);
          if (updateErr) throw updateErr;
        } else {
          const { error: upsertErr } = await supabase
            .from('checkins')
            .upsert({
              reservation_id: cleanId,
              guest_name: selectedReserva.guest_name,
              room: selectedReserva.room,
              check_in_date: selectedReserva.check_in,
              check_out_date: selectedReserva.check_out,
              status: 'checked_in',
              document_url: newDniUrl
            });
          if (upsertErr) throw upsertErr;
        }

        setSelectedReserva((prev: any) => prev ? { ...prev, dni_image: newDniUrl } : null);
        setReservas(prev => prev.map(r => String(r.id) === String(selectedReserva.id) ? { ...r, dni_image: newDniUrl } : r));
        alert('✅ Identificación guardada con éxito.');
      } catch (err: any) {
        console.error('Error al subir DNI:', err);
        alert('❌ Error al guardar identificación: ' + err.message);
      } finally {
        setDniUploadLoading(false);
      }
    }
  };

  const handleVoucherUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setVoucherUploadLoading(true);
    try {
      const b64 = await compressImage(file);
      setVoucherPreview(b64);
      setVoucherFile(file);
    } catch (err) {
      console.error("Error al procesar voucher:", err);
    } finally {
      setVoucherUploadLoading(false);
    }
  };

  // Dinero nuevo que se está anotando al editar; vacío si el anticipo no sube
  const getEditNewPayments = () => splitDepositIncrease(
    [{ id: String(selectedReserva?.id), before: selectedReserva?.deposit, after: editedDeposit }]
  );

  const handleSaveChanges = async () => {
    if (!selectedReserva) return;
    const newAmount = getEditNewPayments()[String(selectedReserva.id)] || 0;
    if (newAmount > 0 && !isProofComplete(editProof)) {
      alert('⚠️ El anticipo sube: indica el método de pago, la cuenta destino y, con tarjeta o transferencia, adjunta el comprobante.');
      return;
    }
    setIsSavingChanges(true);
    try {
      // Se sube antes de tocar la reserva: si la foto no se guarda, no se cambia nada
      const voucherUrl = newAmount > 0 && editProof.file
        ? await uploadGuestFile(editProof.file, `voucher_anticipo_${selectedReserva.id}`)
        : null;
      const res = await fetch('/api/reservas', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: selectedReserva.id,
          guestName: editedGuestName,
          phone: editedPhone,
          numAdult: editedAdults,
          numChild: editedChildren,
          splitExtraGuestCharge: true,
          price: Number(editedPrice),
          deposit: Number(editedDeposit),
          newPayment: newAmount > 0 ? { amount: newAmount, method: editProof.method } : undefined,
          notes: editedNotes
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Error al guardar los cambios');

      if (newAmount > 0) {
        const financeError = await registerDepositIncome(supabase, {
          amount: newAmount,
          proof: editProof,
          voucherUrl,
          description: `${editedGuestName} (ID: ${selectedReserva.id}) - Hab ${selectedReserva.room} - Anticipo Directo (desde Calendario)`
        });
        if (financeError) alert(`⚠️ Se guardó la reserva, pero el anticipo de $${newAmount} no quedó bien en Finanzas: ${financeError}`);
        setEditProof(EMPTY_PROOF);
      }
      
      setAbonoPaymentMode(null);
      setAbonoAccountId('');
      setRegisterAbonoInFinances(true);
      setIsEditingRes(false);
      
      alert('✅ Cambios guardados con éxito.');
      
      try {
        const emp = getOperatorForLog();
        const employeeNum = emp.employee_num;
        const employeeName = emp.full_name;
        const employeeDept = emp.department;
        
        await fetch('/api/employee-logs', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            employee_num: employeeNum,
            employee_name: employeeName,
            department: employeeDept,
            module: 'recepcion',
            action: 'reserva_modificada',
            room: selectedReserva.room || 'General',
            details: JSON.stringify({
              text: `${editedGuestName} ${selectedReserva.num_adult || 1}/${selectedReserva.num_child || 0} (ID: ${selectedReserva.id}) de la Habitación ${selectedReserva.room || 'General'} - Modificó la reserva desde el Calendario (Pax: ${editedAdults}A/${editedChildren}N, Tel: ${editedPhone}, Total: MX$${editedPrice}, Anticipo: MX$${editedDeposit}).`,
              modificacion: {
                bookingId: selectedReserva.id,
                guestName: editedGuestName,
                phone: editedPhone,
                numAdult: editedAdults,
                numChild: editedChildren,
                price: Number(editedPrice),
                deposit: Number(editedDeposit),
                notes: editedNotes,
                voucherUrl
              }
            })
          })
        });
      } catch (logErr) {
        console.error("Error registrando log de modificación:", logErr);
      }

      setSelectedReserva((prev: any) => ({
        ...prev,
        guest_name: editedGuestName,
        guest_phone: editedPhone,
        num_adult: editedAdults,
        num_child: editedChildren,
        price_estimate: Number(editedPrice),
        deposit: Number(editedDeposit),
        balance: Number(editedPrice) - Number(editedDeposit),
        notes: editedNotes
      }));

      setReservas(prev => prev.map(r => String(r.id) === String(selectedReserva.id) ? {
        ...r,
        guest_name: editedGuestName,
        guest_phone: editedPhone,
        num_adult: editedAdults,
        num_child: editedChildren,
        price_estimate: Number(editedPrice),
        deposit: Number(editedDeposit),
        balance: Number(editedPrice) - Number(editedDeposit),
        notes: editedNotes
      } : r));

      setTimeout(() => {
        fetchData();
      }, 3000);
    } catch (err: any) {
      console.error(err);
      alert(`❌ Error al guardar cambios:\n\n${err.message}`);
    } finally {
      setIsSavingChanges(false);
    }
  };

  // Detectar reservas hermanas del mismo grupo
  const siblingBookings = useMemo(() => {
    if (!selectedReserva) return [];
    return reservas.filter(r => areBookingsInSameGroup(selectedReserva, r));
  }, [selectedReserva, reservas]);

  const groupBookings = useMemo(() => {
    if (!selectedReserva) return [];
    return [selectedReserva, ...siblingBookings];
  }, [selectedReserva, siblingBookings]);

  const isOtaRoom = (r: any) => ['Airbnb', 'Booking.com'].includes(r.channel || '');

  const directGroupBookings = useMemo(() => {
    return groupBookings.filter(r => !isOtaRoom(r));
  }, [groupBookings]);

  const directGroupTotalBalance = useMemo(() => {
    return directGroupBookings.reduce((sum, r) => {
      const bal = r.balance !== undefined ? r.balance : Math.max(0, (r.price_estimate || 0) - (r.deposit || 0));
      return sum + bal;
    }, 0);
  }, [directGroupBookings]);

  useEffect(() => {
    setAbonoFlowEnvelope('');
  }, [abonoFlowPaymentMethod, selectedReserva?.id]);

  const handleRegisterAbono = async () => {
    if (!selectedReserva || !abonoAmount || !abonoFlowPaymentMethod || !abonoFlowAccountId) return;
    if (abonoFlowPaymentMethod === 'efectivo' && !abonoFlowEnvelope) return;
    // Cobro con tarjeta o transferencia: la foto del comprobante es obligatoria
    const needsVoucher = methodRequiresVoucher(abonoFlowPaymentMethod);
    if (needsVoucher && !abonoVoucher) {
      alert('⚠️ Adjunta la foto del voucher / comprobante para registrar el pago.');
      return;
    }
    setAbonoFlowLoading(true);
    try {
      // Se sube antes de tocar la reserva: si la foto no se guarda, no se registra nada
      const voucherUrl = needsVoucher && abonoVoucher
        ? await uploadGuestFile(abonoVoucher, `voucher_anticipo_${selectedReserva.id}`)
        : null;
      const amountNum = Number(abonoAmount);
      const oldDeposit = selectedReserva.deposit || 0;
      const newDeposit = oldDeposit + amountNum;

      const res = await fetch('/api/reservas', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: selectedReserva.id,
          deposit: newDeposit,
          newPayment: { amount: amountNum, method: abonoFlowPaymentMethod },
          addPaymentToDeposit: true
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Error al guardar el anticipo en Beds24');

      const baseDesc = `${selectedReserva.guest_name} (ID: ${selectedReserva.id}) - Hab ${selectedReserva.room} - Anticipo Directo (desde Calendario)`;
      const todayStr = new Date().toLocaleDateString('sv-SE');

      const { error: financeErr } = await supabase.from('finances').insert({
        type: 'ingreso',
        amount: amountNum,
        category: 'Alojamiento',
        description: [abonoFlowPaymentMethod === 'efectivo' ? `${abonoFlowEnvelope} - ` : '', baseDesc, voucherUrl ? ` | Voucher: ${voucherUrl}` : ''].join(''),
        payment_method: abonoFlowPaymentMethod,
        account_id: abonoFlowAccountId,
        date: todayStr
      });

      if (financeErr) {
        console.error("Error al registrar finanzas para anticipo:", financeErr);
        alert(`⚠️ Se guardó el anticipo en Beds24, pero hubo un error al registrar en Finanzas: ${financeErr.message}`);
      } else {
        const matchedAcc = accounts.find(a => a.id === abonoFlowAccountId);
        if (matchedAcc) {
          const newBalance = matchedAcc.balance + amountNum;
          const { error: accErr } = await supabase.from('accounts').update({ balance: newBalance }).eq('id', abonoFlowAccountId);
          if (accErr) {
            console.error("Error al actualizar balance de cuenta para anticipo:", accErr);
          } else {
            setAccounts(prev => prev.map(a => a.id === abonoFlowAccountId ? { ...a, balance: newBalance } : a));
          }
        }
      }

      try {
        const emp = getOperatorForLog();
        const employeeNum = emp.employee_num;
        const employeeName = emp.full_name;
        const employeeDept = emp.department;

        await fetch('/api/employee-logs', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            employee_num: employeeNum,
            employee_name: employeeName,
            department: employeeDept,
            module: 'recepcion',
            action: 'abono_registrado',
            room: selectedReserva.room || 'General',
            details: JSON.stringify({
              text: `${selectedReserva.guest_name} ${selectedReserva.num_adult || 1}/${selectedReserva.num_child || 0} (ID: ${selectedReserva.id}) de la Habitación ${selectedReserva.room || 'General'} - Registró abono directo de MX$${amountNum} (Cuenta: ${abonoFlowAccountId}, Método: ${abonoFlowPaymentMethod}).`,
              abono: {
                bookingId: selectedReserva.id,
                amount: amountNum,
                paymentMethod: abonoFlowPaymentMethod,
                accountId: abonoFlowAccountId,
                voucherUrl
              }
            })
          })
        });
      } catch (logErr) {
        console.error("Error registrando log de abono:", logErr);
      }

      alert('✅ Anticipo registrado exitosamente.');
      setShowAbonoFlow(false);
      setAbonoAmount('');
      setAbonoFlowPaymentMethod(null);
      setAbonoFlowAccountId('');

      setSelectedReserva((prev: any) => ({
        ...prev,
        deposit: newDeposit,
        balance: (prev.price_estimate || 0) - newDeposit
      }));

      setTimeout(() => { fetchData(true); }, 1500);
    } catch (err: any) {
      console.error(err);
      alert(`❌ Error al registrar anticipo:\n\n${err.message}`);
    } finally {
      setAbonoFlowLoading(false);
    }
  };

  // Registrar anticipo grupal proporcional (admin / calendario)
  const handleRegisterAbonoGrupal = async () => {
    if (!selectedReserva || !abonoAmount || !abonoFlowPaymentMethod || !abonoFlowAccountId) return;
    if (abonoFlowPaymentMethod === 'efectivo' && !abonoFlowEnvelope) return;
    if (directGroupBookings.length === 0) return;
    // Cobro con tarjeta o transferencia: la foto del comprobante es obligatoria
    const needsVoucher = methodRequiresVoucher(abonoFlowPaymentMethod);
    if (needsVoucher && !abonoVoucher) {
      alert('⚠️ Adjunta la foto del voucher / comprobante para registrar el pago.');
      return;
    }
    setAbonoFlowLoading(true);
    try {
      // Se sube antes de tocar la reserva: si la foto no se guarda, no se registra nada
      const voucherUrl = needsVoucher && abonoVoucher
        ? await uploadGuestFile(abonoVoucher, `voucher_anticipo_${selectedReserva.id}`)
        : null;
      const totalAmount = Number(abonoAmount);
      const totalBalance = directGroupTotalBalance;
      const todayStr = new Date().toLocaleDateString('sv-SE');
      const emp = getOperatorForLog();
      const employeeNum = emp.employee_num;
      const employeeName = emp.full_name;

      // Reparto proporcional al saldo pendiente de cada habitación (a partes iguales si no hay saldo)
      const amounts = new Map<string, number>(directGroupBookings.map(booking => {
        const bookingBalance = booking.balance !== undefined
          ? booking.balance
          : Math.max(0, (booking.price_estimate || 0) - (booking.deposit || 0));
        const proportion = totalBalance > 0 ? bookingBalance / totalBalance : 1 / directGroupBookings.length;
        return [String(booking.id), Math.max(0, Math.round(totalAmount * proportion * 100) / 100)];
      }));
      // Una sola petición: el servidor verifica en Beds24, guarda y dice qué habitaciones quedaron registradas
      const { saved, failed } = await sendGroupDeposit(selectedReserva.id, abonoFlowPaymentMethod, Array.from(amounts, ([id, amount]) => ({ id, amount })));
      const roomLabel = (bookingId: string) => {
        const booking = directGroupBookings.find(b => String(b.id) === bookingId);
        return `Hab ${(booking && (booking.room)) || bookingId}`;
      };
      const financeFailed: string[] = [];
      let appliedTotal = 0;

      for (const booking of directGroupBookings) {
        const bookingAmount = amounts.get(String(booking.id)) || 0;
        const newDeposit = saved.get(String(booking.id));
        if (newDeposit === undefined || bookingAmount <= 0) continue;

        const groupDesc = `Anticipo Grupal – ${booking.guest_name} (ID: ${booking.id}) Hab ${booking.room}`;
        const { error: financeErr } = await supabase.from('finances').insert({
          type: 'ingreso',
          amount: bookingAmount,
          category: 'Alojamiento',
          description: [abonoFlowPaymentMethod === 'efectivo' ? `${abonoFlowEnvelope} - ` : '', groupDesc, voucherUrl ? ` | Voucher: ${voucherUrl}` : ''].join(''),
          payment_method: abonoFlowPaymentMethod,
          account_id: abonoFlowAccountId,
          date: todayStr
        });
        if (financeErr) financeFailed.push(roomLabel(String(booking.id)));
        else appliedTotal = Math.round((appliedTotal + bookingAmount) * 100) / 100;

        try {
          await fetch('/api/employee-logs', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              employee_num: employeeNum,
              employee_name: employeeName,
              department: emp?.department || 'recepcion',
              module: 'calendario',
              action: 'abono_grupal_registrado',
              room: booking.room || 'General',
              details: JSON.stringify({
                text: `Anticipo grupal de MX$${bookingAmount} aplicado a ${booking.guest_name} Hab ${booking.room} (proporcional del total MX$${totalAmount})`,
                abono: { bookingId: booking.id, amount: bookingAmount, method: abonoFlowPaymentMethod, accountId: abonoFlowAccountId, voucherUrl }
              })
            })
          });
        } catch (e) { console.error('Error log abono grupal:', e); }

        setReservas(prev => prev.map(r => String(r.id) === String(booking.id) ? {
          ...r, deposit: newDeposit, balance: Math.max(0, (r.price_estimate || 0) - newDeposit)
        } : r));
      }

      const matchedAcc = accounts.find(a => a.id === abonoFlowAccountId);
      if (matchedAcc && appliedTotal > 0) {
        const newBalance = matchedAcc.balance + appliedTotal;
        const { error: accErr } = await supabase.from('accounts').update({ balance: newBalance }).eq('id', abonoFlowAccountId);
        if (!accErr) setAccounts(prev => prev.map(a => a.id === abonoFlowAccountId ? { ...a, balance: newBalance } : a));
      }

      const newMainDeposit = saved.get(String(selectedReserva.id));
      if (newMainDeposit !== undefined) {
        setSelectedReserva((prev: any) => ({ ...prev, deposit: newMainDeposit, balance: Math.max(0, (prev.price_estimate || 0) - newMainDeposit) }));
      }

      setShowAbonoFlow(false);
      setAbonoGrupalMode(false);
      setAbonoAmount('');
      setAbonoFlowPaymentMethod(null);
      setAbonoFlowAccountId('');
      alert(groupDepositWarning(appliedTotal, totalAmount, failed.map(roomLabel), financeFailed)
        || `✅ Anticipo grupal distribuido en ${directGroupBookings.length} habitaciones.`);
      setTimeout(() => { fetchData(true); }, 1500);
    } catch (err: any) {
      console.error(err);
      alert(`❌ Error al registrar anticipo grupal:\n\n${err.message}`);
    } finally {
      setAbonoFlowLoading(false);
    }
  };

  const handleReassignRoom = async () => {
    if (getRole() !== 'admin') {
      alert('⚠️ Sólo los administradores pueden reasignar habitaciones.');
      return;
    }
    if (!selectedReserva || !targetRoomName) return;
    
    const oldPVal = Number(selectedReserva.price_estimate || selectedReserva.price || 0);
    const oldP = oldPVal.toLocaleString('es-MX');
    
    const resNights = Math.max(1, selectedReserva.nights || (selectedReserva.check_in && selectedReserva.check_out ? Math.round((new Date(selectedReserva.check_out + 'T12:00:00').getTime() - new Date(selectedReserva.check_in + 'T12:00:00').getTime()) / (1000 * 60 * 60 * 24)) : 1));
    const finalPrice = isCategoryChanged && reassignedPrice !== '' 
      ? Number(reassignedPrice) 
      : (isCategoryChanged && reassignedDailyRate !== '' ? Math.round(Number(reassignedDailyRate) * resNights) : oldPVal);
    const price_changed = finalPrice !== oldPVal;
    const old_price = oldPVal;
    const recalculated_price = finalPrice;

    if (!confirm(`¿Confirmas reasignar la reserva de ${selectedReserva.guest_name || ''} a la Habitación ${targetRoomName}?`)) {
      return;
    }

    setReassignLoading(true);
    try {
      const res = await fetch('/api/reservas', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: selectedReserva.id,
          roomName: targetRoomName,
          ...(keepsOtaPrice(selectedReserva.channel) ? {} : { price: finalPrice })
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Error al reasignar la habitación');

      if (isCategoryChanged) {
        const finalPriceFmt = finalPrice.toLocaleString('es-MX');
        alert(`✅ Habitación reasignada exitosamente a la ${targetRoomName}.\nLa tarifa se actualizó a MX$${finalPriceFmt} debido al cambio de categoría.`);
      } else {
        alert(`✅ Habitación reasignada exitosamente a la ${targetRoomName}. La tarifa original de MX$${oldP} se mantuvo sin cambios.`);
      }

      try {
        const emp = getOperatorForLog();
        const employeeNum = emp.employee_num;
        const employeeName = emp.full_name;
        const employeeDept = emp.department;
        
        await fetch('/api/employee-logs', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            employee_num: employeeNum,
            employee_name: employeeName,
            department: employeeDept,
            module: 'recepcion',
            action: 'reasignacion_habitacion',
            room: targetRoomName,
            details: JSON.stringify({
              text: `${selectedReserva.guest_name} ${selectedReserva.num_adult || 1}/${selectedReserva.num_child || 0} (ID: ${selectedReserva.id}) de la Habitación ${selectedReserva.room || 'Sin asignar'} - Reasignó la habitación a ${targetRoomName} desde el Calendario.${price_changed ? ` Tarifa actualizada: $${old_price} → $${recalculated_price}` : ''}`,
              reasignacion: {
                bookingId: selectedReserva.id,
                guestName: selectedReserva.guest_name,
                fromRoom: selectedReserva.room || 'Sin asignar',
                toRoom: targetRoomName,
                oldPrice: old_price || undefined,
                newPrice: price_changed ? recalculated_price : undefined
              }
            })
          })
        });
      } catch (logErr) {
        console.error("Error registrando log de reasignación:", logErr);
      }

      setIsReassigning(false);
      setTargetRoomName('');
      
      const updatedRoomName = data.room_name || `Habitación ${targetRoomName}`;
      const priceUpdate: any = { room: updatedRoomName, room_name: updatedRoomName };
      if (price_changed) {
        priceUpdate.price_estimate = recalculated_price;
        priceUpdate.balance = recalculated_price - (selectedReserva.deposit || 0);
      }
      setSelectedReserva((prev: any) => ({ ...prev, ...priceUpdate }));
      setReservas(prev => prev.map(r => String(r.id) === String(selectedReserva.id) ? { ...r, ...priceUpdate } : r));
      
      setTimeout(() => {
        fetchData();
      }, 3000);
    } catch (err: any) {
      console.error(err);
      alert(`❌ Error al reasignar habitación:\n\n${err.message}`);
    } finally {
      setReassignLoading(false);
    }
  };

  const processCheckIn = async () => {
    if (!selectedReserva) return;

    setSubmitting(true);

    const emp = getOperatorForLog();
    const operatorName = emp ? `${emp.full_name} (${emp.employee_num})` : 'Calendario';

    const registerSingleDirectPayment = async (
      resId: string | number,
      roomName: string,
      mode: string,
      amount: number,
      accountId: string,
      paymentDesc: string,
      baseDesc: string
    ) => {
      const cleanAmountNum = Number(amount) || 0;
      if (cleanAmountNum <= 0) return null;

      const isUSD = (selectedReserva?.guest_name || '').toUpperCase().includes('(US DOLLARS)') || (typeof baseDesc === 'string' && baseDesc.toUpperCase().includes('(US DOLLARS)'));
      const usdProcessFee = (isUSD && mode === 'efectivo') ? Math.round(cleanAmountNum * 0.05 * 100) / 100 : 0;
      const totalReceived = cleanAmountNum + usdProcessFee;

      let targetAccountId = accountId;
      if (isUSD && mode === 'efectivo') {
        const efeUsd = accounts.find(a => a.name.trim().toUpperCase() === 'EFE USD') || accounts.find(a => a.currency?.toUpperCase() === 'USD' && (a.name.includes('EFE') || a.name.includes('CASH')));
        if (efeUsd) targetAccountId = efeUsd.id;
      }

      const safeDateStr = todayStr || new Date().toLocaleDateString('sv-SE');
      const matchedAccName = accounts.find(a => a.id === targetAccountId)?.name || 'Desconocido';
      const effectivePaymentDesc = (mode === 'efectivo' && selectedEnvelope)
        ? [selectedEnvelope, paymentDesc].filter(Boolean).join(' - ')
        : paymentDesc;
      
      const { data: insertedRows, error: insertErr } = await supabase.from('finances').insert({
        type: 'ingreso',
        amount: cleanAmountNum,
        category: 'Check In',
        description: effectivePaymentDesc ? `${effectivePaymentDesc} - ${baseDesc} [Pending Sync: B24]` : `${baseDesc} [Pending Sync: B24]`,
        payment_method: mode,
        account_id: targetAccountId || null,
        date: safeDateStr
      }).select();

      if (insertErr) {
        console.error("Error al registrar cobro:", insertErr);
        alert(`⚠️ Error al registrar el cobro en Finanzas para la Habitación ${roomName}: ${insertErr.message}`);
        return null;
      }

      const insertedRecordId = insertedRows?.[0]?.id;

      if (usdProcessFee > 0) {
        const feeDesc = `${selectedReserva.guest_name || 'Huésped'} (ID: ${resId}) - Hab ${roomName} - Process Fee 5% Efectivo USD (Sobre: ${selectedEnvelope || 'Efectivo USD'}) (Operado por: ${operatorName})`;
        const { error: feeErr } = await supabase.from('finances').insert({
          type: 'ingreso',
          amount: usdProcessFee,
          category: 'Comisión de Procesamiento',
          description: feeDesc,
          payment_method: 'efectivo',
          account_id: targetAccountId || null,
          date: safeDateStr
        });
        if (feeErr) {
          console.error("Error al registrar Process Fee USD en Finanzas (calendario):", feeErr);
        }
      }

      if (targetAccountId) {
        const matchedAcc = accounts.find(a => a.id === targetAccountId);
        if (matchedAcc) {
          const newBalance = matchedAcc.balance + totalReceived;
          await supabase.from('accounts').update({ balance: newBalance }).eq('id', targetAccountId);
        }
      }

      let syncedSuccess = false;
      try {
        const b24PayRes = await fetch('/api/reservas/payment', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            bookId: resId,
            amount: cleanAmountNum,
            paymentMethod: mode,
            employeeNum: emp?.employee_num || null,
            description: paymentDesc || null
          })
        });
        const payData = await b24PayRes.json();
        if (b24PayRes.ok && payData.success) {
          syncedSuccess = true;
        } else {
          console.error("Fallo de sincronización Beds24 de pago:", payData.error || 'Error desconocido');
          alert(`⚠️ Sincronización Beds24 incompleta para Hab ${roomName}:\nSupabase se actualizó, pero Beds24 no pudo registrar el pago.\nDetalle: ${payData.error || 'Error desconocido'}.`);
        }
      } catch (payErr: any) {
        console.error("Fallo de conexión al sincronizar pago con Beds24:", payErr);
        alert(`⚠️ Error de Red / Conexión Beds24 para Hab ${roomName}:\nSupabase se actualizó, pero falló el envío a Beds24.\nDetalle: ${payErr.message || payErr}.`);
      }

      if (syncedSuccess && insertedRecordId) {
        await supabase.from('finances').update({
          description: effectivePaymentDesc ? `${effectivePaymentDesc} - ${baseDesc} [Synced: B24]` : `${baseDesc} [Synced: B24]`
        }).eq('id', insertedRecordId);
      }

      if (emp) {
        const logDetails = usdProcessFee > 0
          ? `${selectedReserva.guest_name || 'Huésped'} (ID: ${resId}) de la Habitación ${roomName} - Recibió cobro Check-in USD en efectivo: $${cleanAmountNum} USD + $${usdProcessFee} USD (Process Fee 5%) = Total $${totalReceived} USD (Depositado en sobre: ${selectedEnvelope || matchedAccName}).`
          : `${selectedReserva.guest_name || 'Huésped'} (ID: ${resId}) de la Habitación ${roomName} - Recibió pago de $${cleanAmountNum} vía ${mode} (Depositado en sobre: ${matchedAccName}).`;

        await fetch('/api/employee-logs', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            employee_num: emp.employee_num,
            employee_name: emp.full_name,
            department: emp.department,
            module: 'recepcion',
            action: 'payment_received',
            room: roomName,
            details: logDetails
          })
        });
      }

      return insertedRecordId;
    };

    let finalDniUrl = null;
    if (dniFile) {
      try {
        finalDniUrl = await uploadGuestFile(dniFile, `dni_${selectedReserva.id}`);
      } catch (dErr) {
        console.error('Error al subir DNI en calendario:', dErr);
      }
    }

    let finalVoucherUrl = null;
    if (voucherFile) {
      try {
        finalVoucherUrl = await uploadGuestFile(voucherFile, `voucher_${selectedReserva.id}`);
      } catch (vErr) {
        console.error('Error al subir voucher en calendario:', vErr);
      }
    }

    const resChannel = (selectedReserva.channel || '').toLowerCase();
    const isOta = resChannel.includes('booking') || resChannel.includes('expedia') || resChannel.includes('airbnb') || resChannel.includes('agoda');
    const cleanDigits = (editedPhone || '').replace(/\D/g, '');
    if (isOta && (cleanDigits.length < 8 || editedPhone.includes('@') || cleanDigits.startsWith('0000'))) {
      alert(`🚨 TELÉFONO OBLIGATORIO:\nEsta reserva proviene de ${selectedReserva.channel || 'Booking / Expedia'}.\nEs estrictamente obligatorio registrar el número de WhatsApp del huésped para enviarle las plantillas de bienvenida, claves de acceso y portal digital.`);
      setSubmitting(false);
      return;
    }

    const trimmedPhone = editedPhone.trim();
    if (trimmedPhone && selectedReserva) {
      try {
        fetch('/api/reservas', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: selectedReserva.id,
            phone: trimmedPhone,
            b24BookingId: selectedReserva.b24_booking_id || selectedReserva.booking_id
          })
        }).catch(e => console.warn("Error sync phone Beds24:", e));

        setSelectedReserva((prev: any) => prev ? { ...prev, guest_phone: trimmedPhone, phone: trimmedPhone, mobile: trimmedPhone } : null);
        setReservas(prev => prev.map(r => r.id === selectedReserva.id ? { ...r, guest_phone: trimmedPhone, phone: trimmedPhone, mobile: trimmedPhone } : r));
      } catch (phErr) {
        console.warn("Error updating guest_phone during check-in in calendario:", phErr);
      }
    }

    const { error: upsertErr } = await supabase.from('checkins').upsert({
      reservation_id: String(selectedReserva.id).toLowerCase().trim(),
      guest_name: selectedReserva.guest_name,
      room: selectedReserva.room,
      check_in_date: selectedReserva.check_in,
      check_out_date: selectedReserva.check_out,
      status: 'checked_in',
      checked_in_by: operatorName,
      document_url: finalDniUrl || selectedReserva.dni_image || null
    }, { onConflict: 'reservation_id' });

    if (upsertErr) {
      console.error("Supabase Checkin Error:", upsertErr);
      alert("Fallo al guardar el Check-In en la base de datos: " + upsertErr.message);
      setSubmitting(false);
      return;
    }

    // Enviar plantilla de bienvenida WhatsApp en segundo plano
    const calPhone = trimmedPhone || selectedReserva.phone || selectedReserva.mobile || selectedReserva.guest_phone || (selectedReserva as any).guestPhone || '';
    fetch('/api/whatsapp/send-template', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        template: 'bienvenida_checkin',
        booking: {
          ...selectedReserva,
          id: selectedReserva.id,
          guest_name: selectedReserva.guest_name || 'Huésped',
          phone: calPhone,
          is_checked_in: true
        }
      })
    }).catch(err => console.error("Error al enviar WhatsApp bienvenida_checkin:", err));

    setReservas(prev => prev.map(r => r.id === selectedReserva.id ? { ...r, checked_in: true, dni_image: finalDniUrl || undefined } : r));

    if (emp) {
      await fetch('/api/employee-logs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          employee_num: emp.employee_num,
          employee_name: emp.full_name,
          department: emp.department,
          module: 'recepcion',
          action: 'check_in',
          room: selectedReserva.room,
          details: `${selectedReserva.guest_name || 'Huésped'} ${selectedReserva.num_adult || 1}/${selectedReserva.num_child || 0} (ID: ${selectedReserva.id}) de la Habitación ${selectedReserva.room} - Registró Check-In.`
        })
      });
    }

    const channel = selectedReserva.channel || '';
    const isOtaAutomated = ['Airbnb', 'Booking.com'].includes(channel);

    if (isOtaAutomated && (!paymentAmount || Number(paymentAmount) === 0)) {
      let netAcc = null;
      let commAcc = null;

      if (channel === 'Airbnb') {
        netAcc = findOtaNetAccount(accounts);
        commAcc = accounts.find(a => {
          const name = (a.name || '').toUpperCase();
          return (name.includes('COMISIO') || name.includes('COMISIÓ')) && name.includes('AIRBNB');
        });
      } else if (channel === 'Booking.com') {
        netAcc = findOtaNetAccount(accounts);
        commAcc = accounts.find(a => {
          const name = (a.name || '').toUpperCase();
          return (name.includes('COMISIO') || name.includes('COMISIÓ')) && name.includes('BOOKING');
        });
      }

      let netRevenue = selectedReserva.expected_payout || 0;
      let commission = selectedReserva.host_fee || 0;
      let taxesRetained = 0;

      if (netRevenue === 0 && commission === 0) {
        const otaSplit = computeOtaSplit(
          Number(selectedReserva.price_estimate || selectedReserva.price || 0),
          channel,
          selectedReserva.room,
          selectedReserva.check_in,
          selectedReserva.check_out,
          undefined,
          Number(selectedReserva.num_adult || 1),
          Number(selectedReserva.num_child || 0),
          Number(selectedReserva.rawDeposit || selectedReserva.deposit || 0)
        );
        netRevenue = otaSplit.netRevenue;
        commission = otaSplit.commission;
        taxesRetained = otaSplit.taxesRetained || 0;
      } else {
        const totalEstimate = selectedReserva.price_estimate || 0;
        taxesRetained = channel === 'Airbnb' ? Math.max(0, totalEstimate - netRevenue - commission) : 0;
      }

      const baseDesc = `${selectedReserva.guest_name || 'Huésped'} (ID: ${selectedReserva.id}) - Hab ${selectedReserva.room} - Cobro Check-in Automático (${channel}) (Operado por: ${operatorName})`;

      let netRecordId = null;
      const netDesc = `${baseDesc} | Ingreso Neto`;

      if (netRevenue > 0) {
        const { data: netRows } = await supabase.from('finances').insert({
          type: 'ingreso',
          amount: netRevenue,
          category: 'Check In',
          description: `${netDesc} [Pending Sync: B24]`,
          payment_method: 'transferencia',
          account_id: netAcc?.id || null,
          date: todayStr
        }).select();

        netRecordId = netRows?.[0]?.id;

        if (netAcc) {
          await addToAccountBalance(supabase, netAcc.id, netRevenue);
        }
      }

      if (commission > 0) {
        const commDesc = `${selectedReserva.guest_name || 'Huésped'} (ID: ${selectedReserva.id}) - Hab ${selectedReserva.room} - Comisión ${channel}`;
        await supabase.from('finances').insert({
          type: 'gasto',
          amount: commission,
          category: 'Comisiones',
          description: commDesc,
          payment_method: 'transferencia',
          account_id: commAcc?.id || null,
          date: todayStr
        });

        if (commAcc) {
          await addToAccountBalance(supabase, commAcc.id, commission);
        }
      }

      const totalAmount = netRevenue + commission + taxesRetained;
      const isChannelCollect = channel === 'Airbnb' || (channel === 'Booking.com' && (selectedReserva.deposit || 0) > 0);
      let syncedSuccess = false;
      try {
        const b24PayRes = await fetch('/api/reservas/payment', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            bookId: selectedReserva.id,
            amount: isChannelCollect ? commission : totalAmount,
            paymentMethod: 'transferencia',
            employeeNum: emp?.employee_num || null,
            description: `Cobro Check-in Automático ${channel}`
          })
        });
        const payData = await b24PayRes.json();
        if (b24PayRes.ok && payData.success) {
          syncedSuccess = true;
        }
      } catch (payErr) {
        console.error("Fallo de conexión al sincronizar pago con Beds24:", payErr);
      }

      if (syncedSuccess && netRecordId) {
        await supabase.from('finances').update({
          description: `${netDesc} [Synced: B24]`
        }).eq('id', netRecordId);
      }

      if (emp) {
        const matchedAccName = netAcc?.name || 'Desconocido';
        if (netRevenue > 0) {
          await fetch('/api/employee-logs', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              employee_num: emp.employee_num,
              employee_name: emp.full_name,
              department: emp.department,
              module: 'recepcion',
              action: 'payment_received',
              room: selectedReserva.room,
              details: JSON.stringify({
                text: `${selectedReserva.guest_name || 'Huésped'} ${selectedReserva.num_adult || 1}/${selectedReserva.num_child || 0} (ID: ${selectedReserva.id}) de la Habitación ${selectedReserva.room} - Recibió pago neto OTA (${channel})`,
                finance: {
                  type: 'ingreso',
                  amount: netRevenue,
                  category: 'Check In',
                  account: matchedAccName,
                  description: `${selectedReserva.guest_name || 'Huésped'} (ID: ${selectedReserva.id}) - Hab ${selectedReserva.room} - Ingreso Neto OTA (${channel})`
                }
              })
            })
          });
        }

        if (commission > 0) {
          const commAccName = commAcc?.name || 'COMISIÓN AIRBNB';
          await fetch('/api/employee-logs', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              employee_num: emp.employee_num,
              employee_name: emp.full_name,
              department: emp.department,
              module: 'recepcion',
              action: 'payment_received',
              room: selectedReserva.room,
              details: JSON.stringify({
                text: `${selectedReserva.guest_name || 'Huésped'} (ID: ${selectedReserva.id}) de la Habitación ${selectedReserva.room} - Egreso de Comisión OTA (${channel})`,
                finance: {
                  type: 'gasto',
                  amount: commission,
                  category: 'Comisiones',
                  account: commAccName,
                  description: `${selectedReserva.guest_name || 'Huésped'} (ID: ${selectedReserva.id}) - Hab ${selectedReserva.room} - Comisión Egreso OTA (${channel})`
                }
              })
            })
          });
        }
      }
    } else if (isSplitPayment) {
      const amt1 = Number(paymentAmount) || 0;
      const amt2 = Number(paymentAmount2) || 0;

      if (amt1 > 0) {
        const baseDesc1 = `${selectedReserva.guest_name || 'Huésped'} (ID: ${selectedReserva.id}) - Hab ${selectedReserva.room} - Cobro Check-in (Parte 1/2: ${paymentMode}) (Operado por: ${operatorName})`;
        await registerSingleDirectPayment(
          selectedReserva.id,
          selectedReserva.room,
          paymentMode!,
          amt1,
          selectedAccountId,
          paymentDescription,
          baseDesc1
        );
      }

      if (amt2 > 0) {
        const baseDesc2 = `${selectedReserva.guest_name || 'Huésped'} (ID: ${selectedReserva.id}) - Hab ${selectedReserva.room} - Cobro Check-in (Parte 2/2: ${paymentMode2}) (Operado por: ${operatorName})`;
        await registerSingleDirectPayment(
          selectedReserva.id,
          selectedReserva.room,
          paymentMode2!,
          amt2,
          selectedAccountId2,
          paymentDescription2,
          baseDesc2
        );
      }
    } else if (paymentMode && paymentAmount) {
      const amountNum = Number(paymentAmount);
      const baseDesc = `${selectedReserva.guest_name || 'Huésped'} (ID: ${selectedReserva.id}) - Hab ${selectedReserva.room} - Cobro Check-in (Operado por: ${operatorName})`;

      // ── OTA Commission Split ──────────────────────────────────────────
      const otaSplit = computeOtaSplit(
        amountNum,
        selectedReserva.channel || '',
        selectedReserva.room,
        selectedReserva.check_in,
        selectedReserva.check_out,
        undefined,
        Number(selectedReserva.num_adult || 1),
        Number(selectedReserva.num_child || 0)
      );

      if (otaSplit.isOTA) {
        // 1. Ingreso neto para el negocio (sin comisión OTA)
        const netDesc = `${baseDesc} | Ingreso Neto (sin comisión ${otaSplit.channelLabel})`;
        const safeDateStr = todayStr || new Date().toLocaleDateString('sv-SE');
        const cleanNetRevenue = Number(otaSplit.netRevenue) || 0;
        const cleanCommission = Number(otaSplit.commission) || 0;

        const { data: netRows, error: netErr } = await supabase.from('finances').insert({
          type: 'ingreso',
          amount: isNaN(cleanNetRevenue) ? 0 : cleanNetRevenue,
          category: 'Check In',
          description: paymentDescription ? `${paymentDescription} - ${netDesc} [Pending Sync: B24]` : `${netDesc} [Pending Sync: B24]`,
          payment_method: 'transferencia',
          account_id: selectedAccountId || null,
          date: safeDateStr
        }).select();

        if (netErr) {
          console.error("Error al registrar ingreso neto OTA:", netErr);
          alert(`⚠️ Error al registrar el ingreso neto en Finanzas: ${netErr.message}`);
        } else {
          const netRecordId = netRows?.[0]?.id;

          if (selectedAccountId) {
            const matchedAcc = accounts.find(a => a.id === selectedAccountId);
            if (matchedAcc) {
              const newBalance = matchedAcc.balance + cleanNetRevenue;
              await supabase.from('accounts').update({ balance: newBalance }).eq('id', selectedAccountId);
            }
          }

          // 2. Egreso de comisión OTA
          const commissionAcc = accounts.find(a =>
            (a.name || '').toUpperCase().replace(/\s+/g, ' ').includes(otaSplit.channelLabel.toUpperCase().replace('.COM', '').replace('.', '').trim())
          );

          if (cleanCommission > 0) {
            const { error: commErr } = await supabase.from('finances').insert({
              type: 'gasto',
              amount: isNaN(cleanCommission) ? 0 : cleanCommission,
              category: 'Comisiones',
              description: `${selectedReserva.guest_name || 'Huésped'} (ID: ${selectedReserva.id}) - Hab ${selectedReserva.room} - Comisión ${otaSplit.channelLabel}`,
              payment_method: 'transferencia',
              account_id: commissionAcc?.id || null,
              date: safeDateStr
            });

            if (commErr) {
              console.error("Error al registrar egreso comisión OTA:", commErr);
              alert(`⚠️ Error al registrar la comisión en Finanzas: ${commErr.message}`);
            } else if (commissionAcc) {
              const newCommBalance = commissionAcc.balance + cleanCommission;
              await supabase.from('accounts').update({ balance: newCommBalance }).eq('id', commissionAcc.id);
            }
          }

          let syncedSuccess = false;
          try {
            const b24PayRes = await fetch('/api/reservas/payment', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                bookId: selectedReserva.id,
                amount: amountNum,
                paymentMethod: paymentMode,
                employeeNum: emp?.employee_num || null,
                description: paymentDescription || null
              })
            });
            const payData = await b24PayRes.json();
            if (b24PayRes.ok && payData.success) {
              syncedSuccess = true;
            } else {
              console.error("Fallo de sincronización Beds24 de pago:", payData.error || 'Error desconocido');
              alert(`⚠️ Sincronización Beds24 incompleta:\nEl cobro local se registró con éxito en Supabase, pero Beds24 no pudo procesar el pago.\nDetalle: ${payData.error || 'Error desconocido'}.\nPodrás reintentar la conciliación desde el panel de Finanzas.`);
            }
          } catch (payErr: any) {
            console.error("Fallo de conexión al sincronizar pago con Beds24:", payErr);
            alert(`⚠️ Error de Red / Conexión Beds24:\nEl cobro local se registró correctamente en Supabase, pero falló el envío a Beds24 debido a problemas de red.\nDetalle: ${payErr.message || payErr}.\nPodrás reintentar la conciliación desde el panel de Finanzas.`);
          }

          if (syncedSuccess && netRecordId) {
            await supabase.from('finances').update({
              description: paymentDescription ? `${paymentDescription} - ${netDesc} [Synced: B24]` : `${netDesc} [Synced: B24]`
            }).eq('id', netRecordId);
          }
        }

        if (emp) {
          const matchedAccName = accounts.find(a => a.id === selectedAccountId)?.name || 'Desconocido';
          if (otaSplit.netRevenue > 0) {
            await fetch('/api/employee-logs', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                employee_num: emp.employee_num,
                employee_name: emp.full_name,
                department: emp.department,
                module: 'recepcion',
                action: 'payment_received',
                room: selectedReserva.room,
                details: JSON.stringify({
                  text: `${selectedReserva.guest_name || 'Huésped'} ${selectedReserva.num_adult || 1}/${selectedReserva.num_child || 0} (ID: ${selectedReserva.id}) de la Habitación ${selectedReserva.room} - Recibió pago neto OTA (${otaSplit.channelLabel})`,
                  finance: {
                    type: 'ingreso',
                    amount: otaSplit.netRevenue,
                    category: 'Check In',
                    account: matchedAccName,
                    description: `${selectedReserva.guest_name || 'Huésped'} (ID: ${selectedReserva.id}) - Hab ${selectedReserva.room} - Ingreso Neto OTA (${otaSplit.channelLabel})`
                  }
                })
              })
            });
          }

          if (otaSplit.commission > 0) {
            const commissionAcc = accounts.find(a =>
              (a.name || '').toUpperCase().replace(/\s+/g, ' ').includes(otaSplit.channelLabel.toUpperCase().replace('.COM', '').replace('.', '').trim())
            );
            const commAccName = commissionAcc?.name || 'COMISIÓN AIRBNB';
            await fetch('/api/employee-logs', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                employee_num: emp.employee_num,
                employee_name: emp.full_name,
                department: emp.department,
                module: 'recepcion',
                action: 'payment_received',
                room: selectedReserva.room,
                details: JSON.stringify({
                  text: `${selectedReserva.guest_name || 'Huésped'} (ID: ${selectedReserva.id}) de la Habitación ${selectedReserva.room} - Egreso de Comisión OTA (${otaSplit.channelLabel})`,
                  finance: {
                    type: 'gasto',
                    amount: otaSplit.commission,
                    category: 'Comisiones',
                    account: commAccName,
                    description: `${selectedReserva.guest_name || 'Huésped'} (ID: ${selectedReserva.id}) - Hab ${selectedReserva.room} - Comisión Egreso OTA (${otaSplit.channelLabel})`
                  }
                })
              })
            });
          }
        }

      } else {
        // ── Reserva DIRECTA (sin OTA) ─────────────────────────────────────
        const safeDateStr = todayStr || new Date().toLocaleDateString('sv-SE');
        const cleanAmountNum = Number(amountNum) || 0;
        const isUSD = (selectedReserva?.guest_name || '').toUpperCase().includes('(US DOLLARS)');
        const usdProcessFee = (isUSD && paymentMode === 'efectivo') ? Math.round(cleanAmountNum * 0.05 * 100) / 100 : 0;
        const totalReceived = cleanAmountNum + usdProcessFee;

        let targetAccountId = selectedAccountId;
        if (isUSD && paymentMode === 'efectivo') {
          const efeUsd = accounts.find(a => a.name.trim().toUpperCase() === 'EFE USD') || accounts.find(a => a.currency?.toUpperCase() === 'USD' && (a.name.includes('EFE') || a.name.includes('CASH')));
          if (efeUsd) targetAccountId = efeUsd.id;
        }

        const effectivePaymentDesc = (paymentMode === 'efectivo' && selectedEnvelope)
          ? [selectedEnvelope, paymentDescription].filter(Boolean).join(' - ')
          : paymentDescription;

        const { data: insertedRows, error: insertErr } = await supabase.from('finances').insert({
          type: 'ingreso',
          amount: isNaN(cleanAmountNum) ? 0 : cleanAmountNum,
          category: 'Check In',
          description: effectivePaymentDesc ? `${effectivePaymentDesc} - ${baseDesc} [Pending Sync: B24]` : `${baseDesc} [Pending Sync: B24]`,
          payment_method: paymentMode,
          account_id: targetAccountId || null,
          date: safeDateStr
        }).select();

        if (insertErr) {
          console.error("Error al registrar ingreso Reserva Directa:", insertErr);
          alert(`⚠️ Error al registrar el cobro en Finanzas: ${insertErr.message}`);
        } else {
          const insertedRecordId = insertedRows?.[0]?.id;

          if (usdProcessFee > 0) {
            const feeDesc = `${selectedReserva.guest_name || 'Huésped'} (ID: ${selectedReserva.id}) - Hab ${selectedReserva.room} - Process Fee 5% Efectivo USD (Sobre: ${selectedEnvelope || 'Efectivo USD'}) (Operado por: ${operatorName})`;
            const { error: feeErr } = await supabase.from('finances').insert({
              type: 'ingreso',
              amount: usdProcessFee,
              category: 'Comisión de Procesamiento',
              description: feeDesc,
              payment_method: 'efectivo',
              account_id: targetAccountId || null,
              date: safeDateStr
            });
            if (feeErr) {
              console.error("Error al registrar Process Fee USD en Finanzas (calendario):", feeErr);
            }
          }

          if (targetAccountId) {
            const matchedAcc = accounts.find(a => a.id === targetAccountId);
            if (matchedAcc) {
              const newBalance = matchedAcc.balance + totalReceived;
              await supabase.from('accounts').update({ balance: newBalance }).eq('id', targetAccountId);
              setAccounts(prev => prev.map(a => a.id === targetAccountId ? { ...a, balance: newBalance } : a));
            }
          }

          let syncedSuccess = false;
          try {
            const b24PayRes = await fetch('/api/reservas/payment', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                bookId: selectedReserva.id,
                amount: amountNum,
                paymentMethod: paymentMode,
                employeeNum: emp?.employee_num || null,
                description: paymentDescription || null
              })
            });
            const payData = await b24PayRes.json();
            if (b24PayRes.ok && payData.success) {
              syncedSuccess = true;
            } else {
              console.error("Fallo de sincronización Beds24 de pago:", payData.error || 'Error desconocido');
              alert(`⚠️ Sincronización Beds24 incompleta:\nEl cobro local se registró con éxito en Supabase, pero Beds24 no pudo procesar el pago.\nDetalle: ${payData.error || 'Error desconocido'}.\nPodrás reintentar la conciliación desde el panel de Finanzas.`);
            }
          } catch (payErr: any) {
            console.error("Fallo de conexión al sincronizar pago con Beds24:", payErr);
            alert(`⚠️ Error de Red / Conexión Beds24:\nEl cobro local se registró correctamente en Supabase, pero falló el envío a Beds24 debido a problemas de red.\nDetalle: ${payErr.message || payErr}.\nPodrás reintentar la conciliación desde el panel de Finanzas.`);
          }

          if (syncedSuccess && insertedRecordId) {
            await supabase.from('finances').update({
              description: effectivePaymentDesc ? `${effectivePaymentDesc} - ${baseDesc} [Synced: B24]` : `${baseDesc} [Synced: B24]`
            }).eq('id', insertedRecordId);
          }
        }

        if (emp) {
          const matchedAccName = accounts.find(a => a.id === targetAccountId)?.name || 'Desconocido';
          const logDetails = usdProcessFee > 0
            ? `${selectedReserva.guest_name || 'Huésped'} ${selectedReserva.num_adult || 1}/${selectedReserva.num_child || 0} (ID: ${selectedReserva.id}) de la Habitación ${selectedReserva.room} - Recibió cobro Check-in USD en efectivo: $${cleanAmountNum} USD + $${usdProcessFee} USD (Process Fee 5%) = Total $${totalReceived} USD (Depositado en sobre: ${selectedEnvelope || matchedAccName}).`
            : `${selectedReserva.guest_name || 'Huésped'} ${selectedReserva.num_adult || 1}/${selectedReserva.num_child || 0} (ID: ${selectedReserva.id}) de la Habitación ${selectedReserva.room} - Recibió pago de $${paymentAmount} vía ${paymentMode} (Depositado en sobre: ${matchedAccName}).`;

          await fetch('/api/employee-logs', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              employee_num: emp.employee_num,
              employee_name: emp.full_name,
              department: emp.department,
              module: 'recepcion',
              action: 'payment_received',
              room: selectedReserva.room,
              details: logDetails
            })
          });
        }
      }
    }

    // --- CONSTRUCCIÓN Y COPIADO AUTOMÁTICO DE RESUMEN DE CHECK-IN ---
    try {
      const nightsCount = getNightsBetweenDates(selectedReserva.check_in || todayStr, selectedReserva.check_out || todayStr);
      const totalStayPrice = Number(selectedReserva.price_estimate || selectedReserva.price || 0);
      const dailyRateVal = Number(selectedReserva.daily_rate || selectedReserva.price_per_night || (nightsCount > 0 ? (totalStayPrice / nightsCount) : 0));
      const isOtaRes = selectedReserva.channel && ['airbnb', 'booking', 'expedia'].some(c => selectedReserva.channel?.toLowerCase().includes(c));

      const summaryText = buildCheckInSummaryMessage({
        guestName: selectedReserva.guest_name || 'Huésped',
        rooms: selectedReserva.room_name || selectedReserva.room || '',
        phone: trimmedPhone || editedPhone.trim() || selectedReserva.phone || selectedReserva.mobile || selectedReserva.guest_phone || '',
        adults: Number(selectedReserva.num_adult || 1),
        children: Number(selectedReserva.num_child || 0),
        checkIn: selectedReserva.check_in || todayStr,
        checkOut: selectedReserva.check_out || todayStr,
        nights: nightsCount,
        dailyRate: dailyRateVal > 0 ? dailyRateVal : undefined,
        totalStay: totalStayPrice,
        channel: selectedReserva.channel || 'Directo',
        paymentDetails: {
          method: isSplitPayment ? 'mixto' : (paymentMode || (isOtaRes ? 'prepagado' : 'efectivo')),
          amountPaid: Number(paymentAmount || 0),
          accountOrEnvelope: paymentMode === 'efectivo' ? selectedEnvelope : (accounts.find(a => a.id === selectedAccountId)?.name || selectedAccountId || ''),
          method2: isSplitPayment ? (paymentMode2 || undefined) : undefined,
          amountPaid2: isSplitPayment ? Number(paymentAmount2 || 0) : undefined,
          accountOrEnvelope2: isSplitPayment ? (paymentMode2 === 'efectivo' ? selectedEnvelope2 : (accounts.find(a => a.id === selectedAccountId2)?.name || selectedAccountId2 || '')) : undefined
        },
        notes: [paymentDescription, selectedReserva.notes].filter(Boolean).join(' | '),
        dniUrl: finalDniUrl || selectedReserva.dni_image || null,
        voucherUrl: finalVoucherUrl,
        operatorName: operatorName
      });

      // 1. Copiar al portapapeles de forma ultra robusta (con fallback DOM)
      const copiedSuccess = await copyToClipboard(summaryText);

      // 2. Activar Modal de confirmación con vista previa en la app
      setCheckInSummaryModal({
        show: true,
        text: summaryText,
        reservationTitle: selectedReserva.room_name || selectedReserva.room || '',
        copied: copiedSuccess
      });
    } catch (sumErr) {
      console.error('Error al generar resumen de check-in en calendario:', sumErr);
    }

    setShowCheckInModal(false);
    setSelectedReserva(null);
    setDniPreview(null);
    setDniFile(null);
    setVoucherPreview(null);
    setVoucherFile(null);
    setPaymentMode(null);
    setPaymentAmount('');
    setPaymentDescription('');
    setSelectedAccountId('');
    setPaymentMode2(null);
    setPaymentAmount2('');
    setPaymentDescription2('');
    setSelectedAccountId2('');
    setIsSplitPayment(false);
    setSubmitting(false);
    fetchData();
  };

  const handleRevertCheckIn = async () => {
    if (!selectedReserva) return;
    if (!confirm('¿Estás seguro de que deseas revertir el Check-In de esta reserva? Esto cambiará su estado a PENDIENTE DE CHECK IN.')) return;

    try {
      const { error: deleteErr } = await supabase
        .from('checkins')
        .delete()
        .eq('reservation_id', String(selectedReserva.id));

      if (deleteErr) throw deleteErr;

      const operatorName = localStorage.getItem('jaroje_operator_name') || 'Admin';
      const employeeNum = localStorage.getItem('jaroje_employee_num') || '0';

      await fetch('/api/employee-logs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          employee_num: employeeNum,
          employee_name: operatorName,
          department: 'Administración',
          module: 'calendario',
          action: 'revert_checkin',
          room: selectedReserva.room || 'Sin Asignar',
          details: `Admin revirtió el Check-In de la reserva ID ${selectedReserva.id} de ${selectedReserva.guest_name}.`
        })
      });

      alert('✅ El check-in ha sido revertido exitosamente. La reserva ahora está Pendiente de Check-In.');
      await fetchData();
      setSelectedReserva(null);
    } catch (err: any) {
      console.error(err);
      alert(`❌ Error al revertir check-in: ${err.message}`);
    }
  };

  // Lock body scroll when any panel is open
  const panelOpen = !!selectedReserva || !!panelRoom || showCheckInModal || kpiModalType;
  useEffect(() => {
    if (panelOpen) {
      document.body.style.overflow = 'hidden';
      document.body.style.position = 'fixed';
      document.body.style.width = '100%';
      document.body.classList.add('panel-open');
      return () => {
        document.body.style.overflow = '';
        document.body.style.position = '';
        document.body.style.width = '';
        document.body.classList.remove('panel-open');
      };
    }
  }, [panelOpen]);


  // Build date columns
  const days = useMemo(() =>
    Array.from({ length: COLS }, (_, i) => addDays(startDate, i)),
    [startDate]
  );

  const dayStrings = useMemo(() => days.map(d => format(d, 'yyyy-MM-dd')), [days]);

  const goBack = () => setStartDate(d => subDays(d, 7));
  const goForward = () => setStartDate(d => addDays(d, 7));
  const goToday = () => { const d = subDays(new Date(), 1); d.setHours(0,0,0,0); setStartDate(d); };

  // Manejo de gestos táctiles (Swipe) para avanzar/retroceder fechas en móviles
  const handleTouchStart = (e: React.TouchEvent) => {
    touchStartX.current = e.touches[0].clientX;
    touchStartY.current = e.touches[0].clientY;
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (touchStartX.current === null || touchStartY.current === null) return;

    const diffX = touchStartX.current - e.changedTouches[0].clientX;
    const diffY = touchStartY.current - e.changedTouches[0].clientY;

    const SWIPE_THRESHOLD = 60;

    // Asegurarse de que sea un movimiento mayormente horizontal y supere el umbral
    if (Math.abs(diffX) > Math.abs(diffY) && Math.abs(diffX) > SWIPE_THRESHOLD) {
      if (diffX > 0) {
        // Deslizó a la izquierda -> Avanzar fechas
        goForward();
      } else {
        // Deslizó a la derecha -> Retroceder fechas
        goBack();
      }
    }

    touchStartX.current = null;
    touchStartY.current = null;
  };



  const handleWalkIn = (room: string, date: Date) => {
    const b = ROOM_TO_BEDS24[room];
    if (!b) return;
    if (isBeforeHotelToday(format(date, 'yyyy-MM-dd'))) {
      alert(PAST_DATE_MESSAGE);
      return;
    }
    if (userRole === 'admin') {
      router.push(`/nueva?room=${b.roomId}&unit=${b.unitId}&date=${format(date, 'yyyy-MM-dd')}`);
    } else {
      router.push(`/recepcion?walkin=true&room=${b.roomId}&unit=${b.unitId}&date=${format(date, 'yyyy-MM-dd')}`);
    }
  };

  // ── Stats strip ───────────────────────────────────────────────────────────
  const todasLlegadas = useMemo(() => {
    return reservas.filter(r => 
      r.status !== 'cancelled' && 
      r.check_in === todayStr
    );
  }, [reservas, todayStr]);

  const todasSalidas = useMemo(() => {
    return reservas.filter(r => 
      r.status !== 'cancelled' &&
      r.check_out === todayStr
    );
  }, [reservas, todayStr]);

  const todayActive = reservas.filter(r => 
    r.status !== 'cancelled' && 
    r.status !== 'cancelado' && 
    r.check_out > todayStr && 
    r.checked_in
  ).length;
  const todayArrivals = todasLlegadas.length;
  const todayDepartures = todasSalidas.length;

  return (
    <div className="pb-28 bg-[#f8f8fa] min-h-screen">

      {/* Cabecera: título, mes y cómo colorear las barras */}
      <SectionHeader
        className="mb-4"
        title={<span className="capitalize">Calendario · {format(startDate, 'MMMM', { locale: es })}</span>}
        subtitle={isLoading ? 'Sincronizando...' : `${reservas.length} reservas`}
        right={
          <div role="group" aria-label="Color de las barras" className="flex bg-zinc-100 p-0.5 rounded-xl">
            {(['canal', 'estado'] as const).map(mode => (
              <button
                key={mode}
                type="button"
                onClick={() => setColorMode(mode)}
                aria-pressed={colorMode === mode}
                className={`px-2.5 py-1 rounded-lg text-[11.5px] font-bold transition-colors cursor-pointer ${colorMode === mode ? 'bg-white text-zinc-900 shadow-sm' : 'text-zinc-500'}`}
              >
                {mode === 'canal' ? 'Canal' : 'Estado'}
              </button>
            ))}
          </div>
        }
      />

      {/* Cifras del día */}
      <div className="grid grid-cols-3 gap-2 mb-4">
        <StatTile label="Llegan hoy" value={todayArrivals} tone="blue" icon={<BedDouble size={13} />} onClick={() => setKpiModalType('llegan')} />
        <StatTile label="Salen hoy" value={todayDepartures} tone="amber" icon={<Clock size={13} />} onClick={() => setKpiModalType('salen')} />
        <StatTile label="En casa" value={todayActive} tone="teal" icon={<Home size={13} />} onClick={() => setKpiModalType('encasa')} />
      </div>

      {/* Nav controls */}
      <div className="sticky top-[66px] z-20 bg-[#fafafa]/95 backdrop-blur-md py-2 px-1 -mx-1 border-b border-zinc-200/60 flex items-center justify-between h-[48px] mb-3">
        <div className="flex items-center gap-2">
          <button onClick={goBack}
            className="w-8 h-8 flex items-center justify-center bg-white border border-zinc-200 rounded-lg hover:bg-zinc-50 active:scale-95 transition-all shadow-sm">
            <ChevronLeft size={16} className="text-zinc-600" />
          </button>
          <button onClick={goForward}
            className="w-8 h-8 flex items-center justify-center bg-white border border-zinc-200 rounded-lg hover:bg-zinc-50 active:scale-95 transition-all shadow-sm">
            <ChevronRight size={16} className="text-zinc-600" />
          </button>
          <label className="w-8 h-8 flex items-center justify-center bg-white border border-zinc-200 rounded-lg hover:bg-zinc-50 active:scale-95 transition-all shadow-sm cursor-pointer relative" title="Seleccionar fecha">
            <CalendarDays size={15} className="text-zinc-650" />
            <input 
              type="date" 
              className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
              value={format(startDate, 'yyyy-MM-dd')}
              onChange={(e) => {
                if (e.target.value) {
                  const selectedDate = new Date(e.target.value + 'T00:00:00');
                  setStartDate(selectedDate);
                }
              }}
            />
          </label>
        </div>
        <label className="text-[13px] font-bold text-zinc-700 hover:text-blue-600 transition-colors cursor-pointer relative capitalize flex items-center gap-1" title="Seleccionar fecha">
          {format(startDate, "d MMM", { locale: es })} — {format(days[COLS - 1], "d MMM yyyy", { locale: es })}
          <input 
            type="date" 
            className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
            value={format(startDate, 'yyyy-MM-dd')}
            onChange={(e) => {
              if (e.target.value) {
                const selectedDate = new Date(e.target.value + 'T00:00:00');
                setStartDate(selectedDate);
              }
            }}
          />
        </label>
        <button onClick={goToday}
          className="text-[12px] font-bold text-blue-600 bg-blue-50 border border-blue-200 px-3 py-1.5 rounded-lg hover:bg-blue-100 active:scale-95 transition-all">
          Hoy
        </button>
      </div>

      {/* ── GANTT GRID ────────────────────────────────────────────────────── */}
      <div 
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
        className="bg-white rounded-2xl border border-zinc-200/80 shadow-sm select-none"
      >

        {/* Date header row */}
        <div className="flex border-b border-zinc-100 bg-white shadow-[0_1px_3px_rgba(0,0,0,0.02)] sticky top-[114px] z-20">
          {/* Room label column header */}
          <div className="w-[52px] shrink-0 border-r border-zinc-100 bg-zinc-50 rounded-tl-2xl" />
          {/* Day columns */}
          <div className="flex-1 grid min-w-0 overflow-hidden rounded-tr-2xl bg-white" style={{ gridTemplateColumns: `repeat(${COLS}, minmax(38px, 1fr))` }}>
              {days.map((d, i) => {
                const today = isToday(d);
                return (
                  <div key={i} className="relative text-center py-2 border-r border-zinc-100 last:border-r-0">
                    <p className={`text-[9px] font-bold uppercase tracking-wide ${today ? 'text-rose-500' : 'text-zinc-400'}`}>
                      {format(d, 'EEE', { locale: es }).slice(0, 2)}
                    </p>
                    <p className={`text-[13px] font-bold leading-tight ${today ? 'text-rose-600' : 'text-zinc-800'}`}>
                      {format(d, 'd')}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Room rows grouped by category */}
          {ROOM_GROUPS.map((group, groupIdx) => {
            const isLastGroup = groupIdx === ROOM_GROUPS.length - 1;
            return (
              <div key={group.label}>
                {/* Group header */}
                <div className="flex border-b border-zinc-100 bg-zinc-50/70">
                  <div
                    className="w-[52px] shrink-0 border-r border-zinc-100 flex flex-col items-center justify-center py-1.5 leading-none"
                    style={{ backgroundColor: group.bg }}
                  >
                    <span className="text-[8px] font-black uppercase tracking-wider text-center" style={{ color: group.color }}>
                      {group.label.replace(' ', '\n')}
                    </span>
                    {group.isLocal && (
                      <span className="text-[6px] font-extrabold bg-purple-100 text-purple-700 border border-purple-200 px-1 py-0.5 rounded mt-0.5 uppercase tracking-wide">
                        Local
                      </span>
                    )}
                  </div>
                  <div className="flex-1 grid min-w-0 overflow-hidden" style={{ gridTemplateColumns: `repeat(${COLS}, minmax(38px, 1fr))` }}>
                    {days.map((_, i) => (
                      <div key={i} className="relative border-r border-zinc-100 last:border-r-0 h-6">{isToday(days[i]) && <TodayLine />}</div>
                    ))}
                  </div>
                </div>

                {/* Rooms in group */}
                {group.rooms.map((room, roomIdx) => {
                  const isLastRoom = roomIdx === group.rooms.length - 1;
                  return (
                    <div key={room} className={`flex border-b border-zinc-100 last:border-b-0 ${isLastGroup && isLastRoom ? 'rounded-b-2xl' : ''}`}>
                      {/* Room label */}
                      <div
                        className={`w-[52px] shrink-0 border-r border-zinc-100 flex items-center justify-center ${isLastGroup && isLastRoom ? 'rounded-bl-2xl' : ''}`}
                        style={{ backgroundColor: group.bg + '80' }}
                      >
                        <span className="text-[11px] font-black" style={{ color: group.color }}>{room}</span>
                      </div>

                      {/* Day cells */}
                      <div
                        className={`flex-1 grid min-w-0 overflow-hidden ${isLastGroup && isLastRoom ? 'rounded-br-2xl' : ''}`}
                        style={{ gridTemplateColumns: `repeat(${COLS}, minmax(38px, 1fr))` }}
                      >
                  {dayStrings.map((ds, i) => {
                    const booking = getBookingForRoomDay(reservas, room, ds);
                    const isArrival = booking?.check_in === ds;
                    const isLastNight = Boolean(booking && getNextDayStr(ds) === booking.check_out);
                    const todayCol = isToday(days[i]);
                    const showName = Boolean(booking && (isArrival || i === 0));
                    let span = 1;
                    if (booking && showName) {
                      while (i + span < COLS && getBookingForRoomDay(reservas, room, dayStrings[i + span])?.id === booking.id) {
                        span++;
                      }
                    }
                    const firstName = booking ? getCalendarFirstName(booking.guest_name) : '';

                    if (booking && colorMode === 'canal') {
                      // Barra continua del color del canal: línea oscura el día de entrada (check-in) y final apagado en la última noche
                      // (check-out); el primer nombre abarca toda la estancia visible
                      const style = CHANNEL_STYLES[channelKey(booking.channel)];
                      const done = booking.checked_out || booking.is_checked_out;
                      return (
                        <div
                          key={ds}
                          onClick={() => { router.push(`/reservas?id=${booking.id}`); }}
                          title={`${booking.guest_name || ''} · ${booking.check_in} → ${booking.check_out}`}
                          className={`relative h-9 py-1 cursor-pointer ${isArrival ? 'pl-0.5' : ''} ${isLastNight ? 'pr-0.5 border-r border-zinc-100 last:border-r-0' : ''}`}
                        >
                          {todayCol && <TodayLine />}
                          <div className={`relative h-full w-full overflow-hidden ${style.solid} ${isArrival ? 'rounded-l-md' : ''} ${isLastNight ? 'rounded-r-md' : ''} ${done ? 'opacity-45' : ''}`}>
                            {isArrival && <span className="absolute inset-y-0 left-0 w-[5px] bg-black/50" />}
                            {isLastNight && <span className="absolute inset-y-0 right-0 w-[35%] bg-white/45" />}
                          </div>
                          {showName && firstName && (
                            <span
                              style={{
                                left: isArrival ? '10px' : '5px',
                                width: `calc(${span * 100}% - ${isArrival ? 13 : 8}px)`,
                              }}
                              className={`pointer-events-none absolute inset-y-1 z-[4] flex items-center text-[10px] font-bold text-white${done ? ' opacity-70' : ''}`}
                            >
                              <span className="block w-full truncate">{firstName}</span>
                            </span>
                          )}
                        </div>
                      );
                    }

                    if (booking) {
                      const colors = getReservaStatusColor(booking, todayStr);
                      return (
                        <div
                          key={ds}
                          onClick={() => { router.push(`/reservas?id=${booking.id}`); }}
                          title={`${booking.guest_name || ''} · ${booking.check_in} → ${booking.check_out}`}
                          className="border-r border-zinc-100 last:border-r-0 h-9 px-0.5 py-1 cursor-pointer relative"
                        >
                          {todayCol && <TodayLine />}
                          <div
                            className="h-full rounded"
                            style={{
                              backgroundColor: colors.bg,
                              borderLeft: isArrival ? `3px solid ${colors.border}` : undefined,
                              borderRight: isLastNight ? `3px solid ${colors.border}88` : undefined,
                            }}
                          />
                          {showName && firstName && (
                            <span
                              style={{
                                left: isArrival ? '7px' : '5px',
                                width: `calc(${span * 100}% - ${isArrival ? 11 : 8}px)`,
                                color: colors.text,
                              }}
                              className="pointer-events-none absolute inset-y-1 z-[4] flex items-center text-[9.5px] font-extrabold leading-none"
                            >
                              <span className="block w-full truncate">{firstName}</span>
                            </span>
                          )}
                        </div>
                      );
                    }

                    // Free cell — clickable for Walk-in
                    return (
                      <div
                        key={ds}
                        onClick={() => setPanelRoom({ room, date: days[i] })}
                        className="relative border-r border-zinc-100 last:border-r-0 h-9 flex items-center justify-center cursor-pointer group transition-colors hover:bg-emerald-50"
                      >
                        {todayCol && <TodayLine />}
                        <UserPlus
                          size={10}
                          className="opacity-0 group-hover:opacity-100 transition-opacity"
                          style={{ color: group.color }}
                        />
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      );
    })}
      </div>

      {/* Leyenda */}
      <div className="flex items-center gap-x-4 gap-y-2 mt-3 px-1 flex-wrap">
        {colorMode === 'canal' ? (
          <>
            {LEGEND_CHANNELS.map(key => (
              <div key={key} className="flex items-center gap-1.5">
                <span className={`w-2.5 h-2.5 rounded-full ${CHANNEL_STYLES[key].dot}`} />
                <span className="text-[11px] font-semibold text-zinc-500">{CHANNEL_STYLES[key].label}</span>
              </div>
            ))}
            <div className="flex items-center gap-1.5">
              <span className="relative w-4 h-3 rounded-sm overflow-hidden bg-booking"><span className="absolute inset-y-0 left-0 w-[5px] bg-black/50" /></span>
              <span className="text-[11px] font-semibold text-zinc-500">Check-in</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="relative w-4 h-3 rounded-sm overflow-hidden bg-booking"><span className="absolute inset-y-0 right-0 w-1/2 bg-white/45" /></span>
              <span className="text-[11px] font-semibold text-zinc-500">Check-out (última noche)</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-booking opacity-45" />
              <span className="text-[11px] font-semibold text-zinc-500">Salida completada</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="w-[2px] h-3 bg-rose-400" />
              <span className="text-[11px] font-semibold text-zinc-500">Hoy</span>
            </div>
          </>
        ) : (
          <>
        <div className="flex items-center gap-1.5">
          <div className="w-3 h-3 rounded" style={{ backgroundColor: '#dbeafe', borderLeft: '3px solid #2563eb' }} />
          <span className="text-[11px] font-semibold text-zinc-500">En casa</span>
        </div>
        <div className="flex items-center gap-1.5">
          <div className="w-3 h-3 rounded" style={{ backgroundColor: '#d1fae5', borderLeft: '3px solid #10b981' }} />
          <span className="text-[11px] font-semibold text-zinc-500">Llega hoy / Pendiente</span>
        </div>
        <div className="flex items-center gap-1.5">
          <div className="w-3 h-3 rounded" style={{ backgroundColor: '#fef3c7', borderLeft: '3px solid #d97706' }} />
          <span className="text-[11px] font-semibold text-zinc-500">Sale hoy</span>
        </div>
        <div className="flex items-center gap-1.5">
          <div className="w-3 h-3 rounded" style={{ backgroundColor: '#f4f4f5', borderLeft: '3px solid #71717a' }} />
          <span className="text-[11px] font-semibold text-zinc-500">Salida completada</span>
        </div>
        <div className="flex items-center gap-1.5">
          <div className="w-3 h-3 rounded bg-zinc-100 flex items-center justify-center">
            <UserPlus size={8} className="text-emerald-500" />
          </div>
          <span className="text-[11px] font-semibold text-zinc-500">Libre · pulsa para Walk-in</span>
        </div>
          </>
        )}
      </div>

      {/* ── MODAL UNIFICADO DETALLES / PROCESO CHECK-IN ────────────────── */}
      {showCheckInModal && selectedReserva && (
        <>
          <div
            className="fixed inset-0 z-[200] bg-black/40 backdrop-blur-sm"
            onClick={() => {
              setShowCheckInModal(false);
              setSelectedReserva(null);
              setDniPreview(null);
              setDniFile(null);
              setPaymentMode(null);
              setPaymentAmount('');
              setSelectedAccountId('');
              setSelectedEnvelope('');
              setShowPaymentFlow(false);
              setShowAbonoFlow(false);
              setAbonoAmount('');
              setAbonoFlowPaymentMethod(null);
              setAbonoFlowAccountId('');
              setIsEditingRes(false);
            }}
          />
          <div
            className="fixed left-0 right-0 z-[210] bg-white rounded-t-3xl shadow-2xl flex flex-col font-sans"
            style={{ bottom: 0, maxHeight: '90vh', paddingBottom: 'max(env(safe-area-inset-bottom), 8px)' }}
          >
            {/* Header Modal */}
            <div className="px-6 py-4 border-b border-zinc-100 flex items-center justify-between bg-zinc-50/30 shrink-0">
              <div>
                <h3 className="text-[16px] font-bold text-zinc-950">
                  {(selectedReserva.checked_in || userRole === 'admin')
                    ? (isEditingRes ? 'Editar Reserva' : 'Detalles de Reserva') 
                    : 'Proceso de Check-In'}
                </h3>
                <p className="text-[11px] font-semibold text-zinc-400 mt-0.5 uppercase tracking-wider">ID: {selectedReserva.id}</p>
              </div>
              <div className="flex items-center gap-2">
                {selectedReserva.status !== 'cancelled' && !selectedReserva.checked_out && userRole === 'admin' && (
                  <button
                    onClick={() => { setEditProof(EMPTY_PROOF); setIsEditingRes(!isEditingRes); }}
                    className="px-2.5 py-1 text-[11px] font-bold text-zinc-650 bg-zinc-100 hover:bg-zinc-200 rounded-lg transition-colors cursor-pointer"
                  >
                    {isEditingRes ? 'Cancelar' : 'Editar 📝'}
                  </button>
                )}
                <button
                  onClick={() => {
                    setShowCheckInModal(false);
                    setSelectedReserva(null);
                    setDniPreview(null);
                    setDniFile(null);
                    setPaymentMode(null);
                    setPaymentAmount('');
                    setSelectedAccountId('');
                    setSelectedEnvelope('');
                    setShowPaymentFlow(false);
                    setShowAbonoFlow(false);
                    setAbonoAmount('');
                    setAbonoFlowPaymentMethod(null);
                    setAbonoFlowAccountId('');
                    setIsEditingRes(false);
                  }}
                  className="w-8 h-8 flex items-center justify-center bg-zinc-100 hover:bg-zinc-200 rounded-full text-zinc-500 transition-colors active:scale-95 cursor-pointer"
                >
                  <X size={15} strokeWidth={2.5} />
                </button>
              </div>
            </div>

            {/* Contenido Modal */}
            <div className="flex-1 overflow-y-auto overscroll-y-contain p-6 space-y-5">
              
              {isEditingRes ? (
                // Formulario de Edición
                <div className="space-y-4 text-left animate-in fade-in duration-200">
                  {/* 1. Nombre del huésped (No. Huéspedes) */}
                  <div className="bg-zinc-50 border border-zinc-200/80 p-4 rounded-2xl space-y-3 shadow-[0_2px_8px_rgba(0,0,0,0.01)]">
                    <div>
                      <label className="text-[10px] font-extrabold text-zinc-400 uppercase tracking-widest pl-0.5 mb-1.5 block">Nombre del Huésped</label>
                      <input
                        type="text"
                        value={editedGuestName}
                        onChange={e => setEditedGuestName(e.target.value)}
                        className="w-full bg-white border border-zinc-200 rounded-xl px-3 py-2.5 outline-none text-[13px] font-semibold text-zinc-900 focus:border-zinc-400 shadow-sm"
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="text-[10px] font-extrabold text-zinc-400 uppercase tracking-widest pl-0.5 mb-1.5 block">Adultos</label>
                        <select
                          value={editedAdults}
                          onChange={e => { const v = Number(e.target.value); adjustEditedPriceForGuests(v, editedChildren); setEditedAdults(v); }}
                          className="w-full bg-white border border-zinc-200 rounded-xl px-3 py-2.5 outline-none text-[13px] font-semibold text-zinc-900 focus:border-zinc-400 cursor-pointer shadow-sm"
                        >
                          {[1,2,3,4,5,6,7,8,9,10,11,12].map(n => (
                            <option key={n} value={n}>{n}</option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="text-[10px] font-extrabold text-zinc-400 uppercase tracking-widest pl-0.5 mb-1.5 block">Niños</label>
                        <select
                          value={editedChildren}
                          onChange={e => { const v = Number(e.target.value); adjustEditedPriceForGuests(editedAdults, v); setEditedChildren(v); }}
                          className="w-full bg-white border border-zinc-200 rounded-xl px-3 py-2.5 outline-none text-[13px] font-semibold text-zinc-900 focus:border-zinc-400 cursor-pointer shadow-sm"
                        >
                          {[0,1,2,3,4,5,6,7,8].map(n => (
                            <option key={n} value={n}>{n}</option>
                          ))}
                        </select>
                      </div>
                    </div>
                  </div>

                  {/* 2. Teléfono */}
                  <div className="bg-zinc-50 border border-zinc-200/80 p-4 rounded-2xl shadow-[0_2px_8px_rgba(0,0,0,0.01)]">
                    <label className="text-[10px] font-extrabold text-zinc-400 uppercase tracking-widest pl-0.5 mb-1.5 block">Teléfono</label>
                    <input
                      type="text"
                      value={editedPhone}
                      onChange={e => setEditedPhone(e.target.value)}
                      className="w-full bg-white border border-zinc-200 rounded-xl px-3 py-2.5 outline-none text-[13px] font-semibold text-zinc-900 focus:border-zinc-400 shadow-sm"
                    />
                  </div>

                  {/* 3. Habitación asignada */}
                  <div className="bg-zinc-50 border border-zinc-200/80 p-4 rounded-2xl flex justify-between items-center shadow-[0_2px_8px_rgba(0,0,0,0.01)]">
                    <div>
                      <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest block mb-0.5">Habitación Asignada</span>
                      <span className="text-[14px] font-bold text-zinc-900 mt-0.5">{selectedReserva.room || 'Sin asignar'}</span>
                    </div>
                    <span className="text-[10px] text-zinc-400 font-bold italic shrink-0">Bypass de reasignación*</span>
                  </div>

                  {/* 4. Canal reservado */}
                  <div className="bg-zinc-50 border border-zinc-200/80 p-4 rounded-2xl flex justify-between items-center shadow-[0_2px_8px_rgba(0,0,0,0.01)]">
                    <div>
                      <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest block mb-0.5">Canal reservado</span>
                      <ChannelPill channel={selectedReserva.channel} className="mt-1" />
                    </div>
                    <span className={`px-2 py-0.5 rounded text-[9.5px] font-bold border ${
                      selectedReserva.status === 'confirmed' ? 'bg-emerald-50 border-emerald-100 text-emerald-700' :
                      selectedReserva.status === 'cancelled' ? 'bg-rose-50 border-rose-100 text-rose-700' :
                      'bg-zinc-100 border-zinc-200 text-zinc-650'
                    }`}>
                      {selectedReserva.status === 'confirmed' ? 'Confirmada' : selectedReserva.status === 'cancelled' ? 'Cancelada' : selectedReserva.status || 'Activa'}
                    </span>
                  </div>

                  {/* 5. Tarifa diaria */}
                  <div className="bg-zinc-50 border border-zinc-200/80 p-4 rounded-2xl shadow-[0_2px_8px_rgba(0,0,0,0.01)]">
                    <label className="text-[10px] font-extrabold text-zinc-400 uppercase tracking-widest pl-0.5 mb-1.5 block">Tarifa diaria</label>
                    <div className="relative">
                      <span className="absolute left-3.5 top-1/2 -translate-y-1/2 font-bold text-zinc-400 text-sm">$</span>
                      <input
                        type="number"
                        value={editedDailyRate}
                        readOnly={keepsOtaPrice(selectedReserva.channel)}
                        onChange={e => {
                          const val = e.target.value;
                          setEditedDailyRate(val);
                          if (val !== '') {
                            setEditedPrice(String(Math.round(Number(val) * (selectedReserva.nights || 1))));
                          }
                        }}
                        className={`w-full border border-zinc-200 rounded-xl py-2.5 pl-7 pr-4 font-bold text-[14px] focus:outline-none shadow-sm ${keepsOtaPrice(selectedReserva.channel) ? 'bg-zinc-100 text-zinc-500 cursor-not-allowed' : 'bg-white text-zinc-900 focus:ring-2 focus:ring-zinc-900/10'}`}
                      />
                    </div>
                  </div>

                  {/* 6. Total de la reserva */}
                  <div className="bg-zinc-50 border border-zinc-200/80 p-4 rounded-2xl shadow-[0_2px_8px_rgba(0,0,0,0.01)]">
                    <label className="text-[10px] font-extrabold text-zinc-400 uppercase tracking-widest pl-0.5 mb-1.5 block">Total de la reserva</label>
                    <div className="relative">
                      <span className="absolute left-3.5 top-1/2 -translate-y-1/2 font-bold text-zinc-400 text-sm">$</span>
                      <input
                        type="number"
                        value={editedPrice}
                        readOnly
                        className="w-full bg-zinc-100 border border-zinc-200 text-zinc-500 rounded-xl py-2.5 pl-7 pr-4 font-bold text-[14px] cursor-not-allowed outline-none shadow-sm"
                      />
                    </div>
                  </div>

                  {/* 7. Anticipo depositado */}
                  <div className="bg-zinc-50 border border-zinc-200/80 p-4 rounded-2xl shadow-[0_2px_8px_rgba(0,0,0,0.01)]">
                    <label className="text-[10px] font-extrabold text-zinc-400 uppercase tracking-widest pl-0.5 mb-1.5 block">Anticipo depositado</label>
                    <div className="relative">
                      <span className="absolute left-3.5 top-1/2 -translate-y-1/2 font-bold text-zinc-400 text-sm">$</span>
                      <input
                        type="number"
                        value={editedDeposit}
                        onChange={e => setEditedDeposit(e.target.value)}
                        className="w-full bg-white border border-zinc-200 rounded-xl py-2.5 pl-7 pr-4 font-bold text-[14px] focus:outline-none focus:ring-2 focus:ring-zinc-900/10 text-zinc-900 shadow-sm"
                      />
                    </div>
                  </div>

                  <AnticipoComprobante
                    amount={getEditNewPayments()[String(selectedReserva.id)] || 0}
                    proof={editProof}
                    onChange={setEditProof}
                    accounts={accounts}
                    guestName={selectedReserva.guest_name}
                  />

                  {/* 8. Adeudo Pendiente */}
                  <div className="bg-zinc-50 border border-zinc-200/80 p-4 rounded-2xl flex justify-between items-center shadow-[0_2px_8px_rgba(0,0,0,0.01)]">
                    <div>
                      <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest block mb-0.5">Adeudo Pendiente</span>
                      {(() => {
                        const isOta = selectedReserva.channel && CHANNEL_COLLECT_OTAS.some(c => selectedReserva.channel.toLowerCase().includes(c));
                        const isCheckedIn = selectedReserva.checked_in === true;
                        const balanceVal = (isOta || isCheckedIn) ? 0 : (Number(editedPrice || 0) - Number(editedDeposit || 0));
                        return (
                          <p className={`text-[15px] font-black mt-0.5 ${balanceVal > 0 ? 'text-amber-600' : 'text-zinc-650'}`}>
                            {fmtCurrency(balanceVal, selectedReserva.guest_name)}
                          </p>
                        );
                      })()}
                    </div>
                  </div>

                  {/* 9. Fecha check in- días de estancia- fecha check Out */}
                  <div className="bg-zinc-50 border border-zinc-200/80 p-4 rounded-2xl shadow-[0_2px_8px_rgba(0,0,0,0.01)]">
                    <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest block mb-1">Check-in · Estancia · Check-out</span>
                    <div className="flex items-center justify-between text-[13px] font-semibold text-zinc-900 mt-1 bg-white border border-zinc-150 p-3 rounded-xl font-mono">
                      <span>{selectedReserva.check_in ? format(parseISO(selectedReserva.check_in), 'dd MMM yyyy', { locale: es }) : '—'}</span>
                      <span className="bg-zinc-100 text-zinc-700 px-2.5 py-0.5 rounded-lg font-bold text-[11px] shrink-0 border border-zinc-200">
                        {selectedReserva.nights || 0} noche{selectedReserva.nights !== 1 ? 's' : ''}
                      </span>
                      <span>{selectedReserva.check_out ? format(parseISO(selectedReserva.check_out), 'dd MMM yyyy', { locale: es }) : '—'}</span>
                    </div>
                  </div>

                  {/* Observaciones / Notas */}
                  <div>
                    <label className="text-[10px] font-extrabold text-zinc-400 tracking-widest pl-0.5 mb-1.5 block">Observaciones / Notas de Reserva</label>
                    <textarea
                      value={editedNotes}
                      onChange={e => setEditedNotes(e.target.value)}
                      placeholder="Notas u observaciones de la estancia..."
                      className="w-full bg-white border border-zinc-200 rounded-xl p-3 text-zinc-900 font-semibold text-[14px] outline-none focus:border-zinc-400 h-20 resize-none shadow-sm"
                    />
                  </div>

                  <button
                    onClick={handleSaveChanges}
                    disabled={isSavingChanges}
                    className="w-full bg-zinc-900 hover:bg-zinc-950 text-white font-extrabold text-[12px] tracking-wide uppercase py-3.5 rounded-2xl transition-all cursor-pointer shadow-md disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    {isSavingChanges ? 'Guardando Cambios...' : '💾 Guardar Cambios'}
                  </button>
                </div>
              ) : (
                // Detalles Normales
                <div className="space-y-4 text-left">
                  {/* 1. Nombre del huésped (No. Huéspedes) */}
                  <div className="bg-zinc-50 border border-zinc-200/80 p-4 rounded-2xl flex items-center gap-3 shadow-[0_2px_8px_rgba(0,0,0,0.01)]">
                    <div className="w-9 h-9 rounded-xl bg-blue-50/50 border border-blue-100 flex items-center justify-center shrink-0">
                      <User size={16} className="text-blue-600" />
                    </div>
                    <div>
                      <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest block mb-0.5">Nombre del Huésped (Huéspedes)</span>
                      <h4 className="text-[14px] font-bold text-zinc-900 leading-tight">
                        {selectedReserva.guest_name} 
                        <span className="text-zinc-500 font-medium text-[12px] ml-1.5">
                          ({selectedReserva.num_adult || 1}A{Number(selectedReserva.num_child) > 0 ? ` / ${selectedReserva.num_child}N` : ''})
                        </span>
                      </h4>
                    </div>
                  </div>

                  {/* 2. Teléfono Huésped / WhatsApp (Con selector de país y obligatorio para OTAs) */}
                  <GuestContactField
                    key={`contacto-${selectedReserva.id}`}
                    bookingIds={[selectedReserva.id]}
                    email={selectedReserva.guest_email || selectedReserva.email}
                    onSaved={(email) => {
                      setSelectedReserva((prev: Record<string, unknown> | null) => prev ? { ...prev, guest_email: email, email } : null);
                      setReservas(prev => prev.map(r => String(r.id) === String(selectedReserva.id) ? { ...r, guest_email: email, email } : r));
                    }}
                    renderPhone={(switchToEmail) => (
                      <PhoneWithCountrySelect
                        value={editedPhone}
                        onSwitchToEmail={switchToEmail}
                        onChange={setEditedPhone}
                        channel={selectedReserva.channel}
                        guestCountry={(selectedReserva as any).country || (selectedReserva as any).guest_country}
                        onSaveOnly={handleSavePhoneOnly}
                        savingOnly={savingPhoneOnly}
                        savedSuccess={phoneSavedSuccess}
                        required={true}
                      />
                    )}
                  />

                  {/* 3. Habitación asignada */}
                  <div className="space-y-2">
                    <div className="bg-zinc-50 border border-zinc-200/80 p-4 rounded-2xl flex items-center justify-between shadow-[0_2px_8px_rgba(0,0,0,0.01)]">
                      <div>
                        <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest block mb-0.5">Habitación asignada</span>
                        <p className="text-[14px] font-bold text-zinc-900 mt-0.5">{selectedReserva.room || 'Sin asignar'}</p>
                      </div>
                      {getRole() === 'admin' && selectedReserva.status !== 'cancelled' && !selectedReserva.checked_out && !isReassigning && (
                        <button
                          onClick={() => setIsReassigning(true)}
                          className="text-[11px] font-bold text-blue-650 hover:text-blue-700 bg-blue-50/50 hover:bg-blue-100/50 border border-blue-100 px-2.5 py-1.5 rounded-xl transition-colors cursor-pointer animate-in fade-in"
                        >
                          Reasignar 🔀
                        </button>
                      )}
                    </div>

                    {isReassigning && (() => {
                      const LOCAL_ROOMS = ['500','501','502','503','504','505','506','507','601','602','603','604','605','606','607'];
                      const isLocalBooking = LOCAL_ROOMS.some(lr => (selectedReserva.room || '').includes(lr));
                      const filteredGroups = PHYSICAL_ROOM_GROUPS
                        .map(group => ({
                          ...group,
                          rooms: group.rooms.filter(r => isLocalBooking ? LOCAL_ROOMS.includes(r) : !LOCAL_ROOMS.includes(r))
                        }))
                        .filter(group => group.rooms.length > 0);
                      return (
                      <div className="bg-blue-50/50 border border-blue-100 p-4 rounded-2xl space-y-3 animate-in slide-in-from-top-2 duration-200 text-left">
                        <div>
                          <label className="block text-[10px] font-extrabold text-blue-800 uppercase tracking-widest mb-1.5">
                            Seleccionar Nueva Habitación {isLocalBooking ? '(Local)' : '(Filtro de Disponibilidad)'}
                          </label>
                          <select
                            value={targetRoomName}
                            onChange={e => setTargetRoomName(e.target.value)}
                            disabled={loadingAvailability}
                            className="w-full bg-white border border-zinc-200 rounded-xl px-3 py-2.5 outline-none text-[13px] font-semibold text-zinc-900 focus:ring-2 focus:ring-blue-600/10 cursor-pointer shadow-sm disabled:opacity-50"
                          >
                            <option value="" disabled>
                              {loadingAvailability ? '⏳ Analizando ocupación en tiempo real...' : 'Selecciona una habitación física...'}
                            </option>
                            {filteredGroups.map(group => (
                              <optgroup key={group.category} label={group.category}>
                                {group.rooms.map(room => {
                                  const isAvail = availableRooms[room] === true;
                                  const isCurrent = (selectedReserva.room || '').includes(room);
                                  const totalGuests = Number(selectedReserva.num_adult || 1) + Number(selectedReserva.num_child || 0);
                                  const capRules = getCapacityRules(room, undefined);
                                  const exceedsCapacity = totalGuests > capRules.max;
                                  return (
                                    <option key={room} value={room} disabled={!isAvail || isCurrent || exceedsCapacity}>
                                      Habitación {room} {isCurrent ? '(Actual)' : !isAvail ? (loadingAvailability ? '⏳ (Analizando...)' : '🔴 (Ocupada)') : exceedsCapacity ? `⚠️ (Capacidad excedida: máx ${capRules.max} huéspedes)` : '🟢 (Disponible)'}
                                    </option>
                                  );
                                })}
                              </optgroup>
                            ))}
                          </select>
                        </div>

                        {isCategoryChanged && (
                          <div className="bg-amber-50 border border-amber-250 p-4 rounded-2xl space-y-3 animate-in fade-in duration-200 text-left">
                            <div className="flex gap-2 text-amber-800">
                              <AlertTriangle className="shrink-0 mt-0.5" size={16} />
                              <div className="text-[12px] font-semibold leading-normal">
                                La habitación seleccionada es de un <strong>tipo o categoría diferente</strong>. Se recomienda actualizar la tarifa.
                              </div>
                            </div>

                            <div>
                              <div className="flex items-center justify-between mb-1.5 pl-0.5">
                                <label className="text-[10.5px] font-extrabold text-amber-900 uppercase tracking-wider">
                                  Tarifa por Noche (Editable):
                                </label>
                                {previewBreakdown?.rateName && (
                                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-black border ${
                                    previewBreakdown.isDiscount 
                                      ? 'bg-emerald-100 text-emerald-800 border-emerald-300' 
                                      : 'bg-blue-100 text-blue-800 border-blue-300'
                                  }`}>
                                    {previewBreakdown.isDiscount ? '🏷️ ' : '📅 '}
                                    {previewBreakdown.rateName}
                                  </span>
                                )}
                              </div>

                              <div className="relative">
                                <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[14px] font-bold text-zinc-500">$</span>
                                <input
                                  type="number"
                                  disabled={previewLoading}
                                  value={reassignedDailyRate}
                                  onChange={e => {
                                    const val = e.target.value;
                                    setReassignedDailyRate(val);
                                    const resNights = Math.max(1, selectedReserva?.nights || (selectedReserva?.check_in && selectedReserva?.check_out ? Math.round((new Date(selectedReserva.check_out + 'T12:00:00').getTime() - new Date(selectedReserva.check_in + 'T12:00:00').getTime()) / (1000 * 60 * 60 * 24)) : 1));
                                    if (val !== '' && !isNaN(Number(val))) {
                                      setReassignedPrice(String(Math.round(Number(val) * resNights)));
                                    } else {
                                      setReassignedPrice('');
                                    }
                                  }}
                                  className="w-full bg-white border border-zinc-200 rounded-xl py-2.5 pl-7 pr-24 font-extrabold text-[15px] text-zinc-900 focus:outline-none focus:ring-2 focus:ring-amber-500/30 shadow-xs"
                                  placeholder={previewLoading ? 'Calculando tarifa...' : 'Tarifa diaria...'}
                                />
                                <span className="absolute right-3.5 top-1/2 -translate-y-1/2 text-[11px] font-bold text-zinc-400">
                                  MXN / noche
                                </span>
                              </div>
                              {previewLoading && (
                                <span className="text-[10px] text-amber-700 font-medium block mt-1 animate-pulse">
                                  ⏳ Obteniendo tarifa recomendada...
                                </span>
                              )}
                            </div>

                            {/* Resumen conciso del Total */}
                            {reassignedDailyRate !== '' && !previewLoading && (() => {
                              const resNights = Math.max(1, selectedReserva?.nights || (selectedReserva?.check_in && selectedReserva?.check_out ? Math.round((new Date(selectedReserva.check_out + 'T12:00:00').getTime() - new Date(selectedReserva.check_in + 'T12:00:00').getTime()) / (1000 * 60 * 60 * 24)) : 1));
                              const computedTotal = Math.round(Number(reassignedDailyRate || 0) * resNights);
                              return (
                                <div className="bg-white border border-amber-200 rounded-xl p-3 flex items-center justify-between shadow-xs">
                                  <div>
                                    <span className="text-[9.5px] font-bold text-zinc-400 uppercase tracking-wider block">
                                      Total de la Reserva ({resNights} {resNights === 1 ? 'noche' : 'noches'})
                                    </span>
                                    <div className="flex items-baseline gap-1.5 mt-0.5">
                                      <span className="text-[16px] font-black text-blue-900">
                                        ${computedTotal.toLocaleString('es-MX')}
                                      </span>
                                      <span className="text-[11px] font-bold text-zinc-400">MXN</span>
                                    </div>
                                  </div>
                                  <div className="text-right text-[10.5px] font-semibold text-zinc-500">
                                    <span>${Number(reassignedDailyRate).toLocaleString('es-MX')} × {resNights} {resNights === 1 ? 'noche' : 'noches'}</span>
                                  </div>
                                </div>
                              );
                            })()}
                          </div>
                        )}

                        <div className="flex gap-2">
                          <button
                            onClick={() => { setIsReassigning(false); setTargetRoomName(''); }}
                            className="flex-1 py-2 bg-white hover:bg-zinc-50 border border-zinc-200 text-zinc-600 text-[12px] font-bold rounded-xl transition-all cursor-pointer"
                          >
                            Cancelar
                          </button>
                          <button
                            onClick={handleReassignRoom}
                            disabled={reassignLoading || !targetRoomName}
                            className="flex-1 py-2 bg-blue-600 hover:bg-blue-700 text-white text-[12px] font-bold rounded-xl transition-all disabled:opacity-50 flex items-center justify-center gap-1.5 shadow-sm shadow-blue-600/10 cursor-pointer"
                          >
                            Confirmar
                          </button>
                        </div>
                      </div>
                    ); })()}
                  </div>

                  {/* 4. Canal reservado */}
                  <div className="bg-zinc-50 border border-zinc-200/80 p-4 rounded-2xl flex justify-between items-center shadow-[0_2px_8px_rgba(0,0,0,0.01)]">
                    <div>
                      <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest block mb-0.5">Canal reservado</span>
                      <ChannelPill channel={selectedReserva.channel} className="mt-1" />
                    </div>
                    <span className={`px-2 py-0.5 rounded text-[9.5px] font-bold border ${
                      selectedReserva.status === 'confirmed' ? 'bg-emerald-50 border-emerald-100 text-emerald-700' :
                      selectedReserva.status === 'cancelled' ? 'bg-rose-50 border-rose-100 text-rose-700' :
                      'bg-zinc-100 border-zinc-200 text-zinc-650'
                    }`}>
                      {selectedReserva.status === 'confirmed' ? 'Confirmada' : selectedReserva.status === 'cancelled' ? 'Cancelada' : selectedReserva.status || 'Activa'}
                    </span>
                  </div>

                  {/* 5. Tarifa diaria */}
                  <div className="bg-zinc-50 border border-zinc-200/80 p-4 rounded-2xl flex justify-between items-center shadow-[0_2px_8px_rgba(0,0,0,0.01)]">
                    <div>
                      <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest block mb-0.5">Tarifa diaria</span>
                      <p className="text-[15px] font-extrabold text-zinc-900 mt-0.5">
                        {fmtCurrency(selectedReserva.price_per_night || Math.round((selectedReserva.price_estimate || 0) / (selectedReserva.nights || 1)), selectedReserva.guest_name)}
                      </p>
                    </div>
                  </div>

                  {/* 6. Total de la reserva */}
                  <div className="bg-zinc-50 border border-zinc-200/80 p-4 rounded-2xl flex justify-between items-center shadow-[0_2px_8px_rgba(0,0,0,0.01)]">
                    <div>
                      <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest block mb-0.5">Total de la reserva</span>
                      <p className="text-[15px] font-black text-zinc-950 mt-0.5">
                        {fmtCurrency(selectedReserva.price_estimate || 0, selectedReserva.guest_name)}
                      </p>
                    </div>
                  </div>

                  {/* 7. Anticipo depositado */}
                  <div className="bg-zinc-50 border border-zinc-200/80 p-4 rounded-2xl flex justify-between items-center shadow-[0_2px_8px_rgba(0,0,0,0.01)]">
                    <div>
                      <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest block mb-0.5">Anticipo depositado</span>
                      <p className="text-[15px] font-extrabold text-emerald-600 mt-0.5">
                        {fmtCurrency(selectedReserva.deposit || 0, selectedReserva.guest_name)}
                      </p>
                    </div>
                  </div>

                  {/* 8. Adeudo Pendiente */}
                  <div className="bg-zinc-50 border border-zinc-200/80 p-4 rounded-2xl flex justify-between items-center shadow-[0_2px_8px_rgba(0,0,0,0.01)]">
                    <div>
                      <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest block mb-0.5">Adeudo Pendiente</span>
                      {(() => {
                        const isOta = selectedReserva.channel && CHANNEL_COLLECT_OTAS.some(c => selectedReserva.channel.toLowerCase().includes(c));
                        const isCheckedIn = selectedReserva.checked_in === true;
                        const balanceVal = (isOta || isCheckedIn) ? 0 : Math.max(0, Number(selectedReserva.price_estimate || selectedReserva.price || 0) - Number(selectedReserva.deposit || 0));
                        return (
                          <p className={`text-[15px] font-black mt-0.5 ${balanceVal > 0 ? 'text-amber-600' : 'text-zinc-650'}`}>
                            {fmtCurrency(balanceVal, selectedReserva.guest_name)}
                          </p>
                        );
                      })()}
                    </div>
                  </div>

                  {/* 9. Fecha check in- días de estancia- fecha check Out */}
                  <div className="bg-zinc-50 border border-zinc-200/80 p-4 rounded-2xl shadow-[0_2px_8px_rgba(0,0,0,0.01)]">
                    <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest block mb-1">Check-in · Estancia · Check-out</span>
                    <div className="flex items-center justify-between text-[13px] font-semibold text-zinc-900 mt-1 bg-white border border-zinc-150 p-3 rounded-xl font-mono">
                      <span>{selectedReserva.check_in ? format(parseISO(selectedReserva.check_in), 'dd MMM yyyy', { locale: es }) : '—'}</span>
                      <span className="bg-zinc-100 text-zinc-700 px-2.5 py-0.5 rounded-lg font-bold text-[11px] shrink-0 border border-zinc-200">
                        {selectedReserva.nights || 0} noche{selectedReserva.nights !== 1 ? 's' : ''}
                      </span>
                      <span>{selectedReserva.check_out ? format(parseISO(selectedReserva.check_out), 'dd MMM yyyy', { locale: es }) : '—'}</span>
                    </div>
                  </div>

                  {/* Notas del Huésped */}
                  {selectedReserva.notes && (
                    <div className="bg-amber-50/40 border border-amber-100 p-4 rounded-2xl mt-1">
                      <span className="text-[10px] font-bold text-amber-850 uppercase tracking-widest block mb-1">Notas del Huésped</span>
                      <p className="text-[13px] text-zinc-700 italic leading-relaxed">"{selectedReserva.notes}"</p>
                    </div>
                  )}

                  {/* Registrar Anticipo Button & Panel (Only if checked_in is true or user is admin) */}
                  {(selectedReserva.checked_in || userRole === 'admin') && (
                    <div className="pt-3 border-t border-zinc-200/40 space-y-2.5">
                      {showAbonoFlow ? (
                        <div className="bg-zinc-50 border border-zinc-200 p-4.5 rounded-2xl space-y-4 text-left">
                          <div className="flex justify-between items-center pb-2 border-b border-zinc-200">
                            <h4 className="text-[12px] font-extrabold text-zinc-855 uppercase tracking-wider">💰 Registrar Nuevo Anticipo</h4>
                            <button 
                              onClick={() => { setShowAbonoFlow(false); setAbonoGrupalMode(false); }}
                              className="text-[11px] font-bold text-zinc-500 hover:text-zinc-755"
                            >
                              ✕ Cancelar
                            </button>
                          </div>

                          <div>
                            <label className="text-[10px] font-extrabold text-zinc-500 uppercase tracking-widest pl-0.5 mb-1.5 block">Monto de Anticipo</label>
                            <div className="relative">
                              <span className="absolute left-3.5 top-1/2 -translate-y-1/2 font-bold text-zinc-400 text-sm">$</span>
                              <input
                                type="number"
                                value={abonoAmount}
                                onChange={e => {
                                  const val = e.target.value;
                                  if (val === '') { setAbonoAmount(''); return; }
                                  const maxBal = abonoGrupalMode
                                    ? directGroupTotalBalance
                                    : Math.max(0, (selectedReserva.price_estimate || 0) - (selectedReserva.deposit || 0));
                                  if (Number(val) > maxBal) setAbonoAmount(String(maxBal));
                                  else setAbonoAmount(val);
                                }}
                                placeholder="0.00"
                                className="w-full bg-white border border-zinc-200 rounded-xl py-2.5 pl-7 pr-4 font-bold text-[14px] focus:outline-none focus:ring-2 focus:ring-zinc-900/10 text-zinc-900"
                              />
                            </div>
                            <span className="text-[10px] text-zinc-500 mt-1 block pl-0.5 font-medium">
                              * Monto máximo: {fmtCurrency(
                                abonoGrupalMode
                                  ? directGroupTotalBalance
                                  : Math.max(0, (selectedReserva.price_estimate || 0) - (selectedReserva.deposit || 0)),
                                selectedReserva.guest_name
                              )}
                            </span>
                          </div>

                          {/* Toggle Grupal */}
                          {siblingBookings.length > 0 && (
                            <div className="rounded-xl border border-blue-100 bg-blue-50 p-3 space-y-2.5 animate-in fade-in duration-200">
                              <p className="text-[11px] font-bold text-blue-800 leading-snug">
                                🏨 Grupo detectado: <span className="font-extrabold">{siblingBookings.length + 1} habitaciones</span> (Hab. {groupBookings.map((b: any) => b.room).join(', ')})
                              </p>
                              <div className="flex gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => { setAbonoGrupalMode(false); setAbonoAmount(''); }}
                                  className={`flex-1 py-1.5 px-2 rounded-lg text-[10px] font-extrabold border transition-all cursor-pointer ${!abonoGrupalMode ? 'bg-zinc-900 text-white border-zinc-900' : 'bg-white text-zinc-600 border-zinc-200 hover:bg-zinc-50'}`}
                                >
                                  Solo esta hab.
                                </button>
                                <button
                                  type="button"
                                  onClick={() => { setAbonoGrupalMode(true); setAbonoAmount(''); }}
                                  className={`flex-1 py-1.5 px-2 rounded-lg text-[10px] font-extrabold border transition-all cursor-pointer ${abonoGrupalMode ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-zinc-600 border-zinc-200 hover:bg-zinc-50'}`}
                                >
                                  Distribuir en grupo ({siblingBookings.length + 1} hab.)
                                </button>
                              </div>
                              {abonoGrupalMode && abonoAmount && Number(abonoAmount) > 0 && (
                                <div className="space-y-1.5 pt-1 border-t border-blue-200/60 animate-in fade-in duration-150">
                                  <p className="text-[9px] font-extrabold text-blue-600 uppercase tracking-widest">Distribución proporcional al balance</p>
                                  {directGroupBookings.map((b: any) => {
                                    const bBal = b.balance !== undefined ? b.balance : Math.max(0, (b.price_estimate || 0) - (b.deposit || 0));
                                    const prop = directGroupTotalBalance > 0 ? bBal / directGroupTotalBalance : 1 / directGroupBookings.length;
                                    const amt = Math.round(Number(abonoAmount) * prop * 100) / 100;
                                    return (
                                      <div key={b.id} className="flex justify-between items-center text-[10px]">
                                        <span className="font-bold text-blue-800">Hab. {b.room}</span>
                                        <span className="font-extrabold text-blue-900">{fmtCurrency(amt, b.guest_name)}</span>
                                      </div>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          )}

                          <div className="space-y-1.5">
                            <span className="text-[9px] font-bold text-zinc-450 uppercase tracking-widest block">Método de Pago</span>
                            <div className="flex gap-1.5">
                              {[
                                { id: 'efectivo', label: 'Efectivo', icon: Wallet },
                                { id: 'tarjeta', label: 'Tarjeta', icon: BedDouble },
                                { id: 'transferencia', label: 'Transf.', icon: Send }
                              ].map(m => (
                                <button
                                  key={m.id}
                                  type="button"
                                  onClick={() => setAbonoFlowPaymentMethod(m.id as any)}
                                  className={`flex-1 py-1.5 px-2 border rounded-lg flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                                    abonoFlowPaymentMethod === m.id
                                      ? 'border-zinc-900 bg-zinc-900 text-white shadow-sm'
                                      : 'border-zinc-200 bg-white text-zinc-650 hover:bg-zinc-50'
                                  }`}
                                >
                                  <m.icon size={11} />
                                  <span className="text-[10px] font-bold">{m.label}</span>
                                </button>
                              ))}
                            </div>
                          </div>

                          {abonoFlowPaymentMethod === 'efectivo' && (
                            <div className="space-y-1.5 text-left">
                              <label className="text-[10px] font-semibold text-zinc-500 uppercase tracking-widest block pl-0.5">
                                Número de sobre
                              </label>
                              <select
                                value={abonoFlowEnvelope}
                                onChange={e => setAbonoFlowEnvelope(e.target.value)}
                                required
                                className={`w-full border rounded-lg p-2.5 text-zinc-900 font-semibold text-[12px] focus:border-zinc-400 transition-all outline-none cursor-pointer ${abonoFlowEnvelope ? 'bg-white border-zinc-200' : 'bg-red-50 border-red-400'}`}
                              >
                                <option value="" disabled>Selecciona el número de sobre (S01 - S99)...</option>
                                {ENVELOPES.map(env => (
                                  <option key={env} value={env}>{env}</option>
                                ))}
                              </select>
                            </div>
                          )}

                          {abonoFlowPaymentMethod && (
                            <div className="space-y-1.5">
                              <label className="text-[10px] font-semibold text-zinc-500 uppercase tracking-widest block">
                                Cuenta Destino
                              </label>
                              <select
                                value={abonoFlowAccountId}
                                onChange={e => setAbonoFlowAccountId(e.target.value)}
                                required
                                className="w-full bg-white border border-zinc-200 rounded-lg p-2.5 text-zinc-900 font-semibold text-[12px] focus:border-zinc-400 transition-all outline-none cursor-pointer"
                              >
                                <option value="" disabled>Selecciona la cuenta...</option>
                                {accounts
                                  .filter(acc => {
                                    const isUSD = selectedReserva?.guest_name?.toUpperCase().includes('(US DOLLARS)');
                                    if (isUSD) {
                                      const isUSDAcc = acc.currency?.toUpperCase() === 'USD';
                                      if (!isUSDAcc) return false;
                                      const name = acc.name.trim().toUpperCase();
                                      if (abonoFlowPaymentMethod === 'efectivo') return name.includes('EFE') || name.includes('CASH') || name.includes('DLL');
                                      return !name.includes('EFE') && !name.includes('CASH');
                                    } else {
                                      const name = acc.name.trim().toUpperCase();
                                      if (abonoFlowPaymentMethod === 'efectivo') return name === 'EFECTIVO';
                                      if (abonoFlowPaymentMethod === 'tarjeta') return name === 'HSBC FISCAL' || name === 'MERCADO PAGO';
                                      if (abonoFlowPaymentMethod === 'transferencia') return acc.group_type === 'BANCOS' || acc.group_type === 'EXTRANJERO';
                                      return false;
                                    }
                                  })
                                  .map(acc => (
                                    <option key={acc.id} value={acc.id}>{acc.name}</option>
                                  ))}
                              </select>
                            </div>
                          )}

                          {methodRequiresVoucher(abonoFlowPaymentMethod) && (
                            <VoucherPicker method={abonoFlowPaymentMethod} file={abonoVoucher} onChange={setAbonoVoucher} />
                          )}

                          <button
                            onClick={abonoGrupalMode ? handleRegisterAbonoGrupal : handleRegisterAbono}
                            disabled={abonoFlowLoading || !abonoAmount || Number(abonoAmount) <= 0 || !abonoFlowPaymentMethod || !abonoFlowAccountId || (abonoFlowPaymentMethod === 'efectivo' && !abonoFlowEnvelope) || (methodRequiresVoucher(abonoFlowPaymentMethod) && !abonoVoucher)}
                            className={`w-full py-3 text-white font-extrabold text-[12px] rounded-xl transition-all shadow-md active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-1.5 ${abonoGrupalMode ? 'bg-blue-600 hover:bg-blue-700' : 'bg-emerald-600 hover:bg-emerald-700'}`}
                          >
                            {abonoFlowLoading ? 'Procesando...' : abonoGrupalMode ? `Distribuir en ${directGroupBookings.length} habitaciones` : 'Confirmar Registro de Anticipo'}
                          </button>
                        </div>
                      ) : (
                        <div className="space-y-2 w-full">
                          {getRole() !== 'recepcion' && (
                            <button
                              onClick={() => {
                                setAbonoAmount('');
                                setAbonoFlowPaymentMethod(null);
                                setAbonoFlowAccountId('');
                                setAbonoGrupalMode(false);
                                setAbonoVoucher(null);
                                setShowAbonoFlow(true);
                              }}
                              className="w-full py-3 bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-[13px] rounded-xl flex items-center justify-center gap-2 transition-all active:scale-[0.98] shadow-md shadow-emerald-600/10 cursor-pointer animate-in fade-in"
                            >
                              💰 Registrar Anticipo
                            </button>
                          )}

                          {selectedReserva.checked_in && userRole === 'admin' && (
                            <button
                              onClick={handleRevertCheckIn}
                              className="w-full py-3 bg-orange-650 hover:bg-orange-700 text-white font-extrabold text-[13px] rounded-xl flex items-center justify-center gap-2 transition-all active:scale-[0.98] shadow-md shadow-orange-600/10 cursor-pointer animate-in fade-in"
                            >
                              ↩️ Revertir Check-In (Admin)
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* DNI Scanner */}
              <div className="space-y-2">
                <h4 className="text-[12px] font-extrabold text-zinc-900 uppercase tracking-wider">Identificación (DNI/Pasaporte)</h4>
                {dniUploadLoading ? (
                  <div className="border border-zinc-200 bg-zinc-50 rounded-2xl h-24 flex flex-col items-center justify-center gap-2 transition-all">
                    <Loader2 className="w-5 h-5 text-zinc-500 animate-spin" />
                    <span className="text-[12px] font-bold text-zinc-500">Subiendo identificación...</span>
                  </div>
                ) : !dniPreview ? (
                  <div
                    onClick={() => fileRef.current?.click()}
                    className="border-2 border-dashed border-zinc-200 hover:border-zinc-400 bg-zinc-50 hover:bg-zinc-100 rounded-2xl h-24 flex flex-col items-center justify-center gap-1.5 cursor-pointer transition-all"
                  >
                    <Camera size={20} className="text-zinc-400" />
                    <span className="text-[12px] font-bold text-zinc-500">Tomar foto / Cargar archivo</span>
                    <input
                      type="file" accept="image/*"
                      ref={fileRef} onChange={handleDniUpload} className="hidden"
                    />
                  </div>
                ) : (
                  <div className="space-y-2 animate-in fade-in duration-200">
                    <div 
                      onClick={() => setZoomImage(dniPreview)}
                      className="relative rounded-2xl overflow-hidden border border-zinc-200 shadow-sm bg-white cursor-zoom-in hover:brightness-95 transition-all"
                    >
                      <img src={dniPreview} alt="DNI Preview" className="w-full h-36 object-cover" />
                    </div>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => fileRef.current?.click()}
                        className="flex-1 py-2.5 bg-zinc-900 hover:bg-zinc-950 text-white text-[12px] font-extrabold rounded-xl transition-all shadow-md flex items-center justify-center gap-1.5 cursor-pointer active:scale-98"
                      >
                        <Camera size={14} /> Cambiar Identificación
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          if (window.confirm('¿Estás seguro de que deseas eliminar la identificación actual?')) {
                            if (selectedReserva.checked_in) {
                              try {
                                const { error: deleteErr } = await supabase
                                  .from('checkins')
                                  .update({ document_url: null })
                                  .eq('reservation_id', String(selectedReserva.id).toLowerCase().trim());
                                if (deleteErr) throw deleteErr;
                                setSelectedReserva((prev: any) => prev ? { ...prev, dni_image: undefined } : null);
                                setReservas(prev => prev.map(r => String(r.id) === String(selectedReserva.id) ? { ...r, dni_image: undefined } : r));
                                alert('✅ Identificación eliminada.');
                              } catch (err: any) {
                                alert('Error al eliminar: ' + err.message);
                              }
                            }
                            setDniPreview(null);
                            setDniFile(null);
                          }
                        }}
                        className="px-3.5 bg-red-50 border border-red-200 text-red-650 hover:bg-red-100 flex items-center justify-center rounded-xl transition-all cursor-pointer shadow-sm active:scale-98"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                    {/* Hidden input for change upload */}
                    <input
                      type="file" accept="image/*"
                      ref={fileRef} onChange={handleDniUpload} className="hidden"
                    />
                  </div>
                )}
              </div>

              {/* Proceso Check-In / Payment Flow (Only if checked_in is false and user is not admin) */}
              {!selectedReserva.checked_in && userRole !== 'admin' && (
                <div className="pt-2">
                  {showPaymentFlow ? (
                    <div className="space-y-4 bg-zinc-50 border border-zinc-200 p-4.5 rounded-2xl animate-in fade-in duration-200">

                      {/* Adeudo por Pagar / Dispersión OTA */}
                      {['Airbnb', 'Booking.com'].includes(selectedReserva.channel || '') ? (
                        (() => {
                          const channel = selectedReserva.channel || '';
                          const netAccName = 'HSBC FISCAL';
                          const commAccName = channel === 'Airbnb' ? 'COMISIÓN AIRBNB' : 'COMISIÓN BOOKING';

                          let expectedPayout = selectedReserva.expected_payout || 0;
                          let hostFee = selectedReserva.host_fee || 0;
                          let taxesRetained = 0;

                          if (expectedPayout === 0 && hostFee === 0) {
                            const otaSplit = computeOtaSplit(
                              Number(selectedReserva.price_estimate || selectedReserva.price || 0),
                              channel,
                              selectedReserva.room,
                              selectedReserva.check_in,
                              selectedReserva.check_out,
                              undefined,
                              Number(selectedReserva.num_adult || 1),
                              Number(selectedReserva.num_child || 0),
                              Number(selectedReserva.rawDeposit || selectedReserva.deposit || 0)
                            );
                            expectedPayout = otaSplit.netRevenue;
                            hostFee = otaSplit.commission;
                            taxesRetained = otaSplit.taxesRetained || 0;
                          } else {
                            const totalEstimate = Number(selectedReserva.price_estimate || 0);
                            taxesRetained = ['Airbnb', 'Booking.com'].includes(channel) ? Math.max(0, totalEstimate - expectedPayout - hostFee) : 0;
                          }

                          return (
                            <div className="bg-zinc-50 border border-zinc-200/85 rounded-2xl p-4 shadow-sm animate-in fade-in duration-300 text-left">
                              <span className="text-[10px] font-extrabold text-zinc-500 uppercase tracking-widest block mb-2">
                                Dispersión de Pago Automatizada ({channel})
                              </span>
                              <div className="space-y-2">
                                <div className="flex justify-between items-center text-[13px]">
                                  <span className="font-semibold text-zinc-650">Depósito Neto a {netAccName}:</span>
                                  <span className="font-bold text-zinc-900">{fmtCurrency(expectedPayout, selectedReserva.guest_name)}</span>
                                </div>
                                <div className="flex justify-between items-center text-[13px] pt-1.5 border-t border-zinc-200">
                                  <span className="font-semibold text-zinc-650">Comisión a {commAccName}:</span>
                                  <span className="font-bold text-zinc-900">{fmtCurrency(hostFee, selectedReserva.guest_name)}</span>
                                </div>
                                {taxesRetained > 0 && (
                                  <div className="flex justify-between items-center text-[13px] pt-1.5 border-t border-zinc-200">
                                    <span className="font-semibold text-zinc-650">Retención de Impuestos ({channel === 'Airbnb' ? '17%' : '12%'}):</span>
                                    <span className="font-bold text-zinc-900">{fmtCurrency(taxesRetained, selectedReserva.guest_name)}</span>
                                  </div>
                                )}
                              </div>
                            </div>
                          );
                        })()
                      ) : (
                        <>
                          {/* Adeudo por Pagar Box */}
                          {(() => {
                            const totalVal = selectedReserva.price_estimate || 0;
                            const depositVal = selectedReserva.deposit || 0;
                            const isOta = selectedReserva.channel && CHANNEL_COLLECT_OTAS.some(c => selectedReserva.channel.toLowerCase().includes(c));
                            const balanceVal = isOta ? 0 : (selectedReserva.balance !== undefined
                              ? selectedReserva.balance
                              : totalVal - depositVal);

                            if (balanceVal <= 0 && !isOta) {
                              return (
                                <div className="bg-emerald-50 border border-emerald-250 rounded-2xl p-4 flex items-center justify-between shadow-sm animate-in fade-in duration-300">
                                  <div className="space-y-0.5 text-left">
                                    <span className="text-[10px] font-extrabold text-emerald-800 uppercase tracking-widest block">
                                      Sin adeudo pendiente
                                    </span>
                                    <p className="text-[10px] text-emerald-600 font-semibold leading-tight">
                                      Total cubierto
                                    </p>
                                  </div>
                                  <div className="text-right">
                                    <span className="text-[20px] font-black text-emerald-700">
                                      $0.00
                                    </span>
                                  </div>
                                </div>
                              );
                            }

                            return (
                              <div className="bg-rose-50 border border-rose-250 rounded-2xl p-4 flex items-center justify-between shadow-sm animate-in fade-in duration-300">
                                <div className="space-y-0.5 text-left">
                                  <span className="text-[10px] font-extrabold text-rose-800 uppercase tracking-widest block">
                                    Adeudo por Pagar
                                  </span>
                                  <p className="text-[10px] text-rose-600 font-semibold leading-tight">
                                    Total: {fmtCurrency(totalVal, selectedReserva.guest_name)} | Anticipos: {fmtCurrency(depositVal, selectedReserva.guest_name)}
                                  </p>
                                </div>
                                <div className="text-right">
                                  <span className="text-[20px] font-black text-rose-700">
                                    {fmtCurrency(balanceVal, selectedReserva.guest_name)}
                                  </span>
                                </div>
                              </div>
                            );
                          })()}

                          {/* Registro de Pago */}
                          {(() => {
                            const isOta = selectedReserva.channel && CHANNEL_COLLECT_OTAS.some(c => selectedReserva.channel.toLowerCase().includes(c));
                            const pendingBalance = isOta ? 0 : (selectedReserva.balance !== undefined
                              ? selectedReserva.balance
                              : (selectedReserva.price_estimate || 0) - (selectedReserva.deposit || 0));
                            const totalDebt = pendingBalance;
                            const isUSD = (selectedReserva?.guest_name || '').toUpperCase().includes('(US DOLLARS)');

                            return (
                              <div className="space-y-3 pt-1">
                                <p className="text-[12px] font-bold text-zinc-500 uppercase tracking-widest mb-1 pt-3 border-t border-zinc-100 text-left">Registrar Pago</p>
                                
                                {isUSD ? (
                                  <div className="space-y-3">
                                    {/* Banner Informativo Exclusivo USD */}
                                    <div className="p-3 bg-emerald-50/90 border border-emerald-200/90 rounded-xl flex items-center justify-between">
                                      <div className="flex items-center gap-2.5">
                                        <div className="w-8 h-8 rounded-lg bg-emerald-600 text-white flex items-center justify-center font-bold shadow-sm">
                                          <Wallet size={16} />
                                        </div>
                                        <div className="text-left">
                                          <p className="text-[12px] font-bold text-emerald-950 uppercase tracking-wide">Efectivo en Dólares (USD)</p>
                                          <p className="text-[10px] text-emerald-700 font-medium">Único método de cobro presencial en recepción para reservaciones en USD</p>
                                        </div>
                                      </div>
                                      <span className="px-2 py-0.5 bg-emerald-200/80 text-emerald-900 text-[10px] font-black rounded-full uppercase tracking-wider">
                                        USD CASH ONLY
                                      </span>
                                    </div>

                                    {/* Desglose de Cobro con 5% Process Fee */}
                                    {(() => {
                                      const cleanAmountNum = Number(paymentAmount) || 0;
                                      const usdProcessFee = Math.round(cleanAmountNum * 0.05 * 100) / 100;
                                      const totalToCollect = Math.round((cleanAmountNum + usdProcessFee) * 100) / 100;

                                      return (
                                        <div className="space-y-3 p-3.5 bg-zinc-50 border border-zinc-200/80 rounded-2xl animate-in fade-in duration-200">
                                          <div className="flex justify-between items-center">
                                            <span className="text-[10px] font-extrabold text-zinc-500 uppercase tracking-wider">
                                              Monto Base de Estancia a Abonar (USD)
                                            </span>
                                          </div>
                                          
                                          <div className="relative text-left">
                                            <span className="absolute left-3.5 top-1/2 -translate-y-1/2 font-bold text-zinc-400">$</span>
                                            <input
                                              type="number"
                                              value={paymentAmount}
                                              onChange={e => {
                                                if (selectedReserva.id !== 'walkin') {
                                                  setPaymentAmount(e.target.value);
                                                }
                                              }}
                                              placeholder="0.00"
                                              className="w-full bg-[#fafafa] border border-zinc-200/80 focus:bg-white focus:border-zinc-400 focus:ring-4 focus:ring-zinc-900/5 text-zinc-900 font-bold text-[16px] shadow-sm rounded-xl p-3.5 pl-8 pr-14 transition-all outline-none"
                                            />
                                            <span className="absolute right-3.5 top-1/2 -translate-y-1/2 font-extrabold text-xs text-zinc-400">USD</span>
                                          </div>

                                          {/* Tarjeta de desglose Process Fee */}
                                          <div className="bg-amber-50/90 border border-amber-200/90 rounded-xl p-3.5 text-left space-y-2.5">
                                            <div className="flex items-center gap-1.5 text-amber-800 font-bold text-[11px] uppercase tracking-wider">
                                              <AlertTriangle size={14} className="text-amber-600 shrink-0" />
                                              <span>Desglose de Cobro Check-In (Process Fee 5%)</span>
                                            </div>
                                            
                                            <div className="space-y-1.5 text-xs divide-y divide-amber-200/60 font-medium">
                                              <div className="flex justify-between py-1 text-zinc-600">
                                                <span>Abono neto a estancia (Beds24):</span>
                                                <span className="font-bold text-zinc-900">${cleanAmountNum.toFixed(2)} USD</span>
                                              </div>
                                              <div className="flex justify-between py-1 text-amber-800">
                                                <span>Process Fee (+5% Efectivo USD):</span>
                                                <span className="font-bold text-amber-800">+${usdProcessFee.toFixed(2)} USD</span>
                                              </div>
                                              <div className="flex justify-between pt-1.5 font-extrabold text-[13px] text-zinc-950">
                                                <span>TOTAL EN EFECTIVO A COBRAR:</span>
                                                <span className="text-emerald-700 text-sm font-black">${totalToCollect.toFixed(2)} USD</span>
                                              </div>
                                            </div>

                                            <p className="text-[10px] text-amber-900/80 pt-1 leading-normal border-t border-amber-200/60">
                                              * Cobrar <strong>${totalToCollect.toFixed(2)} USD</strong> en efectivo. A la reservación se abonará el saldo neto (<strong>${cleanAmountNum.toFixed(2)} USD</strong>) y el 5% de comisión (<strong>${usdProcessFee.toFixed(2)} USD</strong>) se registrará en Finanzas.
                                            </p>
                                          </div>

                                          {/* Selector de Sobre */}
                                          <div className="space-y-1.5 pt-1 text-left">
                                            <label className="text-[11px] font-semibold text-zinc-500 uppercase tracking-widest pl-0.5 mb-1.5 block flex items-center gap-1">
                                              ¿En qué sobre va a colocarse el efectivo?
                                              <span className="text-red-500 font-bold text-[11px] ml-1">* OBLIGATORIO</span>
                                            </label>
                                            <select
                                              value={selectedEnvelope}
                                              onChange={e => setSelectedEnvelope(e.target.value)}
                                              required
                                              className={`w-full border rounded-xl p-3.5 text-zinc-900 font-semibold text-[15px] focus:bg-white focus:border-zinc-400 focus:ring-4 focus:ring-zinc-900/5 transition-all outline-none cursor-pointer ${
                                                !selectedEnvelope
                                                  ? 'bg-red-50 border-red-400'
                                                  : 'bg-[#fafafa] border-zinc-200/80'
                                              }`}
                                            >
                                              <option value="" disabled>Selecciona el número de sobre (S01 - S99)...</option>
                                              {ENVELOPES.map(env => (
                                                <option key={env} value={env}>{env}</option>
                                              ))}
                                            </select>
                                          </div>

                                          {/* Descripción opcional */}
                                          <div className="space-y-1.5 pt-1 text-left">
                                            <label className="text-[11px] font-semibold text-zinc-500 uppercase tracking-widest pl-0.5 mb-1.5 block">
                                              Descripción (opcional)
                                            </label>
                                            <input
                                              type="text"
                                              value={paymentDescription}
                                              onChange={e => setPaymentDescription(e.target.value)}
                                              placeholder="Ej. S07 -EP, billetes en USD..."
                                              className="w-full bg-[#fafafa] border border-zinc-200/80 rounded-xl p-3.5 text-zinc-900 font-semibold text-[15px] focus:bg-white focus:border-zinc-400 focus:ring-4 focus:ring-zinc-900/5 transition-all outline-none"
                                            />
                                          </div>
                                        </div>
                                      );
                                    })()}
                                  </div>
                                ) : (
                                  <>
                                    {!isOta && (
                                      <div className="flex items-center gap-2 mb-3 bg-zinc-50 p-2.5 rounded-xl border border-zinc-200/60 text-left">
                                        <input
                                          type="checkbox"
                                          id="isSplitPayment"
                                          checked={isSplitPayment}
                                          onChange={e => {
                                            const checked = e.target.checked;
                                            setIsSplitPayment(checked);
                                            if (checked) {
                                              setPaymentAmount(String(Math.ceil(totalDebt / 2)));
                                              setPaymentAmount2(String(Math.floor(totalDebt / 2)));
                                              setPaymentMode('efectivo');
                                              setPaymentMode2('tarjeta');
                                            } else {
                                              setPaymentAmount(totalDebt > 0 ? String(totalDebt) : '');
                                              setPaymentAmount2('');
                                              setPaymentMode(null);
                                              setPaymentMode2(null);
                                              setSelectedAccountId2('');
                                            }
                                          }}
                                          className="w-4 h-4 text-zinc-950 border-zinc-300 rounded focus:ring-zinc-955 cursor-pointer"
                                        />
                                        <label htmlFor="isSplitPayment" className="text-[11px] font-extrabold text-zinc-700 cursor-pointer select-none uppercase tracking-wider">
                                          Dividir pago (Pago Mixto)
                                        </label>
                                      </div>
                                    )}

                                    {isSplitPayment ? (
                                      <div className="space-y-4">
                                        {/* Pago #1 */}
                                        <div className="p-3.5 bg-zinc-50/50 border border-zinc-200/80 rounded-2xl space-y-3">
                                          <span className="text-[10px] font-extrabold text-zinc-500 uppercase tracking-wider block text-left">
                                            Pago #1
                                          </span>
                                          <div className="flex gap-1.5">
                                            {[
                                              { id: 'efectivo', label: 'Efectivo', icon: Wallet },
                                              { id: 'tarjeta', label: 'Tarjeta', icon: BedDouble },
                                              { id: 'transferencia', label: 'Transf.', icon: Send }
                                            ].map(m => (
                                              <button
                                                key={m.id}
                                                type="button"
                                                onClick={() => setPaymentMode(m.id as any)}
                                                className={`flex-1 py-2 border rounded-xl flex flex-col items-center justify-center gap-1 transition-all cursor-pointer ${
                                                  paymentMode === m.id
                                                    ? 'border-zinc-900 bg-zinc-900 text-white shadow-sm'
                                                    : 'border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-50'
                                                }`}
                                              >
                                                <m.icon size={13} />
                                                <span className="text-[10px] font-bold">{m.label}</span>
                                              </button>
                                            ))}
                                          </div>

                                          <div className="relative text-left">
                                            <span className="absolute left-3 top-1/2 -translate-y-1/2 font-semibold text-zinc-400">$</span>
                                            <input
                                              type="number"
                                              value={paymentAmount}
                                              onChange={e => {
                                                const val = e.target.value;
                                                setPaymentAmount(val);
                                                const valNum = Number(val) || 0;
                                                setPaymentAmount2(Math.max(0, totalDebt - valNum).toString());
                                              }}
                                              placeholder="Monto 1"
                                              className="w-full bg-white border border-zinc-200/80 rounded-xl p-2.5 pl-7 text-[14px] font-semibold transition-all outline-none focus:border-zinc-400 text-zinc-900"
                                            />
                                          </div>

                                          {paymentMode && (
                                            <div className="space-y-1 text-left">
                                              <label className="text-[9px] font-extrabold text-zinc-400 uppercase tracking-widest block pl-0.5">
                                                Sobre Pago #1
                                              </label>
                                              <select
                                                value={selectedAccountId}
                                                onChange={e => setSelectedAccountId(e.target.value)}
                                                required
                                                className="w-full bg-white border border-zinc-200/80 rounded-xl p-2 text-zinc-900 font-semibold text-[13px] outline-none cursor-pointer"
                                              >
                                                <option value="" disabled>Seleccionar...</option>
                                                {accounts
                                                  .filter(acc => {
                                                    const isUSD = selectedReserva?.guest_name?.toUpperCase().includes('(US DOLLARS)');
                                                    if (isUSD) {
                                                      const isUSDAcc = acc.currency?.toUpperCase() === 'USD';
                                                      if (!isUSDAcc) return false;
                                                      const name = acc.name.trim().toUpperCase();
                                                      if (paymentMode === 'efectivo') {
                                                        return name.includes('EFE') || name.includes('CASH') || name.includes('DLL');
                                                      }
                                                      return !name.includes('EFE') && !name.includes('CASH');
                                                    } else {
                                                      const name = acc.name.trim().toUpperCase();
                                                      if (paymentMode === 'efectivo') return name === 'EFECTIVO';
                                                      if (paymentMode === 'tarjeta') return name === 'HSBC FISCAL' || name === 'MERCADO PAGO';
                                                      if (paymentMode === 'transferencia') return acc.group_type === 'BANCOS' || acc.group_type === 'EXTRANJERO';
                                                      return false;
                                                    }
                                                  })
                                                  .map(acc => (
                                                    <option key={acc.id} value={acc.id}>{acc.name}</option>
                                                  ))}
                                              </select>
                                            </div>
                                          )}
                                        </div>

                                        {/* Pago #2 */}
                                        <div className="p-3.5 bg-zinc-50/50 border border-zinc-200/80 rounded-2xl space-y-3">
                                          <span className="text-[10px] font-extrabold text-zinc-500 uppercase tracking-wider block text-left">
                                            Pago #2
                                          </span>
                                          <div className="flex gap-1.5">
                                            {[
                                              { id: 'efectivo', label: 'Efectivo', icon: Wallet },
                                              { id: 'tarjeta', label: 'Tarjeta', icon: BedDouble },
                                              { id: 'transferencia', label: 'Transf.', icon: Send }
                                            ].map(m => (
                                              <button
                                                key={m.id}
                                                type="button"
                                                onClick={() => setPaymentMode2(m.id as any)}
                                                className={`flex-1 py-2 border rounded-xl flex flex-col items-center justify-center gap-1 transition-all cursor-pointer ${
                                                  paymentMode2 === m.id
                                                    ? 'border-zinc-900 bg-zinc-900 text-white shadow-sm'
                                                    : 'border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-50'
                                                }`}
                                              >
                                                <m.icon size={13} />
                                                <span className="text-[10px] font-bold">{m.label}</span>
                                              </button>
                                            ))}
                                          </div>

                                          <div className="relative text-left">
                                            <span className="absolute left-3 top-1/2 -translate-y-1/2 font-semibold text-zinc-400">$</span>
                                            <input
                                              type="number"
                                              value={paymentAmount2}
                                              onChange={e => {
                                                const val = e.target.value;
                                                setPaymentAmount2(val);
                                                const valNum = Number(val) || 0;
                                                setPaymentAmount(Math.max(0, totalDebt - valNum).toString());
                                              }}
                                              placeholder="Monto 2"
                                              className="w-full bg-white border border-zinc-200/80 rounded-xl p-2.5 pl-7 text-[14px] font-semibold transition-all outline-none focus:border-zinc-400 text-zinc-900"
                                            />
                                          </div>

                                          {paymentMode2 && (
                                            <div className="space-y-1 text-left">
                                              <label className="text-[9px] font-extrabold text-zinc-400 uppercase tracking-widest block pl-0.5">
                                                Sobre Pago #2
                                              </label>
                                              <select
                                                value={selectedAccountId2}
                                                onChange={e => setSelectedAccountId2(e.target.value)}
                                                required
                                                className="w-full bg-white border border-zinc-200/80 rounded-xl p-2 text-zinc-900 font-semibold text-[13px] outline-none cursor-pointer"
                                              >
                                                <option value="" disabled>Seleccionar...</option>
                                                {accounts
                                                  .filter(acc => {
                                                    const isUSD = selectedReserva?.guest_name?.toUpperCase().includes('(US DOLLARS)');
                                                    if (isUSD) {
                                                      const isUSDAcc = acc.currency?.toUpperCase() === 'USD';
                                                      if (!isUSDAcc) return false;
                                                      const name = acc.name.trim().toUpperCase();
                                                      if (paymentMode2 === 'efectivo') {
                                                        return name.includes('EFE') || name.includes('CASH') || name.includes('DLL');
                                                      }
                                                      return !name.includes('EFE') && !name.includes('CASH');
                                                    } else {
                                                      const name = acc.name.trim().toUpperCase();
                                                      if (paymentMode2 === 'efectivo') return name === 'EFECTIVO';
                                                      if (paymentMode2 === 'tarjeta') return name === 'HSBC FISCAL' || name === 'MERCADO PAGO';
                                                      if (paymentMode2 === 'transferencia') return acc.group_type === 'BANCOS' || acc.group_type === 'EXTRANJERO';
                                                      return false;
                                                    }
                                                  })
                                                  .map(acc => (
                                                    <option key={acc.id} value={acc.id}>{acc.name}</option>
                                                  ))}
                                              </select>
                                            </div>
                                          )}
                                        </div>
                                      </div>
                                    ) : (
                                      <>
                                        <div className="flex gap-2">
                                          {[
                                            { id: 'efectivo', label: 'Efectivo', icon: Wallet },
                                            { id: 'tarjeta', label: 'Tarjeta', icon: BedDouble },
                                            { id: 'transferencia', label: 'Transf.', icon: Send }
                                          ].map(m => (
                                            <button
                                              key={m.id}
                                              type="button"
                                              onClick={() => setPaymentMode(m.id as any)}
                                              className={`flex-1 py-3 border-[2px] rounded-xl flex flex-col items-center justify-center gap-1 transition-all cursor-pointer ${
                                                paymentMode === m.id
                                                  ? 'border-zinc-900 bg-zinc-900 text-white shadow-sm'
                                                  : 'border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-100'
                                              }`}
                                            >
                                              <m.icon size={15} />
                                              <span className="text-[11px] font-bold">{m.label}</span>
                                            </button>
                                          ))}
                                        </div>

                                        {paymentMode && (
                                          <div className="space-y-2.5 p-3.5 bg-white border border-zinc-200 rounded-2xl animate-in fade-in duration-200">
                                            <div>
                                              <label className="block text-[10px] font-bold text-zinc-400 uppercase tracking-widest mb-1.5 text-left">
                                                Monto a Cobrar
                                              </label>
                                              <div className="relative">
                                                <span className="absolute left-3.5 top-1/2 -translate-y-1/2 font-semibold text-zinc-400">$</span>
                                                <input
                                                  type="number"
                                                  value={paymentAmount}
                                                  onChange={e => setPaymentAmount(e.target.value)}
                                                  placeholder="0.00"
                                                  className="w-full bg-[#fafafa] border border-zinc-200 focus:bg-white focus:border-zinc-400 focus:ring-4 focus:ring-zinc-900/5 text-zinc-900 shadow-sm rounded-xl p-3.5 pl-8 text-[16px] font-semibold transition-all outline-none"
                                                />
                                              </div>
                                            </div>

                                            {/* Selector de cuenta/sobre */}
                                            <div className="space-y-1.5 pt-1 text-left">
                                              <label className="text-[11px] font-semibold text-zinc-500 uppercase tracking-widest pl-0.5 mb-1.5 block">
                                                ¿A qué sobre va el dinero?
                                              </label>
                                              <select
                                                value={selectedAccountId}
                                                onChange={e => setSelectedAccountId(e.target.value)}
                                                required
                                                className="w-full bg-[#fafafa] border border-zinc-200 rounded-xl p-3.5 text-zinc-900 font-semibold text-[16px] focus:bg-white focus:border-zinc-400 focus:ring-4 focus:ring-zinc-900/5 transition-all outline-none cursor-pointer"
                                              >
                                                <option value="" disabled>Selecciona un sobre...</option>
                                                {accounts
                                                  .filter(acc => {
                                                    const isUSD = selectedReserva?.guest_name?.toUpperCase().includes('(US DOLLARS)');
                                                    if (isUSD) {
                                                      const isUSDAcc = acc.currency?.toUpperCase() === 'USD';
                                                      if (!isUSDAcc) return false;

                                                      const name = acc.name.trim().toUpperCase();
                                                      if (paymentMode === 'efectivo') {
                                                        return name.includes('EFE') || name.includes('CASH') || name.includes('DLL');
                                                      }
                                                      return !name.includes('EFE') && !name.includes('CASH');
                                                    } else {
                                                      const name = acc.name.trim().toUpperCase();
                                                      if (paymentMode === 'efectivo') {
                                                        return name === 'EFECTIVO';
                                                      }
                                                      if (paymentMode === 'tarjeta') {
                                                        return name === 'HSBC FISCAL' || name === 'MERCADO PAGO';
                                                      }
                                                      if (paymentMode === 'transferencia') {
                                                        return acc.group_type === 'BANCOS' || acc.group_type === 'EXTRANJERO';
                                                      }
                                                      return false;
                                                    }
                                                  })
                                                  .map(acc => (
                                                    <option key={acc.id} value={acc.id}>
                                                      {acc.name}
                                                    </option>
                                                  ))}
                                              </select>
                                            </div>

                                            {/* Descripción opcional */}
                                            <div className="space-y-1.5 pt-1 text-left">
                                              <label className="text-[11px] font-semibold text-zinc-500 uppercase tracking-widest pl-0.5 mb-1.5 block">
                                                Descripción (opcional)
                                              </label>
                                              <input
                                                type="text"
                                                value={paymentDescription}
                                                onChange={e => setPaymentDescription(e.target.value)}
                                                placeholder="Ej. S07 -EP, referencia de transferencia..."
                                                className="w-full bg-[#fafafa] border border-zinc-200/80 rounded-xl p-3.5 text-zinc-900 font-semibold text-[15px] focus:bg-white focus:border-zinc-400 focus:ring-4 focus:ring-zinc-900/5 transition-all outline-none"
                                              />
                                            </div>
                                          </div>
                                        )}
                                      </>
                                    )}
                                  </>
                                )}

                                {/* Sección Voucher / Comprobante Obligatorio para Tarjeta o Transferencia */}
                                {(paymentMode === 'tarjeta' || paymentMode === 'transferencia' || (isSplitPayment && (paymentMode2 === 'tarjeta' || paymentMode2 === 'transferencia'))) && (
                                  <div className="space-y-2.5 p-4 bg-amber-50/80 border-2 border-amber-300 rounded-2xl animate-in fade-in duration-200 text-left mt-3">
                                    <div className="flex items-center justify-between">
                                      <h4 className="text-[12px] font-extrabold text-amber-950 uppercase tracking-wider flex items-center gap-1.5">
                                        <CreditCard size={15} className="text-amber-600" />
                                        <span>Voucher TPV / Comprobante de Pago</span>
                                      </h4>
                                      <span className="text-[10px] font-extrabold text-red-600 bg-red-100 border border-red-200 px-2 py-0.5 rounded-full uppercase tracking-wider">
                                        * OBLIGATORIO
                                      </span>
                                    </div>
                                    <p className="text-[11px] text-amber-900 font-medium leading-relaxed">
                                      Has seleccionado pago con <strong>{paymentMode === 'tarjeta' || paymentMode2 === 'tarjeta' ? 'Tarjeta (TPV)' : 'Transferencia'}</strong>. Es obligatorio adjuntar la foto del comprobante / voucher para documentar la reservación.
                                    </p>

                                    {voucherUploadLoading ? (
                                      <div className="border border-amber-200 bg-white/80 rounded-2xl h-24 flex flex-col items-center justify-center gap-2">
                                        <Loader2 className="w-5 h-5 text-amber-600 animate-spin" />
                                        <span className="text-[12px] font-bold text-amber-800">Procesando voucher...</span>
                                      </div>
                                    ) : !voucherPreview ? (
                                      <div className="border-2 border-dashed border-amber-300 bg-white/70 rounded-2xl p-4 flex flex-col items-center gap-3">
                                        <span className="text-[11px] font-bold text-amber-800 uppercase tracking-widest text-center">
                                          Subir Voucher TPV / Comprobante
                                        </span>
                                        <div className="flex gap-2 w-full">
                                          <button
                                            type="button"
                                            onClick={() => fileVoucherRef.current?.click()}
                                            className="flex-1 py-3 bg-amber-900 hover:bg-amber-950 text-white text-[12px] font-extrabold rounded-xl transition-all shadow-md flex items-center justify-center gap-1.5 cursor-pointer active:scale-98"
                                          >
                                            <Camera size={15} /> Cámara 📸
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => fileVoucherGalleryRef.current?.click()}
                                            className="flex-1 py-3 bg-white border border-amber-300 text-amber-950 text-[12px] font-extrabold rounded-xl transition-all shadow-xs flex items-center justify-center gap-1.5 cursor-pointer active:scale-98 hover:bg-amber-50"
                                          >
                                            <Upload size={14} className="text-amber-700" /> Cargar Archivo 📁
                                          </button>
                                        </div>
                                        <input
                                          type="file" accept="image/*" capture="environment"
                                          ref={fileVoucherRef} onChange={handleVoucherUpload} className="hidden"
                                        />
                                        <input
                                          type="file" accept="image/*,application/pdf"
                                          ref={fileVoucherGalleryRef} onChange={handleVoucherUpload} className="hidden"
                                        />
                                      </div>
                                    ) : (
                                      <div className="space-y-2 animate-in fade-in duration-200">
                                        <div 
                                          onClick={() => setZoomImage(voucherPreview)}
                                          className="relative rounded-2xl overflow-hidden border border-amber-300 shadow-sm bg-white cursor-zoom-in hover:brightness-95 transition-all"
                                        >
                                          <img src={voucherPreview} alt="Voucher Preview" className="w-full h-36 object-cover" />
                                          <div className="absolute top-2 right-2 bg-black/60 text-white text-[10px] font-bold px-2 py-0.5 rounded-full flex items-center gap-1">
                                            <CheckCircle2 size={12} className="text-emerald-400" /> Voucher Cargado
                                          </div>
                                        </div>
                                        <div className="flex gap-2">
                                          <button
                                            type="button"
                                            onClick={() => fileVoucherRef.current?.click()}
                                            className="flex-1 py-2 bg-amber-900 hover:bg-amber-950 text-white text-[11px] font-extrabold rounded-xl transition-all shadow-sm flex items-center justify-center gap-1.5 cursor-pointer active:scale-98"
                                          >
                                            <Camera size={13} /> Cambiar Foto 📸
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => fileVoucherGalleryRef.current?.click()}
                                            className="flex-1 py-2 bg-white border border-amber-300 text-amber-950 text-[11px] font-extrabold rounded-xl transition-all shadow-xs flex items-center justify-center gap-1.5 cursor-pointer active:scale-98 hover:bg-amber-50"
                                          >
                                            <Upload size={13} className="text-amber-700" /> Galería 📁
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => {
                                              setVoucherPreview(null);
                                              setVoucherFile(null);
                                            }}
                                            className="px-3 bg-red-50 border border-red-200 text-red-600 hover:bg-red-100 flex items-center justify-center rounded-xl transition-all cursor-pointer shadow-sm active:scale-98"
                                            title="Eliminar voucher"
                                          >
                                            <Trash2 size={13} />
                                          </button>
                                        </div>
                                        <input
                                          type="file" accept="image/*" capture="environment"
                                          ref={fileVoucherRef} onChange={handleVoucherUpload} className="hidden"
                                        />
                                        <input
                                          type="file" accept="image/*,application/pdf"
                                          ref={fileVoucherGalleryRef} onChange={handleVoucherUpload} className="hidden"
                                        />
                                      </div>
                                    )}
                                  </div>
                                )}
                              </div>
                            );
                          })()}
                        </>
                      )}
                      
                      <div className="flex flex-col gap-2 pt-2">
                        {(() => {
                          const requiresVoucher = paymentMode === 'tarjeta' || paymentMode === 'transferencia' || (isSplitPayment && (paymentMode2 === 'tarjeta' || paymentMode2 === 'transferencia'));
                          if (requiresVoucher && !voucherPreview) {
                            return (
                              <div className="text-[11px] font-bold text-amber-800 bg-amber-50 border border-amber-200 rounded-xl py-2 px-3 text-center flex items-center justify-center gap-1.5 animate-in fade-in duration-200">
                                <CreditCard size={13} className="text-amber-600 shrink-0" />
                                <span>Obligatorio adjuntar foto del Voucher TPV / Comprobante para continuar</span>
                              </div>
                            );
                          }
                          return null;
                        })()}

                        {(() => {
                          const channel = (selectedReserva.channel || '').toLowerCase();
                          const isOta = channel.includes('booking') || channel.includes('expedia') || channel.includes('airbnb') || channel.includes('agoda');
                          const cleanDigits = (editedPhone || '').replace(/\D/g, '');
                          const isPhoneMissing = isOta && (cleanDigits.length < 8 || editedPhone.includes('@') || cleanDigits.startsWith('0000'));
                          if (isPhoneMissing) {
                            return (
                              <div className="text-[11px] font-bold text-amber-900 bg-amber-50 border border-amber-300 rounded-xl py-2 px-3 text-center flex items-center justify-center gap-1.5 animate-in fade-in duration-200 mb-2">
                                <AlertCircle size={13} className="text-amber-700 shrink-0" />
                                <span>Obligatorio registrar el WhatsApp del huésped para completar el Check-In ({selectedReserva.channel || 'OTA'})</span>
                              </div>
                            );
                          }
                          return null;
                        })()}

                        <div className="flex gap-2">
                          <button
                            onClick={() => {
                              setShowPaymentFlow(false);
                              setPaymentMode(null);
                              setPaymentAmount('');
                              setSelectedAccountId('');
                              setSelectedEnvelope('');
                              setPaymentMode2(null);
                              setPaymentAmount2('');
                              setSelectedAccountId2('');
                              setPaymentDescription2('');
                              setIsSplitPayment(false);
                              setVoucherPreview(null);
                              setVoucherFile(null);
                            }}
                            className="flex-1 py-3.5 bg-zinc-100 hover:bg-zinc-200 text-zinc-700 font-bold rounded-xl text-[13px] transition-colors"
                          >
                            Cancelar
                          </button>
                          <button 
                            onClick={() => processCheckIn()} 
                            disabled={(() => {
                              if (submitting) return true;
                              if (!dniPreview) return true; // DNI obligatorio

                              // Validación obligatoria de WhatsApp para OTAs (Booking, Expedia, etc.)
                              const ch = (selectedReserva.channel || '').toLowerCase();
                              const isOtaBooking = ch.includes('booking') || ch.includes('expedia') || ch.includes('airbnb') || ch.includes('agoda');
                              const cleanPhoneDigits = (editedPhone || '').replace(/\D/g, '');
                              if (isOtaBooking && (cleanPhoneDigits.length < 8 || editedPhone.includes('@') || cleanPhoneDigits.startsWith('0000'))) {
                                return true;
                              }

                              // Validación Voucher obligatoria si se paga con Tarjeta o Transferencia
                              const requiresVoucher = paymentMode === 'tarjeta' || paymentMode === 'transferencia' || (isSplitPayment && (paymentMode2 === 'tarjeta' || paymentMode2 === 'transferencia'));
                              if (requiresVoucher && !voucherPreview) return true;

                              const isOta = selectedReserva.channel && CHANNEL_COLLECT_OTAS.some(c => selectedReserva.channel.toLowerCase().includes(c));
                              
                              const pendingBalance = isOta ? 0 : (selectedReserva.balance !== undefined
                                ? selectedReserva.balance
                                : (selectedReserva.price_estimate || 0) - (selectedReserva.deposit || 0));

                              const isUSD = (selectedReserva?.guest_name || '').toUpperCase().includes('(US DOLLARS)');

                              if (!isOta && pendingBalance > 0) {
                                if (isUSD) {
                                  const currentPayment = Number(paymentAmount || 0);
                                  if (!selectedEnvelope) return true;
                                  if (currentPayment < pendingBalance) return true;
                                } else if (isSplitPayment) {
                                  const totalPaid = (Number(paymentAmount) || 0) + (Number(paymentAmount2) || 0);
                                  if (!paymentMode || !selectedAccountId) return true;
                                  if (!paymentMode2 || !selectedAccountId2) return true;
                                  if (totalPaid < pendingBalance) return true;
                                } else {
                                  const currentPayment = Number(paymentAmount || 0);
                                  if (!paymentMode) return true;
                                  if (!selectedAccountId) return true;
                                  if (currentPayment < pendingBalance) return true;
                                }
                              }
                              return false;
                            })()}
                            className="flex-1 py-3.5 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-xl text-[13px] shadow-md shadow-blue-600/20 disabled:opacity-50 transition-all active:scale-[0.98] flex justify-center items-center gap-2 cursor-pointer"
                          >
                            {submitting ? <RefreshCw size={15} className="animate-spin" /> : <LogIn size={15} />}
                            <span>Completar Check-In</span>
                          </button>
                        </div>
                      </div>

                    </div>
                  ) : (
                    (() => {
                      const todayStr = new Date().toLocaleDateString('sv-SE');
                      const isFuture = selectedReserva.check_in && selectedReserva.check_in > todayStr;
                      
                      if (isFuture) {
                        return (
                          <button 
                            disabled
                            className="w-full bg-zinc-100 text-zinc-400 font-bold text-[14px] py-3.5 rounded-xl cursor-not-allowed flex items-center justify-center gap-2 border border-zinc-200"
                          >
                            <LogIn size={18} strokeWidth={2.5} className="opacity-40" />
                            <span>Check-In disponible el {format(parseISO(selectedReserva.check_in), 'dd MMM yyyy', { locale: es })}</span>
                          </button>
                        );
                      }

                      return (
                        <button 
                          onClick={() => {
                            const totalVal = selectedReserva.price_estimate || 0;
                            const depositVal = selectedReserva.deposit || 0;
                            const balanceVal = selectedReserva.balance !== undefined
                              ? selectedReserva.balance
                              : totalVal - depositVal;
                            setPaymentAmount(balanceVal > 0 ? String(balanceVal) : '');
                            setShowPaymentFlow(true);
                          }}
                          className="w-full bg-blue-600 hover:bg-blue-700 text-white font-bold text-[15px] py-3.5 rounded-xl transition-all active:scale-[0.98] shadow-[0_4px_14px_rgba(37,99,235,0.25)] flex items-center justify-center gap-2 cursor-pointer"
                        >
                          <LogIn size={18} strokeWidth={2.5} /> Iniciar Check-In
                        </button>
                      );
                    })()
                  )}
                </div>
              )}

            </div>
          </div>
        </>
      )}

      {/* ── WALK-IN CONFIRM PANEL ─────────────────────────────────────────── */}
      {panelRoom && (
        <>
          <div className="fixed inset-0 z-[200] bg-black/50" style={{ backdropFilter: 'blur(6px)' }} onClick={() => setPanelRoom(null)} />
          <div
            className="fixed left-0 right-0 z-[210] bg-white rounded-t-3xl shadow-2xl flex flex-col"
            style={{ bottom: 0, maxHeight: '50svh', paddingBottom: 'max(env(safe-area-inset-bottom), 8px)' }}
          >
            <div className="px-6 pt-5 pb-4 border-b border-zinc-100 flex-shrink-0">
              <div className="w-10 h-1 bg-zinc-200 rounded-full mx-auto mb-4" />
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-[17px] font-bold text-zinc-900">Habitación libre</h3>
                  <p className="text-[13px] text-zinc-500 font-medium mt-0.5">
                    {panelRoom.room} · {format(panelRoom.date, "EEEE d 'de' MMMM", { locale: es })}
                  </p>
                </div>
                <button onClick={() => setPanelRoom(null)} className="w-8 h-8 flex items-center justify-center bg-zinc-100 hover:bg-zinc-200 rounded-full transition-colors">
                  <X size={15} className="text-zinc-500" />
                </button>
              </div>
            </div>
            <div className="px-6 py-5 space-y-3">
              <button
                onClick={() => { handleWalkIn(panelRoom.room, panelRoom.date); setPanelRoom(null); }}
                className="w-full py-4 bg-zinc-900 hover:bg-black text-white font-bold rounded-2xl flex items-center justify-center gap-2 transition-all active:scale-[0.98] text-[15px]"
              >
                {userRole === 'admin' ? (
                  <>
                    <Plus size={18} />
                    Crear nueva reserva
                  </>
                ) : (
                  <>
                    <UserPlus size={18} />
                    Registrar Walk-in aquí
                  </>
                )}
              </button>
              <button
                onClick={() => setPanelRoom(null)}
                className="w-full py-3 text-zinc-500 font-semibold text-[14px]"
              >
                Cancelar
              </button>
            </div>
          </div>
        </>
      )}

      {/* ── MODAL DETALLES DE KPI ── */}
      {kpiModalType && (() => {
        let title = 'Detalles';
        let badgeColor = 'bg-zinc-100 text-zinc-800';
        let filtered: any[] = [];

        if (kpiModalType === 'encasa') {
          title = 'Huéspedes En Casa';
          badgeColor = 'bg-zinc-900 text-white';
          filtered = reservas.filter(r => 
            r.status !== 'cancelled' && 
            r.status !== 'cancelado' && 
            r.check_out > todayStr && 
            r.checked_in
          );
        } else if (kpiModalType === 'llegan') {
          title = 'Llegadas Hoy';
          badgeColor = 'bg-emerald-100 text-emerald-800 border border-emerald-200';
          filtered = todasLlegadas;
        } else if (kpiModalType === 'salen') {
          title = 'Salidas Hoy';
          badgeColor = 'bg-amber-100 text-amber-800 border border-amber-200';
          filtered = todasSalidas;
        }

        // Ordenar el listado por número de habitación
        const sortedFiltered = [...filtered].sort((a, b) => {
          const roomA = getUnitDisplay(a.room_name || a.room || '');
          const roomB = getUnitDisplay(b.room_name || b.room || '');
          const numA = parseInt(roomA.replace(/\D/g, ''), 10) || 9999;
          const numB = parseInt(roomB.replace(/\D/g, ''), 10) || 9999;
          return numA - numB;
        });

        return (
          <div className="fixed inset-0 z-[9999] flex flex-col justify-end bg-zinc-950/40 backdrop-blur-sm animate-in fade-in duration-200">
            <div onClick={() => setKpiModalType(null)} className="absolute inset-0" />
            <div className="relative bg-white rounded-t-[32px] shadow-2xl p-6 space-y-4 animate-in slide-in-from-bottom-8 duration-300 w-full max-w-md mx-auto max-h-[85vh] flex flex-col z-[10000]">
              
              {/* Header */}
              <div className="flex items-center justify-between border-b border-zinc-100 pb-3">
                <div className="flex items-center gap-2">
                  <h3 className="text-lg font-black text-zinc-900">{title}</h3>
                  <span className={`text-[10px] font-black px-2.5 py-0.5 rounded-full uppercase tracking-wider ${badgeColor}`}>
                    {sortedFiltered.length}
                  </span>
                </div>
                <button 
                  onClick={() => setKpiModalType(null)} 
                  className="w-8 h-8 rounded-full bg-zinc-100 flex items-center justify-center text-zinc-500 cursor-pointer hover:bg-zinc-200"
                >
                  <X size={15} strokeWidth={2.5} />
                </button>
              </div>

              {/* List body */}
              <div className="flex-1 overflow-y-auto space-y-3 pr-1 py-1">
                {sortedFiltered.length === 0 ? (
                  <div className="p-8 text-center text-zinc-400 text-[13px] font-medium">
                    No hay huéspedes en este grupo para el día de hoy.
                  </div>
                ) : (
                  sortedFiltered.map(r => {
                    const roomNum = getUnitDisplay(r.room_name || r.room || '');
                    const cOut = (r.check_out || '').split('T')[0].split(' ')[0];
                    const cIn = (r.check_in || '').split('T')[0].split(' ')[0];

                    let statusBadge = {
                      label: 'En Casa',
                      classes: 'bg-zinc-900 text-white font-extrabold',
                      dot: 'bg-emerald-400'
                    };
                    if (r.checked_out) {
                      statusBadge = {
                        label: 'Check-out registrado',
                        classes: 'bg-zinc-100 text-zinc-500 border-zinc-200 font-bold',
                        dot: 'bg-zinc-300'
                      };
                    } else if (cOut === todayStr) {
                      statusBadge = {
                        label: 'Pendiente check-out',
                        classes: 'bg-rose-100 text-rose-800 border-rose-300 font-extrabold',
                        dot: 'bg-rose-500'
                      };
                    } else if (r.checked_in) {
                      statusBadge = {
                        label: 'En Casa',
                        classes: 'bg-zinc-900 text-white font-extrabold',
                        dot: 'bg-emerald-400'
                      };
                    } else if (cIn === todayStr) {
                      statusBadge = {
                        label: 'Pendiente check-in',
                        classes: 'bg-emerald-100 text-emerald-800 border-emerald-300 font-extrabold',
                        dot: 'bg-emerald-500'
                      };
                    } else {
                      statusBadge = {
                        label: 'Confirmada',
                        classes: 'bg-blue-50 text-blue-800 border-blue-200 font-extrabold',
                        dot: 'bg-blue-500'
                      };
                    }

                    const nightsVal = r.nights || 1;
                    return (
                      <div 
                        key={r.id} 
                        onClick={() => {
                          setKpiModalType(null);
                          router.push(`/reservas?id=${r.id}`);
                        }}
                        className="p-4 border border-zinc-150 rounded-2xl bg-zinc-50/20 space-y-2.5 cursor-pointer hover:bg-zinc-100/50 hover:border-zinc-300 transition-all active:scale-[0.98] select-none"
                      >
                        <div className="flex justify-between items-start">
                          <div>
                            <h4 className="text-[14px] font-black text-zinc-955 leading-tight">{r.guest_name || 'Huésped Sin Nombre'}</h4>
                            <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-wider">Reserva ID: {r.id}</span>
                          </div>
                          <span className="text-[12px] font-black bg-zinc-900 text-white px-3 py-1 rounded-xl shadow-sm">
                            Hab {roomNum || 'Sin asign'}
                          </span>
                        </div>

                        {/* Botón / Badge de Estado del Mapa de Limpieza */}
                        <div className="pt-0.5">
                          <span className={`inline-flex items-center gap-1.5 text-[11px] px-3 py-1 rounded-xl border shadow-2xs ${statusBadge.classes}`}>
                            <span className={`w-2 h-2 rounded-full ${statusBadge.dot}`} />
                            <span>{statusBadge.label}</span>
                          </span>
                        </div>

                        <div className="grid grid-cols-2 gap-4 text-[12px] pt-1.5 border-t border-zinc-100">
                          <div>
                            <span className="text-[9px] font-bold text-zinc-400 uppercase tracking-widest block mb-1">Estancia</span>
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="text-[11px] font-bold text-zinc-800 bg-zinc-100 px-2 py-0.5 rounded border border-zinc-200">
                                {format(new Date(r.check_in + 'T12:00:00'), 'dd MMM', { locale: es })}
                              </span>
                              <span className="text-zinc-400 text-[10px] font-bold">➔</span>
                              <span className="text-[11px] font-bold text-zinc-800 bg-zinc-100 px-2 py-0.5 rounded border border-zinc-200">
                                {format(new Date(r.check_out + 'T12:00:00'), 'dd MMM', { locale: es })}
                              </span>
                              <span className="text-[9px] font-black bg-zinc-900 text-white px-2 py-0.5 rounded-full">
                                {nightsVal}n
                              </span>
                            </div>
                          </div>
                          <div>
                            <span className="text-[9px] font-bold text-zinc-400 uppercase tracking-widest block mb-1">Canal / Origen</span>
                            <p className="font-bold text-zinc-800 bg-zinc-100/50 border border-zinc-100 px-2.5 py-0.5 rounded-xl w-fit">
                              {r.channel || 'Directo'}
                            </p>
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

            </div>
          </div>
        );
      })()}
      {zoomImage && (
        <div 
          className="fixed inset-0 z-[300] bg-black/90 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200"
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

      {/* Modal de Resumen y Acceso a Grupo de WhatsApp Recepción */}
      {checkInSummaryModal?.show && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-in fade-in duration-200">
          <div className="bg-white rounded-3xl max-w-lg w-full shadow-2xl border border-zinc-200 overflow-hidden flex flex-col max-h-[90vh]">
            {/* Header */}
            <div className="p-5 bg-gradient-to-r from-emerald-600 to-teal-700 text-white flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-2xl bg-white/20 backdrop-blur-md flex items-center justify-center text-white">
                  <CheckCircle2 size={22} />
                </div>
                <div>
                  <h3 className="font-extrabold text-[15px] leading-tight">Check-In Completado 🎉</h3>
                  <p className="text-[11.5px] text-emerald-100 font-medium">Resumen listo para enviar al grupo de Recepción</p>
                </div>
              </div>
              <button
                onClick={() => setCheckInSummaryModal(null)}
                className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition-colors cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            {/* Body */}
            <div className="p-5 space-y-4 overflow-y-auto flex-1 text-left">
              <div className="p-3 bg-emerald-50 border border-emerald-200/80 rounded-2xl flex items-start gap-2.5">
                <Sparkles className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                <div className="text-[12px] text-emerald-900 leading-snug">
                  <strong>¡Check-In registrado exitosamente!</strong><br />
                  Pulsa el botón verde para abrir el grupo de WhatsApp de Recepción y pegar el resumen del huésped.
                </div>
              </div>

              <div>
                <span className="text-[11px] font-bold text-zinc-400 uppercase tracking-widest block mb-1.5">
                  Vista Previa del Mensaje ({checkInSummaryModal.reservationTitle})
                </span>
                <pre className="bg-zinc-950 text-zinc-100 p-4 rounded-2xl text-[11.5px] font-mono leading-relaxed whitespace-pre-wrap select-all max-h-60 overflow-y-auto border border-zinc-800 shadow-inner">
                  {checkInSummaryModal.text}
                </pre>
              </div>
            </div>

            {/* Footer Buttons - Único botón principal */}
            <div className="p-5 bg-zinc-50 border-t border-zinc-100">
              <button
                type="button"
                onClick={async () => {
                  const textToSend = checkInSummaryModal.text;
                  await copyToClipboard(textToSend);
                  setCheckInSummaryModal(null);
                  openWhatsAppUrl({ text: textToSend });
                }}
                className="w-full py-4 bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-[14px] rounded-2xl transition-all shadow-lg shadow-emerald-600/25 flex items-center justify-center gap-2.5 cursor-pointer active:scale-98"
              >
                <MessageCircle size={20} />
                <span>Abrir WhatsApp y Pegar Resumen 💬</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
