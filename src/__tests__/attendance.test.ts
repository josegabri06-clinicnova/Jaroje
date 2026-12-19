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
