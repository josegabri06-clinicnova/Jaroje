import { useState } from 'react';
import { format } from 'date-fns';
import { es } from 'date-fns/locale';
import { Plus, Trash2 } from 'lucide-react';
import { Card } from '@/components/ui/Card';
import { cx } from '@/components/ui/tones';
import { LocationSelect } from './LocationSelect';
import {
  SYSTEM_ORIGIN, afterTrigger, createScheduledTask, loadSchedules, nextTrigger, runDueSchedules, saveSchedules,
  type MaintenanceSchedule, type TaskOrigin,
} from '@/lib/maintenance-schedules';

const PERIODS: Record<string, string> = {
  '1 week': 'Cada semana',
  '2 weeks': 'Cada 2 semanas',
  '1 month': 'Cada mes',
  '3 months': 'Cada 3 meses',
  '6 months': 'Cada 6 meses',
  '1 year': 'Cada año',
};

/**
 * Trabajos de mantenimiento que se repiten. La pantalla llama a `load` al abrirse, porque es ahí cuando se crean las tareas cuya
 * fecha ya llegó. `log` anota en el historial y `onTaskCreated` vuelve a cargar la lista de tareas. `forced` es cómo se firman las
 * tareas que se crean a mano.
 */
export function useSchedules(
  log: (action: string, room: string, details: string) => Promise<void>,
  onTaskCreated: () => void,
  forced: TaskOrigin = SYSTEM_ORIGIN,
) {
  const [schedules, setSchedules] = useState<MaintenanceSchedule[]>();
  const [failed, setFailed] = useState(false);

  const logTask = (action: string, text: string, item: MaintenanceSchedule, taskId: string, origin = SYSTEM_ORIGIN) =>
    log(action, item.room, JSON.stringify({
      text: `${text} en ${item.room}: ${item.description}`,
      mantenimiento: { taskId, room: item.room, description: item.description, status: 'nuevo', type: 'mantenimiento', reported_by: origin.reportedBy },
    }));

  const load = async () => {
    setFailed(false);
    try {
      const list = await loadSchedules();
      setSchedules(list);
      let created = false;
      const updated = await runDueSchedules(list, async (item, taskId) => {
        created = true;
        await logTask('report_maintenance_scheduled', 'Tarea programada auto-creada', item, taskId);
      });
      if (!created) return;
      setSchedules(updated);
      onTaskCreated();
    } catch (err) {
      console.error('Error al cargar programaciones:', err);
      setFailed(true);
    }
  };

  /** Cambia la lista partiendo de lo que hay guardado, para no pisar lo que otra persona acabe de añadir */
  const change = async (edit: (list: MaintenanceSchedule[]) => MaintenanceSchedule[]) => {
    const next = edit(await loadSchedules());
    await saveSchedules(next);
    setSchedules(next);
  };

  const add = async (item: Omit<MaintenanceSchedule, 'id' | 'last_triggered'>) => {
    await change(list => [...list, { id: String(Date.now()), last_triggered: null, ...item }]);
  };

  const remove = (id: string) => change(list => list.filter(s => s.id !== id));

  const runNow = async (item: MaintenanceSchedule) => {
    const taskId = await createScheduledTask(item, forced);
    await logTask('report_maintenance_scheduled_forced', 'Tarea programada forzada manualmente', item, taskId, forced);
    onTaskCreated();
    await change(list => list.map(s => (s.id === item.id ? afterTrigger(s) : s)));
  };

  return { schedules, failed, load, add, remove, runNow };
}

