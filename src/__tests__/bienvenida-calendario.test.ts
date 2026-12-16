import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { staysWithoutWelcome, manualWelcome, type WelcomeLog } from '@/lib/welcome-status';

const stay = (id: string) => ({ reservation_id: id, check_in_date: '2026-12-16' });
const log = (id: string, status: string, extra: Partial<WelcomeLog> = {}): WelcomeLog => ({
  reservation_id: id,
  template_name: 'bienvenida_checkin',
  phone: '5215500000001',
  sent_at: '2026-12-16T16:00:00Z',
  status,
  ...extra,
});
const missing = (logs: WelcomeLog[], id = '1') => staysWithoutWelcome([stay(id)], logs).length === 1;

describe('raya naranja: check-in sin bienvenida', () => {
  it('entregada o leída no avisa; fallida o sin registro sí', () => {
    expect(missing([log('1', 'delivered')])).toBe(false);
    expect(missing([log('1', 'read')])).toBe(false);
    expect(missing([log('1', 'failed')])).toBe(true);
    expect(missing([])).toBe(true);
  });

  it('enviada pero sin confirmar la entrega: sigue en naranja', () => {
    expect(missing([log('1', 'sent')])).toBe(true);
    expect(missing([log('1', 'sending')])).toBe(true);
  });

  it('un reenvío que llega quita el aviso, y el nombre de plantilla de Meta también cuenta', () => {
    expect(missing([log('1', 'failed'), log('1', 'delivered', { template_name: 'bienvenida_checkin_v2' })])).toBe(false);
  });

  it('enviada con el botón «Copiar y Enviar Manual»: quita el aviso', () => {
    const details = 'Copiada para 525500000001 · bienvenida_checkin · Ana (Test) López (ID: 1) [ES]';
    const manual = manualWelcome({ details, created_at: '2026-12-16T17:00:00Z' })!;
    expect(manual.reservation_id).toBe('1');
    expect(missing([log('1', 'failed'), manual])).toBe(false);
    for (const other of ['Copiada sin teléfono · bienvenida_checkin · Ana (ID: 1) [ES]',
      'Copiada para 525500000001 · wifi_informacion · Ana (ID: 1) [ES]',
      'Enviada por API a 525500000001 · bienvenida_checkin · Ana (ID: 1) [ES]']) {
      expect(manualWelcome({ details: other, created_at: null })).toBeNull();
    }
  });

  it('la ficha de la reserva sigue escribiendo el registro con el formato que se lee', () => {
    const page = readFileSync('src/app/reservas/page.tsx', 'utf8');
    expect(page).toContain("logManualTemplate('plantilla_copiada_manual', `Copiada para ${cleanPhone}`)");
    expect(page).toContain('details: `${text} · ${apiTemplateKey || `plantilla #${selectedMessageIndex}`} · ${selectedRes.guest_name || \'Huésped\'} (ID: ${selectedRes.id})');
  });

  it('otros mensajes entregados no son la bienvenida', () => {
    expect(missing([log('1', 'read', { template_name: 'reservacion_confirmada' })])).toBe(true);
  });

  it('varias habitaciones con el mismo teléfono: vale el mensaje enviado a una', () => {
    const marker = log('1', 'sent', { template_name: 'omitido_multi_habitacion_bienvenida_checkin' });
    expect(missing([marker, log('2', 'delivered')])).toBe(false);
    expect(missing([marker, log('2', 'failed')])).toBe(true);
    expect(missing([marker, log('2', 'delivered', { phone: '5215500000002' })])).toBe(true);
    // Una bienvenida de una estancia anterior del mismo huésped no sirve
    expect(missing([marker, log('2', 'read', { sent_at: '2026-11-01T12:00:00Z' })])).toBe(true);
  });

  it('reenvío manual hecho desde otra habitación del mismo huésped: quita el aviso', () => {
    const resend = log('2', 'delivered', { sent_at: '2026-12-16T17:00:00Z' });
    expect(missing([log('1', 'failed'), resend])).toBe(false);
    // Lo que llegó antes del intento fallido no cuenta
    expect(missing([log('1', 'failed'), log('2', 'delivered', { sent_at: '2026-12-16T15:00:00Z' })])).toBe(true);
  });
});
