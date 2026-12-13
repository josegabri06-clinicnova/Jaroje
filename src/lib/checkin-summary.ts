export const RECEPTION_WA_GROUP_URL = 'https://chat.whatsapp.com/BiuXSGpiTVL92fjPEsHbma?s=cl&p=i&iam=2';
export const MAINTENANCE_WA_GROUP_URL = 'https://chat.whatsapp.com/0ZEzlGKFLdzEvqOOiAFhmq?s=cl&p=i&iam=2';

// Los enlaces de archivos del servidor son relativos (/api/files/...): en un mensaje de WhatsApp deben ir completos
function absoluteFileUrl(url: string): string {
  if (!url.startsWith('/')) return url;
  const origin = typeof window !== 'undefined' ? window.location.origin : (process.env.NEXT_PUBLIC_SITE_URL || 'https://jaroje-app.vercel.app');
  return `${origin}${url}`;
}

export interface CheckInSummaryParams {
  guestName: string;
  rooms: string;
  phone: string;
  adults: number;
  children: number;
  checkIn: string;
  checkOut: string;
  nights: number;
  dailyRate?: number;
  totalStay: number;
  channel?: string;
  paymentDetails: {
    method: string; // 'efectivo' | 'tarjeta' | 'transferencia' | 'mixto' | 'prepagado'
    amountPaid: number;
    accountOrEnvelope: string;
    method2?: string;
    amountPaid2?: number;
    accountOrEnvelope2?: string;
  };
  notes?: string;
  dniUrl?: string | null;
  voucherUrl?: string | null;
  operatorName: string;
}

/**
 * Copia texto al portapapeles de forma ultra robusta.
 * Utiliza navigator.clipboard.writeText si está disponible y con foco,
 * y fallback síncrono mediante textarea temporal en el DOM para evitar bloqueos tras operaciones asíncronas.
 */
export async function copyToClipboard(text: string): Promise<boolean> {
  if (!text) return false;

  // 1. Intento con API nativa asíncrona (si el foco y permisos lo permiten)
  if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (e) {
      console.warn('navigator.clipboard.writeText falló, intentando fallback execCommand:', e);
    }
  }

  // 2. Fallback síncrono con textarea en DOM (indispensable en iOS/Safari tras llamadas de red o pérdida de token de interacción)
  if (typeof document !== 'undefined') {
    try {
      const textArea = document.createElement('textarea');
      textArea.value = text;
      textArea.style.fontSize = '12pt';
      textArea.style.position = 'fixed';
      textArea.style.top = '0';
      textArea.style.left = '-9999px';
      textArea.style.width = '2em';
      textArea.style.height = '2em';
      textArea.style.padding = '0';
      textArea.style.border = 'none';
      textArea.style.outline = 'none';
      textArea.style.boxShadow = 'none';
      textArea.style.background = 'transparent';
      textArea.setAttribute('readonly', '');

      document.body.appendChild(textArea);

      const isIos = typeof navigator !== 'undefined' && /iPad|iPhone|iPod/.test(navigator.userAgent || '');
      if (isIos) {
        const range = document.createRange();
        range.selectNodeContents(textArea);
        const selection = window.getSelection();
        if (selection) {
          selection.removeAllRanges();
          selection.addRange(range);
        }
        textArea.setSelectionRange(0, 999999);
      } else {
        textArea.focus();
        textArea.select();
        textArea.setSelectionRange(0, text.length);
      }

      const successful = document.execCommand('copy');
      document.body.removeChild(textArea);
      if (successful) return true;
    } catch (err) {
      console.error('Fallback execCommand falló:', err);
    }
  }
  return false;
}

export interface OpenWhatsAppOptions {
  text?: string;
  url?: string;
  phone?: string;
}

/**
 * Normaliza y formatea un teléfono para que se muestre de forma limpia (ej: 871 217 0118 o 958 116 8698)
 * sin añadir ligas URLs adicionales, permitiendo que WhatsApp lo reconozca nativamente como número interactivo.
 */
export function formatPhoneForDisplay(rawPhone?: string | null): string {
  if (!rawPhone) return 'No registrado';
  const trimmed = rawPhone.trim();
  if (!trimmed) return 'No registrado';

  const digits = trimmed.replace(/\D/g, '');
  if (!digits) return trimmed;

  // Manejo especial para México (10 dígitos locales, o con prefijo 521 / 52)
  let local10 = '';

  if (digits.length === 10) {
    local10 = digits;
  } else if (digits.length === 13 && digits.startsWith('521')) {
    local10 = digits.substring(3);
  } else if (digits.length === 12 && digits.startsWith('52')) {
    local10 = digits.substring(2);
  }

  if (local10.length === 10) {
    return `${local10.slice(0, 3)} ${local10.slice(3, 6)} ${local10.slice(6)}`;
  }

  return trimmed;
}

