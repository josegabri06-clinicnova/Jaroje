"use client";

import { useState, useEffect, useRef } from 'react';
import { format } from 'date-fns';
import { es } from 'date-fns/locale';
import { CalendarClock, Plus, CheckCircle2, AlertTriangle, Wrench, Sparkles, X, Download, Upload, Trash2, Bell, Camera } from 'lucide-react';
import { createDbClient } from '@/lib/db-client';

// Base de datos a través de la pasarela del servidor (/api/db): requiere sesión y no usa la clave pública de Supabase
const supabase = createDbClient();

import { getActiveEmployee } from '@/lib/auth';
import { copyToClipboard, openWhatsAppUrl, MAINTENANCE_WA_GROUP_URL } from '@/lib/checkin-summary';
import { uploadMaintenancePhoto } from '@/lib/upload-photo';
import { hotelDate, hotelToday } from '@/lib/hotel-date';
import { csvCell } from '@/lib/csv';
import { normalizeText } from '@/lib/format';
import { safeFormatDate } from '@/lib/safe-format-date';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { IconButton } from '@/components/ui/IconButton';
import { Tabs } from '@/components/ui/Tabs';
import { TaskActions, type TaskFilter } from '@/components/mantenimiento/TaskActions';
import { LocationSelect } from '@/components/mantenimiento/LocationSelect';
import { SchedulesPanel, useSchedules } from '@/components/mantenimiento/SchedulesPanel';
import { StatusTiles } from '@/components/ui/StatusTiles';
import { useRefresh } from '@/lib/use-refresh';
import { useListInParts } from '@/lib/use-list-in-parts';
import { sendJson } from '@/lib/send-json';
import { SearchBox } from '@/components/ui/SearchBox';
import { downloadCsv } from '@/lib/download';

