"use client";

import { useState, useEffect, useMemo, useCallback, useSyncExternalStore } from 'react';
import { format, addDays, subDays } from 'date-fns';
import { es } from 'date-fns/locale';
import { BedDouble, CalendarDays, ChevronLeft, ChevronRight, Clock, Home, Plus, UserPlus } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { createDbClient } from '@/lib/db-client';
import { getRole } from '@/lib/auth';
import { getBeds24RoomIdAndUnit } from '@/lib/beds24-pure';
import { isBeforeHotelToday, PAST_DATE_MESSAGE } from '@/lib/hotel-date';
import { getDayMovements, pendingLabel } from '@/lib/llegadas-pendientes';
import { useRefresh } from '@/lib/use-refresh';
import { StatTile } from '@/components/ui/StatTile';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { BottomSheet } from '@/components/ui/BottomSheet';
import { KpiSheet } from '@/components/rooms/KpiSheet';
import { RoomGrid } from '@/components/calendario/RoomGrid';

// Base de datos a través de la pasarela del servidor (/api/db): requiere sesión y no usa la clave pública de Supabase
const supabase = createDbClient();

/**
 * Días que caben enteros en la pantalla (de 7 a 10). Nunca menos de 7, porque las flechas avanzan de semana en semana y se saltarían días.
 * 84 px son la columna de habitaciones y los márgenes; 38 px, el ancho cómodo de un día.
 */
const daysThatFit = () => Math.max(7, Math.min(10, Math.floor((window.innerWidth - 84) / 38)));
const onResize = (update: () => void) => {
  window.addEventListener('resize', update);
  return () => window.removeEventListener('resize', update);
};
const START_KEY = 'jaroje_calendar_start_date';
const dayKey = (d: Date) => format(d, 'yyyy-MM-dd');

/** Primer día visible al entrar: ayer, para ver también a quien ya está alojado */
const yesterday = () => {
  const d = subDays(new Date(), 1);
  d.setHours(0, 0, 0, 0);
  return d;
};

