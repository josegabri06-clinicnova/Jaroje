interface DateRangeFieldsProps {
  from: string;
  to: string;
  onFrom: (date: string) => void;
  onTo: (date: string) => void;
}

/** Campos «Desde» y «Hasta», a medias, con la etiqueta dentro del recuadro para que la fecha quepa entera en el móvil */
export function DateRangeFields({ from, to, onFrom, onTo }: DateRangeFieldsProps) {
  return (
    <div className="grid grid-cols-2 gap-2 w-full">
      {([['Desde', from, onFrom], ['Hasta', to, onTo]] as const).map(([label, value, onDate]) => (
        <label key={label} className="relative min-w-0">
          <span className="absolute left-3.5 top-2 text-[11px] font-semibold leading-none text-zinc-500 pointer-events-none">{label}</span>
          <input
            type="date"
            value={value}
            onChange={e => onDate(e.target.value)}
            onBlur={e => onDate(e.currentTarget.value)}
            className="w-full bg-white border border-zinc-200/80 rounded-xl pt-6 pb-1.5 px-3.5 text-[13px] font-semibold text-zinc-700 outline-none focus:border-zinc-400"
          />
        </label>
      ))}
    </div>
  );
}
