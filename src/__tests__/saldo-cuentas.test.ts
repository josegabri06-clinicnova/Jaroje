import { describe, it, expect, vi, afterEach } from 'vitest';
import { PostgrestClient } from '@supabase/postgrest-js';
import { addToAccountBalance } from '@/lib/ota-accounts';
import { evaluateDbRequest } from '@/lib/db-gateway';

/** Una cuenta en memoria que responde como PostgREST y pasa cada petición por las reglas reales de la pasarela */
function fakeAccount(initial: number | null, { fail }: { fail?: 'update' } = {}) {
  const state = { balance: initial, writes: 0, denied: [] as string[] };
  const db = new PostgrestClient('http://app.test/api/db/rest/v1', {
    fetch: async (input, init) => {
      const url = new URL(String(input));
      const method = init?.method || 'GET';
      const headers = new Headers(init?.headers);
      const body = typeof init?.body === 'string' ? init.body : null;
      const decision = evaluateDbRequest({
        role: 'recepcion', method, segments: ['rest', 'v1', url.pathname.split('/').pop()!], search: url.searchParams,
        accept: headers.get('accept'), prefer: headers.get('prefer'), bodyText: body,
      });
      if (!decision.ok) {
        state.denied.push(decision.reason);
        return new Response(JSON.stringify({ message: decision.reason }), { status: decision.status });
      }
      await new Promise((r) => setTimeout(r, 1)); // da tiempo a que otra petición se cruce
      const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
      if (method === 'GET') return json({ balance: state.balance });
      if (fail === 'update') return json({ message: 'sin conexión' }, 500);
      const matches = url.searchParams.getAll('balance').every((f) => {
        const [op, ...rest] = f.split('.');
        if (op === 'is') return state.balance === null;
        const limit = Number(rest.join('.'));
        return state.balance !== null && (op === 'gte' ? state.balance >= limit : state.balance <= limit);
      });
      if (!matches) return json([]);
      state.balance = JSON.parse(body!).balance;
      state.writes++;
      return json([{ balance: state.balance }]);
    },
  });
  return { state, db };
}

afterEach(() => vi.restoreAllMocks());

describe('saldo de las cuentas', () => {
  it('suma al saldo guardado y la pasarela acepta las peticiones', async () => {
    const { state, db } = fakeAccount(1000);
    expect(await addToAccountBalance(db, 'a1', 250)).toBe(1250);
    expect(state.balance).toBe(1250);
    expect(state.denied).toEqual([]);
  });

  it('varios movimientos a la vez no se pisan', async () => {
    const { state, db } = fakeAccount(1000);
    await Promise.all([addToAccountBalance(db, 'a1', 500), addToAccountBalance(db, 'a1', -200), addToAccountBalance(db, 'a1', 40)]);
    expect(state.balance).toBe(1340);
    expect(state.writes).toBe(3);
  });

  it('admite saldos con más decimales de los que el navegador representa exactos', async () => {
    const { state, db } = fakeAccount(-5324.6000000000000000123);
    await addToAccountBalance(db, 'a1', 100);
    expect(state.balance).toBeCloseTo(-5224.6, 6);
  });

  it('una cuenta sin saldo empieza desde cero', async () => {
    const { state, db } = fakeAccount(null);
    expect(await addToAccountBalance(db, 'a1', 80)).toBe(80);
    expect(state.balance).toBe(80);
    expect(state.denied).toEqual([]);
  });

  it('un importe que no es un número no toca el saldo', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { state, db } = fakeAccount(1000);
    expect(await addToAccountBalance(db, 'a1', NaN)).toBeNull();
    expect(state.balance).toBe(1000);
    expect(state.writes).toBe(0);
  });

  it('si no se puede guardar devuelve null y no cambia el saldo', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { state, db } = fakeAccount(1000, { fail: 'update' });
    expect(await addToAccountBalance(db, 'a1', 250)).toBeNull();
    expect(state.balance).toBe(1000);
  });
});
