"use client";

import { useState, useEffect, useRef, useMemo, useCallback, Suspense } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import { Search, RefreshCw, User, Users, ArrowDownLeft, ArrowUpRight, Clock, CheckCircle2, AlertCircle, Lock, Download, BedDouble, LogIn, FileText, UploadCloud, Camera, Upload, Wallet, Send, X, Plus, Minus, Edit, Loader2, Trash2, XCircle, AlertTriangle, Check, CheckCheck, LogOut, CreditCard, Sparkles, MessageCircle, Copy, Phone } from 'lucide-react';
import { getActiveEmployee, getRole, getOperatorForLog } from '@/lib/auth';
import { uploadGuestFile } from '@/lib/files-client';
import { sendGroupDeposit, groupDepositWarning } from '@/lib/group-deposit-client';
import { AnticipoComprobante, EMPTY_PROOF, isProofComplete, splitDepositIncrease, registerDepositIncome } from '@/components/AnticipoComprobante';
import { VoucherPicker, methodRequiresVoucher } from '@/components/VoucherPicker';
import { format, parseISO } from 'date-fns';
import { es } from 'date-fns/locale';
import { createDbClient } from '@/lib/db-client';
import { computeOtaSplit, getCapacityRules, getGroupExtraGuestFee, detectAndAdjustGroupGuests, areBookingsInSameGroup, isDummyOrInvalidPhone } from '@/lib/beds24-pure';
import { CHANNEL_COLLECT_OTAS, channelLabel } from '@/lib/channels';
import { isPlatformBooking } from '@/lib/reactivation-guard';
import { ChannelPill } from '@/components/ui/ChannelPill';
import { buildCheckInSummaryMessage, RECEPTION_WA_GROUP_URL, copyToClipboard, openWhatsAppUrl } from '@/lib/checkin-summary';
import { PhoneWithCountrySelect } from '@/components/PhoneWithCountrySelect';
import { GuestContactField } from '@/components/GuestContactField';
import { normalizePhone } from '@/lib/phone';
import { findWiseAccount, isWiseMxnNote } from '@/lib/wise-accounts';
import { findOtaNetAccount, addToAccountBalance } from '@/lib/ota-accounts';
import { hotelToday, isBeforeHotelToday, isPastPick, PAST_DATE_MESSAGE } from '@/lib/hotel-date';
import { HOTEL_MAPS_URL } from '@/lib/hotel-location';

// Base de datos a través de la pasarela del servidor (/api/db): requiere sesión y no usa la clave pública de Supabase
const supabase = createDbClient();

const ENVELOPES = Array.from({ length: 99 }, (_, i) => `S${String(i + 1).padStart(2, '0')}`);

// El sobre (S01-S99) solo identifica dónde quedó el efectivo: va al principio de la descripción y el dinero suma a la cuenta
function getFinanceAccountFields(accountId: string, envelope: string, baseDesc: string): { accountId: string | null, description: string } {
  return {
    accountId: accountId || null,
    description: envelope ? `${envelope} - ${baseDesc}` : baseDesc
  };
}

// Cuentas que pueden recibir efectivo (mismo criterio que Recepción)
function cashAccounts(accounts: any[], guestName?: string | null): any[] {
  const isUSD = String(guestName || '').toUpperCase().includes('(US DOLLARS)');
  return accounts.filter(acc => {
    const name = String(acc.name || '').trim().toUpperCase();
    if (!isUSD) return name === 'EFECTIVO';
    return acc.currency?.toUpperCase() === 'USD' && (name.includes('EFE') || name.includes('CASH') || name.includes('DLL'));
  });
}

function EnvelopeSelect({ value, onChange }: { value: string; onChange: (envelope: string) => void }) {
  return (
    <div className="space-y-1.5 text-left">
      <label className="text-[10px] font-semibold text-zinc-500 uppercase tracking-widest block pl-0.5">Número de sobre</label>
      <select
        value={value}
        onChange={e => onChange(e.target.value)}
        required
        className={`w-full border rounded-lg p-2.5 text-zinc-900 font-semibold text-[12px] focus:border-zinc-400 transition-all outline-none cursor-pointer ${value ? 'bg-white border-zinc-200' : 'bg-red-50 border-red-400'}`}
      >
        <option value="" disabled>Selecciona el número de sobre (S01 - S99)...</option>
        {ENVELOPES.map(env => <option key={env} value={env}>{env}</option>)}
      </select>
    </div>
  );
}

const TABS = ['Todas', 'Nuevas', 'Por Aprobar', 'Sin Anticipo', 'Directas', 'Airbnb', 'Booking.com', 'Expedia', 'Completadas', 'Canceladas', 'Bloqueos'];

// Días hacia atrás (por fecha de salida) que muestra la pestaña "Completadas"
const COMPLETED_HISTORY_DAYS = 30;

// Envíos de WhatsApp que se ven en el historial de una reserva antes de pulsar "Ver más"
const WA_LOGS_COLLAPSED = 5;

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


function StatusBadge({ status, isCheckedIn, isCheckedOut }: { status: string, isCheckedIn?: boolean, isCheckedOut?: boolean }) {
  if (status === 'cancelled') return (
    <span className="flex items-center gap-1 text-[11px] font-semibold text-rose-700 bg-rose-50 px-2 py-0.5 rounded-md border border-rose-100">
      <XCircle size={10} /> Cancelada
    </span>
  );
  if (isCheckedOut) return (
    <span className="flex items-center gap-1 text-[11px] font-semibold text-zinc-700 bg-zinc-100 px-2 py-0.5 rounded-md border border-zinc-200">
      <CheckCircle2 size={10} /> Check-out
    </span>
  );
  if (isCheckedIn) return (
    <span className="flex items-center gap-1 text-[11px] font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-md border border-emerald-100">
      <LogIn size={10} /> En Casa
    </span>
  );
  if (status === 'confirmed') return (
    <span className="flex items-center gap-1 text-[11px] font-semibold text-blue-700 bg-blue-50 px-2 py-0.5 rounded-md border border-blue-100">
      <CheckCircle2 size={10} /> Confirmada
    </span>
  );
  return (
    <span className="flex items-center gap-1 text-[11px] font-semibold text-amber-700 bg-amber-50 px-2 py-0.5 rounded-md border border-amber-100">
      <Clock size={10} /> Pendiente
    </span>
  );
}

const normalizeText = (text: string) => 
  (text || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

function fmtCurrency(amount: number, guestName?: string) {
  const isUSD = guestName?.toUpperCase().includes('(US DOLLARS)');
  const rounded = Math.round(amount || 0);
  return (isUSD ? 'USD$' : 'MX$') + rounded.toLocaleString('es-MX', { minimumFractionDigits: 0, maximumFractionDigits: 0 });
}

function getNightsBetweenDates(checkIn: string, checkOut: string): number {
  if (!checkIn || !checkOut) return 1;
  const d1 = new Date(checkIn + 'T12:00:00');
  const d2 = new Date(checkOut + 'T12:00:00');
  const diffTime = d2.getTime() - d1.getTime();
  const nights = Math.round(diffTime / (1000 * 60 * 60 * 24));
  return nights > 0 ? nights : 1;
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

function extractRoomNumber(roomName: string | null | undefined): string | null {
  if (!roomName) return null;
  const str = String(roomName).trim();
  
  // 1. Look for number or identifier inside parentheses e.g. "Apartamento de 3 dormitorios (301)" -> "301"
  const parenMatch = str.match(/\(([^)]+)\)/);
  if (parenMatch && parenMatch[1].trim()) {
    return parenMatch[1].trim();
  }
  
  // 2. Look for room numbers (e.g. 101, 202, 301, 501, 401, 101-107, etc.)
  const digitMatch = str.match(/\b([1-5]\d{2}[a-zA-Z]?|\d{3,4})\b/);
  if (digitMatch) {
    return digitMatch[1];
  }

  // 3. Fallback to generic room code pattern (e.g. "Hab 101", "PH-1", "A-102")
  const genericMatch = str.match(/(?:hab(?:itación)?|depto|apto|condo|ph|unit|unidad)?\s*[-#]?\s*([a-zA-Z0-9_-]{2,8})/i);
  if (genericMatch && genericMatch[1] && !['de', 'el', 'la', 'los', 'las', 'general', 'sin', 'del'].includes(genericMatch[1].toLowerCase())) {
    return genericMatch[1];
  }

  return null;
}

function addDaysToDateStr(dateStr: string, days: number): string {
  if (!dateStr) return '';
  const d = new Date(dateStr + 'T12:00:00');
  d.setDate(d.getDate() + days);
  return getLocalDateStr(d);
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

function isReservationNew(r: any): boolean {
  if (r && r.is_new_override !== undefined) return r.is_new_override;
  if (!r || r.is_acknowledged || r.status === 'cancelled') return false;
  return true;
}

// El calendario recuerda su primer día visible en sessionStorage: se deja ahí la fecha de llegada y se abre el calendario
const CALENDAR_START_KEY = 'jaroje_calendar_start_date';
function calendarStartFor(checkIn: unknown): string | null {
  if (!checkIn) return null;
  const d = parseISO(String(checkIn));
  if (isNaN(d.getTime())) return null;
  d.setHours(0, 0, 0, 0);
  return d.toISOString();
}

export default function ReservasList() {
  return (
    <Suspense fallback={<div className="flex items-center justify-center h-64"><div className="w-8 h-8 border-2 border-zinc-300 border-t-zinc-900 rounded-full animate-spin" /></div>}>
      <ReservasListInner />
    </Suspense>
  );
}

/** Reserva principal y, en grupos, el resto de habitaciones (sin repetir): a todas se les guarda el mismo correo */
const contactBookingIds = (r: { id: string | number; group_members?: Array<{ id: string | number }> | null }) =>
  [...new Set([r.id, ...(r.group_members || []).map(m => m.id)].map(String))];

function ReservasListInner() {
  const searchParams = useSearchParams();
  const router = useRouter();
  
  const getActiveUrlId = useCallback(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const winId = params.get('id');
      if (winId) return winId;
    }
    return searchParams.get('id');
  }, [searchParams]);

  const searchId = searchParams.get('id');
  const [reservas, setReservas] = useState<any[]>([]);
  const [billingRequests, setBillingRequests] = useState<any[]>([]);
  const [selectedRes, setSelectedRes] = useState<any | null>(null);
  const [separatedGroupIds, setSeparatedGroupIds] = useState<string[]>([]);
  const isOtaRes = useMemo(() => {
    if (!selectedRes) return false;
    const channels = [
      selectedRes.channel,
      selectedRes.referer,
      ...(Array.isArray(selectedRes.group_members) ? selectedRes.group_members.map((m: any) => m.channel || m.referer) : [])
    ].filter(Boolean).map(c => String(c).toLowerCase());
    return channels.some(ch => ['airbnb', 'booking', 'expedia', 'vrbo'].some(c => ch.includes(c)));
  }, [selectedRes]);
  const [isLoading, setIsLoading] = useState(true);
  const [activeTab, setActiveTab] = useState('Todas');
  const [search, setSearch] = useState('');
  const [tokenError, setTokenError] = useState(false);
  const [exportLoading, setExportLoading] = useState(false);
  const [isCheckedIn, setIsCheckedIn] = useState(false);
  const [checkInLoading, setCheckInLoading] = useState(false);
  const [ackLoading, setAckLoading] = useState(false);
  const [showPaymentFlow, setShowPaymentFlow] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState('efectivo');
  const [paymentReference, setPaymentReference] = useState('');
  const [paymentEnvelope, setPaymentEnvelope] = useState('');
  const [paymentAmount, setPaymentAmount] = useState('');
  const [paymentDescription, setPaymentDescription] = useState('');
  const [documentFile, setDocumentFile] = useState<File | null>(null);
  const [dniPreview, setDniPreview] = useState<string | null>(null);
  const [voucherPreview, setVoucherPreview] = useState<string | null>(null);
  const [voucherFile, setVoucherFile] = useState<File | null>(null);
  const [voucherUploadLoading, setVoucherUploadLoading] = useState<boolean>(false);
  const [checkInSummaryModal, setCheckInSummaryModal] = useState<{ show: boolean; text: string; reservationTitle: string; copied: boolean } | null>(null);
  const [zoomImage, setZoomImage] = useState<string | null>(null);
  // Archivos de huespedes (DNI, vouchers, comprobantes):
  //  - Imagenes: visor propio con X arriba a la derecha (no se sale de la app).
  //  - PDF: pestana nueva (Android y ordenador ya muestran su propia barra con X), salvo en iPhone instalado como web app,
  //    donde un enlace a otra pestana se abre en la misma ventana sin barra ni boton para volver: ahi se usa el visor.
  const openGuestFile = (e: React.MouseEvent, url?: string | null) => {
    if (!url) return;
    const isPdf = /\.pdf(?:[?#].*)?$/i.test(url);
    const isIosStandalone = typeof navigator !== 'undefined' && (navigator as any).standalone === true;
    if (isPdf && !isIosStandalone) return;
    e.preventDefault();
    setZoomImage(url);
  };

  const [showAcknowledgeGroupModal, setShowAcknowledgeGroupModal] = useState(false);
  const [acknowledgeGroupMembers, setAcknowledgeGroupMembers] = useState<any[]>([]);
  const [selectedAckMemberIds, setSelectedAckMemberIds] = useState<string[]>([]);
  const [ackGroupTargetRes, setAckGroupTargetRes] = useState<any>(null);

  useEffect(() => {
    if (showPaymentFlow && selectedRes) {
      if (selectedRes.document_url) {
        setDniPreview(selectedRes.document_url);
      }
    }
  }, [showPaymentFlow, selectedRes]);
  const [accounts, setAccounts] = useState<any[]>([]);
  const [transferApprovalModal, setTransferApprovalModal] = useState<{
    receiptId: string;
    bookingId: string;
    guestName: string;
    amount: number;
    notes?: string;
    accountId: string;
    detectedAccountName: string;
  } | null>(null);
  const [approvalAmountInput, setApprovalAmountInput] = useState<string>('');
  const [capacitySettings, setCapacitySettings] = useState<Record<string, { base: number; max: number }> | null>(null);
  const docInputCameraRef = useRef<HTMLInputElement>(null);
  const docInputGalleryRef = useRef<HTMLInputElement>(null);
  const fileVoucherCameraRef = useRef<HTMLInputElement>(null);
  const fileVoucherGalleryRef = useRef<HTMLInputElement>(null);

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

  const [reassigningRes, setReassigningRes] = useState<any | null>(null);
  const [showReassignModal, setShowReassignModal] = useState(false);
  const [targetRoomName, setTargetRoomName] = useState('');
  const [reassignLoading, setReassignLoading] = useState(false);
  const [availableRooms, setAvailableRooms] = useState<Record<string, boolean>>({});
  const [loadingAvailability, setLoadingAvailability] = useState(false);
  const [reassignedPrice, setReassignedPrice] = useState<string>('');
  const [reassignedDailyRate, setReassignedDailyRate] = useState<string>('');
  const [previewBreakdown, setPreviewBreakdown] = useState<any>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [isCategoryChanged, setIsCategoryChanged] = useState(false);
  const [checkInSelectedIds, setCheckInSelectedIds] = useState<string[]>([]);

  const isReassigningOta = useMemo(() => {
    if (!reassigningRes || !reassigningRes.channel) return false;
    const ch = String(reassigningRes.channel).toLowerCase();
    return ['airbnb', 'booking', 'expedia'].some(c => ch.includes(c));
  }, [reassigningRes]);

  // Estados para búsqueda por fecha
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [userRole, setUserRole] = useState<string | null>(null);
  // Claves de WiFi y portón para los mensajes al huésped: las da el servidor (no están escritas en esta página)
  const [accessCodes, setAccessCodes] = useState<{ wifiNetwork: string; wifiPassword: string; gateCode: string } | null>(null);
  useEffect(() => {
    fetch('/api/reservas/access-info', { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then(d => { if (d?.codes) setAccessCodes(d.codes); })
      .catch(() => {});
  }, []);
  // Plantillas automáticas de WhatsApp que no llegaron y ya no se reintentan, por id de reserva
  const [whatsappAlerts, setWhatsappAlerts] = useState<Record<string, { template: string; attempts: number }[]>>({});
  // Reservas de OTA que entraron por debajo del precio mínimo y el gerente aún no ha revisado, por id de reserva
  const [floorAlerts, setFloorAlerts] = useState<Record<string, { channel: string; price: number; floor: number }>>({});
  const [reviewingFloorAlert, setReviewingFloorAlert] = useState<string | null>(null);
  // El historial de completadas solo se pide a partir de que se abre su pestaña, para no alargar la carga normal
  const completedHistoryRef = useRef(false);
  const reservasRequest = useRef(0); // para que una carga atrasada (sin historial) no pise a una más nueva
  const whatsappAlertsRequest = useRef(0); // para que una respuesta atrasada no pise a una más nueva
  const [showWhatsappAlerts, setShowWhatsappAlerts] = useState(false);
  const [showAllWhatsappAlerts, setShowAllWhatsappAlerts] = useState(false);
  const [selectedMessageIndex, setSelectedMessageIndex] = useState<number>(1);
  const [copiedManualSuccess, setCopiedManualSuccess] = useState<boolean>(false);
  const [sendingTemplate, setSendingTemplate] = useState<boolean>(false);
  const [showGuestPortalIframe, setShowGuestPortalIframe] = useState<string | null>(null);
  const [portalIframeKey, setPortalIframeKey] = useState(0);

  // Estados para edición de reserva (Admin)
  const [isEditingRes, setIsEditingRes] = useState(false);
  const [editGuestName, setEditGuestName] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editAdults, setEditAdults] = useState(1);
  const [editChildren, setEditChildren] = useState(0);
  const [editPrice, setEditPrice] = useState('');
  const [editDailyRate, setEditDailyRate] = useState('');
  const [editDeposit, setEditDeposit] = useState('');
  const [editProof, setEditProof] = useState(EMPTY_PROOF);
  const [editNotes, setEditNotes] = useState('');
  const [editGroupMembers, setEditGroupMembers] = useState<any[]>([]);
  const [approvingReceiptId, setApprovingReceiptId] = useState<string | null>(null);
  const [rejectionNotes, setRejectionNotes] = useState<Record<string, string>>({});
  const [portalShowCardPayment, setPortalShowCardPayment] = useState(true);
  const [portalTransferAccount, setPortalTransferAccount] = useState('santander');
  const [portalLanguage, setPortalLanguage] = useState('es');
  const [portalMuteNotifications, setPortalMuteNotifications] = useState(false);
  const [waLogs, setWaLogs] = useState<any[]>([]);
  const [waOtaLogs, setWaOtaLogs] = useState<any[]>([]);
  const [waExcludedContact, setWaExcludedContact] = useState<{ excluded: boolean; name: string; source: 'personal' | 'employee' | 'admin' } | null>(null);
  const [waLogsLoading, setWaLogsLoading] = useState(false);
  const [waLogsError, setWaLogsError] = useState<string | null>(null);
  // Id de la reserva cuyo historial se ve completo: al abrir otra vuelve a salir recortado
  const [waLogsExpandedFor, setWaLogsExpandedFor] = useState<string | null>(null);
  const [isEditingNotes, setIsEditingNotes] = useState(false);
  const [savingNotesOnly, setSavingNotesOnly] = useState(false);
  const [savingPhoneOnly, setSavingPhoneOnly] = useState(false);
  const [phoneSavedSuccess, setPhoneSavedSuccess] = useState(false);

  const formatWaDateTime = (iso?: string | null) => {
    if (!iso) return '—';
    try {
      return new Intl.DateTimeFormat('es-MX', {
        timeZone: 'America/Mexico_City',
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
        hour12: true,
      }).format(new Date(iso));
    } catch {
      return String(iso);
    }
  };

  const fetchWaLogs = useCallback(async (resObj: any) => {
    if (!resObj || !resObj.id || resObj.id === 'walkin' || resObj.status === 'black') {
      setWaLogs([]);
      setWaOtaLogs([]);
      setWaExcludedContact(null);
      setWaLogsError(null);
      return;
    }
    setWaLogsLoading(true);
    setWaLogsError(null);
    try {
      const memberIds = Array.isArray(resObj.group_members) && resObj.group_members.length > 0
        ? resObj.group_members.map((m: any) => String(m.id)).join(',')
        : '';
      const rawPhone = resObj.guest_phone || resObj.phone || resObj.mobile || resObj.guestPhone || '';
      const qs = new URLSearchParams({ reservationId: String(resObj.id) });
      if (memberIds) qs.set('memberIds', memberIds);
      if (rawPhone) qs.set('phone', String(rawPhone));

      const resp = await fetch(`/api/whatsapp/logs?${qs.toString()}`, { cache: 'no-store' });
      const json = await resp.json();
      if (!resp.ok || !json.success) {
        throw new Error(json.error || 'No se pudo cargar el historial de WhatsApp');
      }
      setWaLogs(Array.isArray(json.logs) ? json.logs : []);
      setWaOtaLogs(Array.isArray(json.otaLogs) ? json.otaLogs : []);
      setWaExcludedContact(json.excludedContact?.excluded ? json.excludedContact : null);
    } catch (err: any) {
      setWaLogsError(err?.message || 'Error cargando envíos de WhatsApp');
      setWaLogs([]);
      setWaOtaLogs([]);
      setWaExcludedContact(null);
    } finally {
      setWaLogsLoading(false);
    }
  }, []);

  const handleSavePhoneOnly = async () => {
    if (!selectedRes) return;
    setSavingPhoneOnly(true);
    try {
      const rawVal = editPhone.trim();
      const cleanPhone = rawVal ? normalizePhone(rawVal, selectedRes?.country2 || selectedRes?.country) : '';
      const primaryId = selectedRes.id;
      const memberIds = Array.isArray(selectedRes.group_members) && selectedRes.group_members.length > 0
        ? selectedRes.group_members.map((m: any) => m.id)
        : [primaryId];

      // 1. Guardar en local_reservas (beds24_reservations está cerrada y esa escritura no hacía nada)
      await Promise.all(memberIds.map(async (mId: any) => {
        try {
          await supabase
            .from('local_reservas')
            .update({ phone: cleanPhone })
            .eq('id', Number(mId));
        } catch (_) {}
      }));

      // 2. Sincronizar vía API PUT /api/reservas para Beds24
      try {
        await fetch('/api/reservas', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: primaryId,
            phone: cleanPhone,
            b24BookingId: selectedRes.b24_booking_id || selectedRes.booking_id
          })
        });
      } catch (apiErr) {
        console.warn("Error sincronizando teléfono con Beds24:", apiErr);
      }

      // 3. Actualizar estado local
      setSelectedRes((prev: any) => prev ? { ...prev, guest_phone: cleanPhone, phone: cleanPhone, mobile: cleanPhone } : null);
      setReservas((prev: any[]) => prev.map((r: any) => (r.id === primaryId || memberIds.includes(r.id)) ? { ...r, guest_phone: cleanPhone, phone: cleanPhone, mobile: cleanPhone } : r));

      setPhoneSavedSuccess(true);
      setTimeout(() => setPhoneSavedSuccess(false), 2500);
    } catch (err: any) {
      console.error("Error guardando teléfono:", err);
      alert("Error al guardar teléfono: " + (err.message || 'Error desconocido'));
    } finally {
      setSavingPhoneOnly(false);
    }
  };

  const handleSaveNotesOnlyInReservas = async () => {
    if (!selectedRes) return;
    setSavingNotesOnly(true);
    try {
      const res = await fetch('/api/reservas', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: selectedRes.id,
          notes: editNotes
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Error al guardar la observación');
      setSelectedRes((prev: any) => prev ? { ...prev, notes: editNotes, comments: editNotes } : null);
      setReservas((prev: any[]) => prev.map(r => String(r.id) === String(selectedRes.id) ? { ...r, notes: editNotes, comments: editNotes } : r));
      setIsEditingNotes(false);
      alert('✅ Observación guardada con éxito.');
    } catch (err: any) {
      alert(`⚠️ ${err.message || 'Error al guardar observación'}`);
    } finally {
      setSavingNotesOnly(false);
    }
  };

  const [editCheckIn, setEditCheckIn] = useState('');
  const [editCheckOut, setEditCheckOut] = useState('');
  const [saveEditLoading, setSaveEditLoading] = useState(false);

  // Estados para registrar abono dedicado
  const [showAbonoFlow, setShowAbonoFlow] = useState(false);
  const [abonoAmount, setAbonoAmount] = useState('');
  const [abonoVoucher, setAbonoVoucher] = useState<File | null>(null);
  const [abonoPaymentMethod, setAbonoPaymentMethod] = useState<'efectivo' | 'tarjeta' | 'transferencia' | null>(null);
  const [abonoAccountId, setAbonoAccountId] = useState('');
  const [abonoEnvelope, setAbonoEnvelope] = useState('');
  const [abonoLoading, setAbonoLoading] = useState(false);
  const [abonoGrupalMode, setAbonoGrupalMode] = useState(false);
  const [abonoTargetBookingId, setAbonoTargetBookingId] = useState('group');
  const [rebalancingGroup, setRebalancingGroup] = useState(false);

  // Estados para extensión de estancia
  const [showExtensionFlow, setShowExtensionFlow] = useState(false);
  const [extensionNights, setExtensionNights] = useState(1);
  const [extensionCustomPrice, setExtensionCustomPrice] = useState('');
  const [extensionRegisterPayment, setExtensionRegisterPayment] = useState(true);
  const [extensionPaymentMethod, setExtensionPaymentMethod] = useState<'efectivo' | 'tarjeta' | 'transferencia' | null>(null);
  const [extensionAccountId, setExtensionAccountId] = useState('');
  const [extensionEnvelope, setExtensionEnvelope] = useState('');
  const [extensionVoucher, setExtensionVoucher] = useState<File | null>(null);
  const [extensionLoading, setExtensionLoading] = useState(false);

  // Estados para abonar/editar anticipo rápido en detalles
  const [isEditingDepositInline, setIsEditingDepositInline] = useState(false);
  const [inlineDepositValue, setInlineDepositValue] = useState('');
  const [inlineDepositLoading, setInlineDepositLoading] = useState(false);

  useEffect(() => {
    if (selectedRes) {
      setShowPaymentFlow(false);
      setIsCheckedIn(selectedRes.is_checked_in || false);
      setIsEditingRes(false);
      setIsEditingDepositInline(false);
      setInlineDepositValue('');
      setEditGuestName(selectedRes.guest_name || '');
      const rawResPhone = selectedRes.guest_phone || selectedRes.phone || selectedRes.mobile || '';
      setEditPhone(isDummyOrInvalidPhone(rawResPhone, selectedRes.notes, selectedRes.channel) ? '' : rawResPhone);
      setEditAdults(Number(selectedRes.display_num_adult !== undefined ? selectedRes.display_num_adult : (selectedRes.num_adult || 1)));
      setEditChildren(Number(selectedRes.display_num_child !== undefined ? selectedRes.display_num_child : (selectedRes.num_child || 0)));
      const priceEstimate = selectedRes.price_estimate || 0;
      const nights = selectedRes.nights || 1;
      const isGroup = selectedRes.is_group_card && Array.isArray(selectedRes.group_members);
      setEditPrice(String(priceEstimate));
      if (isGroup && selectedRes.group_members.length > 0) {
        const firstMemberPrice = Number(selectedRes.group_members[0].price_estimate || selectedRes.group_members[0].price || 0);
        const firstMemberNights = selectedRes.group_members[0].nights || nights;
        setEditDailyRate(String(Math.round(firstMemberPrice / firstMemberNights)));
      } else {
        setEditDailyRate(String(Math.round(priceEstimate / nights)));
      }
      setEditDeposit(String(selectedRes.deposit || '0'));
      setEditProof(EMPTY_PROOF);
      setEditNotes(selectedRes.notes || '');
      setEditCheckIn(selectedRes.arrival || selectedRes.check_in || '');
      setEditCheckOut(selectedRes.departure || selectedRes.check_out || '');
      
      setShowAbonoFlow(false);
      setAbonoAmount('');
      setAbonoPaymentMethod(null);
      setAbonoAccountId('');

      setShowExtensionFlow(false);
      setExtensionNights(1);
      setExtensionCustomPrice('');
      setExtensionRegisterPayment(true);
      setExtensionPaymentMethod(null);
      setExtensionAccountId('');
      setExtensionVoucher(null);
      setExtensionLoading(false);

      // Cargar ajustes de portal para la reserva seleccionada
      setPortalShowCardPayment(true);
      setPortalTransferAccount('santander');
      setPortalLanguage('es');
      setPortalMuteNotifications(false);
      (async () => {
        try {
          const { data, error } = await supabase
            .from('booking_portal_settings')
            .select('show_card_payment, transfer_account, language, mute_notifications')
            .eq('booking_id', String(selectedRes.id))
            .maybeSingle();
          if (!error && data) {
            setPortalShowCardPayment(data.show_card_payment);
            setPortalTransferAccount(data.transfer_account);
            setPortalLanguage(data.language || 'es');
            setPortalMuteNotifications(data.mute_notifications || false);
            const isEnglishGuest = (data.language === 'en' || selectedRes.guest_country === 'US' || selectedRes.country === 'US');
            if (isEnglishGuest) setPortalLanguage('en');
          } else {
            const isEnglishGuest = (selectedRes.guest_country === 'US' || selectedRes.country === 'US');
            if (isEnglishGuest) setPortalLanguage('en');
          }
        } catch (e) {
          console.error("Error loading portal settings:", e);
        }
      })();
      fetchWaLogs(selectedRes);
    } else {
      setReassigningRes(null);
      setShowReassignModal(false);
      setTargetRoomName('');
      setAvailableRooms({});
      setIsEditingRes(false);
      setIsEditingDepositInline(false);
      setInlineDepositValue('');
      setEditDailyRate('');
      setEditDeposit('');
      setEditNotes('');
      setEditCheckIn('');
      setEditCheckOut('');
      
      setShowAbonoFlow(false);
      setAbonoAmount('');
      setAbonoPaymentMethod(null);
      setAbonoAccountId('');
      setAbonoTargetBookingId('group');

      setShowExtensionFlow(false);
      setExtensionNights(1);
      setExtensionCustomPrice('');
      setExtensionRegisterPayment(true);
      setExtensionPaymentMethod(null);
      setExtensionAccountId('');
      setExtensionVoucher(null);
      setExtensionLoading(false);
      setCheckInSelectedIds([]);

      setPortalMuteNotifications(false);
      setWaLogs([]);
      setWaOtaLogs([]);
      setWaExcludedContact(null);
      setWaLogsError(null);
    }
  }, [selectedRes, fetchWaLogs]);

  const handleCloseModal = () => {
    setSelectedRes(null);
    if (typeof window !== 'undefined') {
      window.history.replaceState(null, '', '/reservas');
    }
    setDniPreview(null);
    setDocumentFile(null);
    setShowPaymentFlow(false);
    setShowAbonoFlow(false);
    setShowExtensionFlow(false);
    setShowGuestPortalIframe(null);
    setPaymentMethod('efectivo');
    setPaymentReference(''); setPaymentEnvelope('');
    setPaymentAmount('');
    setPaymentDescription('');
    setIsEditingRes(false);
    if (searchParams.get('id')) {
      router.replace('/reservas', { scroll: false });
    }
  };

  const handleUpdatePortalSettings = async (showCard: boolean, account: string, languageCode: string, mute: boolean) => {
    if (!selectedRes) return;
    try {
      const res = await fetch('/api/reservas/portal-settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bookingId: String(selectedRes.id),
          showCardPayment: showCard,
          transferAccount: account,
          language: languageCode,
          muteNotifications: mute
        })
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Error al guardar');
      setPortalShowCardPayment(showCard);
      setPortalTransferAccount(account);
      setPortalLanguage(languageCode);
      setPortalMuteNotifications(mute);
      // Forzar recarga del iframe de vista previa
      setPortalIframeKey(prev => prev + 1);
    } catch (e: any) {
      console.error("Error updating portal settings:", e);
      alert("Error al actualizar la configuración del portal: " + e.message);
    }
  };

  // El sobre nunca se preselecciona y se limpia al cambiar de método o de reserva
  useEffect(() => { setAbonoEnvelope(''); }, [abonoPaymentMethod, selectedRes?.id]);

  useEffect(() => {
    setPaymentEnvelope('');
    if (paymentMethod === 'efectivo') setPaymentReference(cashAccounts(accounts, selectedRes?.guest_name)[0]?.id || '');
  }, [paymentMethod, accounts, selectedRes?.id]);

  useEffect(() => {
    setExtensionEnvelope('');
    setExtensionAccountId(extensionPaymentMethod === 'efectivo' ? cashAccounts(accounts, selectedRes?.guest_name)[0]?.id || '' : '');
  }, [extensionPaymentMethod, selectedRes?.id]);

  // Auto-seleccionar primera cuenta compatible para abono de anticipo
  useEffect(() => {
    if (!abonoPaymentMethod) {
      setAbonoAccountId('');
      return;
    }
    const compatible = accounts.filter(acc => {
      const isUSD = selectedRes?.guest_name?.toUpperCase().includes('(US DOLLARS)');
      if (isUSD) {
        const isUSDAcc = acc.currency?.toUpperCase() === 'USD';
        if (!isUSDAcc) return false;
        
        const name = acc.name.trim().toUpperCase();
        if (abonoPaymentMethod === 'efectivo') {
          return name.includes('EFE') || name.includes('CASH') || name.includes('DLL');
        }
        return !name.includes('EFE') && !name.includes('CASH');
      } else {
        const name = acc.name.trim().toUpperCase();
        if (abonoPaymentMethod === 'efectivo') {
          return name === 'EFECTIVO';
        }
        if (abonoPaymentMethod === 'tarjeta') {
          return name === 'HSBC FISCAL' || name === 'MERCADO PAGO';
        }
        if (abonoPaymentMethod === 'transferencia') {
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
  }, [abonoPaymentMethod, accounts, selectedRes]);

  useEffect(() => {
    if (showPaymentFlow && selectedRes) {
      const isOta = selectedRes.channel && CHANNEL_COLLECT_OTAS.some(c => (selectedRes.channel || '').toLowerCase().includes(c));
      const balanceVal = isOta ? 0 : Math.max(0, (selectedRes.price_estimate || selectedRes.price || 0) - (selectedRes.deposit || 0));
      
      if (balanceVal > 0) {
        setPaymentAmount(balanceVal.toString());
      } else {
        setPaymentAmount('');
      }
    }
  }, [showPaymentFlow, selectedRes]);

  // Bloquear el scroll del body principal cuando el modal de detalles está abierto (evita fugas de scroll en móviles)
  useEffect(() => {
    if (selectedRes) {
      document.body.style.overflow = 'hidden';
      document.body.style.position = 'fixed';
      document.body.style.width = '100%';
    } else {
      document.body.style.overflow = '';
      document.body.style.position = '';
      document.body.style.width = '';
    }
    return () => {
      document.body.style.overflow = '';
      document.body.style.position = '';
      document.body.style.width = '';
    };
  }, [selectedRes]);

  // Consultar disponibilidad real de habitaciones en las fechas de la reserva
  useEffect(() => {
    if (showReassignModal && reassigningRes && reassigningRes.check_in && reassigningRes.check_out) {
      const fetchAvailability = async () => {
        setLoadingAvailability(true);
        try {
          const res = await fetch(`/api/availability?checkIn=${reassigningRes.check_in}&checkOut=${reassigningRes.check_out}&t=${Date.now()}`);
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
      fetchAvailability();
    }
  }, [showReassignModal, reassigningRes]);

  // Efecto para recargar tarifas y detectar cambio de categoría en reasignación
  useEffect(() => {
    if (showReassignModal && reassigningRes && targetRoomName) {
      const changed = !isReassigningOta && !isSameRoomCategory(reassigningRes.room || '', targetRoomName);
      setIsCategoryChanged(changed);
      const resNights = Math.max(1, reassigningRes.nights || (reassigningRes.check_in && reassigningRes.check_out ? Math.round((new Date(reassigningRes.check_out + 'T12:00:00').getTime() - new Date(reassigningRes.check_in + 'T12:00:00').getTime()) / (1000 * 60 * 60 * 24)) : 1));

      if (changed) {
        const fetchPreview = async () => {
          setPreviewLoading(true);
          try {
            const res = await fetch('/api/reservas', {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                id: reassigningRes.id,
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
              const currentTotal = Number(reassigningRes.price_estimate || reassigningRes.price || 0);
              setReassignedDailyRate(String(Math.round(currentTotal / resNights)));
              setReassignedPrice(String(currentTotal));
              setPreviewBreakdown(null);
            }
          } catch (err) {
            console.error("Error al obtener preview de precio:", err);
            const currentTotal = Number(reassigningRes.price_estimate || reassigningRes.price || 0);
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
  }, [targetRoomName, reassigningRes, showReassignModal]);

  const handleReassignRoom = async () => {
    if (getRole() !== 'admin') {
      alert('⚠️ Sólo los administradores pueden reasignar habitaciones.');
      return;
    }
    if (!reassigningRes || !targetRoomName) return;

    const resNights = Math.max(1, reassigningRes.nights || (reassigningRes.check_in && reassigningRes.check_out ? Math.round((new Date(reassigningRes.check_out + 'T12:00:00').getTime() - new Date(reassigningRes.check_in + 'T12:00:00').getTime()) / (1000 * 60 * 60 * 24)) : 1));
    const oldPVal = Number(reassigningRes.price_estimate || reassigningRes.price || 0);
    const oldP = oldPVal.toLocaleString('es-MX');

    const finalPrice = isCategoryChanged && reassignedPrice !== '' 
      ? Number(reassignedPrice) 
      : (isCategoryChanged && reassignedDailyRate !== '' ? Math.round(Number(reassignedDailyRate) * resNights) : oldPVal);

    if (!confirm(`¿Confirmas reasignar la reserva de ${reassigningRes.guest_name || ''} a la Habitación ${targetRoomName}?`)) {
      return;
    }

    setReassignLoading(true);
    try {
      const res = await fetch('/api/reservas', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: reassigningRes.id,
          roomName: targetRoomName,
          ...(isReassigningOta ? {} : { price: finalPrice })
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Error al reasignar la habitación');

      if (isCategoryChanged) {
        const finalPriceFmt = finalPrice.toLocaleString('es-MX');
        alert(`✅ Habitación reasignada exitosamente a la ${targetRoomName}.\nLa tarifa se actualizó a MX$${finalPriceFmt} debido al cambio de categoría.`);
      } else {
        alert(`✅ Habitación reasignada exitosamente a la ${targetRoomName}. La tarifa original de MX$${oldP} se mantuvo congelada.`);
      }

      // Registrar log de reasignación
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
              text: `${reassigningRes.guest_name} ${reassigningRes.num_adult || 1}/${reassigningRes.num_child || 0} (ID: ${reassigningRes.id}) de la Habitación ${reassigningRes.room || reassigningRes.room_name || 'Sin asignar'} - Reasignó la habitación a ${targetRoomName}.${data.recalculated_price ? ` Precio actualizado: $${data.old_price} → $${data.recalculated_price}` : ''}`,
              reasignacion: {
                bookingId: reassigningRes.id,
                guestName: reassigningRes.guest_name,
                fromRoom: reassigningRes.room || reassigningRes.room_name || 'Sin asignar',
                toRoom: targetRoomName,
                oldPrice: data.old_price || undefined,
                newPrice: data.recalculated_price || undefined
              }
            })
          })
        });
      } catch (logErr) {
        console.error("Error registrando log de reasignación:", logErr);
      }

      setReassigningRes(null);
      setShowReassignModal(false);
      setTargetRoomName('');
      
      // Actualizar estado local reactivo al vuelo para evitar tiempos de espera
      const updatedRoomName = data.room_name || `Habitación ${targetRoomName}`;
      const priceUpdate: any = { room_name: updatedRoomName, room: targetRoomName };
      if (data.recalculated_price !== undefined) {
        priceUpdate.price_estimate = data.recalculated_price;
        priceUpdate.price = data.recalculated_price;
        priceUpdate.balance = data.recalculated_price - (reassigningRes.deposit || 0);
      }

      setSelectedRes((prev: any) => {
        if (!prev) return null;
        if (prev.is_group_card && Array.isArray(prev.group_members)) {
          const updatedMembers = prev.group_members.map((m: any) => 
            String(m.id) === String(reassigningRes.id) ? { ...m, ...priceUpdate } : m
          );
          const consolidatedRoomNames = updatedMembers.map((m: any) => m.room_name || m.room).filter(Boolean).join(', ');
          const consolidatedPrice = updatedMembers.reduce((sum: number, m: any) => sum + Number(m.price_estimate || m.price || 0), 0);
          const consolidatedDeposit = updatedMembers.reduce((sum: number, m: any) => sum + Number(m.deposit || 0), 0);
          const consolidatedBalance = updatedMembers.reduce((sum: number, m: any) => {
            const isOta = m.channel && ['airbnb', 'booking', 'expedia'].some((c: string) => m.channel.toLowerCase().includes(c));
            const bBal = isOta ? 0 : (m.balance !== undefined && m.balance !== null ? Number(m.balance) : Math.max(0, Number(m.price_estimate || m.price || 0) - Number(m.deposit || 0)));
            return sum + bBal;
          }, 0);

          return { 
            ...prev, 
            room_name: consolidatedRoomNames,
            price_estimate: consolidatedPrice,
            price: consolidatedPrice,
            deposit: consolidatedDeposit,
            balance: consolidatedBalance,
            group_members: updatedMembers 
          };
        } else if (String(prev.id) === String(reassigningRes.id)) {
          return { ...prev, ...priceUpdate };
        }
        return prev;
      });

      setReservas(prev => prev.map(r => r.id === reassigningRes.id ? { ...r, ...priceUpdate } : r));
      
      // Retrasar consulta de Beds24 para dar tiempo a que se propague el cambio
      setTimeout(() => {
        fetchReservas();
      }, 3000);
    } catch (err: any) {
      console.error(err);
      alert(`❌ Error al reasignar habitación:\n\n${err.message}`);
    } finally {
      setReassignLoading(false);
    }
  };

  const buildGroupCard = useCallback((allMembers: any[]) => {
    if (!allMembers || allMembers.length === 0) return null;
    if (allMembers.length === 1) return allMembers[0];

    const r = allMembers[0];
    const consolidatedId = r.id;
    const consolidatedGuestName = r.guest_name;
    
    const consolidatedRoomNames = allMembers
      .map(m => m.room_name || m.room)
      .filter(Boolean)
      .join(', ');

    const consolidatedPrice = allMembers.reduce((sum, m) => sum + Number(m.price_estimate || m.price || 0), 0);
    const rawConsolidatedDeposit = allMembers.reduce((sum, m) => sum + Number(m.deposit || 0), 0);
    const consolidatedDeposit = Math.min(consolidatedPrice, rawConsolidatedDeposit);
    const isAllOta = allMembers.every(m => m.channel && ['airbnb', 'booking', 'expedia'].some((c: string) => m.channel.toLowerCase().includes(c)));
    const isAllSettled = allMembers.every(m => m.is_checked_in || m.checked_in === true || m.is_checked_out || m.checked_out === true);
    const consolidatedBalance = (isAllOta || isAllSettled) ? 0 : Math.max(0, consolidatedPrice - consolidatedDeposit);

    const adjResult = detectAndAdjustGroupGuests(allMembers, capacitySettings || undefined);
    const consolidatedAdults = adjResult.groupTotalAdults;
    const consolidatedChildren = adjResult.groupTotalChildren;
    const isAnyNew = allMembers.some(m => isReservationNew(m));

    const consolidatedReceipts = allMembers.reduce((arr, m) => {
      if (Array.isArray(m.transfer_receipts)) {
        return [...arr, ...m.transfer_receipts];
      }
      return arr;
    }, [] as any[]);

    return {
      ...r,
      id: consolidatedId,
      guest_name: consolidatedGuestName,
      room_name: consolidatedRoomNames,
      price_estimate: consolidatedPrice,
      price: consolidatedPrice,
      price_per_night: undefined,
      deposit: consolidatedDeposit,
      balance: consolidatedBalance,
      num_adult: consolidatedAdults,
      num_child: consolidatedChildren,
      is_group_card: true,
      group_members: adjResult.members,
      is_new_override: isAnyNew,
      transfer_receipts: consolidatedReceipts
    };
  }, [capacitySettings]);

  const groupReservations = useCallback((reservationsList: any[]) => {
    const grouped: any[] = [];
    const processedIds = new Set<string>();

    reservationsList.forEach(r => {
      if (processedIds.has(String(r.id))) return;

      const siblings = reservationsList.filter(o => areBookingsInSameGroup(r, o));

      if (siblings.length > 0) {
        const allMembers = [r, ...siblings];
        allMembers.forEach(m => processedIds.add(String(m.id)));

        const isGroupSeparated = allMembers.some(m => separatedGroupIds.includes(String(m.id)));
        if (isGroupSeparated) {
          allMembers.forEach((m, idx) => {
            grouped.push({
              ...m,
              is_separated_group_member: true,
              group_sibling_ids: allMembers.map(x => String(x.id)),
              group_total_rooms: allMembers.length,
              group_room_index: idx + 1,
              display_num_adult: Number(m.num_adult || 1),
              display_num_child: Number(m.num_child || 0)
            });
          });
        } else {
          grouped.push(buildGroupCard(allMembers));
        }
      } else {
        processedIds.add(String(r.id));
        grouped.push({
          ...r,
          display_num_adult: Number(r.num_adult || 1),
          display_num_child: Number(r.num_child || 0)
        });
      }
    });

    return grouped;
  }, [buildGroupCard, separatedGroupIds]);

  // 1. Sincronizar ID de la URL -> Estado local (La URL manda siempre, grupos consolidados por defecto)
  useEffect(() => {
    const activeId = getActiveUrlId();
    if (activeId) {
      if (reservas.length > 0) {
        // Buscar en la lista agrupada para abrir la tarjeta consolidada por defecto
        const grouped = groupReservations(reservas);
        const found = grouped.find((r: any) => 
          String(r.id) === activeId || 
          (r.is_group_card && Array.isArray(r.group_members) && r.group_members.some((m: any) => String(m.id) === activeId)) ||
          (r.group_sibling_ids && r.group_sibling_ids.includes(activeId))
        ) || reservas.find(r => String(r.id) === activeId);

        if (found) {
          setSelectedRes(found);
          const today = getLocalDateStr();
          const isCompleted = found.is_checked_out || found.check_out < today;
          const isCancelled = found.status === 'cancelled' || found.status === '0';
          if (isCancelled) {
            setActiveTab('Canceladas');
          } else {
            setActiveTab(isCompleted ? 'Completadas' : 'Todas');
          }
        } else {
          setSelectedRes(null);
        }
      }
    } else {
      setSelectedRes(null);
    }
  }, [reservas, searchParams, groupReservations, getActiveUrlId]);

  // 2. Limpieza preventiva al desmontar el componente (al volver a Calendario u otra vista)
  useEffect(() => {
    return () => {
      setSelectedRes(null);
    };
  }, []);

  const handleConfirmCheckIn = async () => {
    if (checkInSelectedIds.length === 0) {
      alert('⚠️ Por favor, selecciona al menos una habitación para hacer check-in.');
      return;
    }

    const channel = (selectedRes?.channel || '').toLowerCase();
    const isOta = channel.includes('booking') || channel.includes('expedia') || channel.includes('airbnb') || channel.includes('agoda');
    const cleanDigits = (editPhone || '').replace(/\D/g, '');
    if (isOta && (cleanDigits.length < 8 || editPhone.includes('@') || cleanDigits.startsWith('0000') || isDummyOrInvalidPhone(editPhone, selectedRes?.notes, selectedRes?.channel))) {
      alert(`🚨 TELÉFONO OBLIGATORIO:\nEsta reserva proviene de ${selectedRes?.channel || 'Booking / Expedia'}.\nEs estrictamente obligatorio registrar el número de WhatsApp del huésped para enviarle las plantillas de bienvenida, claves de acceso y portal digital.`);
      return;
    }

    setCheckInLoading(true);
    try {
      let document_url = null;
      let voucher_url: string | null = null;

      // 0. Subir DNI/Pasaporte si existe
      if (documentFile) {
        try {
          document_url = await uploadGuestFile(documentFile, `${selectedRes.id}_dni`);
        } catch (uploadError) {
          console.error("Error subiendo documento:", uploadError);
          alert("Hubo un error subiendo el DNI. Se guardará el Check-in sin adjunto.");
        }
      }

      // 0.1 Subir Voucher TPV / Comprobante si existe
      if (voucherFile) {
        try {
          voucher_url = await uploadGuestFile(voucherFile, `voucher_${selectedRes.id}`);
        } catch (vErr) {
          console.error('Error al subir voucher en reservas:', vErr);
        }
      }

      const paymentAmountNum = Number(paymentAmount || 0);
      const todayStr = new Date().toLocaleDateString('sv-SE');
      const safeDateStr = hotelToday();
      const emp = getOperatorForLog();
      const employeeNum = emp.employee_num;
      const employeeName = emp.full_name;
      const sentWelcomePhones = new Set<string>();

      // Si se editó o ingresó teléfono en el Check-In, persistir en beds24_reservations, local_reservas y Beds24
      const rawTrimmedPhone = editPhone.trim();
      const trimmedPhone = rawTrimmedPhone ? normalizePhone(rawTrimmedPhone, selectedRes?.country2 || selectedRes?.country) : '';
      if (trimmedPhone && selectedRes) {
        const pId = selectedRes.id;
        const mIds = Array.isArray(selectedRes.group_members) && selectedRes.group_members.length > 0
          ? selectedRes.group_members.map((m: any) => m.id)
          : [pId];
        try {
          await Promise.all(mIds.map(async (mId: any) => {
            try {
              await supabase
                .from('local_reservas')
                .update({ phone: trimmedPhone })
                .eq('id', Number(mId));
            } catch (_) {}
          }));
          fetch('/api/reservas', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              id: pId,
              phone: trimmedPhone,
              b24BookingId: selectedRes.b24_booking_id || selectedRes.booking_id
            })
          }).catch(e => console.warn("Error sync phone Beds24:", e));

          setSelectedRes((prev: any) => prev ? { ...prev, guest_phone: trimmedPhone, phone: trimmedPhone, mobile: trimmedPhone } : null);
          setReservas((prev: any[]) => prev.map((r: any) => (r.id === pId || mIds.includes(r.id)) ? { ...r, guest_phone: trimmedPhone, phone: trimmedPhone, mobile: trimmedPhone } : r));
        } catch (phErr) {
          console.warn("Error updating guest_phone during check-in:", phErr);
        }
      }

      let successCount = 0;
      // Realizar check-in y registrar pagos para cada habitación seleccionada
      for (const room of selectedCheckInBookings) {
        // 1. Guardar el Check-in local en Supabase
        const { error: upsertErr } = await supabase.from('checkins').upsert({
          reservation_id: room.id.toString().toLowerCase().trim(),
          guest_name: room.guest_name,
          room: room.room_name || room.room,
          check_in_date: room.check_in,
          check_out_date: room.check_out,
          status: 'checked_in',
          checked_in_by: 'Admin',
          document_url: document_url || room.document_url || null
        }, { onConflict: 'reservation_id' });

        if (upsertErr) {
          console.error(`Error guardando Check-in en base de datos para reserva ${room.id}:`, upsertErr);
          alert(`Fallo al guardar el Check-in en la base de datos para ID ${room.id}: ${upsertErr.message}`);
          continue;
        }
        successCount++;

        const channel = room.channel || '';
        const isOtaAutomated = ['Airbnb', 'Booking.com'].includes(channel);

        // 2. Procesar el Pago de la Habitación
        if (isOtaAutomated && paymentAmountNum === 0) {
          // Pago Automático de OTA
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

          let netRevenue = Number(room.expected_payout) || 0;
          let commission = Number(room.host_fee) || 0;
          let taxesRetained = 0;

          if (netRevenue === 0 && commission === 0) {
            const otaSplit = computeOtaSplit(
              Number(room.price_estimate || room.price || 0),
              channel,
              room.room_name || room.room || '',
              room.check_in || '',
              room.check_out || '',
              undefined,
              Number(room.num_adult || 1),
              Number(room.num_child || 0),
              Number(room.rawDeposit || room.deposit || 0)
            );
            netRevenue = Number(otaSplit.netRevenue) || 0;
            commission = Number(otaSplit.commission) || 0;
            taxesRetained = Number(otaSplit.taxesRetained) || 0;
          } else {
            const totalEstimate = Number(room.price_estimate || 0);
            taxesRetained = ['Airbnb', 'Booking.com'].includes(channel) ? Math.max(0, totalEstimate - netRevenue - commission) : 0;
          }

          if (isNaN(netRevenue)) netRevenue = 0;
          if (isNaN(commission)) commission = 0;

          const baseDesc = `${room.guest_name} (ID: ${room.id}) - Hab ${room.room_name || room.room || 'General'} - Check-in automático (${channel})`;
          const netDesc = `${baseDesc} | Ingreso Neto`;
          let netRecordId = null;

          if (netRevenue > 0) {
            const { data: netRows, error: netErr } = await supabase.from('finances').insert([{
              type: 'ingreso',
              amount: netRevenue,
              category: 'Alojamiento',
              description: `${netDesc} [Pending Sync: B24]`,
              payment_method: 'transferencia',
              account_id: netAcc?.id || null,
              date: safeDateStr
            }]).select();

            if (!netErr) {
              netRecordId = netRows?.[0]?.id;
              if (netAcc) {
                const newNetBalance = await addToAccountBalance(supabase, netAcc.id, netRevenue);
                if (newNetBalance !== null) setAccounts(prev => prev.map(a => a.id === netAcc.id ? { ...a, balance: newNetBalance } : a));
              }
            }
          }

          if (commission > 0) {
            const commDesc = `${room.guest_name} (ID: ${room.id}) - Hab ${room.room_name || room.room || 'General'} - Comisión ${channel}`;
            const { error: commErr } = await supabase.from('finances').insert([{
              type: 'gasto',
              amount: commission,
              category: 'Comisiones',
              description: commDesc,
              payment_method: 'transferencia',
              account_id: commAcc?.id || null,
              date: safeDateStr
            }]);

            if (!commErr && commAcc) {
              const newCommBalance = await addToAccountBalance(supabase, commAcc.id, commission);
              if (newCommBalance !== null) setAccounts(prev => prev.map(a => a.id === commAcc.id ? { ...a, balance: newCommBalance } : a));
            }
          }

          if (taxesRetained > 0) {
            const taxAcc = accounts.find(a => (a.name || '').toUpperCase().includes('RETENCIÓN') || (a.name || '').toUpperCase().includes('RETENCION'));
            const taxDesc = `${room.guest_name} (ID: ${room.id}) - Hab ${room.room_name || room.room || 'General'} - Retención de Impuestos ${channel}`;
            const { error: taxErr } = await supabase.from('finances').insert([{
              type: 'gasto',
              amount: taxesRetained,
              category: 'Impuestos',
              description: taxDesc,
              payment_method: 'transferencia',
              account_id: taxAcc?.id || null,
              date: safeDateStr
            }]);

            if (!taxErr && taxAcc) {
              const newTaxBalance = await addToAccountBalance(supabase, taxAcc.id, taxesRetained);
              if (newTaxBalance !== null) setAccounts(prev => prev.map(a => a.id === taxAcc.id ? { ...a, balance: newTaxBalance } : a));
            }
          }

          // Sincronizar pago de OTA con Beds24 en segundo plano
          const totalAmount = netRevenue + commission + taxesRetained;
          const isChannelCollect = channel === 'Airbnb' || (channel === 'Booking.com' && (room.deposit || 0) > 0);
          const currentDep = room.deposit || 0;
          fetch('/api/reservas/payment', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              bookId: room.id,
              amount: isChannelCollect ? commission : totalAmount,
              paymentMethod: 'transferencia',
              employeeNum: '999',
              description: `Cobro Check-in Automático ${channel}`,
              currentDeposit: currentDep
            })
          }).then(async (b24PayRes) => {
            const payData = await b24PayRes.json();
            if (b24PayRes.ok && payData.success && netRecordId) {
              supabase.from('finances').update({
                description: `${netDesc} [Synced: B24]`
              }).eq('id', netRecordId).then(({ error }) => {
                if (error) console.error("Error updating synced log:", error);
              });
            }
          }).catch(payErr => {
            console.error("Error al registrar pago OTA en Beds24:", payErr);
          });

        } else if (paymentReference && paymentAmountNum > 0) {
          // Cobro Directo Manual (Efectivo/Tarjeta/Transferencia)
          const roomBalance = room.balance !== undefined
            ? room.balance
            : Math.max(0, (room.price_estimate || 0) - (room.deposit || 0));

          const proportion = selectedCheckInTotalBalance > 0
            ? roomBalance / selectedCheckInTotalBalance
            : 1 / selectedCheckInBookings.length;

          const roomPaymentAmount = Math.round(paymentAmountNum * proportion * 100) / 100;
          
          if (roomPaymentAmount > 0) {
            const accountName = accounts.find(a => a.id === paymentReference)?.name || paymentReference;
            const paymentDetail = paymentMethod === 'efectivo' ? `Sobre/Caja: ${paymentEnvelope} (${accountName})` : 
                                  paymentMethod === 'tarjeta' ? `Terminal/Autorización: ${accountName}` : 
                                  `Cuenta destino: ${accountName}`;

            const baseDesc = `${room.guest_name} (ID: ${room.id}) - Hab ${room.room_name || room.room || 'General'} - Check-in automático`;

            const otaSplit = computeOtaSplit(
              roomPaymentAmount,
              room.channel || '',
              room.room_name || room.room || '',
              room.check_in || '',
              room.check_out || '',
              undefined,
              Number(room.num_adult || 1),
              Number(room.num_child || 0)
            );

            const finalIncome = otaSplit.isOTA ? otaSplit.netRevenue : roomPaymentAmount;
            const netDesc = otaSplit.isOTA 
              ? `${baseDesc} | Ingreso Neto (sin comisión ${otaSplit.channelLabel}) | ${paymentDetail}` 
              : `${baseDesc} | ${paymentDetail}`;

            const envelope = paymentMethod === 'efectivo' ? paymentEnvelope : '';
            const finFields = getFinanceAccountFields(paymentReference, '', netDesc);
            const { error: finErr } = await supabase.from('finances').insert([{
              type: 'ingreso',
              amount: finalIncome,
              category: 'Alojamiento',
              description: `${[envelope, paymentDescription, finFields.description].filter(Boolean).join(' - ')} [Pending Sync: B24]`,
              payment_method: paymentMethod,
              account_id: finFields.accountId,
              date: todayStr
            }]);

            if (!finErr) {
              if (finFields.accountId) {
                const acc = accounts.find(a => a.id === finFields.accountId);
                if (acc) {
                  const newBal = await addToAccountBalance(supabase, acc.id, finalIncome);
                  if (newBal !== null) setAccounts(prev => prev.map(a => a.id === finFields.accountId ? { ...a, balance: newBal } : a));
                }
              }
            }

            if (otaSplit.isOTA && otaSplit.commission > 0) {
              const commAcc = accounts.find(a => {
                const name = (a.name || '').toUpperCase();
                return (name.includes('COMISIO') || name.includes('COMISIÓ')) && name.includes(otaSplit.channelLabel.toUpperCase());
              });
              const commDesc = `${room.guest_name} (ID: ${room.id}) - Hab ${room.room_name || room.room || 'General'} - Comisión ${otaSplit.channelLabel}`;
              
              const { error: commErr } = await supabase.from('finances').insert([{
                type: 'gasto',
                amount: otaSplit.commission,
                category: 'Comisiones',
                description: commDesc,
                payment_method: paymentMethod,
                account_id: commAcc?.id || null,
                date: todayStr
              }]);

              if (!commErr && commAcc) {
                const newCommBal = await addToAccountBalance(supabase, commAcc.id, otaSplit.commission);
                if (newCommBal !== null) setAccounts(prev => prev.map(a => a.id === commAcc.id ? { ...a, balance: newCommBal } : a));
              }
            }

            if (otaSplit.isOTA && otaSplit.taxesRetained > 0) {
              const taxAcc = accounts.find(a => (a.name || '').toUpperCase().includes('RETENCIÓN') || (a.name || '').toUpperCase().includes('RETENCION'));
              const taxDesc = `${room.guest_name} (ID: ${room.id}) - Hab ${room.room_name || room.room || 'General'} - Retención de Impuestos ${otaSplit.channelLabel}`;
              
              const { error: taxErr } = await supabase.from('finances').insert([{
                type: 'gasto',
                amount: otaSplit.taxesRetained,
                category: 'Impuestos',
                description: taxDesc,
                payment_method: paymentMethod,
                account_id: taxAcc?.id || null,
                date: todayStr
              }]);

              if (!taxErr && taxAcc) {
                const newTaxBal = await addToAccountBalance(supabase, taxAcc.id, otaSplit.taxesRetained);
                if (newTaxBal !== null) setAccounts(prev => prev.map(a => a.id === taxAcc.id ? { ...a, balance: newTaxBal } : a));
              }
            }

            // Sincronizar pago en Beds24
            const newDeposit = (room.deposit || 0) + roomPaymentAmount;
            fetch('/api/reservas', {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ id: room.id, deposit: newDeposit })
            }).then(async (b24Res) => {
              if (b24Res.ok) {
                try {
                  fetch('/api/reservas/payment', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      bookId: room.id,
                      amount: roomPaymentAmount,
                      paymentMethod: paymentMethod,
                      employeeNum: employeeNum,
                      description: paymentDescription ? `${paymentDescription} - Pago directo en Check-in` : 'Pago directo en Check-in',
                      currentDeposit: room.deposit || 0
                    })
                  });
                } catch (e) { console.error("Error registrando pago en log Beds24:", e); }
              }
            }).catch(e => console.error("Error al actualizar depósito en Beds24 para pago directo:", e));

            // Actualizar estado local reactivo
            setReservas(prev => prev.map(r => r.id === room.id ? {
              ...r,
              deposit: newDeposit,
              balance: Math.max(0, (r.price_estimate || 0) - newDeposit),
              checked_in: true
            } : r));
          }
        }

        // Enviar plantilla de bienvenida WhatsApp en segundo plano (1 sola vez por teléfono de huésped o reserva)
        const rawPhone = trimmedPhone || room.phone || room.mobile || room.guest_phone || room.guestPhone || selectedRes?.phone || selectedRes?.mobile || selectedRes?.guest_phone || selectedRes?.guestPhone || '';
        const cleanPhoneKey = rawPhone.replace(/\D/g, '') || String(room.id || selectedRes?.id || '');
        if (cleanPhoneKey && !sentWelcomePhones.has(cleanPhoneKey)) {
          sentWelcomePhones.add(cleanPhoneKey);
          fetch('/api/whatsapp/send-template', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              template: 'bienvenida_checkin',
              booking: {
                ...room,
                id: room.id || selectedRes?.id,
                guest_name: room.guest_name || selectedRes?.guest_name || 'Huésped',
                phone: rawPhone,
                is_checked_in: true,
                group_members: selectedCheckInBookings.map((m: any) => ({ id: m.id || selectedRes?.id })).filter((m: any) => m.id)
              }
            })
          }).catch(err => console.error("Error al enviar WhatsApp bienvenida_checkin:", err));
        }

        // Registrar log de Check-In
        try {
          await fetch('/api/employee-logs', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              employee_num: employeeNum,
              employee_name: employeeName,
              department: emp?.department || 'recepcion',
              module: 'recepcion',
              action: 'check_in_completado',
              room: room.room_name || room.room || 'General',
              details: JSON.stringify({
                text: `${room.guest_name} ${room.num_adult || 1}/${room.num_child || 0} (ID: ${room.id}) de la Habitación ${room.room_name || room.room || 'General'} - Realizó Check-in exitoso con DNI adjunto y pago.`,
                checkin: {
                  bookingId: room.id,
                  guestName: room.guest_name,
                  room: room.room_name || room.room || 'General',
                  paymentAmount: paymentAmountNum,
                  paymentMethod: paymentMethod,
                  paymentReference: paymentMethod === 'efectivo' ? paymentEnvelope : paymentReference
                }
              })
            })
          });
        } catch (logErr) {
          console.error("Error registrando log de checkin:", logErr);
        }
      }

      if (successCount === 0) {
        return;
      }

      // 3. Actualizar estado reactivo local principal
      setSelectedRes((prev: any) => {
        if (!prev) return null;
        const allCheckedIds = [...checkInSelectedIds];
        
        // Si prev es consolidated group card
        if (prev.is_group_card && Array.isArray(prev.group_members)) {
          const updatedMembers = prev.group_members.map((m: any) => {
            if (allCheckedIds.includes(String(m.id))) {
              const roomBalance = Math.max(0, (m.price_estimate || m.price || 0) - (m.deposit || 0));
              const proportion = selectedCheckInTotalBalance > 0 ? roomBalance / selectedCheckInTotalBalance : 1 / selectedCheckInBookings.length;
              const roomPaymentAmount = Math.round(paymentAmountNum * proportion * 100) / 100;
              const newDeposit = (m.deposit || 0) + roomPaymentAmount;
              return { 
                ...m, 
                checked_in: true, 
                deposit: newDeposit,
                balance: Math.max(0, (m.price_estimate || m.price || 0) - newDeposit)
              };
            }
            return m;
          });

          const consolidatedDeposit = updatedMembers.reduce((sum: number, m: any) => sum + Number(m.deposit || 0), 0);
          const consolidatedBalance = updatedMembers.reduce((sum: number, m: any) => {
            const isOta = m.channel && ['airbnb', 'booking', 'expedia'].some((c: string) => m.channel.toLowerCase().includes(c));
            const bBal = isOta ? 0 : Math.max(0, Number(m.price_estimate || m.price || 0) - Number(m.deposit || 0));
            return sum + bBal;
          }, 0);
          
          return {
            ...prev,
            checked_in: updatedMembers.every((m: any) => m.checked_in),
            deposit: consolidatedDeposit,
            balance: consolidatedBalance,
            group_members: updatedMembers,
            document_url: document_url || prev.document_url || null
          };
        } else {
          // Si era individual
          const newDeposit = (prev.deposit || 0) + paymentAmountNum;
          return {
            ...prev,
            checked_in: true,
            deposit: newDeposit,
            balance: Math.max(0, (prev.price_estimate || 0) - newDeposit),
            document_url: document_url || prev.document_url || null
          };
        }
      });

      setIsCheckedIn(true);
      setShowPaymentFlow(false);
      setDniPreview(null);
      setDocumentFile(null);
      setVoucherPreview(null);
      setVoucherFile(null);
      setPaymentMethod('efectivo');
      setPaymentReference(''); setPaymentEnvelope('');
      setPaymentAmount('');
      setPaymentDescription('');

      // Construir resumen de check-in y enviar a grupo de WhatsApp
      try {
        const isGroup = selectedCheckInBookings.length > 1;
        const summaryRooms = selectedCheckInBookings.map((b: any) => b.room_name || b.room || 'General').join(', ');
        const summaryAdults = selectedCheckInBookings.reduce((sum: number, b: any) => sum + Number(b.num_adult || 1), 0);
        const summaryChildren = selectedCheckInBookings.reduce((sum: number, b: any) => sum + Number(b.num_child || 0), 0);
        const summaryCheckIn = selectedRes.check_in || todayStr;
        const summaryCheckOut = selectedRes.check_out || todayStr;
        const summaryNights = getNightsBetweenDates(summaryCheckIn, summaryCheckOut);
        const summaryTotalStay = selectedCheckInBookings.reduce((sum: number, b: any) => sum + Number(b.price_estimate || b.price || 0), 0);
        const summaryDailyRate = (summaryNights > 0 && selectedCheckInBookings.length > 0)
          ? (summaryTotalStay / selectedCheckInBookings.length / summaryNights)
          : undefined;

        const isOtaRes = selectedRes.channel && ['airbnb', 'booking', 'expedia'].some((c: string) => selectedRes.channel.toLowerCase().includes(c));
        const matchedAcc = accounts.find((a: any) => a.id === paymentReference);
        const accountOrEnv = paymentMethod === 'efectivo' ? paymentEnvelope : (matchedAcc?.name || paymentReference || '');

        const summaryText = buildCheckInSummaryMessage({
          guestName: selectedRes.guest_name || 'Huésped',
          rooms: summaryRooms,
          phone: trimmedPhone || selectedRes.phone || selectedRes.mobile || selectedRes.guest_phone || '',
          adults: summaryAdults,
          children: summaryChildren,
          checkIn: summaryCheckIn,
          checkOut: summaryCheckOut,
          nights: summaryNights,
          dailyRate: summaryDailyRate && summaryDailyRate > 0 ? summaryDailyRate : undefined,
          totalStay: summaryTotalStay,
          channel: selectedRes.channel || 'Directo',
          paymentDetails: {
            method: paymentMethod || (isOtaRes ? 'prepagado' : 'efectivo'),
            amountPaid: paymentAmountNum,
            accountOrEnvelope: accountOrEnv
          },
          notes: [paymentDescription, selectedRes.notes].filter(Boolean).join(' | '),
          dniUrl: document_url || selectedRes.document_url || null,
          voucherUrl: voucher_url,
          operatorName: employeeName
        });

        // 1. Copiar al portapapeles de forma ultra robusta (con fallback DOM)
        const copiedSuccess = await copyToClipboard(summaryText);

        // 2. Mostrar modal de confirmación con vista previa en la app
        setCheckInSummaryModal({
          show: true,
          text: summaryText,
          reservationTitle: summaryRooms,
          copied: copiedSuccess
        });
      } catch (sumErr) {
        console.error('Error al generar resumen de WhatsApp:', sumErr);
      }
      
      fetchReservas();
    } catch (err: any) {
      console.error(err);
      alert(`❌ Error al completar Check-In:\n\n${err.message}`);
    } finally {
      setCheckInLoading(false);
    }
  };

  const handleRevertCheckIn = async () => {
    if (!selectedRes) return;
    if (!confirm('¿Estás seguro de que deseas revertir el Check-In de esta reserva? Esto cambiará su estado a PENDIENTE DE CHECK IN.')) return;

    try {
      const { error: deleteErr } = await supabase
        .from('checkins')
        .delete()
        .eq('reservation_id', String(selectedRes.id));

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
          module: 'reservas',
          action: 'revert_checkin',
          room: selectedRes.room_name || selectedRes.room || 'Sin Asignar',
          details: `Admin revirtió el Check-In de la reserva ID ${selectedRes.id} de ${selectedRes.guest_name}.`
        })
      });

      alert('✅ El check-in ha sido revertido exitosamente. La reserva ahora está Pendiente de Check-In.');
      
      setIsCheckedIn(false);
      
      setSelectedRes((prev: any) => {
        if (!prev) return null;
        return {
          ...prev,
          is_checked_in: false,
          checked_in: false
        };
      });

      await fetchReservas();
    } catch (err: any) {
      console.error(err);
      alert(`❌ Error al revertir check-in: ${err.message}`);
    }
  };

  const handleForcedCheckOut = async () => {
    if (!selectedRes) return;
    const todayStrLocal = new Date().toLocaleDateString('sv-SE');
    const roomNameDisplay = selectedRes.room_name || selectedRes.room || 'Sin Asignar';
    if (!window.confirm(`🚨 ¿Estás seguro de que deseas ADELANTAR LA SALIDA de la Habitación ${roomNameDisplay} para el día de hoy (${todayStrLocal})?\n\nEsta acción modificará la reserva en Beds24 y el sistema, y registrará el Check-Out de inmediato.`)) {
      return;
    }
    
    setCheckInLoading(true);
    try {
      // 1. Modificar la fecha de check-out a hoy en Beds24 y Supabase
      const res = await fetch('/api/reservas', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: selectedRes.id,
          checkOut: todayStrLocal
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Error al actualizar la fecha de salida en el servidor');

      // 2. Registrar el Check-Out en la base de datos (Supabase)
      const operatorName = localStorage.getItem('jaroje_operator_name') || 'Admin';
      const employeeNum = localStorage.getItem('jaroje_employee_num') || '0';
      const operatorDisplay = `${operatorName} (${employeeNum})`;

      const { error: chkErr } = await supabase.from('checkins').upsert({
        reservation_id: String(selectedRes.id).toLowerCase().trim(),
        guest_name: selectedRes.guest_name,
        room: selectedRes.room_name || selectedRes.room || 'General',
        check_in_date: selectedRes.check_in,
        check_out_date: todayStrLocal,
        status: 'checked_out',
        checked_in_by: operatorDisplay,
        document_url: selectedRes.document_url || null
      }, { onConflict: 'reservation_id' });

      if (chkErr) throw new Error('Error al registrar Check-Out en base de datos: ' + chkErr.message);

      // 3. Trigger Limpieza
      const roomNumMatch = (selectedRes.room_name || selectedRes.room || '').match(/\(([^)]+)\)/);
      let roomNumber = roomNumMatch ? roomNumMatch[1] : null;
      if (!roomNumber) {
        const genericMatch = (selectedRes.room_name || selectedRes.room || '').match(/([A-Z]?\d+)/i);
        roomNumber = genericMatch ? genericMatch[1] : (selectedRes.room_name || selectedRes.room || 'General');
      }

      if (roomNumber) {
        await fetch('/api/room-status', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            room_number: roomNumber,
            status: 'sucio_checkout',
            updated_by: operatorDisplay,
            checkout_reservation_id: String(selectedRes.id),
            guest_name: selectedRes.guest_name,
          }),
        });
      }

      // 4. Crear tarea de limpieza automática
      await fetch('/api/tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'limpieza',
          room: selectedRes.room_name || selectedRes.room || 'General',
          description: `Check-out completado. Habitación ${selectedRes.room_name || selectedRes.room} lista para limpieza.`,
          reported_by: operatorDisplay,
          direction: 'staff_to_staff',
          status: 'pendiente'
        }),
      });

      // 5. Registrar log de empleado
      await fetch('/api/employee-logs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          employee_num: employeeNum,
          employee_name: operatorName,
          department: 'Administración',
          module: 'reservas',
          action: 'check_out_forzado',
          room: selectedRes.room_name || selectedRes.room || 'General',
          details: JSON.stringify({
            text: `ADMIN: Salida Forzada Anticipada de ${selectedRes.guest_name} (ID: ${selectedRes.id}) en la Habitación ${selectedRes.room_name || 'General'}. Check-Out modificado a hoy (${todayStrLocal}).`
          })
        })
      });

      alert(`✅ Salida forzada procesada con éxito. Check-out modificado a hoy.`);
      
      // Actualizar el estado local
      setIsCheckedIn(false);
      setSelectedRes((prev: any) => {
        if (!prev) return null;
        return {
          ...prev,
          check_out: todayStrLocal,
          is_checked_in: false,
          is_checked_out: true
        };
      });

      await fetchReservas();
      
    } catch (err: any) {
      alert(`❌ Error al procesar la salida forzada: ${err.message}`);
    } finally {
      setCheckInLoading(false);
    }
  };

  const handleEditReceiptAmount = async (receiptId: string, currentAmount: number) => {
    if (userRole !== 'admin') {
      alert('⚠️ Solo los administradores pueden editar los montos de las transferencias.');
      return;
    }

    const userInput = prompt('Editar monto declarado ($ MXN):', String(currentAmount));
    if (userInput === null) return;
    const parsed = parseFloat(userInput);
    if (isNaN(parsed) || parsed <= 0) {
      alert('Por favor ingresa un monto válido.');
      return;
    }

    try {
      const { error } = await supabase
        .from('transfer_receipts')
        .update({ amount: parsed })
        .eq('id', receiptId);

      if (error) throw error;

      alert('✓ Monto declarado actualizado con éxito.');
      
      setSelectedRes((prev: any) => {
        if (!prev || !prev.transfer_receipts) return prev;
        return {
          ...prev,
          transfer_receipts: prev.transfer_receipts.map((r: any) => 
            r.id === receiptId ? { ...r, amount: parsed } : r
          )
        };
      });

      await fetchReservas();
    } catch (e: any) {
      console.error("Error al actualizar el monto:", e);
      alert('❌ Error al actualizar el monto: ' + (e.message || e));
    }
  };

  const handleProcessTransferReceipt = async (receiptId: string, bookingId: string, amount: number, action: 'approve' | 'reject') => {
    if (getRole() !== 'admin') {
      alert('⚠️ Solo los administradores pueden confirmar o rechazar comprobantes de transferencia.');
      return;
    }

    if (action === 'approve') {
      // Buscar recibo para identificar cuenta y notas
      const targetReceipt = (selectedRes?.transfer_receipts || []).find((r: any) => String(r.id) === String(receiptId)) ||
                            (billingRequests || []).find((r: any) => String(r.id) === String(receiptId));
      const receiptNotes = String(targetReceipt?.notes || '').toUpperCase();

      const isMercadoPago = receiptNotes.includes('MERCADO PAGO') || receiptNotes.includes('TARJETA') || receiptNotes.includes('MERPAGO');
      const isWise = receiptNotes.includes('WISE');
      const isPaypal = receiptNotes.includes('PAYPAL');
      const isBanamex = receiptNotes.includes('BANAMEX');
      const isSantander = receiptNotes.includes('SANTANDER');
      const isHsbc = receiptNotes.includes('HSBC');

      let matchedAcc: any = null;
      if (accounts && accounts.length > 0) {
        if (isMercadoPago) {
          matchedAcc = accounts.find(a => (a.name || '').toUpperCase().includes('MERCADO PAGO') || (a.name || '').toUpperCase().includes('STRIPE'));
        } else if (isWise) {
          matchedAcc = findWiseAccount(accounts, isWiseMxnNote(receiptNotes));
        } else if (isPaypal) {
          matchedAcc = accounts.find(a => (a.name || '').toUpperCase().includes('PAYPAL'));
        } else if (isBanamex) {
          matchedAcc = accounts.find(a => (a.name || '').toUpperCase().includes('BANAMEX'));
        } else if (isSantander) {
          matchedAcc = accounts.find(a => (a.name || '').toUpperCase().includes('SANTANDER'));
        } else if (isHsbc) {
          matchedAcc = accounts.find(a => (a.name || '').toUpperCase().includes('HSBC'));
        }

        if (!matchedAcc) {
          if (portalTransferAccount === 'mercadopago') {
            matchedAcc = accounts.find(a => (a.name || '').toUpperCase().includes('MERCADO PAGO') || (a.name || '').toUpperCase().includes('STRIPE'));
          } else if (portalTransferAccount === 'wise' || portalTransferAccount === 'wise_mxn') {
            matchedAcc = findWiseAccount(accounts, portalTransferAccount === 'wise_mxn');
          } else if (portalTransferAccount === 'paypal') {
            matchedAcc = accounts.find(a => (a.name || '').toUpperCase().includes('PAYPAL'));
          } else if (portalTransferAccount === 'banamex') {
            matchedAcc = accounts.find(a => (a.name || '').toUpperCase().includes('BANAMEX'));
          } else if (portalTransferAccount === 'santander') {
            matchedAcc = accounts.find(a => (a.name || '').toUpperCase().includes('SANTANDER'));
          } else if (portalTransferAccount === 'hsbc') {
            matchedAcc = accounts.find(a => (a.name || '').toUpperCase().includes('HSBC'));
          }
        }

        if (!matchedAcc) {
          matchedAcc = accounts.find(a => a.group_type === 'BANCOS') || accounts[0];
        }
      }

      setApprovalAmountInput(String(amount || 0));
      setTransferApprovalModal({
        receiptId,
        bookingId,
        guestName: targetReceipt?.guest_name || selectedRes?.guest_name || 'Huésped',
        amount: Number(amount || 0),
        notes: targetReceipt?.notes || undefined,
        accountId: matchedAcc?.id || (accounts[0]?.id || ''),
        detectedAccountName: matchedAcc?.name || 'General'
      });
      return;
    }

    // Acción: Rechazar comprobante
    const confirmMsg = '¿Estás seguro de que deseas RECHAZAR esta transferencia?';
    if (!confirm(confirmMsg)) {
      return;
    }

    setApprovingReceiptId(receiptId);
    try {
      const notes = rejectionNotes[receiptId] || '';
      const res = await fetch('/api/payments/transfer-approve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          receiptId,
          bookingId,
          amount,
          action: 'reject',
          notes
        })
      });

      const json = await res.json();
      if (res.ok && json.success) {
        alert('✓ Transferencia bancaria rechazada con éxito.');
        setRejectionNotes(prev => {
          const next = { ...prev };
          delete next[receiptId];
          return next;
        });
        await fetchReservas();
      } else {
        alert(`❌ Error al procesar: ${json.error || 'Ocurrió un error inesperado.'}`);
      }
    } catch (e) {
      console.error(e);
      alert('❌ Error de red al procesar la transferencia.');
    } finally {
      setApprovingReceiptId(null);
    }
  };

  const handleConfirmApprovalModal = async () => {
    if (!transferApprovalModal) return;
    const { receiptId, bookingId, accountId } = transferApprovalModal;
    const parsedAmount = parseFloat(approvalAmountInput);
    if (isNaN(parsedAmount) || parsedAmount < 0) {
      alert('Por favor ingresa un monto válido.');
      return;
    }

    if (!accountId) {
      alert('Por favor selecciona una cuenta bancaria de destino para Finanzas.');
      return;
    }

    setApprovingReceiptId(receiptId);
    try {
      const notes = rejectionNotes[receiptId] || '';
      const res = await fetch('/api/payments/transfer-approve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          receiptId,
          bookingId,
          amount: parsedAmount,
          action: 'approve',
          notes,
          accountId
        })
      });

      const json = await res.json();
      if (res.ok && json.success) {
        alert('✓ Transferencia bancaria aprobada con éxito.');
        setRejectionNotes(prev => {
          const next = { ...prev };
          delete next[receiptId];
          return next;
        });
        setTransferApprovalModal(null);
        await fetchReservas();
      } else {
        alert(`❌ Error al procesar: ${json.error || 'Ocurrió un error inesperado.'}`);
      }
    } catch (e) {
      console.error(e);
      alert('❌ Error de red al procesar la transferencia.');
    } finally {
      setApprovingReceiptId(null);
    }
  };


  const fetchReservas = async (bypassCache = false) => {
    window.dispatchEvent(new Event('refresh-start'));
    setIsLoading(true);
    setTokenError(false);
    const request = ++reservasRequest.current;
    try {
      const fetchTransferReceipts = async () => {
        try {
          const { data } = await supabase.from('transfer_receipts').select('*').order('created_at', { ascending: false });
          return data || [];
        } catch (e) {
          console.warn("Table transfer_receipts does not exist yet:", e);
          return [];
        }
      };

      // Si falla, se conservan los avisos que ya había (nunca rompe la carga de reservas)
      const fetchWhatsappAlerts = async () => {
        try {
          const r = await fetch('/api/whatsapp/undelivered', { cache: 'no-store' });
          const j = await r.json();
          if (!j.success || !Array.isArray(j.items)) return null;
          const map: Record<string, { template: string; attempts: number }[]> = {};
          for (const it of j.items) (map[String(it.reservationId)] ||= []).push({ template: String(it.template), attempts: Number(it.attempts) || 0 });
          return map;
        } catch {
          return null;
        }
      };

      // Sin esperar: la lista de reservas no se retrasa por los avisos de WhatsApp
      const waRequest = ++whatsappAlertsRequest.current;
      void fetchWhatsappAlerts().then(alerts => {
        if (alerts && waRequest === whatsappAlertsRequest.current) setWhatsappAlerts(alerts);
      });
      // Avisos de OTA por debajo del mínimo: tampoco retrasan la carga; si fallan se conservan los que había
      void fetch('/api/reservas/price-floor-alerts', { cache: 'no-store' })
        .then(r => r.json())
        .then(j => {
          if (!j?.success || !Array.isArray(j.items) || waRequest !== whatsappAlertsRequest.current) return;
          const map: Record<string, { channel: string; price: number; floor: number }> = {};
          for (const it of j.items) map[String(it.reservationId)] = { channel: String(it.channel), price: Number(it.price) || 0, floor: Number(it.floor) || 0 };
          setFloorAlerts(map);
        })
        .catch(() => {});

      const [res, chk, acc, capRes, trData, billRes] = await Promise.all([
        fetch(`/api/reservas?bypassCache=${bypassCache ? 'true' : 'false'}${completedHistoryRef.current ? `&completedDays=${COMPLETED_HISTORY_DAYS}` : ''}&t=` + Date.now()),
        supabase.from('checkins').select('*'),
        supabase.from('accounts').select('*').order('sort_index', { ascending: true }).order('name', { ascending: true }),
        supabase.from('settings').select('value').eq('key', 'capacity_settings').maybeSingle(),
        fetchTransferReceipts(),
        supabase.from('billing_requests').select('*').order('created_at', { ascending: false })
      ]);
      const json = await res.json();
      if (request !== reservasRequest.current) return;
      if (billRes.data) setBillingRequests(billRes.data);
      
      let checkinMap: Record<string, any> = {};
      if (acc.data) setAccounts(acc.data);
      if (chk.data) {
        chk.data.forEach(c => {
          if (c.reservation_id) {
            checkinMap[String(c.reservation_id).toLowerCase().trim()] = c;
          }
        });
      }

      let transferMap: Record<string, any[]> = {};
      if (Array.isArray(trData)) {
        trData.forEach((tr: any) => {
          const bid = String(tr.booking_id).toLowerCase().trim();
          if (!transferMap[bid]) transferMap[bid] = [];
          transferMap[bid].push(tr);
        });
      }

      if (capRes?.data?.value) {
        try {
          const parsed = typeof capRes.data.value === 'string' ? JSON.parse(capRes.data.value) : capRes.data.value;
          setCapacitySettings(parsed || null);
        } catch (e) {
          console.error("Error al parsear capacity_settings:", e);
        }
      }

      if (json.error === 'TOKEN_EXPIRED') { setTokenError(true); return; }
      if (json.success && json.data) {
        const sorted = json.data.map((r: any) => {
          const resIdStr = String(r.id).toLowerCase().trim();
          const isChIn = checkinMap[resIdStr]?.status === 'checked_in';
          const isChOut = checkinMap[resIdStr]?.status === 'checked_out';
          const isSettled = isChIn || isChOut;

          const priceVal = Number(r.price_estimate || r.price || 0);
          const isOta = r.channel && CHANNEL_COLLECT_OTAS.some((c: string) => r.channel.toLowerCase().includes(c));
          const depositVal = isSettled 
            ? priceVal 
            : Number(r.deposit || 0);
          const balanceVal = (isOta || isSettled) ? 0 : Math.max(0, priceVal - depositVal);

          const voucherFromCheckin = checkinMap[resIdStr]?.voucher_url;
          const voucherFromNotes = (() => {
            const match = (r.notes || '').match(/(?:Foto Voucher TPV \/ Comprobante:\s*|voucher_url:\s*)(https?:\/\/[^\s]+)/i);
            return match ? match[1] : null;
          })();

          return {
            ...r,
            is_checked_in: isChIn,
            is_checked_out: isChOut,
            is_acknowledged: Boolean(r.is_acknowledged) || checkinMap[resIdStr]?.status === 'acknowledged' || isChIn || isChOut,
            last_notice_sent: Boolean(r.last_notice_sent),
            document_url: checkinMap[resIdStr]?.document_url,
            voucher_url: voucherFromCheckin || voucherFromNotes || r.voucher_url || null,
            transfer_receipts: transferMap[resIdStr] || [],
            deposit: depositVal,
            balance: balanceVal
          };
        }).sort((a: any, b: any) => 
          new Date(a.check_in).getTime() - new Date(b.check_in).getTime()
        );
        setReservas(sorted);

        // Si hay una reserva en la URL, sincronizar o actualizar sus datos
        const currentUrlId = getActiveUrlId();
        if (currentUrlId) {
          const grouped = groupReservations(sorted);
          const found = grouped.find((r: any) => 
            String(r.id) === currentUrlId || 
            (r.is_group_card && Array.isArray(r.group_members) && r.group_members.some((m: any) => String(m.id) === currentUrlId)) ||
            (r.group_sibling_ids && r.group_sibling_ids.includes(currentUrlId))
          ) || sorted.find((r: any) => String(r.id) === currentUrlId);

          if (found) {
            setSelectedRes(found);
          }
        } else if (selectedRes) {
          // Si el usuario tenía una reserva abierta en pantalla sin ID en URL, actualizar sus datos
          const currentOpenId = String(selectedRes.id);
          const grouped = groupReservations(sorted);
          const found = grouped.find((r: any) => 
            String(r.id) === currentOpenId || 
            (r.is_group_card && Array.isArray(r.group_members) && r.group_members.some((m: any) => String(m.id) === currentOpenId)) ||
            (r.group_sibling_ids && r.group_sibling_ids.includes(currentOpenId))
          ) || sorted.find((r: any) => String(r.id) === currentOpenId);

          if (found) {
            setSelectedRes(found);
          }
        }
      }
    } catch (e) {
      console.error("Error al cargar reservas", e);
    } finally {
      setIsLoading(false);
      window.dispatchEvent(new Event('refresh-end'));
    }
  };

  // Al cambiar adultos/niños en la edición, suma o resta al total el recargo por huésped extra (500 por noche con el
  // impuesto incluido), igual que Recepción. Solo reservas individuales directas: las de grupo fijan el precio por
  // habitación y las OTAs lo fija el canal. Parte del total que hay en pantalla, así respeta ediciones manuales.
  const adjustEditPriceForGuests = (newAdults: number, newChildren: number) => {
    if (!selectedRes || isOtaRes || editGroupMembers.length > 1) return;
    const rules = getCapacityRules(selectedRes.room_name || selectedRes.room_id || '', capacitySettings || undefined);
    const prevPax = editAdults + editChildren;
    // Dato antiguo con más personas que el máximo de la habitación: no es un cambio real de ocupación
    if (prevPax > rules.max) return;
    const delta = Math.max(0, newAdults + newChildren - rules.base) - Math.max(0, prevPax - rules.base);
    if (delta === 0) return;
    const extraPrice = (capacitySettings as any)?.extra_guest_price !== undefined ? Number((capacitySettings as any).extra_guest_price) : 500;
    const nights = getNightsBetweenDates(editCheckIn, editCheckOut) || 1;
    const newPrice = Math.max(0, Math.round(Number(editPrice || 0) + delta * extraPrice * nights));
    setEditPrice(String(newPrice));
    setEditDailyRate(String(Math.round(newPrice / nights)));
  };

  // Vista previa del cargo por huéspedes extra de un GRUPO. Regla del portal de venta: se cobra sobre el total del grupo
  // (huéspedes - capacidad base de todas las habitaciones), no por habitación. Es solo informativa: el cálculo real y el
  // reparto en las líneas de factura los hace el servidor al guardar (los precios de cada habitación se envían sin tocar).
  const groupExtraPreview = () => {
    if (!isEditingRes || isOtaRes || editGroupMembers.length <= 1) return null;
    const nights = getNightsBetweenDates(editCheckIn, editCheckOut) || 1;
    return getGroupExtraGuestFee(editGroupMembers.map(m => {
      const orig = groupBookings.find((gb: any) => String(gb.id) === String(m.id));
      const oldGuests = orig
        ? Number(orig.display_num_adult !== undefined ? orig.display_num_adult : (orig.num_adult || 1)) + Number(orig.display_num_child !== undefined ? orig.display_num_child : (orig.num_child || 0))
        : Number(m.num_adult) + Number(m.num_child);
      return { roomId: m.room_name || '', oldGuests, newGuests: Number(m.num_adult) + Number(m.num_child) };
    }), nights, capacitySettings || undefined);
  };

  // Dinero nuevo que se está anotando al editar (por habitación); vacío si el anticipo no sube
  const getEditNewPayments = () => splitDepositIncrease(editGroupMembers.length > 1
    ? editGroupMembers.map(m => ({
        id: String(m.id),
        before: groupBookings.find((gb: { id: unknown }) => String(gb.id) === String(m.id))?.deposit,
        after: m.deposit
      }))
    : [{ id: String(selectedRes?.id), before: selectedRes?.deposit, after: editDeposit }]);

  const handleSaveReservationEdit = async () => {
    if (!selectedRes) return;

    if (editCheckIn && editCheckOut && editCheckIn >= editCheckOut) {
      alert('⚠️ La fecha de Check-Out debe ser posterior a la fecha de Check-In.');
      return;
    }

    // Validar capacidad máxima de la habitación
    if (editGroupMembers.length > 1) {
      for (const member of editGroupMembers) {
        const rules = getCapacityRules(member.room_name || '', capacitySettings || undefined);
        const totalGuests = Number(member.num_adult) + Number(member.num_child);
        if (totalGuests > rules.max) {
          alert(`⚠️ La capacidad máxima de la habitación ${member.room_name} es de ${rules.max} personas. Has ingresado ${totalGuests} huéspedes.`);
          return;
        }
      }
    } else {
      const rules = getCapacityRules(selectedRes.room_name || selectedRes.room_id || '', capacitySettings || undefined);
      const totalGuests = Number(editAdults) + Number(editChildren);
      if (totalGuests > rules.max) {
        alert(`⚠️ La capacidad máxima de la habitación ${selectedRes.room_name || 'seleccionada'} es de ${rules.max} personas. Has ingresado ${totalGuests} huéspedes.`);
        return;
      }
    }

    const newPayments = getEditNewPayments();
    const hasNewPayment = Object.keys(newPayments).length > 0;
    if (hasNewPayment && !isProofComplete(editProof)) {
      alert('⚠️ El anticipo sube: indica el método de pago, la cuenta destino y, con tarjeta o transferencia, adjunta el comprobante.');
      return;
    }

    setSaveEditLoading(true);
    try {
      // Se sube antes de tocar la reserva: si la foto no se guarda, no se cambia nada
      const voucherUrl = hasNewPayment && editProof.file
        ? await uploadGuestFile(editProof.file, `voucher_anticipo_${selectedRes.id}`)
        : null;
      const paymentFor = (bookingId: unknown) => newPayments[String(bookingId)]
        ? { amount: newPayments[String(bookingId)], method: editProof.method }
        : undefined;
      const cleanPhone = editPhone.trim() ? normalizePhone(editPhone.trim(), selectedRes?.country2 || selectedRes?.country) : '';
      const payload: any = {
        id: selectedRes.id,
        guestName: editGuestName,
        phone: cleanPhone,
        notes: editNotes,
        checkIn: editCheckIn,
        checkOut: editCheckOut,
        // Esta pantalla ya suma el recargo por huésped extra al total: el servidor lo reparte en su línea de factura
        splitExtraGuestCharge: true
      };

      if (editGroupMembers.length > 1) {
        payload.groupBookings = editGroupMembers.map(m => ({
          id: m.id,
          numAdult: m.num_adult,
          numChild: m.num_child,
          price: Number(m.price),
          deposit: Number(m.deposit),
          newPayment: paymentFor(m.id)
        }));
      } else {
        payload.numAdult = editAdults;
        payload.numChild = editChildren;
        payload.price = Number(editPrice);
        payload.deposit = Number(editDeposit);
        payload.newPayment = paymentFor(selectedRes.id);
      }

      const res = await fetch('/api/reservas', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Error al guardar los cambios');

      for (const [bookingId, amount] of Object.entries(newPayments)) {
        const member = editGroupMembers.find(m => String(m.id) === bookingId);
        const financeError = await registerDepositIncome(supabase, {
          amount,
          proof: editProof,
          voucherUrl,
          description: `${editGuestName} (ID: ${bookingId}) - Hab ${member?.room_name || selectedRes.room_name || 'General'} - Anticipo Directo`
        });
        if (financeError) alert(`⚠️ Se guardó la reserva, pero el anticipo de $${amount} no quedó bien en Finanzas: ${financeError}`);
      }
      setEditProof(EMPTY_PROOF);

      // En grupos el servidor reparte el cargo por huéspedes extra del grupo: se usan los precios finales que devuelve
      const finalGroupMembers = editGroupMembers.map(m => {
        const f = Array.isArray(data.members) ? data.members.find((x: any) => String(x.id) === String(m.id)) : null;
        return f ? { ...m, price: String(f.price) } : m;
      });
      const groupPriceBefore = editGroupMembers.reduce((sum, m) => sum + Number(m.price), 0);
      const groupPriceAfter = finalGroupMembers.reduce((sum, m) => sum + Number(m.price), 0);

      alert(editGroupMembers.length > 1 && groupPriceAfter !== groupPriceBefore
        ? `✅ Reserva modificada. El total del grupo se actualizó a MX$${groupPriceAfter.toLocaleString('es-MX')} por los huéspedes extra.`
        : '✅ Reserva modificada con éxito.');

      try {
        const emp = getOperatorForLog();
        const employeeNum = emp.employee_num;
        const employeeName = emp.full_name;
        const employeeDept = emp.department;
        
        const detailsText = editGroupMembers.length > 1
          ? `Grupo consolidado ${editGuestName} (ID: ${selectedRes.id}) - Modificó la reserva grupal con ${editGroupMembers.length} condominios: ${editGroupMembers.map(m => `${m.room_name} ($${m.price}, Dep: $${m.deposit})`).join(', ')}.`
          : `${selectedRes.guest_name} ${selectedRes.num_adult || 1}/${selectedRes.num_child || 0} (ID: ${selectedRes.id}) de la Habitación ${selectedRes.room_name || 'General'} - Modificó la reserva (Nombre: ${editGuestName}, Tel: ${editPhone}, Pax: ${editAdults}A/${editChildren}N, Total: MX$${editPrice}, Anticipo: MX$${editDeposit}).`;

        await fetch('/api/employee-logs', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            employee_num: employeeNum,
            employee_name: employeeName,
            department: employeeDept,
            module: 'recepcion',
            action: 'reserva_modificada_admin',
            room: selectedRes.room_name || 'General',
            details: JSON.stringify({
              text: detailsText,
              modificacion: {
                bookingId: selectedRes.id,
                guestName: editGuestName,
                phone: editPhone,
                numAdult: editAdults,
                numChild: editChildren,
                price: Number(editPrice),
                deposit: Number(editDeposit),
                notes: editNotes,
                groupBookings: payload.groupBookings,
                voucherUrl
              }
            })
          })
        });
      } catch (logErr) {
        console.error("Error registrando log de modificación:", logErr);
      }

      const totalGroupPrice = editGroupMembers.length > 1
        ? groupPriceAfter
        : Number(editPrice);
      const totalGroupDeposit = editGroupMembers.length > 1
        ? editGroupMembers.reduce((sum, m) => sum + Number(m.deposit), 0)
        : Number(editDeposit);

      setSelectedRes((prev: any) => {
        if (!prev) return prev;
        const isGroupCard = prev.is_group_card;
        if (isGroupCard && editGroupMembers.length > 1) {
          const updatedMembers = (prev.group_members || []).map((gb: any) => {
            const memberUpdate = finalGroupMembers.find(m => String(m.id) === String(gb.id));
            if (memberUpdate) {
              return {
                ...gb,
                guest_name: editGuestName,
                guest_phone: cleanPhone,
                num_adult: memberUpdate.num_adult,
                num_child: memberUpdate.num_child,
                price_estimate: Number(memberUpdate.price),
                deposit: Number(memberUpdate.deposit),
                notes: editNotes,
                arrival: editCheckIn,
                check_in: editCheckIn,
                departure: editCheckOut,
                check_out: editCheckOut
              };
            }
            return gb;
          });
          return {
            ...prev,
            guest_name: editGuestName,
            guest_phone: cleanPhone,
            price_estimate: totalGroupPrice,
            deposit: totalGroupDeposit,
            balance: Math.max(0, totalGroupPrice - totalGroupDeposit),
            notes: editNotes,
            arrival: editCheckIn,
            check_in: editCheckIn,
            departure: editCheckOut,
            check_out: editCheckOut,
            nights: getNightsBetweenDates(editCheckIn, editCheckOut),
            group_members: updatedMembers
          };
        } else {
          return {
            ...prev,
            guest_name: editGuestName,
            guest_phone: cleanPhone,
            num_adult: editAdults,
            num_child: editChildren,
            price_estimate: Number(editPrice),
            deposit: Number(editDeposit),
            balance: Number(editPrice) - Number(editDeposit),
            notes: editNotes,
            arrival: editCheckIn,
            check_in: editCheckIn,
            departure: editCheckOut,
            check_out: editCheckOut,
            nights: getNightsBetweenDates(editCheckIn, editCheckOut)
          };
        }
      });

      setReservas(prev => prev.map(r => {
        if (editGroupMembers.length > 1) {
          const memberUpdate = finalGroupMembers.find(m => String(m.id) === String(r.id));
          if (memberUpdate) {
            return {
              ...r,
              guest_name: editGuestName,
              guest_phone: cleanPhone,
              num_adult: memberUpdate.num_adult,
              num_child: memberUpdate.num_child,
              price_estimate: Number(memberUpdate.price),
              price: Number(memberUpdate.price),
              deposit: Number(memberUpdate.deposit),
              balance: Number(memberUpdate.price) - Number(memberUpdate.deposit),
              notes: editNotes,
              arrival: editCheckIn,
              check_in: editCheckIn,
              departure: editCheckOut,
              check_out: editCheckOut,
              nights: memberUpdate.nights
            };
          }
          return r;
        } else if (String(r.id) === String(selectedRes.id)) {
          return {
            ...r,
            guest_name: editGuestName,
            guest_phone: cleanPhone,
            num_adult: editAdults,
            num_child: editChildren,
            price_estimate: Number(editPrice),
            price: Number(editPrice),
            deposit: Number(editDeposit),
            balance: Number(editPrice) - Number(editDeposit),
            notes: editNotes,
            arrival: editCheckIn,
            check_in: editCheckIn,
            departure: editCheckOut,
            check_out: editCheckOut,
            nights: getNightsBetweenDates(editCheckIn, editCheckOut)
          };
        }
        return r;
      }));

      setIsEditingRes(false);
      
      // Retrasar la sincronización en segundo plano para dar tiempo a Beds24 a propagar el cambio
      setTimeout(() => {
        fetchReservas();
      }, 3000);
    } catch (err: any) {
      console.error(err);
      alert(`❌ Error al guardar cambios:\n\n${err.message}`);
    } finally {
      setSaveEditLoading(false);
    }
  };

  // --- Grupo de reservas para anticipo grupal y acciones consolidadas ---
  const siblingBookings = useMemo(() => {
    if (!selectedRes) return [];
    if (selectedRes.is_group_card && Array.isArray(selectedRes.group_members)) {
      return selectedRes.group_members.filter((m: any) => String(m.id) !== String(selectedRes.id));
    }
    return reservas.filter(r => areBookingsInSameGroup(selectedRes, r));
  }, [selectedRes, reservas]);

  const groupBookings = useMemo(() => {
    if (!selectedRes) return [];
    if (selectedRes.is_group_card && Array.isArray(selectedRes.group_members)) {
      return selectedRes.group_members;
    }
    return [selectedRes, ...siblingBookings];
  }, [selectedRes, siblingBookings]);

  const selectedCheckInBookings = useMemo(() => {
    return groupBookings.filter((b: any) => checkInSelectedIds.includes(String(b.id)));
  }, [groupBookings, checkInSelectedIds]);

  const selectedCheckInTotalBalance = useMemo(() => {
    return selectedCheckInBookings.reduce((sum: number, b: any) => {
      const isOta = b.channel && ['airbnb', 'booking', 'expedia'].some((c: string) => b.channel.toLowerCase().includes(c));
      const bBal = isOta ? 0 : Math.max(0, (b.price_estimate || b.price || 0) - (b.deposit || 0));
      return sum + bBal;
    }, 0);
  }, [selectedCheckInBookings]);

  useEffect(() => {
    if (showPaymentFlow && selectedRes) {
      setCheckInSelectedIds(groupBookings.map((b: any) => String(b.id)));
    }
  }, [showPaymentFlow, selectedRes, groupBookings]);

  useEffect(() => {
    if (isEditingRes && selectedRes && groupBookings.length > 1) {
      setEditGroupMembers(groupBookings.map((gb: any) => {
        const gbNights = gb.nights || 1;
        const gbPrice = Number(gb.price_estimate || gb.price || 0);
        return {
          id: String(gb.id),
          room_name: gb.room_name || gb.room || 'Sin Nombre',
          num_adult: Number(gb.display_num_adult !== undefined ? gb.display_num_adult : (gb.num_adult || 1)),
          num_child: Number(gb.display_num_child !== undefined ? gb.display_num_child : (gb.num_child || 0)),
          price: gbPrice,
          daily_rate: String(Math.round(gbPrice / gbNights)),
          deposit: String(gb.deposit || '0'),
          nights: gbNights,
          channel: gb.channel || ''
        };
      }));
    } else if (!isEditingRes) {
      setEditGroupMembers([]);
    }
  }, [isEditingRes, selectedRes, groupBookings]);

  const isOtaRoom = (r: any) => ['Airbnb', 'Booking.com'].includes(r.channel || '');

  const directGroupBookings = useMemo(() => {
    return groupBookings.filter((r: any) => !isOtaRoom(r));
  }, [groupBookings]);

  const directGroupTotalBalance = useMemo(() => {
    return directGroupBookings.reduce((sum: number, r: any) => {
      const isOta = r.channel && ['airbnb', 'booking', 'expedia'].some((c: string) => r.channel.toLowerCase().includes(c));
      if (isOta || r.is_checked_in || r.checked_in === true) return sum;
      const bal = Math.max(0, Number(r.price_estimate || r.price || 0) - Number(r.deposit || 0));
      return sum + bal;
    }, 0);
  }, [directGroupBookings]);

  const handleRegisterAbono = async () => {
    if (!selectedRes || !abonoAmount || !abonoPaymentMethod || !abonoAccountId) return;
    if (abonoPaymentMethod === 'efectivo' && !abonoEnvelope) return;
    // Cobro con tarjeta o transferencia: la foto del comprobante es obligatoria
    const needsVoucher = methodRequiresVoucher(abonoPaymentMethod);
    if (needsVoucher && !abonoVoucher) {
      alert('⚠️ Adjunta la foto del voucher / comprobante para registrar el pago.');
      return;
    }
    setAbonoLoading(true);
    try {
      // Se sube antes de tocar la reserva: si la foto no se guarda, no se registra nada
      const voucherUrl = needsVoucher && abonoVoucher
        ? await uploadGuestFile(abonoVoucher, `voucher_anticipo_${selectedRes.id}`)
        : null;
      const amountNum = Number(abonoAmount);
      
      // Obtener la reserva destino específica seleccionada
      const targetBooking = abonoTargetBookingId && abonoTargetBookingId !== 'group'
        ? groupBookings.find((b: any) => String(b.id) === abonoTargetBookingId)
        : selectedRes;
      
      if (!targetBooking) throw new Error('Reserva destino no encontrada');

      const oldDeposit = targetBooking.deposit || 0;
      const newDeposit = oldDeposit + amountNum;

      // 1. Modificar depósito en Beds24 llamando a la API PUT /api/reservas
      const res = await fetch('/api/reservas', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: targetBooking.id,
          deposit: newDeposit,
          newPayment: { amount: amountNum, method: abonoPaymentMethod },
          addPaymentToDeposit: true
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Error al guardar el anticipo en Beds24');

      // 2. Registrar en Supabase finances
      const baseDesc = `${targetBooking.guest_name} (ID: ${targetBooking.id}) - Hab ${targetBooking.room_name || 'General'} - Anticipo Directo`;
      const todayStr = new Date().toLocaleDateString('sv-SE');
      const finFields = getFinanceAccountFields(abonoAccountId, abonoPaymentMethod === 'efectivo' ? abonoEnvelope : '', baseDesc);

      const { error: financeErr } = await supabase.from('finances').insert({
        type: 'ingreso',
        amount: amountNum,
        category: 'Alojamiento',
        description: voucherUrl ? `${finFields.description} | Voucher: ${voucherUrl}` : finFields.description,
        payment_method: abonoPaymentMethod,
        account_id: finFields.accountId,
        date: todayStr
      });

      if (financeErr) {
        console.error("Error al registrar finanzas para anticipo:", financeErr);
        alert(`⚠️ Se guardó el anticipo en Beds24, pero hubo un error al registrar en Finanzas: ${financeErr.message}`);
      } else {
        // 3. Actualizar balance de la cuenta
        if (finFields.accountId) {
          const matchedAcc = accounts.find(a => a.id === finFields.accountId);
          if (matchedAcc) {
            const newBalance = matchedAcc.balance + amountNum;
            const { error: accErr } = await supabase.from('accounts').update({ balance: newBalance }).eq('id', finFields.accountId);
            if (accErr) {
              console.error("Error al actualizar balance de cuenta para anticipo:", accErr);
            } else {
              setAccounts(prev => prev.map(a => a.id === finFields.accountId ? { ...a, balance: newBalance } : a));
            }
          }
        }
      }

      // Enviar confirmación por WhatsApp en segundo plano
      const phoneNumForWA = targetBooking.phone || targetBooking.mobile || targetBooking.guest_phone || '';
      if (phoneNumForWA) {
        const total = (targetBooking.price_estimate || targetBooking.price || 0);
        fetch('/api/whatsapp/send-template', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            template: 'reservacion_confirmada',
            booking: {
              ...targetBooking,
              deposit: newDeposit,
              balance: Math.max(0, total - newDeposit),
              last_payment_amount: amountNum
            }
          })
        }).catch(err => console.error("Error al enviar WhatsApp de confirmación:", err));
      }

      // Registrar log de anticipo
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
            room: targetBooking.room_name || 'General',
            details: JSON.stringify({
              text: `${targetBooking.guest_name} ${targetBooking.num_adult || 1}/${targetBooking.num_child || 0} (ID: ${targetBooking.id}) de la Habitación ${targetBooking.room_name || 'General'} - Registró abono directo de MX$${amountNum} (Cuenta: ${abonoAccountId}, Método: ${abonoPaymentMethod}).`,
              abono: {
                bookingId: targetBooking.id,
                amount: amountNum,
                paymentMethod: abonoPaymentMethod,
                accountId: abonoAccountId,
                voucherUrl
              }
            })
          })
        });
      } catch (logErr) {
        console.error("Error registrando log de abono:", logErr);
      }

      // 4. Actualizar estados locales reactivos
      if (String(selectedRes.id) === String(targetBooking.id)) {
        setSelectedRes((prev: any) => ({
          ...prev,
          deposit: newDeposit,
          balance: Math.max(0, (prev.price_estimate || prev.price || 0) - newDeposit)
        }));
      } else if (selectedRes.is_group_card && Array.isArray(selectedRes.group_members)) {
        setSelectedRes((prev: any) => {
          if (!prev) return null;
          const updatedMembers = prev.group_members.map((m: any) => 
            String(m.id) === String(targetBooking.id) 
              ? { ...m, deposit: newDeposit, balance: Math.max(0, (m.price_estimate || m.price || 0) - newDeposit) } 
              : m
          );
          const consolidatedPrice = updatedMembers.reduce((sum: number, m: any) => sum + Number(m.price_estimate || m.price || 0), 0);
          const rawConsolidatedDeposit = updatedMembers.reduce((sum: number, m: any) => sum + Number(m.deposit || 0), 0);
          const consolidatedDeposit = Math.min(consolidatedPrice, rawConsolidatedDeposit);
          const consolidatedBalance = Math.max(0, consolidatedPrice - consolidatedDeposit);
          return {
            ...prev,
            deposit: consolidatedDeposit,
            balance: consolidatedBalance,
            group_members: updatedMembers
          };
        });
      }

      setReservas(prev => prev.map(r => String(r.id) === String(targetBooking.id) ? {
        ...r,
        deposit: newDeposit,
        balance: Math.max(0, (r.price_estimate || r.price || 0) - newDeposit)
      } : r));

      setShowAbonoFlow(false);
      alert('✅ Anticipo registrado exitosamente.');

      setTimeout(() => {
        fetchReservas(true);
      }, 1500);
    } catch (err: any) {
      console.error(err);
      alert(`❌ Error al registrar anticipo:\n\n${err.message}`);
    } finally {
      setAbonoLoading(false);
    }
  };

  const handleExtendStay = async () => {
    if (extensionRegisterPayment && extensionPaymentMethod === 'efectivo' && !extensionEnvelope) return;
    if (!selectedRes) return;
    
    // 1. Validar fechas de salida
    const originalCheckOut = selectedRes.check_out || selectedRes.departure;
    if (!originalCheckOut) return;
    const newCheckOut = addDaysToDateStr(originalCheckOut, extensionNights);
    
    // 2. Validar colisión (overbooking) local
    const collidingRes = reservas.find(r => {
      const rRoomNum = extractRoomNumber(r.room_name || r.room);
      const selRoomNum = extractRoomNumber(selectedRes.room_name || selectedRes.room);
      return (
        String(r.id) !== String(selectedRes.id) && 
        r.status !== 'cancelled' && 
        rRoomNum && selRoomNum && rRoomNum === selRoomNum && 
        r.check_in < newCheckOut && 
        r.check_out > originalCheckOut
      );
    });
    
    if (collidingRes) {
      const isBlock = collidingRes.status === 'black' || collidingRes.channel === 'Bloqueo';
      if (isBlock) {
        alert(`❌ Conflicto de Disponibilidad: La habitación ${selectedRes.room_name || 'seleccionada'} tiene un bloqueo activo (mantenimiento/bloqueo) entre el ${originalCheckOut} y el ${newCheckOut}. La extensión de estancia ha sido rechazada.`);
      } else {
        alert(`❌ Conflicto de Disponibilidad: La habitación ${selectedRes.room_name || 'seleccionada'} ya se encuentra reservada u ocupada por otro huésped entre el ${originalCheckOut} y el ${newCheckOut}. La extensión de estancia ha sido rechazada.`);
      }
      return;
    }
    
    // Cobro con tarjeta o transferencia: la foto del voucher es obligatoria
    const needsVoucher = extensionRegisterPayment && methodRequiresVoucher(extensionPaymentMethod);
    if (needsVoucher && !extensionVoucher) {
      alert('⚠️ Adjunta la foto del voucher / comprobante para registrar el pago.');
      return;
    }
    
    setExtensionLoading(true);
    try {
      // Se sube antes de tocar la reserva: si la foto no se guarda, no se extiende ni se cobra nada
      const voucherUrl = needsVoucher && extensionVoucher
        ? await uploadGuestFile(extensionVoucher, `voucher_ext_${selectedRes.id}`)
        : null;
      
      const originalPrice = Number(selectedRes.price_estimate || 0);
      const originalNights = Number(selectedRes.nights || 1);
      const dailyRate = Math.round(originalPrice / originalNights);
      const extraCost = extensionCustomPrice !== '' ? Number(extensionCustomPrice) : (dailyRate * extensionNights);
      const newPrice = originalPrice + extraCost;
      
      const paymentAmountNum = extensionRegisterPayment ? extraCost : 0;
      const oldDeposit = Number(selectedRes.deposit || 0);
      const newDeposit = oldDeposit + paymentAmountNum;
      
      // A. Llamar a la API PUT /api/reservas
      const res = await fetch('/api/reservas', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: selectedRes.id,
          checkOut: newCheckOut,
          price: newPrice,
          deposit: newDeposit
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Error al actualizar la reserva en el servidor');
      
      // B. Si se registra pago en caja, insertar en Supabase finances y actualizar balance de la cuenta
      if (extensionRegisterPayment && paymentAmountNum > 0 && extensionAccountId && extensionPaymentMethod) {
        const baseDesc = `Pago Extensión Stay de ${selectedRes.guest_name} (ID: ${selectedRes.id}) - Hab ${selectedRes.room_name || 'General'} (+${extensionNights} noches)`;
        const todayStr = new Date().toLocaleDateString('sv-SE');
        const finFields = getFinanceAccountFields(extensionAccountId, extensionPaymentMethod === 'efectivo' ? extensionEnvelope : '', baseDesc);
        
        const { error: financeErr } = await supabase.from('finances').insert({
          type: 'ingreso',
          amount: paymentAmountNum,
          category: 'Alojamiento',
          description: voucherUrl ? `${finFields.description} | Voucher: ${voucherUrl}` : finFields.description,
          payment_method: extensionPaymentMethod,
          account_id: finFields.accountId,
          date: todayStr
        });
        
        if (financeErr) {
          console.error("Error al registrar finanzas de la extensión:", financeErr);
          alert(`⚠️ Se actualizó la reserva, pero hubo un error al registrar el ingreso en Finanzas: ${financeErr.message}`);
        } else {
          // Actualizar balance de la cuenta
          if (finFields.accountId) {
            const matchedAcc = accounts.find(a => a.id === finFields.accountId);
            if (matchedAcc) {
              const newBalance = matchedAcc.balance + paymentAmountNum;
              const { error: accErr } = await supabase.from('accounts').update({ balance: newBalance }).eq('id', finFields.accountId);
              if (accErr) {
                console.error("Error al actualizar balance de cuenta:", accErr);
              } else {
                setAccounts(prev => prev.map(a => a.id === finFields.accountId ? { ...a, balance: newBalance } : a));
              }
            }
          }
        }
      }
      
      // C. Registrar Log de Empleado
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
            action: 'estancia_extendida_admin',
            room: selectedRes.room_name || 'General',
            details: JSON.stringify({
              text: `${selectedRes.guest_name} (ID: ${selectedRes.id}) de la Habitación ${selectedRes.room_name || 'General'} - Extendió estancia +${extensionNights} noches (Check-Out: ${newCheckOut}, Cobro: MX$${extraCost}).`,
              extension: {
                bookingId: selectedRes.id,
                extraNights: extensionNights,
                extraCost: extraCost,
                newCheckOut: newCheckOut,
                paymentRegistered: extensionRegisterPayment,
                paymentMethod: extensionPaymentMethod,
                accountId: extensionAccountId,
                voucherUrl
              }
            })
          })
        });
      } catch (logErr) {
        console.error("Error registrando log de extensión:", logErr);
      }
      
      // D. Actualizar estados locales reactivos
      setSelectedRes((prev: any) => ({
        ...prev,
        check_out: newCheckOut,
        departure: newCheckOut,
        nights: originalNights + extensionNights,
        price_estimate: newPrice,
        deposit: newDeposit,
        balance: newPrice - newDeposit
      }));
      
      setReservas(prev => prev.map(r => r.id === selectedRes.id ? {
        ...r,
        check_out: newCheckOut,
        departure: newCheckOut,
        nights: originalNights + extensionNights,
        price_estimate: newPrice,
        deposit: newDeposit,
        balance: newPrice - newDeposit
      } : r));
      
      setShowExtensionFlow(false);
      alert(`✅ Estancia extendida con éxito hasta el ${newCheckOut}.`);
      
      // E. Refrescar datos en segundo plano
      setTimeout(() => {
        fetchReservas();
      }, 3000);
      
    } catch (err: any) {
      console.error(err);
      alert(`❌ Error al extender la estancia:\n\n${err.message}`);
    } finally {
      setExtensionLoading(false);
    }
  };

  // Registrar anticipo grupal proporcional (Reservas / Admin)
  const handleRegisterAbonoGrupal = async () => {
    if (!selectedRes || !abonoAmount || !abonoPaymentMethod || !abonoAccountId) return;
    if (abonoPaymentMethod === 'efectivo' && !abonoEnvelope) return;
    if (directGroupBookings.length === 0) return;
    // Cobro con tarjeta o transferencia: la foto del comprobante es obligatoria
    const needsVoucher = methodRequiresVoucher(abonoPaymentMethod);
    if (needsVoucher && !abonoVoucher) {
      alert('⚠️ Adjunta la foto del voucher / comprobante para registrar el pago.');
      return;
    }
    setAbonoLoading(true);
    try {
      // Se sube antes de tocar la reserva: si la foto no se guarda, no se registra nada
      const voucherUrl = needsVoucher && abonoVoucher
        ? await uploadGuestFile(abonoVoucher, `voucher_anticipo_${selectedRes.id}`)
        : null;
      const totalAmount = Number(abonoAmount);
      const totalBalance = directGroupTotalBalance;
      const todayStr = new Date().toLocaleDateString('sv-SE');
      const emp = getOperatorForLog();
      const employeeNum = emp.employee_num;
      const employeeName = emp.full_name;

      // Reparto proporcional al saldo pendiente de cada habitación (a partes iguales si no hay saldo)
      const amounts = new Map<string, number>(directGroupBookings.map((booking: { id: unknown; balance?: number; price_estimate?: number; deposit?: number }) => {
        const bookingBalance = booking.balance !== undefined
          ? booking.balance
          : Math.max(0, (booking.price_estimate || 0) - (booking.deposit || 0));
        const proportion = totalBalance > 0 ? bookingBalance / totalBalance : 1 / directGroupBookings.length;
        return [String(booking.id), Math.max(0, Math.round(totalAmount * proportion * 100) / 100)];
      }));
      // Una sola petición: el servidor verifica en Beds24, guarda y dice qué habitaciones quedaron registradas
      const { saved, failed } = await sendGroupDeposit(selectedRes.id, abonoPaymentMethod, Array.from(amounts, ([id, amount]) => ({ id, amount })));
      const roomLabel = (bookingId: string) => {
        const booking = directGroupBookings.find((b: { id: unknown }) => String(b.id) === bookingId);
        return `Hab ${(booking && (booking.room_name || booking.room)) || bookingId}`;
      };
      const financeFailed: string[] = [];
      let appliedTotal = 0;

      for (const booking of directGroupBookings) {
        const bookingAmount = amounts.get(String(booking.id)) || 0;
        const newDeposit = saved.get(String(booking.id));
        if (newDeposit === undefined || bookingAmount <= 0) continue;

        const abonoBaseDesc = `Anticipo Grupal – ${booking.guest_name} (ID: ${booking.id}) Hab ${booking.room_name || booking.room}`;
        const finFields = getFinanceAccountFields(abonoAccountId, abonoPaymentMethod === 'efectivo' ? abonoEnvelope : '', abonoBaseDesc);
        const { error: financeErr } = await supabase.from('finances').insert({
          type: 'ingreso',
          amount: bookingAmount,
          category: 'Alojamiento',
          description: voucherUrl ? `${finFields.description} | Voucher: ${voucherUrl}` : finFields.description,
          payment_method: abonoPaymentMethod,
          account_id: finFields.accountId,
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
              module: 'reservas',
              action: 'abono_grupal_registrado',
              room: booking.room_name || booking.room || 'General',
              details: JSON.stringify({
                text: `Anticipo grupal de MX$${bookingAmount} aplicado a ${booking.guest_name} Hab ${booking.room_name || booking.room} (proporcional del total MX$${totalAmount})`,
                abono: { bookingId: booking.id, amount: bookingAmount, method: abonoPaymentMethod, accountId: abonoAccountId, voucherUrl }
              })
            })
          });
        } catch (e) { console.error('Error log abono grupal:', e); }

        setReservas(prev => prev.map(r => String(r.id) === String(booking.id) ? {
          ...r,
          deposit: newDeposit,
          balance: Math.max(0, (Number(r.price_estimate || r.price || 0)) - newDeposit)
        } : r));
      }

      const finFieldsForAbono = getFinanceAccountFields(abonoAccountId, '', '');
      if (finFieldsForAbono.accountId) {
        const matchedAcc = accounts.find(a => a.id === finFieldsForAbono.accountId);
        if (matchedAcc && appliedTotal > 0) {
          const newBalance = matchedAcc.balance + appliedTotal;
          const { error: accErr } = await supabase.from('accounts').update({ balance: newBalance }).eq('id', finFieldsForAbono.accountId);
          if (!accErr) setAccounts(prev => prev.map(a => a.id === finFieldsForAbono.accountId ? { ...a, balance: newBalance } : a));
        }
      }

      if (selectedRes.is_group_card && Array.isArray(selectedRes.group_members)) {
        const consolidatedPrice = selectedRes.group_members.reduce((sum: number, m: any) => sum + Number(m.price_estimate || m.price || 0), 0);
        const updatedMembers = selectedRes.group_members.map((m: any) => {
          const newDep = saved.get(String(m.id));
          return newDep === undefined ? m : { ...m, deposit: newDep, balance: Math.max(0, (m.price_estimate || m.price || 0) - newDep) };
        });
        const rawNewGroupDeposit = updatedMembers.reduce((sum: number, m: any) => sum + Number(m.deposit || 0), 0);
        const newGroupDeposit = Math.min(consolidatedPrice, rawNewGroupDeposit);
        const newGroupBalance = Math.max(0, consolidatedPrice - newGroupDeposit);

        setSelectedRes((prev: any) => ({
          ...prev,
          deposit: newGroupDeposit,
          balance: newGroupBalance,
          group_members: updatedMembers
        }));

        // Enviar confirmación por WhatsApp al titular del grupo
        const mainPhoneNum = selectedRes.phone || selectedRes.mobile || selectedRes.guest_phone || '';
        if (mainPhoneNum && appliedTotal > 0) {
          fetch('/api/whatsapp/send-template', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              template: 'reservacion_confirmada',
              booking: {
                ...selectedRes,
                deposit: newGroupDeposit,
                balance: newGroupBalance,
                last_payment_amount: appliedTotal
              }
            })
          }).catch(err => console.error("Error al enviar WhatsApp de anticipo grupal:", err));
        }
      } else {
        const newMainDeposit = saved.get(String(selectedRes.id));
        const mainAmount = amounts.get(String(selectedRes.id)) || 0;
        if (newMainDeposit !== undefined) {
          setSelectedRes((prev: any) => ({
            ...prev,
            deposit: newMainDeposit,
            balance: Math.max(0, (Number(prev.price_estimate || prev.price || 0)) - newMainDeposit)
          }));
          // Enviar confirmación por WhatsApp (Mensaje 3) al registrar anticipo individual en grupo
          const mainPhoneNum = selectedRes.phone || selectedRes.mobile || selectedRes.guest_phone || '';
          if (mainPhoneNum) {
            const total = (selectedRes.price_estimate || selectedRes.price || 0);
            fetch('/api/whatsapp/send-template', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                template: 'reservacion_confirmada',
                booking: {
                  ...selectedRes,
                  deposit: newMainDeposit,
                  balance: Math.max(0, total - newMainDeposit),
                  last_payment_amount: mainAmount
                }
              })
            }).catch(err => console.error("Error al enviar WhatsApp de anticipo grupal:", err));
          }
        }
      }

      setShowAbonoFlow(false);
      setAbonoGrupalMode(false);
      setAbonoAmount('');
      setAbonoPaymentMethod(null);
      setAbonoAccountId('');
      alert(groupDepositWarning(appliedTotal, totalAmount, failed.map(roomLabel), financeFailed)
        || `✅ Anticipo grupal de ${fmtCurrency(totalAmount, selectedRes.guest_name)} distribuido en ${directGroupBookings.length} habitaciones.`);

      setTimeout(() => { fetchReservas(true); }, 1500);
    } catch (err: any) {
      console.error(err);
      alert(`❌ Error al registrar anticipo grupal:\n\n${err.message}`);
    } finally {
      setAbonoLoading(false);
    }
  };

  const handleRebalanceGroup = async () => {
    if (!selectedRes) return;
    setRebalancingGroup(true);
    try {
      const res = await fetch('/api/reservas/rebalance-group', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bookingId: selectedRes.id })
      });
      const json = await res.json();
      if (res.ok && json.success) {
        alert(`✅ ${json.message || 'Anticipos del grupo redistribuidos correctamente.'}`);
        setTimeout(() => { fetchReservas(); }, 1500);
      } else {
        alert(`❌ ${json.error || 'No se pudo redistribuir los anticipos.'}`);
      }
    } catch (e: any) {
      alert(`❌ Error al intentar rebalancear los anticipos: ${e.message}`);
    } finally {
      setRebalancingGroup(false);
    }
  };

  const [cancelLoading, setCancelLoading] = useState(false);
  const [reactivateLoading, setReactivateLoading] = useState(false);
  const [showCancelModal, setShowCancelModal] = useState(false);
  const [cancelSelectedIds, setCancelSelectedIds] = useState<string[]>([]);

  // Estados para desbloqueo masivo
  const [showMassUnlockModal, setShowMassUnlockModal] = useState(false);
  const [massUnlockSelectedIds, setMassUnlockSelectedIds] = useState<string[]>([]);
  const [massUnlockLoading, setMassUnlockLoading] = useState(false);

  const handleMassUnlock = async () => {
    if (massUnlockSelectedIds.length === 0) {
      alert('⚠️ Por favor, selecciona al menos un bloqueo para eliminar.');
      return;
    }

    if (!confirm(`¿Estás seguro de que deseas eliminar los ${massUnlockSelectedIds.length} bloqueos seleccionados? Esta acción liberará las habitaciones correspondientes.`)) {
      return;
    }

    setMassUnlockLoading(true);
    let successCount = 0;
    let errors: string[] = [];

    // Obtenemos los bloques seleccionados para auditoría
    const blocksToCancel = blockedReservas.filter((b: any) => massUnlockSelectedIds.includes(String(b.id)));

    try {
      for (const id of massUnlockSelectedIds) {
        try {
          const res = await fetch(`/api/reservas?id=${id}`, {
            method: 'DELETE'
          });
          const data = await res.json();
          if (!res.ok) {
            throw new Error(data.error || `Error al eliminar el bloqueo ${id}`);
          }
          successCount++;
        } catch (err: any) {
          console.error(`Error eliminando bloqueo ID ${id}:`, err);
          errors.push(err.message || String(err));
        }
      }

      // Registrar logs de auditoría por cada bloqueo de mantenimiento eliminado con éxito
      try {
        const emp = getOperatorForLog();
        const employeeNum = emp.employee_num;
        const employeeName = emp.full_name;
        const employeeDept = emp.department;

        for (const block of blocksToCancel.filter(b => !errors.some(e => e.includes(String(b.id))))) {
          await fetch('/api/employee-logs', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              employee_num: employeeNum,
              employee_name: employeeName,
              department: employeeDept,
              module: 'recepcion',
              action: 'bloqueo_eliminado',
              room: block.room_name || block.room || 'General',
              details: JSON.stringify({
                text: `${block.guest_name || 'Bloqueo'} (ID: ${block.id}) de la Habitación ${block.room_name || block.room || 'General'} - Se eliminó el bloqueo físico de mantenimiento de forma masiva.`,
                cancelacion: {
                  bookingId: block.id,
                  guestName: block.guest_name,
                  room: block.room_name || block.room || 'General'
                }
              })
            })
          });
        }
      } catch (logErr) {
        console.error("Error registrando log de desbloqueo masivo:", logErr);
      }

      alert(`✅ Se eliminaron con éxito ${successCount} de ${massUnlockSelectedIds.length} bloqueos.`);
      
      setShowMassUnlockModal(false);
      setMassUnlockSelectedIds([]);
      setTimeout(() => {
        fetchReservas(); // Refrescar base de datos
      }, 1500);

      if (errors.length > 0) {
        alert(`❌ Errores encontrados durante el desbloqueo:\n\n${errors.join('\n')}`);
      }
    } catch (err: any) {
      console.error(err);
      alert(`❌ Error al procesar el desbloqueo masivo:\n\n${err.message}`);
    } finally {
      setMassUnlockLoading(false);
    }
  };

  const executeAcknowledge = async (membersToAck: any[], targetResForUpdate: any) => {
    if (membersToAck.length === 0) return;
    setAckLoading(true);
    try {
      // 1. Guardar revisiones en Supabase
      for (const member of membersToAck) {
        const { error } = await supabase.from('checkins').upsert({
          reservation_id: member.id.toString().toLowerCase().trim(),
          guest_name: member.guest_name,
          room: member.room_name || member.room,
          check_in_date: member.check_in,
          check_out_date: member.check_out,
          status: 'acknowledged',
          checked_in_by: 'Admin',
          document_url: member.document_url || null
        }, { onConflict: 'reservation_id' });

        if (error) throw error;
      }

      const memberIds = new Set(membersToAck.map((m: any) => String(m.id)));

      // 2. Actualizar estado local
      if (selectedRes && memberIds.has(String(selectedRes.id))) {
        setSelectedRes((prev: any) => {
          if (!prev) return null;
          return { ...prev, is_acknowledged: true };
        });
      }
      setReservas(prev => prev.map(r => memberIds.has(String(r.id)) ? { ...r, is_acknowledged: true } : r));

      // 3. Crear logs de recepcionista/admin
      const emp = getOperatorForLog();
      const employeeNum = emp.employee_num;
      const employeeName = emp.full_name;
      const employeeDept = emp.department;

      for (const member of membersToAck) {
        try {
          await fetch('/api/employee-logs', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              employee_num: employeeNum,
              employee_name: employeeName,
              department: employeeDept,
              module: 'recepcion',
              action: 'reserva_enterado',
              room: member.room_name || member.room || 'General',
              details: JSON.stringify({
                text: `${member.guest_name} ${member.num_adult || 1}/${member.num_child || 0} (ID: ${member.id}) de la Habitación ${member.room_name || member.room || 'General'} - Marcó la reserva como enterado.`,
                bookingId: member.id,
                guestName: member.guest_name
              })
            })
          });
        } catch (logErr) {
          console.error("Error registrando log de enterado:", logErr);
        }
      }

      // 4. Con el nuevo proceso, la plantilla 'solicitud_recibida' se envía instantáneamente al crearse la reserva.
      // Al hacer clic en REVISADO en la interfaz, ya no se envía ningún mensaje duplicado.
      alert('✅ Reserva(s) marcada(s) como revisada(s) con éxito.');

    } catch (err: any) {
      console.error(err);
      alert(`❌ Error al marcar como revisada:\n\n${err.message}`);
    } finally {
      setAckLoading(false);
      setShowAcknowledgeGroupModal(false);
      setAcknowledgeGroupMembers([]);
      setSelectedAckMemberIds([]);
      setAckGroupTargetRes(null);
    }
  };

  const handleAcknowledgeReserva = async (resData?: any) => {
    if (userRole !== 'admin') {
      alert('🔒 Acción no autorizada. Solo los usuarios administradores pueden revisar reservas y enviar mensajes.');
      return;
    }
    const cleanResData = (resData && typeof resData === 'object' && 'id' in resData) ? resData : null;
    const targetRes = cleanResData || selectedRes;
    if (!targetRes) return;

    // Resolver miembros
    let members = [targetRes];
    if (cleanResData && cleanResData.is_group_card && Array.isArray(cleanResData.group_members)) {
      members = cleanResData.group_members;
    } else if (!cleanResData && groupBookings.length > 1) {
      members = groupBookings;
    }

    // Filtrar los que sigan pendientes
    const newMembers = members.filter(m => isReservationNew(m));

    if (newMembers.length > 1) {
      setAcknowledgeGroupMembers(newMembers);
      setSelectedAckMemberIds(newMembers.map(m => String(m.id)));
      setAckGroupTargetRes(targetRes);
      setShowAcknowledgeGroupModal(true);
      return;
    }

    if (newMembers.length === 1) {
      await executeAcknowledge(newMembers, targetRes);
    } else {
      alert('ℹ️ Esta reserva (o todo su grupo) ya ha sido marcada como revisada anteriormente.');
    }
  };

  const handleSendUltimoAviso = async (targetRes: any) => {
    if (userRole !== 'admin') {
      alert('🔒 Acción no autorizada. Solo los usuarios administradores pueden enviar avisos de WhatsApp.');
      return;
    }
    if (!targetRes) return;

    // Evitar envíos accidentales (Floren protection)
    const guestName = targetRes.guest_name || 'el huésped';
    const hasConfirmed = window.confirm(
      `⚠️ ¿Estás seguro de que deseas enviar el ÚLTIMO AVISO a ${guestName}?\n\n` +
      `Esto notificará al cliente por WhatsApp y activará la cuenta regresiva de 3 horas para la cancelación automática de su reservación.`
    );
    if (!hasConfirmed) return;

    const phoneNum = targetRes.phone || targetRes.mobile || targetRes.guest_phone || '';
    if (!phoneNum) {
      alert('⚠️ La reservación no tiene número de teléfono registrado.');
      return;
    }
    try {
      const members = targetRes.group_members || [targetRes];

      // Enviar WhatsApp (una sola vez con la reserva consolidada)
      const res = await fetch('/api/whatsapp/send-template', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          template: 'ultimo_aviso',
          booking: targetRes
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Error de Meta API');

      // 1. Actualizar estado en Supabase para todos los miembros para indicar aviso enviado y marcado revisado
      for (const member of members) {
        await supabase
          .from('checkins')
          .upsert({
            reservation_id: String(member.id).toLowerCase().trim(),
            guest_name: member.guest_name,
            room: member.room_name || member.room,
            check_in_date: member.check_in,
            check_out_date: member.check_out,
            status: 'acknowledged',
            checked_in_by: 'Admin'
          }, { onConflict: 'reservation_id' });
      }

      // 2. Registrar log de empleado
      try {
        const emp = getOperatorForLog();
        const employeeNum = emp.employee_num;
        const employeeName = emp.full_name;
        const employeeDept = emp.department;

        for (const member of members) {
          await fetch('/api/employee-logs', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              employee_num: employeeNum,
              employee_name: employeeName,
              department: employeeDept,
              module: 'recepcion',
              action: 'reserva_revisada', // Acción informativa
              room: member.room_name || member.room || 'General',
              details: JSON.stringify({
                text: `Envió Último Aviso (Mensaje 2) a ${member.guest_name} (ID: ${member.id}) para la Habitación ${member.room_name || member.room || 'General'}. Se otorgó 3 horas de plazo para realizar el pago antes de su liberación automática.`,
                bookingId: member.id,
                guestName: member.guest_name
              })
            })
          });
        }
      } catch (logErr) {
        console.error("Error registrando logs de último aviso:", logErr);
      }

      alert('✅ Recordatorio de ÚLTIMO AVISO (Mensaje 2) enviado por WhatsApp con éxito. El huésped cuenta con 3 horas de gracia para registrar su anticipo antes de que el sistema libere la habitación.');

      // 3. Actualizar estado local en React
      const memberIds = new Set(members.map((m: any) => String(m.id)));
      
      setSelectedRes((prev: any) => prev && memberIds.has(String(prev.id)) ? { ...prev, last_notice_sent: true, is_acknowledged: true } : prev);
      setReservas((prev: any[]) => prev.map(r => memberIds.has(String(r.id)) ? { ...r, last_notice_sent: true, is_acknowledged: true } : r));

    } catch (err: any) {
      alert(`⚠️ Error enviando ÚLTIMO AVISO: ${err.message || 'Error de red'}`);
    }
  };

  const handleCancelAndLiberate = async (targetRes: any) => {
    if (userRole !== 'admin') {
      alert('🔒 Acción no autorizada. Solo los administradores pueden cancelar y liberar habitaciones.');
      return;
    }
    if (!targetRes) return;

    const guestName = targetRes.guest_name || 'el huésped';
    const roomName = targetRes.room_name || targetRes.room || 'la habitación';
    const isGroup = targetRes.is_group_card && Array.isArray(targetRes.group_members) && targetRes.group_members.length > 0;
    const members = isGroup ? targetRes.group_members : [targetRes];
    const memberIds = members.map((m: any) => String(m.id));

    const confirmed = window.confirm(
      `❌ ¿Deseas CANCELAR y LIBERAR ${roomName} de ${guestName} ahora?\n\n` +
      `⚠️ Esta acción cancelará permanentemente la reserva en Beds24 y liberará la habitación inmediatamente para que quede disponible.`
    );
    if (!confirmed) return;

    try {
      let successCount = 0;
      let errorMsg = '';
      for (const mId of memberIds) {
        try {
          const res = await fetch(`/api/reservas?id=${mId}&force=true`, {
            method: 'DELETE'
          });
          const data = await res.json().catch(() => ({}));
          if (res.ok) {
            successCount++;
          } else {
            errorMsg = data.error || `Error ${res.status}`;
          }
        } catch (fetchErr: any) {
          errorMsg = fetchErr.message || 'Error de red';
        }
      }

      if (successCount === 0) {
        throw new Error(errorMsg || 'No se pudo cancelar la reserva en Beds24.');
      }

      // Registrar auditoría en employee_logs
      try {
        const emp = getOperatorForLog();
        for (const member of members) {
          await fetch('/api/employee-logs', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              employee_num: emp.employee_num,
              employee_name: emp.full_name,
              department: emp.department,
              module: 'recepcion',
              action: 'reserva_cancelada',
              room: member.room_name || member.room || 'General',
              details: JSON.stringify({
                text: `${member.guest_name} (ID: ${member.id}) de ${member.room_name || member.room} - Canceló y liberó habitación manualmente desde Sin Anticipo tras último aviso.`,
                bookingId: member.id,
                guestName: member.guest_name
              })
            })
          });
        }
      } catch (logErr) {
        console.error("Error registrando log de cancelación:", logErr);
      }

      // Actualizar estado en React para quitarla inmediatamente
      const idSet = new Set(memberIds);
      setReservas((prev: any[]) => prev.filter(r => !idSet.has(String(r.id))));
      if (selectedRes && idSet.has(String(selectedRes.id))) {
        setSelectedRes(null);
      }

      alert(`✅ ${successCount} habitación(es) cancelada(s) y liberada(s) con éxito en Beds24.`);
    } catch (err: any) {
      alert(`⚠️ Error al cancelar y liberar habitación: ${err.message || 'Error desconocido'}`);
    }
  };

  const handleReactivateReserva = async () => {
    if (!selectedRes) return;
    if (userRole !== 'admin') {
      alert('❌ Error: Solo los administradores pueden reactivar reservas.');
      return;
    }

    // Recolectar todos los IDs del grupo exhaustivamente
    const memberIdSet = new Set<string>();
    if (selectedRes.is_group_card && Array.isArray(selectedRes.group_members) && selectedRes.group_members.length > 0) {
      selectedRes.group_members.forEach((m: any) => memberIdSet.add(String(m.id)));
    }
    if (groupBookings && groupBookings.length > 0) {
      groupBookings.forEach((m: any) => memberIdSet.add(String(m.id)));
    }
    memberIdSet.add(String(selectedRes.id));

    reservas.forEach((r: any) => {
      const rId = String(r.id);
      if (memberIdSet.has(rId)) return;
      if (areBookingsInSameGroup(selectedRes, r)) {
        memberIdSet.add(rId);
      }
    });

    const memberIds = Array.from(memberIdSet);
    const isMultiRoom = memberIds.length > 1;
    const confirmReactivate = window.confirm(
      isMultiRoom
        ? `¿Estás seguro de que deseas reactivar las ${memberIds.length} reservaciones/habitaciones del grupo de ${selectedRes.guest_name}? Esto volverá a activar todas las reservas en Beds24 y restaurará su estado activo.`
        : `¿Estás seguro de que deseas reactivar la reservación de ${selectedRes.guest_name}? Esto volverá a activar la reserva en Beds24 y restaurará su estado.`
    );
    if (!confirmReactivate) return;

    setReactivateLoading(true);
    try {
      const res = await fetch(`/api/reservas`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: selectedRes.id, ids: memberIds, action: 'reactivate' })
      });
      const data = await res.json().catch(() => ({}));
      // Habitación ocupada por otra reserva: no se reactiva y no hay forma de forzarlo (solo un aviso)
      if (res.status === 409 && data?.code === 'ROOM_CONFLICT') {
        alert(data.error);
        return;
      }
      if (!res.ok) throw new Error(data.error || 'Error reactivando la reserva.');

      // Registrar log de empleado
      try {
        const emp = getOperatorForLog();
        await fetch('/api/employee-logs', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            employee_num: emp.employee_num,
            employee_name: emp.full_name,
            department: emp.department,
            module: 'recepcion',
            action: 'reserva_reactivada',
            room: selectedRes.room_name || selectedRes.room || 'General',
            details: JSON.stringify({
              text: `${selectedRes.guest_name} (ID: ${selectedRes.id}) - Reactivó la reserva cancelada (${memberIds.length} condominios).`,
              bookingId: selectedRes.id,
              guestName: selectedRes.guest_name,
              memberIds: memberIds
            })
          })
        });
      } catch (logErr) {
        console.error("Error registrando log de reactivación:", logErr);
      }

      alert(`✅ Se reactivaron con éxito ${memberIds.length} condominio(s) de la reserva.`);

      // Forzar la recarga local de los datos para reflejar los cambios
      setSelectedRes(null);
      if (typeof window !== 'undefined') {
        const params = new URLSearchParams(window.location.search);
        params.set('bypassCache', 'true');
        window.location.search = params.toString();
      }
    } catch (err: any) {
      console.error("Error al reactivar:", err);
      alert(`❌ Error al reactivar la reserva: ${err.message || 'Error desconocido'}`);
    } finally {
      setReactivateLoading(false);
    }
  };

  const handleCancelSelectedReservas = async () => {
    if (cancelSelectedIds.length === 0) {
      alert('⚠️ Por favor, selecciona al menos una habitación para cancelar.');
      return;
    }
    
    setCancelLoading(true);
    let successCount = 0;
    let errors: string[] = [];

    // Obtenemos los nombres de las habitaciones canceladas para el log
    const roomsToCancel = groupBookings.filter((b: any) => cancelSelectedIds.includes(String(b.id)));

    try {
      for (const id of cancelSelectedIds) {
        try {
          const res = await fetch(`/api/reservas?id=${id}&force=true`, {
            method: 'DELETE'
          });
          const data = await res.json();
          if (!res.ok) {
            throw new Error(data.error || `Error al cancelar la reserva ${id}`);
          }
          successCount++;
        } catch (err: any) {
          console.error(`Error cancelando ID ${id}:`, err);
          errors.push(err.message || String(err));
        }
      }

      if (successCount > 0) {
        // Registrar log de cancelación para cada habitación cancelada con éxito
        try {
          const emp = getOperatorForLog();
          const employeeNum = emp.employee_num;
          const employeeName = emp.full_name;
          const employeeDept = emp.department;

          for (const room of roomsToCancel) {
            await fetch('/api/employee-logs', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                employee_num: employeeNum,
                employee_name: employeeName,
                department: employeeDept,
                module: 'recepcion',
                action: 'reserva_cancelada',
                room: room.room_name || room.room || 'General',
                details: JSON.stringify({
                  text: `${room.guest_name} ${room.num_adult || 1}/${room.num_child || 0} (ID: ${room.id}) de la Habitación ${room.room_name || room.room || 'General'} - Canceló permanentemente la reserva.`,
                  cancelacion: {
                    bookingId: room.id,
                    guestName: room.guest_name,
                    room: room.room_name || room.room || 'General'
                  }
                })
              })
            });
          }
        } catch (logErr) {
          console.error("Error registrando log de cancelación:", logErr);
        }

        alert(`✅ Se cancelaron con éxito ${successCount} de ${cancelSelectedIds.length} habitaciones.`);
        
        // Si cancelamos todas las habitaciones seleccionadas, cerramos el modal principal de detalles
        const allCancelled = cancelSelectedIds.length === groupBookings.length;
        if (allCancelled) {
          setSelectedRes(null);
          if (typeof window !== 'undefined') {
            window.history.replaceState(null, '', '/reservas');
          }
        } else {
          // Si quedan habitaciones en el grupo, mantenemos la reserva seleccionada pero actualizamos su estado
          const remainingMembers = groupBookings.filter((b: any) => !cancelSelectedIds.includes(String(b.id)));
          if (remainingMembers.length > 0) {
            setSelectedRes((prev: any) => {
              if (!prev) return null;
              if (prev.is_group_card) {
                const consolidatedRoomNames = remainingMembers.map((m: any) => m.room_name || m.room).filter(Boolean).join(', ');
                const consolidatedPrice = remainingMembers.reduce((sum: number, m: any) => sum + Number(m.price_estimate || m.price || 0), 0);
                const totalGroupDeposit = Number(prev.deposit || 0);
                const consolidatedDeposit = totalGroupDeposit;
                const consolidatedBalance = remainingMembers.reduce((sum: number, m: any) => {
                  const isOta = m.channel && ['airbnb', 'booking', 'expedia'].some((c: string) => m.channel.toLowerCase().includes(c));
                  return isOta ? sum : sum + Number(m.price_estimate || m.price || 0);
                }, 0) - consolidatedDeposit;
                return {
                  ...prev,
                  room_name: consolidatedRoomNames,
                  price_estimate: consolidatedPrice,
                  price: consolidatedPrice,
                  deposit: consolidatedDeposit,
                  balance: Math.max(0, consolidatedBalance),
                  group_members: remainingMembers
                };
              } else {
                return null;
              }
            });
          } else {
            setSelectedRes(null);
          }
        }

        setShowCancelModal(false);
        setTimeout(() => {
          fetchReservas(true); // Refrescar base de datos inmediatamente
        }, 1500);
      }

      if (errors.length > 0) {
        alert(`❌ Errores encontrados durante la cancelación:\n\n${errors.join('\n')}`);
      }
    } catch (err: any) {
      console.error(err);
      alert(`❌ Error al procesar cancelaciones:\n\n${err.message}`);
    } finally {
      setCancelLoading(false);
    }
  };

  const exportCSV = async () => {
    setExportLoading(true);
    try {
      const res = await fetch('/api/export?format=csv');
      if (!res.ok) throw new Error('Export error');
      const blob = await res.blob();
      const url  = URL.createObjectURL(blob);
      const a    = document.createElement('a');
      a.href     = url;
      a.download = `jaroje_reservas_${hotelToday()}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      alert('Error al exportar. Verifica el token de Beds24.');
    } finally {
      setExportLoading(false);
    }
  };

  const exportSQL = async () => {
    setExportLoading(true);
    try {
      const res = await fetch('/api/export?format=sql');
      if (!res.ok) throw new Error('Export error');
      const blob = await res.blob();
      const url  = URL.createObjectURL(blob);
      const a    = document.createElement('a');
      a.href     = url;
      a.download = `jaroje_reservas_${hotelToday()}.sql`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      alert('Error al exportar SQL.');
    } finally {
      setExportLoading(false);
    }
  };


  const fetchReservasRef = useRef(fetchReservas);
  fetchReservasRef.current = fetchReservas;

  useEffect(() => {
    fetchReservas();
    if (typeof window !== 'undefined') {
      setUserRole(localStorage.getItem('jaroje_role'));
      const params = new URLSearchParams(window.location.search);
      const querySearch = params.get('search');
      if (querySearch) {
        setSearch(querySearch);
      }
    }

    const handleRefresh = () => {
      fetchReservasRef.current(true);
    };
    window.addEventListener('refresh-data', handleRefresh);
    return () => {
      window.removeEventListener('refresh-data', handleRefresh);
    };
  }, []);



  useEffect(() => {
    if (activeTab !== 'Completadas' || completedHistoryRef.current) return;
    completedHistoryRef.current = true;
    fetchReservasRef.current();
  }, [activeTab]);

  const todayStr = getLocalDateStr();

  // Reservas activas operativas: no canceladas, no bloqueos, no con checkout hecho, y su fecha de SALIDA es hoy o futura
  // Esto incluye reservas en curso (check-in ya ocurrió, huésped en el hotel) y reservas próximas.
  const activeReservas = reservas
    .filter(r => r.status !== 'cancelled' && r.status !== 'black' && !r.is_checked_out && r.check_out >= todayStr)
    .sort((a, b) => {
      const compareIn = (a.check_in || '').localeCompare(b.check_in || '');
      if (compareIn !== 0) return compareIn;
      return (a.check_out || '').localeCompare(b.check_out || '');
    });
  // Avisos de WhatsApp sin entregar de una reserva (en una tarjeta de grupo, los de todas sus habitaciones)
  const whatsappAlertsOf = (r: any): { template: string; attempts: number }[] =>
    (r?.is_group_card ? (r.group_members || []) : [r]).flatMap((m: any) => whatsappAlerts[String(m?.id)] || []);
  const alertedReservas = activeReservas.filter(r => whatsappAlertsOf(r).length > 0);
  // Avisos de precio mínimo (uno por habitación; en una tarjeta de grupo, los de todas sus habitaciones)
  const floorAlertItems = activeReservas.flatMap(r =>
    (r?.is_group_card ? (r.group_members || []) : [r]).flatMap((m: { id?: unknown; guest_name?: string; room_name?: string }) => {
      const a = floorAlerts[String(m?.id)];
      return a ? [{ id: String(m.id), res: r, guest: m.guest_name || r.guest_name, room: m.room_name || r.room_name, ...a }] : [];
    }));
  const alertCount = alertedReservas.length + floorAlertItems.length;
  const markFloorAlertReviewed = async (reservationId: string) => {
    setReviewingFloorAlert(reservationId);
    try {
      const res = await fetch('/api/reservas/price-floor-alerts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reservationId }),
      });
      const j = await res.json().catch(() => null);
      if (!res.ok || !j?.success) throw new Error(j?.error || 'No se pudo guardar');
      setFloorAlerts(prev => {
        const next = { ...prev };
        delete next[reservationId];
        return next;
      });
    } catch (e) {
      alert(`No se pudo marcar como revisado: ${(e as Error).message}`);
    } finally {
      setReviewingFloorAlert(null);
    }
  };
  const openReservation = (r: any) => {
    setSelectedRes(r);
    if (typeof window !== 'undefined') {
      window.history.replaceState(null, '', `/reservas?id=${r.id}`);
    }
  };

  // Reservas completadas / pasadas: ya hicieron checkout O la fecha de SALIDA ya transcurrió, y no están canceladas ni bloqueadas.
  const completedReservas = reservas
    .filter(r => r.status !== 'cancelled' && r.status !== 'black' && (r.is_checked_out || r.check_out < todayStr))
    .sort((a, b) => {
      const compareOut = (b.check_out || '').localeCompare(a.check_out || '');
      if (compareOut !== 0) return compareOut;
      return (b.check_in || '').localeCompare(a.check_in || '');
    });
  // Reservas canceladas: tienen estatus cancelado y se cancelaron en el último mes (30 días)
  const cancelledReservas = reservas
    .filter(r => {
      if (r.status !== 'cancelled') return false;
      const cancelDateStr = r.cancelled_at || r.updated_at || r.booking_time || r.check_in;
      if (!cancelDateStr) return true;
      const cancelledDate = new Date(cancelDateStr);
      if (isNaN(cancelledDate.getTime())) return true;
      const now = new Date();
      const diffMs = now.getTime() - cancelledDate.getTime();
      const diffDays = diffMs / (1000 * 60 * 60 * 24);
      return diffDays >= -1 && diffDays <= 30;
    })
    .sort((a, b) => {
      const dateA = a.cancelled_at || a.updated_at || a.booking_time || a.check_in || '';
      const dateB = b.cancelled_at || b.updated_at || b.booking_time || b.check_in || '';
      return dateB.localeCompare(dateA);
    });
  // Reservas bloqueadas (mantenimiento): tienen estatus black
  const blockedReservas = reservas
    .filter(r => r.status === 'black')
    .sort((a, b) => {
      const dateA = a.check_in || '';
      const dateB = b.check_in || '';
      return dateB.localeCompare(dateA);
    });

  const baseList = activeTab === 'Canceladas'
    ? cancelledReservas
    : (activeTab === 'Completadas' ? completedReservas : (activeTab === 'Bloqueos' ? blockedReservas : activeReservas));

  const groupedBase = groupReservations(baseList);

  const groupedFiltered = groupedBase.filter((r: any) => {
    const matchSearch = !search || 
      normalizeText(r.guest_name).includes(normalizeText(search)) ||
      (r.is_group_card 
        ? r.group_members.some((m: any) => m.id?.toString().includes(search))
        : r.id?.toString().includes(search)
      );
    
    let matchTab = true;
    if (activeTab === 'Nuevas') {
      matchTab = r.is_group_card ? r.group_members.some(isReservationNew) : isReservationNew(r);
    } else if (activeTab === 'Por Aprobar') {
      matchTab = r.is_group_card 
        ? r.group_members.some((m: any) => Array.isArray(m.transfer_receipts) && m.transfer_receipts.some((tr: any) => tr.status === 'pending'))
        : Array.isArray(r.transfer_receipts) && r.transfer_receipts.some((tr: any) => tr.status === 'pending');
    } else if (activeTab === 'Sin Anticipo') {
      const isOtaBooking = (x: any) => ['airbnb', 'booking', 'expedia', 'vrbo'].some(c => 
        (x.channel || '').toLowerCase().includes(c) || 
        (x.guest_name || '').toLowerCase().includes(c)
      );
      const isDirectChannel = (x: any) => {
        if (isOtaBooking(x)) return false;
        const ch = (x.channel || '').toLowerCase().trim();
        if (ch === 'bloqueo' || x.status === 'black') return false;
        return true;
      };
      
      if (r.is_group_card) {
        matchTab = r.group_members.some((m: any) => 
          isDirectChannel(m) && !isOtaBooking(m) && (!m.deposit || Number(m.deposit) === 0) && Number(m.price_estimate || m.price || 0) > 0
        );
      } else {
        matchTab = isDirectChannel(r) && !isOtaBooking(r) && (!r.deposit || Number(r.deposit) === 0) && Number(r.price_estimate || r.price || 0) > 0;
      }
    }
    else if (activeTab === 'Directas') {
      const isOta = (x: any) => ['airbnb', 'booking', 'expedia', 'vrbo'].some(c => 
        (x.channel || '').toLowerCase().includes(c) || 
        (x.guest_name || '').toLowerCase().includes(c)
      );
      const isDirect = (x: any) => {
        if (isOta(x)) return false;
        const ch = (x.channel || '').toLowerCase().trim();
        if (ch === 'bloqueo' || x.status === 'black') return false;
        return true;
      };
      matchTab = r.is_group_card
        ? r.group_members.some(isDirect)
        : isDirect(r);
    }
    else if (activeTab !== 'Todas' && activeTab !== 'Completadas' && activeTab !== 'Canceladas' && activeTab !== 'Bloqueos') {
      matchTab = r.is_group_card
        ? r.group_members.some((m: any) => m.channel === activeTab)
        : r.channel === activeTab;
    }

    let matchDateRange = true;
    if (activeTab !== 'Canceladas') {
      if (startDate && endDate) {
        matchDateRange = (r.check_in <= endDate) && (r.check_out >= startDate);
      } else if (startDate) {
        matchDateRange = r.check_out >= startDate;
      } else if (endDate) {
        matchDateRange = r.check_in <= endDate;
      }
    }

    return matchSearch && matchTab && matchDateRange;
  });

  const tabLabel = (() => {
    switch (activeTab) {
      case 'Todas': return 'activas';
      case 'Nuevas': return 'nuevas';
      case 'Por Aprobar': return 'pendientes de aprobación';
      case 'Sin Anticipo': return 'sin anticipo';
      case 'Directas': return 'directas';
      case 'WhatsApp': return 'vía WhatsApp';
      case 'Airbnb': return 'de Airbnb';
      case 'Booking.com': return 'de Booking.com';
      case 'Expedia': return 'de Expedia';
      case 'Completadas': return 'completadas';
      case 'Canceladas': return 'canceladas';
      case 'Bloqueos': return 'bloqueadas por mantenimiento';
      default: return 'activas';
    }
  })();

  const totalRevenue = groupedFiltered.reduce((sum: number, r: any) => sum + (r.price_estimate || 0), 0);

  return (
    <div className="space-y-4 pb-24 bg-[#fafafa]">
      
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-[22px] font-semibold text-zinc-900 tracking-tight">Reservas</h2>
          <p className="text-[13px] font-medium text-zinc-500 mt-0.5">
            {isLoading ? '...' : `${groupedFiltered.length} ${tabLabel} · MX$${totalRevenue.toLocaleString('es-MX')} estimado`}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {activeTab === 'Bloqueos' && userRole === 'admin' && (
            <button
              onClick={() => {
                setMassUnlockSelectedIds([]);
                setShowMassUnlockModal(true);
              }}
              className="flex items-center gap-1.5 px-3 py-2 text-[12px] font-extrabold text-rose-700 bg-rose-50 border border-rose-200 hover:bg-rose-100 rounded-xl shadow-sm transition-all active:scale-95 cursor-pointer"
            >
              <Trash2 size={13} />
              Desbloqueo Masivo
            </button>
          )}
          <button
            onClick={exportCSV}
            disabled={exportLoading || isLoading}
            title="Exportar CSV"
            className="flex items-center gap-1.5 px-3 py-2 text-[12px] font-semibold text-zinc-600 bg-white hover:bg-zinc-50 border border-zinc-200 rounded-xl shadow-sm transition-all active:scale-95 disabled:opacity-50"
          >
            <Download size={13} className={exportLoading ? 'animate-bounce' : ''} />
            CSV
          </button>
          <button
            onClick={exportSQL}
            disabled={exportLoading || isLoading}
            title="Descargar SQL"
            className="flex items-center gap-1.5 px-3 py-2 text-[12px] font-semibold text-blue-600 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded-xl shadow-sm transition-all active:scale-95 disabled:opacity-50"
          >
            <Download size={13} className={exportLoading ? 'animate-bounce' : ''} />
            SQL
          </button>
          {alertCount > 0 && (
            <button
              type="button"
              onClick={() => setShowWhatsappAlerts(v => !v)}
              aria-expanded={showWhatsappAlerts}
              aria-label={`Avisos de reservas: ${alertCount}`}
              title="Avisos: WhatsApp sin entregar y reservas por debajo del mínimo"
              className={`flex items-center gap-1.5 px-3 py-2 text-[12px] font-bold text-amber-800 border border-amber-200 rounded-xl shadow-sm transition-all active:scale-95 cursor-pointer ${showWhatsappAlerts ? 'bg-amber-200' : 'bg-amber-50 hover:bg-amber-100'}`}
            >
              <AlertTriangle size={14} className="text-amber-600" />
              {alertCount}
            </button>
          )}
        </div>

      </div>

      {/* Buscador y Rango de Fechas */}
      <div className="space-y-2.5">
        <div className="relative">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-400" size={15} strokeWidth={2.5} />
          <input 
            type="text"
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Buscar por nombre o ID..."
            className="w-full bg-white border border-zinc-200/80 rounded-xl py-3 pl-10 pr-10 text-[14px] font-medium focus:outline-none focus:border-zinc-400 focus:ring-2 focus:ring-zinc-900/10 transition-all shadow-[0_2px_8px_rgba(0,0,0,0.03)] placeholder:text-zinc-400"
          />
          {search && (
            <button 
              type="button"
              onClick={() => setSearch('')}
              className="absolute right-3.5 top-1/2 -translate-y-1/2 w-6 h-6 flex items-center justify-center bg-zinc-100 rounded-full text-zinc-400 hover:text-zinc-600 active:scale-95 transition-transform cursor-pointer"
            >
              <X size={12} strokeWidth={3} />
            </button>
          )}
        </div>
        
        <div className="grid grid-cols-2 gap-2">
          <div className="relative">
            <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[9px] font-bold text-zinc-400 uppercase tracking-wider">Desde</span>
            <input 
              type="date"
              value={startDate}
              onChange={e => setStartDate(e.target.value)}
              onBlur={e => setStartDate((e.target as HTMLInputElement).value)}
              onInput={e => setStartDate((e.target as HTMLInputElement).value)}
              className="w-full bg-white border border-zinc-200/80 rounded-xl py-2 pl-12 pr-2 text-[12px] font-semibold text-zinc-700 outline-none focus:border-zinc-400 transition-all shadow-sm"
            />
          </div>
          <div className="relative">
            <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[9px] font-bold text-zinc-400 uppercase tracking-wider">Hasta</span>
            <input 
              type="date"
              value={endDate}
              onChange={e => setEndDate(e.target.value)}
              onBlur={e => setEndDate((e.target as HTMLInputElement).value)}
              onInput={e => setEndDate((e.target as HTMLInputElement).value)}
              className="w-full bg-white border border-zinc-200/80 rounded-xl py-2 pl-12 pr-2 text-[12px] font-semibold text-zinc-700 outline-none focus:border-zinc-400 transition-all shadow-sm"
            />
          </div>
        </div>

        {(startDate || endDate) && (
          <div className="flex justify-end animate-in fade-in duration-200">
            <button 
              onClick={() => { setStartDate(''); setEndDate(''); }}
              className="text-[11px] font-bold text-rose-600 hover:text-rose-700 bg-rose-50 px-2 py-1 rounded-lg border border-rose-100 transition-all active:scale-95 cursor-pointer"
            >
              Limpiar rango de fechas ✕
            </button>
          </div>
        )}
      </div>

      {/* Aviso: plantillas automáticas de WhatsApp que no llegaron y ya no se reintentan */}
      {showWhatsappAlerts && alertedReservas.length > 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-3.5 flex items-start gap-3">
          <AlertCircle size={18} className="text-amber-600 shrink-0 mt-0.5" />
          <div className="min-w-0">
            <p className="text-[13px] font-bold text-amber-900">
              WhatsApp sin entregar en {alertedReservas.length} reserva{alertedReservas.length !== 1 ? 's' : ''}
            </p>
            <p className="text-[11.5px] text-amber-800 font-medium mt-0.5">
              El sistema ya no lo reintenta. Escríbele por el chat de la OTA o envíale una plantilla oficial de WhatsApp a mano desde la reserva.
            </p>
            <div className="flex flex-wrap gap-1.5 mt-2">
              {(showAllWhatsappAlerts ? alertedReservas : alertedReservas.slice(0, 6)).map(r => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => openReservation(r)}
                  className="px-2.5 py-1 bg-white border border-amber-200 hover:bg-amber-100 text-amber-900 rounded-lg text-[11px] font-bold transition-colors cursor-pointer"
                >
                  {r.guest_name} · {r.room_name}
                </button>
              ))}
              {alertedReservas.length > 6 && (
                <button
                  type="button"
                  onClick={() => setShowAllWhatsappAlerts(v => !v)}
                  aria-expanded={showAllWhatsappAlerts}
                  className="px-2.5 py-1 text-[11px] font-bold text-amber-800 underline underline-offset-2 hover:text-amber-950 cursor-pointer"
                >
                  {showAllWhatsappAlerts ? 'Ver menos' : `+${alertedReservas.length - 6} más`}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Aviso: reservas de OTA que entraron por debajo del precio mínimo (el precio lo pone la plataforma: solo se avisa) */}
      {showWhatsappAlerts && floorAlertItems.length > 0 && (
        <div className="bg-rose-50 border border-rose-200 rounded-2xl p-3.5 flex items-start gap-3">
          <AlertCircle size={18} className="text-rose-600 shrink-0 mt-0.5" />
          <div className="min-w-0">
            <p className="text-[13px] font-bold text-rose-900">
              Por debajo del mínimo en {floorAlertItems.length} reserva{floorAlertItems.length !== 1 ? 's' : ''} de OTA
            </p>
            <p className="text-[11.5px] text-rose-800 font-medium mt-0.5">
              El precio lo puso la plataforma. Revisa la tarifa de esa OTA en Beds24{userRole === 'admin' ? ' y marca el aviso como revisado' : ' o avisa al gerente'}.
            </p>
            <div className="flex flex-col items-start gap-1.5 mt-2">
              {floorAlertItems.map(a => (
                <div key={a.id} className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => openReservation(a.res)}
                    className="px-2.5 py-1 bg-white border border-rose-200 hover:bg-rose-100 text-rose-900 rounded-lg text-[11px] font-bold text-left transition-colors cursor-pointer"
                  >
                    {a.guest} · {a.room} · {a.channel} · MX${a.price.toLocaleString('es-MX')} de MX${a.floor.toLocaleString('es-MX')} mínimo
                  </button>
                  {userRole === 'admin' && (
                    <button
                      type="button"
                      onClick={() => markFloorAlertReviewed(a.id)}
                      disabled={reviewingFloorAlert === a.id}
                      className="flex items-center gap-1 px-2.5 py-1 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 text-emerald-800 rounded-lg text-[11px] font-bold transition-colors cursor-pointer disabled:opacity-50"
                    >
                      {reviewingFloorAlert === a.id ? <Loader2 size={11} className="animate-spin" /> : <Check size={11} strokeWidth={3} />}
                      Revisado
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Tabs */}
      <div className="flex gap-2 overflow-x-auto pb-1 scrollbar-none">
        {TABS.map(t => {
          const isNuevas = t === 'Nuevas';
          const isSinAnticipo = t === 'Sin Anticipo';
          const isPorAprobar = t === 'Por Aprobar';
          
          const nuevasCount = activeReservas.filter(isReservationNew).length;
          const sinAnticipoCount = activeReservas.filter(r => {
            const isOtaBooking = ['airbnb', 'booking', 'expedia', 'vrbo'].some(c => 
              (r.channel || '').toLowerCase().includes(c) || 
              (r.guest_name || '').toLowerCase().includes(c)
            );
            const ch = (r.channel || '').toLowerCase().trim();
            const isDirectChannel = !isOtaBooking && ch !== 'bloqueo' && r.status !== 'black';
            return isDirectChannel && (!r.deposit || Number(r.deposit) === 0) && Number(r.price_estimate || r.price || 0) > 0;
          }).length;
          const porAprobarCount = activeReservas.filter(r => 
            Array.isArray(r.transfer_receipts) && r.transfer_receipts.some((tr: any) => tr.status === 'pending')
          ).length;

          const displayLabel = isNuevas && nuevasCount > 0 
            ? `Nuevas (${nuevasCount})` 
            : isSinAnticipo && sinAnticipoCount > 0 
              ? `Sin Anticipo (${sinAnticipoCount})` 
              : isPorAprobar && porAprobarCount > 0
                ? `Por Aprobar (${porAprobarCount})`
                : t;

          return (
            <button
              key={t}
              onClick={() => setActiveTab(t)}
              className={`whitespace-nowrap px-3.5 py-1.5 rounded-full text-[12px] font-semibold transition-all active:scale-[0.98] flex items-center gap-1.5 ${
                activeTab === t
                  ? (isSinAnticipo ? 'bg-rose-600 text-white shadow-sm' : isPorAprobar ? 'bg-amber-500 text-white shadow-sm' : 'bg-zinc-900 text-white shadow-sm')
                  : (isSinAnticipo && sinAnticipoCount > 0 ? 'bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100' : isPorAprobar && porAprobarCount > 0 ? 'bg-amber-50 text-amber-700 border border-amber-200 hover:bg-amber-100' : 'bg-white text-zinc-650 border border-zinc-200/80 hover:bg-zinc-50')
              }`}
            >
              <span>{displayLabel}</span>
              {isNuevas && nuevasCount > 0 && (
                <span className="w-2 h-2 rounded-full bg-indigo-500 animate-pulse inline-block" />
              )}
              {isSinAnticipo && sinAnticipoCount > 0 && (
                <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse inline-block" />
              )}
              {isPorAprobar && porAprobarCount > 0 && (
                <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse inline-block" />
              )}
            </button>
          );
        })}
      </div>

      {/* Token Error Banner */}
      {tokenError && (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 flex items-start gap-3">
          <AlertCircle size={18} className="text-amber-600 shrink-0 mt-0.5" />
          <div>
            <p className="text-[14px] font-semibold text-amber-800">Token de Beds24 caducado</p>
            <p className="text-[12px] text-amber-700 mt-0.5">Ve a Beds24 › Marketplace › API y genera un nuevo token. Actualiza el .env y reinicia.</p>
          </div>
        </div>
      )}

      {/* Lista */}
      {activeTab === 'Facturas' ? (
        <div className="space-y-3">
          <div className="flex items-center justify-between mb-1">
            <h3 className="text-[13px] font-extrabold text-zinc-700 uppercase tracking-wider">
              🧾 Solicitudes de Factura ({billingRequests.length})
            </h3>
          </div>
          {billingRequests.length === 0 ? (
            <div className="bg-white border border-dashed border-zinc-200 rounded-2xl p-10 flex flex-col items-center text-center">
              <p className="text-[14px] font-semibold text-zinc-400">No hay solicitudes de factura aún.</p>
            </div>
          ) : (
            billingRequests.map((br: any) => (
              <div key={br.id} className="bg-white border border-zinc-200/80 rounded-2xl shadow-sm p-4 space-y-3">
                {/* Header */}
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-extrabold text-zinc-900 text-[13.5px]">{br.guest_name}</p>
                    <p className="text-[11px] text-zinc-500 font-semibold mt-0.5">{br.room_name} · ID: {br.reservation_id}</p>
                  </div>
                  <span className={`px-2.5 py-1 rounded-full text-[10px] font-extrabold uppercase tracking-wide border ${br.status === 'processed' ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-amber-50 text-amber-700 border-amber-200'}`}>
                    {br.status === 'processed' ? '✅ Facturado' : '⏳ Pendiente'}
                  </span>
                </div>
                {/* Datos fiscales */}
                <div className="bg-zinc-50 rounded-xl p-3 space-y-1.5 text-[11.5px]">
                  <div className="flex gap-2"><span className="text-zinc-500 w-24 shrink-0 font-semibold">Correo:</span><span className="font-bold text-zinc-900 break-all">{br.email}</span></div>
                  <div className="flex gap-2"><span className="text-zinc-500 w-24 shrink-0 font-semibold">CFDI:</span><span className="font-bold text-zinc-900">{br.cfdi_use}</span></div>
                  <div className="flex gap-2"><span className="text-zinc-500 w-24 shrink-0 font-semibold">Monto:</span><span className="font-extrabold text-indigo-700">${Number(br.amount || 0).toLocaleString('es-MX')} MXN</span></div>
                  {br.notes && <div className="flex gap-2"><span className="text-zinc-500 w-24 shrink-0 font-semibold">Obs.:</span><span className="font-medium text-zinc-700 whitespace-pre-line">{br.notes}</span></div>}
                  <div className="flex gap-2"><span className="text-zinc-500 w-24 shrink-0 font-semibold">Fecha:</span><span className="font-medium text-zinc-600">{new Date(br.created_at).toLocaleString('es-MX')}</span></div>
                </div>
                {/* Acciones */}
                <div className="flex gap-2 flex-wrap">
                  {br.pdf_url && (
                    <a
                      href={br.pdf_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center gap-1.5 px-3 py-2 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-extrabold text-[11px] rounded-xl border border-indigo-200 transition-all"
                    >
                      📎 Ver Constancia (PDF)
                    </a>
                  )}
                  <button
                    onClick={() => {
                      const text = [
                        `Nombre: ${br.guest_name}`,
                        `Habitación: ${br.room_name}`,
                        `ID Reserva: ${br.reservation_id}`,
                        `Correo: ${br.email}`,
                        `CFDI: ${br.cfdi_use}`,
                        `Monto: $${Number(br.amount || 0).toLocaleString('es-MX')} MXN`,
                        `Observaciones: ${br.notes || '(Ninguna)'}`,
                        `PDF: ${typeof br.pdf_url === 'string' && br.pdf_url.startsWith('/') ? window.location.origin + br.pdf_url : br.pdf_url}`
                      ].join('\n');
                      navigator.clipboard.writeText(text).catch(() => {});
                    }}
                    className="flex items-center gap-1.5 px-3 py-2 bg-zinc-100 hover:bg-zinc-200 text-zinc-700 font-extrabold text-[11px] rounded-xl border border-zinc-200 transition-all cursor-pointer"
                  >
                    📋 Copiar Datos SAT
                  </button>
                  {br.status !== 'processed' && (
                    <button
                      onClick={async () => {
                        const { error } = await supabase.from('billing_requests').update({ status: 'processed' }).eq('id', br.id);
                        if (!error) setBillingRequests(prev => prev.map(b => b.id === br.id ? { ...b, status: 'processed' } : b));
                      }}
                      className="flex items-center gap-1.5 px-3 py-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 font-extrabold text-[11px] rounded-xl border border-emerald-200 transition-all cursor-pointer"
                    >
                      ✅ Marcar como Facturado
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      ) : isLoading ? (
        <div className="space-y-3">
          {[1, 2, 3].map(i => (
            <div key={i} className="bg-white border border-zinc-200/80 rounded-2xl p-4 animate-pulse h-28" />
          ))}
        </div>
      ) : groupedFiltered.length === 0 ? (
        <div className="bg-white border border-zinc-200/60 border-dashed rounded-2xl p-10 flex flex-col items-center text-center">
          <CheckCircle2 size={28} className="text-zinc-300 mb-3" strokeWidth={1.5} />
          <p className="text-[14px] font-semibold text-zinc-500">
            {search ? 'Sin resultados para esa búsqueda.' : 'No hay reservas en esta categoría.'}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {groupedFiltered.map((r: any) => {
            const isArrival = r.check_in === todayStr;
            const isDeparture = r.check_out === todayStr;
            return (
              <div 
                key={r.id}
                onClick={() => {
                  setSelectedRes(r);
                  if (typeof window !== 'undefined') {
                    window.history.replaceState(null, '', `/reservas?id=${r.id}`);
                  }
                }}
                className="bg-white border border-zinc-200/80 rounded-2xl shadow-[0_2px_8px_rgba(0,0,0,0.03)] p-4 flex flex-col gap-3 hover:border-zinc-300 transition-colors active:scale-[0.99] cursor-pointer animate-in fade-in duration-200"
              >
                {/* Header */}
                <div className="flex justify-between items-start">
                  <div className="flex items-center gap-3">
                    <div className={`w-10 h-10 rounded-[10px] flex items-center justify-center shrink-0 border ${
                      isArrival ? 'bg-emerald-50 border-emerald-100 text-emerald-600' :
                      isDeparture ? 'bg-amber-50 border-amber-100 text-amber-600' :
                      'bg-zinc-100 border-zinc-200 text-zinc-650'
                    }`}>
                      {isArrival ? <ArrowDownLeft size={18} strokeWidth={2.5} /> :
                       isDeparture ? <ArrowUpRight size={18} strokeWidth={2.5} /> :
                       <User size={18} strokeWidth={2.5} />}
                    </div>
                    <div>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <h3 className="font-semibold text-zinc-900 text-[14px] leading-tight">
                          {r.guest_name} <span className="text-zinc-500 font-medium text-[11px]">({r.num_adult || 1}A{Number(r.num_child) > 0 ? ` / ${r.num_child}N` : ''})</span>
                        </h3>
                        {isReservationNew(r) && (
                          <span className="text-[9px] font-bold text-indigo-700 bg-indigo-50 px-1.5 py-0.5 rounded border border-indigo-150 animate-pulse">
                            NUEVA 🆕
                          </span>
                        )}
                        {isArrival && <span className="text-[9px] font-bold text-emerald-600 bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-100">HOY LLEGA</span>}
                        {isDeparture && <span className="text-[9px] font-bold text-amber-600 bg-amber-50 px-1.5 py-0.5 rounded border border-amber-100">HOY SALE</span>}
                        {r.is_group_card && (
                          <span className="inline-flex items-center gap-1 text-[9px] font-extrabold text-blue-700 bg-blue-50 px-2 py-0.5 rounded-lg border border-blue-200">
                            GRUPO CONSOLIDADO 🏨 ({r.group_members?.length || 2} habs)
                          </span>
                        )}
                        {r.is_separated_group_member && (
                          <span className="inline-flex items-center gap-1 text-[9px] font-extrabold text-amber-700 bg-amber-50 px-2 py-0.5 rounded-lg border border-amber-200">
                            PARTE DE GRUPO 🏨 ({r.group_room_index} de {r.group_total_rooms})
                          </span>
                        )}
                      </div>
                      <p className="text-[12.5px] font-bold text-zinc-700 mt-1 flex items-center gap-1.5">
                        <BedDouble size={13} className="text-zinc-400" />
                        <span>{r.room_name}</span>
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {r.is_group_card && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          const memberIds = (r.group_members || []).map((m: any) => String(m.id));
                          setSeparatedGroupIds(prev => Array.from(new Set([...prev, ...memberIds])));
                        }}
                        className="px-2 py-0.5 text-[9.5px] font-extrabold text-amber-700 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-md transition-all cursor-pointer uppercase select-none active:scale-[0.97] flex items-center gap-1 shadow-2xs"
                        title="Desglosar este grupo en habitaciones individuales"
                      >
                        🔓 Separar
                      </button>
                    )}
                    {r.is_separated_group_member && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          const siblingIds = r.group_sibling_ids || [String(r.id)];
                          setSeparatedGroupIds(prev => prev.filter(id => !siblingIds.includes(id)));
                        }}
                        className="px-2 py-0.5 text-[9.5px] font-extrabold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-md transition-all cursor-pointer uppercase select-none active:scale-[0.97] flex items-center gap-1 shadow-2xs"
                        title="Unir estas habitaciones en una sola reserva consolidada"
                      >
                        🔗 Consolidar
                      </button>
                    )}
                    {whatsappAlertsOf(r).length > 0 && (
                      <span
                        className="px-2 py-0.5 bg-amber-50 border border-amber-200 text-amber-800 font-extrabold rounded text-[9.5px] uppercase tracking-wide"
                        title="WhatsApp no entregado: contactar por la OTA o por llamada"
                      >
                        ⚠ WhatsApp
                      </span>
                    )}
                    <span className="px-2 py-0.5 bg-blue-50 border border-blue-100 text-blue-700 font-bold rounded text-[9.5px] uppercase tracking-wide">
                      {r.channel}
                    </span>
                  </div>
                </div>

                {/* Desglose Financiero */}
                <div className="grid grid-cols-3 gap-2 text-center text-[12px] py-2 px-3 bg-zinc-50 border border-zinc-150 rounded-xl font-sans">
                  <div>
                    <span className="text-[9px] font-bold text-zinc-450 uppercase tracking-wider block">Total</span>
                    <span className="font-extrabold text-zinc-850">{fmtCurrency(r.price_estimate || 0, r.guest_name)}</span>
                  </div>
                  <div>
                    <span className="text-[9px] font-bold text-zinc-450 uppercase tracking-wider block">Anticipo</span>
                    <span className="font-extrabold text-emerald-600">{fmtCurrency(r.deposit || 0, r.guest_name)}</span>
                  </div>
                  <div>
                    <span className="text-[9px] font-bold text-zinc-450 uppercase tracking-wider block">Adeudo</span>
                    {(() => {
                      const isOta = r.channel && CHANNEL_COLLECT_OTAS.some(c => r.channel.toLowerCase().includes(c));
                      const balanceVal = isOta ? 0 : Math.max(0, Number(r.price_estimate || r.price || 0) - Number(r.deposit || 0));
                      return (
                        <span className={`font-black ${balanceVal > 0 ? 'text-amber-600' : 'text-zinc-650'}`}>
                          {fmtCurrency(balanceVal, r.guest_name)}
                        </span>
                      );
                    })()}
                  </div>
                </div>

                {/* Fechas y Estancia */}
                {activeTab === 'Sin Anticipo' && r.booking_time && (
                  <div className="flex items-center gap-2 text-[11px] font-semibold bg-rose-50 border border-rose-100 rounded-lg px-3 py-1.5">
                    <span className="text-rose-600">📅 Ingresada al sistema:</span>
                    <strong className="text-rose-800">{format(parseISO(r.booking_time.split(' ')[0] || r.booking_time.split('T')[0]), 'dd MMM yyyy', { locale: es })}</strong>
                    <span className="text-rose-500 ml-auto">
                      {(() => {
                        const createdDate = new Date(r.booking_time);
                        const today = new Date();
                        const d1 = new Date(createdDate.getFullYear(), createdDate.getMonth(), createdDate.getDate());
                        const d2 = new Date(today.getFullYear(), today.getMonth(), today.getDate());
                        const diffTime = d2.getTime() - d1.getTime();
                        const diffDays = Math.round(diffTime / (1000 * 60 * 60 * 24));
                        return diffDays <= 0 ? 'Hoy' : diffDays === 1 ? 'Hace 1 día' : `Hace ${diffDays} días`;
                      })()}
                    </span>
                  </div>
                )}

                <div className="flex items-center justify-between text-[11.5px] text-zinc-500 font-semibold border-t border-zinc-100 pt-2 px-1">
                  <span>In: <strong className="text-zinc-800">{r.check_in ? format(parseISO(r.check_in), 'dd MMM yyyy', { locale: es }) : '—'}</strong></span>
                  <span className="bg-zinc-100 text-zinc-650 px-2 py-0.5 rounded font-bold text-[10.5px]">{r.nights} noche{r.nights !== 1 ? 's' : ''}</span>
                  <span>Out: <strong className="text-zinc-800">{r.check_out ? format(parseISO(r.check_out), 'dd MMM yyyy', { locale: es }) : '—'}</strong></span>
                </div>

                <StatusBadge status={r.status} isCheckedIn={r.is_checked_in} isCheckedOut={r.is_checked_out} />

                {userRole === 'admin' && activeTab === 'Nuevas' && isReservationNew(r) && (
                  <div className="flex gap-2 mt-2.5">
                    <button
                      onClick={async (e) => {
                        e.stopPropagation();
                        await handleAcknowledgeReserva(r);
                      }}
                      title="Revisado (quitar de Nuevas)"
                      className="flex-[1.3] py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white font-extrabold text-[11px] uppercase tracking-wider rounded-xl transition-all flex items-center justify-center gap-1.5 shadow-sm active:scale-[0.98] cursor-pointer"
                    >
                      ✓ REVISADO
                    </button>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        const start = calendarStartFor(r.check_in);
                        if (start) {
                          try { sessionStorage.setItem(CALENDAR_START_KEY, start); } catch {}
                        }
                        router.push('/calendario');
                      }}
                      className="flex-1 py-2.5 bg-white hover:bg-zinc-50 text-zinc-800 border border-zinc-300 font-extrabold text-[11px] uppercase tracking-wider rounded-xl transition-all flex items-center justify-center gap-1.5 shadow-sm active:scale-[0.98] cursor-pointer"
                    >
                      📅 CALENDARIO
                    </button>
                  </div>
                )}

                {userRole === 'admin' && activeTab === 'Sin Anticipo' && (
                  <div className="mt-2 flex flex-col gap-1.5 w-full">
                    {r.last_notice_sent ? (
                      <>
                        <div className="w-full py-2 bg-zinc-100 text-zinc-600 border border-zinc-200/90 rounded-xl font-bold text-[10.5px] uppercase tracking-wider flex items-center justify-center gap-1.5">
                          <span>ÚLTIMO AVISO ENVIADO</span>
                          <span className="text-emerald-600">✅</span>
                        </div>
                        <button
                          onClick={async (e) => {
                            e.stopPropagation();
                            await handleCancelAndLiberate(r);
                          }}
                          className="w-full py-2.5 bg-rose-600 hover:bg-rose-700 active:scale-[0.98] text-white font-extrabold text-[11px] uppercase tracking-wider rounded-xl transition-all flex items-center justify-center gap-1.5 shadow-sm cursor-pointer"
                        >
                          ❌ CANCELAR Y LIBERAR HABITACIÓN
                        </button>
                      </>
                    ) : (
                      <button
                        onClick={async (e) => {
                          e.stopPropagation();
                          await handleSendUltimoAviso(r);
                        }}
                        className="w-full py-2.5 bg-amber-600 hover:bg-amber-700 active:scale-[0.98] text-white font-extrabold text-[11px] uppercase tracking-wider rounded-xl transition-all flex items-center justify-center gap-1.5 shadow-sm cursor-pointer"
                      >
                        ⚠️ ENVIAR ÚLTIMO AVISO (MENSAJE 2)
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Modal de Detalles de Reserva */}
      {selectedRes && (
        <div 
          onClick={handleCloseModal}
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40 backdrop-blur-sm p-0 sm:p-4 transition-all duration-300"
        >
          <div 
            onClick={e => e.stopPropagation()}
            className="bg-white w-full sm:w-[400px] h-[85vh] sm:h-auto sm:max-h-[85vh] rounded-t-3xl sm:rounded-3xl shadow-2xl flex flex-col overflow-hidden animate-in slide-in-from-bottom"
          >
            {/* Cabecera Modal */}
            <div className="px-6 py-5 border-b border-zinc-100 flex items-center justify-between sticky top-0 bg-white z-10 font-sans">
              <div>
                <h3 className="text-[18px] font-semibold text-zinc-900 leading-tight">
                  {isEditingRes 
                    ? 'Editar Reserva' 
                    : showPaymentFlow 
                      ? 'Proceso de Check-In' 
                      : 'Detalles de Reserva'}
                </h3>
                <p className="text-[12px] font-medium text-zinc-500 mt-0.5 uppercase tracking-wider">
                  {siblingBookings.length > 0
                    ? `IDs del Grupo: ${groupBookings.map((b: any) => b.id).join(', ')}`
                    : `ID: ${selectedRes.id || selectedRes.room_id || 'N/A'}`}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {userRole === 'admin' && selectedRes.id !== 'walkin' && (
                  <button
                   onClick={() => { setShowGuestPortalIframe(String(selectedRes.id)); setPortalIframeKey(prev => prev + 1); }}
                    className="px-2.5 py-1 text-[11px] font-extrabold text-blue-700 bg-blue-50 border border-blue-150 hover:bg-blue-100 rounded-lg transition-all flex items-center gap-1 cursor-pointer select-none"
                  >
                    🌐 Portal
                  </button>
                )}
                {selectedRes.status !== 'cancelled' && userRole === 'admin' && (
                  <button
                    onClick={() => { setEditProof(EMPTY_PROOF); setIsEditingRes(!isEditingRes); }}
                    className="px-2.5 py-1 text-[11px] font-bold text-zinc-650 bg-zinc-100 hover:bg-zinc-200 rounded-lg transition-colors cursor-pointer"
                  >
                    {isEditingRes ? 'Cancelar' : 'Editar 📝'}
                  </button>
                )}
                <button 
                  onClick={handleCloseModal}
                  className="w-8 h-8 flex items-center justify-center bg-zinc-100 hover:bg-zinc-200 text-zinc-600 rounded-full transition-colors active:scale-95 animate-in fade-in duration-200 cursor-pointer"
                >
                  <X size={15} strokeWidth={2.5} />
                </button>
              </div>
            </div>

            {/* Contenido Modal */}
            <div className="flex-1 overflow-y-auto overscroll-y-contain p-6 pb-28 space-y-6">
              
              {isEditingRes ? (
                // Formulario de Edición Admin
                <div className="space-y-4 text-left font-sans animate-in fade-in duration-200">
                  {isOtaRes && (
                    <div className="bg-amber-50 border border-amber-200 text-amber-900 text-[11px] font-bold p-3.5 rounded-2xl flex items-start gap-2.5 shadow-[0_2px_8px_rgba(0,0,0,0.01)] mb-4">
                      <span className="text-sm shrink-0">⚠️</span>
                      <span className="leading-relaxed">
                        Las tarifas y el número de huéspedes de esta reserva provienen de un canal en línea (<b>{selectedRes.channel}</b>) y no se pueden modificar directamente en staySync ya que no se reflejarán de vuelta en la OTA.
                      </span>
                    </div>
                  )}
                  {/* 1. Nombre del huésped (No. Huéspedes) */}
                  <div className="bg-zinc-50 border border-zinc-200/80 p-4 rounded-2xl space-y-3 shadow-[0_2px_8px_rgba(0,0,0,0.01)]">
                    <div>
                      <label className="text-[10px] font-extrabold text-zinc-400 uppercase tracking-widest pl-0.5 mb-1.5 block">Nombre del Huésped</label>
                      <input
                        type="text"
                        value={editGuestName}
                        onChange={e => setEditGuestName(e.target.value)}
                        className="w-full bg-white border border-zinc-200 rounded-xl px-3 py-2.5 outline-none text-[13px] font-semibold text-zinc-900 focus:border-zinc-400 shadow-sm"
                      />
                    </div>
                    {groupBookings.length <= 1 && (() => {
                      const rules = selectedRes 
                        ? getCapacityRules(selectedRes.room_name || selectedRes.room_id || '', capacitySettings || undefined)
                        : { base: 6, max: 8 };
                      const total = editAdults + editChildren;
                      const isOver = total > rules.max;
                      
                      // Generar dinámicamente las opciones hasta la máxima capacidad de la habitación o lo que tenga seleccionado la reserva actual
                      const maxAdultOptions = Math.max(16, rules.max, editAdults);
                      const maxChildOptions = Math.max(10, rules.max, editChildren);

                      return (
                        <>
                          <div className="grid grid-cols-2 gap-3">
                            <div>
                              <label className="text-[10px] font-extrabold text-zinc-400 uppercase tracking-widest pl-0.5 mb-1.5 block">Adultos</label>
                              <select
                                disabled={isOtaRes}
                                value={editAdults}
                                onChange={e => { const v = Number(e.target.value); adjustEditPriceForGuests(v, editChildren); setEditAdults(v); }}
                                className={`w-full border border-zinc-200 rounded-xl px-3 py-2.5 outline-none text-[13px] font-semibold shadow-sm ${
                                  isOtaRes ? 'bg-zinc-150 text-zinc-400 cursor-not-allowed border-zinc-100' : 'bg-white text-zinc-900 cursor-pointer focus:border-zinc-400'
                                }`}
                              >
                                {Array.from({ length: maxAdultOptions }, (_, i) => i + 1).map(n => (
                                  <option key={n} value={n}>{n}</option>
                                ))}
                              </select>
                            </div>
                            <div>
                              <label className="text-[10px] font-extrabold text-zinc-400 uppercase tracking-widest pl-0.5 mb-1.5 block">Niños</label>
                              <select
                                disabled={isOtaRes}
                                value={editChildren}
                                onChange={e => { const v = Number(e.target.value); adjustEditPriceForGuests(editAdults, v); setEditChildren(v); }}
                                className={`w-full border border-zinc-200 rounded-xl px-3 py-2.5 outline-none text-[13px] font-semibold shadow-sm ${
                                  isOtaRes ? 'bg-zinc-150 text-zinc-400 cursor-not-allowed border-zinc-100' : 'bg-white text-zinc-900 cursor-pointer focus:border-zinc-400'
                                }`}
                              >
                                {Array.from({ length: maxChildOptions + 1 }, (_, i) => i).map(n => (
                                  <option key={n} value={n}>{n}</option>
                                ))}
                              </select>
                            </div>
                          </div>

                          <div className={`text-[11px] font-bold mt-1 pl-0.5 ${isOver ? 'text-rose-600 animate-pulse' : 'text-emerald-600'}`}>
                            {isOver 
                              ? `⚠️ Límite excedido. Máximo permitido para la habitación ${selectedRes?.room_name || 'seleccionada'}: ${rules.max} personas.` 
                              : rules.max > rules.base
                                ? `✓ Capacidad permitida. Incluidas: ${rules.base} · Adicionales con cargo: ${rules.max - rules.base} (Máx: ${rules.max} personas).`
                                : `✓ Capacidad permitida: ${rules.max} personas (sin cargos adicionales).`}
                          </div>
                        </>
                      );
                    })()}

                  </div>

                  {/* Fechas de Estancia */}
                  <div className="bg-zinc-50 border border-zinc-200/80 p-4 rounded-2xl space-y-3 shadow-[0_2px_8px_rgba(0,0,0,0.01)] text-left">
                    <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest block">Fechas de Estancia</span>
                    {isCheckedIn && (
                      <div className="bg-amber-50 border border-amber-200 text-amber-850 text-[11px] font-bold p-3 rounded-xl leading-snug">
                        ⚠️ Para modificar las fechas de un huésped "En Casa", por favor cancela la edición y utiliza el botón verde <b>"En Casa (Extender Estancia 🗓️)"</b> en el panel de detalles para asegurar el registro correcto en finanzas.
                      </div>
                    )}
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="text-[10px] font-extrabold text-zinc-500 uppercase tracking-widest pl-0.5 mb-1.5 block">Check-In</label>
                        <input
                          type="date"
                          min={selectedRes.check_in && isBeforeHotelToday(selectedRes.check_in) ? selectedRes.check_in : hotelToday()}
                          value={editCheckIn}
                          disabled={isCheckedIn}
                          onChange={e => {
                            const newIn = e.target.value;
                            if (isPastPick(newIn) && newIn !== selectedRes.check_in) {
                              alert(PAST_DATE_MESSAGE);
                              return;
                            }
                            setEditCheckIn(newIn);
                            let targetOut = editCheckOut;
                            if (newIn && editCheckOut && newIn >= editCheckOut) {
                              targetOut = addDaysToDateStr(newIn, 1);
                              setEditCheckOut(targetOut);
                            }
                            if (newIn && targetOut) {
                              const nights = getNightsBetweenDates(newIn, targetOut) || 1;
                              if (editDailyRate !== '') {
                                setEditPrice(String(Math.round(Number(editDailyRate) * nights)));
                              }
                              setEditGroupMembers(prev => prev.map(m => {
                                const mDaily = Number(m.daily_rate) || 0;
                                return {
                                  ...m,
                                  nights,
                                  price: mDaily > 0 ? String(Math.round(mDaily * nights)) : m.price
                                };
                              }));
                            }
                          }}
                          className={`w-full bg-white border border-zinc-200 rounded-xl px-3 py-2 outline-none text-[13px] font-semibold text-zinc-900 focus:border-zinc-400 shadow-sm ${isCheckedIn ? 'opacity-60 cursor-not-allowed' : ''}`}
                        />
                      </div>
                      <div>
                        <label className="text-[10px] font-extrabold text-zinc-500 uppercase tracking-widest pl-0.5 mb-1.5 block">Check-Out</label>
                        <input
                          type="date"
                          min={editCheckIn ? addDaysToDateStr(editCheckIn, 1) : undefined}
                          value={editCheckOut}
                          disabled={isCheckedIn}
                          onChange={e => {
                            let newOut = e.target.value;
                            if (editCheckIn && newOut && newOut <= editCheckIn) {
                              newOut = addDaysToDateStr(editCheckIn, 1);
                            }
                            setEditCheckOut(newOut);
                            if (editCheckIn && newOut) {
                              const nights = getNightsBetweenDates(editCheckIn, newOut) || 1;
                              if (editDailyRate !== '') {
                                setEditPrice(String(Math.round(Number(editDailyRate) * nights)));
                              }
                              setEditGroupMembers(prev => prev.map(m => {
                                const mDaily = Number(m.daily_rate) || 0;
                                return {
                                  ...m,
                                  nights,
                                  price: mDaily > 0 ? String(Math.round(mDaily * nights)) : m.price
                                };
                              }));
                            }
                          }}
                          className={`w-full bg-white border border-zinc-200 rounded-xl px-3 py-2 outline-none text-[13px] font-semibold text-zinc-900 focus:border-zinc-400 shadow-sm ${isCheckedIn ? 'opacity-60 cursor-not-allowed' : ''}`}
                        />
                      </div>
                    </div>
                  </div>

                  {/* 2. Teléfono */}
                  <div className="bg-zinc-50 border border-zinc-200/80 p-4 rounded-2xl shadow-[0_2px_8px_rgba(0,0,0,0.01)]">
                    <label className="text-[10px] font-extrabold text-zinc-400 uppercase tracking-widest pl-0.5 mb-1.5 block">Teléfono</label>
                    <input
                      type="text"
                      value={editPhone}
                      onChange={e => setEditPhone(e.target.value)}
                      className="w-full bg-white border border-zinc-200 rounded-xl px-3 py-2.5 outline-none text-[13px] font-semibold text-zinc-900 focus:border-zinc-400 shadow-sm"
                    />
                  </div>

                  {/* 3. Habitación asignada */}
                  <div className="bg-zinc-50 border border-zinc-200/80 p-4 rounded-2xl flex justify-between items-center shadow-[0_2px_8px_rgba(0,0,0,0.01)]">
                    <div>
                      <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest block mb-0.5">Habitación Asignada</span>
                      <span className="text-[14px] font-bold text-zinc-900 mt-0.5">{selectedRes.room_name || 'Sin asignar'}</span>
                    </div>
                    <span className="text-[10px] text-zinc-455 font-bold italic shrink-0">Bypass de reasignación*</span>
                  </div>

                  {/* 4. Canal reservado */}
                  <div className="bg-zinc-50 border border-zinc-200/80 p-4 rounded-2xl flex justify-between items-center shadow-[0_2px_8px_rgba(0,0,0,0.01)]">
                    <div>
                      <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest block mb-0.5">Canal reservado</span>
                      <ChannelPill channel={selectedRes.channel} className="mt-1" />
                    </div>
                    <StatusBadge status={selectedRes.status} isCheckedIn={selectedRes.is_checked_in} isCheckedOut={selectedRes.is_checked_out} />
                  </div>

                  {/* 5. Tarifa diaria, total y anticipo depositado */}
                  {editGroupMembers.length > 1 ? (
                    <div className="space-y-4 pt-2">
                      <span className="text-[11px] font-extrabold text-blue-600 uppercase tracking-widest pl-0.5 block">
                        Distribución de Tarifas y Pax del Grupo
                      </span>
                      
                      {editGroupMembers.map((member) => {
                        const rules = getCapacityRules(member.room_name || '', capacitySettings || undefined);
                        const totalGuests = member.num_adult + member.num_child;
                        const isOver = totalGuests > rules.max;
                        
                        const maxAdultOptions = Math.max(16, rules.max, member.num_adult);
                        const maxChildOptions = Math.max(10, rules.max, member.num_child);

                        const isMemberOta = member.channel && ['airbnb', 'booking', 'expedia'].some((c: string) => member.channel.toLowerCase().includes(c));

                        return (
                          <div 
                            key={member.id} 
                            className="bg-blue-50/40 border border-blue-200/60 p-4 rounded-2xl space-y-3.5 shadow-sm"
                          >
                            <div className="flex items-center justify-between border-b border-blue-100/60 pb-2">
                              <span className="text-[12px] font-extrabold text-blue-900 flex items-center gap-1.5">
                                <BedDouble size={13} className="text-blue-500" />
                                {member.room_name}
                              </span>
                              <span className="text-[9.5px] font-bold text-blue-400">
                                ID: {member.id}
                              </span>
                            </div>

                            {isMemberOta && (
                              <div className="bg-amber-50 border border-amber-200 text-amber-900 text-[10px] font-bold p-2.5 rounded-xl leading-snug">
                                ⚠️ Tarifa y huéspedes no editables (Reserva del canal {member.channel}).
                              </div>
                            )}

                            {/* Pax */}
                            <div className="grid grid-cols-2 gap-3">
                              <div>
                                <label className="text-[9px] font-extrabold text-zinc-400 uppercase tracking-wider pl-0.5 mb-1 block">Adultos</label>
                                <select
                                  disabled={isMemberOta}
                                  value={member.num_adult}
                                  onChange={e => {
                                    const val = Number(e.target.value);
                                    setEditGroupMembers(prev => prev.map(m => m.id === member.id ? { ...m, num_adult: val } : m));
                                  }}
                                  className={`w-full border border-zinc-200 rounded-xl px-2.5 py-2 outline-none text-[12px] font-semibold shadow-sm ${
                                    isMemberOta ? 'bg-zinc-150 text-zinc-400 cursor-not-allowed border-zinc-100' : 'bg-white text-zinc-900 cursor-pointer focus:border-zinc-400'
                                  }`}
                                >
                                  {Array.from({ length: maxAdultOptions }, (_, i) => i + 1).map(n => (
                                    <option key={n} value={n}>{n}</option>
                                  ))}
                                </select>
                              </div>
                              <div>
                                <label className="text-[9px] font-extrabold text-zinc-400 uppercase tracking-wider pl-0.5 mb-1 block">Niños</label>
                                <select
                                  disabled={isMemberOta}
                                  value={member.num_child}
                                  onChange={e => {
                                    const val = Number(e.target.value);
                                    setEditGroupMembers(prev => prev.map(m => m.id === member.id ? { ...m, num_child: val } : m));
                                  }}
                                  className={`w-full border border-zinc-200 rounded-xl px-2.5 py-2 outline-none text-[12px] font-semibold shadow-sm ${
                                    isMemberOta ? 'bg-zinc-150 text-zinc-400 cursor-not-allowed border-zinc-100' : 'bg-white text-zinc-900 cursor-pointer focus:border-zinc-400'
                                  }`}
                                >
                                  {Array.from({ length: maxChildOptions + 1 }, (_, i) => i).map(n => (
                                    <option key={n} value={n}>{n}</option>
                                  ))}
                                </select>
                              </div>
                            </div>

                            <div className={`text-[10px] font-bold pl-0.5 ${isOver ? 'text-rose-600 animate-pulse' : 'text-emerald-600'}`}>
                              {isOver 
                                ? `⚠️ Límite excedido. Máximo permitido: ${rules.max} personas.` 
                                : `✓ Capacidad permitida (Máx: ${rules.max} personas).`}
                            </div>

                            {/* Tarifa diaria */}
                            <div className="grid grid-cols-2 gap-3 pt-1">
                              <div>
                                <label className="text-[9px] font-extrabold text-zinc-400 uppercase tracking-wider pl-0.5 mb-1 block">Tarifa diaria</label>
                                <div className="relative">
                                  <span className="absolute left-3 top-1/2 -translate-y-1/2 font-bold text-zinc-400 text-xs">$</span>
                                  <input
                                    type="number"
                                    disabled={isMemberOta}
                                    value={member.daily_rate}
                                    onChange={e => {
                                      const val = e.target.value;
                                      setEditGroupMembers(prev => prev.map(m => {
                                        if (m.id === member.id) {
                                          const pr = val !== '' ? String(Math.round(Number(val) * m.nights)) : '';
                                          return { ...m, daily_rate: val, price: pr };
                                        }
                                        return m;
                                      }));
                                    }}
                                    className={`w-full border border-zinc-200 rounded-xl py-2 pl-6 pr-2 font-bold text-[13px] focus:outline-none focus:ring-2 focus:ring-zinc-900/10 shadow-sm ${
                                      isMemberOta ? 'bg-zinc-150 text-zinc-400 cursor-not-allowed border-zinc-100' : 'bg-white text-zinc-900'
                                    }`}
                                  />
                                </div>
                              </div>

                              <div>
                                <label className="text-[9px] font-extrabold text-zinc-400 uppercase tracking-wider pl-0.5 mb-1 block">Total Habitación</label>
                                <div className="relative">
                                  <span className="absolute left-3 top-1/2 -translate-y-1/2 font-bold text-zinc-400 text-xs">$</span>
                                  <input
                                    type="number"
                                    value={member.price}
                                    readOnly
                                    className="w-full bg-zinc-100 border border-zinc-200 text-zinc-500 rounded-xl py-2 pl-6 pr-2 font-bold text-[13px] cursor-not-allowed outline-none shadow-sm"
                                  />
                                </div>
                              </div>
                            </div>

                            {/* Anticipo */}
                            <div>
                              <label className="text-[9px] font-extrabold text-zinc-400 uppercase tracking-wider pl-0.5 mb-1 block">Anticipo de Habitación</label>
                              <div className="relative">
                                <span className="absolute left-3 top-1/2 -translate-y-1/2 font-bold text-zinc-400 text-xs">$</span>
                                <input
                                  type="number"
                                  value={member.deposit}
                                  onChange={e => {
                                    const val = e.target.value;
                                    setEditGroupMembers(prev => prev.map(m => m.id === member.id ? { ...m, deposit: val } : m));
                                  }}
                                  className="w-full bg-white border border-zinc-200 rounded-xl py-2 pl-6 pr-2 font-bold text-[13px] focus:outline-none focus:ring-2 focus:ring-zinc-900/10 text-zinc-900 shadow-sm"
                                />
                              </div>
                            </div>
                          </div>
                        );
                      })}

                      {(() => {
                        const preview = groupExtraPreview();
                        if (!preview || preview.fee === 0) return null;
                        const amount = Math.abs(preview.fee).toLocaleString('es-MX');
                        return (
                          <div className="bg-amber-50 border border-amber-200 text-amber-900 text-[11px] font-bold p-3 rounded-xl leading-snug">
                            {preview.fee > 0
                              ? `Huéspedes extra del grupo: +$${amount} al guardar (${preview.extraPrice} por huésped extra y noche, sobre el total de huéspedes del grupo).`
                              : `Menos huéspedes extra en el grupo: se devolverá hasta $${amount} al guardar, solo lo que esté cobrado como "Huéspedes adicionales".`}
                          </div>
                        );
                      })()}
                    </div>
                  ) : (
                    <>
                      {/* 5. Tarifa diaria */}
                      <div className="bg-zinc-50 border border-zinc-200/80 p-4 rounded-2xl shadow-[0_2px_8px_rgba(0,0,0,0.01)]">
                        <label className="text-[10px] font-extrabold text-zinc-400 uppercase tracking-widest pl-0.5 mb-1.5 block">Tarifa diaria</label>
                        <div className="relative">
                          <span className="absolute left-3.5 top-1/2 -translate-y-1/2 font-bold text-zinc-400 text-sm">$</span>
                          <input
                            type="number"
                            disabled={isOtaRes}
                            value={editDailyRate}
                            onChange={e => {
                              const val = e.target.value;
                              setEditDailyRate(val);
                              if (val !== '') {
                                const nights = getNightsBetweenDates(editCheckIn, editCheckOut) || 1;
                                setEditPrice(String(Math.round(Number(val) * nights)));
                              }
                            }}
                            className={`w-full border border-zinc-200 rounded-xl py-2.5 pl-7 pr-4 font-bold text-[14px] focus:outline-none focus:ring-2 focus:ring-zinc-900/10 shadow-sm ${
                              isOtaRes ? 'bg-zinc-150 text-zinc-400 cursor-not-allowed border-zinc-100' : 'bg-white text-zinc-900'
                            }`}
                          />
                        </div>
                      </div>

                      {/* 6. Total de la reserva */}
                      <div className="bg-zinc-50 border border-zinc-200/80 p-4 rounded-2xl shadow-[0_2px_8px_rgba(0,0,0,0.01)]">
                        <label className="text-[10px] font-extrabold text-zinc-400 uppercase tracking-widest pl-0.5 mb-1.5 block">Total de la reserva</label>
                        <div className="relative">
                          <span className="absolute left-3.5 top-1/2 -translate-y-1/2 font-bold text-zinc-450 text-sm">$</span>
                          <input
                            type="number"
                            value={editPrice}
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
                            value={editDeposit}
                            onChange={e => setEditDeposit(e.target.value)}
                            className="w-full bg-white border border-zinc-200 rounded-xl py-2.5 pl-7 pr-4 font-bold text-[14px] focus:outline-none focus:ring-2 focus:ring-zinc-900/10 text-zinc-900 shadow-sm"
                          />
                        </div>
                      </div>
                    </>
                  )}

                  <AnticipoComprobante
                    amount={Object.values(getEditNewPayments()).reduce((sum, n) => sum + n, 0)}
                    proof={editProof}
                    onChange={setEditProof}
                    accounts={accounts}
                    guestName={selectedRes.guest_name}
                  />

                  {/* 8. Adeudo Pendiente */}
                  <div className="bg-zinc-50 border border-zinc-200/80 p-4 rounded-2xl flex justify-between items-center shadow-[0_2px_8px_rgba(0,0,0,0.01)]">
                    <div>
                      <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest block mb-0.5">Adeudo Pendiente</span>
                      {(() => {
                        const isOta = selectedRes.channel && CHANNEL_COLLECT_OTAS.some(c => selectedRes.channel.toLowerCase().includes(c));
                        const isCheckedIn = selectedRes.checked_in === true;
                        let balanceVal = 0;
                        if (editGroupMembers.length > 1) {
                          const totalGroupPrice = editGroupMembers.reduce((sum: number, m: any) => sum + (Number(m.price) || 0), 0);
                          const totalGroupDeposit = editGroupMembers.reduce((sum: number, m: any) => sum + (Number(m.deposit) || 0), 0);
                          balanceVal = (isOta || isCheckedIn) ? 0 : Math.max(0, totalGroupPrice - totalGroupDeposit);
                        } else {
                          balanceVal = (isOta || isCheckedIn) ? 0 : (Number(editPrice || 0) - Number(editDeposit || 0));
                        }
                        return (
                          <p className={`text-[15px] font-black mt-0.5 ${balanceVal > 0 ? 'text-rose-600' : 'text-zinc-600'}`}>
                            {fmtCurrency(balanceVal, selectedRes.guest_name)}
                          </p>
                        );
                      })()}
                    </div>
                  </div>

                  {/* 9. Fecha check in- días de estancia- fecha check Out */}
                  <div className="bg-zinc-50 border border-zinc-200/80 p-4 rounded-2xl shadow-[0_2px_8px_rgba(0,0,0,0.01)]">
                    <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest block mb-1">Check-in · Estancia · Check-out</span>
                    <div className="flex items-center justify-between text-[13px] font-semibold text-zinc-900 mt-1 bg-white border border-zinc-150 p-3 rounded-xl">
                      <span>{selectedRes.check_in ? format(parseISO(selectedRes.check_in), 'dd MMM yyyy', { locale: es }) : '—'}</span>
                      <span className="bg-zinc-100 text-zinc-700 px-2.5 py-0.5 rounded-lg font-bold text-[11px] shrink-0 border border-zinc-200">
                        {selectedRes.nights} noche{selectedRes.nights !== 1 ? 's' : ''}
                      </span>
                      <span>{selectedRes.check_out ? format(parseISO(selectedRes.check_out), 'dd MMM yyyy', { locale: es }) : '—'}</span>
                    </div>
                  </div>

                  {/* Observaciones / Notas */}
                  <div>
                    <label className="text-[10px] font-extrabold text-zinc-400 uppercase tracking-widest pl-0.5 mb-1.5 block">Observaciones / Notas de Reserva</label>
                    <textarea
                      value={editNotes}
                      onChange={e => setEditNotes(e.target.value)}
                      placeholder="Notas u observaciones de la estancia..."
                      className="w-full bg-white border border-zinc-200 rounded-xl p-3 text-zinc-900 font-semibold text-[14px] outline-none focus:border-zinc-400 h-20 resize-none shadow-sm"
                    />
                  </div>

                  <button
                    onClick={handleSaveReservationEdit}
                    disabled={saveEditLoading}
                    className="w-full bg-zinc-900 hover:bg-zinc-950 text-white font-extrabold text-[12px] tracking-wide uppercase py-3.5 rounded-2xl transition-all cursor-pointer shadow-md disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    {saveEditLoading ? 'Guardando Cambios...' : '💾 Guardar Cambios'}
                  </button>
                </div>
              
              ) : showPaymentFlow ? (
                // Formulario de Check-In (Con scroll)
                <div className="animate-in fade-in duration-200 bg-white p-4 rounded-xl border border-zinc-200 shadow-sm text-left font-sans space-y-4">
                  {/* TELÉFONO DE CONTACTO / WHATSAPP (CON SELECTOR INTERNACIONAL Y OBLIGATORIO PARA OTAs) */}
                  <GuestContactField
                    key={`contacto-${selectedRes.id}`}
                    bookingIds={contactBookingIds(selectedRes)}
                    email={selectedRes.guest_email || selectedRes.email}
                    onSaved={(email) => {
                      const ids = new Set(contactBookingIds(selectedRes));
                      setSelectedRes((prev: Record<string, unknown> | null) => prev ? { ...prev, guest_email: email, email } : null);
                      setReservas(prev => prev.map(r => ids.has(String(r.id)) ? { ...r, guest_email: email, email } : r));
                    }}
                    renderPhone={(switchToEmail) => (
                      <PhoneWithCountrySelect
                        value={editPhone}
                        onSwitchToEmail={switchToEmail}
                        onChange={setEditPhone}
                        channel={selectedRes.channel}
                        guestCountry={(selectedRes as any).country || (selectedRes as any).guest_country}
                        onSaveOnly={handleSavePhoneOnly}
                        savingOnly={savingPhoneOnly}
                        savedSuccess={phoneSavedSuccess}
                        required={true}
                      />
                    )}
                  />

                  {/* IDENTIFICACIÓN (DNI/PASAPORTE) */}
                  <div className="mb-4">
                    <label className="block text-[12px] font-bold text-zinc-500 uppercase tracking-widest mb-2">
                      Identificación (DNI/Pasaporte)
                    </label>
                      <input 
                        ref={docInputCameraRef}
                        type="file"
                        onChange={async (e) => {
                          const file = e.target.files?.[0];
                          if (!file) return;
                          const b64 = await compressImage(file);
                          setDniPreview(b64);
                          setDocumentFile(file);
                        }}
                        className="hidden"
                        accept="image/*"
                        capture="environment"
                      />
                      <input 
                        ref={docInputGalleryRef}
                        type="file"
                        onChange={async (e) => {
                          const file = e.target.files?.[0];
                          if (!file) return;
                          const b64 = await compressImage(file);
                          setDniPreview(b64);
                          setDocumentFile(file);
                        }}
                        className="hidden"
                        accept="image/*,application/pdf"
                      />
                      {!dniPreview ? (
                        <div className="flex gap-2.5 h-20">
                          <button
                            type="button"
                            onClick={() => docInputCameraRef.current?.click()}
                            className="flex-1 border-2 border-dashed border-zinc-200 hover:border-zinc-300 hover:bg-zinc-100 bg-zinc-50 rounded-2xl flex flex-col items-center justify-center gap-1 cursor-pointer transition-all outline-none"
                          >
                            <Camera size={18} className="text-zinc-500" />
                            <span className="text-[11px] font-extrabold text-zinc-700">Tomar Foto 📸</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => docInputGalleryRef.current?.click()}
                            className="flex-1 border-2 border-dashed border-zinc-200 hover:border-zinc-300 hover:bg-zinc-100 bg-zinc-50 rounded-2xl flex flex-col items-center justify-center gap-1 cursor-pointer transition-all outline-none"
                          >
                            <Upload size={18} className="text-zinc-500" />
                            <span className="text-[11px] font-extrabold text-zinc-700">Subir Archivo 📁</span>
                          </button>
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
                              onClick={() => docInputCameraRef.current?.click()}
                              className="flex-1 py-2.5 bg-zinc-900 hover:bg-zinc-950 text-white text-[11px] font-extrabold rounded-xl transition-all shadow-md flex items-center justify-center gap-1 cursor-pointer active:scale-98"
                            >
                              <Camera size={13} /> Cámara 📸
                            </button>
                            <button
                              type="button"
                              onClick={() => docInputGalleryRef.current?.click()}
                              className="flex-1 py-2.5 bg-white border border-zinc-200 text-zinc-700 hover:bg-zinc-50 text-[11px] font-extrabold rounded-xl transition-all shadow-sm flex items-center justify-center gap-1 cursor-pointer active:scale-98"
                            >
                              <Upload size={13} /> Galería 📁
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                if (window.confirm('¿Estás seguro de que deseas eliminar la identificación seleccionada?')) {
                                  setDniPreview(null);
                                  setDocumentFile(null);
                                }
                              }}
                              className="px-3 bg-red-50 border border-red-200 text-red-600 hover:bg-red-100 flex items-center justify-center rounded-xl transition-all cursor-pointer shadow-sm active:scale-98"
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        </div>
                      )}
                  </div>

                  {/* SELECCIÓN DE HABITACIONES A REGISTRAR (CHECK-IN) */}
                  {groupBookings.length > 1 && (
                    <div className="bg-zinc-50 border border-zinc-200/80 p-4.5 rounded-2xl space-y-3 mb-4">
                      <label className="block text-[11px] font-extrabold text-zinc-500 uppercase tracking-widest">
                        Habitaciones a Registrar (Check-In)
                      </label>
                      <div className="flex bg-zinc-200/60 p-1 rounded-xl gap-1 mb-2">
                        <button
                          type="button"
                          onClick={() => setCheckInSelectedIds(groupBookings.map((b: any) => String(b.id)))}
                          className={`flex-1 py-1.5 text-[11px] font-extrabold rounded-lg transition-all border-none cursor-pointer ${
                            checkInSelectedIds.length === groupBookings.length
                              ? 'bg-white text-zinc-950 shadow-sm'
                              : 'text-zinc-550 hover:text-zinc-700 bg-transparent'
                          }`}
                        >
                          👥 Check-In Grupal (Todas)
                        </button>
                        <button
                          type="button"
                          onClick={() => setCheckInSelectedIds([String(selectedRes.id)])}
                          className={`flex-1 py-1.5 text-[11px] font-extrabold rounded-lg transition-all border-none cursor-pointer ${
                            checkInSelectedIds.length === 1 && checkInSelectedIds.includes(String(selectedRes.id))
                              ? 'bg-white text-zinc-950 shadow-sm'
                              : 'text-zinc-550 hover:text-zinc-700 bg-transparent'
                          }`}
                        >
                          👤 Check-In Individual (Solo ésta)
                        </button>
                      </div>

                      <div className="space-y-2">
                        {groupBookings.map((b: any) => {
                          const isSel = checkInSelectedIds.includes(String(b.id));
                          const isOta = b.channel && ['airbnb', 'booking', 'expedia'].some(c => b.channel.toLowerCase().includes(c));
                          const bBal = isOta ? 0 : (b.balance !== undefined ? b.balance : Math.max(0, (b.price_estimate || 0) - (b.deposit || 0)));
                          const roomNum = extractRoomNumber(b.room_name || b.room);
                          return (
                            <div 
                              key={b.id}
                              onClick={() => {
                                setCheckInSelectedIds(prev => 
                                  prev.includes(String(b.id)) 
                                    ? prev.filter(id => id !== String(b.id)) 
                                    : [...prev, String(b.id)]
                                );
                              }}
                              className={`p-3.5 border rounded-2xl cursor-pointer transition-all flex items-start gap-3 select-none ${
                                isSel ? 'bg-blue-50/60 border-blue-300 ring-1 ring-blue-300 shadow-xs' : 'bg-white border-zinc-200 hover:border-zinc-300'
                              }`}
                            >
                              <div className={`mt-0.5 w-5 h-5 rounded-lg border flex items-center justify-center shrink-0 transition-colors ${
                                isSel ? 'bg-blue-600 border-blue-600 text-white shadow-xs' : 'border-zinc-300 bg-white'
                              }`}>
                                {isSel && <Check size={11} strokeWidth={3.5} />}
                              </div>
                              <div className="flex-1 min-w-0">
                                <div className="flex justify-between items-start gap-2">
                                  <div className="min-w-0 flex-1">
                                    <div className="flex items-center gap-1.5 flex-wrap">
                                      {roomNum && (
                                        <span className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10.5px] font-black tracking-wide shrink-0 ${
                                          isSel ? 'bg-blue-600 text-white shadow-xs' : 'bg-blue-100 text-blue-800 border border-blue-200'
                                        }`}>
                                          🚪 Hab. {roomNum}
                                        </span>
                                      )}
                                      <span className={`text-[12.5px] font-bold leading-snug break-words ${isSel ? 'text-blue-950 font-extrabold' : 'text-zinc-800'}`}>
                                        {b.room_name || b.room || 'General'}
                                      </span>
                                    </div>
                                  </div>
                                  <span className="text-[10px] font-extrabold text-zinc-550 shrink-0 mt-0.5">
                                    Adeudo: {fmtCurrency(bBal, b.guest_name)}
                                  </span>
                                </div>
                                <p className="text-[10.5px] text-zinc-400 font-semibold mt-1">Huésped: {b.guest_name} <span className="text-zinc-300">·</span> ID: {b.id}</p>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* ADEUDO POR PAGAR DESGLOSADO */}
                  {(() => {
                    const isOta = selectedRes.channel && CHANNEL_COLLECT_OTAS.some(c => selectedRes.channel.toLowerCase().includes(c));
                    const isAirbnbOrBooking = ['Airbnb', 'Booking.com'].includes(selectedRes.channel || '');
                    
                    const pendingBalance = isOta ? 0 : selectedCheckInTotalBalance;
                    const depositVal = selectedCheckInBookings.reduce((sum: number, b: any) => sum + Number(b.deposit || 0), 0);
                    const totalVal = selectedCheckInBookings.reduce((sum: number, b: any) => sum + Number(b.price_estimate || b.price || 0), 0);

                    if (pendingBalance <= 0 && !isAirbnbOrBooking) {
                      return (
                        <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-4 flex items-center justify-between shadow-sm mb-4 animate-in fade-in duration-300">
                          <div className="space-y-0.5">
                            <span className="text-[10px] font-extrabold text-emerald-800 uppercase tracking-widest block">
                              Estancia Liquidada
                            </span>
                            <p className="text-[11px] text-emerald-600 font-medium leading-relaxed">
                              Total: {fmtCurrency(totalVal, selectedRes.guest_name)} | Anticipos: {fmtCurrency(depositVal, selectedRes.guest_name)} (100% Pagado)
                            </p>
                          </div>
                          <div className="text-right">
                            <span className="text-[20px] font-black text-emerald-700">
                              {fmtCurrency(0, selectedRes.guest_name)}
                            </span>
                          </div>
                        </div>
                      );
                    }

                    if (isAirbnbOrBooking) {
                      const channel = selectedRes.channel || '';
                      const netAccName = 'HSBC FISCAL';
                      const commAccName = channel === 'Airbnb' ? 'COMISIÓN AIRBNB' : 'COMISIÓN BOOKING';

                      let expectedPayout = selectedRes.expected_payout || 0;
                      let hostFee = selectedRes.host_fee || 0;
                      let taxesRetained = 0;

                      if (expectedPayout === 0 && hostFee === 0) {
                        const otaSplit = computeOtaSplit(
                          Number(selectedRes.price_estimate || selectedRes.price || 0),
                          channel,
                          selectedRes.room_name || '',
                          selectedRes.check_in || '',
                          selectedRes.check_out || '',
                          undefined,
                          Number(selectedRes.num_adult || 1),
                          Number(selectedRes.num_child || 0),
                          Number(selectedRes.rawDeposit || selectedRes.deposit || 0)
                        );
                        expectedPayout = otaSplit.netRevenue;
                        hostFee = otaSplit.commission;
                        taxesRetained = otaSplit.taxesRetained || 0;
                      } else {
                        const totalEstimate = Number(selectedRes.price_estimate || 0);
                        taxesRetained = ['Airbnb', 'Booking.com'].includes(channel) ? Math.max(0, totalEstimate - expectedPayout - hostFee) : 0;
                      }

                      return (
                        <div className="space-y-4">
                          <div className="bg-zinc-50 border border-zinc-250 rounded-2xl p-4 shadow-sm animate-in fade-in duration-300">
                            <span className="text-[10px] font-extrabold text-zinc-500 uppercase tracking-widest block mb-2 text-left">
                              Dispersión de Pago Automatizada ({channel})
                            </span>
                            <div className="space-y-2 text-left">
                              <div className="flex justify-between items-center text-[13px]">
                                <span className="font-semibold text-zinc-600">Depósito Neto a {netAccName}:</span>
                                <span className="font-bold text-zinc-900">{fmtCurrency(expectedPayout, selectedRes.guest_name)}</span>
                              </div>
                              <div className="flex justify-between items-center text-[13px] pt-1.5 border-t border-zinc-200">
                                <span className="font-semibold text-zinc-600">Comisión a {commAccName}:</span>
                                <span className="font-bold text-zinc-900">{fmtCurrency(hostFee, selectedRes.guest_name)}</span>
                              </div>
                              {taxesRetained > 0 && (
                                <div className="flex justify-between items-center text-[13px] pt-1.5 border-t border-zinc-200">
                                  <span className="font-semibold text-zinc-600">Retención de Impuestos ({channel === 'Airbnb' ? '17%' : '12%'}):</span>
                                  <span className="font-bold text-zinc-900">{fmtCurrency(taxesRetained, selectedRes.guest_name)}</span>
                                </div>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    }

                    return (
                      <div className="space-y-4">
                        <div className="bg-rose-50 border border-rose-250 rounded-2xl p-4 flex items-center justify-between shadow-sm animate-in fade-in duration-300">
                          <div className="space-y-0.5">
                            <span className="text-[10px] font-extrabold text-rose-800 uppercase tracking-widest block">
                              Adeudo por Pagar
                            </span>
                            <p className="text-[10px] text-rose-600 font-semibold leading-relaxed">
                              Total: {fmtCurrency(totalVal, selectedRes.guest_name)} | Anticipos: {fmtCurrency(depositVal, selectedRes.guest_name)}
                            </p>
                          </div>
                          <div className="text-right">
                            <span className="text-[20px] font-black text-rose-700">
                              {fmtCurrency(pendingBalance, selectedRes.guest_name)}
                            </span>
                          </div>
                        </div>

                        <p className="text-[12px] font-bold text-zinc-500 uppercase tracking-widest mb-1 pt-3 border-t border-zinc-100">Registrar Pago</p>
                        <div className="flex gap-2 mb-2">
                          {[
                            { id: 'efectivo', label: 'Efectivo', icon: Wallet },
                            { id: 'tarjeta', label: 'Tarjeta', icon: BedDouble },
                            { id: 'transferencia', label: 'Transf.', icon: Send }
                          ].map(m => (
                            <button
                              key={m.id}
                              type="button"
                              onClick={() => { setPaymentMethod(m.id); setPaymentReference(''); setPaymentEnvelope(''); }}
                              className={`flex-1 py-3 border-[2px] rounded-xl flex flex-col items-center justify-center gap-1 transition-all cursor-pointer ${
                                paymentMethod === m.id
                                  ? 'border-zinc-900 bg-zinc-900 text-white shadow-sm'
                                  : 'border-zinc-200 bg-white text-zinc-650 hover:bg-zinc-50'
                              }`}
                            >
                              <m.icon size={15} />
                              <span className="text-[11px] font-bold">{m.label}</span>
                            </button>
                          ))}
                        </div>

                        <div className="mb-2">
                          <label className="block text-[10px] font-bold text-zinc-400 uppercase tracking-widest mb-1.5">
                            Monto a Cobrar
                          </label>
                          <div className="relative">
                            <span className="absolute left-3.5 top-1/2 -translate-y-1/2 font-bold text-zinc-400 text-sm">$</span>
                            <input
                              type="number"
                              value={paymentAmount}
                              onChange={e => setPaymentAmount(e.target.value)}
                              placeholder="0.00"
                              className="w-full bg-white border border-zinc-200 rounded-xl py-2 pl-7 pr-4 font-bold text-[14px] focus:outline-none focus:ring-2 focus:ring-zinc-900/10 text-zinc-900"
                            />
                          </div>
                        </div>

                        {paymentMethod === 'efectivo' && (
                          <EnvelopeSelect value={paymentEnvelope} onChange={setPaymentEnvelope} />
                        )}

                        <div className="mb-4">
                          <label className="block text-[12px] font-bold text-zinc-500 uppercase tracking-widest mb-2">
                            {paymentMethod === 'efectivo' ? 'Cuenta Destino' : 
                             paymentMethod === 'tarjeta' ? 'Cuenta de Cobro con Tarjeta' : 
                             'Cuenta de Depósito'}
                          </label>
                          <select
                            required
                            value={paymentReference}
                            onChange={e => setPaymentReference(e.target.value)}
                            className="w-full bg-zinc-50 border border-zinc-200 rounded-xl px-4 py-3 outline-none text-[13px] focus:ring-2 focus:ring-zinc-900/10 font-medium text-zinc-900 cursor-pointer"
                          >
                            <option value="" disabled>Selecciona una opción</option>
                            {paymentMethod === 'efectivo' ? (
                              cashAccounts(accounts, selectedRes?.guest_name).map(a => (
<option key={a.id} value={a.id}>{a.name}</option>
))
                            ) : (
                              accounts
                                .filter(a => {
                                  const isUSD = selectedRes?.guest_name?.toUpperCase().includes('(US DOLLARS)');
                                  if (isUSD) {
                                    const isUSDAcc = a.currency?.toUpperCase() === 'USD';
                                    if (!isUSDAcc) return false;
                                    const name = a.name.trim().toUpperCase();
                                    return !name.includes('EFE') && !name.includes('CASH');
                                  } else {
                                    const name = a.name.trim().toUpperCase();
                                    if (paymentMethod === 'tarjeta') {
                                      return name === 'HSBC FISCAL' || name === 'MERCADO PAGO';
                                    }
                                    if (paymentMethod === 'transferencia') {
                                      return a.group_type === 'BANCOS' || a.group_type === 'EXTRANJERO';
                                    }
                                    return false;
                                  }
                                })
                                .map(a => (
                                  <option key={a.id} value={a.id}>{a.name}</option>
                                ))
                            )}
                          </select>
                        </div>

                        <div className="mb-4">
                          <label className="block text-[12px] font-bold text-zinc-500 uppercase tracking-widest mb-2">
                            Descripción (opcional)
                          </label>
                          <input
                            type="text"
                            value={paymentDescription}
                            onChange={e => setPaymentDescription(e.target.value)}
                            placeholder="Ej. S07 -EP, referencia de transferencia..."
                            className="w-full bg-zinc-50 border border-zinc-200 rounded-xl px-4 py-3 outline-none text-[13px] focus:ring-2 focus:ring-zinc-900/10 font-medium text-zinc-900"
                          />
                        </div>

                        {/* ADJUNTAR VOUCHER DE PAGO TPV / COMPROBANTE DE TRANSFERENCIA (OBLIGATORIO) */}
                        {(paymentMethod === 'tarjeta' || paymentMethod === 'transferencia') && (
                          <div className="bg-amber-500/10 border border-amber-500/30 p-4 rounded-2xl space-y-3 mb-2 animate-in fade-in duration-200">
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
                              Has seleccionado pago con <strong>{paymentMethod === 'tarjeta' ? 'Tarjeta (TPV)' : 'Transferencia'}</strong>. Es obligatorio adjuntar la foto del comprobante / voucher para documentar la reservación.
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
                                    onClick={() => fileVoucherCameraRef.current?.click()}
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
                                  ref={fileVoucherCameraRef} onChange={handleVoucherUpload} className="hidden"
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
                                  className="relative rounded-2xl border border-amber-300 shadow-sm bg-white cursor-zoom-in hover:brightness-95 transition-all overflow-hidden"
                                >
                                  <img src={voucherPreview} alt="Voucher Preview" className="w-full h-36 object-cover" />
                                  <div className="absolute top-2 right-2 bg-black/60 text-white text-[10px] font-bold px-2 py-0.5 rounded-full flex items-center gap-1">
                                    <CheckCircle2 size={12} className="text-emerald-400" /> Voucher Cargado
                                  </div>
                                </div>
                                <div className="flex gap-2">
                                  <button
                                    type="button"
                                    onClick={() => fileVoucherCameraRef.current?.click()}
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
                                  ref={fileVoucherCameraRef} onChange={handleVoucherUpload} className="hidden"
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
                </div>
              
              ) : (
                // Detalles Normales
                <>
                  <div className="space-y-4 text-left">
                  {/* 1. Nombre del huésped (No. Huéspedes) */}
                  <div className="bg-zinc-50 border border-zinc-200/80 p-4 rounded-2xl flex items-center gap-3 shadow-[0_2px_8px_rgba(0,0,0,0.01)]">
                    <div className="w-9 h-9 rounded-xl bg-blue-50/50 border border-blue-100 flex items-center justify-center shrink-0">
                      <User size={16} className="text-blue-600" />
                    </div>
                    <div>
                      <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest block mb-0.5">Nombre del Huésped (Huéspedes)</span>
                      <h4 className="text-[14px] font-bold text-zinc-900 leading-tight">
                        {selectedRes.guest_name} 
                        <span className="text-zinc-500 font-medium text-[12px] ml-1.5">
                          ({selectedRes.num_adult || 1}A{Number(selectedRes.num_child) > 0 ? ` / ${selectedRes.num_child}N` : ''})
                        </span>
                      </h4>
                    </div>
                  </div>

                  {/* 2. Teléfono (pulsando el icono se cambia al email) */}
                  <GuestContactField
                    key={`contacto-ver-${selectedRes.id}`}
                    bookingIds={contactBookingIds(selectedRes)}
                    email={selectedRes.guest_email || selectedRes.email}
                    startOnEmail={isDummyOrInvalidPhone(selectedRes.guest_phone || selectedRes.phone || selectedRes.mobile || selectedRes.guestPhone, selectedRes.notes, selectedRes.channel)}
                    onSaved={(email) => {
                      const ids = new Set(contactBookingIds(selectedRes));
                      setSelectedRes((prev: Record<string, unknown> | null) => prev ? { ...prev, guest_email: email, email } : null);
                      setReservas(prev => prev.map(r => ids.has(String(r.id)) ? { ...r, guest_email: email, email } : r));
                    }}
                    renderPhone={(switchToEmail) => (
                      <div className="bg-zinc-50 border border-zinc-200/80 p-4 rounded-2xl flex items-center gap-3 shadow-[0_2px_8px_rgba(0,0,0,0.01)]">
                        <button
                          type="button"
                          onClick={switchToEmail}
                          disabled={!switchToEmail}
                          title={switchToEmail ? 'Cambiar a email' : undefined}
                          aria-label={switchToEmail ? 'Cambiar a email' : 'Teléfono'}
                          className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 ${switchToEmail ? 'bg-emerald-50 border-emerald-200 cursor-pointer active:scale-95 hover:bg-emerald-100' : 'bg-emerald-50/50 border-emerald-100'}`}
                        >
                          <svg className="w-4 h-4 text-emerald-600" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"></path>
                          </svg>
                        </button>
                        <div className="min-w-0 flex-1">
                          <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest block mb-0.5">Teléfono</span>
                          {(() => {
                            const rawPhone = selectedRes.guest_phone || selectedRes.phone || selectedRes.mobile || selectedRes.guestPhone || '';
                            const isDummy = isDummyOrInvalidPhone(rawPhone, selectedRes.notes, selectedRes.channel);
                            let waDigits = rawPhone.replace(/\D/g, '');
                            if (waDigits.startsWith('521') && waDigits.length === 13) {
                              waDigits = '52' + waDigits.substring(3);
                            } else if (waDigits.startsWith('34') && waDigits.length === 11) {
                              // España estándar
                            } else if (waDigits.length === 9 && ['6', '7', '8', '9'].includes(waDigits[0])) {
                              waDigits = '34' + waDigits;
                            } else if (waDigits.startsWith('1') && waDigits.length === 11) {
                              // EE.UU. / Canadá
                            } else if (waDigits.length === 10) {
                              waDigits = (portalLanguage === 'en' || selectedRes.guest_country === 'US' || selectedRes.country === 'US' || String(rawPhone).startsWith('+1')) ? '1' + waDigits : '52' + waDigits;
                            }
                            return (rawPhone && !isDummy) ? (
                              <div className="space-y-1">
                                <a 
                                  href={`https://wa.me/${waDigits}`} 
                                  target="_blank" 
                                  rel="noopener noreferrer"
                                  className="text-[13px] font-bold text-emerald-700 hover:text-emerald-800 hover:underline flex items-center gap-1.5 cursor-pointer mt-0.5 w-fit"
                                >
                                  <span className={`w-1.5 h-1.5 rounded-full ${waExcludedContact?.excluded ? 'bg-rose-500' : 'bg-emerald-500 animate-pulse'}`} />
                                  <span>{rawPhone}</span>
                                  <svg className="w-2.5 h-2.5 text-emerald-600" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                                    <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"></path>
                                    <polyline points="15 3 21 3 21 9"></polyline>
                                    <line x1="10" y1="14" x2="21" y2="3"></line>
                                  </svg>
                                </a>
                                {waExcludedContact?.excluded && (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-50 border border-rose-200 text-rose-700 text-[10px] font-bold">
                                    <AlertTriangle size={10} className="shrink-0" />
                                    <span>WhatsApp bloqueado · Excluido (&quot;{waExcludedContact.name}&quot;)</span>
                                  </span>
                                )}
                              </div>
                            ) : (
                              <p className="text-[13px] font-medium text-zinc-500 mt-0.5">Sin teléfono</p>
                            );
                          })()}
                        </div>
                      </div>
                    )}
                  />


                  {/* 3. Habitación asignada */}
                  <div className="bg-zinc-50 border border-zinc-200/80 p-4 rounded-2xl flex items-center justify-between shadow-[0_2px_8px_rgba(0,0,0,0.01)]">
                    <div>
                      <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest block mb-0.5">Habitación asignada</span>
                      <p className="text-[14px] font-bold text-zinc-900 mt-0.5">{selectedRes.room_name || 'Sin asignar'}</p>
                    </div>
                    {getRole() === 'admin' && selectedRes.status !== 'cancelled' && !selectedRes.is_checked_out && (
                      <button
                        onClick={() => {
                          setShowReassignModal(true);
                          if (selectedRes.is_group_card && Array.isArray(selectedRes.group_members) && selectedRes.group_members.length > 0) {
                            setReassigningRes(selectedRes.group_members[0]);
                          } else {
                            setReassigningRes(selectedRes);
                          }
                        }}
                        className="text-[11px] font-bold text-blue-600 hover:text-blue-700 bg-blue-50/50 hover:bg-blue-100/50 border border-blue-100 px-2.5 py-1.5 rounded-xl transition-colors cursor-pointer"
                      >
                        Reasignar 🔀
                      </button>
                    )}
                  </div>

                  {/* Banner de Grupo — siempre visible si hay hermanas */}
                  {siblingBookings.length > 0 && (() => {
                    const totalGroupBalance = groupBookings.reduce((sum: number, b: any) => {
                      const isOta = b.channel && ['airbnb', 'booking', 'expedia'].some((c: string) => b.channel.toLowerCase().includes(c));
                      const bBal = isOta ? 0 : (b.balance !== undefined ? b.balance : Math.max(0, (b.price_estimate || 0) - (b.deposit || 0)));
                      return sum + bBal;
                    }, 0);

                    return (
                      <div className="bg-blue-50 border-2 border-blue-200 p-4 rounded-2xl space-y-3 animate-in fade-in duration-200 shadow-[0_2px_12px_rgba(59,130,246,0.08)]">
                        <div className="flex items-center gap-2.5">
                          <div className="w-9 h-9 rounded-xl bg-blue-100 border border-blue-200 flex items-center justify-center shrink-0">
                            <Users size={16} className="text-blue-600" />
                          </div>
                          <div className="flex-1 flex justify-between items-center min-w-0 flex-wrap gap-2">
                            <div>
                              <span className="text-[10px] font-extrabold text-blue-500 uppercase tracking-widest block">
                                {selectedRes.is_group_card ? 'Grupo Consolidado' : 'Habitación de Grupo'}
                              </span>
                              <div className="flex items-center gap-2 mt-0.5">
                                <p className="text-[13px] font-bold text-blue-900 leading-tight">
                                  {groupBookings.length} habitaciones
                                </p>
                              </div>
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              {selectedRes.is_group_card ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const targetMember = (selectedRes.group_members && selectedRes.group_members[0]) || selectedRes;
                                    const memberIds = (selectedRes.group_members || []).map((m: any) => String(m.id));
                                    setSeparatedGroupIds(prev => Array.from(new Set([...prev, ...memberIds])));
                                    setSelectedRes(targetMember);
                                    if (typeof window !== 'undefined') {
                                      window.history.replaceState(null, '', `/reservas?id=${targetMember.id}`);
                                    }
                                  }}
                                  className="px-2.5 py-1 text-[10px] font-extrabold text-amber-800 bg-amber-100 hover:bg-amber-200 border border-amber-300 rounded-lg transition-all cursor-pointer uppercase select-none active:scale-[0.97] flex items-center gap-1 shadow-2xs"
                                >
                                  🔓 Separar Grupo
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const allMembers = groupBookings;
                                    const groupCard = buildGroupCard(allMembers);
                                    if (groupCard) {
                                      const memberIds = allMembers.map((m: any) => String(m.id));
                                      setSeparatedGroupIds(prev => prev.filter(id => !memberIds.includes(id)));
                                      setSelectedRes(groupCard);
                                      if (typeof window !== 'undefined') {
                                        window.history.replaceState(null, '', `/reservas?id=${groupCard.id}`);
                                      }
                                    }
                                  }}
                                  className="px-2.5 py-1 text-[10px] font-extrabold text-blue-800 bg-blue-100 hover:bg-blue-200 border border-blue-300 rounded-lg transition-all cursor-pointer uppercase select-none active:scale-[0.97] flex items-center gap-1 shadow-2xs"
                                >
                                  🔗 Consolidar Grupo
                                </button>
                              )}

                              {totalGroupBalance > 0 && (
                                <div className="text-right shrink-0">
                                  <span className="text-[9px] font-bold text-rose-500 uppercase tracking-wider block">Adeudo Total</span>
                                  <span className="text-[13px] font-black text-rose-600 bg-rose-50 border border-rose-100 px-2 py-0.5 rounded-lg">
                                    {fmtCurrency(totalGroupBalance, selectedRes.guest_name)}
                                  </span>
                                </div>
                              )}
                            </div>
                          </div>
                        </div>

                        {selectedRes.is_group_card ? (
                          <div className="bg-blue-50/80 border border-blue-200/80 p-3 rounded-2xl text-left shadow-2xs">
                            <p className="text-[11px] text-blue-950 font-bold leading-relaxed">
                              👥 <b>Estás viendo el grupo consolidado.</b> Al hacer clic en <b>"Editar 📝"</b> arriba podrás modificar huéspedes, fechas, anticipos y balance de todo el grupo a la vez. O usa el botón <b>"🔓 Separar Grupo"</b> para desglosar y gestionar cada habitación individualmente.
                            </p>
                          </div>
                        ) : (
                          <div className="bg-amber-50/80 border border-amber-200/80 p-3 rounded-2xl text-left shadow-2xs">
                            <p className="text-[11px] text-amber-950 font-bold leading-relaxed">
                              🏢 <b>Estás viendo esta habitación individualmente.</b> Los cambios de tarifa, anticipo o pax se aplicarán únicamente a esta habitación. Para volver a unirlas en una sola pantalla consolidada, haz clic en <b>"🔗 Consolidar Grupo"</b>.
                            </p>
                          </div>
                        )}

                        <div className="space-y-1.5 pt-2 border-t border-blue-200/60">
                          {groupBookings.map((b: any) => {
                            const isOta = b.channel && ['airbnb', 'booking', 'expedia'].some((c: string) => b.channel.toLowerCase().includes(c));
                            const bBal = isOta ? 0 : (b.balance !== undefined ? b.balance : Math.max(0, (b.price_estimate || 0) - (b.deposit || 0)));
                            const isCurrent = String(b.id) === String(selectedRes.id);
                            return (
                              <div key={b.id} className={`flex justify-between items-start text-[11px] px-2.5 py-1.5 rounded-lg ${isCurrent ? 'bg-blue-100/80 border border-blue-200' : 'bg-white/60'}`}>
                                <span className="font-bold text-blue-800 flex items-center gap-1.5 flex-wrap">
                                  <BedDouble size={11} className="text-blue-500 shrink-0" />
                                  {b.room_name || b.room}
                                  {isCurrent && <span className="text-[8px] font-extrabold text-blue-600 bg-blue-50 border border-blue-200 px-1 py-0.5 rounded">ACTUAL</span>}
                                  {(() => {
                                    const total = (b.display_num_adult !== undefined ? b.display_num_adult : (b.num_adult || 0)) + 
                                                  (b.display_num_child !== undefined ? b.display_num_child : (b.num_child || 0));
                                    if (total === 0) return null;
                                    const baseCapacity = getCapacityRules(b.room_name || b.room || '', capacitySettings || undefined).base;
                                    const isExtra = total > baseCapacity;
                                    return (
                                      <span className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[8.5px] font-bold border ${isExtra ? 'bg-amber-50 border-amber-300 text-amber-700' : 'bg-zinc-50 border-zinc-200 text-zinc-600'}`}>
                                        👤 {total} {total === 1 ? 'huésped' : 'huéspedes'}
                                        {isExtra && <span className="text-amber-500 font-black">+extra</span>}
                                      </span>
                                    );
                                  })()}
                                </span>
                                <div className="flex items-center gap-2 shrink-0">
                                  {userRole === 'admin' && b.status !== 'cancelled' && (
                                    <>
                                      {!isCurrent && (
                                        <button
                                          type="button"
                                          onClick={() => {
                                            const found = reservas.find((r: any) => String(r.id) === String(b.id));
                                            if (found) {
                                              setSelectedRes(found);
                                            } else {
                                              setSelectedRes(b);
                                            }
                                            if (typeof window !== 'undefined') {
                                              window.history.replaceState(null, '', `/reservas?id=${b.id}`);
                                            }
                                          }}
                                          className="text-[9.5px] font-extrabold text-indigo-700 bg-indigo-50 border border-indigo-150 hover:bg-indigo-100 px-1.5 py-0.5 rounded transition-all cursor-pointer active:scale-95"
                                        >
                                          Seleccionar 🔎
                                        </button>
                                      )}
                                      <button
                                        type="button"
                                        onClick={() => { setShowReassignModal(true); setReassigningRes(b); }}
                                        className="text-[9.5px] font-extrabold text-blue-600 bg-blue-50 border border-blue-100 hover:bg-blue-100 px-1.5 py-0.5 rounded transition-all cursor-pointer active:scale-95"
                                      >
                                        Reasignar 🔀
                                      </button>
                                    </>
                                  )}
                                  <span className={`font-extrabold ${bBal > 0 ? 'text-amber-600' : 'text-emerald-600'}`}>
                                    {bBal > 0 ? `Adeudo: ${fmtCurrency(bBal, b.guest_name)}` : '✅ Pagado'}
                                  </span>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                        <div className="pt-2 border-t border-blue-200/60 flex items-center justify-between gap-3 flex-wrap">
                          <div className="flex-1 text-left min-w-[200px]">
                            <p className="text-[10px] font-semibold text-blue-600 leading-tight">
                              💡 Al registrar un anticipo, puedes distribuirlo proporcionalmente en todas las habitaciones del grupo.
                            </p>
                            {totalGroupBalance > 0 && (
                              <p className="text-[11px] font-extrabold text-blue-900 mt-1">
                                Adeudo Total del Grupo: <span className="text-rose-600 font-black">{fmtCurrency(totalGroupBalance, selectedRes.guest_name)}</span>
                              </p>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={handleRebalanceGroup}
                            disabled={rebalancingGroup}
                            className="shrink-0 px-2.5 py-1.5 text-[10px] font-extrabold bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50 transition-all cursor-pointer shadow-sm"
                          >
                            {rebalancingGroup ? 'Rebalanceando...' : '⚖️ Rebalancear anticipos'}
                          </button>
                        </div>
                      </div>
                    );
                  })()}

                  {/* 4. Canal reservado */}
                  <div className="bg-zinc-50 border border-zinc-200/80 p-4 rounded-2xl flex justify-between items-center shadow-[0_2px_8px_rgba(0,0,0,0.01)]">
                    <div>
                      <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest block mb-0.5">Canal reservado</span>
                      <ChannelPill channel={selectedRes.channel} className="mt-1" />
                    </div>
                    <StatusBadge status={selectedRes.status} isCheckedIn={selectedRes.is_checked_in} isCheckedOut={selectedRes.is_checked_out} />
                  </div>

                  {/* 5. Tarifa diaria */}
                  <div className="bg-zinc-50 border border-zinc-200/80 p-4 rounded-2xl shadow-[0_2px_8px_rgba(0,0,0,0.01)] space-y-2.5">
                    {selectedRes.is_group_card && Array.isArray(selectedRes.group_members) && selectedRes.group_members.length > 1 ? (
                      <>
                        <div className="flex justify-between items-center">
                          <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest block">Tarifas diarias del Grupo</span>
                          <span className="text-[10px] font-extrabold text-blue-600 bg-blue-50 px-2 py-0.5 rounded-full border border-blue-100">
                            {selectedRes.group_members.length} Habitaciones
                          </span>
                        </div>
                        <div className="divide-y divide-zinc-200/60 pt-0.5">
                          {selectedRes.group_members.map((m: any) => {
                            const mNights = m.nights || selectedRes.nights || 1;
                            const mPrice = Number(m.price_estimate || m.price || 0);
                            const mDaily = m.price_per_night || Math.round(mPrice / mNights);
                            return (
                              <div key={m.id} className="flex justify-between items-center py-1.5 text-[12.5px]">
                                <span className="font-semibold text-zinc-600 truncate max-w-[190px]">
                                  {m.room_name || m.room || 'Habitación'}
                                </span>
                                <span className="font-bold text-zinc-900">
                                  {fmtCurrency(mDaily, selectedRes.guest_name)} <span className="text-[10px] font-normal text-zinc-400">/ noche</span>
                                </span>
                              </div>
                            );
                          })}
                        </div>
                        <div className="pt-2 border-t border-zinc-200/80 flex justify-between items-center text-[12px]">
                          <span className="font-extrabold text-zinc-500 uppercase tracking-wider text-[9.5px]">Total Diario del Grupo:</span>
                          <span className="font-black text-zinc-900">
                            {fmtCurrency(
                              selectedRes.group_members.reduce((sum: number, m: any) => {
                                const mNights = m.nights || selectedRes.nights || 1;
                                const mPrice = Number(m.price_estimate || m.price || 0);
                                return sum + (m.price_per_night || Math.round(mPrice / mNights));
                              }, 0),
                              selectedRes.guest_name
                            )} <span className="text-[10px] font-semibold text-zinc-400">/ noche</span>
                          </span>
                        </div>
                      </>
                    ) : (
                      <div>
                        <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest block mb-0.5">Tarifa diaria</span>
                        <p className="text-[15px] font-extrabold text-zinc-900 mt-0.5">
                          {fmtCurrency(
                            selectedRes.price_per_night || Math.round((Number(selectedRes.price_estimate || selectedRes.price || 0)) / (selectedRes.nights || 1)),
                            selectedRes.guest_name
                          )}
                        </p>
                      </div>
                    )}
                  </div>

                  {/* 6. Total de la reserva */}
                  <div className="bg-zinc-50 border border-zinc-200/80 p-4 rounded-2xl flex justify-between items-center shadow-[0_2px_8px_rgba(0,0,0,0.01)]">
                    <div>
                      {siblingBookings.length > 0 ? (
                        <>
                          <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest block mb-0.5">Total del Grupo (Consolidado)</span>
                          <p className="text-[15px] font-black text-zinc-950 mt-0.5">
                            {fmtCurrency(groupBookings.reduce((sum: number, b: any) => sum + Number(b.price_estimate || b.price || 0), 0), selectedRes.guest_name)}
                          </p>
                          {!selectedRes.is_group_card && (
                            <span className="text-[9.5px] text-zinc-400 block mt-0.5">(Habitación actual: {fmtCurrency(selectedRes.price_estimate || 0, selectedRes.guest_name)})</span>
                          )}
                        </>
                      ) : (
                        <>
                          <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest block mb-0.5">Total de la reserva</span>
                          <p className="text-[15px] font-black text-zinc-950 mt-0.5">
                            {fmtCurrency(selectedRes.price_estimate || 0, selectedRes.guest_name)}
                          </p>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Desglose de Impuestos (Mapeado desde Invoice Beds24) */}
                  {selectedRes.taxes && selectedRes.taxes.total > 0 && (
                    <div className="bg-zinc-50 border border-zinc-200/80 p-4 rounded-2xl shadow-[0_2px_8px_rgba(0,0,0,0.01)] space-y-2.5">
                      <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest block mb-1">Impuestos (Factura Beds24)</span>
                      
                      <div className="flex justify-between items-center text-[13px]">
                        <span className="text-zinc-500 font-semibold">IVA (16%):</span>
                        <span className="font-extrabold text-zinc-900">
                          {fmtCurrency(selectedRes.taxes.iva, selectedRes.guest_name)}
                        </span>
                      </div>

                      <div className="flex justify-between items-center text-[13px]">
                        <span className="text-zinc-500 font-semibold">ISH (3%):</span>
                        <span className="font-extrabold text-zinc-900">
                          {fmtCurrency(selectedRes.taxes.ish, selectedRes.guest_name)}
                        </span>
                      </div>

                      {selectedRes.taxes.otros > 0 && (
                        <div className="flex justify-between items-center text-[13px]">
                          <span className="text-zinc-500 font-semibold">Otros Impuestos:</span>
                          <span className="font-extrabold text-zinc-900">
                            {fmtCurrency(selectedRes.taxes.otros, selectedRes.guest_name)}
                          </span>
                        </div>
                      )}

                      <div className="border-t border-zinc-200/60 pt-2.5 flex justify-between items-center text-[13px] font-black">
                        <span className="text-zinc-700">Total Impuestos:</span>
                        <span className="text-zinc-950">
                          {fmtCurrency(selectedRes.taxes.total, selectedRes.guest_name)}
                        </span>
                      </div>
                    </div>
                  )}

                  {/* 7. Anticipo depositado */}
                  <div className="bg-zinc-50 border border-zinc-200/80 p-4 rounded-2xl flex justify-between items-center shadow-[0_2px_8px_rgba(0,0,0,0.01)]">
                    <div>
                      {siblingBookings.length > 0 ? (
                        <>
                          <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest block mb-0.5">Anticipo Total del Grupo</span>
                          <p className="text-[15px] font-extrabold text-emerald-600 mt-0.5">
                            {fmtCurrency(
                              (() => {
                                const totalGroupPrice = groupBookings.reduce((sum: number, b: any) => sum + Number(b.price_estimate || b.price || 0), 0);
                                const rawDeps = groupBookings.reduce((sum: number, b: any) => sum + Number(b.deposit || 0), 0);
                                return Math.min(totalGroupPrice, rawDeps);
                              })(),
                              selectedRes.guest_name
                            )}
                          </p>
                          {!selectedRes.is_group_card && (
                            <span className="text-[9.5px] text-zinc-400 block mt-0.5">(Habitación actual: {fmtCurrency(selectedRes.deposit || 0, selectedRes.guest_name)})</span>
                          )}
                        </>
                      ) : (
                        <>
                          <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest block mb-0.5">Anticipo depositado</span>
                          <p className="text-[15px] font-extrabold text-emerald-600 mt-0.5">
                            {fmtCurrency(selectedRes.deposit || 0, selectedRes.guest_name)}
                          </p>
                        </>
                      )}
                    </div>
                  </div>

                  {/* 8. Adeudo Pendiente (Consolidado si es Grupo) */}
                  <div className="bg-zinc-50 border border-zinc-200/80 p-4 rounded-2xl flex justify-between items-center shadow-[0_2px_8px_rgba(0,0,0,0.01)]">
                    <div>
                      {(() => {
                        const isGroup = siblingBookings.length > 0;
                        const isOta = selectedRes.channel && CHANNEL_COLLECT_OTAS.some(c => selectedRes.channel.toLowerCase().includes(c));
                        const isCheckedIn = selectedRes.checked_in === true || selectedRes.is_checked_in === true;
                        let balanceVal = (isOta || isCheckedIn) ? 0 : Math.max(0, Number(selectedRes.price_estimate || selectedRes.price || 0) - Number(selectedRes.deposit || 0));

                        if (isGroup) {
                          const totalGroupPrice = groupBookings.reduce((sum: number, b: any) => sum + (Number(b.price_estimate) || Number(b.price) || 0), 0);
                          const totalGroupDeposit = Math.min(totalGroupPrice, groupBookings.reduce((sum: number, b: any) => sum + (Number(b.deposit) || 0), 0));
                          balanceVal = (isOta || isCheckedIn) ? 0 : Math.max(0, totalGroupPrice - totalGroupDeposit);
                        }

                        return (
                          <>
                            <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest block mb-0.5">
                              {isGroup ? '👥 Adeudo Total del Grupo (Consolidado)' : 'Adeudo Pendiente'}
                            </span>
                            <p className={`text-[15px] font-black mt-0.5 ${balanceVal > 0 ? 'text-amber-600' : 'text-zinc-650'}`}>
                              {fmtCurrency(balanceVal, selectedRes.guest_name)}
                            </p>
                          </>
                        );
                      })()}
                    </div>
                  </div>

                  {/* 9. Fecha check in- días de estancia- fecha check Out */}
                  <div className="bg-zinc-50 border border-zinc-200/80 p-4 rounded-2xl shadow-[0_2px_8px_rgba(0,0,0,0.01)]">
                    <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest block mb-1">Check-in · Estancia · Check-out</span>
                    <div className="flex items-center justify-between text-[13px] font-semibold text-zinc-900 mt-1 bg-white border border-zinc-150 p-3 rounded-xl">
                      <span>{selectedRes.check_in ? format(parseISO(selectedRes.check_in), 'dd MMM yyyy', { locale: es }) : '—'}</span>
                      <span className="bg-zinc-100 text-zinc-700 px-2.5 py-0.5 rounded-lg font-bold text-[11px] shrink-0 border border-zinc-200">
                        {selectedRes.nights} noche{selectedRes.nights !== 1 ? 's' : ''}
                      </span>
                      <span>{selectedRes.check_out ? format(parseISO(selectedRes.check_out), 'dd MMM yyyy', { locale: es }) : '—'}</span>
                    </div>
                  </div>

                  {/* OBSERVACIONES DE LA RESERVA (Editable desde Admin en cualquier momento) */}
                  <div className="bg-amber-50/60 border border-amber-200 p-4 rounded-2xl shadow-[0_2px_8px_rgba(0,0,0,0.01)] text-left space-y-2.5 mt-1">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-extrabold text-amber-800 uppercase tracking-widest flex items-center gap-1.5">
                        <FileText size={13} className="text-amber-600" />
                        Observaciones de la Reserva
                      </span>
                      {!isEditingNotes ? (
                        <button
                          type="button"
                          onClick={() => {
                            setEditNotes(selectedRes.notes || selectedRes.comments || '');
                            setIsEditingNotes(true);
                          }}
                          className="text-[10.5px] font-extrabold bg-amber-100 hover:bg-amber-200 text-amber-900 px-2.5 py-1 rounded-lg transition-all cursor-pointer flex items-center gap-1 shadow-xs"
                        >
                          <Edit size={11} /> Editar Observaciones 📝
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setIsEditingNotes(false)}
                          className="text-[10px] font-bold text-zinc-500 hover:text-zinc-700 cursor-pointer"
                        >
                          ✕ Cancelar
                        </button>
                      )}
                    </div>

                    {!isEditingNotes ? (
                      <p className="text-[12px] font-semibold text-amber-950 whitespace-pre-line leading-relaxed bg-white/80 p-3 rounded-xl border border-amber-200/60">
                        {selectedRes.notes || selectedRes.comments || <span className="text-amber-700/60 font-normal italic">Sin observaciones registradas. Haz clic en "Editar Observaciones" para agregar notas...</span>}
                      </p>
                    ) : (
                      <div className="space-y-2 animate-in fade-in duration-150">
                        <textarea
                          rows={3}
                          value={editNotes}
                          onChange={(e) => setEditNotes(e.target.value)}
                          placeholder="Escribe aquí las observaciones especiales de la reservación (ej. llegada tardía, solicitudes especiales, grupo, etc.)..."
                          className="w-full bg-white border border-amber-300 rounded-xl p-3 text-[12.5px] font-medium text-zinc-900 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-400 placeholder:text-amber-700/40"
                        />
                        <button
                          type="button"
                          onClick={handleSaveNotesOnlyInReservas}
                          disabled={savingNotesOnly}
                          className="w-full py-2.5 bg-amber-600 hover:bg-amber-700 text-white font-extrabold text-[12px] rounded-xl transition-all shadow-md active:scale-95 flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                        >
                          {savingNotesOnly ? <Loader2 className="animate-spin" size={13} /> : <CheckCircle2 size={13} />}
                          Guardar Observaciones
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Documento Adjunto (DNI/Pasaporte) */}
                  {selectedRes.document_url && (
                    <div className="bg-zinc-50 border border-zinc-200/85 p-4 rounded-2xl mt-1">
                      <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest block mb-2">Identificación del Huésped</span>
                      {userRole === 'recepcion' && selectedRes.check_in && selectedRes.check_in > todayStr ? (
                        <div className="flex items-center gap-2.5 px-4 py-3 bg-zinc-100 border border-zinc-205 text-zinc-450 font-bold rounded-xl text-[12px] shadow-sm select-none">
                          <Lock size={15} className="text-zinc-400 shrink-0" />
                          <span>🔒 Oculto hasta el día de llegada ({format(parseISO(selectedRes.check_in), 'dd MMM yyyy', { locale: es })})</span>
                        </div>
                      ) : (
                        <a 
                          href={selectedRes.document_url}
                          onClick={(e) => openGuestFile(e, selectedRes.document_url)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex items-center gap-2.5 px-4 py-3 bg-white border border-zinc-200 hover:bg-zinc-50 text-zinc-700 hover:text-zinc-900 font-bold rounded-xl text-[12.5px] transition-all cursor-pointer shadow-sm w-full"
                        >
                          <FileText size={15} className="text-zinc-500" />
                          <span>Ver DNI / Pasaporte Escaneado ↗</span>
                        </a>
                      )}
                    </div>
                  )}

                  {/* Voucher TPV / Comprobante de Pago */}
                  {(() => {
                    const vUrl = selectedRes.voucher_url || (() => {
                      const match = (selectedRes.notes || '').match(/(?:Foto Voucher TPV \/ Comprobante:\s*|voucher_url:\s*)(https?:\/\/[^\s]+)/i);
                      return match ? match[1] : null;
                    })();
                    if (!vUrl) return null;

                    return (
                      <div className="bg-amber-50/60 border border-amber-200/80 p-4 rounded-2xl mt-1 text-left">
                        <span className="text-[10px] font-bold text-amber-800 uppercase tracking-widest block mb-2">Voucher TPV / Comprobante de Pago</span>
                        <a 
                          href={vUrl}
                          onClick={(e) => openGuestFile(e, vUrl)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex items-center gap-2.5 px-4 py-3 bg-white border border-amber-200 hover:bg-amber-50 text-amber-900 hover:text-amber-950 font-bold rounded-xl text-[12.5px] transition-all cursor-pointer shadow-sm w-full"
                        >
                          <CreditCard size={15} className="text-amber-600 shrink-0" />
                          <span>Ver Voucher TPV / Comprobante 💳 ↗</span>
                        </a>
                      </div>
                    );
                  })()}

                  {/* Comprobantes de Transferencia Bancaria */}
                  {selectedRes.transfer_receipts && selectedRes.transfer_receipts.length > 0 && (
                    <div className="bg-zinc-50 border border-zinc-200/85 p-4 rounded-2xl mt-1 space-y-4 text-left animate-in fade-in duration-200">
                      <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest block">Comprobantes de Transferencia</span>
                      
                      <div className="space-y-3">
                        {selectedRes.transfer_receipts.map((receipt: any) => {
                          const isPending = receipt.status === 'pending';
                          const isApproved = receipt.status === 'approved';
                          const isRejected = receipt.status === 'rejected';
                          const isProcessing = approvingReceiptId === receipt.id;

                          return (
                            <div key={receipt.id} className="bg-white border border-zinc-200 rounded-xl p-3.5 space-y-3 shadow-sm">
                              {/* Header del Comprobante */}
                              <div className="flex justify-between items-start gap-2">
                                <div>
                                  <span className="text-[10px] font-extrabold text-zinc-400 uppercase tracking-wider block">Monto Declarado</span>
                                  <div className="flex items-center gap-1.5 mt-0.5">
                                    <p className="text-[14px] font-black text-zinc-900">
                                      ${receipt.amount?.toLocaleString('es-MX', { minimumFractionDigits: 2 })} MXN
                                    </p>
                                    {isPending && userRole === 'admin' && (
                                      <button 
                                        onClick={() => handleEditReceiptAmount(receipt.id, receipt.amount)}
                                        className="p-1 hover:bg-zinc-100 rounded-lg text-zinc-400 hover:text-zinc-700 transition-colors cursor-pointer flex items-center justify-center shrink-0"
                                        title="Editar monto"
                                      >
                                        <Edit size={12} />
                                      </button>
                                    )}
                                  </div>
                                </div>
                                <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wide border ${
                                  isPending ? 'bg-amber-50 border-amber-200 text-amber-700' :
                                  isApproved ? 'bg-emerald-50 border-emerald-200 text-emerald-700' :
                                  'bg-rose-50 border-rose-200 text-rose-700'
                                }`}>
                                  {isPending ? 'Pendiente' : isApproved ? 'Aprobado' : 'Rechazado'}
                                </span>
                              </div>

                              {/* Detalles */}
                              <div className="grid grid-cols-2 gap-2 text-[11px] font-medium text-zinc-500 bg-zinc-50 p-2 rounded-lg">
                                <div>
                                  <span className="block text-[8px] font-bold text-zinc-400 uppercase tracking-wider">Fecha de Envío</span>
                                  <span className="text-zinc-800 font-semibold">
                                    {receipt.created_at ? new Date(receipt.created_at).toLocaleString('es-MX') : '—'}
                                  </span>
                                </div>
                                <div>
                                  <span className="block text-[8px] font-bold text-zinc-400 uppercase tracking-wider">Registrado por</span>
                                  <span className="text-zinc-800 font-semibold truncate block">
                                    {receipt.guest_name || 'Huésped'}
                                  </span>
                                </div>
                              </div>

                              {receipt.notes && (
                                <div className="bg-blue-50/70 border border-blue-200/80 p-2.5 rounded-xl text-[11px] text-blue-950 font-medium space-y-1">
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="text-[9px] font-extrabold text-blue-700 uppercase tracking-wider flex items-center gap-1">
                                      🏦 Cuenta / Método Destino:
                                    </span>
                                    <span className="font-black text-blue-900 bg-white px-2 py-0.5 rounded-md border border-blue-200 shadow-2xs">
                                      {receipt.notes.includes('[Banco Destino:')
                                        ? receipt.notes.replace('[Banco Destino: ', '').replace(']', '')
                                        : (receipt.notes.includes('[Plataforma:')
                                          ? receipt.notes.replace('[Plataforma: ', '').replace(']', '')
                                          : receipt.notes)}
                                    </span>
                                  </div>
                                </div>
                              )}

                              {/* Botones de acción y visualización */}
                              <div className="space-y-2 pt-1 border-t border-zinc-100">
                                <a
                                  href={receipt.receipt_url}
                                  onClick={(e) => openGuestFile(e, receipt.receipt_url)}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="flex items-center justify-center gap-1.5 w-full py-2 bg-zinc-100 hover:bg-zinc-200 border border-zinc-200 text-zinc-700 font-bold rounded-lg text-[11px] transition-colors cursor-pointer"
                                >
                                  <FileText size={12} />
                                  <span>Ver Comprobante Subido ↗</span>
                                </a>

                                {isPending && userRole === 'admin' && (
                                  <div className="space-y-2 pt-1.5">
                                    <textarea
                                      value={rejectionNotes[receipt.id] || ''}
                                      onChange={(e) => setRejectionNotes(prev => ({ ...prev, [receipt.id]: e.target.value }))}
                                      placeholder="Escribe notas o motivo si vas a rechazar el pago..."
                                      className="w-full bg-white border border-zinc-200 rounded-lg p-2 text-zinc-800 text-[11px] outline-none focus:border-zinc-350 h-14 resize-none shadow-sm"
                                    />
                                    
                                    <div className="flex gap-2">
                                      <button
                                        onClick={() => handleProcessTransferReceipt(receipt.id, receipt.booking_id.toString(), receipt.amount, 'reject')}
                                        disabled={isProcessing}
                                        className="flex-1 py-2 bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 font-bold rounded-lg text-[11px] transition-colors disabled:opacity-55 cursor-pointer"
                                      >
                                        <span>❌ Rechazar</span>
                                      </button>
                                      <button
                                        onClick={() => handleProcessTransferReceipt(receipt.id, receipt.booking_id.toString(), receipt.amount, 'approve')}
                                        disabled={isProcessing}
                                        className="flex-1 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-lg text-[11px] transition-all disabled:opacity-55 flex justify-center items-center gap-1.5 shadow shadow-emerald-600/10 cursor-pointer"
                                      >
                                        {isProcessing ? (
                                          <div className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                                        ) : (
                                          <span>✅ Aprobar</span>
                                        )}
                                      </button>
                                    </div>
                                  </div>
                                 )}
                                 {isPending && userRole !== 'admin' && (
                                   <div className="bg-amber-50 border border-amber-200 text-amber-900 text-[11px] font-semibold p-2.5 rounded-lg text-center mt-2">
                                     🔒 Pendiente de aprobación por Administrador
                                   </div>
                                 )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}


                  {/* Ajustes del Portal del Huésped (directas y Expedia, sin anticipo; Airbnb y Booking llegan pagadas) */}
                  {userRole === 'admin' && 
                   selectedRes &&
                   selectedRes.id !== 'walkin' &&
                   !['Airbnb', 'Booking.com'].includes(selectedRes.channel || '') && 
                   Number(selectedRes.deposit || 0) === 0 && (
                    <div className="bg-white border border-zinc-200/80 p-4 rounded-2xl shadow-[0_2px_8px_rgba(0,0,0,0.01)] space-y-3.5 mt-1">
                      <div className="flex items-center justify-between border-b border-zinc-100 pb-2">
                        <span className="text-[10px] font-black text-zinc-400 uppercase tracking-widest flex items-center gap-1.5">
                          <svg className="w-3.5 h-3.5 text-indigo-600" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                            <rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect>
                            <path d="M7 11V7a5 5 0 0 1 10 0v4"></path>
                          </svg>
                          Ajustes de Pago en Portal
                        </span>
                        <span className="text-[9px] font-bold bg-indigo-50 text-indigo-700 px-2 py-0.5 rounded-full uppercase tracking-wider">
                          Personalizado
                        </span>
                      </div>

                      <div className="flex items-center justify-between">
                        <div className="space-y-0.5 text-left">
                          <label className="text-xs font-bold text-zinc-800">Botón Mercado Pago</label>
                          <p className="text-[10px] text-zinc-400">Habilitar cobro con tarjeta en portal</p>
                        </div>
                        <button
                          onClick={() => handleUpdatePortalSettings(!portalShowCardPayment, portalTransferAccount, portalLanguage, portalMuteNotifications)}
                          className={`w-11 h-6 rounded-full transition-colors relative outline-none flex items-center px-1 shrink-0 cursor-pointer ${
                            portalShowCardPayment ? 'bg-indigo-600 justify-end' : 'bg-zinc-200 justify-start'
                          }`}
                        >
                          <span className="w-4 h-4 bg-white rounded-full shadow-sm block" />
                        </button>
                      </div>

                      <div className="space-y-1.5 text-left">
                        <div className="space-y-0.5">
                          <label className="text-xs font-bold text-zinc-800">Cuenta de Transferencia</label>
                          <p className="text-[10px] text-zinc-400">Banco para depósito que se mostrará al huésped</p>
                        </div>
                        <select
                          value={portalTransferAccount}
                          onChange={(e) => handleUpdatePortalSettings(portalShowCardPayment, e.target.value, portalLanguage, portalMuteNotifications)}
                          className="w-full bg-zinc-50 border border-zinc-200 rounded-xl px-3 py-2.5 outline-none text-[12px] font-bold text-zinc-800 focus:ring-2 focus:ring-indigo-500/10 cursor-pointer"
                        >
                          <option value="santander">SANTANDER (Laura Isabel Corral)</option>
                          <option value="banamex">BANAMEX (Rolando Diaz)</option>
                          <option value="hsbc">HSBC (Rolando Diaz)</option>
                          <option value="wise_mxn">WISE MXN (Rolando Diaz)</option>
                          <option value="wise">WISE USD (Rolando Diaz)</option>
                          <option value="paypal">PAYPAL USD (Live Huatulco)</option>
                        </select>
                      </div>
                    </div>
                  )}

                  {/* Ajustes de Notificaciones y Mensajería (Para todas las reservas) */}
                  {selectedRes && selectedRes.id !== 'walkin' && (
                    <div className="bg-white border border-zinc-200/80 p-4 rounded-2xl shadow-[0_2px_8px_rgba(0,0,0,0.01)] space-y-3.5 mt-2">
                      <div className="flex items-center justify-between border-b border-zinc-100 pb-2">
                        <span className="text-[10px] font-black text-zinc-400 uppercase tracking-widest flex items-center gap-1.5">
                          <svg className="w-3.5 h-3.5 text-amber-600" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"></path>
                            <path d="M13.73 21a2 2 0 0 1-3.46 0"></path>
                          </svg>
                          Notificaciones de la Reserva
                        </span>
                      </div>

                      <div className="space-y-1.5 text-left">
                        <div className="space-y-0.5">
                          <label className="text-xs font-bold text-zinc-800">Idioma de Comunicación</label>
                          <p className="text-[10px] text-zinc-400">Idioma preferido del huésped para notificaciones</p>
                        </div>
                        <select
                          value={portalLanguage}
                          onChange={(e) => handleUpdatePortalSettings(portalShowCardPayment, portalTransferAccount, e.target.value, portalMuteNotifications)}
                          className="w-full bg-zinc-50 border border-zinc-200 rounded-xl px-3 py-2.5 outline-none text-[12px] font-bold text-zinc-800 focus:ring-2 focus:ring-indigo-500/10 cursor-pointer"
                        >
                          <option value="es">Español 🇲🇽</option>
                          <option value="en">Inglés 🇺🇸</option>
                        </select>
                      </div>

                      <div className="flex items-center justify-between border-t border-zinc-100 pt-3">
                        <div className="space-y-0.5 text-left">
                          <label className="text-xs font-bold text-zinc-800">Silenciar Notificaciones</label>
                          <p className="text-[10px] text-zinc-400">Desactivar mensajes automáticos de WhatsApp para esta reserva</p>
                        </div>
                        <button
                          onClick={() => handleUpdatePortalSettings(portalShowCardPayment, portalTransferAccount, portalLanguage, !portalMuteNotifications)}
                          className={`w-11 h-6 rounded-full transition-colors relative outline-none flex items-center px-1 shrink-0 cursor-pointer ${
                            portalMuteNotifications ? 'bg-amber-600 justify-end' : 'bg-zinc-200 justify-start'
                          }`}
                        >
                          <span className="w-4 h-4 bg-white rounded-full shadow-sm block" />
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Historial real de WhatsApp (Meta API) */}
                  {selectedRes && selectedRes.id !== 'walkin' && selectedRes.status !== 'black' && (
                    <div className="bg-white border border-zinc-200/80 p-4 rounded-2xl shadow-[0_2px_8px_rgba(0,0,0,0.01)] space-y-3 mt-2">
                      <div className="flex items-center justify-between border-b border-zinc-100 pb-2">
                        <span className="text-[10px] font-black text-zinc-400 uppercase tracking-widest flex items-center gap-1.5">
                          <MessageCircle size={13} className="text-emerald-600" />
                          WhatsApp Enviados (Meta)
                        </span>
                        <button
                          type="button"
                          onClick={() => fetchWaLogs(selectedRes)}
                          disabled={waLogsLoading}
                          title="Actualizar estados de WhatsApp"
                          className="text-[10px] font-bold text-zinc-500 hover:text-zinc-900 flex items-center gap-1 px-2 py-1 rounded-lg hover:bg-zinc-100 transition-colors disabled:opacity-50 cursor-pointer"
                        >
                          <RefreshCw size={11} className={waLogsLoading ? 'animate-spin' : ''} />
                          Actualizar
                        </button>
                      </div>

                      {waExcludedContact?.excluded && (() => {
                        const srcLabel = waExcludedContact.source === 'employee'
                          ? 'Empleados'
                          : waExcludedContact.source === 'admin'
                          ? 'Teléfono de Administración'
                          : 'Contactos Excluidos';
                        return (
                          <div className="bg-rose-50 border border-rose-200 rounded-xl p-3 text-left flex items-start gap-2.5">
                            <AlertTriangle size={15} className="text-rose-600 shrink-0 mt-0.5" />
                            <div className="min-w-0 space-y-0.5">
                              <p className="text-[11px] font-extrabold text-rose-800 leading-snug">
                                WhatsApp automático bloqueado para este número
                              </p>
                              <p className="text-[10.5px] text-rose-700 leading-relaxed">
                                Registrado en <strong>{srcLabel}</strong> como <strong>&quot;{waExcludedContact.name}&quot;</strong>. El sistema bloquea por seguridad todas las plantillas automáticas y de API hacia este teléfono.
                                {waExcludedContact.source === 'personal' && (
                                  <> Si es un huésped real, quítalo en <strong>Ajustes → Contactos</strong>.</>
                                )}
                              </p>
                            </div>
                          </div>
                        );
                      })()}

                      {waLogsLoading && waLogs.length === 0 ? (
                        <div className="py-3 flex items-center justify-center gap-2 text-xs text-zinc-400 font-medium">
                          <Loader2 size={14} className="animate-spin" />
                          Consultando historial en Meta / sistema...
                        </div>
                      ) : waLogsError ? (
                        <div className="text-[11px] font-medium text-rose-700 bg-rose-50 border border-rose-200 rounded-xl p-2.5 text-left">
                          {waLogsError}
                        </div>
                      ) : waLogs.length === 0 ? (
                        <div className="text-[11px] text-zinc-500 bg-zinc-50 border border-zinc-200/70 rounded-xl p-3 text-left">
                          {isDummyOrInvalidPhone(selectedRes.guest_phone || selectedRes.phone || selectedRes.mobile || '', selectedRes.notes, selectedRes.channel)
                            ? 'Sin teléfono válido registrado todavía; no se han enviado plantillas por WhatsApp.'
                            : 'No hay plantillas registradas aún para esta reserva.'}
                        </div>
                      ) : (
                        <div className="space-y-2 text-left">
                          {(waLogsExpandedFor === String(selectedRes.id) ? waLogs : waLogs.slice(0, WA_LOGS_COLLAPSED)).map((log: any) => {
                            const st = String(log.status || 'sent').toLowerCase();
                            const badgeCfg =
                              st === 'read'
                                ? { label: 'Leído', cls: 'bg-sky-50 text-sky-700 border-sky-200', icon: <CheckCheck size={11} className="text-sky-600" /> }
                                : st === 'delivered'
                                ? { label: 'Entregado', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200', icon: <CheckCheck size={11} className="text-emerald-600" /> }
                                : st === 'failed'
                                ? { label: 'Fallido', cls: 'bg-rose-50 text-rose-700 border-rose-200', icon: <AlertCircle size={11} className="text-rose-600" /> }
                                : st === 'sending'
                                ? { label: 'Enviando', cls: 'bg-amber-50 text-amber-700 border-amber-200', icon: <Clock size={11} className="text-amber-600" /> }
                                : { label: 'Enviado', cls: 'bg-zinc-100 text-zinc-700 border-zinc-200', icon: <Check size={11} className="text-emerald-600" /> };

                            return (
                              <div key={log.id} className="bg-zinc-50/70 border border-zinc-200/70 rounded-xl px-3 py-2 space-y-1">
                                <div className="flex items-start justify-between gap-2">
                                  <div className="min-w-0">
                                    <p className="text-[12px] font-bold text-zinc-800 leading-snug truncate">{log.label}</p>
                                    <p className="text-[10px] text-zinc-500 font-medium">
                                      {formatWaDateTime(log.sent_at)}
                                      {st === 'read' && log.read_at ? ` · Leído ${formatWaDateTime(log.read_at)}` : ''}
                                      {st === 'delivered' && log.delivered_at ? ` · Entregado ${formatWaDateTime(log.delivered_at)}` : ''}
                                    </p>
                                  </div>
                                  <span className={`shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10px] font-bold ${badgeCfg.cls}`}>
                                    {badgeCfg.icon}
                                    {badgeCfg.label}
                                  </span>
                                </div>
                                {st === 'failed' && log.error_message && (
                                  <p className="text-[10px] text-rose-700 bg-rose-50/90 border border-rose-200/70 rounded-lg px-2 py-1">
                                    {log.error_message}
                                  </p>
                                )}
                              </div>
                            );
                          })}
                          {waLogs.length > WA_LOGS_COLLAPSED && (
                            <button
                              type="button"
                              onClick={() => setWaLogsExpandedFor(v => v === String(selectedRes.id) ? null : String(selectedRes.id))}
                              aria-expanded={waLogsExpandedFor === String(selectedRes.id)}
                              className="w-full py-2 text-[11px] font-bold text-zinc-600 bg-zinc-50 hover:bg-zinc-100 border border-zinc-200 rounded-xl transition-colors cursor-pointer"
                            >
                              {waLogsExpandedFor === String(selectedRes.id) ? 'Ver menos' : `Ver ${waLogs.length - WA_LOGS_COLLAPSED} más`}
                            </button>
                          )}
                        </div>
                      )}

                      {waOtaLogs.length > 0 && (
                        <div className="pt-2 border-t border-zinc-100 space-y-2 text-left">
                          <span className="text-[10px] font-black text-blue-600 uppercase tracking-widest flex items-center gap-1.5">
                            <MessageCircle size={12} className="text-blue-600" />
                            Enviados al chat de {waOtaLogs[0]?.channel || 'OTA'}
                          </span>
                          <div className="space-y-1.5">
                            {waOtaLogs.map((oLog: any) => (
                              <div key={oLog.id} className="bg-blue-50/50 border border-blue-100 rounded-xl px-3 py-2 flex items-start justify-between gap-2">
                                <div className="min-w-0">
                                  <p className="text-[11.5px] font-bold text-zinc-800 leading-snug truncate">{oLog.label}</p>
                                  <p className="text-[10px] text-zinc-500 font-medium">{formatWaDateTime(oLog.created_at)}</p>
                                </div>
                                <span className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10px] font-bold bg-blue-50 text-blue-700 border-blue-200">
                                  <Check size={11} className="text-blue-600" />
                                  Enviado OTA
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      <p className="text-[10px] text-zinc-400 leading-relaxed text-left pt-0.5">
                        Las plantillas enviadas por API Cloud pueden no mostrarse en WhatsApp Business del celular aunque Meta sí las haya entregado al huésped.
                      </p>
                    </div>
                  )}

                  {/* Registrar Anticipo Button & Panel */}
                  {selectedRes.status !== 'cancelled' && !selectedRes.is_checked_out && (
                    <div className="mt-3">
                      {showExtensionFlow ? (
                        <div className="bg-zinc-50 border border-zinc-200 p-4.5 rounded-2xl space-y-4 text-left animate-in fade-in duration-205">
                          <div className="flex justify-between items-center pb-2 border-b border-zinc-200">
                            <h4 className="text-[12px] font-extrabold text-zinc-800 uppercase tracking-wider">🗓️ Extender Estancia</h4>
                            <button 
                              onClick={() => { setShowExtensionFlow(false); }}
                              className="text-[11px] font-bold text-zinc-500 hover:text-zinc-700 cursor-pointer"
                            >
                              ✕ Cancelar
                            </button>
                          </div>

                          {/* Stepper de noches adicionales */}
                          <div className="space-y-1.5">
                            <label className="text-[10px] font-extrabold text-zinc-500 uppercase tracking-widest pl-0.5 block">Noches Adicionales</label>
                            <div className="flex items-center w-full bg-white border border-zinc-200 rounded-xl h-12 focus-within:border-zinc-400 transition-all">
                              <button
                                type="button"
                                onClick={() => setExtensionNights(prev => Math.max(1, prev - 1))}
                                className="w-12 h-full flex items-center justify-center text-zinc-500 hover:text-zinc-800 border-r border-zinc-100 cursor-pointer"
                              >
                                <Minus size={15} strokeWidth={2.5} />
                              </button>
                              <span className="flex-1 text-center font-bold text-[14px] text-zinc-900 select-none">
                                {extensionNights} Noche{extensionNights !== 1 ? 's' : ''}
                              </span>
                              <button
                                type="button"
                                onClick={() => setExtensionNights(prev => prev + 1)}
                                className="w-12 h-full flex items-center justify-center text-zinc-500 hover:text-zinc-800 border-l border-zinc-100 cursor-pointer"
                              >
                                <Plus size={15} strokeWidth={2.5} />
                              </button>
                            </div>
                            <span className="text-[10px] text-zinc-500 pl-0.5 block">
                              Nueva Salida: <span className="font-bold text-zinc-700">{format(parseISO(addDaysToDateStr(selectedRes.check_out || selectedRes.departure || '', extensionNights)), "dd MMM yyyy", { locale: es })}</span>
                            </span>
                          </div>

                          {/* Costo de noches adicionales */}
                          <div className="space-y-1.5">
                            <label className="text-[10px] font-extrabold text-zinc-500 uppercase tracking-widest pl-0.5 block">Costo Adicional</label>
                            <div className="relative">
                              <span className="absolute left-3.5 top-1/2 -translate-y-1/2 font-bold text-zinc-400 text-sm">$</span>
                              <input
                                type="number"
                                placeholder={String(Math.round(Number(selectedRes.price_estimate || 0) / (selectedRes.nights || 1)) * extensionNights)}
                                value={extensionCustomPrice}
                                onChange={e => setExtensionCustomPrice(e.target.value)}
                                className="w-full bg-white border border-zinc-200 rounded-xl py-2.5 pl-7 pr-4 font-bold text-[14px] focus:outline-none focus:ring-2 focus:ring-zinc-900/10 text-zinc-900"
                              />
                            </div>
                            <span className="text-[9px] text-zinc-450 pl-0.5 block leading-normal">
                              * Basado en la tarifa promedio de {fmtCurrency(Math.round(Number(selectedRes.price_estimate || 0) / (selectedRes.nights || 1)), selectedRes.guest_name)}/noche. Deja en blanco para usar la sugerida.
                            </span>
                          </div>

                          {/* Toggle registrar pago en caja */}
                          <div className="flex items-center gap-2 py-1 pl-0.5">
                            <input
                              type="checkbox"
                              id="regExtensionPayment"
                              checked={extensionRegisterPayment}
                              onChange={e => setExtensionRegisterPayment(e.target.checked)}
                              className="w-4.5 h-4.5 text-blue-600 border-zinc-300 rounded focus:ring-blue-500 cursor-pointer"
                            />
                            <label htmlFor="regExtensionPayment" className="text-[12px] font-bold text-zinc-700 select-none cursor-pointer">
                              Registrar Pago de Extensión en Caja
                            </label>
                          </div>

                          {/* Flujo de pago */}
                          {extensionRegisterPayment && (
                            <div className="space-y-3.5 pt-1.5 border-t border-zinc-200/50 animate-in fade-in duration-200">
                              <div className="space-y-1.5">
                                <span className="text-[9px] font-bold text-zinc-455 uppercase tracking-widest block pl-0.5">Método de Pago</span>
                                <div className="flex gap-1.5">
                                  {[
                                    { id: 'efectivo', label: 'Efectivo', icon: Wallet },
                                    { id: 'tarjeta', label: 'Tarjeta', icon: BedDouble },
                                    { id: 'transferencia', label: 'Transf.', icon: Send }
                                  ].map(m => (
                                    <button
                                      key={m.id}
                                      type="button"
                                      onClick={() => setExtensionPaymentMethod(m.id as any)}
                                      className={`flex-1 py-1.5 px-2 border rounded-lg flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                                        extensionPaymentMethod === m.id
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

                              {extensionPaymentMethod === 'efectivo' && (
                                <EnvelopeSelect value={extensionEnvelope} onChange={setExtensionEnvelope} />
                              )}

                              {extensionPaymentMethod && (
                                <div className="space-y-1.5 animate-in fade-in duration-150">
                                  <label className="text-[10px] font-semibold text-zinc-500 uppercase tracking-widest block pl-0.5">
                                    Cuenta Destino
                                  </label>
                                  <select
                                    value={extensionAccountId}
                                    onChange={e => setExtensionAccountId(e.target.value)}
                                    required
                                    className="w-full bg-white border border-zinc-200 rounded-lg p-2.5 text-zinc-900 font-semibold text-[12px] focus:border-zinc-400 transition-all outline-none cursor-pointer"
                                  >
                                    <option value="" disabled>Selecciona la cuenta...</option>
                                    {extensionPaymentMethod === 'efectivo' ? (
                                      cashAccounts(accounts, selectedRes?.guest_name).map(acc => (
<option key={acc.id} value={acc.id}>{acc.name}</option>
))
                                    ) : (
                                      accounts
                                        .filter(acc => {
                                          const isUSD = selectedRes?.guest_name?.toUpperCase().includes('(US DOLLARS)');
                                          if (isUSD) {
                                            const isUSDAcc = acc.currency?.toUpperCase() === 'USD';
                                            if (!isUSDAcc) return false;
                                            const name = acc.name.trim().toUpperCase();
                                            return !name.includes('EFE') && !name.includes('CASH');
                                          } else {
                                            const name = acc.name.trim().toUpperCase();
                                            if (extensionPaymentMethod === 'tarjeta') {
                                              return name === 'HSBC FISCAL' || name === 'MERCADO PAGO';
                                            }
                                            if (extensionPaymentMethod === 'transferencia') {
                                              return acc.group_type === 'BANCOS' || acc.group_type === 'EXTRANJERO';
                                            }
                                            return false;
                                          }
                                        })
                                        .map(acc => (
                                          <option key={acc.id} value={acc.id}>
                                            {acc.name}
                                          </option>
                                        ))
                                    )}
                                  </select>
                                </div>
                              )}
                            </div>
                          )}

                          {extensionRegisterPayment && methodRequiresVoucher(extensionPaymentMethod) && (
                            <VoucherPicker method={extensionPaymentMethod} file={extensionVoucher} onChange={setExtensionVoucher} />
                          )}

                          {(() => {
                            const newCheckOut = addDaysToDateStr(selectedRes.check_out || selectedRes.departure || '', extensionNights);
                            const collidingRes = reservas.find(r => {
                              const rRoomNum = extractRoomNumber(r.room_name || r.room);
                              const selRoomNum = extractRoomNumber(selectedRes.room_name || selectedRes.room);
                              return (
                                String(r.id) !== String(selectedRes.id) && 
                                r.status !== 'cancelled' && 
                                rRoomNum && selRoomNum && rRoomNum === selRoomNum && 
                                r.check_in < newCheckOut && 
                                r.check_out > (selectedRes.check_out || selectedRes.departure || '')
                              );
                            });
                            if (!collidingRes) return null;
                            const isBlock = collidingRes.status === 'black' || collidingRes.channel === 'Bloqueo';
                            return (
                              <div className="bg-rose-50 border border-rose-100 text-rose-800 text-[11px] font-bold p-3 rounded-xl leading-snug animate-in fade-in duration-200 mt-2 mb-2 text-left">
                                {isBlock ? (
                                  <>🛑 Bloqueo Activo: Esta habitación tiene un bloqueo de administración/mantenimiento para las nuevas fechas. No se puede realizar la extensión.</>
                                ) : (
                                  <>🛑 Conflicto de Disponibilidad: Esta habitación ya se encuentra reservada u ocupada por otro huésped para las nuevas fechas. No se puede realizar la extensión.</>
                                )}
                              </div>
                            );
                          })()}

                          <button
                            onClick={handleExtendStay}
                            disabled={
                              extensionLoading || 
                              (extensionRegisterPayment && (!extensionPaymentMethod || !extensionAccountId)) ||
                              (extensionRegisterPayment && extensionPaymentMethod === 'efectivo' && !extensionEnvelope) ||
                              (extensionRegisterPayment && methodRequiresVoucher(extensionPaymentMethod) && !extensionVoucher) ||
                              (() => {
                                const newCheckOut = addDaysToDateStr(selectedRes.check_out || selectedRes.departure || '', extensionNights);
                                const collidingRes = reservas.find(r => {
                                  const rRoomNum = extractRoomNumber(r.room_name || r.room);
                                  const selRoomNum = extractRoomNumber(selectedRes.room_name || selectedRes.room);
                                  return (
                                    String(r.id) !== String(selectedRes.id) && 
                                    r.status !== 'cancelled' && 
                                    rRoomNum && selRoomNum && rRoomNum === selRoomNum && 
                                    r.check_in < newCheckOut && 
                                    r.check_out > (selectedRes.check_out || selectedRes.departure || '')
                                  );
                                });
                                if (!collidingRes) return false;
                                return true;
                              })()
                            }
                            className="w-full py-3 bg-blue-600 hover:bg-blue-700 text-white font-extrabold text-[12.5px] rounded-xl transition-all shadow-md active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-1.5 cursor-pointer"
                          >
                            {extensionLoading ? 'Procesando...' : 'Confirmar Extensión de Estancia'}
                          </button>
                        </div>
                      ) : showAbonoFlow ? (
                        <div className="bg-zinc-50 border border-zinc-200 p-4.5 rounded-2xl space-y-4">
                          <div className="flex justify-between items-center pb-2 border-b border-zinc-200">
                            <h4 className="text-[12px] font-extrabold text-zinc-800 uppercase tracking-wider">💰 Registrar Nuevo Anticipo</h4>
                            <button 
                              onClick={() => setShowAbonoFlow(false)}
                              className="text-[11px] font-bold text-zinc-500 hover:text-zinc-700 cursor-pointer border-none bg-transparent"
                            >
                              ✕ Cancelar
                            </button>
                          </div>

                          {/* Destino del Anticipo (Solo si hay grupo) */}
                          {siblingBookings.length > 0 && (
                            <div>
                              <label className="block text-[10px] font-extrabold text-zinc-500 uppercase tracking-widest pl-0.5 mb-1.5">
                                Aplicar Anticipo A:
                              </label>
                              <select
                                value={abonoTargetBookingId}
                                onChange={e => {
                                  const targetId = e.target.value;
                                  setAbonoTargetBookingId(targetId);
                                  setAbonoAmount('');
                                }}
                                className="w-full bg-white border border-zinc-200 rounded-xl px-3 py-2.5 outline-none text-[13px] font-semibold text-zinc-900 focus:ring-2 focus:ring-zinc-900/10 cursor-pointer shadow-sm"
                              >
                                <option value="group">⚖️ Distribuir proporcionalmente en el grupo ({directGroupBookings.length} hab.)</option>
                                {directGroupBookings.map((b: any) => (
                                  <option key={b.id} value={b.id}>
                                    Solo Hab. {b.room_name || b.room || 'General'} ({b.guest_name})
                                  </option>
                                ))}
                              </select>
                            </div>
                          )}

                          <div>
                            <label className="text-[10px] font-extrabold text-zinc-500 uppercase tracking-widest pl-0.5 mb-1.5 block">
                              Monto de Anticipo {abonoTargetBookingId === 'group' ? 'Total (Grupo)' : ''}
                            </label>
                            <div className="relative">
                              <span className="absolute left-3.5 top-1/2 -translate-y-1/2 font-bold text-zinc-400 text-sm">$</span>
                              <input
                                type="number"
                                value={abonoAmount}
                                onChange={e => {
                                  const val = e.target.value;
                                  if (val === '') {
                                    setAbonoAmount('');
                                    return;
                                  }
                                  const bal = abonoTargetBookingId === 'group'
                                    ? directGroupTotalBalance
                                    : (() => {
                                        const target = groupBookings.find((b: any) => String(b.id) === abonoTargetBookingId);
                                        if (!target) return 0;
                                        return target.balance !== undefined
                                          ? target.balance
                                          : (target.price_estimate || 0) - (target.deposit || 0);
                                      })();
                                  const maxVal = Math.max(0, bal);
                                  if (Number(val) > maxVal) {
                                    setAbonoAmount(String(maxVal));
                                  } else {
                                    setAbonoAmount(val);
                                  }
                                }}
                                placeholder="0.00"
                                className="w-full bg-white border border-zinc-200 rounded-xl py-2.5 pl-7 pr-4 font-bold text-[14px] focus:outline-none focus:ring-2 focus:ring-zinc-900/10 text-zinc-900"
                              />
                            </div>
                            <span className="text-[10px] text-zinc-500 mt-1 block pl-0.5 font-medium">
                              * Monto máximo{abonoTargetBookingId === 'group' ? ' (grupo)' : ''}: {fmtCurrency(
                                Math.max(0, abonoTargetBookingId === 'group'
                                  ? directGroupTotalBalance
                                  : (() => {
                                      const target = groupBookings.find((b: any) => String(b.id) === abonoTargetBookingId);
                                      if (!target) return 0;
                                      return target.balance !== undefined
                                        ? target.balance
                                        : (target.price_estimate || 0) - (target.deposit || 0);
                                    })()),
                                selectedRes.guest_name
                              )}
                            </span>
                          </div>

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
                                  onClick={() => setAbonoPaymentMethod(m.id as any)}
                                  className={`flex-1 py-1.5 px-2 border rounded-lg flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                                    abonoPaymentMethod === m.id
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

                          {abonoPaymentMethod === 'efectivo' && (
                            <EnvelopeSelect value={abonoEnvelope} onChange={setAbonoEnvelope} />
                          )}

                          {abonoPaymentMethod && (
                            <div className="space-y-1.5">
                              <label className="text-[10px] font-semibold text-zinc-500 uppercase tracking-widest block">
                                Cuenta Destino
                              </label>
                              <select
                                value={abonoAccountId}
                                onChange={e => setAbonoAccountId(e.target.value)}
                                required
                                className="w-full bg-white border border-zinc-200 rounded-lg p-2.5 text-zinc-900 font-semibold text-[12px] focus:border-zinc-400 transition-all outline-none cursor-pointer"
                              >
                                <option value="" disabled>Selecciona la cuenta...</option>
                                {abonoPaymentMethod === 'efectivo' ? (
                                  cashAccounts(accounts, selectedRes?.guest_name).map(acc => (
<option key={acc.id} value={acc.id}>{acc.name}</option>
))
                                ) : (
                                  accounts
                                    .filter(acc => {
                                      const isUSD = selectedRes?.guest_name?.toUpperCase().includes('(US DOLLARS)');
                                      if (isUSD) {
                                        const isUSDAcc = acc.currency?.toUpperCase() === 'USD';
                                        if (!isUSDAcc) return false;
                                        const name = acc.name.trim().toUpperCase();
                                        return !name.includes('EFE') && !name.includes('CASH');
                                      } else {
                                        const name = acc.name.trim().toUpperCase();
                                        if (abonoPaymentMethod === 'tarjeta') {
                                          return name === 'HSBC FISCAL' || name === 'MERCADO PAGO';
                                        }
                                        if (abonoPaymentMethod === 'transferencia') {
                                          return acc.group_type === 'BANCOS' || acc.group_type === 'EXTRANJERO';
                                        }
                                        return false;
                                      }
                                    })
                                    .map(acc => (
                                      <option key={acc.id} value={acc.id}>
                                        {acc.name}
                                      </option>
                                    ))
                                )}
                              </select>
                            </div>
                          )}

                          {methodRequiresVoucher(abonoPaymentMethod) && (
                            <VoucherPicker method={abonoPaymentMethod} file={abonoVoucher} onChange={setAbonoVoucher} />
                          )}

                          <button
                            onClick={abonoTargetBookingId === 'group' ? handleRegisterAbonoGrupal : handleRegisterAbono}
                            disabled={abonoLoading || !abonoAmount || Number(abonoAmount) <= 0 || !abonoPaymentMethod || !abonoAccountId || (abonoPaymentMethod === 'efectivo' && !abonoEnvelope) || (methodRequiresVoucher(abonoPaymentMethod) && !abonoVoucher)}
                            className={`w-full py-3 ${abonoTargetBookingId === 'group' ? 'bg-blue-600 hover:bg-blue-700' : 'bg-emerald-600 hover:bg-emerald-700'} text-white font-extrabold text-[12px] rounded-xl transition-all shadow-md active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-1.5 cursor-pointer`}
                          >
                            {abonoLoading ? 'Procesando...' : (abonoTargetBookingId === 'group' ? `Confirmar Anticipo Grupal (${directGroupBookings.length} hab.)` : 'Confirmar Registro de Anticipo')}
                          </button>
                        </div>
                      ) : (
                        <>
                          <div className="flex gap-2 w-full pt-1.5 border-t border-zinc-100">
                            {getRole() !== 'recepcion' && (
                              <button
                                onClick={() => {
                                  setAbonoAmount('');
                                  setAbonoPaymentMethod(null);
                                  setAbonoAccountId('');
                                  setAbonoTargetBookingId(siblingBookings.length > 0 ? 'group' : String(selectedRes.id));
                                  setAbonoVoucher(null);
                                  setShowAbonoFlow(true);
                                  setShowExtensionFlow(false);
                                }}
                                className="flex-1 py-3 bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-[13px] rounded-xl flex items-center justify-center gap-2 transition-all active:scale-[0.98] shadow-md shadow-emerald-600/10 cursor-pointer text-center"
                              >
                                💰 Registrar Anticipo
                              </button>
                            )}
                            {!isOtaRes && (getRole() === 'admin' || selectedRes?.checked_in || (selectedRes?.check_in && selectedRes.check_in <= new Date().toLocaleDateString('sv-SE'))) && (
                              <button
                                onClick={() => {
                                  setExtensionNights(1);
                                  setExtensionCustomPrice('');
                                  setExtensionRegisterPayment(true);
                                  setExtensionPaymentMethod(null);
                                  setExtensionAccountId('');
                                  setExtensionVoucher(null);
                                  setShowExtensionFlow(true);
                                  setShowAbonoFlow(false);
                                }}
                                className="flex-1 py-3 bg-blue-600 hover:bg-blue-700 text-white font-extrabold text-[13px] rounded-xl flex items-center justify-center gap-2 transition-all active:scale-[0.98] shadow-md shadow-blue-600/10 cursor-pointer text-center"
                              >
                                🗓️ Extender Estancia
                              </button>
                            )}
                          </div>
                          {isOtaRes && (
                            <div className="mt-2.5 p-3 bg-amber-50 border border-amber-200 text-amber-800 text-[11px] font-medium rounded-xl leading-normal text-left flex gap-2">
                              <span className="shrink-0 text-[13px]">⚠️</span>
                              <span>
                                Las modificaciones de fechas y extensiones de estancia para reservas de OTA (Airbnb, Booking.com, Expedia) deben realizarse directamente en la plataforma de origen.
                              </span>
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  )}
                  </div>
                </>
              )}

              {/* Botones de Acción (Movidos adentro del Scroll para evitar que se corten en móvil) */}
              <div className="pt-4 border-t border-zinc-150 flex flex-col gap-2 mt-4">
                {userRole === 'admin' && activeTab === 'Nuevas' && isReservationNew(selectedRes) && (
                  <button
                    onClick={() => handleAcknowledgeReserva()}
                    disabled={ackLoading}
                    className="w-full bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-[13px] py-2.5 rounded-xl transition-all active:scale-[0.98] shadow-md shadow-indigo-600/10 flex items-center justify-center gap-2 cursor-pointer"
                  >
                    {ackLoading ? (
                      <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                    ) : (
                      <span>✓ REVISADO (Quitar de Nuevas)</span>
                    )}
                  </button>
                )}

                {/* Grid de Botones Compactos */}
                <div className="grid grid-cols-2 gap-2 w-full">
                  {isCheckedIn ? (
                    <>
                      {!isOtaRes ? (
                        <button
                          onClick={() => {
                            setExtensionNights(1);
                            setExtensionCustomPrice('');
                            setExtensionRegisterPayment(true);
                            setExtensionPaymentMethod(null);
                            setExtensionAccountId('');
                            setExtensionVoucher(null);
                            setShowExtensionFlow(true);
                            setShowAbonoFlow(false);
                          }}
                          className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[12.5px] py-2.5 rounded-xl flex items-center justify-center gap-1.5 transition-all active:scale-[0.98] shadow-sm cursor-pointer"
                        >
                          <CheckCircle2 size={15} /> Extender Estancia 🗓️
                        </button>
                      ) : (
                        <div className="col-span-2 bg-emerald-50 text-emerald-800 border border-emerald-200 font-bold text-[12px] py-2 rounded-xl flex items-center justify-center gap-1.5 select-none">
                          <CheckCircle2 size={15} className="text-emerald-600 shrink-0" />
                          <span>Huésped en Casa (OTA)</span>
                        </div>
                      )}
                      {selectedRes.document_url && (
                        userRole === 'recepcion' && selectedRes.check_in && selectedRes.check_in > todayStr ? (
                          <div className="bg-zinc-100 text-zinc-400 font-bold text-[12px] py-2.5 rounded-xl flex items-center justify-center gap-1.5 border border-zinc-200 select-none">
                            <Lock size={14} className="text-zinc-400 shrink-0" />
                            <span>Doc. Oculto</span>
                          </div>
                        ) : (
                          <a 
                            href={selectedRes.document_url}
                            onClick={(e) => openGuestFile(e, selectedRes.document_url)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className={`bg-white hover:bg-zinc-50 text-zinc-900 font-bold text-[12.5px] py-2.5 rounded-xl flex items-center justify-center gap-1.5 border border-zinc-200 transition-colors shadow-sm ${isOtaRes ? 'col-span-2' : ''}`}
                          >
                            <FileText size={15} /> Ver Documento
                          </a>
                        )
                      )}
                      {(() => {
                        const vUrl = selectedRes.voucher_url || (() => {
                          const match = (selectedRes.notes || '').match(/(?:Foto Voucher TPV \/ Comprobante:\s*|voucher_url:\s*)(https?:\/\/[^\s]+)/i);
                          return match ? match[1] : null;
                        })();
                        if (!vUrl) return null;

                        return (
                          <a 
                            href={vUrl}
                            onClick={(e) => openGuestFile(e, vUrl)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="bg-amber-50 hover:bg-amber-100 text-amber-900 font-bold text-[12.5px] py-2.5 rounded-xl flex items-center justify-center gap-1.5 border border-amber-200 transition-colors shadow-sm col-span-2"
                          >
                            <CreditCard size={15} className="text-amber-600 shrink-0" /> 
                            <span>Ver Voucher TPV / Comprobante 💳</span>
                          </a>
                        );
                      })()}
                      {userRole === 'admin' && (
                        <>
                          <button
                            onClick={handleRevertCheckIn}
                            className="bg-orange-600 hover:bg-orange-700 text-white font-bold text-[12.5px] py-2.5 rounded-xl flex items-center justify-center gap-1.5 transition-all active:scale-[0.98] shadow-sm cursor-pointer"
                          >
                            ↩️ Revertir Check-In
                          </button>
                          <button
                            onClick={handleForcedCheckOut}
                            disabled={checkInLoading}
                            className="bg-rose-50 hover:bg-rose-100 text-rose-600 font-bold text-[12.5px] py-2.5 rounded-xl flex items-center justify-center gap-1.5 transition-all active:scale-[0.98] border border-rose-200 shadow-sm cursor-pointer disabled:opacity-50"
                          >
                            <LogOut size={15} /> Salida Hoy 🚨
                          </button>
                        </>
                      )}
                    </>
                  ) : showPaymentFlow ? (
                    <div className="col-span-2 flex flex-col gap-2 w-full animate-in fade-in duration-200">
                      {(() => {
                        const requiresVoucher = (paymentMethod === 'tarjeta' || paymentMethod === 'transferencia') && Number(paymentAmount || 0) > 0;
                        if (requiresVoucher && !voucherPreview) {
                          return (
                            <div className="text-[11px] font-bold text-amber-800 bg-amber-50 border border-amber-200 rounded-xl py-2 px-3 text-center flex items-center justify-center gap-1.5">
                              <CreditCard size={13} className="text-amber-600 shrink-0" />
                              <span>Obligatorio adjuntar foto del Voucher TPV / Comprobante para continuar</span>
                            </div>
                          );
                        }
                        return null;
                      })()}
                      {(() => {
                        const channel = (selectedRes.channel || '').toLowerCase();
                        const isOta = channel.includes('booking') || channel.includes('expedia') || channel.includes('airbnb') || channel.includes('agoda');
                        const cleanDigits = (editPhone || '').replace(/\D/g, '');
                        const isPhoneMissing = isOta && (cleanDigits.length < 8 || editPhone.includes('@') || cleanDigits.startsWith('0000') || isDummyOrInvalidPhone(editPhone, selectedRes.notes, selectedRes.channel));
                        if (isPhoneMissing) {
                          return (
                            <div className="text-[11px] font-bold text-amber-900 bg-amber-50 border border-amber-300 rounded-xl py-2 px-3 text-center flex items-center justify-center gap-1.5 animate-in fade-in duration-200">
                              <AlertCircle size={13} className="text-amber-700 shrink-0" />
                              <span>Obligatorio registrar el WhatsApp del huésped para completar el Check-In ({selectedRes.channel || 'OTA'})</span>
                            </div>
                          );
                        }
                        return null;
                      })()}
                      <div className="flex gap-2 w-full">
                        <button 
                          onClick={() => {
                            setShowPaymentFlow(false);
                            setDniPreview(null);
                            setDocumentFile(null);
                            setVoucherPreview(null);
                            setVoucherFile(null);
                            setPaymentMethod('efectivo');
                            setPaymentReference(''); setPaymentEnvelope('');
                            setPaymentAmount('');
                            setPaymentDescription('');
                          }} 
                          className="flex-1 py-2.5 bg-zinc-100 hover:bg-zinc-200 text-zinc-700 font-bold rounded-xl text-[12.5px] transition-colors"
                        >
                          Cancelar
                        </button>
                        <button 
                          onClick={handleConfirmCheckIn} 
                          disabled={(() => {
                            if (checkInLoading) return true;
                            if (!dniPreview) return true;
                            if (checkInSelectedIds.length === 0) return true;

                            // Validación obligatoria de WhatsApp para OTAs (Booking, Expedia, etc.)
                            const ch = (selectedRes.channel || '').toLowerCase();
                            const isOtaBooking = ch.includes('booking') || ch.includes('expedia') || ch.includes('airbnb') || ch.includes('agoda');
                            const cleanPhoneDigits = (editPhone || '').replace(/\D/g, '');
                            if (isOtaBooking && (cleanPhoneDigits.length < 8 || editPhone.includes('@') || cleanPhoneDigits.startsWith('0000') || isDummyOrInvalidPhone(editPhone, selectedRes.notes, selectedRes.channel))) {
                              return true;
                            }
                            
                            const isOta = selectedRes.channel && CHANNEL_COLLECT_OTAS.some(c => selectedRes.channel.toLowerCase().includes(c));
                            const pendingBalance = isOta ? 0 : selectedCheckInTotalBalance;

                            const currentPayment = Number(paymentAmount || 0);
                            const requiresVoucher = (paymentMethod === 'tarjeta' || paymentMethod === 'transferencia') && currentPayment > 0;
                            if (requiresVoucher && !voucherPreview) return true;

                            if (currentPayment > 0 && !paymentReference.trim()) return true;
                            if (paymentMethod === 'efectivo' && (currentPayment > 0 || pendingBalance > 0) && !paymentEnvelope) return true;
                            if (pendingBalance > 0) {
                              if (!paymentReference.trim()) return true;
                              if (currentPayment < pendingBalance) return true;
                            }

                            return false;
                          })()}
                          className="flex-1 py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-xl text-[12.5px] shadow-sm disabled:opacity-50 transition-all active:scale-[0.98] flex justify-center items-center gap-1.5 cursor-pointer"
                        >
                          {checkInLoading ? <RefreshCw size={15} className="animate-spin" /> : <LogIn size={15} />}
                          {checkInLoading ? 'Procesando...' : 'Completar Check-In'}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="col-span-2 w-full">
                      {(() => {
                        if (selectedRes.status === 'cancelled') {
                          return (
                            <div className="w-full bg-rose-50 text-rose-600 font-bold text-[13px] py-2.5 rounded-xl flex items-center justify-center gap-1.5 border border-rose-200 shadow-sm">
                              <AlertCircle size={16} className="text-rose-500" />
                              <span>Reserva Cancelada ✕</span>
                            </div>
                          );
                        }
                        if (selectedRes.is_checked_out) {
                          return (
                            <div className="flex flex-col gap-2 w-full">
                              <div className="w-full bg-zinc-100 text-zinc-600 font-bold text-[13px] py-2.5 rounded-xl flex items-center justify-center gap-1.5 border border-zinc-200">
                                <CheckCircle2 size={16} className="text-zinc-500" />
                                <span>Estancia Completada (Checked-Out)</span>
                              </div>
                              {selectedRes.document_url && (
                                userRole === 'recepcion' && selectedRes.check_in && selectedRes.check_in > todayStr ? (
                                  <div className="w-full bg-zinc-100 text-zinc-400 font-bold text-[13px] py-2.5 rounded-xl flex items-center justify-center gap-1.5 border border-zinc-200 select-none">
                                    <Lock size={15} className="text-zinc-400 shrink-0" />
                                    <span>Documento oculto hasta el check-in</span>
                                  </div>
                                ) : (
                                  <a 
                                    href={selectedRes.document_url}
                                    onClick={(e) => openGuestFile(e, selectedRes.document_url)}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="w-full bg-white hover:bg-zinc-50 text-zinc-900 font-bold text-[13px] py-2.5 rounded-xl flex items-center justify-center gap-1.5 border border-zinc-200 transition-colors shadow-sm"
                                  >
                                    <FileText size={15} /> Ver Documento / Pasaporte
                                  </a>
                                )
                              )}
                            </div>
                          );
                        }

                        const isFuture = selectedRes.check_in && selectedRes.check_in > todayStr;
                        
                        if (isFuture) {
                          return (
                            <button 
                              disabled
                              className="w-full bg-zinc-100 text-zinc-400 font-bold text-[13px] py-2.5 rounded-xl cursor-not-allowed flex items-center justify-center gap-1.5 border border-zinc-200"
                            >
                              <LogIn size={16} strokeWidth={2.5} className="opacity-40" />
                              <span>Check-In el {format(parseISO(selectedRes.check_in), 'dd MMM yyyy', { locale: es })}</span>
                            </button>
                          );
                        }

                        return (
                          <button 
                            onClick={() => setShowPaymentFlow(true)}
                            className="w-full bg-blue-600 hover:bg-blue-700 text-white font-bold text-[13.5px] py-2.5 rounded-xl transition-all active:scale-[0.98] shadow-sm flex items-center justify-center gap-1.5"
                          >
                            <LogIn size={16} strokeWidth={2.5} /> Iniciar Check-In
                          </button>
                        );
                      })()}
                    </div>
                  )}

                  {/* Cancelar Reserva Button (Solo Admin) */}
                  {selectedRes.status !== 'cancelled' && !selectedRes.is_checked_out && userRole === 'admin' && (
                    !isOtaRes ? (
                      <button 
                        onClick={() => {
                          if (userRole !== 'admin') {
                            alert('❌ Error: Solo los administradores pueden cancelar reservas o eliminar bloqueos.');
                            return;
                          }
                          setCancelSelectedIds(groupBookings.map((b: any) => String(b.id)));
                          setShowCancelModal(true);
                        }}
                        disabled={cancelLoading}
                        className="bg-rose-600 hover:bg-rose-700 text-white font-bold text-[12px] py-2.5 rounded-xl transition-all active:scale-[0.98] flex items-center justify-center gap-1 shadow-sm disabled:opacity-50 cursor-pointer animate-in fade-in"
                      >
                        {cancelLoading ? (
                          <div className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                        ) : (
                          <>
                            <AlertCircle size={14} />
                            {selectedRes.status === 'black' ? 'Eliminar Bloqueo 🔓' : 'Cancelar Reserva'}
                          </>
                        )}
                      </button>
                    ) : (
                      <div className="p-3 bg-amber-50 border border-amber-200/80 rounded-2xl text-center flex flex-col items-center gap-2 animate-in fade-in">
                        <div className="flex items-center gap-1.5 text-[11.5px] font-bold text-amber-900">
                          <Lock size={13} className="text-amber-700 shrink-0" />
                          <span>Reserva de Canal ({selectedRes.channel || 'OTA'})</span>
                        </div>
                        <p className="text-[10.5px] text-amber-700/90 font-medium leading-tight max-w-xs">
                          Normalmente se gestiona en {selectedRes.channel || 'el canal'}. Si ya fue cancelada por el huésped y no se reflejó, puedes forzar la cancelación en la app:
                        </p>
                        <button
                          onClick={() => {
                            if (userRole !== 'admin') {
                              alert('❌ Error: Solo los administradores pueden cancelar reservas.');
                              return;
                            }
                            setCancelSelectedIds(groupBookings.map((b: any) => String(b.id)));
                            setShowCancelModal(true);
                          }}
                          disabled={cancelLoading}
                          className="w-full bg-rose-600 hover:bg-rose-700 text-white font-bold text-[11.5px] py-2 rounded-xl transition-all active:scale-[0.98] flex items-center justify-center gap-1.5 shadow-sm disabled:opacity-50 cursor-pointer"
                        >
                          <AlertTriangle size={13} />
                          Forzar Cancelación en la App
                        </button>
                      </div>
                    )
                  )}

                  {/* Reactivar Reserva Button (Solo Admin) */}
                  {selectedRes.status === 'cancelled' && userRole === 'admin' && isPlatformBooking(selectedRes.channel, selectedRes.guest_name) && (
                    <p className="bg-amber-50 border border-amber-200 text-amber-900 font-semibold text-[10.5px] leading-snug px-2.5 py-2 rounded-xl">
                      Cancelada por {channelLabel(selectedRes.channel)}: no se puede reactivar. Si el huésped va a venir, crea una reserva nueva.
                    </p>
                  )}
                  {selectedRes.status === 'cancelled' && userRole === 'admin' && !isPlatformBooking(selectedRes.channel, selectedRes.guest_name) && (
                    <button 
                      onClick={handleReactivateReserva}
                      disabled={reactivateLoading}
                      className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[12px] py-2.5 rounded-xl transition-all active:scale-[0.98] flex items-center justify-center gap-1.5 shadow-sm disabled:opacity-50 cursor-pointer animate-in fade-in"
                    >
                      {reactivateLoading ? (
                        <RefreshCw size={14} className="animate-spin" />
                      ) : (
                        <>
                          <RefreshCw size={14} />
                          Reactivar Reserva
                        </>
                      )}
                    </button>
                  )}

                  {/* Ver Info Original en Beds24 */}
                  <button 
                    onClick={() => {
                      window.open(`https://beds24.com/control2.php?pagetype=autoBooking&id=${selectedRes.id}`, '_blank');
                    }}
                    className={`bg-white hover:bg-zinc-50 text-zinc-700 font-semibold text-[12px] py-2.5 rounded-xl transition-all active:scale-[0.98] border border-zinc-200 flex items-center justify-center gap-1 shadow-sm ${
                      (userRole === 'admin' && (!selectedRes.is_checked_out || selectedRes.status === 'cancelled')) ? '' : 'col-span-2'
                    }`}
                  >
                    Ver en Beds24 🔗
                  </button>
                </div>

                  {/* PLANTILLAS DE MENSAJES (Manual de Comunicación Oficial) */}
                  {userRole === 'admin' && selectedRes && selectedRes.id !== 'walkin' && (
                    <div className="bg-white border border-zinc-200/80 p-4 rounded-2xl shadow-[0_2px_8px_rgba(0,0,0,0.01)] space-y-3.5 mt-4">
                      <div className="flex items-center justify-between border-b border-zinc-100 pb-2.5">
                        <div className="flex items-center gap-2">
                          <span className="w-7 h-7 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center">
                            <svg className="w-4 h-4 fill-current" viewBox="0 0 24 24">
                              <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/>
                            </svg>
                          </span>
                          <div>
                            <span className="text-[11px] font-black text-zinc-900 uppercase tracking-wider block">
                              {portalLanguage === 'en' ? 'WhatsApp Templates' : 'Plantillas de Mensajes'}
                            </span>
                            <span className="text-[9px] font-bold text-zinc-400">Manual de Comunicación Oficial</span>
                          </div>
                        </div>

                        {/* Selector Rápido de Idioma Dinámico */}
                        <div className="flex items-center gap-1 bg-zinc-100 p-0.5 rounded-lg border border-zinc-200">
                          <button
                            type="button"
                            onClick={() => {
                              setPortalLanguage('es');
                              handleUpdatePortalSettings(portalShowCardPayment, portalTransferAccount, 'es', portalMuteNotifications);
                            }}
                            className={`px-2 py-0.5 text-[10px] font-bold rounded-md transition-all cursor-pointer ${
                              portalLanguage !== 'en' ? 'bg-white text-zinc-900 shadow-xs' : 'text-zinc-500 hover:text-zinc-800'
                            }`}
                          >
                            🇲🇽 ES
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setPortalLanguage('en');
                              handleUpdatePortalSettings(portalShowCardPayment, portalTransferAccount, 'en', portalMuteNotifications);
                            }}
                            className={`px-2 py-0.5 text-[10px] font-bold rounded-md transition-all cursor-pointer ${
                              portalLanguage === 'en' ? 'bg-white text-zinc-900 shadow-xs' : 'text-zinc-500 hover:text-zinc-800'
                            }`}
                          >
                            🇺🇸 EN
                          </button>
                        </div>
                      </div>

                      {/* Selector de Plantilla (Plantillas oficiales de Meta WhatsApp) */}
                      {waExcludedContact?.excluded && (
                        <div className="bg-amber-50 border border-amber-200 rounded-xl px-3 py-2 text-[10.5px] text-amber-800 font-semibold flex items-start gap-2 text-left">
                          <AlertTriangle size={14} className="text-amber-600 shrink-0 mt-0.5" />
                          <span>
                            Teléfono en lista excluida (<strong>&quot;{waExcludedContact.name}&quot;</strong>): el botón verde de API automática está bloqueado. Usa <strong>&quot;Copiar y Enviar Manual&quot;</strong> si deseas escribirle manualmente.
                          </span>
                        </div>
                      )}
                      <div className="space-y-1.5">
                        <label className="text-[10px] font-black text-zinc-400 uppercase tracking-widest block">
                          {portalLanguage === 'en' ? 'Select Template' : 'Seleccionar Plantilla Oficial'}
                        </label>
                        <select
                          value={selectedMessageIndex}
                          onChange={(e) => setSelectedMessageIndex(Number(e.target.value))}
                          className="w-full bg-zinc-50 border border-zinc-200 rounded-xl px-3 py-2 text-[12px] font-bold text-zinc-900 outline-none focus:ring-2 focus:ring-emerald-500/20 cursor-pointer shadow-xs"
                        >
                          <option value={1}>{portalLanguage === 'en' ? '1. Reservation Request Received (24h)' : '1. Solicitud de Reservación Recibida (24h)'}</option>
                          <option value={2}>{portalLanguage === 'en' ? '2. Last Reminder (1h to confirm)' : '2. Último Aviso (1h para confirmar)'}</option>
                          <option value={3}>{portalLanguage === 'en' ? '3. Payment & Reservation Confirmed' : '3. Confirmación de Pago y Reservación'}</option>
                          <option value={4}>{portalLanguage === 'en' ? '4. Availability Released' : '4. Disponibilidad Liberada'}</option>
                          <option value={5}>{portalLanguage === 'en' ? '5. Everything ready for your arrival' : '5. Todo listo para tu llegada'}</option>
                          <option value={6}>{portalLanguage === 'en' ? '6. Welcome to Condominios Jaroje' : '6. Bienvenido a Condominios Jaroje'}</option>
                          <option value={7}>{portalLanguage === 'en' ? '7. How is your stay going?' : '7. ¿Cómo va tu estancia?'}</option>
                          <option value={8}>{portalLanguage === 'en' ? '8. Check-out 12:00 p.m.' : '8. Salida / Check-out 12:00 p.m.'}</option>
                          <option value={9}>{portalLanguage === 'en' ? '9. Rate your stay (Feedback)' : '9. Califica tu alojamiento (Opinión)'}</option>
                          <option value={10}>{portalLanguage === 'en' ? "10. We'd love to welcome you again!" : '10. ¡Nos encantará recibirte nuevamente!'}</option>
                          <option value={11}>{portalLanguage === 'en' ? '11. Deposit Payment Received' : '11. Confirmación de Anticipo Recibido'}</option>
                          <option value={12}>{portalLanguage === 'en' ? '12. 📶 WiFi, Access Codes & Stay Info' : '12. 📶 WiFi, Claves e Información Importante'}</option>
                          <option value={13}>{portalLanguage === 'en' ? '13. ✨ Accommodation Ready / Cleaned' : '13. ✨ Alojamiento Listo / Limpieza Terminada'}</option>
                          <option value={14}>{portalLanguage === 'en' ? '14. ❌ Payment Receipt Rejected' : '14. ❌ Comprobante de Pago Rechazado'}</option>
                          <option value={15}>{portalLanguage === 'en' ? '15. ✅ Deposit Approved (Booking Secured)' : '15. ✅ Anticipo Aprobado (Reserva Asegurada)'}</option>
                          <option value={16}>{portalLanguage === 'en' ? '16. 🎉 Full Payment Approved (100% Paid)' : '16. 🎉 Pago Total Aprobado (100% Liquidado)'}</option>
                          <option value={17}>{portalLanguage === 'en' ? '17. 🧾 Deposit Receipt Received' : '17. 🧾 Comprobante de Anticipo Recibido'}</option>
                          <option value={18}>{portalLanguage === 'en' ? '18. 🧾 Full Payment Receipt Received (100%)' : '18. 🧾 Comprobante de Pago Total (100%) Recibido'}</option>
                          <option value={19}>{portalLanguage === 'en' ? '19. 🌐 Guest Portal Direct Link' : '19. 🌐 Enlace Directo al Portal del Huésped'}</option>
                        </select>
                      </div>

                      {(() => {
                        const isEn = portalLanguage === 'en';
                        const guestFullName = selectedRes.guest_name || selectedRes.name || selectedRes.guestName || '';
                        const cleanName = guestFullName.trim();
                        const guestFirstName = cleanName ? cleanName.split(' ')[0] : (isEn ? 'Guest' : 'Huésped');
                        const portalLink = `https://jaroje-app.vercel.app/public/reserva/${selectedRes.id}?lang=${portalLanguage}`;
                        const howToGetLink = HOTEL_MAPS_URL;
                        const reviewLink = "https://g.page/r/CVL6xPUz98QaEAE/review";
                        const checkAvailabilityLink = isEn ? "https://beds24.com/booking2.php?propid=327286&lang=en" : "https://beds24.com/booking2.php?propid=327286";
                        const photosLink = "https://condominiosjaroje.com/";
                        const maintenanceLink = `https://jaroje-app.vercel.app/public/reserva/${selectedRes.id}?lang=${portalLanguage}#mantenimiento`;
                        const total = Number(selectedRes.price || selectedRes.price_estimate || 0);
                        const dep = Number(selectedRes.deposit || 0);
                        const bal = Math.max(0, total - dep);
                        const lastPayment = Number(selectedRes.last_payment_amount || dep || 0);
                        const isUSD = guestFullName.toUpperCase().includes('(US DOLLARS)') || selectedRes.currency === 'USD';
                        const suffix = isUSD ? ' USD' : ' MXN';

                        const pending = isEn ? '(loading… reopen this window)' : '(cargando… vuelve a abrir esta ventana)';
                        const gate = accessCodes?.gateCode ?? pending;
                        const wifiNet = accessCodes?.wifiNetwork ?? pending;
                        const wifiPass = accessCodes?.wifiPassword ?? pending;
                        const wifiInfoBlock = isEn
                          ? `📶 *WiFi & Access Information:*\n• Gate Code: ${gate}\n• WiFi Network: ${wifiNet}\n• WiFi Password: ${wifiPass}\n• Rules & Services: ${portalLink}`
                          : `📶 *Información de WiFi y Acceso:*\n• Portón: ${gate}\n• Red WiFi: ${wifiNet}\n• Clave WiFi: ${wifiPass}\n• Reglamento y servicios: ${portalLink}`;

                        const templates: Record<number, string> = {
                          // 1: Solicitud Recibida
                          1: isEn ? (
                            `📋 *Reservation request received (24 h to confirm)*\n\n` +
                            `Hello, ${guestFirstName}.\n\n` +
                            `Thank you for choosing Condominios Jaroje for your next vacation in Huatulco! 🌴\n\n` +
                            `In your "Guest Portal" you will find all the information about your reservation, including photos and description of your accommodation, reservation details, hotel and cancellation policies, as well as payment options, if you need them.\n\n` +
                            `🌐 *Guest Portal:*\n` +
                            `${portalLink}\n\n` +
                            `📍 *Location:*\n` +
                            `${howToGetLink}`
                          ) : (
                            `📋 *Solicitud de reservación recibida (24 h para confirmar)*\n\n` +
                            `Hola, ${guestFirstName}.\n\n` +
                            `¡Gracias por elegir Condominios Jaroje para tus próximas vacaciones en Huatulco! 🌴\n\n` +
                            `En tu "Portal del Huésped" encontrarás toda la información sobre tu reservación, incluyendo las fotos y la descripción de tu alojamiento, los datos de tu reservación, las políticas del hotel y de cancelación, así como las opciones de pago, si las necesitas.\n\n` +
                            `🌐 *Portal del Huésped:*\n` +
                            `${portalLink}\n\n` +
                            `📍 *Ubicación:*\n` +
                            `${howToGetLink}`
                          ),

                          // 2: Último Aviso
                          2: isEn ? (
                            `⏳ *Last reminder (1 hour left to confirm your reservation)*\n\n` +
                            `Hello, ${guestFirstName}.\n\n` +
                            `We just need your deposit to confirm your reservation. Remember that the deadline to receive it expires in approximately 1 hour.\n\n` +
                            `In "Make deposit" you will find the available payment options. If you have already made your deposit, please send us your receipt.\n\n` +
                            `💳 *Make deposit:*\n` +
                            `${portalLink}`
                          ) : (
                            `⏳ *Último recordatorio (queda 1 hora para confirmar tu reservación)*\n\n` +
                            `Hola, ${guestFirstName}.\n\n` +
                            `Solo falta realizar tu depósito para confirmar tu reservación. Recuerda que el plazo para recibirlo vence en aproximadamente 1 hora.\n\n` +
                            `En "Realizar depósito" encontrarás las opciones de pago disponibles. Si ya realizaste tu depósito, por favor envíanos tu comprobante.\n\n` +
                            `💳 *Realizar depósito:*\n` +
                            `${portalLink}`
                          ),

                          // 3: Reservación Confirmada
                          3: isEn ? (
                            `🎉 *Your reservation is confirmed!*\n\n` +
                            `Excellent, ${guestFirstName}!\n\n` +
                            `We are very pleased to confirm that your reservation is ready. We are ready to welcome you.\n\n` +
                            `In "Guest Portal" you will be able to check any updates to your reservation in real time, as well as the photos, description and services of your accommodation.\n\n` +
                            `👥 Did the number of guests change? Update it from "My reservation" before your arrival to avoid additional charges at check-in.\n\n` +
                            `🌐 *Guest Portal:*\n` +
                            `${portalLink}\n\n` +
                            `📍 *How to get there:*\n` +
                            `${howToGetLink}`
                          ) : (
                            `🎉 *¡Tu reservación está confirmada!*\n\n` +
                            `¡Excelente, ${guestFirstName}!\n\n` +
                            `Nos da mucho gusto confirmar que tu reservación ya quedó lista. Estamos listos para recibirte.\n\n` +
                            `En "Portal del Huésped" podrás consultar cualquier actualización de tu reservación en tiempo real, así como las fotos, la descripción y los servicios de tu alojamiento.\n\n` +
                            `👥 ¿Cambió el número de huéspedes? Actualízalo desde "Mi reservación" antes de tu llegada para evitar cargos adicionales al momento del check-in.\n\n` +
                            `🌐 *Portal del Huésped:*\n` +
                            `${portalLink}\n\n` +
                            `📍 *Cómo llegar:*\n` +
                            `${howToGetLink}`
                          ),

                          // 4: Disponibilidad Liberada
                          4: isEn ? (
                            `😔 *Availability Released*\n\n` +
                            `Hello, ${guestFirstName}.\n\n` +
                            `We regret to inform you that, as we did not receive the deposit within the specified timeframe, the availability for your accommodation has been released.\n\n` +
                            `If you still wish to stay with us, please press “Check Availability” to see if we still have accommodation available for your travel dates and make a new reservation.\n\n` +
                            `🌐 *Check Availability:*\n` +
                            `${checkAvailabilityLink}\n\n` +
                            `📸 *Photos and Rates:*\n` +
                            `${photosLink}`
                          ) : (
                            `😔 *Disponibilidad liberada*\n\n` +
                            `Hola, ${guestFirstName}.\n\n` +
                            `Lamentamos informarte que, al no recibir el depósito dentro del plazo indicado, la disponibilidad de tu alojamiento fue liberada.\n\n` +
                            `Si aún deseas hospedarte con nosotros, presiona “Verificar disponibilidad” para consultar si todavía contamos con alojamiento disponible para las fechas de tu viaje y, en caso de haber disponibilidad, realizar una nueva reservación.\n\n` +
                            `🌐 *Verificar disponibilidad:*\n` +
                            `${checkAvailabilityLink}\n\n` +
                            `📸 *Fotos y Tarifas:*\n` +
                            `${photosLink}`
                          ),

                          // 5: Preparación para tu llegada
                          5: isEn ? (
                            `🚗 *Everything ready for your arrival*\n\n` +
                            `Hello, ${guestFirstName}.\n\n` +
                            `Very soon we will welcome you to Condominios Jaroje! We want your arrival to be as comfortable as possible.\n\n` +
                            `👥 Did the number of guests change? Update it from "My reservation" before your arrival to avoid additional charges at check-in.\n\n` +
                            `In "My reservation" you will find the gate code, location, directions, photos, description and services of your accommodation, as well as everything you need to prepare for your arrival.\n\n` +
                            `Arriving after 8:00 p.m.? Let us know in advance to welcome you.\n\n` +
                            `We wish you an excellent trip!\n\n` +
                            `🌐 *My reservation:*\n` +
                            `${portalLink}\n\n` +
                            `📍 *How to get there:*\n` +
                            `${howToGetLink}\n\n` +
                            wifiInfoBlock
                          ) : (
                            `🚗 *Todo listo para tu llegada*\n\n` +
                            `Hola, ${guestFirstName}.\n\n` +
                            `¡Ya falta muy poco para recibirte en Condominios Jaroje! Queremos que tu llegada sea lo más cómoda posible.\n\n` +
                            `👥 ¿Cambió el número de huéspedes? Actualízalo desde "Mi reservación" antes de tu llegada para evitar cargos adicionales al momento del check-in.\n\n` +
                            `En "Mi reservación" encontrarás el código del portón, la ubicación, las indicaciones para llegar, las fotos, la descripción y los servicios de tu alojamiento, así como todo lo necesario para preparar tu llegada.\n\n` +
                            `¿Llegarás después de las 8:00 p.m.? Avísanos con anticipación para recibirte.\n\n` +
                            `¡Te deseamos un excelente viaje!\n\n` +
                            `🌐 *Mi reservación:*\n` +
                            `${portalLink}\n\n` +
                            `📍 *Cómo llegar:*\n` +
                            `${howToGetLink}\n\n` +
                            wifiInfoBlock
                          ),

                          // 6: Bienvenida Check-in
                          6: isEn ? (
                            `🏡 *Welcome to Condominios Jaroje!*\n\n` +
                            `What a pleasure to welcome you, ${guestFirstName}!\n\n` +
                            `We hope you had an excellent trip. We hope you enjoy an excellent stay and feel at home.\n\n` +
                            `In "My stay" you will find the gate code, WiFi network and password, photos, description and services of your accommodation, as well as all the necessary information to enjoy your stay.\n\n` +
                            `If during your stay you need to report any maintenance details, you can do so from "My stay".\n\n` +
                            `We wish you a wonderful stay. If you need anything, we are here to help.\n\n` +
                            `🌐 *My stay:*\n` +
                            `${portalLink}\n\n` +
                            `🔧 *Maintenance Report:*\n` +
                            `${maintenanceLink}\n\n` +
                            wifiInfoBlock
                          ) : (
                            `🏡 *¡Bienvenido a Condominios Jaroje!*\n\n` +
                            `¡Qué gusto recibirte, ${guestFirstName}!\n\n` +
                            `Esperamos que hayas tenido un excelente viaje. Deseamos que disfrutes una excelente estancia y que te sientas como en casa.\n\n` +
                            `En "Mi estancia" encontrarás el código del portón, la red WiFi y su contraseña, las fotos, la descripción y los servicios de tu alojamiento, así como toda la información necesaria para disfrutar tu estancia.\n\n` +
                            `Si durante tu estancia necesitas reportar algún detalle de mantenimiento podrás hacerlo desde "Mi estancia".\n\n` +
                            `Deseamos que disfrutes tu estancia. Si necesitas cualquier cosa, aquí estamos para ayudarte.\n\n` +
                            `🌐 *Mi estancia:*\n` +
                            `${portalLink}\n\n` +
                            `🔧 *Reporte de Mantenimiento:*\n` +
                            `${maintenanceLink}\n\n` +
                            wifiInfoBlock
                          ),

                          // 7: Seguimiento Satisfacción
                          7: isEn ? (
                            `😊 *How is your stay going?*\n\n` +
                            `Good morning, ${guestFirstName}.\n\n` +
                            `We want to make sure everything is going as expected.\n\n` +
                            `If there is anything we can do to make you enjoy your stay even more, we will gladly be at your service.\n\n` +
                            `🌐 *My stay:*\n` +
                            `${portalLink}\n\n` +
                            `🔧 *Maintenance Report:*\n` +
                            `${maintenanceLink}\n\n` +
                            wifiInfoBlock
                          ) : (
                            `😊 *¿Cómo va tu estancia?*\n\n` +
                            `Buenos días, ${guestFirstName}.\n\n` +
                            `Queremos asegurarnos de que todo esté transcurriendo como esperabas.\n\n` +
                            `Si hay algo que podamos hacer para que disfrutes aún más tu estancia, con gusto estaremos para servirte.\n\n` +
                            `🌐 *Mi estancia:*\n` +
                            `${portalLink}\n\n` +
                            `🔧 *Reporte de Mantenimiento:*\n` +
                            `${maintenanceLink}\n\n` +
                            wifiInfoBlock
                          ),

                          // 8: Check-out
                          8: isEn ? (
                            `🚪 *Check-out 12:00 p.m.*\n\n` +
                            `Very good morning, ${guestFirstName}.\n\n` +
                            `Today your stay with us ends. Thank you very much for choosing us and we hope you enjoyed your stay.\n\n` +
                            `If you need to store your luggage after check-out or require assistance with your departure, we will gladly be here to help.\n\n` +
                            `If there was anything that did not meet your expectations, please let us know so we can help you.\n\n` +
                            `If you feel your experience was ⭐⭐⭐⭐⭐, we would love for you to share your review.\n\n` +
                            `⭐ *Write review:*\n` +
                            `${reviewLink}`
                          ) : (
                            `🚪 *Check-out 12:00 p.m.*\n\n` +
                            `Muy buenos días, ${guestFirstName}.\n\n` +
                            `Hoy finaliza tu estancia con nosotros. Muchas gracias por habernos elegido y esperamos que hayas disfrutado tu estancia.\n\n` +
                            `Si necesitas resguardar tu equipaje después del check-out o requieres apoyo con tu salida, con gusto estaremos para ayudarte.\n\n` +
                            `Si hubo algo que no cumplió tus expectativas, por favor háznoslo saber para poder ayudarte.\n\n` +
                            `Si consideras que tu experiencia fue de ⭐⭐⭐⭐⭐, nos encantará que compartas tu opinión.\n\n` +
                            `⭐ *Escribir reseña:*\n` +
                            `${reviewLink}`
                          ),

                          // 9: Comparte Experiencia
                          9: isEn ? (
                            `⭐ *How was your experience?*\n\n` +
                            `Hello, ${guestFirstName}.\n\n` +
                            `We hope you arrived home safely and keep an excellent memory of your stay with us.\n\n` +
                            `If there was anything that did not meet your expectations, please let us know so we can help you.\n\n` +
                            `If your experience was ⭐⭐⭐⭐⭐, it would make us very happy if you shared your review. Your review helps other travelers choose us with greater confidence and motivates us to keep improving.\n\n` +
                            `⭐ *Rate your accommodation:*\n` +
                            `${reviewLink}`
                          ) : (
                            `⭐ *¿Cómo estuvo tu experiencia?*\n\n` +
                            `Hola, ${guestFirstName}.\n\n` +
                            `Esperamos que hayas llegado con bien a casa y que conserves un excelente recuerdo de tu estancia con nosotros.\n\n` +
                            `Si hubo algo que no cumplió tus expectativas, por favor háznoslo saber para poder ayudarte.\n\n` +
                            `Si tu experiencia fue de ⭐⭐⭐⭐⭐, nos haría muy feliz que compartieras tu reseña. Tu reseña ayuda a otros viajeros a elegirnos con mayor confianza y nos motiva a seguir mejorando.\n\n` +
                            `⭐ *Califica tu alojamiento:*\n` +
                            `${reviewLink}`
                          ),

                          // 10: Recibimiento Nuevamente
                          10: isEn ? (
                            `🌴 *We'd love to welcome you again!*\n\n` +
                            `Hello again, ${guestFirstName}.\n\n` +
                            `Today we remembered your stay with us and wanted to say hello. We hope you keep a great memory of Huatulco and your stay with us.\n\n` +
                            `If you are thinking of returning to Huatulco, it will be a pleasure to welcome you again. In "Check availability" you can consult availability and start a new reservation.\n\n` +
                            `🌐 *Check availability:*\n` +
                            `${checkAvailabilityLink}\n\n` +
                            `📸 *Photos and Rates:*\n` +
                            `${photosLink}`
                          ) : (
                            `🌴 *¡Nos encantará recibirte nuevamente!*\n\n` +
                            `Hola de nuevo, ${guestFirstName}.\n\n` +
                            `Hoy nos acordamos de tu estancia con nosotros y quisimos saludarte. Esperamos que guardes un excelente recuerdo de Huatulco y de tu estancia con nosotros.\n\n` +
                            `Si estás pensando en regresar a Huatulco, será un placer recibirte nuevamente. En "Verificar disponibilidad" podrás consultar disponibilidad y comenzar una nueva reservación.\n\n` +
                            `🌐 *Verificar disponibilidad:*\n` +
                            `${checkAvailabilityLink}\n\n` +
                            `📸 *Fotos y Tarifas:*\n` +
                            `${photosLink}`
                          ),

                          // 11: Confirmación de Anticipo
                          11: isEn ? (
                            `💵 *Deposit payment received*\n\n` +
                            `Hello ${guestFirstName}!\n\n` +
                            `We have successfully recorded your deposit payment of *${fmtCurrency(lastPayment, selectedRes.guest_name)}${suffix}*.\n\n` +
                            `Your current remaining balance is *${fmtCurrency(bal, selectedRes.guest_name)}${suffix}*.\n\n` +
                            `You can view your updated reservation details in real time in your "Guest Portal".\n\n` +
                            `🌐 *Guest Portal:*\n` +
                            `${portalLink}`
                          ) : (
                            `💵 *Confirmación de anticipo recibido*\n\n` +
                            `¡Hola ${guestFirstName}!\n\n` +
                            `Hemos registrado con éxito tu pago de anticipo por la cantidad de *${fmtCurrency(lastPayment, selectedRes.guest_name)}${suffix}*.\n\n` +
                            `Tu saldo pendiente actual es de *${fmtCurrency(bal, selectedRes.guest_name)}${suffix}*.\n\n` +
                            `En tu "Portal del Huésped" puedes consultar los detalles actualizados de tu reservación en tiempo real.\n\n` +
                            `🌐 *Portal del Huésped:*\n` +
                            `${portalLink}`
                          ),

                          // 12: WiFi y Claves
                          12: wifiInfoBlock,

                          // 13: Alojamiento Listo
                          13: isEn ? (
                            `✨ *Great news, ${guestFirstName}!* 🏡\n\n` +
                            `Your accommodation is now clean, sanitized, and ready for your arrival.\n\n` +
                            `If you are already in Huatulco, feel free to head over anytime. In "My stay" you will find all your arrival details, gate codes, WiFi, and stay information.\n\n` +
                            `We look forward to welcoming you! 🌴\n\n` +
                            `🌐 *My stay:*\n` +
                            `${portalLink}\n\n` +
                            `📍 *How to get there:*\n` +
                            `${howToGetLink}`
                          ) : (
                            `✨ *¡Buenas noticias, ${guestFirstName}!* 🏡\n\n` +
                            `Tu alojamiento ya está limpio, desinfectado y listo para recibirte.\n\n` +
                            `Si ya te encuentras en Huatulco, puedes dirigirte cuando gustes. En "Mi estancia" encontrarás toda la información para tu llegada, incluyendo el acceso, la red WiFi y los detalles de tu estancia.\n\n` +
                            `¡Te esperamos! 🌴\n\n` +
                            `🌐 *Mi estancia:*\n` +
                            `${portalLink}\n\n` +
                            `📍 *Cómo llegar:*\n` +
                            `${howToGetLink}`
                          ),

                          // 14: Comprobante Rechazado
                          14: isEn ? (
                            `❌ *Payment Receipt Not Approved*\n\n` +
                            `Hello, ${guestFirstName}.\n\n` +
                            `We would like to inform you that the payment receipt for reservation #${selectedRes.id} could not be approved.\n\n` +
                            `Please visit your Guest Portal to review available payment options or upload a clear, valid receipt.\n\n` +
                            `🌐 *Guest Portal:*\n` +
                            `${portalLink}`
                          ) : (
                            `❌ *Solicitud / Comprobante de Pago No Aprobado*\n\n` +
                            `Hola, ${guestFirstName}.\n\n` +
                            `Te informamos que tu comprobante para la reservación #${selectedRes.id} no pudo ser aprobado.\n\n` +
                            `Por favor ingresa a tu Portal del Huésped para verificar tus opciones de pago o subir un nuevo comprobante legible.\n\n` +
                            `🌐 *Portal del Huésped:*\n` +
                            `${portalLink}`
                          ),

                          // 15: Anticipo Aprobado
                          15: isEn ? (
                            `✅ *Deposit approved*\n\n` +
                            `Hello, ${guestFirstName}!\n\n` +
                            `We confirm that your deposit of *${fmtCurrency(lastPayment, selectedRes.guest_name)}${suffix}* has been successfully approved for your reservation #${selectedRes.id}.\n\n` +
                            `Your remaining balance due at check-in is *${fmtCurrency(bal, selectedRes.guest_name)}${suffix}*.\n\n` +
                            `Your stay is booked and secured! You can see the details in your Guest Portal. 🌴\n\n` +
                            `🌐 *Guest Portal:*\n` +
                            `${portalLink}`
                          ) : (
                            `✅ *Anticipo aprobado*\n\n` +
                            `¡Hola, ${guestFirstName}!\n\n` +
                            `Confirmamos que tu anticipo por *${fmtCurrency(lastPayment, selectedRes.guest_name)}${suffix}* ha sido aprobado con éxito para tu reservación #${selectedRes.id}.\n\n` +
                            `Tu saldo restante a pagar al momento del check-in es de *${fmtCurrency(bal, selectedRes.guest_name)}${suffix}*.\n\n` +
                            `¡Tu estancia está reservada y asegurada! Puedes ver los detalles en tu Portal del Huésped. 🌴\n\n` +
                            `🌐 *Portal del Huésped:*\n` +
                            `${portalLink}`
                          ),

                          // 16: Pago Total Aprobado
                          16: isEn ? (
                            `🎉 *Payment approved!*\n\n` +
                            `Hello, ${guestFirstName}!\n\n` +
                            `We confirm the approval of your payment of *${fmtCurrency(lastPayment, selectedRes.guest_name)}${suffix}* for your reservation #${selectedRes.id}.\n\n` +
                            `Your stay is now *100% paid in full* (balance due: ${fmtCurrency(0, selectedRes.guest_name)}${suffix}).\n\n` +
                            `📅 Check-in: *${selectedRes.first_night || selectedRes.checkin || ''}*\n\n` +
                            `Everything is ready for your arrival! You can check the amenities, the WiFi and the details in your Guest Portal. See you soon! 🌴\n\n` +
                            `🌐 *GUEST PORTAL:*\n` +
                            `${portalLink}`
                          ) : (
                            `🎉 *¡Pago aprobado!*\n\n` +
                            `¡Hola, ${guestFirstName}!\n\n` +
                            `Confirmamos la aprobación de tu pago por *${fmtCurrency(lastPayment, selectedRes.guest_name)}${suffix}* para tu reservación #${selectedRes.id}.\n\n` +
                            `Tu estancia queda *100% pagada y liquidada* (saldo pendiente: ${fmtCurrency(0, selectedRes.guest_name)}${suffix}).\n\n` +
                            `📅 Check-in: *${selectedRes.first_night || selectedRes.checkin || ''}*\n\n` +
                            `¡Todo está listo para tu llegada! Puedes consultar las amenidades, el WiFi y los detalles en tu Portal del Huésped. ¡Nos vemos pronto! 🌴\n\n` +
                            `🌐 *PORTAL DEL HUÉSPED:*\n` +
                            `${portalLink}`
                          ),

                          // 17: Comprobante de Anticipo Recibido
                          17: isEn ? (
                            `🧾 *Deposit Receipt Received*\n\n` +
                            `Hello, ${guestFirstName}!\n\n` +
                            `We have received your payment receipt for *${fmtCurrency(lastPayment, selectedRes.guest_name)}${suffix}* as a deposit for your reservation #${selectedRes.id}.\n\n` +
                            `Our team is reviewing it (this process may take up to 24 hours). We will notify you here as soon as it is approved to confirm your reservation. Thank you!\n\n` +
                            `🌐 *Guest Portal:*\n` +
                            `${portalLink}`
                          ) : (
                            `🧾 *Comprobante de anticipo recibido*\n\n` +
                            `¡Hola, ${guestFirstName}!\n\n` +
                            `Hemos recibido tu comprobante de pago por *${fmtCurrency(lastPayment, selectedRes.guest_name)}${suffix}* como anticipo para tu reservación #${selectedRes.id}.\n\n` +
                            `Nuestro equipo lo está validando (este proceso puede tardar hasta 24 horas). Te notificaremos por este medio tan pronto como esté aprobado para confirmar tu reservación. ¡Muchas gracias!\n\n` +
                            `🌐 *Portal del Huésped:*\n` +
                            `${portalLink}`
                          ),

                          // 18: Comprobante de Pago Total Recibido
                          18: isEn ? (
                            `🧾 *Full Payment Receipt Received (100%)*\n\n` +
                            `Hello, ${guestFirstName}!\n\n` +
                            `We have received your payment receipt for *${fmtCurrency(lastPayment, selectedRes.guest_name)}${suffix}* for the full payment (100%) of your reservation #${selectedRes.id}.\n\n` +
                            `Our team is reviewing it (this process may take up to 24 hours). We will notify you here as soon as it is approved to confirm that your stay is fully paid. Thank you!\n\n` +
                            `🌐 *Guest Portal:*\n` +
                            `${portalLink}`
                          ) : (
                            `🧾 *Comprobante de pago total recibido (100%)*\n\n` +
                            `¡Hola, ${guestFirstName}!\n\n` +
                            `Hemos recibido tu comprobante de pago por *${fmtCurrency(lastPayment, selectedRes.guest_name)}${suffix}* para el pago total (100%) de tu reservación #${selectedRes.id}.\n\n` +
                            `Nuestro equipo lo está validando (este proceso puede tardar hasta 24 horas). Te notificaremos por este medio tan pronto como esté aprobado para confirmarte que tu estancia ha quedado totalmente liquidada. ¡Muchas gracias!\n\n` +
                            `🌐 *Portal del Huésped:*\n` +
                            `${portalLink}`
                          ),

                          // 19: Enlace Directo al Portal del Huésped
                          19: isEn ? (
                            `Hello, ${guestFirstName}, here is your access to your real-time booking details. From your portal you can view your room status, guidelines, WiFi info, and record additional payments. ✅\n\n` +
                            `🌐 *Guest Portal:*\n` +
                            `${portalLink}`
                          ) : (
                            `Hola, ${guestFirstName}, aquí tienes acceso a tu reservación en tiempo real. Desde tu portal puedes ver el estado de tu habitación, reglamento, datos de WiFi y registrar pagos adicionales. ✅\n\n` +
                            `🌐 *Portal del Huésped:*\n` +
                            `${portalLink}`
                          )
                        };

                        const message = templates[selectedMessageIndex] || templates[1];

                        // Mapeo directo a nombre de plantilla de la API Meta de WhatsApp
                        const apiTemplates: Record<number, string> = {
                          1: 'solicitud_recibida',
                          2: 'ultimo_aviso',
                          3: 'reservacion_confirmada',
                          4: 'disponibilidad_liberada',
                          5: 'preparacion_llegada',
                          6: 'bienvenida_checkin',
                          7: 'seguimiento_satisfaccion',
                          8: 'salida_checkout',
                          9: 'comparte_experiencia',
                          10: 'recibimiento_nuevamente',
                          11: 'pago_anticipo_recibido',
                          12: 'wifi_informacion',
                          13: 'alojamiento_listo',
                          14: 'rechazo_solicitud',
                          15: 'anticipo_aprobado',
                          16: 'pago_total_aprobado',
                          17: 'comprobante_anticipo_recibido',
                          18: 'comprobante_pago_total_recibido',
                          19: 'portal_huesped_link'
                        };

                        const apiTemplateKey = apiTemplates[selectedMessageIndex];

                        // Auditoría de plantillas enviadas o copiadas a mano. Los nombres de acción son fijos (la plantilla va en el
                        // detalle) para que Historial no tome por movimiento de dinero las que llevan "pago" en el nombre.
                        // Sin await y con keepalive: no retrasa la apertura de WhatsApp ni se pierde al salir de la página.
                        const logManualTemplate = (action: 'plantilla_enviada_manual' | 'plantilla_copiada_manual', text: string) => {
                          const operator = getOperatorForLog();
                          fetch('/api/employee-logs', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            keepalive: true,
                            body: JSON.stringify({
                              employee_num: operator.employee_num,
                              employee_name: operator.full_name,
                              department: operator.department,
                              module: 'whatsapp',
                              action,
                              room: selectedRes.room_name || selectedRes.room || null,
                              details: `${text} · ${apiTemplateKey || `plantilla #${selectedMessageIndex}`} · ${selectedRes.guest_name || 'Huésped'} (ID: ${selectedRes.id}) [${portalLanguage.toUpperCase()}]`
                            })
                          }).catch(() => {});
                        };

                        const handleSendApiTemplate = async () => {
                          if (!apiTemplateKey) return;

                          if (apiTemplateKey === 'ultimo_aviso') {
                            const guestName = selectedRes.guest_name || 'el huésped';
                            const hasConfirmed = window.confirm(
                              `⚠️ ¿Estás seguro de que deseas enviar el ÚLTIMO AVISO a ${guestName}?\n\n` +
                              `Esto notificará al cliente por WhatsApp y activará la cuenta regresiva de 1 hora para la cancelación automática de su reservación.`
                            );
                            if (!hasConfirmed) return;
                          }

                          let rawPhone = selectedRes.guest_phone || selectedRes.phone || selectedRes.mobile || selectedRes.guestPhone || '';
                          let cleanPhone = String(rawPhone).replace(/\D/g, '');

                          if (!cleanPhone) {
                            const inputPhone = window.prompt(
                              "⚠️ Esta reservación no tiene un teléfono guardado.\n\n" +
                              "Por favor ingresa el número de WhatsApp con código de país (ej: 529581168698) para enviar la plantilla oficial:"
                            );
                            if (!inputPhone) return;
                            cleanPhone = inputPhone.replace(/\D/g, '');
                            if (!cleanPhone || cleanPhone.length < 10) {
                              alert("❌ El número ingresado no es válido.");
                              return;
                            }
                          }

                          if (cleanPhone.startsWith('521') && cleanPhone.length === 13) {
                            cleanPhone = '52' + cleanPhone.substring(3);
                          } else if (cleanPhone.length === 10) {
                            cleanPhone = (portalLanguage === 'en' || selectedRes.guest_country === 'US' || selectedRes.country === 'US') ? ('1' + cleanPhone) : ('52' + cleanPhone);
                          }

                          setSendingTemplate(true);
                          try {
                            const res = await fetch('/api/whatsapp/send-template', {
                              method: 'POST',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({
                                template: apiTemplateKey,
                                booking: {
                                  id: selectedRes.id,
                                  guest_name: selectedRes.guest_name || selectedRes.name,
                                  phone: cleanPhone,
                                  price: selectedRes.price || selectedRes.price_estimate,
                                  deposit: selectedRes.deposit,
                                  last_payment_amount: selectedRes.last_payment_amount,
                                  currency: selectedRes.currency,
                                  lang: portalLanguage,
                                  language: portalLanguage
                                },
                                lang: portalLanguage
                              })
                            });
                            const data = await res.json();
                            if (data.success) {
                              logManualTemplate('plantilla_enviada_manual', `Enviada por API a ${cleanPhone}`);

                              fetchWaLogs(selectedRes);
                              alert(`✅ Plantilla oficial "${apiTemplateKey}" enviada exitosamente por WhatsApp Meta (${portalLanguage.toUpperCase()}).`);
                            } else {
                              alert(`⚠️ No se pudo enviar por API: ${data.error || 'Error desconocido'}.\n\nPuedes usar el botón "Copiar y Enviar Manual" abajo.`);
                            }
                          } catch (err: any) {
                            alert(`❌ Error al conectar con el servidor: ${err.message}`);
                          } finally {
                            setSendingTemplate(false);
                          }
                        };

                        const handleCopyAndSend = async () => {
                          try {
                            await copyToClipboard(message);
                            setCopiedManualSuccess(true);
                            setTimeout(() => setCopiedManualSuccess(false), 3000);
                          } catch (err) {
                            console.error("Error al copiar al portapapeles:", err);
                          }

                          const rawPhone = selectedRes.guest_phone || selectedRes.phone || selectedRes.mobile || selectedRes.guestPhone || '';
                          let cleanPhone = String(rawPhone).replace(/\D/g, '');

                          if (!cleanPhone) {
                            logManualTemplate('plantilla_copiada_manual', 'Copiada sin teléfono');
                            alert("✅ El texto de la plantilla oficial ha sido copiado al portapapeles.\n\nPuedes pegarlo directamente en el chat de Booking.com, Airbnb o WhatsApp Web.");
                            return;
                          }

                          if (cleanPhone.startsWith('521') && cleanPhone.length === 13) {
                            cleanPhone = '52' + cleanPhone.substring(3);
                          } else if (cleanPhone.startsWith('52') && cleanPhone.length === 12) {
                            // Ok
                          } else if (cleanPhone.startsWith('34') && cleanPhone.length === 11) {
                            // Ok
                          } else if (cleanPhone.length === 9 && ['6', '7', '8', '9'].includes(cleanPhone[0])) {
                            cleanPhone = '34' + cleanPhone;
                          } else if (cleanPhone.startsWith('1') && cleanPhone.length === 11) {
                            // Ok
                          } else if (cleanPhone.length === 10) {
                            if (portalLanguage === 'en' || selectedRes.guest_country === 'US' || selectedRes.country === 'US' || String(rawPhone).startsWith('+1')) {
                              cleanPhone = '1' + cleanPhone;
                            } else {
                              cleanPhone = '52' + cleanPhone;
                            }
                          }

                          logManualTemplate('plantilla_copiada_manual', `Copiada para ${cleanPhone}`);

                          const waUrl = `https://api.whatsapp.com/send?phone=${cleanPhone}&text=${encodeURIComponent(message)}`;
                          const isMobile = typeof navigator !== 'undefined' && /iPhone|iPad|iPod|Android/i.test(navigator.userAgent || '');
                          if (isMobile) {
                            window.location.href = waUrl;
                          } else {
                            window.open(waUrl, '_blank');
                          }
                        };

                        return (
                          <div className="space-y-3 pt-1">
                            <div className="relative">
                              <div className="bg-zinc-50 border border-zinc-200/80 rounded-xl p-3 text-[11px] leading-relaxed text-zinc-700 font-sans whitespace-pre-wrap select-all max-h-48 overflow-y-auto">
                                {message}
                              </div>
                            </div>

                            {/* Botón 1: Enviar por API oficial de WhatsApp Meta */}
                            <button
                              onClick={handleSendApiTemplate}
                              disabled={sendingTemplate}
                              className={`w-full active:scale-95 text-white font-extrabold text-[12px] py-2.5 px-4 rounded-xl flex items-center justify-center gap-2 cursor-pointer transition-all shadow-sm ${
                                sendingTemplate
                                  ? 'bg-zinc-400 cursor-not-allowed'
                                  : 'bg-emerald-600 hover:bg-emerald-700 shadow-emerald-600/20'
                              }`}
                            >
                              {sendingTemplate ? (
                                <>
                                  <RefreshCw size={14} className="animate-spin text-white" />
                                  <span>Enviando por WhatsApp Meta...</span>
                                </>
                              ) : (
                                <>
                                  <svg className="w-4 h-4 fill-current" viewBox="0 0 24 24">
                                    <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/>
                                </svg>
                                <span>Enviar Plantilla Oficial (API WhatsApp Meta)</span>
                              </>
                            )}
                          </button>

                          {/* Botón 2: Copiar y Enviar Manual */}
                          <button
                            onClick={handleCopyAndSend}
                            className={`w-full active:scale-95 text-white font-extrabold text-[12px] py-2.5 px-4 rounded-xl flex items-center justify-center gap-2 cursor-pointer transition-all shadow-sm ${
                              copiedManualSuccess 
                                ? 'bg-zinc-900 border border-emerald-500/50 ring-2 ring-emerald-500/20' 
                                : 'bg-zinc-800 hover:bg-zinc-900 border border-zinc-900'
                            }`}
                          >
                            {copiedManualSuccess ? (
                              <>
                                <svg className="w-3.5 h-3.5 text-emerald-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                                  <polyline points="20 6 9 17 4 12"></polyline>
                                </svg>
                                <span className="text-emerald-300 font-black">¡Copiado y Abriendo WhatsApp!</span>
                              </>
                            ) : (
                              <>
                                <svg className="w-3.5 h-3.5 text-zinc-300" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                                  <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
                                  <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
                                </svg>
                                <span>Copiar y Enviar Manual</span>
                              </>
                            )}
                          </button>
                        </div>
                      );
                    })()}
                  </div>
                )}

              </div>
            </div>
            
          </div>
        </div>
      )}

      {/* Modal Vista Previa del Portal (Huésped) */}
      {showGuestPortalIframe && (
        <div 
          className="fixed inset-0 bg-black/60 z-[100] flex items-center justify-center p-4 backdrop-blur-sm animate-in fade-in duration-200"
          onClick={() => setShowGuestPortalIframe(null)}
        >
          <div 
            className="bg-[#F6F5F2] w-full max-w-lg mx-auto rounded-3xl overflow-hidden flex flex-col h-[90vh] shadow-2xl border border-zinc-200 animate-in zoom-in-95 duration-200"
            onClick={e => e.stopPropagation()}
          >
            {/* Header de la Vista previa */}
            <div className="bg-white px-5 py-4 border-b border-zinc-150 flex items-center justify-between shrink-0 font-sans">
              <div className="flex items-center gap-2">
                <span className="w-2.5 h-2.5 bg-emerald-500 rounded-full animate-pulse" />
                <span className="text-[12px] font-black text-zinc-900 uppercase tracking-wider">
                  Vista Previa del Portal (Huésped)
                </span>
              </div>
              <button
                onClick={() => setShowGuestPortalIframe(null)}
                className="bg-zinc-900 hover:bg-black text-white px-4 py-1.5 rounded-xl text-[11px] font-extrabold transition-all active:scale-95 cursor-pointer uppercase tracking-wider shadow-sm flex items-center gap-1.5"
              >
                <X size={12} />
                <span>Cerrar Vista y Regresar</span>
              </button>
            </div>
            {/* Iframe */}
            <div className="flex-1 w-full bg-white relative">
              <iframe
                key={portalIframeKey}
                src={`/public/reserva/${showGuestPortalIframe}?t=${portalIframeKey}`}
                className="w-full h-full border-none"
                title="Vista previa del portal"
              />
            </div>
          </div>
        </div>
      )}

      {showCancelModal && selectedRes && (
        <div className="fixed inset-0 z-[250] bg-zinc-950/60 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200">
          <div className="bg-white w-full max-w-md rounded-3xl shadow-2xl overflow-hidden animate-in zoom-in-95 duration-200 flex flex-col max-h-[85vh] border border-zinc-150">
            {/* Cabecera */}
            <div className="p-6 pb-4 border-b border-zinc-100 flex items-center gap-3">
              <div className="w-10 h-10 bg-rose-50 border border-rose-100 rounded-2xl flex items-center justify-center text-rose-600 shrink-0">
                <AlertTriangle size={20} strokeWidth={2.5} />
              </div>
              <div className="min-w-0">
                <h3 className="text-[17px] font-extrabold text-zinc-900 leading-tight">
                  {selectedRes.status === 'black' ? 'Eliminar Bloqueo' : 'Cancelar Reserva'}
                </h3>
                <p className="text-[12px] font-semibold text-zinc-500 truncate">{selectedRes.guest_name}</p>
              </div>
              <button
                onClick={() => setShowCancelModal(false)}
                className="ml-auto w-8 h-8 flex items-center justify-center bg-zinc-100 hover:bg-zinc-200 text-zinc-655 rounded-full transition-colors active:scale-95 cursor-pointer border-none"
              >
                <X size={15} strokeWidth={2.5} />
              </button>
            </div>

            {/* Listado de Habitaciones */}
            <div className="flex-1 overflow-y-auto p-6 space-y-4 font-sans">
              <p className="text-[12.5px] font-semibold text-zinc-600 leading-relaxed text-left">
                {selectedRes.status === 'black' 
                  ? 'Selecciona qué habitaciones deseas desbloquear y liberar en la App:' 
                  : isOtaRes
                  ? `Selecciona qué habitaciones deseas cancelar y liberar en la App y Beds24 (Asegúrate de que ya fue cancelada en ${selectedRes.channel || 'el canal'}):`
                  : 'Selecciona qué habitaciones deseas cancelar de forma permanente en Beds24 y liberar en la App:'}
              </p>

              {groupBookings.length > 1 && (
                <div className="flex justify-between items-center bg-zinc-50 border border-zinc-150 p-3 rounded-2xl">
                  <span className="text-[12px] font-bold text-zinc-700">Seleccionar todas ({groupBookings.length})</span>
                  <button
                    onClick={() => {
                      const allSelected = cancelSelectedIds.length === groupBookings.length;
                      if (allSelected) {
                        setCancelSelectedIds([]);
                      } else {
                        setCancelSelectedIds(groupBookings.map((b: any) => String(b.id)));
                      }
                    }}
                    className="text-[11.5px] font-extrabold text-indigo-600 hover:text-indigo-750 transition-colors uppercase tracking-wider cursor-pointer border-none bg-transparent"
                  >
                    {cancelSelectedIds.length === groupBookings.length ? 'Deseleccionar todas' : 'Seleccionar todas'}
                  </button>
                </div>
              )}

              <div className="space-y-2.5 text-left">
                {groupBookings.map((b: any) => {
                  const isSelected = cancelSelectedIds.includes(String(b.id));
                  const isOta = b.channel && ['airbnb', 'booking', 'expedia'].some(c => b.channel.toLowerCase().includes(c));
                  const bBal = isOta ? 0 : (b.balance !== undefined ? b.balance : Math.max(0, (b.price_estimate || 0) - (b.deposit || 0)));
                  const roomNum = extractRoomNumber(b.room_name || b.room);
                  
                  return (
                    <div 
                      key={b.id}
                      onClick={() => {
                        setCancelSelectedIds(prev => 
                          prev.includes(String(b.id)) 
                            ? prev.filter(id => id !== String(b.id)) 
                            : [...prev, String(b.id)]
                        );
                      }}
                      className={`p-4 border rounded-2xl cursor-pointer transition-all flex items-start gap-3 select-none active:scale-[0.99] ${
                        isSelected 
                          ? 'bg-rose-50/60 border-rose-300 shadow-sm ring-1 ring-rose-300' 
                          : 'bg-white border-zinc-200/80 hover:border-zinc-300'
                      }`}
                    >
                      <div className={`mt-0.5 w-5 h-5 rounded-lg border flex items-center justify-center shrink-0 transition-colors ${
                        isSelected 
                          ? 'bg-rose-600 border-rose-600 text-white shadow-xs' 
                          : 'border-zinc-300 bg-white'
                      }`}>
                        {isSelected && <Check size={11} strokeWidth={3.5} />}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex justify-between items-start gap-2">
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              {roomNum && (
                                <span className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-black tracking-wide shrink-0 ${
                                  isSelected 
                                    ? 'bg-rose-600 text-white shadow-xs' 
                                    : 'bg-rose-100 text-rose-800 border border-rose-200'
                                }`}>
                                  🚪 Hab. {roomNum}
                                </span>
                              )}
                              <span className={`text-[13px] font-bold leading-snug break-words ${isSelected ? 'text-rose-950 font-black' : 'text-zinc-800'}`}>
                                {b.room_name || b.room || 'General'}
                              </span>
                            </div>
                          </div>
                          <span className="text-[10px] font-extrabold text-zinc-400 tracking-wider shrink-0 mt-0.5">
                            ID: {b.id}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 text-[11px] text-zinc-500 font-semibold mt-1.5 flex-wrap">
                          <span>In: <strong className="text-zinc-700">{b.check_in}</strong></span>
                          <span>·</span>
                          <span>Out: <strong className="text-zinc-700">{b.check_out}</strong></span>
                        </div>
                        <div className="flex justify-between items-center mt-2.5 pt-2 border-t border-zinc-100">
                          <span className="text-[10.5px] font-extrabold text-zinc-400 uppercase tracking-widest">Adeudo</span>
                          <span className={`text-[12px] font-black ${bBal > 0 ? 'text-amber-600' : 'text-zinc-650'}`}>
                            {fmtCurrency(bBal, selectedRes.guest_name)}
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Footer de Acciones */}
            <div className="p-6 border-t border-zinc-100 bg-zinc-50 flex flex-col gap-2.5">
              <button
                onClick={handleCancelSelectedReservas}
                disabled={cancelLoading || cancelSelectedIds.length === 0}
                className="w-full py-3.5 bg-rose-600 hover:bg-rose-700 text-white font-extrabold rounded-2xl text-[13px] uppercase tracking-wider shadow-md shadow-rose-600/10 transition-all active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-1.5 cursor-pointer border-none"
              >
                {cancelLoading ? (
                  <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                ) : (
                  <>
                    <Trash2 size={16} />
                    {selectedRes.status === 'black' ? 'Confirmar Desbloqueo' : 'Confirmar Cancelación'} ({cancelSelectedIds.length})
                  </>
                )}
              </button>
              <button
                onClick={() => setShowCancelModal(false)}
                disabled={cancelLoading}
                className="w-full py-3 bg-white hover:bg-zinc-100 text-zinc-700 font-bold border border-zinc-200 rounded-2xl text-[13px] transition-colors cursor-pointer"
              >
                Regresar
              </button>
            </div>
          </div>
        </div>
      )}

      {showMassUnlockModal && (
        <div className="fixed inset-0 z-[250] bg-zinc-950/60 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200">
          <div className="bg-white w-full max-w-md rounded-3xl shadow-2xl overflow-hidden animate-in zoom-in-95 duration-200 flex flex-col max-h-[85vh] border border-zinc-150">
            {/* Cabecera */}
            <div className="p-6 pb-4 border-b border-zinc-100 flex items-center gap-3">
              <div className="w-10 h-10 bg-rose-50 border border-rose-100 rounded-2xl flex items-center justify-center text-rose-600 shrink-0">
                <Trash2 size={20} strokeWidth={2.5} />
              </div>
              <div className="min-w-0 text-left">
                <h3 className="text-[17px] font-extrabold text-zinc-900 leading-tight">
                  Desbloqueo Masivo
                </h3>
                <p className="text-[12px] font-semibold text-zinc-500 truncate">Eliminar múltiples bloqueos de mantenimiento</p>
              </div>
              <button
                onClick={() => {
                  setShowMassUnlockModal(false);
                  setMassUnlockSelectedIds([]);
                }}
                className="ml-auto w-8 h-8 flex items-center justify-center bg-zinc-100 hover:bg-zinc-200 text-zinc-600 rounded-full transition-colors active:scale-95 cursor-pointer border-none"
              >
                <X size={15} strokeWidth={2.5} />
              </button>
            </div>

            {/* Listado de Bloqueos */}
            <div className="flex-1 overflow-y-auto p-6 space-y-4 font-sans text-left">
              <p className="text-[12.5px] font-semibold text-zinc-600 leading-relaxed">
                Selecciona qué bloqueos físicos deseas eliminar y liberar en la App:
              </p>

              {blockedReservas.length === 0 ? (
                <div className="bg-zinc-50 border border-dashed border-zinc-200 rounded-2xl p-8 flex flex-col items-center text-center">
                  <p className="text-[13px] font-semibold text-zinc-400 font-sans">No hay bloqueos activos para eliminar.</p>
                </div>
              ) : (
                <>
                  <div className="flex justify-between items-center bg-zinc-50 border border-zinc-150 p-3 rounded-2xl">
                    <span className="text-[12px] font-bold text-zinc-700">Seleccionar todos ({blockedReservas.length})</span>
                    <button
                      onClick={() => {
                        const allSelected = massUnlockSelectedIds.length === blockedReservas.length;
                        if (allSelected) {
                          setMassUnlockSelectedIds([]);
                        } else {
                          setMassUnlockSelectedIds(blockedReservas.map((b: any) => String(b.id)));
                        }
                      }}
                      className="text-[11.5px] font-extrabold text-indigo-600 hover:text-indigo-750 transition-colors uppercase tracking-wider cursor-pointer border-none bg-transparent"
                    >
                      {massUnlockSelectedIds.length === blockedReservas.length ? 'Deseleccionar todos' : 'Seleccionar todos'}
                    </button>
                  </div>

                  <div className="space-y-2.5">
                    {blockedReservas.map((b: any) => {
                      const isSelected = massUnlockSelectedIds.includes(String(b.id));
                      const checkInFormatted = b.check_in ? new Date(b.check_in + 'T12:00:00').toLocaleDateString('es-MX', { day: 'numeric', month: 'short' }) : '';
                      const checkOutFormatted = b.check_out ? new Date(b.check_out + 'T12:00:00').toLocaleDateString('es-MX', { day: 'numeric', month: 'short' }) : '';
                      const createdDateFormatted = b.created_at ? new Date(b.created_at).toLocaleDateString('es-MX', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'No disp.';

                      const roomNumber = extractRoomNumber(b.room_name || b.room);

                      return (
                        <div 
                          key={b.id}
                          onClick={() => {
                            setMassUnlockSelectedIds(prev => 
                              prev.includes(String(b.id)) 
                                ? prev.filter(id => id !== String(b.id)) 
                                : [...prev, String(b.id)]
                            );
                          }}
                          className={`p-4 border rounded-2xl cursor-pointer transition-all flex items-start gap-3 select-none active:scale-[0.99] ${
                            isSelected 
                              ? 'bg-rose-50/60 border-rose-300 shadow-sm ring-1 ring-rose-300' 
                              : 'bg-white border-zinc-200/80 hover:border-zinc-300'
                          }`}
                        >
                          <div className={`mt-0.5 w-5 h-5 rounded-lg border flex items-center justify-center shrink-0 transition-colors ${
                            isSelected 
                              ? 'bg-rose-600 border-rose-600 text-white shadow-xs' 
                              : 'border-zinc-300 bg-white'
                          }`}>
                            {isSelected && <Check size={11} strokeWidth={3.5} />}
                          </div>
                          <div className="flex-1 min-w-0">
                            <div className="flex justify-between items-start gap-2">
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  {roomNumber && (
                                    <span className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-black tracking-wide shrink-0 ${
                                      isSelected 
                                        ? 'bg-rose-600 text-white shadow-xs' 
                                        : 'bg-rose-100 text-rose-800 border border-rose-200'
                                    }`}>
                                      🚪 Hab. {roomNumber}
                                    </span>
                                  )}
                                  <span className={`text-[13px] font-extrabold leading-snug break-words ${isSelected ? 'text-rose-950 font-black' : 'text-zinc-800'}`}>
                                    {b.room_name || b.room || 'General'}
                                  </span>
                                </div>
                              </div>
                              <span className="text-[10px] font-extrabold text-zinc-400 tracking-wider shrink-0 mt-0.5">
                                ID: {b.id}
                              </span>
                            </div>
                            
                            {/* Descripción del Bloqueo */}
                            <p className="text-[11.5px] font-bold text-zinc-700 mt-1 line-clamp-2">
                              {b.guest_name || '(Sin descripción)'}
                            </p>

                            {b.notes && (
                              <p className="text-[10.5px] font-medium text-zinc-500 mt-0.5 line-clamp-1 italic">
                                Observaciones: {b.notes}
                              </p>
                            )}

                            {/* Fechas de Bloqueo */}
                            <div className="flex items-center gap-1.5 text-[11px] text-zinc-500 font-semibold mt-2 flex-wrap">
                              <span>Del: <strong className="text-zinc-700">{checkInFormatted}</strong></span>
                              <span>al: <strong className="text-zinc-700">{checkOutFormatted}</strong></span>
                            </div>

                            {/* Fecha de Creación */}
                            <div className="flex justify-between items-center mt-2 pt-2 border-t border-zinc-100">
                              <span className="text-[9.5px] font-extrabold text-zinc-400 uppercase tracking-widest">Creado el</span>
                              <span className="text-[10.5px] font-bold text-zinc-650">
                                {createdDateFormatted}
                              </span>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </div>

            {/* Footer de Acciones */}
            <div className="p-6 border-t border-zinc-100 bg-zinc-50 flex flex-col gap-2.5">
              <button
                onClick={handleMassUnlock}
                disabled={massUnlockLoading || massUnlockSelectedIds.length === 0}
                className="w-full py-3.5 bg-rose-600 hover:bg-rose-700 text-white font-extrabold rounded-2xl text-[13px] uppercase tracking-wider shadow-md shadow-rose-600/10 transition-all active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-1.5 cursor-pointer border-none"
              >
                {massUnlockLoading ? (
                  <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                ) : (
                  <>
                    <Trash2 size={16} />
                    Confirmar Desbloqueo ({massUnlockSelectedIds.length})
                  </>
                )}
              </button>
              <button
                onClick={() => {
                  setShowMassUnlockModal(false);
                  setMassUnlockSelectedIds([]);
                }}
                disabled={massUnlockLoading}
                className="w-full py-3 bg-white hover:bg-zinc-100 text-zinc-700 font-bold border border-zinc-200 rounded-2xl text-[13px] transition-colors cursor-pointer"
              >
                Regresar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Superpuesto de Reasignación */}
      {showReassignModal && selectedRes && (
        <div className="fixed inset-0 z-[250] bg-zinc-950/60 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200">
          <div className="bg-white w-full max-w-md rounded-3xl shadow-2xl overflow-hidden animate-in zoom-in-95 duration-200 flex flex-col max-h-[85vh] border border-zinc-150">
            {/* Cabecera */}
            <div className="p-6 pb-4 border-b border-zinc-100 flex items-center gap-3">
              <div className="w-10 h-10 bg-blue-50 border border-blue-100 rounded-2xl flex items-center justify-center text-blue-600 shrink-0">
                <Users size={20} strokeWidth={2.5} />
              </div>
              <div className="min-w-0">
                <h3 className="text-[17px] font-extrabold text-zinc-900 leading-tight">Reasignar Habitación</h3>
                <p className="text-[12px] font-semibold text-zinc-500 truncate">{selectedRes.guest_name}</p>
              </div>
              <button
                onClick={() => { setShowReassignModal(false); setReassigningRes(null); setTargetRoomName(''); }}
                className="ml-auto w-8 h-8 flex items-center justify-center bg-zinc-100 hover:bg-zinc-200 text-zinc-655 rounded-full transition-colors active:scale-95 cursor-pointer border-none"
              >
                <X size={15} strokeWidth={2.5} />
              </button>
            </div>

            {/* Selector de Habitación del Grupo */}
            <div className="flex-1 overflow-y-auto p-6 space-y-4 font-sans text-left animate-in duration-200">
              <p className="text-[12.5px] font-semibold text-zinc-655 leading-relaxed">
                Selecciona cuál de las habitaciones del grupo deseas cambiar de ubicación física:
              </p>

              <div className="space-y-2">
                {groupBookings.map((b: any) => {
                  const isSelected = reassigningRes && String(b.id) === String(reassigningRes.id);
                  return (
                    <div 
                      key={b.id}
                      onClick={() => {
                        setReassigningRes(b);
                        setTargetRoomName('');
                      }}
                      className={`p-4 border rounded-2xl cursor-pointer transition-all flex items-start gap-3 select-none active:scale-[0.99] ${
                        isSelected 
                          ? 'bg-blue-50/45 border-blue-200 shadow-sm' 
                          : 'bg-white border-zinc-200/80 hover:border-zinc-300'
                      }`}
                    >
                      <div className={`mt-0.5 w-5 h-5 rounded-lg border flex items-center justify-center shrink-0 transition-colors ${
                        isSelected 
                          ? 'bg-blue-600 border-blue-600 text-white shadow-xs' 
                          : 'border-zinc-300 bg-white'
                      }`}>
                        {isSelected && <Check size={11} strokeWidth={3.5} />}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex justify-between items-start gap-2">
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              {(() => {
                                const roomNum = extractRoomNumber(b.room_name || b.room);
                                if (!roomNum) return null;
                                return (
                                  <span className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10.5px] font-black tracking-wide shrink-0 ${
                                    isSelected 
                                      ? 'bg-blue-600 text-white shadow-xs' 
                                      : 'bg-blue-100 text-blue-800 border border-blue-200'
                                  }`}>
                                    🚪 Hab. {roomNum}
                                  </span>
                                );
                              })()}
                              <span className={`text-[13px] font-bold leading-snug break-words ${isSelected ? 'text-blue-950 font-extrabold' : 'text-zinc-850'}`}>
                                {b.room_name || b.room || 'General'}
                              </span>
                            </div>
                          </div>
                          <span className="text-[10px] font-extrabold text-zinc-400 tracking-wider shrink-0 mt-0.5">
                            ID: {b.id}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 text-[11px] text-zinc-500 font-semibold mt-1 flex-wrap">
                          <span>In: <strong className="text-zinc-700">{b.check_in}</strong></span>
                          <span>·</span>
                          <span>Out: <strong className="text-zinc-700">{b.check_out}</strong></span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Selector de Nueva Asignación Física */}
              {reassigningRes && (
                <div className="bg-blue-50/40 border border-blue-100/80 p-4.5 rounded-2xl space-y-3.5 animate-in slide-in-from-top-2 duration-200 text-left mt-3">
                  <div>
                    <label className="block text-[10px] font-extrabold text-blue-800 uppercase tracking-widest mb-1.5 pl-0.5">
                      Seleccionar Nueva Habitación (Filtro de Disponibilidad)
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
                      {PHYSICAL_ROOM_GROUPS.map(group => (
                        <optgroup key={group.category} label={group.category}>
                          {group.rooms.map(room => {
                            const isAvail = availableRooms[room] === true;
                            const isCurrent = (reassigningRes.room || '').includes(room);
                            const totalGuests = Number(reassigningRes.display_num_adult !== undefined ? reassigningRes.display_num_adult : (reassigningRes.num_adult || 1)) + 
                                                Number(reassigningRes.display_num_child !== undefined ? reassigningRes.display_num_child : (reassigningRes.num_child || 0));
                            const capRules = getCapacityRules(room, capacitySettings || undefined);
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

                  {isReassigningOta && (
                    <div className="mt-3.5 bg-amber-50 border border-amber-200 text-amber-900 text-[11.5px] font-bold p-3.5 rounded-xl flex items-start gap-2.5 shadow-[0_2px_8px_rgba(0,0,0,0.01)] animate-in fade-in duration-200">
                      <span className="text-sm shrink-0">⚠️</span>
                      <span className="leading-relaxed">
                        Esta es una reserva de <b>{reassigningRes.channel}</b>. La tarifa original de <b>${reassigningRes.price_estimate || reassigningRes.price || 0}</b> no se alterará ni se recalculará tras la reasignación para proteger los montos del canal.
                      </span>
                    </div>
                  )}

                  {isCategoryChanged && (
                    <div className="mt-3.5 bg-amber-50 border border-amber-250 p-4 rounded-2xl space-y-3 animate-in fade-in duration-200 text-left">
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
                              const resNights = Math.max(1, reassigningRes?.nights || (reassigningRes?.check_in && reassigningRes?.check_out ? Math.round((new Date(reassigningRes.check_out + 'T12:00:00').getTime() - new Date(reassigningRes.check_in + 'T12:00:00').getTime()) / (1000 * 60 * 60 * 24)) : 1));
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
                        const resNights = Math.max(1, reassigningRes?.nights || (reassigningRes?.check_in && reassigningRes?.check_out ? Math.round((new Date(reassigningRes.check_out + 'T12:00:00').getTime() - new Date(reassigningRes.check_in + 'T12:00:00').getTime()) / (1000 * 60 * 60 * 24)) : 1));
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
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="p-6 border-t border-zinc-100 bg-zinc-50 flex flex-col gap-2.5">
              <button
                onClick={handleReassignRoom}
                disabled={reassignLoading || !targetRoomName || !reassigningRes}
                className="w-full py-3.5 bg-blue-600 hover:bg-blue-700 text-white font-extrabold rounded-2xl text-[13px] uppercase tracking-wider shadow-md shadow-blue-600/10 transition-all active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-1.5 cursor-pointer border-none"
              >
                {reassignLoading ? (
                  <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                ) : (
                  <>
                    Confirmar Reasignación
                  </>
                )}
              </button>
              <button
                onClick={() => { setShowReassignModal(false); setReassigningRes(null); setTargetRoomName(''); }}
                disabled={reassignLoading}
                className="w-full py-3 bg-white hover:bg-zinc-100 text-zinc-700 font-bold border border-zinc-200 rounded-2xl text-[13px] transition-colors cursor-pointer"
              >
                Cancelar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Superpuesto de Revisión Grupal Interactivo */}
      {showAcknowledgeGroupModal && ackGroupTargetRes && (
        <div className="fixed inset-0 z-[260] bg-zinc-950/60 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200">
          <div className="bg-white w-full max-w-md rounded-3xl shadow-2xl overflow-hidden animate-in zoom-in-95 duration-200 flex flex-col max-h-[85vh] border border-zinc-150">
            {/* Cabecera */}
            <div className="p-6 pb-4 border-b border-zinc-100 flex items-center gap-3">
              <div className="w-10 h-10 bg-indigo-50 border border-indigo-100 rounded-2xl flex items-center justify-center text-indigo-600 shrink-0">
                <CheckCircle2 size={20} strokeWidth={2.5} />
              </div>
              <div className="min-w-0">
                <h3 className="text-[17px] font-extrabold text-zinc-900 leading-tight">Marcar como Revisada</h3>
                <p className="text-[12px] font-semibold text-zinc-500 truncate">{ackGroupTargetRes.guest_name}</p>
              </div>
              <button
                onClick={() => { setShowAcknowledgeGroupModal(false); setAcknowledgeGroupMembers([]); setSelectedAckMemberIds([]); setAckGroupTargetRes(null); }}
                className="ml-auto w-8 h-8 flex items-center justify-center bg-zinc-100 hover:bg-zinc-200 text-zinc-655 rounded-full transition-colors active:scale-95 cursor-pointer border-none"
              >
                <X size={15} strokeWidth={2.5} />
              </button>
            </div>

            {/* Listado de Habitaciones a Revisar */}
            <div className="flex-1 overflow-y-auto p-6 space-y-4 font-sans text-left animate-in duration-200">
              <p className="text-[12.5px] font-semibold text-zinc-655 leading-relaxed">
                Esta es una reservación grupal con múltiples habitaciones. Selecciona cuáles deseas marcar como revisadas (quitar de nuevas):
              </p>

              <div className="space-y-2">
                {acknowledgeGroupMembers.map((m: any) => {
                  const isSelected = selectedAckMemberIds.includes(String(m.id));
                  return (
                    <div 
                      key={m.id}
                      onClick={() => {
                        setSelectedAckMemberIds(prev => 
                          prev.includes(String(m.id))
                            ? prev.filter(id => id !== String(m.id))
                            : [...prev, String(m.id)]
                        );
                      }}
                      className={`p-4 border rounded-2xl cursor-pointer transition-all flex items-start gap-3 select-none active:scale-[0.99] ${
                        isSelected 
                          ? 'bg-indigo-50/45 border-indigo-200 shadow-sm' 
                          : 'bg-white border-zinc-200 hover:border-zinc-300'
                      }`}
                    >
                      <div className={`mt-0.5 w-5 h-5 rounded-lg border flex items-center justify-center shrink-0 transition-all ${
                        isSelected ? 'bg-indigo-600 border-indigo-600 text-white' : 'border-zinc-300 bg-white'
                      }`}>
                        {isSelected && <Check size={11} strokeWidth={4} />}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex justify-between items-start gap-2">
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              {(() => {
                                const roomNum = extractRoomNumber(m.room_name || m.room);
                                if (!roomNum) return null;
                                return (
                                  <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[10.5px] font-black tracking-wide shrink-0 bg-indigo-100 text-indigo-800 border border-indigo-200">
                                    🚪 Hab. {roomNum}
                                  </span>
                                );
                              })()}
                              <span className="text-[13px] font-bold text-zinc-800 leading-snug break-words">
                                {m.room_name || m.room || 'General'}
                              </span>
                            </div>
                          </div>
                          <span className="text-[10px] font-extrabold text-zinc-455 uppercase shrink-0 mt-0.5">
                            ID: {m.id}
                          </span>
                        </div>
                        <p className="text-[11px] font-medium text-zinc-500 mt-1">
                          Estancia: {m.check_in ? format(parseISO(m.check_in), 'dd MMM', { locale: es }) : ''} al {m.check_out ? format(parseISO(m.check_out), 'dd MMM', { locale: es }) : ''}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Footer */}
            <div className="p-6 border-t border-zinc-100 bg-zinc-50 flex flex-col gap-2.5">
              <button
                onClick={async () => {
                  const toAck = acknowledgeGroupMembers.filter(m => selectedAckMemberIds.includes(String(m.id)));
                  await executeAcknowledge(toAck, ackGroupTargetRes);
                }}
                disabled={ackLoading || selectedAckMemberIds.length === 0}
                className="w-full py-3.5 bg-indigo-600 hover:bg-indigo-700 text-white font-extrabold rounded-2xl text-[13px] uppercase tracking-wider shadow-md shadow-indigo-600/10 transition-all active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-1.5 cursor-pointer border-none"
              >
                {ackLoading ? (
                  <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                ) : (
                  <>
                    ✓ Confirmar Revisión ({selectedAckMemberIds.length})
                  </>
                )}
              </button>
              <button
                onClick={() => { setShowAcknowledgeGroupModal(false); setAcknowledgeGroupMembers([]); setSelectedAckMemberIds([]); setAckGroupTargetRes(null); }}
                disabled={ackLoading}
                className="w-full py-3 bg-white hover:bg-zinc-100 text-zinc-700 font-bold border border-zinc-200 rounded-2xl text-[13px] transition-colors cursor-pointer"
              >
                Cancelar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal de Aprobación de Transferencia con Selector de Cuenta */}
      {transferApprovalModal && (
        <div className="fixed inset-0 z-[270] bg-zinc-950/60 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200">
          <div className="bg-white w-full max-w-md rounded-3xl shadow-2xl overflow-hidden animate-in zoom-in-95 duration-200 flex flex-col border border-zinc-150">
            {/* Header */}
            <div className="p-6 pb-4 border-b border-zinc-100 flex items-center gap-3">
              <div className="w-11 h-11 bg-emerald-50 border border-emerald-100 rounded-2xl flex items-center justify-center text-emerald-600 shrink-0 shadow-2xs">
                <CheckCircle2 size={22} strokeWidth={2.5} />
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="text-[17px] font-extrabold text-zinc-900 leading-tight">Aprobar Transferencia</h3>
                <p className="text-[12px] font-semibold text-zinc-500 truncate">
                  {transferApprovalModal.guestName} · Reserva #{transferApprovalModal.bookingId}
                </p>
              </div>
              <button
                onClick={() => setTransferApprovalModal(null)}
                disabled={Boolean(approvingReceiptId)}
                className="w-8 h-8 flex items-center justify-center bg-zinc-100 hover:bg-zinc-200 text-zinc-600 rounded-full transition-colors active:scale-95 cursor-pointer border-none"
              >
                <X size={15} strokeWidth={2.5} />
              </button>
            </div>

            {/* Body */}
            <div className="p-6 space-y-4 font-sans text-left">
              {/* Monto depositado */}
              <div className="space-y-1.5">
                <label className="text-[11px] font-extrabold text-zinc-700 uppercase tracking-wider block">
                  Monto a Aprobar ($ MXN)
                </label>
                <div className="relative">
                  <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-400 font-bold text-[14px]">$</span>
                  <input
                    type="number"
                    step="0.01"
                    value={approvalAmountInput}
                    onChange={(e) => setApprovalAmountInput(e.target.value)}
                    placeholder="0.00"
                    className="w-full bg-zinc-50 border border-zinc-300 focus:border-emerald-600 focus:bg-white rounded-2xl pl-8 pr-4 py-3 text-zinc-900 font-extrabold text-[16px] outline-none transition-all shadow-2xs"
                  />
                </div>
              </div>

              {/* Selector de Cuenta Destino */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-[11px] font-extrabold text-zinc-700 uppercase tracking-wider block">
                    Cuenta / Método Destino en Finanzas
                  </label>
                  {transferApprovalModal.notes && (
                    <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-md">
                      Detectado: {transferApprovalModal.detectedAccountName}
                    </span>
                  )}
                </div>

                <select
                  value={transferApprovalModal.accountId}
                  onChange={(e) => setTransferApprovalModal(prev => prev ? { ...prev, accountId: e.target.value } : null)}
                  className="w-full bg-zinc-50 border border-zinc-300 focus:border-emerald-600 focus:bg-white rounded-2xl px-3.5 py-3 text-zinc-900 font-bold text-[13px] outline-none transition-all cursor-pointer shadow-2xs"
                >
                  {accounts.map((acc: any) => (
                    <option key={acc.id} value={acc.id}>
                      {acc.name} {acc.group_type ? `(${acc.group_type})` : ''}
                    </option>
                  ))}
                </select>
                <p className="text-[11px] font-medium text-zinc-500">
                  Selecciona la cuenta bancaria donde ingresó el pago para evitar errores en el balance contable de Finanzas.
                </p>
              </div>

              {transferApprovalModal.notes && (
                <div className="bg-blue-50/70 border border-blue-200/80 p-3 rounded-2xl text-[11.5px] text-blue-950 font-medium space-y-1">
                  <span className="text-[10px] font-extrabold text-blue-700 uppercase tracking-wider block">
                    Información declarada por el huésped:
                  </span>
                  <p className="font-semibold text-blue-900">
                    {transferApprovalModal.notes}
                  </p>
                </div>
              )}
            </div>

            {/* Footer buttons */}
            <div className="p-6 border-t border-zinc-100 bg-zinc-50/80 flex gap-2.5">
              <button
                onClick={() => setTransferApprovalModal(null)}
                disabled={Boolean(approvingReceiptId)}
                className="flex-1 py-3 bg-white hover:bg-zinc-100 text-zinc-700 font-bold border border-zinc-200 rounded-2xl text-[13px] transition-colors cursor-pointer"
              >
                Cancelar
              </button>
              <button
                onClick={handleConfirmApprovalModal}
                disabled={Boolean(approvingReceiptId)}
                className="flex-1 py-3 bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold rounded-2xl text-[13px] shadow-md shadow-emerald-600/10 transition-all active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-1.5 cursor-pointer border-none"
              >
                {approvingReceiptId ? (
                  <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                ) : (
                  <span>✓ Confirmar Aprobación</span>
                )}
              </button>
            </div>
          </div>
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

      {zoomImage && (
        <div
          className="fixed inset-0 z-[99999] bg-black/90 backdrop-blur-sm overflow-auto animate-in fade-in duration-200"
          onClick={() => setZoomImage(null)}
        >
          <button
            type="button"
            aria-label="Cerrar"
            onClick={() => setZoomImage(null)}
            className="fixed right-4 top-[max(1rem,env(safe-area-inset-top))] z-10 w-11 h-11 bg-black/60 hover:bg-black/80 text-white rounded-full flex items-center justify-center cursor-pointer transition-all active:scale-95 shadow-md border border-white/20"
          >
            <X size={22} strokeWidth={2.5} />
          </button>
          <div className="min-h-full flex flex-col items-center justify-start gap-3 px-4 pt-[max(4rem,calc(env(safe-area-inset-top)+3.5rem))] pb-8">
            {/\.pdf(?:[?#].*)?$/i.test(zoomImage) ? (
              <>
                <iframe
                  src={zoomImage}
                  title="Documento PDF"
                  className="w-full max-w-3xl h-[75vh] bg-white rounded-xl shadow-2xl"
                  onClick={(e) => e.stopPropagation()}
                />
              </>
            ) : (
              <img
                src={zoomImage}
                alt="Imagen ampliada"
                className="max-w-full h-auto rounded-xl shadow-2xl animate-in zoom-in-95 duration-200"
                onClick={(e) => e.stopPropagation()}
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}
