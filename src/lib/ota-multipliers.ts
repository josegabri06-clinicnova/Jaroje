/**
 * Multiplicadores de canal sobre la tarifa base (sin impuestos). Deben coincidir con los configurados en Beds24: la app no se los envía.
 * Los usan la pantalla Precios y el cálculo interno de la app. En la base de datos, settings.ota_multipliers tiene prioridad en el cálculo.
 */
export const OTA_MULTIPLIERS = { airbnb: 1.201, booking: 1.3727, google: 1.4024745, expedia: 1.6336 };

/** Promoción del 10 % que se descuenta en Booking y Expedia */
export const OTA_PROMO_FACTOR = 0.9;
