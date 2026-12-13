"use client";

import { useEffect, useState, useRef } from 'react';
import { format, parseISO } from 'date-fns';
import { es } from 'date-fns/locale';
import { 
  CheckCircle2, AlertTriangle, Wrench, Sparkles, BedDouble,
  ArrowDownLeft, Clock, Plus, X, Send,
  ChevronDown, CheckCheck, Camera, Bell, Package, Minus,
  RefreshCw, ShieldAlert, UserPlus, Trash2, Download, Database, 
  History, ChevronLeft, Calendar, Moon, Users, Upload
} from 'lucide-react';
import { createClient } from '@supabase/supabase-js';
import { createDbClient } from '@/lib/db-client';
import { getActiveEmployee, clearActiveEmployee, Employee, syncEmployeesFromServer, getOfficialEmployees, getRole, peekActiveEmployee, employeeModuleOf, requestSignature, EMPLOYEE_EVENT } from '@/lib/auth';
import EmployeeModal from '@/components/EmployeeModal';
import { getSeason } from '@/lib/beds24-pure';
import { copyToClipboard, openWhatsAppUrl, MAINTENANCE_WA_GROUP_URL } from '@/lib/checkin-summary';
import { uploadMaintenancePhoto, uploadDataUrlPhotos } from '@/lib/upload-photo';
import { hotelToday } from '@/lib/hotel-date';
import { isGuestReport } from '@/lib/task-reports';

// Base de datos a través de la pasarela del servidor (/api/db): requiere sesión y no usa la clave pública de Supabase
const supabase = createDbClient();

// Solo para el tiempo real de room_status (la pasarela no admite suscripciones): cliente con la clave pública
const supabaseRealtime = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
});

const safeFormatDate = (dateVal: any, formatStr: string, options?: any) => {
  if (!dateVal) return '—';
  try {
    const d = new Date(dateVal);
    if (isNaN(d.getTime())) return '—';
    return format(d, formatStr, options);
  } catch (err) {
    return '—';
  }
};

const normalizeText = (text: string) => 
  (text || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();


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

const getUnitDisplay = (roomStr: string) => {
  if (!roomStr) return '';
  const parenMatch = roomStr.match(/\(([^)]+)\)/);
  if (parenMatch) return parenMatch[1];
  const numMatch = roomStr.match(/(\d+)\s*$/);
  if (numMatch) return numMatch[1];
  return roomStr;
};

// Habitaciones físicas consistentes (101 a 402) según requerimiento de Jaroje OS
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

interface Reserva {
  id: string;
  room: string;
  room_name?: string;
  guest_name?: string;
  guest_phone?: string;
  guest_email?: string;
  check_in: string;
  check_out: string;
  checked_in?: boolean;
  checked_out?: boolean;
  nights?: number;
  price_estimate?: number;
  price_per_night?: number;
  num_adult?: number;
  num_child?: number;
  deposit?: number;
  balance?: number;
  notes?: string;
  channel?: string;
  status?: string;
}

interface CleanTask {
  room: string;
  type: 'checkout' | 'stayover' | 'forced' | 'bloqueo';
  dbStatus: string;
  operStatus: string;
  guestName?: string;
  keysReturned: boolean;
  reserva?: any;
  isUpdatedToday: boolean;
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
  photo_url?: string | null;
  resolution_photo_url?: string | null;
  resolved_at?: string | null;
  scheduled_date?: string | null;
}

interface RoomStatus {
  room_number: string;
  status: 'disponible' | 'en_limpieza' | 'limpia';
  updated_at: string;
  updated_by: string;
  guest_name?: string;
}

const TYPE_CFG: Record<string, any> = {
  limpieza:      { icon: Sparkles,      label: 'Limpieza',      bg: 'bg-amber-50', border: 'border-amber-200', text: 'text-amber-700', dot: 'bg-amber-500' },
  mantenimiento: { icon: Wrench,        label: 'Mantenimiento', bg: 'bg-rose-50', border: 'border-rose-200', text: 'text-rose-700', dot: 'bg-rose-500' },
  otro:          { icon: AlertTriangle, label: 'Otro',          bg: 'bg-blue-50', border: 'border-blue-200', text: 'text-blue-700', dot: 'bg-blue-500' },
  aviso:         { icon: Bell,          label: 'Aviso Admin',   bg: 'bg-purple-50', border: 'border-purple-200', text: 'text-purple-700', dot: 'bg-purple-500' },
};

// En los reportes de huéspedes `type` es el lugar que eligieron ("Alberca", "Mi Habitación (202)"): se muestra como etiqueta
const taskCfg = (t: { type: string; reported_by?: string | null }) =>
  TYPE_CFG[t.type] || (isGuestReport(t)
    // La habitación ya sale en la tarjeta: solo se añade el lugar si es una zona común
    ? { ...TYPE_CFG.otro, label: /^(Mi Habitación|My Room)/.test(t.type) ? 'Huésped' : `Huésped · ${t.type}` }
    : TYPE_CFG.otro);

