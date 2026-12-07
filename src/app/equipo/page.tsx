"use client";

import { useState, useEffect, useRef } from 'react';
import { createDbClient } from '@/lib/db-client';
import { format } from 'date-fns';
import { es } from 'date-fns/locale';
import { Plus, Users, Send, CheckCircle2, AlertCircle, Download, Paperclip, Receipt, FileText, PiggyBank, Clock, Calendar, X, Trash2, MessageSquare, Camera } from 'lucide-react';
import Link from 'next/link';
import { getRole } from '@/lib/auth';
import { hotelToday } from '@/lib/hotel-date';
import { Avatar } from '@/components/ui/Avatar';
import { StatTile } from '@/components/ui/StatTile';

// Base de datos a través de la pasarela del servidor (/api/db): requiere sesión y no usa la clave pública de Supabase
const supabase = createDbClient();

const normalizeText = (text: string) => 
  (text || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();


type PayrollRecord = {
  id: string;
  created_at: string;
  employee_name: string;
  employee_phone: string;
  amount: number;
  type: 'nomina' | 'anticipo' | 'bono';
  period: string;
  notes: string;
  document_url?: string;
  whatsapp_sent: boolean;
  comprobante_sent?: boolean;
};

// La tabla payroll solo la toca el servidor (/api/payroll/records, solo administrador)
const JSON_HEADERS = { 'Content-Type': 'application/json' };

async function updatePayrollFlags(id: string, flags: { whatsapp_sent?: boolean; comprobante_sent?: boolean }) {
  try {
    await fetch('/api/payroll/records', { method: 'PATCH', headers: JSON_HEADERS, body: JSON.stringify({ id, ...flags }) });
  } catch (err) {
    console.error('Error actualizando el estado del aviso de nómina:', err);
  }
}

function parseAttendanceLogs(text: string) {
  if (!text) return [];
  const lines = text.split('\n');
  const dayNames = ['lunes', 'martes', 'miércoles', 'miercoles', 'jueves', 'viernes', 'sábado', 'sabado', 'domingo'];
  const logs: { day: string; date: string; entry: string; exit: string }[] = [];
  
  for (const line of lines) {
    const trimmed = line.trim();
    const lower = trimmed.toLowerCase();
    const matchedDay = dayNames.find(day => lower.startsWith(day));
    
    if (matchedDay) {
      const dateMatch = trimmed.match(/\d{1,2}\/[a-zA-Zúíáéó\d]+/);
      const timeMatches = trimmed.match(/(\d{1,2}:\d{2}\s*(?:am|pm|AM|PM))/g);
      
      if (dateMatch && timeMatches) {
        logs.push({
          day: matchedDay.charAt(0).toUpperCase() + matchedDay.slice(1),
          date: dateMatch[0],
          entry: timeMatches[0] || '—',
          exit: timeMatches[1] || '—'
        });
      }
    }
  }
  return logs;
}

function parseExcelPayroll(text: string) {
  if (!text) return null;
  
  const nameMatch = text.match(/\*([^*]+)\*/);
  const employeeName = nameMatch ? nameMatch[1].trim() : '';

  const digitsMatch = text.replace(/\s+/g, '').match(/(\d{13})/);
  let employeePhone = '';
  let employeePin = '';
  if (digitsMatch) {
    employeePhone = '52' + digitsMatch[1].slice(0, 10);
    employeePin = digitsMatch[1].slice(10);
  } else {
    const tenDigits = text.replace(/\s+/g, '').match(/(\d{10})/);
    if (tenDigits) {
      employeePhone = '52' + tenDigits[1];
    }
  }

  const amountMatch = text.match(/TOTAL\s+A\s+DEPOSITAR\s*……?\s*\$?\s*([\d,]+)/i) || 
                      text.match(/TOTAL\s+A\s+DEPOSITAR[^\d]*([\d,]+)/i);
  const amount = amountMatch ? Number(amountMatch[1].replace(/,/g, '')) : 0;

  const periodMatch = text.match(/^([\d]{1,2}\s+de\s+[a-zA-ZáéíóúÁÉÍÓÚ]+\s+de\s+\d{4})/i) ||
                      text.match(/([\d]{1,2}\s+de\s+[a-zA-ZáéíóúÁÉÍÓÚ]+\s+de\s+\d{4})/i);
  let period = periodMatch ? periodMatch[1].trim() : '';
  
  if (!period) {
    period = '1ra Quincena ' + format(new Date(), 'MMM', { locale: es });
  }

  return {
    employeeName,
    employeePhone,
    employeePin,
    amount,
    period
  };
}

function parseNotesForReceipt(text: string) {
  if (!text) return null;

  const getAmount = (regex: RegExp) => {
    const match = text.match(regex);
    return match ? Number(match[1].replace(/,/g, '')) : 0;
  };

  const baseSalary = getAmount(/NOMINA\s+QUINCENAL[^\d]*([\d,]+)/i);
  const daysWorked = getAmount(/DIAS\s+LAB\+VAC[^\d]*([\d,]+)/i);
  const retardos = getAmount(/RETARDOS[^\d]*([\d,]+)/i);
  const penalizacionPuntualidad = getAmount(/PENALIZACION\s+PUNTUALIDAD[^\d]*([\d,]+)/i);
  const diaFestivo = getAmount(/DIA\s+FESTIVO[^\$]*\$?\s*([\d,]+)/i);
  const bonoApoyoExtras = getAmount(/(?:BONO\s+APOYO|EXTRAS)[^\$]*\$?\s*([\d,]+)/i);

  const integratedNomina = getAmount(/NOMINA\s+INTEGRADA[^\d]*([\d,]+)/i);
  const pagoPrestamos = getAmount(/PAGO\s+PRESTAMOS[^\d]*([\d,]+)/i);
  const adelantoNomina = getAmount(/ADELANTO\s+NOMINA[^\d]*([\d,]+)/i);
  const ahorroQuincenal = getAmount(/AHORRO\s+QUINCENAL[^\d]*([\d,]+)/i);
  const totalDeposit = getAmount(/TOTAL\s+A\s+DEPOSITAR[^\d]*([\d,]+)/i);

  const prestamosRemainingMatch = text.match(/RESTAMOS\s+X\s+PAGAR[^\d]*([\d,]+)\s+de\s+\[?([\d,]+)\]?/i);
  const prestamosRemaining = prestamosRemainingMatch ? Number(prestamosRemainingMatch[1].replace(/,/g, '')) : 0;
  const prestamosTotal = prestamosRemainingMatch ? Number(prestamosRemainingMatch[2].replace(/,/g, '')) : 0;

  const ahorroAcumulado = getAmount(/AHORRO\s+ACUMULADO[^\d]*([\d,]+)/i);
  const vacacionesRemaining = getAmount(/VACACIONES\s+X\s+TOMAR[^\d]*([\d,]+)/i);

  const attendanceLogs = parseAttendanceLogs(text);

  return {
    baseSalary,
    daysWorked,
    retardos,
    penalizacionPuntualidad,
    diaFestivo,
    bonoApoyoExtras,
    integratedNomina,
    pagoPrestamos,
    adelantoNomina,
    ahorroQuincenal,
    totalDeposit,
    prestamosRemaining,
    prestamosTotal,
    ahorroAcumulado,
    vacacionesRemaining,
    attendanceLogs
  };
}

export default function EquipoPage() {
  const [records, setRecords] = useState<PayrollRecord[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [showModal, setShowModal] = useState(false);
  
  // Finance integration state
  const [accounts, setAccounts] = useState<any[]>([]);
  const [selectedAccountId, setSelectedAccountId] = useState<string>('');
  
  // Form State
  const [activeFormTab, setActiveFormTab] = useState<'excel' | 'manual'>('excel');
  const [rawText, setRawText] = useState('');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('52'); // Prefijo México por defecto
  const [amount, setAmount] = useState('');
  const [type, setType] = useState<'nomina' | 'anticipo' | 'bono'>('nomina');
  const [period, setPeriod] = useState('1ra Quincena ' + format(new Date(), 'MMM', { locale: es }));
  const [file, setFile] = useState<File | null>(null);
  const comprobanteInputRef = useRef<HTMLInputElement>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [sendWhatsapp, setSendWhatsapp] = useState(true);
  
  // Details Modal State
  const [selectedRecordForDetails, setSelectedRecordForDetails] = useState<PayrollRecord | null>(null);
  const [sendingDetailId, setSendingDetailId] = useState<string | null>(null);

  // Google Sheets sync state
  const [sheetUrl, setSheetUrl] = useState('');
  const [syncedEmployees, setSyncedEmployees] = useState<any[]>([]);
  const [isSyncing, setIsSyncing] = useState(false);
  const [showSyncSettings, setShowSyncSettings] = useState(false);
  const [sheetRows, setSheetRows] = useState<any[]>([]);
  const [isLoadingSheetRows, setIsLoadingSheetRows] = useState(false);
  const [loadedFromSheet, setLoadedFromSheet] = useState(false);
  const [sheetSyncError, setSheetSyncError] = useState(false);
  const [formEmployeeNum, setFormEmployeeNum] = useState('');
  const [employeeQuery, setEmployeeQuery] = useState('');
  const [isDropdownFocused, setIsDropdownFocused] = useState(false);

  // Estados contables del Split Payout (Pagar desde 2 cuentas distintas)
  const [splitPayout, setSplitPayout] = useState(false);
  const [accountIdA, setAccountIdA] = useState('');
  const [amountA, setAmountA] = useState('');
  const [accountIdB, setAccountIdB] = useState('');
  const [amountB, setAmountB] = useState('');

  const handleSelectEmployee = (emp: any) => {
    setFormEmployeeNum(emp.employee_num);
    setName(emp.full_name);
    if (emp.phone) {
      setPhone(emp.phone);
    }
    
    // Importación inteligente desde Google Sheets usando el No. Empleado
    const sheetMatch = sheetRows.find(row => {
      const rowNum = String(row['no. empleado'] || row['no_empleado'] || row['num'] || row['codigo'] || '').trim();
      return rowNum === String(emp.employee_num).trim();
    });
    
    if (sheetMatch) {
      // Extraer y limpiar Whatsapp
      const rawPhone = sheetMatch['whatsapp'] || sheetMatch['telefono'] || sheetMatch['teléfono'] || '';
      const cleanPhone = rawPhone.replace(/\D/g, '');
      if (cleanPhone) {
        setPhone(cleanPhone.startsWith('52') ? cleanPhone : '52' + cleanPhone);
      }

      // Extraer y limpiar monto (= TOTAL A DEPOSITAR)
      const rawAmount = sheetMatch['= total a depositar'] || sheetMatch['total a depositar'] || '';
      const cleanAmount = rawAmount.replace(/[^\d.]/g, '');
      if (cleanAmount) {
        setAmount(cleanAmount);
      }

      // Helper flexible para extraer valores de celdas con fallbacks
      const getVal = (colNames: string[], defaultValue: string = '$0.00') => {
        for (const colName of colNames) {
          const val = sheetMatch[colName.toLowerCase().trim()];
          if (val !== undefined && val !== null && val.trim() !== '') {
            return val.trim();
          }
        }
        return defaultValue;
      };

      // Construir desglose de conceptos idéntico al Excel (Línea por Línea y en Orden)
      const linesArray: string[] = [];

      // Cabecera quincenal y teléfono
      const periodLabel = `Quincena del ${format(new Date(), 'dd/MM/yyyy')}`;
      linesArray.push(`${periodLabel}   ${phone}`);
      linesArray.push(`${emp.employee_num}   *${emp.full_name.toUpperCase()}*`);

      // Función para agregar filas formateadas
      const addRow = (concept: string, colNames: string[], defaultVal: string = '$0.00', dots: string = '......') => {
        const val = getVal(colNames, defaultVal);
        linesArray.push(`${concept}${dots}   ${val}`);
      };

      addRow('NOMINA QUINCENAL', ['nomina quincenal', 'sueldo quincenal', 'sueldo base'], '$0.00', '......');
      addRow('DIAS LAB+VAC', ['dias lab+vac', 'dias trabajados', 'días lab+vac'], '15', '.....');
      addRow('RETARDOS', ['retardos'], '0', '.....');
      addRow('. -PENALIZACION PUNTUALIDAD', ['penalizacion puntualidad', 'penalización puntualidad'], '$0.00', '.....');

      // Buscar si el título de Día Festivo contiene fecha dinámica en el objeto sheetMatch
      const rawFestivoKey = Object.keys(sheetMatch).find(k => k.toLowerCase().includes('dia festivo') || k.toLowerCase().includes('día festivo')) || 'dia festivo';
      let festivoLabel = rawFestivoKey.toUpperCase();
      if (!festivoLabel.startsWith('.')) festivoLabel = `. +${festivoLabel}`;
      addRow(festivoLabel, [rawFestivoKey, 'dia festivo', 'día festivo'], '$0.00', '.....');

      // Buscar si hay columna de extras/bonos
      const rawExtrasKey = Object.keys(sheetMatch).find(k => k.toLowerCase().includes('extras') || k.toLowerCase().includes('bono apoyo')) || '+ extras';
      let extrasLabel = rawExtrasKey.toUpperCase();
      if (!extrasLabel.startsWith('.')) extrasLabel = `. +${extrasLabel}`;
      addRow(extrasLabel, [rawExtrasKey, '+ extras', 'extras', 'bono apoyo', 'bonos'], '$0.00', '.....');

      // Nómina Integrada
      const integratedVal = getVal(['= nomina integrada', 'nomina integrada', 'integrada'], '$0.00');
      linesArray.push(`*. = NOMINA INTEGRADA   ${integratedVal}*`);

      addRow('. - PAGO PRESTAMOS', ['- pago prestamos', 'pago prestamos', 'pago prestamo', 'prestamos'], '$0.00', '.....');
      addRow('. - ADELANTO NOMINA', ['- adelanto nomina', 'adelanto nomina', 'adelanto'], '$0.00', '.....');
      addRow('. - AHORRO QUINCENAL', ['- ahorro quincenal', 'ahorro quincenal', 'ahorro'], '$0.00', '.....');

      // Total a depositar
      const totalDepositVal = getVal(['= total a depositar', 'total a depositar', 'total a pagar', 'neto'], '$0.00');
      linesArray.push(`*. = TOTAL A DEPOSITAR   ${totalDepositVal}*`);

      linesArray.push(''); // Fila vacía divisoria

      // Saldos de control
      const prestamosVal = getVal(['prestamos x pagar', 'prestamos por pagar', 'prestamo restante', 'restamos x pagar'], '$0.00 de []');
      linesArray.push(`PRESTAMOS X PAGAR.....   ${prestamosVal}`);

      const ahorroVal = getVal(['ahorro acumulado', 'ahorro total'], '$0.00');
      linesArray.push(`AHORRO ACUMULADO.....   ${ahorroVal}`);

      const vacacionesVal = getVal(['vacaciones x tomar', 'vacaciones por tomar', 'vacaciones restantes'], '0');
      linesArray.push(`*VACACIONES X TOMAR.....*   ${vacacionesVal}`);

      // Asistencia Bitácora Dinámica (Escanear columnas en formato de fecha como 5/16/2026)
      const attendanceKeys = Object.keys(sheetMatch).filter(key => {
        const k = key.trim();
        return /^\d{1,2}\/\d{1,2}\/\d{2,4}$/.test(k);
      });

      // Ordenar cronológicamente por fecha real
      attendanceKeys.sort((a, b) => {
        const partsA = a.split('/');
        const partsB = b.split('/');
        const dateA = new Date(Number(partsA[2]), Number(partsA[0]) - 1, Number(partsA[1]));
        const dateB = new Date(Number(partsB[2]), Number(partsB[0]) - 1, Number(partsB[1]));
        return dateA.getTime() - dateB.getTime();
      });

      // Helper para convertir fecha a formato legible y súper compacto "Lun 18/05"
      const parseAttendanceDate = (dateStr: string) => {
        const parts = dateStr.split('/');
        if (parts.length === 3) {
          const month = parseInt(parts[0], 10) - 1;
          const day = parseInt(parts[1], 10);
          const year = parseInt(parts[2], 10);
          const date = new Date(year, month, day);
          if (!isNaN(date.getTime())) {
            const daysOfWeek = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
            const dayName = daysOfWeek[date.getDay()];
            const pad = (n: number) => n.toString().padStart(2, '0');
            return `${dayName} ${pad(day)}/${pad(month + 1)}`;
          }
        }
        return dateStr.toUpperCase();
      };

      if (attendanceKeys.length > 0) {
        linesArray.push('ASISTENCIA DE LA QUINCENA:');
        attendanceKeys.forEach(key => {
          const val = sheetMatch[key];
          // Solo mostrar días con asistencia registrada y omitir descansos/ceros
          if (val && val.trim() !== '' && val.trim() !== '0' && val.trim() !== '00  --  00' && val.trim() !== '00 -- 00') {
            const dateLabel = parseAttendanceDate(key);
            // Comprimir horas de "08:10 am  --  04:16 pm" a "08:10am - 04:16pm"
            const compactHours = val.trim()
              .replace(/\s+/g, '')
              .replace(/--/g, ' - ')
              .replace(/am/gi, 'am')
              .replace(/pm/gi, 'pm');
            linesArray.push(`${dateLabel}: ${compactHours}`);
          }
        });
      }

      // Vacaciones en la quincena
      const vacQnaVal = getVal(['vacaciones en la quincena', 'vacaciones quincena'], '0');
      linesArray.push(`*VACACIONES EN LA QUINCENA*   ${vacQnaVal}`);

      // Mensaje de verificación legal al final solicitado por el cliente
      linesArray.push(`*XF VERICA QUE TU NOMINA ESTE CORRECTA. SI NO MANDAME MENSAJE --INMEDIATAMENTE--*                    ${emp.employee_num}`);

      const generatedBreakdown = linesArray.join('\n');
      setRawText(generatedBreakdown);
      setLoadedFromSheet(true);
    } else {
      setLoadedFromSheet(false);
      setAmount('');
      setRawText('');
    }
    
    setEmployeeQuery('');
    setIsDropdownFocused(false);
  };

  const handleExcelPaste = (val: string) => {
    setRawText(val);
    const parsed = parseExcelPayroll(val);
    if (parsed) {
      if (parsed.employeeName) setName(parsed.employeeName);
      if (parsed.employeePhone) setPhone(parsed.employeePhone);
      if (parsed.amount) setAmount(parsed.amount.toString());
      if (parsed.period) setPeriod(parsed.period);
    }
  };
  
  const [retryingId, setRetryingId] = useState<string | null>(null);

  const handleRetryWhatsapp = async (record: PayrollRecord) => {
    setRetryingId(record.id);
    try {
      const waRes = await fetch('/api/payroll/notify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
          phone: record.employee_phone, 
          employeeName: record.employee_name, 
          amount: record.amount.toString(), 
          period: record.period, 
          type: record.type, 
          document_url: record.document_url,
          notes: record.notes
        })
      });
      
      if (waRes.ok) {
        await updatePayrollFlags(record.id, { whatsapp_sent: true });
        alert("¡WhatsApp enviado con éxito!");
        setSelectedRecordForDetails(prev => prev && prev.id === record.id ? { ...prev, whatsapp_sent: true } : prev);
        fetchRecords();
      } else {
        const errData = await waRes.json();
        alert(`Fallo al reenviar WhatsApp: ${errData.error || 'Error de API'}`);
      }
    } catch (err: any) {
      console.error("Error reenviando WA", err);
      alert(`Error al conectar con la API de WhatsApp: ${err.message || err}`);
    } finally {
      setRetryingId(null);
    }
  };
  
  const handleSendVerticalBreakdown = async (record: PayrollRecord) => {
    setSendingDetailId(record.id);
    try {
      const waRes = await fetch('/api/payroll/notify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
          phone: record.employee_phone, 
          employeeName: record.employee_name, 
          amount: record.amount.toString(), 
          period: record.period, 
          type: record.type, 
          notes: record.notes,
          templateName: 'recibo_nomina_vertical'
        })
      });
      
      if (waRes.ok) {
        await updatePayrollFlags(record.id, { comprobante_sent: true });
        alert("¡Recibo detallado y asistencia enviados con éxito!");
        fetchRecords();
      } else {
        const errData = await waRes.json();
        alert(`Fallo al enviar recibo detallado: ${errData.error || 'Error de API'}`);
      }
    } catch (err: any) {
      console.error("Error enviando recibo vertical", err);
      alert(`Error al conectar con la API de WhatsApp: ${err.message || err}`);
    } finally {
      setSendingDetailId(null);
    }
  };


  const fetchLiveSheetRows = async () => {
    setIsLoadingSheetRows(true);
    setSheetSyncError(false);
    try {
      const res = await fetch('/api/payroll/sync');
      if (!res.ok) throw new Error("Fallo de red");
      const data = await res.json();
      if (data.success && Array.isArray(data.rows)) {
        setSheetRows(data.rows);
      } else {
        throw new Error(data.error || "Fallo de parsing");
      }
    } catch (err) {
      console.error("Error al cargar celdas en vivo del Google Sheet:", err);
      setSheetSyncError(true);
    } finally {
      setIsLoadingSheetRows(false);
    }
  };

  const fetchSyncConfig = async () => {
    try {
      const { data: urlData } = await supabase
        .from('settings')
        .select('value')
        .eq('key', 'google_sheet_nominas_url')
        .maybeSingle();
      if (urlData) {
        setSheetUrl(urlData.value);
        fetchLiveSheetRows();
      }

      const { data: empData } = await supabase
        .from('settings')
        .select('value')
        .eq('key', 'official_employees')
        .maybeSingle();
      if (empData && empData.value) {
        setSyncedEmployees(JSON.parse(empData.value));
      }
    } catch (err) {
      console.error("Error cargando configuración de sincronización:", err);
    }
  };

  const handleSyncGoogleSheets = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sheetUrl.trim()) return alert("Por favor ingresa un enlace de Google Sheets válido.");
    
    setIsSyncing(true);
    try {
      const role = getRole() || 'admin';
      // El PIN de administrador ya no se guarda en el navegador: se usa el de esta sesión o se pide
      let pin = sessionStorage.getItem('jaroje_session_pin') || '';
      if (!pin) {
        const entered = prompt('Por seguridad, ingresa el PIN de Administrador para sincronizar el personal:');
        if (!entered) { setIsSyncing(false); return; }
        pin = entered.trim();
      }

      const res = await fetch('/api/payroll/sync', {
        method: 'POST',
        headers: { 
          'Content-Type': 'application/json',
          'x-user-role': role,
          'x-admin-pin': pin
        },
        body: JSON.stringify({ sheetUrl })
      });
      
      const data = await res.json();
      if (res.ok && data.success) {
        alert(`¡Sincronización exitosa! Se importaron ${data.count} empleados de forma correcta.`);
        if (data.employees) {
          setSyncedEmployees(data.employees);
          if (typeof window !== 'undefined') {
            localStorage.setItem('jaroje_official_employees', JSON.stringify(data.employees));
          }
        }
        setShowSyncSettings(false);
      } else {
        alert(`Error al sincronizar: ${data.error || 'Error desconocido'}`);
      }
    } catch (err: any) {
      console.error("Error sincronizando:", err);
      alert(`Error de red o servidor: ${err.message || err}`);
    } finally {
      setIsSyncing(false);
    }
  };

  const fetchRecords = async () => {
    setIsLoading(true);
    try {
      const res = await fetch('/api/payroll/records', { cache: 'no-store' });
      const json = await res.json();
      if (res.ok && json.success) setRecords(json.records || []);
      else console.error("Error fetching payroll:", json.error);
    } catch (error) {
      console.error("Error fetching payroll:", error);
    }
    setIsLoading(false);
  };

  const handleDeleteRecord = async (id: string, employeeName: string, amount: number, period: string) => {
    const confirm = window.confirm(`¿Estás seguro de que deseas eliminar el registro de nómina de ${employeeName} por MX$${amount.toLocaleString('es-MX')} (${period})?\n\nEsta acción eliminará también el registro contable asociado en Finanzas y devolverá el saldo a la cuenta.`);
    if (!confirm) return;

    try {
      // 1. Buscar si hay una transacción en 'finances' para esta nómina para revertirla
      const financeDesc = `Nómina ${period} - Empleado: ${employeeName}`;
      const { data: finRecords } = await supabase
        .from('finances')
        .select('*')
        .eq('description', financeDesc)
        .eq('category', 'Nóminas');

      if (finRecords && finRecords.length > 0) {
        for (const fin of finRecords) {
          // Revertir el balance en la cuenta
          if (fin.account_id) {
            const { data: acc } = await supabase.from('accounts').select('balance').eq('id', fin.account_id).single();
            if (acc) {
              await supabase.from('accounts').update({ balance: acc.balance + fin.amount }).eq('id', fin.account_id);
            }
          }
          // Eliminar transacción en finanzas
          await supabase.from('finances').delete().eq('id', fin.id);
        }
      }

      // 2. Eliminar el registro en payroll
      const delRes = await fetch('/api/payroll/records', { method: 'DELETE', headers: JSON_HEADERS, body: JSON.stringify({ id }) });
      const delJson = await delRes.json().catch(() => ({}));
      if (!delRes.ok || !delJson.success) throw new Error(delJson.error || 'No se pudo eliminar el registro de nómina');

      alert("Registro de nómina eliminado y saldo contable restaurado con éxito.");
      fetchRecords();
      setSelectedRecordForDetails(null);
    } catch (err) {
      console.error(err);
      alert("Error al eliminar el registro.");
    }
  };

  const fetchAccounts = async () => {
    const { data } = await supabase.from('accounts').select('*').order('sort_index', { ascending: true }).order('name', { ascending: true });
    if (data && data.length > 0) {
      setAccounts(data);
      setSelectedAccountId(data[0].id);
      setAccountIdA(data[0].id);
      setAccountIdB(data[1]?.id || data[0].id);
    }
  };

  useEffect(() => {
    fetchRecords();
    fetchAccounts();
    fetchSyncConfig();
    
    // Abrir automáticamente el modal de nómina si viene del botón FAB (+)
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      if (params.get('action') === 'pay_payroll') {
        setShowModal(true);
      }
    }
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!amount || !name || !phone) return alert("Completa todos los campos obligatorios");
    
    setIsSaving(true);
    
    let document_url = null;

    // 1. Subir archivo si existe
    if (file) {
      const fileExt = file.name.split('.').pop();
      const fileName = `${Date.now()}_${Math.random().toString(36).substring(7)}.${fileExt}`;
      
      const { error: uploadError } = await supabase.storage
        .from('payroll_documents')
        .upload(fileName, file);
        
      if (uploadError) {
        console.error("Error subiendo archivo:", uploadError);
        alert("Hubo un error subiendo el documento. Se guardará el pago sin adjunto.");
      } else {
        const { data: publicUrlData } = supabase.storage
          .from('payroll_documents')
          .getPublicUrl(fileName);
        document_url = publicUrlData.publicUrl;
      }
    }

    // Generar periodo automáticamente a partir de la fecha actual
    const autoPeriod = `Quincena ${format(new Date(), 'dd/MM/yyyy')}`;

    // 2. Guardar en Supabase
    const newRecord = {
      employee_name: name,
      employee_phone: phone,
      amount: Number(amount),
      type,
      period: autoPeriod,
      notes: rawText || '',
      document_url,
      whatsapp_sent: false
    };

    let inserted: any = null;
    let dbError: any = null;
    try {
      const insRes = await fetch('/api/payroll/records', { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(newRecord) });
      const insJson = await insRes.json().catch(() => ({}));
      if (insRes.ok && insJson.success) inserted = insJson.record;
      else dbError = insJson.error || 'Error al guardar la nómina';
    } catch (err) {
      dbError = err;
    }
    
    if (dbError) {
      console.error(dbError);
      alert("Error al guardar en base de datos");
      setIsSaving(false);
      return;
    }

    // 2b. Registrar egreso en FINANZAS (Soporte Split Payout)
    if (inserted) {
      try {
        const currentDate = hotelToday();

        if (splitPayout) {
          // Registro Dividido en dos cuentas contables
          if (accountIdA && Number(amountA) > 0) {
            const accNameA = accounts.find(a => a.id === accountIdA)?.name || 'Cuenta A';
            const financeRecordA = {
              type: 'gasto',
              amount: Number(amountA),
              category: 'Nóminas',
              description: `Nómina - Empleado: ${name} (${accNameA})`,
              account_id: accountIdA,
              payment_method: 'Transferencia',
              date: currentDate
            };
            const { error: errA } = await supabase.from('finances').insert([financeRecordA]);
            if (!errA) {
              const { data: accA } = await supabase.from('accounts').select('balance').eq('id', accountIdA).single();
              if (accA) {
                await supabase.from('accounts').update({ balance: accA.balance - Number(amountA) }).eq('id', accountIdA);
              }
            }
          }

          if (accountIdB && Number(amountB) > 0) {
            const accNameB = accounts.find(a => a.id === accountIdB)?.name || 'Cuenta B';
            const financeRecordB = {
              type: 'gasto',
              amount: Number(amountB),
              category: 'Nóminas',
              description: `Nómina - Empleado: ${name} (${accNameB})`,
              account_id: accountIdB,
              payment_method: 'Transferencia',
              date: currentDate
            };
            const { error: errB } = await supabase.from('finances').insert([financeRecordB]);
            if (!errB) {
              const { data: accB } = await supabase.from('accounts').select('balance').eq('id', accountIdB).single();
              if (accB) {
                await supabase.from('accounts').update({ balance: accB.balance - Number(amountB) }).eq('id', accountIdB);
              }
            }
          }
        } else if (selectedAccountId) {
          // Registro tradicional único
          const financeRecord = {
            type: 'gasto',
            amount: Number(amount),
            category: 'Nóminas',
            description: `Nómina - Empleado: ${name}`,
            account_id: selectedAccountId,
            payment_method: 'Transferencia',
            date: currentDate
          };

          const { error: finError } = await supabase.from('finances').insert([financeRecord]);
          if (!finError) {
            const { data: acc } = await supabase.from('accounts').select('balance').eq('id', selectedAccountId).single();
            if (acc) {
              await supabase.from('accounts').update({ balance: acc.balance - Number(amount) }).eq('id', selectedAccountId);
            }
          }
        }
      } catch (finErr) {
        console.error("Error en flujo de registro financiero:", finErr);
      }
    }

    // 3. Enviar WhatsApp (Opcional - Envío automático del aviso principal)
    if (sendWhatsapp && inserted) {
      try {
        // Mensaje 1: Aviso de nómina formal (nominas_jaroje)
        const waRes = await fetch('/api/payroll/notify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ 
            phone, 
            employeeName: name, 
            amount, 
            period: autoPeriod, 
            type, 
            document_url,
            notes: inserted.notes
          })
        });
        
        if (waRes.ok) {
          await updatePayrollFlags(inserted.id, { whatsapp_sent: true });
        } else {
          const errData = await waRes.json();
          alert(`Guardado en base de datos, pero falló WhatsApp: ${errData.error || 'Error de API'}`);
        }
      } catch (err: any) {
        console.error("Error enviando WA", err);
        alert(`Error al intentar conectar con la API de WhatsApp: ${err.message || err}`);
      }
    }

    setShowModal(false);
    setAmount('');
    setName('');
    setRawText('');
    setFile(null);
    setLoadedFromSheet(false);
    setFormEmployeeNum('');
    setSplitPayout(false);
    setAccountIdA('');
    setAmountA('');
    setAccountIdB('');
    setAmountB('');
    fetchRecords();
    setIsSaving(false);
  };

  const totalMes = records.reduce((acc, curr) => acc + curr.amount, 0);

  const exportToCSV = () => {
    if (records.length === 0) return alert("No hay datos para exportar.");
    
    const headers = ["Fecha", "Empleado", "Periodo", "Tipo", "Monto", "WhatsApp Enviado"];
    const csvContent = [
      headers.join(","),
      ...records.map(r => [
        format(new Date(r.created_at), 'dd/MM/yyyy HH:mm'),
        `"${r.employee_name}"`,
        `"${r.period}"`,
        r.type,
        r.amount,
        r.whatsapp_sent ? 'Sí' : 'No'
      ].join(","))
    ].join("\n");

    const blob = new Blob(["\uFEFF" + csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.setAttribute("href", url);
    link.setAttribute("download", `Nominas_Jaroje_${format(new Date(), 'yyyy-MM-dd')}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // Departamento de un empleado por su nombre (lista sincronizada de Google Sheets); sin coincidencia, sin insignia
  const normName = (v: unknown) => String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  const departmentOf = (employeeName: string): string | null => {
    const target = normName(employeeName);
    const emp = syncedEmployees.find((e: { full_name?: string }) => normName(e.full_name) === target);
    return emp?.department ? String(emp.department) : null;
  };
  const DEPARTMENT_BADGE: Record<string, { label: string; className: string }> = {
    recepcion: { label: 'Recepción', className: 'bg-blue-600 text-white' },
    mantenimiento: { label: 'Mantenimiento', className: 'bg-rose-600 text-white' },
    limpieza: { label: 'Limpieza', className: 'bg-orange-600 text-white' },
  };
  // Pagos agrupados por periodo (quincena), en el orden en que llegan (los más recientes primero)
  const recordGroups = records.reduce<{ period: string; items: PayrollRecord[]; total: number }[]>((groups, r) => {
    const period = r.period || 'Sin periodo';
    const last = groups[groups.length - 1];
    if (last && last.period === period) {
      last.items.push(r);
      last.total += Number(r.amount) || 0;
    } else {
      groups.push({ period, items: [r], total: Number(r.amount) || 0 });
    }
    return groups;
  }, []);

  return (
    <div className="space-y-6 flex flex-col min-h-screen bg-[#fafafa] pb-24">
      {/* Header */}
      <div className="flex items-center justify-between mb-2">
        <div>
          <h2 className="text-[22px] font-extrabold text-zinc-900 tracking-tight">Equipo</h2>
          <p className="text-[13px] font-medium text-zinc-500">Gestión de Nóminas</p>
        </div>
        <div className="flex gap-2">
          <button 
            onClick={exportToCSV}
            className="w-10 h-10 bg-white border border-zinc-200 text-zinc-700 rounded-full flex items-center justify-center shadow-sm active:scale-95 transition-transform"
          >
            <Download size={18} strokeWidth={2.5} />
          </button>
          <button 
            onClick={() => setShowModal(true)}
            className="w-10 h-10 bg-zinc-900 text-white rounded-full flex items-center justify-center shadow-lg active:scale-95 transition-transform"
          >
            <Plus size={20} strokeWidth={2.5} />
          </button>
        </div>
      </div>

      {/* Total del mes */}
      <StatTile label="Total pagado (mes)" value={`$${totalMes.toLocaleString('es-MX')}`} tone="emerald" icon={<Users size={14} />} hint="Nóminas registradas este mes" />

      {/* Sincronización con Google Sheets Card */}
      <div className="bg-white border border-zinc-200/80 p-5 rounded-2xl shadow-[0_2px_8px_rgba(0,0,0,0.03)] space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
              <svg className="w-5 h-5" viewBox="0 0 24 24" fill="currentColor">
                <path d="M19 3H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2M9 17H7v-2h2v2zm0-4H7v-2h2v2zm0-4H7V7h2v2zm4 8h-2v-2h2v2zm0-4h-2v-2h2v2zm0-4h-2V7h2v2zm4 8h-2v-2h2v2zm0-4h-2v-2h2v2zm0-4h-2V7h2v2z"/>
              </svg>
            </div>
            <div>
              <h4 className="text-[14px] font-bold text-zinc-800">Sincronización con Google Sheets</h4>
              <p className="text-[12px] text-zinc-550 font-medium">Mantén la lista de empleados actualizada sin dependencias de Cloud.</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setShowSyncSettings(!showSyncSettings)}
            className="text-[12px] font-bold text-zinc-650 hover:text-zinc-900 bg-zinc-50 border border-zinc-200 px-3 py-1.5 rounded-lg transition-colors cursor-pointer"
          >
            {showSyncSettings ? 'Ocultar' : 'Configurar'}
          </button>
        </div>

        {(showSyncSettings || syncedEmployees.length > 0) && (
          <div className="pt-2 border-t border-zinc-100 space-y-4">
            {showSyncSettings && (
              <form onSubmit={handleSyncGoogleSheets} className="flex flex-col sm:flex-row gap-2">
                <input
                  type="url"
                  value={sheetUrl}
                  onChange={e => setSheetUrl(e.target.value)}
                  placeholder="Enlace para compartir de Google Sheets..."
                  className="flex-1 bg-zinc-50 border border-zinc-200 rounded-xl px-4 py-2.5 outline-none text-[13px] focus:ring-2 focus:ring-zinc-900/10 font-sans text-zinc-800"
                  required
                />
                <button
                  type="submit"
                  disabled={isSyncing}
                  className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl px-5 py-3 transition-colors disabled:opacity-50 flex items-center justify-center gap-1.5 shrink-0 cursor-pointer"
                >
                  {isSyncing ? (
                    <>
                      <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                      <span>Sincronizando...</span>
                    </>
                  ) : (
                    <span>Sincronizar ahora</span>
                  )}
                </button>
              </form>
            )}

            {syncedEmployees.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 bg-zinc-50/50 border border-zinc-200/50 p-3 rounded-xl text-[12px]">
                <div className="flex items-center gap-1.5 text-zinc-650 font-medium">
                  <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                  <span>{syncedEmployees.length} empleados activos vinculados desde la nube</span>
                </div>
                <div className="text-[11px] font-medium text-zinc-400">
                  {sheetUrl ? "Conexión activa con Google Sheets" : "Fallback local activo"}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Historial de Pagos, por quincena */}
      <div className="pt-2 space-y-4">
        <h3 className="text-[15px] font-bold text-zinc-900">Historial de pagos</h3>
        {isLoading ? (
          <div className="bg-white border border-zinc-200/70 rounded-2xl p-8 text-center"><div className="w-5 h-5 border-2 border-zinc-200 border-t-zinc-600 rounded-full animate-spin mx-auto" /></div>
        ) : records.length === 0 ? (
          <div className="bg-white border border-zinc-200/70 rounded-2xl p-8 text-center text-zinc-400 text-[13px] font-medium">No hay nóminas registradas.</div>
        ) : (
          recordGroups.map((group, gi) => (
            <div key={`${group.period}-${gi}`} className="bg-white border border-zinc-200/70 rounded-2xl shadow-[0_1px_2px_rgba(16,24,40,0.04)] overflow-hidden">
              <div className="px-4 pt-4 pb-1">
                <h4 className="text-[17px] font-extrabold tracking-tight text-zinc-900">Nómina · {group.period}</h4>
              </div>
              <div className="divide-y divide-zinc-100">
                {group.items.map(record => {
                  const dept = departmentOf(record.employee_name);
                  const badge = dept ? DEPARTMENT_BADGE[dept] : null;
                  return (
                    <div key={record.id} className="px-4 py-3.5">
                      <div className="flex items-center gap-3">
                        <Avatar name={record.employee_name} size={40} />
                        <div className="min-w-0 flex-1">
                          <p className="text-[15px] font-bold text-zinc-900 truncate">{record.employee_name}</p>
                          <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                            {badge && <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md ${badge.className}`}>{badge.label}</span>}
                            <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-zinc-100 text-zinc-500">{record.type}</span>
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <p className="text-[10.5px] font-medium text-zinc-400">Neto a depositar</p>
                          <p className="text-[18px] font-extrabold text-zinc-900 tabular-nums">${record.amount.toLocaleString('es-MX')}</p>
                        </div>
                      </div>
                    <div className="flex items-center gap-2 mt-2 pt-2 border-t border-zinc-100/50 flex-wrap">
                      {/* Badge de Estado: Aviso Principal */}
                      {record.whatsapp_sent ? (
                        <span className="flex items-center gap-1 text-[11px] font-medium text-emerald-600 bg-emerald-50 px-2 py-0.5 rounded-md">
                          <CheckCircle2 size={12} /> Aviso Enviado
                        </span>
                      ) : (
                        <div className="flex items-center gap-1">
                          <span className="flex items-center gap-1 text-[11px] font-medium text-amber-600 bg-amber-50 px-2 py-0.5 rounded-md">
                            <AlertCircle size={12} /> Sin notificar
                          </span>
                          <button
                            onClick={() => handleRetryWhatsapp(record)}
                            disabled={retryingId === record.id}
                            className="text-[11px] font-bold text-amber-700 bg-amber-100 hover:bg-amber-200 disabled:opacity-50 px-2 py-1 rounded-md transition-colors cursor-pointer flex items-center gap-1"
                          >
                            {retryingId === record.id ? (
                              <div className="w-3 h-3 border-2 border-amber-700 border-t-transparent rounded-full animate-spin" />
                            ) : (
                              <Send size={10} />
                            )}
                            Reintentar
                          </button>
                        </div>
                      )}

                      {/* Badge de Estado: Comprobante Detallado */}
                      {record.notes && record.comprobante_sent && (
                        <span className="flex items-center gap-1 text-[11px] font-medium text-teal-600 bg-teal-50 px-2 py-0.5 rounded-md">
                          <CheckCircle2 size={12} /> Comprobante Enviado
                        </span>
                      )}

                      {record.document_url && (
                        <a href={record.document_url} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 text-[11px] font-medium text-blue-600 bg-blue-50 hover:bg-blue-100 px-2 py-0.5 rounded-md transition-colors ml-1">
                          <Paperclip size={12} /> Ver adjunto
                        </a>
                      )}

                       {record.notes && (
                        <>
                          <button 
                            onClick={() => setSelectedRecordForDetails(record)}
                            className="flex items-center gap-1 text-[11px] font-bold text-zinc-700 bg-zinc-100 hover:bg-zinc-200 px-2.5 py-1 rounded-md transition-colors cursor-pointer"
                          >
                            <Receipt size={12} /> Ver Desglose
                          </button>
                      
                          {record.comprobante_sent ? (
                            <button 
                              onClick={() => handleSendVerticalBreakdown(record)}
                              disabled={sendingDetailId === record.id}
                              className="flex items-center gap-1 text-[11px] font-bold text-zinc-650 bg-zinc-50 hover:bg-zinc-100 disabled:opacity-50 px-2.5 py-1 rounded-md transition-colors cursor-pointer border border-zinc-200/60"
                              title="Reenviar comprobante de asistencia y nómina por WhatsApp"
                            >
                              {sendingDetailId === record.id ? (
                                <div className="w-3 h-3 border-2 border-zinc-600 border-t-transparent rounded-full animate-spin" />
                              ) : (
                                <MessageSquare size={12} />
                              )}
                              Reenviar Comprobante
                            </button>
                          ) : (
                            <button 
                              onClick={() => handleSendVerticalBreakdown(record)}
                              disabled={sendingDetailId === record.id}
                              className="flex items-center gap-1 text-[11px] font-bold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 disabled:opacity-50 px-2.5 py-1 rounded-md transition-colors cursor-pointer border border-emerald-100/50"
                              title="Enviar comprobante de asistencia y nómina por WhatsApp"
                            >
                              {sendingDetailId === record.id ? (
                                <div className="w-3 h-3 border-2 border-emerald-700 border-t-transparent rounded-full animate-spin" />
                              ) : (
                                <MessageSquare size={12} />
                              )}
                              Enviar Comprobante
                            </button>
                          )}
                        </>
                      )}
                      <button 
                        onClick={() => handleDeleteRecord(record.id, record.employee_name, record.amount, record.period)}
                        className="flex items-center gap-1 text-[11px] font-bold text-rose-600 bg-rose-50 hover:bg-rose-100 px-2.5 py-1 rounded-md transition-colors cursor-pointer ml-1 border border-rose-100/50"
                        title="Eliminar Nómina"
                      >
                        <Trash2 size={12} />
                        <span>Eliminar</span>
                      </button>
                      <span className="text-[11px] text-zinc-400 ml-auto">{format(new Date(record.created_at), 'd MMM', { locale: es })}</span>
                    </div>
                    </div>
                  );
                })}
              </div>
              <div className="flex items-center justify-between px-4 py-3.5 border-t border-zinc-100">
                <span className="text-[14px] font-bold text-zinc-900">Total a depositar</span>
                <span className="text-[20px] font-extrabold text-emerald-600 tabular-nums">${group.total.toLocaleString('es-MX')} MXN</span>
              </div>
            </div>
          ))
        )}
      </div>

      {/* Modal Registrar Pago */}
      {showModal && (
        <div className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center bg-zinc-900/40 backdrop-blur-sm p-4 animate-in fade-in duration-200">
          <div className="bg-white w-full max-w-md rounded-[32px] p-6 shadow-2xl animate-in slide-in-from-bottom-8 duration-300 overflow-y-auto max-h-[90vh]">
            <div className="flex items-center justify-between mb-6">
              <h3 className="text-xl font-bold text-zinc-900">Registrar Pago</h3>
              <button 
                type="button"
                onClick={() => {
                  setShowModal(false);
                  setAmount('');
                  setName('');
                  setRawText('');
                  setFile(null);
                  setLoadedFromSheet(false);
                  setFormEmployeeNum('');
                  setSplitPayout(false);
                  setAccountIdA('');
                  setAmountA('');
                  setAccountIdB('');
                  setAmountB('');
                }}
                className="w-8 h-8 rounded-full bg-zinc-100 text-zinc-505 flex items-center justify-center hover:bg-zinc-200 transition-colors"
              >
                <X size={16} />
              </button>
            </div>

            {sheetSyncError && (
              <div className="bg-amber-50 border border-amber-200/50 p-3 rounded-2xl mb-4 flex items-start gap-2.5 animate-in fade-in duration-200">
                <AlertCircle size={16} className="text-amber-600 mt-0.5 shrink-0" strokeWidth={2.5} />
                <div>
                  <p className="text-[12px] font-bold text-amber-900 leading-tight">Sin conexión con Google Sheets</p>
                  <p className="text-[10px] text-amber-700 font-medium mt-0.5">Operando en modo local. Puedes registrar pagos de forma manual, pero las celdas calculadas no se pre-cargarán.</p>
                </div>
              </div>
            )}

            {/* Selector de Pestañas */}
            <div className="flex bg-zinc-100 p-1 rounded-xl mb-4">
              <button
                type="button"
                onClick={() => setActiveFormTab('excel')}
                className={`flex-1 py-2 text-xs font-bold rounded-lg transition-all ${
                  activeFormTab === 'excel' ? 'bg-white text-zinc-900 shadow-sm' : 'text-zinc-505 hover:text-zinc-800'
                }`}
              >
                Smart Paste (Excel)
              </button>
              <button
                type="button"
                onClick={() => setActiveFormTab('manual')}
                className={`flex-1 py-2 text-xs font-bold rounded-lg transition-all ${
                  activeFormTab === 'manual' ? 'bg-white text-zinc-900 shadow-sm' : 'text-zinc-505 hover:text-zinc-800'
                }`}
              >
                Ingreso Manual
              </button>
            </div>
            
            <form onSubmit={handleSave} className="space-y-4">
              {activeFormTab === 'excel' && (
                <div className="space-y-4">
                  <div>
                    <label className="block text-[11px] font-bold text-zinc-400 uppercase tracking-wider mb-2">Pegar Nómina de Excel</label>
                    <textarea
                      rows={5}
                      value={rawText}
                      onChange={e => handleExcelPaste(e.target.value)}
                      className="w-full bg-zinc-50 border border-zinc-200 rounded-xl px-4 py-3 outline-none text-[13px] focus:ring-2 focus:ring-zinc-900/10 font-mono"
                      placeholder="Pega aquí el texto que copiaste del Excel del cliente..."
                    />
                  </div>

                  {rawText && (
                    <div className="bg-zinc-50 border border-zinc-200 rounded-2xl p-4 space-y-2">
                      <span className="text-[11px] font-bold text-zinc-400 uppercase tracking-widest block">Previsualización Inteligente</span>
                      <div className="grid grid-cols-2 gap-x-4 gap-y-3 text-[13px]">
                        <div>
                          <span className="text-zinc-400 font-medium block text-[11px]">Empleado</span>
                          <span className="font-bold text-zinc-800 truncate block">{name || 'No detectado'}</span>
                        </div>
                        <div>
                          <span className="text-zinc-400 font-medium block text-[11px]">Neto a Depositar</span>
                          <span className="font-bold text-emerald-600 block">{amount ? `MX$${Number(amount).toLocaleString('es-MX')}` : 'No detectado'}</span>
                        </div>
                        <div>
                          <span className="text-zinc-400 font-medium block text-[11px]">Teléfono (WhatsApp)</span>
                          <span className="font-bold text-zinc-800 block truncate">{phone || 'No detectado'}</span>
                        </div>
                        <div>
                          <span className="text-zinc-400 font-medium block text-[11px]">Periodo</span>
                          <span className="font-bold text-zinc-800 block truncate">{period || 'No detectado'}</span>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Formulario Editable de Revisión */}
              <div className="space-y-4 border-t border-zinc-100 pt-4">
                <span className="text-[11px] font-bold text-zinc-400 uppercase tracking-widest block mb-1">
                  {activeFormTab === 'excel' ? 'Revisión y Ajustes' : 'Datos del Pago'}
                </span>
                
                {/* Buscador de Empleado e Información */}
                {(!name || !formEmployeeNum) ? (
                  <div className="relative">
                    <label className="block text-[12px] font-bold text-zinc-500 uppercase tracking-wider mb-2">
                      Buscar Empleado (Por No. Empleado, Nombre o Departamento)
                    </label>
                    <div className="relative flex items-center">
                      <input
                        type="text"
                        value={employeeQuery}
                        onChange={e => {
                          setEmployeeQuery(e.target.value);
                          setIsDropdownFocused(true);
                        }}
                        onFocus={() => setIsDropdownFocused(true)}
                        placeholder="Ingresa número de empleado, nombre o área..."
                        className="w-full bg-zinc-50 border border-zinc-200 rounded-2xl px-4 py-3.5 pl-11 outline-none text-[15px] focus:ring-2 focus:ring-zinc-900/10 text-zinc-800 font-medium"
                      />
                      <div className="absolute left-4 text-zinc-400">
                        <Users size={18} />
                      </div>
                      {employeeQuery && (
                        <button
                          type="button"
                          onClick={() => setEmployeeQuery('')}
                          className="absolute right-4 text-zinc-400 hover:text-zinc-600 transition-colors"
                        >
                          <X size={16} />
                        </button>
                      )}
                    </div>

                    {/* Dropdown de Resultados de Búsqueda */}
                    {isDropdownFocused && (
                      <div className="absolute z-50 left-0 right-0 mt-2 bg-white border border-zinc-200 rounded-2xl shadow-xl max-h-60 overflow-y-auto divide-y divide-zinc-100 overflow-hidden animate-in fade-in slide-in-from-top-2 duration-200">
                        {(() => {
                          const filtered = syncedEmployees.filter(emp => {
                            const q = normalizeText(employeeQuery).trim();
                            if (!q) return true;
                            return (
                              normalizeText(String(emp.employee_num)).includes(q) ||
                              normalizeText(String(emp.full_name)).includes(q) ||
                              normalizeText(String(emp.department)).includes(q)
                            );
                          });

                          if (filtered.length === 0) {
                            return (
                              <div className="p-4 text-center text-zinc-400 text-[13px] font-medium">
                                Ningún empleado coincide con "{employeeQuery}".
                                <button
                                  type="button"
                                  onClick={() => {
                                    setName(employeeQuery);
                                    setFormEmployeeNum('MANUAL');
                                    setIsDropdownFocused(false);
                                  }}
                                  className="block text-zinc-900 hover:underline font-bold text-xs mt-1.5 mx-auto"
                                >
                                  Crear registro 100% manual
                                </button>
                              </div>
                            );
                          }

                          return filtered.map((emp, i) => {
                            // Determinar color de badge por departamento
                            let deptBg = "bg-zinc-100 text-zinc-700";
                            let deptLabel = "Limpieza";
                            if (emp.department === 'recepcion') {
                              deptBg = "bg-blue-50 text-blue-700 border border-blue-100";
                              deptLabel = "Recepción";
                            } else if (emp.department === 'mantenimiento') {
                              deptBg = "bg-emerald-50 text-emerald-700 border border-emerald-100";
                              deptLabel = "Mantenimiento";
                            } else {
                              deptBg = "bg-purple-50 text-purple-700 border border-purple-100";
                            }

                            const initials = emp.full_name.split(' ').map((n: string) => n[0]).join('').substring(0, 2).toUpperCase();

                            return (
                              <button
                                key={`${emp.employee_num}-${i}`}
                                type="button"
                                onClick={() => handleSelectEmployee(emp)}
                                className="w-full p-3.5 hover:bg-zinc-50 transition-colors flex items-center gap-3 text-left cursor-pointer border-0 outline-none"
                              >
                                <div className="w-10 h-10 rounded-full bg-zinc-900 text-white flex items-center justify-center font-bold text-xs shrink-0 tracking-tight">
                                  {initials}
                                </div>
                                <div className="flex-1 min-w-0">
                                  <div className="flex items-center gap-2">
                                    <span className="font-bold text-zinc-900 truncate block text-[14px]">
                                      {emp.full_name}
                                    </span>
                                    <span className="text-[10px] font-extrabold px-2 py-0.5 rounded bg-zinc-100 text-zinc-650 font-mono shrink-0">
                                      No. {emp.employee_num}
                                    </span>
                                  </div>
                                  <div className="flex items-center gap-1.5 mt-0.5">
                                    <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-md ${deptBg}`}>
                                      {deptLabel}
                                    </span>
                                    {emp.phone && (
                                      <span className="text-[11px] text-zinc-400 font-semibold font-mono">
                                        +{emp.phone}
                                      </span>
                                    )}
                                  </div>
                                </div>
                              </button>
                            );
                          });
                        })()}
                      </div>
                    )}

                    {/* Botón de cierre en el exterior */}
                    {isDropdownFocused && (
                      <div
                        className="fixed inset-0 z-40 bg-transparent"
                        onClick={() => setIsDropdownFocused(false)}
                      />
                    )}
                  </div>
                ) : (
                  <div className="bg-zinc-900 text-white rounded-3xl p-5 shadow-xl space-y-4 animate-in zoom-in-95 duration-200 relative overflow-hidden">
                    {/* Patrón de fondo sutil */}
                    <div className="absolute right-0 top-0 opacity-10 pointer-events-none transform translate-x-1/4 -translate-y-1/4 scale-150 text-white">
                      <Users size={200} />
                    </div>
                    
                    <div className="flex items-start justify-between relative z-10">
                      <div className="flex items-center gap-4">
                        <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-zinc-700 to-zinc-600 text-white flex items-center justify-center font-bold text-sm shadow-md uppercase tracking-tight">
                          {name.split(' ').map((n) => n[0]).join('').substring(0, 2)}
                        </div>
                        
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <h4 className="text-[16px] font-extrabold tracking-tight truncate max-w-[200px] sm:max-w-none">
                              {name}
                            </h4>
                            <span className="text-[10px] font-extrabold px-2.5 py-0.5 rounded-full bg-white/20 text-white font-mono shrink-0">
                              No. {formEmployeeNum}
                            </span>
                          </div>
                          
                          <div className="flex items-center gap-2 mt-1">
                            <span className={`text-[10px] font-extrabold px-2 py-0.5 rounded-md uppercase tracking-wider ${
                              syncedEmployees.find(e => String(e.employee_num) === String(formEmployeeNum))?.department === 'recepcion'
                                ? "bg-blue-500/20 text-blue-300"
                                : syncedEmployees.find(e => String(e.employee_num) === String(formEmployeeNum))?.department === 'mantenimiento'
                                  ? "bg-emerald-500/20 text-emerald-300"
                                  : "bg-purple-500/20 text-purple-300"
                            }`}>
                              {syncedEmployees.find(e => String(e.employee_num) === String(formEmployeeNum))?.department === 'recepcion' ? 'Recepción' :
                               syncedEmployees.find(e => String(e.employee_num) === String(formEmployeeNum))?.department === 'mantenimiento' ? 'Mantenimiento' : 'Limpieza'}
                            </span>
                            
                            {phone && (
                              <span className="text-[11px] text-white/50 font-semibold font-mono">
                                +{phone}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          setFormEmployeeNum('');
                          setName('');
                          setPhone('52');
                          setAmount('');
                          setRawText('');
                          setLoadedFromSheet(false);
                        }}
                        className="w-8 h-8 rounded-full bg-white/10 text-white hover:bg-white/20 flex items-center justify-center transition-colors cursor-pointer shrink-0 border-0"
                        title="Cambiar Empleado"
                      >
                        <X size={16} />
                      </button>
                    </div>

                    {loadedFromSheet ? (
                      <div className="bg-white/5 border border-white/10 rounded-2xl p-3 flex items-center gap-2 text-[12px] font-bold text-emerald-400">
                        <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                        <span>✨ Desglose y neto importados en vivo de Google Sheets</span>
                      </div>
                    ) : (
                      <div className="bg-white/5 border border-white/10 rounded-2xl p-3 flex items-center gap-2 text-[12px] font-bold text-zinc-400">
                        <span className="w-2 h-2 rounded-full bg-zinc-500" />
                        <span>Modo entrada manual (Celdas no encontradas en el Sheet)</span>
                      </div>
                    )}
                  </div>
                )}
                
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[12px] font-semibold text-zinc-500 uppercase tracking-wider mb-2">Monto (MX$)</label>
                    <input 
                      type="number" required
                      value={amount} onChange={e => setAmount(e.target.value)}
                      className="w-full font-bold bg-zinc-50 border border-zinc-200 rounded-xl px-4 py-3 outline-none focus:ring-2 focus:ring-zinc-900/10"
                      placeholder="0"
                    />
                  </div>
                  <div>
                    <label className="block text-[12px] font-semibold text-zinc-500 uppercase tracking-wider mb-2">Tipo</label>
                    <select 
                      value={type} onChange={e => setType(e.target.value as any)}
                      className="w-full bg-zinc-50 border border-zinc-200 rounded-xl px-4 py-3 outline-none focus:ring-2 focus:ring-zinc-900/10"
                    >
                      <option value="nomina">Nómina</option>
                      <option value="anticipo">Anticipo</option>
                      <option value="bono">Bono</option>
                    </select>
                  </div>
                </div>

                {/* Switch Dividir Pago */}
                <div className="flex items-center gap-3 bg-zinc-50 p-3.5 rounded-2xl border border-zinc-200 mt-2">
                  <input
                    type="checkbox"
                    id="split-payout"
                    checked={splitPayout}
                    onChange={e => {
                      const checked = e.target.checked;
                      setSplitPayout(checked);
                      if (checked) {
                        setAmountA(amount || '0');
                        setAmountB('0');
                        if (accounts.length > 0) {
                          setAccountIdA(selectedAccountId || accounts[0].id);
                          setAccountIdB(accounts[1]?.id || accounts[0].id);
                        }
                      }
                    }}
                    className="w-5 h-5 rounded border-zinc-300 text-zinc-900 focus:ring-zinc-900"
                  />
                  <label htmlFor="split-payout" className="flex-1 text-[13px] font-bold text-zinc-700 cursor-pointer flex items-center gap-2">
                    <svg className="w-4 h-4 text-zinc-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4" />
                    </svg>
                    Dividir nómina en 2 cuentas contables distintas
                  </label>
                </div>

                {/* Selectores de Cuentas */}
                {!splitPayout ? (
                  <div>
                    <label className="block text-[12px] font-semibold text-zinc-500 uppercase tracking-wider mb-2">Cuenta Financiera (Para Finanzas)</label>
                    <select
                      value={selectedAccountId}
                      onChange={e => setSelectedAccountId(e.target.value)}
                      className="w-full bg-zinc-50 border border-zinc-200 rounded-xl px-4 py-3 outline-none focus:ring-2 focus:ring-zinc-900/10 text-[14px]"
                    >
                      <option value="">-- No registrar en Finanzas --</option>
                      {accounts.map(acc => (
                        <option key={acc.id} value={acc.id}>
                          {acc.name} (Saldo: MX${acc.balance.toLocaleString('es-MX')})
                        </option>
                      ))}
                    </select>
                  </div>
                ) : (
                  <div className="space-y-3 bg-zinc-50/50 p-4 border border-zinc-200 rounded-2xl">
                    <span className="text-[11px] font-extrabold text-zinc-400 uppercase tracking-widest block mb-1">Distribución de Egreso</span>
                    
                    <div className="grid grid-cols-5 gap-2.5">
                      <div className="col-span-3">
                        <label className="block text-[11px] font-bold text-zinc-450 uppercase mb-1">Cuenta Principal A</label>
                        <select
                          value={accountIdA}
                          onChange={e => setAccountIdA(e.target.value)}
                          className="w-full bg-white border border-zinc-200 rounded-xl px-3 py-2 outline-none focus:ring-2 focus:ring-zinc-900/10 text-[13px]"
                        >
                          {accounts.map(acc => (
                            <option key={acc.id} value={acc.id}>
                              {acc.name} (MX${acc.balance.toLocaleString('es-MX')})
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="col-span-2">
                        <label className="block text-[11px] font-bold text-zinc-450 uppercase mb-1">Monto A (MX$)</label>
                        <input
                          type="number"
                          value={amountA}
                          onChange={e => setAmountA(e.target.value)}
                          className="w-full bg-white border border-zinc-200 rounded-xl px-3 py-2 outline-none focus:ring-2 focus:ring-zinc-900/10 text-[13px] font-bold"
                          placeholder="0"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-5 gap-2.5">
                      <div className="col-span-3">
                        <label className="block text-[11px] font-bold text-zinc-450 uppercase mb-1">Cuenta Secundaria B</label>
                        <select
                          value={accountIdB}
                          onChange={e => setAccountIdB(e.target.value)}
                          className="w-full bg-white border border-zinc-200 rounded-xl px-3 py-2 outline-none focus:ring-2 focus:ring-zinc-900/10 text-[13px]"
                        >
                          {accounts.map(acc => (
                            <option key={acc.id} value={acc.id}>
                              {acc.name} (MX${acc.balance.toLocaleString('es-MX')})
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="col-span-2">
                        <label className="block text-[11px] font-bold text-zinc-450 uppercase mb-1">Monto B (MX$)</label>
                        <input
                          type="number"
                          value={amountB}
                          onChange={e => setAmountB(e.target.value)}
                          className="w-full bg-white border border-zinc-200 rounded-xl px-3 py-2 outline-none focus:ring-2 focus:ring-zinc-900/10 text-[13px] font-bold"
                          placeholder="0"
                        />
                      </div>
                    </div>

                    {/* Alerta de validación en tiempo real */}
                    {(() => {
                      const totalNet = Number(amount) || 0;
                      const sumA = Number(amountA) || 0;
                      const sumB = Number(amountB) || 0;
                      const totalSum = sumA + sumB;
                      const diff = totalNet - totalSum;

                      if (Math.abs(diff) > 0.01) {
                        return (
                          <div className="mt-2 text-[11px] font-extrabold text-amber-600 bg-amber-50 border border-amber-200/50 px-3 py-2 rounded-xl flex items-center gap-1.5 animate-in slide-in-from-top-1 duration-200">
                            <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse" />
                            <span>⚠️ La suma (MX${totalSum.toLocaleString('es-MX')}) difiere del total en MX${diff.toLocaleString('es-MX')}</span>
                          </div>
                        );
                      } else {
                        return (
                          <div className="mt-2 text-[11px] font-extrabold text-emerald-600 bg-emerald-50 border border-emerald-200/50 px-3 py-2 rounded-xl flex items-center gap-1.5 animate-in slide-in-from-top-1 duration-200">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                            <span>✨ Distribución perfecta. Suma coincide al 100%</span>
                          </div>
                        );
                      }
                    })()}
                  </div>
                )}

                <div>
                  <label className="block text-[12px] font-semibold text-zinc-500 uppercase tracking-wider mb-2">Teléfono (Para WhatsApp)</label>
                  <input 
                    type="tel" required
                    value={phone} onChange={e => setPhone(e.target.value)}
                    className="w-full bg-zinc-50 border border-zinc-200 rounded-xl px-4 py-3 outline-none text-[15px] focus:ring-2 focus:ring-zinc-900/10"
                    placeholder="529581003298"
                  />
                </div>

                {rawText && (
                  <div className="bg-zinc-50 border border-zinc-200 rounded-2xl p-4 space-y-2">
                    <span className="text-[11px] font-bold text-zinc-400 uppercase tracking-widest block">Desglose de Conceptos (WhatsApp)</span>
                    <p className="text-[12px] font-bold text-zinc-700 leading-normal whitespace-pre-wrap font-mono bg-white p-3 border border-zinc-200/50 rounded-xl">
                      {rawText.replace(/ 🔸 /g, '\n')}
                    </p>
                  </div>
                )}

                <div>
                  <label className="block text-[12px] font-semibold text-zinc-500 uppercase tracking-wider mb-2">Comprobante (Opcional)</label>
                  <input 
                    ref={comprobanteInputRef}
                    type="file"
                    onChange={e => setFile(e.target.files ? e.target.files[0] : null)}
                    className="hidden"
                    accept="image/*,.pdf"
                  />
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => comprobanteInputRef.current?.click()}
                      className="flex-1 py-3 px-4 bg-zinc-900 text-white font-bold rounded-2xl hover:bg-zinc-800 active:scale-95 transition-all text-center text-[13px] flex items-center justify-center gap-2 cursor-pointer shadow-sm"
                    >
                      <Camera size={16} />
                      <span>Tomar Foto</span>
                    </button>
                    {file && (
                      <button
                        type="button"
                        onClick={() => setFile(null)}
                        className="px-4 bg-rose-50 text-rose-600 hover:bg-rose-100 rounded-2xl transition-colors font-bold text-[12px] border border-rose-200"
                      >
                        Eliminar
                      </button>
                    )}
                  </div>
                  {file && (
                    <p className="text-[12px] text-zinc-500 mt-2 font-medium bg-zinc-50 border border-zinc-200/50 p-2.5 rounded-xl truncate">
                      ✓ Seleccionado: <span className="font-bold text-zinc-800">{file.name}</span>
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-3 bg-zinc-50 p-3 rounded-xl border border-zinc-200">
                  <input 
                    type="checkbox" 
                    id="wa"
                    checked={sendWhatsapp} onChange={e => setSendWhatsapp(e.target.checked)}
                    className="w-5 h-5 rounded border-zinc-300 text-emerald-600 focus:ring-emerald-500"
                  />
                  <label htmlFor="wa" className="flex-1 text-[13px] font-medium text-zinc-700 cursor-pointer flex items-center gap-2">
                    <Send size={14} className="text-emerald-500" />
                    Enviar comprobante por WhatsApp
                  </label>
                </div>
              </div>

              <div className="flex gap-3 pt-4">
                <button 
                  type="button" 
                  onClick={() => {
                    setShowModal(false);
                    setAmount('');
                    setName('');
                    setRawText('');
                    setFile(null);
                    setLoadedFromSheet(false);
                    setFormEmployeeNum('');
                    setSplitPayout(false);
                    setAccountIdA('');
                    setAmountA('');
                    setAccountIdB('');
                    setAmountB('');
                  }}
                  className="flex-1 py-3.5 bg-zinc-100 hover:bg-zinc-200 text-zinc-700 font-bold rounded-xl transition-colors cursor-pointer text-[14px]"
                >
                  Cancelar
                </button>
                <button 
                  type="submit" 
                  disabled={isSaving || (splitPayout && Math.abs((Number(amount) || 0) - ((Number(amountA) || 0) + (Number(amountB) || 0))) > 0.01)}
                  className="flex-1 py-3.5 bg-zinc-900 hover:bg-zinc-800 text-white font-bold rounded-xl transition-colors disabled:opacity-50 cursor-pointer shadow-lg text-[14px]"
                >
                  {isSaving ? 'Guardando...' : 'Registrar Pago'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL DETALLE DE RECIBO DIGITAL PREMIUM */}
      {selectedRecordForDetails && (() => {
        const details = parseNotesForReceipt(selectedRecordForDetails.notes);
        if (!details) return null;
        
        return (
          <div className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center bg-zinc-900/40 backdrop-blur-sm p-4 animate-in fade-in duration-200">
            <div className="bg-white w-full max-w-lg rounded-[32px] p-6 shadow-2xl animate-in slide-in-from-bottom-8 duration-300 overflow-y-auto max-h-[90vh] space-y-6">
              
              {/* Header Modal */}
              <div className="flex items-center justify-between pb-4 border-b border-zinc-100">
                <div className="flex items-center gap-3">
                  <div className="w-11 h-11 rounded-full bg-zinc-900 text-white flex items-center justify-center shadow-md">
                    <Receipt size={22} strokeWidth={2.2} />
                  </div>
                  <div>
                    <h3 className="text-lg font-bold text-zinc-955 leading-tight">Recibo Digital</h3>
                    <span className="text-[12px] font-medium text-zinc-505">{selectedRecordForDetails.period}</span>
                  </div>
                </div>
                <button 
                  onClick={() => setSelectedRecordForDetails(null)}
                  className="w-8 h-8 rounded-full bg-zinc-100 text-zinc-505 flex items-center justify-center hover:bg-zinc-200 transition-colors"
                >
                  <X size={16} />
                </button>
              </div>

              {/* Empleado e Info */}
              <div className="flex items-center justify-between bg-zinc-50 p-4 rounded-2xl border border-zinc-200/60">
                <div className="flex flex-col">
                  <span className="text-[11px] font-bold text-zinc-400 uppercase tracking-widest">Empleado</span>
                  <span className="text-[16px] font-bold text-zinc-900">{selectedRecordForDetails.employee_name}</span>
                  <span className="text-[12px] font-medium text-zinc-505 mt-0.5">Tel: +{selectedRecordForDetails.employee_phone}</span>
                </div>
                <div className="text-right">
                  <span className="text-[11px] font-bold text-zinc-400 uppercase tracking-widest block">Tipo</span>
                  <span className="text-[12px] font-bold uppercase bg-zinc-900 text-white px-2.5 py-0.5 rounded mt-1 inline-block">
                    {selectedRecordForDetails.type}
                  </span>
                </div>
              </div>

              {/* Box de Depósito Neto */}
              <div className="bg-emerald-50 border border-emerald-100 p-5 rounded-3xl text-center shadow-[0_4px_12px_rgba(16,185,129,0.05)]">
                <span className="text-[12px] font-semibold text-emerald-600 uppercase tracking-widest block mb-1">Total a Depositar</span>
                <div className="flex items-baseline justify-center gap-1">
                  <span className="text-xl font-medium text-emerald-500">MX$</span>
                  <span className="text-3xl font-extrabold text-emerald-700 tracking-tighter">
                    {selectedRecordForDetails.amount.toLocaleString('es-MX')}
                  </span>
                </div>
              </div>

              {/* Desglose de Ingresos y Egresos */}
              <div className="grid grid-cols-2 gap-4">
                {/* Columna Ingresos */}
                <div className="space-y-3">
                  <span className="text-[11px] font-bold text-zinc-400 uppercase tracking-widest block border-b border-zinc-100 pb-1">Ingresos (+)</span>
                  <div className="space-y-2 text-[13px]">
                    <div className="flex justify-between font-medium">
                      <span className="text-zinc-505">Sueldo Base:</span>
                      <span className="text-zinc-900 font-bold">MX${details.baseSalary.toLocaleString('es-MX')}</span>
                    </div>
                    {details.diaFestivo > 0 && (
                      <div className="flex justify-between font-medium text-emerald-600">
                        <span>Festivo:</span>
                        <span className="font-bold">+${details.diaFestivo.toLocaleString('es-MX')}</span>
                      </div>
                    )}
                    {details.bonoApoyoExtras > 0 && (
                      <div className="flex justify-between font-medium text-emerald-600">
                        <span>Bonos/Extras:</span>
                        <span className="font-bold">+${details.bonoApoyoExtras.toLocaleString('es-MX')}</span>
                      </div>
                    )}
                    <div className="flex justify-between font-bold border-t border-dashed border-zinc-200 pt-2 text-[14px]">
                      <span className="text-zinc-800">Total Integrado:</span>
                      <span className="text-zinc-955">MX${details.integratedNomina.toLocaleString('es-MX')}</span>
                    </div>
                  </div>
                </div>

                {/* Columna Egresos */}
                <div className="space-y-3">
                  <span className="text-[11px] font-bold text-zinc-400 uppercase tracking-widest block border-b border-zinc-100 pb-1">Egresos (-)</span>
                  <div className="space-y-2 text-[13px]">
                    {details.pagoPrestamos > 0 && (
                      <div className="flex justify-between font-medium text-rose-600">
                        <span>Pago Préstamo:</span>
                        <span className="font-bold">-${details.pagoPrestamos.toLocaleString('es-MX')}</span>
                      </div>
                    )}
                    {details.adelantoNomina > 0 && (
                      <div className="flex justify-between font-medium text-rose-600">
                        <span>Adelanto:</span>
                        <span className="font-bold">-${details.adelantoNomina.toLocaleString('es-MX')}</span>
                      </div>
                    )}
                    {details.ahorroQuincenal > 0 && (
                      <div className="flex justify-between font-medium text-amber-600">
                        <span>Ahorro:</span>
                        <span className="font-bold">-${details.ahorroQuincenal.toLocaleString('es-MX')}</span>
                      </div>
                    )}
                    {(details.pagoPrestamos === 0 && details.adelantoNomina === 0 && details.ahorroQuincenal === 0) && (
                      <div className="text-zinc-400 italic text-center py-2 text-[12px]">Sin deducciones</div>
                    )}
                  </div>
                </div>
              </div>

              {/* Cuentas de Control (Préstamos, Ahorro, Vacaciones) */}
              <div className="bg-zinc-50 border border-zinc-200/80 p-4 rounded-2xl space-y-4">
                <span className="text-[11px] font-bold text-zinc-400 uppercase tracking-widest block">Saldos & Control Quincenal</span>
                
                <div className="space-y-3">
                  {/* Préstamo Pendiente */}
                  {details.prestamosTotal > 0 && (
                    <div className="space-y-1">
                      <div className="flex justify-between text-[12px] font-bold">
                        <span className="text-zinc-600">Préstamo por Pagar:</span>
                        <span className="text-zinc-900">MX${details.prestamosRemaining.toLocaleString('es-MX')} de MX${details.prestamosTotal.toLocaleString('es-MX')}</span>
                      </div>
                      <div className="w-full bg-zinc-200 h-2 rounded-full overflow-hidden">
                        <div 
                          className="bg-zinc-900 h-full rounded-full transition-all duration-500"
                          style={{ width: `${Math.max(0, Math.min(100, (1 - (details.prestamosRemaining / details.prestamosTotal)) * 100))}%` }}
                        />
                      </div>
                      <span className="text-[10px] text-zinc-400 font-semibold block text-right">
                        {((1 - (details.prestamosRemaining / details.prestamosTotal)) * 100).toFixed(0)}% Liquidado
                      </span>
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-3 pt-1">
                    {/* Ahorro Acumulado */}
                    <div className="bg-white border border-zinc-200 p-3 rounded-xl flex items-center gap-3">
                      <div className="w-8 h-8 rounded-lg bg-amber-50 text-amber-600 flex items-center justify-center shrink-0">
                        <PiggyBank size={18} />
                      </div>
                      <div>
                        <span className="text-[10px] text-zinc-400 font-bold block uppercase">Alcancía</span>
                        <span className="text-[14px] font-extrabold text-zinc-800">MX${details.ahorroAcumulado.toLocaleString('es-MX')}</span>
                      </div>
                    </div>

                    {/* Vacaciones */}
                    <div className="bg-white border border-zinc-200 p-3 rounded-xl flex items-center gap-3">
                      <div className="w-8 h-8 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
                        <Calendar size={18} />
                      </div>
                      <div>
                        <span className="text-[10px] text-zinc-400 font-bold block uppercase">Vacaciones</span>
                        <span className="text-[14px] font-extrabold text-zinc-800">{details.vacacionesRemaining} Días</span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Bitácora de Asistencia */}
              {details.attendanceLogs.length > 0 && (
                <div className="space-y-3">
                  <span className="text-[11px] font-bold text-zinc-400 uppercase tracking-widest block">Bitácora de Asistencia ({details.attendanceLogs.length} Días)</span>
                  <div className="border border-zinc-200/80 rounded-2xl overflow-hidden max-h-48 overflow-y-auto divide-y divide-zinc-100">
                    {details.attendanceLogs.map((log, index) => (
                      <div key={index} className="flex justify-between items-center p-3 text-[13px] hover:bg-zinc-50 transition-colors">
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-zinc-800">{log.day}</span>
                          <span className="text-zinc-400 font-semibold bg-zinc-100 px-2 py-0.5 rounded text-[11px]">{log.date}</span>
                        </div>
                        <div className="flex items-center gap-1.5 text-zinc-500 font-medium">
                          <Clock size={12} className="text-zinc-400" />
                          <span>{log.entry}</span>
                          <span className="text-zinc-300">—</span>
                          <span>{log.exit}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Footer Modal */}
              <div className="pt-4 border-t border-zinc-100 flex flex-col gap-2.5">
                <div className="flex gap-3">
                  {selectedRecordForDetails.document_url && (
                    <a 
                      href={selectedRecordForDetails.document_url}
                      target="_blank" rel="noopener noreferrer"
                      className="flex-1 py-3 bg-zinc-100 hover:bg-zinc-200 text-zinc-700 font-bold rounded-xl text-center transition-colors text-[13px] flex items-center justify-center gap-1.5"
                    >
                      <Paperclip size={14} /> Ver Comprobante
                    </a>
                  )}
                  
                  <button 
                    onClick={() => handleRetryWhatsapp(selectedRecordForDetails)}
                    disabled={retryingId === selectedRecordForDetails.id}
                    className={`flex-1 py-3 font-bold rounded-xl transition-colors text-[13px] flex items-center justify-center gap-1.5 border cursor-pointer ${
                      selectedRecordForDetails.whatsapp_sent
                        ? "bg-zinc-50 border-zinc-200 hover:bg-zinc-100 text-zinc-700"
                        : "bg-amber-50 border-amber-200 hover:bg-amber-100 text-amber-800 animate-pulse"
                    }`}
                  >
                    {retryingId === selectedRecordForDetails.id ? (
                      <div className="w-4 h-4 border-2 border-current border-t-transparent rounded-full animate-spin" />
                    ) : (
                      selectedRecordForDetails.whatsapp_sent ? <Send size={14} className="text-zinc-500" /> : <Send size={14} />
                    )}
                    {selectedRecordForDetails.whatsapp_sent ? "Reenviar WhatsApp" : "Notificar WhatsApp"}
                  </button>
                </div>
                
                <button
                  onClick={() => handleDeleteRecord(selectedRecordForDetails.id, selectedRecordForDetails.employee_name, selectedRecordForDetails.amount, selectedRecordForDetails.period)}
                  className="w-full py-3 bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 font-bold rounded-xl transition-colors text-[13px] flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Trash2 size={14} />
                  <span>Eliminar Nómina del Sistema</span>
                </button>

                <button 
                  onClick={() => setSelectedRecordForDetails(null)}
                  className="w-full py-3 bg-zinc-950 hover:bg-zinc-800 text-white font-bold rounded-xl transition-colors text-[13px] cursor-pointer"
                >
                  Entendido
                </button>
              </div>


            </div>
          </div>
        );
      })()}
    </div>
  );
}
