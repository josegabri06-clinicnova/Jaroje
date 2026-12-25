"use client";

import { useEffect, useMemo, useState, useRef } from 'react';
import { Clock, X } from 'lucide-react';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { Tabs } from '@/components/ui/Tabs';
import { useRefresh } from '@/lib/use-refresh';
import { useGroupsInParts } from '@/lib/use-list-in-parts';
import { FINANCE_MODULES, NO_FILTERS, filterHistoryEvents, toHistoryEvent, type EventFilterValues, type HistoryEvent } from '@/lib/history-events';
import { playAlertSound } from '@/lib/alert-sound';
import { EventCard, EventDetail } from '@/components/history/EventCard';
import { EventFilters } from '@/components/history/EventFilters';

// Acciones que se muestran en el historial (además de cualquier movimiento de dinero)
const AUDIT_ALLOWED_ACTIONS = new Set([
  // Reservaciones
  'reserva_creada', 'reserva_creada_webhook', 'reserva_cancelada',
  // Precio por debajo del mínimo autorizado con PIN
  'precio_bajo_minimo_autorizado',
  // Check In / Walk In / Check Out
  'check_in', 'check_in_procesado', 'walk_in', 'check_out',
  // Reasignación y extensión
  'reasignacion_habitacion', 'estancia_extendida', 'estancia_extendida_admin',
  // Limpieza
  'change_room_status',
  // Mantenimiento
  'incidencia_mantenimiento', 'report_maintenance', 'resolve_task', 'resolucion_mantenimiento',
  // Finanzas — acciones explícitas
  'movimiento_financiero', 'payment_received', 'abono_registrado',
  'abono_grupal_registrado', 'payment_reconciled', 'traspaso_fondos',
  'cierre_caja', 'apertura_caja', 'gasto_registrado', 'ingreso_registrado',
  'nomina_registrada', 'renombrar_cuenta', 'cobro_conciliado',
]);

const MONEY_ACTION = /finan|movimiento|pago|payment|abono|transac|nomina|caja|traspaso|cierre|apertura|gasto|ingreso/i;

const isAllowedAuditLog = (log: any): boolean =>
  AUDIT_ALLOWED_ACTIONS.has(log.action) || FINANCE_MODULES.has((log.module || '').toLowerCase()) || MONEY_ACTION.test(log.action || '');

/** Filtro guardado en la sesión del navegador */
const savedFilter = (name: string) => (typeof window !== 'undefined' && sessionStorage.getItem(`jaroje_hist_${name}`)) || '';

/** Apartado al que pertenece un registro en la vista «Por módulo» */
function moduleGroup(ev: HistoryEvent): string {
  if (ev.type === 'finanzas' || ev.module === 'finanzas') return 'Finanzas y Caja';
  if (ev.type === 'tarea' || ev.type === 'limpieza' || ev.module === 'mantenimiento' || ev.module === 'limpieza') return 'Mantenimiento y Limpieza';
  if (ev.type === 'checkin' || ev.type === 'checkout' || ev.type === 'booking' || ev.module === 'recepcion') return 'Recepción y Reservas';
  return 'Otros';
}

