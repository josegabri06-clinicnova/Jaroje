/** Correo de contacto del huésped: detección de correos falsos/proxy de OTAs, validación y enlace para Gmail. */

const BASIC_EMAIL_RE = /^[^\s@<>,;"'()]+@[^\s@<>,;"'()]+\.[^\s@<>,;"'()]{2,}$/;

/**
 * Dominios intermediarios / anónimos que inyectan las OTAs y channel managers en lugar del correo real del huésped,
 * más dominios ficticios habituales. Cualquier correo en estos dominios (o sus subdominios) se descarta.
 */
const FAKE_OR_OTA_EMAIL_DOMAINS = [
  // Booking.com (ej: fnieve.440364@guest.booking.com)
  'guest.booking.com',
  'property.booking.com',
  'booking.com',
  // Expedia Group / Hotels.com / Vrbo (ej: fb4kpv503d@m.expediapartnercentral.com)
  'expediapartnercentral.com',
  'expedia.com',
  'hotels.com',
  'vrbo.com',
  'homeaway.com',
  // Airbnb
  'guest.airbnb.com',
  'reply.airbnb.com',
  'airbnb.com',
  // Agoda / Trip.com / Otras OTAs y channel manager
  'agoda.com',
  'agoda-messaging.com',
  'trip.com',
  'ctrip.com',
  'hostelworld.com',
  'despegar.com',
  'tripadvisor.com',
  'beds24.com',
  // Dominios placeholder / prueba
  'example.com',
  'example.org',
  'example.net',
  'test.com',
  'noemail.com',
  'nomail.com',
  'sinmail.com',
  'sincorreo.com',
  'none.com',
  'fake.com',
  'dummy.com',
];

const DUMMY_EMAIL_LOCAL_PARTS = new Set([
  'noemail',
  'no-email',
  'nomail',
  'no-mail',
  'noreply',
  'no-reply',
  'sincorreo',
  'sin-correo',
  'sinemail',
  'sinmail',
  'notiene',
  'none',
  'null',
  'undefined',
  'na',
]);

/**
 * Detecta si un correo es falso, vacío, mal formado o un buzón intermediario/temporal de una OTA
 * (como `@guest.booking.com`, `@m.expediapartnercentral.com` o `@guest.airbnb.com`).
 */
export function isDummyOrInvalidEmail(email?: string | null): boolean {
  if (!email) return true;
  const trimmed = String(email).trim().toLowerCase();
  if (!trimmed || trimmed.length > 254 || !BASIC_EMAIL_RE.test(trimmed)) return true;

  const atIdx = trimmed.lastIndexOf('@');
  if (atIdx <= 0) return true;
  const local = trimmed.slice(0, atIdx);
  const domain = trimmed.slice(atIdx + 1);

  if (!domain || domain === 'invalid' || domain === 'localhost' || domain.endsWith('.invalid') || domain.endsWith('.local')) {
    return true;
  }
  if (DUMMY_EMAIL_LOCAL_PARTS.has(local)) return true;

  for (const blocked of FAKE_OR_OTA_EMAIL_DOMAINS) {
    if (domain === blocked || domain.endsWith(`.${blocked}`)) {
      return true;
    }
  }

  return false;
}

/** Devuelve el correo limpio si es un correo real del huésped, o `null` si es falso/intermediario de una OTA. */
export function cleanGuestEmail(email?: string | null): string | null {
  if (!email) return null;
  const trimmed = String(email).trim();
  return isDummyOrInvalidEmail(trimmed) ? null : trimmed;
}

/** Formato de correo (sin mirar si es de una OTA): lo usan la pantalla y el servidor para dar el mismo mensaje */
export function isWellFormedEmail(email: string): boolean {
  return email.length <= 254 && BASIC_EMAIL_RE.test(email);
}

/** Valida que un correo escrito manualmente tenga formato válido y NO sea un correo temporal/falso de OTA. */
export function isValidGuestEmail(email: string): boolean {
  return !isDummyOrInvalidEmail(email);
}

/** Abre en Gmail un correo nuevo dirigido al huésped */
export const gmailComposeUrl = (email: string) => `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(email)}`;
