"use client";

import { useEffect, useMemo, useRef, useState } from 'react';
import { StaffHeader } from '@/components/StaffHeader';
import { format } from 'date-fns';
import { es } from 'date-fns/locale';
import {
  CheckCircle2, AlertTriangle, Wrench, Sparkles, X, Send, CheckCheck, Camera, Bell, Upload, CalendarClock
} from 'lucide-react';
import { RoomBoard } from '@/components/rooms/RoomBoard';
import { RoomStatusSheet } from '@/components/rooms/RoomStatusSheet';
import { KpiSheet, type KpiType } from '@/components/rooms/KpiSheet';
import { useRoomsToday } from '@/components/rooms/useRoomsToday';
import { onRoomStatusChange } from '@/lib/room-status-realtime';
import { createDbClient } from '@/lib/db-client';
import { getActiveEmployee, clearActiveEmployee, Employee, syncEmployeesFromServer, getOfficialEmployees, getRole, peekActiveEmployee, employeeModuleOf, requestSignature, EMPLOYEE_EVENT } from '@/lib/auth';
import EmployeeModal from '@/components/EmployeeModal';
import { copyToClipboard, openWhatsAppUrl, MAINTENANCE_WA_GROUP_URL } from '@/lib/checkin-summary';
import { uploadMaintenancePhoto, uploadDataUrlPhotos } from '@/lib/upload-photo';
import { getLocalDateStr } from '@/lib/hotel-date';
import { isGuestReport } from '@/lib/task-reports';
import { isBlockReservation } from '@/lib/rooms';
import { TaskActions, type TaskFilter } from '@/components/mantenimiento/TaskActions';
import { LocationSelect } from '@/components/mantenimiento/LocationSelect';
import { SchedulesPanel, useSchedules } from '@/components/mantenimiento/SchedulesPanel';
import { STAFF_FORCED_ORIGIN } from '@/lib/maintenance-schedules';
import { matchesRoomNumber } from '@/lib/rooms-today';
import { normalizeText } from '@/lib/format';
import { safeFormatDate } from '@/lib/safe-format-date';
import { compressImage } from '@/lib/compress-image';
import { Tabs } from '@/components/ui/Tabs';
import { StatusTiles } from '@/components/ui/StatusTiles';
import { keepIfEqual } from '@/lib/keep-if-equal';
import { logEmployee, sendJson } from '@/lib/send-json';
import { saveRoomStatus } from '@/lib/room-status-client';
import { SearchBox } from '@/components/ui/SearchBox';

// Base de datos a través de la pasarela del servidor (/api/db): requiere sesión y no usa la clave pública de Supabase
const supabase = createDbClient();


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

type TaskTab = 'nuevos' | 'pendientes' | 'en_proceso' | 'programados' | 'resueltos';
/** Estado de las tareas que enseña cada apartado */
const TASK_FILTERS: Record<TaskTab, TaskFilter> = {
  nuevos: 'nuevo', pendientes: 'pendiente', en_proceso: 'en_proceso', programados: 'programado', resueltos: 'resuelta',
};

