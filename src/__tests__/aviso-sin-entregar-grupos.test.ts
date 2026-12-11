import { describe, it, expect, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase-admin', () => ({ supabaseAdmin: {} }));

import { findUndelivered, type UndeliveredLog } from '@/lib/whatsapp-undelivered';

const NOW = Date.parse('2026-12-11T20:00:00Z');
const PHONE = '525657890701';
const OLD_FORMAT = '5215657890701'; // mismo teléfono, con el "1" antiguo de México

const log = (reservation: string, status: string, sentAt: string, phone = PHONE, template = 'reservacion_confirmada'): UndeliveredLog =>
  ({ reservation_id: reservation, template_name: template, phone, sent_at: sentAt, status });

const room306 = { id: '88425535', phone: PHONE };
const room303 = { id: '88425536', phone: PHONE };

describe('Aviso de WhatsApp sin entregar', () => {
  const failures306 = [
    log('88425535', 'failed', '2026-10-05T12:25:56Z', OLD_FORMAT),
    log('88425535', 'failed', '2026-10-05T12:30:20Z', OLD_FORMAT),
  ];

  it('una reserva con 2 fallos y nada después sigue avisando', () => {
    expect(findUndelivered(failures306, [room306], NOW).map(a => a.reservationId)).toEqual(['88425535']);
  });

  it('un grupo envía un solo mensaje y lo anota en la otra habitación: eso apaga el aviso de las dos', () => {
    const logs = [...failures306, log('88425536', 'sent', '2026-10-19T13:30:49Z')];
    expect(findUndelivered(logs, [room306, room303], NOW)).toEqual([]);
  });

  it('un envío correcto ANTERIOR al último fallo no lo apaga', () => {
    const logs = [log('88425536', 'sent', '2026-10-01T10:00:00Z'), ...failures306];
    expect(findUndelivered(logs, [room306, room303], NOW).map(a => a.reservationId)).toEqual(['88425535']);
  });

  it('el envío de OTRA plantilla no apaga el aviso de esta', () => {
    const logs = [...failures306, log('88425536', 'sent', '2026-10-19T13:30:49Z', PHONE, 'preparacion_llegada')];
    expect(findUndelivered(logs, [room306, room303], NOW).map(a => a.reservationId)).toEqual(['88425535']);
  });

  it('el envío a OTRO teléfono no apaga el aviso', () => {
    const logs = [...failures306, log('88425536', 'sent', '2026-10-19T13:30:49Z', '529511112222')];
    expect(findUndelivered(logs, [room306, room303], NOW).map(a => a.reservationId)).toEqual(['88425535']);
  });

  it('un candado "sending" de un envío en curso no cuenta como envío correcto', () => {
    const logs = [...failures306, log('88425536', 'sending', '2026-10-19T13:30:49Z')];
    expect(findUndelivered(logs, [room306, room303], NOW).map(a => a.reservationId)).toEqual(['88425535']);
  });

  it('un mensaje entregado de otra plantilla después del fallo sigue apagando el aviso (regla anterior)', () => {
    const logs = [...failures306, log('88425536', 'delivered', '2026-10-20T10:00:00Z', PHONE, 'preparacion_llegada')];
    expect(findUndelivered(logs, [room306, room303], NOW)).toEqual([]);
  });

  it('los fallos a un teléfono anterior de la reserva no cuentan', () => {
    const changed = { id: '88425535', phone: '529511112222' };
    expect(findUndelivered(failures306, [changed], NOW)).toEqual([]);
  });
});
