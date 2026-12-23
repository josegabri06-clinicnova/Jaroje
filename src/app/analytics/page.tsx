"use client";

import { useEffect, useState, useMemo } from 'react';
import {
  TrendingUp, TrendingDown, BarChart3, DollarSign, RefreshCw, Moon, AlertCircle, Download, Calendar, User, Briefcase, Layers, ChevronDown, Info, ShieldCheck, Percent, Clock
} from 'lucide-react';
import { StatTile } from '@/components/ui/StatTile';
import { InfoStat } from '@/components/InfoStat';
import type { StatKey } from '@/lib/analytics-info';
import { CHANNEL_HEX, channelKey } from '@/lib/channels';
import { BEDS24_ROOMS, amountInPeriod, availableNights, averageStayNights, daysInPeriod, guestsOfStay, isBalanceAdjustment, isBeds24Room, isBlock, isCheckinInPeriod, isOperatingExpense, isSoldStay, isCountedStay, isFinancialExpense, isInvestmentExpense, isUnconfirmed, nightsInPeriod, periodBounds } from '@/lib/analytics-metrics';
import { DEFAULT_RATES, fetchExchangeRates, stayInMXN, toMXN, type ExchangeRates } from '@/lib/currency';

// Ingresos, comisión e impuestos retenidos de una reserva que corresponden al periodo (criterio de devengo)
const getStayRevenueInPeriod = (r: any, start: string, end: string) =>
  isCountedStay(r) ? amountInPeriod(r, r.price_estimate || r.price, start, end) : 0;
const getStayCommissionInPeriod = (r: any, start: string, end: string) =>
  isCountedStay(r) ? amountInPeriod(r, r.commission, start, end) : 0;
const getStayRetainedInPeriod = (r: any, start: string, end: string) =>
  isCountedStay(r) ? amountInPeriod(r, r.taxesRetained, start, end) : 0;

/** Fecha local "aaaa-mm-dd" (toISOString cambia de día en zonas horarias por delante de UTC) */
const localDate = (d: Date) => d.toLocaleDateString('sv-SE');

type QuickRange = 'this_month' | 'last_month' | 'this_year' | 'all';
const QUICK_RANGES: { id: QuickRange; label: string }[] = [
  { id: 'this_month', label: 'Este Mes' },
  { id: 'last_month', label: 'Mes Anterior' },
  { id: 'this_year', label: 'Año Actual' },
  { id: 'all', label: 'Todo' },
];

/** Desde y hasta de cada botón rápido; "Todo" va sin fechas */
function quickRangeDates(type: QuickRange, now: Date): [string, string] {
  const y = now.getFullYear();
  const m = now.getMonth();
  if (type === 'this_month') return [localDate(new Date(y, m, 1)), localDate(new Date(y, m + 1, 0))];
  if (type === 'last_month') return [localDate(new Date(y, m - 1, 1)), localDate(new Date(y, m, 0))];
  if (type === 'this_year') return [localDate(new Date(y, 0, 1)), localDate(new Date(y, 11, 31))];
  return ['', ''];
}

