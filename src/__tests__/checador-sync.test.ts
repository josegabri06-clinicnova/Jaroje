import { describe, it, expect, vi, beforeEach } from 'vitest';

const saved: unknown[][] = [];
vi.mock('@/lib/supabase-admin', () => ({
  supabaseAdmin: {
    from: () => ({ upsert: (rows: unknown[]) => ({ select: async () => { saved.push(rows); return { data: rows, error: null }; } }) }),
  },
}));

import { POST } from '@/app/api/checador/sync/route';

const KEY = 'clave-de-prueba-123456789012';
const send = (body: unknown, key = KEY) =>
  POST(new Request('http://x/api/checador/sync', { method: 'POST', headers: { 'x-checador-key': key }, body: JSON.stringify(body) }));
const punch = (at: string, extra = {}) => ({ n: '103', name: '103 INES', at, type: 0, ...extra });

describe('envío de fichajes', () => {
  beforeEach(() => { saved.length = 0; process.env.CHECADOR_KEY = KEY; });

  it('sin clave configurada o con una mala no guarda nada', async () => {
    expect((await send({}, 'mala')).status).toBe(401);
    process.env.CHECADOR_KEY = '';
    expect((await send({}, '')).status).toBe(503);
    expect(saved).toEqual([]);
  });

  it('un registro estropeado no impide guardar los demás', async () => {
    const res = await send({ serial: 'ABC12345', punches: [
      punch('2026-12-18 08:00:00'), punch('2026-02-31 08:00:00'), punch('2026-12-18 09:00:00', { n: 'x' }), null,
      punch('2026-12-18 16:00:00', { type: 255 }),
    ] });
    expect(await res.json()).toMatchObject({ success: true, added: 2, skipped: 3 });
    expect(saved[0]).toHaveLength(2);
  });
});
