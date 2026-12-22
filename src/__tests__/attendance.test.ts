import { describe, it, expect } from 'vitest';
import { buildAsistencia, buildRange, buildShifts, buildWeek, daysBetween, mondayOf, type Punch } from '@/lib/attendance';

const p = (at: string, punch: number, employee_num = '103'): Punch => ({ employee_num, punched_at: at, punch, device_name: '103 INES' });
const NOW = '2026-12-18 12:00:00';

describe('turnos del checador', () => {
  it('empareja entrada y salida y cuenta los minutos', () => {
    expect(buildShifts([p('2026-12-14T07:56:00', 0), p('2026-12-14T16:15:00', 1)], NOW))
      .toEqual([{ date: '2026-12-14', in: '07:56', out: '16:15', minutes: 499, status: 'completo' }]);
  });

  it('un turno de noche cuenta en el día en que empezó', () => {
    const [shift] = buildShifts([p('2026-12-14T20:00:00', 0), p('2026-12-15T08:00:00', 1)], NOW);
    expect([shift.date, shift.minutes, shift.status]).toEqual(['2026-12-14', 720, 'completo']);
  });

  it('el dedo puesto dos veces cuenta una: primera entrada y última salida', () => {
    const shifts = buildShifts([
      p('2026-12-14T08:00:00', 0), p('2026-12-14T08:03:00', 0), p('2026-12-14T16:00:00', 1), p('2026-12-14T16:00:03', 1),
    ], NOW);
    expect(shifts).toHaveLength(1);
    expect([shifts[0].in, shifts[0].out, shifts[0].minutes]).toEqual(['08:00', '16:00', 480]);
  });

  it('sin salida o sin entrada no inventa horas: queda por revisar', () => {
    const shifts = buildShifts([p('2026-12-14T08:00:00', 0), p('2026-12-15T16:00:00', 1)], NOW);
    expect(shifts.map(s => [s.date, s.minutes, s.status])).toEqual([['2026-12-14', 0, 'revisar'], ['2026-12-15', 0, 'revisar']]);
  });

  it('la entrada de hoy sin salida está en curso', () => {
    expect(buildShifts([p('2026-12-18T08:00:00', 0)], NOW)[0].status).toBe('en_curso');
  });

  it('salida a comer y vuelta suman los dos tramos', () => {
    const [ines] = buildWeek([
      p('2026-12-14T08:00:00', 0), p('2026-12-14T13:00:00', 1), p('2026-12-14T14:00:00', 0), p('2026-12-14T17:00:00', 1),
    ], '2026-12-14', NOW);
    expect([ines.name, ines.minutes, ines.shifts.length]).toEqual(['INES', 480, 2]);
  });

  it('la semana va de lunes a domingo y empareja la salida del lunes siguiente', () => {
    expect([mondayOf('2026-12-14'), mondayOf('2026-12-20')]).toEqual(['2026-12-14', '2026-12-14']);
    const punches = [p('2026-12-13T20:00:00', 0), p('2026-12-14T06:00:00', 1), p('2026-12-20T20:00:00', 0), p('2026-12-21T06:00:00', 1)];
    const [ines] = buildWeek(punches, '2026-12-14', '2026-12-22 00:00:00');
    expect(ines.shifts.map(s => s.date)).toEqual(['2026-12-20']);
    expect(ines.minutes).toBe(600);
  });
});

