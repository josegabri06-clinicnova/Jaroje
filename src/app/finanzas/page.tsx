"use client";
 
import { isTestGuest } from '@/lib/cancellation-policy';
import { isTestFinance } from '@/lib/finance-ids';
import { useState, useEffect, useMemo } from 'react';
import { createDbClient } from '@/lib/db-client';
import { format } from 'date-fns';
import { es } from 'date-fns/locale';
import {
  ArrowDownLeft, ArrowUpRight, Plus, Download, X, Wallet, Landmark,
  PiggyBank, Globe, Lock, Trash2, ArrowLeftRight, Settings, Eye, Share2, ArrowLeft, ArrowRight, Percent
} from 'lucide-react';
import Link from 'next/link';
import TaxSummary from '@/components/TaxSummary';
import { Employee, validatePinAsync, getActiveEmployee } from '@/lib/auth';
import { effectiveOtaCommission, sumDailyRatesMxn, bookingCommissionLines, bookingRetainedTaxes } from '@/lib/analytics-metrics';
import { fetchAllRows } from '@/lib/fetch-all-rows';
import { DEFAULT_RATES, fetchExchangeRates, formatMoney, toMXN, type ExchangeRates } from '@/lib/currency';
import { addToAccountBalance, balanceEffect } from '@/lib/ota-accounts';
import { needsReconciliation, isReconciled, reconciliation, looksLikeTypo, parseAmount, evaluateAmount, isExpression, netAfterCardFee, heldByAccount, shownBalance } from '@/lib/card-reconciliation';
import { isManualOtaEntry } from '@/lib/channels';
import { csvCell } from '@/lib/csv';
import { normalizeText } from '@/lib/format';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { IconButton } from '@/components/ui/IconButton';
import { Tabs } from '@/components/ui/Tabs';
import { useRefresh } from '@/lib/use-refresh';
import { useListInParts } from '@/lib/use-list-in-parts';
import { logEmployee, sendJson } from '@/lib/send-json';
import { ENVELOPES, sortAccounts, type Account } from '@/lib/accounts';
import { AccountsManager, NewAccountSheet } from '@/components/AccountsManager';
import { SearchBox } from '@/components/ui/SearchBox';
import { DateRangeFields } from '@/components/ui/DateRangeFields';
import { downloadCsv, downloadReport } from '@/lib/download';
import { ExportSheet } from '@/components/ui/ExportSheet';

/** Firma de las acciones que solo puede hacer el administrador (Finanzas exige su sesión y su PIN) */
const ADMIN_SIGNATURE: Employee = { employee_num: '999', full_name: 'Administrador', department: 'recepcion' };
 
type OtaKey = 'booking' | 'airbnb' | 'expedia';

const OTA_INFO: Record<OtaKey, { name: string; invoice: string; formula: string; netFormula: string }> = {
  booking: { name: 'Booking', invoice: 'Comisión y servicio de pagos + 16% IVA', formula: 'Comisión + 16% IVA', netFormula: 'Total - Comisión - Retención 12%' },
  airbnb: { name: 'Airbnb', invoice: 'La comisión que indica Beds24', formula: 'Según Beds24', netFormula: 'Total - Comisión' },
  expedia: { name: 'Expedia', invoice: 'Comisión + 16% IVA', formula: 'Comisión + 16% IVA', netFormula: 'Tarifa Base - Comisión' },
};

// Base de datos a través de la pasarela del servidor (/api/db): requiere sesión y no usa la clave pública de Supabase
const supabase = createDbClient();

 
 
type FinanceRecord = {
  id: string;
  created_at: string;
  type: 'ingreso' | 'gasto';
  amount: number;
  category: string;
  description: string;
  account_id: string | null;
  date: string;
  accounts?: { name: string };
  payment_method?: string;
};
 
