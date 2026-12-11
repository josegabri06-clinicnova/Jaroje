import { describe, it, expect, vi, beforeEach } from 'vitest';

type Row = Record<string, unknown>;

const db = vi.hoisted(() => ({
  logs: [] as Record<string, unknown>[],          // ota_messages_log
  reservations: [] as Record<string, unknown>[],  // beds24_reservations
  failedWhatsApp: 0,                              // whatsapp_logs con status failed
  inserted: [] as Record<string, unknown>[],
  updates: [] as Record<string, unknown>[],
  fail: false,
}));

/** Simulador mínimo del cliente de Supabase: cada consulta encadena filtros y se resuelve al hacer `await` */
function query(table: string) {
  const filters: { col: string; values: unknown[] }[] = [];
  let single = false;
  let head = false;
  let updating: Row | null = null;
  const resolve = () => {
    if (db.fail) return { data: null, error: new Error('sin conexión'), count: null };
    if (updating) { db.updates.push({ table, ...updating }); return { data: null, error: null }; }
    if (table === 'whatsapp_logs') return { data: null, error: null, count: db.failedWhatsApp };
    const source = table === 'ota_messages_log' ? db.logs : db.reservations;
    const rows = source.filter(r => filters.every(f => f.values.includes(r[f.col])));
    if (head) return { data: null, error: null, count: rows.length };
    return { data: single ? (rows[0] ?? null) : rows, error: null };
  };
  const chain: Record<string, unknown> = {
    select: (_cols?: string, opts?: { head?: boolean }) => { head = Boolean(opts?.head); return chain; },
    eq: (col: string, value: unknown) => { filters.push({ col, values: [value] }); return chain; },
    in: (col: string, values: unknown[]) => { filters.push({ col, values }); return chain; },
    ilike: () => chain,
    order: () => chain,
    maybeSingle: async () => { single = true; return resolve(); },
    insert: async (rows: Row[]) => { db.inserted.push(...rows); return { error: null }; },
    update: (values: Row) => { updating = values; return chain; },
    then: (done: (v: unknown) => unknown) => done(resolve()),
  };
  return chain;
}

vi.mock('@/lib/supabase-admin', () => ({ supabaseAdmin: { from: (table: string) => query(table) } }));

import { chooseOtaPhone, protectOtaContacts, dropUndeliverableOtaPhone } from '@/lib/guest-phone-guard';

const MX = '525519583547';   // el que dio la huésped por el chat
const AR = '541151733980';   // el que mandó la OTA
const STAFF = '529511234567'; // el que puso el personal
const captured = (id: string, phone: string): Row => ({ booking_id: id, template_type: 'ota_guest_reply_captured', response_payload: { detectedPhone: phone }, created_at: '2026-12-01' });

