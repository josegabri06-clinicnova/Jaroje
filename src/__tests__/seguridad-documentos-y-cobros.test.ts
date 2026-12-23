import { describe, it, expect, vi, beforeEach } from 'vitest';

type Row = Record<string, unknown>;

const s = vi.hoisted(() => ({
  tables: {} as Record<string, Record<string, unknown>[]>,
  failTables: new Set<string>(),
  deleted: [] as string[],
  phone: null as string | null,
  beds24Ok: true,
  beds24Payments: 0,
  beds24Throws: false,
  pinAllowed: true,
  role: 'admin' as string | null,
}));

/** Supabase en memoria: filtros encadenados, y los cambios se aplican de verdad a las filas */
function query(table: string) {
  const tests: ((r: Row) => boolean)[] = [];
  let single = false;
  let patch: Row | null = null;
  let remove = false;
  const run = () => {
    if (s.failTables.has(table)) return { data: null, error: { message: 'sin conexión' } };
    const rows = (s.tables[table] ||= []).filter(r => tests.every(t => t(r)));
    if (remove) { s.deleted.push(table); return { data: null, error: null }; }
    if (patch) rows.forEach(r => Object.assign(r, patch));
    return { data: single ? (rows[0] ? { ...rows[0] } : null) : rows.map(r => ({ ...r })), error: null };
  };
  const chain: Row = {
    select: () => chain, limit: () => chain, order: () => chain, in: () => chain, gte: () => chain, or: () => chain,
    eq: (c: string, v: unknown) => { tests.push(r => String(r[c]) === String(v)); return chain; },
    neq: (c: string, v: unknown) => { tests.push(r => String(r[c]) !== String(v)); return chain; },
    maybeSingle: () => { single = true; return chain; },
    single: () => { single = true; return chain; },
    insert: (row: Row | Row[]) => { (s.tables[table] ||= []).push(...[row].flat().map(r => ({ id: 'nuevo', ...r }))); return chain; },
    upsert: async (row: Row) => { (s.tables[table] ||= []).push(row); return { error: null }; },
    update: (v: Row) => { patch = v; return chain; },
    delete: () => { remove = true; return chain; },
    then: (ok: (v: unknown) => unknown, ko: (e: unknown) => unknown) => Promise.resolve().then(run).then(ok, ko),
  };
  return chain;
}

vi.mock('@/lib/supabase-admin', () => ({
  supabaseAdmin: { from: (t: string) => query(t), storage: { from: () => ({ upload: async () => ({ data: {}, error: null }) }) } },
}));
vi.mock('@/lib/guest-phone', () => ({
  resolveBookingContact: async () => ({ phone: s.phone, guestName: 'Ana', channel: 'Expedia', failed: false, found: true }),
  resolveB24Alias: async () => null,
}));
vi.mock('@/lib/public-rate-limit', () => ({ rateLimitResponse: async () => null }));
vi.mock('@/lib/beds24', () => ({
  getBeds24Token: async () => 'x',
  getBeds24Bookings: async () => [{ id: 97008404, check_in: '2026-12-20', check_out: '2026-12-22', guest_name: 'Ana', channel: 'Expedia' }],
  isOtaBeds24Booking: () => true,
  addBeds24GroupPayment: async () => {
    if (s.beds24Throws) throw new Error('corte de red');
    s.beds24Payments++;
    return s.beds24Ok;
  },
}));
vi.mock('@/lib/whatsapp', () => new Proxy({ __esModule: true } as Row, {
  has: () => true,
  get: (t, k) => (k === 'then' ? undefined : k in t ? t[k as string] : k === 'normalizePhone' ? () => '' : async () => ({ success: true })),
}));
vi.mock('@/lib/login-throttle', () => ({ tryPinAttempt: async () => s.pinAllowed, pinAttemptSucceeded: async () => {} }));
vi.mock('@/lib/session', () => ({ getSessionFromRequest: async () => (s.role ? { role: s.role } : null) }));

