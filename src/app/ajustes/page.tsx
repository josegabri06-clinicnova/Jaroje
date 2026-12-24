"use client";

import { useState, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
// @ts-ignore
import { startRegistration } from '@simplewebauthn/browser';
import {
  Hotel, Shield, ChevronRight, ChevronUp, ChevronDown,
  Star, Key, X, Check, Eye, EyeOff, LogOut,
  Users, Plus, Trash2, Edit2, Database, Sparkles, History, AlertTriangle, CheckCircle2, Download, Wrench,
  TrendingUp, RotateCcw, Bell, ExternalLink, UserCheck, UploadCloud, Landmark,
  Activity, Clock, Cpu, Zap, RefreshCw
} from 'lucide-react';
import { RECEPTION_WA_GROUP_URL, MAINTENANCE_WA_GROUP_URL } from '@/lib/checkin-summary';
import { changePin, logout } from '@/lib/auth';
import { createDbClient } from '@/lib/db-client';
import RatesSyncCard from './RatesSyncCard';
import AccesoExcel from './AccesoExcel';
import { format, subDays, isBefore } from 'date-fns';
import { es } from 'date-fns/locale';
import { csvCell } from '@/lib/csv';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { sendJson } from '@/lib/send-json';
import { AccountsManager } from '@/components/AccountsManager';
import type { Account } from '@/lib/accounts';
import { SearchBox } from '@/components/ui/SearchBox';
import { downloadCsv, downloadFile } from '@/lib/download';

// Base de datos a través de la pasarela del servidor (/api/db): requiere sesión y no usa la clave pública de Supabase
const supabase = createDbClient();

type PinTarget = 'admin' | 'staff_limpieza' | 'staff_mantenimiento' | 'staff_inventario' | 'recepcion' | null;

interface Employee {
  employee_num: string;
  full_name: string;
  department: 'recepcion' | 'limpieza' | 'mantenimiento';
}

const TRANSFER_ACCOUNTS_LIST = [
  {
    id: 'santander',
    bank: 'SANTANDER',
    holder: 'Laura Isabel Corral Dovalina',
    clabe: '014060606283511403',
    account: '60628351140',
    currency: 'MXN',
    badge: 'Cuenta principal recomendada para depósitos y transferencias SPEI'
  },
  {
    id: 'banamex',
    bank: 'BANAMEX',
    holder: 'Rolando Diaz Ceballos',
    clabe: '002634700420022141',
    account: '70042002214',
    currency: 'MXN',
    badge: 'Transferencias nacionales SPEI Banamex'
  },
  {
    id: 'hsbc',
    bank: 'HSBC',
    holder: 'Rolando Diaz Ceballos',
    clabe: '021634063945799923',
    account: '6394579992',
    currency: 'MXN',
    badge: 'Transferencias nacionales SPEI HSBC'
  },
  {
    id: 'wise',
    bank: 'WISE USD',
    holder: 'Rolando Diaz Ceballos',
    url: 'https://wise.com/pay/me/rolandod148',
    currency: 'USD',
    badge: 'Recomendada para huéspedes extranjeros en dólares americanos (USD)'
  },
  {
    id: 'paypal',
    bank: 'PAYPAL USD',
    holder: 'Live Huatulco',
    url: 'https://www.paypal.me/livehuatulco',
    currency: 'USD',
    badge: 'Cobros PayPal con tarjeta de crédito/débito en dólares (+5% comisión)'
  }
];

interface CollapsibleSectionProps {
  id: string;
  icon: React.ReactNode;
  title: string;
  isOpen: boolean;
  onToggle: () => void;
  children: React.ReactNode;
  headerAddon?: React.ReactNode;
}

const CollapsibleSection = ({
  id,
  icon,
  title,
  isOpen,
  onToggle,
  children,
  headerAddon
}: CollapsibleSectionProps) => (
  <div id={`section-${id}`} className="border border-zinc-200/80 rounded-2xl bg-white shadow-[0_2px_8px_rgba(0,0,0,0.03)] overflow-hidden mb-3">
    <div 
      onClick={onToggle}
      className="flex items-center justify-between gap-3 p-4 cursor-pointer hover:bg-zinc-50/50 select-none"
    >
      <div className="flex items-center gap-3 min-w-0">
        <div className="w-9 h-9 bg-indigo-50 rounded-xl flex items-center justify-center text-brand shrink-0">
          {icon}
        </div>
        <h2 className="text-[15px] font-bold text-zinc-900 leading-tight">
          {title}
        </h2>
      </div>
      <div className="flex items-center gap-1 shrink-0" onClick={e => e.stopPropagation()}>
        {headerAddon}
        <button onClick={onToggle} aria-label={`${isOpen ? 'Cerrar' : 'Abrir'} ${title}`} aria-expanded={isOpen} className="p-1.5 rounded-lg hover:bg-zinc-200 text-zinc-400 hover:text-zinc-600 transition-colors cursor-pointer">
          {isOpen ? <ChevronUp size={16} strokeWidth={2.5} /> : <ChevronDown size={16} strokeWidth={2.5} />}
        </button>
      </div>
    </div>
    
    {isOpen && (
      <div className="border-t border-zinc-200 p-4 bg-white animate-in fade-in duration-200">
        {children}
      </div>
    )}
  </div>
);

const Row = ({ label, value, onPress }: { label: string; value?: string; onPress?: () => void }) => (
  <div onClick={onPress} className={`flex items-center justify-between py-3.5 border-b border-zinc-100 last:border-none ${onPress ? 'cursor-pointer active:bg-zinc-50' : ''}`}>
    <span className="text-[15px] font-medium text-zinc-800">{label}</span>
    <div className="flex items-center gap-2">
      {value && <span className="text-[13px] font-medium text-zinc-400">{value}</span>}
      {onPress && <ChevronRight size={16} className="text-zinc-300" strokeWidth={2.5} />}
    </div>
  </div>
);

export default function AjustesPage() {
  const router = useRouter();

  // Collapsible sections state
  const [expandedSections, setExpandedSections] = useState<Record<string, boolean>>({
    perfil: false,
    seguridad: false,
    whatsapp: false,
    crons: false,
    portal_pagos: false,
    contable: false,
    tarifas: false,
    empleados: false,
    depuracion: false,
  });

  const [defaultTransferAccount, setDefaultTransferAccount] = useState<'santander' | 'banamex' | 'hsbc' | 'wise' | 'paypal'>('santander');
  const [savingTransferAccount, setSavingTransferAccount] = useState(false);

  const [disableAutoWA, setDisableAutoWA] = useState(false);
  const [savingAutoWA, setSavingAutoWA] = useState(false);
  const [adminNotificationPhone, setAdminNotificationPhone] = useState('');
  const [savingAdminNotificationPhone, setSavingAdminNotificationPhone] = useState(false);
  const [receptionWaGroupUrl, setReceptionWaGroupUrl] = useState(RECEPTION_WA_GROUP_URL);
  const [savingReceptionWaGroupUrl, setSavingReceptionWaGroupUrl] = useState(false);
  const [maintenanceWaGroupUrl, setMaintenanceWaGroupUrl] = useState(MAINTENANCE_WA_GROUP_URL);
  const [savingMaintenanceWaGroupUrl, setSavingMaintenanceWaGroupUrl] = useState(false);

  // Personal contacts exclusion states
  const [personalContacts, setPersonalContacts] = useState<any[]>([]);
  const [contactSearch, setContactSearch] = useState('');
  const [newContactName, setNewContactName] = useState('');
  const [newContactPhone, setNewContactPhone] = useState('');
  const [isSavingContact, setIsSavingContact] = useState(false);
  const [isImportingContacts, setIsImportingContacts] = useState(false);
  const contactFileInputRef = useRef<HTMLInputElement>(null);

  const toggleSection = (section: string) => {
    setExpandedSections(prev => ({
      ...prev,
      [section]: !prev[section]
    }));
  };

  // Depuración states
  const [depurarTab, setDepurarTab] = useState<'logs' | 'tasks'>('logs');
  const [depurarLogs, setDepurarLogs] = useState<any[]>([]);
  const [depurarTasks, setDepurarTasks] = useState<any[]>([]);
  const [isLoadingDepurar, setIsLoadingDepurar] = useState(false);
  const [depurarSelectedIds, setDepurarSelectedIds] = useState<Set<string>>(new Set());
  const [showPurgeConfirmModal, setShowPurgeConfirmModal] = useState(false);
  const [purgeBackedUpConfirmed, setPurgeBackedUpConfirmed] = useState(false);
  const [isPurging, setIsPurging] = useState(false);
  const [toastMessage, setToastMessage] = useState('');

  // Cierra las sesiones abiertas de todos los roles menos Finanzas (se ven obligados a volver a poner su PIN)
  const closeStaffSessions = async () => {
    if (!window.confirm('Se cerrará la sesión de Recepción, Limpieza, Mantenimiento e Inventario en todos los dispositivos. Tendrán que volver a poner su PIN. ¿Continuar?')) return;
    try {
      const res = await sendJson('/api/auth/revoke-sessions', { role: 'todos' });
      setToastMessage(res.ok ? '✓ Sesiones cerradas. Tendrán que entrar de nuevo con su PIN.' : '⚠️ No se pudieron cerrar las sesiones.');
    } catch {
      setToastMessage('⚠️ No se pudieron cerrar las sesiones.');
    }
    setTimeout(() => setToastMessage(''), 3500);
  };

  // Crons & Automations state
  const [cronStatus, setCronStatus] = useState<any>(null);
  const [loadingCronStatus, setLoadingCronStatus] = useState(false);
  const [cronLogsModal, setCronLogsModal] = useState<'whatsapp' | 'ota' | null>(null);

  const fetchCronStatus = async () => {
    try {
      setLoadingCronStatus(true);
      const res = await fetch('/api/settings/cron-status');
      if (res.ok) {
        const data = await res.json();
        if (data.success) {
          setCronStatus(data);
        }
      }
    } catch (e) {
      console.error('Error fetching cron status:', e);
    } finally {
      setLoadingCronStatus(false);
    }
  };

  const formatRelativeTime = (isoString?: string) => {
    if (!isoString) return 'Sin registros';
    try {
      const d = new Date(isoString);
      const diffMs = Date.now() - d.getTime();
      const diffMins = Math.floor(diffMs / 60000);
      if (diffMins < 1) return 'Hace unos segundos';
      if (diffMins < 60) return `Hace ${diffMins} min`;
      const diffHours = Math.floor(diffMins / 60);
      if (diffHours < 24) return `Hace ${diffHours}h ${diffMins % 60}m`;
      const diffDays = Math.floor(diffHours / 24);
      return `Hace ${diffDays}d (${d.toLocaleDateString('es-MX', { day: '2-digit', month: 'short' })})`;
    } catch {
      return isoString;
    }
  };

  const formatTemplateBadge = (templateName: string) => {
    const map: Record<string, { label: string; color: string }> = {
      bienvenida_hotel_jaroje: { label: 'Bienvenida', color: 'bg-emerald-100 text-emerald-800 border-emerald-200' },
      recordatorio_checkin_jaroje: { label: 'Recordatorio', color: 'bg-blue-100 text-blue-800 border-blue-200' },
      salida_huesped_jaroje: { label: 'Check-out / Despedida', color: 'bg-purple-100 text-purple-800 border-purple-200' },
      instrucciones_llegada_jaroje: { label: 'Instrucciones', color: 'bg-amber-100 text-amber-800 border-amber-200' },
      aviso_limpieza_jaroje: { label: 'Limpieza', color: 'bg-cyan-100 text-cyan-800 border-cyan-200' },
      default: { label: templateName || 'Plantilla', color: 'bg-zinc-100 text-zinc-700 border-zinc-200' }
    };
    return map[templateName] || map.default;
  };

  // PIN states
  const [pinModal, setPinModal]     = useState<PinTarget>(null);
  const [newPin, setNewPin]         = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [showPins, setShowPins]     = useState(false);
  const [pinError, setPinError]     = useState('');
  const [pinSuccess, setPinSuccess] = useState('');

  // Employees CRUD states
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [isLoadingEmployees, setIsLoadingEmployees] = useState(true);
  const [showEmployeeModal, setShowEmployeeModal] = useState(false);
  const [editingEmployee, setEditingEmployee] = useState<Employee | null>(null);
  
  // Employees Form states
  const [formEmployeeNum, setFormEmployeeNum] = useState('');
  const [formEmployeeName, setFormEmployeeName] = useState('');
  const [formEmployeeDept, setFormEmployeeDept] = useState<'recepcion' | 'limpieza' | 'mantenimiento'>('recepcion');
  const [isSavingEmployee, setIsSavingEmployee] = useState(false);

  // Cuentas states
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [showAccounts, setShowAccounts] = useState(false);

  // Load pins and employees on mount
  const fetchEmployees = async () => {
    setIsLoadingEmployees(true);
    try {
      const res = await fetch('/api/employees');
      if (res.ok) {
        const body = await res.json();
        if (body.success && Array.isArray(body.data)) {
          setEmployees(body.data);
          // Keep local mirror updated
          localStorage.setItem('jaroje_official_employees', JSON.stringify(body.data));
        }
      }
    } catch (e) {
      console.error('Error fetching employees:', e);
    } finally {
      setIsLoadingEmployees(false);
    }
  };

  const fetchAccounts = async () => {
    try {
      const { data, error } = await supabase
        .from('accounts')
        .select('*')
        .order('sort_index', { ascending: true })
        .order('name', { ascending: true });
      if (!error && data) {
        setAccounts(data);
      }
    } catch (e) {
      console.error("Error fetching accounts:", e);
    }
  };

  const fetchDepurarData = async () => {
    setIsLoadingDepurar(true);
    try {
      const [logsRes, tasksRes] = await Promise.all([
        fetch('/api/employee-logs'),
        fetch('/api/tasks?status=resuelta')
      ]);

      const logsJson = await logsRes.json();
      const tasksJson = await tasksRes.json();

      if (logsJson.success) setDepurarLogs(logsJson.data || []);
      if (tasksJson.success) {
        setDepurarTasks((tasksJson.data || []).filter((t: any) => t.status === 'resuelta'));
      }
    } catch (e) {
      console.error("Error al cargar datos históricos para limpieza:", e);
    } finally {
      setIsLoadingDepurar(false);
      setDepurarSelectedIds(new Set());
    }
  };

  useEffect(() => {
    if (expandedSections.depuracion) {
      fetchDepurarData();
    }
  }, [expandedSections.depuracion]);

  useEffect(() => {
    if (expandedSections.crons) {
      fetchCronStatus();
    }
  }, [expandedSections.crons]);

  const activeDepurarData = depurarTab === 'logs' ? depurarLogs : depurarTasks;

  const handleToggleDepurarRow = (id: string) => {
    const next = new Set(depurarSelectedIds);
    if (next.has(id)) {
      next.delete(id);
    } else {
      next.add(id);
    }
    setDepurarSelectedIds(next);
  };

  const handleToggleDepurarAll = () => {
    if (depurarSelectedIds.size === activeDepurarData.length) {
      setDepurarSelectedIds(new Set());
    } else {
      setDepurarSelectedIds(new Set(activeDepurarData.map(item => String(item.id))));
    }
  };

  const handleDepurarQuickSelect = (days: number) => {
    const cutoffDate = subDays(new Date(), days);
    const matched = activeDepurarData.filter(item => {
      const itemDate = new Date(item.created_at || item.resolved_at);
      return isBefore(itemDate, cutoffDate);
    });

    if (matched.length === 0) {
      setToastMessage(`⚠️ Ningún registro tiene más de ${days} días.`);
      setTimeout(() => setToastMessage(''), 3000);
      return;
    }

    setDepurarSelectedIds(new Set(matched.map(item => String(item.id))));
    setToastMessage(`✓ Seleccionados ${matched.length} registros anteriores a ${days} días.`);
    setTimeout(() => setToastMessage(''), 3000);
  };

  const handleDepurarSelectAll = () => {
    setDepurarSelectedIds(new Set(activeDepurarData.map(item => String(item.id))));
  };

  const handleDepurarExportJSON = () => {
    if (depurarSelectedIds.size === 0) {
      alert("Selecciona al menos un registro para descargar.");
      return;
    }

    const itemsToExport = activeDepurarData.filter(item => depurarSelectedIds.has(String(item.id)));
    const filename = `respaldo_jaroje_${depurarTab}_${format(new Date(), 'yyyy-MM-dd')}.json`;
    const jsonStr = JSON.stringify(itemsToExport, null, 2);
    downloadFile(jsonStr, filename, 'application/json');

    setToastMessage("📥 ¡Respaldo JSON descargado con éxito!");
    setTimeout(() => setToastMessage(''), 3000);
  };

  const handleDepurarExportCSV = () => {
    if (depurarSelectedIds.size === 0) {
      alert("Selecciona al menos un registro para descargar.");
      return;
    }

    const itemsToExport = activeDepurarData.filter(item => depurarSelectedIds.has(String(item.id)));
    let csvContent = "";

    if (depurarTab === 'logs') {
      const headers = ["ID", "Fecha", "Empleado", "Módulo", "Acción", "Habitación", "Detalles"];
      csvContent = [
        headers.join(","),
        ...itemsToExport.map(item => [
          item.id,
          format(new Date(item.created_at), 'yyyy-MM-dd HH:mm'),
          csvCell(item.employee_name || 'Sistema'),
          csvCell(item.module || 'recepcion'),
          csvCell(item.action),
          csvCell(item.room || 'General'),
          csvCell(item.details)
        ].join(","))
      ].join("\n");
    } else {
      const headers = ["ID", "Fecha Reporte", "Fecha Resolución", "Ubicación", "Reportado Por", "Descripción"];
      csvContent = [
        headers.join(","),
        ...itemsToExport.map(item => [
          item.id,
          format(new Date(item.created_at), 'yyyy-MM-dd HH:mm'),
          item.resolved_at ? format(new Date(item.resolved_at), 'yyyy-MM-dd HH:mm') : '—',
          csvCell(item.room || 'General'),
          csvCell(item.reported_by || 'Staff'),
          csvCell(item.description)
        ].join(","))
      ].join("\n");
    }

    const filename = `respaldo_jaroje_${depurarTab}_${format(new Date(), 'yyyy-MM-dd')}.csv`;
    downloadCsv(csvContent, filename);

    setToastMessage("📥 ¡Respaldo CSV descargado con éxito!");
    setTimeout(() => setToastMessage(''), 3000);
  };

  const handlePurgeSubmit = async () => {
    if (!purgeBackedUpConfirmed) {
      alert("Por favor, confirma que has descargado un respaldo de los datos.");
      return;
    }

    setIsPurging(true);
    try {
      const idsArray = Array.from(depurarSelectedIds);
      const url = depurarTab === 'logs' ? '/api/employee-logs' : '/api/tasks';

      const res = await sendJson(url, { ids: idsArray }, 'DELETE');

      const json = await res.json();
      if (json.success) {
        setToastMessage(`🔥 Se eliminaron permanentemente ${idsArray.length} registros.`);
        setTimeout(() => setToastMessage(''), 4000);
        setShowPurgeConfirmModal(false);
        setPurgeBackedUpConfirmed(false);
        fetchDepurarData();
      } else {
        throw new Error(json.error || "Error en el servidor");
      }
    } catch (e: any) {
      console.error(e);
      alert(`Error al eliminar datos: ${e.message}`);
    } finally {
      setIsPurging(false);
    }
  };

  const [passkeys, setPasskeys] = useState<any[]>([]);
  const [recoveryKey, setRecoveryKey] = useState('');
  const [showRecoveryKey, setShowRecoveryKey] = useState(false);
  const [isRegeneratingKey, setIsRegeneratingKey] = useState(false);

  // La llave de recuperación se lee y se regenera en el servidor (solo administrador); el navegador no accede a `settings`
  const fetchRecoveryKey = async () => {
    try {
      const res = await fetch('/api/settings/recovery-key', { cache: 'no-store' });
      const data = await res.json();
      if (res.ok && data.success) {
        setRecoveryKey(data.key || 'No configurada');
      }
    } catch (e) {
      console.error('Error fetching recovery key:', e);
    }
  };

  const handleRegenerateRecoveryKey = async () => {
    if (!confirm('¿Estás seguro de que deseas regenerar la Llave de Recuperación Maestra? La llave anterior dejará de ser válida inmediatamente.')) {
      return;
    }
    setIsRegeneratingKey(true);
    try {
      const res = await fetch('/api/settings/recovery-key', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.error || 'No se pudo regenerar la llave.');

      setRecoveryKey(data.key);
      alert('✅ Llave de Recuperación Maestra regenerada con éxito. Asegúrate de guardarla en un lugar seguro.');
    } catch (err: any) {
      console.error(err);
      alert(`❌ Error al regenerar la llave: ${err.message}`);
    } finally {
      setIsRegeneratingKey(false);
    }
  };

  const fetchDisableAutoWA = async () => {
    try {
      const res = await fetch('/api/settings/whatsapp-pause', { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        if (data.success) {
          setDisableAutoWA(Boolean(data.paused));
          return;
        }
      }
      const { data, error } = await supabase
        .from('settings')
        .select('value')
        .eq('key', 'disable_automatic_whatsapp')
        .maybeSingle();
      if (!error && data) {
        const rawVal = data.value;
        setDisableAutoWA(rawVal === true || rawVal === 'true' || rawVal === 1 || rawVal === '1');
      } else {
        setDisableAutoWA(false);
      }
    } catch (e) {
      console.error('Error fetching disable auto WA setting:', e);
    }
  };

  const handleToggleAutoWA = async (checked: boolean) => {
    setSavingAutoWA(true);
    try {
      const res = await sendJson('/api/settings/whatsapp-pause', { paused: checked });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Error al actualizar configuración en el servidor');
      }

      setDisableAutoWA(checked);
      setToastMessage(checked ? "🛑 Freno de emergencia: WhatsApp automático pausado." : "▶️ WhatsApp automático activado.");
      setTimeout(() => setToastMessage(''), 4000);
    } catch (err: any) {
      console.error(err);
      try {
        await supabase
          .from('settings')
          .upsert({ key: 'disable_automatic_whatsapp', value: String(checked) }, { onConflict: 'key' });
        setDisableAutoWA(checked);
        setToastMessage(checked ? "🛑 Freno de emergencia: WhatsApp automático pausado." : "▶️ WhatsApp automático activado.");
        setTimeout(() => setToastMessage(''), 4000);
      } catch (fallbackErr: any) {
        alert(`Error al actualizar configuración de WhatsApp: ${err.message}`);
      }
    } finally {
      setSavingAutoWA(false);
    }
  };

  const fetchAdminNotificationPhone = async () => {
    try {
      const { data, error } = await supabase
        .from('settings')
        .select('value')
        .eq('key', 'admin_notification_phone')
        .maybeSingle();
      if (!error && data && data.value) {
        setAdminNotificationPhone(String(data.value));
      } else {
        setAdminNotificationPhone('');
      }
    } catch (e) {
      console.error('Error fetching admin notification phone setting:', e);
    }
  };

  const handleSaveAdminNotificationPhone = async () => {
    setSavingAdminNotificationPhone(true);
    try {
      const { error } = await supabase
        .from('settings')
        .upsert({ key: 'admin_notification_phone', value: adminNotificationPhone.trim() }, { onConflict: 'key' });
      
      if (error) throw error;
      setToastMessage("✅ Teléfono de alertas guardado correctamente.");
      setTimeout(() => setToastMessage(''), 3000);
    } catch (err: any) {
      console.error(err);
      alert(`Error al guardar teléfono de alertas: ${err.message}`);
    } finally {
      setSavingAdminNotificationPhone(false);
    }
  };

  const fetchReceptionWaGroupUrl = async () => {
    try {
      const { data, error } = await supabase
        .from('settings')
        .select('value')
        .eq('key', 'reception_wa_group_url')
        .maybeSingle();
      if (!error && data && data.value) {
        setReceptionWaGroupUrl(String(data.value));
        if (typeof window !== 'undefined') {
          localStorage.setItem('jaroje_reception_wa_group_url', String(data.value));
        }
      }
    } catch (e) {
      console.error('Error fetching reception WA group setting:', e);
    }
  };

  const handleSaveReceptionWaGroupUrl = async () => {
    setSavingReceptionWaGroupUrl(true);
    try {
      const url = receptionWaGroupUrl.trim();
      const { error } = await supabase
        .from('settings')
        .upsert({ key: 'reception_wa_group_url', value: url }, { onConflict: 'key' });
      if (error) throw error;
      if (typeof window !== 'undefined') {
        localStorage.setItem('jaroje_reception_wa_group_url', url);
      }
      setToastMessage("✅ Enlace del Grupo de Recepción actualizado.");
      setTimeout(() => setToastMessage(''), 3000);
    } catch (err: any) {
      console.error(err);
      alert(`Error al guardar enlace de recepción: ${err.message}`);
    } finally {
      setSavingReceptionWaGroupUrl(false);
    }
  };

  const fetchMaintenanceWaGroupUrl = async () => {
    try {
      const { data, error } = await supabase
        .from('settings')
        .select('value')
        .eq('key', 'maintenance_wa_group_url')
        .maybeSingle();
      if (!error && data && data.value) {
        setMaintenanceWaGroupUrl(String(data.value));
        if (typeof window !== 'undefined') {
          localStorage.setItem('jaroje_maintenance_wa_group_url_v2', String(data.value));
        }
      }
    } catch (e) {
      console.error('Error fetching maintenance WA group setting:', e);
    }
  };

  const handleSaveMaintenanceWaGroupUrl = async () => {
    setSavingMaintenanceWaGroupUrl(true);
    try {
      const url = maintenanceWaGroupUrl.trim();
      const { error } = await supabase
        .from('settings')
        .upsert({ key: 'maintenance_wa_group_url', value: url }, { onConflict: 'key' });
      if (error) throw error;
      if (typeof window !== 'undefined') {
        localStorage.setItem('jaroje_maintenance_wa_group_url_v2', url);
      }
      setToastMessage("✅ Enlace del Grupo de Mantenimiento actualizado.");
      setTimeout(() => setToastMessage(''), 3000);
    } catch (err: any) {
      console.error(err);
      alert(`Error al guardar enlace de mantenimiento: ${err.message}`);
    } finally {
      setSavingMaintenanceWaGroupUrl(false);
    }
  };

  const fetchDefaultTransferAccount = async () => {
    try {
      const res = await fetch('/api/settings/transfer-account', { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        if (data.success && data.account) {
          setDefaultTransferAccount(data.account);
          return;
        }
      }
      const { data, error } = await supabase
        .from('settings')
        .select('value')
        .eq('key', 'default_transfer_account')
        .maybeSingle();
      if (!error && data?.value) {
        setDefaultTransferAccount(String(data.value).toLowerCase() as any);
      }
    } catch (e) {
      console.error('Error fetching default transfer account setting:', e);
    }
  };

  const handleSelectDefaultTransferAccount = async (account: 'santander' | 'banamex' | 'hsbc' | 'wise' | 'paypal') => {
    setDefaultTransferAccount(account);
    setSavingTransferAccount(true);
    try {
      const res = await sendJson('/api/settings/transfer-account', { account });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Error al guardar');
      }
      setToastMessage(`✅ Cuenta bancaria por defecto actualizada a: ${account.toUpperCase()}`);
      setTimeout(() => setToastMessage(''), 4000);
    } catch (err: any) {
      console.error(err);
      alert(`Error al guardar cuenta por defecto: ${err.message}`);
    } finally {
      setSavingTransferAccount(false);
    }
  };

  const fetchPersonalContacts = async () => {
    try {
      const res = await fetch('/api/settings/contacts', { cache: 'no-store' });
      if (res.ok) {
        const body = await res.json();
        if (body.success && Array.isArray(body.contacts)) {
          setPersonalContacts(body.contacts);
        }
      }
    } catch (e) {
      console.error('Error fetching personal contacts:', e);
    }
  };

  const handleAddPersonalContact = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newContactPhone.trim()) {
      alert('Ingresa un número de teléfono válido.');
      return;
    }
    setIsSavingContact(true);
    try {
      const res = await sendJson('/api/settings/contacts', {
        name: newContactName.trim() || 'Contacto Personal',
        phone: newContactPhone.trim(),
        notes: ''
      });
      const data = await res.json();
      if (data.success) {
        setNewContactName('');
        setNewContactPhone('');
        setToastMessage('✅ Contacto personal agregado con éxito.');
        setTimeout(() => setToastMessage(''), 3000);
        await fetchPersonalContacts();
      } else {
        alert(data.error || 'Error al guardar contacto');
      }
    } catch (err: any) {
      alert(`Error al guardar: ${err.message}`);
    } finally {
      setIsSavingContact(false);
    }
  };

  const handleDeletePersonalContact = async (phone: string, name: string) => {
    if (!confirm(`¿Eliminar a ${name} (${phone}) de la lista de exclusión?`)) return;
    try {
      const res = await fetch(`/api/settings/contacts?phone=${encodeURIComponent(phone)}`, {
        method: 'DELETE'
      });
      const data = await res.json();
      if (data.success) {
        setToastMessage('✅ Contacto eliminado de la lista de exclusión.');
        setTimeout(() => setToastMessage(''), 3000);
        await fetchPersonalContacts();
      } else {
        alert(data.error || 'Error al eliminar');
      }
    } catch (err: any) {
      alert(`Error: ${err.message}`);
    }
  };

  const handleImportContactsFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsImportingContacts(true);
    try {
      const text = await file.text();
      const parsedContacts: Array<{ name: string; phone: string; notes?: string }> = [];

      if (file.name.endsWith('.vcf') || file.name.endsWith('.vcard')) {
        // Parsear vCard (.vcf)
        const cards = text.split(/BEGIN:VCARD/i).filter(Boolean);
        for (const card of cards) {
          let name = '';
          let phone = '';
          const lines = card.split(/\r?\n/);
          for (const line of lines) {
            const clean = line.trim();
            if (clean.startsWith('FN:') || clean.startsWith('FN;')) {
              name = clean.replace(/^FN[^:]*:/i, '').trim();
            } else if (!name && (clean.startsWith('N:') || clean.startsWith('N;'))) {
              const parts = clean.replace(/^N[^:]*:/i, '').split(';').filter(Boolean);
              name = parts.reverse().join(' ').trim();
            } else if (clean.startsWith('TEL') && clean.includes(':')) {
              phone = clean.split(':')[1]?.trim() || '';
            }
          }
          if (phone) {
            parsedContacts.push({
              name: name || 'Contacto Importado',
              phone,
              notes: `Importado de ${file.name}`
            });
          }
        }
      } else {
        // Parsear CSV
        const lines = text.split(/\r?\n/).filter(Boolean);
        for (let i = 1; i < lines.length; i++) {
          const parts = lines[i].split(',').map(s => s.replace(/^["']|["']$/g, '').trim());
          if (parts.length >= 2) {
            const name = parts[0];
            const phone = parts[1];
            if (phone) {
              parsedContacts.push({ name, phone, notes: `Importado de CSV` });
            }
          }
        }
      }

      if (parsedContacts.length === 0) {
        alert('No se encontraron números telefónicos válidos en el archivo.');
        return;
      }

      const res = await sendJson('/api/settings/contacts', { contacts: parsedContacts });
      const data = await res.json();
      if (data.success) {
        alert(`✅ ¡Importación completada! Se agregaron ${data.added} contactos personales nuevos.`);
        await fetchPersonalContacts();
      } else {
        alert(data.error || 'Error al importar contactos');
      }
    } catch (err: any) {
      console.error(err);
      alert(`Error al procesar el archivo: ${err.message}`);
    } finally {
      setIsImportingContacts(false);
      if (contactFileInputRef.current) contactFileInputRef.current.value = '';
    }
  };

  const fetchPasskeys = async () => {
    try {
      const res = await fetch('/api/auth/webauthn/register/list', { cache: 'no-store' });
      const json = await res.json();
      if (res.ok && json.success) {
        setPasskeys(json.passkeys || []);
      }
    } catch (err) {
      console.error('Error fetching passkeys:', err);
    }
  };

  const handleRegisterBiometrics = async () => {
    const deviceNameInput = prompt("Introduce un nombre para este dispositivo (ej: iPhone de Josega, Laptop Trabajo):");
    if (!deviceNameInput) return;
    
    try {
      const resOptions = await fetch('/api/auth/webauthn/register/options');
      const options = await resOptions.json();
      if (!resOptions.ok) throw new Error(options.error || 'Error al obtener opciones de registro');
      
      const credential = await startRegistration(options);
      
      const resVerify = await sendJson('/api/auth/webauthn/register/verify', {
        registrationResponse: credential,
        deviceName: deviceNameInput
      });
      const verifyResult = await resVerify.json();
      if (!resVerify.ok) throw new Error(verifyResult.error || 'Error al verificar credencial');
      
      alert('✅ ¡Dispositivo registrado con éxito!');
      fetchPasskeys();
    } catch (err: any) {
      console.error(err);
      alert(`❌ Error al registrar biometría: ${err.message}`);
    }
  };

  const handleDeletePasskey = async (id: string) => {
    if (!confirm('¿Estás seguro de que deseas eliminar este dispositivo de los accesos autorizados?')) return;
    try {
      const res = await sendJson('/api/auth/webauthn/register/delete', { id });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Error al eliminar el dispositivo');

      alert('✅ Dispositivo eliminado.');
      fetchPasskeys();
    } catch (err: any) {
      console.error(err);
      alert(`❌ Error al eliminar dispositivo: ${err.message}`);
    }
  };

  const fetchAllSettings = async () => {
    window.dispatchEvent(new Event('refresh-start'));
    try {
      await Promise.all([
        fetchEmployees(),
        fetchAccounts(),
        fetchPasskeys(),
        fetchRecoveryKey(),
        fetchDisableAutoWA(),
        fetchAdminNotificationPhone(),
        fetchReceptionWaGroupUrl(),
        fetchMaintenanceWaGroupUrl(),
        fetchPersonalContacts(),
        fetchDefaultTransferAccount(),
        fetchCronStatus(),
        expandedSections.depuracion ? fetchDepurarData() : Promise.resolve()
      ]);
    } catch (e) {
      console.error(e);
    } finally {
      window.dispatchEvent(new Event('refresh-end'));
    }
  };

  const fetchAllSettingsRef = useRef(fetchAllSettings);
  fetchAllSettingsRef.current = fetchAllSettings;

  useEffect(() => {
    fetchEmployees();
    fetchAccounts();
    fetchPasskeys();
    fetchRecoveryKey();
    fetchDisableAutoWA();
    fetchAdminNotificationPhone();
    fetchReceptionWaGroupUrl();
    fetchMaintenanceWaGroupUrl();
    fetchPersonalContacts();
    fetchDefaultTransferAccount();
    fetchCronStatus();

    // Check section parameter on load
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const section = params.get('section');
      if (section && ['perfil', 'seguridad', 'whatsapp', 'crons', 'portal_pagos', 'contable', 'tarifas', 'empleados', 'depuracion'].includes(section)) {
        setExpandedSections(prev => ({
          ...prev,
          [section]: true
        }));
        setTimeout(() => {
          const el = document.getElementById(`section-${section}`);
          if (el) el.scrollIntoView({ behavior: 'smooth' });
        }, 300);
      }
    }

    const handleRefresh = () => {
      fetchAllSettingsRef.current();
    };
    window.addEventListener('refresh-data', handleRefresh);
    return () => {
      window.removeEventListener('refresh-data', handleRefresh);
    };
  }, []);

  const openPinModal = (target: PinTarget) => {
    setPinModal(target);
    setNewPin(''); setConfirmPin('');
    setPinError(''); setPinSuccess('');
  };

  const savePinChange = async () => {
    if (!pinModal) return;
    if (!/^\d+$/.test(newPin))         { setPinError('El PIN solo puede contener números.'); return; }
    if (newPin.length !== 4)           { setPinError('El PIN nuevo debe tener exactamente 4 dígitos.'); return; }
    if (newPin !== confirmPin)         { setPinError('Los PINs nuevos no coinciden.'); return; }

    // El servidor guarda el nuevo PIN (solo con sesión de administrador): el navegador ya no lee ni escribe PIN
    const result = await changePin(pinModal, newPin);
    if (!result.success) { setPinError(result.error || 'No se pudo cambiar el PIN.'); return; }

    setPinSuccess('✅ PIN actualizado correctamente.');
    setPinError('');
    setTimeout(() => { setPinModal(null); setPinSuccess(''); }, 1500);
  };

  // Employees CRUD actions
  const openEditEmployee = (emp?: Employee) => {
    if (emp) {
      setEditingEmployee(emp);
      setFormEmployeeNum(emp.employee_num);
      setFormEmployeeName(emp.full_name);
      setFormEmployeeDept(emp.department);
    } else {
      setEditingEmployee(null);
      setFormEmployeeNum('');
      setFormEmployeeName('');
      setFormEmployeeDept('recepcion');
    }
    setShowEmployeeModal(true);
  };

  const handleSaveEmployee = async () => {
    if (!/^\d{3}$/.test(formEmployeeNum)) {
      alert('El código de empleado debe tener exactamente 3 dígitos numéricos.');
      return;
    }
    if (!formEmployeeName.trim()) {
      alert('Por favor ingresa el nombre completo del empleado.');
      return;
    }

    setIsSavingEmployee(true);
    try {
      let updatedList = [...employees];
      if (editingEmployee) {
        // Edit mode
        updatedList = updatedList.map(e => 
          (e.employee_num === editingEmployee.employee_num && e.department === editingEmployee.department)
            ? { ...e, employee_num: formEmployeeNum, full_name: formEmployeeName.trim(), department: formEmployeeDept }
            : e
        );
      } else {
        // Add mode: check if code is already in use
        const codeExists = employees.some(e => e.employee_num === formEmployeeNum);
        if (codeExists) {
          alert('El código de empleado ya está en uso. Por favor asigna un código único.');
          setIsSavingEmployee(false);
          return;
        }
        updatedList.push({
          employee_num: formEmployeeNum,
          full_name: formEmployeeName.trim(),
          department: formEmployeeDept
        });
      }

      const res = await sendJson('/api/employees', { employees: updatedList });

      if (res.ok) {
        setEmployees(updatedList);
        localStorage.setItem('jaroje_official_employees', JSON.stringify(updatedList));
        setShowEmployeeModal(false);
      } else {
        const body = await res.json();
        alert(`Error al guardar: ${body.error || 'Error desconocido'}`);
      }
    } catch (e) {
      console.error(e);
      alert('Error guardando cambios.');
    } finally {
      setIsSavingEmployee(false);
    }
  };

  const handleDeleteEmployee = async (emp: Employee) => {
    if (!confirm(`¿Estás seguro de que deseas dar de baja a ${emp.full_name}?`)) {
      return;
    }

    try {
      const updatedList = employees.filter(
        e => !(e.employee_num === emp.employee_num && e.department === emp.department)
      );

      const res = await sendJson('/api/employees', { employees: updatedList });

      if (res.ok) {
        setEmployees(updatedList);
        localStorage.setItem('jaroje_official_employees', JSON.stringify(updatedList));
      } else {
        const body = await res.json();
        alert(`Error al eliminar: ${body.error || 'Error desconocido'}`);
      }
    } catch (e) {
      console.error(e);
      alert('Error de red al eliminar empleado.');
    }
  };

  const handleMoveEmployee = async (index: number, direction: 'up' | 'down') => {
    const newIndex = direction === 'up' ? index - 1 : index + 1;
    if (newIndex < 0 || newIndex >= employees.length) return;

    const updatedList = [...employees];
    // Swap
    const temp = updatedList[index];
    updatedList[index] = updatedList[newIndex];
    updatedList[newIndex] = temp;

    try {
      const res = await sendJson('/api/employees', { employees: updatedList });

      if (res.ok) {
        setEmployees(updatedList);
        localStorage.setItem('jaroje_official_employees', JSON.stringify(updatedList));
      } else {
        const body = await res.json();
        alert(`Error al ordenar empleado: ${body.error || 'Error desconocido'}`);
      }
    } catch (e) {
      console.error(e);
      alert('Error de red al ordenar empleado.');
    }
  };

  const handleLogout = async () => { await logout(); router.replace('/login'); };

  return (
    <div className="space-y-1 pb-24">
      <SectionHeader className="mb-5" title="Ajustes" subtitle="Condominios Jaroje · Versión 1.2.0" />

      {/* 1. PERFIL DEL HOTEL */}
      <CollapsibleSection
        id="perfil"
        icon={<Hotel size={15} strokeWidth={2.5} />}
        title="Perfil del hotel"
        isOpen={expandedSections.perfil}
        onToggle={() => toggleSection('perfil')}
      >
        <div className="py-2.5 flex items-center gap-4 border-b border-zinc-100 pb-4">
          <img src="/logo-jaroje.png" alt="" width={83} height={56} className="h-14 w-auto shrink-0" />
          <div>
            <h3 className="font-display text-[21px] text-zinc-900 leading-tight">Condominios Jaroje</h3>
            <div className="flex items-center gap-1.5 mt-1">
              {[1,2,3,4,5].map(i => <Star key={i} size={11} className="text-zinc-900 fill-zinc-900" />)}
              <span className="text-[11px] font-medium text-zinc-400 ml-1">• Premium</span>
            </div>
          </div>
        </div>
        <div className="divide-y divide-zinc-100">
          <Row label="Nombre del hotel" value="Condominios Jaroje" />
          <Row label="Habitaciones" value="21 unidades" />
        </div>
      </CollapsibleSection>

      {/* 2. SEGURIDAD Y ACCESO */}
      <CollapsibleSection
        id="seguridad"
        icon={<Shield size={15} strokeWidth={2.5} />}
        title="Seguridad y acceso"
        isOpen={expandedSections.seguridad}
        onToggle={() => toggleSection('seguridad')}
      >
        <div className="divide-y divide-zinc-100">
          <Row label="Cambiar PIN Finanzas" value="••••" onPress={() => openPinModal('admin')} />
          <Row label="Cambiar PIN Recepción" value="••••" onPress={() => openPinModal('recepcion')} />
          <Row label="Cambiar PIN Limpieza" value="••••" onPress={() => openPinModal('staff_limpieza')} />
          <Row label="Cambiar PIN Mantenimiento" value="••••" onPress={() => openPinModal('staff_mantenimiento')} />
          <Row label="Cambiar PIN Inventario" value="••••" onPress={() => openPinModal('staff_inventario')} />
          <Row label="Cerrar sesiones de todo el personal" value="Excepto Finanzas" onPress={closeStaffSessions} />
          {expandedSections.seguridad && <AccesoExcel />}

          <div className="py-3.5 flex items-center justify-between border-b border-zinc-100 last:border-none">
            <div className="flex flex-col">
              <span className="text-[15px] font-medium text-zinc-800">Llave de Recuperación Maestra</span>
              <span className="text-[11px] text-zinc-400 mt-0.5 font-sans">Usada para registrar nuevos dispositivos Admin</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-[13px] font-mono font-bold text-zinc-700 bg-zinc-100 px-2.5 py-1 rounded">
                {showRecoveryKey ? recoveryKey : '••••-••••-••••-••••'}
              </span>
              <button
                type="button"
                onClick={() => setShowRecoveryKey(!showRecoveryKey)}
                className="p-1.5 rounded-lg hover:bg-zinc-100 text-zinc-500 hover:text-zinc-800 transition-colors cursor-pointer"
                title={showRecoveryKey ? "Ocultar llave" : "Mostrar llave"}
              >
                {showRecoveryKey ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
              <button
                type="button"
                onClick={handleRegenerateRecoveryKey}
                disabled={isRegeneratingKey}
                className="p-1.5 rounded-lg hover:bg-zinc-100 text-zinc-500 hover:text-zinc-800 transition-colors disabled:opacity-40 cursor-pointer"
                title="Regenerar llave"
              >
                <RotateCcw size={16} className={isRegeneratingKey ? "animate-spin" : ""} />
              </button>
            </div>
          </div>
          
          <div className="p-4 bg-zinc-50/50 space-y-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div>
                <h4 className="text-[13px] font-bold text-zinc-900">Accesos Biométricos (Face ID / Touch ID)</h4>
                <p className="text-[11px] text-zinc-500 mt-0.5">Dispositivos registrados que pueden acceder como Administrador sin PIN.</p>
              </div>
              <button
                type="button"
                onClick={handleRegisterBiometrics}
                className="px-3 py-2 bg-zinc-900 text-white rounded-xl text-[11px] font-bold shadow hover:bg-zinc-800 transition-all cursor-pointer text-center shrink-0"
              >
                Registrar Dispositivo
              </button>
            </div>
            
            {passkeys.length === 0 ? (
              <p className="text-[11px] text-zinc-400 italic text-center py-2">No hay dispositivos biométricos registrados.</p>
            ) : (
              <div className="space-y-2">
                {passkeys.map(pk => (
                  <div key={pk.id} className="flex items-center justify-between p-3 bg-white border border-zinc-200/60 rounded-xl">
                    <div className="flex flex-col">
                      <span className="text-[12px] font-semibold text-zinc-800">{pk.device_name}</span>
                      <span className="text-[10px] text-zinc-400 mt-0.5">Registrado el {new Date(pk.created_at).toLocaleDateString('es-MX')}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleDeletePasskey(pk.id)}
                      className="p-1.5 text-zinc-400 hover:text-red-600 transition-colors cursor-pointer"
                      title="Eliminar dispositivo"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </CollapsibleSection>

      {/* 2.5. MENSAJERÍA WHATSAPP */}
      <CollapsibleSection
        id="whatsapp"
        icon={<Sparkles size={15} strokeWidth={2.5} className="text-[#25D366]" />}
        title="Mensajes de WhatsApp"
        isOpen={expandedSections.whatsapp}
        onToggle={() => toggleSection('whatsapp')}
      >
        <div className="space-y-4">
          <div className="py-2">
            <div className="flex items-center justify-between">
              <div className="flex flex-col flex-1 pr-4">
                <div className="flex items-center gap-2">
                  <span className="text-[14px] font-bold text-zinc-800">Pausar Envíos Automáticos</span>
                  {disableAutoWA ? (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 text-rose-700 animate-pulse">
                      🛑 PAUSADO
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-700">
                      🟢 ACTIVO
                    </span>
                  )}
                </div>
                <span className="text-[11px] text-zinc-400 mt-1 font-sans leading-normal">
                  Freno de emergencia global: Si activas esta opción, el sistema detiene inmediatamente todos los envíos automáticos (Cron, webhooks de Beds24, bienvenida y recordatorios). Los envíos manuales desde el panel seguirán disponibles.
                </span>
              </div>
              <div className="flex items-center shrink-0">
                <button
                  type="button"
                  onClick={() => handleToggleAutoWA(!disableAutoWA)}
                  disabled={savingAutoWA}
                  title={disableAutoWA ? "Reactivar envíos automáticos" : "Pausar envíos automáticos de emergencia"}
                  className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors cursor-pointer focus:outline-none disabled:opacity-50 ${
                    disableAutoWA ? 'bg-rose-500' : 'bg-zinc-200'
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                      disableAutoWA ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>
            </div>

            {/* Banner de Estado de Emergencia */}
            {disableAutoWA ? (
              <div className="mt-3 p-3 rounded-xl bg-rose-50/90 border border-rose-200 flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <div className="text-xs text-rose-800">
                  <span className="font-bold block">🛑 MODO DE EMERGENCIA ACTIVO: Envíos automáticos suspendidos</span>
                  <span className="text-[11px] text-rose-700 leading-relaxed block mt-0.5">
                    No se enviará ningún mensaje automatizado a los huéspedes hasta que desactives esta opción. El personal de recepción aún puede enviar plantillas manualmente desde el panel de reservas si es necesario.
                  </span>
                </div>
              </div>
            ) : (
              <div className="mt-2.5 p-2.5 rounded-xl bg-emerald-50/70 border border-emerald-200/60 flex items-center gap-2">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                <span className="text-[11px] font-semibold text-emerald-800">
                  Envíos automáticos operando con normalidad (Cron y webhooks activos).
                </span>
              </div>
            )}
          </div>

          <div className="pt-3 border-t border-zinc-100">
            <div className="flex flex-col gap-1 mb-2">
              <span className="text-[14px] font-bold text-zinc-800 flex items-center gap-1.5">
                <Bell size={14} className="text-amber-500" />
                Teléfono del gerente (excluido de plantillas automáticas)
              </span>
              <span className="text-[11px] text-zinc-400 font-sans leading-normal">
                Número(s) del gerente. Quedan <b>excluidos de las plantillas automáticas</b>, igual que la lista de contactos excluidos. Los avisos de reservas y comprobantes se ven en la campana de la aplicación y ya no se envían por WhatsApp. Puedes ingresar uno o más números separados por comas, con código de país y sin +.
              </span>
            </div>
            <div className="flex items-center gap-2 mt-2 flex-wrap sm:flex-nowrap">
              <input
                type="text"
                value={adminNotificationPhone}
                onChange={(e) => setAdminNotificationPhone(e.target.value)}
                placeholder="52958XXXXXXX"
                className="flex-1 min-w-[200px] px-3 py-2 text-[13px] bg-zinc-50 border border-zinc-200 rounded-lg text-zinc-800 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition-all font-mono"
              />
              <button
                type="button"
                onClick={handleSaveAdminNotificationPhone}
                disabled={savingAdminNotificationPhone}
                className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 text-white text-[12px] font-semibold rounded-lg shadow-sm transition-all disabled:opacity-50 cursor-pointer shrink-0"
              >
                {savingAdminNotificationPhone ? 'Guardando...' : 'Guardar'}
              </button>
            </div>
          </div>

          {/* GRUPO RECEPCIÓN */}
          <div className="pt-3 border-t border-zinc-100">
            <div className="flex flex-col gap-1 mb-2">
              <span className="text-[14px] font-bold text-zinc-800 flex items-center gap-1.5">
                <Users size={14} className="text-emerald-500" />
                Grupo WhatsApp: Recepción (Check-In y Turnos)
              </span>
              <span className="text-[11px] text-zinc-400 font-sans leading-normal">
                Enlace de invitación al grupo donde se envían los resúmenes de check-in completados y reportes diarios de recepción.
              </span>
            </div>
            <div className="flex items-center gap-2 mt-2 flex-wrap sm:flex-nowrap">
              <input
                type="text"
                value={receptionWaGroupUrl}
                onChange={(e) => setReceptionWaGroupUrl(e.target.value)}
                placeholder="https://chat.whatsapp.com/..."
                className="flex-1 min-w-[200px] px-3 py-2 text-[13px] bg-zinc-50 border border-zinc-200 rounded-lg text-zinc-800 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition-all font-mono"
              />
              <button
                type="button"
                onClick={handleSaveReceptionWaGroupUrl}
                disabled={savingReceptionWaGroupUrl}
                className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 text-white text-[12px] font-semibold rounded-lg shadow-sm transition-all disabled:opacity-50 cursor-pointer shrink-0"
              >
                {savingReceptionWaGroupUrl ? 'Guardando...' : 'Guardar'}
              </button>
              <a
                href={receptionWaGroupUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="px-3 py-2 bg-zinc-100 hover:bg-zinc-200 text-zinc-800 border border-zinc-300 text-[12px] font-semibold rounded-lg shadow-sm transition-all cursor-pointer shrink-0 flex items-center gap-1.5"
                title="Abrir grupo de WhatsApp de Recepción"
              >
                <ExternalLink size={13} />
                <span>Abrir Grupo</span>
              </a>
            </div>
          </div>

          {/* GRUPO MANTENIMIENTO */}
          <div className="pt-3 border-t border-zinc-100">
            <div className="flex flex-col gap-1 mb-2">
              <span className="text-[14px] font-bold text-zinc-800 flex items-center gap-1.5">
                <Wrench size={14} className="text-blue-500" />
                Grupo WhatsApp: Mantenimiento (Tickets e Incidencias)
              </span>
              <span className="text-[11px] text-zinc-400 font-sans leading-normal">
                Enlace de invitación al grupo donde se envían las alertas de tareas, incidencias y reportes del personal de mantenimiento.
              </span>
            </div>
            <div className="flex items-center gap-2 mt-2 flex-wrap sm:flex-nowrap">
              <input
                type="text"
                value={maintenanceWaGroupUrl}
                onChange={(e) => setMaintenanceWaGroupUrl(e.target.value)}
                placeholder="https://chat.whatsapp.com/..."
                className="flex-1 min-w-[200px] px-3 py-2 text-[13px] bg-zinc-50 border border-zinc-200 rounded-lg text-zinc-800 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition-all font-mono"
              />
              <button
                type="button"
                onClick={handleSaveMaintenanceWaGroupUrl}
                disabled={savingMaintenanceWaGroupUrl}
                className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 active:bg-emerald-800 text-white text-[12px] font-semibold rounded-lg shadow-sm transition-all disabled:opacity-50 cursor-pointer shrink-0"
              >
                {savingMaintenanceWaGroupUrl ? 'Guardando...' : 'Guardar'}
              </button>
              <a
                href={maintenanceWaGroupUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="px-3 py-2 bg-zinc-100 hover:bg-zinc-200 text-zinc-800 border border-zinc-300 text-[12px] font-semibold rounded-lg shadow-sm transition-all cursor-pointer shrink-0 flex items-center gap-1.5"
                title="Abrir grupo de WhatsApp de Mantenimiento"
              >
                <ExternalLink size={13} />
                <span>Abrir Grupo</span>
              </a>
            </div>
          </div>

          {/* CONTACTOS PERSONALES Y EXCLUSIONES DEL BOT */}
          <div className="pt-4 border-t border-zinc-100">
            <div className="flex items-center justify-between mb-2 flex-wrap gap-2">
              <div className="flex flex-col gap-1">
                <span className="text-[14px] font-bold text-zinc-800 flex items-center gap-1.5">
                  <UserCheck size={15} className="text-emerald-600" />
                  Contactos Personales de Rolando (Excluidos del Asistente Virtual)
                </span>
                <span className="text-[11px] text-zinc-400 font-sans leading-normal">
                  A los números registrados en esta lista <b>NUNCA</b> se les enviará ninguna plantilla de WhatsApp ni respuestas automáticas bajo ninguna circunstancia.
                </span>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                  {personalContacts.length} contactos excluidos
                </span>
              </div>
            </div>

            {/* Formulario rápido para agregar contacto */}
            <form onSubmit={handleAddPersonalContact} className="mt-3 p-3 bg-zinc-50 border border-zinc-200/80 rounded-xl space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                <input
                  type="text"
                  value={newContactName}
                  onChange={e => setNewContactName(e.target.value)}
                  placeholder="Nombre (ej: Francisco San Martin)"
                  className="sm:col-span-5 px-3 py-2 text-[12px] bg-white border border-zinc-200 rounded-lg text-zinc-800 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
                />
                <input
                  type="text"
                  value={newContactPhone}
                  onChange={e => setNewContactPhone(e.target.value)}
                  placeholder="Teléfono (ej: 2225509046 o +52...)"
                  className="sm:col-span-4 px-3 py-2 text-[12px] bg-white border border-zinc-200 rounded-lg text-zinc-800 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 font-mono"
                />
                <button
                  type="submit"
                  disabled={isSavingContact}
                  className="sm:col-span-3 px-3 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-[12px] font-semibold rounded-lg shadow-2xs transition-all disabled:opacity-50 cursor-pointer flex items-center justify-center gap-1.5"
                >
                  <Plus size={13} />
                  <span>{isSavingContact ? 'Guardando...' : 'Agregar'}</span>
                </button>
              </div>

              {/* Importador de archivo (.vcf / .csv) */}
              <div className="pt-2 border-t border-zinc-200/60 flex items-center justify-between flex-wrap gap-2">
                <div className="flex items-center gap-2">
                  <input
                    ref={contactFileInputRef}
                    type="file"
                    accept=".vcf,.vcard,.csv"
                    onChange={handleImportContactsFile}
                    className="hidden"
                    id="contact-file-input"
                  />
                  <label
                    htmlFor="contact-file-input"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-bold text-zinc-700 bg-white border border-zinc-300 rounded-lg hover:bg-zinc-100 cursor-pointer transition-all shadow-2xs"
                  >
                    <UploadCloud size={13} className="text-zinc-500" />
                    <span>{isImportingContacts ? 'Importando contactos...' : 'Importar contactos (.vcf de iPhone / .csv)'}</span>
                  </label>
                  <span className="text-[10px] text-zinc-400">
                    Exporta tus contactos desde tu iPhone o Google y súbelos aquí con 1 clic.
                  </span>
                </div>
              </div>
            </form>

            {/* Buscador y listado de contactos */}
            <div className="mt-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <SearchBox value={contactSearch} onChange={setContactSearch} placeholder="Buscar contacto o teléfono" className="flex-1 min-w-0" />
              </div>

              <div className="max-h-56 overflow-y-auto rounded-xl border border-zinc-200 bg-white divide-y divide-zinc-100">
                {personalContacts
                  .filter(c => {
                    if (!contactSearch.trim()) return true;
                    const q = contactSearch.toLowerCase();
                    return (
                      c.name?.toLowerCase().includes(q) ||
                      c.phone?.includes(q) ||
                      c.notes?.toLowerCase().includes(q)
                    );
                  })
                  .map((c, idx) => (
                    <div key={`${c.phone}_${idx}`} className="p-2.5 flex items-center justify-between hover:bg-zinc-50/80 transition-colors">
                      <div className="flex flex-col min-w-0 pr-2">
                        <div className="flex items-center gap-2">
                          <span className="text-[12px] font-bold text-zinc-900 truncate">{c.name}</span>
                          <span className={`text-[10px] font-bold px-1.5 rounded-md ${
                            c.source === 'employee' 
                              ? 'bg-blue-50 text-blue-700 border border-blue-200'
                              : c.source === 'admin'
                              ? 'bg-amber-50 text-amber-700 border border-amber-200'
                              : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          }`}>
                            {c.source === 'employee' ? 'Staff' : c.source === 'admin' ? 'Gerencia' : 'Personal'}
                          </span>
                        </div>
                        <span className="text-[11px] text-zinc-500 font-mono mt-0.5">{c.phone}</span>
                      </div>
                      {c.source === 'personal' && (
                        <button
                          type="button"
                          onClick={() => handleDeletePersonalContact(c.phone, c.name)}
                          className="p-1.5 text-zinc-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer shrink-0"
                          title="Eliminar de la lista de exclusión"
                        >
                          <Trash2 size={13} />
                        </button>
                      )}
                    </div>
                  ))}
                {personalContacts.length === 0 && (
                  <div className="p-4 text-center text-xs text-zinc-400">
                    No hay contactos registrados todavía.
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </CollapsibleSection>

      {/* 2.7. ESTADO DE AUTOMATIZACIONES Y CRONS */}
      <CollapsibleSection
        id="crons"
        icon={<Activity size={15} strokeWidth={2.5} />}
        title="Automatizaciones"
        isOpen={expandedSections.crons}
        onToggle={() => toggleSection('crons')}
      >
        <div className="space-y-4 py-1">
          {/* Top Banner & Refresh */}
          <div className="bg-gradient-to-r from-zinc-900 to-zinc-800 text-white rounded-2xl p-4 shadow-sm">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="w-9 h-9 rounded-xl bg-white/10 flex items-center justify-center shrink-0 mt-0.5">
                  <Cpu size={18} className="text-emerald-400" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-[13.5px] font-black tracking-wide">Motor de Tareas Programadas</h3>
                    <span className="px-1.5 py-0.5 text-[10px] font-mono bg-emerald-500/20 text-emerald-300 rounded border border-emerald-500/30">
                      Vercel Nativo
                    </span>
                  </div>
                  <p className="text-[11.5px] text-zinc-300 mt-0.5 leading-relaxed">
                    Las 4 automatizaciones operan directamente en Vercel Serverless (hasta 300s de ejecución). Monitoreo en vivo de cadencia y actividad.
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                {cronStatus?.latencyMs !== undefined && (
                  <span className="text-[11px] font-mono text-zinc-400 bg-white/5 px-2 py-1 rounded-lg border border-white/10">
                    {cronStatus.latencyMs}ms
                  </span>
                )}
                <button
                  type="button"
                  onClick={fetchCronStatus}
                  disabled={loadingCronStatus}
                  className="px-3 py-1.5 bg-white/10 hover:bg-white/20 active:scale-95 text-white rounded-xl text-[11.5px] font-bold transition flex items-center gap-1.5 border border-white/10 cursor-pointer disabled:opacity-50"
                  title="Actualizar estado ahora"
                >
                  <RefreshCw size={13} className={loadingCronStatus ? 'animate-spin' : ''} />
                  <span>{loadingCronStatus ? 'Verificando...' : 'Actualizar'}</span>
                </button>
              </div>
            </div>
          </div>

          {/* Cards Grid: 4 Automations */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {/* Card 1: WhatsApp Lifecycle Engine */}
            <div className="p-4 rounded-2xl border border-zinc-200/80 bg-zinc-50/50 hover:bg-white hover:border-zinc-300 transition-all flex flex-col justify-between">
              <div>
                <div className="flex items-start justify-between gap-2 mb-2">
                  <div className="flex items-center gap-2">
                    <div className="w-7 h-7 rounded-lg bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                      <Zap size={14} />
                    </div>
                    <div>
                      <h4 className="text-[12.5px] font-bold text-zinc-900 leading-tight">WhatsApp Huéspedes</h4>
                      <span className="text-[10px] font-mono text-zinc-500">/api/cron/whatsapp</span>
                    </div>
                  </div>
                  {cronStatus?.whatsapp?.isPaused ? (
                    <span className="px-2 py-0.5 rounded-full text-[10.5px] font-bold bg-amber-100 text-amber-800 border border-amber-200">
                      Pausado
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-600 animate-pulse" />
                      Activo
                    </span>
                  )}
                </div>
                <p className="text-[11.5px] text-zinc-600 leading-snug mb-3">
                  Envío automático de confirmaciones, códigos de acceso e instrucciones de check-in / check-out.
                </p>
                <div className="space-y-1 text-[11px] text-zinc-600 bg-white p-2.5 rounded-xl border border-zinc-200/60 mb-3">
                  <div className="flex justify-between">
                    <span className="text-zinc-400">Frecuencia:</span>
                    <span className="font-semibold text-zinc-800">Cada 5 minutos</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-zinc-400">Envíos últimas 24h:</span>
                    <span className="font-bold text-emerald-700">
                      {cronStatus?.whatsapp?.sent24h ?? '...'} mensajes
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-zinc-400">Último procesado:</span>
                    <span className="font-medium text-zinc-700">
                      {cronStatus?.whatsapp?.recentLogs?.[0]?.sent_at 
                        ? formatRelativeTime(cronStatus.whatsapp.recentLogs[0].sent_at) 
                        : 'Sin registros recientes'}
                    </span>
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setCronLogsModal('whatsapp')}
                className="w-full py-2 bg-zinc-100 hover:bg-zinc-200 text-zinc-700 text-[11.5px] font-bold rounded-xl transition flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Eye size={13} />
                <span>Ver historial reciente ({cronStatus?.whatsapp?.recentLogs?.length || 0})</span>
              </button>
            </div>

            {/* Card 2: OTA Guest Messaging */}
            <div className="p-4 rounded-2xl border border-zinc-200/80 bg-zinc-50/50 hover:bg-white hover:border-zinc-300 transition-all flex flex-col justify-between">
              <div>
                <div className="flex items-start justify-between gap-2 mb-2">
                  <div className="flex items-center gap-2">
                    <div className="w-7 h-7 rounded-lg bg-blue-100 text-blue-700 flex items-center justify-center shrink-0">
                      <Clock size={14} />
                    </div>
                    <div>
                      <h4 className="text-[12.5px] font-bold text-zinc-900 leading-tight">Mensajería OTA / Channel</h4>
                      <span className="text-[10px] font-mono text-zinc-500">/api/cron/ota-messages</span>
                    </div>
                  </div>
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-bold bg-blue-100 text-blue-800 border border-blue-200">
                    <span className="w-1.5 h-1.5 rounded-full bg-blue-600 animate-pulse" />
                    Activo
                  </span>
                </div>
                <p className="text-[11.5px] text-zinc-600 leading-snug mb-3">
                  Sincronización y respuesta directa en la bandeja de Booking.com, Airbnb y Expedia mediante Beds24.
                </p>
                <div className="space-y-1 text-[11px] text-zinc-600 bg-white p-2.5 rounded-xl border border-zinc-200/60 mb-3">
                  <div className="flex justify-between">
                    <span className="text-zinc-400">Frecuencia:</span>
                    <span className="font-semibold text-zinc-800">Cada 5 minutos</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-zinc-400">Acciones últimas 24h:</span>
                    <span className="font-bold text-blue-700">
                      {cronStatus?.ota?.actions24h ?? '...'} acciones
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-zinc-400">Última acción:</span>
                    <span className="font-medium text-zinc-700">
                      {cronStatus?.ota?.recentLogs?.[0]?.created_at 
                        ? formatRelativeTime(cronStatus.ota.recentLogs[0].created_at) 
                        : 'Sin registros recientes'}
                    </span>
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setCronLogsModal('ota')}
                className="w-full py-2 bg-zinc-100 hover:bg-zinc-200 text-zinc-700 text-[11.5px] font-bold rounded-xl transition flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Eye size={13} />
                <span>Ver historial OTA ({cronStatus?.ota?.recentLogs?.length || 0})</span>
              </button>
            </div>

            {/* Card 3: Storage Hygiene & File Cleanup */}
            <div className="p-4 rounded-2xl border border-zinc-200/80 bg-zinc-50/50 hover:bg-white hover:border-zinc-300 transition-all flex flex-col justify-between">
              <div>
                <div className="flex items-start justify-between gap-2 mb-2">
                  <div className="flex items-center gap-2">
                    <div className="w-7 h-7 rounded-lg bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
                      <Database size={14} />
                    </div>
                    <div>
                      <h4 className="text-[12.5px] font-bold text-zinc-900 leading-tight">Higiene de Archivos</h4>
                      <span className="text-[10px] font-mono text-zinc-500">/api/cron/cleanup-files</span>
                    </div>
                  </div>
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-bold bg-zinc-100 text-zinc-800 border border-zinc-200">
                    Programado
                  </span>
                </div>
                <p className="text-[11.5px] text-zinc-600 leading-snug mb-3">
                  Purga automática de fotos de identificaciones y recibos temporales de más de 1 año para mantener el almacenamiento óptimo.
                </p>
                <div className="space-y-1 text-[11px] text-zinc-600 bg-white p-2.5 rounded-xl border border-zinc-200/60">
                  <div className="flex justify-between">
                    <span className="text-zinc-400">Horario Huatulco:</span>
                    <span className="font-semibold text-zinc-800">11:00 PM diario</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-zinc-400">Expresión UTC:</span>
                    <span className="font-mono text-zinc-700">0 5 * * *</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-zinc-400">Criterio:</span>
                    <span className="font-medium text-amber-700">Identificaciones &gt; 365 días</span>
                  </div>
                </div>
              </div>
            </div>

            {/* Card 4: Analytics & Financial Sync */}
            <div className="p-4 rounded-2xl border border-zinc-200/80 bg-zinc-50/50 hover:bg-white hover:border-zinc-300 transition-all flex flex-col justify-between">
              <div>
                <div className="flex items-start justify-between gap-2 mb-2">
                  <div className="flex items-center gap-2">
                    <div className="w-7 h-7 rounded-lg bg-indigo-100 text-indigo-700 flex items-center justify-center shrink-0">
                      <TrendingUp size={14} />
                    </div>
                    <div>
                      <h4 className="text-[12.5px] font-bold text-zinc-900 leading-tight">Analítica y Sincronización</h4>
                      <span className="text-[10px] font-mono text-zinc-500">/api/cron/analytics-sync</span>
                    </div>
                  </div>
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-bold bg-zinc-100 text-zinc-800 border border-zinc-200">
                    Programado
                  </span>
                </div>
                <p className="text-[11.5px] text-zinc-600 leading-snug mb-3">
                  Consolidación de ocupación y conciliación de saldos de Beds24 para el dashboard financiero de gerencia.
                </p>
                <div className="space-y-1 text-[11px] text-zinc-600 bg-white p-2.5 rounded-xl border border-zinc-200/60">
                  <div className="flex justify-between">
                    <span className="text-zinc-400">Horario Huatulco:</span>
                    <span className="font-semibold text-zinc-800">10:00 PM diario</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-zinc-400">Expresión UTC:</span>
                    <span className="font-mono text-zinc-700">0 4 * * *</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-zinc-400">Impacto:</span>
                    <span className="font-medium text-indigo-700">Balance histórico &amp; reportes</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </CollapsibleSection>

      {/* 2.8. PORTAL DE VENTAS Y PAGOS */}
      <CollapsibleSection
        id="portal_pagos"
        icon={<Landmark size={15} strokeWidth={2.5} />}
        title="Portal de ventas y transferencias"
        isOpen={expandedSections.portal_pagos}
        onToggle={() => toggleSection('portal_pagos')}
      >
        <div className="space-y-4 py-1">
          <RatesSyncCard />
          <div className="flex flex-col gap-1">
            <span className="text-[13px] font-bold text-zinc-900">Cuenta de Transferencia por Defecto</span>
            <p className="text-[11.5px] text-zinc-500 font-sans leading-normal">
              Esta es la cuenta bancaria que se asigna automáticamente a las reservaciones creadas desde el Portal de Ventas (<span className="font-mono text-zinc-700 bg-zinc-100 px-1.5 py-0.5 rounded text-[11px]">/public/reservar</span>) y webhooks directos. El huésped verá los datos de esta cuenta en su ficha oficial de transferencia.
            </p>
          </div>

          <div className="space-y-2.5 pt-1">
            {TRANSFER_ACCOUNTS_LIST.map((acc) => {
              const isSelected = defaultTransferAccount === acc.id;
              return (
                <div
                  key={acc.id}
                  onClick={() => !savingTransferAccount && handleSelectDefaultTransferAccount(acc.id as any)}
                  className={`p-3.5 rounded-2xl border transition-all cursor-pointer select-none flex items-start justify-between gap-3 ${
                    isSelected
                      ? 'bg-emerald-50/50 border-emerald-500 ring-1 ring-emerald-500/30 shadow-sm'
                      : 'bg-zinc-50/70 border-zinc-200/80 hover:bg-white hover:border-zinc-300'
                  } ${savingTransferAccount ? 'opacity-60 pointer-events-none' : ''}`}
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 mt-0.5 ${
                      isSelected ? 'bg-emerald-600 text-white shadow-sm' : 'bg-zinc-200/70 text-zinc-600'
                    }`}>
                      <Landmark size={17} />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-[13.5px] font-bold text-zinc-900">{acc.bank}</span>
                        <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded border bg-zinc-100 text-zinc-600 border-zinc-200">
                          {acc.currency}
                        </span>
                        {isSelected && (
                          <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-300/50 flex items-center gap-1">
                            <Check size={11} strokeWidth={3} /> Activa por Defecto
                          </span>
                        )}
                      </div>
                      <p className="text-[12px] font-medium text-zinc-700 mt-0.5 truncate">
                        Titular: <span className="font-semibold text-zinc-900">{acc.holder}</span>
                      </p>
                      {acc.clabe && (
                        <p className="text-[11.5px] font-mono text-zinc-600 mt-0.5">
                          CLABE: <span className="tracking-wider font-semibold text-zinc-900">{acc.clabe}</span>
                          {acc.account && <span className="ml-2 font-sans text-zinc-500">· Cuenta: <span className="font-mono text-zinc-800">{acc.account}</span></span>}
                        </p>
                      )}
                      {acc.url && (
                        <p className="text-[11px] font-mono text-zinc-500 mt-0.5 truncate">
                          Enlace: <span className="text-indigo-600 underline">{acc.url}</span>
                        </p>
                      )}
                      <p className="text-[10.5px] text-zinc-400 mt-1 italic">
                        {acc.badge}
                      </p>
                    </div>
                  </div>

                  <div className="shrink-0 pt-1">
                    <div className={`w-5 h-5 rounded-full border flex items-center justify-center transition-all ${
                      isSelected ? 'border-emerald-600 bg-emerald-600 text-white' : 'border-zinc-300 bg-white'
                    }`}>
                      {isSelected && <Check size={12} strokeWidth={3} />}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="bg-amber-50/70 border border-amber-200/80 rounded-xl p-3 flex items-start gap-2.5 mt-2">
            <span className="text-sm">💡</span>
            <p className="text-[11px] text-amber-900 leading-relaxed font-sans">
              <strong className="font-semibold">Nota operativa:</strong> Esta selección define la cuenta predeterminada para nuevas reservas directas. Si para una reserva específica necesitas cambiar la cuenta (por ejemplo de Santander a Wise para un huésped extranjero), puedes cambiarla en cualquier momento desde <strong>Reservaciones</strong> o <strong>Recepción</strong> en el cajón lateral de la reserva (sección <em>Portal de Huésped</em>).
            </p>
          </div>
        </div>
      </CollapsibleSection>

      {/* 3. CONFIGURACIÓN CONTABLE */}
      <CollapsibleSection
        id="contable"
        icon={<Database size={15} strokeWidth={2.5} />}
        title="Cuentas contables"
        isOpen={expandedSections.contable}
        onToggle={() => toggleSection('contable')}
      >
        <div className="divide-y divide-zinc-100">
          <Row label="Acomodar Cuentas" onPress={() => setShowAccounts(true)} />
        </div>
      </CollapsibleSection>

      {/* 3.5. TARIFAS */}
      <CollapsibleSection
        id="tarifas"
        icon={<TrendingUp size={15} strokeWidth={2.5} />}
        title="Tarifas"
        isOpen={expandedSections.tarifas}
        onToggle={() => toggleSection('tarifas')}
      >
        <div className="divide-y divide-zinc-100">
          <Row label="Sincronizador Beds24" onPress={() => router.push('/precios')} />
        </div>
      </CollapsibleSection>

      {/* 4. CATÁLOGO DE EMPLEADOS */}
      <CollapsibleSection
        id="empleados"
        icon={<Users size={15} strokeWidth={2.5} />}
        title="Empleados"
        isOpen={expandedSections.empleados}
        onToggle={() => toggleSection('empleados')}
        headerAddon={
          <button 
            onClick={() => openEditEmployee()} 
            className="text-[12px] font-bold bg-zinc-900 text-white px-3 py-2 rounded-lg active:scale-95 transition-transform flex items-center gap-1 cursor-pointer select-none shrink-0"
          >
            <Plus size={13} strokeWidth={2.6} /> Nuevo
          </button>
        }
      >
        <div className="divide-y divide-zinc-100 -mx-4 -my-4 overflow-hidden">
          {isLoadingEmployees ? (
            <div className="p-6 text-center text-zinc-400 text-xs font-medium flex items-center justify-center gap-2">
              <div className="w-3.5 h-3.5 border-2 border-zinc-200 border-t-zinc-600 rounded-full animate-spin" />
              Cargando plantilla de personal...
            </div>
          ) : employees.length === 0 ? (
            <div className="p-6 text-center text-zinc-400 text-xs font-medium">
              No hay empleados registrados. Crea uno nuevo.
            </div>
          ) : (
            employees.map((emp, index) => {
              const deptLabel = {
                recepcion: 'Recepción',
                limpieza: 'Limpieza',
                mantenimiento: 'Mantenimiento'
              }[emp.department as 'recepcion' | 'limpieza' | 'mantenimiento'] || emp.department;
              const deptBg = {
                recepcion: 'bg-indigo-50 text-indigo-600 border-indigo-100/50',
                limpieza: 'bg-amber-50 text-amber-600 border-amber-100/50',
                mantenimiento: 'bg-rose-50 text-rose-600 border-rose-100/50'
              }[emp.department as 'recepcion' | 'limpieza' | 'mantenimiento'] || 'bg-zinc-50 text-zinc-600';

              return (
                <div key={`${emp.employee_num}-${emp.full_name}-${emp.department}`} className="flex items-center justify-between p-4 hover:bg-zinc-50/40 transition-colors">
                  <div className="min-w-0">
                    <h4 className="text-[14px] font-bold text-zinc-900 leading-tight">{emp.full_name}</h4>
                    <div className="flex items-center gap-2 mt-1">
                      <span className="text-[10px] font-bold text-indigo-600 bg-indigo-50/50 px-1.5 py-0.5 rounded border border-indigo-100/50 font-mono">
                        PIN: {emp.employee_num}
                      </span>
                      <span className={`text-[10px] font-black uppercase px-2 py-0.5 rounded border ${deptBg}`}>
                        {deptLabel}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-0.5 shrink-0">
                    <button 
                      onClick={() => handleMoveEmployee(index, 'up')}
                      disabled={index === 0}
                      className="p-1.5 rounded-lg hover:bg-zinc-100 text-zinc-400 hover:text-zinc-700 disabled:opacity-30 disabled:pointer-events-none transition-colors"
                      title="Mover arriba"
                    >
                      <ChevronUp size={13} />
                    </button>
                    <button 
                      onClick={() => handleMoveEmployee(index, 'down')}
                      disabled={index === employees.length - 1}
                      className="p-1.5 rounded-lg hover:bg-zinc-100 text-zinc-400 hover:text-zinc-700 disabled:opacity-30 disabled:pointer-events-none transition-colors"
                      title="Mover abajo"
                    >
                      <ChevronDown size={13} />
                    </button>

                    <div className="w-px h-5 bg-zinc-100 mx-1"></div>

                    <button 
                      onClick={() => openEditEmployee(emp)} 
                      className="p-2 rounded-lg hover:bg-zinc-100 text-zinc-500 hover:text-zinc-800 transition-colors"
                      title="Editar Empleado"
                    >
                      <Edit2 size={14} />
                    </button>
                    <button 
                      onClick={() => handleDeleteEmployee(emp)} 
                      className="p-2 rounded-lg hover:bg-rose-50 text-zinc-500 hover:text-rose-600 transition-colors"
                      title="Dar de Baja"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </CollapsibleSection>

      {/* 5. DEPURACIÓN Y LIMPIEZA DE DATOS */}
      <CollapsibleSection
        id="depuracion"
        icon={<Sparkles size={15} className="text-zinc-700" />}
        title="Depuración de datos"
        isOpen={expandedSections.depuracion}
        onToggle={() => toggleSection('depuracion')}
      >
        <div className="space-y-4">
          <p className="text-[12px] text-zinc-500 font-semibold leading-normal">
            Administra y depura registros históricos del sistema de forma masiva para mantener un rendimiento óptimo.
          </p>

          {/* Selector de Tabs de Depuración */}
          <div className="flex bg-zinc-100 p-1 rounded-xl gap-1 select-none">
            <button 
              onClick={() => { setDepurarTab('logs'); setDepurarSelectedIds(new Set()); }}
              className={`flex-1 py-2 text-[11px] font-bold rounded-lg transition-all flex items-center justify-center gap-1.5 cursor-pointer ${depurarTab === 'logs' ? 'bg-white text-zinc-950 shadow-sm border border-zinc-200/20' : 'text-zinc-500 hover:text-zinc-800'}`}
            >
              <History size={12} />
              <span>Auditoría ({depurarLogs.length})</span>
            </button>
            <button 
              onClick={() => { setDepurarTab('tasks'); setDepurarSelectedIds(new Set()); }}
              className={`flex-1 py-2 text-[11px] font-bold rounded-lg transition-all flex items-center justify-center gap-1.5 cursor-pointer ${depurarTab === 'tasks' ? 'bg-white text-zinc-950 shadow-sm border border-zinc-200/20' : 'text-zinc-500 hover:text-zinc-800'}`}
            >
              <Wrench size={12} />
              <span>MTTO Resuelto ({depurarTasks.length})</span>
            </button>
          </div>

          {/* Acciones y Selección por lote */}
          <div className="bg-app border border-zinc-200/60 p-3 rounded-2xl space-y-3">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-[10px] font-black text-zinc-500 uppercase tracking-widest mr-1">Selección rápida:</span>
              <button 
                onClick={() => handleDepurarQuickSelect(30)}
                className="px-2.5 py-1.5 bg-white border border-zinc-200 text-zinc-700 hover:bg-zinc-100 rounded-xl text-[10px] font-bold transition-all cursor-pointer"
              >
                &gt; 30 días
              </button>
              <button 
                onClick={() => handleDepurarQuickSelect(90)}
                className="px-2.5 py-1.5 bg-white border border-zinc-200 text-zinc-700 hover:bg-zinc-100 rounded-xl text-[10px] font-bold transition-all cursor-pointer"
              >
                &gt; 90 días
              </button>
              <button 
                onClick={handleDepurarSelectAll}
                className="px-2.5 py-1.5 bg-white border border-zinc-200 text-zinc-700 hover:bg-zinc-100 rounded-xl text-[10px] font-bold transition-all cursor-pointer"
              >
                Todos
              </button>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-zinc-200/50">
              <span className="text-[12px] font-bold text-zinc-700">
                Seleccionados: <span className="text-zinc-950 font-black">{depurarSelectedIds.size}</span>
              </span>
              <div className="flex items-center gap-2 flex-wrap justify-end">
                <button
                  onClick={handleDepurarExportJSON}
                  disabled={depurarSelectedIds.size === 0}
                  className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1 px-3 py-2 bg-white border border-zinc-200 hover:border-zinc-300 text-zinc-700 disabled:opacity-50 rounded-xl text-[11px] font-extrabold transition-all cursor-pointer"
                >
                  <Download size={13} />
                  <span>Descargar JSON</span>
                </button>
                <button
                  onClick={handleDepurarExportCSV}
                  disabled={depurarSelectedIds.size === 0}
                  className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1 px-3 py-2 bg-white border border-zinc-200 hover:border-zinc-300 text-zinc-700 disabled:opacity-50 rounded-xl text-[11px] font-extrabold transition-all cursor-pointer"
                >
                  <Download size={13} />
                  <span>Descargar CSV</span>
                </button>
                <button
                  onClick={() => setShowPurgeConfirmModal(true)}
                  disabled={depurarSelectedIds.size === 0}
                  className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1 px-3.5 py-2 bg-rose-600 hover:bg-rose-500 text-white disabled:opacity-45 rounded-xl text-[11px] font-black tracking-wide shadow-sm active:scale-[0.97] transition-all cursor-pointer"
                >
                  <Trash2 size={13} />
                  <span>Purgar</span>
                </button>
              </div>
            </div>
          </div>

          {/* Tabla de registros (Scrollable horizontal) */}
          <div className="border border-zinc-200 rounded-2xl overflow-hidden flex flex-col bg-white">
            {isLoadingDepurar ? (
              <div className="p-10 flex justify-center items-center gap-2 text-zinc-400 text-xs font-semibold">
                <div className="w-4 h-4 border-2 border-zinc-200 border-t-zinc-600 rounded-full animate-spin" />
                <span>Cargando historial...</span>
              </div>
            ) : activeDepurarData.length === 0 ? (
              <div className="p-10 text-center text-zinc-400 text-[12px] font-semibold">
                No hay registros resueltos/antiguos en esta sección.
              </div>
            ) : (
              <div className="overflow-x-auto max-h-[300px] scrollbar-thin">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-zinc-50 border-b border-zinc-200 text-[10px] font-bold text-zinc-400 uppercase tracking-wider select-none">
                      <th className="p-3 w-10 text-center">
                        <input 
                          type="checkbox"
                          checked={depurarSelectedIds.size === activeDepurarData.length}
                          onChange={handleToggleDepurarAll}
                          className="w-3.5 h-3.5 rounded border-zinc-300 text-zinc-900 focus:ring-zinc-900 cursor-pointer"
                        />
                      </th>
                      <th className="p-3">Fecha</th>
                      {depurarTab === 'logs' ? (
                        <>
                          <th className="p-3">Empleado</th>
                          <th className="p-3">Módulo</th>
                          <th className="p-3">Acción</th>
                          <th className="p-3">Detalles</th>
                        </>
                      ) : (
                        <>
                          <th className="p-3">Ubicación</th>
                          <th className="p-3">Reportado Por</th>
                          <th className="p-3">Descripción</th>
                        </>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100">
                    {activeDepurarData.map((item) => {
                      const isChecked = depurarSelectedIds.has(String(item.id));
                      const itemDateStr = format(new Date(item.created_at || item.resolved_at), 'dd/MM/yyyy HH:mm', { locale: es });
                      
                      return (
                        <tr 
                          key={item.id}
                          onClick={() => handleToggleDepurarRow(String(item.id))}
                          className={`hover:bg-zinc-50/50 transition-colors cursor-pointer text-[11.5px] ${isChecked ? 'bg-zinc-50' : ''}`}
                        >
                          <td className="p-3 text-center" onClick={(e) => e.stopPropagation()}>
                            <input 
                              type="checkbox"
                              checked={isChecked}
                              onChange={() => handleToggleDepurarRow(String(item.id))}
                              className="w-3.5 h-3.5 rounded border-zinc-300 text-zinc-900 focus:ring-zinc-900 cursor-pointer"
                            />
                          </td>
                          <td className="p-3 font-semibold text-zinc-700 whitespace-nowrap">{itemDateStr}</td>
                          
                          {depurarTab === 'logs' ? (
                            <>
                              <td className="p-3 font-bold text-zinc-900 truncate max-w-[100px]">{item.employee_name || 'Sistema'}</td>
                              <td className="p-3 text-[10px] font-black uppercase text-zinc-500">
                                <span className="bg-zinc-100 px-1 py-0.5 border border-zinc-200 rounded">
                                  {item.module}
                                </span>
                              </td>
                              <td className="p-3 text-zinc-800 whitespace-nowrap">{item.action?.replace(/_/g, ' ')}</td>
                              <td className="p-3 text-zinc-500 truncate max-w-[160px] font-medium">{item.details}</td>
                            </>
                          ) : (
                            <>
                              <td className="p-3 font-extrabold text-zinc-600">{item.room || 'General'}</td>
                              <td className="p-3 font-bold text-zinc-950">{item.reported_by}</td>
                              <td className="p-3 text-zinc-500 truncate max-w-[200px] font-medium">{item.description}</td>
                            </>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </CollapsibleSection>

      <div className="mt-8 mb-4">
        <button 
          onClick={handleLogout}
          className="w-full py-3.5 rounded-2xl border border-rose-200/80 bg-white text-rose-600 font-semibold text-[15px] text-center hover:bg-rose-50 transition-colors active:scale-[0.99] flex items-center justify-center gap-2"
        >
          <LogOut size={16}/>
          Cerrar sesión
        </button>
      </div>

      {/* Modal cambio PIN */}
      {pinModal && (
        <>
          <div className="fixed inset-0 bg-zinc-900/40 z-[90]" onClick={() => setPinModal(null)} />
          <div className="fixed bottom-0 left-0 right-0 z-[100] bg-white rounded-t-3xl shadow-2xl p-5 pb-16 pb-safe space-y-4 animate-in slide-in-from-bottom-8 duration-300">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Key size={16} className="text-zinc-600"/>
                <h3 className="font-bold text-zinc-900 text-base">
                  PIN {pinModal === 'admin' ? 'Finanzas' : pinModal === 'recepcion' ? 'Recepción' : pinModal === 'staff_limpieza' ? 'Limpieza' : pinModal === 'staff_inventario' ? 'Inventario' : 'Mantenimiento'}
                </h3>
              </div>
              <button onClick={() => setPinModal(null)} className="p-2 rounded-xl hover:bg-zinc-100 transition-colors">
                <X size={18} className="text-zinc-500"/>
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="text-xs font-semibold text-zinc-500 uppercase tracking-wide mb-1.5 block">Nuevo PIN</label>
                <div className="relative">
                  <input
                    type={showPins ? 'text' : 'password'}
                    inputMode="numeric"
                    maxLength={4}
                    value={newPin}
                    onChange={e => setNewPin(e.target.value.replace(/\D/g,''))}
                    placeholder="4 dígitos"
                    className="w-full bg-zinc-50 border border-zinc-200 rounded-xl px-4 py-3 text-sm font-mono text-zinc-800 focus:outline-none focus:ring-2 focus:ring-zinc-800 placeholder:text-zinc-300 pr-12"
                  />
                  <button onClick={() => setShowPins(v => !v)} className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-600">
                    {showPins ? <EyeOff size={16}/> : <Eye size={16}/>}
                  </button>
                </div>
              </div>
              <div>
                <label className="text-xs font-semibold text-zinc-500 uppercase tracking-wide mb-1.5 block">Confirmar Nuevo PIN</label>
                <input
                  type={showPins ? 'text' : 'password'}
                  inputMode="numeric"
                  maxLength={4}
                  value={confirmPin}
                  onChange={e => setConfirmPin(e.target.value.replace(/\D/g,''))}
                  placeholder="Repite el nuevo PIN"
                  className="w-full bg-zinc-50 border border-zinc-200 rounded-xl px-4 py-3 text-sm font-mono text-zinc-800 focus:outline-none focus:ring-2 focus:ring-zinc-800 placeholder:text-zinc-300"
                />
              </div>
              {pinError   && <p className="text-red-500 text-xs font-medium">{pinError}</p>}
              {pinSuccess && <p className="text-emerald-600 text-xs font-semibold">{pinSuccess}</p>}
            </div>

            <button
              onClick={savePinChange}
              className="w-full flex items-center justify-center gap-2 bg-zinc-900 text-white font-semibold py-3.5 rounded-xl hover:bg-zinc-800 transition-colors"
            >
              <Check size={16}/>
              Guardar Nuevo PIN
            </button>
          </div>
        </>
      )}

      {/* Modal CRUD Empleado */}
      {showEmployeeModal && (
        <>
          <div className="fixed inset-0 bg-zinc-900/40 z-[90]" onClick={() => setShowEmployeeModal(false)} />
          <div className="fixed bottom-0 left-0 right-0 z-[100] bg-white rounded-t-3xl shadow-2xl p-5 pb-16 pb-safe space-y-4 animate-in slide-in-from-bottom-8 duration-300">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Users size={16} className="text-zinc-600"/>
                <h3 className="font-bold text-zinc-900 text-base">
                  {editingEmployee ? 'Editar Ficha de Empleado' : 'Registrar Nuevo Empleado'}
                </h3>
              </div>
              <button onClick={() => setShowEmployeeModal(false)} className="p-2 rounded-xl hover:bg-zinc-100 transition-colors">
                <X size={18} className="text-zinc-500"/>
              </button>
            </div>

            <div className="space-y-4">
              <div>
                <label className="text-[11px] font-bold text-zinc-400 uppercase tracking-wide mb-1.5 block">Nombre Completo</label>
                <input
                  type="text"
                  value={formEmployeeName}
                  onChange={e => setFormEmployeeName(e.target.value)}
                  placeholder="Ej. Sofía Alarcón"
                  className="w-full bg-zinc-50 border border-zinc-200 rounded-xl px-4 py-3 text-sm text-zinc-800 focus:outline-none focus:ring-2 focus:ring-zinc-900 placeholder:text-zinc-300 font-sans"
                />
              </div>
              
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-[11px] font-bold text-zinc-400 uppercase tracking-wide mb-1.5 block">PIN (3 Dígitos)</label>
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={3}
                    value={formEmployeeNum}
                    onChange={e => setFormEmployeeNum(e.target.value.replace(/\D/g,''))}
                    placeholder="Ej. 101"
                    className="w-full bg-zinc-50 border border-zinc-200 rounded-xl px-4 py-3 text-sm text-zinc-800 focus:outline-none focus:ring-2 focus:ring-zinc-900 placeholder:text-zinc-300 font-mono"
                    disabled={!!editingEmployee} // No permitir cambiar código para evitar colisiones
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-zinc-400 uppercase tracking-wide mb-1.5 block">Departamento</label>
                  <select
                    value={formEmployeeDept}
                    onChange={e => setFormEmployeeDept(e.target.value as 'recepcion' | 'limpieza' | 'mantenimiento')}
                    className="w-full bg-zinc-50 border border-zinc-200 rounded-xl px-4 py-3 text-sm text-zinc-800 focus:outline-none focus:ring-2 focus:ring-zinc-900"
                  >
                    <option value="recepcion">Recepción</option>
                    <option value="limpieza">Limpieza</option>
                    <option value="mantenimiento">Mantenimiento</option>
                  </select>
                </div>
              </div>
            </div>

            <button
              onClick={handleSaveEmployee}
              disabled={isSavingEmployee}
              className="w-full flex items-center justify-center gap-2 bg-zinc-900 text-white font-bold py-3.5 rounded-xl hover:bg-zinc-800 transition-colors disabled:opacity-50 cursor-pointer text-sm"
            >
              {isSavingEmployee ? 'Guardando...' : (
                <>
                  <Check size={16}/>
                  <span>Guardar Empleado</span>
                </>
              )}
            </button>
          </div>
        </>
      )}

      {/* Modal de Advertencia Seguro (Doble Confirmación) de Purga */}
      {showPurgeConfirmModal && (
        <div className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center bg-zinc-900/40 p-4 animate-in fade-in duration-200">
          <div className="bg-white w-full max-w-md rounded-[32px] p-6 shadow-2xl animate-in slide-in-from-bottom-8 duration-300 border border-rose-100">
            <div className="flex justify-between items-center mb-6">
              <h3 className="text-xl font-bold text-zinc-900 flex items-center gap-2">
                <AlertTriangle className="text-rose-600 animate-bounce" size={24} />
                Confirmación de Purga Permanente
              </h3>
              <button onClick={() => setShowPurgeConfirmModal(false)} className="w-8 h-8 flex items-center justify-center bg-zinc-100 rounded-full text-zinc-500 hover:bg-zinc-200 transition-colors">
                <X size={16} strokeWidth={3} />
              </button>
            </div>

            <div className="space-y-4">
              <div className="bg-rose-50 border border-rose-200 p-4.5 rounded-2xl">
                <p className="text-[13px] font-semibold text-rose-800 leading-relaxed">
                  ⚠️ <strong>¡CUIDADO!</strong> Estás a punto de eliminar de forma permanente <span className="font-black text-rose-900 underline">{depurarSelectedIds.size} registros</span> de la sección <strong>{depurarTab === 'logs' ? 'Historial de Auditoría' : 'Mantenimiento Resuelto'}</strong> de la base de datos de Supabase.
                </p>
                <p className="text-[11.5px] text-rose-700 mt-2 font-medium">
                  Esta acción es física, inmediata e irreversible. Los datos no podrán recuperarse.
                </p>
              </div>

              {/* Checkbox de Confirmación */}
              <label className="flex items-start gap-3 p-3.5 border border-zinc-200 hover:border-zinc-300 rounded-2xl cursor-pointer select-none transition-colors">
                <input 
                  type="checkbox"
                  checked={purgeBackedUpConfirmed}
                  onChange={(e) => setPurgeBackedUpConfirmed(e.target.checked)}
                  className="w-5 h-5 rounded border-zinc-300 text-rose-600 focus:ring-rose-600 mt-0.5 shrink-0"
                />
                <div className="text-[12px] font-bold text-zinc-800 leading-tight">
                  <span>Confirmo que he descargado una copia de seguridad en JSON o CSV y la he guardado en mi equipo local para futuras referencias.</span>
                </div>
              </label>

              {/* Botones de acción final */}
              <div className="flex gap-2.5 pt-2">
                <button
                  onClick={() => setShowPurgeConfirmModal(false)}
                  disabled={isPurging}
                  className="flex-1 py-3.5 bg-zinc-100 border border-zinc-200 text-zinc-700 font-bold rounded-2xl hover:bg-zinc-200 transition-all text-center text-[13px] cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  onClick={handlePurgeSubmit}
                  disabled={!purgeBackedUpConfirmed || isPurging}
                  className="flex-1 py-3.5 bg-rose-600 disabled:opacity-40 hover:bg-rose-700 text-white font-extrabold rounded-2xl transition-all text-center text-[13px] flex items-center justify-center gap-2 cursor-pointer shadow-md"
                >
                  {isPurging ? 'Borrando...' : `Purgar permanentemente ✓`}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal de Logs de Crons (WhatsApp u OTA) */}
      {cronLogsModal && (
        <div className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center bg-zinc-900/40 p-4 animate-in fade-in duration-200">
          <div className="bg-white w-full max-w-lg rounded-[28px] p-5 sm:p-6 shadow-2xl animate-in slide-in-from-bottom-6 duration-300 border border-zinc-200 max-h-[85vh] flex flex-col">
            <div className="flex justify-between items-center pb-4 border-b border-zinc-200">
              <div className="flex items-center gap-2.5">
                <div className={`w-8 h-8 rounded-xl flex items-center justify-center ${cronLogsModal === 'whatsapp' ? 'bg-emerald-100 text-emerald-700' : 'bg-blue-100 text-blue-700'}`}>
                  {cronLogsModal === 'whatsapp' ? <Zap size={16} /> : <Clock size={16} />}
                </div>
                <div>
                  <h3 className="text-base font-black text-zinc-900">
                    {cronLogsModal === 'whatsapp' ? 'Últimos Envíos de WhatsApp' : 'Últimas Acciones OTA'}
                  </h3>
                  <p className="text-[11px] text-zinc-500">Procesados automáticamente por Vercel Cron</p>
                </div>
              </div>
              <button 
                onClick={() => setCronLogsModal(null)} 
                className="w-8 h-8 flex items-center justify-center bg-zinc-100 rounded-full text-zinc-500 hover:bg-zinc-200 transition-colors"
              >
                <X size={16} strokeWidth={2.5} />
              </button>
            </div>

            <div className="overflow-y-auto py-3 space-y-2.5 flex-1 pr-1">
              {cronLogsModal === 'whatsapp' ? (
                cronStatus?.whatsapp?.recentLogs?.length > 0 ? (
                  cronStatus.whatsapp.recentLogs.map((log: any) => {
                    const badge = formatTemplateBadge(log.template_name);
                    return (
                      <div key={log.id} className="p-3 bg-zinc-50 rounded-xl border border-zinc-200/80 flex flex-col gap-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md border ${badge.color}`}>
                            {badge.label}
                          </span>
                          <span className="text-[11px] text-zinc-500 font-medium">
                            {formatRelativeTime(log.sent_at)}
                          </span>
                        </div>
                        <div className="flex items-center justify-between text-[12px] text-zinc-700 pt-0.5">
                          <span className="font-mono text-zinc-800 font-semibold">{log.phone || 'Sin teléfono'}</span>
                          <span className="text-[11px] font-mono text-zinc-400">Reserva: #{log.reservation_id || 'N/A'}</span>
                        </div>
                        {log.status && (
                          <div className="text-[10.5px] text-emerald-600 font-medium flex items-center gap-1">
                            <Check size={12} strokeWidth={3} />
                            <span className="capitalize">{log.status}</span>
                          </div>
                        )}
                      </div>
                    );
                  })
                ) : (
                  <div className="text-center py-8 text-zinc-400 text-[13px]">
                    No hay envíos registrados en el historial reciente.
                  </div>
                )
              ) : (
                cronStatus?.ota?.recentLogs?.length > 0 ? (
                  cronStatus.ota.recentLogs.map((log: any) => (
                    <div key={log.id} className="p-3 bg-zinc-50 rounded-xl border border-zinc-200/80 flex flex-col gap-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-md border bg-blue-100 text-blue-800 border-blue-200">
                          {log.channel || 'Canal OTA'}
                        </span>
                        <span className="text-[11px] text-zinc-500 font-medium">
                          {formatRelativeTime(log.created_at)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-[12px] text-zinc-800 font-bold">
                        <span>{log.guest_name || 'Huésped'}</span>
                        <span className="text-[11px] font-mono text-zinc-400 font-normal">ID: {log.booking_id || 'N/A'}</span>
                      </div>
                      {log.template_type && (
                        <span className="text-[11px] text-zinc-600 italic">
                          Tipo: {log.template_type}
                        </span>
                      )}
                    </div>
                  ))
                ) : (
                  <div className="text-center py-8 text-zinc-400 text-[13px]">
                    No hay registros de mensajería OTA reciente.
                  </div>
                )
              )}
            </div>

            <div className="pt-3 border-t border-zinc-200">
              <button
                type="button"
                onClick={() => setCronLogsModal(null)}
                className="w-full py-2.5 bg-zinc-900 hover:bg-zinc-800 text-white font-bold rounded-xl text-[12.5px] transition cursor-pointer"
              >
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Floating Toast Notification */}
      {toastMessage && (
        <div className="fixed bottom-6 left-4 right-4 z-[9999] animate-in fade-in slide-in-from-bottom-5">
          <div className="bg-zinc-900 text-white text-[13.5px] font-bold px-5 py-4 rounded-2xl text-center shadow-2xl flex items-center justify-center gap-2.5 max-w-md mx-auto border border-zinc-800">
            <CheckCircle2 size={16} className="text-emerald-400 shrink-0" />
            <span>{toastMessage}</span>
          </div>
        </div>
      )}

      {showAccounts && <AccountsManager accounts={accounts} onChange={setAccounts} onReload={fetchAccounts} onClose={() => setShowAccounts(false)} />}
    </div>
  );
}
