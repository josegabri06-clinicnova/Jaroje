// Claves de acceso del hotel: red WiFi, contraseña, portón y horario de alberca. ÚNICO lugar donde están escritas.
// Solo servidor (el portal, el bot de WhatsApp y los textos de las plantillas leen de aquí; la pantalla de Reservas las pide a
// /api/reservas/access-info con sesión). Importar este archivo desde un componente de cliente haría fallar el build, porque
// si no viajarían al navegador de cualquiera. Solo se envían a quien verificó el teléfono de la reserva (o lo acaba de registrar).
// OJO: la plantilla `wifi_informacion` de Meta lleva estos mismos datos dentro de su texto aprobado: si cambian aquí, hay que
// actualizar también esa plantilla en Meta (no se puede cambiar desde el código).
import 'server-only';

export const GUEST_ACCESS_CODES = {
  wifiNetwork: 'JAROJE',
  wifiPassword: 'HUXX2025',
  gateCode: '3456',
} as const;

export const POOL_HOURS = { es: '9:00 a 22:00 hrs.', en: '9:00 AM – 10:00 PM' } as const;

const { wifiNetwork, wifiPassword, gateCode } = GUEST_ACCESS_CODES;

/** Respuesta del bot cuando un huésped pide el WiFi o las claves (con cabecera y despedida) */
export function accessInfoReply(lang: 'es' | 'en'): string {
  return lang === 'en'
    ? `📶 *WiFi, Access Codes & Important Info - Condominios Jaroje*\n\n• *WiFi Network:* ${wifiNetwork}\n• *Password:* ${wifiPassword}\n• *Gate Code:* ${gateCode}\n• *Pool Hours:* ${POOL_HOURS.en}\n\nIf you need anything else, feel free to reply directly here! 😊`
    : `📶 *WiFi, Claves e Información Importante - Condominios Jaroje*\n\n• *Red WiFi:* ${wifiNetwork}\n• *Contraseña:* ${wifiPassword}\n• *Portón:* ${gateCode}\n• *Horario alberca:* ${POOL_HOURS.es}\n\n¿Necesitas algo más? Con gusto estamos para servirte. 😊`;
}

/** Versión mínima, por si falla la respuesta completa */
export function accessInfoShort(): string {
  return `📶 *WiFi:* ${wifiNetwork} | *Password:* ${wifiPassword} | *Portón:* ${gateCode}`;
}

/** Texto de la plantilla `wifi_informacion` tal como queda en el historial de la conversación */
export function accessInfoTemplateText(lang: 'es' | 'en'): string {
  return lang === 'en'
    ? `📶 WiFi, Access Codes & Important Info\n\nWiFi: ${wifiNetwork}\nPassword: ${wifiPassword}\nGate Code: ${gateCode}\nPool Hours: ${POOL_HOURS.en}`
    : `📶 WiFi, Claves e Información Importante\n\nRed WiFi: ${wifiNetwork}\nContraseña: ${wifiPassword}\nPortón: ${gateCode}\nHorario alberca: ${POOL_HOURS.es}`;
}