import { POST as submitTransfer } from '@/app/api/payments/transfer-submit/route';
import { POST as uploadDni } from '@/app/api/public/reserva/dni/route';
import { POST as approve } from '@/app/api/payments/transfer-approve/route';
import { POST as resetFinances } from '@/app/api/finances/reset/route';
import { csvCell, csvText } from '@/lib/csv';

const BOOKING = '97008404';
const upload = (route: (r: Request) => Promise<Response>, idField: string, cookie = '') => {
  const form = new FormData();
  form.set(idField, BOOKING);
  form.set('amount', '1000');
  form.set('file', new File([new Uint8Array([1, 2, 3])], 'foto.jpg', { type: 'image/jpeg' }));
  return route(new Request('https://app.local/x', { method: 'POST', body: form, headers: cookie ? { cookie } : {} }));
};
const post = async (route: (r: Request) => Promise<Response>, body: Row) => {
  const res = await route(new Request('https://app.local/x', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }));
  return { status: res.status, body: await res.json() };
};

beforeEach(() => {
  process.env.SESSION_SECRET = 'prueba-secreto';
  Object.assign(s, { tables: {}, failTables: new Set(), deleted: [], phone: null, beds24Ok: true, beds24Payments: 0, beds24Throws: false, pinAllowed: true, role: 'admin' });
  vi.stubGlobal('fetch', async () => { throw new Error('las pruebas no usan la red'); });
  for (const m of ['log', 'warn', 'error'] as const) vi.spyOn(console, m).mockImplementation(() => {});
});

describe('Subir un archivo no da acceso a los documentos de otra persona', () => {
  it('reserva sin teléfono y con identificación guardada: se acepta el comprobante, pero el dispositivo no queda autorizado', async () => {
    s.tables.checkins = [{ reservation_id: BOOKING, document_url: '/api/files/dni_images/a.jpg' }];
    const res = await upload(submitTransfer, 'bookingId');
    expect(res.status).toBe(200);
    expect(res.headers.get('set-cookie')).toBeNull();
    expect(s.tables.transfer_receipts).toHaveLength(1);
    expect((await res.json()).receiptUrl).toBe('uploaded'); // sin enlace: daría 403 y se vería una imagen rota
  });

  it('la primera subida sí autoriza el dispositivo, y con esa autorización el huésped sigue subiendo lo demás', async () => {
    const first = await upload(submitTransfer, 'bookingId');
    const cookie = first.headers.get('set-cookie')?.split(';')[0] || '';
    expect(cookie).toContain(BOOKING);
    s.tables.checkins = [{ reservation_id: BOOKING, document_url: '/api/files/dni_images/a.jpg' }];
    expect((await upload(submitTransfer, 'bookingId', cookie)).headers.get('set-cookie')).toContain(BOOKING);
  });

  it('subir la identificación cuando ya hay un comprobante de otro dispositivo tampoco autoriza', async () => {
    s.tables.transfer_receipts = [{ id: 'r1', booking_id: BOOKING, status: 'pending' }];
    const res = await upload(uploadDni, 'id');
    expect(res.status).toBe(200);
    expect(res.headers.get('set-cookie')).toBeNull();
    expect((await res.json()).url).toBe('uploaded');
  });

  it('quien sube primero recibe el enlace a su archivo, como siempre', async () => {
    const res = await upload(uploadDni, 'id');
    expect((await res.json()).url).toMatch(/^\/api\/public\/reserva\/file\?/);
  });

  it('si la base de datos falla al comprobarlo, no se autoriza', async () => {
    s.failTables.add('checkins');
    expect((await upload(submitTransfer, 'bookingId')).headers.get('set-cookie')).toBeNull();
  });

  it('con teléfono en la reserva se sigue exigiendo verificar', async () => {
    s.phone = '525519583547';
    expect((await upload(submitTransfer, 'bookingId')).status).toBe(403);
  });
});