export default function CalendarPage() {
  const router = useRouter();
  const todayStr = dayKey(new Date());
  // La página solo se pinta en el navegador (AuthGuard la monta tras comprobar el rol), así que se puede leer sessionStorage aquí
  const [startDate, setStartDate] = useState(() => {
    const saved = new Date((typeof window !== 'undefined' && sessionStorage.getItem(START_KEY)) || '');
    return isNaN(saved.getTime()) ? yesterday() : saved;
  });
  const visibleDays = useSyncExternalStore(onResize, daysThatFit, () => 10);
  const [reservas, setReservas] = useState<any[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [freeCell, setFreeCell] = useState<{ room: string; date: Date } | null>(null);
  const [openList, setOpenList] = useState<'encasa' | 'llegan' | 'salen' | null>(null);

  const fetchData = async (bypassCache = false) => {
    setIsLoading(true);
    try {
      const [json, checkins, welcome] = await Promise.all([
        fetch(`/api/reservas?bypassCache=${bypassCache}&t=${Date.now()}`).then(res => res.json()),
        // La base entrega como mucho 1000 filas: las más recientes primero para que no falte ningún check-in actual
        supabase.from('checkins').select('reservation_id,status').order('created_at', { ascending: false }),
        // Si falla, el calendario se muestra igual, solo que sin rayas naranjas
        fetch('/api/reservas/bienvenida', { cache: 'no-store' }).then(res => res.json()).catch(() => null)
      ]);
      if (!json.success || !json.data) return;

      const idOf = (id: unknown) => String(id).toLowerCase().trim();
      const statuses = new Map((checkins.data || []).filter(c => c.reservation_id).map(c => [idOf(c.reservation_id), c.status]));
      const withoutWelcome = new Set<string>(welcome?.success ? welcome.pendientes : []);
      setReservas(json.data.map((res: any) => {
        const id = idOf(res.id);
        const checkedIn = statuses.get(id) === 'checked_in';
        return {
          ...res,
          room: res.room_name || res.room || 'Sin asignar',
          checked_in: checkedIn,
          checked_out: statuses.get(id) === 'checked_out',
          welcome_missing: checkedIn && withoutWelcome.has(id),
        };
      }));
    } catch (e) {
      console.error(e);
    } finally {
      setIsLoading(false);
    }
  };

  useRefresh(() => fetchData(true));
  useEffect(() => { fetchData(); }, []);

  useEffect(() => { sessionStorage.setItem(START_KEY, startDate.toISOString()); }, [startDate]);

  const days = useMemo(() => Array.from({ length: visibleDays }, (_, i) => addDays(startDate, i)), [startDate, visibleDays]);
  const goBack = useCallback(() => setStartDate(d => subDays(d, 7)), []);
  const goForward = useCallback(() => setStartDate(d => addDays(d, 7)), []);

  const isAdmin = getRole() === 'admin';
  /** Nueva reserva (administración) o walk-in (recepción) en la casilla libre que se ha tocado */
  const bookFreeCell = ({ room, date }: { room: string; date: Date }) => {
    setFreeCell(null);
    const unit = getBeds24RoomIdAndUnit(room);
    if (!unit) return;
    if (isBeforeHotelToday(dayKey(date))) {
      alert(PAST_DATE_MESSAGE);
      return;
    }
    router.push(`${isAdmin ? '/nueva?' : '/recepcion?walkin=true&'}room=${unit.roomId}&unit=${unit.unitId}&date=${dayKey(date)}`);
  };

  const { arrivals, departures, inHouse, pendingArrivals, pendingDepartures } = useMemo(() => getDayMovements(reservas, todayStr), [reservas, todayStr]);

  const navButton = 'h-9 flex items-center justify-center bg-white border border-zinc-200 rounded-lg text-zinc-600 cursor-pointer active:scale-95 transition-transform';
  /** Campo de fecha invisible encima de su etiqueta: al tocarla se abre el selector del teléfono */
  const datePicker = (
    <input type="date" aria-label="Ir a una fecha" className="absolute inset-0 h-full w-full cursor-pointer opacity-0" value={dayKey(startDate)}
      onChange={e => { if (e.target.value) setStartDate(new Date(`${e.target.value}T00:00:00`)); }} />
  );

  return (
    <div className="pb-28">
      <SectionHeader
        className="mb-4"
        title={<span className="capitalize">Calendario · {format(startDate, 'MMMM', { locale: es })}</span>}
        subtitle={isLoading ? 'Sincronizando...' : `${reservas.length} reservas`}
      />

      {/* Cifras del día */}
      <div className="grid grid-cols-3 gap-2 mb-4">
        <StatTile label="Llegan hoy" value={arrivals.length} tone="blue" icon={<BedDouble size={13} />} hint={isLoading ? undefined : pendingLabel(pendingArrivals.length)} onClick={() => setOpenList('llegan')} />
        <StatTile label="Salen hoy" value={departures.length} tone="amber" icon={<Clock size={13} />} hint={isLoading ? undefined : pendingLabel(pendingDepartures.length)} onClick={() => setOpenList('salen')} />
        <StatTile label="En casa" value={inHouse.length} tone="teal" icon={<Home size={13} />} onClick={() => setOpenList('encasa')} />
      </div>

      {/* Fechas */}
      <div className="sticky top-[61px] z-20 bg-app/95 py-2 px-1 -mx-1 border-b border-zinc-200/60 flex items-center justify-between h-[48px] mb-3">
        <div className="flex items-center gap-2">
          <button type="button" aria-label="Semana anterior" onClick={goBack} className={`w-9 ${navButton}`}><ChevronLeft size={16} /></button>
          <button type="button" aria-label="Semana siguiente" onClick={goForward} className={`w-9 ${navButton}`}><ChevronRight size={16} /></button>
          <label className={`relative w-9 ${navButton}`}><CalendarDays size={15} />{datePicker}</label>
        </div>
        <label className="relative px-2 text-center text-[13px] font-bold text-zinc-700 cursor-pointer capitalize">
          {format(startDate, 'd MMM', { locale: es })} — {format(days[visibleDays - 1], 'd MMM yyyy', { locale: es })}
          {datePicker}
        </label>
        <button type="button" onClick={() => setStartDate(yesterday())} className={`px-3 text-[12px] font-bold ${navButton}`}>Hoy</button>
      </div>

      <RoomGrid days={days} today={todayStr} reservas={reservas} onFreeCell={setFreeCell} onBack={goBack} onForward={goForward} />

      {freeCell && (
        <BottomSheet title={`Habitación ${freeCell.room} libre`} subtitle={format(freeCell.date, "EEEE d 'de' MMMM", { locale: es })} onClose={() => setFreeCell(null)}>
          <button type="button" onClick={() => bookFreeCell(freeCell)}
            className="w-full min-h-13 rounded-2xl bg-zinc-900 text-white text-[15px] font-bold flex items-center justify-center gap-2 cursor-pointer active:scale-[0.98] transition-transform">
            {isAdmin ? <><Plus size={18} /> Crear nueva reserva</> : <><UserPlus size={18} /> Registrar walk-in aquí</>}
          </button>
        </BottomSheet>
      )}

      {openList && (
        <KpiSheet
          type={openList}
          rooms={[]}
          guests={{ encasa: inHouse, llegan: arrivals, salen: departures }}
          todayStr={todayStr}
          onClose={() => setOpenList(null)}
          onRoom={() => {}}
          onGuest={r => router.push(`/reservas?id=${r.id}`)}
        />
      )}
    </div>
  );
}
