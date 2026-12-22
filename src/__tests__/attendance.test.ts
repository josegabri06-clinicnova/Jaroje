import { describe, it, expect } from 'vitest';
import { buildShifts, buildWeek, mondayOf, type Punch } from '@/lib/attendance';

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
