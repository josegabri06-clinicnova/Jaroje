/**
 * Números que NO son el teléfono real del huésped: las OTA entregan al channel manager números intermediarios o falsos.
 * Solo se marca lo que es seguro; ante la duda el número se da por bueno.
 */

/** Capa 2: números intermediarios conocidos de las OTA (solo dígitos). Añadir aquí los que se confirmen. */
const KNOWN_RELAY_NUMBERS = new Set([
  '13108951757', '3108951757' // Booking.com
]);

/**
 * Capa 1: dígitos máximos (con el prefijo del país) en los países donde la longitud es fija. Si sobran dígitos no es un número
 * de teléfono: suele ser un intermediario con la extensión pegada. Los países que no están aquí no se juzgan por longitud.
 * México admite 13 por el formato antiguo 521 + 10 dígitos.
 */
const MAX_DIGITS_BY_PREFIX: [string, number][] = [
  ['1', 11], ['31', 11], ['32', 11], ['33', 11], ['34', 11], ['41', 11], ['45', 10], ['47', 10], ['48', 11],
  ['51', 11], ['52', 13], ['56', 11], ['57', 12], ['91', 12]
];
const MAX_PHONE_DIGITS = 15; // máximo internacional (E.164)

/** Número seguido de extensión o código: "+1 910 662 2197 ext. 896", "x896", "#896", ",,896" */
const WITH_EXTENSION = /(?:\d[\s().-]*){7,}(?:ext(?:ensi[oó]n)?|x|#|[,;])[\s.:,;#]*\d{1,6}\s*#?\s*$/i;

export const hasPhoneExtension = (raw: unknown) => WITH_EXTENSION.test(String(raw ?? ''));

export function isVirtualPhone(raw: unknown): boolean {
  if (hasPhoneExtension(raw)) return true;
  const digits = String(raw ?? '').replace(/\D/g, '').replace(/^00+/, '');
  if (!digits) return false;
  if (KNOWN_RELAY_NUMBERS.has(digits) || digits.length > MAX_PHONE_DIGITS) return true;
  const rule = MAX_DIGITS_BY_PREFIX.find(([prefix]) => digits.startsWith(prefix));
  return !!rule && digits.length > rule[1];
}
