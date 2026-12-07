'use client';

import { useState } from 'react';
import { Check, Users } from 'lucide-react';
import { Card } from '@/components/ui/Card';
import { Pill } from '@/components/ui/Pill';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { BarChart, type Bar } from '@/components/ui/BarChart';
import { hotelToday } from '@/lib/hotel-date';

// Resumen visual de las tarifas de un tipo de habitación: precio al huésped de cada temporada y gráfico de los próximos días.
// Solo lee lo que Precios ya cargó de Beds24 (no hace peticiones). Precios con impuestos, venta directa.

type SeasonId = 'alta' | 'media_alta' | 'media' | 'baja';
type Block = { from: string; to: string; season: string; priceDirecto: number };
type Room = { id: string; name: string; seasonBlocks?: Block[] };
type Range = { season: string; from: string; to: string };

const SEASONS: { id: SeasonId; label: string; card: string; title: string; bar: string }[] = [
  { id: 'alta', label: 'Temporada Alta', card: 'bg-rose-50/60 border-rose-200', title: 'text-rose-600', bar: 'bg-season-alta' },
  { id: 'media_alta', label: 'Temporada Media-Alta', card: 'bg-orange-50/60 border-orange-200', title: 'text-orange-600', bar: 'bg-season-media-alta' },
  { id: 'media', label: 'Temporada Media', card: 'bg-amber-50/60 border-amber-200', title: 'text-amber-600', bar: 'bg-season-media' },
  { id: 'baja', label: 'Temporada Baja', card: 'bg-blue-50/60 border-blue-200', title: 'text-blue-600', bar: 'bg-season-baja' },
];
const BAR_BY_SEASON: Record<string, string> = Object.fromEntries(SEASONS.map(s => [s.id, s.bar]));
const DAYS = 14;

const fmtMoney = (n: number) => `$${Math.round(n).toLocaleString('es-MX')}`;
const fmtShort = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k` : String(Math.round(n)));
const fmtDay = (iso: string) => new Date(iso + 'T12:00:00').toLocaleDateString('es-MX', { day: 'numeric', month: 'short' }).replace('.', '');

function addDaysIso(iso: string, days: number): string {
  const d = new Date(iso + 'T12:00:00');
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

/** El precio más repetido de una temporada (los rangos sueltos con otra tarifa no cambian el "precio de temporada") */
function typicalPrice(blocks: Block[]): number {
  const count = new Map<number, number>();
  for (const b of blocks) if (b.priceDirecto > 0) count.set(b.priceDirecto, (count.get(b.priceDirecto) ?? 0) + 1);
  let best = 0, bestCount = 0;
  for (const [price, c] of count) if (c > bestCount || (c === bestCount && price > best)) { best = price; bestCount = c; }
  return best;
}

export default function TarifasResumen({ rooms, seasonRanges, capacitySettings }: {
  rooms: Room[];
  seasonRanges: Range[];
  capacitySettings: Record<string, unknown>;
}) {
  const withData = rooms.filter(r => (r.seasonBlocks?.length ?? 0) > 0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  if (withData.length === 0) return null;
  const room = withData.find(r => r.id === selectedId) ?? withData[0];
  const blocks = room.seasonBlocks ?? [];

  const seasonCards = SEASONS
    .map(s => ({ ...s, price: typicalPrice(blocks.filter(b => b.season === s.id)) }))
    .filter(s => s.price > 0);

  const periodsOf = (season: SeasonId) => season === 'baja'
    ? 'Resto del año'
    : seasonRanges.filter(r => r.season === season && r.to >= hotelToday()).slice(0, 2).map(r => `${fmtDay(r.from)} – ${fmtDay(r.to)}`).join(' · ');

  const today = hotelToday();
  const bars: Bar[] = Array.from({ length: DAYS }, (_, i) => {
    const day = addDaysIso(today, i);
    const block = blocks.find(b => b.from <= day && day <= b.to);
    const price = block?.priceDirecto ?? 0;
    return { label: String(Number(day.slice(8))), value: price, caption: price ? fmtShort(price) : '', className: BAR_BY_SEASON[block?.season ?? ''] ?? 'bg-zinc-300' };
  });

  const capacity = capacitySettings[room.id] as { base?: number; max?: number } | undefined;
  const extraGuest = Number(capacitySettings.extra_guest_price) || 0;

  return (
    <Card className="space-y-4">
      <SectionHeader
        title={`Tarifas · ${room.name}`}
        subtitle="Precio al huésped con impuestos (venta directa)"
        right={<Pill tone="emerald" icon={<Check size={11} strokeWidth={3} />}>Beds24</Pill>}
      />

      {/* Tipo de habitación */}
      <div className="flex gap-1.5 overflow-x-auto pb-0.5 -mx-1 px-1">
        {withData.map(r => (
          <button
            key={r.id}
            type="button"
            onClick={() => setSelectedId(r.id)}
            aria-pressed={r.id === room.id}
            className={`shrink-0 px-3 py-1.5 rounded-full text-[12px] font-semibold border transition-colors cursor-pointer ${r.id === room.id ? 'bg-zinc-900 text-white border-zinc-900' : 'bg-white text-zinc-600 border-zinc-200 hover:border-zinc-300'}`}
          >
            {r.name}
          </button>
        ))}
      </div>

      {/* Precio de cada temporada */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        {seasonCards.map(s => (
          <div key={s.id} className={`rounded-2xl border p-3 ${s.card}`}>
            <p className={`text-[12px] font-bold ${s.title}`}>{s.label}</p>
            <p className="text-[24px] font-extrabold tracking-tight text-zinc-900 leading-tight mt-0.5 tabular-nums">{fmtMoney(s.price)}</p>
            <p className="text-[10.5px] text-zinc-500 font-medium mt-0.5 line-clamp-2">MXN / noche · {periodsOf(s.id) || 'Sin fechas próximas'}</p>
          </div>
        ))}
      </div>

      {/* Huésped extra */}
      {(extraGuest > 0 || capacity?.base) && (
        <div className="flex items-center gap-2 bg-violet-50/60 border border-violet-100 rounded-xl px-3 py-2 text-[12.5px] font-semibold text-zinc-700">
          <Users size={14} className="text-violet-500 shrink-0" />
          <span>
            Huésped extra: <span className="text-violet-600 font-bold">+{fmtMoney(extraGuest)} MXN</span> por noche
            {capacity?.base ? ` · base ${capacity.base}` : ''}{capacity?.max ? ` · máximo ${capacity.max}` : ''}
          </span>
        </div>
      )}

      {/* Precios de los próximos días */}
      <div>
        <p className="text-[13px] font-bold text-zinc-800 mb-2">Próximos {DAYS} días · Beds24</p>
        <BarChart bars={bars} height={110} ariaLabel={`Precio por noche de ${room.name} los próximos ${DAYS} días`} />
      </div>
    </Card>
  );
}
