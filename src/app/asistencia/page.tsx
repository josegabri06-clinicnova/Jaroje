'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ChevronLeft, ChevronRight, ArrowLeft } from 'lucide-react';
import { addDays, daysBetween, type EmployeeWeek, type Presence } from '@/lib/attendance';

type Week = { from: string; to: string; current: boolean; lastReceived: string | null; employees: EmployeeWeek[] };

const PRESENCE: Record<Presence, { dot: string; label: string }> = {
  trabajando: { dot: 'bg-emerald-500', label: 'Trabajando: aún no ha fichado la salida' },
  salio: { dot: 'bg-rose-500', label: 'Ya fichó la salida' },
  revisar: { dot: 'bg-zinc-300', label: 'Por revisar: una entrada sin salida de hace muchas horas' },
};

// Mientras se teclea una fecha (año a medias) no se consulta nada
const validDay = (day: string) => /^20\d{2}-\d{2}-\d{2}$/.test(day) && new Date(`${day}T00:00:00Z`).toISOString().startsWith(day);

const hours = (minutes: number) => `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')} min`;
const dayLabel = (day: string, options: Intl.DateTimeFormatOptions) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString('es-MX', { timeZone: 'UTC', ...options });

export default function AsistenciaPage() {
  // Vacío = semana en curso; si no, el rango que pide el usuario
  const [range, setRange] = useState({ from: '', to: '' });
  const [week, setWeek] = useState<Week | null>(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState('');

  // Quién está trabajando cambia con cada fichaje: en la semana en curso se vuelve a leer cada minuto, sin avisos si falla un intento
  const live = useRef(false);
  useEffect(() => {
    if (range.from && !(validDay(range.from) && validDay(range.to))) return;
    let current = true;
    const load = (silent: boolean) => fetch(`/api/checador/week${range.from ? `?from=${range.from}&to=${range.to}` : ''}`, { cache: 'no-store' })
      .then(res => res.json())
      .then(data => {
        if (!current) return;
        if (data.success) { live.current = !!data.current; setWeek(data); setError(''); } else if (!silent) setError(data.error || 'No se pudo cargar.');
      })
      .catch(() => { if (current && !silent) setError('No se pudo cargar. Revisa la conexión.'); });
    load(false);
    const timer = setInterval(() => { if (live.current && document.visibilityState === 'visible') load(true); }, 60_000);
    return () => { current = false; live.current = false; clearInterval(timer); };
  }, [range]);

  const span = week ? daysBetween(week.from, week.to) : 7;
  // Lo que muestran los campos: lo que el usuario escribe, o el rango que devolvió el servidor
  const shownFrom = range.from || week?.from || '';
  const shownTo = range.to || week?.to || '';
  // Si una fecha pasa a la otra, la otra la acompaña en vez de dar un rango al revés
  const pickFrom = (from: string) => setRange({ from, to: validDay(from) && from > shownTo ? from : shownTo });
  const pickTo = (to: string) => setRange({ from: validDay(to) && to < shownFrom ? to : shownFrom, to });

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <Link href="/panel" aria-label="Volver al panel" className="p-2 rounded-xl bg-white border border-zinc-200"><ArrowLeft size={18} /></Link>
        <h1 className="text-xl font-bold text-zinc-900">Asistencia</h1>
      </div>

      {week && (
        <div className="bg-white border border-zinc-200 rounded-2xl p-2 space-y-2">
          <div className="flex items-center justify-between">
            <button aria-label="Periodo anterior" onClick={() => setRange({ from: addDays(week.from, -span), to: addDays(week.to, -span) })} className="p-2 rounded-xl hover:bg-zinc-100 cursor-pointer"><ChevronLeft size={18} /></button>
            <p className="text-[13px] font-bold text-zinc-900">
              {dayLabel(week.from, { day: 'numeric', month: 'short' })} – {dayLabel(week.to, { day: 'numeric', month: 'short', year: 'numeric' })}
            </p>
            <button aria-label="Periodo siguiente" onClick={() => setRange({ from: addDays(week.from, span), to: addDays(week.to, span) })} className="p-2 rounded-xl hover:bg-zinc-100 cursor-pointer"><ChevronRight size={18} /></button>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2 text-[12px] font-bold text-zinc-500">
            <label className="flex items-center gap-1.5">Del
              <input type="date" value={shownFrom} onChange={e => e.target.value && pickFrom(e.target.value)} className="border border-zinc-200 rounded-lg px-2 py-1 text-[12px] text-zinc-900" />
            </label>
            <label className="flex items-center gap-1.5">al
              <input type="date" value={shownTo} onChange={e => e.target.value && pickTo(e.target.value)} className="border border-zinc-200 rounded-lg px-2 py-1 text-[12px] text-zinc-900" />
            </label>
            <button onClick={() => setRange({ from: '', to: '' })} className="px-3 py-1 rounded-lg bg-zinc-100 hover:bg-zinc-200 text-zinc-700 cursor-pointer">Semana actual</button>
          </div>
        </div>
      )}

      {week?.current && week.employees.length > 0 && (
        <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-bold text-zinc-500">
          <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-emerald-500" />Trabajando</span>
          <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-rose-500" />Ya fichó la salida</span>
          {week.employees.some(e => e.presence === 'revisar') && (
            <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-zinc-300" />Por revisar</span>
          )}
        </p>
      )}

      {error && <p className="text-[12px] font-bold text-rose-600">{error}</p>}
      {!week && !error && <p className="text-[12px] text-zinc-400">Cargando…</p>}
      {week && week.employees.length === 0 && <p className="text-[12px] text-zinc-500">No hay fichajes en estas fechas.</p>}

      {week?.employees.map(employee => (
        <section key={employee.employee_num} className="bg-white border border-zinc-200 rounded-2xl overflow-hidden">
          <button
            onClick={() => setOpen(open === employee.employee_num ? '' : employee.employee_num)}
            aria-expanded={open === employee.employee_num}
            className="w-full flex items-center justify-between gap-3 p-4 text-left cursor-pointer"
          >
            <span className="flex items-center gap-2 text-[13px] font-bold text-zinc-900">
              {week.current && (
                <span role="img" aria-label={PRESENCE[employee.presence].label} title={PRESENCE[employee.presence].label} className={`w-2.5 h-2.5 rounded-full shrink-0 ${PRESENCE[employee.presence].dot}`} />
              )}
              {employee.employee_num} · {employee.name}
            </span>
            <span className="text-right shrink-0">
              <span className="block text-[14px] font-black text-zinc-900">{hours(employee.minutes)}</span>
              {employee.toReview > 0 && <span className="block text-[10px] font-bold text-amber-600">{employee.toReview} por revisar</span>}
            </span>
          </button>
          {open === employee.employee_num && (
            <ul className="border-t border-zinc-100 divide-y divide-zinc-100">
              {employee.shifts.map((shift, i) => (
                <li key={i} className="flex items-center justify-between gap-2 px-4 py-2 text-[12px]">
                  <span className="font-bold text-zinc-500 w-24 capitalize">{dayLabel(shift.date, { weekday: 'short', day: 'numeric', month: 'short' })}</span>
                  <span className="text-zinc-800 flex-1">{shift.in || '—'} a {shift.out || '—'}</span>
                  <span className={`font-bold ${shift.status === 'revisar' ? 'text-amber-600' : shift.status === 'en_curso' ? 'text-emerald-600' : 'text-zinc-900'}`}>
                    {shift.status === 'revisar' ? 'Revisar' : shift.status === 'en_curso' ? 'En curso' : hours(shift.minutes)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      ))}

      {week && (
        <p className="text-[11px] text-zinc-400">
          {week.lastReceived
            ? `Último fichaje recibido: ${new Date(week.lastReceived).toLocaleString('es-MX', { timeZone: 'America/Mexico_City' })}`
            : 'Todavía no se ha recibido ningún fichaje del checador.'}
        </p>
      )}
    </div>
  );
}
