import { describe, it, expect, vi, beforeEach } from 'vitest';

type Row = Record<string, unknown>;

const db = vi.hoisted(() => ({
  conversations: [] as Record<string, unknown>[],
  logs: [] as Record<string, unknown>[],
}));

/** Simulador mínimo del cliente de Supabase para las tres consultas de isMetaBlocked */
function query(table: string) {
  let suffix = '';
  let contains: Row[] = [];
  let statuses: string[] | null = null;
  let after = 0;
  const resolve = () => {
    if (table === 'conversations') {
      const rows = db.conversations
        .filter(c => String(c.guest_phone).endsWith(suffix))
        .filter(c => contains.length === 0 || contains.every(want =>
          (c.messages as Row[]).some(m => Object.entries(want).every(([k, v]) => m[k] === v))));
      return { data: rows, error: null };
    }
    const rows = db.logs
      .filter(l => String(l.phone).endsWith(suffix))
      .filter(l => !statuses || statuses.includes(String(l.status)))
      .filter(l => Date.parse(String(l.sent_at)) > after);
    return { data: rows, error: null };
  };
  const chain: Record<string, unknown> = {
    select: () => chain,
    ilike: (_col: string, pattern: string) => { suffix = pattern.replace('%', ''); return chain; },
    contains: (_col: string, json: string) => { contains = JSON.parse(json); return chain; },
    in: (_col: string, values: string[]) => { statuses = values; return chain; },
    gt: (_col: string, value: string) => { after = Date.parse(value); return chain; },
    limit: () => chain,
    then: (done: (v: unknown) => unknown) => done(resolve()),
  };
  return chain;
}

vi.mock('@/lib/supabase-admin', () => ({ supabaseAdmin: { from: (table: string) => query(table) } }));

import { isMetaBlocked } from '@/lib/whatsapp-retry-limit';

const PHONE = '525519583547';

const rejected = (reservation: string, failedAt: string): Row => ({ reservation_id: reservation, error_code: 131049, failed_at: failedAt });

beforeEach(() => {
  db.conversations = [{ id: 'wa_' + PHONE, guest_phone: PHONE, messages: [rejected('97008404', '2026-12-01T14:10:32.000Z')] }];
  db.logs = [];
});

describe('Bloqueo de Meta (error 131049)', () => {
  it('sin mensajes recibidos después, el número sigue bloqueado para esa reserva', async () => {
    expect(await isMetaBlocked(PHONE, ['97008404'])).toBe(true);
  });

  it('otra reserva del mismo número no está bloqueada', async () => {
    expect(await isMetaBlocked(PHONE, ['90000001'])).toBe(false);
  });

  it('si después le llegó un mensaje (entregado o leído), ya no está bloqueado', async () => {
    db.logs = [{ phone: PHONE, status: 'delivered', sent_at: '2026-12-04T14:11:35.000Z' }];
    expect(await isMetaBlocked(PHONE, ['97008404'])).toBe(false);
  });

  it('un mensaje recibido ANTES del rechazo no lo desbloquea', async () => {
    db.logs = [{ phone: PHONE, status: 'delivered', sent_at: '2026-11-20T10:00:00.000Z' }];
    expect(await isMetaBlocked(PHONE, ['97008404'])).toBe(true);
  });

  it('un mensaje solo enviado (sin confirmar entrega) no lo desbloquea', async () => {
    db.logs = [{ phone: PHONE, status: 'sent', sent_at: '2026-12-04T14:11:35.000Z' }];
    expect(await isMetaBlocked(PHONE, ['97008404'])).toBe(true);
  });

  it('si el rechazo no tiene fecha, se mantiene el bloqueo', async () => {
    db.conversations = [{ id: 'wa_' + PHONE, guest_phone: PHONE, messages: [{ reservation_id: '97008404', error_code: 131049 }] }];
    db.logs = [{ phone: PHONE, status: 'delivered', sent_at: '2026-12-04T14:11:35.000Z' }];
    expect(await isMetaBlocked(PHONE, ['97008404'])).toBe(true);
  });
});
