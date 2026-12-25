import { cx } from './tones';

type StatusOption<T extends string> = { id: T; label: string; count: number; /** Color del punto (clase bg-…) */ dot: string; hint?: string };

/** Filtro por estado con su cifra. Si hay poco sitio, tres arriba y dos abajo para no dejar huecos; si cabe, en una fila */
export function StatusTiles<T extends string>({ value, onChange, options }: { value: T; onChange: (id: T) => void; options: readonly StatusOption<T>[] }) {
  return (
    <div className="@container">
      <div className="grid grid-cols-6 @xl:grid-cols-5 gap-2 select-none">
        {options.map((option, i) => (
          <button
            key={option.id}
            type="button"
            onClick={() => onChange(option.id)}
            aria-pressed={value === option.id}
            className={cx(
              '@xl:col-span-1 min-w-0 text-left border rounded-2xl p-3 flex flex-col cursor-pointer active:scale-95 transition-transform',
              i < 3 ? 'col-span-2' : 'col-span-3',
              value === option.id ? 'bg-white border-zinc-900 ring-1 ring-zinc-900' : 'bg-white border-zinc-200 hover:border-zinc-300',
            )}
          >
            <span className="flex items-center gap-1.5 text-[12px] font-bold text-zinc-700">
              <span className={cx('w-2 h-2 shrink-0 rounded-full max-[350px]:hidden', option.dot)} />
              <span className="truncate">{option.label}</span>
            </span>
            <span className="flex items-baseline gap-2 mt-1.5">
              <span className="text-[24px] font-extrabold text-zinc-900 leading-none tabular-nums">{option.count}</span>
              {option.hint && <span className="text-[11px] font-semibold text-emerald-600">{option.hint}</span>}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