/** `startNow`: la primera tarea se crea al guardar; si no, cuando pase el primer periodo */
export function SchedulesPanel({ data, startNow = false }: { data: ReturnType<typeof useSchedules>; startNow?: boolean }) {
  const { schedules, failed, load, add, remove, runNow } = data;
  const [room, setRoom] = useState('General');
  const [period, setPeriod] = useState('1 month');
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);

  const attempt = async (action: () => Promise<void>, errorText: string) => {
    if (busy) return;
    setBusy(true);
    try {
      await action();
    } catch (err) {
      console.error(err);
      alert(errorText);
    } finally {
      setBusy(false);
    }
  };

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    const text = description.trim();
    if (!text) return;
    attempt(async () => {
      await add({ room, description: text, period, next_trigger: startNow ? new Date().toISOString() : nextTrigger(period) });
      setDescription('');
      alert('📅 Mantenimiento programado con éxito.');
      if (startNow) await load();
    }, 'No se pudo guardar la programación.');
  };

  const now = new Date();
  const day = (iso: string) => format(new Date(iso), 'd MMM yyyy', { locale: es });

  return (
    <div className="grid gap-5 md:grid-cols-3 md:items-start animate-in fade-in duration-200">
      <Card className="p-5">
        <h3 className="font-display text-[20px] text-zinc-900">Nueva tarea que se repite</h3>
        <form onSubmit={save} className="mt-4 space-y-4">
          <Field label="Ubicación"><LocationSelect value={room} onChange={setRoom} /></Field>
          <Field label="Frecuencia">
            <select aria-label="Frecuencia" value={period} onChange={e => setPeriod(e.target.value)}
              className="w-full bg-zinc-50 border border-zinc-200 rounded-xl px-4 py-3 outline-none text-[15px] font-bold text-zinc-900 focus:ring-2 focus:ring-zinc-900/10">
              {Object.entries(PERIODS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select>
          </Field>
          <Field label="Descripción">
            <textarea aria-label="Descripción" rows={3} required value={description} onChange={e => setDescription(e.target.value)}
              placeholder="Ej. Limpieza de filtros de aire acondicionado…"
              className="w-full bg-zinc-50 border border-zinc-200 rounded-xl px-4 py-3 outline-none text-[15px] font-medium text-zinc-900 focus:ring-2 focus:ring-zinc-900/10 resize-none" />
          </Field>
          <p className="text-[12px] text-zinc-500">
            {startNow ? 'La primera tarea se crea al guardar.' : `La primera tarea se creará el ${day(nextTrigger(period, now))}.`}
          </p>
          <button type="submit" disabled={busy || !schedules || !description.trim()}
            className="w-full min-h-12 rounded-xl bg-zinc-900 text-white text-[14px] font-bold flex items-center justify-center gap-2 cursor-pointer active:scale-[0.98] transition-transform disabled:opacity-50">
            <Plus size={16} /> Programar
          </button>
        </form>
      </Card>

      <div className="space-y-3 md:col-span-2">
        <h3 className="font-display text-[20px] text-zinc-900">Tareas que se repiten{schedules && ` (${schedules.length})`}</h3>
        {failed ? (
          <Card className="p-8 text-center text-[13px] text-zinc-500">
            No se pudieron cargar.{' '}
            <button type="button" onClick={load} className="font-bold text-brand underline cursor-pointer">Reintentar</button>
          </Card>
        ) : !schedules ? (
          <Card className="p-8 text-center text-[13px] text-zinc-500">Cargando…</Card>
        ) : schedules.length === 0 ? (
          <Card className="p-8 text-center text-[13px] text-zinc-500">Todavía no hay ninguna.</Card>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {schedules.map(item => {
              const overdue = new Date(item.next_trigger) <= now;
              return (
                <Card key={item.id} className="flex flex-col gap-3">
                  <div className="flex items-center justify-between gap-2 text-[12px]">
                    <span className="rounded-full bg-indigo-50 px-2.5 py-1 font-bold text-brand">{/^\d/.test(item.room) ? `Hab. ${item.room}` : item.room}</span>
                    <span className="font-medium text-zinc-500">{PERIODS[item.period] || item.period}</span>
                  </div>
                  <p className="flex-1 text-[14px] font-semibold leading-snug text-zinc-900 whitespace-pre-line">{item.description}</p>
                  <dl className="grid grid-cols-2 gap-2 border-t border-zinc-100 pt-3 text-[12px] text-zinc-500">
                    <div><dt>Última vez</dt><dd className="font-bold text-zinc-800">{item.last_triggered ? day(item.last_triggered) : 'Nunca'}</dd></div>
                    <div><dt>Próxima</dt><dd className={cx('font-bold', overdue ? 'text-rose-600' : 'text-zinc-800')}>{day(item.next_trigger)}</dd></div>
                  </dl>
                  <div className="flex gap-2">
                    <button type="button" disabled={busy}
                      onClick={() => confirm(`¿Crear ahora la tarea «${item.description}»?`) && attempt(async () => {
                        await runNow(item);
                        alert('✅ Tarea creada con éxito y programación actualizada.');
                      }, 'No se pudo crear la tarea o actualizar su fecha.')}
                      className="min-h-10 flex-1 rounded-xl bg-zinc-100 text-[13px] font-bold text-zinc-800 cursor-pointer active:scale-[0.97] transition-transform disabled:opacity-50">
                      Crear tarea ahora
                    </button>
                    <button type="button" disabled={busy} aria-label="Eliminar"
                      onClick={() => confirm('¿Eliminar esta tarea que se repite?') && attempt(async () => {
                        await remove(item.id);
                        alert('Programación eliminada.');
                      }, 'No se pudo eliminar.')}
                      className="w-10 min-h-10 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center cursor-pointer active:scale-95 transition-transform disabled:opacity-50">
                      <Trash2 size={16} />
                    </button>
                  </div>
                </Card>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <span className="mb-1.5 block text-[12px] font-bold text-zinc-500">{label}</span>
      {children}
    </div>
  );
}
