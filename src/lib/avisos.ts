// Cola de avisos de la app. Sustituye al alert() del navegador, que congelaba la pantalla: lo que venía detrás (cerrar la ventana,
// actualizar la lista, guardar el resto de un cobro) no ocurría hasta pulsar OK, y parecía que ese botón era el que guardaba.
// Aquí el aviso solo se apunta y el código sigue. Lo pendiente de leer se guarda en la pestaña para que sobreviva a una recarga.

export type Aviso = { id: number; texto: string };
export type TipoAviso = 'hecho' | 'atencion' | 'error' | 'info';

const CLAVE = 'jaroje_avisos';
const VACIO: Aviso[] = [];
let cola: Aviso[] | null = null;
const oyentes = new Set<() => void>();

function recuperar(): Aviso[] {
  try {
    const guardado = JSON.parse(sessionStorage.getItem(CLAVE) || '[]');
    return Array.isArray(guardado) ? guardado.filter((a) => typeof a?.id === 'number' && typeof a?.texto === 'string') : [];
  } catch {
    return []; // sin almacenamiento (modo privado estricto): la cola vive solo en memoria
  }
}

export function avisosPendientes(): Aviso[] {
  if (cola === null) cola = recuperar();
  return cola;
}

export const avisosEnServidor = (): Aviso[] => VACIO;

function publicar(nueva: Aviso[]) {
  cola = nueva;
  try { sessionStorage.setItem(CLAVE, JSON.stringify(nueva)); } catch {}
  oyentes.forEach((avisar) => avisar());
}

export function mostrarAviso(mensaje?: unknown) {
  const texto = String(mensaje ?? '');
  const actuales = avisosPendientes();
  // El mismo texto sin leer no se repite (p. ej. un aviso por cada habitación de un grupo)
  if (actuales.some((a) => a.texto === texto)) return;
  publicar([...actuales, { id: actuales.reduce((max, a) => Math.max(max, a.id), 0) + 1, texto }]);
}

export function cerrarAviso(id: number) {
  publicar(avisosPendientes().filter((a) => a.id !== id));
}

export function suscribirAvisos(avisar: () => void) {
  oyentes.add(avisar);
  return () => { oyentes.delete(avisar); };
}

// El emoji con el que empieza el mensaje decide el color y el título; se quita del texto porque ya hay un icono
const MARCAS: [string, TipoAviso][] = [['✅', 'hecho'], ['⚠️', 'atencion'], ['⚠', 'atencion'], ['❌', 'error'], ['🔒', 'error']];

export function leerAviso(texto: string): { tipo: TipoAviso; cuerpo: string } {
  const marca = MARCAS.find(([emoji]) => texto.startsWith(emoji));
  return marca ? { tipo: marca[1], cuerpo: texto.slice(marca[0].length).trimStart() } : { tipo: 'info', cuerpo: texto };
}