const cleanDescription = (desc: string, accName?: string, paymentMethod?: string) => {
  if (!desc) return '';
  let cleaned = desc
    .replace(/\[Reserva B24:\s*\d+\]/gi, '')
    .replace(/\[Pending Sync:\s*B24\]/gi, '')
    .replace(/\[Synced:\s*B24\]/gi, '')
    .replace(/\[Conciliado:[^\]]*\]/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  cleaned = cleaned.replace(/[-|:\s]+$/, '').trim();

  if (/^Hab\s+\d+/i.test(cleaned)) {
    return cleaned;
  }

  const roomMatch = cleaned.match(/(?:habitación|habitacion|hab\.?)\s*(\d+[A-Za-z]?)/i);
  if (roomMatch && roomMatch[1]) {
    const roomStr = `Hab ${roomMatch[1]}`;
    let sobreStr = '';
    if (accName) {
      const aUpper = accName.trim().toUpperCase();
      if (aUpper.startsWith('SOBRE')) sobreStr = accName.trim();
      else if (/^S\d{2}$/.test(aUpper)) sobreStr = `Sobre ${aUpper}`;
    }
    if (!sobreStr && paymentMethod === 'efectivo') {
      const sobreMatch = cleaned.match(/(?:sobre|caja)\s*(?:en\s+sobre:?\s*)?(S\d{2}|[A-Za-z0-9_ -]+)/i);
      if (sobreMatch) {
        const val = sobreMatch[1].trim();
        if (/^S\d{2}$/i.test(val)) sobreStr = `Sobre ${val.toUpperCase()}`;
        else if (val.toLowerCase().startsWith('sobre')) sobreStr = val;
      }
    }

    const guestMatch = cleaned.match(/^([^-–(]+?)(?:\s*\([^)]*\))?\s*(?:de la Habitación|de la hab|-|$)/i);
    const guestName = guestMatch ? guestMatch[1].trim() : '';

    let rest = cleaned;
    if (guestName) {
      rest = rest.replace(new RegExp(`^${guestName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i'), '');
    }
    rest = rest
      .replace(/(?:de la Habitación|de la hab|habitación|habitacion|hab\.?)\s*\d+[A-Za-z]?/gi, '')
      .replace(/^\s*[-–\s]+/, '')
      .trim();

    return [roomStr, sobreStr, guestName, rest].filter(Boolean).join(' - ');
  }

  return cleaned;
};

const getLocalDateString = (d: Date = new Date()) => {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};
 

export default function FinanzasPage() {
  // PIN Locking System (Removido por solicitud del cliente: entrada directa)
  const [pinLocked, setPinLocked] = useState(false);
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState(false);
  const [validatingPin, setValidatingPin] = useState(false);
 
  // Tipos de cambio dinámicos (Google/ExchangeRate-API)
  const [rates, setRates] = useState<ExchangeRates>(DEFAULT_RATES);
 
  // Transferencias entre cuentas
  const [showTransferModal, setShowTransferModal] = useState(false);
  const [transferFromId, setTransferFromId] = useState('');
  const [transferToId, setTransferToId] = useState('');
  const [transferAmount, setTransferAmount] = useState('');
  const [transferDate, setTransferDate] = useState(getLocalDateString());
  const [transferDescription, setTransferDescription] = useState('');
 
  const [newAccountGroup, setNewAccountGroup] = useState<Account['group_type'] | null>(null);
 
  // Filtros de rango de fechas en Registro
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [filterAccountId, setFilterAccountId] = useState<string>('todo');
  const [showAccounts, setShowAccounts] = useState(false);
  const [showExportChoiceModal, setShowExportChoiceModal] = useState(false);
  const [showPreviewReportModal, setShowPreviewReportModal] = useState(false);
 
 
  const financeGroups = [
    { type: 'EFECTIVO', title: 'Efectivo', icon: Wallet, color: 'text-emerald-600', bg: 'bg-emerald-50', iconColor: 'text-emerald-600' },
    { type: 'BANCOS', title: 'Bancos', icon: Landmark, color: 'text-blue-600', bg: 'bg-blue-50', iconColor: 'text-blue-600' },
    { type: 'CUENTAS X COBRAR', title: 'Cuentas x Cobrar', icon: ArrowLeft, color: 'text-amber-600', bg: 'bg-amber-50', iconColor: 'text-amber-600' },
    { type: 'CUENTAS X PAGAR', title: 'Cuentas x Pagar', icon: ArrowRight, color: 'text-rose-600', bg: 'bg-rose-50', iconColor: 'text-rose-600' },
    { type: 'AHORROS', title: 'Ahorros', icon: PiggyBank, color: 'text-purple-600', bg: 'bg-purple-50', iconColor: 'text-purple-600' },
    { type: 'EXTRANJERO', title: 'Extranjero', icon: Globe, color: 'text-indigo-600', bg: 'bg-indigo-50', iconColor: 'text-indigo-600' },
    { type: 'COMISIONES', title: 'Comisiones', icon: Percent, color: 'text-orange-600', bg: 'bg-orange-50', iconColor: 'text-orange-600' },
  ] as const;

  
 
  // Evaluador de expresiones matemáticas seguro
  const evaluateMath = (expr: string): number => {
    if (!expr) return 0;
    let cleaned = expr.replace(/^=/, '').replace(/[^\d+\-*/.()]/g, '');
    if (!cleaned) return 0;
    try {
      const fn = new Function(`return (${cleaned})`);
      const result = fn();
      return isNaN(result) || !isFinite(result) ? 0 : result;
    } catch (e) {
      return 0;
    }
  };

  useEffect(() => {
    const checkPin = async () => {
      const activePin = sessionStorage.getItem('jaroje_session_pin') || '';
      if (activePin) {
        const isValid = await validatePinAsync(activePin, 'admin');
        if (isValid) {
          setPinLocked(false);
          return;
        }
      }
      setPinLocked(true);
    };
    checkPin();
  }, []);

  // Tipo de cambio del día
  useEffect(() => {
    fetchExchangeRates().then(live => { if (live) setRates(live); });
  }, []);

  

  useEffect(() => {
    if (pinInput.length === 4) {
      const validate = async () => {
        setValidatingPin(true);
        setPinError(false);
        try {
          const isValid = await validatePinAsync(pinInput, 'admin');
          if (isValid) {
            sessionStorage.setItem('jaroje_session_pin', pinInput);
            setPinLocked(false);
          } else {
            setPinError(true);
            setPinInput('');
          }
        } catch (e) {
          setPinError(true);
          setPinInput('');
        } finally {
          setValidatingPin(false);
        }
      };
      validate();
    }
  }, [pinInput]);

  const handleDigitPress = (d: string) => {
    if (d === '⌫') {
      setPinInput(p => p.slice(0, -1));
    } else if (d !== '') {
      if (pinInput.length < 4) {
        setPinInput(p => p + d);
      }
    }
  };

  // Escuchar teclado físico para desbloquear el PIN
  useEffect(() => {
    if (!pinLocked) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      // Ignorar si el usuario está escribiendo en algún input (aunque en la pantalla de bloqueo no debería haber inputs enfocados)
      if (document.activeElement?.tagName === 'INPUT' || document.activeElement?.tagName === 'TEXTAREA') {
        return;
      }
      if (e.key >= '0' && e.key <= '9') {
        handleDigitPress(e.key);
      } else if (e.key === 'Backspace' || e.key === 'Delete') {
        handleDigitPress('⌫');
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [pinLocked, pinInput]);

  const [activeTab, setActiveTab] = useState<'libro' | 'registro' | 'impuestos'>('libro');
  const [showOtaModal, setShowOtaModal] = useState(false);
  const [selectedOta, setSelectedOta] = useState<OtaKey>('expedia');
  
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [records, setRecords] = useState<FinanceRecord[]>([]);
  const [reservations, setReservations] = useState<any[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  // Filtros específicos para la liquidación mensual de comisiones OTAs (Booking / Expedia)
  const [otaPeriodFilter, setOtaPeriodFilter] = useState<'historico' | 'mes_actual' | 'mes_anterior' | 'este_ano'>('mes_actual');
  const [otaSearchQuery, setOtaSearchQuery] = useState('');

  const [searchQuery, setSearchQuery] = useState('');

  // Conciliar: el movimiento abierto y el importe que escribe el gerente
  const [reconcileRecord, setReconcileRecord] = useState<FinanceRecord | null>(null);
  const [reconcileAmount, setReconcileAmount] = useState('');
  const [reconcileGross, setReconcileGross] = useState('');
  const [reconcileFee, setReconcileFee] = useState('');
  const [reconciling, setReconciling] = useState(false);
  
  // Filter State
  const [filterType, setFilterType] = useState<'todo' | 'mes' | 'semana' | 'hoy'>('mes');

  // Modal Movement State
  const [showMoveModal, setShowMoveModal] = useState(false);
  const [editingRecord, setEditingRecord] = useState<FinanceRecord | null>(null);
  const [formType, setFormType] = useState<'ingreso' | 'gasto'>('gasto');
  const [formAmount, setFormAmount] = useState('');
  const [formCategory, setFormCategory] = useState('Proveedores');
  const [formDescription, setFormDescription] = useState('');
  const [formAccountId, setFormAccountId] = useState('');
  const [formEnvelope, setFormEnvelope] = useState('');
  const [formDate, setFormDate] = useState(getLocalDateString());
  const [isSaving, setIsSaving] = useState(false);


  // States for absolute resetting of finances
  const [showResetModal, setShowResetModal] = useState(false);
  const [resetConfirmText, setResetConfirmText] = useState('');
  const [resetAccountId, setResetAccountId] = useState(''); // '' = sin elegir, 'ALL' = todas las cuentas, o el id de una cuenta
  const [isResetting, setIsResetting] = useState(false);

  const fetchData = async () => {
    setIsLoading(true);
    
    try {
      const [accRes, recRes, apiRes] = await Promise.all([
        supabase.from('accounts').select('*').order('sort_index', { ascending: true }).order('name', { ascending: true }),
        // Por páginas: una sola consulta devuelve como máximo 1.000 filas y dejaba fuera los movimientos más antiguos
        fetchAllRows((from, to) => supabase.from('finances').select('*, accounts(name)').order('date', { ascending: false }).order('created_at', { ascending: false }).order('id', { ascending: false }).range(from, to)),
        fetch('/api/reservas?vista=finanzas&t=' + Date.now()).then(r => r.json()).catch(err => {
          console.error("Error fetching /api/reservas in Finanzas:", err);
          return null;
        })
      ]);
      
      if (!accRes.error) setAccounts(accRes.data || []);
      
      let rawList: any[] = [];
      if (apiRes) {
        if (Array.isArray(apiRes)) {
          rawList = apiRes;
        } else if (apiRes.data && Array.isArray(apiRes.data)) {
          rawList = apiRes.data;
        } else if (apiRes.bookings && Array.isArray(apiRes.bookings)) {
          rawList = apiRes.bookings;
        }
      }

      // Las reservas de prueba y sus movimientos no cuentan
      const testIds = new Set<string>(rawList.filter(r => isTestGuest(r.guest_name)).map(r => String(r.id)));
      rawList = rawList.filter(r => !testIds.has(String(r.id)));
      if (!recRes.error) setRecords((recRes.data || []).filter((r: any) => !isTestFinance(r.description, testIds)));

      // (Antes había un respaldo que leía beds24_reservations con la clave pública; esa tabla está cerrada y siempre venía vacía)
      if (rawList.length > 0) {
        setReservations(rawList);
      }
    } catch (err) {
      console.error("[Finanzas] Error al cargar datos:", err);
    } finally {
      setIsLoading(false);
    }
  };

  useRefresh(fetchData);
  useEffect(() => {
    fetchData();
  }, []);

  const convertToMXN = (balance: number, currency: string) => toMXN(balance, currency, rates);

  // Moneda en la que está un movimiento: la de su cuenta
  const currencyOf = (accountId?: string | null) => accounts.find(a => a.id === accountId)?.currency || 'MXN';

  const resolvePaymentMethod = (accountId: string) => {
    const acc = accounts.find(a => a.id === accountId);
    if (!acc) return 'transferencia';
    if (acc.group_type === 'EFECTIVO' || (acc.name || '').toUpperCase().includes('EFECTIVO')) {
      return 'efectivo';
    }
    return 'transferencia';
  };

  const executeSaveMovement = async (selectedType: 'ingreso' | 'gasto') => {
    const evaluatedAmount = evaluateMath(formAmount);
    if (!formAmount || evaluatedAmount <= 0 || !formAccountId) {
      alert("Por favor ingresa un monto válido (número o expresión como 500+250)");
      return;
    }
    
    setIsSaving(true);

    let finalDescription = formEnvelope ? `${formEnvelope} - ${formDescription}`.trim() : formDescription;
    if (editingRecord) {
      const b24TagsMatch = editingRecord.description?.match(/\[Reserva B24:\s*\d+\]/i);
      const pendingSyncTag = editingRecord.description?.includes('[Pending Sync: B24]');
      const syncedTag = editingRecord.description?.includes('[Synced: B24]');

      const reconciledTag = editingRecord.description?.match(/\[Conciliado:\s*[\d.]+\]/i);
      let tagsStr = '';
      if (b24TagsMatch) {
        tagsStr += ` ${b24TagsMatch[0]}`;
      }
      if (pendingSyncTag) {
        tagsStr += ` [Pending Sync: B24]`;
      } else if (syncedTag) {
        tagsStr += ` [Synced: B24]`;
      }
      
      if (reconciledTag) tagsStr += ` ${reconciledTag[0]}`;
      finalDescription = `${formEnvelope ? `${formEnvelope} - ` : ''}${formDescription}${tagsStr}`.trim();
    }

    const resolvedPaymentMethod = resolvePaymentMethod(formAccountId);

    const newRecord = {
      type: selectedType,
      amount: evaluatedAmount,
      category: selectedType === 'ingreso' && formCategory === 'Suministros' ? 'Reserva' : formCategory,
      description: finalDescription,
      account_id: formAccountId,
      payment_method: resolvedPaymentMethod,
      date: formDate
    };

    if (editingRecord) {
      // 1. Guardar el movimiento
      const { error: updateErr } = await supabase.from('finances').update(newRecord).eq('id', editingRecord.id);

      // 2. Solo si se guardó: deshacer el saldo anterior y aplicar el nuevo (en la misma cuenta, de una vez)
      if (!updateErr) {
        const changes = new Map<string, number>();
        if (editingRecord.account_id) {
          changes.set(editingRecord.account_id, -balanceEffect(editingRecord, accounts.find(a => a.id === editingRecord.account_id)));
        }
        changes.set(formAccountId, (changes.get(formAccountId) || 0) + balanceEffect(newRecord, accounts.find(a => a.id === formAccountId)));
        for (const [accountId, change] of changes) {
          if (change !== 0 && accounts.some(a => a.id === accountId)) await addToAccountBalance(supabase, accountId, change);
        }

        // Registrar auditoría de actualización
        try {
          const activeEmp = getActiveEmployee('recepcion');
          const matchedAcc = accounts.find(a => a.id === formAccountId)?.name || 'Desconocido';
          await sendJson('/api/employee-logs', {
            employee_num: activeEmp?.employee_num || '999',
            employee_name: activeEmp?.full_name || 'Administrador',
            department: activeEmp?.department || 'recepcion',
            module: 'finanzas',
            action: 'movimiento_financiero',
            details: JSON.stringify({
              text: `Movimiento Contable (ID: ${editingRecord.id}) - Actualizó ${selectedType === 'ingreso' ? 'Ingreso' : 'Gasto'} de $${evaluatedAmount} en cuenta ${matchedAcc} (${newRecord.category}).`,
              finance: {
                type: selectedType,
                amount: evaluatedAmount,
                category: newRecord.category,
                account: matchedAcc,
                description: newRecord.description,
                id: editingRecord.id
              }
            })
          });
        } catch (logErr) {
          console.error("Error registrando log de actualización:", logErr);
        }
      }
    } else {
      // 1. Insert Record
      const { error: insertErr } = await supabase.from('finances').insert([newRecord]);
      // 2. Update Account Balance
      if (!insertErr) {
        const account = accounts.find(a => a.id === formAccountId);
        if (account) {
          const balanceChange = selectedType === 'ingreso' ? evaluatedAmount : -evaluatedAmount;
          await addToAccountBalance(supabase, account.id, balanceChange);
        }

        // Registrar auditoría de creación
        try {
          const activeEmp = getActiveEmployee('recepcion');
          const matchedAcc = accounts.find(a => a.id === formAccountId)?.name || 'Desconocido';
          await sendJson('/api/employee-logs', {
            employee_num: activeEmp?.employee_num || '999',
            employee_name: activeEmp?.full_name || 'Administrador',
            department: activeEmp?.department || 'recepcion',
            module: 'finanzas',
            action: 'movimiento_financiero',
            details: JSON.stringify({
              text: `Movimiento Contable - Creó nuevo ${selectedType === 'ingreso' ? 'Ingreso' : 'Gasto'} de $${evaluatedAmount} en cuenta ${matchedAcc} (${newRecord.category}).`,
              finance: {
                type: selectedType,
                amount: evaluatedAmount,
                category: newRecord.category,
                account: matchedAcc,
                description: newRecord.description
              }
            })
          });
        } catch (logErr) {
          console.error("Error registrando log de creación:", logErr);
        }
      }
    }

    setShowMoveModal(false);
    setEditingRecord(null);
    setFormEnvelope('');
    fetchData();
    setIsSaving(false);
  };

  const handleSaveMovement = async (e: React.FormEvent) => {
    e.preventDefault();
    await executeSaveMovement(formType);
  };

  const handleDeleteMovement = async () => {
    if (!editingRecord || !confirm("¿Seguro que deseas eliminar este movimiento?")) return;
    setIsSaving(true);
    
    // 1. Delete Record
    const { error } = await supabase.from('finances').delete().eq('id', editingRecord.id);
    
    // 2. Revert Balance
    if (!error) {
      if (editingRecord.account_id) {
        const acc = accounts.find(a => a.id === editingRecord.account_id);
        if (acc) {
          await addToAccountBalance(supabase, acc.id, -balanceEffect(editingRecord, acc));
        }
      }

      // Registrar auditoría de eliminación
      try {
        const activeEmp = getActiveEmployee('recepcion');
        const matchedAcc = accounts.find(a => a.id === editingRecord.account_id)?.name || 'Desconocido';
        await sendJson('/api/employee-logs', {
          employee_num: activeEmp?.employee_num || '999',
          employee_name: activeEmp?.full_name || 'Administrador',
          department: activeEmp?.department || 'recepcion',
          module: 'finanzas',
          action: 'movimiento_financiero',
          details: JSON.stringify({
            text: `Movimiento Contable (ID: ${editingRecord.id}) - Eliminó ${editingRecord.type === 'ingreso' ? 'Ingreso' : 'Gasto'} de $${editingRecord.amount} en cuenta ${matchedAcc} (${editingRecord.category || 'Sin categoría'}).`,
            finance: {
              type: editingRecord.type,
              amount: editingRecord.amount,
              category: editingRecord.category || 'Sin categoría',
              account: matchedAcc,
              description: editingRecord.description,
              id: editingRecord.id,
              deleted: true
            }
          })
        });
      } catch (logErr) {
        console.error("Error registrando log de eliminación:", logErr);
      }
    }
    
    setShowMoveModal(false);
    setEditingRecord(null);
    setFormEnvelope('');
    fetchData();
    setIsSaving(false);
  };

  // Lógica de Transferencias Atómicas entre Cuentas
  const handleTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    const evaluatedAmount = evaluateMath(transferAmount);
    if (!transferFromId || !transferToId || evaluatedAmount <= 0) {
      alert("Por favor selecciona las cuentas y un monto válido");
      return;
    }

    if (transferFromId === transferToId) {
      alert("No puedes transferir a la misma cuenta");
      return;
    }

    const fromAcc = accounts.find(a => a.id === transferFromId);
    const toAcc = accounts.find(a => a.id === transferToId);
    if (!fromAcc || !toAcc) return;

    // Conversión de divisas si transfieren entre monedas distintas (ej. USD a MXN)
    const convertedFromAmount = evaluatedAmount;
    // Si la moneda origen es distinta a la destino, realizamos la conversión contable
    let convertedToAmount = evaluatedAmount;
    if (fromAcc.currency !== toAcc.currency) {
      // Convertir de origen a MXN, luego de MXN a destino
      const amountInMXN = convertToMXN(evaluatedAmount, fromAcc.currency);
      const destRate = toAcc.currency === 'USD' ? rates.USD : toAcc.currency === 'EUR' ? rates.EUR : 1.0;
      convertedToAmount = amountInMXN / destRate;
    }

    setIsSaving(true);

    try {
      // 1. Registro de gasto en sobre origen
      const recordGasto = {
        type: 'gasto',
        amount: convertedFromAmount,
        category: 'Traspaso',
        description: `Traspaso enviado a ${toAcc.name} (${toAcc.currency}). ${transferDescription}`.trim(),
        account_id: transferFromId,
        payment_method: resolvePaymentMethod(transferFromId),
        date: transferDate || getLocalDateString()
      };

      // 2. Registro de ingreso en sobre destino
      const recordIngreso = {
        type: 'ingreso',
        amount: convertedToAmount,
        category: 'Traspaso',
        description: `Traspaso recibido desde ${fromAcc.name} (${fromAcc.currency}). ${transferDescription}`.trim(),
        account_id: transferToId,
        payment_method: resolvePaymentMethod(transferToId),
        date: transferDate || getLocalDateString()
      };

      const [gastoRes, ingresoRes] = await Promise.all([
        supabase.from('finances').insert([recordGasto]),
        supabase.from('finances').insert([recordIngreso])
      ]);

      if (gastoRes.error || ingresoRes.error) {
        throw new Error(gastoRes.error?.message || ingresoRes.error?.message || "Error al registrar movimientos de traspaso");
      }

      // 3. Actualizar balances de ambas cuentas en Supabase
      await Promise.all([
        addToAccountBalance(supabase, fromAcc.id, -convertedFromAmount),
        addToAccountBalance(supabase, toAcc.id, convertedToAmount)
      ]);

      // Registrar auditoría de transferencia
      try {
        const activeEmp = getActiveEmployee('recepcion');
        await sendJson('/api/employee-logs', {
          employee_num: activeEmp?.employee_num || '999',
          employee_name: activeEmp?.full_name || 'Administrador',
          department: activeEmp?.department || 'recepcion',
          module: 'finanzas',
          action: 'movimiento_financiero',
          details: JSON.stringify({
            text: `Traspaso de Fondos - Realizó un traspaso de $${convertedFromAmount} ${fromAcc.currency} desde ${fromAcc.name} a ${toAcc.name} (Monto recibido: $${convertedToAmount} ${toAcc.currency}).`,
            finance: {
              type: 'traspaso',
              amount: convertedFromAmount,
              currency: fromAcc.currency,
              toAmount: convertedToAmount,
              toCurrency: toAcc.currency,
              account: fromAcc.name,
              toAccount: toAcc.name,
              description: transferDescription || 'Traspaso de fondos',
              date: transferDate || getLocalDateString()
            }
          })
        });
      } catch (logErr) {
        console.error("Error registrando log de transferencia:", logErr);
      }

      alert("✅ Transferencia completada con éxito.");
      setShowTransferModal(false);
      setTransferFromId('');
      setTransferToId('');
      setTransferAmount('');
      setTransferDate(getLocalDateString());
      setTransferDescription('');
      fetchData();
    } catch (err: any) {
      console.error(err);
      alert("❌ Error al procesar la transferencia: " + err.message);
    } finally {
      setIsSaving(false);
    }
  };

  const downloadBackupCSV = (onlyAccountId?: string) => {
    const rows = onlyAccountId ? records.filter(r => r.account_id === onlyAccountId) : records;
    if (rows.length === 0) return;
    const headers = ["Fecha", "Tipo", "Categoría", "Monto", "Cuenta", "Descripción", "Moneda"];
    const csvContent = [
      headers.join(","),
      ...rows.map(r => [
        format(new Date(r.date), 'dd/MM/yyyy'),
        r.type,
        csvCell(r.category),
        r.amount,
        csvCell(r.accounts?.name || 'Desconocido'),
        csvCell(cleanDescription(r.description)),
        currencyOf(r.account_id)
      ].join(","))
    ].join("\n");
    downloadCsv(csvContent, `RESPALDO_FINANZAS_PRE_RESET_${format(new Date(), 'yyyy-MM-dd_HH-mm')}.csv`);
  };

  const handleResetFinances = async () => {
    if (resetConfirmText !== 'RESET') {
      alert("Por favor, escribe RESET en mayúsculas para confirmar.");
      return;
    }
    if (!resetAccountId) {
      alert("Elige qué cuenta restablecer (o todas).");
      return;
    }
    const singleAccountId = resetAccountId === 'ALL' ? '' : resetAccountId;

    let activePin = sessionStorage.getItem('jaroje_session_pin') || '';
    if (!activePin) {
      const prompted = prompt("Por seguridad administrativa, ingresa tu PIN de Administrador para confirmar el reseteo contable:");
      if (!prompted) return;
      activePin = prompted.trim();
    }
    
    setIsResetting(true);
    try {
      // 1. Ejecutar la limpieza en backend primero con autenticación
      const response = await fetch('/api/finances/reset', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-admin-pin': activePin
        },
        body: JSON.stringify({
          confirm_text: 'RESET',
          ...(singleAccountId ? { account_id: singleAccountId } : {}),
          admin_pin: activePin,
          employee_num: '999',
          employee_name: 'Administrador Principal'
        })
      });
      const data = await response.json();
      if (response.ok && data.success) {
        // 2. Descargar respaldo automático después de la respuesta exitosa
        if (records.length > 0) {
          downloadBackupCSV(singleAccountId || undefined);
        }
        alert("✅ " + data.message + "\n\nSe ha descargado automáticamente un archivo CSV con el respaldo del historial anterior en tu dispositivo para seguridad.");
        setShowResetModal(false);
        setResetConfirmText('');
        setResetAccountId('');
        fetchData(); // Refresca los saldos y el historial a cero
      } else {
        alert("❌ Error: " + (data.error || "Ocurrió un error inesperado."));
      }
    } catch (err: any) {
      console.error(err);
      alert("⚠️ Error de red al intentar restablecer las finanzas: " + err.message);
    } finally {
      setIsResetting(false);
    }
  };

  // Conciliar: lo estimado ya está sumado al saldo de la cuenta, pero lo que llega al banco es otro importe. Finanzas lo enseña en gris
  // hasta que el gerente escribe lo recibido. El canal de un movimiento se sabe por su reserva.
  const channelById = useMemo(() => new Map<string, string>(reservations.map(r => [String(r.id), String(r.channel || '')])), [reservations]);
  const channelOf = (id: string) => channelById.get(id);
  const toReconcile = (r: FinanceRecord) => needsReconciliation(r, channelOf);
  // El saldo guardado de la cuenta ya suma los cobros por conciliar; Finanzas enseña el saldo real, sin ellos
  const heldMap = useMemo(() => heldByAccount(records, id => channelById.get(id)), [records, channelById]);
  const shownAccounts = useMemo(() => accounts.map(a => ({ ...a, balance: shownBalance(a.balance, heldMap.get(a.id) || 0) })), [accounts, heldMap]);

  // Al escribir el bruto o el % se calcula el neto; el neto se puede corregir a mano si el banco abonó otra cifra
  const applyCardFee = (gross: string, fee: string) => {
    setReconcileGross(gross);
    setReconcileFee(fee);
    const net = netAfterCardFee(parseAmount(gross), parseAmount(fee));
    if (net !== null) setReconcileAmount(net.toFixed(2));
    // Sin porcentaje, un neto escrito a mano se respeta; si se acaba de borrar el porcentaje, el calculado ya no vale
    else if (reconcileFee.trim()) setReconcileAmount('');
  };

  // El neto escrito (o la cuenta que lo da); NaN si no se entiende
  const reconcileValue = evaluateAmount(reconcileAmount);

  const handleReconcile = async () => {
    if (!reconcileRecord || reconciling) return;
    const received = reconcileValue;
    if (!Number.isFinite(received) || received <= 0 || received > 10_000_000) {
      alert('Escribe el importe exacto que llegó a tu banco (mayor que cero).');
      return;
    }
    const estimate = Number(reconcileRecord.amount) || 0;
    if (looksLikeTypo(received, estimate) && !confirm(`⚠️ El importe que escribiste ($${received.toLocaleString('es-MX')}) se aleja mucho de lo que la app calculó para esta reserva ($${estimate.toLocaleString('es-MX')}).\n\n¿Es correcto?`)) {
      return;
    }
    setReconciling(true);
    try {
      // Se vuelve a leer: si ya estaba conciliado (otra pantalla, doble toque), no se corrige el saldo dos veces
      const { data: fresh, error: readErr } = await supabase
        .from('finances')
        .select('id, type, amount, category, description, payment_method, date, account_id, accounts(name)')
        .eq('id', reconcileRecord.id)
        .maybeSingle();
      if (readErr || !fresh) throw new Error(readErr?.message || 'No se encontró el movimiento.');
      const current = fresh as unknown as FinanceRecord;
      if (!toReconcile(current)) {
        alert('Este cobro ya estaba conciliado.');
        setReconcileRecord(null);
        fetchData();
        return;
      }

      const change = reconciliation(current, received);
      const { data: saved, error: updateErr } = await supabase
        .from('finances')
        .update({ amount: change.amount, description: change.description })
        .eq('id', current.id)
        .eq('amount', current.amount)
        .select('id');
      if (updateErr) throw updateErr;
      if (!saved?.length) {
        alert('El movimiento cambió mientras tanto. Ábrelo de nuevo para conciliarlo.');
        setReconcileRecord(null);
        fetchData();
        return;
      }
      if (current.account_id && change.balanceChange !== 0) {
        await addToAccountBalance(supabase, current.account_id, change.balanceChange);
      }

      try {
        await logEmployee(ADMIN_SIGNATURE, {
          module: 'finanzas',
          action: 'cobro_conciliado',
          details: `Concilió un cobro: llegaron $${change.amount} (estimado $${estimate}) a ${current.accounts?.name || 'la cuenta'}: ${cleanDescription(current.description, current.accounts?.name, current.payment_method)}`
        });
      } catch (logErr) {
        console.warn('No se pudo registrar la auditoría de la conciliación:', logErr);
      }

      setReconcileRecord(null);
      fetchData();
    } catch (err) {
      console.error('[Finanzas] Error al conciliar:', err);
      alert(`⚠️ No se pudo conciliar: ${err instanceof Error ? err.message : 'error desconocido'}. Revisa Finanzas antes de volver a intentarlo.`);
    } finally {
      setReconciling(false);
    }
  };

  const filteredRecords = records.filter(r => {
    // 1. Filtrar por tiempo (hoy, semana, mes, todo)
    let matchTime = true;
    if (filterType !== 'todo') {
      const datePart = (r.date || '').substring(0, 10);
      const rDate = new Date(datePart + 'T12:00:00Z'); // Evitar problemas de timezone
      const today = new Date();
      if (filterType === 'hoy') {
        matchTime = rDate.toDateString() === today.toDateString();
      } else if (filterType === 'semana') {
        const lastWeek = new Date(today);
        lastWeek.setDate(lastWeek.getDate() - 7);
        matchTime = rDate >= lastWeek;
      } else if (filterType === 'mes') {
        matchTime = rDate.getMonth() === today.getMonth() && rDate.getFullYear() === today.getFullYear();
      }
    }

    // 2. Filtrar por rango de fechas
    let matchDateRange = true;
    const datePartRange = (r.date || '').substring(0, 10);
    if (startDate) {
      matchDateRange = matchDateRange && (datePartRange >= startDate);
    }
    if (endDate) {
      matchDateRange = matchDateRange && (datePartRange <= endDate);
    }

    // 3. Filtrar por búsqueda de texto
    let matchSearch = true;
    if (searchQuery.trim()) {
      const query = normalizeText(searchQuery).trim();
      const desc = normalizeText(r.description || '');
      const cat = normalizeText(r.category || '');
      const amt = String(r.amount || '');
      const accountName = normalizeText(r.accounts?.name || '');
      const dateStr = String(r.date || '');
      const typeStr = normalizeText(r.type || '');

      matchSearch = desc.includes(query) || 
                    cat.includes(query) || 
                    amt.includes(query) || 
                    accountName.includes(query) ||
                    dateStr.includes(query) ||
                    typeStr.includes(query);
    }

    // 4. Filtrar por cuenta seleccionada
    let matchAccount = true;
    if (filterAccountId && filterAccountId !== 'todo') {
      matchAccount = r.account_id === filterAccountId;
    }

    return matchTime && matchDateRange && matchSearch && matchAccount;
  });

  const [shownRecords, recordsEnd] = useListInParts(filteredRecords, [filterType, startDate, endDate, searchQuery, filterAccountId].join('|'), 40);

  const exportToCSV = () => {
    if (filteredRecords.length === 0) return alert("No hay datos para exportar.");
    setShowExportChoiceModal(true);
  };

  const downloadFinanceReport = () => downloadReport(
    `/api/finances/export?${new URLSearchParams({ time: filterType, startDate, endDate, account: filterAccountId, search: searchQuery })}`,
    `Finanzas_Jaroje_${getLocalDateString()}.csv`,
    'Reporte de Finanzas',
  );

  const otaPeriodLabels: Record<string, string> = {
    historico: 'Histórico Completo',
    mes_actual: 'Este Mes',
    mes_anterior: 'Mes Anterior',
    este_ano: 'Este Año'
  };

  const otaPeriodShort: Record<string, string> = {
    historico: 'Todo',
    mes_actual: 'Este Mes',
    mes_anterior: 'Mes Ant.',
    este_ano: 'Este Año'
  };

  const getOtaReservationMetrics = (r: any, otaType: OtaKey) => {
    const rawPrice = Number(r.price || r.price_estimate || 0);
    const rawDeposit = Number(r.deposit || r.actualPaid || r.rawDeposit || 0);
    const totalBruto = rawPrice > 0 ? rawPrice : Math.max(0, rawDeposit);

    const ch = (r.channel || '').toLowerCase();
    const isBooking = otaType === 'booking' || ch.includes('booking');
    const invoiceItems: any[] = Array.isArray(r.invoice_items) && r.invoice_items.length > 0
      ? r.invoice_items
      : (Array.isArray(r.invoiceItems) ? r.invoiceItems : []);
    const metaComm = invoiceItems.find((it: any) => it.metaType === 'beds24_commission_info');
    const rateDesc = r.rate_description || r.rateDescription || metaComm?.rateDescription || '';
    const rawComm = Number(r.commission || r.rawCommission || metaComm?.commission || 0);

    let roomBase = 0;
    let totalTaxes = 0;
    if (invoiceItems.length > 0) {
      const isTaxDesc = (desc: string) => desc.includes('iva') || desc.includes('impuesto') || desc.includes('tax');
      const chargeVal = (it: any) => Number(it.lineTotal !== undefined ? it.lineTotal : (it.amount || 0));
      const roomItems = invoiceItems.filter((it: any) => {
        const type = (it.type || '').toLowerCase();
        const desc = (it.description || '').toLowerCase();
        return type === 'charge' && !isTaxDesc(desc) && !desc.includes('cancel') && it.metaType !== 'beds24_commission_info';
      });
      if (roomItems.length > 0) roomBase = roomItems.reduce((acc, it) => acc + chargeVal(it), 0);

      const taxItems = invoiceItems.filter((it: any) =>
        (it.type || '').toLowerCase() === 'charge' && isTaxDesc((it.description || '').toLowerCase())
      );
      if (taxItems.length > 0) totalTaxes = taxItems.reduce((acc, it) => acc + chargeVal(it), 0);
    }

    if (roomBase <= 0) {
      const dailyRateSum = sumDailyRatesMxn(rateDesc);
      if (dailyRateSum > 0) {
        roomBase = Number(dailyRateSum.toFixed(2));
      } else if (totalBruto > 0) {
        roomBase = Number((totalBruto / (isBooking ? 1.19 : 1.21)).toFixed(2));
      }
    }
    if (totalTaxes <= 0 && totalBruto > 0) {
      totalTaxes = Number(Math.max(0, totalBruto - roomBase).toFixed(2));
    }

    // De dónde sale la cifra, para avisarlo en el detalle: la anota Beds24, la estimamos nosotros o no hay dato
    const sourceOf = (commission: number): 'beds24' | 'estimada' | 'sin dato' => rawComm > 0 ? 'beds24' : commission > 0 ? 'estimada' : 'sin dato';

    if (otaType === 'airbnb') {
      const commission = effectiveOtaCommission('airbnb', totalBruto, rawComm, rateDesc);
      return {
        totalBruto: Math.max(0, totalBruto),
        roomBase: 0,
        totalTaxes: 0,
        commission,
        source: sourceOf(commission),
        netRevenue: Math.max(0, Number((totalBruto - commission).toFixed(2))),
        commissionPct: totalBruto > 0 ? ((commission / totalBruto) * 100).toFixed(2) : '0.00',
        breakdown: { bookingBaseCommission: commission, cardProcessing: 0, roomBase: 0, totalTaxes: 0, totalPct: 0 }
      };
    }

    if (isBooking) {
      const commission = effectiveOtaCommission('booking', totalBruto, rawComm, rateDesc);
      const preVat = rawComm > 0 ? rawComm : Number((commission / 1.16).toFixed(2));
      // Desglose (antes de IVA): el que anota Booking en la reserva; si no lo trae, 18% de la tarifa y el resto es servicio de pagos.
      // Así una reserva sin "Payment Charge" no muestra un cargo por pagos que Booking no cobró.
      const lines = bookingCommissionLines(rateDesc);
      const bookingBaseCommission = lines ? lines.room : Math.min(preVat, Number((roomBase * 0.18).toFixed(2)));
      const cardProcessing = lines ? lines.payment : Number(Math.max(0, preVat - bookingBaseCommission).toFixed(2));
      const retention = bookingRetainedTaxes('Booking.com', totalBruto, rateDesc);
      const netRevenue = Number((totalBruto - commission - retention).toFixed(2));
      const commissionPct = totalBruto > 0 ? ((commission / totalBruto) * 100).toFixed(2) : '21.15';

      return {
        totalBruto: Math.max(0, totalBruto),
        roomBase: Math.max(0, roomBase),
        totalTaxes: Math.max(0, totalTaxes),
        commission: Math.max(0, commission),
        source: sourceOf(commission),
        netRevenue: Math.max(0, netRevenue),
        commissionPct,
        breakdown: {
          bookingBaseCommission,
          cardProcessing,
          roomBase,
          totalTaxes,
          retention,
          totalPct: Number(commissionPct)
        }
      };
    }

    // Expedia: comisión base de Beds24 + 16% IVA (México)
    const expediaVatComm = effectiveOtaCommission('expedia', totalBruto, rawComm, rateDesc);
    const commission = expediaVatComm > 0
      ? expediaVatComm
      : Number((roomBase * 0.15 * 1.16).toFixed(2));
    const netRevenue = Number((roomBase - commission).toFixed(2));
    const commissionPct = roomBase > 0 ? ((commission / roomBase) * 100).toFixed(2) : '17.40';

    return {
      totalBruto: Math.max(0, totalBruto),
      roomBase: Math.max(0, roomBase),
      totalTaxes: Math.max(0, totalTaxes),
      commission: Math.max(0, commission),
      source: sourceOf(commission),
      netRevenue: Math.max(0, netRevenue),
      commissionPct,
      breakdown: {
        bookingBaseCommission: commission,
        cardProcessing: 0,
        roomBase,
        totalTaxes,
        totalPct: Number(commissionPct)
      }
    };
  };

  const otaAnalytics = useMemo(() => {
    const today = new Date();
    const currentYear = today.getFullYear();

    const firstDayCurrentMonth = format(new Date(today.getFullYear(), today.getMonth(), 1), 'yyyy-MM-dd');
    const lastDayCurrentMonth = format(new Date(today.getFullYear(), today.getMonth() + 1, 0), 'yyyy-MM-dd');

    const firstDayPrevMonth = format(new Date(today.getFullYear(), today.getMonth() - 1, 1), 'yyyy-MM-dd');
    const lastDayPrevMonth = format(new Date(today.getFullYear(), today.getMonth(), 0), 'yyyy-MM-dd');

    const firstDayCurrentYear = `${currentYear}-01-01`;
    const lastDayCurrentYear = `${currentYear}-12-31`;

    const getOtaStats = (otaKey: OtaKey) => {
      const inView = reservations.filter(r => (r.channel || '').toLowerCase().includes(otaKey)).filter(r => {
        const inDate = r.check_in || '';
        const outDate = r.check_out || '';
        const refDate = outDate || inDate;

        // 1. Las canceladas no cuentan
        if (r.status === 'cancelled') return false;

        // 2. Filtro de periodo (las facturas mensuales de OTAs se cortan por fecha de check-out)
        if (otaPeriodFilter === 'mes_actual' && (refDate < firstDayCurrentMonth || refDate > lastDayCurrentMonth)) return false;
        if (otaPeriodFilter === 'mes_anterior' && (refDate < firstDayPrevMonth || refDate > lastDayPrevMonth)) return false;
        if (otaPeriodFilter === 'este_ano' && (refDate < firstDayCurrentYear || refDate > lastDayCurrentYear)) return false;

        // 3. Filtro de búsqueda (nombre, id, habitacion)
        if (otaSearchQuery.trim()) {
          const q = otaSearchQuery.toLowerCase().trim();
          const matchName = (r.guest_name || '').toLowerCase().includes(q);
          const matchId = String(r.id || '').toLowerCase().includes(q);
          const matchRoom = (r.room_name || r.room || '').toLowerCase().includes(q);
          if (!matchName && !matchId && !matchRoom) return false;
        }

        return true;
      });
      // Las anotadas a mano no son de la plataforma (igual que en Analytics): se cuentan aparte para avisarlo, no suman
      const filtered = inView.filter(r => !isManualOtaEntry(r.guest_name));

      let totalBruto = 0;
      let totalComision = 0;
      let totalNeto = 0;
      let totalNoches = 0;

      const itemsWithMetrics = filtered.map(r => {
        const metrics = getOtaReservationMetrics(r, otaKey);
        totalBruto += metrics.totalBruto;
        totalComision += metrics.commission;
        totalNeto += metrics.netRevenue;

        let noches = 1;
        if (r.check_in && r.check_out) {
          const inD = new Date(r.check_in);
          const outD = new Date(r.check_out);
          noches = Math.max(1, Math.round((outD.getTime() - inD.getTime()) / (1000 * 60 * 60 * 24)));
        }
        totalNoches += noches;

        return {
          ...r,
          metrics,
          noches
        };
      });

      return {
        manualCount: inView.length - filtered.length,
        filteredCount: filtered.length,
        totalBruto,
        totalComision,
        totalNeto,
        totalNoches,
        items: itemsWithMetrics
      };
    };

    return {
      booking: getOtaStats('booking'),
      airbnb: getOtaStats('airbnb'),
      expedia: getOtaStats('expedia')
    };
  }, [reservations, otaPeriodFilter, otaSearchQuery]);

  // Al cerrar se limpia la búsqueda: los cuadros suman lo que esté filtrado
  const closeOtaModal = () => {
    setShowOtaModal(false);
    setOtaSearchQuery('');
  };

  const exportOtaToCSV = (otaName: string, items: any[]) => {
    if (!items || items.length === 0) {
      alert("No hay reservaciones de esta OTA para exportar con los filtros actuales.");
      return;
    }

    const isBooking = otaName.toLowerCase().includes('booking');
    const headers = isBooking
      ? [
          "ID Reserva", "Huesped", "Canal", "Habitacion", "Check-in", "Check-out", "Noches", 
          "Total Bruto (MXN)", "Tarifa Base Habitación (MXN)", "Impuestos 19% IVA+ISH (MXN)", 
          "Comisión Booking 18% Base (MXN)", "Procesamiento Tarjeta 3.1% (MXN)", 
          "Total Comisión Factura Booking c/IVA (MXN)", "% Comisión Efectivo", "Retención IVA+ISR 12% (MXN)", "Neto Hotel Real (MXN)", "Estado", "Telefono"
        ]
      : [
          "ID Reserva", "Huesped", "Canal", "Habitacion", "Check-in", "Check-out", "Noches", 
          "Total Bruto (MXN)", "Tarifa Base Habitación (MXN)", "Impuestos (MXN)", 
          "Comisión OTA c/IVA 16% (MXN)", "% Comisión c/IVA", "Neto Hotel Real (MXN)", "Estado", "Telefono"
        ];
    
    const isAirbnb = otaName.toLowerCase().includes('airbnb');
    // Airbnb no separa tarifa base ni impuestos: esas dos columnas (8 y 9) no se incluyen
    const withoutBase = <T,>(cols: T[]) => isAirbnb ? cols.filter((_, i) => i !== 8 && i !== 9) : cols;

    const rows = items.map(item => {
      if (isBooking) {
        return [
          item.id,
          csvCell(item.guest_name),
          item.channel || otaName,
          csvCell(item.room_name),
          item.check_in || '',
          item.check_out || '',
          item.noches || 1,
          item.metrics?.totalBruto?.toFixed(2) || '0.00',
          item.metrics?.breakdown?.roomBase?.toFixed(2) || '0.00',
          item.metrics?.breakdown?.totalTaxes?.toFixed(2) || '0.00',
          item.metrics?.breakdown?.bookingBaseCommission?.toFixed(2) || '0.00',
          item.metrics?.breakdown?.cardProcessing?.toFixed(2) || '0.00',
          item.metrics?.commission?.toFixed(2) || '0.00',
          `${item.metrics?.commissionPct || '18.2'}%`,
          item.metrics?.breakdown?.retention?.toFixed(2) || '0.00',
          item.metrics?.netRevenue?.toFixed(2) || '0.00',
          item.status || '',
          csvCell(item.guest_phone)
        ];
      }
      return [
        item.id,
        csvCell(item.guest_name),
        item.channel || otaName,
        csvCell(item.room_name),
        item.check_in || '',
        item.check_out || '',
        item.noches || 1,
        item.metrics?.totalBruto?.toFixed(2) || '0.00',
        item.metrics?.breakdown?.roomBase?.toFixed(2) || '0.00',
        item.metrics?.breakdown?.totalTaxes?.toFixed(2) || '0.00',
        item.metrics?.commission?.toFixed(2) || '0.00',
        `${item.metrics?.commissionPct || '15.0'}%`,
        item.metrics?.netRevenue?.toFixed(2) || '0.00',
        item.status || '',
        csvCell(item.guest_phone)
      ];
    });

    const csvContent = [withoutBase(headers).map(h => !isAirbnb ? h : h.startsWith('Comisión OTA') ? 'Comisión Airbnb (MXN)' : h.replace(' c/IVA', '')).join(','), ...rows.map(r => withoutBase(r).join(','))].join('\n');
    downloadCsv(csvContent, `Comisiones_${otaName.replace(/\s+/g, '_')}_${getLocalDateString()}.csv`);
  };

  const totalGeneral = shownAccounts
    .filter(curr => curr.group_type !== 'COMISIONES')
    .reduce((acc, curr) => acc + convertToMXN(curr.balance, curr.currency), 0);

  if (pinLocked) {
    return (
      <div className="fixed inset-0 z-[200] flex flex-col items-center justify-center bg-zinc-950 text-white text-center p-6 select-none">
        {/* Ambient background glow */}
        <div className="absolute top-1/4 left-1/2 -translate-x-1/2 -translate-y-1/2 w-96 h-96 bg-zinc-800 rounded-full blur-[120px] opacity-40 pointer-events-none" />

        <div className="w-16 h-16 bg-white/10 rounded-3xl flex items-center justify-center mb-4 border border-white/10 relative z-10 shadow-inner">
          <Lock size={28} className="text-white animate-pulse" />
        </div>
        
        <h2 className="text-xl font-bold tracking-tight text-white mb-2 relative z-10">
          Caja de Seguridad Bloqueada
        </h2>
        <p className="text-[13px] text-zinc-400 leading-relaxed max-w-[300px] mb-8 relative z-10">
          Esta vista contiene balances, cuentas contables e historial financiero del hotel. Introduce el PIN de administrador para desbloquear.
        </p>

        {/* PIN Indicators */}
        <div className="flex gap-5 mb-8 relative z-10">
          {[0, 1, 2, 3].map((i) => (
            <div
              key={i}
              className={`w-4 h-4 rounded-full border-2 transition-all duration-150 ${
                i < pinInput.length
                  ? pinError
                    ? "bg-red-500 border-red-500 scale-110"
                    : "bg-white border-white scale-110"
                  : "border-zinc-700 bg-transparent"
              }`}
            />
          ))}
        </div>

        {/* Pinpad tactile */}
        <div className="grid grid-cols-3 gap-3 w-full max-w-[280px] mb-6 relative z-10">
          {['1','2','3','4','5','6','7','8','9','','0','⌫'].map((d, i) => (
            <button
              key={i}
              type="button"
              onClick={() => handleDigitPress(d)}
              disabled={validatingPin}
              className={`h-14 rounded-2xl font-bold text-lg transition-all active:scale-90 flex items-center justify-center ${
                d === ''
                  ? 'pointer-events-none opacity-0'
                  : d === '⌫'
                  ? 'bg-transparent text-zinc-500 hover:text-zinc-300'
                  : 'bg-white/5 border border-white/10 text-white hover:bg-white/10 shadow-sm'
              }`}
            >
              {d}
            </button>
          ))}
        </div>

        {pinError && (
          <p className="text-[12px] text-red-400 font-bold mb-4 flex items-center gap-1.5 animate-bounce">
            ⚠️ PIN incorrecto. Reinténtalo.
          </p>
        )}

        <Link 
          href="/panel"
          className="text-[13px] font-bold text-zinc-400 hover:text-white transition-colors bg-white/5 px-4 py-2 rounded-xl border border-white/5"
        >
          Volver al Inicio
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-6 flex flex-col min-h-screen bg-app pb-24">
      {/* Header */}
      <SectionHeader title="Finanzas" subtitle="Flujo de efectivo" right={<>
        <IconButton label="Ordenar y administrar cuentas" onClick={() => setShowAccounts(true)}><Settings size={18} /></IconButton>
        {activeTab === 'registro' && <IconButton label="Descargar en Excel" onClick={exportToCSV}><Download size={18} /></IconButton>}
        <IconButton label="Pasar dinero entre cuentas" onClick={() => {
          setTransferFromId('');
          setTransferToId('');
          setTransferAmount('');
          setTransferDate(getLocalDateString());
          setTransferDescription('');
          setShowTransferModal(true);
        }}><ArrowLeftRight size={18} /></IconButton>
        <IconButton label="Nuevo movimiento" primary onClick={() => {
          setEditingRecord(null);
          setFormType('gasto');
          setFormCategory('Proveedores');
          setFormAmount('');
          setFormDescription('');
          setFormEnvelope('');
          setFormDate(getLocalDateString());
          setShowMoveModal(true);
        }}><Plus size={20} /></IconButton>
      </>} />

      {/* TABS */}
      <Tabs value={activeTab} onChange={setActiveTab} options={[{ id: 'libro', label: 'Libro contable' }, { id: 'registro', label: 'Registro' }, { id: 'impuestos', label: 'Impuestos' }]} />

      {activeTab === 'impuestos' ? <TaxSummary /> : isLoading ? (
        <div className="p-12 text-center"><div className="w-6 h-6 border-2 border-zinc-200 border-t-zinc-900 rounded-full animate-spin mx-auto" /></div>
      ) : activeTab === 'libro' ? (
        // VISTA LIBRO CONTABLE (Modern SaaS)
        <div className="space-y-4 animate-in fade-in slide-in-from-bottom-2 duration-300">
          {/* Total General Consolidado al tope */}
          <div className="bg-zinc-900 text-white rounded-[32px] p-6 shadow-2xl relative overflow-hidden">
            <div className="absolute -right-10 -top-10 w-40 h-40 bg-white/10 rounded-full blur-3xl pointer-events-none"></div>
            <div className="flex items-center justify-between relative z-10">
              <div>
                <p className="text-[12px] font-bold text-zinc-400 uppercase tracking-widest mb-1.5">Total General Consolidado (MXN)</p>
                <div className="flex items-baseline gap-1.5">
                  <span className="text-xl text-zinc-400 font-bold">$</span>
                  <p className="text-4xl font-black tracking-tighter">{Math.round(totalGeneral).toLocaleString('es-MX')}</p>
                  <span className="text-xs text-zinc-500 font-bold tracking-wider">MXN</span>
                </div>
              </div>
              <div className="w-14 h-14 bg-white/10 rounded-2xl flex items-center justify-center border border-white/10">
                <Wallet size={26} className="text-white" strokeWidth={2.5} />
              </div>
            </div>
          </div>

          {/* Cuadrículas Agrupadas de Cuentas Contables */}
          {financeGroups.map(group => {
            const groupAccounts = sortAccounts(shownAccounts).filter(a => a.group_type === group.type);
            const total = groupAccounts.reduce((sum, curr) => sum + convertToMXN(curr.balance, curr.currency), 0);
            const IconComponent = group.icon;
            // En Comisiones, cada plataforma tiene su cuadro con la comisión del periodo; su cuenta de Finanzas va dentro de él
            const platformCards = group.type === 'COMISIONES'
              ? (['booking', 'airbnb', 'expedia'] as const).map(key => ({ key, account: groupAccounts.find(a => a.name.toUpperCase().includes(key.toUpperCase())) }))
              : [];
            const plainAccounts = groupAccounts.filter(a => !platformCards.some(c => c.account?.id === a.id));

            return (
              <div key={group.type} className="bg-white border border-zinc-200/85 rounded-[32px] p-6 shadow-[0_2px_12px_rgba(0,0,0,0.02)]">
                {/* Header */}
                <div className="flex items-center justify-between mb-5 select-none">
                  <div className="flex items-center gap-3">
                    <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${group.bg} ${group.iconColor}`}>
                      <IconComponent size={20} strokeWidth={2.5} />
                    </div>
                    <div>
                      <h3 className="text-[16px] font-extrabold text-zinc-950 tracking-tight">{group.title}</h3>
                      <p className="text-[10px] text-zinc-400 font-extrabold uppercase tracking-widest mt-0.5">Grupo Contable</p>
                    </div>
                  </div>
                  <div className="text-right">
                    <p className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest mb-0.5">TOTAL</p>
                    <p className={`text-[17px] font-black tracking-tight ${group.color}`}>
                      ${Math.round(total).toLocaleString('es-MX', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}
                    </p>
                  </div>
                </div>

                {/* Grid of Accounts (2 columns on mobile, 3 columns on tablet/desktop) */}
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-3.5 gap-y-3.5">
                  {platformCards.map(({ key, account }) => (
                    <div
                      key={key}
                      onClick={() => {
                        setSelectedOta(key);
                        setShowOtaModal(true);
                      }}
                      className="bg-app border border-zinc-200/50 rounded-2xl p-3.5 hover:bg-white hover:border-zinc-300 hover:shadow-sm transition-all cursor-pointer group active:scale-[0.98] flex flex-col justify-between min-h-[90px]"
                    >
                      <span className="text-[10px] font-extrabold text-zinc-500 uppercase tracking-wide leading-tight mb-1.5 block group-hover:text-zinc-700 transition-colors">
                        Comisión {OTA_INFO[key].name}
                      </span>
                      <div className="flex flex-col">
                        <div className="flex items-baseline gap-0.5 min-w-0">
                          <span className="text-[10px] text-rose-600 font-bold">-$</span>
                          <span className="text-[15px] font-black text-rose-600 tracking-tight leading-none">
                            {otaAnalytics[key].totalComision.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </span>
                          <span className="text-[10px] text-zinc-500 font-extrabold uppercase ml-0.5">MXN</span>
                        </div>
                        <span className="text-[10px] font-bold text-zinc-400 leading-none mt-1.5">
                          {otaAnalytics[key].filteredCount} res. • {otaPeriodShort[otaPeriodFilter]}
                        </span>
                        {account && (
                          <span className="text-[10px] font-bold text-zinc-400/90 leading-none mt-1.5 pt-1 border-t border-dashed border-zinc-200">
                            Saldo cuenta ${Math.round(account.balance).toLocaleString('es-MX')}
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                  {groupAccounts.length === 0 && platformCards.length === 0 ? (
                    <div 
                      onClick={() => {
                        setNewAccountGroup(group.type);
                      }}
                      className="bg-zinc-50/50 border border-dashed border-zinc-200 hover:border-zinc-300 hover:bg-zinc-50/80 rounded-2xl p-4 flex flex-col items-center justify-center min-h-[90px] text-center hover:shadow-sm transition-all cursor-pointer group active:scale-[0.98] col-span-2 sm:col-span-3 select-none"
                    >
                      <Plus size={16} className="text-zinc-500 group-hover:text-zinc-700 transition-colors mb-1.5 animate-pulse" />
                      <span className="text-[10px] font-extrabold text-zinc-500 group-hover:text-zinc-700 transition-colors uppercase tracking-wider leading-none">
                        Añadir Cuenta
                      </span>
                      <span className="text-[10px] text-zinc-400 mt-1 font-bold">Crea tu primera cuenta en {group.title}</span>
                    </div>
                  ) : (
                    plainAccounts.map(acc => (
                      <div 
                        key={acc.id} 
                        onClick={() => {
                          setFilterAccountId(acc.id);
                          setActiveTab('registro');
                        }}
                        className="bg-app border border-zinc-200/50 rounded-2xl p-3.5 hover:bg-white hover:border-zinc-300 hover:shadow-sm transition-all cursor-pointer group active:scale-[0.98] flex flex-col justify-between min-h-[90px]"
                      >
                        <span className="text-[10px] font-extrabold text-zinc-500 uppercase tracking-wide truncate mb-1.5 block group-hover:text-zinc-700 transition-colors">
                          {acc.name}
                        </span>
                        <div className="flex flex-col">
                          <div className="flex items-baseline gap-0.5 min-w-0">
                            <span className="text-[10px] text-zinc-400 font-bold">$</span>
                            <span className="text-[15px] font-black text-zinc-900 tracking-tight leading-none">
                              {Math.round(acc.balance).toLocaleString('es-MX', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}
                            </span>
                            <span className="text-[10px] text-zinc-500 font-extrabold uppercase ml-0.5">{acc.currency}</span>
                          </div>
                          {(heldMap.get(acc.id) || 0) > 0 && (
                            <span className="text-[10px] font-bold text-zinc-400 leading-tight mt-1.5">
                              Por conciliar ${Math.round(heldMap.get(acc.id) || 0).toLocaleString('es-MX')}
                            </span>
                          )}
                          {acc.currency !== 'MXN' && (
                            <span className="text-[10px] font-bold text-zinc-400/90 leading-none mt-1.5 pt-1 border-t border-dashed border-zinc-200">
                              ≈${Math.round(convertToMXN(acc.balance, acc.currency)).toLocaleString('es-MX', { maximumFractionDigits: 0 })}
                            </span>
                          )}
                        </div>
                      </div>
                    ))
                  )}

                </div>

              </div>
            );
          })}

          {/* Mantenimiento Contable */}
          <div className="bg-rose-50/30 border border-rose-200/50 rounded-[32px] p-6 shadow-sm mt-4">
            <div className="flex items-start gap-4">
              <div className="w-12 h-12 bg-rose-50 rounded-2xl flex items-center justify-center shrink-0 border border-rose-100">
                <Trash2 className="text-rose-600" size={22} strokeWidth={2.5} />
              </div>
              <div className="flex-1 space-y-1">
                <h4 className="text-[15px] font-bold text-zinc-900">Mantenimiento Contable</h4>
                <p className="text-[12px] text-zinc-500 leading-relaxed">
                  Limpia el historial de movimientos y restablece a <span className="font-bold text-rose-600">MX$0</span> el saldo de la cuenta que elijas, o de todas. Esta acción es definitiva y no afectará a las reservas ni al inventario físico.
                </p>
                <div className="pt-3">
                  <button
                    onClick={() => {
                      setResetConfirmText('');
                      setResetAccountId('');
                      setShowResetModal(true);
                    }}
                    className="px-4 py-2.5 bg-rose-600 hover:bg-rose-700 active:scale-95 text-white font-extrabold text-[12px] uppercase tracking-wider rounded-xl transition-all shadow-sm flex items-center gap-1.5 cursor-pointer"
                  >
                    Restablecer Finanzas a Cero
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : activeTab === 'registro' ? (
        // VISTA REGISTRO (Movimientos)
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row gap-3">
            <div className="flex-1 flex bg-white border border-zinc-200 p-1 rounded-xl shadow-sm">
              {[
                { id: 'todo', label: 'Todo' },
                { id: 'mes', label: 'Mes' },
                { id: 'semana', label: 'Semana' },
                { id: 'hoy', label: 'Hoy' },
              ].map(f => (
                <button 
                  key={f.id}
                  onClick={() => setFilterType(f.id as any)}
                  className={`flex-1 py-1.5 text-[12px] font-bold rounded-lg transition-all ${filterType === f.id ? 'bg-zinc-900 text-white shadow-sm' : 'text-zinc-500'}`}
                >
                  {f.label}
                </button>
              ))}
            </div>
            
            <div className="flex flex-col gap-2 w-full sm:flex-1 sm:flex-row sm:items-center">
              <DateRangeFields from={startDate} to={endDate} onFrom={setStartDate} onTo={setEndDate} />
              {(startDate || endDate) && (
                <button
                  onClick={() => { setStartDate(''); setEndDate(''); }}
                  className="w-full sm:w-auto text-[10px] font-black text-rose-500 hover:text-rose-600 px-2.5 py-2 rounded-lg bg-rose-50 border border-rose-100 hover:bg-rose-100 transition-colors text-center shrink-0"
                >
                  LIMPIAR FILTRO
                </button>
              )}
            </div>
          </div>

          {/* Barra de Búsqueda Premium */}
          <SearchBox value={searchQuery} onChange={setSearchQuery} placeholder="Buscar por concepto, descripción o monto" />

          {filterAccountId && filterAccountId !== 'todo' && (
            <div className="flex items-center gap-1.5 px-0.5 animate-in slide-in-from-top-2 duration-200">
              <span className="text-[10px] font-black text-zinc-400 uppercase tracking-widest">Filtro Activo:</span>
              <div className="inline-flex items-center gap-1.5 px-3 py-1 bg-zinc-950 text-white rounded-full text-[10px] font-extrabold shadow-sm">
                <span>Cuenta: {accounts.find(a => a.id === filterAccountId)?.name || 'Cargando...'}</span>
                <button 
                  onClick={() => setFilterAccountId('todo')}
                  className="hover:text-rose-400 p-0.5 rounded-full hover:bg-white/10 transition-colors cursor-pointer select-none"
                  title="Limpiar filtro"
                >
                  <X size={10} strokeWidth={3} />
                </button>
              </div>
            </div>
          )}

          <div className="bg-white border border-zinc-200/80 rounded-2xl shadow-[0_2px_8px_rgba(0,0,0,0.03)] flex flex-col divide-y divide-zinc-100 overflow-hidden">
            {filteredRecords.length === 0 ? (
              <div className="p-8 text-center text-zinc-400 text-[13px] font-medium">No hay movimientos registrados.</div>
            ) : (
              shownRecords.map(record => {
                const isPendingSync = record.description?.includes('[Pending Sync: B24]');
                const isSynced = record.description?.includes('[Synced: B24]');
                const pendingBank = toReconcile(record);
                const reconciled = isReconciled(record.description);

                return (
                  <div 
                    key={record.id} 
                    onClick={() => {
                      setEditingRecord(record);
                      setFormType(record.type);
                      setFormAmount(record.amount.toString());
                      setFormCategory(record.category);
                      
                      const envelopeMatch = record.description?.match(/^(S\d{2})\b/);
                      if (envelopeMatch && envelopeMatch[1]) {
                        setFormEnvelope(envelopeMatch[1]);
                        const cleanDesc = record.description.replace(/^(S\d{2})\s*[-:]*\s*/, '');
                        setFormDescription(cleanDescription(cleanDesc));
                      } else {
                        setFormEnvelope('');
                        setFormDescription(cleanDescription(record.description || ''));
                      }
                      
                      setFormAccountId(record.account_id || '');
                      setFormDate(record.date);
                      setShowMoveModal(true);
                    }}
                    className="p-4 flex items-center justify-between hover:bg-zinc-50 transition-colors cursor-pointer"
                  >
                    <div className="flex items-center gap-3.5">
                      <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border ${
                        record.type === 'ingreso' ? 'bg-emerald-50 text-emerald-600 border-emerald-100' : 'bg-rose-50 text-rose-600 border-rose-100'
                      }`}>
                        {record.type === 'ingreso' ? <ArrowDownLeft size={18} strokeWidth={2.5} /> : <ArrowUpRight size={18} strokeWidth={2.5} />}
                      </div>
                      <div>
                        <div className="flex items-center flex-wrap gap-1.5 mb-0.5">
                          <span className="text-[15px] font-semibold text-zinc-900 leading-tight capitalize">
                            {record.category}
                          </span>
                          {isPendingSync && (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-amber-50 text-amber-700 border border-amber-200/60 uppercase tracking-wider animate-pulse">
                              Pendiente B24
                            </span>
                          )}
                          {isSynced && (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-emerald-50 text-emerald-700 border border-emerald-200/60 uppercase tracking-wider">
                              Sincronizado
                            </span>
                          )}
                          {pendingBank && (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-zinc-100 text-zinc-500 border border-zinc-200 uppercase tracking-wider">
                              Por conciliar
                            </span>
                          )}
                          {reconciled && (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-emerald-50 text-emerald-700 border border-emerald-200/60 uppercase tracking-wider">
                              Conciliado
                            </span>
                          )}
                        </div>
                        <span className="text-[12px] font-medium text-zinc-500 line-clamp-1 max-w-[200px]">
                          {record.accounts?.name || 'Desconocido'} • {cleanDescription(record.description, record.accounts?.name, record.payment_method)}
                        </span>
                      </div>
                    </div>
                    
                    <div className={`flex gap-3 ${pendingBank ? 'flex-col items-end gap-1.5' : 'items-center'}`}>
                      <div className="flex flex-col items-end">
                        <span className={`text-[15px] font-bold whitespace-nowrap ${pendingBank ? 'text-zinc-400' : record.type === 'ingreso' ? 'text-emerald-600' : 'text-zinc-900'}`}>
                          {record.type === 'ingreso' ? '+' : '-'}{formatMoney(record.amount, currencyOf(record.account_id))}
                        </span>
                        <span className="text-[11px] text-zinc-400 font-medium">
                          {format(new Date((record.date || '').substring(0, 10) + 'T12:00:00Z'), 'd MMM', { locale: es })}
                        </span>
                      </div>
                      
                      {pendingBank && (
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            setReconcileRecord(record);
                            setReconcileAmount('');
                            setReconcileGross(String(record.amount));
                            setReconcileFee('');
                          }}
                          className="px-3 py-1.5 bg-zinc-900 hover:bg-zinc-800 active:scale-95 text-white font-extrabold text-[10px] uppercase tracking-wider rounded-xl transition-all shadow-sm cursor-pointer shrink-0 whitespace-nowrap"
                        >
                          Conciliar banco
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
            {recordsEnd}
          </div>
        </div>
      ) : null}

      {/* DETALLE DE COMISIONES DE UNA PLATAFORMA */}
      {showOtaModal && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-zinc-900/60 p-3 sm:p-4 animate-in fade-in duration-200">
          <div className="bg-white w-full max-w-4xl rounded-[28px] shadow-2xl border border-zinc-100 flex flex-col max-h-[90vh] overflow-hidden animate-in zoom-in-95 duration-200">
            {/* Header */}
            <div className="p-4 sm:p-5 border-b border-zinc-100 flex items-center justify-between bg-zinc-50/80 shrink-0">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-amber-400 text-zinc-950 font-black flex items-center justify-center text-sm shadow-sm">
                  %
                </div>
                <div>
                  <h3 className="text-base font-extrabold text-zinc-900 leading-tight">
                    Liquidación de Comisiones {OTA_INFO[selectedOta].name}
                  </h3>
                  <p className="text-[11px] text-zinc-500 font-medium">
                    {OTA_INFO[selectedOta].invoice} • {otaPeriodLabels[otaPeriodFilter] || 'Este Mes'}
                  </p>
                </div>
              </div>
              <button 
                onClick={() => closeOtaModal()}
                className="w-8 h-8 rounded-full bg-zinc-200/70 hover:bg-zinc-200 text-zinc-600 flex items-center justify-center cursor-pointer transition-colors"
              >
                <X size={16} />
              </button>
            </div>

            {/* Content */}
            <div className="p-4 sm:p-6 overflow-y-auto space-y-4 flex-1">
              {(() => {
                const currentOtaData = otaAnalytics[selectedOta];
                const info = OTA_INFO[selectedOta];
                const otaTitle = info.name;
                const isAirbnb = selectedOta === 'airbnb';
                const estimated = currentOtaData.items.filter(r => r.metrics.source === 'estimada').length;
                const missing = currentOtaData.items.filter(r => r.metrics.source === 'sin dato').length;
                const fmtOtaMoney = (val: number) => (Number(val) || 0).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

                return (
                  <div className="space-y-4">
                    {/* KPIs */}
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                      <div className="bg-amber-50/40 border border-amber-200/70 rounded-2xl p-3.5 space-y-0.5">
                        <span className="text-[10px] font-extrabold uppercase tracking-wider text-rose-700">{selectedOta === 'expedia' ? 'Comisión por Liquidar' : 'Comisión del periodo'}</span>
                        <p className="text-xl sm:text-2xl font-black text-rose-600 tracking-tight">
                          -${fmtOtaMoney(currentOtaData.totalComision)}
                          <span className="text-[10px] text-rose-400 ml-1 font-bold">MXN</span>
                        </p>
                        <p className="text-[10px] text-zinc-500 font-medium">{info.formula}</p>
                      </div>

                      <div className="bg-zinc-50 border border-zinc-200/80 rounded-2xl p-3.5 space-y-0.5">
                        <span className="text-[10px] font-extrabold uppercase tracking-wider text-zinc-500">Total Reservado (Bruto)</span>
                        <p className="text-xl sm:text-2xl font-black text-zinc-900 tracking-tight">
                          ${fmtOtaMoney(currentOtaData.totalBruto)}
                          <span className="text-[10px] text-zinc-400 ml-1 font-bold">MXN</span>
                        </p>
                        <p className="text-[10px] text-zinc-500 font-medium">{currentOtaData.filteredCount} {currentOtaData.filteredCount === 1 ? 'reserva' : 'reservas'} • {currentOtaData.totalNoches} {currentOtaData.totalNoches === 1 ? 'noche' : 'noches'}</p>
                      </div>

                      <div className="bg-emerald-50/40 border border-emerald-200/70 rounded-2xl p-3.5 space-y-0.5 col-span-2 sm:col-span-1">
                        <span className="text-[10px] font-extrabold uppercase tracking-wider text-emerald-700">Ingreso Neto Hotel</span>
                        <p className="text-xl sm:text-2xl font-black text-emerald-600 tracking-tight">
                          +${fmtOtaMoney(currentOtaData.totalNeto)}
                          <span className="text-[10px] text-emerald-500 ml-1 font-bold">MXN</span>
                        </p>
                        <p className="text-[10px] text-zinc-500 font-medium">{info.netFormula}</p>
                      </div>
                    </div>

                    {(estimated > 0 || missing > 0 || currentOtaData.manualCount > 0) && (
                      <p className="text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">
                        {estimated > 0 && `${estimated} sin comisión en Beds24: se estima. `}
                        {missing > 0 && `${missing} sin comisión en Beds24: no suman. `}
                        {currentOtaData.manualCount > 0 && `${currentOtaData.manualCount} anotada(s) a mano como PAGADO A/B: no se incluyen, igual que en Analytics.`}
                      </p>
                    )}

                    {/* Filtros y CSV */}
                    <div className="bg-zinc-50/80 border border-zinc-200/80 rounded-2xl p-3 space-y-2.5">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex bg-white border border-zinc-200 p-0.5 rounded-xl gap-0.5 flex-wrap shadow-xs">
                          {[
                            { id: 'historico', label: 'Todo' },
                            { id: 'mes_actual', label: 'Este Mes' },
                            { id: 'mes_anterior', label: 'Mes Ant.' },
                            { id: 'este_ano', label: 'Este Año' },
                          ].map(f => (
                            <button
                              key={f.id}
                              onClick={() => setOtaPeriodFilter(f.id as any)}
                              className={`px-2.5 py-1 text-[11px] font-bold rounded-lg transition-all cursor-pointer ${
                                otaPeriodFilter === f.id
                                  ? 'bg-zinc-900 text-white shadow-xs'
                                  : 'text-zinc-600 hover:text-zinc-900'
                              }`}
                            >
                              {f.label}
                            </button>
                          ))}
                        </div>

                        <button
                          onClick={() => exportOtaToCSV(otaTitle, currentOtaData.items)}
                          className="px-3 py-1 bg-white hover:bg-zinc-100 text-zinc-800 font-bold text-[11px] rounded-xl flex items-center gap-1.5 border border-zinc-200 shadow-xs transition-all cursor-pointer"
                        >
                          <Download size={13} />
                          <span>Descargar CSV</span>
                        </button>
                      </div>

                      {/* Buscador */}
                      <SearchBox value={otaSearchQuery} onChange={setOtaSearchQuery} placeholder="Buscar huésped, reserva o habitación" />
                    </div>

                    {/* Desglose de Reservas */}
                    <div className="space-y-2">
                      <div className="flex items-center justify-between px-1">
                        <span className="text-[11px] font-extrabold text-zinc-700 uppercase tracking-wider">
                          Reservas {otaTitle} ({currentOtaData.filteredCount})
                        </span>
                        <span className="text-[11px] font-extrabold text-rose-600">
                          Total Comisiones: -${fmtOtaMoney(currentOtaData.totalComision)} MXN
                        </span>
                      </div>

                      {currentOtaData.items.length === 0 ? (
                        <div className="bg-zinc-50 border border-zinc-200 rounded-2xl p-6 text-center space-y-1">
                          <p className="font-extrabold text-zinc-700 text-xs">No hay reservas para este periodo</p>
                          <p className="text-[11px] text-zinc-400">Prueba cambiando el selector de fecha.</p>
                        </div>
                      ) : (
                        <div className="space-y-2 max-h-[380px] overflow-y-auto pr-1">
                          {currentOtaData.items.map((r: any) => {
                            const inDateStr = r.check_in ? format(new Date(r.check_in + 'T12:00:00Z'), 'dd MMM', { locale: es }) : 'N/A';
                            const outDateStr = r.check_out ? format(new Date(r.check_out + 'T12:00:00Z'), 'dd MMM', { locale: es }) : 'N/A';

                            return (
                              <div
                                key={r.id}
                                className="bg-zinc-50/70 border border-zinc-200/80 rounded-xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                              >
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span className="font-bold text-zinc-900 truncate">
                                      {r.guest_name || 'Huésped'}
                                    </span>
                                    <span className="text-[10px] font-mono text-zinc-400">
                                      #{r.beds24_book_id || r.id}
                                    </span>
                                    <span className="text-[10px] font-black px-1.5 rounded bg-amber-100/70 text-amber-800 border border-amber-200">
                                      {r.room_name || 'Habitación'}
                                    </span>
                                  </div>
                                  <p className="text-[11px] text-zinc-500 font-medium mt-0.5">
                                    {inDateStr} → {outDateStr} ({r.noches} {r.noches === 1 ? 'noche' : 'noches'})
                                  </p>
                                  {selectedOta === 'booking' && (
                                    <p className="text-[10px] text-zinc-400 font-medium mt-0.5">
                                      Sin IVA: comisión ${fmtOtaMoney(r.metrics.breakdown.bookingBaseCommission)} + pagos ${fmtOtaMoney(r.metrics.breakdown.cardProcessing)}
                                    </p>
                                  )}
                                </div>

                                <div className="flex items-center gap-3 self-end sm:self-center shrink-0">
                                  <div className="text-right">
                                    <p className="text-[10px] text-zinc-400 font-bold uppercase">{isAirbnb ? 'Total' : 'Tarifa Base'}</p>
                                    <p className="font-bold text-zinc-800">
                                      ${fmtOtaMoney(isAirbnb ? r.metrics.totalBruto : r.metrics.roomBase)}
                                    </p>
                                  </div>
                                  <div className="text-right bg-rose-50/80 border border-rose-100 px-2.5 py-1 rounded-lg">
                                    <p className="text-[10px] text-rose-700 font-extrabold uppercase">
                                      {r.metrics.source === 'estimada' ? 'Estimada' : r.metrics.source === 'sin dato' ? 'Sin dato' : isAirbnb ? 'Comisión' : 'Comisión c/IVA'}
                                    </p>
                                    <p className="font-black text-rose-600">
                                      -${fmtOtaMoney(r.metrics.commission)}
                                    </p>
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })()}
            </div>

            {/* Footer */}
            <div className="p-3.5 sm:p-4 border-t border-zinc-100 bg-zinc-50 flex justify-end gap-2 shrink-0">
              {(() => {
                const account = accounts.find(a => a.group_type === 'COMISIONES' && a.name.toUpperCase().includes(selectedOta.toUpperCase()));
                return account && (
                  <button
                    onClick={() => {
                      closeOtaModal();
                      setFilterAccountId(account.id);
                      setActiveTab('registro');
                    }}
                    className="mr-auto px-3 py-2 bg-white hover:bg-zinc-100 text-zinc-800 font-bold text-xs rounded-xl border border-zinc-200 transition-all cursor-pointer"
                  >
                    Ver movimientos de la cuenta
                  </button>
                );
              })()}
              <button
                onClick={() => closeOtaModal()}
                className="px-4 py-2 bg-zinc-900 hover:bg-zinc-800 text-white font-extrabold text-xs rounded-xl transition-all cursor-pointer"
              >
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Modal Nuevo Movimiento */}
      {showMoveModal && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-zinc-900/40 p-4">
          <div className="bg-white w-full max-w-md rounded-[32px] p-6 shadow-2xl animate-in zoom-in-95 duration-300 max-h-[90vh] overflow-y-auto pb-8 flex flex-col">
            <div className="flex justify-between items-center mb-5 shrink-0">
              <h3 className="text-xl font-bold text-zinc-900">
                {editingRecord ? 'Editar Movimiento' : 'Registrar Movimiento'}
              </h3>
              <button onClick={() => setShowMoveModal(false)} className="p-2 bg-zinc-100 rounded-full text-zinc-500 cursor-pointer">
                <X size={18} />
              </button>
            </div>
            
            <form onSubmit={handleSaveMovement} className="space-y-5">
              {/* Tabs Tipo */}
              <div className="flex bg-zinc-100 p-1 rounded-xl">
                <button
                  type="button"
                  onClick={() => {
                    setFormType('gasto');
                    if (!editingRecord) setFormCategory('Proveedores');
                  }}
                  className={`flex-1 py-2 text-[14px] font-bold rounded-lg transition-all ${formType === 'gasto' ? 'bg-white text-rose-600 shadow-sm' : 'text-zinc-500'}`}
                >
                  Salida (Gasto)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setFormType('ingreso');
                    if (!editingRecord) setFormCategory('Reserva Directa');
                  }}
                  className={`flex-1 py-2 text-[14px] font-bold rounded-lg transition-all ${formType === 'ingreso' ? 'bg-white text-emerald-600 shadow-sm' : 'text-zinc-500'}`}
                >
                  Entrada (Ingreso)
                </button>
              </div>

              {/* MONTO DE LA TRANSACCIÓN */}
              <div>
                <label className="block text-[10px] font-extrabold text-zinc-400 uppercase tracking-widest mb-1.5">Monto de la Transacción</label>
                <input 
                  type="text" required
                  value={formAmount} onChange={e => setFormAmount(e.target.value)}
                  className="w-full text-3xl font-bold bg-zinc-50 border border-zinc-200 rounded-2xl px-4 py-3 outline-none focus:ring-2 focus:ring-zinc-900/10 focus:border-zinc-400 transition-all placeholder:text-zinc-300 text-base font-bold text-zinc-900"
                  placeholder="0.00 o =2500-150"
                />
                
                {/* REAL-TIME PREVIEW FOR FORM AMOUNT & CALCULATOR */}
                {(() => {
                  const evalAmount = evaluateMath(formAmount);
                  const selectedAcc = shownAccounts.find(a => a.id === formAccountId);
                  if (formAmount && evalAmount > 0 && selectedAcc) {
                    return (
                      <div className="mt-3 p-3.5 bg-zinc-50 border border-zinc-200 rounded-2xl space-y-2 animate-in slide-in-from-top-2 duration-300">
                        <p className="font-extrabold text-zinc-500 uppercase tracking-widest text-[10px]">Calculadora Proyectada</p>
                        <div className="flex items-center justify-between">
                          <span className="text-[10px] font-bold text-zinc-400 uppercase">Monto Evaluado:</span>
                          <span className="font-black text-[13px] text-zinc-800">${Math.round(evalAmount).toLocaleString('es-MX')} {selectedAcc.currency}</span>
                        </div>
                        <div className={`p-2.5 rounded-xl border text-center ${
                          formType === 'ingreso' 
                            ? 'bg-emerald-50/40 border-emerald-100' 
                            : 'bg-rose-50/40 border-rose-100'
                        }`}>
                          <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-wider block mb-1">Nuevo Balance Estimado</span>
                          <span className={`font-black text-[15px] tracking-tight block ${
                            formType === 'ingreso' ? 'text-emerald-600' : 'text-rose-600'
                          }`}>
                            ${Math.round(formType === 'ingreso' 
                              ? selectedAcc.balance + evalAmount 
                              : selectedAcc.balance - evalAmount
                            ).toLocaleString('es-MX', { minimumFractionDigits: 0, maximumFractionDigits: 0 })} {selectedAcc.currency}
                          </span>
                          <span className={`text-[10px] font-bold block mt-0.5 ${
                            formType === 'ingreso' ? 'text-emerald-500/80' : 'text-rose-500/80'
                          }`}>
                            {formType === 'ingreso' ? '+' : '-'}${Math.round(evalAmount).toLocaleString('es-MX')} {selectedAcc.currency}
                          </span>
                        </div>
                      </div>
                    );
                  }
                  return null;
                })()}
              </div>

              {/* 1. SELECCIONAR CUENTA (MANDATORIO) */}
              <div>
                <label className="block text-[10px] font-extrabold text-zinc-400 uppercase tracking-widest mb-1.5">¿De/Para qué Cuenta?</label>
                <select 
                  required
                  value={formAccountId} onChange={e => setFormAccountId(e.target.value)}
                  className="w-full bg-zinc-50 border border-zinc-200 rounded-xl px-4 py-3 outline-none font-bold text-base focus:ring-2 focus:ring-zinc-900/10 text-zinc-900 cursor-pointer"
                >
                  <option value="" disabled>Selecciona una Cuenta...</option>
                  {sortAccounts(accounts).map(acc => (
                    <option key={acc.id} value={acc.id}>{acc.name} ({acc.group_type})</option>
                  ))}
                </select>
              </div>

              {/* DETALLES DE CUENTA DINÁMICOS */}
              {(() => {
                const selectedAcc = shownAccounts.find(a => a.id === formAccountId);
                if (!selectedAcc) return null;
                return (
                  <div className="space-y-4 animate-in fade-in duration-300">
                    {/* MONTO DISPONIBLE CARD */}
                    <div className="bg-gradient-to-br from-zinc-50 to-zinc-100/50 border border-zinc-200/60 rounded-2xl p-4 text-center shadow-sm">
                      <p className="text-[10px] font-extrabold text-zinc-400 uppercase tracking-widest mb-1">Monto Disponible en Cuenta</p>
                      <p className="text-3xl font-black text-zinc-900 tracking-tight">
                        ${Math.round(selectedAcc.balance).toLocaleString('es-MX')} <span className="text-xs text-zinc-400 font-bold">{selectedAcc.currency || 'MXN'}</span>
                      </p>
                      {(heldMap.get(selectedAcc.id) || 0) > 0 && (
                        <p className="text-[10px] font-bold text-zinc-400 mt-1">Sin contar ${Math.round(heldMap.get(selectedAcc.id) || 0).toLocaleString('es-MX')} por conciliar</p>
                      )}
                    </div>
                  </div>
                );
              })()}

              {/* CONCEPTO / CATEGORÍA */}
              <div>
                <label className="block text-[10px] font-extrabold text-zinc-400 uppercase tracking-widest mb-1.5">Concepto / Categoría</label>
                <select 
                  value={formCategory} onChange={e => setFormCategory(e.target.value)}
                  className="w-full bg-zinc-50 border border-zinc-200 rounded-xl px-4 py-3 outline-none font-bold text-base focus:ring-2 focus:ring-zinc-900/10 text-zinc-900 cursor-pointer"
                >
                  {formType === 'gasto' ? (
                    <>
                      <option>Proveedores</option>
                      <option value="Obra">Obra / Inversión (no resta a la utilidad)</option>
                      <option>Nomina Fiscal</option>
                      <option>Nomina No Fiscal</option>
                      <option>Préstamos</option>
                      <option>Impuestos</option>
                      <option>Servicios (Luz, Agua, Internet, etc)</option>
                      <option>Suministros</option>
                      <option>Mantenimiento</option>
                      <option>Comisiones</option>
                      <option>Personal</option>
                      <option>Tarjeta de Crédito</option>
                      <option value="Traspaso">Traspaso a cuenta propia (no es gasto)</option>
                      <option value="Transferencia">Transferencia a terceros (sí es gasto)</option>
                      <option>Ajuste</option>
                      <option>Otros</option>
                    </>
                  ) : (
                    <>
                      <option>Reserva Directa</option>
                      <option>Walk In</option>
                      <option>Check In</option>
                      <option>Ingreso Extra</option>
                      <option>Booking</option>
                      <option>Airbnb</option>
                      <option>Ajuste</option>
                      <option>Transferencia</option>
                      <option value="Traspaso">Traspaso desde cuenta propia</option>
                      <option>Otros</option>
                    </>
                  )}
                </select>
                {formType === 'gasto' && formCategory === 'Traspaso' && (
                  <p className="text-[11px] text-zinc-500 font-bold mt-1.5">
                    Dinero que sigue siendo tuyo, aunque la cuenta de destino no esté registrada en la app. No cuenta como egreso en Analytics.
                  </p>
                )}
              </div>

              {/* DESCRIPCIÓN (EXPANDIBLE / MULTILÍNEA) */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-[10px] font-extrabold text-zinc-400 uppercase tracking-widest">Descripción (Opcional)</label>
                  <span className="text-[10px] text-zinc-400 font-bold tracking-wider uppercase">
                    {formDescription.length > 0 ? `${formDescription.length} car.` : 'Multilínea'}
                  </span>
                </div>
                <textarea 
                  rows={3}
                  value={formDescription} 
                  onChange={e => setFormDescription(e.target.value)}
                  onInput={(e) => {
                    const target = e.target as HTMLTextAreaElement;
                    target.style.height = 'auto';
                    target.style.height = `${Math.min(Math.max(target.scrollHeight, 84), 220)}px`;
                  }}
                  className="w-full bg-zinc-50 border border-zinc-200 rounded-xl px-4 py-3 outline-none text-base focus:ring-2 focus:ring-zinc-900/10 focus:border-zinc-400 focus:bg-white text-zinc-900 font-bold transition-all placeholder:text-zinc-400 placeholder:font-normal leading-relaxed resize-y min-h-[84px] max-h-[240px]"
                  placeholder="Ej. S47 (USD$4,500) S48 (USD$5,171), Traspaso, Pago a proveedor..."
                />
              </div>

              {/* SELECT ENVELOPE FOR CASH ACCOUNT */}
              {(() => {
                const selectedAcc = accounts.find(a => a.id === formAccountId);
                const isCash = selectedAcc?.group_type === 'EFECTIVO';
                if (!isCash) return null;
                return (
                  <div className="animate-in fade-in duration-300">
                    <label className="block text-[10px] font-extrabold text-zinc-400 uppercase tracking-widest mb-1.5">Número de Sobre (Efectivo)</label>
                    <select
                      value={formEnvelope}
                      onChange={e => setFormEnvelope(e.target.value)}
                      className="w-full bg-zinc-50 border border-zinc-200 rounded-xl px-4 py-3 outline-none font-bold text-base focus:ring-2 focus:ring-zinc-900/10 text-zinc-900 cursor-pointer"
                    >
                      <option value="">Ninguno / No aplica</option>
                      {ENVELOPES.map(env => (
                        <option key={env} value={env}>{env}</option>
                      ))}
                    </select>
                  </div>
                );
              })()}

              {/* FECHA */}
              <div>
                <label className="block text-[10px] font-extrabold text-zinc-400 uppercase tracking-widest mb-1.5">Fecha</label>
                {editingRecord ? (
                  <input 
                    type="date" required
                    value={formDate} onChange={e => setFormDate(e.target.value)}
                    className="w-full text-base font-bold bg-zinc-50 border border-zinc-200 rounded-2xl px-4 py-3 outline-none focus:ring-2 focus:ring-zinc-900/10 transition-all text-zinc-900"
                  />
                ) : (
                  <div className="w-full text-base font-bold bg-zinc-100 border border-zinc-200 rounded-2xl px-4 py-3 text-zinc-500 select-none">
                    {format(new Date(), 'dd/MM/yyyy')} (Fijo en el día del registro)
                  </div>
                )}
              </div>

              {/* ÚLTIMOS MOVIMIENTOS DINÁMICOS DE LA CUENTA */}
              {(() => {
                const selectedAcc = accounts.find(a => a.id === formAccountId);
                if (!selectedAcc) return null;
                const accRecords = records.filter(r => r.account_id === selectedAcc.id);
                return (
                  <div className="pt-2 animate-in fade-in duration-300">
                    <p className="text-[10px] font-extrabold text-zinc-400 uppercase tracking-widest mb-2.5">Últimos movimientos de la cuenta</p>
                    <div className="space-y-1.5 max-h-[110px] overflow-y-auto pr-1">
                      {accRecords.length === 0 ? (
                        <p className="text-[11px] text-zinc-400 font-medium italic text-center py-2 bg-zinc-50/50 rounded-lg">Sin movimientos registrados en esta cuenta.</p>
                      ) : (
                        accRecords
                          .slice(0, 3)
                          .map(r => (
                            <div key={r.id} className="flex justify-between items-center bg-zinc-50 p-2.5 rounded-xl border border-zinc-100/50 text-[11px] hover:bg-zinc-100/50 transition-colors duration-200">
                              <div className="truncate pr-2">
                                <span className="font-bold text-zinc-900 block truncate capitalize">{r.category}</span>
                                <span className="text-[10px] text-zinc-500 font-medium block truncate">{cleanDescription(r.description) || 'Sin comentario'}</span>
                              </div>
                              <span className={`font-extrabold whitespace-nowrap ${r.type === 'ingreso' ? 'text-emerald-600' : 'text-zinc-700'}`}>
                                {r.type === 'ingreso' ? '+' : '-'}{formatMoney(r.amount, currencyOf(r.account_id))}
                              </span>
                            </div>
                          ))
                      )}
                    </div>
                  </div>
                );
              })()}

              {/* GUARDAR Y ACCIONES */}
              <div className="pt-2 flex gap-2">
                {editingRecord && (
                  <button 
                    type="button" 
                    onClick={handleDeleteMovement}
                    disabled={isSaving}
                    className="w-14 shrink-0 bg-rose-50 text-rose-600 hover:bg-rose-100 flex items-center justify-center rounded-xl transition-colors disabled:opacity-50 border border-rose-200 cursor-pointer"
                  >
                    <X size={20} strokeWidth={2.5} />
                  </button>
                )}
                <button 
                  type="submit" 
                  disabled={isSaving}
                  className="flex-1 py-4 bg-zinc-900 hover:bg-zinc-800 text-white font-bold rounded-xl transition-colors disabled:opacity-50 shadow-lg text-[15px] cursor-pointer flex items-center justify-center"
                >
                  {isSaving ? 'Guardando...' : (editingRecord ? 'Actualizar Movimiento' : 'Guardar Movimiento')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Premium de Restablecimiento Contable (Reset) */}
      {showResetModal && (
        <div className="fixed inset-0 z-[150] flex items-center justify-center bg-zinc-950/70 p-4 transition-all duration-300">
          <div className="bg-white w-full max-w-sm rounded-[32px] p-6 shadow-[0_24px_50px_-12px_rgba(0,0,0,0.25)] border border-red-100 animate-in zoom-in-95 duration-300 flex flex-col relative overflow-hidden text-zinc-900">
            {/* Warning outline top decorator */}
            <div className="absolute top-0 left-0 right-0 h-1.5 bg-gradient-to-r from-red-500 to-rose-600" />
            
            <div className="flex justify-between items-start mb-4">
              <div className="w-12 h-12 bg-red-50 rounded-2xl flex items-center justify-center border border-red-100 shrink-0">
                <Lock size={22} className="text-red-600" />
              </div>
              <button 
                onClick={() => {
                  setShowResetModal(false);
                  setResetConfirmText('');
                  setResetAccountId('');
                }}  
                className="p-2 bg-zinc-100 hover:bg-zinc-200 hover:rotate-90 hover:scale-105 active:scale-95 rounded-full text-zinc-500 transition-all duration-300 cursor-pointer animate-none"
              >
                <X size={16} />
              </button>
            </div>

            <div className="space-y-3">
              <h3 className="text-lg font-black text-zinc-900 tracking-tight leading-tight">
                Confirmación de Borrado Permanente
              </h3>
              <p className="text-[12px] text-zinc-500 leading-relaxed">
                {resetAccountId && resetAccountId !== 'ALL'
                  ? <>Estás a punto de borrar <strong>todos los movimientos de la cuenta {accounts.find(a => a.id === resetAccountId)?.name}</strong> y restablecer su saldo a <strong>$0</strong>. Las demás cuentas no se tocan.</>
                  : <>Estás a punto de vaciar <strong>todo el historial del Libro Contable</strong> y restablecer el saldo de <strong>todas</strong> las cuentas contables a <strong>$0 MXN</strong>.</>}
              </p>

              <div>
                <label className="block text-[10px] font-extrabold text-zinc-400 uppercase tracking-widest mb-2">
                  Cuenta a restablecer
                </label>
                <select
                  value={resetAccountId}
                  onChange={e => setResetAccountId(e.target.value)}
                  disabled={isResetting}
                  className="w-full bg-zinc-50 border border-zinc-200 rounded-xl px-3 py-2.5 outline-none text-[13px] font-bold text-zinc-900 cursor-pointer focus:ring-4 focus:ring-red-500/10 focus:border-red-500"
                >
                  <option value="">Elige una cuenta…</option>
                  {[...accounts].sort((a, b) => String(a.name).localeCompare(String(b.name))).map(a => (
                    <option key={a.id} value={a.id}>{a.name}</option>
                  ))}
                  <option value="ALL">⚠️ TODAS las cuentas (libro completo)</option>
                </select>
              </div>
              
              <div className="bg-red-50/50 border border-red-200 rounded-2xl p-3 text-[11px] text-red-700 leading-relaxed font-medium">
                ⚠️ **Esta acción es irreversible**. Se registrará un log de auditoría permanente de tu usuario. Las reservas de huéspedes y el inventario no serán alterados.
              </div>

              <div>
                <label className="block text-[10px] font-extrabold text-zinc-400 uppercase tracking-widest mb-2">
                  Escribe "RESET" para confirmar la acción
                </label>
                <input 
                  type="text"
                  placeholder="RESET"
                  autoFocus
                  value={resetConfirmText}
                  onChange={e => setResetConfirmText(e.target.value)}
                  className="w-full text-center font-black tracking-widest text-lg bg-zinc-50 border border-zinc-200 rounded-xl px-4 py-2.5 outline-none focus:ring-4 focus:ring-red-500/10 focus:border-red-500 focus:bg-white transition-all text-zinc-900 placeholder:text-zinc-300"
                />
              </div>

              <div className="grid grid-cols-2 gap-3 pt-2">
                <button 
                  onClick={() => {
                    setShowResetModal(false);
                    setResetConfirmText('');
                  }}
                  disabled={isResetting}
                  className="py-3 bg-zinc-100 hover:bg-zinc-200 text-zinc-700 font-bold rounded-xl transition-all duration-300 text-[13px] active:scale-[0.96] cursor-pointer"
                >
                  Cancelar
                </button>
                <button 
                  onClick={handleResetFinances}
                  disabled={isResetting || resetConfirmText !== 'RESET' || !resetAccountId}
                  className="py-3 bg-red-600 hover:bg-red-700 text-white font-bold rounded-xl transition-all duration-300 disabled:opacity-40 text-[13px] flex items-center justify-center gap-1.5 shadow-[0_4px_12px_rgba(220,38,38,0.25)] hover:shadow-[0_8px_20px_rgba(220,38,38,0.35)] active:scale-[0.96] cursor-pointer"
                >
                  {isResetting ? (
                    <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                  ) : (
                    <>
                      <Trash2 size={16} strokeWidth={2.5} />
                      {resetAccountId === 'ALL' || !resetAccountId ? 'Borrar Todo' : 'Borrar Cuenta'}
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal de Opciones de Exportación */}
      {showExportChoiceModal && (
        <ExportSheet title="Exportar movimientos" onPreview={() => setShowPreviewReportModal(true)} onDownload={downloadFinanceReport} onClose={() => setShowExportChoiceModal(false)} />
      )}

      {/* Conciliar el cobro con lo que llegó al banco */}
      {reconcileRecord && (
        <div className="fixed inset-0 z-[120] flex items-center justify-center bg-zinc-900/40 p-4">
          <div className="bg-white w-full max-w-md rounded-[32px] p-6 shadow-2xl animate-in zoom-in-95 duration-300">
            <h3 className="text-xl font-bold text-zinc-900">Conciliar con el banco</h3>
            <p className="text-[12px] font-bold text-zinc-500 mt-1 leading-snug">
              {reconcileRecord.accounts?.name || 'Cuenta'} • {cleanDescription(reconcileRecord.description, reconcileRecord.accounts?.name, reconcileRecord.payment_method)}
            </p>
            <p className="text-[12px] font-bold text-zinc-400 mt-2">
              La app calculó {formatMoney(reconcileRecord.amount, currencyOf(reconcileRecord.account_id))}
            </p>
            <div className="grid grid-cols-2 items-end gap-3 mt-4">
              <label className="block text-[10px] font-extrabold text-zinc-400 uppercase tracking-widest">
                Cobro bruto
                <input
                  type="text"
                  inputMode="decimal"
                  value={reconcileGross}
                  onChange={e => applyCardFee(e.target.value, reconcileFee)}
                  placeholder="0.00"
                  className="w-full mt-1.5 bg-zinc-50 border border-zinc-200 rounded-xl py-3 px-3 outline-none font-extrabold text-[15px] text-zinc-900 focus:ring-4 focus:ring-zinc-950/5 focus:border-zinc-900 focus:bg-white"
                />
              </label>
              <label className="block text-[10px] font-extrabold text-zinc-400 uppercase tracking-widest">
                % comisión tarjeta
                <input
                  type="text"
                  inputMode="decimal"
                  autoFocus
                  value={reconcileFee}
                  onChange={e => applyCardFee(reconcileGross, e.target.value)}
                  placeholder="Ej. 3.5"
                  className="w-full mt-1.5 bg-zinc-50 border border-zinc-200 rounded-xl py-3 px-3 outline-none font-extrabold text-[15px] text-zinc-900 focus:ring-4 focus:ring-zinc-950/5 focus:border-zinc-900 focus:bg-white"
                />
              </label>
            </div>
            <label className="block mt-3 text-[10px] font-extrabold text-zinc-400 uppercase tracking-widest">
              Neto que llega a tu cuenta
            </label>
            <div className="relative mt-1.5">
              <span className="absolute left-4 top-1/2 -translate-y-1/2 font-bold text-zinc-400">$</span>
              <input
                type="text"
                inputMode="text"
                value={reconcileAmount}
                onChange={e => setReconcileAmount(e.target.value)}
                placeholder="0.00 o una cuenta: 6000 - 250 - 17"
                className="w-full bg-zinc-50 border border-zinc-200 rounded-xl py-3 pl-8 pr-3 outline-none font-extrabold text-[17px] text-zinc-900 focus:ring-4 focus:ring-zinc-950/5 focus:border-zinc-900 focus:bg-white"
              />
            </div>
            {isExpression(reconcileAmount) && (
              <p className={`text-[12px] font-extrabold mt-2 ${Number.isFinite(reconcileValue) ? 'text-emerald-600' : 'text-rose-500'}`}>
                {Number.isFinite(reconcileValue)
                  ? `= $${reconcileValue.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                  : 'No entiendo la cuenta. Usa números con + - * / % y paréntesis'}
              </p>
            )}
            <p className="text-[11px] text-zinc-400 font-medium mt-2 leading-snug">
              El movimiento pasará a este importe, el saldo de la cuenta se corregirá por la diferencia y dejará de verse en gris.
            </p>
            <div className="flex gap-3 mt-5">
              <button
                onClick={() => setReconcileRecord(null)}
                disabled={reconciling}
                className="flex-1 py-3 bg-zinc-100 hover:bg-zinc-200 text-zinc-700 font-bold rounded-xl text-[13px] cursor-pointer disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                onClick={handleReconcile}
                disabled={reconciling || !reconcileAmount.trim()}
                className="flex-1 py-3 bg-zinc-900 hover:bg-zinc-800 text-white font-bold rounded-xl text-[13px] cursor-pointer active:scale-[0.97] disabled:opacity-40"
              >
                {reconciling ? 'Guardando…' : 'Conciliar'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal de Vista Previa del Reporte Contable */}
      {showPreviewReportModal && (
        <div className="fixed inset-0 z-[130] flex items-center justify-center bg-zinc-950/70 p-4 transition-all duration-300 animate-in fade-in">
          <div className="bg-white w-full max-w-xl rounded-[32px] p-6 shadow-[0_24px_50px_-12px_rgba(0,0,0,0.25)] border border-zinc-200 animate-in zoom-in-95 duration-300 flex flex-col max-h-[90vh]">
            <div className="flex justify-between items-center mb-4 shrink-0">
              <div className="flex items-center gap-2">
                <div className="w-10 h-10 bg-blue-50 text-blue-600 rounded-xl flex items-center justify-center border border-blue-100">
                  <Eye size={18} strokeWidth={2.5} />
                </div>
                <div>
                  <h3 className="text-[17px] font-black text-zinc-900 tracking-tight leading-tight">
                    Visualizador de Reporte
                  </h3>
                  <span className="text-[10px] font-extrabold text-zinc-400 uppercase tracking-widest block mt-0.5">
                    {filteredRecords.length} movimientos encontrados
                  </span>
                </div>
              </div>
              <button 
                onClick={() => setShowPreviewReportModal(false)}
                className="p-2 bg-zinc-100 hover:bg-zinc-200 rounded-full text-zinc-500 transition-all cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            {/* CONTENIDO DE LA TABLA SCROLLABLE */}
            <div className="flex-1 overflow-auto border border-zinc-200/60 rounded-2xl bg-zinc-50/50">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-zinc-100 border-b border-zinc-200 text-[10px] font-extrabold text-zinc-500 uppercase tracking-wider sticky top-0 z-10">
                    <th className="p-3">Fecha</th>
                    <th className="p-3">Tipo</th>
                    <th className="p-3">Categoría</th>
                    <th className="p-3 text-right">Monto</th>
                    <th className="p-3">Cuenta</th>
                    <th className="p-3">Descripción</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-200 text-[11px] font-medium text-zinc-700">
                  {filteredRecords.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="p-8 text-center text-zinc-400 italic">No hay movimientos para mostrar.</td>
                    </tr>
                  ) : (
                    filteredRecords.map(r => (
                      <tr key={r.id} className="hover:bg-zinc-100/50 transition-colors">
                        <td className="p-3 whitespace-nowrap font-bold text-zinc-500">
                          {format(new Date((r.date || '').substring(0, 10) + 'T12:00:00Z'), 'dd/MM/yyyy')}
                        </td>
                        <td className="p-3 whitespace-nowrap">
                          <span className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-extrabold border uppercase tracking-wider ${
                            r.type === 'ingreso' 
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200/30' 
                              : 'bg-rose-50 text-rose-700 border-rose-200/30'
                          }`}>
                            {r.type}
                          </span>
                        </td>
                        <td className="p-3 whitespace-nowrap font-extrabold text-zinc-900 capitalize">{r.category}</td>
                        <td className={`p-3 whitespace-nowrap text-right font-black ${
                          r.type === 'ingreso' ? 'text-emerald-600' : 'text-zinc-800'
                        }`}>
                          {r.type === 'ingreso' ? '+' : '-'}{formatMoney(r.amount, currencyOf(r.account_id))}
                        </td>
                        <td className="p-3 whitespace-nowrap font-bold text-zinc-600">
                          {r.accounts?.name || 'N/A'}
                        </td>
                        <td className="p-3 min-w-[150px] max-w-[250px] truncate text-zinc-500" title={r.description}>
                          {cleanDescription(r.description, r.accounts?.name, r.payment_method)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <div className="mt-5 pt-3 border-t border-zinc-200 shrink-0 flex gap-3">
              <button
                onClick={() => {
                  setShowPreviewReportModal(false);
                  downloadFinanceReport();
                }}
                className="flex-1 py-3 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl transition-all duration-300 text-[13px] active:scale-[0.96] shadow-sm flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Share2 size={14} />
                Compartir Reporte
              </button>
              <button
                onClick={() => setShowPreviewReportModal(false)}
                className="flex-1 py-3 bg-zinc-900 hover:bg-zinc-800 text-white font-bold rounded-xl transition-all duration-300 text-[13px] active:scale-[0.96] cursor-pointer text-center"
              >
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Premium de Transferencias entre Cuentas */}
      {showTransferModal && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-zinc-950/60 p-4 transition-all duration-300">
          <div className="bg-white w-full max-w-md rounded-[32px] p-6 shadow-[0_24px_50px_-12px_rgba(0,0,0,0.2)] border border-zinc-200 animate-in zoom-in-95 duration-300 flex flex-col max-h-[90vh] overflow-y-auto">
            <div className="flex justify-between items-center mb-5">
              <div className="flex items-center gap-2">
                <div className="w-10 h-10 bg-zinc-100 rounded-xl flex items-center justify-center text-zinc-900 border border-zinc-200">
                  <ArrowLeftRight size={18} className="text-zinc-800" />
                </div>
                <div>
                  <h3 className="text-[17px] font-black text-zinc-900 tracking-tight leading-tight">
                    Traspaso entre Cuentas
                  </h3>
                  <span className="text-[10px] font-extrabold text-zinc-400 uppercase tracking-widest block mt-0.5">Movimiento Contable Interno</span>
                </div>
              </div>
              <button 
                onClick={() => setShowTransferModal(false)}
                className="p-2 bg-zinc-100 hover:bg-zinc-200 rounded-full text-zinc-500 transition-all cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleTransfer} className="space-y-4">
              <div>
                <label className="block text-[10px] font-extrabold text-zinc-400 uppercase tracking-widest mb-1.5">Cuenta de Origen (Deducir)</label>
                <select 
                  required
                  value={transferFromId}
                  onChange={e => setTransferFromId(e.target.value)}
                  className="w-full bg-zinc-50 border border-zinc-200 rounded-xl px-3 py-2.5 outline-none font-bold text-[13px] focus:ring-4 focus:ring-zinc-950/5 focus:border-zinc-900 focus:bg-white text-zinc-900 cursor-pointer transition-all duration-300"
                >
                  <option value="">Selecciona origen...</option>
                  {sortAccounts(shownAccounts).map(acc => (
                    <option key={acc.id} value={acc.id}>{acc.name} (${Math.round(acc.balance).toLocaleString('es-MX')} {acc.currency})</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[10px] font-extrabold text-zinc-400 uppercase tracking-widest mb-1.5">Cuenta de Destino (Acreditar)</label>
                <select 
                  required
                  value={transferToId}
                  onChange={e => setTransferToId(e.target.value)}
                  className="w-full bg-zinc-50 border border-zinc-200 rounded-xl px-3 py-2.5 outline-none font-bold text-[13px] focus:ring-4 focus:ring-zinc-950/5 focus:border-zinc-900 focus:bg-white text-zinc-900 cursor-pointer transition-all duration-300"
                >
                  <option value="">Selecciona destino...</option>
                  {sortAccounts(shownAccounts).map(acc => (
                    <option key={acc.id} value={acc.id}>{acc.name} (${Math.round(acc.balance).toLocaleString('es-MX')} {acc.currency})</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[10px] font-extrabold text-zinc-400 uppercase tracking-widest mb-1.5">Fecha del Traspaso</label>
                <input 
                  type="date" 
                  required
                  value={transferDate}
                  onChange={e => setTransferDate(e.target.value)}
                  className="w-full bg-zinc-50 border border-zinc-200 rounded-xl px-3 py-2.5 outline-none font-bold text-[13px] focus:ring-4 focus:ring-zinc-950/5 focus:border-zinc-900 focus:bg-white text-zinc-900 cursor-pointer transition-all duration-300"
                />
              </div>

              <div>
                <label className="block text-[10px] font-extrabold text-zinc-400 uppercase tracking-widest mb-1.5">Monto del Traspaso</label>
                <div className="relative">
                  <span className="absolute left-3.5 top-1/2 -translate-y-1/2 font-extrabold text-zinc-400 text-sm">$</span>
                  <input 
                    type="text" required
                    placeholder="0.00 o expresión (ej. =5000+1200)"
                    value={transferAmount}
                    onChange={e => setTransferAmount(e.target.value)}
                    className="w-full text-lg font-bold bg-zinc-50 border border-zinc-200 rounded-xl pl-8 pr-4 py-2.5 outline-none focus:ring-4 focus:ring-zinc-950/5 focus:border-zinc-900 focus:bg-white transition-all duration-350 text-zinc-900 placeholder:text-zinc-300"
                  />
                </div>

                {/* Math preview & currency conversion preview */}
                {(() => {
                  const evalAmt = evaluateMath(transferAmount);
                  if (evalAmt <= 0) return null;
                  const fromAcc = accounts.find(a => a.id === transferFromId);
                  const toAcc = accounts.find(a => a.id === transferToId);
                  
                  let conversionInfo = null;
                  if (fromAcc && toAcc && fromAcc.currency !== toAcc.currency) {
                    const amountInMXN = convertToMXN(evalAmt, fromAcc.currency);
                    const destRate = toAcc.currency === 'USD' ? rates.USD : toAcc.currency === 'EUR' ? rates.EUR : 1.0;
                    const convertedToAmount = amountInMXN / destRate;
                    
                    conversionInfo = (
                      <div className="p-3 bg-indigo-50 border border-indigo-100 rounded-xl space-y-1 mt-2.5">
                        <span className="text-indigo-800 font-extrabold text-[10px] uppercase tracking-wider block">Conversión Multidivisa en Vivo</span>
                        <div className="flex justify-between items-center text-[11px] font-bold text-indigo-900">
                          <span>Envía desde {fromAcc.name}:</span>
                          <span>${Math.round(evalAmt).toLocaleString('es-MX')} {fromAcc.currency}</span>
                        </div>
                        <div className="flex justify-between items-center text-[11px] font-bold text-indigo-900">
                          <span>Recibe en {toAcc.name}:</span>
                          <span className="text-[12px] font-black text-indigo-600">${Math.round(convertedToAmount).toLocaleString('es-MX')} {toAcc.currency}</span>
                        </div>
                        <p className="text-[10px] text-indigo-400 font-semibold leading-tight pt-1">
                          Tasa de cambio del día: 1 USD = {rates.USD.toFixed(4)} MXN | 1 EUR = {rates.EUR.toFixed(4)} MXN
                        </p>
                      </div>
                    );
                  }

                  return (
                    <div className="mt-3 space-y-2 animate-in slide-in-from-top-2 duration-300">
                      <div className="bg-zinc-100/50 p-2 rounded-xl text-center border border-zinc-200/40">
                        <span className="text-[10px] font-bold text-zinc-400 uppercase">Monto Evaluado: </span>
                        <span className="font-extrabold text-[12px] text-zinc-800">${Math.round(evalAmt).toLocaleString('es-MX')} {fromAcc?.currency || ''}</span>
                      </div>
                      {conversionInfo}
                    </div>
                  );
                })()}
              </div>

              <div>
                <label className="block text-[10px] font-extrabold text-zinc-400 uppercase tracking-widest mb-1.5">Descripción o Comentario (Opcional)</label>
                <textarea 
                  rows={2}
                  placeholder="Ej. Reubicación de efectivo, fondeo..."
                  value={transferDescription}
                  onChange={e => setTransferDescription(e.target.value)}
                  onInput={(e) => {
                    const target = e.target as HTMLTextAreaElement;
                    target.style.height = 'auto';
                    target.style.height = `${Math.min(Math.max(target.scrollHeight, 68), 180)}px`;
                  }}
                  className="w-full bg-zinc-50 border border-zinc-200 rounded-xl px-3 py-2.5 outline-none text-[13px] focus:ring-4 focus:ring-zinc-950/5 focus:border-zinc-900 focus:bg-white text-zinc-900 placeholder:text-zinc-400 font-medium leading-relaxed resize-y min-h-[68px] max-h-[180px] transition-all duration-300"
                />
              </div>

              <div className="pt-2 flex gap-3">
                <button 
                  type="button"
                  onClick={() => setShowTransferModal(false)}
                  className="flex-1 py-3 bg-zinc-100 hover:bg-zinc-200 text-zinc-700 font-bold rounded-xl transition-all duration-300 text-[13px] active:scale-[0.96] cursor-pointer text-center"
                >
                  Cancelar
                </button>
                <button 
                  type="submit"
                  disabled={isSaving || !transferFromId || !transferToId || evaluateMath(transferAmount) <= 0}
                  className="flex-1 py-3 bg-zinc-900 hover:bg-zinc-800 text-white font-bold rounded-xl transition-all duration-300 text-[13px] active:scale-[0.96] disabled:opacity-45 shadow-lg flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  {isSaving ? (
                    <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                  ) : (
                    <>
                      <ArrowLeftRight size={14} />
                      Traspasar
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {showAccounts && <AccountsManager accounts={accounts} onChange={setAccounts} onReload={fetchData} onClose={() => setShowAccounts(false)} />}
      {newAccountGroup && <NewAccountSheet group={newAccountGroup} onCreated={fetchData} onClose={() => setNewAccountGroup(null)} />}
    </div>
  );
}