describe('semáforo: trabajando o ya fichó la salida', () => {
  const week = (punches: Punch[], now = NOW) => buildWeek(punches, '2026-12-14', now);
  const presence = (punches: Punch[], now = NOW) => week(punches, now)[0]?.presence;

  it('verde: entró y todavía no ha fichado la salida', () => {
    expect(presence([p('2026-12-18T08:00:00', 0)])).toBe('trabajando');
  });

  it('rojo: ya fichó la salida', () => {
    expect(presence([p('2026-12-18T08:00:00', 0), p('2026-12-18T11:30:00', 1)])).toBe('salio');
  });

  it('salió a comer: rojo; al volver: verde', () => {
    const out = [p('2026-12-18T08:00:00', 0), p('2026-12-18T10:30:00', 1)];
    expect(presence(out)).toBe('salio');
    expect(presence([...out, p('2026-12-18T11:15:00', 0)])).toBe('trabajando');
  });

  it('un turno de noche que cruza la medianoche sigue en verde hasta que ficha la salida', () => {
    expect(presence([p('2026-12-17T20:00:00', 0)], '2026-12-18 02:00:00')).toBe('trabajando');
    expect(presence([p('2026-12-17T20:00:00', 0), p('2026-12-18T06:00:00', 1)], '2026-12-18 07:00:00')).toBe('salio');
  });

  it('una salida suelta (sin entrada) también es rojo: ya fichó la salida', () => {
    expect(presence([p('2026-12-18T16:00:00', 1)])).toBe('salio');
  });

  it('una entrada de hace más de 18 horas sin salida no se da por verde: queda por revisar', () => {
    expect(presence([p('2026-12-16T08:00:00', 0)])).toBe('revisar');
  });

  it('cada empleado tiene su propio estado', () => {
    const [a, b] = week([
      p('2026-12-18T08:00:00', 0, '101'), p('2026-12-18T09:00:00', 0, '102'), p('2026-12-18T11:00:00', 1, '102'),
    ]);
    expect([a.employee_num, a.presence, b.employee_num, b.presence]).toEqual(['101', 'trabajando', '102', 'salio']);
  });

  it('quien sigue en un turno que empezó el domingo anterior aparece en la semana nueva, en verde y con 0 horas', () => {
    const [ines] = buildWeek([p('2026-12-20T22:00:00', 0)], '2026-12-21', '2026-12-21 02:00:00');
    expect([ines.presence, ines.minutes, ines.shifts.length]).toEqual(['trabajando', 0, 0]);
  });

  it('quien ya salió y no tiene turnos esta semana no aparece', () => {
    expect(buildWeek([p('2026-12-20T22:00:00', 0), p('2026-12-21T05:00:00', 1)], '2026-12-21', '2026-12-21 09:00:00')).toEqual([]);
  });
});

describe('rango de fechas libre', () => {
  const day = (d: number, hin = '08:00:00', hout = '16:00:00', num = '103') => [
    p(`2026-12-${String(d).padStart(2, '0')}T${hin}`, 0, num), p(`2026-12-${String(d).padStart(2, '0')}T${hout}`, 1, num),
  ];
  const NOW_RANGE = '2026-12-31 12:00:00';

  it('cuenta los días de un rango con ambos extremos', () => {
    expect(daysBetween('2026-12-15', '2026-12-30')).toBe(16);
    expect(daysBetween('2026-12-15', '2026-12-15')).toBe(1);
    expect(daysBetween('2026-12-14', '2026-12-20')).toBe(7);
  });

  it('del 15 al 30 suma solo esos días, aunque cruce dos semanas', () => {
    const punches = [...day(13), ...day(15), ...day(21), ...day(30), ...day(31)];
    const [ines] = buildRange(punches, '2026-12-15', '2026-12-30', NOW_RANGE);
    expect(ines.shifts.map(s => s.date)).toEqual(['2026-12-15', '2026-12-21', '2026-12-30']);
    expect(ines.minutes).toBe(3 * 480);
  });

  it('un rango de un solo día funciona', () => {
    const [ines] = buildRange([...day(14), ...day(15), ...day(16)], '2026-12-15', '2026-12-15', NOW_RANGE);
    expect(ines.shifts).toHaveLength(1);
    expect(ines.minutes).toBe(480);
  });

  it('el turno de noche del último día del rango cuenta entero y el del día anterior al inicio no', () => {
    const punches = [p('2026-12-14T22:00:00', 0), p('2026-12-15T06:00:00', 1), p('2026-12-30T22:00:00', 0), p('2026-12-31T06:00:00', 1)];
    const [ines] = buildRange(punches, '2026-12-15', '2026-12-30', NOW_RANGE);
    expect(ines.shifts.map(s => s.date)).toEqual(['2026-12-30']);
    expect(ines.minutes).toBe(480);
  });

  it('buildWeek es lo mismo que el rango lunes a domingo', () => {
    const punches = [...day(14), ...day(20), ...day(21)];
    expect(buildWeek(punches, '2026-12-14', NOW_RANGE)).toEqual(buildRange(punches, '2026-12-14', '2026-12-20', NOW_RANGE));
  });

  it('cada empleado suma solo lo suyo en el rango', () => {
    const list = buildRange([...day(16), ...day(17, '09:00:00', '13:00:00', '110')], '2026-12-15', '2026-12-30', NOW_RANGE);
    expect(list.map(e => [e.employee_num, e.minutes])).toEqual([['103', 480], ['110', 240]]);
  });
});

