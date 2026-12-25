import { ROOM_ROWS } from '@/lib/rooms';
import { ROOM_KPIS, type RoomKpi, type RoomOperationalStatus, type RoomToday } from '@/lib/rooms-today';
import { cx } from '@/components/ui/tones';

const KPIS: { type: RoomKpi; label: string; box: string; value: string }[] = [
  { type: 'disponibles', label: 'Disponibles', box: 'bg-emerald-50 border-emerald-500 text-emerald-700', value: 'text-emerald-700' },
  { type: 'programada', label: 'Limp. programada', box: 'bg-amber-50 border-amber-500 text-amber-700', value: 'text-amber-700' },
  { type: 'checkout', label: 'Check-out', box: 'bg-rose-50 border-rose-500 text-rose-700', value: 'text-rose-700' },
  { type: 'terminada', label: 'Limp. terminada', box: 'bg-blue-50 border-blue-500 text-blue-700', value: 'text-blue-700' },
];

const TILE: Record<RoomOperationalStatus, string> = {
  disponible: 'bg-emerald-600 text-white border-emerald-700',
  limpia: 'bg-blue-600 text-white border-blue-700',
  sucio_checkout: 'bg-red-600 text-white border-red-700',
  salida_hoy: 'bg-rose-100 text-rose-800 border-rose-300',
  en_limpieza: 'bg-amber-400 text-amber-950 border-amber-500',
  limpieza_programada: 'bg-amber-400 text-amber-950 border-amber-500',
  limpieza_profunda: 'bg-orange-500 text-white border-orange-600',
  ocupada: 'bg-zinc-100 text-zinc-700 border-zinc-300',
};

const LEGEND: { status: RoomOperationalStatus; label: string }[] = [
  { status: 'disponible', label: 'Disponible' },
  { status: 'ocupada', label: 'Ocupada' },
  { status: 'salida_hoy', label: 'Sale hoy' },
  { status: 'sucio_checkout', label: 'Ya salió, sucia' },
  { status: 'limpieza_programada', label: 'Por limpiar' },
  { status: 'limpieza_profunda', label: 'Limpieza forzada' },
  { status: 'limpia', label: 'Limpia, espera llegada' },
];

/** Tablero de habitaciones: cuatro contadores, las habitaciones por categoría con su color de hoy y qué significa cada color */
export function RoomBoard({ rooms, onKpi, onRoom }: {
  rooms: RoomToday[]; onKpi: (type: RoomKpi) => void; onRoom: (room: RoomToday) => void;
}) {
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-4 gap-1.5">
        {KPIS.map(kpi => (
          <button key={kpi.type} type="button" onClick={() => onKpi(kpi.type)}
            className={cx('rounded-xl border-2 px-1 py-2 text-center cursor-pointer active:scale-95 transition-transform', kpi.box)}>
            <span className="block text-[18px] leading-none font-extrabold tabular-nums">{rooms.filter(ROOM_KPIS[kpi.type]).length}</span>
            <span className="mt-1 block text-[10px] max-[350px]:text-[9px] leading-tight font-bold">{kpi.label}</span>
          </button>
        ))}
      </div>

      {ROOM_ROWS.map(row => (
        <div key={row.label} className="space-y-2 border-b border-zinc-100 pb-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold text-zinc-500">{row.label}</span>
            <span className="shrink-0 text-[10px] font-semibold text-zinc-400">{row.isLocal ? 'Fuera de Beds24' : `${row.rooms.length} hab.`}</span>
          </div>
          <div className="grid grid-cols-7 gap-1.5">
            {rooms.filter(r => row.rooms.includes(r.room)).map(r => (
              <button key={r.room} type="button" onClick={() => onRoom(r)}
                className={cx('aspect-square rounded-xl border-2 flex items-center justify-center text-[12.5px] font-extrabold tabular-nums cursor-pointer active:scale-95 transition-transform', TILE[r.operStatus])}>
                {r.room}
              </button>
            ))}
          </div>
        </div>
      ))}

      <ul className="flex flex-wrap gap-x-3 gap-y-1.5 text-[11px] font-medium text-zinc-500">
        {LEGEND.map(item => (
          <li key={item.status} className="flex items-center gap-1.5">
            <span className={cx('w-2.5 h-2.5 rounded-full border', TILE[item.status])} />
            {item.label}
          </li>
        ))}
      </ul>
    </div>
  );
}
