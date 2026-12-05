// Claves de acceso del portal del huésped (solo servidor: no importar desde componentes de cliente, o viajarían al navegador
// de cualquiera). Solo se envían a quien verificó el teléfono de la reserva (o lo acaba de registrar).
export const GUEST_ACCESS_CODES = {
  wifiNetwork: 'JAROJE',
  wifiPassword: 'HUXX2025',
  gateCode: '3456',
} as const;
