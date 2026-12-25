import { CreditCard, Send, Wallet } from 'lucide-react';
import { cx } from '@/components/ui/tones';

export type PaymentMethod = 'efectivo' | 'tarjeta' | 'transferencia';

const METHODS = [
  { id: 'efectivo', label: 'Efectivo', icon: Wallet },
  { id: 'tarjeta', label: 'Tarjeta', icon: CreditCard },
  { id: 'transferencia', label: 'Transf.', icon: Send },
] as const;

const SIZES = {
  /** Una línea, para formularios apretados */
  sm: { button: 'min-h-9 flex-row gap-1.5 rounded-lg px-2', icon: 12, text: 'text-[11px]' },
  md: { button: 'flex-col gap-1 rounded-xl py-2.5', icon: 15, text: 'text-[11px]' },
  lg: { button: 'min-h-14 flex-row gap-2 rounded-xl', icon: 16, text: 'text-[13px]' },
};

/** Botones para elegir cómo se paga: efectivo, tarjeta o transferencia */
export function MethodButtons({ value, onChange, size = 'md' }: {
  value: string | null; onChange: (method: PaymentMethod) => void; size?: keyof typeof SIZES;
}) {
  const { button, icon, text } = SIZES[size];
  return (
    <div className="flex gap-2">
      {METHODS.map(({ id, label, icon: Icon }) => (
        <button key={id} type="button" aria-pressed={value === id} onClick={() => onChange(id)}
          className={cx('flex flex-1 items-center justify-center border font-bold cursor-pointer transition-colors', button, text,
            value === id ? 'border-zinc-900 bg-zinc-900 text-white' : 'border-zinc-200 bg-white text-zinc-600 hover:bg-zinc-50')}>
          <Icon size={icon} />
          {label}
        </button>
      ))}
    </div>
  );
}
