/** Guarda en el dispositivo un archivo creado en la app */
export function downloadFile(content: BlobPart, filename: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  clickLink(url, filename);
  // El navegador necesita la dirección un momento más para terminar de guardar
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Guarda un CSV. La marca del principio hace que Excel muestre bien los acentos. */
export const downloadCsv = (csv: string, filename: string) => downloadFile('\uFEFF' + csv, filename, 'text/csv;charset=utf-8;');

/**
 * Descarga un informe que prepara el servidor. En el móvil y en la app instalada abre el menú de compartir,
 * porque iOS mostraría el archivo dentro de la app y no dejaría volver.
 */
export async function downloadReport(url: string, filename: string, title: string) {
  if (!isMobileOrPWA()) {
    clickLink(url, filename, true);
    return;
  }
  try {
    const response = await fetch(url);
    if (!response.ok) throw new Error('Error al obtener los datos');
    const blob = await response.blob();
    const file = new File([blob], filename, { type: 'text/csv' });
    if (navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file], title, text: `${title} · Condominios Jaroje` });
    } else {
      downloadFile(blob, filename, 'text/csv;charset=utf-8;');
    }
  } catch (err) {
    // Cerrar el menú de compartir sin elegir nada no es un fallo
    if (err instanceof DOMException && err.name === 'AbortError') return;
    console.error(err);
    window.open(url, '_blank');
  }
}

const isMobileOrPWA = () =>
  /android|iphone|ipad|ipod/i.test(navigator.userAgent) || window.matchMedia('(display-mode: standalone)').matches;

function clickLink(url: string, filename: string, newTab = false) {
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  if (newTab) link.target = '_blank';
  document.body.appendChild(link);
  link.click();
  link.remove();
}
