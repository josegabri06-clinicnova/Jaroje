/**
 * Multiplicadores de canal sobre la tarifa base (sin impuestos). Deben coincidir con los configurados en Beds24: la app no se los envía.
 * Los usan la pantalla Precios y el cálculo interno de la app. En la base de datos, settings.ota_multipliers tiene prioridad en el cálculo.
 */
export const OTA_MULTIPLIERS = { airbnb: 1.201, booking: 1.3727, google: 1.4407585, expedia: 1.6336 };

/** Impuesto de Airbnb: 19 % en la Habitación Doble (categoría 679077 de Beds24) y 21 % en el resto */
export const DOUBLE_ROOM_ID = '679077';
export const AIRBNB_TAX_DOUBLE = 1.19;
export const AIRBNB_TAX_OTHER = 1.21;
/** roomId = categoría (habitación padre) de Beds24 */
export const airbnbTaxFor = (roomId: string | number): number => String(roomId) === DOUBLE_ROOM_ID ? AIRBNB_TAX_DOUBLE : AIRBNB_TAX_OTHER;

/** Promoción del 10 % que se descuenta en Booking y Expedia */
export const OTA_PROMO_FACTOR = 0.9;