const elapsed = (d: string) => {
  const m = Math.floor((Date.now() - new Date(d).getTime()) / 60000);
  if (m < 1) return 'Ahora mismo';
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h` : `${Math.floor(h / 24)}d`;
};

async function compressImage(file: File): Promise<string> {
  return new Promise(resolve => {
    const reader = new FileReader();
    reader.onload = e => {
      const img = new Image();
      img.onload = () => {
        const MAX = 900;
        let w = img.width, h = img.height;
        if (w > MAX || h > MAX) {
          if (w > h) { h = (h * MAX) / w; w = MAX; }
          else { w = (w * MAX) / h; h = MAX; }
        }
        const canvas = document.createElement('canvas');
        canvas.width = w; canvas.height = h;
        canvas.getContext('2d')!.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', 0.75));
      };
      img.src = e.target!.result as string;
    };
    reader.readAsDataURL(file);
  });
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
    if (r.status === 'cancelled' || r.status === 'cancelado' || String(r.status) === '0') return false;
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

function isBlockReservation(r: any): boolean {
  if (!r) return false;
  return r.status === 'black' || 
         (r.channel && String(r.channel).toLowerCase() === 'bloqueo') || 
         (r.guest_name && String(r.guest_name).toLowerCase().startsWith('bloqueo'));
}

export default function StaffPage() {
  const [reservas, setReservas] = useState<Reserva[]>([]);
  const [kpiModalType, setKpiModalType] = useState<'encasa' | 'llegan' | 'salen' | 'disponibles' | 'programada' | 'checkout' | 'terminada' | null>(null);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [todayStr, setTodayStr] = useState(() => getLocalDateStr());
  const [isLoading, setIsLoading] = useState(false);

  const limitDate = new Date();
  limitDate.setDate(limitDate.getDate() - 5);
  const limitDateStr = getLocalDateStr(limitDate);

  const isDateToday = (dStr?: string) => {
    if (!dStr) return false;
    try {
      return getLocalDateStr(new Date(dStr)) === todayStr;
    } catch (e) {
      return dStr.startsWith(todayStr);
    }
  };

  const [inventory, setInventory] = useState<any[]>([]);
  const [roomStatuses, setRoomStatuses] = useState<RoomStatus[]>([]);
  const [mainTab, setMainTab] = useState<'tareas' | 'housekeeping'>('tareas');

  // Mantenimiento Programado Preventivo State
  const [viewMode, setViewMode] = useState<'tasks' | 'schedules'>('tasks');
  const [schedules, setSchedules] = useState<any[]>([]);
  const [loadingSchedules, setLoadingSchedules] = useState(false);
  const [schedRoom, setSchedRoom] = useState('General');
  const [schedDesc, setSchedDesc] = useState('');
  const [schedPeriod, setSchedPeriod] = useState('1 month');
  
  const [employeesList, setEmployeesList] = useState<Employee[]>([]);
  const [assignments, setAssignments] = useState<Record<string, { employeeNum: string; notes: string }>>({});
  const [generalObservations, setGeneralObservations] = useState('');

  // Cargar recamareras oficiales y asignaciones guardadas en localStorage
  useEffect(() => {
    const loadEmps = async () => {
      const emps = await syncEmployeesFromServer();
      setEmployeesList(emps.filter(e => e.department === 'limpieza'));
    };
    loadEmps();

    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('jaroje_daily_assignments');
      if (saved) {
        try {
          setAssignments(JSON.parse(saved));
        } catch (e) {
          console.error('Error parseando jaroje_daily_assignments:', e);
        }
      }
      const savedObs = localStorage.getItem('jaroje_general_observations');
      if (savedObs) setGeneralObservations(savedObs);
    }
  }, []);

  const updateAssignment = (room: string, employeeNum: string, notes: string) => {
    setAssignments(prev => {
      const next = { ...prev, [room]: { employeeNum, notes } };
      localStorage.setItem('jaroje_daily_assignments', JSON.stringify(next));
      return next;
    });
  };

  const updateGeneralObservations = (text: string) => {
    setGeneralObservations(text);
    localStorage.setItem('jaroje_general_observations', text);
  };
  const [taskTab, setTaskTab] = useState<'nuevos' | 'pendientes' | 'en_proceso' | 'resueltos' | 'programados'>('nuevos');
  const [reprogramDateTaskId, setReprogramDateTaskId] = useState<string | null>(null);
  const [reprogramDateVal, setReprogramDateVal] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [showResolveModal, setShowResolveModal] = useState(false);
  const [resolvingTask, setResolvingTask] = useState<Task | null>(null);
  const [resolveComments, setResolveComments] = useState('');
  const [resolvePhotoFile, setResolvePhotoFile] = useState<File | null>(null);
  
  // Modales
  const [showForm, setShowForm] = useState(false);
  const [showStatusModal, setShowStatusModal] = useState(false);
  const [selectedRoom, setSelectedRoom] = useState<string | null>(null);
  const [showDetailsModal, setShowDetailsModal] = useState(false);
  const [selectedTaskForDetails, setSelectedTaskForDetails] = useState<Task | null>(null);
  const [editingTask, setEditingTask] = useState<Task | null>(null);

  const openDetailsModal = (task: Task) => {
    setSelectedTaskForDetails(task);
    setShowDetailsModal(true);
  };

  const handleDeleteTask = async (task: Task) => {
    if (!confirm("⚠️ ¿Estás seguro de que deseas eliminar este reporte de mantenimiento? Esta acción no se puede deshacer.")) return;
    setSubmitting(true);
    try {
      const res = await fetch(`/api/tasks?id=${task.id}`, {
        method: 'DELETE'
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Error al eliminar la tarea');
      
      alert('🗑️ Reporte eliminado exitosamente.');
      setShowDetailsModal(false);
      fetchData(); // recargar tareas
    } catch (e: any) {
      alert(`❌ Error al eliminar:\n\n${e.message}`);
    } finally {
      setSubmitting(false);
    }
  };
  
  const [submitting, setSubmitting] = useState(false);
  const [successMsg, setSuccessMsg] = useState('');
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [imagePreviews, setImagePreviews] = useState<string[]>([]);
  const fileCameraInputRef = useRef<HTMLInputElement>(null);
  const fileGalleryInputRef = useRef<HTMLInputElement>(null);
  const resolveCameraInputRef = useRef<HTMLInputElement>(null);
  const resolveGalleryInputRef = useRef<HTMLInputElement>(null);
  
  const staffName = typeof window !== 'undefined' ? (localStorage.getItem('jaroje_staff_name') || 'Personal') : 'Personal';
  const role = typeof window !== 'undefined' ? (localStorage.getItem('jaroje_role') || 'staff_limpieza') : 'staff_limpieza';
  
  const isMantenimiento = role === 'staff_mantenimiento';
  const isLimpieza = role === 'staff_limpieza';
  const isRecepcionOrAdmin = role === 'reception' || role === 'admin';
  const canModifyStatus = isLimpieza || role === 'reception'; // Solo personal de limpieza y recepción modifican limpieza, Admin lee

  const currentDept = isMantenimiento ? 'mantenimiento' : 'limpieza';

  const getTaskImages = (t: Task) => {
    const list: string[] = [];
    if (t.photo_url && t.photo_url !== 'null' && t.photo_url.trim() !== '') {
      list.push(t.photo_url);
    }
    if (t.image_base64 && t.image_base64 !== 'null' && t.image_base64.trim() !== '') {
      const val = t.image_base64.trim();
      if (val.startsWith('[') && val.endsWith(']')) {
        try {
          const parsed = JSON.parse(val);
          if (Array.isArray(parsed)) {
            list.push(...parsed);
          } else {
            list.push(val);
          }
        } catch (e) {
          list.push(val);
        }
      } else {
        list.push(val);
      }
    }
    return list;
  };

  const [activeIndices, setActiveIndices] = useState<Record<string, number>>({});
  const [zoomImage, setZoomImage] = useState<string | null>(null);

  const handleScroll = (taskId: string, e: React.UIEvent<HTMLDivElement>) => {
    const container = e.currentTarget;
    const scrollLeft = container.scrollLeft;
    const width = container.clientWidth;
    if (width > 0) {
      const newIndex = Math.round(scrollLeft / width);
      setActiveIndices(prev => {
        if (prev[taskId] === newIndex) return prev;
        return { ...prev, [taskId]: newIndex };
      });
    }
  };

  const renderTaskImagesCarousel = (t: Task) => {
    const images = getTaskImages(t);
    if (images.length === 0) return null;
    const currentIndex = activeIndices[t.id] ?? 0;
    
    return (
      <div className="relative mt-2">
        <style dangerouslySetInnerHTML={{__html: `
          .no-scrollbar::-webkit-scrollbar {
            display: none !important;
          }
        `}} />
        <div 
          onScroll={(e) => handleScroll(t.id, e)}
          className="flex overflow-x-auto snap-x snap-mandatory gap-2 rounded-2xl border border-zinc-200 shadow-sm scroll-smooth no-scrollbar"
          style={{ 
            scrollbarWidth: 'none', 
            msOverflowStyle: 'none',
            WebkitOverflowScrolling: 'touch'
          }}
        >
          {images.map((img, idx) => (
            <div key={idx} className="shrink-0 w-full aspect-video snap-center relative bg-zinc-100 flex items-center justify-center">
              <div onClick={(e) => { e.stopPropagation(); setZoomImage(img); }} className="w-full h-full cursor-zoom-in">
                <img src={img} alt={`Evidencia ${idx}`} className="w-full h-full object-cover select-none" loading="lazy" decoding="async" />
              </div>
              {images.length > 1 && (
                <span className="absolute bottom-2.5 right-2.5 bg-black/60 text-white text-[10px] font-black px-2.5 py-1 rounded-lg select-none tracking-wider z-10">
                  {currentIndex + 1} / {images.length}
                </span>
              )}
            </div>
          ))}
        </div>
      </div>
    );
  };

  // Auditoría y Seguimiento de Empleados
  const [activeEmployee, setActiveEmployeeState] = useState<Employee | null>(null);
  const [showEmployeeModal, setShowEmployeeModal] = useState(false);
  const [pendingAction, setPendingAction] = useState<{
    type: 'room_status' | 'resolve_task' | 'report_task';
    payload?: any;
    callback: (...args: any[]) => void;
  } | null>(null);

  // Inicializar Empleado Activo según el rol
  useEffect(() => {
    const emp = getActiveEmployee(currentDept);
    setActiveEmployeeState(emp);
    // A Limpieza y Mantenimiento les pide el código EmployeeGate (en AuthGuard); el administrador lo sigue viendo aquí
    if (!emp && !employeeModuleOf(getRole())) {
      setShowEmployeeModal(true);
    }
  }, [role, isMantenimiento, currentDept]);

  // Interceptor de firma de empleado
  const runWithSignature = (
    type: 'room_status' | 'resolve_task' | 'report_task',
    callback: (...args: any[]) => void,
    payload?: any
  ) => {
    const emp = getActiveEmployee(currentDept);
    if (!emp) {
      setPendingAction({ type, payload, callback });
      askSignature();
    } else {
      callback(payload);
    }
  };

  const askSignature = () => {
    if (employeeModuleOf(getRole())) requestSignature();
    else setShowEmployeeModal(true);
  };

  // Al firmar o cambiar de empleado en el cuadro común: actualizar la insignia y completar la acción que esperaba la firma
  useEffect(() => {
    const onChange = () => {
      const emp = peekActiveEmployee(currentDept);
      setActiveEmployeeState(emp);
      if (emp && pendingAction && employeeModuleOf(getRole())) {
        setPendingAction(null);
        pendingAction.callback(pendingAction.payload);
      }
    };
    window.addEventListener(EMPLOYEE_EVENT, onChange);
    return () => window.removeEventListener(EMPLOYEE_EVENT, onChange);
  }, [currentDept, pendingAction]);

  const [form, setForm] = useState({ type: isMantenimiento ? 'mantenimiento' : 'limpieza', room: 'General', description: '' });

  // Lock body on modal open and hide bottom navigation bar
  useEffect(() => {
    const isAnyModalOpen = showForm || showStatusModal || showResolveModal || showEmployeeModal;
    if (isAnyModalOpen) {
      document.body.classList.add('overflow-hidden', 'panel-open');
    } else {
      document.body.classList.remove('overflow-hidden', 'panel-open');
    }
    return () => { 
      document.body.classList.remove('overflow-hidden', 'panel-open'); 
    };
  }, [showForm, showStatusModal, showResolveModal, showEmployeeModal]);

  const fetchData = async (bypassCache = false) => {
    window.dispatchEvent(new Event('refresh-start'));
    setIsLoading(true);
    try {
      const [r, t, inv, rs, chk] = await Promise.all([
        fetch(`/api/reservas?bypassCache=${bypassCache ? 'true' : 'false'}&t=` + Date.now()),
        fetch('/api/tasks?t=' + Date.now()),
        supabase.from('inventory').select('*').order('category').order('item_name'),
        fetch('/api/room-status?t=' + Date.now()),
        supabase.from('checkins').select('*')
      ]);
      
      const rj = await r.json();
      const tj = await t.json();
      const rsj = await rs.json();
      
      let checkinMap: Record<string, any> = {};
      if (chk.data) {
        chk.data.forEach(c => {
          if (c.reservation_id) {
            checkinMap[String(c.reservation_id).toLowerCase().trim()] = c;
          }
        });
      }
      
      if (rj.success && rj.data) {
        setReservas(rj.data.map((res: any) => {
          const resIdStr = String(res.id).toLowerCase().trim();
          return {
            ...res,
            room: res.room_name || res.room || 'Sin asignar',
            checked_in: checkinMap[resIdStr]?.status === 'checked_in',
            checked_out: checkinMap[resIdStr]?.status === 'checked_out'
          };
        }));
      }
      if (tj.success) setTasks(tj.data);
      if (inv.data) setInventory(inv.data);
      if (rsj.success && rsj.data) setRoomStatuses(rsj.data);
    } catch (e) {
      console.error('Error al cargar datos en Staff:', e);
    } finally {
      setIsLoading(false);
      window.dispatchEvent(new Event('refresh-end'));
    }
  };

  const fetchDataRef = useRef(fetchData);
  fetchDataRef.current = fetchData;

  useEffect(() => {
    fetchData();
    fetchSchedules();

    // ── SUPABASE REALTIME EN TIEMPO REAL PARA ROOM_STATUS ──
    const channel = supabaseRealtime
      .channel('room_status_changes')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'room_status' },
        (payload) => {
          console.log('Cambio en room_status recibido por Realtime:', payload);
          fetchData(); // Sincroniza al instante todos los datos sin recargar la página
        }
      )
      .subscribe();

    // Polling secundario de seguridad cada 45 segundos solo si la pestaña está visible
    const iv = setInterval(() => {
      if (document.visibilityState === 'visible') {
        fetchData();
      }
    }, 45000);
    
    const handleRefresh = () => {
      fetchDataRef.current(true);
    };
    window.addEventListener('refresh-data', handleRefresh);
    
    return () => {
      clearInterval(iv);
      supabaseRealtime.removeChannel(channel);
      window.removeEventListener('refresh-data', handleRefresh);
    };
  }, []);

  const llegadas = reservas.filter(r => r.status !== 'cancelled' && (r.check_in || '').split('T')[0].split(' ')[0] === todayStr);
  const salidas  = reservas.filter(r => r.status !== 'cancelled' && (r.check_out || '').split('T')[0].split(' ')[0] === todayStr);
  const ocupadas = reservas.filter(r => r.status !== 'cancelled' && (r.check_out || '').split('T')[0].split(' ')[0] > todayStr && r.checked_in);

  const getScheduledCleanings = (): CleanTask[] => {
    const list: CleanTask[] = [];
    
    ROOMS.forEach(r => {
      const dbStatus = getRoomDbStatus(r, roomStatuses);
      const dbStatusObj = roomStatuses.find(rs => String(rs.room_number) === String(r));
      const operStatus = getRoomOperationalStatus(r, dbStatus, reservas, todayStr, dbStatusObj?.updated_at);
      
      const wasForcedToday = tasks.some(t => {
        const descLower = (t.description || '').toLowerCase();
        return String(t.room) === String(r) && 
               t.type === 'limpieza' && 
               t.status === 'resuelta' && 
               isDateToday(t.created_at) && 
               (descLower.includes('profunda') || descLower.includes('forzada'));
      });
      const isCurrentlyForced = dbStatus === 'limpieza_profunda' || operStatus === 'limpieza_profunda';
      const isForced = isCurrentlyForced || wasForcedToday;

      // 1. Verificar si es salida hoy (Check-out)
      const salidaRes = reservas.find(res => {
        return matchesRoomNumber(res, r) && 
               (res.check_out || '').split('T')[0].split(' ')[0] === todayStr && 
               res.status !== 'cancelled' && 
               String(res.status) !== '0';
      });
      
      if (salidaRes) {
        const isBlock = isBlockReservation(salidaRes);
        list.push({
          room: r,
          type: isBlock ? 'bloqueo' : (isForced ? 'forced' : 'checkout'),
          dbStatus,
          operStatus,
          guestName: isBlock ? (salidaRes.guest_name || 'BLOQUEO') : salidaRes.guest_name,
          keysReturned: isBlock || dbStatus === 'sucio_checkout' || salidaRes.checked_out || false,
          reserva: salidaRes,
          isUpdatedToday: isDateToday(dbStatusObj?.updated_at)
        });
        return;
      }
      
      // 2. Verificar si es stayover hoy (Servicio durante estancia)
      const stayoverRes = reservas.find(res => {
        const isBlock = isBlockReservation(res);
        return matchesRoomNumber(res, r) && 
               (res.checked_in || isBlock) && 
               (res.check_in || '').split('T')[0].split(' ')[0] <= todayStr && 
               (res.check_out || '').split('T')[0].split(' ')[0] > todayStr && 
               res.status !== 'cancelled' && 
               String(res.status) !== '0';
      });
      
      if (stayoverRes && !stayoverRes.checked_out) {
        const isBlock = isBlockReservation(stayoverRes);
        const requiresService = isBlock ? false : isRoomStayoverServiceScheduled(r, reservas, todayStr);
        
        if (requiresService || isForced) {
          list.push({
            room: r,
            type: isBlock ? 'bloqueo' : (isForced ? 'forced' : 'stayover'),
            dbStatus,
            operStatus,
            guestName: isBlock ? (stayoverRes.guest_name || 'BLOQUEO') : stayoverRes.guest_name,
            keysReturned: false,
            reserva: stayoverRes,
            isUpdatedToday: isDateToday(dbStatusObj?.updated_at)
          });
          return;
        }
      }

      // 3. Fallback Unificador: Si la habitación está en estado sucio o limpieza y no tiene una reserva activa hoy
      // registrada en la lista, o si ya fue marcada como limpia (azul) o disponible (verde) hoy, o si es forzada.
      const alreadyAdded = list.some(item => item.room === r);
      const isDbStatusUpdatedToday = dbStatusObj?.updated_at ? isDateToday(dbStatusObj.updated_at) : false;
      if (!alreadyAdded && (
        isForced ||
        operStatus === 'sucio_checkout' || 
        operStatus === 'en_limpieza' || 
        operStatus === 'limpieza_programada' ||
        ((dbStatus === 'sucio_checkout' || dbStatus === 'en_limpieza' || dbStatus === 'limpieza_programada') && isDbStatusUpdatedToday) ||
        (dbStatus === 'limpia' && isDbStatusUpdatedToday) ||
        (dbStatus === 'disponible' && isDbStatusUpdatedToday)
      )) {
        // Encontrar si hay alguna reserva de bloqueo para esta habitación hoy
        const blockRes = reservas.find(res => {
          return matchesRoomNumber(res, r) && 
                 res.status !== 'cancelled' && 
                 String(res.status) !== '0' && 
                 isBlockReservation(res) &&
                 (res.check_in <= todayStr && res.check_out >= todayStr);
        });

        const isBlock = !!blockRes;
        list.push({
          room: r,
          type: isBlock ? 'bloqueo' : (isForced ? 'forced' : ((operStatus === 'sucio_checkout' || dbStatus === 'sucio_checkout') ? 'checkout' : 'stayover')),
          dbStatus,
          operStatus,
          guestName: isBlock ? (blockRes.guest_name || 'BLOQUEO') : (isForced ? 'Limpieza Forzada' : ((operStatus === 'sucio_checkout' || dbStatus === 'sucio_checkout') ? 'Check-Out' : (dbStatus === 'limpia' ? 'Limpia' : 'Servicio'))),
          keysReturned: isBlock || operStatus === 'sucio_checkout' || dbStatus === 'sucio_checkout',
          reserva: blockRes || null,
          isUpdatedToday: isDbStatusUpdatedToday || isCurrentlyForced
        });
      }
    });
    
    // Ordenar estrictamente por número de habitación en orden numérico ascendente (101, 102, 103, ..., 201, 202, ..., 301, 302, etc.)
    return list.sort((a, b) => a.room.localeCompare(b.room, undefined, { numeric: true }));
  };

  const roleFilteredTasks = tasks.filter(t => {
    const descLower = (t.description || '').toLowerCase();
    const isCleanTask = t.type === 'limpieza' || 
                        descLower.includes('check-out completado') || 
                        descLower.includes('lista para limpieza') || 
                        descLower.includes('servicio de limpieza') || 
                        descLower.includes('limpieza programada');

    if (isMantenimiento) {
      // Si es mantenimiento, excluir estrictamente tareas que sean de limpieza
      if (isCleanTask) return false;
      return t.type === 'mantenimiento' || t.type === 'aviso' || t.type === 'otro' || isGuestReport(t);
    }

    if (isLimpieza) {
      // Si es limpieza, permitir las de limpieza y avisos/otros no de mantenimiento
      if (isCleanTask) return true;
      if (t.type === 'mantenimiento') return false;
      return t.type === 'limpieza' || t.type === 'aviso' || t.type === 'otro';
    }

    return true;
  });

  const nuevos      = roleFilteredTasks.filter(t => t.status === 'nuevo' && (!t.scheduled_date || t.scheduled_date <= todayStr));
  const pendientes  = roleFilteredTasks.filter(t => t.status === 'pendiente' && (!t.scheduled_date || t.scheduled_date <= todayStr));
  const enProceso   = roleFilteredTasks.filter(t => t.status === 'en_proceso' && (!t.scheduled_date || t.scheduled_date <= todayStr));
  const programados = roleFilteredTasks.filter(t => t.scheduled_date && t.scheduled_date > todayStr && t.status !== 'resuelta');
  const resueltos   = roleFilteredTasks.filter(t => t.status === 'resuelta');

  const filterBySearch = (list: Task[]) => {
    if (!searchQuery.trim()) return list;
    const q = normalizeText(searchQuery).trim();
    return list.filter(t => 
      normalizeText(t.description).includes(q) || 
      normalizeText(t.room).includes(q)
    );
  };

  const filteredNuevos = filterBySearch(nuevos);
  const filteredPendientes = filterBySearch(pendientes);
  const filteredEnProceso = filterBySearch(enProceso);
  const filteredProgramados = filterBySearch(programados);
  const filteredResueltos = filterBySearch(resueltos);

  const handleOpenResolveModal = (task: Task) => {
    setResolvingTask(task);
    setResolveComments('');
    setResolvePhotoFile(null);
    setShowResolveModal(true);
  };

  const handleResolveSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resolveComments.trim()) {
      alert("Por favor ingresa los comentarios de resolución.");
      return;
    }
    if (!resolvingTask) return;
    
    setSubmitting(true);
    let finalResPhotoUrl = null;

    try {
      const emp = getActiveEmployee('mantenimiento');
      const operatorName = emp ? `${emp.full_name} (${emp.employee_num})` : staffName;

      // Subir foto de resolución si existe (Opcional)
      if (resolvePhotoFile) {
        // La foto sube por el servidor (/api/tasks/photo), ya no directamente a Supabase con la clave pública
        const uploadedUrl = await uploadMaintenancePhoto(resolvePhotoFile, 'resolucion');
        if (uploadedUrl) {
          finalResPhotoUrl = uploadedUrl;
        } else {
          console.error("Upload resolution photo error");
        }
      }

      // Concatenar comentarios de resolución a la descripción original de la tarea
      const formattedComments = `\n\n🛠️ Cierre: ${resolveComments.trim()}`;
      const newDescription = resolvingTask.description + formattedComments;

      const payload = {
        status: 'resuelta',
        description: newDescription,
        resolved_at: new Date().toISOString(),
        resolution_photo_url: finalResPhotoUrl
      };

      const { error } = await supabase
        .from('tasks')
        .update(payload)
        .eq('id', resolvingTask.id);

      if (error) throw error;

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
              module: 'mantenimiento',
              action: 'resolve_task',
              room: resolvingTask.room || 'General',
              details: `Marcó como RESUELTA la tarea técnica en Habitación ${resolvingTask.room || 'General'}: ${resolvingTask.description || ''} - Cierre: ${resolveComments.trim()}`
            })
          });
        } catch (logErr) {
          console.error('Error logging resolve_task:', logErr);
        }
      }

      setShowResolveModal(false);
      fetchData();
      setSuccessMsg('¡Incidencia resuelta y cerrada!');
      setTimeout(() => setSuccessMsg(''), 3000);
    } catch(e) {
      console.error(e);
      alert('Error al resolver la tarea.');
    }
    setSubmitting(false);
  };

  const updateTaskStatus = async (id: string, status: string) => {
    const emp = getActiveEmployee('mantenimiento');
    const operatorName = emp ? `${emp.full_name} (${emp.employee_num})` : staffName;

    setTasks(prev => prev.map(t => t.id === id ? { ...t, status } : t));
    await fetch('/api/tasks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'update_status', id, status, operator: operatorName }),
    });

    // Registrar log de auditoría
    if (emp) {
      try {
        const targetTask = tasks.find(tk => tk.id === id);
        await fetch('/api/employee-logs', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            employee_num: emp.employee_num,
            employee_name: emp.full_name,
            department: emp.department,
            module: 'mantenimiento',
            action: status === 'resuelta' ? 'resolve_task' : 'start_task',
            room: targetTask?.room || 'General',
            details: status === 'resuelta' 
              ? `Marcó como RESUELTA la tarea técnica en Habitación ${targetTask?.room || 'General'}: ${targetTask?.description || ''}`
              : `Inició proceso ('En Proceso') de tarea técnica en Habitación ${targetTask?.room || 'General'}: ${targetTask?.description || ''}`
          })
        });
      } catch (e) {
        console.error('Error registrando log de tarea técnica:', e);
      }
    }

    fetchData();
  };

  const handleReprogramTask = async (taskId: string, dateVal: string) => {
    setTasks(prev => prev.map(t => t.id === taskId ? { ...t, scheduled_date: dateVal } : t));
    try {
      const res = await fetch('/api/tasks', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: taskId, scheduled_date: dateVal || null }),
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error);
      
      const emp = getActiveEmployee('mantenimiento');
      if (emp) {
        const targetTask = tasks.find(tk => tk.id === taskId);
        await fetch('/api/employee-logs', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            employee_num: emp.employee_num,
            employee_name: emp.full_name,
            department: emp.department,
            module: 'mantenimiento',
            action: 'reprogram_task',
            room: targetTask?.room || 'General',
            details: `Reprogramó tarea técnica en Habitación ${targetTask?.room || 'General'} para el día ${dateVal || 'Fecha eliminada'}: ${targetTask?.description || ''}`
          })
        });
      }
    } catch (e: any) {
      console.error(e);
      alert('Error al reprogramar la tarea: ' + e.message);
    }
    fetchData();
  };

  const updateStock = async (id: string, currentStock: number, change: number) => {
    if (currentStock + change < 0) return;
    setInventory(prev => prev.map(item => item.id === id ? { ...item, stock: item.stock + change } : item));
    await supabase.from('inventory').update({ stock: currentStock + change, last_updated_by: staffName }).eq('id', id);
  };

  const changeRoomStatus = async (roomNumber: string, newStatus: 'disponible' | 'en_limpieza' | 'limpia' | 'limpieza_programada' | 'limpieza_profunda') => {
    const emp = getActiveEmployee('limpieza');
    const operatorName = emp ? `${emp.full_name} (${emp.employee_num})` : staffName;
    const prevDbStatus = roomStatuses.find(rs => String(rs.room_number) === String(roomNumber))?.status || '';

    // Si cambia a limpia (o disponible viniendo de limpieza profunda), crear también una tarea resuelta en /api/tasks para mantener el registro
    if (newStatus === 'limpia' || (newStatus === 'disponible' && (prevDbStatus as string) === 'limpieza_profunda')) {
      const taskDesc = newStatus === 'limpia' 
        ? 'Habitación limpia y lista para check-in (Tablero Staff).'
        : 'Limpieza forzada terminada (Tablero Staff).';
      const apiDesc = newStatus === 'limpia'
        ? `Habitación limpia y lista para check-in · Reportado por ${operatorName}`
        : `Limpieza forzada finalizada · Reportado por ${operatorName}`;

      const tempTask: Task = {
        id: Math.random().toString(),
        type: 'limpieza',
        room: roomNumber,
        description: taskDesc,
        status: 'resuelta',
        reported_by: operatorName,
        direction: 'staff_to_admin',
        created_at: new Date().toISOString()
      };
      setTasks(prev => [tempTask, ...prev]);

      await fetch('/api/tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'limpieza',
          room: roomNumber,
          description: apiDesc,
          reported_by: operatorName,
          direction: 'staff_to_admin',
          status: 'resuelta'
        }),
      });
    }

    // Guardar en la tabla room_status de Supabase
    const res = await fetch('/api/room-status', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        room_number: roomNumber,
        status: newStatus,
        updated_by: operatorName
      }),
    });
    
    const json = await res.json();
    if (json.success) {
      setSuccessMsg(`Habitación ${roomNumber} marcada como ${newStatus}`);
      setTimeout(() => setSuccessMsg(''), 3000);
    }

    // Registrar log de auditoría
    if (emp) {
      let logDetails = `Cambió el estado de Habitación ${roomNumber} a '${newStatus}'`;
      if (newStatus === 'limpieza_profunda') {
        logDetails = `Forzó limpieza forzada en Habitación ${roomNumber} · Reportado por ${operatorName}`;
      } else if (newStatus === 'disponible' && (prevDbStatus as string) === 'limpieza_profunda') {
        logDetails = `Finalizó limpieza forzada en Habitación ${roomNumber} · Reportado por ${operatorName}`;
      }

      try {
        await fetch('/api/employee-logs', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            employee_num: emp.employee_num,
            employee_name: emp.full_name,
            department: emp.department,
            module: 'limpieza',
            action: 'change_room_status',
            room: roomNumber,
            details: logDetails
          })
        });
      } catch (e) {
        console.error('Error registrando log de cambio de estado de cuarto:', e);
      }
    }
    
    setShowStatusModal(false);
    fetchData();
  };

  const isRoomClean = (roomName: string) => {
    // Extraer número de habitación para comparar
    const m = roomName.match(/(\d{3})/);
    const roomNum = m ? m[1] : roomName;
    const dbStatus = roomStatuses.find(rs => rs.room_number === roomNum);
    if (dbStatus) {
      return dbStatus.status === 'limpia' || dbStatus.status === 'disponible';
    }
    return tasks.some(t => t.room.includes(roomNum) && t.type === 'limpieza' && t.status === 'resuelta' && isDateToday(t.created_at));
  };

  const handleImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    const previews: string[] = [];
    for (let i = 0; i < files.length; i++) {
      const b64 = await compressImage(files[i]);
      previews.push(b64);
    }
    setImagePreviews(prev => [...prev, ...previews]);
    if (previews.length > 0) {
      setImagePreview(previews[0]);
    }
  };

  const submit = async () => {
    if (!form.description.trim()) return;
    setSubmitting(true);

    const isEditing = !!editingTask;
    const emp = getActiveEmployee(currentDept);
    const operatorName = emp ? `${emp.full_name} (${emp.employee_num})` : staffName;
    // Las fotos se suben al almacén y la tarea guarda solo los enlaces (antes guardaba el texto de la imagen dentro de la fila)
    const uploadedPhotos = imagePreviews.length > 0 && !isEditing ? await uploadDataUrlPhotos(imagePreviews, 'incidencia') : null;
    const finalImagePayload = uploadedPhotos ? JSON.stringify(uploadedPhotos) : (imagePreviews.length > 0 ? JSON.stringify(imagePreviews) : imagePreview);

    let createdTaskId: string | null = null;

    if (editingTask) {
      await fetch('/api/tasks', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: editingTask.id,
          description: form.description,
          room: form.room,
          type: form.type
        })
      });

      if (emp) {
        try {
          await fetch('/api/employee-logs', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              employee_num: emp.employee_num,
              employee_name: emp.full_name,
              department: emp.department,
              module: emp.department,
              action: 'edit_maintenance',
              room: form.room,
              details: `Editó reporte de incidencia en ${['General', 'Cocina', 'Recepción', 'Alberca'].includes(form.room) ? form.room : `Habitación ${form.room}`}. Nueva descripción: ${form.description}`
            })
          });
        } catch (e) {
          console.error('Error registrando log de edicion mtto:', e);
        }
      }
    } else {
      const res = await fetch('/api/tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...form, reported_by: operatorName, direction: 'staff_to_admin', image_base64: finalImagePayload }),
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
              module: emp.department,
              action: 'report_maintenance',
              room: form.room,
              details: `Reportó daño técnico/incidencia en ${['General', 'Cocina', 'Recepción', 'Alberca'].includes(form.room) ? form.room : `Habitación ${form.room}`}: ${form.description}`
            })
          });
        } catch (e) {
          console.error('Error registrando log de reporte mtto:', e);
        }
      }
    }

    const reportedForm = { ...form };
    const reportedOperator = operatorName;

    setForm({ type: isMantenimiento ? 'mantenimiento' : 'limpieza', room: 'General', description: '' });
    setImagePreview(null);
    setImagePreviews([]);
    setEditingTask(null);
    setShowForm(false);
    fetchData();
    setSubmitting(false);

    // Si es reporte NUEVO de MANTENIMIENTO → copiar al clipboard y abrir grupo WhatsApp MTTO
    if (!isEditing && reportedForm.type === 'mantenimiento') {
      const dateStr = format(new Date(), "EEEE, d 'de' MMMM · HH:mm", { locale: es });
      const isRoom = !['General', 'Cocina', 'Recepción', 'Alberca'].includes(reportedForm.room);
      const ubicacion = isRoom ? `Habitación ${reportedForm.room}` : reportedForm.room;

      const waText =
        `🔧 *REPORTE DE MANTENIMIENTO*\n` +
        `🏨 *Jaroje Condominios*\n` +
        `📅 *${dateStr.toUpperCase()}*\n\n` +
        `📍 *Ubicación:* ${ubicacion}\n` +
        `📝 *Descripción:* ${reportedForm.description}\n` +
        `👤 *Reportado por:* ${reportedOperator}\n\n` +
        (createdTaskId ? `🔗 *Ver/Gestionar Reporte:* https://jaroje-app.vercel.app/mantenimiento?taskId=${createdTaskId}\n\n` : '') +
        `_Generado automáticamente desde Jaroje OS_`;

      await copyToClipboard(waText);
      setSuccessMsg('🔧 ¡Reporte copiado! Abriendo grupo de Mantenimiento...');
      setTimeout(() => setSuccessMsg(''), 5000);
      openWhatsAppUrl({ url: MAINTENANCE_WA_GROUP_URL, text: waText });
    } else if (isEditing) {
      setSuccessMsg('✅ ¡Reporte actualizado con éxito!');
      setTimeout(() => setSuccessMsg(''), 3000);
    } else {
      setSuccessMsg('¡Reporte enviado con éxito!');
      setTimeout(() => setSuccessMsg(''), 3000);
    }
  };

  const openMaintenanceReport = () => {
    setForm({ type: 'mantenimiento', room: 'General', description: '' });
    setImagePreview(null);
    setImagePreviews([]);
    setShowForm(true);
  };

  const logEmployeeAction = async (action: string, room: string, details: string) => {
    try {
      const emp = getActiveEmployee('mantenimiento');
      const payload = {
        employee_num: emp?.employee_num || '000',
        employee_name: emp?.full_name || 'Admin',
        department: emp?.department || 'mantenimiento',
        module: 'mantenimiento',
        action,
        room: room || 'General',
        details
      };
      
      await fetch('/api/employee-logs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
    } catch (e) {
      console.error("Error logging maintenance audit event:", e);
    }
  };

  const fetchSchedules = async () => {
    setLoadingSchedules(true);
    try {
      const { data, error } = await supabase
        .from('settings')
        .select('value')
        .eq('key', 'maintenance_schedules')
        .maybeSingle();
      
      if (data && data.value) {
        const list = typeof data.value === 'string' ? JSON.parse(data.value) : data.value;
        setSchedules(list || []);
        await checkAndTriggerSchedules(list || []);
      } else {
        setSchedules([]);
      }
    } catch (e) {
      console.error("Error al cargar programaciones:", e);
    } finally {
      setLoadingSchedules(false);
    }
  };

  const checkAndTriggerSchedules = async (schedulesList: any[]) => {
    const today = new Date();
    today.setHours(0,0,0,0);
    
    let updated = false;
    const newSchedules = [...schedulesList];
    
    for (let i = 0; i < newSchedules.length; i++) {
      const item = newSchedules[i];
      const nextDate = new Date(item.next_trigger);
      nextDate.setHours(0,0,0,0);
      
      if (nextDate <= today) {
        console.log(`[Mantenimiento Programado] Executing scheduled recurrence task for Hab ${item.room}: ${item.description}`);
        
        const payload = {
          room: item.room,
          description: `[PROGRAMADO] ${item.description}`,
          type: 'mantenimiento',
          status: 'nuevo',
          reported_by: 'Sistema',
          direction: 'admin_to_staff'
        };
        
        try {
          const { data: insertData, error } = await supabase.from('tasks').insert([payload]).select();
          if (error) throw error;
          
          const insertedId = insertData?.[0]?.id || '';
          
          await logEmployeeAction(
            'report_maintenance_scheduled', 
            item.room, 
            `Tarea programada auto-creada en ${item.room}: ${item.description}`
          );
          
          const nowIso = new Date().toISOString();
          item.last_triggered = nowIso;
          
          const nextTriggerDate = new Date();
          const periodParts = item.period.split(' ');
          const val = parseInt(periodParts[0]) || 1;
          const unit = periodParts[1] || 'month';
          
          if (unit.startsWith('week')) {
            nextTriggerDate.setDate(nextTriggerDate.getDate() + (val * 7));
          } else if (unit.startsWith('month')) {
            nextTriggerDate.setMonth(nextTriggerDate.getMonth() + val);
          } else if (unit.startsWith('year')) {
            nextTriggerDate.setFullYear(nextTriggerDate.getFullYear() + val);
          } else if (unit.startsWith('day')) {
            nextTriggerDate.setDate(nextTriggerDate.getDate() + val);
          } else {
            nextTriggerDate.setMonth(nextTriggerDate.getMonth() + 1);
          }
          
          item.next_trigger = nextTriggerDate.toISOString();
          updated = true;
          
        } catch (err) {
          console.error("Error al disparar tarea programada:", err);
        }
      }
    }
    
    if (updated) {
      try {
        await supabase
          .from('settings')
          .upsert({ key: 'maintenance_schedules', value: JSON.stringify(newSchedules) }, { onConflict: 'key' });
        setSchedules(newSchedules);
      } catch (err) {
        console.error("Error al guardar programaciones actualizadas:", err);
      }
    }
  };

  const handleSaveSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!schedDesc.trim()) {
      alert("Por favor ingresa la descripción.");
      return;
    }
    
    const newSched = {
      id: Date.now().toString(),
      room: schedRoom,
      description: schedDesc,
      period: schedPeriod,
      next_trigger: new Date().toISOString(),
      last_triggered: null
    };
    
    const list = [...schedules, newSched];
    setSchedules(list);
    
    try {
      const { error } = await supabase
        .from('settings')
        .upsert({ key: 'maintenance_schedules', value: JSON.stringify(list) }, { onConflict: 'key' });
      
      if (error) throw error;
      
      alert("📅 Mantenimiento programado con éxito.");
      setSchedDesc('');
      fetchSchedules();
    } catch (err) {
      console.error(err);
      alert("Error al guardar la programación.");
    }
  };

  const forceExecuteSchedule = async (scheduleItem: any) => {
    if (!confirm(`¿Seguro que deseas forzar la ejecución de la tarea para ${scheduleItem.room} ahora mismo?`)) return;
    
    const payload = {
      room: scheduleItem.room,
      description: `[FORZADO MANUAL] ${scheduleItem.description}`,
      type: 'mantenimiento',
      status: 'nuevo',
      reported_by: 'Mantenimiento',
      direction: 'admin_to_staff'
    };
    
    try {
      const { data: insertData, error } = await supabase.from('tasks').insert([payload]).select();
      if (error) throw error;
      
      const insertedId = insertData?.[0]?.id || '';
      
      await logEmployeeAction(
        'report_maintenance_scheduled_forced', 
        scheduleItem.room, 
        `Tarea programada forzada manualmente en ${scheduleItem.room}: ${scheduleItem.description}`
      );
      
      const nowIso = new Date().toISOString();
      scheduleItem.last_triggered = nowIso;
      
      const nextTriggerDate = new Date();
      const periodParts = scheduleItem.period.split(' ');
      const val = parseInt(periodParts[0]) || 1;
      const unit = periodParts[1] || 'month';
      
      if (unit.startsWith('week')) {
        nextTriggerDate.setDate(nextTriggerDate.getDate() + (val * 7));
      } else if (unit.startsWith('month')) {
        nextTriggerDate.setMonth(nextTriggerDate.getMonth() + val);
      } else if (unit.startsWith('year')) {
        nextTriggerDate.setFullYear(nextTriggerDate.getFullYear() + val);
      } else if (unit.startsWith('day')) {
        nextTriggerDate.setDate(nextTriggerDate.getDate() + val);
      } else {
        nextTriggerDate.setMonth(nextTriggerDate.getMonth() + 1);
      }
      
      scheduleItem.next_trigger = nextTriggerDate.toISOString();
      
      const list = schedules.map(s => s.id === scheduleItem.id ? scheduleItem : s);
      
      await supabase
        .from('settings')
        .upsert({ key: 'maintenance_schedules', value: JSON.stringify(list) }, { onConflict: 'key' });
      
      alert("✅ Tarea creada con éxito y programación actualizada.");
      fetchSchedules();
      fetchData();
    } catch (err) {
      console.error(err);
      alert("Error al forzar la ejecución de la programación.");
    }
  };

  const deleteSchedule = async (id: string) => {
    if (!confirm("¿Seguro que deseas eliminar esta programación recurrente?")) return;
    
    const list = schedules.filter(s => s.id !== id);
    setSchedules(list);
    
    try {
      const { error } = await supabase
        .from('settings')
        .upsert({ key: 'maintenance_schedules', value: JSON.stringify(list) }, { onConflict: 'key' });
      
      if (error) throw error;
      
      alert("🗑️ Programación eliminada.");
      fetchSchedules();
    } catch (err) {
      console.error(err);
      alert("Error al eliminar la programación.");
    }
  };

  const handleCopyReport = async () => {
    const allRooms = getScheduledCleanings();
    const bpAssignment = assignments['Baños Públicos'] || { employeeNum: '', notes: '' };
    const hasBP = bpAssignment.employeeNum !== '';
    const hasGenObs = generalObservations.trim() !== '';

    if (allRooms.length === 0 && !hasBP && !hasGenObs) {
      alert("No hay limpiezas programadas ni observaciones generales para reportar hoy.");
      return;
    }

    const dateStr = format(new Date(), "EEEE, d 'de' MMMM · HH:mm 'hrs'", { locale: es });
    let text = `📋 *REPORTE DIARIO DE LIMPIEZA*\n🏨 *Jaroje Condominios*\n📅 *${dateStr.toUpperCase()}*\n\n`;

    if (allRooms.length > 0) {
      text += `*Habitaciones por Limpieza:*\n`;
      allRooms.forEach((task, idx) => {
        const isFinished = (task.dbStatus === 'limpia' || task.dbStatus === 'disponible') && task.isUpdatedToday;
        const typeLabel = task.type === 'forced' 
          ? 'Forzada 🟠' 
          : task.type === 'bloqueo'
            ? 'Bloqueo 🚫'
            : task.type === 'checkout' 
              ? 'Check Out 🔴' 
              : 'Servicio 🟡';
        const statusLabel = isFinished 
          ? 'Limpia ✅' 
          : (task.type === 'checkout' && !task.keysReturned)
            ? 'Huésped en Hab. ⏳'
            : task.operStatus === 'en_limpieza' 
              ? 'En limpieza ⚡' 
              : 'Pendiente ❌';
        
        const assignment = assignments[task.room];
        const empNum = assignment?.employeeNum || '';
        const empName = getOfficialEmployees().find(e => e.employee_num === empNum)?.full_name || 'Sin asignar ❌';
        const notes = assignment?.notes?.trim() || 'Sin observaciones';

        text += `${idx + 1}. *Hab. ${task.room}*\n`;
        text += `   • *Tipo:* ${typeLabel}\n`;
        text += `   • *Estado:* ${statusLabel}\n`;
        text += `   • *Asignado:* ${empName}\n`;
        text += `   • *Observaciones:* ${notes}\n\n`;
      });
    }

    // Agregar Baños Públicos
    const bpEmpName = getOfficialEmployees().find(e => e.employee_num === bpAssignment.employeeNum)?.full_name || 'Sin asignar ❌';
    const bpNotes = bpAssignment.notes?.trim() || 'Sin observaciones';

    text += `*Áreas Públicas:*\n`;
    text += `• *Baños Públicos:*\n`;
    text += `   • *Asignado:* ${bpEmpName}\n`;
    text += `   • *Observaciones:* ${bpNotes}\n\n`;

    // Agregar Observaciones Generales
    if (generalObservations.trim()) {
      text += `*Observaciones Generales del Reporte:*\n`;
      text += `${generalObservations.trim()}\n\n`;
    }

    text += `_Generado automáticamente desde Jaroje OS_`;

    await copyToClipboard(text);
    setSuccessMsg('📋 ¡Reporte copiado! Abriendo WhatsApp...');
    setTimeout(() => setSuccessMsg(''), 4000);
    openWhatsAppUrl({ url: 'https://chat.whatsapp.com/GB3Mz5s1unl6wZhp5kzv4X', text });
  };

  // Obtener estado de una habitación
  const getRoomState = (roomNum: string) => {
    const dbStatus = roomStatuses.find(rs => rs.room_number === roomNum);
    return dbStatus || { room_number: roomNum, status: 'disponible' as const, updated_by: 'Sistema', updated_at: new Date().toISOString() };
  };

  return (
    <div className="min-h-screen bg-zinc-50 pb-24 text-zinc-800">
      
      {/* Header Fijo Premium */}
      <header className="sticky top-0 z-40 bg-white/80 backdrop-blur-md border-b border-zinc-200/50 px-6 py-4 flex items-center justify-between">
        <div>
          <div className="flex items-center gap-2 mb-1.5 flex-wrap">
            <h2 className="text-[20px] font-black text-zinc-900 tracking-tight leading-none">
              {isMantenimiento ? 'Mtto. Técnico' : 'LIMPIEZA'}
            </h2>
            <span className="text-[11px] font-black tracking-widest uppercase bg-zinc-900 text-white px-2 py-0.5 rounded-md scale-90">
              {role === 'staff_limpieza' ? 'Limpieza' : role === 'staff_mantenimiento' ? 'Mtto' : role}
            </span>
            
            {/* Badge de Empleado Firmado */}
            {activeEmployee ? (
              <span className="text-[10px] font-extrabold text-emerald-800 bg-emerald-50 border border-emerald-100 rounded-full py-0.5 px-2 flex items-center gap-1 select-none animate-in fade-in duration-200">
                👤 {activeEmployee.full_name.split(' ')[0]} ({activeEmployee.employee_num})
                <button
                  onClick={() => {
                    clearActiveEmployee(currentDept);
                    setActiveEmployeeState(null);
                    askSignature();
                  }}
                  className="text-emerald-500 hover:text-emerald-700 font-extrabold text-[9px] ml-1 pl-1 border-l border-emerald-200 cursor-pointer"
                  title="Cambiar empleado"
                >
                  Cambiar
                </button>
              </span>
            ) : (
              <button
                onClick={askSignature}
                className="inline-flex items-center gap-1.5 bg-white text-zinc-700 hover:text-zinc-950 border border-zinc-200 hover:border-zinc-300 text-[11px] font-bold py-1.5 px-3.5 rounded-xl hover:scale-[1.02] active:scale-[0.98] transition-all cursor-pointer shadow-sm hover:shadow duration-150 select-none"
              >
                <UserPlus size={13} strokeWidth={2.2} className="text-emerald-500" />
                <span>Firmar Turno</span>
              </button>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
            <p className="text-[12px] font-semibold text-zinc-500 capitalize">
              {format(new Date(), "EEEE, d 'de' MMMM", { locale: es })} · {activeEmployee ? activeEmployee.full_name : staffName}
            </p>
          </div>
        </div>

        {/* BOTÓN UNIFICADO DE REPORTE DE MANTENIMIENTO (LLAVE INGLESA) */}
        <button
          onClick={openMaintenanceReport}
          className="flex items-center gap-1.5 bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-extrabold tracking-wider uppercase py-2.5 px-4 rounded-xl shadow-md shadow-rose-200 active:scale-95 transition-all cursor-pointer"
        >
          <Wrench size={13} strokeWidth={2.5} />
          <span>Reportar Mtto.</span>
        </button>
      </header>

      <div className="max-w-md mx-auto px-4 mt-4 space-y-4">
        
        {/* KPI Cards */}
        {!isMantenimiento && (
          <div className="grid grid-cols-3 gap-2.5">
            <button 
              onClick={() => setKpiModalType('encasa')}
              className="bg-white border border-zinc-200/80 rounded-2xl p-3 text-center shadow-sm cursor-pointer hover:bg-zinc-50/50 hover:border-zinc-300 active:scale-95 transition-all outline-none"
            >
              <p className="text-[20px] font-bold text-zinc-900">{ocupadas.length}</p>
              <p className="text-[10px] font-bold text-zinc-400 uppercase tracking-wide">En casa</p>
            </button>
            <button 
              onClick={() => setKpiModalType('llegan')}
              className="bg-white border border-zinc-200/80 rounded-2xl p-3 text-center shadow-sm cursor-pointer hover:bg-zinc-50/50 hover:border-zinc-300 active:scale-95 transition-all outline-none"
            >
              <p className="text-[20px] font-bold text-emerald-600">{llegadas.length}</p>
              <p className="text-[10px] font-bold text-zinc-400 uppercase tracking-wide">Llegan hoy</p>
            </button>
            <button 
              onClick={() => setKpiModalType('salen')}
              className="bg-white border border-zinc-200/80 rounded-2xl p-3 text-center shadow-sm cursor-pointer hover:bg-zinc-50/50 hover:border-zinc-300 active:scale-95 transition-all outline-none"
            >
              <p className="text-[20px] font-bold text-amber-500">
                {salidas.length}
              </p>
              <p className="text-[10px] font-bold text-zinc-400 uppercase tracking-wide">Salen hoy</p>
            </button>
          </div>
        )}

        {/* VISTA DE LIMPIEZA / RECEPCIÓN */}
        {!isMantenimiento && (
          <div className="space-y-4">
            
            {/* ── ESTADO FÍSICO DE HABITACIONES (GRID INTERACTIVO PREMIUM) ── */}
            <div className="bg-white border border-zinc-200 rounded-[28px] p-5 shadow-sm space-y-4">
              <div>
                <h3 className="text-[15px] font-black text-zinc-900">Estado de Habitaciones</h3>
                <p className="text-[11px] text-zinc-400 font-semibold mt-0.5">Sincronizado al instante mediante Supabase Realtime</p>
              </div>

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
                      return s === 'limpieza_programada' || s === 'limpieza_profunda';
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
                        const operStatus = getRoomOperationalStatus(roomNum, dbStatus, reservas, todayStr, (dbStatusObj as any)?.updated_at);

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
                              if (canModifyStatus) {
                                setSelectedRoom(roomNum);
                                setShowStatusModal(true);
                              }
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


            {/* ── NUEVA SECCIÓN: REPORTE DIARIO DE LIMPIEZA ── */}
            <div className="bg-white border border-zinc-200 rounded-[28px] p-5 shadow-sm space-y-4 animate-in fade-in duration-200">
              <div>
                <h3 className="text-[15px] font-black text-zinc-900 tracking-tight">Reporte Diario de Limpieza</h3>
                <p className="text-[11px] text-zinc-400 font-semibold mt-0.5">Asigna el personal de aseo y copia el reporte consolidado.</p>
              </div>

              {(() => {
                const allRooms = getScheduledCleanings();
                const bpAssignment = assignments['Baños Públicos'] || { employeeNum: '', notes: '' };

                return (
                  <div className="space-y-4">
                    <div className="overflow-x-auto -mx-5 px-5">
                      <table className="w-full min-w-[320px] text-left border-collapse">
                        <thead>
                          <tr className="border-b border-zinc-100">
                            <th className="text-[10px] font-black text-zinc-400 uppercase tracking-wider pb-2 pr-2">HABITACIÓN</th>
                            <th className="text-[10px] font-black text-zinc-400 uppercase tracking-wider pb-2 pr-2">ESTADO</th>
                            <th className="text-[10px] font-black text-zinc-400 uppercase tracking-wider pb-2 pr-2">ASIGNADO</th>
                            <th className="text-[10px] font-black text-zinc-400 uppercase tracking-wider pb-2">OBSERVACIONES</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-zinc-100">
                          {allRooms.map(task => {
                            const assignment = assignments[task.room] || { employeeNum: '', notes: '' };
                            const isCheckout = task.type === 'checkout';
                            const isBloqueo = task.type === 'bloqueo';
                            const isFinished = (task.dbStatus === 'limpia' || task.dbStatus === 'disponible') && task.isUpdatedToday;

                            return (
                              <tr key={task.room} className="align-middle">
                                {/* HABITACIÓN */}
                                <td className="py-2.5 pr-2">
                                  <span className="inline-flex items-center justify-center w-8 h-8 rounded-full bg-zinc-900 text-white text-[12px] font-black select-none">
                                    {task.room}
                                  </span>
                                </td>

                                {/* ESTADO */}
                                <td className="py-2.5 pr-2">
                                  <div className="flex flex-col gap-1 items-start">
                                    <span className={`inline-block text-[9px] font-black uppercase px-2 py-0.5 rounded-md border select-none ${
                                      task.type === 'forced'
                                        ? 'bg-orange-50 text-orange-700 border-orange-100'
                                        : isBloqueo
                                          ? 'bg-orange-50 text-orange-700 border-orange-200/80 shadow-sm'
                                          : isCheckout 
                                            ? 'bg-rose-50 text-rose-700 border-rose-100' 
                                            : 'bg-amber-50 text-amber-700 border-amber-100'
                                    }`}>
                                      {task.type === 'forced' ? 'Forzada' : (isBloqueo ? 'Bloqueo' : (isCheckout ? 'Check Out' : 'Servicio'))}
                                    </span>
                                    {isCheckout && !task.keysReturned && (
                                      <span className="inline-flex items-center gap-0.5 text-[8px] font-extrabold uppercase px-1.5 py-0.5 rounded bg-amber-50 text-amber-750 border border-amber-200/60 select-none">
                                        En Habitación 👤
                                      </span>
                                    )}
                                    {isFinished ? (
                                      <span className="inline-flex items-center gap-0.5 text-[8px] font-black uppercase px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-150 select-none">
                                        Limpia ✓
                                      </span>
                                    ) : task.operStatus === 'en_limpieza' ? (
                                      <span className="inline-flex items-center gap-0.5 text-[8px] font-black uppercase px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-150 select-none animate-pulse">
                                        Aseo ⚡
                                      </span>
                                    ) : (
                                      <span className="inline-flex items-center gap-0.5 text-[8px] font-black uppercase px-1.5 py-0.5 rounded bg-zinc-100 text-zinc-500 border border-zinc-200 select-none">
                                        Pendiente
                                      </span>
                                    )}
                                  </div>
                                </td>

                                {/* ASIGNADO */}
                                <td className="py-2.5 pr-2">
                                  <select
                                    value={assignment.employeeNum}
                                    onChange={e => updateAssignment(task.room, e.target.value, assignment.notes)}
                                    className="w-full max-w-[110px] bg-zinc-50 border border-zinc-200 rounded-xl px-1.5 py-1.5 outline-none text-[10.5px] font-bold text-zinc-800 focus:ring-1 focus:ring-zinc-900/10 cursor-pointer"
                                  >
                                    <option value="">Seleccionar...</option>
                                    {employeesList.map(emp => (
                                      <option key={emp.employee_num} value={emp.employee_num}>
                                        {emp.full_name.split(' ')[0]} ({emp.employee_num})
                                      </option>
                                    ))}
                                  </select>
                                </td>

                                {/* OBSERVACIONES */}
                                <td className="py-2.5">
                                  <input
                                    type="text"
                                    value={assignment.notes}
                                    onChange={e => updateAssignment(task.room, assignment.employeeNum, e.target.value)}
                                    placeholder="Obs..."
                                    className="w-full min-w-[70px] bg-zinc-50 border border-zinc-200 rounded-xl px-2.5 py-1.5 outline-none text-[10.5px] font-semibold text-zinc-900 focus:ring-1 focus:ring-zinc-900/10"
                                  />
                                </td>
                              </tr>
                            );
                          })}

                          {/* BAÑOS PÚBLICOS */}
                          <tr className="align-middle border-t border-zinc-100 bg-zinc-50/30">
                            {/* HABITACIÓN / ÁREA */}
                            <td className="py-3 pr-2">
                              <span className="inline-flex items-center justify-center px-2 py-1 rounded-lg bg-zinc-800 text-white text-[10px] font-black uppercase select-none">
                                BP
                              </span>
                            </td>

                            {/* ESTADO */}
                            <td className="py-3 pr-2">
                              <div className="flex flex-col gap-1 items-start">
                                <span className="inline-block text-[9px] font-black uppercase px-2 py-0.5 rounded-md border border-zinc-200 bg-zinc-100 text-zinc-600 select-none">
                                  Baños Públicos
                                </span>
                              </div>
                            </td>

                            {/* ASIGNADO */}
                            <td className="py-3 pr-2">
                              <select
                                value={bpAssignment.employeeNum}
                                onChange={e => updateAssignment('Baños Públicos', e.target.value, bpAssignment.notes)}
                                className="w-full max-w-[110px] bg-zinc-50 border border-zinc-200 rounded-xl px-1.5 py-1.5 outline-none text-[10.5px] font-bold text-zinc-800 focus:ring-1 focus:ring-zinc-900/10 cursor-pointer"
                              >
                                <option value="">Seleccionar...</option>
                                {employeesList.map(emp => (
                                  <option key={emp.employee_num} value={emp.employee_num}>
                                    {emp.full_name.split(' ')[0]} ({emp.employee_num})
                                  </option>
                                ))}
                              </select>
                            </td>

                            {/* OBSERVACIONES */}
                            <td className="py-3">
                              <input
                                type="text"
                                value={bpAssignment.notes}
                                onChange={e => updateAssignment('Baños Públicos', bpAssignment.employeeNum, e.target.value)}
                                placeholder="Obs..."
                                className="w-full min-w-[70px] bg-zinc-50 border border-zinc-200 rounded-xl px-2.5 py-1.5 outline-none text-[10.5px] font-semibold text-zinc-900 focus:ring-1 focus:ring-zinc-900/10"
                              />
                            </td>
                          </tr>
                        </tbody>
                      </table>
                    </div>

                    {/* Mensaje si no hay habitaciones programadas */}
                    {allRooms.length === 0 && (
                      <div className="p-4 text-center bg-zinc-50 border border-dashed border-zinc-200 rounded-2xl flex items-center justify-center gap-1.5">
                        <span className="text-[11.5px] font-bold text-zinc-400">No hay habitaciones programadas para hoy.</span>
                      </div>
                    )}

                    {/* OBSERVACIONES GENERALES */}
                    <div className="space-y-1.5 pt-2">
                      <label className="text-[10px] font-black text-zinc-400 uppercase tracking-wider block">Observaciones Generales</label>
                      <textarea
                        value={generalObservations}
                        onChange={e => updateGeneralObservations(e.target.value)}
                        placeholder="Escribe observaciones adicionales para el reporte del día aquí (opcional)..."
                        rows={2}
                        className="w-full bg-zinc-50 border border-zinc-200 rounded-2xl px-3 py-2.5 outline-none text-[11.5px] font-semibold text-zinc-900 focus:ring-1 focus:ring-zinc-900/10 placeholder-zinc-400 resize-none"
                      />
                    </div>

                    <button
                      onClick={handleCopyReport}
                      className="w-full bg-zinc-900 hover:bg-zinc-800 text-white font-extrabold text-[12px] tracking-wide uppercase py-3.5 rounded-2xl transition-all cursor-pointer flex items-center justify-center gap-2 active:scale-95 shadow-md shadow-zinc-100"
                    >
                      <Send size={13} strokeWidth={2.5} />
                      <span>MANDAR REPORTE</span>
                    </button>
                  </div>
                );
              })()}
            </div>

          </div>
        )}

        {/* TABLERO DE INCIDENCIAS (Rediseño Premium estilo /mantenimiento) */}
        {(isMantenimiento || role === 'admin') && (
          <div className="space-y-4">
            
            {/* Título de Sección Móvil */}
            <div>
              <h3 className="text-[15px] font-black text-zinc-900">Control de Incidencias</h3>
              <p className="text-[11px] text-zinc-400 font-semibold mt-0.5">Gestión de Tareas y Reportes</p>
            </div>

            {/* Selector de Vista (Incidencias vs Programado) */}
            <div className="flex bg-zinc-100/80 p-1 rounded-2xl w-fit border border-zinc-200/50 shadow-inner mb-2 select-none">
              <button
                onClick={() => setViewMode('tasks')}
                className={`px-4 py-2 text-[11px] font-black rounded-xl transition-all cursor-pointer ${
                  viewMode === 'tasks' ? 'bg-white text-zinc-950 shadow-sm border border-zinc-200/20' : 'text-zinc-500 hover:text-zinc-800 bg-transparent'
                }`}
              >
                🔧 Incidencias
              </button>
              <button
                onClick={() => setViewMode('schedules')}
                className={`px-4 py-2 text-[11px] font-black rounded-xl transition-all cursor-pointer ${
                  viewMode === 'schedules' ? 'bg-white text-zinc-950 shadow-sm border border-zinc-200/20' : 'text-zinc-500 hover:text-zinc-800 bg-transparent'
                }`}
              >
                📅 Programado
              </button>
            </div>

            {viewMode === 'tasks' ? (
              <>
                {/* KPIs Grid para Móviles/Escritorio */}
                <div className="grid grid-cols-2 md:grid-cols-5 gap-2.5 select-none">
                  {/* NUEVOS */}
                  <div 
                    onClick={() => setTaskTab('nuevos')}
                    className={`border rounded-2xl p-3.5 flex flex-col justify-between cursor-pointer active:scale-95 transition-all ${
                      taskTab === 'nuevos' 
                        ? 'bg-purple-50/10 border-purple-600 ring-2 ring-purple-500/10 shadow-md' 
                        : 'bg-white border-zinc-200/80 shadow-sm hover:bg-zinc-50/50'
                    }`}
                  >
                    <span className="text-[20px] font-black text-purple-650 leading-none">
                      {nuevos.length}
                    </span>
                    <p className="text-[10px] font-bold text-zinc-400 uppercase tracking-wider mt-1">Nuevos</p>
                  </div>

                  {/* PENDIENTES */}
                  <div 
                    onClick={() => setTaskTab('pendientes')}
                    className={`border rounded-2xl p-3.5 flex flex-col justify-between cursor-pointer active:scale-95 transition-all ${
                      taskTab === 'pendientes' 
                        ? 'bg-amber-50/10 border-amber-500 ring-2 ring-amber-500/10 shadow-md' 
                        : 'bg-white border-zinc-200/80 shadow-sm hover:bg-zinc-50/50'
                    }`}
                  >
                    <span className="text-[20px] font-black text-amber-500 leading-none">
                      {pendientes.length}
                    </span>
                    <p className="text-[10px] font-bold text-zinc-400 uppercase tracking-wider mt-1">Pendientes</p>
                  </div>

                  {/* EN PROCESO */}
                  <div 
                    onClick={() => setTaskTab('en_proceso')}
                    className={`border rounded-2xl p-3.5 flex flex-col justify-between cursor-pointer active:scale-95 transition-all ${
                      taskTab === 'en_proceso' 
                        ? 'bg-blue-50/10 border-blue-500 ring-2 ring-blue-500/10 shadow-md' 
                        : 'bg-white border-zinc-200/80 shadow-sm hover:bg-zinc-50/50'
                    }`}
                  >
                    <span className="text-[20px] font-black text-blue-500 leading-none">
                      {enProceso.length}
                    </span>
                    <p className="text-[10px] font-bold text-zinc-400 uppercase tracking-wider mt-1">En Proceso</p>
                  </div>

                  {/* PROGRAMADOS */}
                  <div 
                    onClick={() => setTaskTab('programados')}
                    className={`border rounded-2xl p-3.5 flex flex-col justify-between cursor-pointer active:scale-95 transition-all ${
                      taskTab === 'programados' 
                        ? 'bg-indigo-50/10 border-indigo-500 ring-2 ring-indigo-500/10 shadow-md' 
                        : 'bg-white border-zinc-200/80 shadow-sm hover:bg-zinc-50/50'
                    }`}
                  >
                    <span className="text-[20px] font-black text-indigo-500 leading-none">
                      {programados.length}
                    </span>
                    <p className="text-[10px] font-bold text-zinc-400 uppercase tracking-wider mt-1">Programados</p>
                  </div>

                  {/* RESUELTAS */}
                  <div 
                    onClick={() => setTaskTab('resueltos')}
                    className={`border rounded-2xl p-3.5 flex flex-col justify-between cursor-pointer active:scale-95 transition-all ${
                      taskTab === 'resueltos' 
                        ? 'bg-emerald-50/10 border-emerald-600 ring-2 ring-emerald-500/10 shadow-md' 
                        : 'bg-white border-zinc-200/80 shadow-sm hover:bg-zinc-50/50'
                    }`}
                  >
                    <span className="text-[20px] font-black text-emerald-650 leading-none">
                      {resueltos.filter(t => {
                        if (!t.resolved_at) return false;
                        const todayStr = getLocalDateStr();
                        return getLocalDateStr(new Date(t.resolved_at)) === todayStr;
                      }).length}
                    </span>
                    <p className="text-[10px] font-bold text-zinc-400 uppercase tracking-wider mt-1">Resueltos Hoy</p>
                  </div>
                </div>

                {/* Barra de Búsqueda Interactiva */}
                <div className="flex gap-2 items-center">
                  <div className="relative flex-1">
                    <input
                      type="text"
                      placeholder="Buscar por descripción o habitación..."
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      className="w-full bg-white border border-zinc-200 rounded-2xl pl-10 pr-4 py-2.5 outline-none text-[13px] font-medium text-zinc-900 placeholder-zinc-400 focus:ring-2 focus:ring-zinc-900/5 focus:border-zinc-300 transition-all shadow-sm"
                    />
                    <div className="absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-400">
                      <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={2.5} stroke="currentColor" className="w-4 h-4">
                        <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607z" />
                      </svg>
                    </div>
                    {searchQuery && (
                      <button 
                        type="button"
                        onClick={() => setSearchQuery('')}
                        className="absolute right-3.5 top-1/2 -translate-y-1/2 w-5 h-5 flex items-center justify-center bg-zinc-100 rounded-full text-zinc-400 hover:text-zinc-600 active:scale-95 transition-transform"
                      >
                        <X size={12} strokeWidth={3} />
                      </button>
                    )}
                  </div>
                </div>

                {/* Listado de Incidencias */}
                <div className="bg-white border border-zinc-200/80 rounded-[28px] shadow-[0_2px_8px_rgba(0,0,0,0.03)] flex flex-col divide-y divide-zinc-100 overflow-hidden">
                  {(() => {
                    const list = taskTab === 'nuevos' ? filteredNuevos
                               : taskTab === 'pendientes' ? filteredPendientes
                               : taskTab === 'en_proceso' ? filteredEnProceso
                               : taskTab === 'programados' ? filteredProgramados
                               : filteredResueltos;

                    if (list.length === 0) {
                      return (
                        <div className="p-8 text-center text-zinc-400 text-[13px] font-semibold flex flex-col items-center justify-center gap-2">
                          <CheckCircle2 size={24} className="text-zinc-300" />
                          <span>No hay tareas en este estado.</span>
                        </div>
                      );
                    }

                    return list.map(t => {
                      const cfg = taskCfg(t);
                      const isRoom = !['General', 'Cocina', 'Recepción', 'Alberca'].includes(t.room);
                      const displayRoom = isRoom ? `Habitación ${t.room}` : t.room;
                      const dateStr = safeFormatDate(t.created_at, "d MMM, HH:mm", { locale: es });
                      const resolvedStr = t.resolved_at ? safeFormatDate(t.resolved_at, "d MMM, HH:mm", { locale: es }) : '';

                      return (
                        <div 
                          key={t.id} 
                          className="p-4 flex flex-col gap-2.5 active:bg-zinc-50/50 transition-colors"
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div 
                              onClick={() => openDetailsModal(t)}
                              className="flex-1 cursor-pointer"
                            >
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-wider ${cfg.bg} ${cfg.text} border border-zinc-100`}>
                                  <cfg.icon size={11} strokeWidth={2.5} />
                                  <span>{cfg.label}</span>
                                </span>
                                <span className="text-[10px] font-extrabold text-zinc-400 uppercase tracking-widest">
                                  {dateStr}
                                </span>
                                {t.scheduled_date && (
                                  <span className="text-[10px] font-bold text-indigo-650 bg-indigo-50 border border-indigo-100 px-1.5 py-0.5 rounded-md flex items-center gap-0.5 shrink-0 select-none">
                                    📅 Inicia: {safeFormatDate(t.scheduled_date + 'T12:00:00', 'd MMM yyyy', { locale: es })}
                                  </span>
                                )}
                              </div>
                              
                              <p className="text-[12.5px] font-bold text-zinc-850 mt-2 leading-snug whitespace-pre-line text-left">
                                {t.description}
                              </p>
                            </div>

                            <div className="flex flex-col items-end gap-1.5 shrink-0 select-none">
                              <span className="text-[11px] font-black text-zinc-650 bg-zinc-100 border border-zinc-150 px-2 py-0.5 rounded-lg">
                                {displayRoom}
                              </span>
                              
                              {/* Botones de acción según estado */}
                              {reprogramDateTaskId === t.id ? (
                                <div className="flex items-center gap-1.5 animate-in fade-in zoom-in-95" onClick={e => e.stopPropagation()}>
                                  <input 
                                    type="date"
                                    value={reprogramDateVal}
                                    onChange={e => setReprogramDateVal(e.target.value)}
                                    className="px-2 py-0.5 bg-white border border-zinc-200 rounded-lg text-[11px] outline-none font-bold text-zinc-900"
                                  />
                                  <button
                                    onClick={async () => {
                                      if (!reprogramDateVal) return;
                                      await handleReprogramTask(t.id, reprogramDateVal);
                                      setReprogramDateTaskId(null);
                                      setReprogramDateVal('');
                                    }}
                                    className="px-2 py-1 bg-zinc-900 text-white rounded-lg text-[10px] font-black transition-all active:scale-[0.96] hover:bg-zinc-800 shadow-sm"
                                  >
                                    Ok
                                  </button>
                                  <button
                                    onClick={() => {
                                      setReprogramDateTaskId(null);
                                      setReprogramDateVal('');
                                    }}
                                    className="px-2 py-1 bg-zinc-100 text-zinc-500 rounded-lg text-[10px] font-bold border border-zinc-200"
                                  >
                                    X
                                  </button>
                                </div>
                              ) : (
                                <>
                                  {taskTab === 'nuevos' && (
                                    <div className="flex gap-1">
                                      <button
                                        onClick={() => runWithSignature('resolve_task', (status) => updateTaskStatus(t.id, status), 'pendiente')}
                                        className="px-2.5 py-1.5 bg-purple-600 text-white rounded-xl text-[10.5px] font-extrabold shadow-sm active:scale-[0.96] hover:bg-purple-700 transition-all text-center"
                                      >
                                        Aceptar ⚡
                                      </button>
                                      <button
                                        onClick={() => {
                                          setReprogramDateTaskId(t.id);
                                          setReprogramDateVal(t.scheduled_date || hotelToday());
                                        }}
                                        className="px-2 py-1.5 bg-zinc-100 border border-zinc-200 text-zinc-650 rounded-lg text-[10px] font-extrabold flex items-center transition-all active:scale-[0.96] hover:bg-zinc-200"
                                      >
                                        Reprogramar 📅
                                      </button>
                                    </div>
                                  )}
                                  {taskTab === 'pendientes' && (
                                    <div className="flex gap-1">
                                      <button
                                        onClick={() => runWithSignature('resolve_task', (status) => updateTaskStatus(t.id, status), 'en_proceso')}
                                        className="px-2.5 py-1.5 bg-amber-500 text-white rounded-xl text-[10.5px] font-extrabold shadow-sm active:scale-[0.96] hover:bg-amber-600 transition-all text-center"
                                      >
                                        Iniciar ⚡
                                      </button>
                                      <button
                                        onClick={() => {
                                          setReprogramDateTaskId(t.id);
                                          setReprogramDateVal(t.scheduled_date || hotelToday());
                                        }}
                                        className="px-2 py-1.5 bg-zinc-100 border border-zinc-200 text-zinc-650 rounded-lg text-[10px] font-extrabold flex items-center transition-all active:scale-[0.96] hover:bg-zinc-200"
                                      >
                                        Reprogramar 📅
                                      </button>
                                    </div>
                                  )}
                                  {taskTab === 'programados' && (
                                    <div className="flex gap-1">
                                      <button
                                        onClick={() => runWithSignature('resolve_task', (status) => updateTaskStatus(t.id, status), 'nuevo')}
                                        className="px-2.5 py-1.5 bg-purple-600 text-white rounded-xl text-[10.5px] font-extrabold shadow-sm active:scale-[0.96] hover:bg-purple-700 transition-all text-center"
                                      >
                                        Activar ⚡
                                      </button>
                                      <button
                                        onClick={() => {
                                          setReprogramDateTaskId(t.id);
                                          setReprogramDateVal(t.scheduled_date || hotelToday());
                                        }}
                                        className="px-2 py-1.5 bg-zinc-100 border border-zinc-200 text-zinc-650 rounded-lg text-[10px] font-extrabold flex items-center transition-all active:scale-[0.96] hover:bg-zinc-200"
                                      >
                                        Fecha 📅
                                      </button>
                                    </div>
                                  )}
                                  {taskTab === 'en_proceso' && (
                                    <>
                                      <button
                                        onClick={() => runWithSignature('resolve_task', (status) => updateTaskStatus(t.id, status), 'pendiente')}
                                        className="px-2 py-1.5 bg-zinc-100 border border-zinc-200 text-zinc-500 rounded-lg text-[10px] font-extrabold flex items-center transition-all active:scale-[0.96] hover:bg-zinc-250"
                                      >
                                        Regresar ↩
                                      </button>
                                      <button
                                        onClick={() => handleOpenResolveModal(t)}
                                        className="px-2.5 py-1.5 bg-emerald-600 text-white rounded-xl text-[10.5px] font-extrabold shadow-sm active:scale-[0.96] hover:bg-emerald-700 transition-all text-center"
                                      >
                                        Terminar ✅
                                      </button>
                                    </>
                                  )}
                                </>
                              )}
                            </div>
                          </div>

                          {taskTab === 'resueltos' && (
                            <div className="flex items-center gap-1.5 text-[11px] font-black text-emerald-600 pl-1 pt-1.5 border-t border-zinc-100/50">
                              <CheckCheck size={13} />
                              <span>Cerrado: {resolvedStr}</span>
                            </div>
                          )}
                        </div>
                      );
                    });
                  })()}
                </div>
              </>
            ) : (
              <div className="space-y-4 animate-in fade-in duration-200">
                {/* Formulario para agregar programación */}
                <div className="bg-white border border-zinc-200/80 rounded-[28px] p-5 shadow-sm space-y-4">
                  <h4 className="text-[13px] font-black text-zinc-950 uppercase tracking-wider">Nueva Tarea Recurrente</h4>
                  <div className="space-y-3.5">
                    <div>
                      <label className="block text-[10px] font-black text-zinc-400 uppercase tracking-widest mb-1.5">Ubicación</label>
                      <select 
                        value={schedRoom} 
                        onChange={e => setSchedRoom(e.target.value)}
                        className="w-full bg-zinc-50 border border-zinc-200 rounded-xl px-4 py-3 outline-none text-[14px] font-bold text-zinc-900 focus:ring-2 focus:ring-zinc-900/10"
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

                    <div>
                      <label className="block text-[10px] font-black text-zinc-400 uppercase tracking-widest mb-1.5">Frecuencia</label>
                      <select 
                        value={schedPeriod} 
                        onChange={e => setSchedPeriod(e.target.value)}
                        className="w-full bg-zinc-50 border border-zinc-200 rounded-xl px-4 py-3 outline-none text-[14px] font-bold text-zinc-900 focus:ring-2 focus:ring-zinc-900/10"
                      >
                        <option value="1 week">Cada Semana</option>
                        <option value="2 weeks">Cada 2 Semanas</option>
                        <option value="1 month">Cada Mes</option>
                        <option value="3 months">Cada 3 Meses</option>
                        <option value="6 months">Cada 6 Meses</option>
                        <option value="1 year">Cada Año</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-[10px] font-black text-zinc-400 uppercase tracking-widest mb-1.5">Descripción de la Tarea</label>
                      <textarea 
                        value={schedDesc} 
                        onChange={e => setSchedDesc(e.target.value)}
                        placeholder="Ej. Revisar aire acondicionado y control remoto, cambio de focos..."
                        rows={3}
                        className="w-full bg-zinc-50 border border-zinc-200 rounded-xl px-4 py-3 outline-none text-[13px] font-medium text-zinc-900 focus:ring-2 focus:ring-zinc-900/10 resize-none"
                      />
                    </div>

                    <button
                      onClick={handleSaveSchedule}
                      disabled={!schedDesc.trim() || loadingSchedules}
                      className="w-full bg-zinc-950 hover:bg-zinc-900 text-white font-extrabold py-3.5 px-4 rounded-xl text-[12px] transition-all cursor-pointer flex items-center justify-center gap-1.5 shadow-md active:scale-[0.98]"
                    >
                      <Plus size={14} />
                      <span>Agregar Tarea Recurrente</span>
                    </button>
                  </div>
                </div>

                {/* Listado de programaciones */}
                <div className="space-y-3">
                  <h4 className="text-[13px] font-black text-zinc-950 uppercase tracking-wider">Tareas Recurrentes Activas</h4>
                  {loadingSchedules ? (
                    <div className="p-8 text-center text-zinc-400 text-[12px] font-semibold">Cargando programaciones...</div>
                  ) : schedules.length === 0 ? (
                    <div className="bg-white border border-zinc-200/85 rounded-3xl p-8 text-center shadow-sm flex flex-col items-center justify-center gap-2">
                      <span className="text-[12px] font-bold text-zinc-400">No hay tareas recurrentes programadas.</span>
                    </div>
                  ) : (
                    schedules.map((item) => {
                      const nextExec = new Date(item.next_trigger);
                      const lastExec = item.last_triggered ? new Date(item.last_triggered) : null;
                      const isOverdue = nextExec <= new Date();
                      
                      const periodLabels: Record<string, string> = {
                        '1 week': 'Cada Semana',
                        '2 weeks': 'Cada 2 Semanas',
                        '1 month': 'Cada Mes',
                        '3 months': 'Cada 3 Meses',
                        '6 months': 'Cada 6 Meses',
                        '1 year': 'Cada Año'
                      };
                      const freqText = periodLabels[item.period] || item.period;

                      return (
                        <div key={item.id} className="bg-white border border-zinc-200/80 rounded-2xl p-4 shadow-sm space-y-3 flex flex-col hover:border-zinc-300 transition-colors">
                          <div className="flex items-center justify-between">
                            <span className="inline-flex items-center gap-1 text-[9px] font-black text-indigo-700 bg-indigo-50 border border-indigo-100 px-2 py-0.5 rounded-full uppercase tracking-wider">
                              📍 {item.room}
                            </span>
                            <span className="text-[9.5px] font-bold text-zinc-400">
                              🔄 {freqText}
                            </span>
                          </div>
                          
                          <p className="text-[12px] font-bold text-zinc-800 leading-snug whitespace-pre-line text-left">
                            {item.description}
                          </p>
                          <div className="border-t border-zinc-100/70 pt-2.5 space-y-1 text-[10px] font-medium text-zinc-500">
                            <div className="flex justify-between">
                              <span>Último trigger:</span>
                              <span className="font-bold text-zinc-700">
                                {lastExec ? format(lastExec, "d MMM yyyy", { locale: es }) : 'Nunca ⏳'}
                              </span>
                            </div>
                            <div className="flex justify-between">
                              <span>Próximo trigger:</span>
                              <span className={`font-bold ${isOverdue ? 'text-rose-600 animate-pulse font-black' : 'text-zinc-700'}`}>
                                {format(nextExec, "d MMM yyyy", { locale: es })} {isOverdue && '⚠️'}
                              </span>
                            </div>
                          </div>

                          <div className="flex gap-2 pt-1">
                            <button
                              onClick={() => forceExecuteSchedule(item)}
                              className="flex-1 bg-amber-50 hover:bg-amber-100 text-amber-700 border border-amber-250 font-bold text-[11px] py-2 px-3 rounded-lg flex items-center justify-center gap-1.5 transition-all active:scale-[0.98] cursor-pointer"
                            >
                              <span>⚙️ Forzar Hoy</span>
                            </button>
                            <button
                              onClick={() => deleteSchedule(item.id)}
                              className="bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-250 font-bold text-[11px] px-3 py-2 rounded-lg flex items-center justify-center transition-all active:scale-[0.98] cursor-pointer"
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* ── NOTIFICACIONES TOAST ── */}
      {successMsg && (
        <div className="fixed bottom-6 left-4 right-4 z-[9000] animate-in fade-in slide-in-from-bottom-5">
          <div className="bg-zinc-900 text-white text-[13px] font-bold px-5 py-3.5 rounded-2xl text-center shadow-xl flex items-center justify-center gap-2 max-w-md mx-auto border border-zinc-800">
            <CheckCircle2 size={16} className="text-emerald-400 shrink-0" />
            <span>{successMsg}</span>
          </div>
        </div>
      )}

      {showForm && (
        <div className="fixed inset-0 z-[9999] flex items-end sm:items-center justify-center bg-zinc-900/40 backdrop-blur-sm p-4 animate-in fade-in duration-200">
          <div onClick={() => setShowForm(false)} className="absolute inset-0" />
          <div className="relative bg-white w-full max-w-md rounded-[32px] p-6 shadow-2xl animate-in slide-in-from-bottom-8 duration-300 max-h-[90vh] overflow-y-auto mx-auto">
            
            {/* Header */}
            <div className="flex justify-between items-center mb-6">
              <h3 className="text-xl font-bold text-zinc-900 flex items-center gap-2">
                <Wrench size={20} className="text-rose-500 animate-pulse" />
                {editingTask ? 'Editar Reporte de MTTO' : 'Reportar MTTO'}
              </h3>
              <button 
                onClick={() => {
                  setShowForm(false);
                  setEditingTask(null);
                  setForm({ type: isMantenimiento ? 'mantenimiento' : 'limpieza', room: 'General', description: '' });
                }} 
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
                  placeholder="Ej. Fuga de agua en el baño..."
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

              {/* Foto Evidencia (Múltiple) - Solo si no está editando */}
              {!editingTask && (
                <div>
                  <label className="block text-[12px] font-bold text-zinc-500 uppercase tracking-wider mb-2">Foto de la Falla (Opcional - Múltiple)</label>
                  <input 
                    ref={fileCameraInputRef}
                    type="file"
                    accept="image/*"
                    capture="environment"
                    multiple
                    onChange={handleImage}
                    className="hidden"
                  />
                  <input 
                    ref={fileGalleryInputRef}
                    type="file"
                    accept="image/*"
                    multiple
                    onChange={handleImage}
                    className="hidden"
                  />
                  <div className="flex gap-2 mb-3">
                    <button
                      type="button"
                      onClick={() => fileCameraInputRef.current?.click()}
                      className="flex-1 py-3 px-4 bg-zinc-900 text-white font-bold rounded-2xl hover:bg-zinc-800 active:scale-95 transition-all text-center text-[12px] flex items-center justify-center gap-1.5 cursor-pointer shadow-sm"
                    >
                      <Camera size={15} />
                      <span>Cámara 📸</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => fileGalleryInputRef.current?.click()}
                      className="flex-1 py-3 px-4 bg-white border border-zinc-200 text-zinc-800 font-bold rounded-2xl hover:bg-zinc-50 active:scale-95 transition-all text-center text-[12px] flex items-center justify-center gap-1.5 cursor-pointer shadow-sm"
                    >
                      <Upload size={15} className="text-zinc-500" />
                      <span>Cargar de Galería 📁</span>
                    </button>
                    {imagePreviews.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setImagePreviews([]);
                          setImagePreview(null);
                        }}
                        className="px-4 bg-rose-50 text-rose-600 hover:bg-rose-100 rounded-2xl transition-colors font-bold text-[12px] border border-rose-200"
                      >
                        Limpiar Todo
                      </button>
                    )}
                  </div>
                  {imagePreviews.length > 0 && (
                    <div className="grid grid-cols-3 gap-2 bg-zinc-50 border border-zinc-200/50 p-3 rounded-2xl">
                      {imagePreviews.map((img, idx) => (
                        <div key={idx} className="relative rounded-xl overflow-hidden border border-zinc-200 aspect-square">
                          <img src={img} alt={`Evidencia ${idx}`} className="w-full h-full object-cover" />
                          <button 
                            type="button"
                            onClick={() => {
                              const filtered = imagePreviews.filter((_, i) => i !== idx);
                              setImagePreviews(filtered);
                              if (filtered.length > 0) {
                                setImagePreview(filtered[0]);
                              } else {
                                setImagePreview(null);
                              }
                            }}
                            className="absolute top-1 right-1 w-5 h-5 rounded-full bg-black/60 flex items-center justify-center text-white cursor-pointer hover:bg-black/80 shadow"
                          >
                            <X size={10} />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Botón de Envío */}
              <button 
                type="button"
                onClick={() => runWithSignature('report_task', () => submit())}
                disabled={!form.description.trim() || submitting}
                className="w-full bg-zinc-950 hover:bg-zinc-900 text-white font-extrabold py-4 rounded-2xl text-[14px] transition-all cursor-pointer flex items-center justify-center gap-2 disabled:opacity-40 disabled:cursor-not-allowed shadow-lg active:scale-98"
              >
                <Send size={14} />
                <span>{submitting ? 'Guardando...' : (editingTask ? 'Actualizar Reporte ✓' : 'Enviar Reporte al Administrador')}</span>
              </button>

            </form>
          </div>
        </div>
      )}

      {/* ── MODAL DETALLES DE INCIDENCIA (GUEST/STAFF STYLE SHEET) ── */}
      {showDetailsModal && selectedTaskForDetails && (() => {
        const t = selectedTaskForDetails;
        const cfg = taskCfg(t);
        const isRoom = !['General', 'Cocina', 'Recepción', 'Alberca'].includes(t.room);
        const displayRoom = isRoom ? `Habitación ${t.room}` : t.room;
        const dateStr = safeFormatDate(t.created_at, "d MMM, HH:mm", { locale: es });
        const hasPermission = role === 'admin' || role === 'staff_mantenimiento';

        return (
          <div className="fixed inset-0 z-[9999] flex items-end sm:items-center justify-center bg-zinc-900/40 backdrop-blur-sm p-4 animate-in fade-in duration-200">
            <div onClick={() => setShowDetailsModal(false)} className="absolute inset-0" />
            <div className="relative bg-white w-full max-w-md rounded-[32px] p-6 shadow-2xl animate-in slide-in-from-bottom-8 duration-300 max-h-[90vh] overflow-y-auto mx-auto space-y-6">
              
              {/* Header */}
              <div className="flex justify-between items-center pb-3 border-b border-zinc-100">
                <h3 className="text-lg font-bold text-zinc-900 font-extrabold">Detalles de Incidencia</h3>
                <button 
                  onClick={() => setShowDetailsModal(false)} 
                  className="w-8 h-8 flex items-center justify-center bg-zinc-100 rounded-full text-zinc-500 hover:bg-zinc-200 transition-colors"
                >
                  <X size={16} strokeWidth={3} />
                </button>
              </div>

              {/* Contenido */}
              <div className="space-y-4">
                <div className="flex justify-between items-center bg-zinc-50 p-4 rounded-2xl border border-zinc-200/50">
                  <div>
                    <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest block font-bold">Ubicación</span>
                    <span className="text-[15px] font-extrabold text-zinc-805">{displayRoom}</span>
                  </div>
                  <div className="text-right">
                    <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest block font-bold">Estado</span>
                    <span className={`text-[10px] font-black uppercase px-2.5 py-1 rounded-lg mt-1 inline-block ${
                      t.status === 'nuevo' ? 'bg-purple-50 border border-purple-100 text-purple-650' :
                      t.status === 'pendiente' ? 'bg-amber-50 border border-amber-100 text-amber-650' :
                      t.status === 'en_proceso' ? 'bg-blue-50 border border-blue-100 text-blue-650' :
                      'bg-emerald-50 border border-emerald-100 text-emerald-650'
                    }`}>
                      {t.status === 'nuevo' ? 'Nuevo' :
                       t.status === 'pendiente' ? 'Pendiente' :
                       t.status === 'en_proceso' ? 'En Proceso' : 'Resuelto'}
                    </span>
                  </div>
                </div>

                <div>
                  <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest block font-bold mb-1">Descripción</span>
                  <p className="text-[13px] text-zinc-800 font-medium whitespace-pre-line bg-zinc-50/50 p-4 border border-zinc-200/40 rounded-2xl leading-relaxed text-left">
                    {t.description}
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-4 text-[12px] pt-2 border-t border-zinc-100">
                  <div>
                    <span className="text-zinc-400 font-bold block text-[9px] uppercase tracking-wider">Reportado por</span>
                    <span className="font-extrabold text-zinc-700">{t.reported_by}</span>
                  </div>
                  <div>
                    <span className="text-zinc-400 font-bold block text-[9px] uppercase tracking-wider">Fecha</span>
                    <span className="font-extrabold text-zinc-700">{dateStr}</span>
                  </div>
                </div>

                {/* Foto Evidencia */}
                {renderTaskImagesCarousel(t)}
              </div>

              {/* Botones de acción del flujo + administración */}
              <div className="pt-4 border-t border-zinc-100 flex flex-col gap-2">
                
                {/* Flujo de Estados Operativos */}
                {t.status === 'nuevo' && (
                  <button
                    onClick={() => {
                      runWithSignature('resolve_task', (status) => updateTaskStatus(t.id, status), 'pendiente');
                      setShowDetailsModal(false);
                    }}
                    className="w-full py-3.5 bg-purple-600 hover:bg-purple-700 text-white font-extrabold rounded-2xl transition-all shadow-md text-[13px] flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <span>Aceptar Tarea ⚡</span>
                  </button>
                )}

                {t.status === 'pendiente' && (
                  <button
                    onClick={() => {
                      runWithSignature('resolve_task', (status) => updateTaskStatus(t.id, status), 'en_proceso');
                      setShowDetailsModal(false);
                    }}
                    className="w-full py-3.5 bg-amber-500 hover:bg-amber-600 text-white font-extrabold rounded-2xl transition-all shadow-md text-[13px] flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <span>Iniciar Trabajo Activo ⚡</span>
                  </button>
                )}

                {t.status === 'en_proceso' && (
                  <div className="flex gap-2">
                    <button
                      onClick={() => {
                        runWithSignature('resolve_task', (status) => updateTaskStatus(t.id, status), 'pendiente');
                        setShowDetailsModal(false);
                      }}
                      className="flex-1 py-3 bg-zinc-100 hover:bg-zinc-200 text-zinc-700 border border-zinc-200 font-extrabold rounded-2xl transition-all text-[13px] flex items-center justify-center cursor-pointer"
                    >
                      <span>Pausar ↩</span>
                    </button>
                    <button
                      onClick={() => {
                        setShowDetailsModal(false);
                        handleOpenResolveModal(t);
                      }}
                      className="flex-1 py-3 bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold rounded-2xl transition-all shadow-md text-[13px] flex items-center justify-center cursor-pointer"
                    >
                      <span>Terminar ✓</span>
                    </button>
                  </div>
                )}

                {/* Edición y Eliminación (ADMIN y MTTO) */}
                {hasPermission && (
                  <div className="flex gap-2 mt-2 pt-2 border-t border-zinc-100">
                    <button
                      onClick={() => {
                        setShowDetailsModal(false);
                        setEditingTask(t);
                        setForm({
                          type: t.type,
                          room: t.room,
                          description: t.description
                        });
                        setShowForm(true);
                      }}
                      className="flex-1 py-3 bg-blue-50 hover:bg-blue-100 text-blue-700 font-bold rounded-xl transition-all border border-blue-200 text-[13px] flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      Editar ✏️
                    </button>
                    {role === 'admin' && (
                      <button
                        onClick={() => handleDeleteTask(t)}
                        className="flex-1 py-3 bg-rose-50 hover:bg-rose-100 text-rose-700 font-bold rounded-xl transition-all border border-rose-200 text-[13px] flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        Eliminar 🗑️
                      </button>
                    )}
                  </div>
                )}

                <button
                  onClick={() => setShowDetailsModal(false)}
                  className="w-full py-3 bg-zinc-50 hover:bg-zinc-100 text-zinc-550 font-bold rounded-xl transition-all border border-zinc-200/60 text-[13px] flex items-center justify-center cursor-pointer"
                >
                  Cerrar
                </button>
              </div>

            </div>
          </div>
        );
      })()}

      {/* ── MODAL DETALLE / FINALIZACIÓN DE LIMPIEZA (BOTTOM SHEET STAFF OPERATIVO CERRADO) ── */}
      {showStatusModal && selectedRoom && (() => {
        const dbStatus = getRoomDbStatus(selectedRoom, roomStatuses);
        const dbStatusObj = roomStatuses.find(rs => String(rs.room_number) === String(selectedRoom));
        const operStatus = getRoomOperationalStatus(selectedRoom, dbStatus, reservas, todayStr, dbStatusObj?.updated_at);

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
        const isAvailable = operStatus === 'disponible';
        const isDirty = operStatus === 'sucio_checkout' || operStatus === 'en_limpieza' || operStatus === 'limpieza_programada' || operStatus === 'salida_hoy' || operStatus === 'limpieza_profunda';

        return (
          <div className="fixed inset-0 z-[9999] flex flex-col justify-end bg-zinc-950/40 backdrop-blur-sm animate-in fade-in duration-200">
            <div onClick={() => setShowStatusModal(false)} className="absolute inset-0" />
            <div className="relative bg-white rounded-t-[32px] shadow-2xl p-6 space-y-6 animate-in slide-in-from-bottom-8 duration-300 w-full max-w-md mx-auto">
              
              {/* Header */}
              <div className="flex items-center justify-between border-b border-zinc-100 pb-4">
                <div>
                  <h3 className="text-lg font-black text-zinc-900">Habitación {selectedRoom}</h3>
                  <p className="text-[11px] text-zinc-400 font-bold mt-0.5">
                    {isDirty ? 'Registro de Servicio Técnico / Limpieza' : 'Información de Estatus de Habitación'}
                  </p>
                </div>
                <button 
                  onClick={() => setShowStatusModal(false)} 
                  className="w-8 h-8 rounded-full bg-zinc-100 flex items-center justify-center text-zinc-500 cursor-pointer hover:bg-zinc-200"
                >
                  <X size={15} strokeWidth={2.5} />
                </button>
              </div>

              {/* Contenido Condicional */}
              {isDirty ? (
                // CASO DIRTY: Botón Único de "Finalizar Limpieza"
                <div className="space-y-5">
                  {(() => {
                    let containerClass = "bg-amber-50 border border-amber-250 text-amber-550";
                    let textClass = "text-amber-850";
                    let subTextClass = "text-amber-650";
                    let label = "Limpieza Programada";
                    let desc = "Servicio ordinario (Stayover diario o stayover cada 3er día) según calendario Beds24.";

                    if (operStatus === 'sucio_checkout') {
                      containerClass = "bg-rose-50 border border-rose-250 text-rose-550";
                      textClass = "text-rose-850";
                      subTextClass = "text-rose-650";
                      label = "Check-Out (Pendiente Limpieza)";
                      desc = "Huésped entregó llaves en Recepción. Por favor realiza la limpieza profunda de salida antes de reportar la finalización.";
                    } else if (operStatus === 'salida_hoy') {
                      containerClass = "bg-rose-50/50 border border-rose-200 text-rose-450";
                      textClass = "text-rose-850";
                      subTextClass = "text-rose-650";
                      label = "Esperando Salida (Check-Out Hoy)";
                      desc = "El huésped tiene salida programada para hoy. En espera de confirmar Check-Out en Recepción para iniciar la limpieza de salida.";
                    } else if (operStatus === 'limpieza_profunda') {
                      containerClass = "bg-orange-50 border border-orange-250 text-orange-550";
                      textClass = "text-orange-850";
                      subTextClass = "text-orange-650";
                      label = "Limpieza Profunda Forzada";
                      desc = "Esta habitación requiere una limpieza profunda completa. Al finalizar, la habitación se marcará como Disponible (Verde) y se registrará en el historial.";
                    }

                    return (
                      <div className={`rounded-2xl p-4 space-y-3.5 shadow-sm border ${containerClass}`}>
                        <div className="flex items-center gap-2">
                          <div className={`w-8 h-8 rounded-xl flex items-center justify-center font-bold bg-white/80`}>
                            ⚠️
                          </div>
                          <div>
                            <p className={`text-[12px] font-black uppercase tracking-wider ${textClass}`}>
                              {label}
                            </p>
                            <p className={`text-[10px] font-bold ${subTextClass}`}>Se requiere servicio físico para habilitar la habitación.</p>
                          </div>
                        </div>
                        
                        <div className="border-t border-black/5 pt-3 space-y-1.5 text-[12px] text-zinc-650 font-semibold">
                          <p className="leading-relaxed">
                            {desc}
                          </p>
                        </div>
                      </div>
                    );
                  })()}

                  <div className="flex flex-col gap-2.5 pt-2">
                    {operStatus === 'limpieza_profunda' ? (
                      <button
                        onClick={() => runWithSignature('room_status', (payload) => changeRoomStatus(payload.room, payload.status), { room: selectedRoom, status: 'disponible' })}
                        className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-[13px] tracking-wide uppercase py-4 rounded-2xl transition-all cursor-pointer shadow-md shadow-emerald-600/15 flex items-center justify-center gap-2 active:scale-[0.98]"
                      >
                        <CheckCircle2 size={16} strokeWidth={2.5} />
                        <span>Limpieza Terminada</span>
                      </button>
                    ) : (
                      operStatus !== 'salida_hoy' && (
                        <button
                          onClick={() => runWithSignature('room_status', (payload) => changeRoomStatus(payload.room, payload.status), { room: selectedRoom, status: 'limpia' })}
                          className="w-full bg-blue-600 hover:bg-blue-700 text-white font-extrabold text-[13px] tracking-wide uppercase py-4 rounded-2xl transition-all cursor-pointer shadow-md shadow-blue-600/15 flex items-center justify-center gap-2 active:scale-[0.98]"
                        >
                          <CheckCircle2 size={16} strokeWidth={2.5} />
                          <span>Finalizar Limpieza (Marcar en Azul)</span>
                        </button>
                      )
                    )}
                    
                    <button
                      onClick={() => {
                        setShowStatusModal(false);
                        setForm({ type: 'mantenimiento', room: selectedRoom, description: '' });
                        setShowForm(true);
                      }}
                      className="w-full bg-rose-50 hover:bg-rose-100 text-rose-650 border border-rose-200 font-bold text-[12px] py-3.5 rounded-xl transition-colors cursor-pointer flex items-center justify-center gap-1.5"
                    >
                      <Wrench size={14} />
                      <span>Reportar Falla o Avería Técnica (MTTO)</span>
                    </button>
                  </div>
                </div>
              ) : (
                // CASO RENDER INFORMATIVO (Verde o Azul): Solo Lectura
                <div className="space-y-5">
                  <div className="flex justify-center">
                    {(() => {
                      let bg = 'bg-zinc-150 text-zinc-700 border-zinc-200';
                      let label = 'Desconocido';
                      let desc = '';
                      
                      if (isAvailable) {
                        bg = 'bg-emerald-500 text-white border-emerald-600 shadow-lg shadow-emerald-500/10';
                        label = '🟢 Disponible';
                        desc = 'La habitación está limpia, ha sido aprobada físicamente por Recepción y se encuentra lista para renta.';
                      } else if (operStatus === 'ocupada') {
                        bg = 'bg-zinc-100 text-zinc-500 border-zinc-200';
                        label = '⚪ Ocupada / Reservada';
                        desc = 'La habitación cuenta con una estancia activa o una llegada programada para el día de hoy, por lo que no está disponible para nuevos walk-ins.';
                      } else if (isCleanTerminated) {
                        bg = 'bg-blue-500 text-white border-blue-600 shadow-lg shadow-blue-500/10';
                        label = '🔵 Limpieza Terminada';
                        desc = 'Has reportado la limpieza de esta habitación con éxito. Actualmente se encuentra esperando la inspección de Recepción para pasar a Verde.';
                      }

                      const dbStatusObj = roomStatuses.find(rs => String(rs.room_number) === String(selectedRoom));

                      return (
                        <div className="w-full space-y-4">
                          <div className={`p-4 border rounded-2xl text-center ${bg}`}>
                            <span className="text-[14px] font-black tracking-wide uppercase">{label}</span>
                          </div>
                          
                          <div className="bg-zinc-50 border border-zinc-200/60 rounded-2xl p-4 space-y-3">
                            <p className="text-[12px] text-zinc-500 font-semibold leading-relaxed">
                              {desc}
                            </p>
                            
                            {dbStatusObj && (dbStatusObj.updated_by || dbStatusObj.updated_at) && (
                              <div className="border-t border-zinc-200/40 pt-3 space-y-1.5 text-[11px] text-zinc-400 font-bold">
                                {dbStatusObj.updated_by && (
                                  <div className="flex justify-between">
                                    <span>Registrado por:</span>
                                    <span className="font-extrabold text-zinc-700">{dbStatusObj.updated_by}</span>
                                  </div>
                                )}
                                {dbStatusObj.updated_at && (
                                  <div className="flex justify-between">
                                    <span>Fecha/Hora:</span>
                                    <span className="font-bold text-zinc-700">{formatLastUpdated(dbStatusObj.updated_at)}</span>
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
                    {/* Botón especial: Forzar limpieza en habitación ocupada o disponible */}
                    {(operStatus === 'ocupada' || operStatus === 'disponible') && (
                      <button
                        onClick={() => runWithSignature('room_status', (payload) => changeRoomStatus(payload.room, payload.status), { room: selectedRoom, status: 'limpieza_profunda' })}
                        className="w-full bg-orange-50 hover:bg-orange-100 text-orange-700 border border-orange-300 font-extrabold text-[13px] tracking-wide uppercase py-4 rounded-2xl transition-all cursor-pointer flex items-center justify-center gap-2 shadow-sm active:scale-[0.98]"
                      >
                        <span>🧹 Forzar Limpieza</span>
                      </button>
                    )}
                    <button
                      onClick={() => {
                        setShowStatusModal(false);
                        setForm({ type: 'mantenimiento', room: selectedRoom, description: '' });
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

      {/* Modal táctil de finalización obligatoria (Cierre de MTTO) */}
      {showResolveModal && resolvingTask && (
        <div className="fixed inset-0 z-[9999] bg-zinc-950/40 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200">
          <div className="bg-white w-full max-w-md rounded-[32px] p-5 shadow-2xl space-y-4 animate-in slide-in-from-bottom-8 duration-300 max-h-[82vh] overflow-y-auto border border-zinc-150 flex flex-col">
            <div className="flex justify-between items-center pb-1">
              <h3 className="text-lg font-black text-zinc-955 flex items-center gap-2">
                <CheckCircle2 className="text-emerald-600" size={22} />
                Finalizar Incidencia
              </h3>
              <button 
                onClick={() => setShowResolveModal(false)} 
                className="w-8 h-8 rounded-full bg-zinc-100 flex items-center justify-center text-zinc-500 cursor-pointer hover:bg-zinc-200"
              >
                <X size={15} strokeWidth={2.5} />
              </button>
            </div>

            {/* Tarea Original Card */}
            <div className="bg-zinc-50 p-4 rounded-2xl border border-zinc-150 text-[13px] leading-relaxed text-zinc-700 space-y-2">
              <p className="text-[10px] font-black text-zinc-400 uppercase tracking-widest leading-none">Tarea original</p>
              <p className="font-bold text-zinc-900 whitespace-pre-line leading-relaxed">{resolvingTask.description}</p>
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-[11px] font-black text-zinc-600 bg-white px-2 py-0.5 rounded border border-zinc-200">
                  Habitación: {resolvingTask.room}
                </span>
                <span className="text-[11px] font-black text-zinc-600 bg-white px-2 py-0.5 rounded border border-zinc-200">
                  De: {resolvingTask.reported_by || 'Admin'}
                </span>
              </div>
              
              {/* Mostrar fotos reportadas en el modal de resolución */}
              {getTaskImages(resolvingTask).length > 0 && (
                <div className="space-y-1 mt-2">
                  <p className="text-[9.5px] font-black text-zinc-400 uppercase tracking-wider block leading-none">Foto original</p>
                  {renderTaskImagesCarousel(resolvingTask)}
                </div>
              )}
            </div>

            <form onSubmit={handleResolveSubmit} className="space-y-4 flex-1">
              <div>
                <label className="block text-[11px] font-black text-zinc-500 uppercase tracking-widest mb-1.5">
                  Detalles de la Resolución <span className="text-rose-500">*</span>
                </label>
                <textarea
                  required
                  rows={2}
                  value={resolveComments}
                  onChange={e => setResolveComments(e.target.value)}
                  className="w-full bg-zinc-50 border border-zinc-200 rounded-2xl px-4 py-3 outline-none text-[14px] font-semibold text-zinc-900 focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 resize-none shadow-sm focus:bg-white transition-all leading-relaxed"
                  placeholder="Describe exactamente qué se reparó o solucionó..."
                />
              </div>

              <div>
                <label className="block text-[11px] font-black text-zinc-500 uppercase tracking-widest mb-1.5">
                  Evidencia Fotográfica (Opcional)
                </label>
                <input
                  ref={resolveCameraInputRef}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  onChange={e => setResolvePhotoFile(e.target.files ? e.target.files[0] : null)}
                  className="hidden"
                />
                <input
                  ref={resolveGalleryInputRef}
                  type="file"
                  accept="image/*"
                  onChange={e => setResolvePhotoFile(e.target.files ? e.target.files[0] : null)}
                  className="hidden"
                />
                {resolvePhotoFile ? (
                  <div className="space-y-2">
                    <div className="relative rounded-2xl overflow-hidden border border-zinc-200 aspect-video bg-zinc-100">
                      <img
                        src={URL.createObjectURL(resolvePhotoFile)}
                        alt="Evidencia resolución"
                        className="w-full h-full object-cover"
                      />
                      <button
                        type="button"
                        onClick={() => setResolvePhotoFile(null)}
                        className="absolute top-2.5 right-2.5 w-7 h-7 rounded-full bg-black/60 flex items-center justify-center text-white cursor-pointer hover:bg-black/80 shadow"
                      >
                        <X size={12} />
                      </button>
                    </div>
                    <p className="text-[10px] text-emerald-600 font-bold pl-1">✓ Foto lista para adjuntar</p>
                  </div>
                ) : (
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => resolveCameraInputRef.current?.click()}
                      className="flex-1 py-3 px-4 bg-emerald-600 text-white font-bold rounded-2xl hover:bg-emerald-700 active:scale-95 transition-all text-center text-[12px] flex items-center justify-center gap-1.5 cursor-pointer shadow-sm"
                    >
                      <Camera size={15} />
                      <span>Cámara 📸</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => resolveGalleryInputRef.current?.click()}
                      className="flex-1 py-3 px-4 bg-white border border-zinc-200 text-zinc-800 font-bold rounded-2xl hover:bg-zinc-50 active:scale-95 transition-all text-center text-[12px] flex items-center justify-center gap-1.5 cursor-pointer shadow-sm"
                    >
                      <Upload size={15} className="text-zinc-500" />
                      <span>Cargar de Galería 📁</span>
                    </button>
                  </div>
                )}
              </div>

              <div className="flex gap-2 pt-2 pb-1">
                <button
                  type="button"
                  onClick={() => setShowResolveModal(false)}
                  className="flex-1 py-3.5 bg-zinc-100 hover:bg-zinc-200 text-zinc-700 font-bold rounded-xl transition-all border border-zinc-200 text-[13px] active:scale-95"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="flex-1 py-3.5 bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold rounded-xl transition-all disabled:opacity-50 shadow-md text-[13px] flex items-center justify-center gap-1.5 active:scale-95"
                >
                  {submitting ? 'Guardando...' : 'Cerrar Incidencia'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal táctil de autenticación de empleado */}
      <EmployeeModal
        isOpen={showEmployeeModal}
        onClose={() => {
          const emp = getActiveEmployee(currentDept);
          if (!emp) {
            const currentRole = typeof window !== 'undefined' ? localStorage.getItem('jaroje_role') : null;
            if (currentRole === 'admin') {
              window.location.href = '/';
            } else {
              localStorage.removeItem('jaroje_role');
              window.location.href = '/login';
            }
          } else {
            setShowEmployeeModal(false);
            setPendingAction(null);
          }
        }}
        module={currentDept}
        onSuccess={(employee) => {
          setActiveEmployeeState(employee);
          if (pendingAction) {
            pendingAction.callback(pendingAction.payload);
            setPendingAction(null);
          }
        }}
      />

      {/* ── MODAL DETALLES DE KPI (SECURE FOR LIMPIEZA/STAFF) ── */}
      {kpiModalType && (() => {
        let title = 'Detalles';
        let badgeColor = 'bg-zinc-100 text-zinc-800';
        let filtered: any[] = [];
        let roomFiltered: string[] = [];
        let isCleaningKpi = false;

        if (kpiModalType === 'encasa') {
          title = 'Huéspedes En Casa';
          badgeColor = 'bg-zinc-900 text-white';
          filtered = ocupadas;
        } else if (kpiModalType === 'llegan') {
          title = 'Llegadas Hoy';
          badgeColor = 'bg-emerald-100 text-emerald-800 border border-emerald-200';
          filtered = llegadas;
        } else if (kpiModalType === 'salen') {
          title = 'Salidas Hoy';
          badgeColor = 'bg-zinc-150 text-zinc-700 border border-zinc-200';
          filtered = salidas;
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
            return s === 'limpieza_programada';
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
                      } else if (operStatus === 'limpieza_programada' || isRoomStayoverServiceScheduled(roomNum, reservas, todayStr)) {
                        statusBadge = { label: 'Limpieza Programada', classes: 'bg-amber-400 text-amber-950 border-amber-500 font-black', dot: 'bg-amber-900' };
                      } else if (operStatus === 'limpia') {
                        statusBadge = { label: 'Limpieza Finalizada', classes: 'bg-blue-600 text-white border-blue-700 font-extrabold', dot: 'bg-white' };
                      }

                      return (
                        <div
                          key={roomNum}
                          onClick={() => {
                            if (canModifyStatus) {
                              setKpiModalType(null);
                              setSelectedRoom(roomNum);
                              setShowStatusModal(true);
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
                        className="p-4 border border-zinc-150 rounded-2xl bg-zinc-50/20 space-y-2.5 select-none"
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
                                {safeFormatDate(r.check_in + 'T12:00:00', 'dd MMM', { locale: es })}
                              </span>
                              <span className="text-zinc-400 text-[10px] font-bold">➔</span>
                              <span className="text-[11px] font-bold text-zinc-800 bg-zinc-100 px-2 py-0.5 rounded border border-zinc-200">
                                {safeFormatDate(r.check_out + 'T12:00:00', 'dd MMM', { locale: es })}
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


      {/* Foto a pantalla completa (dentro de la app, sin abrir pestañas nuevas) */}
      {zoomImage && (
        <div
          className="fixed inset-0 z-[99999] flex items-center justify-center bg-black/90 p-4"
          onClick={() => setZoomImage(null)}
        >
          <button
            type="button"
            onClick={() => setZoomImage(null)}
            className="absolute top-6 right-6 w-12 h-12 bg-white/10 hover:bg-white/20 text-white flex items-center justify-center rounded-full z-50"
          >
            <X size={24} strokeWidth={2.5} />
          </button>
          <img
            src={zoomImage}
            alt="Detalle Evidencia"
            className="max-w-full max-h-[85vh] object-contain rounded-2xl select-none shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}

    </div>
  );
}
