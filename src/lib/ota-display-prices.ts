/**
 * Fórmulas de precio al huésped que muestra la pantalla Precios (solo para mostrar: no se guardan ni se envían a Beds24).
 * Cada fórmula se define UNA sola vez aquí: el resultado y el texto que lo describe salen de los mismos números,
 * así que no pueden decir cosas distintas.
 */

import { OTA_MULTIPLIERS, OTA_PROMO_FACTOR, airbnbTaxFor } from './ota-multipliers';

export const DIRECT_TAX = 1.19;
export const AIRBNB_MUL = OTA_MULTIPLIERS.airbnb;
export const BOOKING_MUL = OTA_MULTIPLIERS.booking;
export const BOOKING_TAX = 1.19;
export const GOOGLE_MUL = OTA_MULTIPLIERS.google;
export const EXPEDIA_MUL = OTA_MULTIPLIERS.expedia;
export const PROMO_PCT = Math.round((1 - OTA_PROMO_FACTOR) * 100); // promoción de Booking y Expedia
const PROMO_FACTOR = OTA_PROMO_FACTOR;

export const priceDirectoOf = (raw: number) => Math.round(raw * DIRECT_TAX);
export const priceAirbnbOf = (raw: number, roomId: string) => Math.round(raw * AIRBNB_MUL * airbnbTaxFor(roomId));
export const priceBookingOf = (raw: number) => Math.round(raw * BOOKING_MUL * BOOKING_TAX * PROMO_FACTOR);
export const priceGoogleOf = (raw: number) => Math.round(raw * GOOGLE_MUL);
export const priceExpediaOf = (raw: number) => Math.round(raw * EXPEDIA_MUL * PROMO_FACTOR);

// Número tal cual se escribe en la fórmula: al menos 2 decimales (1.2 → "1.20"), sin ceros de más (1.3727 → "1.3727")
const fmt = (n: number) => {
  const s = String(Number(n.toFixed(7)));
  return (s.split('.')[1] || '').length < 2 ? n.toFixed(2) : s;
};

export const formulaDirecto = () => `* ${fmt(DIRECT_TAX)} TAX`;
export const formulaAirbnb = (roomId: string) => `* ${fmt(AIRBNB_MUL)} MUL * ${fmt(airbnbTaxFor(roomId))} TAX`;
export const formulaBooking = () => `* ${fmt(BOOKING_MUL)} MUL * ${fmt(BOOKING_TAX)} TAX - ${PROMO_PCT}% Promoción`;
export const formulaGoogle = () => `* ${fmt(GOOGLE_MUL)} MUL`;
export const formulaExpedia = () => `* ${fmt(EXPEDIA_MUL)} MUL - ${PROMO_PCT}% Promoción`;

/** "* 1.19 TAX" → "Base × 1.19 TAX" (versión para el recuadro de fórmulas) */
export const asBaseFormula = (formula: string) => `Base ${formula.replace(/\*/g, '×')}`;
