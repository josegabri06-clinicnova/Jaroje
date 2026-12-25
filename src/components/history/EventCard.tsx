import { memo, type ElementType, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import {
  ArrowDownLeft, ArrowLeftRight, ArrowUpRight, BedDouble, CheckCircle2, Lock, Package, Settings, Sparkles, Wallet, Wrench,
} from 'lucide-react';
import { BottomSheet } from '@/components/ui/BottomSheet';
import { cx } from '@/components/ui/tones';
import { FINANCE_MODULES, resolveDeepLink, type EventType, type HistoryEvent } from '@/lib/history-events';

/** Tarjeta y detalle de un registro de actividad: los comparten la pantalla de Historial y la campana */

const TYPE_STYLE: Record<EventType, { icon: ElementType; tone: string }> = {
  checkin: { icon: ArrowDownLeft, tone: 'bg-emerald-50 border-emerald-100 text-emerald-600' },
  checkout: { icon: ArrowUpRight, tone: 'bg-zinc-50 border-zinc-200 text-zinc-600' },
  booking: { icon: BedDouble, tone: 'bg-indigo-50 border-indigo-100 text-indigo-600' },
  block: { icon: Lock, tone: 'bg-rose-50 border-rose-100 text-rose-600' },
  finanzas: { icon: Wallet, tone: 'bg-emerald-50 border-emerald-100 text-emerald-600' },
  tarea: { icon: Wrench, tone: 'bg-rose-50 border-rose-100 text-rose-600' },
  inventario: { icon: Package, tone: 'bg-violet-50 border-violet-100 text-violet-600' },
  limpieza: { icon: Sparkles, tone: 'bg-amber-50 border-amber-100 text-amber-600' },
  sistema: { icon: Settings, tone: 'bg-zinc-50 border-zinc-200 text-zinc-600' },
};

const FINANCE_STYLE: Record<string, { icon: ElementType; tone: string; amount: string; sign: string; title: string }> = {
  ingreso: { icon: ArrowDownLeft, tone: 'bg-emerald-50 border-emerald-100 text-emerald-600', amount: 'text-emerald-600', sign: '+', title: 'Finanzas' },
  gasto: { icon: ArrowUpRight, tone: 'bg-rose-50 border-rose-100 text-rose-600', amount: 'text-zinc-900', sign: '-', title: 'Finanzas' },
  traspaso: { icon: ArrowLeftRight, tone: 'bg-indigo-50 border-indigo-100 text-indigo-600', amount: 'text-indigo-600', sign: '', title: 'Traspaso de fondos' },
  reconciled: { icon: CheckCircle2, tone: 'bg-amber-50 border-amber-100 text-amber-600', amount: 'text-amber-600', sign: '', title: 'Conciliación Beds24' },
};

const TASK_STATUS: Record<string, { label: string; tone: string }> = {
  resuelta: { label: 'Resuelta', tone: 'bg-emerald-50 text-emerald-700 border-emerald-100' },
  en_proceso: { label: 'En proceso', tone: 'bg-blue-50 text-blue-700 border-blue-100' },
  pendiente: { label: 'Pendiente', tone: 'bg-amber-50 text-amber-700 border-amber-100' },
  eliminada: { label: 'Eliminada', tone: 'bg-rose-50 text-rose-700 border-rose-100' },
};
const NEW_TASK = { label: 'Nueva', tone: 'bg-purple-50 text-purple-700 border-purple-100' };

const CHANNEL_TONE: Record<string, string> = {
  Airbnb: 'bg-rose-50 text-rose-700 border-rose-100',
  'Booking.com': 'bg-blue-50 text-blue-700 border-blue-100',
  WhatsApp: 'bg-emerald-50 text-emerald-700 border-emerald-100',
  'WhatsApp Bot': 'bg-emerald-50 text-emerald-700 border-emerald-100',
};
const NEUTRAL_TAG = 'bg-zinc-100 text-zinc-600 border-zinc-200';

/** Área del hotel a la que pertenece el registro */
function areaOf(ev: HistoryEvent): { label: string; tone: string } {
  const area = ev.module.toLowerCase();
  if (ev.type === 'finanzas' || FINANCE_MODULES.has(area) || area.includes('nomina')) return { label: 'Finanzas', tone: 'bg-emerald-100 text-emerald-700' };
  if (ev.type === 'limpieza' || area.includes('limpieza')) return { label: 'Limpieza', tone: 'bg-orange-100 text-orange-700' };
  if (ev.type === 'inventario' || area.includes('inventario') || area.includes('almacen')) return { label: 'Inventario', tone: 'bg-violet-100 text-violet-700' };
  if (ev.type === 'tarea' || area.includes('mantenimiento')) return { label: 'Mantenimiento', tone: 'bg-rose-100 text-rose-700' };
  if (ev.type === 'sistema') return { label: 'Sistema', tone: 'bg-zinc-100 text-zinc-600' };
  return { label: 'Recepción', tone: 'bg-blue-100 text-blue-700' };
}

/** Texto de un movimiento, empezando siempre por la habitación: «Hab 101 - Sobre S01 - Ana - Pago del saldo» */
function financeText(ev: HistoryEvent): string {
  const { description, account = '' } = ev.parsed.finance;
  const text = (typeof description === 'string' ? description : ev.desc).replace(/\[(?:Pending\s*Sync|Synced):\s*B24\]/gi, '').trim();
  const room = text.match(/(?:habitación|habitacion|hab\.?)\s*(\d+[A-Za-z]?)/i)?.[1] || ev.room;
  if (!room || text.toLowerCase().startsWith('hab')) return text;

  const envelope = /^sobre/i.test(account) ? account : /^S\d{2}$/i.test(account) ? `Sobre ${account.toUpperCase()}` : '';
  const guest = text.match(/^([^-–(]+?)(?:\s*\([^)]*\))?\s*(?:de la Habitación|de la hab|-|$)/i)?.[1].trim() ?? '';
  const rest = text.slice(guest.length)
    .replace(/(?:de la Habitación|de la hab|habitación|habitacion|hab\.?)\s*\d+[A-Za-z]?/gi, '')
    .replace(/^\s*[-–\s]+/, '')
    .trim();
  return [`Hab ${room}`, envelope, guest, rest].filter(Boolean).join(' - ');
}

const capitalized = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const money = (amount: unknown) => `MX$${Math.round(Number(amount) || 0).toLocaleString('es-MX')}`;

function Tag({ tone, children }: { tone: string; children: ReactNode }) {
  return <span className={cx('rounded-md border px-1.5 py-0.5 text-[10px] font-bold leading-none whitespace-nowrap', tone)}>{children}</span>;
}

function TypeIcon({ icon: Icon, tone }: { icon: ElementType; tone: string }) {
  return (
    <span className={cx('w-10 h-10 rounded-xl border flex items-center justify-center shrink-0', tone)}>
      <Icon size={18} strokeWidth={2.25} />
    </span>
  );
}

/** Lo que cambia de una tarjeta a otra según el tipo de registro */
function cardContent(ev: HistoryEvent): { icon: ElementType; tone: string; title: string; text: string; tags?: ReactNode; amount?: ReactNode; note?: ReactNode } {
  const title = ev.title.split(' · ')[0];
  const { finance, mantenimiento: task, reserva } = ev.parsed ?? {};
  if (finance) {
    const style = FINANCE_STYLE[finance.type] ?? FINANCE_STYLE.gasto;
    return {
      icon: style.icon, tone: style.tone, title: finance.category || style.title, text: financeText(ev),
      tags: <Tag tone={NEUTRAL_TAG}>{finance.account || 'Caja'}</Tag>,
      amount: <span className={cx('text-[15px] font-extrabold tabular-nums', style.amount)}>{style.sign}{money(finance.amount)}</span>,
    };
  }
  if (task) {
    const status = TASK_STATUS[task.status] ?? NEW_TASK;
    const photos = [task.photo_url && 'Con foto', task.resolution_photo_url && 'Con foto del arreglo'].filter(Boolean).join(' · ');
    return {
      ...TYPE_STYLE.tarea, title: task.description || ev.desc, text: photos,
      tags: <><Tag tone={status.tone}>{status.label}</Tag><Tag tone={NEUTRAL_TAG}>{task.room || ev.room ? `Hab. ${task.room || ev.room}` : 'General'}</Tag></>,
      note: task.resolutionComments && (
        <span className="mt-2 block rounded-xl bg-emerald-50/60 px-2.5 py-2 text-[11px] font-medium leading-snug text-emerald-800"><b>Cierre:</b> {task.resolutionComments}</span>
      ),
    };
  }
  if (reserva?.checkIn && reserva.checkOut) {
    return {
      ...(reserva.isBlock ? TYPE_STYLE.block : TYPE_STYLE.booking), title, text: ev.desc,
      tags: reserva.isBlock ? <Tag tone="bg-rose-100 text-rose-700 border-rose-200">Bloqueo</Tag> : <Tag tone={CHANNEL_TONE[reserva.channel] ?? NEUTRAL_TAG}>{reserva.channel}</Tag>,
      amount: !reserva.isBlock && reserva.price > 0 && <span className="text-[14px] font-extrabold tabular-nums text-indigo-600">{money(reserva.price)}</span>,
    };
  }
  return { ...TYPE_STYLE[ev.type], title, text: ev.desc };
}

/** Tarjeta de un registro. `showDate`: añade el día (cuando la lista no va agrupada por fecha) */
export const EventCard = memo(function EventCard({ ev, showDate, onOpen }: { ev: HistoryEvent; showDate?: boolean; onOpen: (ev: HistoryEvent) => void }) {
  const { icon, tone, title, text, tags, amount, note } = cardContent(ev);
  const area = areaOf(ev);
  return (
    <button type="button" onClick={() => onOpen(ev)}
      className="w-full p-4 flex items-start gap-3.5 text-left cursor-pointer transition-colors hover:bg-zinc-50 active:bg-zinc-100">
      <TypeIcon icon={icon} tone={tone} />
      <span className="min-w-0 flex-1">
        <span className="flex items-start justify-between gap-3">
          <span className="min-w-0 text-[14px] font-bold leading-snug text-zinc-900 line-clamp-2">{capitalized(title)}</span>
          <span className="shrink-0 text-right leading-snug">
            {amount}
            <span className="block text-[11px] font-medium text-zinc-500 tabular-nums">{showDate ? `${ev.date} · ${ev.time}` : ev.time}</span>
          </span>
        </span>
        {text && <span className="mt-0.5 block text-[12px] font-medium leading-snug text-zinc-500 line-clamp-2">{text}</span>}
        {note}
        <span className="mt-2 flex flex-wrap items-center gap-1.5">
          <span className={cx('rounded-md px-1.5 py-1 text-[10px] font-bold leading-none', area.tone)}>{area.label}</span>
          {tags}
          <span className="ml-auto truncate text-[11px] font-medium capitalize text-zinc-500">{ev.employee_name.toLowerCase()}</span>
        </span>
      </span>
    </button>
  );
});

/** Todo lo que se sabe de un registro, con un botón a la pantalla donde se atiende */
export function EventDetail({ ev, onClose, onNavigate }: { ev: HistoryEvent; onClose: () => void; /** Al ir a esa pantalla (por defecto, cerrar) */ onNavigate?: () => void }) {
  const router = useRouter();
  const { rawLog } = ev;
  const link = resolveDeepLink(rawLog);
  const facts = [
    ['Empleado', ev.employee_name],
    ['N.º de empleado', rawLog.employee_num || '—'],
    ['Departamento', rawLog.department || 'Sistema'],
    ['Módulo', ev.module],
    ['Ubicación', ev.room ? `Habitación ${ev.room}` : 'General'],
    ['Fecha y hora', new Date(rawLog.created_at).toLocaleString('es-MX', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })],
  ];
  return (
    <BottomSheet title="Detalle del registro" onClose={onClose} className="space-y-4">
      <div className="flex items-center gap-3">
        <TypeIcon {...TYPE_STYLE[ev.type]} />
        <p className="text-[15px] font-bold leading-snug text-zinc-900">{ev.title.split(' · ')[0]}</p>
      </div>
      <p className="whitespace-pre-line break-words rounded-2xl bg-zinc-50 p-4 text-[13px] font-medium leading-relaxed text-zinc-700">{ev.desc}</p>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
        {facts.map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className="text-[11px] font-medium text-zinc-500">{label}</dt>
            <dd className="break-words text-[13px] font-bold text-zinc-800">{capitalized(value)}</dd>
          </div>
        ))}
      </dl>
      {link && (
        <button type="button" onClick={() => { router.push(link); (onNavigate ?? onClose)(); }}
          className="w-full rounded-2xl bg-zinc-900 py-3.5 text-[14px] font-bold text-white cursor-pointer active:scale-[0.99] transition-transform">
          Ir a la sección relacionada
        </button>
      )}
    </BottomSheet>
  );
}
