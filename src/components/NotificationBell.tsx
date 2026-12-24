"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Bell, Clock } from 'lucide-react';
import { BottomSheet } from '@/components/ui/BottomSheet';
import { EventCard, EventDetail } from '@/components/history/EventCard';
import { EventFilters } from '@/components/history/EventFilters';
import { NO_FILTERS, filterHistoryEvents, toHistoryEvent, type EventFilterValues, type HistoryEvent } from '@/lib/history-events';
import { playAlertSound } from '@/lib/alert-sound';
import { useListInParts } from '@/lib/use-list-in-parts';

const AREAS = [
  { id: 'todos', label: 'Todo' },
  { id: 'recepcion', label: 'Recepción' },
  { id: 'finanzas', label: 'Finanzas' },
  { id: 'mantenimiento', label: 'Mantenimiento' },
  { id: 'inventario', label: 'Almacén' },
];

/** Registros que no avisan: mensajes de WhatsApp, tareas automáticas, reservas nuevas (ya se ven en Reservas) e inicios de turno */
const SILENT_ACTION = /whatsapp|plantilla|inbound|message|chat|^cron|sync_success|^(webhook_received|human_mode_activated|reserva_creada|reserva_creada_webhook|inicio_sesion|inicio_sesion_turno)$/i;
const SILENT_EMPLOYEE = /whatsapp|cron|beds24 sync/i;
const SILENT_NUMBERS = new Set(['wa-bot', 'wa-guest', 'webhook-debug']);

const isSilentLog = (log: any): boolean =>
  !log || SILENT_ACTION.test(log.action || '') || SILENT_EMPLOYEE.test(log.employee_name || '')
  || SILENT_NUMBERS.has(String(log.employee_num || '').toLowerCase())
  || [log.department, log.module].some(value => String(value || '').toLowerCase() === 'whatsapp');

/** Campana del administrador: avisa de lo que hace el personal y guarda los últimos 100 registros */
export function NotificationBell() {
  const [open, setOpen] = useState(false);
  const [unread, setUnread] = useState(0);
  const [logs, setLogs] = useState<any[]>([]);
  const [filters, setFilters] = useState<EventFilterValues>(NO_FILTERS);
  const [selected, setSelected] = useState<HistoryEvent | null>(null);
  const openRef = useRef(false);
  const seenLogIdsRef = useRef<Set<string> | null>(null);
  // Última fecha vista y lista actual: los sondeos piden solo los registros posteriores y los fusionan (antes bajaban 100 cada 5 s)
  const latestLogAtRef = useRef<string | null>(null);
  const logsRef = useRef<any[]>([]);
  useEffect(() => { openRef.current = open; }, [open]);

  const fetchLogs = useCallback(async (full = false) => {
    try {
      // 2 minutos de margen hacia atrás: un registro con fecha algo anterior a otro ya visto no se pierde (se descartan los repetidos por id)
      const sinceMs = latestLogAtRef.current ? Date.parse(latestLogAtRef.current) - 120_000 : NaN;
      const partial = !full && !isNaN(sinceMs);
      const res = await fetch(partial
        ? `/api/employee-logs?limit=100&since=${encodeURIComponent(new Date(sinceMs).toISOString())}`
        : '/api/employee-logs?limit=100');
      const json = await res.json();
      if (json.success && Array.isArray(json.data)) {
        const newest = json.data.find((l: any) => l?.created_at)?.created_at;
        if (newest && (!latestLogAtRef.current || Date.parse(newest) > Date.parse(latestLogAtRef.current))) {
          latestLogAtRef.current = newest;
        }
        const filtered = json.data.filter((log: any) => !isSilentLog(log));
        // Avisos de eventos nuevos (antes llegaban por tiempo real): en la primera carga solo se anotan los ya existentes
        const seen = seenLogIdsRef.current;
        if (seen === null) {
          seenLogIdsRef.current = new Set(filtered.map((l: any) => String(l.id)));
        } else {
          const fresh = filtered.filter((l: any) => !seen.has(String(l.id)));
          fresh.forEach((l: any) => seen.add(String(l.id)));
          if (fresh.length > 0 && !openRef.current) {
            setUnread(count => count + fresh.length);
            playAlertSound();
          }
          if (partial && fresh.length === 0) return; // nada nuevo: no hay que volver a dibujar
        }
        let merged = filtered;
        if (partial) {
          const known = new Set(filtered.map((l: any) => String(l.id)));
          merged = [...filtered, ...logsRef.current.filter((l: any) => !known.has(String(l.id)))]
            .sort((a: any, b: any) => Date.parse(b.created_at || 0) - Date.parse(a.created_at || 0))
            .slice(0, 100);
        }
        logsRef.current = merged;
        setLogs(merged);
      }
    } catch {}
  }, []);

  useEffect(() => {
    fetchLogs();

    // Sondeo a rutas autenticadas (ya no hay suscripción en tiempo real con la clave pública), solo con la pestaña visible:
    // registros nuevos cada 5 s (solo lo posterior a lo ya visto; cada 5 min se recarga la lista entera)
    let tick = 0;
    const iv = setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      tick++;
      fetchLogs(tick % 60 === 0);
    }, 5_000);

    return () => clearInterval(iv);
  }, [fetchLogs]);

  // La lista solo se prepara con la campana abierta: cerrada, los sondeos no cuestan nada
  const events = useMemo(() => open ? logs.map(toHistoryEvent) : [], [open, logs]);
  const filtered = useMemo(() => filterHistoryEvents(events, filters), [events, filters]);
  const [shown, listEnd] = useListInParts(filtered, Object.values(filters).join('|'), 25);

  const close = () => { setOpen(false); setSelected(null); };

  return (
    <>
      <button type="button" onClick={() => { setOpen(true); setUnread(0); }} aria-label={unread > 0 ? `Actividad: ${unread} avisos nuevos` : 'Actividad'}
        className="relative w-10 h-10 flex items-center justify-center rounded-full text-zinc-600 cursor-pointer active:bg-zinc-100 transition-colors">
        <Bell size={20} />
        {unread > 0 && (
          <span className="absolute top-0.5 right-0.5 min-w-4 h-4 px-1 rounded-full bg-rose-600 ring-2 ring-white flex items-center justify-center text-[10px] font-bold leading-none text-white">
            {unread > 9 ? '9+' : unread}
          </span>
        )}
      </button>
      {open && createPortal(
        <>
          <BottomSheet title="Actividad" subtitle="Lo último que ha hecho el personal" onClose={close} className="min-h-[70dvh]">
            <div className="sticky -top-4 z-10 -mx-5 -mt-4 border-b border-zinc-100 bg-white px-5 py-4">
              <EventFilters value={filters} onChange={change => setFilters(prev => ({ ...prev, ...change }))} areas={AREAS} />
            </div>
            {filtered.length === 0 ? (
              <p className="flex flex-col items-center gap-2 py-16 text-[13px] font-medium text-zinc-500">
                <Clock size={22} className="text-zinc-400" />
                Sin actividad que coincida
              </p>
            ) : (
              <div className="-mx-5 divide-y divide-zinc-100">
                {shown.map(ev => <EventCard key={ev.id} ev={ev} showDate onOpen={setSelected} />)}
                {listEnd}
              </div>
            )}
          </BottomSheet>
          {selected && <EventDetail ev={selected} onClose={() => setSelected(null)} onNavigate={close} />}
        </>,
        document.body
      )}
    </>
  );
}