export function getActiveReceptionWaGroupUrl(): string {
  if (typeof window !== 'undefined') {
    const cached = localStorage.getItem('jaroje_reception_wa_group_url');
    if (cached && cached.startsWith('http')) return cached;
  }
  return RECEPTION_WA_GROUP_URL;
}

export function getActiveMaintenanceWaGroupUrl(): string {
  if (typeof window !== 'undefined') {
    const cached = localStorage.getItem('jaroje_maintenance_wa_group_url_v2');
    if (cached && cached.startsWith('http')) return cached;
  }
  return MAINTENANCE_WA_GROUP_URL;
}

/**
 * Abre el grupo o chat de WhatsApp de manera directa e instantánea sin dejar pestañas huérfanas en 'about:blank'.
 * Copia automáticamente el texto proporcionado al portapapeles con fallback robusto.
 * En iOS y Android navega directamente activando el Universal Link hacia la App nativa de WhatsApp.
 * En computadoras de escritorio abre una nueva pestaña limpia.
 */
export function openWhatsAppUrl(
  target?: string | OpenWhatsAppOptions,
  legacyText?: string
): void {
  if (typeof window === 'undefined') return;

  let finalUrl = getActiveReceptionWaGroupUrl();
  let textToPreload = '';

  if (typeof target === 'object' && target !== null) {
    textToPreload = target.text || '';
    if (target.url) {
      if (target.url === MAINTENANCE_WA_GROUP_URL) {
        finalUrl = getActiveMaintenanceWaGroupUrl();
      } else if (target.url === RECEPTION_WA_GROUP_URL) {
        finalUrl = getActiveReceptionWaGroupUrl();
      } else {
        finalUrl = target.url;
      }
    } else if (target.phone) {
      let cleanPhone = target.phone.replace(/\D/g, '');
      if (cleanPhone.startsWith('521') && cleanPhone.length === 13) {
        cleanPhone = '52' + cleanPhone.substring(3);
      } else if (cleanPhone.length === 10) {
        cleanPhone = '52' + cleanPhone;
      }
      finalUrl = textToPreload
        ? `https://api.whatsapp.com/send?phone=${cleanPhone}&text=${encodeURIComponent(textToPreload)}`
        : `https://api.whatsapp.com/send?phone=${cleanPhone}`;
    } else {
      finalUrl = getActiveReceptionWaGroupUrl();
    }
  } else if (typeof target === 'string') {
    if (target.startsWith('http://') || target.startsWith('https://') || target.startsWith('whatsapp://')) {
      if (target === MAINTENANCE_WA_GROUP_URL) {
        finalUrl = getActiveMaintenanceWaGroupUrl();
      } else if (target === RECEPTION_WA_GROUP_URL) {
        finalUrl = getActiveReceptionWaGroupUrl();
      } else {
        finalUrl = target;
      }
      textToPreload = legacyText || '';
    } else {
      // Es el texto directo del mensaje
      textToPreload = target;
      finalUrl = getActiveReceptionWaGroupUrl();
    }
  }

  // Copia automática en portapapeles
  if (textToPreload) {
    copyToClipboard(textToPreload).catch(() => {});
  }

  const isMobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent || '');

  if (isMobile) {
    window.location.href = finalUrl;
  } else {
    const link = document.createElement('a');
    link.href = finalUrl;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  }
}

