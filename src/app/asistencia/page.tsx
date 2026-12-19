'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { ChevronLeft, ChevronRight, ArrowLeft } from 'lucide-react';
import { addDays, type EmployeeWeek } from '@/lib/attendance';

type Week = { monday: string; lastReceived: string | null; employees: EmployeeWeek[] };

const hours = (minutes: number) => `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')} min`;
const dayLabel = (day: string, options: Intl.DateTimeFormatOptions) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString('es-MX', { timeZone: 'UTC', ...options });

export default function AsistenciaPage() {
  const [day, setDay] = useState('');
  const [week, setWeek] = useState<Week | null>(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState('');

  useEffect(() => {
    let current = true;
    fetch(`/api/checador/week?day=${day}`, { cache: 'no-store' })
      .then(res => res.json())
      .then(data => {
        if (!current) return;
        if (data.success) { setWeek(data); setError(''); } else setError(data.error || 'No se pudo cargar.');
      })
      .catch(() => current && setError('No se pudo cargar. Revisa la conexión.'));
    return () => { current = false; };
  }, [day]);

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <Link href="/panel" aria-label="Volver al panel" className="p-2 rounded-xl bg-white border border-zinc-200"><ArrowLeft size={18} /></Link>
        <h1 className="text-xl font-bold text-zinc-900">Asistencia</h1>
      </div>

      {week && (
        <div className="flex items-center justify-between bg-white border border-zinc-200 rounded-2xl p-2">
          <button aria-label="Semana anterior" onClick={() => setDay(addDays(week.monday, -7))} className="p-2 rounded-xl hover:bg-zinc-100 cursor-pointer"><ChevronLeft size={18} /></button>
          <p className="text-[13px] font-bold text-zinc-900">
            {dayLabel(week.monday, { day: 'numeric', month: 'short' })} – {dayLabel(addDays(week.monday, 6), { day: 'numeric', month: 'short', year: 'numeric' })}
          </p>
          <button aria-label="Semana siguiente" onClick={() => setDay(addDays(week.monday, 7))} className="p-2 rounded-xl hover:bg-zinc-100 cursor-pointer"><ChevronRight size={18} /></button>
        </div>
      )}

      {error && <p className="text-[12px] font-bold text-rose-600">{error}</p>}
      {!week && !error && <p className="text-[12px] text-zinc-400">Cargando…</p>}
      {week && week.employees.length === 0 && <p className="text-[12px] text-zinc-500">No hay fichajes en esta semana.</p>}

      {week?.employees.map(employee => (
        <section key={employee.employee_num} className="bg-white border border-zinc-200 rounded-2xl overflow-hidden">
          <button
            onClick={() => setOpen(open === employee.employee_num ? '' : employee.employee_num)}
            aria-expanded={open === employee.employee_num}
            className="w-full flex items-center justify-between gap-3 p-4 text-left cursor-pointer"
          >
            <span className="text-[13px] font-bold text-zinc-900">{employee.employee_num} · {employee.name}</span>
            <span className="text-right shrink-0">
              <span className="block text-[14px] font-black text-zinc-900">{hours(employee.minutes)}</span>
              {employee.toReview > 0 && <span className="block text-[10px] font-bold text-amber-600">{employee.toReview} por revisar</span>}
            </span>
          </button>
          {open === employee.employee_num && (
            <ul className="border-t border-zinc-100 divide-y divide-zinc-100">
              {employee.shifts.map((shift, i) => (
                <li key={i} className="flex items-center justify-between gap-2 px-4 py-2 text-[12px]">
                  <span className="font-bold text-zinc-500 w-16 capitalize">{dayLabel(shift.date, { weekday: 'short', day: 'numeric' })}</span>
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
