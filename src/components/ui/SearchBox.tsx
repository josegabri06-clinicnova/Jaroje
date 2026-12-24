import { startTransition, useState } from 'react';
import { Search, X } from 'lucide-react';
import { cx } from './tones';

/**
 * Buscador de una lista. Lo escrito se ve al instante; filtrar la lista (que puede tener cientos de filas) se hace como transición,
 * sin frenar el teclado.
 */
export function SearchBox({ value, onChange, placeholder, className }: {
  value: string; onChange: (text: string) => void; placeholder: string; className?: string;
}) {
  const [text, setText] = useState(value);
  // Si la pantalla cambia el valor por su cuenta (recupera la última búsqueda, limpia filtros…), el campo lo sigue
  const [applied, setApplied] = useState(value);
  const [sent, setSent] = useState(value);
  if (value !== applied) {
    setApplied(value);
    if (value !== sent) {
      setSent(value);
      setText(value);
    }
  }

  const search = (next: string) => {
    setText(next);
    setSent(next);
    startTransition(() => onChange(next));
  };

  return (
    <div className={cx('relative', className)}>
      <Search size={17} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-400 pointer-events-none" />
      <input type="text" inputMode="search" enterKeyHint="search" autoComplete="off" aria-label={placeholder} placeholder={placeholder}
        value={text} onChange={e => search(e.target.value)}
        className="w-full bg-white border border-zinc-200 rounded-2xl pl-10 pr-11 py-3 text-[16px] font-medium text-zinc-900 placeholder:text-[14px] placeholder:text-zinc-400 outline-none focus:border-zinc-400 focus:ring-4 focus:ring-zinc-900/5 transition-shadow" />
      {text && (
        <button type="button" aria-label="Borrar búsqueda" onClick={() => search('')}
          className="absolute right-1 top-1/2 -translate-y-1/2 w-10 h-10 flex items-center justify-center text-zinc-500 cursor-pointer">
          <span className="w-6 h-6 rounded-full bg-zinc-100 flex items-center justify-center"><X size={12} strokeWidth={3} /></span>
        </button>
      )}
    </div>
  );
}