// ── COMPONENTE: GRÁFICA COMPARATIVA DE DOBLE COLUMNA (YoY) ──────────────────
function DoubleBarChart({
  title,
  info,
  description,
  prevYear,
  currYear,
  prevTotal,
  currTotal,
  data,
  isPercentage = false,
  bgClassPrev,
  bgClassCurr,
}: {
  title: string;
  info: StatKey;
  description: string;
  prevYear: number;
  currYear: number;
  prevTotal: number;
  currTotal: number;
  data: { label: string; prevVal: number; currVal: number }[];
  isPercentage?: boolean;
  bgClassPrev: string;
  bgClassCurr: string;
}) {
  const formatValue = (v: number) => {
    if (isPercentage) return `${Math.round(v)}%`;
    return `MX$${Math.round(v).toLocaleString('es-MX')}`;
  };

  const formatCompactValue = (v: number) => {
    if (isPercentage) return `${Math.round(v)}%`;
    const absV = Math.abs(v);
    if (absV === 0) return 'MX$0';
    if (absV >= 1000000) return `${v < 0 ? '-' : ''}MX$${(absV / 1000000).toFixed(1)}M`;
    if (absV >= 1000) return `${v < 0 ? '-' : ''}MX$${Math.round(absV / 1000)}k`;
    return `${v < 0 ? '-' : ''}MX$${Math.round(absV)}`;
  };

  const maxVal = isPercentage ? 100 : Math.max(...data.map(d => Math.max(d.prevVal, d.currVal, 0)), 1);
  const minVal = isPercentage ? 0 : Math.min(...data.map(d => Math.min(d.prevVal, d.currVal, 0)), 0);
  const range = maxVal - minVal;

  const zeroPct = range > 0 ? (Math.abs(minVal) / range) * 100 : 0;

  const growth = isPercentage
    ? (currTotal - prevTotal)
    : (prevTotal !== 0 ? ((currTotal - prevTotal) / Math.abs(prevTotal)) * 100 : 0);

  const isPositiveGrowth = growth >= 0;
  const growthText = isPercentage
    ? `${isPositiveGrowth ? '+' : ''}${growth.toFixed(1)}%`
    : `${isPositiveGrowth ? '+' : ''}${growth.toFixed(1)}%`;

  const ticks = useMemo(() => {
    if (isPercentage) {
      return [100, 80, 60, 40, 20, 0];
    }
    const step = range / 4;
    return [
      maxVal,
      maxVal - step,
      maxVal - step * 2,
      maxVal - step * 3,
      minVal
    ];
  }, [maxVal, minVal, range, isPercentage]);

  return (
    <div className="bg-white border border-zinc-200/80 rounded-2xl p-6 shadow-[0_1px_2px_rgba(16,24,40,0.04)] space-y-6 flex flex-col">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 select-none">
        <div>
          <h3 className="text-[15px] font-black text-zinc-950 tracking-tight uppercase flex items-center gap-1.5">{title} <InfoStat stat={info} /></h3>
          <p className="text-[11px] text-zinc-400 font-semibold mt-0.5">{description}</p>
        </div>
        
        <div className="bg-[#fafafa] border border-zinc-200/60 rounded-2xl p-3 flex items-center justify-between gap-4 min-w-[240px]">
          <div className="flex-1 space-y-1">
            <div className="flex justify-between items-baseline gap-2">
              <span className="text-[9px] text-zinc-400 font-extrabold uppercase">{prevYear}:</span>
              <span className="text-[12px] font-extrabold text-zinc-500">{formatValue(prevTotal)}</span>
            </div>
            <div className="flex justify-between items-baseline gap-2">
              <span className="text-[9px] text-zinc-400 font-extrabold uppercase">{currYear}:</span>
              <span className="text-[14px] font-black text-zinc-900">{formatValue(currTotal)}</span>
            </div>
          </div>
          
          <div className={`px-2.5 py-1.5 rounded-xl text-[10px] font-black shrink-0 flex items-center gap-0.5 ${
            isPositiveGrowth ? 'bg-emerald-50 text-emerald-700 border border-emerald-100' : 'bg-rose-50 text-rose-700 border border-rose-100'
          }`}>
            {isPositiveGrowth ? <TrendingUp size={12} /> : <TrendingDown size={12} />}
            {growthText}
          </div>
        </div>
      </div>

      <div className="w-full overflow-x-auto pb-2 -mx-2 px-2 scrollbar-thin">
        <div className="min-w-[650px] pt-6 flex flex-col relative">
          
          <div className="flex relative h-44">
            <div className="w-[70px] h-full relative pr-2 select-none">
              {ticks.map((tickVal, idx) => {
                const pct = range > 0 ? ((tickVal - minVal) / range) * 100 : 0;
                return (
                  <span 
                    key={idx} 
                    className="absolute right-2 text-[9px] font-bold text-zinc-400 whitespace-nowrap transition-all translate-y-1/2" 
                    style={{ bottom: `${pct}%` }}
                  >
                    {formatCompactValue(tickVal)}
                  </span>
                );
              })}
            </div>

            <div className="flex-1 h-full relative border-l border-r border-zinc-150 px-1">
              {ticks.map((tickVal, idx) => {
                const pct = range > 0 ? ((tickVal - minVal) / range) * 100 : 0;
                return (
                  <div 
                    key={idx} 
                    className="absolute inset-x-0 border-b border-zinc-100 pointer-events-none" 
                    style={{ bottom: `${pct}%` }} 
                  />
                );
              })}
              
              {zeroPct > 0 && zeroPct < 100 && (
                <div 
                  className="absolute inset-x-0 border-t-2 border-dashed border-zinc-300 pointer-events-none z-10"
                  style={{ bottom: `${zeroPct}%` }}
                />
              )}

              <div className="flex items-end justify-between h-full relative z-20">
                {data.map((item) => {
                  const prevHeight = range > 0 ? (Math.abs(item.prevVal) / range) * 100 : 0;
                  const currHeight = range > 0 ? (Math.abs(item.currVal) / range) * 100 : 0;

                  const prevIsNegative = item.prevVal < 0;
                  const currIsNegative = item.currVal < 0;

                  const prevStyle = prevIsNegative
                    ? { height: `${prevHeight}%`, top: `${100 - zeroPct}%`, bottom: 'auto' }
                    : { height: `${prevHeight}%`, bottom: `${zeroPct}%`, top: 'auto' };

                  const currStyle = currIsNegative
                    ? { height: `${currHeight}%`, top: `${100 - zeroPct}%`, bottom: 'auto' }
                    : { height: `${currHeight}%`, bottom: `${zeroPct}%`, top: 'auto' };

                  return (
                    <div key={item.label} className="flex-1 flex flex-col items-center group relative h-full">
                      <div className="w-full h-full relative">
                        <div 
                          className={`w-3.5 rounded-t-sm hover:opacity-85 transition-all cursor-pointer absolute ${bgClassPrev} ${
                            prevIsNegative ? 'rounded-b-sm rounded-t-none bg-rose-200 border border-rose-300' : ''
                          }`}
                          style={{ ...prevStyle, left: 'calc(50% - 16px)' }}
                        >
                          <div className="absolute bottom-full left-1/2 -translate-x-1/2 mb-1.5 bg-zinc-950 text-white text-[9px] font-bold px-2 py-1 rounded-lg shadow-xl opacity-0 group-hover:opacity-100 transition-opacity whitespace-nowrap z-30 pointer-events-none">
                            {prevYear} · {item.label}: {formatValue(item.prevVal)}
                          </div>
                        </div>

                        <div 
                          className={`w-3.5 rounded-t-sm hover:opacity-85 transition-all cursor-pointer absolute ${bgClassCurr} ${
                            currIsNegative ? 'rounded-b-sm rounded-t-none bg-rose-500 border border-rose-600' : ''
                          }`}
                          style={{ ...currStyle, right: 'calc(50% - 16px)' }}
                        >
                          <div className="absolute bottom-full left-1/2 -translate-x-1/2 mb-1.5 bg-zinc-950 text-white text-[9px] font-bold px-2 py-1 rounded-lg shadow-xl opacity-0 group-hover:opacity-100 transition-opacity whitespace-nowrap z-30 pointer-events-none">
                            {currYear} · {item.label}: {formatValue(item.currVal)}
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="w-[70px] h-full relative pl-2 select-none">
              {ticks.map((tickVal, idx) => {
                const pct = range > 0 ? ((tickVal - minVal) / range) * 100 : 0;
                return (
                  <span 
                    key={idx} 
                    className="absolute left-2 text-[9px] font-bold text-zinc-400 whitespace-nowrap transition-all translate-y-1/2" 
                    style={{ bottom: `${pct}%` }}
                  >
                    {formatCompactValue(tickVal)}
                  </span>
                );
              })}
            </div>
          </div>

          <div className="flex">
            <div className="w-[70px] shrink-0 pr-2" />
            <div className="flex-1 flex justify-between mt-3 pt-2 border-t border-zinc-200/80 select-none px-1">
              {data.map(item => (
                <span key={item.label} className="flex-1 text-center text-[10px] font-extrabold text-zinc-400 uppercase tracking-wider">
                  {item.label}
                </span>
              ))}
            </div>
            <div className="w-[70px] shrink-0 pl-2" />
          </div>

        </div>
      </div>

      <div className="flex justify-center items-center gap-5 pt-2 select-none border-t border-zinc-150/60">
        <span className="flex items-center gap-1.5 text-[10px] font-bold text-zinc-500">
          <span className={`w-2.5 h-2.5 rounded-md ${bgClassPrev}`} /> {prevYear} (Año Anterior)
        </span>
        <span className="flex items-center gap-1.5 text-[10px] font-bold text-zinc-800">
          <span className={`w-2.5 h-2.5 rounded-md ${bgClassCurr}`} /> {currYear} (Año Seleccionado)
        </span>
      </div>

    </div>
  );
}

// ── COMPONENTE PRINCIPAL DE ANALYTICS ──────────────────────────────────────
export default function AnalyticsPage() {
  const [reservasOriginales, setReservas] = useState<any[]>([]);
  const [finanzas, setFinanzas] = useState<any[]>([]);
  // Los gastos desde cuentas en dólares o euros y las reservas en dólares se suman en pesos al tipo de cambio de hoy
  const [rates, setRates] = useState<ExchangeRates>(DEFAULT_RATES);
  useEffect(() => {
    fetchExchangeRates().then(live => { if (live) setRates(live); });
  }, []);
  const reservas = useMemo(() => reservasOriginales.map(r => stayInMXN(r, rates)), [reservasOriginales, rates]);
  const [summaryData, setSummaryData] = useState<{ totalReservas: number; totalFinances: number } | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [tokenError, setTokenError] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncProgress, setSyncProgress] = useState<string | null>(null);

  // Estados de navegación y filtros
  const [activeTab, setActiveTab] = useState<'cantidades' | 'graficas'>('cantidades');
  const [sortField, setSortField] = useState<'roomName' | 'occupiedNights' | 'checkins' | 'guests' | 'occupancyRate' | 'revenue' | 'adr'>('roomName');
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('asc');

  // Inicializar rango de fechas por defecto: primer día del mes actual al último día del mes actual
  const { defaultStart, defaultEnd } = useMemo(() => {
    const now = new Date();
    const start = new Date(now.getFullYear(), now.getMonth(), 1);
    const end = new Date(now.getFullYear(), now.getMonth() + 1, 0);
    return {
      defaultStart: localDate(start),
      defaultEnd: localDate(end)
    };
  }, []);

  const [startDate, setStartDate] = useState(defaultStart);
  const [endDate, setEndDate] = useState(defaultEnd);
  const [selectedChannel, setSelectedChannel] = useState<string>('all');

  // Selector de año para YoY
  const currentActualYear = useMemo(() => new Date().getFullYear(), []);
  const [selectedYoYYear, setSelectedYoYYear] = useState<number>(currentActualYear);
  const previousYoYYear = useMemo(() => selectedYoYYear - 1, [selectedYoYYear]);

  // Lista de canales disponibles detectados dinámicamente
  const availableChannels = useMemo(() => {
    const set = new Set<string>();
    reservas.forEach(r => {
      if (isBlock(r)) return; // un bloqueo no es un canal de venta
      const ch = (r.channel || 'Directo').trim();
      if (ch) set.add(ch);
    });
    const priority = ['Booking.com', 'Airbnb', 'Expedia', 'WhatsApp', 'Directo', 'Walk-in', 'Google'];
    const sorted = Array.from(set).sort((a, b) => {
      const idxA = priority.indexOf(a);
      const idxB = priority.indexOf(b);
      if (idxA !== -1 && idxB !== -1) return idxA - idxB;
      if (idxA !== -1) return -1;
      if (idxB !== -1) return 1;
      return a.localeCompare(b);
    });
    return ['all', ...sorted];
  }, [reservas]);

  // Reservas filtradas por el canal seleccionado
  const channelFilteredReservas = useMemo(() => {
    if (selectedChannel === 'all') return reservas;
    return reservas.filter(r => (r.channel || 'Directo').trim().toLowerCase() === selectedChannel.toLowerCase());
  }, [reservas, selectedChannel]);

  // Carga de datos unificada desde el endpoint de alta velocidad /api/analytics/data
  const fetchData = async () => {
    setIsLoading(true);
    setTokenError(false);
    try {
      const res = await fetch('/api/analytics/data');
      const json = await res.json();
      if (json.error === 'TOKEN_EXPIRED') { 
        setTokenError(true); 
      } else if (json.success && json.data) {
        setReservas(json.data.reservas || []);
        setFinanzas(json.data.finances || []);
        setSummaryData(json.data.summary || null);
      }
    } catch (e) {
      console.error("Error al cargar datos en analytics:", e);
    } finally {
      setIsLoading(false);
    }
  };

  // Sincronización con Beds24 (Rápida o Histórica Completa)
  const handleSync = async (mode: 'full' | 'recent' = 'full') => {
    setIsSyncing(true);
    setSyncProgress(mode === 'full' ? 'Sincronizando histórico multianual Beds24 (2024-2027)...' : 'Sincronizando reservas recientes...');
    try {
      const res = await fetch('/api/analytics/sync', { 
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode })
      });
      const json = await res.json();
      if (json.success) {
        alert(`✅ Sincronización con Beds24 completada.\n\nPeriodo: ${json.from} al ${json.to}\nTotal reservas importadas: ${json.count}`);
        await fetchData();
      } else {
        alert(`❌ Error en la sincronización: ${json.error}`);
      }
    } catch (err: any) {
      console.error("Error en sync:", err);
      alert(`❌ Ocurrió un error al conectar con el servidor de sincronización.`);
    } finally {
      setIsSyncing(false);
      setSyncProgress(null);
    }
  };

  useEffect(() => { 
    fetchData(); 
  }, []);

  // ── PRESETS DE FECHAS RÁPIDOS ─────────────────────────────────────────────
  const setQuickRange = (type: QuickRange) => {
    const [start, end] = quickRangeDates(type, new Date());
    setStartDate(start);
    setEndDate(end);
  };

  // Botón rápido marcado: el que coincide con las fechas puestas (se desmarca solo si se escriben otras a mano)
  const activeQuickRange = QUICK_RANGES.find(t => {
    const [start, end] = quickRangeDates(t.id, new Date());
    return start === startDate && end === endDate;
  })?.id;

  const exportRoomPerformanceCSV = () => {
    if (roomPerformanceData.length === 0) {
      alert("No hay datos de rendimiento por habitación para exportar.");
      return;
    }
    const headers = ['Habitacion', 'Noches Ocupadas', 'Check-ins', 'Huespedes', 'Ocupacion %', 'Ingresos Proporcionales (MXN)', 'ADR (MXN)'];
    const rows = roomPerformanceData.map(r => [
      r.roomName,
      r.occupiedNights,
      r.checkins,
      r.guests,
      `${r.occupancyRate}%`,
      r.revenue,
      r.adr
    ]);
    const csvContent = [
      headers.join(','),
      ...rows.map(e => e.join(','))
    ].join('\n');

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.setAttribute("href", url);
    link.setAttribute("download", `rendimiento_habitaciones_${startDate || 'todo'}_${endDate || 'todo'}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // ── CÓMPUTO DE SECCIÓN 1: CANTIDADES (FILTRADO POR FECHAS) ────────────────
  const filteredFinanzas = useMemo(() => {
    return finanzas.filter(f => {
      if (!f.date) return false;
      const datePart = (f.date || '').substring(0, 10);
      const matchStart = startDate ? datePart >= startDate : true;
      const matchEnd = endDate ? datePart <= endDate : true;
      return matchStart && matchEnd;
    });
  }, [finanzas, startDate, endDate]);

  // Periodo de las reservas: el elegido o, en "Todo", de la primera a la última noche vendida
  const period = useMemo(() => periodBounds(channelFilteredReservas, startDate, endDate), [channelFilteredReservas, startDate, endDate]);

  // Ingresos Devengados (Alojamiento real consumido por noche en el rango)
  const ingresosDevengados = useMemo(() => {
    return channelFilteredReservas.reduce((sum, r) => sum + getStayRevenueInPeriod(r, period.start, period.end), 0);
  }, [channelFilteredReservas, period]);

  // Comisiones OTA del periodo (las que indica Beds24)
  const comisionesOTAPeriodo = useMemo(() => {
    return channelFilteredReservas.reduce((sum, r) => sum + getStayCommissionInPeriod(r, period.start, period.end), 0);
  }, [channelFilteredReservas, period]);

  // Impuestos que la OTA retiene antes de pagar
  const retenidosPeriodo = useMemo(() => {
    return channelFilteredReservas.reduce((sum, r) => sum + getStayRetainedInPeriod(r, period.start, period.end), 0);
  }, [channelFilteredReservas, period]);

  // Ingresos Netos de Alojamiento (Devengados - Comisiones OTA - Impuestos retenidos)
  const ingresosNetos = useMemo(() => {
    return Math.max(0, ingresosDevengados - comisionesOTAPeriodo - retenidosPeriodo);
  }, [ingresosDevengados, comisionesOTAPeriodo, retenidosPeriodo]);

  // Egresos Operativos Jaroje (sin retiros personales, traspasos, ajustes de saldo, tarjeta de crédito ni obra)
  const egresosJarojePeriodo = useMemo(() => {
    return filteredFinanzas
      .filter(isOperatingExpense)
      .reduce((sum, f) => sum + toMXN(f.amount, f.currency, rates), 0);
  }, [filteredFinanzas, rates]);

  // Gastos financieros (tarjeta de crédito), obra y ajustes de saldo: aparte de los operativos
  const egresosFinancierosPeriodo = useMemo(() => {
    return filteredFinanzas
      .filter(isFinancialExpense)
      .reduce((sum, f) => sum + toMXN(f.amount, f.currency, rates), 0);
  }, [filteredFinanzas, rates]);

  const obraPeriodo = useMemo(() => {
    return filteredFinanzas
      .filter(isInvestmentExpense)
      .reduce((sum, f) => sum + toMXN(f.amount, f.currency, rates), 0);
  }, [filteredFinanzas, rates]);

  const ajustesPeriodo = useMemo(() => {
    return filteredFinanzas
      .filter(isBalanceAdjustment)
      .reduce((sum, f) => sum + toMXN(f.amount, f.currency, rates), 0);
  }, [filteredFinanzas, rates]);

  // Egresos Personales
  const egresosPersonalesPeriodo = useMemo(() => {
    return filteredFinanzas
      .filter(f => f.type === 'gasto' && (f.category || '').trim().toLowerCase() === 'personal')
      .reduce((sum, f) => sum + toMXN(f.amount, f.currency, rates), 0);
  }, [filteredFinanzas, rates]);

  // Utilidad Bruta Operativa = Ingresos Devengados - Egresos Jaroje
  const utilidadBrutaPeriodo = useMemo(() => {
    return ingresosDevengados - egresosJarojePeriodo;
  }, [ingresosDevengados, egresosJarojePeriodo]);

  // Utilidad Neta = Ingresos Netos (post-comisiones) - Egresos operativos - Gastos financieros. La obra y los ajustes no restan.
  // Con un canal elegido es solo su ingreso neto: los gastos son de todo el hotel y no se pueden cargar a un canal
  const utilidadNetaPeriodo = useMemo(() => {
    if (selectedChannel !== 'all') return ingresosNetos;
    return ingresosNetos - egresosJarojePeriodo - egresosFinancierosPeriodo;
  }, [selectedChannel, ingresosNetos, egresosJarojePeriodo, egresosFinancierosPeriodo]);

  // Primer día con datos de Beds24: antes no hay reservas guardadas, así que esas noches no se cuentan como disponibles en la ocupación
  const firstDataDay = useMemo(() => periodBounds(reservas.filter(isBeds24Room), '', '').start, [reservas]);

  // Ocupación del periodo sobre las habitaciones de Beds24 (sin bloqueos)
  const { ocupacionPeriodo, totalNochesPeriodo, nochesOcupadas, totalPossibleNights } = useMemo(() => {
    const possible = availableNights(period.start, period.end, firstDataDay);
    let sold = 0;
    let occupied = 0;
    channelFilteredReservas.forEach(r => {
      if (!isCountedStay(r)) return;
      const nights = nightsInPeriod(r, period.start, period.end);
      sold += nights;
      if (isBeds24Room(r)) occupied += nights;
    });
    return {
      ocupacionPeriodo: possible > 0 ? Math.min(100, Math.round((occupied / possible) * 100)) : 0,
      totalNochesPeriodo: sold,
      nochesOcupadas: occupied,
      totalPossibleNights: possible
    };
  }, [channelFilteredReservas, period, firstDataDay]);

  // Cómputo de KPIs Hoteleros (ADR, RevPAR, ALOS, Cancelación)
  const hotelMetrics = useMemo(() => {
    // Las pendientes (sin confirmar) no son ni vendidas ni canceladas: no entran en estas cuentas
    const totalBookingsInPeriod = channelFilteredReservas.filter(r => !isBlock(r) && !isUnconfirmed(r) && nightsInPeriod(r, period.start, period.end) > 0);
    const activeBookings = totalBookingsInPeriod.filter(isCountedStay);
    const cancelledBookings = totalBookingsInPeriod.filter(r => !isSoldStay(r));

    // Estancia media: las estancias que LLEGAN en el periodo, con todas sus noches (no solo las que caen dentro)
    const alos = averageStayNights(activeBookings.filter(r => isCheckinInPeriod(r, period.start, period.end))).toFixed(1);

    const cancellationRate = totalBookingsInPeriod.length > 0
      ? Math.round((cancelledBookings.length / totalBookingsInPeriod.length) * 100)
      : 0;

    const adr = totalNochesPeriodo > 0 ? Math.round(ingresosDevengados / totalNochesPeriodo) : 0;
    // RevPAR: ingresos de las habitaciones de Beds24 entre sus noches disponibles
    const ingresosBeds24 = activeBookings.filter(isBeds24Room)
      .reduce((sum, r) => sum + getStayRevenueInPeriod(r, period.start, period.end), 0);
    const revpar = totalPossibleNights > 0 ? Math.round(ingresosBeds24 / totalPossibleNights) : 0;

    return {
      adr,
      revpar,
      alos,
      cancellationRate,
      totalBookings: totalBookingsInPeriod.length,
      activeBookings: activeBookings.length,
      cancelledBookings: cancelledBookings.length
    };
  }, [channelFilteredReservas, period, totalNochesPeriodo, totalPossibleNights, ingresosDevengados]);

  // Cómputo de rendimiento por habitación física
  const roomPerformanceData = useMemo(() => {
    if (!period.start || !period.end) return [];
    const rangeDays = daysInPeriod(period.start, period.end);

    const coreRooms = [
      '101', '102', '103', '104', '105', '106', '107',
      '201', '202', '203', '204', '205', '206',
      '301', '302', '303', '304', '305', '306',
      '401', '402'
    ];

    const statsMap: Record<string, { roomName: string; occupiedNights: number; checkins: number; guests: number; revenue: number }> = {};
    coreRooms.forEach(roomName => {
      statsMap[roomName] = { roomName, occupiedNights: 0, checkins: 0, guests: 0, revenue: 0 };
    });

    channelFilteredReservas.forEach(r => {
      if (!isCountedStay(r)) return;
      const overlapNights = nightsInPeriod(r, period.start, period.end);
      if (overlapNights === 0) return;

      // Una reserva sin habitación no es de ninguna unidad: no sale en esta tabla (sigue contando en los totales de arriba)
      const roomKey = String(r.room || '').trim();
      if (!roomKey || roomKey === '0') return;

      if (!statsMap[roomKey]) {
        statsMap[roomKey] = { roomName: roomKey, occupiedNights: 0, checkins: 0, guests: 0, revenue: 0 };
      }

      statsMap[roomKey].occupiedNights += overlapNights;
      if (isCheckinInPeriod(r, period.start, period.end)) {
        statsMap[roomKey].checkins += 1;
        statsMap[roomKey].guests += guestsOfStay(r);
      }
      statsMap[roomKey].revenue += getStayRevenueInPeriod(r, period.start, period.end);
    });

    return Object.values(statsMap).map(s => {
      const occupancyRate = rangeDays > 0
        ? Math.min(100, Math.round((s.occupiedNights / rangeDays) * 100))
        : 0;
      const adr = s.occupiedNights > 0 ? Math.round(s.revenue / s.occupiedNights) : 0;

      return {
        roomName: s.roomName,
        occupiedNights: s.occupiedNights,
        checkins: s.checkins,
        guests: s.guests,
        occupancyRate,
        revenue: Math.round(s.revenue),
        adr
      };
    });
  }, [channelFilteredReservas, period]);

  const sortedRoomPerformance = useMemo(() => {
    return [...roomPerformanceData].sort((a, b) => {
      const aVal = a[sortField];
      const bVal = b[sortField];

      if (sortField === 'roomName') {
        const aNum = parseInt(String(aVal), 10);
        const bNum = parseInt(String(bVal), 10);
        if (!isNaN(aNum) && !isNaN(bNum)) {
          return sortDirection === 'asc' ? aNum - bNum : bNum - aNum;
        }
        return sortDirection === 'asc' 
          ? String(aVal).localeCompare(String(bVal)) 
          : String(bVal).localeCompare(String(aVal));
      }

      return sortDirection === 'asc' ? (aVal as number) - (bVal as number) : (bVal as number) - (aVal as number);
    });
  }, [roomPerformanceData, sortField, sortDirection]);

  // ── CÓMPUTO DE SECCIÓN 2: GRÁFICAS HISTÓRICAS (AÑO SELECCIONADO VS ANTERIOR) ──
  const availableYears = useMemo(() => {
    const yearsSet = new Set<number>();
    yearsSet.add(currentActualYear);
    yearsSet.add(currentActualYear - 1);
    yearsSet.add(currentActualYear - 2);
    
    reservas.forEach(r => {
      if (r.check_in) {
        const y = new Date(r.check_in + 'T12:00:00').getFullYear();
        if (!isNaN(y) && y >= 2020 && y <= 2030) yearsSet.add(y);
      }
    });

    finanzas.forEach(f => {
      if (f.date) {
        const y = new Date(f.date.substring(0, 10) + 'T12:00:00').getFullYear();
        if (!isNaN(y) && y >= 2020 && y <= 2030) yearsSet.add(y);
      }
    });

    return Array.from(yearsSet).sort((a, b) => b - a);
  }, [reservas, finanzas, currentActualYear]);

  const yearlyComparisonData = useMemo(() => {
    const availableRoomNights = (start: string, end: string) => availableNights(start, end, firstDataDay);

    const monthsNames = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
    
    const calculateDataForYear = (year: number) => {
      const months = Array.from({ length: 12 }, (_, monthIdx) => {
        const startOfMonthStr = `${year}-${String(monthIdx + 1).padStart(2, '0')}-01`;
        const endOfMonthDate = new Date(year, monthIdx + 1, 0);
        const endOfMonthStr = `${year}-${String(monthIdx + 1).padStart(2, '0')}-${String(endOfMonthDate.getDate()).padStart(2, '0')}`;

        // Filtrar transacciones del mes
        const monthFinances = finanzas.filter(f => {
          if (!f.date) return false;
          const datePart = (f.date || '').substring(0, 10);
          return datePart >= startOfMonthStr && datePart <= endOfMonthStr;
        });

        // Ingresos Devengados del mes
        const ingresos = reservas.reduce((sum, r) => sum + getStayRevenueInPeriod(r, startOfMonthStr, endOfMonthStr), 0);

        // Comisiones e impuestos retenidos del mes
        const comisiones = reservas.reduce((sum, r) => sum + getStayCommissionInPeriod(r, startOfMonthStr, endOfMonthStr), 0);
        const retenidos = reservas.reduce((sum, r) => sum + getStayRetainedInPeriod(r, startOfMonthStr, endOfMonthStr), 0);

        const ingresosNetosMes = Math.max(0, ingresos - comisiones - retenidos);

        const egresosJaroje = monthFinances
          .filter(isOperatingExpense)
          .reduce((sum, f) => sum + toMXN(f.amount, f.currency, rates), 0);

        const egresosFinancieros = monthFinances
          .filter(isFinancialExpense)
          .reduce((sum, f) => sum + toMXN(f.amount, f.currency, rates), 0);

        const egresosPersonales = monthFinances
          .filter(f => f.type === 'gasto' && (f.category || '').trim().toLowerCase() === 'personal')
          .reduce((sum, f) => sum + toMXN(f.amount, f.currency, rates), 0);

        const utilidad = ingresos - egresosJaroje;
        const utilidadNeta = ingresosNetosMes - egresosJaroje - egresosFinancieros;

        // Ocupación del mes
        const possibleRoomNights = availableRoomNights(startOfMonthStr, endOfMonthStr);
        const occupiedNights = reservas.reduce((sum, r) =>
          sum + (isCountedStay(r) && isBeds24Room(r) ? nightsInPeriod(r, startOfMonthStr, endOfMonthStr) : 0), 0);

        const ocupacion = possibleRoomNights > 0
          ? Math.min(100, Math.round((occupiedNights / possibleRoomNights) * 100))
          : 0;

        return {
          ingresos,
          ingresosNetos: ingresosNetosMes,
          comisiones,
          egresosJaroje,
          egresosPersonales,
          utilidad,
          utilidadNeta,
          egresosFinancieros,
          ocupacion
        };
      });

      // Calcular totales anuales consolidados
      const ingresosTotal = months.reduce((s, m) => s + m.ingresos, 0);
      const ingresosNetosTotal = months.reduce((s, m) => s + m.ingresosNetos, 0);
      const comisionesTotal = months.reduce((s, m) => s + m.comisiones, 0);
      const egresosJarojeTotal = months.reduce((s, m) => s + m.egresosJaroje, 0);
      const egresosFinancierosTotal = months.reduce((s, m) => s + m.egresosFinancieros, 0);
      const egresosPersonalesTotal = months.reduce((s, m) => s + m.egresosPersonales, 0);
      const utilidadTotal = ingresosTotal - egresosJarojeTotal;
      const utilidadNetaTotal = ingresosNetosTotal - egresosJarojeTotal - egresosFinancierosTotal;

      // Ocupación promedio anual
      const startOfYear = `${year}-01-01`;
      const endOfYear = `${year}-12-31`;
      const possibleNightsYear = availableRoomNights(startOfYear, endOfYear);
      const occupiedYear = reservas.reduce((sum, r) =>
        sum + (isCountedStay(r) && isBeds24Room(r) ? nightsInPeriod(r, startOfYear, endOfYear) : 0), 0);

      const ocupacionTotal = possibleNightsYear > 0
        ? Math.min(100, Math.round((occupiedYear / possibleNightsYear) * 100))
        : 0;

      return {
        months,
        totals: {
          ingresos: ingresosTotal,
          ingresosNetos: ingresosNetosTotal,
          comisiones: comisionesTotal,
          egresosJaroje: egresosJarojeTotal,
          egresosPersonales: egresosPersonalesTotal,
          utilidad: utilidadTotal,
          utilidadNeta: utilidadNetaTotal,
          ocupacion: ocupacionTotal
        }
      };
    };

    const prevData = calculateDataForYear(previousYoYYear);
    const currData = calculateDataForYear(selectedYoYYear);

    const generateChartData = (key: 'ingresos' | 'egresosJaroje' | 'egresosPersonales' | 'utilidad' | 'utilidadNeta' | 'ocupacion') => {
      return monthsNames.map((name, idx) => ({
        label: name,
        prevVal: prevData.months[idx][key],
        currVal: currData.months[idx][key]
      }));
    };

    return {
      prevData,
      currData,
      charts: {
        utilidad: generateChartData('utilidad'),
        utilidadNeta: generateChartData('utilidadNeta'),
        ingresos: generateChartData('ingresos'),
        egresosJaroje: generateChartData('egresosJaroje'),
        egresosPersonales: generateChartData('egresosPersonales'),
        ocupacion: generateChartData('ocupacion')
      }
    };
  }, [finanzas, reservas, selectedYoYYear, previousYoYYear, firstDataDay, rates]);

  // ── SECCIÓN AUXILIAR: BREAKDOWN DE CANALES BEDS24 (FILTRADO POR RANGO) ────
  const { channelData, totalNochesCanales, reservasRevenuePeriodo } = useMemo(() => {
    const range = periodBounds(reservas, startDate, endDate);

    let totalN = 0;
    let totalRev = 0;
    const channelMap: Record<string, { nights: number; grossRevenue: number; commission: number; retained: number; netRevenue: number; bookingsCount: number }> = {};

    reservas.forEach(r => {
      if (!isCountedStay(r)) return;
      const overlapNights = nightsInPeriod(r, range.start, range.end);
      if (overlapNights === 0) return;

      const gross = getStayRevenueInPeriod(r, range.start, range.end);
      const commission = getStayCommissionInPeriod(r, range.start, range.end);
      const retained = getStayRetainedInPeriod(r, range.start, range.end);
      totalN += overlapNights;
      totalRev += gross;

      const ch = r.channel || 'Directo';
      if (!channelMap[ch]) {
        channelMap[ch] = { nights: 0, grossRevenue: 0, commission: 0, retained: 0, netRevenue: 0, bookingsCount: 0 };
      }
      channelMap[ch].nights += overlapNights;
      channelMap[ch].grossRevenue += gross;
      channelMap[ch].commission += commission;
      channelMap[ch].retained += retained;
      channelMap[ch].netRevenue += Math.max(0, gross - commission - retained);
      channelMap[ch].bookingsCount += 1;
    });

    const data = Object.entries(channelMap)
      .map(([name, d]) => ({
        name,
        nights: d.nights,
        grossRevenue: Math.round(d.grossRevenue),
        commission: Math.round(d.commission),
        retained: Math.round(d.retained),
        netRevenue: Math.round(d.netRevenue),
        bookingsCount: d.bookingsCount,
        pct: totalN > 0 ? Math.round((d.nights / totalN) * 100) : 0,
        color: CHANNEL_HEX[channelKey(name)]
      }))
      .sort((a, b) => b.grossRevenue - a.grossRevenue);

    return { 
      channelData: data, 
      totalNochesCanales: totalN, 
      reservasRevenuePeriodo: Math.round(totalRev) 
    };
  }, [reservas, startDate, endDate]);

  const Skeleton = () => <div className="h-7 bg-zinc-150 rounded-lg animate-pulse w-24" />;

  return (
    <div className="space-y-6 pb-24 bg-[#fafafa]">
      
      {/* ── CABECERA DEL MÓDULO ────────────────────────────────────────────── */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 select-none">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-[22px] font-extrabold text-zinc-900 tracking-tight">Analytics</h2>
            <span className="bg-blue-50 text-blue-700 border border-blue-200/80 px-2 py-0.5 rounded-full text-[10px] font-black tracking-wider uppercase">
              Beds24 BI
            </span>
          </div>
          <p className="text-[12px] font-semibold text-zinc-400 mt-0.5">
            Auditoría Contable, Ocupación y Análisis Histórico Multianual
          </p>
        </div>

        {/* Acciones de Sincronización y Recarga */}
        <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap">
          <button
            onClick={() => handleSync('full')}
            disabled={isSyncing || isLoading}
            className={`px-3.5 py-2.5 flex items-center gap-2 text-[11px] font-black uppercase tracking-wider text-white bg-blue-600 hover:bg-blue-700 disabled:bg-zinc-200 disabled:text-zinc-400 rounded-xl shadow-sm transition-all ${
              isSyncing ? 'animate-pulse' : 'active:scale-95'
            } cursor-pointer`}
            title="Sincronizar todo el historial de Beds24 (2024-2027)"
          >
            <RefreshCw size={13} className={isSyncing ? 'animate-spin' : ''} />
            <span>{isSyncing ? 'Sincronizando...' : 'Sincronizar Histórico Beds24'}</span>
          </button>

          <button
            onClick={() => handleSync('recent')}
            disabled={isSyncing || isLoading}
            className={`px-3 py-2.5 flex items-center gap-1.5 text-[11px] font-bold text-zinc-700 bg-white hover:bg-zinc-50 border border-zinc-200/80 disabled:opacity-50 rounded-xl shadow-sm transition-all active:scale-95 cursor-pointer`}
            title="Sincronización rápida de los últimos 60 días"
          >
            <RefreshCw size={12} />
            <span className="hidden md:inline">Sync Rápido</span>
          </button>

          <button
            onClick={fetchData}
            disabled={isLoading || isSyncing}
            className={`w-10 h-10 flex items-center justify-center text-zinc-500 bg-white hover:bg-zinc-50 border border-zinc-200/80 rounded-xl shadow-sm transition-all ${
              isLoading ? 'opacity-50' : 'active:scale-95'
            } cursor-pointer`}
            title="Recargar vista local"
          >
            <RefreshCw size={14} className={isLoading ? 'animate-spin' : ''} />
          </button>
        </div>
      </div>

      {/* Banner de progreso de sincronización */}
      {syncProgress && (
        <div className="bg-blue-50 border border-blue-200 rounded-2xl p-4 flex items-center gap-3 animate-in fade-in duration-200 text-blue-900">
          <RefreshCw size={16} className="animate-spin text-blue-600 shrink-0" />
          <p className="text-[12px] font-bold">{syncProgress}</p>
        </div>
      )}

      {/* Error de token Beds24 */}
      {tokenError && (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 flex items-start gap-3 animate-in fade-in duration-200">
          <AlertCircle size={16} className="text-amber-600 shrink-0 mt-0.5" />
          <p className="text-[13px] font-semibold text-amber-800">Token Beds24 vencido o no configurado. Revisa tus credenciales en el archivo de entorno.</p>
        </div>
      )}

      {/* Resumen de Base de Datos */}
      {summaryData && (
        <div className="flex items-center gap-4 text-[11px] font-bold text-zinc-400 bg-white border border-zinc-200/60 px-4 py-2 rounded-2xl select-none">
          <span>Total Reservas en BI: <strong className="text-zinc-800">{summaryData.totalReservas.toLocaleString('es-MX')}</strong></span>
          <span>•</span>
          <span>Movimientos Financieros: <strong className="text-zinc-800">{summaryData.totalFinances.toLocaleString('es-MX')}</strong></span>
        </div>
      )}

      {/* ── NAVEGADOR DE PESTAÑAS (TABS) ──────────────────────────────────── */}
      <div className="flex bg-zinc-100 p-1 border border-zinc-200/50 rounded-2xl shadow-sm select-none">
        <button
          onClick={() => setActiveTab('cantidades')}
          className={`flex-1 py-3 text-[13px] font-bold rounded-xl flex items-center justify-center gap-2 transition-all cursor-pointer ${
            activeTab === 'cantidades' 
              ? 'bg-white text-zinc-950 shadow-sm border border-zinc-200/20' 
              : 'text-zinc-500 hover:text-zinc-800'
          }`}
        >
          <DollarSign size={15} />
          Cantidades & KPIs
        </button>
        <button
          onClick={() => setActiveTab('graficas')}
          className={`flex-1 py-3 text-[13px] font-bold rounded-xl flex items-center justify-center gap-2 transition-all cursor-pointer ${
            activeTab === 'graficas' 
              ? 'bg-white text-zinc-950 shadow-sm border border-zinc-200/20' 
              : 'text-zinc-500 hover:text-zinc-800'
          }`}
        >
          <BarChart3 size={15} />
          Gráficas Históricas (YoY)
        </button>
      </div>

      {/* ────────────────── CONTENIDO: PESTAÑA CANTIDADES ────────────────── */}
      {activeTab === 'cantidades' && (
        <div className="space-y-6 animate-in fade-in duration-300">
          
          {/* Selector de Rango de Fechas & Presets */}
          <div className="bg-white border border-zinc-200/80 p-5 rounded-[28px] shadow-[0_1px_2px_rgba(16,24,40,0.04)] flex flex-col gap-4 select-none">
            <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 bg-zinc-50 rounded-xl border border-zinc-200 flex items-center justify-center text-zinc-700">
                  <Calendar size={18} />
                </div>
                <div>
                  <h3 className="text-[13px] font-extrabold text-zinc-900 tracking-tight uppercase">Rango de Fechas</h3>
                  <p className="text-[11px] text-zinc-400 font-semibold mt-0.5">Filtrado interactivo de métricas y contabilidad</p>
                </div>
              </div>

              {/* Presets Rápidos */}
              <div className="flex items-center gap-1.5 flex-wrap">
                {QUICK_RANGES.map(({ id, label }) => (
                  <button
                    key={id}
                    onClick={() => setQuickRange(id)}
                    aria-pressed={activeQuickRange === id}
                    className={`px-2.5 py-1.5 rounded-lg text-[10px] font-extrabold uppercase transition-all ${
                      activeQuickRange === id ? 'bg-zinc-900 text-white' : 'bg-zinc-100 hover:bg-zinc-200 text-zinc-700'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {/* Inputs de Fechas */}
            <div className="flex flex-row items-center gap-3 flex-wrap md:flex-nowrap pt-2 border-t border-zinc-100">
              <div className="relative flex-1 bg-[#fafafa] border border-zinc-200/80 p-2 rounded-2xl shadow-sm flex items-center justify-between gap-2 px-3.5 min-w-[140px] cursor-pointer hover:bg-zinc-50 transition-colors">
                <span className="text-[9px] font-extrabold text-zinc-400 uppercase tracking-widest">Desde</span>
                <span className="text-[12px] font-black text-zinc-800 pr-0.5">
                  {startDate ? startDate : 'Seleccionar'}
                </span>
                <input
                  type="date"
                  value={startDate}
                  onChange={e => setStartDate(e.target.value)}
                  className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
                />
              </div>
              <div className="relative flex-1 bg-[#fafafa] border border-zinc-200/80 p-2 rounded-2xl shadow-sm flex items-center justify-between gap-2 px-3.5 min-w-[140px] cursor-pointer hover:bg-zinc-50 transition-colors">
                <span className="text-[9px] font-extrabold text-zinc-400 uppercase tracking-widest">Hasta</span>
                <span className="text-[12px] font-black text-zinc-800 pr-0.5">
                  {endDate ? endDate : 'Seleccionar'}
                </span>
                <input
                  type="date"
                  value={endDate}
                  onChange={e => setEndDate(e.target.value)}
                  className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
                />
              </div>
              {(startDate !== '' || endDate !== '') && (
                <button
                  onClick={() => {
                    setStartDate('');
                    setEndDate('');
                  }}
                  className="px-3 py-2 bg-zinc-100 hover:bg-zinc-200 text-zinc-700 border border-zinc-200 rounded-xl text-[11px] font-extrabold transition-all active:scale-95 cursor-pointer shrink-0"
                >
                  Restablecer
                </button>
              )}
            </div>

            {/* Selector de Canal OTA */}
            <div className="flex flex-col gap-2 pt-3 border-t border-zinc-100">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-black uppercase text-zinc-400 tracking-wider">Filtrar por Canal de Venta:</span>
                {selectedChannel !== 'all' && (
                  <button 
                    onClick={() => setSelectedChannel('all')}
                    className="text-[10px] font-bold text-blue-600 hover:text-blue-800 transition-colors cursor-pointer"
                  >
                    Ver Todos los Canales
                  </button>
                )}
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                {availableChannels.map(ch => {
                  const isSelected = selectedChannel.toLowerCase() === ch.toLowerCase();
                  const colorBadge = CHANNEL_HEX[channelKey(ch)];

                  return (
                    <button
                      key={ch}
                      onClick={() => setSelectedChannel(ch)}
                      className={`px-3 py-1.5 rounded-xl text-[11px] font-black flex items-center gap-1.5 transition-all cursor-pointer ${
                        isSelected
                          ? 'bg-zinc-900 text-white shadow-sm ring-2 ring-zinc-900 ring-offset-1 scale-[1.02]'
                          : 'bg-zinc-100 hover:bg-zinc-200/80 text-zinc-700 border border-zinc-200/60'
                      }`}
                    >
                      {ch !== 'all' ? (
                        <span 
                          className="w-2 h-2 rounded-full shrink-0" 
                          style={{ backgroundColor: colorBadge }} 
                        />
                      ) : (
                        <span>🌐</span>
                      )}
                      <span>{ch === 'all' ? 'Todos los Canales' : ch}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Resumen: las 4 cifras clave del periodo */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5">
            <StatTile label="ADR" info={<InfoStat stat="adr" />} value={isLoading ? '…' : `$${hotelMetrics.adr.toLocaleString('es-MX')}`} tone="blue" icon={<DollarSign size={13} />} hint="Tarifa media por noche" />
            <StatTile label="RevPAR" info={<InfoStat stat="revpar" />} value={isLoading ? '…' : `$${hotelMetrics.revpar.toLocaleString('es-MX')}`} tone="violet" icon={<BarChart3 size={13} />} hint="Ingreso por hab. disponible" />
            <StatTile label="Ocupación" info={<InfoStat stat="ocupacion" />} value={isLoading ? '…' : `${ocupacionPeriodo}%`} tone="teal" icon={<Moon size={13} />} hint={`${nochesOcupadas} noches`} />
            <StatTile label="Estancia media" info={<InfoStat stat="estancia" />} value={isLoading ? '…' : <>{hotelMetrics.alos} <span className="text-[14px] font-bold">noches</span></>} tone="amber" icon={<Clock size={13} />} hint={`Cancelación ${hotelMetrics.cancellationRate}%`} />
          </div>

          {/* Tarjetas Principales de Cantidades */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            
            {/* 1. UTILIDAD NETA OPERATIVA */}
            <div className="bg-gradient-to-br from-indigo-950 via-indigo-900 to-indigo-800 text-white p-6 rounded-2xl shadow-[0_6px_20px_rgba(55,48,163,0.1)] flex flex-col justify-between relative overflow-hidden group min-h-[160px]">
              <div className="absolute right-0 top-0 translate-x-4 -translate-y-4 w-32 h-32 bg-indigo-500/10 rounded-full blur-2xl pointer-events-none" />
              <div className="flex items-center justify-between mb-2">
                <span className="flex items-center gap-1.5">
                  <span className="text-[10px] font-black uppercase tracking-widest text-indigo-200">
                  {selectedChannel !== 'all' ? `Ingreso Neto (${selectedChannel})` : 'Utilidad Neta Periodo'}
                </span>
                  <InfoStat stat="utilidad" className="text-indigo-300 hover:text-white" />
                </span>
                <span className={`px-2.5 py-0.5 rounded-full text-[9px] font-black ${
                  utilidadNetaPeriodo >= 0 ? 'bg-emerald-500/20 text-emerald-300' : 'bg-rose-500/20 text-rose-300'
                }`}>
                  {utilidadNetaPeriodo >= 0 ? '+' : '-'} {selectedChannel !== 'all' ? 'Ingresos - Comisiones - Retenidos' : 'Ingresos Netos - Egresos - Financieros'}
                </span>
              </div>
              <div>
                {isLoading ? <Skeleton /> : (
                  <p className="text-3xl font-black tracking-tight">
                    MX${Math.round(utilidadNetaPeriodo).toLocaleString('es-MX')}
                  </p>
                )}
                <p className="text-[10px] text-indigo-300 font-bold mt-2">
                  {selectedChannel !== 'all'
                    ? `Lo que deja ${selectedChannel} sin comisiones ni impuestos retenidos. No resta gastos: son de todo el hotel`
                    : 'Ingresos Netos (sin comisiones ni impuestos retenidos) - Egresos Operativos - Gastos Financieros. La obra y los ajustes de saldo no restan'}
                </p>
              </div>
            </div>

            {/* 2. INGRESOS DEVENGADOS (ESTANCIA BEDS24) */}
            <div className="bg-white border border-zinc-200/80 p-5 rounded-2xl shadow-[0_1px_2px_rgba(16,24,40,0.04)] flex flex-col justify-between min-h-[140px] hover:border-zinc-300 hover:shadow-sm transition-all duration-300">
              <div className="flex items-center justify-between mb-2">
                <span className="flex items-center gap-1.5">
                  <span className="text-[10px] font-black uppercase tracking-widest text-zinc-400">
                  {selectedChannel !== 'all' ? `Ingresos (${selectedChannel})` : 'Ingresos Devengados'}
                </span>
                  <InfoStat stat="ingresos" />
                </span>
                <TrendingUp size={16} className="text-emerald-500" />
              </div>
              <div>
                {isLoading ? <Skeleton /> : (
                  <p className="text-[26px] font-extrabold text-zinc-900 tracking-tight tabular-nums">
                    MX${Math.round(ingresosDevengados).toLocaleString('es-MX')}
                  </p>
                )}
                <p className="text-[10px] text-zinc-400 font-bold mt-2">
                  {selectedChannel !== 'all'
                    ? `Tarifas brutas de ${selectedChannel} por noches de estancia`
                    : 'Tarifas por noches de estancia en el periodo (todas las habitaciones, con 500 y 600)'}
                </p>
              </div>
            </div>

            {/* 3. COMISIONES OTA DEDUCIDAS */}
            <div className="bg-white border border-zinc-200/80 p-5 rounded-2xl shadow-[0_1px_2px_rgba(16,24,40,0.04)] flex flex-col justify-between min-h-[140px] hover:border-zinc-300 hover:shadow-sm transition-all duration-300">
              <div className="flex items-center justify-between mb-2">
                <span className="flex items-center gap-1.5">
                  <span className="text-[10px] font-black uppercase tracking-widest text-zinc-400">
                  {selectedChannel !== 'all' ? `Comisión (${selectedChannel})` : 'Comisiones Canales (OTA)'}
                </span>
                  <InfoStat stat="comisiones" />
                </span>
                <Percent size={16} className="text-amber-500" />
              </div>
              <div>
                {isLoading ? <Skeleton /> : (
                  <p className="text-[26px] font-extrabold text-zinc-900 tracking-tight tabular-nums">
                    MX${Math.round(comisionesOTAPeriodo).toLocaleString('es-MX')}
                  </p>
                )}
                <p className="text-[10px] text-zinc-400 font-bold mt-2">
                  {selectedChannel !== 'all'
                    ? `Comisión de ${selectedChannel} (incl. 16% IVA en Booking/Expedia)`
                    : 'Incluye 16% IVA en Booking.com y Expedia según facturación'}
                </p>
                <p className="text-[11px] text-rose-500 font-bold mt-1">
                  + Impuestos retenidos: MX${Math.round(retenidosPeriodo).toLocaleString('es-MX')}
                </p>
              </div>
            </div>

            {/* 4. EGRESOS JAROJE (OPERATIVOS) */}
            <div className="bg-white border border-zinc-200/80 p-5 rounded-2xl shadow-[0_1px_2px_rgba(16,24,40,0.04)] flex flex-col justify-between min-h-[140px] hover:border-zinc-300 hover:shadow-sm transition-all duration-300">
              <div className="flex items-center justify-between mb-2">
                <span className="flex items-center gap-1.5">
                  <span className="text-[10px] font-black uppercase tracking-widest text-zinc-400">Egresos Operativos Jaroje</span>
                  <InfoStat stat="operativos" />
                </span>
                <Briefcase size={16} className="text-rose-500" />
              </div>
              <div>
                {isLoading ? <Skeleton /> : (
                  <p className="text-[26px] font-extrabold text-zinc-900 tracking-tight tabular-nums">
                    MX${Math.round(egresosJarojePeriodo).toLocaleString('es-MX')}
                  </p>
                )}
                <p className="text-[10px] text-zinc-400 font-bold mt-2">Gastos operativos (excluye retiros personales, traspasos, ajustes de saldo, apuntes de comisiones, tarjeta de crédito y obra)</p>
                <p className="text-[11px] text-rose-500 font-bold mt-1">
                  + Gastos financieros (tarjeta de crédito): MX${Math.round(egresosFinancierosPeriodo).toLocaleString('es-MX')}
                </p>
                {obraPeriodo > 0 && (
                  <p className="text-[11px] text-zinc-500 font-bold mt-1">
                    Obra (fuera de la utilidad): MX${Math.round(obraPeriodo).toLocaleString('es-MX')}
                  </p>
                )}
                {ajustesPeriodo > 0 && (
                  <p className="text-[11px] text-zinc-500 font-bold mt-1">
                    Ajustes de saldo (fuera de la utilidad): MX${Math.round(ajustesPeriodo).toLocaleString('es-MX')}
                  </p>
                )}
              </div>
            </div>

            {/* 5. EGRESOS PERSONALES */}
            <div className="bg-white border border-zinc-200/80 p-5 rounded-2xl shadow-[0_1px_2px_rgba(16,24,40,0.04)] flex flex-col justify-between min-h-[140px] hover:border-zinc-300 hover:shadow-sm transition-all duration-300">
              <div className="flex items-center justify-between mb-2">
                <span className="flex items-center gap-1.5">
                  <span className="text-[10px] font-black uppercase tracking-widest text-zinc-400">Egresos Personales</span>
                  <InfoStat stat="personales" />
                </span>
                <User size={16} className="text-purple-500" />
              </div>
              <div>
                {isLoading ? <Skeleton /> : (
                  <p className="text-[26px] font-extrabold text-zinc-900 tracking-tight tabular-nums">
                    MX${Math.round(egresosPersonalesPeriodo).toLocaleString('es-MX')}
                  </p>
                )}
                <p className="text-[10px] text-zinc-400 font-bold mt-2">Retiros privados (Categoría: &quot;Personal&quot;)</p>
              </div>
            </div>

            {/* 6. OCUPACIÓN HOTELERA */}
            <div className="bg-white border border-zinc-200/80 p-5 rounded-2xl shadow-[0_1px_2px_rgba(16,24,40,0.04)] flex flex-col justify-between min-h-[140px] hover:border-zinc-300 hover:shadow-sm transition-all duration-300">
              <div className="flex items-center justify-between mb-2">
                <span className="flex items-center gap-1.5">
                  <span className="text-[10px] font-black uppercase tracking-widest text-zinc-400">Porcentaje Ocupación</span>
                  <InfoStat stat="ocupacion" />
                </span>
                <span className="text-[11px] font-bold text-zinc-500 flex items-center gap-1">
                  <Moon size={11} /> {nochesOcupadas} noches
                </span>
              </div>
              <div>
                {isLoading ? <Skeleton /> : (
                  <p className="text-[26px] font-extrabold text-zinc-900 tracking-tight tabular-nums">
                    {ocupacionPeriodo}%
                  </p>
                )}
                <div className="mt-2.5 w-full h-1.5 bg-zinc-100 rounded-full overflow-hidden">
                  <div className="h-full bg-zinc-900 rounded-full transition-all duration-700" style={{ width: `${ocupacionPeriodo}%` }} />
                </div>
                <p className="text-[10px] text-zinc-400 font-bold mt-2">Basado en {BEDS24_ROOMS} habitaciones de Beds24 ({totalPossibleNights} noches disp.)</p>
              </div>
            </div>

            {/* 7. ADR (TARIFA PROMEDIO DIARIA) */}
            <div className="bg-white border border-zinc-200/80 p-5 rounded-2xl shadow-[0_1px_2px_rgba(16,24,40,0.04)] flex flex-col justify-between min-h-[140px] hover:border-zinc-300 hover:shadow-sm transition-all duration-300">
              <div className="flex items-center justify-between mb-2">
                <span className="flex items-center gap-1.5">
                  <span className="text-[10px] font-black uppercase tracking-widest text-zinc-400">ADR (Tarifa Promedio)</span>
                  <InfoStat stat="adr" />
                </span>
                <DollarSign size={16} className="text-zinc-600" />
              </div>
              <div>
                {isLoading ? <Skeleton /> : (
                  <p className="text-[26px] font-extrabold text-zinc-900 tracking-tight tabular-nums">
                    MX${hotelMetrics.adr.toLocaleString('es-MX')}
                  </p>
                )}
                <p className="text-[10px] text-zinc-400 font-bold mt-2">Ingresos ÷ noches vendidas (todas las habitaciones, con 500 y 600)</p>
              </div>
            </div>

            {/* 8. RevPAR (REVENUE POR HABITACIÓN DISPONIBLE) */}
            <div className="bg-white border border-zinc-200/80 p-5 rounded-2xl shadow-[0_1px_2px_rgba(16,24,40,0.04)] flex flex-col justify-between min-h-[140px] hover:border-zinc-300 hover:shadow-sm transition-all duration-300">
              <div className="flex items-center justify-between mb-2">
                <span className="flex items-center gap-1.5">
                  <span className="text-[10px] font-black uppercase tracking-widest text-zinc-400">RevPAR (Hab. Disponible)</span>
                  <InfoStat stat="revpar" />
                </span>
                <BarChart3 size={16} className="text-zinc-600" />
              </div>
              <div>
                {isLoading ? <Skeleton /> : (
                  <p className="text-[26px] font-extrabold text-zinc-900 tracking-tight tabular-nums">
                    MX${hotelMetrics.revpar.toLocaleString('es-MX')}
                  </p>
                )}
                <p className="text-[10px] text-zinc-400 font-bold mt-2">Ingresos ÷ noches disponibles de las {BEDS24_ROOMS} habitaciones de Beds24</p>
              </div>
            </div>

            {/* 9. ESTANCIA PROMEDIO (ALOS) & CANCELACIONES */}
            <div className="bg-white border border-zinc-200/80 p-5 rounded-2xl shadow-[0_1px_2px_rgba(16,24,40,0.04)] flex flex-col justify-between min-h-[140px] hover:border-zinc-300 hover:shadow-sm transition-all duration-300">
              <div className="flex items-center justify-between mb-2">
                <span className="flex items-center gap-1.5">
                  <span className="text-[10px] font-black uppercase tracking-widest text-zinc-400">Estancia Media (ALOS)</span>
                  <InfoStat stat="estancia" />
                </span>
                <span className="text-[10px] font-bold text-rose-500 flex items-center gap-1">
                  Cancelación: {hotelMetrics.cancellationRate}%
                </span>
              </div>
              <div>
                {isLoading ? <Skeleton /> : (
                  <p className="text-[26px] font-extrabold text-zinc-900 tracking-tight tabular-nums">
                    {hotelMetrics.alos} <span className="text-lg font-bold text-zinc-400">noches</span>
                  </p>
                )}
                <p className="text-[10px] text-zinc-400 font-bold mt-2">
                  {hotelMetrics.activeBookings} activas de {hotelMetrics.totalBookings} reservas totales
                </p>
              </div>
            </div>

          </div>

          {/* Desglose por Canal de Venta (Beds24 Reports) */}
          {channelData.length > 0 ? (
            <div className="bg-white border border-zinc-200/80 p-6 rounded-2xl shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
              <div className="flex items-center justify-between mb-5 select-none">
                <div>
                  <h3 className="text-[14px] font-extrabold text-zinc-950 uppercase tracking-wider flex items-center gap-1.5">Desglose por Canal de Venta (Beds24) <InfoStat stat="canales" /></h3>
                  <p className="text-[11px] text-zinc-400 font-semibold mt-0.5">Ingresos brutos, comisiones, impuestos retenidos y cuota de mercado</p>
                </div>
                <span className="text-[10px] font-extrabold text-zinc-500 flex items-center gap-1">
                  <Moon size={11} /> {totalNochesCanales} noches totales
                </span>
              </div>
              <div className="space-y-4">
                {channelData.map(ch => (
                  <div key={ch.name} className="flex items-center gap-3">
                    <div className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: ch.color }} />
                    <div className="flex-1">
                      <div className="flex justify-between mb-1.5 select-none">
                        <div className="flex items-center gap-2">
                          <span className="text-[13px] font-bold text-zinc-800">{ch.name}</span>
                          <span className="text-[11px] text-zinc-400 font-semibold">({ch.nights} noches)</span>
                        </div>
                        <div className="text-right">
                          <span className="text-[13px] font-black text-zinc-950">MX${ch.grossRevenue.toLocaleString('es-MX')}</span>
                          {ch.commission > 0 && (
                            <span className="text-[10px] text-rose-500 font-bold ml-2">(-MX${ch.commission.toLocaleString('es-MX')} comisión)</span>
                          )}
                          {ch.retained > 0 && (
                            <span className="text-[10px] text-rose-500 font-bold ml-2">(-MX${ch.retained.toLocaleString('es-MX')} retenido)</span>
                          )}
                        </div>
                      </div>
                      <div className="w-full h-1.5 bg-zinc-100 rounded-full overflow-hidden">
                        <div
                          className="h-full rounded-full transition-all duration-700"
                          style={{ width: `${ch.pct}%`, backgroundColor: ch.color }}
                        />
                      </div>
                    </div>
                    <span className="text-[11px] font-extrabold text-zinc-400 w-8 text-right shrink-0 select-none">{ch.pct}%</span>
                  </div>
                ))}
              </div>
            </div>
          ) : !isLoading && (
            <div className="bg-white border border-zinc-200/60 border-dashed rounded-3xl p-8 text-center">
              <BarChart3 size={24} className="text-zinc-300 mx-auto mb-3" strokeWidth={1.5} />
              <p className="text-[13px] font-medium text-zinc-500">Sin datos de canales para este rango de fechas.</p>
            </div>
          )}

          {/* Rendimiento por Habitación Física (BI Hotelero) */}
          <div className="bg-white border border-zinc-200/80 p-6 rounded-2xl shadow-[0_1px_2px_rgba(16,24,40,0.04)] space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 select-none">
              <div>
                <h3 className="text-[14px] font-extrabold text-zinc-950 uppercase tracking-wider flex items-center gap-1.5">Rendimiento por Habitación <InfoStat stat="habitaciones" /></h3>
                <p className="text-[11px] text-zinc-400 font-semibold mt-0.5">Métricas de ocupación, ingresos devengados y ADR por unidad física</p>
              </div>
              <button
                onClick={exportRoomPerformanceCSV}
                className="px-3.5 py-2 bg-zinc-900 hover:bg-zinc-800 text-white rounded-xl text-[10px] font-black uppercase tracking-wider flex items-center gap-1.5 active:scale-95 transition-all cursor-pointer shadow-sm self-start sm:self-auto"
              >
                <Download size={12} />
                <span>Exportar Reporte</span>
              </button>
            </div>

            <div className="overflow-x-auto border border-zinc-150 rounded-2xl">
              <table className="w-full text-left border-collapse min-w-[600px]">
                <thead>
                  <tr className="bg-zinc-50 border-b border-zinc-150 select-none">
                    <th 
                      onClick={() => {
                        if (sortField === 'roomName') {
                          setSortDirection(prev => prev === 'asc' ? 'desc' : 'asc');
                        } else {
                          setSortField('roomName');
                          setSortDirection('asc');
                        }
                      }}
                      className="p-4 text-[10px] font-black uppercase text-zinc-400 tracking-wider cursor-pointer hover:bg-zinc-100/80 transition-colors"
                    >
                      Habitación {sortField === 'roomName' && (sortDirection === 'asc' ? '↑' : '↓')}
                    </th>
                    <th 
                      onClick={() => {
                        if (sortField === 'occupiedNights') {
                          setSortDirection(prev => prev === 'asc' ? 'desc' : 'asc');
                        } else {
                          setSortField('occupiedNights');
                          setSortDirection('desc');
                        }
                      }}
                      className="p-4 text-[10px] font-black uppercase text-zinc-400 tracking-wider cursor-pointer hover:bg-zinc-100/80 transition-colors"
                    >
                      Noches Ocupadas {sortField === 'occupiedNights' && (sortDirection === 'asc' ? '↑' : '↓')}
                    </th>
                    <th 
                      onClick={() => {
                        if (sortField === 'checkins') {
                          setSortDirection(prev => prev === 'asc' ? 'desc' : 'asc');
                        } else {
                          setSortField('checkins');
                          setSortDirection('desc');
                        }
                      }}
                      className="p-4 text-[10px] font-black uppercase text-zinc-400 tracking-wider cursor-pointer hover:bg-zinc-100/80 transition-colors"
                    >
                      Check-ins {sortField === 'checkins' && (sortDirection === 'asc' ? '↑' : '↓')}
                    </th>
                    <th 
                      onClick={() => {
                        if (sortField === 'guests') {
                          setSortDirection(prev => prev === 'asc' ? 'desc' : 'asc');
                        } else {
                          setSortField('guests');
                          setSortDirection('desc');
                        }
                      }}
                      className="p-4 text-[10px] font-black uppercase text-zinc-400 tracking-wider cursor-pointer hover:bg-zinc-100/80 transition-colors"
                    >
                      Huéspedes {sortField === 'guests' && (sortDirection === 'asc' ? '↑' : '↓')}
                    </th>
                    <th 
                      onClick={() => {
                        if (sortField === 'occupancyRate') {
                          setSortDirection(prev => prev === 'asc' ? 'desc' : 'asc');
                        } else {
                          setSortField('occupancyRate');
                          setSortDirection('desc');
                        }
                      }}
                      className="p-4 text-[10px] font-black uppercase text-zinc-400 tracking-wider cursor-pointer hover:bg-zinc-100/80 transition-colors"
                    >
                      Ocupación % {sortField === 'occupancyRate' && (sortDirection === 'asc' ? '↑' : '↓')}
                    </th>
                    <th 
                      onClick={() => {
                        if (sortField === 'revenue') {
                          setSortDirection(prev => prev === 'asc' ? 'desc' : 'asc');
                        } else {
                          setSortField('revenue');
                          setSortDirection('desc');
                        }
                      }}
                      className="p-4 text-[10px] font-black uppercase text-zinc-400 tracking-wider cursor-pointer hover:bg-zinc-100/80 transition-colors"
                    >
                      Ingreso Devengado {sortField === 'revenue' && (sortDirection === 'asc' ? '↑' : '↓')}
                    </th>
                    <th 
                      onClick={() => {
                        if (sortField === 'adr') {
                          setSortDirection(prev => prev === 'asc' ? 'desc' : 'asc');
                        } else {
                          setSortField('adr');
                          setSortDirection('desc');
                        }
                      }}
                      className="p-4 text-[10px] font-black uppercase text-zinc-400 tracking-wider cursor-pointer hover:bg-zinc-100/80 transition-colors"
                    >
                      ADR Promedio {sortField === 'adr' && (sortDirection === 'asc' ? '↑' : '↓')}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100 text-[13px] font-semibold text-zinc-700">
                  {isLoading ? (
                    <tr>
                      <td colSpan={7} className="p-8 text-center text-zinc-400 animate-pulse uppercase text-[11px] font-black tracking-widest">
                        Cargando métricas de unidades...
                      </td>
                    </tr>
                  ) : sortedRoomPerformance.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="p-8 text-center text-zinc-400 font-medium">
                        No hay reservas activas en este periodo para las habitaciones.
                      </td>
                    </tr>
                  ) : sortedRoomPerformance.map(r => (
                    <tr key={r.roomName} className="hover:bg-zinc-50/50 transition-colors">
                      <td className="p-4 font-bold text-zinc-900">
                        Habitación {r.roomName}
                      </td>
                      <td className="p-4">
                        {r.occupiedNights} noches
                      </td>
                      <td className="p-4 tabular-nums">
                        {r.checkins}
                      </td>
                      <td className="p-4 tabular-nums">
                        {r.guests}
                      </td>
                      <td className="p-4">
                        <div className="flex items-center gap-2">
                          <span className="w-10 tabular-nums">{r.occupancyRate}%</span>
                          <div className="w-16 h-1.5 bg-zinc-100 rounded-full overflow-hidden shrink-0">
                            <div 
                              className="h-full bg-zinc-800 rounded-full transition-all duration-500" 
                              style={{ width: `${r.occupancyRate}%` }} 
                            />
                          </div>
                        </div>
                      </td>
                      <td className="p-4 font-extrabold text-zinc-950 tabular-nums">
                        MX${r.revenue.toLocaleString('es-MX')}
                      </td>
                      <td className="p-4 tabular-nums">
                        MX${r.adr.toLocaleString('es-MX')}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

        </div>
      )}

      {/* ────────────────── CONTENIDO: PESTAÑA GRÁFICAS (YoY) ─────────────── */}
      {activeTab === 'graficas' && (
        <div className="space-y-6 animate-in fade-in duration-300">
          
          {/* Barra de Control de Años YoY */}
          <div className="bg-zinc-900 border border-zinc-950 p-5 rounded-[28px] shadow-sm select-none text-white flex flex-col md:flex-row md:items-center md:justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 bg-white/10 rounded-xl border border-white/10 flex items-center justify-center text-zinc-200">
                <BarChart3 size={18} />
              </div>
              <div>
                <h3 className="text-[13px] font-black tracking-wider uppercase text-zinc-100">Gráficas Comparativas Históricas</h3>
                <p className="text-[11px] text-zinc-400 font-semibold mt-0.5">
                  Comparativa de 12 meses: Año {selectedYoYYear} vs Año Anterior {previousYoYYear}
                </p>
              </div>
            </div>

            {/* Selector de Año */}
            <div className="flex items-center gap-2">
              <span className="text-[11px] font-bold text-zinc-400 uppercase tracking-wider">Año a Comparar:</span>
              <div className="relative">
                <select
                  value={selectedYoYYear}
                  onChange={e => setSelectedYoYYear(Number(e.target.value))}
                  className="bg-zinc-800 text-white border border-zinc-700 font-black text-[13px] rounded-xl px-4 py-2 pr-8 appearance-none cursor-pointer focus:outline-none focus:border-blue-500"
                >
                  {availableYears.map(year => (
                    <option key={year} value={year}>
                      {year} (vs {year - 1})
                    </option>
                  ))}
                </select>
                <ChevronDown size={14} className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-400 pointer-events-none" />
              </div>
            </div>
          </div>

          {isLoading ? (
            <div className="space-y-4">
              <div className="bg-white border border-zinc-200/80 p-8 rounded-2xl h-60 animate-pulse" />
              <div className="bg-white border border-zinc-200/80 p-8 rounded-2xl h-60 animate-pulse" />
            </div>
          ) : (
            <div className="space-y-6">
              
              {/* 1. UTILIDAD NETA */}
              <DoubleBarChart
                title="UTILIDAD NETA ANUAL"
                info="utilidadAnual"
                description={`Ingresos Netos (sin comisiones ni retenciones) - Egresos Operativos - Gastos Financieros (${selectedYoYYear} vs ${previousYoYYear})`}
                prevYear={previousYoYYear}
                currYear={selectedYoYYear}
                prevTotal={yearlyComparisonData.prevData.totals.utilidadNeta}
                currTotal={yearlyComparisonData.currData.totals.utilidadNeta}
                data={yearlyComparisonData.charts.utilidadNeta}
                bgClassPrev="bg-emerald-300 border border-emerald-400"
                bgClassCurr="bg-emerald-600 border border-emerald-700"
              />

              {/* 2. INGRESOS DEVENGADOS */}
              <DoubleBarChart
                title="INGRESOS DEVENGADOS"
                info="ingresosAnual"
                description={`Total de valor de alojamiento devengado por mes (${selectedYoYYear} vs ${previousYoYYear})`}
                prevYear={previousYoYYear}
                currYear={selectedYoYYear}
                prevTotal={yearlyComparisonData.prevData.totals.ingresos}
                currTotal={yearlyComparisonData.currData.totals.ingresos}
                data={yearlyComparisonData.charts.ingresos}
                bgClassPrev="bg-zinc-300 border border-zinc-400"
                bgClassCurr="bg-zinc-900 border border-zinc-950"
              />

              {/* 3. EGRESOS OPERATIVOS JAROJE */}
              <DoubleBarChart
                title="EGRESOS OPERATIVOS JAROJE"
                info="operativosAnual"
                description={`Gastos del negocio (excluye retiros personales, traspasos, ajustes de saldo, tarjeta de crédito y obra) (${selectedYoYYear} vs ${previousYoYYear})`}
                prevYear={previousYoYYear}
                currYear={selectedYoYYear}
                prevTotal={yearlyComparisonData.prevData.totals.egresosJaroje}
                currTotal={yearlyComparisonData.currData.totals.egresosJaroje}
                data={yearlyComparisonData.charts.egresosJaroje}
                bgClassPrev="bg-rose-200 border border-rose-300"
                bgClassCurr="bg-rose-500 border border-rose-600"
              />

              {/* 4. EGRESOS PERSONALES */}
              <DoubleBarChart
                title="EGRESOS PERSONALES"
                info="personalesAnual"
                description={`Retiros y gastos de categoría "Personal" (${selectedYoYYear} vs ${previousYoYYear})`}
                prevYear={previousYoYYear}
                currYear={selectedYoYYear}
                prevTotal={yearlyComparisonData.prevData.totals.egresosPersonales}
                currTotal={yearlyComparisonData.currData.totals.egresosPersonales}
                data={yearlyComparisonData.charts.egresosPersonales}
                bgClassPrev="bg-purple-200 border border-purple-300"
                bgClassCurr="bg-purple-600 border border-purple-700"
              />

              {/* 5. % OCUPACIÓN */}
              <DoubleBarChart
                title="% OCUPACIÓN DE HABITACIONES"
                info="ocupacionAnual"
                description={`Tasa de ocupación mensual (sobre ${BEDS24_ROOMS} habitaciones de Beds24, contando desde el primer día con datos) (${selectedYoYYear} vs ${previousYoYYear})`}
                prevYear={previousYoYYear}
                currYear={selectedYoYYear}
                prevTotal={yearlyComparisonData.prevData.totals.ocupacion}
                currTotal={yearlyComparisonData.currData.totals.ocupacion}
                data={yearlyComparisonData.charts.ocupacion}
                isPercentage={true}
                bgClassPrev="bg-blue-200 border border-blue-300"
                bgClassCurr="bg-blue-600 border border-blue-700"
              />
            </div>
          )}

        </div>
      )}

    </div>
  );
}