export default function HistorialPage() {
  const logsRef = useRef<any[]>([]); // registros ya recibidos, para reconocer los nuevos en cada sondeo
  const latestLogAtRef = useRef<string | null>(null);
  const [events, setEvents] = useState<HistoryEvent[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  
  // Los filtros se conservan mientras dure la sesión
  const [filters, setFilters] = useState<EventFilterValues>(() => ({
    ...NO_FILTERS, search: savedFilter('search'), date: savedFilter('date_pill') || 'todos', from: savedFilter('start_date'), to: savedFilter('end_date'),
  }));
  const [groupBy, setGroupBy] = useState<'date' | 'module'>(() => savedFilter('group_by') === 'module' ? 'module' : 'date');

  // Aviso flotante con el último registro que ha llegado
  const [toast, setToast] = useState<HistoryEvent | null>(null);
  const toastTimeoutRef = useRef<any>(null);

  const [selected, setSelected] = useState<HistoryEvent | null>(null);

  // Deep-linking: Auto-abrir modal si hay ?id= en la URL
  useEffect(() => {
    if (events.length > 0 && typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const targetId = params.get('id');
      if (targetId) {
        const found = events.find(e => String(e.id) === String(targetId));
        if (found) {
          setSelected(found);
          // Limpiar la URL de forma elegante
          const newUrl = window.location.pathname;
          window.history.replaceState({}, '', newUrl);
        }
      }
    }
  }, [events]);

  // Sincronizar filtros a sessionStorage
  useEffect(() => {
    sessionStorage.setItem('jaroje_hist_search', filters.search);
    sessionStorage.setItem('jaroje_hist_date_pill', filters.date);
    sessionStorage.setItem('jaroje_hist_start_date', filters.from);
    sessionStorage.setItem('jaroje_hist_end_date', filters.to);
    sessionStorage.setItem('jaroje_hist_group_by', groupBy);
  }, [filters, groupBy]);

  const fetchLogs = async (silent = false) => {
    if (!silent) setIsLoading(true);
    try {
      const res = await fetch('/api/employee-logs');
      const json = await res.json();
      
      if (json.success && Array.isArray(json.data)) {
        latestLogAtRef.current = json.data.find((l: any) => l?.created_at)?.created_at ?? latestLogAtRef.current;
        logsRef.current = json.data;
        setEvents(json.data.filter(isAllowedAuditLog).map(toHistoryEvent));
      }
    } catch (e) {
      console.error("Error fetching logs", e);
    } finally {
      if (!silent) setIsLoading(false);
    }
  };

  useRefresh(() => fetchLogs(true));

  // Sondeo a la ruta autenticada cada 5 s (solo con la pestaña visible): ya no hay suscripción en tiempo real con la clave pública
  useEffect(() => {
    fetchLogs();

    // Cada 5 s se piden solo los registros posteriores al último visto (con 2 min de margen; los repetidos se descartan por id);
    // cada 5 min se recarga la lista entera para recoger también los borrados. Antes bajaba hasta 1.000 registros cada 5 s.
    let tick = 0;
    const pollInterval = setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      tick++;
      if (tick % 60 === 0 || !latestLogAtRef.current) { fetchLogs(true); return; }
      const sinceIso = new Date(Date.parse(latestLogAtRef.current) - 120_000).toISOString();
      fetch(`/api/employee-logs?since=${encodeURIComponent(sinceIso)}`)
        .then(r => r.json())
        .then(json => {
          if (json.success && Array.isArray(json.data)) {
            const newest = json.data.find((l: any) => l?.created_at)?.created_at;
            if (newest && Date.parse(newest) > Date.parse(latestLogAtRef.current as string)) latestLogAtRef.current = newest;

            const known = new Set(logsRef.current.map(x => String(x.id)));
            const newItems = json.data.filter((x: any) => !known.has(String(x.id)));
            if (newItems.length === 0) return;
            logsRef.current = [...newItems, ...logsRef.current];
            setEvents(logsRef.current.filter(isAllowedAuditLog).map(toHistoryEvent));

            // Solo sonido y aviso para eventos que pasan el filtro de auditoría
            const audible = newItems.find((x: any) => isAllowedAuditLog(x));
            if (!audible) return;
            playAlertSound();
            setToast(toHistoryEvent(audible));
            if (toastTimeoutRef.current) clearTimeout(toastTimeoutRef.current);
            toastTimeoutRef.current = setTimeout(() => setToast(null), 8000);
          }
        })
        .catch(err => console.log("Silent poll error:", err));
    }, 5000);

    return () => {
      clearInterval(pollInterval);
      if (toastTimeoutRef.current) clearTimeout(toastTimeoutRef.current);
    };
  }, []);

  const filteredEvents = useMemo(() => filterHistoryEvents(events, filters), [events, filters]);

  const groups: Record<string, HistoryEvent[]> = {};
  for (const event of filteredEvents) (groups[groupBy === 'date' ? event.date : moduleGroup(event)] ??= []).push(event);
  const [shownGroups, groupsEnd] = useGroupsInParts(groups, [groupBy, ...Object.values(filters)].join('|'), 40);

  return (
    <div className="space-y-6 pb-28 bg-app min-h-screen">
      <SectionHeader title="Historial" subtitle={isLoading ? 'Cargando…' : 'Lo que ha hecho cada empleado, en tiempo real'} />

      <div className="bg-white border border-zinc-200/80 rounded-2xl p-4 shadow-sm space-y-4">
        <EventFilters value={filters} onChange={change => setFilters(prev => ({ ...prev, ...change }))} />

        <div className="flex items-center justify-between gap-3 border-t border-zinc-100 pt-4">
          <span className="text-[12px] font-bold text-zinc-600">Agrupar por</span>
          <Tabs compact value={groupBy} onChange={setGroupBy} options={[{ id: 'date', label: 'Fecha' }, { id: 'module', label: 'Área' }]} />
        </div>
      </div>

      {isLoading ? (
        <div className="space-y-6">
          {[1, 2].map(i => (
            <div key={i} className="animate-pulse">
              <div className="h-3 bg-zinc-200 rounded w-24 mb-3" />
              <div className="bg-white border border-zinc-200/80 rounded-2xl p-4 space-y-4">
                {[1, 2].map(j => (
                  <div key={j} className="flex gap-4">
                    <div className="w-8 h-8 rounded-lg bg-zinc-200 shrink-0" />
                    <div className="flex-1 space-y-2 py-1">
                      <div className="h-3.5 bg-zinc-200 rounded w-1/3" />
                      <div className="h-3 bg-zinc-200 rounded w-1/2" />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      ) : filteredEvents.length === 0 ? (
        <div className="bg-white border border-zinc-200/80 rounded-2xl px-6 py-10 text-center shadow-sm flex flex-col items-center gap-4">
          <Clock size={26} strokeWidth={1.75} className="text-zinc-400" />
          <p className="text-[14px] font-bold text-zinc-800">Ningún registro coincide con los filtros</p>
          <button type="button" onClick={() => { setFilters(NO_FILTERS); fetchLogs(); }}
            className="rounded-full bg-zinc-900 px-5 py-3 text-[13px] font-bold text-white cursor-pointer">
            Quitar filtros
          </button>
        </div>
      ) : (
        <>
          {shownGroups.map(group => (
            <div key={group.name} className="mb-4">
              <h3 className="mb-2.5 flex items-baseline gap-2 px-1 text-[13px] font-bold text-zinc-600">
                {group.name}
                {groupBy !== 'date' && <span className="text-[12px] font-medium text-zinc-500">{group.total} registros</span>}
              </h3>
              <div className="bg-white border border-zinc-200/80 rounded-2xl shadow-[0_2px_8px_rgba(0,0,0,0.02)] overflow-hidden divide-y divide-zinc-100">
                {group.items.map(ev => <EventCard key={ev.id} ev={ev} showDate={groupBy !== 'date'} onOpen={setSelected} />)}
              </div>
            </div>
          ))}
          {groupsEnd}
        </>
      )}

      {/* Aviso de un registro recién llegado: al tocarlo se abre su detalle */}
      {toast && (
        <div className="fixed inset-x-4 bottom-[calc(6rem+env(safe-area-inset-bottom))] z-[999] mx-auto flex max-w-sm items-center gap-2 rounded-2xl bg-zinc-900 p-2 text-white shadow-2xl animate-in slide-in-from-bottom-6 fade-in">
          <button type="button" onClick={() => { setSelected(toast); setToast(null); }} className="min-w-0 flex-1 px-2.5 py-1.5 text-left cursor-pointer">
            <span className="block truncate text-[13px] font-bold">{toast.title}</span>
            <span className="block truncate text-[12px] font-medium text-white/70">{toast.desc}</span>
          </button>
          <button type="button" onClick={() => setToast(null)} aria-label="Cerrar aviso" className="flex h-10 w-10 shrink-0 items-center justify-center text-white/70 cursor-pointer">
            <X size={16} />
          </button>
        </div>
      )}

      {selected && <EventDetail ev={selected} onClose={() => setSelected(null)} />}
    </div>
  );
}
