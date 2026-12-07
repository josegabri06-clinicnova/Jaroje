"use client";

import { useEffect, useState, useRef, useMemo } from 'react';
import { format, addDays, parseISO } from 'date-fns';
import { es } from 'date-fns/locale';
import {
  CheckCircle2, ArrowDownLeft, ArrowUpRight, BedDouble,
  User, UserPlus, Camera, Upload, Wallet, X, Plus, Sparkles, Wrench, AlertTriangle, Send, Package, Minus,
  ShieldAlert, Lock, Unlock, Phone, Calendar, Moon, Users, CircleDot, ChevronDown, FileText, Edit, Loader2, RefreshCw, Trash2, Video, LogOut,
  MessageCircle, CreditCard, Copy, ExternalLink, AlertCircle
} from 'lucide-react';
import { createClient } from '@supabase/supabase-js';
import { createDbClient } from '@/lib/db-client';
import LiveAvailabilityWidget from '@/components/LiveAvailabilityWidget';
import { useSearchParams, useRouter } from 'next/navigation';
import { getActiveEmployee, clearActiveEmployee, Employee, verifyAdminPin, getRole, getOperatorForLog, syncEmployeesFromServer } from '@/lib/auth';
import { uploadGuestFile } from '@/lib/files-client';
import { sendGroupDeposit, groupDepositWarning } from '@/lib/group-deposit-client';
import { VoucherPicker, methodRequiresVoucher } from '@/components/VoucherPicker';
import EmployeeModal from '@/components/EmployeeModal';
import CameraModal from '@/components/CameraModal';
import InventarioPage from '../inventario/page';
import { getParentMapping, getBeds24RoomIdAndUnit, getDirectTotalForStay, getCapacityRules, computeOtaSplit, areBookingsInSameGroup, isDummyOrInvalidPhone } from '@/lib/beds24-pure';
import { getChannelBadge, CHANNEL_COLLECT_OTAS } from '@/lib/channels';
import { buildCheckInSummaryMessage, RECEPTION_WA_GROUP_URL, MAINTENANCE_WA_GROUP_URL, copyToClipboard, openWhatsAppUrl } from '@/lib/checkin-summary';
import { PhoneWithCountrySelect } from '@/components/PhoneWithCountrySelect';
import { GuestContactField } from '@/components/GuestContactField';
import { normalizePhone } from '@/lib/phone';
import { uploadDataUrlPhotos } from '@/lib/upload-photo';
import { findOtaNetAccount, addToAccountBalance } from '@/lib/ota-accounts';
import { hotelToday } from '@/lib/hotel-date';
import { checkNewStayPrices } from '@/lib/price-floor-client';

// Base de datos a través de la pasarela del servidor (/api/db): requiere sesión y no usa la clave pública de Supabase
const supabase = createDbClient();

// Solo para el tiempo real de room_status (la pasarela no admite suscripciones): cliente con la clave pública
const supabaseRealtime = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
});

function getFinanceAccountFields(selectedVal: string, baseDesc: string): { accountId: string | null, description: string } {
  if (!selectedVal) {
    return { accountId: null, description: baseDesc };
  }
  const isEnvelope = /^S\d+$/.test(selectedVal);
  if (isEnvelope) {
    return {
      accountId: null,
      description: `${selectedVal} - ${baseDesc}`
    };
  }
  return {
    accountId: selectedVal,
    description: baseDesc
  };
}

// Contexto de audio global compartido para la página de recepción
let sharedAudioCtx: AudioContext | null = null;

interface Reserva {
  id: string;
  room: string;
  room_name?: string;
  unit_id?: string;
  daily_rate?: string;
  guest_name?: string;
  guest_phone?: string;
  phone?: string;
  mobile?: string;
  guest_email?: string;
  email?: string;
  check_in: string;
  check_out: string;
  checked_in?: boolean;
  checked_out?: boolean;
  dni_image?: string;
  nights?: number;
  price?: number;
  price_estimate?: number;
  price_per_night?: number;
  num_adult?: number;
  num_child?: number;
  deposit?: number;
  rawDeposit?: number;
  balance?: number;
  notes?: string;
  comments?: string;
  groupRooms?: { roomId: string; unitId: string; name: string }[];
  extra_guest_surcharge?: string;
  channel?: string;
  country?: string;
  country2?: string;
  status?: string;
  taxes?: {
    iva: number;
    ish: number;
    otros: number;
    total: number;
  };
  expected_payout?: number;
  host_fee?: number;
}

function getUnitDisplay(roomStr: string) {
  if (!roomStr) return '';
  const parenMatch = roomStr.match(/\(([^)]+)\)/);
  if (parenMatch) return parenMatch[1];
  const numMatch = roomStr.match(/(\d+)\s*$/);
  if (numMatch) return numMatch[1];
  return roomStr;
}

interface Task {
  id: string;
  type: string;
  room: string;
  description: string;
  status: string;
  reported_by: string;
  direction: string;
  created_at: string;
  image_base64?: string;
}

const ROOMS = [
  '101','102','103','104','105','106','107',
  '201','202','203','204','205','206',
  '301','302','303','304','305','306',
  '401','402',
  '500','501','502','503','504','505','506','507',
  '601','602','603','604','605','606','607'
];

const ROOM_ROWS = [
  { label: 'Apartamentos de 3 dormitorios (101-107)', rooms: ['101','102','103','104','105','106','107'] },
  { label: 'Apartamentos de 2 dormitorios (201-206)', rooms: ['201','202','203','204','205','206'] },
  { label: 'Unidades Especiales (401-402)', rooms: ['401','402'] },
  { label: 'Habitaciones Dobles (301-306)', rooms: ['301','302','303','304','305','306'] },
  { label: 'Apartamentos Nuevos (500-507)', rooms: ['500','501','502','503','504','505','506','507'], isLocal: true },
  { label: 'Condominios 2 Dormitorios (601-607)', rooms: ['601','602','603','604','605','606','607'], isLocal: true }
];

const MTTO_LOCATIONS = [
  'General',
  ...ROOMS,
  'Cocina',
  'Recepción',
  'Alberca'
];

const BEDS24_ROOMS = [
  { id: '679077', name: 'Habitación Doble' },
  { id: '679087', name: 'Apartamento de 1 dormitorio' },
  { id: '679091', name: 'Apartamento de 2 dormitorios' },
  { id: '679092', name: 'Apartamento de 3 dormitorios' },
  { id: '679093', name: 'Casa Vacacional de 3 dormitorios' }
];

const PRICES: Record<string, Record<string, number>> = {
  '679077': { baja: 1345, media: 1597, media_alta: 1681, alta: 1849 },
  '679087': { baja: 2017, media: 2395, media_alta: 2521, alta: 2773 },
  '679091': { baja: 2689, media: 3193, media_alta: 3361, alta: 3697 },
  '679092': { baja: 4034, media: 4790, media_alta: 5042, alta: 5546 },
  '679093': { baja: 5378, media: 6387, media_alta: 6723, alta: 7395 },
  '685542': { baja: 1345, media: 1597, media_alta: 1681, alta: 1849 },
  '685543': { baja: 2689, media: 3193, media_alta: 3361, alta: 3697 },
};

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


function getSeason(dateStr: string, dbRanges?: { season: string; from: string; to: string }[]): string {
  if (!dateStr) return 'media';

  // Si se proveen rangos personalizados de la base de datos, usarlos como prioridad
  if (dbRanges && Array.isArray(dbRanges) && dbRanges.length > 0) {
    const matched = dbRanges.find(r => dateStr >= r.from && dateStr <= r.to);
    if (matched) {
      return matched.season;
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
  const month = d.getMonth() + 1;
  const day = d.getDate();

  if ((month === 12 && day >= 20) || (month === 1 && day <= 10)) return 'alta';
  if ((month === 3 && day >= 22) || (month === 4 && day <= 7)) return 'alta';
  if ((month === 7 && day >= 15) || (month === 8 && day <= 16)) return 'media_alta';
  if (month === 12 && day >= 15 && day <= 19) return 'media_alta';
  if (month === 1 && day >= 11) return 'media';
  if (month === 2) return 'media';
  if (month === 3 && day < 22) return 'media';
  if (month === 8 && day >= 17 && day <= 31) return 'media';
  if (month === 9 && day >= 12 && day <= 15) return 'media';
  if (month === 11 || (month === 12 && day <= 14)) return 'media';
  return 'baja';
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


async function compressImageToDataUrl(file: File): Promise<string> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = e => {
      const img = new Image();
      img.onload = () => {
        const MAX = 1200;
        let w = img.width, h = img.height;
        if (w > MAX || h > MAX) {
          if (w > h) {
            h = Math.round((h * MAX) / w);
            w = MAX;
          } else {
            w = Math.round((w * MAX) / h);
            h = MAX;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) return resolve(e.target!.result as string);
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', 0.82));
      };
      img.onerror = () => resolve(e.target!.result as string);
      img.src = e.target!.result as string;
    };
    reader.onerror = () => resolve('');
    reader.readAsDataURL(file);
  });
}

function dataUrlToBlob(dataUrl: string): Blob {
  const arr = dataUrl.split(',');
  const mime = arr[0].match(/:(.*?);/)?.[1] || 'image/jpeg';
  const bstr = atob(arr[1]);
  let n = bstr.length;
  const u8arr = new Uint8Array(n);
  while (n--) {
    u8arr[n] = bstr.charCodeAt(n);
  }
  return new Blob([u8arr], { type: mime });
}

function dataUrlToFile(dataUrl: string, filename = `img_${Date.now()}.jpg`): File {
  const blob = dataUrlToBlob(dataUrl);
  return new File([blob], filename, { type: blob.type || 'image/jpeg' });
}

async function uploadImageToStorage(
  _supabaseClient: any,
  _bucket: string,
  fileName: string,
  fileOrBlobOrDataUrl: File | Blob | string
): Promise<string> {
  let blobToUpload: Blob;
  if (typeof fileOrBlobOrDataUrl === 'string') {
    if (fileOrBlobOrDataUrl.startsWith('data:')) {
      blobToUpload = dataUrlToBlob(fileOrBlobOrDataUrl);
    } else {
      return fileOrBlobOrDataUrl; // URL ya existente
    }
  } else {
    blobToUpload = fileOrBlobOrDataUrl;
  }

  // Los archivos ya no se suben a Supabase con la clave pública: se envían al servidor (solo administrador y Recepción)
  return uploadGuestFile(blobToUpload, fileName.replace(/\.[^.]+$/, ''));
}

async function compressImage(file: File): Promise<string> {
  return compressImageToDataUrl(file);
}

function getRoomDbStatus(roomNum: string, roomStatuses: any[]): string {
  const dbStatusObj = roomStatuses.find(rs => String(rs.room_number) === String(roomNum));
  return dbStatusObj ? dbStatusObj.status : 'disponible';
}

const BEDS24_ROOM_MAP: Record<string, string> = {
  '685321': '101', '685322': '102', '685323': '103', '685324': '104', '685325': '105', '685326': '106', '685327': '107',
  '685312': '201', '685318': '202', '685314': '203', '685315': '204', '685316': '205', '685317': '206',
  '685531': '301', '685532': '302', '685533': '303', '685534': '304', '685535': '305', '685536': '306',
  '679093': '401', '679008': '401', '679087': '402'
};

const BEDS24_UNIT_MAP: Record<string, Record<string, string>> = {
  '679077': { '1': '301', '2': '302', '3': '303', '4': '304', '5': '305', '6': '306' },
  '679087': { '1': '402' },
  '679091': { '1': '201', '2': '202', '3': '203', '4': '204', '5': '205', '6': '206' },
  '679092': { '1': '101', '2': '102', '3': '103', '4': '104', '5': '105', '6': '106', '7': '107' },
  '679093': { '1': '401' },
  '679008': { '1': '401' }
};

const LOCAL_UNIT_MAP: Record<string, string> = {
  '1': '500', '2': '501', '3': '502', '4': '503',
  '5': '504', '6': '505', '7': '506', '8': '507'
};

const LOCAL_UNIT_MAP_600: Record<string, string> = {
  '1': '601', '2': '602', '3': '603', '4': '604',
  '5': '605', '6': '606', '7': '607'
};

function matchesRoomNumber(r: any, roomNum: string): boolean {
  if (!r || !roomNum) return false;

  const roomIdStr = String(r.roomId || r.room_id || '');
  const unitIdStr = String(r.unitId || r.unit_id || '');

  // 1. Mapeo directo por roomId individual Beds24 (685321 -> 101, 679093 -> 401, 679008 -> 401)
  if (roomIdStr && BEDS24_ROOM_MAP[roomIdStr]) {
    if (BEDS24_ROOM_MAP[roomIdStr] === roomNum) return true;
  }

  // 2. Mapeo explícito Beds24 (roomId + unitId)
  if (roomIdStr && unitIdStr && BEDS24_UNIT_MAP[roomIdStr]?.[unitIdStr]) {
    if (BEDS24_UNIT_MAP[roomIdStr][unitIdStr] === roomNum) return true;
  }

  // 3. Mapeo habitaciones locales 500-507 y 601-607 (unitId)
  const isLocal600 = roomIdStr === '685543';
  if (isLocal600 && unitIdStr && LOCAL_UNIT_MAP_600[unitIdStr]) {
    if (LOCAL_UNIT_MAP_600[unitIdStr] === roomNum) return true;
  }
  const isLocal500 = (r.isLocal && !isLocal600) || roomIdStr === '685542';
  if (isLocal500 && unitIdStr && LOCAL_UNIT_MAP[unitIdStr]) {
    if (LOCAL_UNIT_MAP[unitIdStr] === roomNum) return true;
  }
  if ((isLocal500 || isLocal600) && unitIdStr && unitIdStr === roomNum) return true;

  // 4. Evaluar campos room o room_name limpiando rangos de categoría como 500-507, 301-306, (101-107)
  const cleanStr = (str: string) => str.replace(/\(?\d{3}\s*-\s*\d{3}\)?/g, '');

  const roomStr = cleanStr(String(r.room || ''));
  const roomNameStr = cleanStr(String(r.room_name || ''));

  const regex = new RegExp(`\\b${roomNum}\\b`);
  if (regex.test(roomStr)) return true;
  if (regex.test(roomNameStr)) return true;

  // 5. Caso especial para Casa Vacacional (401)
  if (roomNum === '401') {
    const combinedStr = (roomStr + ' ' + roomNameStr).toLowerCase();
    if (combinedStr.includes('casa') || combinedStr.includes('vacacional') || roomIdStr === '679093' || roomIdStr === '679008') {
      return true;
    }
  }

  // 6. Si la reserva tiene habitaciones de grupo asignadas
  if (Array.isArray(r.groupRooms)) {
    const matchedInGroup = r.groupRooms.some((gr: any) => {
      const gRoomId = String(gr.roomId || gr.room_id || '');
      const gUnitId = String(gr.unitId || gr.unit_id || '');
      if (gRoomId && BEDS24_ROOM_MAP[gRoomId]) {
        if (BEDS24_ROOM_MAP[gRoomId] === roomNum) return true;
      }
      if (gRoomId && gUnitId && BEDS24_UNIT_MAP[gRoomId]?.[gUnitId]) {
        if (BEDS24_UNIT_MAP[gRoomId][gUnitId] === roomNum) return true;
      }
      const grStr = cleanStr(String(gr.name || gr.roomId || gr.unitId || ''));
      if (regex.test(grStr)) return true;
      if (roomNum === '401' && (grStr.toLowerCase().includes('casa') || gRoomId === '679093' || gRoomId === '679008')) return true;
      return false;
    });
    if (matchedInGroup) return true;
  }

  return false;
}

function getRoomOperationalStatus(
  roomNum: string,
  dbStatus: string, // 'disponible' | 'en_limpieza' | 'limpia' | 'sucio_checkout'
  activeReservations: any[],
  todayStr: string,
  lastUpdatedAt?: string
): 'disponible' | 'en_limpieza' | 'limpia' | 'sucio_checkout' | 'limpieza_programada' | 'ocupada' | 'salida_hoy' | 'limpieza_profunda' {
  if (dbStatus === 'limpieza_profunda') return 'limpieza_profunda';

  const updateDateStr = lastUpdatedAt ? getLocalDateStr(new Date(lastUpdatedAt)) : '';
  const isCleanedToday = (updateDateStr === todayStr) && dbStatus === 'limpia';
  const isEnLimpiezaToday = (dbStatus === 'en_limpieza');
  const isUpdatedToday = (updateDateStr === todayStr);

  // Sobrescribimiento Manual del Administrador hoy (fuerza el color seleccionado por Rolando al 100%):
  if (isUpdatedToday) {
    if (dbStatus === 'disponible') {
      const hasActiveCheckedIn = activeReservations.some(r => {
        if (r.status === 'cancelled' || r.status === 'cancelado') return false;
        return matchesRoomNumber(r, roomNum) && r.checked_in && !r.checked_out;
      });
      if (!hasActiveCheckedIn) {
        return 'disponible';
      }
    }
    if (dbStatus === 'en_limpieza') return 'en_limpieza';
    if (dbStatus === 'sucio_checkout') return 'sucio_checkout';
  }

  // 1. FLUJO 2: Evaluar si la habitación tiene SALIDA HOY (Check-out)
  const salidaRes = activeReservations.find(r => {
    if (r.status === 'cancelled' || r.status === 'cancelado') return false;
    const cOut = (r.check_out || r.departure || '').split('T')[0].split(' ')[0];
    return matchesRoomNumber(r, roomNum) && cOut === todayStr;
  });

  if (salidaRes) {
    // Si el huésped AÚN NO HACE CHECK-OUT -> ROJO CLARO (salida_hoy)
    if (!salidaRes.checked_out) {
      if (isEnLimpiezaToday) return 'en_limpieza';
      return 'salida_hoy'; // Rojo claro (salida hoy pendiente)
    }

    // Si ya registró checkout (checked_out === true):
    // ¿Ya se realizó la limpieza post-checkout hoy?
    if (isCleanedToday) {
      // ¿Hay una nueva reserva que llega hoy y aún no hace check-in?
      const incomingRes = activeReservations.find(r => {
        if (r.status === 'cancelled' || r.status === 'cancelado') return false;
        const cIn = (r.check_in || r.arrival || '').split('T')[0].split(' ')[0];
        return matchesRoomNumber(r, roomNum) && cIn === todayStr && !r.checked_in;
      });
      if (incomingRes) {
        return 'limpia'; // Azul (check-in pendiente)
      } else {
        const checkedInRes = activeReservations.find(r => {
          if (r.status === 'cancelled' || r.status === 'cancelado') return false;
          const cIn = (r.check_in || r.arrival || '').split('T')[0].split(' ')[0];
          return matchesRoomNumber(r, roomNum) && cIn === todayStr && r.checked_in;
        });
        if (checkedInRes) {
          if (isRoomStayoverServiceScheduled(roomNum, activeReservations, todayStr) && !isCleanedToday) {
            return 'limpieza_programada'; // Amarillo
          }
          return 'ocupada'; // Gris (Ocupada)
        }
        return 'disponible'; // Verde (disponible libre)
      }
    }

    // Check-out registrado pero sucia -> ROJO FUERTE
    if (isEnLimpiezaToday) return 'en_limpieza';
    return 'sucio_checkout'; // Rojo fuerte
  }

  // 2. FLUJO 1 & FLUJO 3/4: Buscar si hay una reserva activa en estancia o que entra hoy
  const currentRes = activeReservations.find(r => {
    if (r.status === 'cancelled' || r.status === 'cancelado') return false;
    const cIn = (r.check_in || r.arrival || '').split('T')[0].split(' ')[0];
    const cOut = (r.check_out || r.departure || '').split('T')[0].split(' ')[0];
    return matchesRoomNumber(r, roomNum) && (r.checked_in || (cIn <= todayStr && cOut > todayStr)) && cOut >= todayStr;
  });

  if (currentRes) {
    const cIn = (currentRes.check_in || currentRes.arrival || '').split('T')[0].split(' ')[0];
    const isTodayArrival = (cIn === todayStr);

    // CASO A: Entra HOY y el huésped AÚN NO HACE CHECK-IN -> AZUL (Check-in pendiente / Llegada hoy)
    if (isTodayArrival && !currentRes.checked_in) {
      if (isCleanedToday || dbStatus === 'limpia' || dbStatus === 'disponible' || dbStatus === 'limpieza_programada') {
        return 'limpia'; // Azul
      }
      if (dbStatus === 'en_limpieza') {
        return 'en_limpieza';
      }
      return 'sucio_checkout'; // Rojo fuerte si falta limpiar antes de llegada
    }

    // CASO B: EL HUÉSPED YA HIZO CHECK-IN O ESTÁ EN ESTANCIA EN CURSO (Gris u Amarillo)
    // Evaluar si le corresponde Limpieza Programada hoy (Flujo 4):
    if (isRoomStayoverServiceScheduled(roomNum, activeReservations, todayStr)) {
      if (!isCleanedToday) {
        return 'limpieza_programada'; // Amarillo
      }
    }

    return 'ocupada'; // GRIS (No disponible / Ocupada)
  }

  // 3. Si fue marcada sucio_checkout previamente en DB
  if (dbStatus === 'sucio_checkout' && !isCleanedToday) {
    return 'sucio_checkout';
  }
  if (isEnLimpiezaToday) {
    return 'en_limpieza';
  }

  // 4. Si la habitación está totalmente libre y sin reservas activas -> VERDE (Disponible)
  return 'disponible';
}

function isRoomStayoverServiceScheduled(roomNum: string, activeReservations: any[], todayStr: string): boolean {
  const currentRes = activeReservations.find(r => {
    if (r.status === 'cancelled' || r.status === 'cancelado') return false;
    const cIn = (r.check_in || r.arrival || '').split('T')[0].split(' ')[0];
    const cOut = (r.check_out || r.departure || '').split('T')[0].split(' ')[0];
    return matchesRoomNumber(r, roomNum) && r.checked_in && !r.checked_out && cIn <= todayStr && cOut > todayStr;
  });

  if (!currentRes) return false;

  const cIn = (currentRes.check_in || currentRes.arrival || '').split('T')[0].split(' ')[0];
  if (!cIn || cIn.length !== 10) return false;

  const cInDate = new Date(cIn + 'T12:00:00');
  const tDate = new Date(todayStr + 'T12:00:00');
  const diffDays = Math.round((tDate.getTime() - cInDate.getTime()) / (1000 * 60 * 60 * 24));

  const isTwoDayRoom = ['101','102','103','104','105','106','107','201','202','203','204','205','206','401','402','601','602','603','604','605','606','607'].includes(roomNum);
  const isDailyRoom = ['301','302','303','304','305','306','500','501','502','503','504','505','506','507'].includes(roomNum);

  if (isTwoDayRoom) {
    // Servicio cada 2 días de estancia (llegada = día 1, servicio = día 3 -> diffDays = 2, luego día 5 -> diffDays = 4, etc.)
    return diffDays >= 2 && diffDays % 2 === 0;
  } else if (isDailyRoom) {
    return diffDays >= 1;
  }

  return false;
}

function getUnitNumberFromInventory(roomId: string, unitId: string, roomInventory: any[]): string {
  if (roomInventory && roomInventory.length > 0) {
    const group = roomInventory.find((g: any) => g.roomId === roomId);
    if (group) {
      const unit = group.units.find((u: any) => u.unitId === unitId);
      if (unit) return unit.name;
    }
  }
  const staticMap: Record<string, Record<string, string>> = {
    '679077': { '1': '301', '2': '302', '3': '303', '4': '304', '5': '305', '6': '306' },
    '679087': { '1': '402' },
    '679091': { '1': '201', '2': '202', '3': '203', '4': '204', '5': '205', '6': '206' },
    '679092': { '1': '101', '2': '102', '3': '103', '4': '104', '5': '105', '6': '106', '7': '107' },
    '679093': { '1': '401' }
  };
  return staticMap[roomId]?.[unitId] || unitId;
}

function getFriendlyRoomName(roomId: string, unitId: string, roomInventory: any[]): string {
  const base = BEDS24_ROOMS.find(r => r.id === roomId)?.name || roomId;
  const num = getUnitNumberFromInventory(roomId, unitId, roomInventory);
  return `${base} (${num})`;
}

function fmtCurrency(amount: number, guestName?: string) {
  const isUSD = guestName?.toUpperCase().includes('(US DOLLARS)');
  const rounded = Math.round(amount || 0);
  return (isUSD ? 'USD$' : 'MX$') + rounded.toLocaleString('es-MX', { minimumFractionDigits: 0, maximumFractionDigits: 0 });
}

function isBlockReservation(r: any): boolean {
  if (!r) return false;
  return r.status === 'black' || 
         (r.channel && String(r.channel).toLowerCase() === 'bloqueo') || 
         (r.guest_name && String(r.guest_name).toLowerCase().startsWith('bloqueo'));
}

export default function RecepcionPage() {
  const [reservas, setReservas] = useState<Reserva[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [inventory, setInventory] = useState<any[]>([]);
  const [accounts, setAccounts] = useState<any[]>([]);
  const [rules, setRules] = useState<any[]>([]);
  const [pricingSettings, setPricingSettings] = useState<Record<string, any>>({}); // Multiplicadores por roomId desde Beds24/Supabase
  const [capacitySettings, setCapacitySettings] = useState<Record<string, { base: number; max: number }> | null>(null);
  const [seasonRanges, setSeasonRanges] = useState<any[]>([]);
  const [tempDiscounts, setTempDiscounts] = useState<any[]>([]);
  const [beds24Prices, setBeds24Prices] = useState<any>(null);
  const [cleanToast, setCleanToast] = useState<{ room: string; by: string } | null>(null);
  const [mainTab, setMainTab] = useState<'recepcion' | 'inventario'>('recepcion');
  const staffName = 'Recepción';
  const [todayStr, setTodayStr] = useState('');
  const [tomorrowStr, setTomorrowStr] = useState('');

  useEffect(() => {
    const today = getLocalDateStr();
    setTodayStr(today);
    setTomorrowStr(getNextDayStr(today));
  }, []);

  const searchParams = useSearchParams();
  const router = useRouter();

  // Auditoría de Empleados
  const [activeEmployee, setActiveEmployeeState] = useState<Employee | null>(null);
  const [showEmployeeModal, setShowEmployeeModal] = useState(false);
  const [pendingAction, setPendingAction] = useState<{
    type: 'checkin' | 'checkout' | 'mantenimiento' | 'room_status';
    payload?: any;
    callback: (...args: any[]) => void;
  } | null>(null);

  // Toast para el reporte diario
  const [dailyReportToast, setDailyReportToast] = useState<string | null>(null);

  const handleCopyDailyReport = () => {
    try {
      if (reservas.length === 0) {
        alert("No hay datos de reservaciones cargados para generar el reporte.");
        return;
      }

      const dateStr = format(new Date(), "EEEE, d 'de' MMMM", { locale: es });

      const sortByRoomNumber = (a: any, b: any) => {
        const roomA = getUnitDisplay(a.room_name || a.room || '');
        const roomB = getUnitDisplay(b.room_name || b.room || '');
        return roomA.localeCompare(roomB, undefined, { numeric: true, sensitivity: 'base' });
      };

      const llegan = reservas.filter(r => r.check_in === todayStr && r.status !== 'cancelled' && !isBlockReservation(r)).sort(sortByRoomNumber);
      const salen = reservas.filter(r => r.check_out === todayStr && r.status !== 'cancelled' && !isBlockReservation(r)).sort(sortByRoomNumber);
      const enCasa = reservas.filter(r => r.check_out > todayStr && r.checked_in && r.status !== 'cancelled' && !isBlockReservation(r)).sort(sortByRoomNumber);

      let text = `📋 *RESUMEN DIARIO DE OPERACIONES*\n🏨 *Condominios Jaroje*\n📅 *${dateStr.toUpperCase()}*\n\n`;

      // --- LLEGAN HOY ---
      text += `🚪 *LLEGAN HOY (${llegan.length})*\n`;
      if (llegan.length === 0) {
        text += `   _Sin llegadas programadas_\n`;
      } else {
        llegan.forEach((r, idx) => {
          const room = getUnitDisplay(r.room_name || r.room || '');
          const paxTotal = (r.num_adult || 1) + (r.num_child || 0);
          
          // Si es una OTA (Airbnb, Booking.com, Expedia), el cobro lo maneja la plataforma (por lo tanto, para recepción está Pagado)
          const isOTA = CHANNEL_COLLECT_OTAS.some(c => (r.channel || '').toLowerCase().includes(c));
          const balanceVal = Math.max(0, Number(r.price_estimate || r.price || 0) - Number(r.deposit || 0));
          const balanceStr = isOTA ? `(Pagado ✓)` : (balanceVal > 0 ? `(Adeuda: $${balanceVal.toLocaleString('es-MX')})` : `(Pagado ✓)`);
          
          text += `   ${idx + 1}. *Hab ${room}* - ${r.guest_name || 'Sin nombre'} (${paxTotal} pax) - Canal: ${r.channel || 'Directo'} ${balanceStr}\n`;
        });
      }
      text += `\n`;

      // --- SALEN HOY ---
      text += `🚪 *SALEN HOY (${salen.length})*\n`;
      if (salen.length === 0) {
        text += `   _Sin salidas programadas_\n`;
      } else {
        salen.forEach((r, idx) => {
          const room = getUnitDisplay(r.room_name || r.room || '');
          const status = r.checked_out ? 'Salida completada ✓' : 'Pendiente ⏳';
          text += `   ${idx + 1}. *Hab ${room}* - ${r.guest_name || 'Sin nombre'} - Estado: ${status}\n`;
        });
      }
      text += `\n`;

      // --- EN CASA ---
      text += `🏠 *EN CASA (${enCasa.length})*\n`;
      if (enCasa.length === 0) {
        text += `   _Sin huéspedes hospedados_\n`;
      } else {
        enCasa.forEach((r, idx) => {
          const room = getUnitDisplay(r.room_name || r.room || '');
          let checkoutText = r.check_out;
          try {
            checkoutText = format(new Date(r.check_out + 'T12:00:00'), 'dd MMM', { locale: es });
          } catch (e) { }
          text += `   ${idx + 1}. *Hab ${room}* - ${r.guest_name || 'Sin nombre'} - Sale: ${checkoutText}\n`;
        });
      }
      text += `\n`;

      // --- TARIFAS ESTACIONALES DINÁMICAS ---
      const todayISO = getLocalDateStr(new Date());
      const currentSeason = getSeason(todayISO, seasonRanges);
      const seasonLabels: Record<string, string> = {
        baja: 'BAJA',
        media: 'MEDIA',
        media_alta: 'MEDIA-ALTA',
        alta: 'ALTA'
      };

      // Tarifas de fallback por defecto (con impuestos +19% e indexadas por temporada)
      let doublePrice = 2000;
      let cond1Price = 3000;
      let cond2Price = 4000;
      let cond3Price = 6000;
      let casaPrice = 8000;

      const seasonFallbacks: Record<string, { double: number; cond1: number; cond2: number; cond3: number; casa: number }> = {
        baja: { double: 1600, cond1: 2400, cond2: 3200, cond3: 4800, casa: 6400 },
        media: { double: 1900, cond1: 2850, cond2: 3800, cond3: 5700, casa: 7600 },
        media_alta: { double: 2000, cond1: 3000, cond2: 4000, cond3: 6000, casa: 8000 },
        alta: { double: 2200, cond1: 3300, cond2: 4400, cond3: 6600, casa: 8800 }
      };

      const fallbacks = seasonFallbacks[currentSeason] || seasonFallbacks.media_alta;
      doublePrice = fallbacks.double;
      cond1Price = fallbacks.cond1;
      cond2Price = fallbacks.cond2;
      cond3Price = fallbacks.cond3;
      casaPrice = fallbacks.casa;

      if (beds24Prices && beds24Prices.success && Array.isArray(beds24Prices.rooms)) {
        const getPriceForToday = (roomId: string) => {
          const roomObj = beds24Prices.rooms.find((r: any) => r.id === roomId);
          if (roomObj && Array.isArray(roomObj.seasonBlocks)) {
            const matchedBlock = roomObj.seasonBlocks.find((b: any) => todayISO >= b.from && todayISO <= b.to);
            if (matchedBlock) return matchedBlock.priceDirecto;
            
            const seasonBlock = roomObj.seasonBlocks.find((b: any) => b.season === currentSeason);
            if (seasonBlock) return seasonBlock.priceDirecto;
          }
          return null;
        };

        doublePrice = getPriceForToday('679077') || doublePrice;
        cond1Price = getPriceForToday('679087') || cond1Price;
        cond2Price = getPriceForToday('679091') || cond2Price;
        cond3Price = getPriceForToday('679092') || cond3Price;
        casaPrice = getPriceForToday('679093') || casaPrice;
      }

      const getActiveDiscountForToday = (roomId: string) => {
        if (!Array.isArray(tempDiscounts)) return null;
        return tempDiscounts.find(d => 
          Array.isArray(d.rooms) && 
          d.rooms.includes(roomId) && 
          todayISO >= d.from && 
          todayISO <= d.to
        );
      };

      const formatPriceLine = (name: string, roomId: string, activePrice: number, basePrice: number) => {
        const activeDisc = getActiveDiscountForToday(roomId);
        if (activeDisc) {
          const isIncrease = activeDisc.priceHuesped > basePrice;
          const typeLabel = isIncrease ? 'Aumento' : 'Con Descuento';
          return `• ${name}: *$${activeDisc.priceHuesped}* (${typeLabel} - Reg: $${basePrice})`;
        }
        if (activePrice < basePrice) {
          return `• ${name}: *$${activePrice}* (Con Descuento - Reg: $${basePrice})`;
        }
        if (activePrice > basePrice) {
          return `• ${name}: *$${activePrice}* (Aumento - Reg: $${basePrice})`;
        }
        return `• ${name}: $${activePrice}`;
      };

      const label = seasonLabels[currentSeason] || 'MEDIA-ALTA';
      text += `💰 *TARIFA TEMP ${label}*\n`;
      text += formatPriceLine('Habitación doble', '679077', doublePrice, fallbacks.double) + '\n';
      text += formatPriceLine('Condominio 1 dormitorio', '679087', cond1Price, fallbacks.cond1) + '\n';
      text += formatPriceLine('Condominio 2 dormitorios', '679091', cond2Price, fallbacks.cond2) + '\n';
      text += formatPriceLine('Condominio 3 dormitorios', '679092', cond3Price, fallbacks.cond3) + '\n';
      text += formatPriceLine('Casa vacacional', '679093', casaPrice, fallbacks.casa) + '\n\n';

      text += `_Generado automáticamente desde Jaroje OS para contingencia offline_`;

      // 2. Intentar copiar al portapapeles de forma síncrona
      let copiado = false;
      try {
        const textArea = document.createElement("textarea");
        textArea.value = text;
        textArea.style.top = "0";
        textArea.style.left = "0";
        textArea.style.position = "fixed";
        document.body.appendChild(textArea);
        textArea.focus();
        textArea.select();
        copiado = document.execCommand('copy');
        document.body.removeChild(textArea);
      } catch (err) {
        console.warn('document.execCommand falló, intentando alternativa:', err);
      }

      if (copiado) {
        setDailyReportToast('✅ Reporte copiado. ¡Pégalo en el grupo de WhatsApp abierto!');
        setTimeout(() => setDailyReportToast(null), 5000);
      } else if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(() => {
          setDailyReportToast('✅ Reporte copiado. ¡Pégalo en el grupo de WhatsApp abierto!');
          setTimeout(() => setDailyReportToast(null), 5000);
        }).catch(err => {
          console.error("Error al copiar al portapapeles:", err);
          alert("No se pudo copiar el reporte automáticamente. Por favor copia el texto manualmente.");
        });
      } else {
        setDailyReportToast('⚠️ Copia automática fallida. Intenta copiarlo de nuevo.');
        setTimeout(() => setDailyReportToast(null), 5000);
      }
    } catch (err: any) {
      console.error("Error al generar reporte:", err);
      alert(`No se pudo generar el reporte: ${err.message || err}`);
    }

    openWhatsAppUrl(RECEPTION_WA_GROUP_URL);
  };

  // Inicializar Empleado Activo
  useEffect(() => {
    const role = getRole();
    // Admin no necesita fichar como empleado de recepción
    if (role === 'admin') {
      setActiveEmployeeState(null); // Admin opera sin empleado de recepción
      return;
    }
    const emp = getActiveEmployee('recepcion');
    setActiveEmployeeState(emp);
    if (!emp) {
      setShowEmployeeModal(true);
    }

    // Sincronizar catálogo oficial y auto-reconciliar nombres de sesión si eran obsoletos
    syncEmployeesFromServer().then(() => {
      const refreshed = getActiveEmployee('recepcion');
      if (refreshed) {
        setActiveEmployeeState(refreshed);
      }
    });
  }, []);

  // Interceptor de firma de empleado
  const runWithSignature = (
    type: 'checkin' | 'checkout' | 'mantenimiento' | 'room_status',
    callback: (...args: any[]) => void,
    payload?: any
  ) => {
    // Admin puede actuar directamente sin fichar en recepción
    if (getRole() === 'admin') {
      callback(payload);
      return;
    }
    const emp = getActiveEmployee('recepcion');
    if (!emp) {
      setPendingAction({ type, payload, callback });
      setShowEmployeeModal(true);
    } else {
      callback(payload);
    }
  };

  // Modal Check-In / Walk-In
  const [showCheckInModal, setShowCheckInModal] = useState(false);
  const [kpiModalType, setKpiModalType] = useState<'encasa' | 'llegan' | 'salen' | 'disponibles' | 'programada' | 'checkout' | 'terminada' | null>(null);
  const [selectedReserva, setSelectedReserva] = useState<Reserva | null>(null);

  const isOtaRes = useMemo(() => {
    if (!selectedReserva) return false;
    return !!(selectedReserva.channel && ['airbnb', 'booking', 'expedia'].some((c: string) => (selectedReserva.channel || '').toLowerCase().includes(c)));
  }, [selectedReserva]);

  // Estados para reasignar y editar reservas existentes en Recepción
  const [editedPhone, setEditedPhone] = useState('');
  const [savingPhoneOnly, setSavingPhoneOnly] = useState(false);
  const [phoneSavedSuccess, setPhoneSavedSuccess] = useState(false);
  const [editedAdults, setEditedAdults] = useState(1);
  const [editedChildren, setEditedChildren] = useState(0);
  const [groupGuestsMap, setGroupGuestsMap] = useState<Record<string, { adults: number; children: number }>>({});
  const [editedPrice, setEditedPrice] = useState('');
  const [editedDailyRate, setEditedDailyRate] = useState('');
  const [editedDeposit, setEditedDeposit] = useState('');
  const [editedNotes, setEditedNotes] = useState('');
  const [groupRoomRates, setGroupRoomRates] = useState<Record<string, string>>({});
  const [abonoPaymentMode, setAbonoPaymentMode] = useState<'efectivo' | 'tarjeta' | 'transferencia' | null>(null);
  const [abonoAccountId, setAbonoAccountId] = useState('');
  const [registerAbonoInFinances, setRegisterAbonoInFinances] = useState(true);
  const [availableRooms, setAvailableRooms] = useState<Record<string, boolean>>({});
  const [loadingAvailability, setLoadingAvailability] = useState(false);
  const [isReassigning, setIsReassigning] = useState(false);
  const [targetRoomName, setTargetRoomName] = useState('');
  const [reassignLoading, setReassignLoading] = useState(false);
  const [reassignedPrice, setReassignedPrice] = useState<string>('');
  const [reassignedDailyRate, setReassignedDailyRate] = useState<string>('');
  const [previewBreakdown, setPreviewBreakdown] = useState<any>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [isCategoryChanged, setIsCategoryChanged] = useState(false);
  const [isSavingChanges, setIsSavingChanges] = useState(false);
  const [isEditingNotes, setIsEditingNotes] = useState(false);
  const [savingNotesOnly, setSavingNotesOnly] = useState(false);
  const [portalShowCardPayment, setPortalShowCardPayment] = useState(true);
  const [portalTransferAccount, setPortalTransferAccount] = useState('santander');
  const [portalLanguage, setPortalLanguage] = useState('es');
  const [portalMuteNotifications, setPortalMuteNotifications] = useState(false);

  const handleSaveNotesOnly = async () => {
    if (!selectedReserva) return;
    
    setSavingNotesOnly(true);
    try {
      const res = await fetch('/api/reservas', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: selectedReserva.id,
          notes: editedNotes
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Error al guardar la observación');

      const newNote = (editedNotes || '').trim();
      setSelectedReserva((prev: any) => prev ? { ...prev, notes: newNote, comments: newNote } : null);
      setReservas((prev: any[]) => prev.map(r => String(r.id) === String(selectedReserva.id) ? { ...r, notes: newNote, comments: newNote } : r));
      setIsEditingNotes(false);

      if (newNote) {
        const emp = getOperatorForLog();
        const operatorName = emp ? `${emp.full_name} (${emp.employee_num})` : 'Recepción';
        const dateFormatted = format(new Date(), "dd/MM/yyyy · HH:mm", { locale: es });
        const roomStr = selectedReserva.room ? `Habitación ${selectedReserva.room}` : 'Gral';

        const waText =
          `📌 *OBSERVACIÓN DE RESERVA (RECEPCIÓN)*\n` +
          `🏨 *Jaroje Condominios*\n\n` +
          `🏠 *Ubicación:* ${roomStr}\n` +
          `👤 *Huésped:* ${selectedReserva.guest_name || 'Huésped'} (ID: ${selectedReserva.id})\n` +
          `👤 *Atendió:* ${operatorName}\n\n` +
          `📝 *Observación:*\n"${newNote}"\n\n` +
          `⏰ _Registrado el ${dateFormatted}_`;

        await copyToClipboard(waText);
        openWhatsAppUrl({ text: waText });
        alert('✅ Observación guardada con éxito.\n📋 ¡Reporte copiado! Abriendo grupo de WhatsApp Recepción...');
      } else {
        alert('✅ Observación borrada con éxito.');
      }
    } catch (err: any) {
      alert(`⚠️ ${err.message || 'Error al guardar observación'}`);
    } finally {
      setSavingNotesOnly(false);
    }
  };

  const handleSavePhoneOnly = async () => {
    if (!selectedReserva || !editedPhone.trim()) return;
    setSavingPhoneOnly(true);
    try {
      const rawVal = editedPhone.trim();
      const cleanPhone = normalizePhone(rawVal, selectedReserva?.country2 || selectedReserva?.country);

      // 1. Guardar en beds24_reservations y local_reservas de Supabase
      const { error: dbErr } = await supabase
        .from('beds24_reservations')
        .update({ guest_phone: cleanPhone, updated_at: new Date().toISOString() })
        .eq('id', String(selectedReserva.id));
      if (dbErr) console.warn("Aviso actualizando beds24_reservations:", dbErr.message);

      try {
        await supabase
          .from('local_reservas')
          .update({ phone: cleanPhone })
          .eq('id', Number(selectedReserva.id));
      } catch (_) {}

      // 2. Sincronizar vía API PUT
      await fetch('/api/reservas', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: selectedReserva.id,
          phone: cleanPhone
        })
      }).catch(e => console.warn("Aviso PUT /api/reservas:", e));

      // 3. Actualizar estado local reactivo
      setSelectedReserva((prev: any) => prev ? { ...prev, guest_phone: cleanPhone, phone: cleanPhone } : null);
      setReservas((prev: any[]) => prev.map(r => String(r.id) === String(selectedReserva.id) ? { ...r, guest_phone: cleanPhone, phone: cleanPhone } : r));

      setPhoneSavedSuccess(true);
      setTimeout(() => setPhoneSavedSuccess(false), 3000);
    } catch (err: any) {
      console.error("Error guardando teléfono:", err);
      alert("Error al guardar teléfono: " + (err.message || err));
    } finally {
      setSavingPhoneOnly(false);
    }
  };

  // Guarda el teléfono tecleado en el check-in donde de verdad se lee: Beds24 + beds24_reservations (por /api/reservas, que lo
  // sincroniza). Escribir directo en beds24_reservations desde el navegador no hace nada (tabla cerrada), así que antes el número
  // de una reserva de Booking/Expedia no quedaba guardado y no se podían enviar las plantillas.
  const persistCheckinPhone = async (reservaId: string | number, rawPhone: string): Promise<boolean> => {
    const clean = normalizePhone(rawPhone.trim(), selectedReserva?.country2 || selectedReserva?.country);
    if (!clean) return true;
    try {
      const res = await fetch('/api/reservas', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: reservaId, phone: clean }),
        signal: AbortSignal.timeout(20000) // un Beds24 lento no debe dejar el check-in colgado
      });
      const json = await res.json().catch(() => ({}));
      return res.ok && json?.success !== false;
    } catch (e) {
      console.warn('Aviso guardando teléfono en el check-in:', e);
      return false;
    }
  };

  // Estados para abono dedicado en Recepción
  const [showAbonoFlow, setShowAbonoFlow] = useState(false);
  const [abonoAmount, setAbonoAmount] = useState('');
  const [abonoVoucher, setAbonoVoucher] = useState<File | null>(null);
  const [abonoFlowPaymentMethod, setAbonoFlowPaymentMethod] = useState<'efectivo' | 'tarjeta' | 'transferencia' | null>(null);
  const [abonoFlowAccountId, setAbonoFlowAccountId] = useState('');
  // Número de sobre (S01-S99), obligatorio cuando el abono es en efectivo
  const [abonoFlowEnvelope, setAbonoFlowEnvelope] = useState('');
  const [abonoFlowLoading, setAbonoFlowLoading] = useState(false);
  const [abonoGrupalMode, setAbonoGrupalMode] = useState(false); // true = distribuir entre grupo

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

  // Inicializar estados editados al cambiar de reserva
  useEffect(() => {
    setGroupRoomRates({});
    setPayGroupConsolidated(true);
    setIsSplitPayment(false);
    setPaymentMode2(null);
    setPaymentAmount2('');
    setSelectedAccountId2('');
    setPaymentDescription2('');
    if (selectedReserva) {
      if (selectedReserva.id === 'walkin') {
        setPaymentAmount('0');
      }
      setPaymentDescription('');
      const rawPhone = selectedReserva.guest_phone || '';
      setEditedPhone(isDummyOrInvalidPhone(rawPhone, selectedReserva.notes, selectedReserva.channel) ? '' : rawPhone);
      setEditedAdults(Number(selectedReserva.num_adult || 1));
      setEditedChildren(Number(selectedReserva.num_child || 0));
      const priceEstimate = selectedReserva.price_estimate || 0;
      const nights = selectedReserva.nights || 1;
      setEditedPrice(String(priceEstimate));
      setEditedDailyRate(String(Math.round(priceEstimate / nights)));
      setEditedDeposit(String(selectedReserva.deposit || '0'));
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
      if (selectedReserva.id !== 'walkin') {
        (async () => {
          try {
            const { data, error } = await supabase
              .from('booking_portal_settings')
              .select('show_card_payment, transfer_account, language, mute_notifications')
              .eq('booking_id', String(selectedReserva.id))
              .maybeSingle();
            if (!error && data) {
              setPortalShowCardPayment(data.show_card_payment);
              setPortalTransferAccount(data.transfer_account);
              setPortalLanguage(data.language || 'es');
              setPortalMuteNotifications(data.mute_notifications || false);
            }
          } catch (e) {
            console.error("Error loading portal settings:", e);
          }
        })();
      }
    } else {
      setPaymentAmount('');
      setPaymentDescription('');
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

      setShowExtensionFlow(false);
      setExtensionNights(1);
      setExtensionCustomPrice('');
      setExtensionRegisterPayment(true);
      setExtensionPaymentMethod(null);
      setExtensionAccountId('');
      setExtensionVoucher(null);
      setExtensionLoading(false);

      setPortalMuteNotifications(false);
    }
  }, [selectedReserva?.id]);

  const handleUpdatePortalSettings = async (showCard: boolean, account: string, languageCode: string, mute: boolean) => {
    if (!selectedReserva || selectedReserva.id === 'walkin') return;
    try {
      const res = await fetch('/api/reservas/portal-settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          bookingId: String(selectedReserva.id),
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
    } catch (err: any) {
      console.error("Error saving portal settings:", err);
      alert("Error al guardar ajustes de pago: " + err.message);
    }
  };

  // Sincronizar editedAdults y editedChildren con selectedReserva (por ejemplo, al cambiar en steppers de walk-in)
  useEffect(() => {
    if (selectedReserva) {
      setEditedAdults(Number(selectedReserva.num_adult || 1));
      setEditedChildren(Number(selectedReserva.num_child || 0));
    }
  }, [selectedReserva?.num_adult, selectedReserva?.num_child]);

  // Bloquear el scroll del body principal cuando el modal de check-in está abierto (evita fugas de scroll en móviles)
  useEffect(() => {
    if (showCheckInModal && selectedReserva) {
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
  }, [showCheckInModal, selectedReserva]);

  // Auto-seleccionar primer sobre compatible para abono de anticipo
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

  // Auto-seleccionar primer sobre compatible para el abono de flujo en Recepción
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

  const suggestedPrice = useMemo(() => {
    if (!selectedReserva || selectedReserva.id === 'walkin') return 0;
    // Airbnb/Booking/Expedia: el precio lo fija el canal; cambiar huéspedes no lo ajusta (igual que Calendario)
    if (isOtaRes) return Math.round(Number(selectedReserva.price_estimate || 0));
    const originalPax = (selectedReserva.num_adult || 1) + (selectedReserva.num_child || 0);
    const originalExtraGuests = Math.max(0, originalPax - getCapacityRules(selectedReserva.room, capacitySettings || undefined).base);
    const newExtraGuests = Math.max(0, (editedAdults + editedChildren) - getCapacityRules(selectedReserva.room, capacitySettings || undefined).base);
    const diffExtra = newExtraGuests - originalExtraGuests;
    const extraGuestPrice = capacitySettings?.extra_guest_price !== undefined ? Number(capacitySettings.extra_guest_price) : 500;
    const priceAdjustment = Math.round(diffExtra * extraGuestPrice * (selectedReserva.nights || 1));
    return Math.round(Number(selectedReserva.price_estimate || 0) + priceAdjustment);
  }, [selectedReserva, editedAdults, editedChildren, capacitySettings, isOtaRes]);

  // Sincronizar el precio editado cuando cambia el precio sugerido
  useEffect(() => {
    if (selectedReserva && selectedReserva.id !== 'walkin') {
      setEditedPrice(String(suggestedPrice));
    }
  }, [suggestedPrice]);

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
      const changed = !isOtaRes && !isSameRoomCategory(`${selectedReserva.room || ''} ${selectedReserva.room_name || ''}`, targetRoomName);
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
  }, [targetRoomName, selectedReserva, isReassigning, isOtaRes]);

  const handleSaveChanges = async () => {
    if (!selectedReserva) return;

    // Validar capacidad máxima de la habitación
    const rules = getCapacityRules(selectedReserva.room, capacitySettings || undefined);
    const totalGuests = Number(editedAdults) + Number(editedChildren);
    if (totalGuests > rules.max) {
      alert(`⚠️ La capacidad máxima de la habitación ${selectedReserva.room} es de ${rules.max} personas. Has ingresado ${totalGuests} personas. Por favor, ajusta la cantidad de huéspedes.`);
      return;
    }

    setIsSavingChanges(true);
    try {
      const cleanPhone = editedPhone.trim() ? normalizePhone(editedPhone.trim(), selectedReserva?.country2 || selectedReserva?.country) : '';
      const res = await fetch('/api/reservas', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: selectedReserva.id,
          phone: cleanPhone,
          numAdult: editedAdults,
          numChild: editedChildren,
          splitExtraGuestCharge: true,
          price: Number(editedPrice),
          deposit: Number(editedDeposit),
          notes: editedNotes
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Error al guardar los cambios');
      
      setAbonoPaymentMode(null);
      setAbonoAccountId('');
      setRegisterAbonoInFinances(true);
      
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
              text: `${selectedReserva.guest_name} ${selectedReserva.num_adult || 1}/${selectedReserva.num_child || 0} (ID: ${selectedReserva.id}) de la Habitación ${selectedReserva.room || 'General'} - Modificó la reserva (Pax: ${editedAdults}A/${editedChildren}N, Tel: ${cleanPhone}, Total: MX$${editedPrice}, Anticipo: MX$${editedDeposit}).`,
              modificacion: {
                bookingId: selectedReserva.id,
                guestName: selectedReserva.guest_name,
                phone: cleanPhone,
                numAdult: editedAdults,
                numChild: editedChildren,
                price: Number(editedPrice),
                deposit: Number(editedDeposit),
                notes: editedNotes
              }
            })
          })
        });
      } catch (logErr) {
        console.error("Error registrando log de modificación:", logErr);
      }

      setSelectedReserva((prev: any) => ({
        ...prev,
        guest_phone: cleanPhone,
        num_adult: editedAdults,
        num_child: editedChildren,
        price_estimate: Number(editedPrice),
        deposit: Number(editedDeposit),
        balance: Number(editedPrice) - Number(editedDeposit),
        notes: editedNotes
      }));

      setReservas(prev => prev.map(r => String(r.id) === String(selectedReserva.id) ? {
        ...r,
        guest_phone: cleanPhone,
        num_adult: editedAdults,
        num_child: editedChildren,
        price_estimate: Number(editedPrice),
        deposit: Number(editedDeposit),
        balance: Number(editedPrice) - Number(editedDeposit),
        notes: editedNotes
      } : r));

      
      // Retrasar consulta de Beds24 para dar tiempo a que se propague el cambio
      setTimeout(() => {
        fetchData(true);
      }, 3000);
    } catch (err: any) {
      console.error(err);
      alert(`❌ Error al guardar cambios:\n\n${err.message}`);
    } finally {
      setIsSavingChanges(false);
    }
  };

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

      // 1. Modificar depósito en Beds24 llamando a la API PUT /api/reservas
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

      // 2. Registrar en Supabase finances
      const baseDesc = `Anticipo Directo de ${selectedReserva.guest_name} (ID: ${selectedReserva.id}) - Hab ${selectedReserva.room}`;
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
        // 3. Actualizar balance de la cuenta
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

      // 4. Actualizar estados locales reactivos
      setSelectedReserva((prev: any) => ({
        ...prev,
        deposit: newDeposit,
        balance: (prev.price_estimate || 0) - newDeposit
      }));

      setReservas(prev => prev.map(r => String(r.id) === String(selectedReserva.id) ? {
        ...r,
        deposit: newDeposit,
        balance: (r.price_estimate || 0) - newDeposit
      } : r));

      setShowAbonoFlow(false);
      alert('✅ Anticipo registrado exitosamente.');

      // Refrescar en segundo plano tras delay
      setTimeout(() => {
        fetchData(true);
      }, 3000);
    } catch (err: any) {
      console.error(err);
      alert(`❌ Error al registrar anticipo:\n\n${err.message}`);
    } finally {
      setAbonoFlowLoading(false);
    }
  };

  useEffect(() => {
    setExtensionAccountId('');
    setExtensionEnvelope('');
  }, [extensionPaymentMethod, selectedReserva?.id]);

  const handleExtendStay = async () => {
    if (extensionRegisterPayment && extensionPaymentMethod === 'efectivo' && !extensionEnvelope) return;
    if (!selectedReserva) return;
    
    // 1. Validar fechas de salida
    const originalCheckOut = selectedReserva.check_out;
    const newCheckOut = addDaysToDateStr(originalCheckOut, extensionNights);
    
    // 2. Validar colisión (overbooking) local
    const collidingRes = reservas.find(r => {
      const rRoomNum = extractRoomNumber(r.room);
      const selRoomNum = extractRoomNumber(selectedReserva.room);
      return (
        String(r.id) !== String(selectedReserva.id) && 
        r.status !== 'cancelled' && 
        rRoomNum && selRoomNum && rRoomNum === selRoomNum && 
        r.check_in < newCheckOut && 
        r.check_out > originalCheckOut
      );
    });
    
    if (collidingRes) {
      const isBlock = collidingRes.status === 'black' || collidingRes.channel === 'Bloqueo';
      if (isBlock) {
        alert(`❌ Conflicto de Disponibilidad: La habitación ${selectedReserva.room} tiene un bloqueo activo (mantenimiento/bloqueo) entre el ${originalCheckOut} y el ${newCheckOut}. La extensión de estancia ha sido rechazada.`);
      } else {
        alert(`❌ Conflicto de Disponibilidad: La habitación ${selectedReserva.room} ya se encuentra reservada u ocupada por otro huésped entre el ${originalCheckOut} y el ${newCheckOut}. La extensión de estancia ha sido rechazada.`);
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
        ? await uploadGuestFile(extensionVoucher, `voucher_ext_${selectedReserva.id}`)
        : null;
      
      const originalPrice = Number(selectedReserva.price_estimate || 0);
      const originalNights = Number(selectedReserva.nights || 1);
      const dailyRate = Math.round(originalPrice / originalNights);
      const extraCost = extensionCustomPrice !== '' ? Number(extensionCustomPrice) : (dailyRate * extensionNights);
      const newPrice = originalPrice + extraCost;
      
      const paymentAmountNum = extensionRegisterPayment ? extraCost : 0;
      const oldDeposit = Number(selectedReserva.deposit || 0);
      const newDeposit = oldDeposit + paymentAmountNum;
      
      // A. Llamar a la API PUT /api/reservas
      const res = await fetch('/api/reservas', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: selectedReserva.id,
          checkOut: newCheckOut,
          price: newPrice,
          deposit: newDeposit
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Error al actualizar la reserva en el servidor');
      
      // B. Si se registra pago en caja, insertar en Supabase finances y actualizar balance de la cuenta
      if (extensionRegisterPayment && paymentAmountNum > 0 && extensionAccountId && extensionPaymentMethod) {
        const baseDesc = `Pago Extensión Stay de ${selectedReserva.guest_name} (ID: ${selectedReserva.id}) - Hab ${selectedReserva.room} (+${extensionNights} noches)`;
        const todayStr = new Date().toLocaleDateString('sv-SE');
        const finFields = getFinanceAccountFields(extensionAccountId, extensionPaymentMethod === 'efectivo' ? `${extensionEnvelope} - ${baseDesc}` : baseDesc);
        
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
            action: 'estancia_extendida',
            room: selectedReserva.room || 'General',
            details: JSON.stringify({
              text: `${selectedReserva.guest_name} (ID: ${selectedReserva.id}) de la Habitación ${selectedReserva.room || 'General'} - Extendió estancia +${extensionNights} noches (Check-Out: ${newCheckOut}, Cobro: MX$${extraCost}).`,
              extension: {
                bookingId: selectedReserva.id,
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
      setSelectedReserva((prev: any) => ({
        ...prev,
        check_out: newCheckOut,
        departure: newCheckOut,
        nights: originalNights + extensionNights,
        price_estimate: newPrice,
        deposit: newDeposit,
        balance: newPrice - newDeposit
      }));
      
      setReservas(prev => prev.map(r => String(r.id) === String(selectedReserva.id) ? {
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
        fetchData(true);
      }, 3000);
      
    } catch (err: any) {
      console.error(err);
      alert(`❌ Error al extender la estancia:\n\n${err.message}`);
    } finally {
      setExtensionLoading(false);
    }
  };

  // Registrar anticipo grupal proporcional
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
        const bookingBalance = Math.max(0, Number(booking.price_estimate || booking.price || 0) - Number(booking.deposit || 0));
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
        // 2. Registrar en Finanzas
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

        // 4. Log de auditoría por habitación
        try {
          await fetch('/api/employee-logs', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              employee_num: employeeNum,
              employee_name: employeeName,
              department: emp?.department || 'recepcion',
              module: 'recepcion',
              action: 'abono_grupal_registrado',
              room: booking.room || 'General',
              details: JSON.stringify({
                text: `Anticipo grupal de MX$${bookingAmount} aplicado a ${booking.guest_name} Hab ${booking.room} (proporcional del total MX$${totalAmount})`,
                abono: { bookingId: booking.id, amount: bookingAmount, method: abonoFlowPaymentMethod, accountId: abonoFlowAccountId, voucherUrl }
              })
            })
          });
        } catch (e) { console.error('Error log abono grupal:', e); }

        // 5. Actualizar estado local de la reserva
        setReservas(prev => prev.map(r => String(r.id) === String(booking.id) ? {
          ...r,
          deposit: newDeposit,
          balance: Math.max(0, (r.price_estimate || 0) - newDeposit)
        } : r));
      }

      // Actualizar balance de la cuenta destino (una sola vez al final)
      const matchedAcc = accounts.find(a => a.id === abonoFlowAccountId);
      if (matchedAcc && appliedTotal > 0) {
        const newBalance = matchedAcc.balance + appliedTotal;
        const { error: accErr } = await supabase.from('accounts').update({ balance: newBalance }).eq('id', abonoFlowAccountId);
        if (!accErr) setAccounts(prev => prev.map(a => a.id === abonoFlowAccountId ? { ...a, balance: newBalance } : a));
      }

      // Actualizar selectedReserva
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
        || `✅ Anticipo grupal de ${fmtCurrency(totalAmount, selectedReserva.guest_name)} distribuido en ${directGroupBookings.length} habitaciones.`);

      setTimeout(() => { fetchData(true); }, 3000);
    } catch (err: any) {
      console.error(err);
      alert(`❌ Error al registrar anticipo grupal:\n\n${err.message}`);
    } finally {
      setAbonoFlowLoading(false);
    }
  };

  const handleReassignRoom = async () => {
    if (!selectedReserva || !targetRoomName) return;

    const userRole = getRole();
    const currentRoomClean = (selectedReserva.room || '').replace(/[^0-9]/g, '');
    const targetRoomClean = targetRoomName.replace(/[^0-9]/g, '');
    const currentGroup = PHYSICAL_ROOM_GROUPS.find(g => g.rooms.includes(currentRoomClean));
    const targetGroup = PHYSICAL_ROOM_GROUPS.find(g => g.rooms.includes(targetRoomClean));

    // Si NO es admin y el destino es de otra categoría/tipo de habitación, bloquear
    if (userRole !== 'admin' && currentGroup && targetGroup && currentGroup.category !== targetGroup.category) {
      alert(`⚠️ El personal de recepción solo puede reasignar a habitaciones del mismo tipo (${currentGroup.category}).`);
      return;
    }

    const oldPVal = Number(selectedReserva.price_estimate || selectedReserva.price || 0);
    const oldP = oldPVal.toLocaleString('es-MX');

    const resNights = Math.max(1, selectedReserva.nights || (selectedReserva.check_in && selectedReserva.check_out ? Math.round((new Date(selectedReserva.check_out + 'T12:00:00').getTime() - new Date(selectedReserva.check_in + 'T12:00:00').getTime()) / (1000 * 60 * 60 * 24)) : 1));
    const finalPrice = isCategoryChanged && reassignedPrice !== '' 
      ? Number(reassignedPrice) 
      : (isCategoryChanged && reassignedDailyRate !== '' ? Math.round(Number(reassignedDailyRate) * resNights) : oldPVal);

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
          ...(isOtaRes ? {} : { price: finalPrice })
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
              text: `${selectedReserva.guest_name} ${selectedReserva.num_adult || 1}/${selectedReserva.num_child || 0} (ID: ${selectedReserva.id}) de la Habitación ${selectedReserva.room || 'Sin asignar'} - Reasignó la habitación a ${targetRoomName}.${data.recalculated_price ? ` Precio actualizado: $${data.old_price} → $${data.recalculated_price}` : ''}`,
              reasignacion: {
                bookingId: selectedReserva.id,
                guestName: selectedReserva.guest_name,
                fromRoom: selectedReserva.room || 'Sin asignar',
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

      setIsReassigning(false);
      setTargetRoomName('');
      
      const updatedRoomName = data.room_name || `Habitación ${targetRoomName}`;

      // Notificar resultado final
      const newPrice = data.recalculated_price;
      if (newPrice && data.old_price && newPrice !== data.old_price) {
        alert(`✅ Habitación reasignada exitosamente a la ${targetRoomName}.\n\n💰 Tarifa actualizada automáticamente:\n   Precio anterior: MX$${Number(data.old_price).toLocaleString('es-MX')}\n   Nuevo precio: MX$${Number(newPrice).toLocaleString('es-MX')}`);
      } else {
        alert(`✅ Habitación reasignada exitosamente a la ${targetRoomName}.`);
      }

      setSelectedReserva((prev: any) => ({
        ...prev,
        room: updatedRoomName,
        ...(newPrice !== undefined ? {
          price_estimate: newPrice,
          balance: Math.max(0, newPrice - Number(prev?.deposit || 0))
        } : {})
      }));
      setReservas(prev => prev.map(r => {
        if (String(r.id) !== String(selectedReserva.id)) return r;
        return {
          ...r,
          room: updatedRoomName,
          room_name: updatedRoomName,
          ...(newPrice !== undefined ? {
            price_estimate: newPrice,
            balance: Math.max(0, newPrice - Number(r.deposit || 0))
          } : {})
        };
      }));
      
      // Retrasar consulta de Beds24 para dar tiempo a que se propague el cambio
      setTimeout(() => {
        fetchData(true);
      }, 3000);
    } catch (err: any) {
      console.error(err);
      alert(`❌ Error al reasignar habitación:\n\n${err.message}`);
    } finally {
      setReassignLoading(false);
    }
  };
  const [dniPreview, setDniPreview] = useState<string | null>(null);
  const [dniFile, setDniFile] = useState<File | null>(null);
  const [uploadedDniUrl, setUploadedDniUrl] = useState<string | null>(null);
  const [dniUploadLoading, setDniUploadLoading] = useState<boolean>(false);
  const [voucherPreview, setVoucherPreview] = useState<string | null>(null);
  const [voucherFile, setVoucherFile] = useState<File | null>(null);
  const [uploadedVoucherUrl, setUploadedVoucherUrl] = useState<string | null>(null);
  const [voucherUploadLoading, setVoucherUploadLoading] = useState<boolean>(false);
  const [checkInSummaryModal, setCheckInSummaryModal] = useState<{ show: boolean; text: string; reservationTitle: string; copied: boolean } | null>(null);
  const [zoomImage, setZoomImage] = useState<string | null>(null);

  useEffect(() => {
    if (showCheckInModal && selectedReserva) {
      const userRole = getRole();
      const isFuture = selectedReserva.check_in && selectedReserva.check_in > todayStr;
      if (uploadedDniUrl) {
        setDniPreview(uploadedDniUrl);
      } else if (selectedReserva.dni_image && !(userRole === 'recepcion' && isFuture)) {
        setDniPreview(selectedReserva.dni_image);
        setUploadedDniUrl(selectedReserva.dni_image);
      } else {
        setDniPreview(null);
        setUploadedDniUrl(null);

        // Auto-detección proactiva: Si el huésped ya estuvo antes y tiene DNI en la nube, recuperarlo
        const guestName = selectedReserva.guest_name?.trim();
        if (guestName && guestName !== 'Huésped' && selectedReserva.id !== 'walkin') {
          const fetchPastDni = async () => {
            try {
              const { data: pastCheckin } = await supabase
                .from('checkins')
                .select('document_url')
                .eq('guest_name', guestName)
                .not('document_url', 'is', null)
                .order('created_at', { ascending: false })
                .limit(1)
                .maybeSingle();

              if (pastCheckin?.document_url) {
                setDniPreview(pastCheckin.document_url);
                setUploadedDniUrl(pastCheckin.document_url);
                setSelectedReserva(prev => prev ? { ...prev, dni_image: pastCheckin.document_url } : null);
              }
            } catch (err: any) {
              console.warn('Búsqueda DNI previo falló:', err);
            }
          };
          fetchPastDni();
        }
      }
    }
  }, [showCheckInModal, selectedReserva?.id]);
  const [paymentMode, setPaymentMode] = useState<'efectivo' | 'tarjeta' | 'transferencia' | null>(null);
  const [paymentAmount, setPaymentAmount] = useState('');
  const [paymentDescription, setPaymentDescription] = useState('');
  const ENVELOPES = Array.from({ length: 99 }, (_, i) => `S${String(i + 1).padStart(2, '0')}`);
  const [selectedAccountId, setSelectedAccountId] = useState<string>('');
  const [selectedEnvelope, setSelectedEnvelope] = useState<string>('');
  const [checkInNotes, setCheckInNotes] = useState('');
  const [payGroupConsolidated, setPayGroupConsolidated] = useState(true);
  const [isSplitPayment, setIsSplitPayment] = useState(false);
  const [paymentMode2, setPaymentMode2] = useState<'efectivo' | 'tarjeta' | 'transferencia' | null>(null);
  const [paymentAmount2, setPaymentAmount2] = useState('');
  const [selectedAccountId2, setSelectedAccountId2] = useState<string>('');
  const [selectedEnvelope2, setSelectedEnvelope2] = useState<string>('');
  const [paymentDescription2, setPaymentDescription2] = useState('');
  const [isPriceUnlocked, setIsPriceUnlocked] = useState(false);
  const [isDailyRateEdited, setIsDailyRateEdited] = useState(false);
  const [pinInput, setPinInput] = useState('');
  const [showPinModal, setShowPinModal] = useState(false);
  const [typedNights, setTypedNights] = useState<string>('');

  useEffect(() => {
    if (selectedReserva?.check_in && selectedReserva?.check_out) {
      setTypedNights(String(getNightsBetweenDates(selectedReserva.check_in, selectedReserva.check_out)));
    } else {
      setTypedNights('');
    }
  }, [selectedReserva?.check_in, selectedReserva?.check_out]);

  // Buscar reservas del mismo grupo
  const siblingBookings = useMemo(() => {
    if (!selectedReserva || selectedReserva.id === 'walkin') return [];
    return reservas.filter(r => {
      if (r.checked_in || r.checked_out) return false;
      return areBookingsInSameGroup(selectedReserva, r);
    });
  }, [selectedReserva, reservas]);

  const groupBookings = useMemo(() => {
    if (!selectedReserva) return [];
    return [selectedReserva, ...siblingBookings];
  }, [selectedReserva, siblingBookings]);

  // Inicializar notas editables y mapa de huéspedes del grupo al abrir el modal de check-in
  useEffect(() => {
    if (selectedReserva) {
      setCheckInNotes(selectedReserva.notes || '');
      
      const initialMap: Record<string, { adults: number; children: number }> = {};
      initialMap[String(selectedReserva.id)] = {
        adults: Number(selectedReserva.num_adult || 1),
        children: Number(selectedReserva.num_child || 0)
      };
      
      siblingBookings.forEach(sib => {
        initialMap[String(sib.id)] = {
          adults: Number(sib.num_adult || 1),
          children: Number(sib.num_child || 0)
        };
      });
      setGroupGuestsMap(initialMap);
    }
  }, [selectedReserva?.id, siblingBookings]);

  const isOtaRoom = (r: Reserva) => ['Airbnb', 'Booking.com'].includes(r.channel || '');

  const directGroupBookings = useMemo(() => {
    return groupBookings.filter(r => !isOtaRoom(r));
  }, [groupBookings]);

  const directGroupTotalBalance = useMemo(() => {
    return directGroupBookings.reduce((sum, r) => {
      const isOta = !!(r.channel && CHANNEL_COLLECT_OTAS.some(c => (r.channel || '').toLowerCase().includes(c)));
      const isCheckedIn = r.checked_in === true;
      if (isOta || isCheckedIn) return sum;

      const isCurrentSelected = String(r.id) === String(selectedReserva?.id);
      const priceVal = (isCurrentSelected && editedPrice !== '')
        ? Number(editedPrice)
        : Number(r.price_estimate || r.price || 0);
      const depVal = (isCurrentSelected && editedDeposit !== '')
        ? Number(editedDeposit)
        : Number(r.deposit || 0);

      const bal = Math.max(0, priceVal - depVal);
      return sum + bal;
    }, 0);
  }, [directGroupBookings, selectedReserva?.id, editedPrice, editedDeposit]);

  // Modal Mtto
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ type: 'mantenimiento', room: 'General', description: '' });
  const [submitting, setSubmitting] = useState(false);
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [photoBase64, setPhotoBase64] = useState<string | null>(null);

  // Estados del Grid Físico de Habitaciones
  const [roomStatuses, setRoomStatuses] = useState<any[]>([]);
  const [selectedRoomForStatus, setSelectedRoomForStatus] = useState<any | null>(null);
  const [showRoomStatusModal, setShowRoomStatusModal] = useState(false);
  const [statusUpdating, setStatusUpdating] = useState(false);

  // Availability check for Walk-In
  const [roomInventory, setRoomInventory] = useState<any[]>([]);
  const [checkingAvail, setCheckingAvail] = useState(false);

  const { walkinMaxCapacity, walkinBaseCapacity } = useMemo(() => {
    if (!selectedReserva || selectedReserva.id !== 'walkin') return { walkinMaxCapacity: 0, walkinBaseCapacity: 0 };
    const group = selectedReserva.groupRooms && selectedReserva.groupRooms.length > 0
      ? selectedReserva.groupRooms
      : [{ roomId: selectedReserva.room, unitId: selectedReserva.unit_id || '', name: getUnitNumberFromInventory(selectedReserva.room, selectedReserva.unit_id || '', roomInventory) }];
    
    let totalMax = 0;
    let totalBase = 0;
    group.forEach((rm: any) => {
      if (!rm.roomId && !rm.room) return;
      const cap = getCapacityRules(rm.roomId || rm.room, capacitySettings || undefined);
      totalMax += cap.max;
      totalBase += cap.base;
    });
    return { walkinMaxCapacity: totalMax, walkinBaseCapacity: totalBase };
  }, [selectedReserva?.groupRooms, selectedReserva?.room, selectedReserva?.unit_id, roomInventory, capacitySettings]);

  const fileCameraRef = useRef<HTMLInputElement>(null);
  const fileGalleryRef = useRef<HTMLInputElement>(null);
  const fileVoucherCameraRef = useRef<HTMLInputElement>(null);
  const fileVoucherGalleryRef = useRef<HTMLInputElement>(null);
  const [showCameraModal, setShowCameraModal] = useState(false);
  const mttoPhotoRef = useRef<HTMLInputElement>(null);

  const handleMttoImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const b64 = await compressImage(file);
    setPhotoFile(file);
    setPhotoBase64(b64);
  };

  const handleUpdateRoomStatus = async (newStatus: string) => {
    if (!selectedRoomForStatus) return;
    setStatusUpdating(true);
    
    const emp = getOperatorForLog();
    const operatorName = emp ? `${emp.full_name} (${emp.employee_num})` : 'Recepción';

    try {
      const res = await fetch('/api/room-status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          room_number: selectedRoomForStatus.room_number,
          status: newStatus,
          updated_by: operatorName
        }),
      });
      const json = await res.json();
      if (json.success) {
        // Registrar log de auditoría
        const prevDbStatus = selectedRoomForStatus.status || '';
        let logDetails = `Cambió el estado de Habitación ${selectedRoomForStatus.room_number} a '${newStatus}' desde Recepción`;
        if (newStatus === 'limpieza_profunda') {
          logDetails = `Forzó limpieza forzada en Habitación ${selectedRoomForStatus.room_number} · Reportado por ${operatorName}`;
        } else if (newStatus === 'disponible' && prevDbStatus === 'limpieza_profunda') {
          logDetails = `Finalizó limpieza forzada en Habitación ${selectedRoomForStatus.room_number} · Reportado por ${operatorName}`;
        }

        if (emp) {
          await fetch('/api/employee-logs', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              employee_num: emp.employee_num,
              employee_name: emp.full_name,
              department: emp.department,
              module: 'recepcion',
              action: 'change_room_status',
              room: selectedRoomForStatus.room_number,
              details: logDetails
            })
          });
        }
        fetchData(true);
        setShowRoomStatusModal(false);
      } else {
        alert('Error al actualizar el estado: ' + json.error);
      }
    } catch (err) {
      console.error(err);
      alert('Error de conexión');
    } finally {
      setStatusUpdating(false);
    }
  };

  // Lock body scroll and hide BottomNav when any modal is open
  useEffect(() => {
    const isAnyModalOpen = showCheckInModal || showForm || showEmployeeModal || showPinModal;
    if (isAnyModalOpen) {
      document.body.classList.add('overflow-hidden', 'panel-open');
    } else {
      document.body.classList.remove('overflow-hidden', 'panel-open');
    }
    return () => {
      document.body.classList.remove('overflow-hidden', 'panel-open');
    };
  }, [showCheckInModal, showForm, showEmployeeModal, showPinModal]);

  useEffect(() => {
    if (!todayStr) return; // Esperar a que todayStr se inicialice en el cliente
    
    // Interceptar URL para Walk-in desde el Calendario o Widget
    const isWalkin = searchParams.get('walkin');
    const walkinRoom = searchParams.get('room');
    const walkinUnit = searchParams.get('unit');
    const walkinDate = searchParams.get('date');

    if (isWalkin) {
      const targetRoom = walkinRoom || '';
      let targetDate = walkinDate || todayStr;
      if (targetDate > todayStr) {
        alert("Un Walk-In no puede tener fecha de check-in futura. La fecha se ha ajustado al día de hoy.");
        targetDate = todayStr;
      }
      const nextDay = getNextDayStr(targetDate);
      setRoomInventory([]);
      const targetUnit = walkinUnit || '';
      const initialGroup = targetRoom && targetUnit ? [{
        roomId: targetRoom,
        unitId: targetUnit,
        name: getUnitNumberFromInventory(targetRoom, targetUnit, [])
      }] : [];
      setSelectedReserva({
        id: 'walkin',
        room: targetRoom,
        unit_id: targetUnit || undefined,
        groupRooms: initialGroup,
        check_in: targetDate,
        check_out: nextDay,
        guest_name: '',
        guest_phone: '',
        num_adult: 1,
        num_child: 0,
        notes: '',
        extra_guest_surcharge: ''
      });
      setShowCheckInModal(true);
      fetchAvailability(targetDate, nextDay);

      // Limpiar URL
      router.replace('/recepcion');
    }
  }, [searchParams, todayStr]);

  // Interceptar URL para Check-in / Check-out automáticos desde Admin Dashboard
  // Interceptar URL para Check-in / Check-out automáticos desde Admin Dashboard (robusto a replaceState)
  useEffect(() => {
    if (reservas.length === 0) return;
    if (typeof window === 'undefined') return;

    const params = new URLSearchParams(window.location.search);
    const paramCheckin = params.get('checkin');
    const paramCheckout = params.get('checkout');

    if (paramCheckin) {
      const match = reservas.find(r => String(r.id) === String(paramCheckin));
      if (match && !match.checked_in) {
        setSelectedReserva(match);
        setShowCheckInModal(true);
      }
    } else if (paramCheckout) {
      const match = reservas.find(r => String(r.id) === String(paramCheckout));
      if (match && !match.checked_out) {
        runWithSignature('checkout', (reserva) => processCheckOut(reserva), match);
      }
      router.replace('/recepcion');
    }
  }, [searchParams, reservas]);

  // Sincronizar el parámetro de la URL de recepción con el estado del modal de check-in activo
  useEffect(() => {
    if (typeof window !== 'undefined') {
      if (selectedReserva && showCheckInModal && selectedReserva.id !== 'walkin') {
        window.history.replaceState(null, '', `/recepcion?checkin=${selectedReserva.id}`);
      } else {
        // Solo limpiar el parámetro si ya se cargaron las reservas (evita race condition en mount)
        if (reservas.length > 0) {
          const params = new URLSearchParams(window.location.search);
          if (params.has('checkin')) {
            window.history.replaceState(null, '', '/recepcion');
          }
        }
      }
    }
  }, [selectedReserva, showCheckInModal, reservas.length]);

  const distributeGuestsInRooms = (rooms: any[], numAdults: number, numChildren: number) => {
    let adultsLeft = Math.max(0, numAdults);
    let childrenLeft = Math.max(0, numChildren);
    
    const roomsWithCap = rooms.map(rm => {
      const cap = getCapacityRules(rm.roomId || rm.room, capacitySettings || undefined);
      return {
        roomId: rm.roomId || rm.room,
        unitId: rm.unitId || rm.unit_id || '',
        name: rm.name || 'Habitación',
        max: cap.max,
        base: cap.base,
        adults: 0,
        children: 0
      };
    });
    
    // Paso 1: Cada habitación seleccionada requiere al menos 1 adulto si hay adultos disponibles
    roomsWithCap.forEach(r => {
      if (adultsLeft > 0) {
        r.adults = 1;
        adultsLeft--;
      }
    });
    
    // Paso 2: Distribuir adultos hasta el límite BASE de cada habitación
    for (let r of roomsWithCap) {
      const currentTotal = r.adults + r.children;
      const spaceToBase = r.base - currentTotal;
      if (spaceToBase > 0 && adultsLeft > 0) {
        const toAdd = Math.min(spaceToBase, adultsLeft);
        r.adults += toAdd;
        adultsLeft -= toAdd;
      }
    }
    
    // Paso 3: Distribuir niños hasta el límite BASE de cada habitación
    for (let r of roomsWithCap) {
      const currentTotal = r.adults + r.children;
      const spaceToBase = r.base - currentTotal;
      if (spaceToBase > 0 && childrenLeft > 0) {
        const toAdd = Math.min(spaceToBase, childrenLeft);
        r.children += toAdd;
        childrenLeft -= toAdd;
      }
    }
    
    // Paso 4: Si todavía quedan adultos, distribuirlos hasta el límite MAX de cada habitación
    for (let r of roomsWithCap) {
      const currentTotal = r.adults + r.children;
      const spaceToMax = r.max - currentTotal;
      if (spaceToMax > 0 && adultsLeft > 0) {
        const toAdd = Math.min(spaceToMax, adultsLeft);
        r.adults += toAdd;
        adultsLeft -= toAdd;
      }
    }
    
    // Paso 5: Si todavía quedan niños, distribuirlos hasta el límite MAX de cada habitación
    for (let r of roomsWithCap) {
      const currentTotal = r.adults + r.children;
      const spaceToMax = r.max - currentTotal;
      if (spaceToMax > 0 && childrenLeft > 0) {
        const toAdd = Math.min(spaceToMax, childrenLeft);
        r.children += toAdd;
        childrenLeft -= toAdd;
      }
    }
    
    // Paso 6: Si quedan excedentes por sobrecupo, sumarlos a la última habitación
    if (adultsLeft > 0 && roomsWithCap.length > 0) {
      roomsWithCap[roomsWithCap.length - 1].adults += adultsLeft;
    }
    if (childrenLeft > 0 && roomsWithCap.length > 0) {
      roomsWithCap[roomsWithCap.length - 1].children += childrenLeft;
    }
    
    return roomsWithCap;
  };

  const calculateWalkinPrices = (res: Reserva) => {
    // Sin habitación elegida no hay nada que cotizar (si no, se calculaba una habitación vacía con el precio de relleno)
    const hasRoomSelected = (res.groupRooms && res.groupRooms.length > 0) || !!res.unit_id;
    if (!res.check_in || !res.check_out || !hasRoomSelected) {
      return { totalStay: 0, roomDetails: [], suggestedDailyRate: 0 };
    }
    const diffTime = Math.abs(new Date(res.check_out).getTime() - new Date(res.check_in).getTime());
    const computedNights = Math.ceil(diffTime / (1000 * 60 * 60 * 24)) || 1;
    
    const group = res.groupRooms && res.groupRooms.length > 0
      ? res.groupRooms
      : [{ roomId: res.room, unitId: res.unit_id || '', name: getUnitNumberFromInventory(res.room, res.unit_id || '', roomInventory) }];
    
    const distributedGuests = distributeGuestsInRooms(group, Number(res.num_adult || 1), Number(res.num_child || 0));

    let totalExtraGuests = 0;
    const roomExtraGuestsList = group.map((rm, index) => {
      const dist = distributedGuests[index] || { adults: 1, children: 0 };
      const numGuests = dist.adults + dist.children;
      const capRules = getCapacityRules(rm.roomId, capacitySettings || undefined);
      const extraGuests = Math.max(0, numGuests - capRules.base);
      totalExtraGuests += extraGuests;
      return { roomId: rm.roomId, unitId: rm.unitId || '', extraGuests };
    });

    const extraGuestPrice = capacitySettings?.extra_guest_price !== undefined ? Number(capacitySettings.extra_guest_price) : 500;
    const defaultSurchargeTotal = totalExtraGuests * extraGuestPrice;
    const activeSurchargeTotal = res.extra_guest_surcharge !== '' && res.extra_guest_surcharge !== undefined
      ? (Number(res.extra_guest_surcharge) || 0)
      : defaultSurchargeTotal;

    let totalStay = 0;
    let sumSuggestedRates = 0;

    const roomDetails = group.map((rm, index) => {
      const dist = distributedGuests[index] || { adults: 1, children: 0 };
      const numGuests = dist.adults + dist.children;
      
      const roomExtraObj = roomExtraGuestsList.find(x => x.roomId === rm.roomId && x.unitId === (rm.unitId || ''));
      const extraGuests = roomExtraObj ? roomExtraObj.extraGuests : 0;
      
      let surchargePerNight = 0;
      if (totalExtraGuests > 0) {
        surchargePerNight = (extraGuests / totalExtraGuests) * activeSurchargeTotal;
      } else if (activeSurchargeTotal > 0 && group.length > 0) {
        surchargePerNight = activeSurchargeTotal / group.length;
      }

      // Buscar tarifa dinámica en roomInventory
      const roomGroup = roomInventory.find(g => g.roomId === rm.roomId);
      const unit = roomGroup?.units?.find((u: any) => u.unitId === rm.unitId);
      const dynamicPrice = (unit && unit.price !== undefined && unit.price > 0) ? unit.price : 0;
      
      let suggestedTotalRoom = 0;
      for (let i = 0; i < computedNights; i++) {
        const curr = new Date(res.check_in + 'T12:00:00');
        curr.setDate(curr.getDate() + i);
        const dateStr = curr.toISOString().split('T')[0];
        
        const specialRule = rules.find(rule => 
          rule.room_type_id === rm.roomId && 
          rule.rule_type === 'special' && 
          rule.start_date <= dateStr && 
          rule.end_date >= dateStr
        );
        
        const seasonalRule = rules.find(rule => 
          rule.room_type_id === rm.roomId && 
          rule.rule_type === 'seasonal' && 
          rule.start_date <= dateStr && 
          rule.end_date >= dateStr
        );
        
        const baseRule = rules.find(rule => 
          rule.room_type_id === rm.roomId && 
          rule.rule_type === 'base'
        );
        
        const activeDiscount = tempDiscounts.find((d: any) => 
          Array.isArray(d.rooms) && 
          d.rooms.includes(rm.roomId) && 
          dateStr >= d.from && 
          dateStr <= d.to
        );

        let priceUsed = 0;
        if (specialRule) {
          priceUsed = Number(specialRule.price);
        } else if (activeDiscount) {
          priceUsed = Number(activeDiscount.priceRaw);
        } else if (dynamicPrice > 0) {
          priceUsed = dynamicPrice;
        } else if (seasonalRule) {
          priceUsed = Number(seasonalRule.price);
        } else {
          const fallbackSeason = getSeason(dateStr, seasonRanges);
          const parentRoom = getParentMapping(rm.roomId, rm.unitId);
          const dbSeasonRule = rules.find((r: any) => 
            r.room_type_id === rm.roomId && 
            r.rule_type === 'seasonal' && 
            (
              (fallbackSeason === 'alta' && r.name.toLowerCase().includes('alta') && !r.name.toLowerCase().includes('media')) ||
              (fallbackSeason === 'media_alta' && r.name.toLowerCase().includes('media-alta')) ||
              (fallbackSeason === 'media' && r.name.toLowerCase().includes('media') && !r.name.toLowerCase().includes('alta')) ||
              (fallbackSeason === 'baja' && r.name.toLowerCase().includes('baja'))
            )
          );

          if (dbSeasonRule) {
            priceUsed = Number(dbSeasonRule.price);
          } else if (baseRule && fallbackSeason === 'baja') {
            priceUsed = Number(baseRule.price);
          } else {
            priceUsed = PRICES[parentRoom.roomId]?.[fallbackSeason] || 2000;
          }
        }
        
        let discountMult = 1.0;
        if (computedNights >= 30) discountMult = 0.60;
        else if (computedNights >= 15) discountMult = 0.75;
        else if (computedNights >= 7) discountMult = 0.85;

        const nightBase = Math.round(priceUsed * discountMult * 100) / 100;
        const nightWithChannel = Math.round(nightBase * 1.0 * 100) / 100;
        const nightTax = Math.round(nightWithChannel * 0.19 * 100) / 100;
        suggestedTotalRoom += Math.round(nightWithChannel + nightTax) + surchargePerNight;
      }
      
      const suggestedDailyRate = computedNights > 0 ? Math.round(suggestedTotalRoom / computedNights) : 0;
      sumSuggestedRates += suggestedDailyRate;

      // Detectar si el usuario modificó manualmente esta habitación específica
      const key = `${rm.roomId}_${rm.unitId || ''}`;
      const userPrice = groupRoomRates[key];
      // Sin tocar: la sugerida. Si la borran, vale 0 hasta que escriban la nueva (el check-in no se completa con tarifa vacía)
      const dailyRate = userPrice !== undefined ? (Number(userPrice) || 0) : suggestedDailyRate;
      const roomTotal = dailyRate * computedNights;
      
      totalStay += roomTotal;
      
      return {
        roomId: rm.roomId,
        unitId: rm.unitId || '',
        name: rm.name || 'Habitación',
        suggestedDailyRate,
        dailyRate,
        roomTotal,
        adults: dist.adults,
        children: dist.children
      };
    });
    
    const suggestedDailyRate = group.length > 0 ? Math.round(sumSuggestedRates / group.length) : 0;
    
    return {
      totalStay,
      roomDetails,
      suggestedDailyRate
    };
  };

  const suggestedWalkinDailyRate = useMemo(() => {
    if (!selectedReserva || selectedReserva.id !== 'walkin') return 0;
    const { suggestedDailyRate } = calculateWalkinPrices(selectedReserva);
    return suggestedDailyRate;
  }, [
    selectedReserva?.room,
    selectedReserva?.groupRooms,
    selectedReserva?.check_in,
    selectedReserva?.check_out,
    selectedReserva?.num_adult,
    selectedReserva?.num_child,
    selectedReserva?.extra_guest_surcharge,
    rules,
    groupRoomRates
  ]);

  // Recalcular precio estimado en base a la edición manual o automática
  useEffect(() => {
    if (selectedReserva?.id !== 'walkin' || !selectedReserva.check_in || !selectedReserva.check_out) return;

    const { totalStay } = calculateWalkinPrices(selectedReserva);
    
    setSelectedReserva(prev => {
      if (!prev) return null;
      if (prev.price_estimate === totalStay) return prev;
      return {
        ...prev,
        price_estimate: totalStay
      };
    });
  }, [
    selectedReserva?.room,
    selectedReserva?.groupRooms,
    selectedReserva?.check_in,
    selectedReserva?.check_out,
    selectedReserva?.num_adult,
    selectedReserva?.num_child,
    selectedReserva?.extra_guest_surcharge,
    rules,
    groupRoomRates
  ]);

  // Resetear ediciones manuales cuando cambien las habitaciones seleccionadas
  useEffect(() => {
    setIsDailyRateEdited(false);
    setIsPriceUnlocked(false);
  }, [selectedReserva?.room, selectedReserva?.unit_id, selectedReserva?.groupRooms]);

  useEffect(() => {
    if (!paymentMode) {
      setSelectedAccountId('');
    } else {
      const isUSD = (selectedReserva?.guest_name || '').toUpperCase().includes('(US DOLLARS)');
      const compatible = accounts.filter(acc => {
        const name = acc.name.trim().toUpperCase();
        if (paymentMode === 'efectivo') {
          if (isUSD) {
            const isUSDAcc = acc.currency?.toUpperCase() === 'USD';
            return name === 'EFE USD' || (isUSDAcc && (name.includes('EFE') || name.includes('CASH')));
          }
          return name === 'EFECTIVO' || name === 'EFE PEND' || name === 'EFE HUX' || name === 'EFE TRC';
        }
        if (paymentMode === 'tarjeta') {
          return name === 'HSBC FISCAL' || name === 'MERCADO PAGO';
        }
        if (paymentMode === 'transferencia') {
          return acc.group_type === 'BANCOS' || acc.group_type === 'EXTRANJERO';
        }
        return false;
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
    }
  }, [paymentMode, accounts, selectedReserva?.guest_name]);

  useEffect(() => {
    if (!paymentMode2) {
      setSelectedAccountId2('');
    } else {
      const compatible = accounts.filter(acc => {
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
      });
      if (compatible.length > 0) {
        setSelectedAccountId2(compatible[0].id);
      } else {
        setSelectedAccountId2('');
      }
    }
  }, [paymentMode2, accounts]);

  const checkInModalInitializedRef = useRef<string | null>(null);

  useEffect(() => {
    if (!showCheckInModal) {
      checkInModalInitializedRef.current = null;
      return;
    }

    if (showCheckInModal && selectedReserva && selectedReserva.id !== 'walkin') {
      const isUSD = (selectedReserva.guest_name || '').toUpperCase().includes('(US DOLLARS)');
      if (isUSD) {
        setPaymentMode('efectivo');
        setIsSplitPayment(false);
      }
      const isGroupReservation = siblingBookings.length > 0;
      const isConsolidatedActive = isGroupReservation && payGroupConsolidated;

      const modalKey = `${selectedReserva.id}-${isConsolidatedActive}`;
      if (checkInModalInitializedRef.current !== modalKey) {
        checkInModalInitializedRef.current = modalKey;
        if (isConsolidatedActive) {
          if (directGroupTotalBalance > 0) {
            setPaymentAmount(directGroupTotalBalance.toString());
          } else {
            setPaymentAmount('');
          }
        } else {
          const currentTotal = Number(editedPrice !== '' ? editedPrice : (selectedReserva.price_estimate || selectedReserva.price || 0));
          const currentDep = Number(editedDeposit !== '' ? editedDeposit : (selectedReserva.deposit || 0));
          const balanceVal = Math.max(0, currentTotal - currentDep);
          
          if (balanceVal > 0) {
            setPaymentAmount(balanceVal.toString());
          } else {
            setPaymentAmount('');
          }
        }
      }
    }
  }, [showCheckInModal, selectedReserva?.id, payGroupConsolidated, directGroupTotalBalance, selectedReserva?.guest_name, siblingBookings.length, editedPrice, editedDeposit]);

  useEffect(() => {
    if (selectedReserva && selectedReserva.id === 'walkin') {
      const { totalStay } = calculateWalkinPrices(selectedReserva);
      if (isSplitPayment) {
        setPaymentAmount(String(Math.ceil(totalStay / 2)));
        setPaymentAmount2(String(Math.floor(totalStay / 2)));
      } else {
        setPaymentAmount(totalStay.toString());
      }
    }
  }, [
    selectedReserva?.room,
    selectedReserva?.groupRooms,
    selectedReserva?.check_in,
    selectedReserva?.check_out,
    selectedReserva?.num_adult,
    selectedReserva?.num_child,
    selectedReserva?.extra_guest_surcharge,
    rules,
    groupRoomRates,
    isSplitPayment
  ]);

  const handleUnlockPrice = async () => {
    if (await verifyAdminPin(pinInput)) {
      setIsPriceUnlocked(true);
      setShowPinModal(false);
      setPinInput('');
    } else {
      alert('PIN Incorrecto');
    }
  };

  const fetchAvailability = async (checkIn: string, checkOut: string) => {
    if (!checkIn || !checkOut || checkIn >= checkOut) return;
    setCheckingAvail(true);
    try {
      const res = await fetch(`/api/availability?checkIn=${checkIn}&checkOut=${checkOut}&t=` + Date.now());
      const data = await res.json();
      if (data.success && data.inventory) {
        setRoomInventory(data.inventory);
      }
    } catch (e) {
      console.error('Error checking availability:', e);
    } finally {
      setCheckingAvail(false);
    }
  };

  const fetchData = async (bypassCache = false) => {
    window.dispatchEvent(new Event('refresh-start'));
    setIsLoading(true);
    try {
      const [r, t, inv, chk, acc, rms, prc, psRes, capRes, seasonRes, discountsRes, bPricesRes] = await Promise.all([
        fetch(`/api/reservas?bypassCache=${bypassCache ? 'true' : 'false'}&t=` + Date.now()),
        fetch('/api/tasks?t=' + Date.now()),
        supabase.from('inventory').select('*').order('category').order('item_name'),
        supabase.from('checkins').select('*'),
        supabase.from('accounts').select('*').order('sort_index', { ascending: true }).order('name', { ascending: true }),
        supabase.from('room_status').select('*'),
        fetch('/api/precios?t=' + Date.now()).then(res => res.json()).catch(() => ({ success: false, data: [] })),
        supabase.from('settings').select('value').eq('key', 'pricing_unit_settings').maybeSingle(),
        supabase.from('settings').select('value').eq('key', 'capacity_settings').maybeSingle(),
        supabase.from('settings').select('value').eq('key', 'season_ranges').maybeSingle(),
        supabase.from('settings').select('value').eq('key', 'temp_discounts').maybeSingle(),
        fetch('/api/beds24-prices?t=' + Date.now()).then(res => res.json()).catch(() => null)
      ]);
      const rj = await r.json();
      const tj = await t.json();

      let checkinMap: Record<string, any> = {};
      if (chk.data) {
        chk.data.forEach(c => {
          if (c.reservation_id) {
            checkinMap[String(c.reservation_id).toLowerCase().trim()] = c;
          }
        });
      }

      if (rj.success && rj.data) {
        setReservas(prevReservas => {
          return rj.data.map((res: any) => {
            const resIdStr = String(res.id).toLowerCase().trim();
            const isChIn = checkinMap[resIdStr]?.status === 'checked_in';
            const isChOut = checkinMap[resIdStr]?.status === 'checked_out';
            const isSettled = isChIn || isChOut;

            const priceVal = Number(res.price_estimate || res.price || 0);
            const isOta = res.channel && CHANNEL_COLLECT_OTAS.some((c: string) => res.channel.toLowerCase().includes(c));
            const depositVal = isSettled 
              ? priceVal 
              : Number(res.deposit || 0);
            const balanceVal = (isOta || isSettled) ? 0 : Math.max(0, priceVal - depositVal);

            const alreadyCheckedIn = prevReservas.find(p => String(p.id).toLowerCase().trim() === resIdStr)?.checked_in;
            return {
              ...res,
              room: res.room_name || res.room || 'Sin asignar',
              checked_in: alreadyCheckedIn || isChIn,
              checked_out: isChOut,
              dni_image: checkinMap[resIdStr]?.document_url,
              deposit: depositVal,
              balance: balanceVal
            };
          });
        });
      }
      if (tj.success) setTasks(tj.data);
      if (inv.data) setInventory(inv.data);
      if (acc.data) setAccounts(acc.data);
      if (rms.data) setRoomStatuses(rms.data);
      if (prc.success && prc.data) setRules(prc.data);

      // Cargar multiplicadores de canal desde Supabase (configurados en módulo de Precios)
      if (psRes.data && psRes.data.value) {
        try {
          const parsed = typeof psRes.data.value === 'string' ? JSON.parse(psRes.data.value) : psRes.data.value;
          setPricingSettings(parsed || {});
        } catch (e) {
          console.error('Error al parsear pricing_unit_settings:', e);
        }
      }

      // Cargar configuracion de capacidades desde Supabase
      if (capRes.data && capRes.data.value) {
        try {
          const parsed = typeof capRes.data.value === 'string' ? JSON.parse(capRes.data.value) : capRes.data.value;
          setCapacitySettings(parsed || null);
        } catch (e) {
          console.error('Error al parsear capacity_settings:', e);
        }
      }

      // Cargar configuracion de temporadas desde Supabase
      if (seasonRes.data && seasonRes.data.value) {
        try {
          const parsed = typeof seasonRes.data.value === 'string' ? JSON.parse(seasonRes.data.value) : seasonRes.data.value;
          setSeasonRanges(parsed || []);
        } catch (e) {
          console.error('Error al parsear season_ranges:', e);
        }
      }

      // Cargar descuentos temporales/tarifas especiales de Supabase
      if (discountsRes && discountsRes.data && discountsRes.data.value) {
        try {
          const parsed = typeof discountsRes.data.value === 'string' ? JSON.parse(discountsRes.data.value) : discountsRes.data.value;
          setTempDiscounts(parsed || []);
        } catch (e) {
          console.error('Error al parsear temp_discounts:', e);
        }
      }

      // Guardar tarifas de Beds24
      if (bPricesRes) {
        setBeds24Prices(bPricesRes);
      }
    } catch (err) {
      console.error(err);
    } finally {
      setIsLoading(false);
      window.dispatchEvent(new Event('refresh-end'));
    }
  };

  // Sintetizador de AudioContext nativo para sonido de notificación premium
  const playPremiumNotificationSound = () => {
    try {
      const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioContextClass) return;
      
      if (!sharedAudioCtx) {
        sharedAudioCtx = new AudioContextClass();
      }
      
      const ctx = sharedAudioCtx;
      if (ctx.state === 'suspended') {
        ctx.resume();
      }
      
      const now = ctx.currentTime;
      
      // Nota 1 (C5)
      const osc1 = ctx.createOscillator();
      const gain1 = ctx.createGain();
      osc1.type = 'sine';
      osc1.frequency.setValueAtTime(523.25, now);
      osc1.frequency.exponentialRampToValueAtTime(659.25, now + 0.12);
      gain1.gain.setValueAtTime(0.12, now);
      gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
      osc1.connect(gain1);
      gain1.connect(ctx.destination);
      
      // Nota 2 (E5) con ligero retraso
      const osc2 = ctx.createOscillator();
      const gain2 = ctx.createGain();
      osc2.type = 'sine';
      osc2.frequency.setValueAtTime(659.25, now + 0.08);
      osc2.frequency.exponentialRampToValueAtTime(783.99, now + 0.22);
      gain2.gain.setValueAtTime(0.08, now + 0.08);
      gain2.gain.exponentialRampToValueAtTime(0.001, now + 0.4);
      osc2.connect(gain2);
      gain2.connect(ctx.destination);
      
      osc1.start(now);
      osc1.stop(now + 0.35);
      osc2.start(now + 0.08);
      osc2.stop(now + 0.45);
    } catch (e) {
      console.warn('AudioContext no soportado o bloqueado por el navegador:', e);
    }
  };

  // Temporizador para auto-ocultar la notificación toast en recepción
  useEffect(() => {
    if (cleanToast) {
      const timer = setTimeout(() => setCleanToast(null), 6000);
      return () => clearTimeout(timer);
    }
  }, [cleanToast]);

  const fetchDataRef = useRef(fetchData);
  fetchDataRef.current = fetchData;

  useEffect(() => {
    // Desbloquear AudioContext en la primera interacción
    const unlock = () => {
      try {
        const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
        if (AudioContextClass) {
          if (!sharedAudioCtx) {
            sharedAudioCtx = new AudioContextClass();
          }
          if (sharedAudioCtx.state === 'suspended') {
            sharedAudioCtx.resume();
          }
        }
      } catch (e) {}
      window.removeEventListener('click', unlock);
      window.removeEventListener('touchstart', unlock);
    };
    window.addEventListener('click', unlock);
    window.addEventListener('touchstart', unlock);

    fetchData();
    const iv = setInterval(() => {
      if (document.visibilityState === 'visible') {
        fetchData();
      }
    }, 45000);

    // Suscripción Realtime en Supabase para cambios de estado de cuartos
    const channel = supabaseRealtime
      .channel('room_status_changes_recepcion')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'room_status' },
        (payload) => {
          console.log('Cambio en room_status en tiempo real (Recepción):', payload);
          const updated = payload.new as any;
          if (updated && (updated.status === 'limpia' || updated.status === 'disponible')) {
            setCleanToast({
              room: updated.room_number,
              by: updated.updated_by || 'Personal'
            });
            playPremiumNotificationSound();
            fetchDataRef.current(true); // Sincronizar datos de inmediato sin recargar
          }
        }
      )
      .subscribe();

    const handleRefresh = () => {
      fetchDataRef.current(true);
    };
    window.addEventListener('refresh-data', handleRefresh);

    return () => {
      clearInterval(iv);
      supabaseRealtime.removeChannel(channel);
      window.removeEventListener('click', unlock);
      window.removeEventListener('touchstart', unlock);
      window.removeEventListener('refresh-data', handleRefresh);
    };
  }, []);

  const llegadas = useMemo(() => {
    return reservas
      .filter(r => r.check_out >= todayStr && r.check_in <= todayStr && !r.checked_in && !r.checked_out && r.status !== 'cancelled' && r.status !== 'cancelado' && r.status !== '0' && !isBlockReservation(r))
      .sort((a, b) => {
        const roomA = getUnitDisplay(a.room_name || a.room || '');
        const roomB = getUnitDisplay(b.room_name || b.room || '');
        const numA = parseInt(roomA.replace(/\D/g, ''), 10) || 9999;
        const numB = parseInt(roomB.replace(/\D/g, ''), 10) || 9999;
        return numA - numB;
      });
  }, [reservas, todayStr]);

  const todasLlegadas = useMemo(() => {
    return reservas
      .filter(r => r.status !== 'cancelled' && r.status !== 'cancelado' && r.status !== '0' && r.check_in === todayStr && !isBlockReservation(r))
      .sort((a, b) => {
        const roomA = getUnitDisplay(a.room_name || a.room || '');
        const roomB = getUnitDisplay(b.room_name || b.room || '');
        const numA = parseInt(roomA.replace(/\D/g, ''), 10) || 9999;
        const numB = parseInt(roomB.replace(/\D/g, ''), 10) || 9999;
        return numA - numB;
      });
  }, [reservas, todayStr]);

  const salidas = useMemo(() => {
    const limitStr = hotelToday(-5);
    return reservas
      .filter(r => r.check_out <= todayStr && r.check_out >= limitStr && r.checked_in && !r.checked_out && r.status !== 'cancelled' && r.status !== 'cancelado' && r.status !== '0' && !isBlockReservation(r))
      .sort((a, b) => {
        const roomA = getUnitDisplay(a.room_name || a.room || '');
        const roomB = getUnitDisplay(b.room_name || b.room || '');
        const numA = parseInt(roomA.replace(/\D/g, ''), 10) || 9999;
        const numB = parseInt(roomB.replace(/\D/g, ''), 10) || 9999;
        return numA - numB;
      });
  }, [reservas, todayStr]);

  const todasSalidas = useMemo(() => {
    return reservas
      .filter(r => r.status !== 'cancelled' && r.status !== 'cancelado' && r.status !== '0' && r.check_out === todayStr && !isBlockReservation(r))
      .sort((a, b) => {
        const roomA = getUnitDisplay(a.room_name || a.room || '');
        const roomB = getUnitDisplay(b.room_name || b.room || '');
        const numA = parseInt(roomA.replace(/\D/g, ''), 10) || 9999;
        const numB = parseInt(roomB.replace(/\D/g, ''), 10) || 9999;
        return numA - numB;
      });
  }, [reservas, todayStr]);

  const handleDniUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    
    setDniUploadLoading(true);
    try {
      const b64 = await compressImageToDataUrl(file);
      setDniPreview(b64);
      const fileName = `dni_${selectedReserva?.id || 'doc'}_${Date.now()}.jpg`;
      const compressedFile = dataUrlToFile(b64, fileName);
      setDniFile(compressedFile);

      // Subir INMEDIATAMENTE a Supabase Storage para evitar pérdidas de memoria en móviles
      const newDniUrl = await uploadImageToStorage(supabase, 'dni_images', fileName, compressedFile);
      setUploadedDniUrl(newDniUrl);
      setDniPreview(newDniUrl);

      if (selectedReserva) {
        setSelectedReserva(prev => prev ? { ...prev, dni_image: newDniUrl } : null);
        setReservas(prev => prev.map(r => String(r.id) === String(selectedReserva.id) ? { ...r, dni_image: newDniUrl } : r));

        if (selectedReserva.checked_in) {
          const cleanId = String(selectedReserva.id).toLowerCase().trim();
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
            }, { onConflict: 'reservation_id' });
          if (upsertErr) throw upsertErr;
          alert('✅ Identificación guardada con éxito.');
        }
      }
    } catch (err: any) {
      console.error('Error al procesar/subir DNI:', err);
      alert('❌ Error al procesar o guardar identificación: ' + (err?.message || 'Error de conexión'));
    } finally {
      setDniUploadLoading(false);
      if (e.target) e.target.value = '';
    }
  };

  const handleVoucherUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setVoucherUploadLoading(true);
    try {
      const b64 = await compressImageToDataUrl(file);
      setVoucherPreview(b64);
      const fileName = `voucher_${selectedReserva?.id || 'pay'}_${Date.now()}.jpg`;
      const compressedFile = dataUrlToFile(b64, fileName);
      setVoucherFile(compressedFile);

      // Subir INMEDIATAMENTE a Supabase Storage
      const newVoucherUrl = await uploadImageToStorage(supabase, 'dni_images', fileName, compressedFile);
      setUploadedVoucherUrl(newVoucherUrl);
      setVoucherPreview(newVoucherUrl);
    } catch (err: any) {
      console.error("Error al procesar voucher:", err);
      alert("❌ Error al procesar imagen del voucher: " + (err?.message || 'Error de compresión'));
    } finally {
      setVoucherUploadLoading(false);
      if (e.target) e.target.value = '';
    }
  };

  const processCapturedVoucher = async (file: File, b64: string) => {
    setVoucherPreview(b64);
    const fileName = `voucher_${selectedReserva?.id || 'pay'}_${Date.now()}.jpg`;
    const compressedFile = dataUrlToFile(b64, fileName);
    setVoucherFile(compressedFile);

    setVoucherUploadLoading(true);
    try {
      const newVoucherUrl = await uploadImageToStorage(supabase, 'dni_images', fileName, compressedFile);
      setUploadedVoucherUrl(newVoucherUrl);
      setVoucherPreview(newVoucherUrl);
    } catch (err: any) {
      console.error("Error subiendo voucher capturado:", err);
    } finally {
      setVoucherUploadLoading(false);
    }
  };

  const processCapturedDni = async (file: File, b64: string) => {
    setDniPreview(b64);
    const fileName = `dni_${selectedReserva?.id || 'doc'}_${Date.now()}.jpg`;
    const compressedFile = dataUrlToFile(b64, fileName);
    setDniFile(compressedFile);

    setDniUploadLoading(true);
    try {
      const newDniUrl = await uploadImageToStorage(supabase, 'dni_images', fileName, compressedFile);
      setUploadedDniUrl(newDniUrl);
      setDniPreview(newDniUrl);

      if (selectedReserva) {
        setSelectedReserva(prev => prev ? { ...prev, dni_image: newDniUrl } : null);
        setReservas(prev => prev.map(r => String(r.id) === String(selectedReserva.id) ? { ...r, dni_image: newDniUrl } : r));

        if (selectedReserva.checked_in) {
          const cleanId = String(selectedReserva.id).toLowerCase().trim();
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
            }, { onConflict: 'reservation_id' });
          if (upsertErr) throw upsertErr;
          alert('✅ Identificación guardada con éxito.');
        }
      }
    } catch (err: any) {
      console.error('Error al subir DNI capturado:', err);
      alert('❌ Error al guardar identificación: ' + (err?.message || 'Error de conexión'));
    } finally {
      setDniUploadLoading(false);
    }
  };

  // ── Saldo fresco del servidor ────────────────────────────────────────────────────────────────────────────────────────────
  // La reserva abierta en el check-in es una copia que se tomó al tocarla en la lista (que a su vez se refresca cada 45 s). Para no
  // mostrar "Liquidado" ni cobrar con cifras viejas, al abrir el check-in y otra vez al completarlo se pide el saldo actual al servidor.
  const [freshBalance, setFreshBalance] = useState<'idle' | 'loading' | 'ok' | 'error'>('idle');
  const [freshRetry, setFreshRetry] = useState(0);

  const fetchFreshBalances = async (ids: Array<string | number>): Promise<Record<string, any>> => {
    // live=true: las reservas de Expedia se refrescan desde Beds24 (Payments) antes de calcular el saldo
    const res = await fetch(`/api/reservas?ids=${encodeURIComponent(ids.map(String).join(','))}&live=true`, { cache: 'no-store' });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json?.success || !Array.isArray(json.data)) throw new Error('No se pudo leer el saldo');
    const map: Record<string, any> = {};
    json.data.forEach((r: any) => { map[String(r.id)] = r; });
    return map;
  };

  const freshTotals = (r: any) => ({
    price: Number(r?.price_estimate || r?.price || 0),
    deposit: Number(r?.deposit || 0)
  });

  // Aplica las cifras del servidor a la reserva abierta, a sus hermanas y a los campos editables que no haya tocado recepción
  const applyFreshBalances = (map: Record<string, any>) => {
    if (!selectedReserva) return;
    let anyChange = false;
    const mine = map[String(selectedReserva.id)];
    if (mine) {
      const f = freshTotals(mine);
      const oldPrice = Number(selectedReserva.price_estimate || selectedReserva.price || 0);
      const oldDeposit = Number(selectedReserva.deposit || 0);
      if (Math.round(f.price) !== Math.round(oldPrice) || Math.round(f.deposit) !== Math.round(oldDeposit)) anyChange = true;
      // Solo se sustituyen los campos editables si recepción no los cambió a mano
      if (editedPrice === '' || Number(editedPrice) === oldPrice) setEditedPrice(String(f.price));
      if (editedDeposit === '' || Number(editedDeposit) === oldDeposit) setEditedDeposit(String(f.deposit));
      setSelectedReserva((prev: any) => prev ? { ...prev, price_estimate: f.price, deposit: f.deposit, balance: Math.max(0, f.price - f.deposit) } : prev);
    }
    setReservas(prev => prev.map(r => {
      const m = map[String(r.id)];
      if (!m) return r;
      const f = freshTotals(m);
      if (Math.round(f.price) !== Math.round(Number(r.price_estimate || r.price || 0)) || Math.round(f.deposit) !== Math.round(Number(r.deposit || 0))) anyChange = true;
      return { ...r, price_estimate: f.price, deposit: f.deposit, balance: Math.max(0, f.price - f.deposit) };
    }));
    if (anyChange) checkInModalInitializedRef.current = null; // el "Monto a cobrar" se recalcula con las cifras nuevas
  };

  useEffect(() => {
    if (!showCheckInModal || !selectedReserva || selectedReserva.id === 'walkin') { setFreshBalance('idle'); return; }
    let cancelled = false;
    setFreshBalance('loading');
    const ids = [selectedReserva.id, ...siblingBookings.map(sb => sb.id)];
    (async () => {
      try {
        const map = await fetchFreshBalances(ids);
        if (cancelled) return;
        applyFreshBalances(map);
        setFreshBalance('ok');
      } catch (e) {
        console.warn('No se pudo verificar el saldo con el servidor:', e);
        if (!cancelled) setFreshBalance('error');
      }
    })();
    return () => { cancelled = true; };
  }, [showCheckInModal, selectedReserva?.id, freshRetry]);

  // Todo check-in debe terminar con un teléfono real guardado (OTA, directa, local o walk-in): sin él no salen las plantillas ni las claves.
  const isCheckinPhoneInvalid = (): boolean => {
    if (!selectedReserva) return true;
    const phone = selectedReserva.id === 'walkin' ? String(selectedReserva.guest_phone || '') : (editedPhone || '');
    const digits = phone.replace(/\D/g, '');
    // Sin el canal a propósito: el filtro de Booking descarta números de 10 dígitos que empiezan por 63-67, y eso incluye teléfonos reales
    // (Tijuana 664, Culiacán 667, Nueva York 646, Bay Area 650…). Aquí el número lo teclea recepción, no lo inyecta la OTA.
    return digits.length < 8 || phone.includes('@') || digits.startsWith('0000') || isDummyOrInvalidPhone(phone, selectedReserva.notes, null);
  };

  const processCheckIn = async () => {
    if (!selectedReserva) return;

    if (isCheckinPhoneInvalid()) {
      alert(`🚨 TELÉFONO OBLIGATORIO:
No se puede terminar el check-in sin el número de WhatsApp real del huésped.
Se usa para enviarle las plantillas de bienvenida, claves de acceso y portal digital.`);
      setSubmitting(false);
      return;
    }

    setSubmitting(true);

    // Antes de cobrar o registrar nada: ¿el saldo sigue siendo el que vio recepción? Si cambió (otro cobro, otra pantalla, datos viejos),
    // se actualiza la pantalla y se detiene para que se revise. Si el servidor no responde, no se bloquea el check-in.
    if (selectedReserva.id !== 'walkin') {
      try {
        const members = [selectedReserva, ...siblingBookings];
        const map = await fetchFreshBalances(members.map(m => m.id));
        const changed = members.filter(m => {
          const f = map[String(m.id)];
          if (!f) return false;
          const a = freshTotals(m), b = freshTotals(f);
          return Math.round(a.price) !== Math.round(b.price) || Math.round(a.deposit) !== Math.round(b.deposit);
        });
        if (changed.length > 0) {
          applyFreshBalances(map);
          const lines = changed.map(m => {
            const a = freshTotals(m), b = freshTotals(map[String(m.id)]);
            return `• Hab. ${m.room || m.id}: adeudo ${Math.max(0, a.price - a.deposit)} ➔ ${Math.max(0, b.price - b.deposit)}`;
          }).join('\n');
          alert(`⚠️ El saldo de esta reserva cambió mientras estaba abierta:\n${lines}\n\nLa pantalla ya se actualizó. Revisa el monto a cobrar y vuelve a pulsar "Completar Check-In".`);
          setSubmitting(false);
          return;
        }
      } catch (e) {
        console.warn('No se pudo re-verificar el saldo antes del check-in:', e);
      }
    }
    const saldoLogNote = (() => {
      if (selectedReserva.id === 'walkin') return '';
      const parts = (payGroupConsolidated && siblingBookings.length > 0 ? directGroupBookings : [selectedReserva]).map(m => freshTotals(m));
      const price = parts.reduce((s0, x) => s0 + x.price, 0), dep = parts.reduce((s0, x) => s0 + x.deposit, 0);
      return ` Saldo visto: total $${price}, anticipo $${dep}, adeudo $${Math.max(0, price - dep)}.`;
    })();

    let finalDniUrl: string | null = null;
    let finalVoucherUrl: string | null = null;

    const emp = getOperatorForLog();
    const operatorName = emp ? `${emp.full_name} (${emp.employee_num})` : 'Recepcion';

    // Prepend envelope to description whenever payment is cash
    const effectivePaymentDesc1 = paymentMode === 'efectivo' && selectedEnvelope
      ? [selectedEnvelope, paymentDescription].filter(Boolean).join(' - ')
      : paymentDescription;
    const effectivePaymentDesc2 = paymentMode2 === 'efectivo' && selectedEnvelope2
      ? [selectedEnvelope2, paymentDescription2].filter(Boolean).join(' - ')
      : paymentDescription2;

    const registerSingleDirectPayment = async (
      resId: string | number,
      roomName: string,
      mode: string,
      amount: number,
      accountId: string,
      paymentDesc: string,
      baseDesc: string,
      isGroupWalkin: boolean = false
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
      
      const { data: insertedRows, error: insertErr } = await supabase.from('finances').insert({
        type: 'ingreso',
        amount: cleanAmountNum,
        category: 'Check In',
        description: paymentDesc ? `${paymentDesc} - ${baseDesc} [Pending Sync: B24]` : `${baseDesc} [Pending Sync: B24]`,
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
          console.error("Error al registrar Process Fee USD en Finanzas:", feeErr);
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
          description: paymentDesc ? `${paymentDesc} - ${baseDesc} [Synced: B24]` : `${baseDesc} [Synced: B24]`
        }).eq('id', insertedRecordId);
      }

      if (emp && !isGroupWalkin) {
        const logDetails = usdProcessFee > 0
          ? `${selectedReserva.guest_name || 'Huésped'} ${selectedReserva.num_adult || 1}/${selectedReserva.num_child || 0} (ID: ${resId}) de la Habitación ${roomName} - Recibió cobro Check-in USD en efectivo: $${cleanAmountNum} USD + $${usdProcessFee} USD (Process Fee 5%) = Total $${totalReceived} USD (Depositado en sobre: ${selectedEnvelope || matchedAccName}).`
          : `${selectedReserva.guest_name || 'Huésped'} ${selectedReserva.num_adult || 1}/${selectedReserva.num_child || 0} (ID: ${resId}) de la Habitación ${roomName} - Recibió pago de $${cleanAmountNum} vía ${mode} (Depositado en sobre: ${matchedAccName}).`;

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

    if (selectedReserva.id === 'walkin') {
      if (paymentMode === 'efectivo' && !selectedEnvelope) {
        alert('⚠️ Por favor selecciona el número de sobre (S01 - S99) donde guardarás el efectivo.');
        setSubmitting(false);
        return;
      }
      if (isSplitPayment && paymentMode2 === 'efectivo' && !selectedEnvelope2) {
        alert('⚠️ Por favor selecciona el número de sobre (S01 - S99) para el pago 2 en efectivo.');
        setSubmitting(false);
        return;
      }

      try {
        const group = selectedReserva.groupRooms && selectedReserva.groupRooms.length > 0
          ? selectedReserva.groupRooms
          : [{ roomId: selectedReserva.room, unitId: selectedReserva.unit_id || '', name: getUnitNumberFromInventory(selectedReserva.room, selectedReserva.unit_id || '', roomInventory) }];
        
        let totalMaxCapacity = 0;
        group.forEach((rm: any) => {
          if (!rm.roomId && !rm.room) return;
          const cap = getCapacityRules(rm.roomId || rm.room, capacitySettings || undefined);
          totalMaxCapacity += cap.max;
        });

        const totalGuests = Number(selectedReserva.num_adult || 1) + Number(selectedReserva.num_child || 0);
        if (totalGuests > totalMaxCapacity) {
          alert(`⚠️ No se puede registrar la reserva porque la capacidad máxima total de las habitaciones seleccionadas es de ${totalMaxCapacity} personas. Has ingresado ${totalGuests} personas.`);
          setSubmitting(false);
          return;
        }

        const { totalStay, roomDetails } = calculateWalkinPrices(selectedReserva);

        // Precio mínimo de seguridad: todas las habitaciones se comprueban antes de subir archivos o crear ninguna reserva
        const floorError = await checkNewStayPrices(
          selectedReserva.check_in || todayStr,
          selectedReserva.check_out || todayStr,
          roomDetails.map((r: { roomId: string; roomTotal: number }) => ({ roomId: r.roomId, price: r.roomTotal }))
        );
        if (floorError) {
          alert(floorError);
          setSubmitting(false);
          return;
        }

        const totalRooms = roomDetails.length;
        const totalPayment = Number(paymentAmount || 0);
        const depositPerRoom = totalRooms > 0 ? Math.round(totalPayment / totalRooms) : 0;

        const roomNamesList = roomDetails.map(r => r.name).join(', ');

        // Resolver DNI para Walk-in
        if (uploadedDniUrl) {
          finalDniUrl = uploadedDniUrl;
        } else if (dniPreview && dniPreview.startsWith('http')) {
          finalDniUrl = dniPreview;
        } else if (dniFile || (dniPreview && dniPreview.startsWith('data:'))) {
          try {
            const fileName = `dni_walkin_group_${Date.now()}.jpg`;
            finalDniUrl = await uploadImageToStorage(supabase, 'dni_images', fileName, (dniFile || dniPreview)!);
            setUploadedDniUrl(finalDniUrl);
          } catch (dErr: any) {
            console.error('Error al subir DNI walkin:', dErr);
            alert('❌ Error al guardar identificación en la nube: ' + (dErr?.message || 'Error de conexión'));
            setSubmitting(false);
            return;
          }
        }

        // Resolver Voucher para Walk-in
        if (uploadedVoucherUrl) {
          finalVoucherUrl = uploadedVoucherUrl;
        } else if (voucherPreview && voucherPreview.startsWith('http')) {
          finalVoucherUrl = voucherPreview;
        } else if (voucherFile || (voucherPreview && voucherPreview.startsWith('data:'))) {
          try {
            const fileName = `voucher_walkin_group_${Date.now()}.jpg`;
            finalVoucherUrl = await uploadImageToStorage(supabase, 'dni_images', fileName, (voucherFile || voucherPreview)!);
            setUploadedVoucherUrl(finalVoucherUrl);
          } catch (vErr: any) {
            console.error('Error al subir voucher walk-in:', vErr);
            alert('❌ Error al guardar comprobante/voucher en la nube: ' + (vErr?.message || 'Error de conexión'));
            setSubmitting(false);
            return;
          }
        }

        const bookedBeds24Ids: string[] = [];
        const bookedReservas: any[] = [];

        for (const room of roomDetails) {
          const bgRes = await fetch('/api/reservas', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              roomId: room.roomId,
              unitId: room.unitId,
              checkIn: selectedReserva.check_in || todayStr,
              checkOut: selectedReserva.check_out || todayStr,
              guestName: selectedReserva.guest_name || 'Walk-In',
              isBlock: false,
              price: room.roomTotal,
              deposit: 0,
              phone: selectedReserva.guest_phone || '',
              numAdult: room.adults,
              numChild: room.children,
              sendWhatsApp: false,
              notes: selectedReserva.id === 'walkin'
                ? `${paymentDescription || ''}${roomDetails.length > 1 ? ` (Grupo: Habs ${roomNamesList})` : ''}`
                : `${selectedReserva.notes || ''}${roomDetails.length > 1 ? ` (Grupo: Habs ${roomNamesList})` : ''}`
            })
          });

          const resData = await bgRes.json();
          if (!bgRes.ok) {
            alert(`Error al registrar habitación ${room.name} en Beds24: ` + (resData.error || 'Error desconocido'));
            setSubmitting(false);
            return;
          }

          const beds24AssignedId = String(
            (Array.isArray(resData.data) && resData.data[0]?.new?.id)
              ? resData.data[0].new.id
              : (resData.data?.data?.[0]?.id || resData.data?.id || `b24-${Date.now()}`)
          );

          bookedBeds24Ids.push(beds24AssignedId);

          const roomNameHuman = getFriendlyRoomName(room.roomId, room.unitId, roomInventory);

          const { error: upsertErr } = await supabase.from('checkins').upsert({
            reservation_id: beds24AssignedId.toLowerCase().trim(),
            guest_name: selectedReserva.guest_name,
            room: roomNameHuman,
            check_in_date: selectedReserva.check_in || todayStr,
            check_out_date: selectedReserva.check_out || todayStr,
            status: 'checked_in',
            checked_in_by: operatorName,
            document_url: finalDniUrl || null
          }, { onConflict: 'reservation_id' });

          if (upsertErr) {
            console.error(`Supabase Walkin Upsert Error para Hab ${room.name}:`, upsertErr);
            alert(`Error al registrar check-in local en Supabase para Habitación ${room.name}: ` + upsertErr.message);
            setSubmitting(false);
            return;
          }

          bookedReservas.push({
            id: beds24AssignedId,
            guest_name: selectedReserva.guest_name,
            room: roomNameHuman,
            check_in: selectedReserva.check_in || todayStr,
            check_out: selectedReserva.check_out || todayStr,
            checked_in: true,
            dni_image: finalDniUrl || undefined
          });

          if (emp) {
            await fetch('/api/employee-logs', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                employee_num: emp.employee_num,
                employee_name: emp.full_name,
                department: emp.department,
                module: 'recepcion',
                action: 'walk_in',
                room: roomNameHuman,
                details: `${selectedReserva.guest_name || 'Huésped'} ${selectedReserva.num_adult || 1}/${selectedReserva.num_child || 0} (Grupo: ${roomNamesList}) (ID: ${beds24AssignedId}) - Registró Walk-In.`
              })
            });
          }
        }

        // Enviar plantilla de bienvenida de WhatsApp una sola vez para todo el grupo Walk-In
        if (bookedBeds24Ids.length > 0) {
          const walkinPhone = selectedReserva.phone || selectedReserva.mobile || selectedReserva.guest_phone || (selectedReserva as any).guestPhone || '';
          fetch('/api/whatsapp/send-template', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              template: 'bienvenida_checkin',
              booking: {
                ...selectedReserva,
                id: bookedBeds24Ids[0],
                guest_name: selectedReserva.guest_name || 'Huésped',
                phone: walkinPhone,
                is_checked_in: true,
                group_members: bookedBeds24Ids.map(id => ({ id }))
              }
            })
          }).catch(err => console.error("Error al enviar WhatsApp bienvenida_checkin walk-in:", err));
        }

        setReservas(prev => [...prev, ...bookedReservas]);

        if (isSplitPayment) {
          const amt1 = Number(paymentAmount) || 0;
          const amt2 = Number(paymentAmount2) || 0;
          const totalPayment = amt1 + amt2;

          if (totalPayment > 0) {
            // Actualizar saldos de cuenta de forma inmediata
            if (selectedAccountId && amt1 > 0) {
              const matchedAcc = accounts.find(a => a.id === selectedAccountId);
              if (matchedAcc) {
                const newBal = matchedAcc.balance + amt1;
                await supabase.from('accounts').update({ balance: newBal }).eq('id', selectedAccountId);
                setAccounts(prev => prev.map(a => a.id === selectedAccountId ? { ...a, balance: newBal } : a));
              }
            }
            if (selectedAccountId2 && amt2 > 0) {
              const matchedAcc2 = accounts.find(a => a.id === selectedAccountId2);
              if (matchedAcc2) {
                const newBal2 = matchedAcc2.balance + amt2;
                await supabase.from('accounts').update({ balance: newBal2 }).eq('id', selectedAccountId2);
                setAccounts(prev => prev.map(a => a.id === selectedAccountId2 ? { ...a, balance: newBal2 } : a));
              }
            }

            let syncErrors: string[] = [];

            for (let i = 0; i < bookedBeds24Ids.length; i++) {
              const bookId = bookedBeds24Ids[i];
              const roomObj = roomDetails[i];
              const splitAmount = i === bookedBeds24Ids.length - 1
                ? totalPayment - (depositPerRoom * (bookedBeds24Ids.length - 1))
                : depositPerRoom;

              const roomAmt1 = Math.round(splitAmount * (amt1 / totalPayment));
              const roomAmt2 = splitAmount - roomAmt1;

              const descPrefix = bookedBeds24Ids.length > 1
                ? `Cobro Check-in Grupo ${selectedReserva.guest_name || 'Huésped'} (ID: ${bookId}) - Hab ${roomObj.name}`
                : `${selectedReserva.guest_name || 'Huésped'} (ID: ${bookId}) - Hab ${roomObj.name}`;

              let insertedId1: string | null = null;
              let insertedId2: string | null = null;

              if (roomAmt1 > 0) {
                const baseDesc1 = `${descPrefix} (Operado por: ${operatorName}) (Parte 1/2: ${paymentMode})`;
                const { data: r1, error: err1 } = await supabase.from('finances').insert({
                  type: 'ingreso',
                  amount: roomAmt1,
                  category: 'Walk In',
                  description: effectivePaymentDesc1 ? `${effectivePaymentDesc1} - ${baseDesc1} [Pending Sync: B24]` : `${baseDesc1} [Pending Sync: B24]`,
                  payment_method: paymentMode,
                  account_id: selectedAccountId || null,
                  date: todayStr
                }).select();

                if (err1) {
                  console.error(`Error al registrar pago 1 walkin Hab ${roomObj.name}:`, err1);
                  alert(`⚠️ Error al registrar el pago 1 de Walk-in en Finanzas para Hab ${roomObj.name}: ${err1.message}`);
                } else {
                  insertedId1 = r1?.[0]?.id || null;
                }
              }

              if (roomAmt2 > 0) {
                const baseDesc2 = `${descPrefix} (Operado por: ${operatorName}) (Parte 2/2: ${paymentMode2})`;
                const { data: r2, error: err2 } = await supabase.from('finances').insert({
                  type: 'ingreso',
                  amount: roomAmt2,
                  category: 'Walk In',
                  description: effectivePaymentDesc2 ? `${effectivePaymentDesc2} - ${baseDesc2} [Pending Sync: B24]` : `${baseDesc2} [Pending Sync: B24]`,
                  payment_method: paymentMode2,
                  account_id: selectedAccountId2 || null,
                  date: todayStr
                }).select();

                if (err2) {
                  console.error(`Error al registrar pago 2 walkin Hab ${roomObj.name}:`, err2);
                  alert(`⚠️ Error al registrar el pago 2 de Walk-in en Finanzas para Hab ${roomObj.name}: ${err2.message}`);
                } else {
                  insertedId2 = r2?.[0]?.id || null;
                }
              }

              let pay1Success = false;
              let pay2Success = false;

              if (roomAmt1 > 0) {
                try {
                  const b24PayRes = await fetch('/api/reservas/payment', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      bookId: bookId,
                      amount: roomAmt1,
                      paymentMethod: paymentMode,
                      employeeNum: emp?.employee_num || null,
                      description: paymentDescription || null
                    })
                  });
                  const payData = await b24PayRes.json();
                  if (b24PayRes.ok && payData.success) {
                    pay1Success = true;
                  } else {
                    syncErrors.push(`Hab ${roomObj.name} (Pago 1): ${payData.error || 'Error desconocido'}`);
                  }
                } catch (payErr: any) {
                  syncErrors.push(`Hab ${roomObj.name} (Pago 1): ${payErr.message || payErr}`);
                }
              } else {
                pay1Success = true;
              }

              if (roomAmt2 > 0) {
                try {
                  const b24PayRes = await fetch('/api/reservas/payment', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      bookId: bookId,
                      amount: roomAmt2,
                      paymentMethod: paymentMode2,
                      employeeNum: emp?.employee_num || null,
                      description: paymentDescription2 || null
                    })
                  });
                  const payData = await b24PayRes.json();
                  if (b24PayRes.ok && payData.success) {
                    pay2Success = true;
                  } else {
                    syncErrors.push(`Hab ${roomObj.name} (Pago 2): ${payData.error || 'Error desconocido'}`);
                  }
                } catch (payErr: any) {
                  syncErrors.push(`Hab ${roomObj.name} (Pago 2): ${payErr.message || payErr}`);
                }
              } else {
                pay2Success = true;
              }

              if (pay1Success && insertedId1) {
                const baseDesc1 = `${descPrefix} (Operado por: ${operatorName}) (Parte 1/2: ${paymentMode})`;
                await supabase.from('finances').update({
                  description: effectivePaymentDesc1 ? `${effectivePaymentDesc1} - ${baseDesc1} [Synced: B24]` : `${baseDesc1} [Synced: B24]`
                }).eq('id', insertedId1);
              }

              if (pay2Success && insertedId2) {
                const baseDesc2 = `${descPrefix} (Operado por: ${operatorName}) (Parte 2/2: ${paymentMode2})`;
                await supabase.from('finances').update({
                  description: effectivePaymentDesc2 ? `${effectivePaymentDesc2} - ${baseDesc2} [Synced: B24]` : `${baseDesc2} [Synced: B24]`
                }).eq('id', insertedId2);
              }
            }

            if (syncErrors.length > 0) {
              alert(`⚠️ Sincronización Beds24 incompleta:\nEl cobro local se registró con éxito en Supabase, pero Beds24 no pudo procesar los pagos de algunas habitaciones.\nDetalles:\n${syncErrors.join('\n')}\nPodrás reintentar la conciliación desde el panel de Finanzas.`);
            }

            if (emp) {
              const matchedAccName = accounts.find(a => a.id === selectedAccountId)?.name || 'Desconocido';
              const matchedAccName2 = accounts.find(a => a.id === selectedAccountId2)?.name || 'Desconocido';
              await fetch('/api/employee-logs', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  employee_num: emp.employee_num,
                  employee_name: emp.full_name,
                  department: emp.department,
                  module: 'recepcion',
                  action: 'payment_received',
                  room: `Grupo: ${roomNamesList}`,
                  details: `${selectedReserva.guest_name || 'Huésped'} ${selectedReserva.num_adult || 1}/${selectedReserva.num_child || 0} (Grupo: ${roomNamesList}) (ID: ${bookedBeds24Ids.join(', ')}) - Recibió pago mixto: $${amt1} vía ${paymentMode} (${matchedAccName}) y $${amt2} vía ${paymentMode2} (${matchedAccName2}).`
                })
              });
            }
          }
        } else if (paymentMode && totalPayment > 0) {
          if (selectedAccountId) {
            const matchedAcc = accounts.find(a => a.id === selectedAccountId);
            if (matchedAcc) {
              const newBalance = matchedAcc.balance + totalPayment;
              await supabase.from('accounts').update({ balance: newBalance }).eq('id', selectedAccountId);
              setAccounts(prev => prev.map(a => a.id === selectedAccountId ? { ...a, balance: newBalance } : a));
            }
          }

          let syncErrors: string[] = [];

          for (let i = 0; i < bookedBeds24Ids.length; i++) {
            const bookId = bookedBeds24Ids[i];
            const roomObj = roomDetails[i];
            const splitAmount = i === bookedBeds24Ids.length - 1
              ? totalPayment - (depositPerRoom * (bookedBeds24Ids.length - 1))
              : depositPerRoom;

            const descPrefix = bookedBeds24Ids.length > 1
              ? `Cobro Check-in Grupo ${selectedReserva.guest_name || 'Huésped'} (ID: ${bookId}) - Hab ${roomObj.name}`
              : `${selectedReserva.guest_name || 'Huésped'} (ID: ${bookId}) - Hab ${roomObj.name}`;

            const baseDesc = `${descPrefix} (Operado por: ${operatorName})`;

            const { data: insertedRows, error: insertErr } = await supabase.from('finances').insert({
              type: 'ingreso',
              amount: splitAmount,
              category: 'Walk In',
              description: effectivePaymentDesc1 ? `${effectivePaymentDesc1} - ${baseDesc} [Pending Sync: B24]` : `${baseDesc} [Pending Sync: B24]`,
              payment_method: paymentMode,
              account_id: selectedAccountId || null,
              date: todayStr
            }).select();

            if (insertErr) {
              console.error(`Error al registrar ingreso walkin Hab ${roomObj.name}:`, insertErr);
              alert(`⚠️ Error al registrar el cobro en Finanzas para la Habitación ${roomObj.name}: ${insertErr.message}`);
            } else {
              const insertedRecordId = insertedRows?.[0]?.id;

              let paySuccess = false;
              try {
                const b24PayRes = await fetch('/api/reservas/payment', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    bookId: bookId,
                    amount: splitAmount,
                    paymentMethod: paymentMode,
                    employeeNum: emp?.employee_num || null,
                    description: paymentDescription || null
                  })
                });
                const payData = await b24PayRes.json();
                if (b24PayRes.ok && payData.success) {
                  paySuccess = true;
                } else {
                  syncErrors.push(`Hab ${roomObj.name}: ${payData.error || 'Error desconocido'}`);
                }
              } catch (payErr: any) {
                syncErrors.push(`Hab ${roomObj.name}: ${payErr.message || payErr}`);
              }

              if (paySuccess && insertedRecordId) {
                await supabase.from('finances').update({
                  description: effectivePaymentDesc1 ? `${effectivePaymentDesc1} - ${baseDesc} [Synced: B24]` : `${baseDesc} [Synced: B24]`
                }).eq('id', insertedRecordId);
              }
            }
          }

          if (syncErrors.length > 0) {
            alert(`⚠️ Sincronización Beds24 incompleta:\nEl cobro local se registró con éxito en Supabase, pero Beds24 no pudo procesar los pagos de algunas habitaciones.\nDetalles:\n${syncErrors.join('\n')}\nPodrás reintentar la conciliación desde el panel de Finanzas.`);
          }

          if (emp) {
            const matchedAccName = accounts.find(a => a.id === selectedAccountId)?.name || 'Desconocido';
            await fetch('/api/employee-logs', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                employee_num: emp.employee_num,
                employee_name: emp.full_name,
                department: emp.department,
                module: 'recepcion',
                action: 'payment_received',
                room: `Grupo: ${roomNamesList}`,
                details: `${selectedReserva.guest_name || 'Huésped'} ${selectedReserva.num_adult || 1}/${selectedReserva.num_child || 0} (Grupo: ${roomNamesList}) (ID: ${bookedBeds24Ids.join(', ')}) - Recibió pago total de $${totalPayment} vía ${paymentMode} (Depositado en sobre: ${matchedAccName}).`
              })
            });
          }
        }

      } catch (err: any) {
        alert('Fallo de conexión al procesar reservas de grupo en Beds24: ' + err.message);
        setSubmitting(false);
        return;
      }
    } else {
      if (paymentMode === 'efectivo' && !selectedEnvelope) {
        alert('⚠️ Por favor selecciona el número de sobre (S01 - S99) donde guardarás el efectivo.');
        setSubmitting(false);
        return;
      }
      if (isSplitPayment && paymentMode2 === 'efectivo' && !selectedEnvelope2) {
        alert('⚠️ Por favor selecciona el número de sobre (S01 - S99) para el pago 2 en efectivo.');
        setSubmitting(false);
        return;
      }

      // 1. Resolver DNI con múltiples capas de seguridad
      if (uploadedDniUrl) {
        finalDniUrl = uploadedDniUrl;
      } else if (dniPreview && dniPreview.startsWith('http')) {
        finalDniUrl = dniPreview;
      } else if (selectedReserva.dni_image && selectedReserva.dni_image.startsWith('http')) {
        finalDniUrl = selectedReserva.dni_image;
      } else if (dniFile || (dniPreview && dniPreview.startsWith('data:'))) {
        try {
          const fileName = `dni_${selectedReserva.id}_${Date.now()}.jpg`;
          finalDniUrl = await uploadImageToStorage(supabase, 'dni_images', fileName, (dniFile || dniPreview)!);
          setUploadedDniUrl(finalDniUrl);
        } catch (dErr: any) {
          console.error('Error al subir DNI reservación:', dErr);
          alert('❌ Error crítico: no se pudo guardar la identificación en la nube.\n' + (dErr?.message || 'Error de conexión') + '\n\nPor favor intenta tomar la foto de nuevo antes de completar el Check-In.');
          setSubmitting(false);
          return;
        }
      }

      // 2. Resolver Voucher con múltiples capas de seguridad
      if (uploadedVoucherUrl) {
        finalVoucherUrl = uploadedVoucherUrl;
      } else if (voucherPreview && voucherPreview.startsWith('http')) {
        finalVoucherUrl = voucherPreview;
      } else if (voucherFile || (voucherPreview && voucherPreview.startsWith('data:'))) {
        try {
          const fileName = `voucher_${selectedReserva.id}_${Date.now()}.jpg`;
          finalVoucherUrl = await uploadImageToStorage(supabase, 'dni_images', fileName, (voucherFile || voucherPreview)!);
          setUploadedVoucherUrl(finalVoucherUrl);
        } catch (vErr: any) {
          console.error('Error al subir voucher reservación:', vErr);
          const reqV = paymentMode === 'tarjeta' || paymentMode === 'transferencia' || (isSplitPayment && (paymentMode2 === 'tarjeta' || paymentMode2 === 'transferencia'));
          if (reqV) {
            alert('❌ Error crítico: no se pudo guardar el comprobante/voucher en la nube.\n' + (vErr?.message || 'Error de conexión') + '\n\nPor favor intenta tomar la foto de nuevo.');
            setSubmitting(false);
            return;
          }
        }
      }

      const isGroupReservation = siblingBookings.length > 0;
      if (payGroupConsolidated && isGroupReservation) {
        // --- PROCESO GRUPAL CONSOLIDADO ---
        const amt1 = Number(paymentAmount) || 0;
        const amt2 = Number(paymentAmount2) || 0;
        const totalPayment = isSplitPayment ? (amt1 + amt2) : Number(paymentAmount || 0);

        const sortedDirectRooms = [...directGroupBookings].filter(r => r.id !== selectedReserva.id);
        let allocatedSum = 0;
        const paymentSplits: Record<string, number> = {};

        sortedDirectRooms.forEach(r => {
          const rBal = Math.max(0, Number(r.price_estimate || r.price || 0) - Number(r.deposit || 0));
          const rShare = directGroupTotalBalance > 0 
            ? Math.round(totalPayment * (rBal / directGroupTotalBalance)) 
            : 0;
          paymentSplits[r.id] = rShare;
          allocatedSum += rShare;
        });
        paymentSplits[selectedReserva.id] = Math.max(0, totalPayment - allocatedSum);

        // Guardar teléfono actualizado en beds24_reservations y local_reservas si se ingresó durante check-in
        if (editedPhone.trim()) {
          const cleanPhone = normalizePhone(editedPhone.trim(), selectedReserva?.country2 || selectedReserva?.country);
          await supabase
            .from('beds24_reservations')
            .update({ guest_phone: cleanPhone, updated_at: new Date().toISOString() })
            .eq('id', String(selectedReserva.id));
          try {
            await supabase
              .from('local_reservas')
              .update({ phone: cleanPhone })
              .eq('id', Number(selectedReserva.id));
          } catch (_) {}
          // Una reserva de varias habitaciones llega como varias reservas (un id por habitación) pero con un solo campo de teléfono:
          // el número va a la reserva abierta y a las demás habitaciones del grupo que no tengan uno válido (nunca se pisa un teléfono real).
          const phoneTargets = groupBookings.filter(r =>
            String(r.id) === String(selectedReserva.id) ||
            isDummyOrInvalidPhone(r.guest_phone || r.phone || r.mobile, r.notes, r.channel)
          );
          let phoneSaveFailed = false;
          for (const target of phoneTargets) {
            if (!(await persistCheckinPhone(target.id, editedPhone))) phoneSaveFailed = true;
          }
          if (phoneSaveFailed) {
            alert('⚠️ El check-in se registró, pero el teléfono NO se pudo guardar en alguna de las habitaciones. Abre esa reserva y pulsa "Guardar teléfono" junto al campo del teléfono.');
          }
        }

        const sentGroupWelcomePhones = new Set<string>();
        for (const r of groupBookings) {
          // A. Guardar check-in local en Supabase
          const { error: upsertErr } = await supabase.from('checkins').upsert({
            reservation_id: String(r.id).toLowerCase().trim(),
            guest_name: r.guest_name,
            room: r.room,
            check_in_date: r.check_in,
            check_out_date: r.check_out,
            status: 'checked_in',
            checked_in_by: operatorName,
            document_url: finalDniUrl || r.dni_image || null
          }, { onConflict: 'reservation_id' });

          if (upsertErr) {
            console.error(`Supabase Checkin Error para Habitación ${r.room}:`, upsertErr);
            alert(`Error al registrar check-in local para Habitación ${r.room}: ` + upsertErr.message);
            continue;
          }

          // Enviar plantilla de bienvenida WhatsApp en segundo plano (1 sola vez por teléfono)
          const rawMemberPhone = editedPhone.trim() || r.phone || r.mobile || r.guest_phone || (r as any).guestPhone || selectedReserva?.phone || selectedReserva?.mobile || selectedReserva?.guest_phone || (selectedReserva as any)?.guestPhone || '';
          const cleanPhoneKey = rawMemberPhone.replace(/\D/g, '') || String(r.id || '');
          if (cleanPhoneKey && !sentGroupWelcomePhones.has(cleanPhoneKey)) {
            sentGroupWelcomePhones.add(cleanPhoneKey);
            fetch('/api/whatsapp/send-template', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                template: 'bienvenida_checkin',
                booking: {
                  ...r,
                  id: r.id,
                  guest_name: r.guest_name || 'Huésped',
                  phone: rawMemberPhone,
                  is_checked_in: true,
                  group_members: groupBookings.map((m: any) => ({ id: m.id }))
                }
              })
            }).catch(err => console.error(`Error al enviar WhatsApp bienvenida_checkin a ${r.guest_name}:`, err));
          }

          // B. Sincronizar notas y huéspedes si cambiaron
          const rId = String(r.id);
          const guests = groupGuestsMap[rId] || { adults: Number(r.num_adult || 1), children: Number(r.num_child || 0) };
          const notesToSync = r.id === selectedReserva.id ? checkInNotes : (r.notes || '');

          const guestsChanged = guests.adults !== Number(r.num_adult) || guests.children !== Number(r.num_child);
          const notesChanged = r.id === selectedReserva.id && checkInNotes !== (selectedReserva.notes || '');

          if (notesChanged || guestsChanged) {
            try {
              await fetch('/api/reservas', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  id: r.id,
                  // Sin 'phone': ya se guardó arriba; reenviar el anterior (vacío) lo borraría
                  numAdult: guests.adults,
                  numChild: guests.children,
                  price: r.price_estimate || 0,
                  deposit: r.deposit || 0,
                  notes: notesToSync
                })
              });
            } catch (notesErr) {
              console.error(`No se pudieron sincronizar datos de Habitación ${r.room} a Beds24:`, notesErr);
            }
          }

          // C. Registrar logs del empleado para check-in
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
                room: r.room,
                details: `${r.guest_name || 'Huésped'} ${guests.adults}/${guests.children} (ID: ${r.id}) de la Habitación ${r.room} (Grupo Consolidado) - Registró Check-In.${saldoLogNote}`
              })
            });
          }

          // D. Procesar pago
          const channel = r.channel || '';
          const isOtaAutomated = ['Airbnb', 'Booking.com'].includes(channel);

          if (isOtaAutomated) {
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

            let netRevenue = r.expected_payout || 0;
            let commission = r.host_fee || 0;
            let taxesRetained = 0;

            if (netRevenue === 0 && commission === 0) {
              const otaSplit = computeOtaSplit(
                Number(r.price_estimate || r.price || 0),
                channel,
                r.room,
                r.check_in,
                r.check_out,
                rules,
                r.num_adult || 1,
                r.num_child || 0,
                Number(r.rawDeposit || r.deposit || 0)
              );
              netRevenue = otaSplit.netRevenue;
              commission = otaSplit.commission;
              taxesRetained = otaSplit.taxesRetained || 0;
            } else {
              const totalEstimate = r.price_estimate || 0;
              taxesRetained = ['Airbnb', 'Booking.com'].includes(channel) ? Math.max(0, totalEstimate - netRevenue - commission) : 0;
            }

            const baseDesc = `${r.guest_name || 'Huésped'} (ID: ${r.id}) - Hab ${r.room} - Cobro Check-in Automático (${channel}) (Operado por: ${operatorName})`;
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
                const newBalance = await addToAccountBalance(supabase, netAcc.id, netRevenue);
                if (newBalance !== null) setAccounts(prev => prev.map(a => a.id === netAcc.id ? { ...a, balance: newBalance } : a));
              }
            }

            if (commission > 0) {
              const commDesc = `${r.guest_name || 'Huésped'} (ID: ${r.id}) - Hab ${r.room} - Comisión ${channel}`;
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
                const newCommBalance = await addToAccountBalance(supabase, commAcc.id, commission);
                if (newCommBalance !== null) setAccounts(prev => prev.map(a => a.id === commAcc.id ? { ...a, balance: newCommBalance } : a));
              }
            }

            if (taxesRetained > 0) {
              const taxAcc = accounts.find(a => (a.name || '').toUpperCase().includes('RETENCIÓN') || (a.name || '').toUpperCase().includes('RETENCION'));
              const taxDesc = `${r.guest_name || 'Huésped'} (ID: ${r.id}) - Hab ${r.room} - Retención de Impuestos ${channel}`;
              await supabase.from('finances').insert({
                type: 'gasto',
                amount: taxesRetained,
                category: 'Impuestos',
                description: taxDesc,
                payment_method: 'transferencia',
                account_id: taxAcc?.id || null,
                date: todayStr
              });

              if (taxAcc) {
                const newTaxBalance = await addToAccountBalance(supabase, taxAcc.id, taxesRetained);
                if (newTaxBalance !== null) setAccounts(prev => prev.map(a => a.id === taxAcc.id ? { ...a, balance: newTaxBalance } : a));
              }
            }

            const totalAmount = netRevenue + commission + taxesRetained;
            const isChannelCollect = channel === 'Airbnb' || (channel === 'Booking.com' && (r.deposit || 0) > 0);
            let syncedSuccess = false;
            try {
              const b24PayRes = await fetch('/api/reservas/payment', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  bookId: r.id,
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
                    room: r.room,
                    details: JSON.stringify({
                      text: `${r.guest_name || 'Huésped'} ${r.num_adult || 1}/${r.num_child || 0} (ID: ${r.id}) de la Habitación ${r.room} - Recibió pago neto OTA (${channel})`,
                      finance: {
                        type: 'ingreso',
                        amount: netRevenue,
                        category: 'Check In',
                        account: matchedAccName,
                        description: `${r.guest_name || 'Huésped'} (ID: ${r.id}) - Hab ${r.room} - Ingreso Neto OTA (${channel})`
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
                    room: r.room,
                    details: JSON.stringify({
                      text: `${r.guest_name || 'Huésped'} (ID: ${r.id}) de la Habitación ${r.room} - Egreso de Comisión OTA (${channel})`,
                      finance: {
                        type: 'gasto',
                        amount: commission,
                        category: 'Comisiones',
                        account: commAccName,
                        description: `${r.guest_name || 'Huésped'} (ID: ${r.id}) - Hab ${r.room} - Comisión Egreso OTA (${channel})`
                      }
                    })
                  })
                });
              }
            }
          } else if (isSplitPayment) {
            const splitAmt = paymentSplits[r.id] || 0;
            if (splitAmt > 0) {
              const ratio1 = amt1 / totalPayment;
              const splitAmt1 = Math.round(splitAmt * ratio1);
              const splitAmt2 = splitAmt - splitAmt1;

              if (splitAmt1 > 0) {
                const baseDesc1 = `${r.guest_name || 'Huésped'} (ID: ${r.id}) - Hab ${r.room} - Cobro Check-in Grupo (Parte 1/2: ${paymentMode}) (Operado por: ${operatorName})`;
                await registerSingleDirectPayment(
                  r.id,
                  r.room,
                  paymentMode!,
                  splitAmt1,
                  selectedAccountId,
                  effectivePaymentDesc1,
                  baseDesc1
                );
              }

              if (splitAmt2 > 0) {
                const baseDesc2 = `${r.guest_name || 'Huésped'} (ID: ${r.id}) - Hab ${r.room} - Cobro Check-in Grupo (Parte 2/2: ${paymentMode2}) (Operado por: ${operatorName})`;
                await registerSingleDirectPayment(
                  r.id,
                  r.room,
                  paymentMode2!,
                  splitAmt2,
                  selectedAccountId2,
                  effectivePaymentDesc2,
                  baseDesc2
                );
              }
            }
          } else if (paymentMode) {
            // --- RESERVA DIRECTA EN GRUPO ---
            const splitAmt = paymentSplits[r.id] || 0;
            if (splitAmt > 0) {
              const baseDesc = `${r.guest_name || 'Huésped'} (ID: ${r.id}) - Hab ${r.room} - Cobro Check-in Grupo (Operado por: ${operatorName})`;
              const otaSplit = computeOtaSplit(
                splitAmt,
                r.channel || '',
                r.room,
                r.check_in,
                r.check_out,
                rules
              );

              if (otaSplit.isOTA) {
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
                  console.error("Error al registrar ingreso neto OTA (grupo-directo):", netErr);
                  alert(`⚠️ Error al registrar el ingreso neto en Finanzas para la Habitación ${r.room}: ${netErr.message}`);
                } else {
                  const netRecordId = netRows?.[0]?.id;

                  if (selectedAccountId) {
                    const matchedAcc = accounts.find(a => a.id === selectedAccountId);
                    if (matchedAcc) {
                      const newBalance = await addToAccountBalance(supabase, matchedAcc.id, cleanNetRevenue);
                      if (newBalance !== null) setAccounts(prev => prev.map(a => a.id === selectedAccountId ? { ...a, balance: newBalance } : a));
                    }
                  }

                  const commissionAcc = accounts.find(a =>
                    (a.name || '').toUpperCase().replace(/\s+/g, ' ').includes(otaSplit.channelLabel.toUpperCase().replace('.COM', '').replace('.', '').trim())
                  );

                  if (cleanCommission > 0) {
                    const { error: commErr } = await supabase.from('finances').insert({
                      type: 'gasto',
                      amount: isNaN(cleanCommission) ? 0 : cleanCommission,
                      category: 'Comisiones',
                      description: `${r.guest_name || 'Huésped'} (ID: ${r.id}) - Hab ${r.room} - Comisión ${otaSplit.channelLabel}`,
                      payment_method: 'transferencia',
                      account_id: commissionAcc?.id || null,
                      date: safeDateStr
                    });

                    if (commErr) {
                      console.error("Error al registrar egreso comisión OTA (grupo-directo):", commErr);
                      alert(`⚠️ Error al registrar la comisión en Finanzas para la Habitación ${r.room}: ${commErr.message}`);
                    } else if (commissionAcc) {
                      const newCommBalance = await addToAccountBalance(supabase, commissionAcc.id, cleanCommission);
                      if (newCommBalance !== null) setAccounts(prev => prev.map(a => a.id === commissionAcc.id ? { ...a, balance: newCommBalance } : a));
                    }
                  }

                  // Registro contable de retención de impuestos grupal
                  const cleanTaxesRetained = Number(otaSplit.taxesRetained) || 0;
                  if (cleanTaxesRetained > 0) {
                    const taxAcc = accounts.find(a => (a.name || '').toUpperCase().includes('RETENCIÓN') || (a.name || '').toUpperCase().includes('RETENCION'));
                    const { error: taxErr } = await supabase.from('finances').insert({
                      type: 'gasto',
                      amount: cleanTaxesRetained,
                      category: 'Impuestos',
                      description: `${r.guest_name || 'Huésped'} (ID: ${r.id}) - Hab ${r.room} - Retención de Impuestos ${otaSplit.channelLabel}`,
                      payment_method: 'transferencia',
                      account_id: taxAcc?.id || null,
                      date: safeDateStr
                    });

                    if (taxErr) {
                      console.error("Error al registrar egreso retención impuestos OTA (grupo-directo):", taxErr);
                      alert(`⚠️ Error al registrar la retención en Finanzas para la Habitación ${r.room}: ${taxErr.message}`);
                    } else if (taxAcc) {
                      const newTaxBalance = await addToAccountBalance(supabase, taxAcc.id, cleanTaxesRetained);
                      if (newTaxBalance !== null) setAccounts(prev => prev.map(a => a.id === taxAcc.id ? { ...a, balance: newTaxBalance } : a));
                    }
                  }

                  let syncedSuccess = false;
                  try {
                    const b24PayRes = await fetch('/api/reservas/payment', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                        bookId: r.id,
                        amount: splitAmt,
                        paymentMethod: paymentMode,
                        employeeNum: emp?.employee_num || null,
                        description: paymentDescription || null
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
                      description: effectivePaymentDesc1 ? `${effectivePaymentDesc1} - ${netDesc} [Synced: B24]` : `${netDesc} [Synced: B24]`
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
                        room: r.room,
                        details: JSON.stringify({
                          text: `${r.guest_name || 'Huésped'} ${r.num_adult || 1}/${r.num_child || 0} (ID: ${r.id}) de la Habitación ${r.room} (Grupo Consolidado) - Recibió pago neto OTA (${otaSplit.channelLabel})`,
                          finance: {
                            type: 'ingreso',
                            amount: otaSplit.netRevenue,
                            category: 'Check In',
                            account: matchedAccName,
                            description: `${r.guest_name || 'Huésped'} (ID: ${r.id}) - Hab ${r.room} - Ingreso Neto OTA (${otaSplit.channelLabel})`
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
                        room: r.room,
                        details: JSON.stringify({
                          text: `${r.guest_name || 'Huésped'} (ID: ${r.id}) de la Habitación ${r.room} (Grupo Consolidado) - Egreso de Comisión OTA (${otaSplit.channelLabel})`,
                          finance: {
                            type: 'gasto',
                            amount: otaSplit.commission,
                            category: 'Comisiones',
                            account: commAccName,
                            description: `${r.guest_name || 'Huésped'} (ID: ${r.id}) - Hab ${r.room} - Comisión Egreso OTA (${otaSplit.channelLabel})`
                          }
                        })
                      })
                    });
                  }
                }
              } else {
                // Directo puro
                const safeDateStr = todayStr || new Date().toLocaleDateString('sv-SE');
                const cleanSplitAmt = Number(splitAmt) || 0;
                const isUSD = (r.guest_name || selectedReserva.guest_name || '').toUpperCase().includes('(US DOLLARS)');
                const usdProcessFee = (isUSD && paymentMode === 'efectivo') ? Math.round(cleanSplitAmt * 0.05 * 100) / 100 : 0;
                const totalReceived = cleanSplitAmt + usdProcessFee;

                let targetAccountId = selectedAccountId;
                if (isUSD && paymentMode === 'efectivo') {
                  const efeUsd = accounts.find(a => a.name.trim().toUpperCase() === 'EFE USD') || accounts.find(a => a.currency?.toUpperCase() === 'USD' && (a.name.includes('EFE') || a.name.includes('CASH')));
                  if (efeUsd) targetAccountId = efeUsd.id;
                }

                const { data: insertedRows, error: insertErr } = await supabase.from('finances').insert({
                  type: 'ingreso',
                  amount: isNaN(cleanSplitAmt) ? 0 : cleanSplitAmt,
                  category: 'Check In',
                  description: effectivePaymentDesc1 ? `${effectivePaymentDesc1} - ${baseDesc} [Pending Sync: B24]` : `${baseDesc} [Pending Sync: B24]`,
                  payment_method: paymentMode,
                  account_id: targetAccountId || null,
                  date: safeDateStr
                }).select();

                if (insertErr) {
                  console.error("Error al registrar ingreso Reserva Directa (grupo):", insertErr);
                  alert(`⚠️ Error al registrar el cobro en Finanzas para la Habitación ${r.room}: ${insertErr.message}`);
                } else {
                  const insertedRecordId = insertedRows?.[0]?.id;

                  if (usdProcessFee > 0) {
                    const feeDesc = `${r.guest_name || 'Huésped'} (ID: ${r.id}) - Hab ${r.room} - Process Fee 5% Efectivo USD (Sobre: ${selectedEnvelope || 'Efectivo USD'}) (Operado por: ${operatorName})`;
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
                      console.error("Error al registrar Process Fee USD en Finanzas (grupo):", feeErr);
                    }
                  }

                  if (targetAccountId) {
                    const matchedAcc = accounts.find(a => a.id === targetAccountId);
                    if (matchedAcc) {
                      const newBalance = await addToAccountBalance(supabase, matchedAcc.id, totalReceived);
                      if (newBalance !== null) setAccounts(prev => prev.map(a => a.id === targetAccountId ? { ...a, balance: newBalance } : a));
                    }
                  }

                  let syncedSuccess = false;
                  try {
                    const b24PayRes = await fetch('/api/reservas/payment', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                        bookId: r.id,
                        amount: splitAmt,
                        paymentMethod: paymentMode,
                        employeeNum: emp?.employee_num || null,
                        description: paymentDescription || null
                      })
                    });
                    const payData = await b24PayRes.json();
                    if (b24PayRes.ok && payData.success) {
                      syncedSuccess = true;
                    }
                  } catch (payErr) {
                    console.error("Fallo de conexión al sincronizar pago con Beds24:", payErr);
                  }

                  if (syncedSuccess && insertedRecordId) {
                    await supabase.from('finances').update({
                      description: effectivePaymentDesc1 ? `${effectivePaymentDesc1} - ${baseDesc} [Synced: B24]` : `${baseDesc} [Synced: B24]`
                    }).eq('id', insertedRecordId);
                  }
                }

                if (emp) {
                  const matchedAccName = accounts.find(a => a.id === targetAccountId)?.name || 'Desconocido';
                  const logDetails = usdProcessFee > 0
                    ? `${r.guest_name || 'Huésped'} ${r.num_adult || 1}/${r.num_child || 0} (ID: ${r.id}) de la Habitación ${r.room} (Grupo Consolidado) - Recibió cobro Check-in USD en efectivo: $${cleanSplitAmt} USD + $${usdProcessFee} USD (Process Fee 5%) = Total $${totalReceived} USD (Depositado en sobre: ${selectedEnvelope || matchedAccName}).`
                    : `${r.guest_name || 'Huésped'} ${r.num_adult || 1}/${r.num_child || 0} (ID: ${r.id}) de la Habitación ${r.room} (Grupo Consolidado) - Recibió pago de $${splitAmt} vía ${paymentMode} (Depositado en sobre: ${matchedAccName}).`;

                  await fetch('/api/employee-logs', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      employee_num: emp.employee_num,
                      employee_name: emp.full_name,
                      department: emp.department,
                      module: 'recepcion',
                      action: 'payment_received',
                      room: r.room,
                      details: logDetails
                    })
                  });
                }
              }
            }
          }
        }

        const groupIds = groupBookings.map(g => g.id);
        setReservas(prev => prev.map(r => {
          if (groupIds.includes(r.id)) {
            const rId = String(r.id);
            const guests = groupGuestsMap[rId] || { adults: Number(r.num_adult || 1), children: Number(r.num_child || 0) };
            return {
              ...r,
              checked_in: true,
              dni_image: finalDniUrl || undefined,
              num_adult: guests.adults,
              num_child: guests.children,
              notes: r.id === selectedReserva.id ? checkInNotes : r.notes
            };
          }
          return r;
        }));
      } else {
        // --- PROCESO INDIVIDUAL ESTÁNDAR ---
        try {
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

        // Guardar teléfono actualizado en beds24_reservations y local_reservas si se ingresó durante check-in
        if (editedPhone.trim()) {
          const cleanPhone = normalizePhone(editedPhone.trim(), selectedReserva?.country2 || selectedReserva?.country);
          await supabase
            .from('beds24_reservations')
            .update({ guest_phone: cleanPhone, updated_at: new Date().toISOString() })
            .eq('id', String(selectedReserva.id));
          try {
            await supabase
              .from('local_reservas')
              .update({ phone: cleanPhone })
              .eq('id', Number(selectedReserva.id));
          } catch (_) {}
          if (!(await persistCheckinPhone(selectedReserva.id, editedPhone))) {
            alert('⚠️ El check-in se registró, pero el teléfono NO se pudo guardar en la reserva. Pulsa "Guardar teléfono" junto al campo del teléfono para guardarlo.');
          }
        }

        // Enviar plantilla de bienvenida WhatsApp en segundo plano
        const rawIndPhone = editedPhone.trim() || selectedReserva.phone || selectedReserva.mobile || selectedReserva.guest_phone || (selectedReserva as any).guestPhone || '';
        const indPhone = rawIndPhone ? normalizePhone(rawIndPhone, selectedReserva?.country2 || selectedReserva?.country) : '';
        fetch('/api/whatsapp/send-template', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            template: 'bienvenida_checkin',
            booking: {
              ...selectedReserva,
              id: selectedReserva.id,
              guest_name: selectedReserva.guest_name || 'Huésped',
              phone: indPhone,
              is_checked_in: true
            }
          })
        }).catch(err => console.error("Error al enviar WhatsApp bienvenida_checkin:", err));

        const guestsChanged = editedAdults !== Number(selectedReserva.num_adult) || editedChildren !== Number(selectedReserva.num_child);
        const notesChanged = checkInNotes !== (selectedReserva.notes || '');

        if (notesChanged || guestsChanged) {
          try {
            await fetch('/api/reservas', {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                id: selectedReserva.id,
                // Sin 'phone': ya se guardó arriba; reenviar el anterior (vacío) lo borraría
                numAdult: editedAdults,
                numChild: editedChildren,
                price: selectedReserva.price_estimate || 0,
                deposit: selectedReserva.deposit || 0,
                notes: checkInNotes
              })
            });
          } catch (notesErr) {
            console.error('No se pudieron sincronizar notas y huéspedes a Beds24:', notesErr);
          }
        }

        setReservas(prev => prev.map(r => r.id === selectedReserva.id ? { 
          ...r, 
          checked_in: true, 
          dni_image: finalDniUrl || undefined,
          num_adult: editedAdults,
          num_child: editedChildren,
          notes: checkInNotes 
        } : r));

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
              details: `${selectedReserva.guest_name || 'Huésped'} ${editedAdults}/${editedChildren} (ID: ${selectedReserva.id}) de la Habitación ${selectedReserva.room} - Registró Check-In.${saldoLogNote}`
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
              rules,
              selectedReserva.num_adult || 1,
              selectedReserva.num_child || 0,
              Number(selectedReserva.rawDeposit || selectedReserva.deposit || 0)
            );
            netRevenue = otaSplit.netRevenue;
            commission = otaSplit.commission;
            taxesRetained = otaSplit.taxesRetained || 0;
          } else {
            const totalEstimate = selectedReserva.price_estimate || 0;
            taxesRetained = ['Airbnb', 'Booking.com'].includes(channel) ? Math.max(0, totalEstimate - netRevenue - commission) : 0;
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
              const newBalance = await addToAccountBalance(supabase, netAcc.id, netRevenue);
              if (newBalance !== null) setAccounts(prev => prev.map(a => a.id === netAcc.id ? { ...a, balance: newBalance } : a));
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
              const newCommBalance = await addToAccountBalance(supabase, commAcc.id, commission);
              if (newCommBalance !== null) setAccounts(prev => prev.map(a => a.id === commAcc.id ? { ...a, balance: newCommBalance } : a));
            }
          }

          if (taxesRetained > 0) {
            const taxAcc = accounts.find(a => (a.name || '').toUpperCase().includes('RETENCIÓN') || (a.name || '').toUpperCase().includes('RETENCION'));
            const taxDesc = `${selectedReserva.guest_name || 'Huésped'} (ID: ${selectedReserva.id}) - Hab ${selectedReserva.room} - Retención de Impuestos ${channel}`;
            await supabase.from('finances').insert({
              type: 'gasto',
              amount: taxesRetained,
              category: 'Impuestos',
              description: taxDesc,
              payment_method: 'transferencia',
              account_id: taxAcc?.id || null,
              date: todayStr
            });

            if (taxAcc) {
              const newTaxBalance = await addToAccountBalance(supabase, taxAcc.id, taxesRetained);
              if (newTaxBalance !== null) setAccounts(prev => prev.map(a => a.id === taxAcc.id ? { ...a, balance: newTaxBalance } : a));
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
              effectivePaymentDesc1,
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
              effectivePaymentDesc2,
              baseDesc2
            );
          }
        } else if (paymentMode && paymentAmount) {
          const amountNum = Number(paymentAmount);
          const baseDesc = `${selectedReserva.guest_name || 'Huésped'} (ID: ${selectedReserva.id}) - Hab ${selectedReserva.room} - Cobro Check-in (Operado por: ${operatorName})`;

          const otaSplit = computeOtaSplit(
            amountNum,
            selectedReserva.channel || '',
            selectedReserva.room,
            selectedReserva.check_in,
            selectedReserva.check_out,
            rules
          );

          if (otaSplit.isOTA) {
            const netDesc = `${baseDesc} | Ingreso Neto (sin comisión ${otaSplit.channelLabel})`;
            const { data: netRows } = await supabase.from('finances').insert({
              type: 'ingreso',
              amount: otaSplit.netRevenue,
              category: 'Check In',
              description: effectivePaymentDesc1 ? `${effectivePaymentDesc1} - ${netDesc} [Pending Sync: B24]` : `${netDesc} [Pending Sync: B24]`,
              payment_method: 'transferencia',
              account_id: selectedAccountId || null,
              date: todayStr
            }).select();

            const netRecordId = netRows?.[0]?.id;

            if (selectedAccountId) {
              const matchedAcc = accounts.find(a => a.id === selectedAccountId);
              if (matchedAcc) {
                const newBalance = matchedAcc.balance + otaSplit.netRevenue;
                await supabase.from('accounts').update({ balance: newBalance }).eq('id', selectedAccountId);
                setAccounts(prev => prev.map(a => a.id === selectedAccountId ? { ...a, balance: newBalance } : a));
              }
            }

            const commissionAcc = accounts.find(a =>
              (a.name || '').toUpperCase().replace(/\s+/g, ' ').includes(otaSplit.channelLabel.toUpperCase().replace('.COM', '').replace('.', '').trim())
            );

            if (otaSplit.commission > 0) {
              await supabase.from('finances').insert({
                type: 'gasto',
                amount: otaSplit.commission,
                category: 'Comisiones',
                description: `${selectedReserva.guest_name || 'Huésped'} (ID: ${selectedReserva.id}) - Hab ${selectedReserva.room} - Comisión ${otaSplit.channelLabel}`,
                payment_method: 'transferencia',
                account_id: commissionAcc?.id || null,
                date: todayStr
              });

              if (commissionAcc) {
                const newCommBalance = commissionAcc.balance + otaSplit.commission;
                await supabase.from('accounts').update({ balance: newCommBalance }).eq('id', commissionAcc.id);
                setAccounts(prev => prev.map(a => a.id === commissionAcc.id ? { ...a, balance: newCommBalance } : a));
              }
            }

            if (otaSplit.taxesRetained > 0) {
              const taxAcc = accounts.find(a => (a.name || '').toUpperCase().includes('RETENCIÓN') || (a.name || '').toUpperCase().includes('RETENCION'));
              await supabase.from('finances').insert({
                type: 'gasto',
                amount: otaSplit.taxesRetained,
                category: 'Impuestos',
                description: `${selectedReserva.guest_name || 'Huésped'} (ID: ${selectedReserva.id}) - Hab ${selectedReserva.room} - Retención de Impuestos ${otaSplit.channelLabel}`,
                payment_method: 'transferencia',
                account_id: taxAcc?.id || null,
                date: todayStr
              });

              if (taxAcc) {
                const newTaxBalance = taxAcc.balance + otaSplit.taxesRetained;
                await supabase.from('accounts').update({ balance: newTaxBalance }).eq('id', taxAcc.id);
                setAccounts(prev => prev.map(a => a.id === taxAcc.id ? { ...a, balance: newTaxBalance } : a));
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

            const { data: insertedRows, error: insertErr } = await supabase.from('finances').insert({
              type: 'ingreso',
              amount: isNaN(cleanAmountNum) ? 0 : cleanAmountNum,
              category: 'Check In',
              description: effectivePaymentDesc1 ? `${effectivePaymentDesc1} - ${baseDesc} [Pending Sync: B24]` : `${baseDesc} [Pending Sync: B24]`,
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
                  console.error("Error al registrar Process Fee USD en Finanzas:", feeErr);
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
                  description: effectivePaymentDesc1 ? `${effectivePaymentDesc1} - ${baseDesc} [Synced: B24]` : `${baseDesc} [Synced: B24]`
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
      } catch (err: any) {
        console.error("Error en processCheckIn (estándar):", err);
        alert("Fallo de conexión o base de datos al procesar el Check-In: " + err.message);
        setSubmitting(false);
        return;
      }
    }
  }

    // --- CONSTRUCCIÓN Y COPIADO AUTOMÁTICO DE RESUMEN DE CHECK-IN ---
    try {
      const isGroup = payGroupConsolidated && groupBookings.length > 1;
      const summaryRooms = selectedReserva.id === 'walkin'
        ? ((selectedReserva.groupRooms && selectedReserva.groupRooms.length > 0)
            ? selectedReserva.groupRooms.map((rm: any) => getFriendlyRoomName(rm.roomId, rm.unitId, roomInventory)).join(', ')
            : getFriendlyRoomName(selectedReserva.room, selectedReserva.unit_id || '', roomInventory))
        : (isGroup
            ? groupBookings.map(r => getUnitDisplay(r.room_name || r.room)).join(', ')
            : getUnitDisplay(selectedReserva.room_name || selectedReserva.room));

      let summaryAdults = Number(selectedReserva.num_adult || 1);
      let summaryChildren = Number(selectedReserva.num_child || 0);
      if (isGroup) {
        summaryAdults = groupBookings.reduce((sum, r) => {
          const g = groupGuestsMap[String(r.id)];
          return sum + (g?.adults ?? Number(r.num_adult || 1));
        }, 0);
        summaryChildren = groupBookings.reduce((sum, r) => {
          const g = groupGuestsMap[String(r.id)];
          return sum + (g?.children ?? Number(r.num_child || 0));
        }, 0);
      } else if (selectedReserva.id !== 'walkin') {
        if (editedAdults) summaryAdults = editedAdults;
        if (editedChildren !== undefined) summaryChildren = editedChildren;
      }

      const summaryNights = getNightsBetweenDates(selectedReserva.check_in || todayStr, selectedReserva.check_out || todayStr);

      let summaryTotalStay = 0;
      let summaryDailyRate: number | undefined = undefined;

      if (selectedReserva.id === 'walkin') {
        const { totalStay } = calculateWalkinPrices(selectedReserva);
        summaryTotalStay = totalStay;
        const numRooms = (selectedReserva.groupRooms && selectedReserva.groupRooms.length > 0) ? selectedReserva.groupRooms.length : 1;
        summaryDailyRate = (summaryNights > 0 && numRooms > 0) ? (totalStay / numRooms / summaryNights) : undefined;
      } else if (isGroup) {
        summaryTotalStay = groupBookings.reduce((sum, r) => sum + Number(r.price_estimate || r.price || 0), 0);
        const numRooms = groupBookings.length;
        summaryDailyRate = (summaryNights > 0 && numRooms > 0) ? (summaryTotalStay / numRooms / summaryNights) : undefined;
      } else {
        summaryTotalStay = Number(selectedReserva.price_estimate || selectedReserva.price || 0);
        summaryDailyRate = Number(selectedReserva.daily_rate || selectedReserva.price_per_night || (summaryNights > 0 ? (summaryTotalStay / summaryNights) : 0));
      }

      // El teléfono escrito en este check-in ya se guardó, pero selectedReserva sigue con el de antes: manda el escrito.
      // En Walk-In el campo es guest_phone.
      const typedPhone = selectedReserva.id !== 'walkin' && editedPhone.trim()
        ? normalizePhone(editedPhone.trim(), selectedReserva.country2 || selectedReserva.country)
        : '';

      const summaryText = buildCheckInSummaryMessage({
        guestName: selectedReserva.guest_name || 'Huésped',
        rooms: summaryRooms,
        phone: typedPhone || selectedReserva.guest_phone || selectedReserva.phone || selectedReserva.mobile || '',
        adults: summaryAdults,
        children: summaryChildren,
        checkIn: selectedReserva.check_in || todayStr,
        checkOut: selectedReserva.check_out || todayStr,
        nights: summaryNights,
        dailyRate: summaryDailyRate && summaryDailyRate > 0 ? summaryDailyRate : undefined,
        totalStay: summaryTotalStay,
        channel: selectedReserva.channel || (selectedReserva.id === 'walkin' ? 'Directo (Walk-In)' : 'Directo'),
        paymentDetails: {
          method: isSplitPayment ? 'mixto' : (paymentMode || (isOtaRes ? 'prepagado' : 'efectivo')),
          amountPaid: Number(paymentAmount || 0),
          accountOrEnvelope: paymentMode === 'efectivo' ? selectedEnvelope : (accounts.find(a => a.id === selectedAccountId)?.name || selectedAccountId || ''),
          method2: isSplitPayment ? (paymentMode2 || undefined) : undefined,
          amountPaid2: isSplitPayment ? Number(paymentAmount2 || 0) : undefined,
          accountOrEnvelope2: isSplitPayment ? (paymentMode2 === 'efectivo' ? selectedEnvelope2 : (accounts.find(a => a.id === selectedAccountId2)?.name || selectedAccountId2 || '')) : undefined
        },
        // checkInNotes ya parte de las notas de la reserva (juntarlas las repetía). En Walk-In el campo es notes.
        notes: selectedReserva.id === 'walkin' ? (selectedReserva.notes || '') : checkInNotes,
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
        reservationTitle: summaryRooms,
        copied: copiedSuccess
      });
    } catch (sumErr) {
      console.error('Error al generar resumen de check-in:', sumErr);
    }

    setShowCheckInModal(false);
    setSelectedReserva(null);
    setDniPreview(null);
    setDniFile(null);
    setUploadedDniUrl(null);
    setVoucherPreview(null);
    setVoucherFile(null);
    setUploadedVoucherUrl(null);
    setPaymentMode(null);
    setPaymentAmount('');
    setPaymentDescription('');
    setPaymentMode2(null);
    setPaymentAmount2('');
    setPaymentDescription2('');
    setSelectedAccountId2('');
    setIsSplitPayment(false);
    setCheckInNotes('');
    setSelectedAccountId('');
    setSubmitting(false);
    fetchData(true);
  };

  const processCheckOut = async (r: Reserva) => {
    // Marcar como checked_out localmente
    setReservas(prev => prev.map(res => res.id === r.id ? { ...res, checked_out: true } : res));

    const emp = getOperatorForLog();
    const operatorName = emp ? `${emp.full_name} (${emp.employee_num})` : 'Recepcion';

    const { error } = await supabase.from('checkins').upsert({
      reservation_id: String(r.id).toLowerCase().trim(),
      guest_name: r.guest_name,
      room: r.room,
      check_in_date: r.check_in,
      check_out_date: r.check_out,
      status: 'checked_out',
      checked_in_by: operatorName,
      document_url: r.dni_image || null
    }, { onConflict: 'reservation_id' });

    if (error) {
      alert('Error al guardar Check-Out en base de datos: ' + error.message);
      return;
    }

    // ── TRIGGER LIMPIEZA ROBUSTO ──
    const parenMatch = (r.room || '').match(/\(([^)]+)\)/);
    let roomNumber = parenMatch ? parenMatch[1] : null;
    if (!roomNumber) {
      const genericMatch = (r.room || '').match(/([A-Z]?\d+)/i);
      roomNumber = genericMatch ? genericMatch[1] : (r.room || 'General');
    }

    if (roomNumber) {
      await fetch('/api/room-status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          room_number: roomNumber,
          status: 'sucio_checkout',
          updated_by: operatorName,
          checkout_reservation_id: String(r.id),
          guest_name: r.guest_name,
        }),
      });
    }

    // Crear tarea de limpieza automática
    await fetch('/api/tasks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type: 'limpieza',
        room: r.room || 'General',
        description: `Check-out completado. Habitación ${r.room} lista para limpieza.`,
        reported_by: operatorName,
        direction: 'staff_to_staff',
        status: 'pendiente'
      }),
    });

    // Registrar log en Supabase
    if (emp) {
      await fetch('/api/employee-logs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          employee_num: emp.employee_num,
          employee_name: emp.full_name,
          department: emp.department,
          module: 'recepcion',
          action: 'check_out',
          room: r.room,
          details: `${r.guest_name || 'Huésped'} ${r.num_adult || 1}/${r.num_child || 0} (ID: ${r.id}) de la Habitación ${r.room || 'General'} - Procesó Check-Out.`
        })
      });
    }

    fetchData(true);
    alert(`Check-out de ${r.guest_name} completado. Habitación ${roomNumber} marcada en limpieza.`);
  };

  const handleForcedCheckOut = async (r: Reserva) => {
    const todayStrLocal = new Date().toLocaleDateString('sv-SE');
    if (!window.confirm(`🚨 ¿Estás seguro de que deseas ADELANTAR LA SALIDA de la Habitación ${getUnitDisplay(r.room)} para el día de hoy (${todayStrLocal})?\n\nEsta acción modificará la reserva en Beds24 y el sistema, y registrará el Check-Out de inmediato.`)) {
      return;
    }
    
    setSubmitting(true);
    try {
      // 1. Modificar la fecha de check-out a hoy en Beds24 y Supabase
      const res = await fetch('/api/reservas', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: r.id,
          checkOut: todayStrLocal
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Error al actualizar la fecha de salida en el servidor');

      // 2. Procesar el Check-Out normal (marca checked_out: true, crea tarea de limpieza, etc.)
      const updatedRes = { ...r, check_out: todayStrLocal, checked_out: true };
      
      // Registrar log de empleado para auditoría de Admin
      try {
        const emp = getOperatorForLog();
        const employeeNum = emp ? emp.employee_num : 'Admin';
        const employeeName = emp ? emp.full_name : 'Administrador';
        const employeeDept = emp ? emp.department : 'Administración';
        
        await fetch('/api/employee-logs', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            employee_num: employeeNum,
            employee_name: employeeName,
            department: employeeDept,
            module: 'recepcion',
            action: 'check_out_forzado',
            room: r.room || 'General',
            details: JSON.stringify({
              text: `ADMIN: Salida Forzada Anticipada de ${r.guest_name} (ID: ${r.id}) en la Habitación ${r.room || 'General'}. Check-Out modificado a hoy (${todayStrLocal}).`
            })
          })
        });
      } catch (logErr) {
        console.error("Error al registrar log de salida forzada:", logErr);
      }

      await processCheckOut(updatedRes);
      
      setShowCheckInModal(false);
      
    } catch (err: any) {
      alert(`❌ Error al procesar la salida forzada: ${err.message}`);
    } finally {
      setSubmitting(false);
    }
  };

  const updateStock = async (id: string, currentStock: number, change: number) => {
    if (currentStock + change < 0) return;
    setInventory(prev => prev.map(item => item.id === id ? { ...item, stock: item.stock + change } : item));
    await supabase.from('inventory').update({ stock: currentStock + change, last_updated_by: staffName }).eq('id', id);
  };

  return (
    <div className="space-y-6 pb-28 bg-[#fafafa] min-h-screen">

      {/* Floating Realtime Clean Notification Toast */}
      {cleanToast && (
        <div className="fixed top-6 right-6 z-[9999] animate-in fade-in slide-in-from-top-4 duration-300 max-w-sm w-full bg-zinc-950 text-white rounded-2xl shadow-2xl border border-zinc-800 p-4 flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-emerald-500/10 text-emerald-400 flex items-center justify-center shrink-0">
            <Sparkles size={20} className="animate-pulse" />
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center justify-between">
              <p className="text-[14px] font-black text-white">Habitación Limpia</p>
              <button onClick={() => setCleanToast(null)} className="text-zinc-500 hover:text-zinc-300 transition-colors">
                <X size={14} strokeWidth={2.5} />
              </button>
            </div>
            <p className="text-[12px] text-zinc-300 mt-1 leading-relaxed">
              La **Habitación {cleanToast.room}** ha sido marcada como limpia y está **lista para check-in inmediato**.
            </p>
            <div className="flex items-center gap-1.5 mt-2 text-[10px] font-black text-emerald-400 uppercase tracking-wider">
              <CheckCircle2 size={11} />
              <span>Por {cleanToast.by}</span>
            </div>
          </div>
        </div>
      )}

      {/* ── HEADER ─────────────────────────────────────────────────────── */}
      <div className="flex items-center justify-between">
        <div className="space-y-1">
          <div className="flex items-center gap-3">
            <h2 className="text-[22px] font-bold text-zinc-900 tracking-tight">Recepción</h2>
            
            {/* Header Badge de Empleado Activo */}
            {activeEmployee ? (
              <div className="flex items-center gap-1.5 bg-emerald-50 border border-emerald-100 rounded-full py-1 px-3 shadow-sm transition-all duration-300 hover:bg-emerald-100/50">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                <span className="text-[11px] font-bold text-emerald-800 tracking-tight">
                  👤 {activeEmployee.full_name.split(' ')[0]} ({activeEmployee.employee_num})
                </span>
                <button
                  onClick={() => {
                    clearActiveEmployee('recepcion');
                    setActiveEmployeeState(null);
                    setShowEmployeeModal(true);
                  }}
                  className="text-emerald-500 hover:text-emerald-700 font-extrabold text-[10px] ml-1.5 pl-1.5 border-l border-emerald-200 transition-colors cursor-pointer"
                  title="Cerrar turno de recepcionista"
                >
                  Cambiar
                </button>
              </div>
            ) : (
              <button
                onClick={() => setShowEmployeeModal(true)}
                className="inline-flex items-center gap-1.5 bg-white text-zinc-700 hover:text-zinc-950 border border-zinc-200 hover:border-zinc-300 text-[11px] font-bold py-1.5 px-3.5 rounded-xl hover:scale-[1.02] active:scale-[0.98] transition-all cursor-pointer shadow-sm hover:shadow duration-150 select-none"
              >
                <UserPlus size={13} strokeWidth={2.2} className="text-emerald-500" />
                <span>Firmar Turno</span>
              </button>
            )}
          </div>
          <div className="flex items-center gap-2 mt-0.5">
            <span className="w-1.5 h-1.5 rounded-full bg-zinc-300" />
            <span className="text-[13px] font-medium text-zinc-500 capitalize">
              {format(new Date(), "EEEE, d 'de' MMMM", { locale: es })}
            </span>
          </div>
        </div>
        <button
          onClick={() => {
            setForm({ type: 'mantenimiento', room: 'General', description: '' });
            setShowForm(true);
          }}
          className="flex items-center gap-1.5 bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-extrabold tracking-wider uppercase py-2.5 px-4 rounded-xl shadow-md shadow-rose-200 active:scale-95 transition-all cursor-pointer"
        >
          <Wrench size={13} strokeWidth={2.5} />
          <span>Reportar Mtto.</span>
        </button>
      </div>

      {/* ── MAIN TABS ───────────────────────────────────────────────────── */}
      <div className="bg-zinc-100 p-1 rounded-2xl flex gap-1.5 max-w-sm">
        <button
          onClick={() => setMainTab('recepcion')}
          className={`flex-1 py-2.5 text-[13px] font-bold rounded-xl transition-all ${
            mainTab === 'recepcion'
              ? 'bg-white text-zinc-900 shadow-sm'
              : 'text-zinc-500 hover:text-zinc-800'
          }`}
        >
          Check-in / Check-out
        </button>
        <button
          onClick={() => setMainTab('inventario')}
          className={`flex-1 py-2.5 text-[13px] font-bold rounded-xl transition-all ${
            mainTab === 'inventario'
              ? 'bg-white text-zinc-900 shadow-sm'
              : 'text-zinc-500 hover:text-zinc-800'
          }`}
        >
          Inventario
        </button>
      </div>

      {mainTab === 'recepcion' && (
        <div className="space-y-6">

          {/* ── KPIs DE HOY (Replicado de Admin pero seguro) ────────────────── */}
          <div className="grid grid-cols-3 gap-2">
            <button 
              onClick={() => setKpiModalType('encasa')}
              className="bg-white border border-zinc-200/80 rounded-2xl p-3 text-center shadow-sm cursor-pointer hover:bg-zinc-50/50 hover:border-zinc-300 active:scale-95 transition-all outline-none"
            >
              <p className="text-[20px] font-bold text-zinc-900">
                {reservas.filter(r => r.check_out > todayStr && r.checked_in && !isBlockReservation(r)).length}
              </p>
              <p className="text-[10px] font-bold text-zinc-400 uppercase tracking-wide">En casa</p>
            </button>
            <button 
              onClick={() => setKpiModalType('llegan')}
              className="bg-white border border-zinc-200/80 rounded-2xl p-3 text-center shadow-sm cursor-pointer hover:bg-zinc-50/50 hover:border-zinc-300 active:scale-95 transition-all outline-none"
            >
              <p className="text-[20px] font-bold text-emerald-600">
                {todasLlegadas.length}
              </p>
              <p className="text-[10px] font-bold text-zinc-400 uppercase tracking-wide">Llegan hoy</p>
            </button>
            <button 
              onClick={() => setKpiModalType('salen')}
              className="bg-white border border-zinc-200/80 rounded-2xl p-3 text-center shadow-sm cursor-pointer hover:bg-zinc-50/50 hover:border-zinc-300 active:scale-95 transition-all outline-none"
            >
              <p className="text-[20px] font-bold text-amber-500">
                {todasSalidas.length}
              </p>
              <p className="text-[10px] font-bold text-zinc-400 uppercase tracking-wide">Salen hoy</p>
            </button>
          </div>

          {/* ── BOTONES DE ACCIÓN RÁPIDA ─────────────────────────────────── */}
          <div className="flex gap-3">
            <button
              onClick={() => {
                setRoomInventory([]);
                setSelectedReserva({
                  id: 'walkin',
                  room: '',
                  unit_id: '',
                  groupRooms: [],
                  check_in: todayStr,
                  check_out: tomorrowStr,
                  guest_name: '',
                  guest_phone: '',
                  num_adult: 1,
                  num_child: 0,
                  notes: '',
                  extra_guest_surcharge: ''
                });
                setShowCheckInModal(true);
                fetchAvailability(todayStr, tomorrowStr);
              }}
              className="flex-1 bg-zinc-900 hover:bg-black text-white rounded-2xl p-4 flex items-center justify-center gap-2.5 transition-all active:scale-[0.98] shadow-md cursor-pointer"
            >
              <UserPlus size={18} strokeWidth={2.5} />
              <span className="text-[14px] font-black tracking-tight">Registrar Walk-In</span>
            </button>
          </div>

          {/* ── TABLA DE LLEGADAS DE HOY (7 Columnas Requeridas) ────────────────── */}
          <div className="bg-white border border-zinc-200/80 rounded-[24px] shadow-sm overflow-hidden">
            <div className="px-5 py-4 border-b border-zinc-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-zinc-50/50">
              <div className="flex items-center gap-3">
                <div className="flex items-center gap-2">
                  <div className="w-2 h-2 rounded-full bg-blue-600 animate-pulse" />
                  <h3 className="text-[12px] font-extrabold text-zinc-800 uppercase tracking-wider">
                    Pendientes Check-In
                  </h3>
                </div>
                <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full border bg-blue-50 text-blue-700 border-blue-100">
                  {llegadas.length} pendientes
                </span>
              </div>
            </div>

            {llegadas.length === 0 ? (
              <div className="p-8 text-center text-zinc-400 text-[13px] font-medium">
                No hay check-ins pendientes.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse min-w-[850px]">
                  <thead>
                    <tr className="border-b border-zinc-100 bg-zinc-50/30">
                      <th className="py-3.5 px-4 text-[10px] font-bold text-zinc-400 uppercase tracking-wider">Unidad</th>
                      <th className="py-3.5 px-4 text-[10px] font-bold text-zinc-400 uppercase tracking-wider text-center">Acción</th>
                      <th className="py-3.5 px-4 text-[10px] font-bold text-zinc-400 uppercase tracking-wider">Huésped</th>
                      <th className="py-3.5 px-4 text-[10px] font-bold text-zinc-400 uppercase tracking-wider">Canal</th>
                      <th className="py-3.5 px-4 text-[10px] font-bold text-zinc-400 uppercase tracking-wider">Teléfono</th>
                      <th className="py-3.5 px-4 text-[10px] font-bold text-zinc-400 uppercase tracking-wider text-center">Pax</th>
                      <th className="py-3.5 px-4 text-[10px] font-bold text-zinc-400 uppercase tracking-wider text-center">Noches</th>
                      <th className="py-3.5 px-4 text-[10px] font-bold text-zinc-400 uppercase tracking-wider text-right">Total</th>
                      <th className="py-3.5 px-4 text-[10px] font-bold text-zinc-400 uppercase tracking-wider text-right">Tarifa</th>
                      <th className="py-3.5 px-4 text-[10px] font-bold text-zinc-400 uppercase tracking-wider text-right">Adeudo</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100">
                    {llegadas.map(r => {
                      const paxTotal = (r.num_adult || 1) + (r.num_child || 0);
                      const unit = getUnitDisplay(r.room);
                      const isPending = !r.checked_in;
                      const dailyRate = r.price_per_night || (r.price_estimate && r.nights ? Math.round(r.price_estimate / r.nights) : 0);
                      const rawBalance = Math.max(0, Number(r.price_estimate || r.price || 0) - Number(r.deposit || 0));
                      const isOta = r.channel && CHANNEL_COLLECT_OTAS.some(c => (r.channel || '').toLowerCase().includes(c));
                      const balanceVal = isOta ? 0 : rawBalance;
                      return (
                        <tr
                          key={r.id}
                          onClick={() => {
                            if (isPending) {
                              setSelectedReserva(r);
                              setShowCheckInModal(true);
                            }
                          }}
                          className={`hover:bg-zinc-50/50 transition-colors ${
                            isPending ? 'cursor-pointer' : ''
                          }`}
                        >
                          <td className="py-4 px-4">
                            <span className="inline-flex items-center justify-center font-extrabold text-[12px] bg-zinc-900 text-white rounded-lg px-2.5 py-1 min-w-[36px]">
                              {unit}
                            </span>
                          </td>
                          <td className="py-4 px-4 text-center">
                            {r.checked_in ? (
                              <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 bg-emerald-50 px-2.5 py-1 rounded-xl border border-emerald-100">
                                <CheckCircle2 size={12} /> En Casa
                              </span>
                            ) : (
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setSelectedReserva(r);
                                  setShowCheckInModal(true);
                                }}
                                className="bg-blue-600 hover:bg-blue-700 text-white font-extrabold text-[11px] py-1.5 px-3 rounded-xl transition-all cursor-pointer shadow-sm active:scale-95"
                              >
                                Check-In
                              </button>
                            )}
                          </td>
                          <td className="py-4 px-4 font-semibold text-zinc-950 text-[13px] max-w-[140px] truncate">
                            {r.guest_name}
                          </td>
                          <td className="py-4 px-4">
                            {(() => {
                              const ch = (r.channel || '').toLowerCase();
                              if (ch.includes('airbnb')) return <span className="inline-flex items-center gap-1 text-[10px] font-black px-2 py-0.5 rounded-full bg-orange-50 text-orange-700 border border-orange-200 whitespace-nowrap">🏠 Airbnb</span>;
                              if (ch.includes('booking')) return <span className="inline-flex items-center gap-1 text-[10px] font-black px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200 whitespace-nowrap">🔵 Booking</span>;
                              if (ch.includes('expedia')) return <span className="inline-flex items-center gap-1 text-[10px] font-black px-2 py-0.5 rounded-full bg-yellow-50 text-yellow-700 border border-yellow-200 whitespace-nowrap">✈️ Expedia</span>;
                              return <span className="inline-flex items-center gap-1 text-[10px] font-black px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 whitespace-nowrap">✅ Directa</span>;
                            })()}
                          </td>
                          <td className="py-4 px-4 text-[12px] text-zinc-500 font-medium">
                            {(r.guest_phone && !isDummyOrInvalidPhone(r.guest_phone, r.notes, r.channel)) ? (() => {
                              let waPhone = r.guest_phone.replace(/\D/g, '');
                              if (waPhone.startsWith('521') && waPhone.length === 13) waPhone = '52' + waPhone.substring(3);
                              else if (waPhone.length === 10) waPhone = '52' + waPhone;
                              return (
                                <a
                                  href={`https://wa.me/${waPhone}`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  onClick={(e) => e.stopPropagation()}
                                  className="flex items-center gap-1 hover:text-emerald-600 transition-colors"
                                >
                                  <Phone size={11} className="text-emerald-500" />
                                  {r.guest_phone}
                                </a>
                              );
                            })() : (
                              <span className="text-zinc-300">—</span>
                            )}
                          </td>
                          <td className="py-4 px-4 text-center text-[12px] font-semibold text-zinc-700">
                            <span className="inline-flex items-center gap-1">
                              <Users size={12} className="text-zinc-400" />
                              {paxTotal}
                            </span>
                          </td>
                          <td className="py-4 px-4 text-center text-[12px] font-semibold text-zinc-700">
                            <span className="inline-flex items-center gap-1">
                              <Moon size={12} className="text-zinc-400" />
                              {r.nights || 1}
                            </span>
                          </td>
                          <td className="py-4 px-4 text-right font-bold text-zinc-900 text-[13px]">
                            {r.price_estimate !== undefined ? fmtCurrency(r.price_estimate, r.guest_name) : '—'}
                          </td>
                          <td className="py-4 px-4 text-right font-semibold text-zinc-600 text-[13px]">
                            {dailyRate !== undefined ? fmtCurrency(dailyRate, r.guest_name) : '—'}
                          </td>
                          <td className="py-4 px-4 text-right text-[13px]">
                            {balanceVal > 0 ? (
                              <span className="text-rose-600 font-bold bg-rose-50 px-2 py-0.5 rounded border border-rose-100">
                                {fmtCurrency(balanceVal, r.guest_name)}
                              </span>
                            ) : (
                              <span className="text-emerald-600 font-bold bg-emerald-50 px-2 py-0.5 rounded border border-emerald-100">
                                {fmtCurrency(0, r.guest_name)}
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* ── TABLA DE CHECK-OUTS DE HOY ─────────────────────────────── */}
          <div className="bg-white border border-zinc-200/80 rounded-[24px] shadow-sm overflow-hidden">
            <div className="px-5 py-4 border-b border-zinc-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-zinc-50/50">
              <div className="flex items-center gap-3">
                <div className="flex items-center gap-2">
                  <div className="w-2 h-2 rounded-full bg-amber-500 animate-pulse" />
                  <h3 className="text-[12px] font-extrabold text-zinc-800 uppercase tracking-wider">
                    Pendientes por Salir
                  </h3>
                </div>
                <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full border bg-amber-50 text-amber-700 border-amber-100">
                  {salidas.length} pendientes
                </span>
              </div>
            </div>

            {salidas.length === 0 ? (
              <div className="p-8 text-center text-zinc-400 text-[13px] font-medium">
                No hay salidas pendientes para hoy.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse min-w-[850px]">
                  <thead>
                  <tr className="border-b border-zinc-100 bg-zinc-50/30">
                      <th className="py-3.5 px-4 text-[10px] font-bold text-zinc-400 uppercase tracking-wider">Unidad</th>
                      <th className="py-3.5 px-4 text-[10px] font-bold text-zinc-400 uppercase tracking-wider text-center">Acción</th>
                      <th className="py-3.5 px-4 text-[10px] font-bold text-zinc-400 uppercase tracking-wider">Huésped</th>
                      <th className="py-3.5 px-4 text-[10px] font-bold text-zinc-400 uppercase tracking-wider">Teléfono</th>
                      <th className="py-3.5 px-4 text-[10px] font-bold text-zinc-400 uppercase tracking-wider text-center">Noches</th>
                      <th className="py-3.5 px-4 text-[10px] font-bold text-zinc-400 uppercase tracking-wider text-right">Total</th>
                      <th className="py-3.5 px-4 text-[10px] font-bold text-zinc-400 uppercase tracking-wider text-right">Tarifa</th>
                      <th className="py-3.5 px-4 text-[10px] font-bold text-zinc-400 uppercase tracking-wider text-center">Estado</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100">
                    {salidas.map(r => {
                      const unit = getUnitDisplay(r.room);
                      const isPending = !r.checked_out;
                      const dailyRate = r.price_per_night || (r.price_estimate && r.nights ? Math.round(r.price_estimate / r.nights) : 0);
                      return (
                        <tr 
                          key={r.id} 
                          onClick={() => {
                            setSelectedReserva(r);
                            setShowCheckInModal(true);
                          }}
                          className="hover:bg-zinc-50/30 cursor-pointer transition-colors"
                        >
                          <td className="py-4 px-4">
                            <span className="inline-flex items-center justify-center font-extrabold text-[12px] bg-zinc-900 text-white rounded-lg px-2.5 py-1 min-w-[36px]">
                              {unit}
                            </span>
                          </td>
                          <td className="py-4 px-4 text-center">
                            {isPending ? (
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  runWithSignature('checkout', (reserva) => processCheckOut(reserva), r);
                                }}
                                className="bg-amber-600 hover:bg-amber-700 text-white font-extrabold text-[11px] py-1.5 px-3 rounded-xl transition-all cursor-pointer shadow-sm active:scale-95"
                              >
                                Dar Salida
                              </button>
                            ) : (
                              <span className="text-[11px] text-zinc-400 font-bold">Listo ✓</span>
                            )}
                          </td>
                          <td className="py-4 px-4 font-semibold text-zinc-950 text-[13px] max-w-[140px] truncate">
                            {r.guest_name}
                          </td>
                          <td className="py-4 px-4 text-[12px] text-zinc-500 font-medium">
                            {(r.guest_phone && !isDummyOrInvalidPhone(r.guest_phone, r.notes, r.channel)) ? (() => {
                              let waPhone = r.guest_phone.replace(/\D/g, '');
                              if (waPhone.startsWith('521') && waPhone.length === 13) waPhone = '52' + waPhone.substring(3);
                              else if (waPhone.length === 10) waPhone = '52' + waPhone;
                              return (
                                <a
                                  href={`https://wa.me/${waPhone}`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  onClick={(e) => e.stopPropagation()}
                                  className="flex items-center gap-1 hover:text-emerald-600 transition-colors"
                                >
                                  <Phone size={11} className="text-emerald-500" />
                                  {r.guest_phone}
                                </a>
                              );
                            })() : (
                              <span className="text-zinc-300">—</span>
                            )}
                          </td>
                          <td className="py-4 px-4 text-center text-[12px] font-semibold text-zinc-700">
                            {r.nights || 1}n
                          </td>
                          <td className="py-4 px-4 text-right font-bold text-zinc-900 text-[13px]">
                            {r.price_estimate !== undefined ? fmtCurrency(r.price_estimate, r.guest_name) : '—'}
                          </td>
                          <td className="py-4 px-4 text-right font-semibold text-zinc-600 text-[13px]">
                            {dailyRate !== undefined ? fmtCurrency(dailyRate, r.guest_name) : '—'}
                          </td>
                          <td className="py-4 px-4 text-center">
                            {r.checked_out ? (
                              <span className="inline-flex items-center gap-1 text-[11px] font-bold text-zinc-500 bg-zinc-100 px-2.5 py-1 rounded-xl border border-zinc-200">
                                Completado
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-700 bg-amber-50 px-2.5 py-1 rounded-xl border border-amber-100">
                                <CircleDot size={10} className="animate-pulse" /> Pendiente Out
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* ── ESTADO FÍSICO DE HABITACIONES (GRID INTERACTIVO PREMIUM) ── */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-[11px] font-extrabold text-zinc-400 uppercase tracking-widest flex items-center gap-2">
                <BedDouble size={14} className="text-blue-500" />
                Habitaciones Disponibles / Limpias
              </h3>
            </div>

            <div className="bg-white border border-zinc-200/80 rounded-[28px] shadow-sm p-5 space-y-4">
              {/* Conteo por estados */}
              <div className="grid grid-cols-4 gap-1.5">
                <div 
                  onClick={() => setKpiModalType('disponibles')}
                  className="bg-emerald-50/50 border-2 border-emerald-500 rounded-xl p-2 text-center shadow-sm cursor-pointer hover:bg-emerald-100/60 active:scale-95 transition-all"
                >
                  <span className="text-[15px] font-black text-emerald-700">
                    {ROOMS.filter(r => {
                      const num = parseInt(r, 10);
                      if ((num >= 500 && num <= 507) || (num >= 601 && num <= 607)) return false;
                      const hasResTonight = reservas.some(res => {
                        if (res.status === 'cancelled' || res.status === 'cancelado') return false;
                        const cIn = (res.check_in || (res as any).arrival || '').split('T')[0].split(' ')[0];
                        const cOut = (res.check_out || (res as any).departure || '').split('T')[0].split(' ')[0];
                        return matchesRoomNumber(res, r) && cIn <= todayStr && cOut > todayStr;
                      });
                      return !hasResTonight;
                    }).length}
                  </span>
                  <p className="text-[7.2px] font-black text-emerald-600 uppercase tracking-wider mt-0.5">Disponibles</p>
                </div>
                <div 
                  onClick={() => setKpiModalType('programada')}
                  className="bg-amber-50/50 border-2 border-amber-500 rounded-xl p-2 text-center shadow-sm cursor-pointer hover:bg-amber-100/60 active:scale-95 transition-all"
                >
                  <span className="text-[15px] font-black text-amber-700">
                    {ROOMS.filter(r => {
                      const dbStatus = getRoomDbStatus(r, roomStatuses);
                      const dbStatusObj = roomStatuses.find(rs => String(rs.room_number) === String(r));
                      const s = getRoomOperationalStatus(r, dbStatus, reservas, todayStr, dbStatusObj?.updated_at);
                      return s === 'limpieza_programada';
                    }).length}
                  </span>
                  <p className="text-[7.2px] font-black text-amber-600 uppercase tracking-wider mt-0.5">Limp. Programada</p>
                </div>
                <div 
                  onClick={() => setKpiModalType('checkout')}
                  className="bg-rose-50/50 border-2 border-rose-500 rounded-xl p-2 text-center shadow-sm cursor-pointer hover:bg-rose-100/60 active:scale-95 transition-all"
                >
                  <span className="text-[15px] font-black text-rose-700">
                    {ROOMS.filter(r => {
                      const dbStatus = getRoomDbStatus(r, roomStatuses);
                      const dbStatusObj = roomStatuses.find(rs => String(rs.room_number) === String(r));
                      const s = getRoomOperationalStatus(r, dbStatus, reservas, todayStr, dbStatusObj?.updated_at);
                      return s === 'sucio_checkout' || s === 'salida_hoy';
                    }).length}
                  </span>
                  <p className="text-[7.2px] font-black text-rose-600 uppercase tracking-wider mt-0.5">Check Out</p>
                </div>
                <div 
                  onClick={() => setKpiModalType('terminada')}
                  className="bg-blue-50/50 border-2 border-blue-500 rounded-xl p-2 text-center shadow-sm cursor-pointer hover:bg-blue-100/60 active:scale-95 transition-all"
                >
                  <span className="text-[15px] font-black text-blue-700">
                    {ROOMS.filter(r => {
                      const dbStatus = getRoomDbStatus(r, roomStatuses);
                      const dbStatusObj = roomStatuses.find(rs => String(rs.room_number) === String(r));
                      return getRoomOperationalStatus(r, dbStatus, reservas, todayStr, dbStatusObj?.updated_at) === 'limpia';
                    }).length}
                  </span>
                  <p className="text-[7.2px] font-black text-blue-600 uppercase tracking-wider mt-0.5">Limp. Terminada</p>
                </div>
              </div>

              {/* Grid visual premium agrupado por Renglones/Filas */}
              <div className="space-y-4 pt-1">
                {ROOM_ROWS.map((row) => (
                  <div key={row.label} className="space-y-2 border-b border-zinc-100 pb-3 last:border-b-0 last:pb-0">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[9px] font-black text-zinc-400 uppercase tracking-widest leading-none">
                          {row.label}
                        </span>
                        {row.isLocal && (
                          <span className="text-[8px] font-black bg-blue-50 text-blue-600 border border-blue-150 px-1 py-0.5 rounded uppercase tracking-wider leading-none">
                            Local
                          </span>
                        )}
                      </div>
                      <span className="text-[8px] font-extrabold bg-zinc-50 border border-zinc-150 px-1.5 py-0.5 rounded text-zinc-400">
                        {row.rooms.length} HAB
                      </span>
                    </div>
                    <div className="grid grid-cols-7 gap-2">
                      {row.rooms.map((roomNum) => {
                        const dbStatus = getRoomDbStatus(roomNum, roomStatuses);
                        const dbStatusObj = roomStatuses.find(rs => String(rs.room_number) === String(roomNum)) || { room_number: roomNum, id: roomNum };
                        const operStatus = getRoomOperationalStatus(roomNum, dbStatus, reservas, todayStr, dbStatusObj?.updated_at);

                        let colorClasses = 'bg-zinc-100 text-zinc-500 border-zinc-200';
                        let dotClass = 'bg-zinc-300';
                        if (operStatus === 'disponible') {
                          colorClasses = 'bg-emerald-500 text-white border-emerald-600 shadow-emerald-100/30';
                          dotClass = 'bg-emerald-250';
                        } else if (operStatus === 'limpia') {
                          colorClasses = 'bg-blue-600 text-white border-blue-700 shadow-blue-100/30 font-extrabold';
                          dotClass = 'bg-blue-250';
                        } else if (operStatus === 'sucio_checkout') {
                          colorClasses = 'bg-red-600 text-white border-red-700 shadow-red-200/50 font-black';
                          dotClass = 'bg-red-300';
                        } else if (operStatus === 'salida_hoy') {
                          colorClasses = 'bg-rose-100 text-rose-800 border-rose-300 shadow-rose-50/20 font-bold';
                          dotClass = 'bg-rose-400';
                        } else if (operStatus === 'en_limpieza' || operStatus === 'limpieza_programada') {
                          colorClasses = 'bg-amber-400 text-amber-950 border-amber-500 shadow-amber-100/30 font-extrabold';
                          dotClass = 'bg-amber-250';
                        } else if (operStatus === 'limpieza_profunda') {
                          colorClasses = 'bg-orange-500 text-white border-orange-600 shadow-orange-100/30 font-extrabold';
                          dotClass = 'bg-orange-200';
                        } else if (operStatus === 'ocupada') {
                          colorClasses = 'bg-zinc-100 text-zinc-800 border-zinc-300 shadow-sm font-extrabold hover:bg-zinc-200';
                          dotClass = 'bg-zinc-400';
                        }

                        return (
                          <div
                            key={roomNum}
                            onClick={() => {
                              setSelectedRoomForStatus({
                                room_number: roomNum,
                                status: dbStatus,
                                id: dbStatusObj.id || roomNum,
                                updated_by: dbStatusObj.updated_by || null,
                                updated_at: dbStatusObj.updated_at || null,
                                operStatus: operStatus
                              } as any);
                              setShowRoomStatusModal(true);
                            }}
                            className={`aspect-square rounded-2xl border-[3px] flex flex-col items-center justify-center cursor-pointer shadow-sm hover:scale-[1.06] active:scale-[0.94] transition-all text-center ${colorClasses}`}
                          >
                            <span className="text-[11px] font-black tracking-tight leading-none">{roomNum}</span>
                            <span className={`w-1.5 h-1.5 rounded-full border border-white mt-1 shrink-0 ${dotClass}`} />
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="pt-2 flex flex-col gap-2">
            <button
              onClick={handleCopyDailyReport}
              className="w-full bg-emerald-600 hover:bg-emerald-500 text-white font-extrabold text-[14px] py-4 px-6 rounded-2xl shadow-lg shadow-emerald-100/50 flex items-center justify-center gap-2 active:scale-[0.98] transition-all cursor-pointer select-none"
            >
              <MessageCircle size={18} strokeWidth={2.5} />
              <span>Enviar Resumen Diario por WhatsApp</span>
            </button>
            {dailyReportToast && (
              <div className="w-full bg-emerald-50 border border-emerald-200 text-emerald-700 font-bold text-[13px] py-2.5 px-4 rounded-xl flex items-center gap-2 animate-in fade-in duration-200">
                <span>{dailyReportToast}</span>
              </div>
            )}
          </div>

        </div>
      )}

      {/* ── VISTA INVENTARIO ────────────────────────────────────────────── */}
      {mainTab === 'inventario' && (
        <InventarioPage />
      )}

      {/* ── MODAL PROCESO CHECK-IN / WALK-IN ───────────────────────────── */}
      {showCheckInModal && selectedReserva && (
        <div className="fixed inset-0 z-[9999] flex items-end sm:items-center justify-center bg-black/40 backdrop-blur-sm p-0 sm:p-4">
          <div className="bg-white w-full sm:w-[420px] rounded-t-[32px] sm:rounded-[32px] shadow-2xl flex flex-col max-h-[90vh] overflow-hidden animate-in slide-in-from-bottom duration-300">
            {/* Header Modal */}
            <div className="px-6 py-5 border-b border-zinc-100 flex items-center justify-between bg-zinc-50/30">
              <div>
                <h3 className="text-[16px] font-bold text-zinc-950">
                  {selectedReserva.id === 'walkin' 
                    ? 'Registrar Walk-In' 
                    : selectedReserva.checked_in 
                      ? 'Detalles de Reserva' 
                      : 'Proceso de Check-In'}
                </h3>
                {selectedReserva.id !== 'walkin' && (
                  <p className="text-[11px] font-semibold text-zinc-400 mt-0.5 uppercase tracking-wider">ID: {selectedReserva.id}</p>
                )}
              </div>
              <div className="flex items-center gap-2">
                {getRole() === 'admin' && selectedReserva.id !== 'walkin' && (
                  <a
                    href={`/public/reserva/${selectedReserva.id}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-2.5 py-1 text-[11.5px] font-extrabold text-blue-700 bg-blue-50 border border-blue-150 hover:bg-blue-100 rounded-lg transition-all flex items-center gap-1 cursor-pointer select-none"
                  >
                    🌐 Portal
                  </a>
                )}
                <button
                  onClick={() => {
                    setShowCheckInModal(false);
                    setDniPreview(null);
                    setDniFile(null);
                    setUploadedDniUrl(null);
                    setVoucherPreview(null);
                    setVoucherFile(null);
                    setUploadedVoucherUrl(null);
                  }}
                  className="w-8 h-8 flex items-center justify-center bg-zinc-100 hover:bg-zinc-200 rounded-full text-zinc-500 transition-colors active:scale-95 cursor-pointer"
                >
                  <X size={15} strokeWidth={2.5} />
                </button>
              </div>
            </div>

            {/* Contenido Modal */}
            <div className="flex-1 overflow-y-auto overscroll-y-contain p-6 space-y-5">
              
              {selectedReserva.id === 'walkin' ? (
                // Lógica de Walk-In
                <div className="space-y-5">
                  
                  {/* 1. Fechas y Noches */}
                  <div className="grid grid-cols-2 gap-3.5">
                    <div>
                      <label className="text-[11px] font-semibold text-zinc-500 uppercase tracking-widest pl-0.5 mb-1.5 block">Check-In (Entrada)</label>
                      <input
                        key={todayStr ? `walkin-in-${todayStr}` : 'walkin-in-loading'}
                        type="date"
                        max={todayStr}
                        value={selectedReserva.check_in}
                        onChange={e => {
                          let newIn = e.target.value;
                          if (newIn > todayStr) {
                            alert("Un Walk-In no puede tener fecha de check-in futura. Para fechas futuras, por favor registra una Reserva.");
                            newIn = todayStr;
                          }
                          // Recalcular el check-out manteniendo las noches actuales
                          const currentNights = getNightsBetweenDates(selectedReserva.check_in, selectedReserva.check_out);
                          const newOut = addDaysToDateStr(newIn, currentNights);
                          
                          setSelectedReserva({ 
                            ...selectedReserva, 
                            check_in: newIn, 
                            check_out: newOut, 
                            room: '', 
                            unit_id: '',
                            groupRooms: [] 
                          });
                          fetchAvailability(newIn, newOut);
                        }}
                        className="w-full bg-[#fafafa] border border-zinc-200/80 rounded-xl p-3.5 text-zinc-900 font-semibold text-[16px] focus:bg-white focus:border-zinc-400 focus:ring-4 focus:ring-zinc-900/5 transition-all outline-none block"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] font-semibold text-zinc-500 uppercase tracking-widest pl-0.5 mb-1.5 block">Noches</label>
                      <div className="relative flex items-center w-full bg-[#fafafa] border border-zinc-200/80 rounded-xl h-14 focus-within:bg-white focus-within:border-zinc-400 focus-within:ring-4 focus-within:ring-zinc-900/5 transition-all">
                        <button
                          type="button"
                          onClick={() => {
                            const current = Number(typedNights) || 1;
                            const num = Math.max(1, current - 1);
                            setTypedNights(String(num));
                            const newOut = addDaysToDateStr(selectedReserva.check_in, num);
                            setSelectedReserva({ ...selectedReserva, check_out: newOut, room: '', unit_id: '', groupRooms: [] });
                            fetchAvailability(selectedReserva.check_in, newOut);
                          }}
                          className="w-12 h-full flex items-center justify-center text-zinc-500 hover:text-zinc-800 transition-colors border-r border-zinc-200/50 hover:bg-zinc-100/50 active:bg-zinc-100 rounded-l-xl select-none"
                        >
                          <Minus size={16} strokeWidth={2.5} />
                        </button>
                        <input
                          type="number"
                          min={1}
                          value={typedNights}
                          onChange={e => {
                            const val = e.target.value;
                            setTypedNights(val);
                            const num = Number(val);
                            if (num > 0) {
                              const newOut = addDaysToDateStr(selectedReserva.check_in, num);
                              setSelectedReserva({ ...selectedReserva, check_out: newOut, room: '', unit_id: '', groupRooms: [] });
                              fetchAvailability(selectedReserva.check_in, newOut);
                            }
                          }}
                          onBlur={() => {
                            const num = Math.max(1, Number(typedNights) || 1);
                            setTypedNights(String(num));
                            const newOut = addDaysToDateStr(selectedReserva.check_in, num);
                            setSelectedReserva({ ...selectedReserva, check_out: newOut, room: '', unit_id: '', groupRooms: [] });
                            fetchAvailability(selectedReserva.check_in, newOut);
                          }}
                          className="flex-1 min-w-0 h-full text-center bg-transparent border-0 text-zinc-900 font-semibold text-[16px] outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const current = Number(typedNights) || 1;
                            const num = current + 1;
                            setTypedNights(String(num));
                            const newOut = addDaysToDateStr(selectedReserva.check_in, num);
                            setSelectedReserva({ ...selectedReserva, check_out: newOut, room: '', unit_id: '', groupRooms: [] });
                            fetchAvailability(selectedReserva.check_in, newOut);
                          }}
                          className="w-12 h-full flex items-center justify-center text-zinc-500 hover:text-zinc-800 transition-colors border-l border-zinc-200/50 hover:bg-zinc-100/50 active:bg-zinc-100 rounded-r-xl select-none"
                        >
                          <Plus size={16} strokeWidth={2.5} />
                        </button>
                      </div>
                    </div>
                  </div>

                  {selectedReserva.check_out && (
                    <div className="text-[12px] font-medium text-zinc-500 bg-zinc-50 border border-zinc-200/60 p-3.5 rounded-xl flex items-center gap-2 animate-in fade-in duration-200 shadow-[0_2px_8px_rgba(0,0,0,0.02)]">
                      <span className="font-semibold uppercase tracking-wider text-[10px] text-zinc-400">Check-Out (Salida):</span>
                      <span className="font-bold text-zinc-800">
                        {format(parseISO(selectedReserva.check_out), "EEEE, d 'de' MMMM 'de' yyyy", { locale: es })}
                      </span>
                    </div>
                  )}

                  {/* 2. Seleccionar Habitación */}
                  <div className="space-y-3 pt-2">
                    <label className="text-[11px] font-semibold text-zinc-500 uppercase tracking-widest pl-0.5">Seleccionar Habitación Libre {checkingAvail && '· buscando...'}</label>

                    {roomInventory.length > 0 ? (
                      <div className="space-y-4">
                        {roomInventory.map((roomGroup: any) => (
                          <div key={roomGroup.roomId} className="bg-zinc-50 border border-zinc-200/60 rounded-xl p-3">
                            <h4 className="text-[12px] font-bold text-zinc-700 mb-2">{roomGroup.name}</h4>
                            <div className="flex flex-wrap gap-2">
                              {roomGroup.units.map((u: any) => {
                                const isSelected = selectedReserva.groupRooms?.some(gr => gr.roomId === roomGroup.roomId && gr.unitId === u.unitId) || (selectedReserva.room === roomGroup.roomId && selectedReserva.unit_id === u.unitId);
                                return (
                                  <button
                                    key={u.unitId}
                                    type="button"
                                    disabled={!u.isAvailable}
                                    onClick={() => {
                                      const currentGroup = selectedReserva.groupRooms || [];
                                      let baseGroup = currentGroup;
                                      if (baseGroup.length === 0 && selectedReserva.room && selectedReserva.unit_id) {
                                        baseGroup = [{
                                          roomId: selectedReserva.room,
                                          unitId: selectedReserva.unit_id,
                                          name: getUnitNumberFromInventory(selectedReserva.room, selectedReserva.unit_id, roomInventory)
                                        }];
                                      }

                                      const exists = baseGroup.some(gr => gr.roomId === roomGroup.roomId && gr.unitId === u.unitId);
                                      let newGroup;
                                      if (exists) {
                                        newGroup = baseGroup.filter(gr => !(gr.roomId === roomGroup.roomId && gr.unitId === u.unitId));
                                      } else {
                                        newGroup = [...baseGroup, { roomId: roomGroup.roomId, unitId: u.unitId, name: u.name }];
                                      }
                                      
                                      const last = newGroup[newGroup.length - 1];
                                      setSelectedReserva({
                                        ...selectedReserva,
                                        groupRooms: newGroup,
                                        room: last ? last.roomId : '',
                                        unit_id: last ? last.unitId : ''
                                      });
                                    }}
                                    className={`px-3 py-1.5 rounded-lg text-[13px] font-semibold transition-all ${
                                      !u.isAvailable
                                        ? 'bg-zinc-200/50 text-zinc-400 cursor-not-allowed line-through'
                                        : isSelected
                                        ? 'bg-zinc-900 text-white shadow-md scale-105'
                                        : 'bg-white border border-zinc-200 text-zinc-700 hover:border-zinc-400 hover:bg-zinc-100'
                                    }`}
                                  >
                                    {u.name}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="text-[13px] text-zinc-500 bg-zinc-50 p-4 rounded-xl border border-zinc-200">Ingresa fechas válidas para buscar disponibilidad.</div>
                    )}
                  </div>

                  {selectedReserva.groupRooms && selectedReserva.groupRooms.length > 0 && (
                    <div className="bg-blue-50 border border-blue-200/60 rounded-xl p-3 space-y-1.5 animate-in fade-in duration-200">
                      <span className="text-[10px] font-bold text-blue-700 uppercase tracking-widest block">Habitaciones Seleccionadas ({selectedReserva.groupRooms.length})</span>
                      <div className="flex flex-wrap gap-1.5">
                        {selectedReserva.groupRooms.map(gr => (
                          <span key={`${gr.roomId}_${gr.unitId}`} className="px-2.5 py-1 bg-white border border-blue-200 text-blue-800 text-[11px] font-black rounded-lg shadow-sm flex items-center gap-1">
                            {gr.name}
                            <button
                              type="button"
                              onClick={() => {
                                const newGroup = selectedReserva.groupRooms!.filter(x => !(x.roomId === gr.roomId && x.unitId === gr.unitId));
                                const last = newGroup[newGroup.length - 1];
                                setSelectedReserva({
                                  ...selectedReserva,
                                  groupRooms: newGroup,
                                  room: last ? last.roomId : '',
                                  unit_id: last ? last.unitId : ''
                                });
                              }}
                              className="w-3.5 h-3.5 rounded-full hover:bg-zinc-100 flex items-center justify-center text-blue-500 hover:text-blue-700 transition-colors"
                            >
                              <X size={10} strokeWidth={3} />
                            </button>
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* 3. Datos del Huésped (se muestran solo tras seleccionar una habitación) */}
                  {((selectedReserva.groupRooms && selectedReserva.groupRooms.length > 0) || selectedReserva.unit_id) && (
                    <div className="space-y-5 pt-2 animate-in fade-in slide-in-from-top-4 duration-300">
                      <div>
                        <label className="text-[11px] font-semibold text-zinc-500 uppercase tracking-widest pl-0.5 mb-1.5 block">Nombre del Huésped</label>
                        <input
                          type="text"
                          value={selectedReserva.guest_name}
                          onChange={e => setSelectedReserva({ ...selectedReserva, guest_name: e.target.value })}
                          placeholder="Ej. Carlos Slim"
                          className="w-full bg-[#fafafa] border border-zinc-200/80 rounded-xl p-3.5 text-zinc-900 font-semibold text-[16px] focus:bg-white focus:border-zinc-400 focus:ring-4 focus:ring-zinc-900/5 transition-all outline-none placeholder:font-medium placeholder:text-zinc-400"
                        />
                      </div>
                      <div>
                        <label className="text-[11px] font-semibold text-zinc-500 uppercase tracking-widest pl-0.5 mb-1.5 block">N. Móvil</label>
                        <input
                          type="text"
                          value={selectedReserva.guest_phone ?? ''}
                          onChange={e => setSelectedReserva({ ...selectedReserva, guest_phone: e.target.value })}
                          placeholder="Ej. +52 55 1234 5678"
                          className="w-full bg-[#fafafa] border border-zinc-200/80 rounded-xl p-3.5 text-zinc-900 font-semibold text-[16px] focus:bg-white focus:border-zinc-400 focus:ring-4 focus:ring-zinc-900/5 transition-all outline-none placeholder:font-medium placeholder:text-zinc-400"
                        />
                      </div>
                      <div className="grid grid-cols-2 gap-3.5">
                        <div className="space-y-1.5">
                          <label className="text-[11px] font-semibold text-zinc-500 uppercase tracking-widest pl-0.5 block">Adultos</label>
                          <div className="flex items-center w-full bg-[#fafafa] border border-zinc-200/80 rounded-xl h-14 focus-within:bg-white focus-within:border-zinc-400 focus-within:ring-4 focus-within:ring-zinc-900/5 transition-all">
                            <button
                              type="button"
                              onClick={() => {
                                const val = Math.max(1, Number(selectedReserva.num_adult === undefined ? 1 : selectedReserva.num_adult) - 1);
                                setSelectedReserva({ ...selectedReserva, num_adult: val });
                              }}
                              className="w-12 h-full flex items-center justify-center text-zinc-500 hover:text-zinc-800 transition-colors border-r border-zinc-200/50 hover:bg-zinc-100/50 active:bg-zinc-100 rounded-l-xl select-none"
                            >
                              <Minus size={16} strokeWidth={2.5} />
                            </button>
                            <input 
                              type="number" 
                              required
                              min={1}
                              className="flex-1 min-w-0 h-full text-center bg-transparent border-0 text-zinc-900 font-semibold text-[16px] outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                              value={selectedReserva.num_adult === undefined ? 1 : selectedReserva.num_adult}
                              onChange={e => {
                                const val = e.target.value;
                                if (val === '') {
                                  setSelectedReserva({ ...selectedReserva, num_adult: '' as any });
                                  return;
                                }
                                const num = Number(val);
                                if (isNaN(num)) return;
                                setSelectedReserva({ ...selectedReserva, num_adult: num });
                              }}
                              onBlur={() => {
                                const num = Math.max(1, Number(selectedReserva.num_adult) || 1);
                                setSelectedReserva({ ...selectedReserva, num_adult: num });
                              }}
                            />
                            <button
                              type="button"
                              onClick={() => {
                                const val = Number(selectedReserva.num_adult === undefined ? 1 : selectedReserva.num_adult) + 1;
                                setSelectedReserva({ ...selectedReserva, num_adult: val });
                              }}
                              className="w-12 h-full flex items-center justify-center text-zinc-500 hover:text-zinc-800 transition-colors border-l border-zinc-200/50 hover:bg-zinc-100/50 active:bg-zinc-100 rounded-r-xl select-none"
                            >
                              <Plus size={16} strokeWidth={2.5} />
                            </button>
                          </div>
                        </div>
                        <div className="space-y-1.5">
                          <label className="text-[11px] font-semibold text-zinc-500 uppercase tracking-widest pl-0.5 block">Niños</label>
                          <div className="flex items-center w-full bg-[#fafafa] border border-zinc-200/80 rounded-xl h-14 focus-within:bg-white focus-within:border-zinc-400 focus-within:ring-4 focus-within:ring-zinc-900/5 transition-all">
                            <button
                              type="button"
                              onClick={() => {
                                const val = Math.max(0, Number(selectedReserva.num_child === undefined ? 0 : selectedReserva.num_child) - 1);
                                setSelectedReserva({ ...selectedReserva, num_child: val });
                              }}
                              className="w-12 h-full flex items-center justify-center text-zinc-500 hover:text-zinc-800 transition-colors border-r border-zinc-200/50 hover:bg-zinc-100/50 active:bg-zinc-100 rounded-l-xl select-none"
                            >
                              <Minus size={16} strokeWidth={2.5} />
                            </button>
                            <input 
                              type="number" 
                              required
                              min={0}
                              className="flex-1 min-w-0 h-full text-center bg-transparent border-0 text-zinc-900 font-semibold text-[16px] outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                              value={selectedReserva.num_child === undefined ? 0 : selectedReserva.num_child}
                              onChange={e => {
                                const val = e.target.value;
                                if (val === '') {
                                  setSelectedReserva({ ...selectedReserva, num_child: '' as any });
                                  return;
                                }
                                const num = Number(val);
                                if (isNaN(num)) return;
                                setSelectedReserva({ ...selectedReserva, num_child: num });
                              }}
                              onBlur={() => {
                                const num = Math.max(0, Number(selectedReserva.num_child) || 0);
                                setSelectedReserva({ ...selectedReserva, num_child: num });
                              }}
                            />
                            <button
                              type="button"
                              onClick={() => {
                                const val = Number(selectedReserva.num_child === undefined ? 0 : selectedReserva.num_child) + 1;
                                setSelectedReserva({ ...selectedReserva, num_child: val });
                              }}
                              className="w-12 h-full flex items-center justify-center text-zinc-500 hover:text-zinc-800 transition-colors border-l border-zinc-200/50 hover:bg-zinc-100/50 active:bg-zinc-100 rounded-r-xl select-none"
                            >
                              <Plus size={16} strokeWidth={2.5} />
                            </button>
                          </div>
                        </div>
                      </div>

                      {walkinMaxCapacity > 0 && (
                        <div className={`text-[12px] font-bold mt-1.5 pl-0.5 ${
                          (Number(selectedReserva.num_adult || 1) + Number(selectedReserva.num_child || 0)) > walkinMaxCapacity
                            ? 'text-rose-600 animate-pulse'
                            : 'text-emerald-600'
                        }`}>
                          {(Number(selectedReserva.num_adult || 1) + Number(selectedReserva.num_child || 0)) > walkinMaxCapacity
                            ? `⚠️ Límite de capacidad excedido. Máximo permitido: ${walkinMaxCapacity} personas.`
                            : walkinMaxCapacity > walkinBaseCapacity
                              ? `✓ Capacidad permitida. Incluidas: ${walkinBaseCapacity} · Adicionales con cargo: ${walkinMaxCapacity - walkinBaseCapacity} (Máx: ${walkinMaxCapacity} personas).`
                              : `✓ Capacidad permitida: ${walkinMaxCapacity} personas (sin cargos adicionales).`}
                        </div>
                      )}

                      {selectedReserva.id !== 'walkin' && (
                        <div>
                          <label className="text-[11px] font-semibold text-zinc-500 uppercase tracking-widest pl-0.5 mb-1.5 block">Nota / Comentarios (Opcional)</label>
                          <textarea
                            value={selectedReserva.notes || ''}
                            onChange={e => setSelectedReserva({ ...selectedReserva, notes: e.target.value })}
                            placeholder="Ej. Requiere factura, check-in temprano..."
                            className="w-full bg-[#fafafa] border border-zinc-200/80 rounded-xl p-3.5 text-zinc-900 font-semibold text-[16px] focus:bg-white focus:border-zinc-400 focus:ring-4 focus:ring-zinc-900/5 transition-all outline-none placeholder:font-medium placeholder:text-zinc-400 h-20 resize-none"
                          />
                        </div>
                      )}

                      {/* Pricing Section (Walk-In) */}
                      {selectedReserva.id === 'walkin' ? (() => {
                        const { roomDetails, totalStay } = calculateWalkinPrices(selectedReserva);

                        const group = selectedReserva.groupRooms && selectedReserva.groupRooms.length > 0
                          ? selectedReserva.groupRooms
                          : [{ roomId: selectedReserva.room, unitId: selectedReserva.unit_id || '', name: getUnitNumberFromInventory(selectedReserva.room, selectedReserva.unit_id || '', roomInventory) }];
                        
                        const distributedGuests = distributeGuestsInRooms(group, Number(selectedReserva.num_adult || 1), Number(selectedReserva.num_child || 0));
                        let totalExtra = 0;
                        group.forEach((rm) => {
                          const dist = distributedGuests.find(d => d.roomId === rm.roomId && d.unitId === rm.unitId) || { adults: 1, children: 0 };
                          const capRules = getCapacityRules(rm.roomId, capacitySettings || undefined);
                          const totalGuests = dist.adults + dist.children;
                          const extraGuests = Math.max(0, totalGuests - capRules.base);
                          totalExtra += extraGuests;
                        });
                        const extraGuestPrice = capacitySettings?.extra_guest_price !== undefined ? Number(capacitySettings.extra_guest_price) : 500;
                        const defaultSurchargeTotal = totalExtra * extraGuestPrice;
                        const hasExtraGuests = totalExtra > 0 || (selectedReserva.extra_guest_surcharge !== '' && Number(selectedReserva.extra_guest_surcharge) !== 0);

                        return (
                          <div className="space-y-4 pt-1">
                            <label className="text-[11px] font-bold text-zinc-500 uppercase tracking-widest pl-0.5 block">
                              Tarifas por Habitación
                            </label>
                            <div className="space-y-2.5 max-h-[220px] overflow-y-auto pr-1">
                              {roomDetails.map((room) => {
                                const key = `${room.roomId}_${room.unitId}`;
                                return (
                                  <div 
                                    key={key} 
                                    className="flex items-center justify-between gap-3 p-3.5 bg-white border border-zinc-200/80 rounded-2xl hover:border-zinc-300 transition-all shadow-[0_2px_8px_rgba(0,0,0,0.015)]"
                                  >
                                    <div className="flex flex-col">
                                      <span className="text-[13px] font-bold text-zinc-800 leading-snug">{room.name}</span>
                                      <span className="text-[10px] text-zinc-500 font-medium mt-0.5">
                                        Sugerido: ${room.suggestedDailyRate.toLocaleString('es-MX')} · ({room.adults}A / {room.children}N)
                                      </span>
                                    </div>
                                    <div className="relative w-32 shrink-0">
                                      <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[13px] font-bold text-zinc-400">$</span>
                                      <input
                                        type="number"
                                        placeholder="0"
                                        className="w-full bg-[#fafafa] border border-zinc-200/80 focus:bg-white focus:border-zinc-400 rounded-xl py-2 pl-7 pr-3 text-right text-[15px] font-bold text-zinc-900 transition-all outline-none"
                                        value={groupRoomRates[key] !== undefined ? groupRoomRates[key] : String(room.suggestedDailyRate)}
                                        onChange={e => {
                                          const val = e.target.value;
                                          setGroupRoomRates(prev => ({
                                            ...prev,
                                            [key]: val
                                          }));
                                        }}
                                      />
                                    </div>
                                  </div>
                                );
                              })}
                            </div>

                            {/* Cargos por Personas Adicionales */}
                            {hasExtraGuests && (
                              <div className="space-y-1.5 animate-in fade-in duration-200">
                                <div className="flex justify-between items-center pr-1">
                                  <label className="text-[11px] font-bold text-zinc-500 uppercase tracking-widest pl-0.5">
                                    Cargos Personas Adicionales (Total por Noche, Impuestos Incluidos)
                                  </label>
                                  {selectedReserva.extra_guest_surcharge !== '' && (
                                    <button
                                      type="button"
                                      onClick={() => setSelectedReserva(prev => prev ? { ...prev, extra_guest_surcharge: '' } : null)}
                                      className="text-[10px] font-bold text-blue-600 hover:underline"
                                    >
                                      Restablecer a sugerido
                                    </button>
                                  )}
                                </div>
                                <div className="relative">
                                  <span className="absolute left-3.5 top-1/2 -translate-y-1/2 font-semibold text-zinc-400">$</span>
                                  <input
                                    type="number"
                                    placeholder={String(defaultSurchargeTotal)}
                                    className="w-full bg-white border border-blue-400 focus:ring-4 focus:ring-blue-900/10 text-zinc-900 shadow-sm rounded-xl p-3.5 pl-8 text-[16px] font-semibold transition-all outline-none"
                                    value={selectedReserva.extra_guest_surcharge || ''}
                                    onChange={e => {
                                      const val = e.target.value;
                                      setSelectedReserva(prev => prev ? { ...prev, extra_guest_surcharge: val } : null);
                                    }}
                                  />
                                </div>
                              </div>
                            )}

                            <div className="grid grid-cols-2 gap-3.5 pt-1">
                              {/* Noches */}
                              <div className="space-y-1.5">
                                <label className="text-[11px] font-semibold text-zinc-500 uppercase tracking-widest pl-0.5 block">Noches</label>
                                <input 
                                  type="text" 
                                  readOnly 
                                  className="w-full bg-zinc-100 border border-zinc-200/80 text-zinc-650 cursor-not-allowed rounded-xl p-3.5 text-[15px] font-semibold transition-all outline-none"
                                  value={`${Math.ceil(Math.abs(new Date(selectedReserva.check_out).getTime() - new Date(selectedReserva.check_in).getTime()) / (1000 * 60 * 60 * 24)) || 1} Noches`}
                                />
                              </div>
                              {/* Tarifa Total */}
                              <div className="space-y-1.5">
                                <label className="text-[11px] font-semibold text-zinc-500 uppercase tracking-widest pl-0.5 block">Tarifa Total</label>
                                <div className="relative">
                                  <span className="absolute left-3.5 top-1/2 -translate-y-1/2 font-semibold text-zinc-400">$</span>
                                  <input 
                                    type="number" 
                                    placeholder="0.00"
                                    readOnly
                                    className="w-full bg-zinc-100 border border-zinc-200/80 text-zinc-650 cursor-not-allowed rounded-xl p-3.5 pl-8 text-[16px] font-semibold transition-all outline-none"
                                    value={totalStay || 0}
                                  />
                                </div>
                              </div>
                            </div>
                          </div>
                        );
                      })() : (
                        <div className="grid grid-cols-2 gap-3.5 pt-1">
                          {/* Tarifa Diaria */}
                          <div className="space-y-1.5">
                            <div className="flex justify-between items-center pr-1">
                              <label className="text-[11px] font-semibold text-zinc-500 uppercase tracking-widest pl-0.5">Tarifa Diaria (x Hab)</label>
                              <button 
                                type="button" 
                                onClick={() => isPriceUnlocked ? setIsPriceUnlocked(false) : setShowPinModal(true)}
                                className="text-[10px] font-bold text-blue-600 flex items-center gap-1"
                              >
                                {isPriceUnlocked ? <Unlock size={12} /> : <Lock size={12} />}
                                {isPriceUnlocked ? 'Bloquear' : 'Modificar'}
                              </button>
                            </div>
                            <div className="relative">
                              <span className="absolute left-3.5 top-1/2 -translate-y-1/2 font-semibold text-zinc-400">$</span>
                              <input 
                                type="number" 
                                placeholder="0.00"
                                readOnly={!isPriceUnlocked}
                                className={`w-full border rounded-xl p-3.5 pl-8 text-[16px] font-semibold transition-all outline-none ${
                                  isPriceUnlocked
                                    ? 'bg-white border-blue-400 focus:ring-4 focus:ring-blue-900/10 text-zinc-900 shadow-sm' 
                                    : 'bg-zinc-100 border-zinc-200/80 text-zinc-650 cursor-not-allowed'
                                }`}
                                value={selectedReserva.daily_rate || ''}
                                onChange={e => {
                                  setIsDailyRateEdited(true);
                                  setSelectedReserva({ ...selectedReserva, daily_rate: e.target.value });
                                }}
                              />
                            </div>
                          </div>

                          {/* Tarifa Total */}
                          <div className="space-y-1.5">
                            <label className="text-[11px] font-semibold text-zinc-500 uppercase tracking-widest pl-0.5">Tarifa Total</label>
                            <div className="relative">
                              <span className="absolute left-3.5 top-1/2 -translate-y-1/2 font-semibold text-zinc-400">$</span>
                              <input 
                                type="number" 
                                placeholder="0.00"
                                readOnly
                                className="w-full bg-zinc-100 border border-zinc-200/80 text-zinc-650 cursor-not-allowed rounded-xl p-3.5 pl-8 text-[16px] font-semibold transition-all outline-none"
                                value={selectedReserva.price_estimate || 0}
                              />
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                // Información Reserva Existente (Editable)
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
                      {siblingBookings.length > 0 && (() => {
                        const totalGroupAdults = groupBookings.reduce((sum, b) => sum + Number(b.num_adult || 1), 0);
                        const totalGroupChildren = groupBookings.reduce((sum, b) => sum + Number(b.num_child || 0), 0);
                        const totalGroupGuests = totalGroupAdults + totalGroupChildren;
                        return (
                          <span className="inline-flex items-center gap-1.5 text-[9px] font-black text-indigo-700 bg-indigo-50 border border-indigo-150 px-2.5 py-0.5 rounded-full uppercase tracking-wider mt-1.5">
                            🏨 Total Grupo: {totalGroupAdults}A{totalGroupChildren > 0 ? ` / ${totalGroupChildren}N` : ''} ({totalGroupGuests} pax) en {groupBookings.length} hab.
                          </span>
                        );
                      })()}
                    </div>
                  </div>


                  {/* 2. Teléfono WhatsApp del Huésped (Con selector de país y obligatorio para OTAs) */}
                  <GuestContactField
                    key={`contacto-${selectedReserva.id}`}
                    bookingIds={[selectedReserva.id]}
                    email={selectedReserva.guest_email || selectedReserva.email}
                    onSaved={(email) => {
                      setSelectedReserva(prev => prev ? { ...prev, guest_email: email, email } : null);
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
                        alwaysRequired={!selectedReserva.checked_in}
                      />
                    )}
                  />


                  {/* Ajustes del Portal del Huésped (directas y Expedia, sin anticipo; Airbnb y Booking llegan pagadas) */}
                  {getRole() === 'admin' && 
                   selectedReserva &&
                   selectedReserva.id !== 'walkin' &&
                   !['Airbnb', 'Booking.com'].includes(selectedReserva.channel || '') && 
                   Number(selectedReserva.deposit || 0) === 0 && (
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
                  {selectedReserva && selectedReserva.id !== 'walkin' && (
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
                          className="text-[11px] font-bold text-blue-600 hover:text-blue-700 bg-blue-50/50 hover:bg-blue-100/50 border border-blue-100 px-2.5 py-1.5 rounded-xl transition-colors cursor-pointer"
                        >
                          Reasignar 🔀
                        </button>
                      )}
                    </div>

                    {isReassigning && (() => {
                      const LOCAL_ROOMS = ['500','501','502','503','504','505','506','507','601','602','603','604','605','606','607'];
                      const isLocalBooking = LOCAL_ROOMS.some(lr => (selectedReserva.room || '').includes(lr));
                      const userRole = getRole();
                      const currentRoomClean = (selectedReserva.room || '').replace(/[^0-9]/g, '');
                      const currentGroup = PHYSICAL_ROOM_GROUPS.find(g => g.rooms.includes(currentRoomClean));

                      const filteredGroups = PHYSICAL_ROOM_GROUPS
                        .map(group => ({
                          ...group,
                          rooms: group.rooms.filter(r => isLocalBooking ? LOCAL_ROOMS.includes(r) : !LOCAL_ROOMS.includes(r))
                        }))
                        .filter(group => {
                          if (group.rooms.length === 0) return false;
                          // Si NO es admin, restringir ÚNICAMENTE a la misma categoría/grupo que la habitación actual
                          if (userRole !== 'admin' && currentGroup) {
                            return group.category === currentGroup.category;
                          }
                          return true;
                        });
                      return (
                      <div className="bg-blue-50/50 border border-blue-100 p-4 rounded-2xl space-y-3 animate-in slide-in-from-top-2 duration-200 text-left">
                        <div>
                          <label className="block text-[10px] font-extrabold text-blue-800 uppercase tracking-widest mb-1.5">
                            Seleccionar Nueva Habitación {isLocalBooking ? '(Local)' : '(Filtro de Disponibilidad)'}
                          </label>
                          <select
                            value={targetRoomName}
                            onChange={e => {
                              setTargetRoomName(e.target.value);
                            }}
                            disabled={loadingAvailability}
                            className="w-full bg-white border border-zinc-200 rounded-xl px-3 py-2.5 outline-none text-[13px] font-semibold text-zinc-900 focus:ring-2 focus:ring-blue-600/10 cursor-pointer shadow-sm disabled:opacity-50"
                          >
                            <option value="" disabled>
                              {loadingAvailability ? '⏳ Buscando disponibilidad...' : 'Selecciona habitación...'}
                            </option>
                            {filteredGroups.map(group => (
                              <optgroup key={group.category} label={group.category}>
                                {group.rooms.map(roomNum => {
                                  const isAvail = availableRooms[roomNum] === true;
                                  const isCurrent = (selectedReserva.room || '').includes(roomNum);
                                  const totalGuests = Number(selectedReserva.num_adult || 1) + Number(selectedReserva.num_child || 0);
                                  const capRules = getCapacityRules(roomNum, capacitySettings || undefined);
                                  const exceedsCapacity = totalGuests > capRules.max;
                                  return (
                                    <option key={roomNum} value={roomNum} disabled={!isAvail || isCurrent || exceedsCapacity}>
                                      Habitación {roomNum} {isCurrent ? '(Actual)' : !isAvail ? (loadingAvailability ? '⏳ (Analizando...)' : '🔴 (Ocupada)') : exceedsCapacity ? `⚠️ (Capacidad excedida: máx ${capRules.max} huéspedes)` : '🟢 (Disponible)'}
                                    </option>
                                  );
                                })}
                              </optgroup>
                            ))}
                          </select>
                        </div>

                        {/* PREVIEW DE NUEVO PRECIO ANTES DE CONFIRMAR */}
                        {!isOtaRes && !isCategoryChanged && targetRoomName && selectedReserva && (() => {
                          const nights = selectedReserva.nights || 1;
                          const checkIn = selectedReserva.check_in;
                          const checkOut = selectedReserva.check_out;
                          const numAdult = Number(selectedReserva.num_adult || 1);
                          const numChild = Number(selectedReserva.num_child || 0);
                          const newTotal = getDirectTotalForStay(targetRoomName, checkIn, checkOut, undefined, numAdult, numChild, capacitySettings || undefined);
                          const newPPN = newTotal > 0 ? Math.round(newTotal / nights) : 0;
                          const oldPPN = selectedReserva.price_per_night || Math.round(Number(selectedReserva.price_estimate || 0) / nights);
                          const changed = newPPN !== oldPPN;
                          if (newPPN === 0) return null;
                          return (
                            <div className={`rounded-xl border px-4 py-3 flex items-center justify-between gap-3 ${
                              changed ? 'bg-amber-50 border-amber-200' : 'bg-emerald-50 border-emerald-200'
                            }`}>
                              <div>
                                <p className={`text-[9.5px] font-black uppercase tracking-widest ${
                                  changed ? 'text-amber-700' : 'text-emerald-700'
                                }`}>
                                  {changed ? '⚠️ Nuevo precio estimado' : '✅ Mismo precio'}
                                </p>
                                <p className={`text-[17px] font-black mt-0.5 ${
                                  changed ? 'text-amber-900' : 'text-emerald-900'
                                }`}>
                                  {fmtCurrency(newPPN, selectedReserva.guest_name)}
                                  <span className="text-[11px] font-semibold ml-1 opacity-70">/ noche</span>
                                </p>
                                <p className="text-[11px] text-zinc-500 font-medium mt-0.5">
                                  Total: {fmtCurrency(newTotal, selectedReserva.guest_name)}
                                  {changed && <span className="ml-1.5 text-zinc-400 line-through">{fmtCurrency(Number(selectedReserva.price_estimate || 0), selectedReserva.guest_name)}</span>}
                                </p>
                              </div>
                              {changed && (
                                <div className="text-right">
                                  <p className="text-[9px] text-amber-600 font-bold uppercase">Anterior</p>
                                  <p className="text-[13px] font-extrabold text-amber-800">{fmtCurrency(oldPPN, selectedReserva.guest_name)}</p>
                                  <p className="text-[10px] text-amber-600 font-semibold">/noche</p>
                                </div>
                              )}
                            </div>
                          );
                        })()}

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

                  {/* 4. Canal reservado (directo, Airbnb, Booking, Google, WhatsApp) */}
                  <div className="bg-zinc-50 border border-zinc-200/80 p-4 rounded-2xl flex justify-between items-center shadow-[0_2px_8px_rgba(0,0,0,0.01)]">
                    <div>
                      <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest block mb-0.5">Canal reservado</span>
                      {(() => {
                        const badge = getChannelBadge(selectedReserva.channel);
                        return (
                          <span className={`px-2.5 py-1 font-bold rounded-lg text-[11px] uppercase tracking-wide inline-block mt-1 ${badge.className}`}>
                            {badge.emoji} {badge.label}
                          </span>
                        );
                      })()}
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
                        {fmtCurrency(
                          selectedReserva.id === 'walkin'
                            ? (selectedReserva.price_per_night || 0)
                            : Math.round(Number(editedPrice !== '' ? editedPrice : (selectedReserva.price_estimate || 0)) / (selectedReserva.nights || 1)),
                          selectedReserva.guest_name
                        )}
                      </p>
                    </div>
                  </div>

                  {/* 6. Total de la reserva */}
                  <div className="bg-zinc-50 border border-zinc-200/80 p-4 rounded-2xl flex justify-between items-center shadow-[0_2px_8px_rgba(0,0,0,0.01)]">
                    <div>
                      <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest block mb-0.5">Total de la reserva</span>
                      <p className="text-[15px] font-black text-zinc-950 mt-0.5">
                        {fmtCurrency(
                          selectedReserva.id === 'walkin'
                            ? (selectedReserva.price_estimate || 0)
                            : Number(editedPrice !== '' ? editedPrice : (selectedReserva.price_estimate || 0)),
                          selectedReserva.guest_name
                        )}
                      </p>
                    </div>
                  </div>

                  {/* Desglose de Impuestos (Mapeado desde Invoice Beds24) */}
                  {selectedReserva.taxes && selectedReserva.taxes.total > 0 && (
                    <div className="bg-zinc-50 border border-zinc-200/80 p-4 rounded-2xl shadow-[0_2px_8px_rgba(0,0,0,0.01)] space-y-2.5">
                      <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest block mb-1">Impuestos (Factura Beds24)</span>
                      
                      <div className="flex justify-between items-center text-[13px]">
                        <span className="text-zinc-500 font-semibold">IVA (16%):</span>
                        <span className="font-extrabold text-zinc-900">
                          {fmtCurrency(selectedReserva.taxes.iva, selectedReserva.guest_name)}
                        </span>
                      </div>

                      <div className="flex justify-between items-center text-[13px]">
                        <span className="text-zinc-500 font-semibold">ISH (3%):</span>
                        <span className="font-extrabold text-zinc-900">
                          {fmtCurrency(selectedReserva.taxes.ish, selectedReserva.guest_name)}
                        </span>
                      </div>

                      {selectedReserva.taxes.otros > 0 && (
                        <div className="flex justify-between items-center text-[13px]">
                          <span className="text-zinc-500 font-semibold">Otros Impuestos:</span>
                          <span className="font-extrabold text-zinc-900">
                            {fmtCurrency(selectedReserva.taxes.otros, selectedReserva.guest_name)}
                          </span>
                        </div>
                      )}

                      <div className="border-t border-zinc-200/60 pt-2.5 flex justify-between items-center text-[13px] font-black">
                        <span className="text-zinc-700">Total Impuestos:</span>
                        <span className="text-zinc-950">
                          {fmtCurrency(selectedReserva.taxes.total, selectedReserva.guest_name)}
                        </span>
                      </div>
                    </div>
                  )}

                  {/* 7. Anticipo depositado / Total Pagado */}
                  <div className="bg-zinc-50 border border-zinc-200/80 p-4 rounded-2xl flex justify-between items-center shadow-[0_2px_8px_rgba(0,0,0,0.01)]">
                    <div>
                      {(() => {
                        const isOta = !!(selectedReserva?.channel && CHANNEL_COLLECT_OTAS.some(c => (selectedReserva.channel || '').toLowerCase().includes(c)));
                        const isCheckedIn = selectedReserva?.checked_in === true;
                        const currentPrice = selectedReserva.id === 'walkin'
                          ? (selectedReserva.price_estimate || 0)
                          : Number(editedPrice !== '' ? editedPrice : (selectedReserva.price_estimate || 0));
                        const currentDep = selectedReserva.id === 'walkin'
                          ? 0
                          : Number(editedDeposit !== '' ? editedDeposit : (selectedReserva.deposit || 0));
                        const isFullyPaid = isCheckedIn || (!isOta && currentPrice > 0 && currentDep >= currentPrice);

                        return (
                          <>
                            <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest block mb-0.5">
                              {isFullyPaid ? "Total Pagado (Liquidado)" : "Anticipo depositado"}
                            </span>
                            <p className="text-[15px] font-extrabold text-emerald-600 mt-0.5">
                              {fmtCurrency(currentDep, selectedReserva.guest_name)}
                              {isFullyPaid && (
                                <span className="ml-2 text-[10px] font-black bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded-full">
                                  100% Cubierto ✓
                                </span>
                              )}
                            </p>
                          </>
                        );
                      })()}
                    </div>
                  </div>

                  {/* 8. Adeudo Pendiente */}
                  <div className="bg-zinc-50 border border-zinc-200/80 p-4 rounded-2xl flex justify-between items-center shadow-[0_2px_8px_rgba(0,0,0,0.01)]">
                    <div>
                      <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest block mb-0.5">Adeudo Pendiente</span>
                      {(() => {
                        const isOta = !!(selectedReserva?.channel && CHANNEL_COLLECT_OTAS.some(c => (selectedReserva.channel || '').toLowerCase().includes(c)));
                        const isCheckedIn = selectedReserva?.checked_in === true;
                        const balanceVal = (isOta || isCheckedIn) ? 0 : (selectedReserva.id === 'walkin'
                          ? Math.max(0, (selectedReserva.price_estimate || 0) - Number(paymentAmount || 0))
                          : Math.max(0, Number(editedPrice !== '' ? editedPrice : (selectedReserva.price_estimate || 0)) - Number(editedDeposit !== '' ? editedDeposit : (selectedReserva.deposit || 0))));
                        return (
                          <p className={`text-[15px] font-black mt-0.5 ${balanceVal > 0 ? 'text-amber-600' : 'text-emerald-600'}`}>
                            {balanceVal > 0 ? fmtCurrency(balanceVal, selectedReserva.guest_name) : 'MX$0 (Liquidado ✓)'}
                          </p>
                        );
                      })()}
                    </div>
                  </div>

                  {/* 9. Fecha check in- días de estancia- fecha check Out */}
                  <div className="bg-zinc-50 border border-zinc-200/80 p-4 rounded-2xl shadow-[0_2px_8px_rgba(0,0,0,0.01)]">
                    <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest block mb-1">Check-in · Estancia · Check-out</span>
                    <div className="flex items-center justify-between text-[13px] font-semibold text-zinc-900 mt-1 bg-white border border-zinc-150 p-3 rounded-xl">
                      <span>{selectedReserva.check_in ? format(parseISO(selectedReserva.check_in), 'dd MMM yyyy', { locale: es }) : '—'}</span>
                      <span className="bg-zinc-100 text-zinc-700 px-2.5 py-0.5 rounded-lg font-bold text-[11px] shrink-0 border border-zinc-200">
                        {selectedReserva.nights || 0} noche{selectedReserva.nights !== 1 ? 's' : ''}
                      </span>
                      <span>{selectedReserva.check_out ? format(parseISO(selectedReserva.check_out), 'dd MMM yyyy', { locale: es }) : '—'}</span>
                    </div>
                  </div>

                  {/* 10. OBSERVACIONES DE LA RESERVA (Editable en cualquier momento) */}
                  <div className="bg-amber-50/60 border border-amber-200 p-4 rounded-2xl shadow-[0_2px_8px_rgba(0,0,0,0.01)] text-left space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-extrabold text-amber-800 uppercase tracking-widest flex items-center gap-1.5">
                        <FileText size={13} className="text-amber-600" />
                        Observaciones de la Reserva
                      </span>
                      {!isEditingNotes ? (
                        <button
                          type="button"
                          onClick={() => {
                            setEditedNotes(selectedReserva.notes || selectedReserva.comments || '');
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
                        {selectedReserva.notes || selectedReserva.comments || <span className="text-amber-700/60 font-normal italic">Sin observaciones registradas. Haz clic en "Editar Observaciones" para agregar notas...</span>}
                      </p>
                    ) : (
                      <div className="space-y-2 animate-in fade-in duration-150">
                        <textarea
                          rows={3}
                          value={editedNotes}
                          onChange={(e) => setEditedNotes(e.target.value)}
                          placeholder="Escribe aquí las observaciones especiales de la reservación (ej. llegada tardía, solicitudes especiales, grupo, etc.)..."
                          className="w-full bg-white border border-amber-300 rounded-xl p-3 text-[12.5px] font-medium text-zinc-900 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-400 placeholder:text-amber-700/40"
                        />
                        <button
                          type="button"
                          onClick={handleSaveNotesOnly}
                          disabled={savingNotesOnly}
                          className="w-full py-2.5 bg-amber-600 hover:bg-amber-700 text-white font-extrabold text-[12px] rounded-xl transition-all shadow-md active:scale-95 flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                        >
                          {savingNotesOnly ? <Loader2 className="animate-spin" size={13} /> : <CheckCircle2 size={13} />}
                          Guardar Observaciones
                        </button>
                      </div>
                    )}
                  </div>
                  {/* Notas del Huésped */}
                  {/* Notas del Huésped — editable durante el check-in */}
                  {selectedReserva.id !== 'walkin' && (
                    <div className="bg-amber-50/40 border border-amber-100 p-4 rounded-2xl mt-1">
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
                              Nueva Salida: <span className="font-bold text-zinc-700">{format(parseISO(addDaysToDateStr(selectedReserva.check_out, extensionNights)), "dd MMM yyyy", { locale: es })}</span>
                            </span>
                          </div>

                          {/* Costo de noches adicionales */}
                          <div className="space-y-1.5">
                            <label className="text-[10px] font-extrabold text-zinc-500 uppercase tracking-widest pl-0.5 block">Costo Adicional</label>
                            <div className="relative">
                              <span className="absolute left-3.5 top-1/2 -translate-y-1/2 font-bold text-zinc-400 text-sm">$</span>
                              <input
                                type="number"
                                placeholder={String(Math.round(Number(selectedReserva.price_estimate || 0) / (selectedReserva.nights || 1)) * extensionNights)}
                                value={extensionCustomPrice}
                                onChange={e => setExtensionCustomPrice(e.target.value)}
                                className="w-full bg-white border border-zinc-200 rounded-xl py-2.5 pl-7 pr-4 font-bold text-[14px] focus:outline-none focus:ring-2 focus:ring-zinc-900/10 text-zinc-900"
                              />
                            </div>
                            <span className="text-[9px] text-zinc-450 pl-0.5 block leading-normal">
                              * Basado en la tarifa promedio de {fmtCurrency(Math.round(Number(selectedReserva.price_estimate || 0) / (selectedReserva.nights || 1)), selectedReserva.guest_name)}/noche. Deja en blanco para usar la sugerida.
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
                                <div className="space-y-1.5 text-left">
                                  <label className="text-[10px] font-semibold text-zinc-500 uppercase tracking-widest block pl-0.5">
                                    Número de sobre
                                  </label>
                                  <select
                                    value={extensionEnvelope}
                                    onChange={e => setExtensionEnvelope(e.target.value)}
                                    required
                                    className={`w-full border rounded-lg p-2.5 text-zinc-900 font-semibold text-[12px] focus:border-zinc-400 transition-all outline-none cursor-pointer ${extensionEnvelope ? 'bg-white border-zinc-200' : 'bg-red-50 border-red-400'}`}
                                  >
                                    <option value="" disabled>Selecciona el número de sobre (S01 - S99)...</option>
                                    {ENVELOPES.map(env => (
                                      <option key={env} value={env}>{env}</option>
                                    ))}
                                  </select>
                                </div>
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
                                    {accounts
                                      .filter(acc => {
                                        const isUSD = selectedReserva?.guest_name?.toUpperCase().includes('(US DOLLARS)');
                                        if (isUSD) {
                                          const isUSDAcc = acc.currency?.toUpperCase() === 'USD';
                                          if (!isUSDAcc) return false;
                                          
                                          const name = acc.name.trim().toUpperCase();
                                          if (extensionPaymentMethod === 'efectivo') {
                                            return name.includes('EFE') || name.includes('CASH') || name.includes('DLL');
                                          }
                                          return !name.includes('EFE') && !name.includes('CASH');
                                        } else {
                                          const name = acc.name.trim().toUpperCase();
                                          if (extensionPaymentMethod === 'efectivo') {
                                            return name === 'EFECTIVO';
                                          }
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
                                      ))}
                                  </select>
                                </div>
                              )}
                            </div>
                          )}

                          {extensionRegisterPayment && methodRequiresVoucher(extensionPaymentMethod) && (
                            <VoucherPicker method={extensionPaymentMethod} file={extensionVoucher} onChange={setExtensionVoucher} />
                          )}

                          {(() => {
                            const newCheckOut = addDaysToDateStr(selectedReserva.check_out, extensionNights);
                            const collidingRes = reservas.find(r => {
                              const rRoomNum = extractRoomNumber(r.room);
                              const selRoomNum = extractRoomNumber(selectedReserva.room);
                              return (
                                String(r.id) !== String(selectedReserva.id) && 
                                r.status !== 'cancelled' && 
                                rRoomNum && selRoomNum && rRoomNum === selRoomNum && 
                                r.check_in < newCheckOut && 
                                r.check_out > selectedReserva.check_out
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
                                const newCheckOut = addDaysToDateStr(selectedReserva.check_out, extensionNights);
                                const collidingRes = reservas.find(r => {
                                  const rRoomNum = extractRoomNumber(r.room);
                                  const selRoomNum = extractRoomNumber(selectedReserva.room);
                                  return (
                                    String(r.id) !== String(selectedReserva.id) && 
                                    r.status !== 'cancelled' && 
                                    rRoomNum && selRoomNum && rRoomNum === selRoomNum && 
                                    r.check_in < newCheckOut && 
                                    r.check_out > selectedReserva.check_out
                                  );
                                });
                                if (!collidingRes) return false;
                                return true; // Deshabilitar para todos si hay conflicto
                              })()
                            }
                            className="w-full py-3 bg-blue-600 hover:bg-blue-700 text-white font-extrabold text-[12.5px] rounded-xl transition-all shadow-md active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-1.5 cursor-pointer"
                          >
                            {extensionLoading ? 'Procesando...' : 'Confirmar Extensión de Estancia'}
                          </button>
                        </div>
                      ) : showAbonoFlow ? (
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
                                    : Math.max(0, Number(editedPrice || 0) - Number(editedDeposit || 0));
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
                                  : Math.max(0, Number(editedPrice || 0) - Number(editedDeposit || 0)),
                                selectedReserva.guest_name
                              )}
                            </span>
                          </div>

                          {/* Toggle Grupal — solo si hay hermanas de grupo */}
                          {siblingBookings.length > 0 && (
                            <div className="rounded-xl border border-blue-100 bg-blue-50 p-3 space-y-2.5 animate-in fade-in duration-200">
                              <p className="text-[11px] font-bold text-blue-800 leading-snug">
                                🏨 Grupo detectado: <span className="font-extrabold">{siblingBookings.length + 1} habitaciones</span> (Hab. {groupBookings.map(b => b.room).join(', ')})
                              </p>
                              <div className="flex gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => { setAbonoGrupalMode(false); setAbonoAmount(''); }}
                                  className={`flex-1 py-1.5 px-2 rounded-lg text-[10px] font-extrabold border transition-all cursor-pointer ${!abonoGrupalMode ? 'bg-zinc-900 text-white border-zinc-900' : 'bg-white text-zinc-650 border-zinc-200 hover:bg-zinc-50'}`}
                                >
                                  Solo esta hab.
                                </button>
                                <button
                                  type="button"
                                  onClick={() => { setAbonoGrupalMode(true); setAbonoAmount(''); }}
                                  className={`flex-1 py-1.5 px-2 rounded-lg text-[10px] font-extrabold border transition-all cursor-pointer ${abonoGrupalMode ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-zinc-650 border-zinc-200 hover:bg-zinc-50'}`}
                                >
                                  Distribuir en grupo ({siblingBookings.length + 1} hab.)
                                </button>
                              </div>

                              {/* Desglose proporcional */}
                              {abonoGrupalMode && abonoAmount && Number(abonoAmount) > 0 && (
                                <div className="space-y-1.5 pt-1 border-t border-blue-200/60 animate-in fade-in duration-150">
                                  <p className="text-[9px] font-extrabold text-blue-600 uppercase tracking-widest">Distribución proporcional al balance</p>
                                  {directGroupBookings.map(b => {
                                    const bBal = Math.max(0, Number(b.price_estimate || b.price || 0) - Number(b.deposit || 0));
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
                                      : 'border-zinc-200 bg-white text-zinc-655 hover:bg-zinc-50'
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
                                  })
                                  .map(acc => (
                                    <option key={acc.id} value={acc.id}>
                                      {acc.name}
                                    </option>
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
                        <>
                          <div className="flex gap-2 w-full pt-1.5 border-t border-zinc-100">
                            {getRole() !== 'recepcion' && (
                              <button
                                onClick={() => {
                                  setAbonoAmount('');
                                  setAbonoFlowPaymentMethod(null);
                                  setAbonoFlowAccountId('');
                                  setAbonoVoucher(null);
                                  setShowAbonoFlow(true);
                                  setShowExtensionFlow(false);
                                }}
                                className="flex-1 py-3 bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-[13px] rounded-xl flex items-center justify-center gap-2 transition-all active:scale-[0.98] shadow-md shadow-emerald-600/10 cursor-pointer"
                              >
                                💰 Registrar Anticipo
                              </button>
                            )}
                            {!isOtaRes && (getRole() === 'admin' || selectedReserva.checked_in || (selectedReserva.check_in && selectedReserva.check_in <= (todayStr || new Date().toLocaleDateString('sv-SE')))) && (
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
                                className="flex-1 py-3 bg-blue-600 hover:bg-blue-700 text-white font-extrabold text-[13px] rounded-xl flex items-center justify-center gap-2 transition-all active:scale-[0.98] shadow-md shadow-blue-600/10 cursor-pointer"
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
                    className="border border-zinc-200 bg-zinc-50 rounded-2xl p-4.5 flex flex-col gap-3"
                  >
                    <span className="text-[11px] font-bold text-zinc-400 uppercase tracking-widest text-center">Subir Identificación</span>
                    <div className="flex gap-2 w-full">
                      <button
                        type="button"
                        onClick={() => fileCameraRef.current?.click()}
                        className="flex-1 py-3 bg-zinc-900 hover:bg-zinc-950 text-white text-[12px] font-extrabold rounded-xl transition-all shadow-md flex items-center justify-center gap-1.5 cursor-pointer active:scale-98"
                      >
                        <Camera size={15} /> Cámara 📸
                      </button>
                      <button
                        type="button"
                        onClick={() => fileGalleryRef.current?.click()}
                        className="flex-1 py-3 bg-white border border-zinc-200 text-zinc-800 text-[12px] font-extrabold rounded-xl transition-all shadow-xs flex items-center justify-center gap-1.5 cursor-pointer active:scale-98 hover:bg-zinc-50"
                      >
                        <Upload size={14} className="text-zinc-500" /> Cargar Galería / PDF 📁
                      </button>
                    </div>
                    <input
                      type="file" accept="image/*" capture="environment"
                      ref={fileCameraRef} onChange={handleDniUpload} className="hidden"
                    />
                    <input
                      type="file" accept="image/*,application/pdf"
                      ref={fileGalleryRef} onChange={handleDniUpload} className="hidden"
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
                    <div className="flex flex-col gap-2">
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => fileCameraRef.current?.click()}
                          className="flex-1 py-2.5 bg-zinc-900 hover:bg-zinc-950 text-white text-[11px] font-extrabold rounded-xl transition-all shadow-md flex items-center justify-center gap-1.5 cursor-pointer active:scale-98"
                        >
                          <Camera size={13} /> Cámara 📸
                        </button>
                        <button
                          type="button"
                          onClick={() => fileGalleryRef.current?.click()}
                          className="flex-1 py-2.5 bg-white border border-zinc-200 text-zinc-800 text-[11px] font-extrabold rounded-xl transition-all shadow-xs flex items-center justify-center gap-1.5 cursor-pointer active:scale-98 hover:bg-zinc-50"
                        >
                          <Upload size={13} className="text-zinc-500" /> Galería / PDF 📁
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
                                  setSelectedReserva(prev => prev ? { ...prev, dni_image: undefined } : null);
                                  setReservas(prev => prev.map(r => String(r.id) === String(selectedReserva.id) ? { ...r, dni_image: undefined } : r));
                                  alert('✅ Identificación eliminada.');
                                } catch (err: any) {
                                  alert('Error al eliminar: ' + err.message);
                                }
                              }
                              setDniPreview(null);
                              setDniFile(null);
                              setUploadedDniUrl(null);
                            }
                          }}
                          className="px-3 bg-red-50 border border-red-200 text-red-600 hover:bg-red-100 flex items-center justify-center rounded-xl transition-all cursor-pointer shadow-sm active:scale-98"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </div>
                    {/* Hidden inputs for change upload */}
                    <input
                      type="file" accept="image/*" capture="environment"
                      ref={fileCameraRef} onChange={handleDniUpload} className="hidden"
                    />
                    <input
                      type="file" accept="image/*,application/pdf"
                      ref={fileGalleryRef} onChange={handleDniUpload} className="hidden"
                    />
                  </div>
                )}
              </div>

              {!selectedReserva.checked_in && (
                <>

                  {/* Editar Número de Huéspedes */}
                  {selectedReserva.id !== 'walkin' && (() => {
                    const isGroupReservation = siblingBookings.length > 0;
                    const isConsolidatedActive = isGroupReservation && payGroupConsolidated;
                    const roomsToRender = isConsolidatedActive ? groupBookings : [selectedReserva];
                    return (
                      <div className="bg-zinc-50 border border-zinc-200/80 p-4 rounded-2xl space-y-4 shadow-[0_2px_8px_rgba(0,0,0,0.01)] text-left animate-in fade-in duration-200">
                        <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest block">
                          {isConsolidatedActive ? 'Editar Huéspedes por Habitación' : 'Editar Número de Huéspedes'}
                        </span>
                        
                        <div className="space-y-4">
                          {roomsToRender.map((r, idx) => {
                            const rules = getCapacityRules(r.room, capacitySettings || undefined);
                            const rId = String(r.id);
                            const guests = groupGuestsMap[rId] || { adults: Number(r.num_adult || 1), children: Number(r.num_child || 0) };
                            
                            const setAdultsVal = (val: number) => {
                              setGroupGuestsMap(prev => {
                                const next = { ...prev };
                                next[rId] = { ...guests, adults: val };
                                return next;
                              });
                              if (String(r.id) === String(selectedReserva.id)) {
                                setEditedAdults(val);
                              }
                            };
                            
                            const setChildrenVal = (val: number) => {
                              setGroupGuestsMap(prev => {
                                const next = { ...prev };
                                next[rId] = { ...guests, children: val };
                                return next;
                              });
                              if (String(r.id) === String(selectedReserva.id)) {
                                setEditedChildren(val);
                              }
                            };

                            return (
                              <div key={rId} className={`space-y-2 ${idx > 0 ? 'border-t border-zinc-200/60 pt-3' : ''}`}>
                                <div className="flex justify-between items-center">
                                  <span className="text-[12px] font-bold text-zinc-800">
                                    Hab {r.room} {String(r.id) === String(selectedReserva.id) && <span className="text-[9px] font-extrabold text-blue-600 bg-blue-100 px-1 py-0.5 rounded ml-1">Principal</span>}
                                  </span>
                                  <span className="text-[10px] font-semibold text-zinc-500 bg-zinc-200/50 px-2.5 py-0.5 rounded-full">
                                    Máx: {rules.max} personas
                                  </span>
                                </div>
                                
                                <div className="grid grid-cols-2 gap-3.5">
                                  <div className="space-y-1.5">
                                    <label className="text-[11px] font-semibold text-zinc-500 uppercase tracking-widest pl-0.5 block">Adultos</label>
                                    <div className="flex items-center w-full bg-white border border-zinc-200/80 rounded-xl h-11 focus-within:border-zinc-400 focus-within:ring-4 focus-within:ring-zinc-900/5 transition-all">
                                      <button
                                        type="button"
                                        onClick={() => setAdultsVal(Math.max(1, guests.adults - 1))}
                                        className="w-9 h-full flex items-center justify-center text-zinc-500 hover:text-zinc-800 transition-colors border-r border-zinc-200/50 hover:bg-zinc-100/50 active:bg-zinc-100 rounded-l-xl select-none"
                                      >
                                        <Minus size={13} strokeWidth={2.5} />
                                      </button>
                                      <input 
                                        type="number" 
                                        required
                                        min={1}
                                        className="flex-1 min-w-0 h-full text-center bg-transparent border-0 text-zinc-900 font-semibold text-[14px] outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                                        value={guests.adults}
                                        onChange={e => {
                                          const val = e.target.value;
                                          if (val === '') return;
                                          const num = Number(val);
                                          if (isNaN(num)) return;
                                          const maxAllowed = Math.max(1, rules.max - guests.children);
                                          setAdultsVal(Math.min(maxAllowed, Math.max(1, num)));
                                        }}
                                      />
                                      <button
                                        type="button"
                                        onClick={() => {
                                          if (guests.adults + guests.children < rules.max) {
                                            setAdultsVal(guests.adults + 1);
                                          }
                                        }}
                                        className="w-9 h-full flex items-center justify-center text-zinc-500 hover:text-zinc-800 transition-colors border-l border-zinc-200/50 hover:bg-zinc-100/50 active:bg-zinc-100 rounded-r-xl select-none"
                                      >
                                        <Plus size={13} strokeWidth={2.5} />
                                      </button>
                                    </div>
                                  </div>
                                  
                                  <div className="space-y-1.5">
                                    <label className="text-[11px] font-semibold text-zinc-500 uppercase tracking-widest pl-0.5 block">Niños</label>
                                    <div className="flex items-center w-full bg-white border border-zinc-200/80 rounded-xl h-11 focus-within:border-zinc-400 focus-within:ring-4 focus-within:ring-zinc-900/5 transition-all">
                                      <button
                                        type="button"
                                        onClick={() => setChildrenVal(Math.max(0, guests.children - 1))}
                                        className="w-9 h-full flex items-center justify-center text-zinc-500 hover:text-zinc-800 transition-colors border-r border-zinc-200/50 hover:bg-zinc-100/50 active:bg-zinc-100 rounded-l-xl select-none"
                                      >
                                        <Minus size={13} strokeWidth={2.5} />
                                      </button>
                                      <input 
                                        type="number" 
                                        required
                                        min={0}
                                        className="flex-1 min-w-0 h-full text-center bg-transparent border-0 text-zinc-900 font-semibold text-[14px] outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                                        value={guests.children}
                                        onChange={e => {
                                          const val = e.target.value;
                                          if (val === '') return;
                                          const num = Number(val);
                                          if (isNaN(num)) return;
                                          const maxAllowed = Math.max(0, rules.max - guests.adults);
                                          setChildrenVal(Math.min(maxAllowed, Math.max(0, num)));
                                        }}
                                      />
                                      <button
                                        type="button"
                                        onClick={() => {
                                          if (guests.adults + guests.children < rules.max) {
                                            setChildrenVal(guests.children + 1);
                                          }
                                        }}
                                        className="w-9 h-full flex items-center justify-center text-zinc-500 hover:text-zinc-800 transition-colors border-l border-zinc-200/50 hover:bg-zinc-100/50 active:bg-zinc-100 rounded-r-xl select-none"
                                      >
                                        <Plus size={13} strokeWidth={2.5} />
                                      </button>
                                    </div>
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })()}

                  {/* Resumen de Huéspedes (Igual que se maneja en Reservas, pero sensible a grupos) */}
                  {(() => {
                    if (selectedReserva.id === 'walkin') return null;
                    
                    const isGroupReservation = siblingBookings.length > 0;
                    const isConsolidatedActive = isGroupReservation && payGroupConsolidated;
                    const roomsToSum = isConsolidatedActive ? groupBookings : [selectedReserva];
                    let totalAdultsSum = 0;
                    let totalChildrenSum = 0;
                    let totalCapacityLimit = 0;
                    let totalBaseCapacity = 0;
                    let totalExtraGuests = 0;
                    let totalCost = 0;
                    let totalCostPerNight = 0;
                    
                    roomsToSum.forEach(r => {
                      const rules = getCapacityRules(r.room, capacitySettings || undefined);
                      const rId = String(r.id);
                      const guests = groupGuestsMap[rId] || { adults: Number(r.num_adult || 1), children: Number(r.num_child || 0) };
                      
                      totalAdultsSum += guests.adults;
                      totalChildrenSum += guests.children;
                      totalCapacityLimit += rules.max;
                      totalBaseCapacity += rules.base;
                      
                      const extra = Math.max(0, (guests.adults + guests.children) - rules.base);
                      totalExtraGuests += extra;
                      const extraGuestPrice = capacitySettings?.extra_guest_price !== undefined ? Number(capacitySettings.extra_guest_price) : 500;
                      const costPerNight = extra * extraGuestPrice;
                      totalCostPerNight += costPerNight;
                      totalCost += costPerNight * (r.nights || 1);
                    });
                    
                    const totalGuestsSum = totalAdultsSum + totalChildrenSum;

                    return (
                      <div className="bg-zinc-50 border border-zinc-200/80 rounded-2xl p-4 space-y-2 text-left shadow-[0_2px_8px_rgba(0,0,0,0.01)] animate-in fade-in duration-200">
                        <div className="flex justify-between items-center">
                          <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest block">
                            {isConsolidatedActive ? 'Resumen de Huéspedes (Grupo)' : 'Resumen de Huéspedes'}
                          </span>
                          <span className="text-[10px] font-bold text-zinc-500 bg-zinc-200/60 px-2 py-0.5 rounded-full">
                            {totalCapacityLimit > totalBaseCapacity 
                              ? `Incluidas: ${totalBaseCapacity} | Máx: ${totalCapacityLimit}` 
                              : `Permitidas: ${totalBaseCapacity}`}
                          </span>
                        </div>
                        <div className="flex justify-between items-center text-[13px] font-semibold text-zinc-800">
                          <span>Total Huéspedes:</span>
                          <span className="font-extrabold">
                            {totalGuestsSum} ({totalAdultsSum}A / {totalChildrenSum}N)
                          </span>
                        </div>
                        {totalExtraGuests > 0 && (
                          <div className="border-t border-zinc-200/60 pt-2 flex justify-between items-center text-[12px] text-amber-600 font-bold">
                            <span>Huéspedes adicionales con costo ({totalExtraGuests}):</span>
                            <span>${totalCostPerNight.toLocaleString('es-MX')}/noche (Total: ${totalCost.toLocaleString('es-MX')})</span>
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  {/* Detección de Reserva Grupal y Adeudo Global */}
                  {siblingBookings.length > 0 && (
                    <div className="bg-zinc-900/5 border border-zinc-200/50 rounded-2xl p-4 space-y-3 text-left shadow-[0_2px_8px_rgba(0,0,0,0.01)]">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <Users size={16} className="text-zinc-700" />
                          <span className="text-[11px] font-extrabold text-zinc-700 uppercase tracking-widest block">
                            Reserva Grupal Detectada
                          </span>
                        </div>
                        <span className="text-[10px] font-bold text-zinc-500 bg-zinc-200/80 px-2 py-0.5 rounded-full">
                          {groupBookings.length} habitaciones
                        </span>
                      </div>
                      
                      {/* Desglose de Habitaciones del Grupo */}
                      <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
                        {groupBookings.map((r) => {
                          const isMain = r.id === selectedReserva.id;
                          const bal = Math.max(0, Number(r.price_estimate || r.price || 0) - Number(r.deposit || 0));
                          const ota = isOtaRoom(r);
                          return (
                            <div 
                              key={r.id} 
                              className={`flex justify-between items-center text-[12px] p-2.5 rounded-xl transition-all ${
                                isMain 
                                  ? 'bg-zinc-900/10 border border-zinc-900/20' 
                                  : 'bg-white/60 border border-zinc-200/40'
                              }`}
                            >
                              <div className="flex flex-col">
                                <span className="font-bold text-zinc-800 flex items-center">
                                  Hab {r.room} {isMain && <span className="text-[9px] font-extrabold text-blue-600 bg-blue-100 px-1 py-0.5 rounded ml-1.5">Principal</span>}
                                </span>
                                <span className="text-[10px] text-zinc-500 truncate max-w-[150px]">
                                  {r.guest_name}
                                </span>
                              </div>
                              <div className="text-right">
                                {ota ? (
                                  <span className="text-[10px] font-extrabold text-zinc-500 bg-zinc-100 px-1.5 py-0.5 rounded">
                                    {r.channel}
                                  </span>
                                ) : bal > 0 ? (
                                  <span className="font-bold text-rose-600">
                                    {fmtCurrency(bal, r.guest_name)}
                                  </span>
                                ) : (
                                  <span className="font-bold text-emerald-600">
                                    Liquidado
                                  </span>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      {/* Totales y Checkbox */}
                      {directGroupTotalBalance > 0 && (
                        <div className="border-t border-zinc-200/80 pt-3 space-y-2">
                          <div className="flex justify-between items-center text-[13px] font-bold text-zinc-800">
                            <span>Total Directo Pendiente:</span>
                            <span className="text-rose-600 font-extrabold">{fmtCurrency(directGroupTotalBalance, selectedReserva.guest_name)}</span>
                          </div>

                          <label className="flex items-center gap-2.5 cursor-pointer bg-white border border-zinc-200 hover:border-zinc-300 rounded-xl p-3 select-none transition-all active:scale-[0.98] w-full">
                            <input 
                              type="checkbox"
                              checked={payGroupConsolidated}
                              onChange={(e) => setPayGroupConsolidated(e.target.checked)}
                              className="w-4 h-4 rounded text-blue-600 border-zinc-300 focus:ring-blue-500 cursor-pointer"
                            />
                            <div className="flex flex-col">
                              <span className="text-[12px] font-bold text-zinc-800">
                                Liquidar adeudo total del grupo
                              </span>
                              <span className="text-[10px] text-zinc-500 leading-tight">
                                Consolidar pago en una sola transacción y registrar check-in para todas las habitaciones.
                              </span>
                            </div>
                          </label>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Adeudo por Pagar */}
                  {freshBalance === 'error' && (
                    <div className="bg-amber-50 border border-amber-300 rounded-2xl p-3 text-[11px] font-bold text-amber-900 flex items-center justify-between gap-2">
                      <span>⚠️ No se pudo verificar el saldo con el servidor. Revisa el adeudo antes de cobrar.</span>
                      <button type="button" onClick={() => setFreshRetry(n => n + 1)}
                        className="shrink-0 px-2.5 py-1 rounded-lg bg-amber-200 text-amber-950 font-extrabold cursor-pointer">Reintentar</button>
                    </div>
                  )}
                  {freshBalance === 'loading' ? (
                    <div className="bg-zinc-50 border border-zinc-200 rounded-2xl p-4 text-[12px] font-bold text-zinc-500 flex items-center gap-2 animate-pulse">
                      Verificando saldo con el servidor…
                    </div>
                  ) : (() => {
                    const totalVal = selectedReserva.id === 'walkin'
                      ? (selectedReserva.price_estimate || 0)
                      : Number(editedPrice !== '' ? editedPrice : (selectedReserva.price_estimate || 0));
                    // Walk-in: todavía no se ha cobrado nada (paymentAmount es lo que se VA a cobrar y se rellena solo con el total),
                    // así que el recuadro muestra el total por cobrar
                    const depositVal = selectedReserva.id === 'walkin'
                      ? 0
                      : Number(editedDeposit !== '' ? editedDeposit : (selectedReserva.deposit || 0));

                    const isOta = !!(selectedReserva?.channel && CHANNEL_COLLECT_OTAS.some(c => (selectedReserva.channel || '').toLowerCase().includes(c)));
                    const isGroupReservation = siblingBookings.length > 0;
                    const isConsolidatedActive = isGroupReservation && payGroupConsolidated;

                    const balanceVal = isOta ? 0 : (isConsolidatedActive
                      ? directGroupTotalBalance
                      : Math.max(0, totalVal - depositVal));

                    // Un Walk-in nunca está "liquidado" antes del check-in (con total 0, sin habitación elegida, tampoco)
                    if (balanceVal <= 0 && selectedReserva.id !== 'walkin') {
                      return (
                        <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-4 flex items-center justify-between shadow-sm animate-in fade-in duration-300">
                          <div className="space-y-0.5">
                            <span className="text-[10px] font-extrabold text-emerald-800 uppercase tracking-widest block">
                              {isConsolidatedActive ? "Grupo Liquidado" : "Estancia Liquidada"}
                            </span>
                            <p className="text-[11px] text-emerald-600 font-medium">
                              {isConsolidatedActive 
                                ? "Todas las habitaciones directas están al corriente."
                                : `Total: ${fmtCurrency(totalVal, selectedReserva.guest_name)} | Anticipos: ${fmtCurrency(depositVal, selectedReserva.guest_name)} (100% Pagado)`}
                            </p>
                          </div>
                          <div className="text-right">
                            <span className="text-[20px] font-black text-emerald-700">
                              {fmtCurrency(0, selectedReserva.guest_name)}
                            </span>
                          </div>
                        </div>
                      );
                    }

                    return (
                      <div className="bg-rose-50 border border-rose-200/80 rounded-2xl p-4 flex items-center justify-between shadow-sm animate-in fade-in duration-300">
                        <div className="space-y-0.5">
                          <span className="text-[10px] font-extrabold text-rose-800 uppercase tracking-widest block">
                            {isConsolidatedActive ? "Adeudo Global del Grupo" : "Adeudo por Pagar"}
                          </span>
                          {isConsolidatedActive ? (
                            <p className="text-[10px] text-rose-600 font-medium leading-tight">
                              Consolidado de {directGroupBookings.length} habitaciones directas.
                            </p>
                          ) : selectedReserva.id !== 'walkin' ? (
                            <p className="text-[10px] text-rose-600 font-medium leading-tight">
                              Total: {fmtCurrency(totalVal, selectedReserva.guest_name)} | Anticipos: {fmtCurrency(depositVal, selectedReserva.guest_name)}
                            </p>
                          ) : (
                            <p className="text-[11px] text-rose-600 font-medium">
                              {(selectedReserva.groupRooms?.length || selectedReserva.unit_id)
                                ? 'Monto total a cobrar por la estancia.'
                                : 'Elige una habitación para calcular el total.'}
                            </p>
                          )}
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
                  <div className="space-y-3 pt-2">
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
                            rules,
                            selectedReserva.num_adult || 1,
                            selectedReserva.num_child || 0,
                            Number(selectedReserva.rawDeposit || selectedReserva.deposit || 0)
                          );
                          expectedPayout = otaSplit.netRevenue;
                          hostFee = otaSplit.commission;
                          taxesRetained = otaSplit.taxesRetained || 0;
                        } else {
                          const totalEstimate = selectedReserva.price_estimate || 0;
                          taxesRetained = ['Airbnb', 'Booking.com'].includes(channel) ? Math.max(0, totalEstimate - expectedPayout - hostFee) : 0;
                        }

                        return (
                          <div className="bg-zinc-50 border border-zinc-200/85 rounded-2xl p-4 shadow-sm animate-in fade-in duration-300 text-left">
                            <span className="text-[10px] font-extrabold text-zinc-500 uppercase tracking-widest block mb-2">
                              Dispersión de Pago Automatizada ({channel})
                            </span>
                            <div className="space-y-2">
                              <div className="flex justify-between items-center text-[13px]">
                                <span className="font-semibold text-zinc-600">Depósito Neto a {netAccName}:</span>
                                <span className="font-bold text-zinc-900">{fmtCurrency(expectedPayout, selectedReserva.guest_name)}</span>
                              </div>
                              <div className="flex justify-between items-center text-[13px] pt-1.5 border-t border-zinc-200">
                                <span className="font-semibold text-zinc-600">Comisión a {commAccName}:</span>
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
                        {(() => {
                          const isOta = selectedReserva.channel && CHANNEL_COLLECT_OTAS.some(c => selectedReserva.channel?.toLowerCase().includes(c));
                          const isUSD = (selectedReserva.guest_name || '').toUpperCase().includes('(US DOLLARS)');
                          const totalVal = selectedReserva.id === 'walkin'
                            ? (selectedReserva.price_estimate || 0)
                            : Number(editedPrice !== '' ? editedPrice : (selectedReserva.price_estimate || 0));
                          const depositVal = selectedReserva.id === 'walkin'
                            ? 0
                            : Number(editedDeposit !== '' ? editedDeposit : (selectedReserva.deposit || 0));
                          const isGroupReservation = siblingBookings.length > 0;
                          const isConsolidatedActive = isGroupReservation && payGroupConsolidated;
                          const totalDebt = isOta ? 0 : (isConsolidatedActive
                            ? directGroupTotalBalance
                            : Math.max(0, totalVal - depositVal));

                          return (
                            <>
                              <h4 className="text-[12px] font-extrabold text-zinc-900 uppercase tracking-wider mb-2 flex items-center justify-between">
                                <span>Registrar Pago (Opcional)</span>
                              </h4>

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
                                            readOnly={selectedReserva.id === 'walkin'}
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
                                            { id: 'transferencia', label: 'Transferencia', icon: Send }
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
                                              {paymentMode === 'efectivo' ? 'Sobre Pago #1 (Efectivo)' : 'Sobre / Cuenta Pago #1'}
                                            </label>
                                            {paymentMode === 'efectivo' ? (
                                              <select
                                                value={selectedEnvelope}
                                                onChange={e => setSelectedEnvelope(e.target.value)}
                                                required
                                                className="w-full bg-white border border-zinc-200/80 rounded-xl p-2 text-zinc-900 font-semibold text-[13px] outline-none cursor-pointer"
                                              >
                                                <option value="" disabled>Seleccionar sobre (S01 - S99)...</option>
                                                {ENVELOPES.map(env => (
                                                  <option key={env} value={env}>{env}</option>
                                                ))}
                                              </select>
                                            ) : (
                                              <select
                                                value={selectedAccountId}
                                                onChange={e => setSelectedAccountId(e.target.value)}
                                                required
                                                className="w-full bg-white border border-zinc-200/80 rounded-xl p-2 text-zinc-900 font-semibold text-[13px] outline-none cursor-pointer"
                                              >
                                                <option value="" disabled>Seleccionar...</option>
                                                {accounts
                                                  .filter(acc => {
                                                    const name = acc.name.trim().toUpperCase();
                                                    if (paymentMode === 'tarjeta') return name === 'HSBC FISCAL' || name === 'MERCADO PAGO';
                                                    if (paymentMode === 'transferencia') return acc.group_type === 'BANCOS' || acc.group_type === 'EXTRANJERO';
                                                    return false;
                                                  })
                                                  .map(acc => (
                                                    <option key={acc.id} value={acc.id}>{acc.name}</option>
                                                  ))}
                                              </select>
                                            )}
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
                                            { id: 'transferencia', label: 'Transferencia', icon: Send }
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
                                              {paymentMode2 === 'efectivo' ? 'Sobre Pago #2 (Efectivo)' : 'Sobre / Cuenta Pago #2'}
                                            </label>
                                            {paymentMode2 === 'efectivo' ? (
                                              <select
                                                value={selectedEnvelope2}
                                                onChange={e => setSelectedEnvelope2(e.target.value)}
                                                required
                                                className="w-full bg-white border border-zinc-200/80 rounded-xl p-2 text-zinc-900 font-semibold text-[13px] outline-none cursor-pointer"
                                              >
                                                <option value="" disabled>Seleccionar sobre (S01 - S99)...</option>
                                                {ENVELOPES.map(env => (
                                                  <option key={env} value={env}>{env}</option>
                                                ))}
                                              </select>
                                            ) : (
                                              <select
                                                value={selectedAccountId2}
                                                onChange={e => setSelectedAccountId2(e.target.value)}
                                                required
                                                className="w-full bg-white border border-zinc-200/80 rounded-xl p-2 text-zinc-900 font-semibold text-[13px] outline-none cursor-pointer"
                                              >
                                                <option value="" disabled>Seleccionar...</option>
                                                {accounts
                                                  .filter(acc => {
                                                    const name = acc.name.trim().toUpperCase();
                                                    if (paymentMode2 === 'tarjeta') return name === 'HSBC FISCAL' || name === 'MERCADO PAGO';
                                                    if (paymentMode2 === 'transferencia') return acc.group_type === 'BANCOS' || acc.group_type === 'EXTRANJERO';
                                                    return false;
                                                  })
                                                  .map(acc => (
                                                    <option key={acc.id} value={acc.id}>{acc.name}</option>
                                                  ))}
                                              </select>
                                            )}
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
                                          { id: 'transferencia', label: 'Transferencia', icon: Send }
                                        ].map(m => (
                                          <button
                                            key={m.id}
                                            onClick={() => setPaymentMode(m.id as any)}
                                            className={`flex-1 py-3 border-[2px] rounded-xl flex flex-col items-center justify-center gap-1 transition-all cursor-pointer ${
                                              paymentMode === m.id
                                                ? 'border-zinc-900 bg-zinc-900 text-white shadow-sm'
                                                : 'border-zinc-200 bg-zinc-50 text-zinc-600 hover:bg-zinc-100'
                                            }`}
                                          >
                                            <m.icon size={15} />
                                            <span className="text-[11px] font-bold">{m.label}</span>
                                          </button>
                                        ))}
                                      </div>

                                      {paymentMode && (
                                        <div className="space-y-2.5 p-3.5 bg-zinc-50 border border-zinc-200/80 rounded-2xl animate-in fade-in duration-200">
                                          <div className="flex justify-between items-center">
                                            <span className="text-[10px] font-extrabold text-zinc-400 uppercase tracking-wider">
                                              {selectedReserva.id === 'walkin' ? 'Pago Actual (Anticipo)' : 'Monto a cobrar'}
                                            </span>
                                          </div>
                                          <div className="relative text-left">
                                            <span className="absolute left-3.5 top-1/2 -translate-y-1/2 font-semibold text-zinc-400">$</span>
                                            <input
                                              type="number"
                                              value={paymentAmount}
                                              onChange={e => {
                                                if (selectedReserva.id !== 'walkin') {
                                                  setPaymentAmount(e.target.value);
                                                }
                                              }}
                                              readOnly={selectedReserva.id === 'walkin'}
                                              placeholder="0.00"
                                              className={`w-full border rounded-xl p-3.5 pl-8 text-[16px] font-semibold transition-all outline-none ${
                                                selectedReserva.id === 'walkin'
                                                  ? 'bg-zinc-100 border-zinc-200/80 text-zinc-500 cursor-not-allowed'
                                                  : 'bg-[#fafafa] border border-zinc-200/80 focus:bg-white focus:border-zinc-400 focus:ring-4 focus:ring-zinc-900/5 text-zinc-900 shadow-sm'
                                              }`}
                                            />
                                          </div>

                                          {/* Selector de cuenta/sobre */}
                                          <div className="space-y-1.5 pt-1 text-left">
                                            <label className="text-[11px] font-semibold text-zinc-500 uppercase tracking-widest pl-0.5 mb-1.5 block flex items-center gap-1">
                                              {paymentMode === 'efectivo' ? '¿En qué sobre va a colocarse el efectivo?' : '¿A qué cuenta va el dinero?'}
                                              {paymentMode === 'efectivo' && (
                                                <span className="text-red-500 font-bold text-[11px] ml-1">* OBLIGATORIO</span>
                                              )}
                                            </label>
                                            {paymentMode === 'efectivo' ? (
                                              <select
                                                value={selectedEnvelope}
                                                onChange={e => setSelectedEnvelope(e.target.value)}
                                                required
                                                className={`w-full border rounded-xl p-3.5 text-zinc-900 font-semibold text-[16px] focus:bg-white focus:border-zinc-400 focus:ring-4 focus:ring-zinc-900/5 transition-all outline-none cursor-pointer ${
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
                                            ) : (
                                              <select
                                                value={selectedAccountId}
                                                onChange={e => setSelectedAccountId(e.target.value)}
                                                required
                                                className="w-full bg-[#fafafa] border border-zinc-200/80 rounded-xl p-3.5 text-zinc-900 font-semibold text-[16px] focus:bg-white focus:border-zinc-400 focus:ring-4 focus:ring-zinc-900/5 transition-all outline-none cursor-pointer"
                                              >
                                                <option value="" disabled>Selecciona una cuenta...</option>
                                                {accounts
                                                  .filter(acc => {
                                                    const name = acc.name.trim().toUpperCase();
                                                    if (paymentMode === 'tarjeta') return name === 'HSBC FISCAL' || name === 'MERCADO PAGO';
                                                    if (paymentMode === 'transferencia') return acc.group_type === 'BANCOS' || acc.group_type === 'EXTRANJERO';
                                                    return false;
                                                  })
                                                  .map(acc => (
                                                    <option key={acc.id} value={acc.id}>
                                                      {acc.name}
                                                    </option>
                                                  ))}
                                              </select>
                                            )}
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
                                          <Upload size={14} className="text-amber-700" /> Cargar Galería / Archivo 📁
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
                                            setUploadedVoucherUrl(null);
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
                            </>
                          );
                        })()}
                      </>
                    )}
                  </div>
                </>
              )}

            </div>

            {/* Acción de Envío */}
            {!selectedReserva.checked_in && (
              <div className="p-5 border-t border-zinc-100 bg-zinc-50 flex flex-col gap-2">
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

                {isCheckinPhoneInvalid() && (
                  <div className="text-[11px] font-bold text-amber-900 bg-amber-50 border border-amber-300 rounded-xl py-2 px-3 text-center flex items-center justify-center gap-1.5 animate-in fade-in duration-200">
                    <AlertCircle size={13} className="text-amber-700 shrink-0" />
                    <span>Obligatorio registrar el WhatsApp del huésped para completar el Check-In</span>
                  </div>
                )}

                <button
                  onClick={() => runWithSignature('checkin', () => processCheckIn())}
                  disabled={(() => {
                    const todayStr = new Date().toLocaleDateString('sv-SE');
                    const isFuture = selectedReserva.id !== 'walkin' && selectedReserva.check_in && selectedReserva.check_in > todayStr;
                    if (isFuture) return true;

                    if (submitting) return true;

                    // Validación obligatoria de WhatsApp en todo check-in
                    if (isCheckinPhoneInvalid()) return true;
                    if (freshBalance === 'loading') return true; // todavía se está verificando el saldo con el servidor

                    // Validación DNI obligatoria para todas las reservas y walk-ins
                    if (!dniPreview) return true;

                    // Validación Voucher obligatoria si se paga con Tarjeta o Transferencia
                    const requiresVoucher = paymentMode === 'tarjeta' || paymentMode === 'transferencia' || (isSplitPayment && (paymentMode2 === 'tarjeta' || paymentMode2 === 'transferencia'));
                    if (requiresVoucher && !voucherPreview) return true;

                    // Validación campos Walk-in obligatorios
                    if (selectedReserva.id === 'walkin') {
                      // Tarifa de alguna habitación vacía (la borraron y falta escribir la nueva)
                      if (calculateWalkinPrices(selectedReserva).roomDetails.some((r: { roomId: string; unitId: string }) => groupRoomRates[`${r.roomId}_${r.unitId}`] === '')) return true;
                      const hasRoomSelected = (selectedReserva.groupRooms && selectedReserva.groupRooms.length > 0) || selectedReserva.unit_id;
                      if (
                        !selectedReserva.guest_name || 
                        !hasRoomSelected || 
                        !selectedReserva.guest_phone || 
                        (selectedReserva.num_adult || 0) < 1
                      ) return true;
                    }

                    const isOta = selectedReserva.channel && CHANNEL_COLLECT_OTAS.some(c => selectedReserva.channel?.toLowerCase().includes(c));
                    if (isOta) return false;

                    // Calcular balance pendiente
                    const pendingBalance = selectedReserva.id === 'walkin'
                      ? Number(paymentAmount || 0)
                      : Math.max(0, Number(selectedReserva.price_estimate || selectedReserva.price || 0) - Number(selectedReserva.deposit || 0));

                    const isGroupReservation = siblingBookings.length > 0;
                    const isConsolidatedActive = isGroupReservation && payGroupConsolidated;

                    if (isSplitPayment) {
                      const totalPaid = (Number(paymentAmount) || 0) + (Number(paymentAmount2) || 0);
                      const targetBalance = isConsolidatedActive ? directGroupTotalBalance : pendingBalance;

                      if (!paymentMode || !selectedAccountId) return true;
                      if (paymentMode === 'efectivo' && !selectedEnvelope) return true;
                      if (!paymentMode2 || !selectedAccountId2) return true;
                      if (paymentMode2 === 'efectivo' && !selectedEnvelope2) return true;
                      if (targetBalance > 0 && totalPaid < targetBalance) return true;
                      return false;
                    }

                    if (isConsolidatedActive) {
                      if (directGroupTotalBalance > 0) {
                        const currentPayment = Number(paymentAmount || 0);
                        if (!paymentMode) return true;
                        if (!selectedAccountId) return true;
                        if (paymentMode === 'efectivo' && !selectedEnvelope) return true;
                        if (currentPayment < directGroupTotalBalance) return true;
                      }
                      return false;
                    }

                    if (pendingBalance > 0) {
                      const currentPayment = Number(paymentAmount || 0);
                      // Si hay adeudo, se requiere método de pago, cuenta/sobre y que el monto cubra el adeudo
                      if (!paymentMode) return true;
                      if (!selectedAccountId) return true;
                      // Si el método es efectivo, el sobre es OBLIGATORIO
                      if (paymentMode === 'efectivo' && !selectedEnvelope) return true;
                      if (currentPayment < pendingBalance) return true;
                    }

                    return false;
                  })()}
                  className="w-full bg-blue-600 hover:bg-blue-700 text-white font-extrabold text-[14px] py-3.5 rounded-xl transition-all cursor-pointer shadow-md shadow-blue-600/15 disabled:opacity-40 flex items-center justify-center gap-2"
                >
                  {submitting 
                    ? 'Registrando...' 
                    : (selectedReserva.id !== 'walkin' && selectedReserva.check_in && selectedReserva.check_in > new Date().toLocaleDateString('sv-SE'))
                      ? `No disponible hasta el ${format(parseISO(selectedReserva.check_in), 'dd MMM yyyy', { locale: es })}`
                      : 'Completar Check-In'}
                </button>
              </div>
            )}

            {selectedReserva.checked_in && !selectedReserva.checked_out && (
              <div className="p-5 border-t border-zinc-100 bg-zinc-50 flex flex-col gap-2">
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
                    className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[14px] py-3.5 rounded-xl flex items-center justify-center gap-2 transition-all active:scale-[0.98] shadow-md shadow-emerald-600/10 cursor-pointer animate-in fade-in duration-200"
                  >
                    <CheckCircle2 size={18} /> En Casa (Extender Estancia 🗓️)
                  </button>
                ) : (
                  <div className="w-full bg-emerald-50 text-emerald-800 border border-emerald-200 font-bold text-[14px] py-3.5 rounded-xl flex items-center justify-center gap-2 select-none">
                    <CheckCircle2 size={18} className="text-emerald-600 shrink-0" />
                    <span>Huésped en Casa (Reserva de OTA)</span>
                  </div>
                )}
                {getRole() === 'admin' && (
                  <button
                    onClick={() => handleForcedCheckOut(selectedReserva)}
                    disabled={submitting}
                    className="w-full bg-rose-600 hover:bg-rose-700 text-white font-bold text-[14px] py-3.5 rounded-xl flex items-center justify-center gap-2 transition-all active:scale-[0.98] shadow-md shadow-rose-600/15 cursor-pointer mt-1 disabled:opacity-50"
                  >
                    <LogOut size={16} /> Adelantar Salida (Salida Hoy) 🚨
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Modal PIN */}
      {showPinModal && (
        <div className="fixed inset-0 z-[10000] flex items-center justify-center bg-black/50 backdrop-blur-sm p-4 animate-in fade-in duration-200">
          <div className="bg-white rounded-3xl p-6 w-full max-w-xs shadow-2xl space-y-4">
            <div className="text-center space-y-1.5">
              <div className="w-10 h-10 rounded-full bg-blue-50 text-blue-600 flex items-center justify-center mx-auto mb-2 border border-blue-100">
                <Lock size={18} />
              </div>
              <h3 className="font-bold text-[16px] text-zinc-900">Desbloquear Tarifa</h3>
              <p className="text-[11px] text-zinc-400 font-medium">Introduce el PIN de administrador para editar la tarifa.</p>
            </div>
            <input
              type="password"
              placeholder="PIN de 4 dígitos"
              maxLength={4}
              value={pinInput}
              onChange={e => setPinInput(e.target.value)}
              className="w-full text-center text-3xl font-extrabold border-2 border-zinc-200 rounded-2xl py-2 outline-none focus:border-zinc-400 focus:ring-2 focus:ring-zinc-900/10 tracking-widest text-zinc-900"
            />
            <div className="flex gap-2 pt-2">
              <button
                onClick={() => { setShowPinModal(false); setPinInput(''); }}
                className="flex-1 py-2.5 bg-zinc-100 hover:bg-zinc-200 text-zinc-700 font-bold rounded-xl text-[12px] transition-colors cursor-pointer"
              >
                Cancelar
              </button>
              <button
                onClick={handleUnlockPrice}
                className="flex-1 py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-xl text-[12px] transition-colors cursor-pointer"
              >
                Desbloquear
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Reporte de Mantenimiento desde Recepción (Centrado Premium como Admin) */}
      {showForm && (
        <div className="fixed inset-0 z-[9999] flex items-end sm:items-center justify-center bg-zinc-900/40 backdrop-blur-sm p-4 animate-in fade-in duration-200">
          <div onClick={() => setShowForm(false)} className="absolute inset-0" />
          <div className="relative bg-white w-full max-w-md rounded-[32px] p-6 shadow-2xl animate-in slide-in-from-bottom-8 duration-300 max-h-[90vh] overflow-y-auto">
            
            {/* Header */}
            <div className="flex justify-between items-center mb-6">
              <h3 className="text-xl font-bold text-zinc-900 flex items-center gap-2">
                <Wrench size={20} className="text-rose-500 animate-pulse" />
                Reportar MTTO
              </h3>
              <button 
                onClick={() => setShowForm(false)} 
                className="w-8 h-8 flex items-center justify-center bg-zinc-100 rounded-full text-zinc-500 hover:bg-zinc-200 transition-colors"
              >
                <X size={16} strokeWidth={3} />
              </button>
            </div>

            <form onSubmit={(e) => e.preventDefault()} className="space-y-4">
              {/* Descripción */}
              <div>
                <label className="block text-[12px] font-bold text-zinc-500 uppercase tracking-wider mb-2">Descripción del Daño</label>
                <textarea 
                  required
                  rows={3}
                  value={form.description}
                  onChange={e => setForm(f => ({ ...f, description: e.target.value }))}
                  placeholder="Ej. Fuga de agua en el lavabo..."
                  className="w-full bg-zinc-50 border border-zinc-200 rounded-2xl px-4 py-3 outline-none text-[15px] focus:ring-2 focus:ring-zinc-900/10 resize-none font-medium text-zinc-900"
                />
              </div>

              {/* Habitación */}
              <div>
                <label className="block text-[12px] font-bold text-zinc-500 uppercase tracking-wider mb-2">Ubicación</label>
                <select 
                  value={form.room} 
                  onChange={e => setForm(f => ({ ...f, room: e.target.value }))}
                  className="w-full bg-zinc-50 border border-zinc-200 rounded-xl px-4 py-3 outline-none text-[15px] font-bold text-zinc-900 focus:ring-2 focus:ring-zinc-900/10 cursor-pointer"
                >
                  {MTTO_LOCATIONS.map(r => {
                    const isRoom = !['General', 'Cocina', 'Recepción', 'Alberca'].includes(r);
                    return (
                      <option key={r} value={r}>
                        {isRoom ? `Habitación ${r}` : r}
                      </option>
                    );
                  })}
                </select>
              </div>

              {/* Foto Evidencia (Opcional) */}
              <div>
                <label className="block text-[12px] font-bold text-zinc-500 uppercase tracking-wider mb-2">Foto de la Incidencia (Opcional)</label>
                <input 
                  ref={mttoPhotoRef}
                  type="file"
                  accept="image/*"
                  onChange={handleMttoImageUpload}
                  className="hidden"
                />
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => mttoPhotoRef.current?.click()}
                    className="flex-1 py-3 px-4 bg-zinc-900 text-white font-bold rounded-2xl hover:bg-zinc-800 active:scale-95 transition-all text-center text-[13px] flex items-center justify-center gap-2 cursor-pointer shadow-sm"
                  >
                    <Camera size={16} />
                    <span>Tomar Foto</span>
                  </button>
                  {photoFile && (
                    <button
                      type="button"
                      onClick={() => {
                        setPhotoFile(null);
                        setPhotoBase64(null);
                      }}
                      className="px-4 bg-rose-50 text-rose-600 hover:bg-rose-100 rounded-2xl transition-colors font-bold text-[12px] border border-rose-200"
                    >
                      Eliminar
                    </button>
                  )}
                </div>
                {photoFile && (
                  <p className="text-[12px] text-zinc-500 mt-2 font-medium bg-zinc-50 border border-zinc-200/50 p-2.5 rounded-xl truncate">
                    ✓ Seleccionado: <span className="font-bold text-zinc-800">{photoFile.name}</span>
                  </p>
                )}
              </div>

              {/* Botón de Envío */}
              <button 
                type="button"
                onClick={() => {
                  if (!form.description.trim()) return;
                  runWithSignature('mantenimiento', async () => {
                    setSubmitting(true);
                    const emp = getOperatorForLog();
                    const operatorName = emp ? `${emp.full_name} (${emp.employee_num})` : 'Recepción';
                    
                    let createdTaskId: string | null = null;
                    // La foto se sube al almacén y la tarea guarda solo el enlace (antes guardaba el texto de la imagen dentro de la fila)
                    const photoValue = photoBase64 ? (await uploadDataUrlPhotos([photoBase64], 'incidencia'))[0] : undefined;
                    const res = await fetch('/api/tasks', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ 
                        ...form, 
                        reported_by: operatorName, 
                        direction: 'staff_to_admin',
                        image_base64: photoValue || undefined
                      }),
                    });
                    const data = await res.json();
                    if (data.success && data.task?.id) {
                      createdTaskId = data.task.id;
                    }

                    // Registrar log de auditoría
                    if (emp) {
                      try {
                        await fetch('/api/employee-logs', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({
                            employee_num: emp.employee_num,
                            employee_name: emp.full_name,
                            department: emp.department,
                            module: 'recepcion',
                            action: 'report_maintenance',
                            room: form.room,
                            details: `Reportó daño técnico en ${['General', 'Cocina', 'Recepción', 'Alberca'].includes(form.room) ? form.room : `Habitación ${form.room}`}: ${form.description}`
                          })
                        });
                      } catch (e) {
                        console.error('Error registrando log de mantenimiento:', e);
                      }
                    }

                    const reportedRoom = form.room;
                    const reportedDesc = form.description;

                    setForm({ type: 'mantenimiento', room: 'General', description: '' });
                    setPhotoFile(null);
                    setPhotoBase64(null);
                    setShowForm(false);
                    setSubmitting(false);

                    // Copiar reporte al clipboard y abrir grupo WhatsApp de Mantenimiento
                    const dateStr = format(new Date(), "EEEE, d 'de' MMMM · HH:mm", { locale: es });
                    const isRoom = !['General', 'Cocina', 'Recepción', 'Alberca'].includes(reportedRoom);
                    const ubicacion = isRoom ? `Habitación ${reportedRoom}` : reportedRoom;
                    const waText =
                      `🔧 *REPORTE DE MANTENIMIENTO*\n` +
                      `🏨 *Jaroje Condominios*\n` +
                      `📅 *${dateStr.toUpperCase()}*\n\n` +
                      `📍 *Ubicación:* ${ubicacion}\n` +
                      `📝 *Descripción:* ${reportedDesc}\n` +
                      `👤 *Reportado por:* ${operatorName}\n\n` +
                      (createdTaskId ? `🔗 *Ver/Gestionar Reporte:* https://jaroje-app.vercel.app/mantenimiento?taskId=${createdTaskId}\n\n` : '') +
                      `_Generado automáticamente desde Jaroje OS_`;

                    await copyToClipboard(waText);
                    openWhatsAppUrl({ url: MAINTENANCE_WA_GROUP_URL, text: waText });
                  });
                }}
                disabled={!form.description.trim() || submitting}
                className="w-full bg-zinc-950 hover:bg-zinc-900 text-white font-extrabold py-4 rounded-2xl text-[14px] transition-all cursor-pointer flex items-center justify-center gap-2 disabled:opacity-40 disabled:cursor-not-allowed shadow-lg active:scale-98"
              >
                <Send size={14} />
                <span>{submitting ? 'Enviando Reporte...' : 'Enviar Reporte al Administrador'}</span>
              </button>
            </form>

          </div>
        </div>
      )}

      {/* Modal táctil de autenticación de empleado */}
      <EmployeeModal
        isOpen={showEmployeeModal}
        onClose={() => {
          const emp = getOperatorForLog();
          if (!emp) {
            const currentRole = typeof window !== 'undefined' ? localStorage.getItem('jaroje_role') : null;
            if (currentRole === 'admin') {
              router.push('/');
            } else {
              localStorage.removeItem('jaroje_role');
              router.push('/login');
            }
          } else {
            setShowEmployeeModal(false);
            setPendingAction(null);
          }
        }}
        module="recepcion"
        onSuccess={(employee) => {
          setActiveEmployeeState(employee);
          if (pendingAction) {
            pendingAction.callback(pendingAction.payload);
            setPendingAction(null);
          }
        }}
      />

      {/* ── MODAL DETALLE / INSPECCIÓN DE HABITACIÓN (BOTTOM SHEET OPERATIVO CERRADO) ── */}
      {showRoomStatusModal && selectedRoomForStatus && (() => {
        const operStatus = selectedRoomForStatus.operStatus;

        // Formateador de fecha/hora de la última actualización
        const formatLastUpdated = (dateStr?: string) => {
          if (!dateStr) return '—';
          try {
            return format(parseISO(dateStr), "d 'de' MMMM, h:mm a", { locale: es });
          } catch (e) {
            return dateStr;
          }
        };

        const isCleanTerminated = operStatus === 'limpia';

        return (
          <div className="fixed inset-0 z-[9999] flex flex-col justify-end bg-zinc-950/40 backdrop-blur-sm animate-in fade-in duration-200">
            <div onClick={() => setShowRoomStatusModal(false)} className="absolute inset-0" />
            <div className="relative bg-white rounded-t-[32px] shadow-2xl p-6 space-y-6 animate-in slide-in-from-bottom-8 duration-300 w-full max-w-md mx-auto">
              
              {/* Header */}
              <div className="flex items-center justify-between border-b border-zinc-100 pb-4">
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-lg font-black text-zinc-900">Habitación {selectedRoomForStatus.room_number}</h3>
                    {isCleanTerminated && (
                      <span className="inline-flex items-center gap-1 text-[9px] font-black text-blue-700 bg-blue-50 border border-blue-100 px-2.5 py-0.5 rounded-full uppercase tracking-wider">
                        Inspección Pendiente
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-zinc-400 font-bold mt-0.5">
                    {isCleanTerminated ? 'Control de Calidad y Aprobación de Renta' : 'Información Operativa de la Habitación'}
                  </p>
                </div>
                <button 
                  onClick={() => setShowRoomStatusModal(false)} 
                  className="w-8 h-8 rounded-full bg-zinc-100 flex items-center justify-center text-zinc-500 cursor-pointer hover:bg-zinc-200"
                >
                  <X size={15} strokeWidth={2.5} />
                </button>
              </div>

              {/* Contenido Condicional */}
              {isCleanTerminated ? (
                // CASO AZUL: Inspección y Aprobación
                <div className="space-y-5">
                  <div className="bg-blue-50 border border-blue-100 rounded-2xl p-4 space-y-3.5 shadow-sm">
                    <div className="flex items-center gap-2">
                      <div className="w-8 h-8 rounded-xl bg-blue-500/10 text-blue-500 flex items-center justify-center font-bold">
                        🧹
                      </div>
                      <div>
                        <p className="text-[12px] font-black text-blue-800 uppercase tracking-wider">Limpieza Finalizada</p>
                        <p className="text-[10px] text-blue-600 font-bold">La habitación está lista para control físico.</p>
                      </div>
                    </div>
                    
                    <div className="border-t border-blue-200/40 pt-3 space-y-2 text-[12px]">
                      <div className="flex justify-between items-center text-zinc-700">
                        <span className="font-bold text-zinc-400">Limpiado por:</span>
                        <span className="font-extrabold text-blue-900">{selectedRoomForStatus.updated_by || 'Personal de Limpieza'}</span>
                      </div>
                      <div className="flex justify-between items-center text-zinc-700">
                        <span className="font-bold text-zinc-400">Hora de término:</span>
                        <span className="font-bold text-zinc-800">{formatLastUpdated(selectedRoomForStatus.updated_at)}</span>
                      </div>
                    </div>
                  </div>

                  <p className="text-[12px] text-zinc-500 font-medium leading-relaxed bg-zinc-50 border border-zinc-200/60 p-3.5 rounded-xl">
                    ℹ️ **Instrucciones:** Antes de habilitar la habitación, el recepcionista en turno debe verificar físicamente que el cuarto cumpla con los estándares de limpieza y amenidades.
                  </p>

                  <div className="flex flex-col gap-2.5 pt-2">
                    <button
                      onClick={() => runWithSignature('room_status', () => handleUpdateRoomStatus('disponible'))}
                      className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-[13px] tracking-wide uppercase py-4 rounded-2xl transition-all cursor-pointer shadow-md shadow-emerald-600/15 flex items-center justify-center gap-2 active:scale-[0.98]"
                    >
                      <CheckCircle2 size={16} strokeWidth={2.5} />
                      <span>Aprobar Inspección (Marcar Disponible)</span>
                    </button>
                    
                    <button
                      onClick={() => {
                        setShowRoomStatusModal(false);
                        setForm({ type: 'mantenimiento', room: selectedRoomForStatus.room_number, description: '' });
                        setShowForm(true);
                      }}
                      className="w-full bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200 font-bold text-[12px] py-3.5 rounded-xl transition-colors cursor-pointer flex items-center justify-center gap-1.5"
                    >
                      <Wrench size={14} />
                      <span>Reportar Daño o Detalle Técnico (MTTO)</span>
                    </button>
                  </div>
                </div>
              ) : (
                // CASO RESTO (Verde, Amarillo, Rojo): Tarjeta Informativa de Solo Lectura
                <div className="space-y-5">
                  <div className="flex justify-center">
                    {(() => {
                      let bg = 'bg-zinc-150 text-zinc-700 border-zinc-200';
                      let label = 'Desconocido';
                      let desc = '';
                      
                      if (operStatus === 'disponible') {
                        bg = 'bg-emerald-500 text-white border-emerald-600 shadow-lg shadow-emerald-500/10';
                        label = '🟢 Disponible';
                        desc = 'La habitación se encuentra limpia, inspeccionada y lista para recibir huéspedes de check-in inmediato.';
                      } else if (operStatus === 'ocupada') {
                        bg = 'bg-zinc-100 text-zinc-500 border-zinc-200';
                        label = '⚪ Ocupada / Reservada';
                        desc = 'La habitación cuenta con una estancia activa o una llegada programada para el día de hoy, por lo que no está disponible para nuevos walk-ins.';
                      } else if (operStatus === 'salida_hoy') {
                        bg = 'bg-rose-50/90 text-rose-700 border-rose-200';
                        label = '🔴 Esperando Salida (Check-Out Hoy)';
                        desc = 'El huésped tiene salida programada para hoy. En espera de confirmar Check-Out en Recepción para iniciar la limpieza profunda de salida.';
                      } else if (operStatus === 'sucio_checkout') {
                        bg = 'bg-rose-500 text-white border-rose-600 shadow-lg shadow-rose-500/10';
                        label = '🔴 Check Out';
                        desc = 'El recepcionista ha dado salida al huésped. El cuarto requiere una limpieza profunda de salida para volver a rentarse.';
                      } else if (operStatus === 'en_limpieza' || operStatus === 'limpieza_programada') {
                        bg = 'bg-amber-400 text-white border-amber-500 shadow-lg shadow-amber-450/10';
                        label = '🟡 Limpieza Programada';
                        desc = 'Se requiere limpieza ordinaria (Stayover diario, cada 3er día o checkout programado para hoy) basada en reservas de Beds24.';
                      } else if (operStatus === 'limpieza_profunda') {
                        bg = 'bg-orange-500 text-white border-orange-600 shadow-lg shadow-orange-500/10';
                        label = '🟠 Limpieza Profunda Forzada';
                        desc = 'Esta habitación requiere una limpieza profunda completa. Al finalizar, la habitación se marcará como Disponible (Verde) y se registrará en el historial.';
                      }

                      return (
                        <div className="w-full space-y-4">
                          <div className={`p-4 border rounded-2xl text-center ${bg}`}>
                            <span className="text-[14px] font-black tracking-wide uppercase">{label}</span>
                          </div>
                          
                          <div className="bg-zinc-50 border border-zinc-200/60 rounded-2xl p-4 space-y-3">
                            <p className="text-[12px] text-zinc-500 font-semibold leading-relaxed">
                              {desc}
                            </p>
                            
                            {(selectedRoomForStatus.updated_by || selectedRoomForStatus.updated_at) && (
                              <div className="border-t border-zinc-200/40 pt-3 space-y-1.5 text-[11px] text-zinc-400 font-bold">
                                {selectedRoomForStatus.updated_by && (
                                  <div className="flex justify-between">
                                    <span>Última acción por:</span>
                                    <span className="font-extrabold text-zinc-700">{selectedRoomForStatus.updated_by}</span>
                                  </div>
                                )}
                                {selectedRoomForStatus.updated_at && (
                                  <div className="flex justify-between">
                                    <span>Fecha/Hora:</span>
                                    <span className="font-bold text-zinc-700">{formatLastUpdated(selectedRoomForStatus.updated_at)}</span>
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })()}
                  </div>

                  <div className="pt-2 space-y-2">
                    {(operStatus === 'sucio_checkout' || operStatus === 'en_limpieza' || operStatus === 'limpieza_programada' || operStatus === 'limpieza_profunda') && (
                      operStatus === 'limpieza_profunda' ? (
                        <button
                          onClick={() => runWithSignature('room_status', () => handleUpdateRoomStatus('disponible'))}
                          className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-[12px] tracking-wide uppercase py-4 rounded-2xl transition-all cursor-pointer flex items-center justify-center gap-2 shadow-md active:scale-[0.98]"
                        >
                          <CheckCircle2 size={14} />
                          <span>Limpieza Terminada</span>
                        </button>
                      ) : (
                        <button
                          onClick={() => runWithSignature('room_status', () => handleUpdateRoomStatus('limpia'))}
                          className="w-full bg-blue-600 hover:bg-blue-700 text-white font-extrabold text-[12px] tracking-wide uppercase py-4 rounded-2xl transition-all cursor-pointer flex items-center justify-center gap-2 shadow-md active:scale-[0.98]"
                        >
                          <Sparkles size={14} />
                          <span>Finalizar Limpieza (Marcar en Azul)</span>
                        </button>
                      )
                    )}

                    {/* Botón especial: Forzar limpieza en habitación ocupada o disponible */}
                    {(operStatus === 'ocupada' || operStatus === 'disponible') && (
                      <button
                        onClick={() => runWithSignature('room_status', () => handleUpdateRoomStatus('limpieza_profunda'))}
                        className="w-full bg-orange-50 hover:bg-orange-100 text-orange-700 border border-orange-300 font-extrabold text-[12px] tracking-wide uppercase py-4 rounded-2xl transition-all cursor-pointer flex items-center justify-center gap-2 shadow-sm active:scale-[0.98]"
                      >
                        <span>🧹 Forzar Limpieza</span>
                      </button>
                    )}
                    
                    <button
                      onClick={() => {
                        setShowRoomStatusModal(false);
                        setForm({ type: 'mantenimiento', room: selectedRoomForStatus.room_number, description: '' });
                        setShowForm(true);
                      }}
                      className="w-full bg-zinc-900 hover:bg-zinc-950 text-white font-extrabold text-[12px] tracking-wide uppercase py-3.5 rounded-2xl transition-all cursor-pointer flex items-center justify-center gap-1.5 shadow-md active:scale-[0.98]"
                    >
                      <Wrench size={14} />
                      <span>Reportar Incidencia de Mantenimiento</span>
                    </button>
                  </div>
                </div>
              )}

            </div>
          </div>
        );
      })()}

      {/* ── MODAL DETALLES DE KPI (SECURE FOR RECEPCION) ── */}
      {kpiModalType && (() => {
        let title = 'Detalles';
        let badgeColor = 'bg-zinc-100 text-zinc-800';
        let filtered: any[] = [];
        let roomFiltered: string[] = [];
        let isCleaningKpi = false;

        if (kpiModalType === 'encasa') {
          title = 'Huéspedes En Casa';
          badgeColor = 'bg-zinc-900 text-white';
          filtered = reservas.filter(r => r.check_out > todayStr && r.checked_in && !isBlockReservation(r));
        } else if (kpiModalType === 'llegan') {
          title = 'Llegadas Hoy';
          badgeColor = 'bg-emerald-100 text-emerald-800 border border-emerald-200';
          filtered = todasLlegadas;
        } else if (kpiModalType === 'salen') {
          title = 'Salidas Hoy';
          badgeColor = 'bg-zinc-150 text-zinc-700 border border-zinc-200';
          filtered = todasSalidas;
        } else if (kpiModalType === 'disponibles') {
          title = 'Habitaciones Disponibles';
          badgeColor = 'bg-emerald-100 text-emerald-800 border border-emerald-200';
          isCleaningKpi = true;
          roomFiltered = ROOMS.filter(r => {
            const num = parseInt(r, 10);
            if ((num >= 500 && num <= 507) || (num >= 601 && num <= 607)) return false;
            const hasResTonight = reservas.some(res => {
              if (res.status === 'cancelled' || res.status === 'cancelado') return false;
              const cIn = (res.check_in || (res as any).arrival || '').split('T')[0].split(' ')[0];
              const cOut = (res.check_out || (res as any).departure || '').split('T')[0].split(' ')[0];
              return matchesRoomNumber(res, r) && cIn <= todayStr && cOut > todayStr;
            });
            return !hasResTonight;
          });
        } else if (kpiModalType === 'programada') {
          title = 'Limpiezas Programadas';
          badgeColor = 'bg-amber-100 text-amber-800 border border-amber-200';
          isCleaningKpi = true;
          roomFiltered = ROOMS.filter(r => {
            const dbStatus = getRoomDbStatus(r, roomStatuses);
            const dbStatusObj = roomStatuses.find(rs => String(rs.room_number) === String(r));
            const s = getRoomOperationalStatus(r, dbStatus, reservas, todayStr, dbStatusObj?.updated_at);
            return s === 'limpieza_programada' || s === 'limpieza_profunda';
          });
        } else if (kpiModalType === 'checkout') {
          title = 'Check Out / Salidas';
          badgeColor = 'bg-rose-100 text-rose-800 border border-rose-200';
          isCleaningKpi = true;
          roomFiltered = ROOMS.filter(r => {
            const dbStatus = getRoomDbStatus(r, roomStatuses);
            const dbStatusObj = roomStatuses.find(rs => String(rs.room_number) === String(r));
            const s = getRoomOperationalStatus(r, dbStatus, reservas, todayStr, dbStatusObj?.updated_at);
            return s === 'sucio_checkout' || s === 'salida_hoy';
          });
        } else if (kpiModalType === 'terminada') {
          title = 'Limpiezas Terminadas';
          badgeColor = 'bg-blue-100 text-blue-800 border border-blue-200';
          isCleaningKpi = true;
          roomFiltered = ROOMS.filter(r => {
            const dbStatus = getRoomDbStatus(r, roomStatuses);
            const dbStatusObj = roomStatuses.find(rs => String(rs.room_number) === String(r));
            const s = getRoomOperationalStatus(r, dbStatus, reservas, todayStr, dbStatusObj?.updated_at);
            return s === 'limpia';
          });
        }

        // Ordenar el listado por número de habitación estrictamente numérico
        const sortedFiltered = [...filtered].sort((a, b) => {
          const roomA = getUnitDisplay(a.room_name || a.room || '');
          const roomB = getUnitDisplay(b.room_name || b.room || '');
          return roomA.localeCompare(roomB, undefined, { numeric: true });
        });

        const sortedRooms = [...roomFiltered].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
        const totalCount = isCleaningKpi ? sortedRooms.length : sortedFiltered.length;

        return (
          <div className="fixed inset-0 z-[9999] flex flex-col justify-end bg-zinc-950/40 backdrop-blur-sm animate-in fade-in duration-200">
            <div onClick={() => setKpiModalType(null)} className="absolute inset-0" />
            <div className="relative bg-white rounded-t-[32px] shadow-2xl p-6 space-y-4 animate-in slide-in-from-bottom-8 duration-300 w-full max-w-md mx-auto max-h-[85vh] flex flex-col">
              
              {/* Header */}
              <div className="flex items-center justify-between border-b border-zinc-100 pb-3">
                <div className="flex items-center gap-2">
                  <h3 className="text-lg font-black text-zinc-900">{title}</h3>
                  <span className={`text-[10px] font-black px-2.5 py-0.5 rounded-full uppercase tracking-wider ${badgeColor}`}>
                    {totalCount}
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
                {isCleaningKpi ? (
                  sortedRooms.length === 0 ? (
                    <div className="p-8 text-center text-zinc-400 text-[13px] font-medium">
                      No hay habitaciones en esta categoría para hoy.
                    </div>
                  ) : (
                    sortedRooms.map(roomNum => {
                      const dbStatus = getRoomDbStatus(roomNum, roomStatuses);
                      const dbStatusObj = roomStatuses.find(rs => String(rs.room_number) === String(roomNum));
                      const operStatus = getRoomOperationalStatus(roomNum, dbStatus, reservas, todayStr, dbStatusObj?.updated_at);
                      const categoryLabel = ROOM_ROWS.find(row => row.rooms.includes(roomNum))?.label || `Habitación ${roomNum}`;

                      let statusBadge = {
                        label: 'Disponible',
                        classes: 'bg-emerald-100 text-emerald-800 border-emerald-300 font-black',
                        dot: 'bg-emerald-500'
                      };
                      if (operStatus === 'salida_hoy') {
                        statusBadge = { label: 'Salida Hoy (Pendiente)', classes: 'bg-rose-100 text-rose-800 border-rose-300 font-extrabold', dot: 'bg-rose-500' };
                      } else if (operStatus === 'sucio_checkout') {
                        statusBadge = { label: 'Check Out Registrado', classes: 'bg-red-600 text-white border-red-700 font-black', dot: 'bg-white' };
                      } else if (operStatus === 'limpieza_profunda') {
                        statusBadge = { label: 'Limpieza Profunda', classes: 'bg-orange-500 text-white border-orange-600 font-black', dot: 'bg-orange-200' };
                      } else if (operStatus === 'limpieza_programada' || isRoomStayoverServiceScheduled(roomNum, reservas, todayStr)) {
                        statusBadge = { label: 'Limpieza Programada', classes: 'bg-amber-400 text-amber-950 border-amber-500 font-black', dot: 'bg-amber-900' };
                      } else if (operStatus === 'limpia') {
                        statusBadge = { label: 'Limpieza Finalizada', classes: 'bg-blue-600 text-white border-blue-700 font-extrabold', dot: 'bg-white' };
                      }

                      return (
                        <div
                          key={roomNum}
                          onClick={() => {
                            setKpiModalType(null);
                            const foundRes = reservas.find(r => matchesRoomNumber(r, roomNum) && r.status !== 'cancelled');
                            if (foundRes) {
                              setSelectedReserva(foundRes);
                              setShowCheckInModal(true);
                            }
                          }}
                          className="p-4 border border-zinc-150 rounded-2xl hover:border-zinc-300 hover:bg-zinc-50/50 transition-all cursor-pointer flex items-center justify-between"
                        >
                          <div className="space-y-1">
                            <div className="flex items-center gap-2">
                              <span className="text-[15px] font-black text-zinc-900">Habitación {roomNum}</span>
                              <span className={`text-[10px] px-2 py-0.5 rounded-full border ${statusBadge.classes}`}>
                                {statusBadge.label}
                              </span>
                            </div>
                            <p className="text-[11px] font-medium text-zinc-500">{categoryLabel}</p>
                          </div>
                          <span className="text-[12px] font-bold text-blue-600 hover:underline">Ver detalle →</span>
                        </div>
                      );
                    })
                  )
                ) : (
                  sortedFiltered.map(r => {
                    const roomNum = getUnitDisplay(r.room_name || r.room || '');
                    const dbStatus = getRoomDbStatus(roomNum, roomStatuses);
                    const dbStatusObj = roomStatuses.find(rs => String(rs.room_number) === String(roomNum));
                    const operStatus = getRoomOperationalStatus(roomNum, dbStatus, reservas, todayStr, dbStatusObj?.updated_at);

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
                    } else if (r.check_out === todayStr) {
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
                    } else if (r.check_in === todayStr) {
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
                          setSelectedReserva(r);
                          setShowCheckInModal(true);
                          setKpiModalType(null);
                        }}
                        className="p-4 border border-zinc-150 rounded-2xl bg-zinc-50/20 space-y-2.5 cursor-pointer hover:bg-zinc-100/50 hover:border-zinc-300 transition-all active:scale-[0.98] select-none"
                      >
                        <div className="flex justify-between items-start">
                          <div>
                            <h4 className="text-[14px] font-black text-zinc-950 leading-tight">{r.guest_name || 'Huésped Sin Nombre'}</h4>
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

      {/* Modal de Resumen y Acceso a Grupo de WhatsApp Recepción */}
      {checkInSummaryModal?.show && (
        <div className="fixed inset-0 z-[99999] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-in fade-in duration-200">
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
                type="button"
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
          className="fixed inset-0 z-[99999] bg-black/90 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200"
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

      {showCameraModal && (
        <CameraModal 
          title="Capturar Identificación"
          onClose={() => setShowCameraModal(false)}
          onCapture={(file, b64) => {
            processCapturedDni(file, b64);
            setShowCameraModal(false);
          }}
        />
      )}

    </div>
  );
}
