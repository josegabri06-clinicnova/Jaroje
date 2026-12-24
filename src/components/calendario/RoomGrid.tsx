import { memo,useMemo,useRef,type TouchEvent } from 'react';
import { useRouter } from 'next/navigation';
import { format } from 'date-fns';
import { es } from 'date-fns/locale';
import { CHANNEL_STYLES,channelKey,getCalendarFirstName,type ChannelKey } from '@/lib/channels';
import { getNextDayStr } from '@/lib/hotel-date';
import { getRoomOccupancy } from '@/lib/room-occupancy';

const ROOM_GROUPS = [
  { label: 'Condo 3R', color: '#f59e0b', bg: '#fffbeb', rooms: ['101','102','103','104','105','106','107'] },
  { label: 'Condo 2R', color: '#0ea5e9', bg: '#f0f9ff', rooms: ['201','202','203','204','205','206'] },
  { label: 'Especial', color: '#10b981', bg: '#f0fdf4', rooms: ['401','402'] },
  { label: 'Estándar', color: '#6366f1', bg: '#eef2ff', rooms: ['301','302','303','304','305','306'] },
  { label: 'Nuevos', color: '#a855f7', bg: '#faf5ff', rooms: ['500','501','502','503','504','505','506','507'], isLocal: true },
  { label: 'Condo 2R (600)', color: '#0284c7', bg: '#e0f2fe', rooms: ['601','602','603','604','605','606','607'], isLocal: true },
];
const ROOMS = ROOM_GROUPS.flatMap(group => group.rooms);

const LEGEND_CHANNELS: ChannelKey[] = ['booking', 'airbnb', 'expedia', 'directo', 'walkin'];

const SWIPE_THRESHOLD = 60;

/** Con check-in hecho pero sin bienvenida por WhatsApp: raya naranja con «!» (el signo la distingue en Expedia) */
function NoWelcomeLine() {
  return (
    <span className="absolute inset-y-0 left-0 w-[9px] bg-[#FF8A00] border-r border-white flex items-center justify-center text-[10px] font-black leading-none text-white">!</span>
  );
}

/** Línea vertical del día de hoy (atraviesa la columna de arriba abajo) */
function TodayLine() {
  return <span aria-hidden className="pointer-events-none absolute inset-y-0 left-1/2 -translate-x-1/2 w-[2px] bg-rose-400/70 z-[2]" />;
}

interface RoomGridProps {
  days: Date[];
  /** Hoy, como 'yyyy-MM-dd' */
  today: string;
  reservas: any[];
  onFreeCell: (cell: { room: string; date: Date }) => void;
  onBack: () => void;
  onForward: () => void;
}

/**
 * Cuadrícula del Calendario (habitaciones × días) con su leyenda. Va aparte de la página para que escribir en un formulario o abrir
 * un panel no vuelva a dibujar sus más de 300 casillas.
 */
