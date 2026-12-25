/** Reducir fotos en el navegador antes de enviarlas: una de un móvil pesa varios MB y el servidor no admite más de 4,5 */

const loadImage = (src: string) => new Promise<HTMLImageElement>((resolve, reject) => {
  const img = new Image();
  img.onload = () => resolve(img);
  img.onerror = reject;
  img.src = src;
});

/** La imagen en un lienzo con el lado mayor de `max` píxeles como mucho. Lanza un error si el navegador no puede dibujarla. */
async function drawScaled(src: string, max: number): Promise<HTMLCanvasElement> {
  const img = await loadImage(src);
  const scale = Math.min(1, max / Math.max(img.width, img.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(img.width * scale));
  canvas.height = Math.max(1, Math.round(img.height * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Sin lienzo');
  ctx.fillStyle = '#fff'; // las capturas PNG con fondo transparente quedarían en negro al pasar a JPG
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas;
}

/** La foto reducida, en JPG; null si el navegador no sabe abrirla (algunos HEIC) */
export async function toJpegBlob(file: Blob, max = 1600, quality = 0.8): Promise<Blob | null> {
  const url = URL.createObjectURL(file);
  try {
    const canvas = await drawScaled(url, max);
    return await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', quality));
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Archivo que sube el huésped: las fotos van reducidas a JPG; un PDF, o una foto que no se pueda reducir, tal cual */
export async function toUploadFile(file: File, quality = 0.8): Promise<File> {
  const blob = file.type.startsWith('image/') ? await toJpegBlob(file, 1200, quality) : null;
  return blob ? new File([blob], `${file.name.replace(/\.[^/.]+$/, '')}.jpg`, { type: 'image/jpeg' }) : file;
}

/**
 * La foto reducida como texto (JPEG en base64, "data URL"), para enseñarla en pantalla antes de subirla.
 * Si no se puede dibujar como imagen se devuelve tal cual, y si ni siquiera se puede leer, ''.
 */
export async function compressImage(file: File, max = 900, quality = 0.75): Promise<string> {
  const original = await new Promise<string>(resolve => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => resolve('');
    reader.readAsDataURL(file);
  });
  if (!original) return '';
  try {
    return (await drawScaled(original, max)).toDataURL('image/jpeg', quality);
  } catch {
    return original;
  }
}
