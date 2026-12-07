// Tonos de color del kit de interfaz. Clases literales de Tailwind (el compilador solo incluye las que encuentra escritas).
export type Tone = 'blue' | 'amber' | 'teal' | 'violet' | 'rose' | 'emerald' | 'orange' | 'zinc';

export const TONES: Record<Tone, { text: string; soft: string; border: string; solid: string; icon: string }> = {
  blue:    { text: 'text-blue-600',    soft: 'bg-blue-50',    border: 'border-blue-200',    solid: 'bg-blue-500',    icon: 'text-blue-500' },
  amber:   { text: 'text-amber-600',   soft: 'bg-amber-50',   border: 'border-amber-200',   solid: 'bg-amber-500',   icon: 'text-amber-500' },
  teal:    { text: 'text-teal-600',    soft: 'bg-teal-50',    border: 'border-teal-200',    solid: 'bg-teal-500',    icon: 'text-teal-500' },
  violet:  { text: 'text-violet-600',  soft: 'bg-violet-50',  border: 'border-violet-200',  solid: 'bg-violet-500',  icon: 'text-violet-500' },
  rose:    { text: 'text-rose-600',    soft: 'bg-rose-50',    border: 'border-rose-200',    solid: 'bg-rose-500',    icon: 'text-rose-500' },
  emerald: { text: 'text-emerald-600', soft: 'bg-emerald-50', border: 'border-emerald-200', solid: 'bg-emerald-500', icon: 'text-emerald-500' },
  orange:  { text: 'text-orange-600',  soft: 'bg-orange-50',  border: 'border-orange-200',  solid: 'bg-orange-500',  icon: 'text-orange-500' },
  zinc:    { text: 'text-zinc-700',    soft: 'bg-zinc-100',   border: 'border-zinc-200',    solid: 'bg-zinc-400',    icon: 'text-zinc-500' },
};

/** Une clases ignorando las vacías */
export const cx = (...classes: Array<string | false | null | undefined>) => classes.filter(Boolean).join(' ');

/** Iniciales para un avatar: primera letra de las dos primeras palabras ("Lucía Fernández" → "LF", "Ana" → "A") */
export function initialsOf(name: string | null | undefined): string {
  const words = String(name ?? '').trim().split(/\s+/).filter(w => /\p{L}|\d/u.test(w));
  return words.slice(0, 2).map(w => (w.match(/[\p{L}\d]/u)?.[0] ?? '').toUpperCase()).join('') || '?';
}