describe('filas de la tabla asistencia', () => {
  const NOW_A = '2026-12-22 12:00:00';

  it('un turno completo guarda día, entrada, salida y minutos', () => {
    const [row] = buildAsistencia([p('2026-12-21T07:56:00', 0), p('2026-12-21T16:15:00', 1)], '2026-12-21', '2026-12-21', NOW_A);
    expect(row).toEqual({
      clave: '103|2026-12-21|E07:56', employee_num: '103', employee_name: 'INES', work_date: '2026-12-21',
      entry_time: '07:56', exit_date: '2026-12-21', exit_time: '16:15', minutes: 499, status: 'completo',
    });
  });

  it('el turno de noche termina al día siguiente y conserva la misma clave al completarse', () => {
    const open = buildAsistencia([p('2026-12-21T22:00:00', 0)], '2026-12-21', '2026-12-21', '2026-12-21 23:00:00')[0];
    const done = buildAsistencia([p('2026-12-21T22:00:00', 0), p('2026-12-22T06:00:00', 1)], '2026-12-21', '2026-12-22', NOW_A)[0];
    expect(open).toMatchObject({ status: 'en_curso', exit_time: null, exit_date: null, minutes: 0 });
    expect(done).toMatchObject({ status: 'completo', exit_date: '2026-12-22', exit_time: '06:00', minutes: 480 });
    expect(done.clave).toBe(open.clave);
  });

  it('solo devuelve los turnos de los días pedidos', () => {
    const punches = [p('2026-12-19T08:00:00', 0), p('2026-12-19T16:00:00', 1), p('2026-12-21T08:00:00', 0), p('2026-12-21T16:00:00', 1)];
    expect(buildAsistencia(punches, '2026-12-21', '2026-12-22', NOW_A).map(r => r.work_date)).toEqual(['2026-12-21']);
  });

  it('una salida suelta se guarda con su propia clave, y una entrada olvidada queda por revisar', () => {
    const lone = buildAsistencia([p('2026-12-21T16:00:00', 1)], '2026-12-21', '2026-12-21', NOW_A)[0];
    expect(lone).toMatchObject({ clave: '103|2026-12-21|S16:00', entry_time: null, exit_time: '16:00', status: 'revisar' });
    const forgot = buildAsistencia([p('2026-12-19T08:00:00', 0)], '2026-12-19', '2026-12-19', NOW_A)[0];
    expect(forgot.status).toBe('revisar');
  });

  it('separa a cada empleado y las claves no se repiten', () => {
    const punches = [p('2026-12-21T08:00:00', 0), p('2026-12-21T16:00:00', 1), p('2026-12-21T08:00:00', 0, '110'), p('2026-12-21T16:00:00', 1, '110')];
    const rows = buildAsistencia(punches, '2026-12-21', '2026-12-21', NOW_A);
    expect(rows.map(r => r.employee_num).sort()).toEqual(['103', '110']);
    expect(new Set(rows.map(r => r.clave)).size).toBe(2);
  });
});
