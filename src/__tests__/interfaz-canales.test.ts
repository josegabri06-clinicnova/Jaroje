import { describe, expect, it } from 'vitest';
import { CHANNEL_STYLES, channelKey, channelLabel, getCalendarFirstName, getChannelBadge } from '@/lib/channels';
import { initialsOf } from '@/components/ui/tones';

describe('canales: nombre y colores en un solo sitio', () => {
  it('reconoce el canal en los textos de Beds24 y de la app', () => {
    expect(channelKey('Booking.com')).toBe('booking');
    expect(channelKey('airbnb')).toBe('airbnb');
    expect(channelKey('Expedia')).toBe('expedia');
    expect(channelKey('Google Ads')).toBe('google');
    expect(channelKey('WhatsApp')).toBe('whatsapp');
    // "Jaroje Oficial" cuenta como Directo y "Recepción" ahora se llama Walk-in
    expect(channelKey('Jaroje Oficial')).toBe('directo');
    expect(channelKey('Recepción')).toBe('walkin');
    expect(channelKey('Directo (Walk-In)')).toBe('walkin');
    expect(channelLabel('Recepción')).toBe('Walk-in');
    expect(channelLabel('Jaroje Oficial')).toBe('Directo');
    expect(channelKey('Directo')).toBe('directo');
    expect(channelKey('')).toBe('directo');
    expect(channelKey(null)).toBe('directo');
    expect(channelKey('Agencia López')).toBe('otro');
  });

  it('muestra nombres cortos y, para un canal desconocido, su propio texto', () => {
    expect(channelLabel('Booking.com')).toBe('Booking');
    expect(channelLabel(undefined)).toBe('Directo');
    expect(channelLabel('Agencia López')).toBe('Agencia López');
  });

  it('cada canal tiene colores de marca (insignia, relleno y punto) y getChannelBadge sigue funcionando', () => {
    expect(CHANNEL_STYLES.booking.solid).toContain('bg-booking');
    expect(CHANNEL_STYLES.airbnb.pill).toContain('bg-airbnb/10');
    expect(getChannelBadge('Expedia')).toEqual({ label: 'Expedia', className: CHANNEL_STYLES.expedia.pill, emoji: '✈️' });
  });
});

describe('iniciales del avatar', () => {
  it('usa la primera letra de las dos primeras palabras, con acentos', () => {
    expect(initialsOf('Lucía Fernández')).toBe('LF');
    expect(initialsOf('familia ortega garcía')).toBe('FO');
    expect(initialsOf('Ana')).toBe('A');
    expect(initialsOf('Álvaro  Íñiguez')).toBe('ÁÍ');
  });

  it('ignora símbolos y no falla con valores vacíos', () => {
    expect(initialsOf('  - Mark  Thompson ')).toBe('MT');
    expect(initialsOf('')).toBe('?');
    expect(initialsOf(null)).toBe('?');
  });
});

describe('primer nombre en barras del Calendario (getCalendarFirstName)', () => {
  it('extrae únicamente el primer nombre limpio sin recortar letras', () => {
    expect(getCalendarFirstName('Michelle & Dennis Rivard')).toBe('Michelle');
    expect(getCalendarFirstName('Willie Jones (US DOLLARS)')).toBe('Willie');
    expect(getCalendarFirstName('DONNA NEWALL (US DOLLARS) 2/3')).toBe('DONNA');
    expect(getCalendarFirstName('  Gloria del Rosario Velazquez Giron ')).toBe('Gloria');
    expect(getCalendarFirstName('Sr. Roberto Gómez')).toBe('Roberto');
    expect(getCalendarFirstName('BLOQUEO: Mantenimiento')).toBe('Bloqueo');
    expect(getCalendarFirstName('')).toBe('');
    expect(getCalendarFirstName(null)).toBe('');
  });
});
