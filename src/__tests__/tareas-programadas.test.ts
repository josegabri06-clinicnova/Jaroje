import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ value: '[]', tasks: [] as Record<string, unknown>[], failTasks: false, failLoad: false, saves: 0 }));
vi.mock('@/lib/db-client', () => ({
  createDbClient: () => ({
    from: (table: string) => (table === 'tasks'
      ? { insert: (rows: Record<string, unknown>[]) => ({ select: async () => {
          if (db.failTasks) return { data: null, error: new Error('sin conexión') };
          db.tasks.push(...rows);
          return { data: [{ id: `t${db.tasks.length}` }], error: null };
        } }) }
      : {
        select: () => ({ eq: () => ({ maybeSingle: async () => (db.failLoad ? { data: null, error: new Error('sin conexión') } : { data: { value: db.value }, error: null }) }) }),
        upsert: async (row: { value: string }) => { db.value = row.value; db.saves += 1; return { error: null }; },
      }),
  }),
}));

import { loadSchedules, nextTrigger, runDueSchedules, type MaintenanceSchedule } from '@/lib/maintenance-schedules';

const item = (extra: Partial<MaintenanceSchedule> = {}): MaintenanceSchedule =>
  ({ id: 'a', room: '101', description: 'Filtros', period: '1 month', last_triggered: null, next_trigger: new Date().toISOString(), ...extra });

beforeEach(() => { Object.assign(db, { value: '[]', tasks: [], failTasks: false, failLoad: false, saves: 0 }); });

describe('siguiente fecha de una tarea que se repite', () => {
  const from = new Date(2026, 11, 24, 10, 30);
  it.each([
    ['1 week', new Date(2026, 11, 31, 10, 30)],
    ['2 weeks', new Date(2027, 0, 7, 10, 30)],
    ['1 month', new Date(2027, 0, 24, 10, 30)],
    ['3 months', new Date(2027, 2, 24, 10, 30)],
    ['1 year', new Date(2027, 11, 24, 10, 30)],
    ['10 days', new Date(2027, 0, 3, 10, 30)],
    ['5 cosas', new Date(2027, 0, 24, 10, 30)],
    ['', new Date(2027, 0, 24, 10, 30)],
  ])('%s', (period, expected) => expect(nextTrigger(period, from)).toBe(expected.toISOString()));
});

describe('tareas cuya fecha ya llegó', () => {
  const later = () => new Date(Date.now() + 3 * 86_400_000).toISOString();

  it('crea solo las que tocan, guarda una vez y pasa su fecha al siguiente periodo', async () => {
    const log = vi.fn(async () => {});
    const future = item({ id: 'b', next_trigger: later() });
    const result = await runDueSchedules([item(), future], log);
    expect(db.tasks).toEqual([{ room: '101', description: '[PROGRAMADO] Filtros', type: 'mantenimiento', status: 'nuevo', reported_by: 'Sistema', direction: 'admin_to_staff' }]);
    expect(log).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: 'a' }), 't1');
    expect(result[1]).toBe(future);
    expect(new Date(result[0].next_trigger).getTime()).toBeGreaterThan(Date.now() + 27 * 86_400_000);
    expect(db.saves).toBe(1);
    expect(JSON.parse(db.value)).toEqual(result);
    await runDueSchedules(result, log);
    expect(db.tasks).toHaveLength(1);
    expect(db.saves).toBe(1);
  });

  it('si la tarea no se pudo crear, la fecha no avanza y se intentará otra vez', async () => {
    db.failTasks = true;
    const due = item();
    vi.spyOn(console, 'error').mockImplementationOnce(() => {});
    expect(await runDueSchedules([due], async () => {})).toEqual([due]);
    expect(db.saves).toBe(0);
  });

  it('un fallo al cargar no se confunde con una lista vacía', async () => {
    db.failLoad = true;
    await expect(loadSchedules()).rejects.toThrow('sin conexión');
  });
});