export const RoomGrid = memo(function RoomGrid({ days, today, reservas, onFreeCell, onBack, onForward }: RoomGridProps) {
  const router = useRouter();
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const dayStrings = useMemo(() => days.map(d => format(d, 'yyyy-MM-dd')), [days]);
  const occupancy = useMemo(() => getRoomOccupancy(reservas, ROOMS, dayStrings), [reservas, dayStrings]);
  const columns = { gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` };

  // Deslizar el dedo hacia los lados avanza o retrocede las fechas
  const handleTouchStart = (e: TouchEvent) => {
    touchStart.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
  };
  const handleTouchEnd = (e: TouchEvent) => {
    if (!touchStart.current) return;
    const diffX = touchStart.current.x - e.changedTouches[0].clientX;
    const diffY = touchStart.current.y - e.changedTouches[0].clientY;
    touchStart.current = null;
    // Solo si el movimiento es sobre todo horizontal, para no confundirlo con bajar por la página
    if (Math.abs(diffX) <= Math.abs(diffY) || Math.abs(diffX) <= SWIPE_THRESHOLD) return;
    if (diffX > 0) onForward();
    else onBack();
  };

  return (
    <>
      <div
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
        className="bg-white rounded-2xl border border-zinc-200/80 shadow-sm select-none"
      >

        {/* Date header row */}
        <div className="flex border-b border-zinc-100 bg-white shadow-[0_1px_3px_rgba(0,0,0,0.02)] sticky top-[109px] z-20">
          {/* Room label column header */}
          <div className="w-[52px] shrink-0 border-r border-zinc-100 bg-zinc-50 rounded-tl-2xl" />
          {/* Day columns */}
          <div className="flex-1 grid min-w-0 overflow-hidden rounded-tr-2xl bg-white" style={columns}>
            {days.map((d, i) => {
              const isToday = dayStrings[i] === today;
              return (
                <div key={i} className="relative text-center py-2 border-r border-zinc-100 last:border-r-0">
                  <p className={`text-[10px] font-bold uppercase tracking-wide ${isToday ? 'text-rose-500' : 'text-zinc-400'}`}>
                    {format(d, 'EEE', { locale: es }).slice(0, 2)}
                  </p>
                  <p className={`text-[13px] font-bold leading-tight ${isToday ? 'text-rose-600' : 'text-zinc-800'}`}>
                    {format(d, 'd')}
                  </p>
                </div>
              );
            })}
          </div>
        </div>

        {/* Room rows grouped by category */}
        {ROOM_GROUPS.map((group, groupIdx) => {
          const isLastGroup = groupIdx === ROOM_GROUPS.length - 1;
          return (
            <div key={group.label}>
              {/* Group header */}
              <div className="flex border-b border-zinc-100 bg-zinc-50/70">
                <div
                  className="w-[52px] shrink-0 border-r border-zinc-100 flex flex-col items-center justify-center py-1.5 leading-none"
                  style={{ backgroundColor: group.bg }}
                >
                  <span className="text-[9px] font-black uppercase tracking-normal text-center" style={{ color: group.color }}>
                    {group.label.replace(' ', '\n')}
                  </span>
                  {group.isLocal && (
                    <span className="text-[7px] font-extrabold bg-purple-100 text-purple-700 border border-purple-200 px-1 py-0.5 rounded mt-0.5 uppercase tracking-wide">
                      Local
                    </span>
                  )}
                </div>
                <div className="flex-1 grid min-w-0 overflow-hidden" style={columns}>
                  {dayStrings.map(ds => (
                    <div key={ds} className="relative border-r border-zinc-100 last:border-r-0 h-6">{ds === today && <TodayLine />}</div>
                  ))}
                </div>
              </div>

              {/* Rooms in group */}
              {group.rooms.map((room, roomIdx) => {
                const isLastRoom = roomIdx === group.rooms.length - 1;
                const nights = occupancy.get(room)!;
                return (
                  <div key={room} className={`flex border-b border-zinc-100 last:border-b-0 ${isLastGroup && isLastRoom ? 'rounded-b-2xl' : ''}`}>
                    {/* Room label */}
                    <div
                      className={`w-[52px] shrink-0 border-r border-zinc-100 flex items-center justify-center ${isLastGroup && isLastRoom ? 'rounded-bl-2xl' : ''}`}
                      style={{ backgroundColor: group.bg + '80' }}
                    >
                      <span className="text-[11px] font-black" style={{ color: group.color }}>{room}</span>
                    </div>

                    {/* Day cells */}
                    <div
                      className={`flex-1 grid min-w-0 overflow-hidden ${isLastGroup && isLastRoom ? 'rounded-br-2xl' : ''}`}
                      style={columns}
                    >
                      {dayStrings.map((ds, i) => {
                        const booking = nights[i];
                        const isArrival = booking?.check_in === ds;
                        const isLastNight = Boolean(booking && getNextDayStr(ds) === booking.check_out);
                        const todayCol = ds === today;
                        const showName = Boolean(booking && (isArrival || i === 0));
                        let span = 1;
                        while (showName && i + span < nights.length && nights[i + span]?.id === booking.id) span++;
                        const firstName = booking ? getCalendarFirstName(booking.guest_name) : '';

                        if (booking) {
                          // Barra continua del color del canal: línea oscura el día de entrada y final apagado en la última noche
                          // (check-out); el primer nombre abarca toda la estancia visible. Con el check-in ya hecho la línea es violeta,
                          // y se repite al borde si la estancia empezó antes de los días visibles
                          const style = CHANNEL_STYLES[channelKey(booking.channel)];
                          const done = booking.checked_out || booking.is_checked_out;
                          const inside = booking.checked_in || done;
                          const violetLine = inside && (isArrival || i === 0);
                          const noWelcome = violetLine && !done && booking.welcome_missing;
                          return (
                            <div
                              key={ds}
                              onClick={() => { router.push(`/reservas?id=${booking.id}`); }}
                              title={`${booking.guest_name || ''} · ${booking.check_in} → ${booking.check_out}${noWelcome ? ' · Sin bienvenida por WhatsApp' : ''}`}
                              className={`relative h-9 py-1 cursor-pointer ${isArrival ? 'pl-0.5' : ''} ${isLastNight ? 'pr-0.5 border-r border-zinc-100 last:border-r-0' : ''}`}
                            >
                              {todayCol && <TodayLine />}
                              <div className={`relative h-full w-full overflow-hidden ${style.solid} ${isArrival ? 'rounded-l-md' : ''} ${isLastNight ? 'rounded-r-md' : ''} ${done ? 'opacity-45' : ''}`}>
                                {isArrival && !inside && <span className="absolute inset-y-0 left-0 w-[5px] bg-black/50" />}
                                {/* El filo blanco separa el violeta de las barras moradas (Walk-in) */}
                                {violetLine && !noWelcome && <span className="absolute inset-y-0 left-0 w-[6px] bg-[#8B00FF] border-r border-white" />}
                                {noWelcome && <NoWelcomeLine />}
                                {isLastNight && <span className="absolute inset-y-0 right-0 w-[35%] bg-white/45" />}
                              </div>
                              {showName && firstName && (
                                <span
                                  style={{
                                    left: noWelcome ? '12px' : isArrival || violetLine ? '10px' : '5px',
                                    width: `calc(${span * 100}% - ${noWelcome ? 15 : isArrival || violetLine ? 13 : 8}px)`,
                                  }}
                                  className={`pointer-events-none absolute inset-y-1 z-[4] flex items-center text-[10px] font-bold text-white${done ? ' opacity-70' : ''}`}
                                >
                                  <span className="block w-full truncate">{firstName}</span>
                                </span>
                              )}
                            </div>
                          );
                        }

                        // Libre: se pulsa para un walk-in
                        return (
                          <div
                            key={ds}
                            onClick={() => onFreeCell({ room, date: days[i] })}
                            className="relative border-r border-zinc-100 last:border-r-0 h-9 flex items-center justify-center cursor-pointer group transition-colors hover:bg-emerald-50"
                          >
                            {todayCol && <TodayLine />}
                            <span className="opacity-0 group-hover:opacity-100 transition-opacity text-[15px] font-bold leading-none" style={{ color: group.color }}>+</span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>

      {/* Leyenda */}
      <div className="flex items-center gap-x-4 gap-y-2 mt-3 px-1 flex-wrap">
        {LEGEND_CHANNELS.map(key => (
          <div key={key} className="flex items-center gap-1.5">
            <span className={`w-2.5 h-2.5 rounded-full ${CHANNEL_STYLES[key].dot}`} />
            <span className="text-[11px] font-semibold text-zinc-500">{CHANNEL_STYLES[key].label}</span>
          </div>
        ))}
        <div className="flex items-center gap-1.5">
          <span className="relative w-4 h-3 rounded-sm overflow-hidden bg-booking"><span className="absolute inset-y-0 left-0 w-[5px] bg-black/50" /></span>
          <span className="text-[11px] font-semibold text-zinc-500">Falta check-in</span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="relative w-4 h-3 rounded-sm overflow-hidden bg-booking"><span className="absolute inset-y-0 left-0 w-[6px] bg-[#8B00FF] border-r border-white" /></span>
          <span className="text-[11px] font-semibold text-zinc-500">Con check-in</span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="relative w-4 h-3 rounded-sm overflow-hidden bg-booking"><NoWelcomeLine /></span>
          <span className="text-[11px] font-semibold text-zinc-500">Check-in sin bienvenida WhatsApp</span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="relative w-4 h-3 rounded-sm overflow-hidden bg-booking"><span className="absolute inset-y-0 right-0 w-1/2 bg-white/45" /></span>
          <span className="text-[11px] font-semibold text-zinc-500">Check-out (última noche)</span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-booking opacity-45" />
          <span className="text-[11px] font-semibold text-zinc-500">Salida completada</span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="w-[2px] h-3 bg-rose-400" />
          <span className="text-[11px] font-semibold text-zinc-500">Hoy</span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="w-3 h-3 rounded bg-zinc-100 flex items-center justify-center text-[11px] font-bold leading-none text-emerald-600">+</span>
          <span className="text-[11px] font-semibold text-zinc-500">Libre · pulsa para Walk-in</span>
        </div>
      </div>
    </>
  );
});