export default function StaffPage() {
  const [reservas, setReservas] = useState<Reserva[]>([]);
  const [kpiModalType, setKpiModalType] = useState<KpiType | null>(null);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [todayStr] = useState(() => getLocalDateStr());

  const limitDate = new Date();
  limitDate.setDate(limitDate.getDate() - 5);


  const [roomStatuses, setRoomStatuses] = useState<RoomStatus[]>([]);

  // Mantenimiento Programado Preventivo State
  const [viewMode, setViewMode] = useState<'tasks' | 'schedules'>('tasks');
  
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
  const [taskTab, setTaskTab] = useState<TaskTab>('nuevos');
  const [searchQuery, setSearchQuery] = useState('');
  const [showResolveModal, setShowResolveModal] = useState(false);
  const [resolvingTask, setResolvingTask] = useState<Task | null>(null);
  const [resolveComments, setResolveComments] = useState('');
  const [resolvePhotoFile, setResolvePhotoFile] = useState<File | null>(null);
  
  // Modales
  const [showForm, setShowForm] = useState(false);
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
  const [statusUpdating, setStatusUpdating] = useState(false);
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
              <div onClick={(e) => { e.stopPropagation(); setZoomImage(img); }} className="w-full h-full cursor-zoom-in-95">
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
    const isAnyModalOpen = showForm || !!selectedRoom || showResolveModal || showEmployeeModal;
    if (isAnyModalOpen) {
      document.body.classList.add('overflow-hidden', 'panel-open');
    } else {
      document.body.classList.remove('overflow-hidden', 'panel-open');
    }
    return () => { 
      document.body.classList.remove('overflow-hidden', 'panel-open'); 
    };
  }, [showForm, selectedRoom, showResolveModal, showEmployeeModal]);

  const fetchData = async (bypassCache = false) => {
    window.dispatchEvent(new Event('refresh-start'));
    try {
      const [r, t, rs, chk] = await Promise.all([
        fetch(`/api/reservas?bypassCache=${bypassCache ? 'true' : 'false'}&t=` + Date.now()),
        fetch('/api/tasks?t=' + Date.now()),
        fetch('/api/room-status?t=' + Date.now()),
        // La base entrega como mucho 1000 filas: las más recientes primero
        supabase.from('checkins').select('reservation_id, status').order('created_at', { ascending: false })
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
        setReservas(keepIfEqual(rj.data.map((res: any) => {
          const resIdStr = String(res.id).toLowerCase().trim();
          return {
            ...res,
            room: res.room_name || res.room || 'Sin asignar',
            checked_in: checkinMap[resIdStr]?.status === 'checked_in',
            checked_out: checkinMap[resIdStr]?.status === 'checked_out'
          };
        })));
      }
      if (tj.success) setTasks(keepIfEqual(tj.data));
      if (rsj.success && rsj.data) setRoomStatuses(keepIfEqual(rsj.data));
    } catch (e) {
      console.error('Error al cargar datos en Staff:', e);
    } finally {
      window.dispatchEvent(new Event('refresh-end'));
    }
  };

  const fetchDataRef = useRef(fetchData);
  fetchDataRef.current = fetchData;

  useEffect(() => {
    fetchData();
    scheduled.load();

    // ── SUPABASE REALTIME EN TIEMPO REAL PARA ROOM_STATUS ──
    const stopRoomUpdates = onRoomStatusChange('room_status_changes', () => fetchDataRef.current());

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
      stopRoomUpdates();
      window.removeEventListener('refresh-data', handleRefresh);
    };
  }, []);

  const llegadas = reservas.filter(r => r.status !== 'cancelled' && (r.check_in || '').split('T')[0].split(' ')[0] === todayStr);
  const salidas  = reservas.filter(r => r.status !== 'cancelled' && (r.check_out || '').split('T')[0].split(' ')[0] === todayStr);
  const ocupadas = reservas.filter(r => r.status !== 'cancelled' && (r.check_out || '').split('T')[0].split(' ')[0] > todayStr && r.checked_in);

  const rooms = useRoomsToday(reservas, roomStatuses, todayStr);
  const openRoom = rooms.find(r => r.room === selectedRoom);

  // Habitaciones que hoy tocan a Limpieza: salidas, servicios de estancia y las marcadas a mano
  const cleanings = useMemo((): CleanTask[] => {
    const isDateToday = (value?: string | null) => !!value && getLocalDateStr(new Date(value)) === todayStr;
    const list: CleanTask[] = [];

    rooms.forEach(({ room: r, dbStatus, operStatus, updatedAt, serviceToday }) => {
      const isDbStatusUpdatedToday = isDateToday(updatedAt);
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
          isUpdatedToday: isDbStatusUpdatedToday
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
        const requiresService = !isBlock && serviceToday;
        
        if (requiresService || isForced) {
          list.push({
            room: r,
            type: isBlock ? 'bloqueo' : (isForced ? 'forced' : 'stayover'),
            dbStatus,
            operStatus,
            guestName: isBlock ? (stayoverRes.guest_name || 'BLOQUEO') : stayoverRes.guest_name,
            keysReturned: false,
            reserva: stayoverRes,
            isUpdatedToday: isDbStatusUpdatedToday
          });
          return;
        }
      }

      // 3. Fallback Unificador: Si la habitación está en estado sucio o limpieza y no tiene una reserva activa hoy
      // registrada en la lista, o si ya fue marcada como limpia (azul) o disponible (verde) hoy, o si es forzada.
      if (
        isForced ||
        operStatus === 'sucio_checkout' || 
        operStatus === 'en_limpieza' || 
        operStatus === 'limpieza_programada' ||
        ((dbStatus === 'sucio_checkout' || dbStatus === 'en_limpieza' || dbStatus === 'limpieza_programada') && isDbStatusUpdatedToday) ||
        (dbStatus === 'limpia' && isDbStatusUpdatedToday) ||
        (dbStatus === 'disponible' && isDbStatusUpdatedToday)
      ) {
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
  }, [rooms, reservas, tasks, todayStr]);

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
  const resueltosHoy = resueltos.filter(t => t.resolved_at && getLocalDateStr(new Date(t.resolved_at)) === getLocalDateStr());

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
          await logEmployee(emp, {
            module: 'mantenimiento',
            action: 'resolve_task',
            room: resolvingTask.room || 'General',
            details: `Marcó como RESUELTA la tarea técnica en Habitación ${resolvingTask.room || 'General'}: ${resolvingTask.description || ''} - Cierre: ${resolveComments.trim()}`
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
    await sendJson('/api/tasks', { action: 'update_status', id, status, operator: operatorName });

    // Registrar log de auditoría
    if (emp) {
      try {
        const targetTask = tasks.find(tk => tk.id === id);
        await logEmployee(emp, {
          module: 'mantenimiento',
          action: status === 'resuelta' ? 'resolve_task' : 'start_task',
          room: targetTask?.room || 'General',
          details: status === 'resuelta' 
            ? `Marcó como RESUELTA la tarea técnica en Habitación ${targetTask?.room || 'General'}: ${targetTask?.description || ''}`
            : `Inició proceso ('En Proceso') de tarea técnica en Habitación ${targetTask?.room || 'General'}: ${targetTask?.description || ''}`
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
      const res = await sendJson('/api/tasks', { id: taskId, scheduled_date: dateVal || null }, 'PUT');
      const json = await res.json();
      if (!json.success) throw new Error(json.error);
      
      const emp = getActiveEmployee('mantenimiento');
      if (emp) {
        const targetTask = tasks.find(tk => tk.id === taskId);
        await logEmployee(emp, {
          module: 'mantenimiento',
          action: 'reprogram_task',
          room: targetTask?.room || 'General',
          details: `Reprogramó tarea técnica en Habitación ${targetTask?.room || 'General'} para el día ${dateVal || 'Fecha eliminada'}: ${targetTask?.description || ''}`
        });
      }
    } catch (e: any) {
      console.error(e);
      alert('Error al reprogramar la tarea: ' + e.message);
    }
    fetchData();
  };


  const changeRoomStatus = async (room: string, status: string) => {
    // Un segundo toque mientras se guarda repetiría la tarea y el aviso de WhatsApp al huésped
    if (statusUpdating) return;
    setStatusUpdating(true);

    const employee = getActiveEmployee('limpieza');
    const by = employee ? `${employee.full_name} (${employee.employee_num})` : staffName;
    const previous: string | undefined = roomStatuses.find(rs => String(rs.room_number) === room)?.status;
    try {
      await saveRoomStatus({
        room, status, previous, by, employee, module: 'limpieza',
        detail: `Cambió el estado de Habitación ${room} a '${status}'`
      });
      const done = status === 'limpia' ? 'Habitación limpia y lista para check-in'
        : status === 'disponible' && previous === 'limpieza_profunda' ? 'Limpieza forzada finalizada' : '';
      setSuccessMsg(`Habitación ${room}: ${done ? 'limpieza terminada' : 'marcada para limpiar'}`);
      setTimeout(() => setSuccessMsg(''), 3000);

      // Al terminar una limpieza queda también una tarea resuelta, como registro
      if (done) {
        await sendJson('/api/tasks', {
          type: 'limpieza', room, description: `${done} · Reportado por ${by}`,
          reported_by: by, direction: 'staff_to_admin', status: 'resuelta'
        });
      }
      setSelectedRoom(null);
    } catch (err) {
      console.error(err);
      alert('No se pudo completar el cambio de la habitación: ' + (err as Error).message);
    } finally {
      setStatusUpdating(false);
      fetchData();
    }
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
      await sendJson('/api/tasks', {
        id: editingTask.id,
        description: form.description,
        room: form.room,
        type: form.type
      }, 'PUT');

      if (emp) {
        try {
          await logEmployee(emp, {
            module: emp.department,
            action: 'edit_maintenance',
            room: form.room,
            details: `Editó reporte de incidencia en ${['General', 'Cocina', 'Recepción', 'Alberca'].includes(form.room) ? form.room : `Habitación ${form.room}`}. Nueva descripción: ${form.description}`
          });
        } catch (e) {
          console.error('Error registrando log de edicion mtto:', e);
        }
      }
    } else {
      const res = await sendJson('/api/tasks', { ...form, reported_by: operatorName, direction: 'staff_to_admin', image_base64: finalImagePayload });
      const data = await res.json();
      if (data.success && data.task?.id) {
        createdTaskId = data.task.id;
      }

      // Registrar log de auditoría
      if (emp) {
        try {
          await logEmployee(emp, {
            module: emp.department,
            action: 'report_maintenance',
            room: form.room,
            details: `Reportó daño técnico/incidencia en ${['General', 'Cocina', 'Recepción', 'Alberca'].includes(form.room) ? form.room : `Habitación ${form.room}`}: ${form.description}`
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

  const logMaintenance = async (action: string, room: string, details: string) => {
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
      
      await sendJson('/api/employee-logs', payload);
    } catch (e) {
      console.error("Error logging maintenance audit event:", e);
    }
  };
  const scheduled = useSchedules(logMaintenance, () => { fetchData(); }, STAFF_FORCED_ORIGIN);

  const handleCopyReport = async () => {
    const allRooms = cleanings;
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


  return (
    <div className="min-h-screen bg-zinc-50 pb-24 text-zinc-800">
      
      <StaffHeader
        titulo={isMantenimiento ? 'Mantenimiento' : 'Limpieza'}
        empleado={activeEmployee}
        nombre={staffName}
        onCambiar={() => {
          clearActiveEmployee(currentDept);
          setActiveEmployeeState(null);
          askSignature();
        }}
        onFirmar={askSignature}
        onReportar={openMaintenanceReport}
      />

      <div className="w-[94%] mx-auto mt-4 space-y-4">
        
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
                <p className="text-[11px] text-zinc-400 font-semibold mt-0.5">Se actualiza al momento</p>
              </div>

              <RoomBoard rooms={rooms} onKpi={setKpiModalType} onRoom={r => { if (canModifyStatus) setSelectedRoom(r.room); }} />
            </div>


            {/* ── NUEVA SECCIÓN: REPORTE DIARIO DE LIMPIEZA ── */}
            <div className="bg-white border border-zinc-200 rounded-[28px] p-5 shadow-sm space-y-4 animate-in fade-in duration-200">
              <div>
                <h3 className="text-[15px] font-black text-zinc-900 tracking-tight">Reporte Diario de Limpieza</h3>
                <p className="text-[11px] text-zinc-400 font-semibold mt-0.5">Asigna el personal de aseo y copia el reporte consolidado.</p>
              </div>

              {(() => {
                const allRooms = cleanings;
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
                                    <span className={`inline-block text-[10px] font-black uppercase px-2 py-0.5 rounded-md border select-none ${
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
                                      <span className="inline-flex items-center gap-0.5 text-[10px] font-extrabold uppercase px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 border border-amber-200/60 select-none">
                                        En Habitación 👤
                                      </span>
                                    )}
                                    {isFinished ? (
                                      <span className="inline-flex items-center gap-0.5 text-[10px] font-black uppercase px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 select-none">
                                        Limpia ✓
                                      </span>
                                    ) : task.operStatus === 'en_limpieza' ? (
                                      <span className="inline-flex items-center gap-0.5 text-[10px] font-black uppercase px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200 select-none animate-pulse">
                                        Aseo ⚡
                                      </span>
                                    ) : (
                                      <span className="inline-flex items-center gap-0.5 text-[10px] font-black uppercase px-1.5 py-0.5 rounded bg-zinc-100 text-zinc-500 border border-zinc-200 select-none">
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
                                <span className="inline-block text-[10px] font-black uppercase px-2 py-0.5 rounded-md border border-zinc-200 bg-zinc-100 text-zinc-600 select-none">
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
            
            {/* Selector de Vista (Incidencias vs Programado) */}
            <Tabs value={viewMode} onChange={setViewMode} options={[
              { id: 'tasks', label: 'Incidencias', icon: <Wrench size={14} /> },
              { id: 'schedules', label: 'Programado', icon: <CalendarClock size={14} /> },
            ]} />

            {viewMode === 'tasks' ? (
              <>
                <StatusTiles value={taskTab} onChange={setTaskTab} options={[
                  { id: 'nuevos', label: 'Nuevos', dot: 'bg-rose-500', count: nuevos.length },
                  { id: 'pendientes', label: 'Pendientes', dot: 'bg-amber-500', count: pendientes.length },
                  { id: 'en_proceso', label: 'En proceso', dot: 'bg-orange-500', count: enProceso.length },
                  { id: 'programados', label: 'Programados', dot: 'bg-indigo-500', count: programados.length },
                  { id: 'resueltos', label: 'Resueltos hoy', dot: 'bg-emerald-500', count: resueltosHoy.length },
                ]} />

                {/* Barra de Búsqueda Interactiva */}
                <div className="flex gap-2 items-center">
                  <SearchBox value={searchQuery} onChange={setSearchQuery} placeholder="Buscar por descripción o habitación" className="flex-1 min-w-0" />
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
                          <div className="flex flex-col gap-2.5">
                            <div 
                              onClick={() => openDetailsModal(t)}
                              className="flex-1 cursor-pointer"
                            >
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-wider ${cfg.bg} ${cfg.text} border border-zinc-100`}>
                                  <cfg.icon size={11} strokeWidth={2.5} />
                                  <span>{cfg.label}</span>
                                </span>
                                <span className="text-[11px] font-bold text-zinc-700 bg-zinc-100 px-2 py-1 rounded-lg">{displayRoom}</span>
                                <span className="text-[11px] font-medium text-zinc-500">{dateStr}</span>
                                {t.scheduled_date && (
                                  <span className="text-[10px] font-bold text-indigo-600 bg-indigo-50 border border-indigo-100 px-1.5 py-0.5 rounded-md flex items-center gap-0.5 shrink-0 select-none">
                                    📅 Inicia: {safeFormatDate(t.scheduled_date + 'T12:00:00', 'd MMM yyyy', { locale: es })}
                                  </span>
                                )}
                              </div>
                              
                              <p className="text-[12.5px] font-bold text-zinc-800 mt-2 leading-snug whitespace-pre-line text-left">
                                {t.description}
                              </p>
                            </div>

                            <TaskActions filter={TASK_FILTERS[taskTab]} scheduledDate={t.scheduled_date} approveLabel="Aceptar" onFinish={() => handleOpenResolveModal(t)}
                              onStatus={status => runWithSignature('resolve_task', (s) => updateTaskStatus(t.id, s), status)} onReprogram={date => handleReprogramTask(t.id, date)} />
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
              <SchedulesPanel data={scheduled} startNow />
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
        <div className="fixed inset-0 z-[9999] flex items-end sm:items-center justify-center bg-zinc-900/40 p-4 animate-in fade-in duration-200">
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
                <LocationSelect value={form.room} onChange={room => setForm(f => ({ ...f, room }))} />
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
        const isRoom = !['General', 'Cocina', 'Recepción', 'Alberca'].includes(t.room);
        const displayRoom = isRoom ? `Habitación ${t.room}` : t.room;
        const dateStr = safeFormatDate(t.created_at, "d MMM, HH:mm", { locale: es });
        const hasPermission = role === 'admin' || role === 'staff_mantenimiento';

        return (
          <div className="fixed inset-0 z-[9999] flex items-end sm:items-center justify-center bg-zinc-900/40 p-4 animate-in fade-in duration-200">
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
                    <span className="text-[15px] font-extrabold text-zinc-800">{displayRoom}</span>
                  </div>
                  <div className="text-right">
                    <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest block font-bold">Estado</span>
                    <span className={`text-[10px] font-black uppercase px-2.5 py-1 rounded-lg mt-1 inline-block ${
                      t.status === 'nuevo' ? 'bg-purple-50 border border-purple-100 text-purple-600' :
                      t.status === 'pendiente' ? 'bg-amber-50 border border-amber-100 text-amber-600' :
                      t.status === 'en_proceso' ? 'bg-blue-50 border border-blue-100 text-blue-600' :
                      'bg-emerald-50 border border-emerald-100 text-emerald-600'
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
                    <span className="text-zinc-400 font-bold block text-[10px] uppercase tracking-wider">Reportado por</span>
                    <span className="font-extrabold text-zinc-700">{t.reported_by}</span>
                  </div>
                  <div>
                    <span className="text-zinc-400 font-bold block text-[10px] uppercase tracking-wider">Fecha</span>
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
                  className="w-full py-3 bg-zinc-50 hover:bg-zinc-100 text-zinc-600 font-bold rounded-xl transition-all border border-zinc-200/60 text-[13px] flex items-center justify-center cursor-pointer"
                >
                  Cerrar
                </button>
              </div>

            </div>
          </div>
        );
      })()}

      {openRoom && (
        <RoomStatusSheet
          room={openRoom}
          viewer="limpieza"
          busy={statusUpdating}
          onSetStatus={status => runWithSignature('room_status', payload => changeRoomStatus(payload.room, payload.status), { room: openRoom.room, status })}
          onReport={() => {
            setSelectedRoom(null);
            setForm({ type: 'mantenimiento', room: openRoom.room, description: '' });
            setShowForm(true);
          }}
          onClose={() => setSelectedRoom(null)}
        />
      )}

      {/* Modal táctil de finalización obligatoria (Cierre de MTTO) */}
      {showResolveModal && resolvingTask && (
        <div className="fixed inset-0 z-[9999] bg-zinc-950/40 flex items-center justify-center p-4 animate-in fade-in duration-200">
          <div className="bg-white w-full max-w-md rounded-[32px] p-5 shadow-2xl space-y-4 animate-in slide-in-from-bottom-8 duration-300 max-h-[82vh] overflow-y-auto border border-zinc-200 flex flex-col">
            <div className="flex justify-between items-center pb-1">
              <h3 className="text-lg font-black text-zinc-950 flex items-center gap-2">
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
            <div className="bg-zinc-50 p-4 rounded-2xl border border-zinc-200 text-[13px] leading-relaxed text-zinc-700 space-y-2">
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
                  <p className="text-[10px] font-black text-zinc-400 uppercase tracking-wider block leading-none">Foto original</p>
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

      {kpiModalType && (
        <KpiSheet
          type={kpiModalType}
          rooms={rooms}
          guests={{ encasa: ocupadas, llegan: llegadas, salen: salidas }}
          todayStr={todayStr}
          onClose={() => setKpiModalType(null)}
          onRoom={r => { if (canModifyStatus) { setKpiModalType(null); setSelectedRoom(r.room); } }}
        />
      )}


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
