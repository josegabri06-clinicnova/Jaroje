// Subida de DNI, vouchers y comprobantes desde el navegador del personal (Recepción y administrador).
// Los archivos ya no se suben directamente a Supabase con la clave pública: pasan por /api/files/upload.

import { toJpegBlob } from '@/lib/compress-image';

// Vercel rechaza peticiones de más de ~4,5 MB: las fotos grandes se reducen antes de enviarlas
const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;
// Una foto de 1600 px sigue siendo legible (DNI, voucher) y pesa unas decenas o pocos cientos de KB
const SHRINK_FROM_BYTES = 400 * 1024;

async function shrinkImage(file: File | Blob): Promise<Blob> {
  if (!file.type.startsWith('image/') || file.size <= SHRINK_FROM_BYTES) return file;
  const blob = await toJpegBlob(file); // null: formato que el navegador no sabe abrir; se envía tal cual si cabe
  return blob && blob.size < file.size ? blob : file;
}

/** Sube un archivo y devuelve su enlace de /api/files (el que se guarda en la base de datos). Lanza un error legible si falla. */
export async function uploadGuestFile(file: File | Blob, prefix: string): Promise<string> {
  const blob = await shrinkImage(file);
  if (blob.size > MAX_UPLOAD_BYTES) {
    throw new Error('El archivo es demasiado grande (máximo 4 MB). Vuelve a tomar la foto con menor resolución.');
  }
  const form = new FormData();
  form.append('file', blob, (file as File).name || 'archivo');
  form.append('prefix', prefix);
  const res = await fetch('/api/files/upload', { method: 'POST', body: form });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json.success || !json.url) throw new Error(json.error || 'No se pudo subir el archivo.');
  return json.url as string;
}
