"use client";

import { useEffect, useState } from 'react';
import { hotelToday } from '@/lib/hotel-date';
import type { TaxMonth } from '@/lib/tax-summary';

const money = (n: number) => `MX$${n.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const monthName = (month: string) =>
  new Date(`${month}-15T12:00:00Z`).toLocaleDateString('es-MX', { month: 'long', year: 'numeric', timeZone: 'UTC' });

function Line({ label, value, strong }: { label: string; value: number; strong?: boolean }) {
  return (
    <div className={`flex items-baseline justify-between gap-3 ${strong ? 'font-extrabold text-zinc-900' : 'text-zinc-600'}`}>
      <span className="text-[13px]">{label}</span>
      <span className="text-[13px] tabular-nums">{money(value)}</span>
    </div>
  );
}

/** Pestaña "Impuestos" de Finanzas: lo que retienen las plataformas y lo que le toca pagar al hotel, por mes */
export default function TaxSummary() {
  const currentMonth = hotelToday().slice(0, 7);
  const currentYear = Number(currentMonth.slice(0, 4));
  const [year, setYear] = useState(currentYear);
  const [result, setResult] = useState<{ year: number; months?: TaxMonth[]; error?: string } | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/finances/taxes?year=${year}`, { cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => { if (!cancelled) setResult(d.success ? { year, months: d.months } : { year, error: d.error }); })
      .catch(() => { if (!cancelled) setResult({ year, error: 'No se pudo cargar el resumen.' }); });
    return () => { cancelled = true; };
  }, [year]);

  const loading = result?.year !== year;
  const months = [...(result?.months || [])].reverse();

  return (
    <div className="space-y-3">
      <div className="flex gap-2">
        {[currentYear - 1, currentYear, currentYear + 1].map((y) => (
          <button key={y} onClick={() => setYear(y)}
            className={`flex-1 py-2 text-[13px] font-bold rounded-xl border ${y === year ? 'bg-zinc-900 text-white border-zinc-900' : 'bg-white text-zinc-500 border-zinc-200'}`}>
            {y}
          </button>
        ))}
      </div>

      <p className="text-[12px] text-zinc-500 leading-relaxed">
        Calculado desde las reservas y repartido por noches, como en Analytics. No cambia ningún apunte ni saldo. Los precios
        incluyen 16 % de IVA y 3 % de hospedaje; si tu impuesto de hospedaje es otro, confírmalo con tu contador.
      </p>

      {loading ? (
        <div className="p-12 text-center"><div className="w-6 h-6 border-2 border-zinc-200 border-t-zinc-900 rounded-full animate-spin mx-auto" /></div>
      ) : result?.error ? (
        <p className="p-6 text-center text-[13px] font-bold text-rose-600">{result.error}</p>
      ) : months.length === 0 ? (
        <p className="p-6 text-center text-[13px] text-zinc-500">No hay reservas en {year}.</p>
      ) : months.map(({ month, retained, due, unknown }) => (
        <section key={month} className="bg-white border border-zinc-200/80 rounded-2xl p-4 space-y-3">
          <h3 className="text-[14px] font-extrabold text-zinc-900 first-letter:uppercase">
            {monthName(month)}
            {month >= currentMonth && (
              <span className="ml-2 text-[11px] font-bold text-amber-600">{month === currentMonth ? 'en curso' : 'previsto'}</span>
            )}
          </h3>

          <div className="space-y-1">
            <p className="text-[10px] font-black uppercase tracking-widest text-rose-500">Te toca pagarlo a ti</p>
            <Line label="Reservas directas" value={due.direct.iva + due.direct.lodging} />
            <Line label="Expedia" value={due.expedia.iva + due.expedia.lodging} />
            <Line label="Total" value={due.direct.iva + due.direct.lodging + due.expedia.iva + due.expedia.lodging} strong />
            <p className="text-[11px] text-zinc-400">
              IVA {money(due.direct.iva + due.expedia.iva)} · Hospedaje {money(due.direct.lodging + due.expedia.lodging)} · sobre {money(due.direct.base + due.expedia.base)} sin impuestos
            </p>
          </div>

          <div className="space-y-1 border-t border-zinc-100 pt-3">
            <p className="text-[10px] font-black uppercase tracking-widest text-zinc-400">Lo retienen las plataformas (informativo)</p>
            <Line label="Airbnb" value={retained.airbnb} />
            <Line label="Booking.com (12%: IVA e ISR)" value={retained.booking} />
            <Line label="Total" value={retained.airbnb + retained.booking} strong />
          </div>

          {(unknown.manualOta > 0 || unknown.airbnbWithoutFigures > 0 || unknown.bookingWithoutTax > 0) && (
            <ul className="text-[11px] text-amber-700 bg-amber-50 rounded-xl p-3 space-y-1">
              {unknown.manualOta > 0 && <li>Anotadas a mano como PAGADO A/B: {unknown.manualOta}. No se suman.</li>}
              {unknown.airbnbWithoutFigures > 0 && <li>De Airbnb sin sus cifras: {unknown.airbnbWithoutFigures}. No se suman.</li>}
              {unknown.bookingWithoutTax > 0 && <li>De Booking con precio sin impuestos: {unknown.bookingWithoutTax}. No se suman: pregunta a tu contador quién los declara.</li>}
            </ul>
          )}
        </section>
      ))}
    </div>
  );
}