const getTaskImages = (t: Task | null | undefined): string[] => {
  if (!t) return [];
  const list: string[] = [];
  if (t.photo_url && t.photo_url !== 'null' && t.photo_url.trim() !== '') {
    list.push(t.photo_url);
  }
  if (t.resolution_photo_url && t.resolution_photo_url !== 'null' && t.resolution_photo_url.trim() !== '') {
    list.push(t.resolution_photo_url);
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


interface Task {
  id: string;
  type: string;
  room: string;
  description: string;
  status: string;
  reported_by: string;
  direction: string;
  created_at: string;
  resolved_at: string | null;
  photo_url?: string | null;
  resolution_photo_url?: string | null;
  image_base64?: string | null;
  scheduled_date?: string | null;
}

const TYPE_CFG: Record<string, any> = {
  aviso:         { icon: Bell,          label: 'Aviso',         bg: 'bg-purple-50', text: 'text-purple-600' },
  limpieza:      { icon: Sparkles,      label: 'Limpieza',      bg: 'bg-amber-50', text: 'text-amber-600' },
  mantenimiento: { icon: Wrench,        label: 'Mantenimiento', bg: 'bg-rose-50', text: 'text-rose-600' },
  otro:          { icon: AlertTriangle, label: 'Otro',          bg: 'bg-blue-50', text: 'text-blue-600' },
};


export default function MantenimientoPage() {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const role = typeof window !== 'undefined' ? (localStorage.getItem('jaroje_role') || null) : null;
  
  // Filter
  const [filterStatus, setFilterStatus] = useState<TaskFilter>('nuevo');
  const [searchQuery, setSearchQuery] = useState('');
  const [filterMonth, setFilterMonth] = useState<string>('todos'); // solo en "Resueltas": 'todos' o 'YYYY-MM'

  // Reprogramming & Form Scheduling States
  const [formScheduledDate, setFormScheduledDate] = useState('');

  // Mantenimiento Programado Preventivo State
  const [viewMode, setViewMode] = useState<'tasks' | 'schedules'>('tasks');

  // Edit/Create Modal State
  const [showModal, setShowModal] = useState(false);
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  
  const [formRoom, setFormRoom] = useState('General');
  const [formDesc, setFormDesc] = useState('');
  const [formType, setFormType] = useState('mantenimiento');
  const [formStatus, setFormStatus] = useState('nuevo');
  const [isSaving, setIsSaving] = useState(false);
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [resolutionPhotoFile, setResolutionPhotoFile] = useState<File | null>(null);

  // Resolution Modal State
  const [showResolutionModal, setShowResolutionModal] = useState(false);
  const [resolvingTask, setResolvingTask] = useState<Task | null>(null);
  const [resolveComments, setResolveComments] = useState('');
  const [resolvePhotoFile, setResolvePhotoFile] = useState<File | null>(null);
  const [zoomImage, setZoomImage] = useState<string | null>(null);
  
  const fileCameraInputRef = useRef<HTMLInputElement>(null);
  const fileGalleryInputRef = useRef<HTMLInputElement>(null);
  const resolutionCameraFileInputRef = useRef<HTMLInputElement>(null);
  const resolutionGalleryFileInputRef = useRef<HTMLInputElement>(null);
  const editResolutionCameraFileInputRef = useRef<HTMLInputElement>(null);
  const editResolutionGalleryFileInputRef = useRef<HTMLInputElement>(null);

  // Read-only Details Drawer State
  const [showDetailsModal, setShowDetailsModal] = useState(false);
  const [selectedTaskForDetails, setSelectedTaskForDetails] = useState<Task | null>(null);

  const openDetailsModal = (task: Task) => {
    setSelectedTaskForDetails(task);
    setShowDetailsModal(true);
  };

  const handleDeleteTask = async (task: Task) => {
    if (!confirm("⚠️ ¿Estás seguro de que deseas eliminar esta tarea? Esta acción no se puede deshacer.")) return;
    setIsLoading(true);
    try {
      const res = await fetch(`/api/tasks?id=${task.id}`, { method: 'DELETE' });
      if (!res.ok) throw new Error('Error al eliminar la tarea');
      
      await logAudit(
        'eliminacion_tarea', 
        task.room, 
        JSON.stringify({
          text: `Tarea eliminada desde los detalles por el usuario. Descripción original: ${task.description}`,
          mantenimiento: {
            taskId: task.id,
            room: task.room,
            description: task.description,
            status: 'eliminada'
          }
        })
      );
      
      alert('🗑️ Tarea eliminada exitosamente.');
      setShowDetailsModal(false);
      fetchTasks();
    } catch (e: any) {
      alert(`Error al eliminar: ${e.message}`);
    } finally {
      setIsLoading(false);
    }
  };

  const logAudit = async (action: string, room: string, details: string) => {
    try {
      const activeEmp = getActiveEmployee('mantenimiento');
      const payload = {
        employee_num: activeEmp?.employee_num || '000',
        employee_name: activeEmp?.full_name || 'Admin',
        department: 'mantenimiento',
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

  const fetchTasks = async () => {
    setIsLoading(true);
    try {
      const res = await fetch('/api/tasks?history=all'); // aquí se consulta y exporta el historial completo
      const json = await res.json();
      if (json.success) {
        // Filtrar tareas que correspondan puramente al módulo de limpieza
        const maintenanceTasks = (json.data || []).filter((t: any) => {
          const desc = (t.description || '').toLowerCase();
          const isClean = t.type === 'limpieza' || 
                          desc.includes('check-out completado') || 
                          desc.includes('lista para limpieza') || 
                          desc.includes('servicio de limpieza') || 
                          desc.includes('limpieza programada');
          return !isClean;
        });
        setTasks(maintenanceTasks);
      }
    } catch (e) {
      console.error(e);
    }
    setIsLoading(false);
  };

  const scheduled = useSchedules(logAudit, fetchTasks);

  useRefresh(fetchTasks);
  useEffect(() => {
    fetchTasks();
    scheduled.load();
    
    // Abrir automáticamente el modal si viene desde el botón FAB (+)
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      if (params.get('action') === 'new_task') {
        openModal();
      }
    }
  }, []);

  // Auto-abrir detalles de tarea si viene ?taskId=XXX en la URL
  useEffect(() => {
    if (typeof window !== 'undefined' && tasks.length > 0) {
      const params = new URLSearchParams(window.location.search);
      const taskId = params.get('taskId');
      if (taskId) {
        const task = tasks.find(t => String(t.id) === String(taskId));
        if (task) {
          if (['nuevo', 'pendiente', 'en_proceso', 'resuelta'].includes(task.status)) {
            setFilterStatus(task.status as any);
          }
          openDetailsModal(task);
        }
      }
    }
  }, [tasks]);

  const handleUpdateStatus = async (taskId: string, newStatus: string) => {
    setIsLoading(true);
    try {
      const taskToUpdate = tasks.find(t => t.id === taskId);
      const oldStatus = taskToUpdate ? taskToUpdate.status : 'desconocido';
      const roomName = taskToUpdate ? taskToUpdate.room : 'General';
      const description = taskToUpdate ? taskToUpdate.description : '';

      const { error } = await supabase
        .from('tasks')
        .update({ status: newStatus })
        .eq('id', taskId);
      
      if (error) throw error;

      await logAudit(
        'cambio_estado_tarea', 
        roomName, 
        JSON.stringify({
          text: `Cambio de estado: ${oldStatus} -> ${newStatus}. Descripción: ${description}`,
          mantenimiento: {
            taskId,
            room: roomName,
            description,
            status: newStatus,
            oldStatus
          }
        })
      );

      fetchTasks();
    } catch (e) {
      console.error(e);
      alert('Error al actualizar el estado de la tarea.');
      setIsLoading(false);
    }
  };

  const handleReprogramTask = async (taskId: string, dateVal: string) => {
    setIsLoading(true);
    try {
      const taskToUpdate = tasks.find(t => t.id === taskId);
      const roomName = taskToUpdate ? taskToUpdate.room : 'General';
      const description = taskToUpdate ? taskToUpdate.description : '';

      const { error } = await supabase
        .from('tasks')
        .update({ scheduled_date: dateVal || null })
        .eq('id', taskId);
      
      if (error) throw error;

      await logAudit(
        'reprogramar_tarea', 
        roomName, 
        JSON.stringify({
          text: `Tarea reprogramada para iniciar el: ${dateVal || 'Fecha eliminada'}. Descripción: ${description}`,
          mantenimiento: {
            taskId,
            room: roomName,
            description,
            scheduled_date: dateVal || null
          }
        })
      );

      fetchTasks();
    } catch (e) {
      console.error(e);
      alert('Error al reprogramar la tarea.');
      setIsLoading(false);
    }
  };

  const handleOpenResolutionModal = (task: Task) => {
    setResolvingTask(task);
    setResolveComments('');
    setResolvePhotoFile(null);
    setShowResolutionModal(true);
  };

  const handleResolveSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resolveComments.trim()) {
      alert("Por favor ingresa los comentarios de resolución.");
      return;
    }
    if (!resolvingTask) return;
    
    setIsSaving(true);
    let finalResPhotoUrl = null;

    try {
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
        resolution_photo_url: finalResPhotoUrl || resolvingTask.resolution_photo_url
      };

      const { error } = await supabase
        .from('tasks')
        .update(payload)
        .eq('id', resolvingTask.id);

      if (error) throw error;

      await logAudit(
        'resolucion_mantenimiento', 
        resolvingTask.room, 
        JSON.stringify({
          text: `Incidencia resuelta. Comentarios de cierre: ${resolveComments.trim()}`,
          mantenimiento: {
            taskId: resolvingTask.id,
            room: resolvingTask.room,
            description: resolvingTask.description,
            status: 'resuelta',
            resolutionComments: resolveComments.trim(),
            photo_url: resolvingTask.photo_url,
            resolution_photo_url: finalResPhotoUrl
          }
        })
      );

      setShowResolutionModal(false);
      fetchTasks();
    } catch(e) {
      console.error(e);
      alert('Error al resolver la tarea.');
    }
    setIsSaving(false);
  };

  const handleSaveDirect = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formDesc) return;
    setIsSaving(true);

    let finalPhotoUrl = editingTask?.photo_url;
    let finalResPhotoUrl = editingTask?.resolution_photo_url;

    // Subir foto inicial si existe
    if (photoFile) {
      const uploadedUrl = await uploadMaintenancePhoto(photoFile, 'incidencia');
      if (uploadedUrl) finalPhotoUrl = uploadedUrl;
    }

    // Subir foto de resolución si existe y el estado es resuelta (Opcional)
    if (formStatus === 'resuelta' && resolutionPhotoFile) {
      const uploadedUrl = await uploadMaintenancePhoto(resolutionPhotoFile, 'resolucion');
      if (uploadedUrl) finalResPhotoUrl = uploadedUrl;
    }

    const payload = {
      room: formRoom,
      description: formDesc,
      type: formType,
      status: formStatus,
      reported_by: editingTask ? editingTask.reported_by : 'Admin',
      direction: editingTask ? editingTask.direction : 'admin_to_staff',
      photo_url: finalPhotoUrl,
      resolution_photo_url: finalResPhotoUrl,
      scheduled_date: formScheduledDate || null
    };

    if (editingTask) {
      await supabase.from('tasks').update(payload).eq('id', editingTask.id);
      await logAudit(
        'actualizacion_tarea', 
        payload.room, 
        JSON.stringify({
          text: `Tarea actualizada por el administrador. Nuevo estado: ${payload.status}. Descripción: ${payload.description}`,
          mantenimiento: {
            taskId: editingTask.id,
            room: payload.room,
            description: payload.description,
            status: payload.status,
            type: payload.type,
            reported_by: payload.reported_by
          }
        })
      );
    } else {
      const { data: insertData } = await supabase.from('tasks').insert([payload]).select();
      const insertedId = insertData?.[0]?.id || '';
      await logAudit(
        'report_maintenance', 
        payload.room, 
        JSON.stringify({
          text: `Nueva tarea creada en ${payload.room}: ${payload.description}`,
          mantenimiento: {
            taskId: insertedId,
            room: payload.room,
            description: payload.description,
            status: payload.status,
            type: payload.type,
            reported_by: payload.reported_by
          }
        })
      );

      // Copiar reporte al clipboard y redirigir la ventana ya abierta al grupo de WhatsApp
      const dateStr = format(new Date(), "EEEE, d 'de' MMMM · HH:mm", { locale: es });
      const isRoom = !['General', 'Cocina', 'Recepción', 'Alberca'].includes(payload.room);
      const ubicacion = isRoom ? `Habitación ${payload.room}` : payload.room;
      const waText =
        `🔧 *REPORTE DE MANTENIMIENTO*\n` +
        `🏨 *Jaroje Condominios*\n` +
        `📅 *${dateStr.toUpperCase()}*\n\n` +
        `📍 *Ubicación:* ${ubicacion}\n` +
        `📝 *Descripción:* ${payload.description}\n` +
        `👤 *Reportado por:* ${payload.reported_by}\n\n` +
        (insertedId ? `🔗 *Ver/Gestionar Reporte:* https://jaroje-app.vercel.app/mantenimiento?taskId=${insertedId}\n\n` : '') +
        `_Generado automáticamente desde Jaroje OS_`;

      await copyToClipboard(waText);
      openWhatsAppUrl({ url: MAINTENANCE_WA_GROUP_URL, text: waText });
    }

    setShowModal(false);
    fetchTasks();
    setIsSaving(false);
  };

  const handleDelete = async () => {
    if (!editingTask || !confirm("¿Seguro que deseas eliminar esta tarea?")) return;
    setIsSaving(true);
    await supabase.from('tasks').delete().eq('id', editingTask.id);
    await logAudit(
      'eliminacion_tarea', 
      editingTask.room, 
      JSON.stringify({
        text: `Tarea eliminada por el administrador. Descripción original: ${editingTask.description}`,
        mantenimiento: {
          taskId: editingTask.id,
          room: editingTask.room,
          description: editingTask.description,
          status: 'eliminada'
        }
      })
    );
    setShowModal(false);
    fetchTasks();
    setIsSaving(false);
  };

  const openModal = (t?: Task) => {
    if (t) {
      setEditingTask(t);
      setFormRoom(t.room);
      setFormDesc(t.description);
      setFormType(t.type);
      setFormStatus(t.status);
      setFormScheduledDate(t.scheduled_date || '');
    } else {
      setEditingTask(null);
      setFormRoom('General');
      setFormDesc('');
      setFormType('mantenimiento');
      setFormStatus('nuevo');
      setFormScheduledDate('');
    }
    setPhotoFile(null);
    setResolutionPhotoFile(null);
    setShowModal(true);
  };

  // Mes en que se resolvió (hora del hotel); si no quedó la fecha de resolución, el de creación
  const resolvedMonth = (t: Task) => {
    const at = Date.parse(t.resolved_at || t.created_at || '');
    return Number.isNaN(at) ? '' : hotelDate(at).slice(0, 7);
  };
  const resolvedTasks = tasks.filter(t => t.status === 'resuelta');
  // Las programadas para más adelante tienen su propio apartado
  const dueCount = (status: string) => tasks.filter(t => t.status === status && (!t.scheduled_date || t.scheduled_date <= hotelToday())).length;
  const resolvedMonths = Array.from(new Set(resolvedTasks.map(resolvedMonth).filter(Boolean))).sort().reverse();
  const resolvedTodayCount = resolvedTasks.filter(t => t.resolved_at && hotelDate(Date.parse(t.resolved_at)) === hotelToday()).length;
  const monthLabel = (month: string) => {
    const label = format(new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1, 1), 'MMMM yyyy', { locale: es });
    return label.charAt(0).toUpperCase() + label.slice(1);
  };

  const filteredTasks = tasks.filter(t => {
    const todayStr = hotelToday();

    // Si el filtro seleccionado es "programado", mostramos solo las programadas a futuro que no estén resueltas
    if (filterStatus === 'programado') {
      const isFuture = t.scheduled_date && t.scheduled_date > todayStr;
      if (!isFuture || t.status === 'resuelta') return false;
    } else {
      // Para otros filtros, si la tarea está programada a futuro y no está resuelta, la ocultamos
      const isFuture = t.scheduled_date && t.scheduled_date > todayStr;
      if (isFuture && t.status !== 'resuelta') return false;

      // Status filter normal
      if (t.status !== filterStatus) return false;
    }

    if (filterStatus === 'resuelta' && filterMonth !== 'todos' && resolvedMonth(t) !== filterMonth) return false;
    
    // Type filter
    
    // Search query (matches description or room)
    if (searchQuery.trim()) {
      const q = normalizeText(searchQuery);
      const matchesDesc = normalizeText(t.description).includes(q);
      const matchesRoom = normalizeText(t.room).includes(q);
      if (!matchesDesc && !matchesRoom) return false;
    }
    
    return true;
  });

  const [shownTasks, tasksEnd] = useListInParts(filteredTasks, `${filterStatus}|${filterMonth}|${searchQuery}`);

  const exportToCSV = () => {
    if (tasks.length === 0) return alert("No hay datos para exportar.");
    const headers = ["Fecha", "Estado", "Tipo", "Ubicación", "Reportado por", "Descripción", "Fecha de Resolución"];
    const csv = [
      headers.join(","),
      ...tasks.map(t => [
        safeFormatDate(t.created_at, 'dd/MM/yyyy'),
        t.status,
        t.type,
        csvCell(t.room),
        csvCell(t.reported_by),
        csvCell(t.description),
        t.resolved_at ? safeFormatDate(t.resolved_at, 'dd/MM/yyyy') : '""'
      ].join(","))
    ].join("\n");
    downloadCsv(csv, 'Reporte_Mantenimiento_Completo_Jaroje.csv');
  };

  return (
    <div className="space-y-6 flex flex-col min-h-screen bg-app pb-24">
      {/* Header */}
      <SectionHeader title="Mantenimiento" subtitle="Incidencias y trabajos programados" right={<>
        <IconButton label="Descargar en Excel" onClick={exportToCSV}><Download size={18} /></IconButton>
        <IconButton label="Nueva incidencia" primary onClick={() => openModal()}><Plus size={20} /></IconButton>
      </>} />

      {/* Selector de Vista (Incidencias vs Programado) */}
      <Tabs value={viewMode} onChange={setViewMode} options={[
        { id: 'tasks', label: 'Incidencias', icon: <Wrench size={14} /> },
        { id: 'schedules', label: 'Programado', icon: <CalendarClock size={14} /> },
      ]} />

      {viewMode === 'tasks' ? (
        <>
          <StatusTiles value={filterStatus} onChange={setFilterStatus} options={[
            { id: 'nuevo', label: 'Nuevos', dot: 'bg-rose-500', count: dueCount('nuevo') },
            { id: 'pendiente', label: 'Pendientes', dot: 'bg-amber-500', count: dueCount('pendiente') },
            { id: 'en_proceso', label: 'En proceso', dot: 'bg-orange-500', count: dueCount('en_proceso') },
            { id: 'programado', label: 'Programados', dot: 'bg-indigo-500', count: tasks.filter(t => t.scheduled_date && t.scheduled_date > hotelToday() && t.status !== 'resuelta').length },
            { id: 'resuelta', label: 'Resueltas', dot: 'bg-emerald-500', count: resolvedTasks.length, hint: `${resolvedTodayCount} hoy` },
          ]} />

      {/* Search and Filters Bar */}
      <div className="flex gap-2 items-center">
        <SearchBox value={searchQuery} onChange={setSearchQuery} placeholder="Buscar por descripción o habitación" className="flex-1 min-w-0" />

        {/* Tipo de tarea simplificado: Todos los reportes son para Mantenimiento */}
      </div>

      {filterStatus === 'resuelta' && (
        <div className="flex items-center gap-3">
          <select
            aria-label="Filtrar resueltas por mes"
            value={filterMonth}
            onChange={e => setFilterMonth(e.target.value)}
            className="flex-1 bg-white border border-zinc-200 rounded-2xl px-4 py-2.5 outline-none text-[13px] font-semibold text-zinc-900 shadow-sm cursor-pointer"
          >
            <option value="todos">Todos los meses</option>
            {resolvedMonths.map(month => (
              <option key={month} value={month}>{monthLabel(month)}</option>
            ))}
          </select>
          <span className="text-[12px] font-bold text-zinc-500 shrink-0">{filteredTasks.length} {filteredTasks.length === 1 ? 'tarea' : 'tareas'}</span>
        </div>
      )}

      {/* List */}
      <div className="flex flex-col gap-2.5">
        {isLoading ? (
          <div className="bg-white border border-zinc-200/70 rounded-2xl p-8 text-center"><div className="w-5 h-5 border-2 border-zinc-200 border-t-zinc-600 rounded-full animate-spin mx-auto" /></div>
        ) : filteredTasks.length === 0 ? (
          <div className="bg-white border border-zinc-200/70 rounded-2xl p-8 text-center text-zinc-400 text-[13px] font-medium">No hay tareas en este estado.</div>
        ) : (
          shownTasks.map(task => {
            const cfg = TYPE_CFG[task.type] || TYPE_CFG['otro'];
            const Icon = cfg.icon;
            return (
              <div 
                key={task.id} 
                onClick={() => {
                  if (filterStatus === 'resuelta') {
                    openModal(task);
                  } else {
                    openDetailsModal(task);
                  }
                }}
                className={`bg-white border rounded-2xl p-4 flex flex-col gap-3 shadow-[0_1px_2px_rgba(16,24,40,0.04)] hover:border-zinc-300 transition-colors cursor-pointer group ${
                  task.status === 'resuelta' ? 'border-emerald-400 ring-2 ring-emerald-100' : 'border-zinc-200/70'
                }`}
              >
                <div className="flex gap-4">
                  <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${cfg.bg} ${cfg.text}`}>
                    <Icon size={20} strokeWidth={2.5} />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-start justify-between gap-2 mb-1">
                      <p className="text-[14px] font-bold text-zinc-900 leading-tight group-hover:text-zinc-600 transition-colors whitespace-pre-line">
                        {task.description}
                      </p>
                      {task.status === 'resuelta' && (
                        <span className="shrink-0 inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full">✓ Resuelta</span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="space-y-3 border-t border-zinc-100/60 pt-3">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-[11px] font-bold px-2 py-0.5 rounded-md bg-zinc-100 text-zinc-700">
                      {/^\d/.test(task.room) ? `Hab. ${task.room}` : task.room}
                    </span>
                    <span className="text-[11px] font-medium text-zinc-400">
                      {safeFormatDate(task.created_at, 'd MMM', { locale: es })}
                    </span>
                    {task.scheduled_date && (
                      <span className="text-[11px] font-bold text-indigo-600 bg-indigo-50 px-1.5 py-0.5 rounded-md border border-indigo-100 flex items-center gap-0.5">
                        📅 Inicia: {safeFormatDate(task.scheduled_date + 'T12:00:00', 'd MMM yyyy', { locale: es })}
                      </span>
                    )}
                    {(task.photo_url || task.image_base64) && (
                      <span className="text-[11px] font-bold text-blue-600 bg-blue-50 px-1.5 py-0.5 rounded-md border border-blue-100 flex items-center gap-0.5">
                        📷 Foto
                      </span>
                    )}
                    {task.resolution_photo_url && (
                      <span className="text-[11px] font-bold text-emerald-600 bg-emerald-50 px-1.5 py-0.5 rounded-md border border-emerald-100 flex items-center gap-0.5">
                        ✅ Evidencia
                      </span>
                    )}
                  </div>
                  
                  <TaskActions filter={filterStatus} scheduledDate={task.scheduled_date} onStatus={status => handleUpdateStatus(task.id, status)}
                    onReprogram={date => handleReprogramTask(task.id, date)} onFinish={() => handleOpenResolutionModal(task)} />
                </div>
              </div>
            );
          })
        )}
        {tasksEnd}
      </div>
    </>
  ) : (
      <SchedulesPanel data={scheduled} />
    )}

      {/* Edit/Create Modal */}
      {showModal && (
        <div className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center bg-zinc-900/40 p-4 animate-in fade-in duration-200">
          <div className="bg-white w-full max-w-md rounded-[32px] p-6 shadow-2xl animate-in slide-in-from-bottom-8 duration-300 max-h-[90vh] overflow-y-auto">
            <div className="flex justify-between items-center mb-6">
              <h3 className="text-xl font-bold text-zinc-900">
                {editingTask ? 'Editar Tarea' : 'Nueva Tarea'}
              </h3>
              <button onClick={() => setShowModal(false)} className="w-8 h-8 flex items-center justify-center bg-zinc-100 rounded-full text-zinc-500">
                <X size={16} strokeWidth={3} />
              </button>
            </div>
            
            <form onSubmit={handleSaveDirect} className="space-y-4">
              <div>
                <label className="block text-[12px] font-bold text-zinc-500 uppercase tracking-wider mb-2">Descripción de la Tarea</label>
                <textarea 
                  required rows={3}
                  value={formDesc} onChange={e => setFormDesc(e.target.value)}
                  className="w-full bg-zinc-50 border border-zinc-200 rounded-2xl px-4 py-3 outline-none text-[15px] focus:ring-2 focus:ring-zinc-900/10 resize-none font-medium text-zinc-900"
                  placeholder="Ej. Cambiar filtro de aire..."
                />
              </div>

              {!editingTask && (
                <div>
                  <label className="block text-[12px] font-bold text-zinc-500 uppercase tracking-wider mb-2">Foto de la Incidencia (Opcional)</label>
                  <input 
                    ref={fileCameraInputRef}
                    type="file"
                    accept="image/*"
                    capture="environment"
                    onChange={e => setPhotoFile(e.target.files ? e.target.files[0] : null)}
                    className="hidden"
                  />
                  <input 
                    ref={fileGalleryInputRef}
                    type="file"
                    accept="image/*,application/pdf"
                    onChange={e => setPhotoFile(e.target.files ? e.target.files[0] : null)}
                    className="hidden"
                  />
                  <div className="flex gap-2">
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
                    {photoFile && (
                      <button
                        type="button"
                        onClick={() => setPhotoFile(null)}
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
              )}

              {getTaskImages(editingTask).length > 0 && (
                <div>
                  <label className="block text-[12px] font-bold text-zinc-500 uppercase tracking-wider mb-2">Foto Original</label>
                  <div className="grid grid-cols-2 gap-2">
                    {getTaskImages(editingTask).map((srcUrl, idx) => {
                      const isBase64 = srcUrl.startsWith('data:');
                      return (
                        <a 
                          key={idx}
                          href={isBase64 ? undefined : srcUrl} 
                          target="_blank" 
                          rel="noreferrer" 
                          className={isBase64 ? '' : 'cursor-pointer'}
                        >
                          <img 
                            src={srcUrl} 
                            alt={`Incidencia ${idx + 1}`} 
                            className="w-full h-24 object-cover rounded-xl border border-zinc-200" 
                            loading="lazy"
                            decoding="async"
                          />
                        </a>
                      );
                    })}
                  </div>
                </div>
              )}

              {editingTask ? (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[12px] font-bold text-zinc-500 uppercase tracking-wider mb-2">Ubicación</label>
                    <LocationSelect value={formRoom} onChange={setFormRoom} />
                  </div>
                  <div>
                    <label className="block text-[12px] font-bold text-zinc-500 uppercase tracking-wider mb-2">Estado</label>
                    <select 
                      value={formStatus} onChange={e => {
                        if (e.target.value === 'resuelta') {
                          setShowModal(false);
                          handleOpenResolutionModal(editingTask);
                        } else {
                          setFormStatus(e.target.value);
                        }
                      }}
                      className="w-full bg-zinc-50 border border-zinc-200 rounded-xl px-4 py-3 outline-none text-[15px] font-bold text-zinc-900 focus:ring-2 focus:ring-zinc-900/10"
                    >
                      <option value="nuevo">Nuevo</option>
                      <option value="pendiente">Pendiente</option>
                      <option value="en_proceso">En Proceso</option>
                      <option value="resuelta">Resuelta</option>
                    </select>
                  </div>
                </div>
              ) : (
                <div>
                  <label className="block text-[12px] font-bold text-zinc-500 uppercase tracking-wider mb-2">Ubicación</label>
                  <LocationSelect value={formRoom} onChange={setFormRoom} />
                </div>
              )}

              <div>
                <label className="block text-[12px] font-bold text-zinc-500 uppercase tracking-wider mb-2">Fecha de Inicio Programada (Opcional)</label>
                <input 
                  type="date"
                  value={formScheduledDate}
                  onChange={e => setFormScheduledDate(e.target.value)}
                  className="w-full bg-zinc-50 border border-zinc-200 rounded-xl px-4 py-3 outline-none text-[14px] font-bold text-zinc-900 focus:ring-2 focus:ring-zinc-900/10"
                />
              </div>

              {editingTask && formStatus === 'resuelta' && (
                <div className="bg-emerald-50/50 border border-emerald-100 p-4 rounded-2xl animate-in fade-in slide-in-from-top-2">
                  <label className="block text-[12px] font-bold text-emerald-700 uppercase tracking-wider mb-2">Foto de Resolución (Opcional)</label>
                  {editingTask?.resolution_photo_url ? (
                    <a href={editingTask.resolution_photo_url} target="_blank" rel="noreferrer">
                      <img src={editingTask.resolution_photo_url} alt="Resolución" className="w-full h-32 object-cover rounded-xl border border-emerald-200 mb-2" />
                    </a>
                  ) : null}
                  <input 
                    ref={editResolutionCameraFileInputRef}
                    type="file"
                    accept="image/*"
                    capture="environment"
                    onChange={e => setResolutionPhotoFile(e.target.files ? e.target.files[0] : null)}
                    className="hidden"
                  />
                  <input 
                    ref={editResolutionGalleryFileInputRef}
                    type="file"
                    accept="image/*,application/pdf"
                    onChange={e => setResolutionPhotoFile(e.target.files ? e.target.files[0] : null)}
                    className="hidden"
                  />
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => editResolutionCameraFileInputRef.current?.click()}
                      className="flex-1 py-3 px-4 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-2xl active:scale-95 transition-all text-center text-[12px] flex items-center justify-center gap-1.5 cursor-pointer shadow-sm"
                    >
                      <Camera size={15} />
                      <span>Cámara 📸</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => editResolutionGalleryFileInputRef.current?.click()}
                      className="flex-1 py-3 px-4 bg-white border border-zinc-200 text-zinc-800 font-bold rounded-2xl hover:bg-zinc-50 active:scale-95 transition-all text-center text-[12px] flex items-center justify-center gap-1.5 cursor-pointer shadow-sm"
                    >
                      <Upload size={15} className="text-zinc-500" />
                      <span>Cargar de Galería 📁</span>
                    </button>
                    {resolutionPhotoFile && (
                      <button
                        type="button"
                        onClick={() => setResolutionPhotoFile(null)}
                        className="px-4 bg-rose-50 text-rose-600 hover:bg-rose-100 rounded-2xl transition-colors font-bold text-[12px] border border-rose-200"
                      >
                        Eliminar
                      </button>
                    )}
                  </div>
                  {resolutionPhotoFile && (
                    <p className="text-[12px] text-zinc-500 mt-2 font-medium bg-zinc-50 border border-zinc-200/50 p-2.5 rounded-xl truncate">
                      ✓ Seleccionado: <span className="font-bold text-zinc-800">{resolutionPhotoFile.name}</span>
                    </p>
                  )}
                  <p className="text-[11px] text-emerald-600 mt-2 font-medium">Puedes adjuntar una foto como evidencia del cierre (opcional).</p>
                </div>
              )}

              <div className="pt-4 flex gap-2">
                {editingTask && (
                  <button 
                    type="button" 
                    onClick={handleDelete}
                    disabled={isSaving}
                    className="w-14 shrink-0 bg-rose-50 text-rose-600 hover:bg-rose-100 flex items-center justify-center rounded-xl transition-colors disabled:opacity-50 border border-rose-200"
                  >
                    <Trash2 size={20} strokeWidth={2.5} />
                  </button>
                )}
                <button 
                  type="submit" 
                  disabled={isSaving}
                  className="flex-1 py-4 bg-zinc-900 hover:bg-zinc-800 text-white font-bold rounded-xl transition-colors disabled:opacity-50 shadow-lg text-[15px]"
                >
                  {isSaving ? 'Guardando...' : (editingTask ? 'Actualizar Tarea' : 'Crear Tarea')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Mandatory Resolution / Closing Comments Modal */}
      {showResolutionModal && resolvingTask && (
        <div className="fixed inset-0 z-[110] flex items-end sm:items-center justify-center bg-zinc-900/40 p-4 animate-in fade-in duration-200">
          <div className="bg-white w-full max-w-md rounded-[32px] p-6 shadow-2xl animate-in slide-in-from-bottom-8 duration-300 max-h-[90vh] overflow-y-auto border border-zinc-100">
            <div className="flex justify-between items-center mb-6">
              <h3 className="text-xl font-bold text-zinc-900 flex items-center gap-2">
                <CheckCircle2 className="text-emerald-600" size={24} />
                Finalizar Incidencia
              </h3>
              <button onClick={() => setShowResolutionModal(false)} className="w-8 h-8 flex items-center justify-center bg-zinc-100 rounded-full text-zinc-500">
                <X size={16} strokeWidth={3} />
              </button>
            </div>

            <div className="mb-4 bg-zinc-50 p-4 rounded-2xl border border-zinc-100">
              <p className="text-[11px] font-bold text-zinc-400 uppercase tracking-wider mb-1">Tarea original</p>
              <p className="text-[14px] font-medium text-zinc-800 whitespace-pre-line">{resolvingTask.description}</p>
              <div className="flex items-center gap-2 mt-2 pt-2 border-t border-zinc-200/50">
                <span className="text-[11px] font-black uppercase bg-white px-2 py-0.5 rounded-md border border-zinc-200 text-zinc-600">
                  Ubicación: {resolvingTask.room}
                </span>
              </div>
            </div>

            <form onSubmit={handleResolveSubmit} className="space-y-4">
              <div>
                <label className="block text-[12px] font-bold text-zinc-500 uppercase tracking-wider mb-2">
                  Detalles de la Resolución <span className="text-rose-500">*</span>
                </label>
                <textarea
                  required
                  rows={3}
                  value={resolveComments}
                  onChange={e => setResolveComments(e.target.value)}
                  className="w-full bg-zinc-50 border border-zinc-200 rounded-2xl px-4 py-3 outline-none text-[15px] focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 resize-none font-medium text-zinc-900"
                  placeholder="Ej. Se cambió el empaque de la válvula y se verificó que no tuviera fugas..."
                />
              </div>

              <div>
                <label className="block text-[12px] font-bold text-zinc-500 uppercase tracking-wider mb-2">
                  Foto de la Resolución (Opcional)
                </label>
                <input
                  ref={resolutionCameraFileInputRef}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  onChange={e => setResolvePhotoFile(e.target.files ? e.target.files[0] : null)}
                  className="hidden"
                />
                <input
                  ref={resolutionGalleryFileInputRef}
                  type="file"
                  accept="image/*,application/pdf"
                  onChange={e => setResolvePhotoFile(e.target.files ? e.target.files[0] : null)}
                  className="hidden"
                />
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => resolutionCameraFileInputRef.current?.click()}
                    className="flex-1 py-3 px-4 bg-emerald-600 text-white font-bold rounded-2xl hover:bg-emerald-700 active:scale-95 transition-all text-center text-[12px] flex items-center justify-center gap-1.5 cursor-pointer shadow-sm"
                  >
                    <Camera size={15} />
                    <span>Cámara 📸</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => resolutionGalleryFileInputRef.current?.click()}
                    className="flex-1 py-3 px-4 bg-white border border-zinc-200 text-zinc-800 font-bold rounded-2xl hover:bg-zinc-50 active:scale-95 transition-all text-center text-[12px] flex items-center justify-center gap-1.5 cursor-pointer shadow-sm"
                  >
                    <Upload size={15} className="text-zinc-500" />
                    <span>Cargar de Galería 📁</span>
                  </button>
                  {resolvePhotoFile && (
                    <button
                      type="button"
                      onClick={() => setResolvePhotoFile(null)}
                      className="px-4 bg-rose-50 text-rose-600 hover:bg-rose-100 rounded-2xl transition-colors font-bold text-[12px] border border-rose-200"
                    >
                      Eliminar
                    </button>
                  )}
                </div>
                {resolvePhotoFile && (
                  <p className="text-[12px] text-zinc-500 mt-2 font-medium bg-zinc-50 border border-zinc-200/50 p-2.5 rounded-xl truncate">
                    ✓ Seleccionado: <span className="font-bold text-zinc-800">{resolvePhotoFile.name}</span>
                  </p>
                )}
                <p className="text-[11px] text-zinc-400 mt-2 font-medium">Puedes adjuntar una foto del trabajo terminado.</p>
              </div>

              <div className="pt-4 flex gap-2">
                <button
                  type="button"
                  onClick={() => setShowResolutionModal(false)}
                  className="flex-1 py-4 bg-zinc-100 hover:bg-zinc-200 text-zinc-700 font-bold rounded-xl transition-colors border border-zinc-200 text-[15px]"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  className="flex-1 py-4 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl transition-colors disabled:opacity-50 shadow-lg text-[15px] flex items-center justify-center gap-1.5"
                >
                  {isSaving ? 'Guardando...' : 'Cerrar Incidencia'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* Read-Only Details Task Sheet Modal */}
      {showDetailsModal && selectedTaskForDetails && (
        <div className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center bg-zinc-900/40 p-4 animate-in fade-in duration-200" onClick={() => setShowDetailsModal(false)}>
          <div className="bg-white w-full max-w-md rounded-[32px] p-6 shadow-2xl animate-in slide-in-from-bottom-8 duration-300 max-h-[90vh] overflow-y-auto border border-zinc-100 space-y-6" onClick={(e) => e.stopPropagation()}>
            <div className="flex justify-between items-center pb-3 border-b border-zinc-100">
              <h3 className="text-lg font-bold text-zinc-900">Detalles de la Tarea</h3>
              <button 
                onClick={() => setShowDetailsModal(false)} 
                className="w-8 h-8 flex items-center justify-center bg-zinc-100 rounded-full text-zinc-500 hover:bg-zinc-200 transition-colors"
              >
                <X size={16} strokeWidth={3} />
              </button>
            </div>

            <div className="space-y-4">
              {/* Ubicación y Estado */}
              <div className="flex justify-between items-center bg-zinc-50 p-4 rounded-2xl border border-zinc-200/50">
                <div>
                  <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest block">Ubicación</span>
                  <span className="text-[15px] font-extrabold text-zinc-800">{selectedTaskForDetails.room}</span>
                </div>
                <div className="text-right">
                  <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest block">Estado Actual</span>
                  <span className={`text-[11px] font-bold uppercase px-2.5 py-1 rounded mt-1 inline-block ${
                    selectedTaskForDetails.status === 'nuevo' ? 'bg-blue-50 text-blue-600 border border-blue-100' :
                    selectedTaskForDetails.status === 'pendiente' ? 'bg-amber-50 text-amber-600 border border-amber-100' :
                    selectedTaskForDetails.status === 'en_proceso' ? 'bg-purple-50 text-purple-600 border border-purple-100' :
                    'bg-emerald-50 text-emerald-600 border border-emerald-100'
                  }`}>
                    {selectedTaskForDetails.status === 'nuevo' ? 'Nuevo Reporte' :
                     selectedTaskForDetails.status === 'pendiente' ? 'Pendiente' :
                     selectedTaskForDetails.status === 'en_proceso' ? 'En Proceso' : 'Resuelto'}
                  </span>
                </div>
              </div>

              {/* Descripción */}
              <div className="space-y-1">
                <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest block">Descripción del Daño</span>
                <p className="text-[14px] text-zinc-800 font-medium whitespace-pre-line bg-zinc-50/50 p-4 border border-zinc-200/40 rounded-2xl leading-relaxed text-zinc-800">
                  {selectedTaskForDetails.description}
                </p>
              </div>

              {/* Información de Registro */}
              <div className="grid grid-cols-2 gap-4 text-[12px] border-t border-zinc-100 pt-4">
                <div>
                  <span className="text-zinc-500 font-semibold block text-[10px] uppercase">Reportado por</span>
                  <span className="font-bold text-zinc-700">{selectedTaskForDetails.reported_by}</span>
                </div>
                <div>
                  <span className="text-zinc-500 font-semibold block text-[10px] uppercase">Fecha de reporte</span>
                  <span className="font-bold text-zinc-700">
                    {safeFormatDate(selectedTaskForDetails.created_at, 'dd/MM/yyyy HH:mm', { locale: es })}
                  </span>
                </div>
              </div>

              {/* Foto si existe */}
              {getTaskImages(selectedTaskForDetails).length > 0 && (
                <div className="space-y-2 pt-2">
                  <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest block">Evidencia Fotográfica</span>
                  <div className="grid grid-cols-1 gap-3">
                    {getTaskImages(selectedTaskForDetails).map((srcUrl, idx) => {
                      return (
                        <div 
                          key={idx}
                          onClick={() => setZoomImage(srcUrl)}
                          className="block overflow-hidden rounded-2xl border border-zinc-200 cursor-zoom-in-95 hover:brightness-95 transition-all bg-zinc-50"
                        >
                          <img 
                            src={srcUrl} 
                            alt={`Evidencia ${idx + 1}`} 
                            className="w-full h-48 object-cover"
                          />
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* Botones de acción del flujo estrictos */}
            <div className="pt-4 border-t border-zinc-100 flex flex-col gap-2">
              {selectedTaskForDetails.status === 'nuevo' && (
                <button
                  onClick={async () => {
                    await handleUpdateStatus(selectedTaskForDetails.id, 'pendiente');
                    setShowDetailsModal(false);
                  }}
                  className="w-full py-4 bg-zinc-900 hover:bg-zinc-800 text-white font-bold rounded-xl transition-all shadow-lg text-[14px] flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <span>Revisar y Validar Tarea ✓</span>
                </button>
              )}

              {selectedTaskForDetails.status === 'pendiente' && (
                <button
                  onClick={async () => {
                    await handleUpdateStatus(selectedTaskForDetails.id, 'en_proceso');
                    setShowDetailsModal(false);
                  }}
                  className="w-full py-4 bg-amber-500 hover:bg-amber-600 text-white font-bold rounded-xl transition-all shadow-lg text-[14px] flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <span>Iniciar Trabajo Activo ⚡</span>
                </button>
              )}

              {selectedTaskForDetails.status === 'en_proceso' && (
                <div className="flex gap-2.5">
                  <button
                    onClick={async () => {
                      await handleUpdateStatus(selectedTaskForDetails.id, 'pendiente');
                      setShowDetailsModal(false);
                    }}
                    className="flex-1 py-4 bg-zinc-100 hover:bg-zinc-200 text-zinc-700 font-bold rounded-xl transition-all border border-zinc-200 text-[14px] flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <span>Pausar / Regresar ↩</span>
                  </button>
                  <button
                    onClick={() => {
                      setShowDetailsModal(false);
                      handleOpenResolutionModal(selectedTaskForDetails);
                    }}
                    className="flex-1 py-4 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl transition-all shadow-lg text-[14px] flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <span>Terminar y Cerrar ✅</span>
                  </button>
                </div>
              )}

              {(role === 'admin' || role === 'staff_mantenimiento') && (
                <div className="flex gap-2.5 mt-2 pt-2 border-t border-zinc-100">
                  <button
                    onClick={() => {
                      setShowDetailsModal(false);
                      openModal(selectedTaskForDetails);
                    }}
                    className="flex-1 py-3 bg-blue-50 hover:bg-blue-100 text-blue-700 font-bold rounded-xl transition-all border border-blue-200 text-[13px] flex items-center justify-center gap-1.5 cursor-pointer shadow-sm"
                  >
                    Editar ✏️
                  </button>
                  <button
                    onClick={() => handleDeleteTask(selectedTaskForDetails)}
                    className="flex-1 py-3 bg-rose-50 hover:bg-rose-100 text-rose-700 font-bold rounded-xl transition-all border border-rose-200 text-[13px] flex items-center justify-center gap-1.5 cursor-pointer shadow-sm"
                  >
                    Eliminar 🗑️
                  </button>
                </div>
              )}

              <button
                onClick={() => setShowDetailsModal(false)}
                className="w-full py-3.5 bg-zinc-100 hover:bg-zinc-200 text-zinc-500 font-bold rounded-xl transition-colors text-[13px] cursor-pointer"
              >
                Volver a la Lista
              </button>
            </div>
          </div>
        </div>
      )}
      
      {/* Modal Zoom de Evidencia Fotográfica */}
      {zoomImage && (
        <div 
          className="fixed inset-0 z-[99999] flex items-center justify-center bg-black/90 p-4 animate-in fade-in duration-200"
          onClick={() => setZoomImage(null)}
        >
          <button 
            onClick={() => setZoomImage(null)} 
            className="absolute top-6 right-6 w-12 h-12 bg-white/10 hover:bg-white/20 active:scale-95 text-white flex items-center justify-center rounded-full transition-all cursor-pointer z-50 shadow-md"
          >
            <X size={24} strokeWidth={2.5} />
          </button>
          <img 
            src={zoomImage} 
            alt="Detalle Evidencia" 
            className="max-w-full max-h-[85vh] object-contain rounded-2xl animate-in zoom-in-95 duration-250 select-none shadow-2xl"
            onClick={e => e.stopPropagation()}
          />
        </div>
      )}
    </div>
  );
}