beforeEach(() => {
  db.logs = []; db.reservations = []; db.failedWhatsApp = 0; db.inserted = []; db.updates = []; db.fail = false;
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

describe('Teléfono de una reserva de OTA', () => {
  it('manda el guardado en la app (chat, portal o personal); nunca el que trae Beds24', () => {
    expect(chooseOtaPhone({ stored: MX })).toBe(MX);
    expect(chooseOtaPhone({ stored: STAFF, captured: MX })).toBe(STAFF);
  });

  it('si la app no tiene número, el que dio el huésped por el chat; si tampoco, ninguno', () => {
    expect(chooseOtaPhone({ stored: null, captured: MX })).toBe(MX);
    expect(chooseOtaPhone({ stored: null, captured: null })).toBeNull();
  });
});

describe('Al sincronizar con Beds24', () => {
  const booking = (extra: Row = {}) => ({ id: '97008404', channel: 'Expedia', guest_name: 'Beatriz', guest_phone: AR, guest_email: 'abc123@m.expediapartnercentral.com', ...extra });

  it('en una reserva de OTA se ignora el teléfono que trae Beds24 y queda el de la app', async () => {
    db.reservations = [{ id: '97008404', guest_phone: MX, guest_email: null }];
    const rows = [booking()];
    expect(await protectOtaContacts(rows)).toBe(1);
    expect(rows[0].guest_phone).toBe(MX);
    expect(rows[0].guest_email).toBeNull();
  });

  it('un número nuevo que puso el personal en la app se respeta', async () => {
    db.reservations = [{ id: '97008404', guest_phone: STAFF, guest_email: null }];
    const rows = [booking()];
    await protectOtaContacts(rows);
    expect(rows[0].guest_phone).toBe(STAFF);
  });

  it('una reserva nueva de OTA queda sin teléfono (se le pide al huésped por el chat)', async () => {
    const rows = [booking({ id: '99999999' })];
    await protectOtaContacts(rows);
    expect(rows[0].guest_phone).toBeNull();
  });

  it('si la app perdió el número pero el huésped lo había dado por chat, se recupera', async () => {
    db.reservations = [{ id: '97008404', guest_phone: null, guest_email: null }];
    db.logs = [captured('97008404', MX)];
    const rows = [booking()];
    await protectOtaContacts(rows);
    expect(rows[0].guest_phone).toBe(MX);
  });

  it('el correo guardado por el personal se conserva; el de la OTA no', async () => {
    db.reservations = [{ id: '97008404', guest_phone: MX, guest_email: 'beatriz@gmail.com' }];
    const rows = [booking()];
    await protectOtaContacts(rows);
    expect(rows[0].guest_email).toBe('beatriz@gmail.com');
  });

  it('las reservas directas y las escritas a mano con PAGADO A/B no se tocan', async () => {
    const rows = [
      booking({ id: '1', channel: 'Directo' }),
      booking({ id: '2', channel: 'Airbnb', guest_name: 'Juan PAGADO A' }),
    ];
    expect(await protectOtaContacts(rows)).toBe(0);
    expect(rows.map(r => r.guest_phone)).toEqual([AR, AR]);
  });

  it('si la app no responde, la reserva de OTA queda sin contacto de la OTA (nunca con el falso)', async () => {
    db.fail = true;
    const rows = [booking()];
    await protectOtaContacts(rows);
    expect(rows[0].guest_phone).toBeNull();
  });
});

describe('Número que WhatsApp no entrega', () => {
  beforeEach(() => {
    db.reservations = [{ id: '97008404', channel: 'Expedia', guest_name: 'Beatriz', guest_phone: AR }];
    db.failedWhatsApp = 2;
  });

  it('tras dos fallos se quita el número y se anota', async () => {
    expect(await dropUndeliverableOtaPhone('97008404', AR)).toBe(true);
    expect(db.inserted[0]).toMatchObject({ booking_id: '97008404', template_type: 'ota_phone_undeliverable', response_payload: { phone: AR } });
    expect(db.updates[0]).toMatchObject({ table: 'beds24_reservations', guest_phone: null });
  });

  it('con un solo fallo todavía se espera', async () => {
    db.failedWhatsApp = 1;
    expect(await dropUndeliverableOtaPhone('97008404', AR)).toBe(false);
    expect(db.updates).toHaveLength(0);
  });

  it('el número que dio el huésped no se quita', async () => {
    db.reservations = [{ id: '97008404', channel: 'Expedia', guest_name: 'Beatriz', guest_phone: MX }];
    db.logs = [captured('97008404', MX)];
    expect(await dropUndeliverableOtaPhone('97008404', MX)).toBe(false);
    expect(db.updates).toHaveLength(0);
  });

  it('las reservas directas no se tocan', async () => {
    db.reservations = [{ id: '97008404', channel: 'Directo', guest_name: 'Beatriz', guest_phone: AR }];
    expect(await dropUndeliverableOtaPhone('97008404', AR)).toBe(false);
  });

  it('si el aviso es de otro número, no se quita nada', async () => {
    expect(await dropUndeliverableOtaPhone('97008404', MX)).toBe(false);
  });
});
