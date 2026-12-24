import { SearchBox } from '@/components/ui/SearchBox';
import { cx } from '@/components/ui/tones';
import type { EventFilterValues } from '@/lib/history-events';

const DATES = [{ id: 'todos', label: 'Cualquier fecha' }, { id: 'hoy', label: 'Hoy' }, { id: 'personalizado', label: 'Elegir fechas' }];

function Choices({ value, options, onChange }: { value: string; options: { id: string; label: string }[]; onChange: (id: string) => void }) {
  return (
    <div className="flex gap-1.5 overflow-x-auto no-scrollbar">
      {options.map(({ id, label }) => (
        <button key={id} type="button" aria-pressed={value === id} onClick={() => onChange(id)}
          className={cx('shrink-0 rounded-full border px-3.5 py-2 text-[12px] font-bold leading-none cursor-pointer transition-colors',
            value === id ? 'bg-zinc-900 border-zinc-900 text-white' : 'bg-white border-zinc-200 text-zinc-600')}>
          {label}
        </button>
      ))}
    </div>
  );
}

/** Buscador, área (si se pasan `areas`) y fechas de los registros de actividad */
export function EventFilters({ value, onChange, areas }: {
  value: EventFilterValues; onChange: (change: Partial<EventFilterValues>) => void; areas?: { id: string; label: string }[];
}) {
  return (
    <div className="space-y-3">
      <SearchBox value={value.search} onChange={search => onChange({ search })} placeholder="Buscar empleado o habitación" />
      {areas && <Choices value={value.area} options={areas} onChange={area => onChange({ area })} />}
      <Choices value={value.date} options={DATES} onChange={date => onChange({ date })} />
      {value.date === 'personalizado' && (
        <div className="grid grid-cols-2 gap-3">
          {([['Desde', 'from'], ['Hasta', 'to']] as const).map(([label, key]) => (
            <label key={key} className="block text-[11px] font-bold text-zinc-500">
              {label}
              <input type="date" value={value[key]} onChange={e => onChange({ [key]: e.target.value })}
                className="mt-1 w-full rounded-xl border border-zinc-200 bg-white px-3 py-2.5 text-[13px] font-semibold text-zinc-800 outline-none focus:border-zinc-400" />
            </label>
          ))}
        </div>
      )}
    </div>
  );
}