export function buildCheckInSummaryMessage(p: CheckInSummaryParams): string {
  const isOta = p.channel && ['airbnb', 'booking', 'expedia', 'vrbo'].some(c => p.channel?.toLowerCase().includes(c));

  // Las reservas en dólares se identifican por la marca en el nombre del huésped
  const currency = (p.guestName || '').toUpperCase().includes('(US DOLLARS)') ? 'USD' : 'MXN';

  const fmtDate = (dStr: string) => {
    try {
      const parts = dStr.split('T')[0].split(' ')[0].split('-');
      if (parts.length < 3) return dStr;
      const [, m, d] = parts;
      const months = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
      return `${d} ${months[parseInt(m, 10) - 1]}`;
    } catch {
      return dStr;
    }
  };

  const datesText = p.checkIn && p.checkOut 
    ? `${p.nights} ${p.nights === 1 ? 'noche' : 'noches'} (${fmtDate(p.checkIn)} - ${fmtDate(p.checkOut)})`
    : `${p.nights} noches`;

  const guestsText = `${p.adults} ${p.adults === 1 ? 'adulto' : 'adultos'}${p.children > 0 ? `, ${p.children} ${p.children === 1 ? 'niño' : 'niños'}` : ''}`;

  let paymentText = '';
  if (isOta && p.paymentDetails.amountPaid === 0) {
    paymentText = `Prepagado vía ${p.channel}`;
  } else if (p.paymentDetails.method === 'mixto' || (p.paymentDetails.amountPaid2 && p.paymentDetails.amountPaid2 > 0)) {
    const m1 = (p.paymentDetails.method || 'Efectivo').toUpperCase();
    const a1 = p.paymentDetails.accountOrEnvelope || 'N/A';
    const m2 = (p.paymentDetails.method2 || 'Tarjeta').toUpperCase();
    const a2 = p.paymentDetails.accountOrEnvelope2 || 'N/A';
    paymentText = `Mixto: $${p.paymentDetails.amountPaid.toLocaleString('es-MX')} (${m1} - ${a1}) + $${p.paymentDetails.amountPaid2?.toLocaleString('es-MX')} (${m2} - ${a2})`;
  } else if (p.paymentDetails.amountPaid > 0) {
    const methUpper = (p.paymentDetails.method || 'Efectivo').toUpperCase();
    const accStr = p.paymentDetails.accountOrEnvelope ? ` (${p.paymentDetails.accountOrEnvelope})` : '';
    paymentText = `$${p.paymentDetails.amountPaid.toLocaleString('es-MX')} ${currency} vía ${methUpper}${accStr}`;
  } else {
    paymentText = `Sin cobro adicional / Prepagado`;
  }

  let text = `🏨 *CHECK-IN COMPLETADO*\n` +
             `✨ *Condominios Jaroje*\n\n` +
             `👤 *Nombre de huésped:* ${p.guestName || 'Huésped'}\n` +
             `🚪 *Habitación(es):* ${p.rooms}\n` +
             `📱 *Teléfono:* ${formatPhoneForDisplay(p.phone)}\n` +
             `👥 *# Personas:* ${guestsText}\n` +
             (p.channel ? `📍 *Canal:* ${p.channel}\n` : '') +
             (p.dailyRate && p.dailyRate > 0 ? `💵 *Tarifa:* $${Math.round(p.dailyRate).toLocaleString('es-MX')} ${currency} / noche\n` : '') +
             `📅 *# Noches:* ${datesText}\n` +
             `💰 *Total Estancia:* $${Math.round(p.totalStay).toLocaleString('es-MX')} ${currency}\n` +
             `💳 *Cuenta / Cobro:* ${paymentText}\n`;

  // Observaciones
  const obsList: string[] = [];
  if (p.paymentDetails.method === 'efectivo' && p.paymentDetails.amountPaid > 0 && p.paymentDetails.accountOrEnvelope) {
    obsList.push(`Sobre: ${p.paymentDetails.accountOrEnvelope}`);
  }
  if (p.paymentDetails.method2 === 'efectivo' && (p.paymentDetails.amountPaid2 || 0) > 0 && p.paymentDetails.accountOrEnvelope2) {
    obsList.push(`Sobre (Pago 2): ${p.paymentDetails.accountOrEnvelope2}`);
  }
  if (p.notes && p.notes.trim()) {
    obsList.push(p.notes.trim());
  }
  if (p.voucherUrl) {
    obsList.push(`🔗 Foto Voucher TPV / Comprobante: ${absoluteFileUrl(p.voucherUrl)}`);
  }
  if (p.dniUrl) {
    obsList.push(`🔗 Foto Identificación DNI: ${absoluteFileUrl(p.dniUrl)}`);
  }

  if (obsList.length > 0) {
    text += `📝 *Observaciones:*\n${obsList.map(o => `  • ${o}`).join('\n')}\n`;
  }

  text += `\n👨‍💼 *Atendido por:* ${p.operatorName || 'Recepción'}\n` +
          `_Registrado en Jaroje OS · ${new Date().toLocaleTimeString('es-MX', { timeZone: 'America/Mexico_City', hour: '2-digit', minute: '2-digit' })}_`;

  return text;
}
