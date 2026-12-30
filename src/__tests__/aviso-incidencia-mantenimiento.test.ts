/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, any>;

const s = vi.hoisted(() => ({ tables: {} as Record<string, Record<string, any>[]> }));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase-admin', () => {
  const from = (table: string) => {
    const tests: ((r: Row) => boolean)[] = [];
    let single = false;
    let added: Row[] | null = null;
    const run = () => {
      const all = (s.tables[table] ||= []);
      if (added) {
        const rows = added.map((r, i) => ({ id: all.length + i + 1, ...r }));
        all.push(...rows);
        return { data: single ? rows[0] : rows, error: null };
      }
      const rows = all.filter(r => tests.every(t => t(r)));
      return { data: single ? rows[0] ?? null : rows, error: null };
    };
    const chain: any = new Proxy({}, {
      get(_t, prop: string) {
        if (prop === 'then') return (ok: any, ko: any) => Promise.resolve().then(run).then(ok, ko);
        return (a?: any, b?: any) => {
          if (prop === 'eq') tests.push(r => String(r[a]) === String(b));
          if (prop === 'in') tests.push(r => b.map(String).includes(String(r[a])));
          if (prop === 'insert') added = [a].flat();
          if (prop === 'single' || prop === 'maybeSingle') single = true;
          return chain;
        };
      },
    });
    return chain;
  };
  return { supabaseAdmin: { from, rpc: async () => ({ data: null, error: null }) } };
});
vi.mock('@/lib/guest-access', () => ({ requireGuestWriteAccess: async () => null }));
vi.mock('@/lib/beds24', () => ({
  getBeds24Token: async () => 'x',
  getBeds24Bookings: async () => [{ id: 97000001, room_name: 'Apartamento (203)', guest_name: 'Ana López', phone: '525511112222' }],
}));

process.env.WHATSAPP_TOKEN = 'prueba';
process.env.WHATSAPP_PHONE_ID = '000';

import { POST } from '@/app/api/public/reserva/report-maintenance/route';
import { sendWhatsAppTemplate } from '@/lib/whatsapp';

const MANAGER = '529581198448';
let sent: any[] = [];
let metaStatus = 200;
let templateMissing = false;

const report = async (description: string) => {
  const res = await POST(new Request('http://x/api/public/reserva/report-maintenance', {
    method: 'POST', body: JSON.stringify({ bookingId: '97000001', type: 'Mi Habitación (203)', description }),
  }));
  return res.json();
};
const textsOf = (message: any): string[] => message.template.components.find((c: any) => c.type === 'body').parameters.map((p: any) => p.text);

describe('las incidencias del portal llegan al WhatsApp del gerente de mantenimiento', () => {
  beforeEach(() => {
    // Como en la base real: el gerente está como empleado y como contacto excluido
    s.tables = {
      settings: [
        { key: 'official_employees', value: JSON.stringify([{ phone: MANAGER, full_name: 'Gerente' }]) },
        { key: 'excluded_personal_contacts', value: JSON.stringify([{ phone: `+${MANAGER}`, name: 'Gerente' }]) },
      ],
    };
    sent = [];
    metaStatus = 200;
    templateMissing = false;
    vi.stubGlobal('fetch', async (url: string, init: { body: string }) => {
      expect(url).toContain('graph.facebook.com');
      const message = JSON.parse(init.body);
      sent.push(message);
      const status = templateMissing && message.type === 'template' ? 404 : metaStatus;
      return Response.json(status === 200 ? { messages: [{ id: 'wamid' }] } : { error: { message: 'rechazada' } }, { status });
    });
    for (const level of ['log', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => {});
  });

  it('sale la plantilla de Meta aunque su número esté excluido', async () => {
    expect((await report('No hay WiFi')).success).toBe(true);
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toContain('9581198448');
    expect(sent[0].template.name).toBe('incidencia_mantenimiento_v2');
    expect(textsOf(sent[0])).toEqual(['Ana López', '+525511112222', 'Mi Habitación (203)', '203', 'No hay WiFi']);
  });

  it('dos incidencias seguidas mandan dos avisos', async () => {
    await report('No hay WiFi');
    await report('No tenemos Internet');
    expect(sent.map(m => textsOf(m)[4])).toEqual(['No hay WiFi', 'No tenemos Internet']);
  });

  it('un texto con saltos de línea y muy largo se envía en una línea y recortado; en la app queda entero', async () => {
    const description = `No hay agua\n\nni luz     en el baño\t${'muy urgente '.repeat(100)}`;
    await report(description);
    const text = textsOf(sent[0])[4];
    expect(text).toMatch(/^No hay agua ni luz en el baño muy urgente/);
    expect(text).not.toMatch(/[\n\t]| {2}/);
    expect(text).toHaveLength(500);
    expect(s.tables.tasks[0].description).toBe(description);
  });

  it('el recorte no parte un emoji por la mitad', async () => {
    await report(`${'a'.repeat(498)}🚿${'b'.repeat(20)}`);
    const text = textsOf(sent[0])[4];
    expect(text).toBe(`${'a'.repeat(498)}🚿…`);
    expect(text.isWellFormed()).toBe(true);
  });

  it('mientras Meta no tenga la plantilla, llega como texto con todos los datos', async () => {
    templateMissing = true;
    await report('No hay agua\nni luz');
    const texts = sent.filter(m => m.type === 'text');
    expect(texts).toHaveLength(1);
    expect(texts[0].to).toContain('9581198448');
    for (const part of ['Reserva: Ana López', 'Contacto: +525511112222', 'Lugar: Mi Habitación (203)', 'Habitación: 203', 'No hay agua\nni luz']) {
      expect(texts[0].text.body).toContain(part);
    }
  });

  it('el teléfono guardado en la app va antes que el de Beds24', async () => {
    s.tables.beds24_reservations = [{ id: '97000001', guest_phone: '34639367930' }];
    await report('No hay WiFi');
    expect(textsOf(sent[0])[1]).toBe('+34639367930');
  });

  it('el teléfono de una reserva directa sale como está guardado; sin teléfono se avisa', async () => {
    s.tables.local_reservas = [{ id: 97000001, guest_name: 'Florentino prueba', phone: '666666666' }];
    await report('No hay WiFi');
    s.tables.local_reservas[0].phone = '';
    await report('No hay agua');
    expect(sent.map(m => textsOf(m)[1])).toEqual(['666666666', 'Sin teléfono']);
  });

  it('con la plantilla aprobada no se manda además el texto', async () => {
    await report('No hay WiFi');
    expect(sent.map(m => m.type)).toEqual(['template']);
  });

  it('si Meta la rechaza, el reporte del huésped se guarda igual', async () => {
    metaStatus = 400;
    expect((await report('No hay WiFi')).success).toBe(true);
    expect(s.tables.tasks).toHaveLength(1);
  });

  it('las demás plantillas siguen sin llegar a un número excluido', async () => {
    const res = await sendWhatsAppTemplate(MANAGER, 'alojamiento_listo', ['Gerente'], undefined, undefined, undefined, true);
    expect(res.error).toBe('excluded_person');
    expect(sent).toEqual([]);
  });
});