describe('Un comprobante se cobra una sola vez', () => {
  const receipt = (status = 'pending') => { s.tables.transfer_receipts = [{ id: 'r1-abcdefgh', booking_id: BOOKING, status, amount: 1000, notes: '' }]; };
  const send = (action = 'approve', amount: unknown = 1000) => post(approve, { receiptId: 'r1-abcdefgh', bookingId: BOOKING, amount, action });

  it('dos aprobaciones a la vez suman el dinero una vez', async () => {
    receipt();
    const results = await Promise.all([send(), send()]);
    expect(results.map(r => r.status).sort()).toEqual([200, 409]);
    expect(s.beds24Payments).toBe(1);
  });

  it('lo ya aprobado no se puede volver a aprobar ni rechazar', async () => {
    receipt('approved');
    expect((await send()).status).toBe(409);
    expect((await send('reject')).status).toBe(409);
    expect(s.beds24Payments).toBe(0);
    expect(s.tables.transfer_receipts[0].status).toBe('approved');
  });

  it.each(['rechaza', 'se corta'])('si Beds24 %s el pago, el comprobante vuelve a quedar pendiente y se puede reintentar', async (how) => {
    receipt();
    if (how === 'rechaza') s.beds24Ok = false; else s.beds24Throws = true;
    expect((await send()).status).toBe(500);
    expect(s.tables.transfer_receipts[0].status).toBe('pending');
    s.beds24Ok = true; s.beds24Throws = false;
    expect((await send()).status).toBe(200);
    expect(s.tables.transfer_receipts[0].status).toBe('approved');
  });

  it('rechazar uno pendiente y aprobar después uno rechazado siguen funcionando', async () => {
    receipt();
    expect((await send('reject')).status).toBe(200);
    expect(s.tables.transfer_receipts[0].status).toBe('rejected');
    expect((await send()).status).toBe(200);
  });

  it('un monto que no es un número no llega a Beds24', async () => {
    receipt();
    expect((await send('approve', 'abc')).status).toBe(400);
    expect(s.beds24Payments).toBe(0);
  });
});

describe('Restablecer Finanzas exige el PIN correcto', () => {
  beforeEach(() => { s.tables.settings = [{ key: 'pin_admin', value: 'pin-de-prueba' }]; });
  const reset = (pin?: string) => post(resetFinances, { confirm_text: 'RESET', admin_pin: pin });

  it('con la sesión abierta pero sin PIN, o con otro, no se borra nada', async () => {
    expect((await reset()).status).toBe(401);
    expect((await reset('otro')).status).toBe(401);
    expect(s.deleted).toEqual([]);
  });

  it('con demasiados intentos se bloquea aunque el PIN sea bueno', async () => {
    s.pinAllowed = false;
    expect((await reset('pin-de-prueba')).status).toBe(429);
    expect(s.deleted).toEqual([]);
  });

  it('el PIN sin sesión de administrador no basta', async () => {
    s.role = 'recepcion';
    expect((await reset('pin-de-prueba')).status).toBe(403);
  });

  it('con sesión y PIN funciona como siempre', async () => {
    expect((await reset('pin-de-prueba')).status).toBe(200);
    expect(s.deleted).toEqual(['finances']);
  });
});

describe('Exportar a Excel', () => {
  it('un texto que empieza como una fórmula se queda en texto', () => {
    expect(csvText('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvText('+52 951')).toBe(`"'+52 951"`);
  });

  it('los textos normales no cambian', () => {
    expect(csvText('Ana Ruiz (ID: 123) - Abono')).toBe('"Ana Ruiz (ID: 123) - Abono"');
    expect(csvText('uno;dos\r\ntres')).toBe('"uno dos tres"');
    expect(csvText(null)).toBe('""');
  });

  it('en los CSV separados por coma se conservan el punto y coma y los saltos de línea', () => {
    expect(csvCell('gotea; "mucho"\nurge')).toBe('"gotea; ""mucho""\nurge"');
    expect(csvCell('@SUM(A1)')).toBe(`"'@SUM(A1)"`);
    expect(csvCell(undefined)).toBe('""');
  });
});
