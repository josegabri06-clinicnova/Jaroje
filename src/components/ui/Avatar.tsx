import { cx, initialsOf } from './tones';

/** Círculo con las iniciales de una persona */
export function Avatar({ name, size = 36, className }: { name: string | null | undefined; size?: number; className?: string }) {
  return (
    <span
      aria-hidden
      style={{ width: size, height: size, fontSize: Math.round(size * 0.34) }}
      className={cx('inline-flex shrink-0 items-center justify-center rounded-full bg-zinc-100 text-zinc-600 font-bold', className)}
    >
      {initialsOf(name)}
    </span>
  );
}
