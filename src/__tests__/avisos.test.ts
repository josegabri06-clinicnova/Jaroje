import { beforeEach, describe, expect, it, vi } from 'vitest';

// Pestaña de mentira: el almacenamiento sobrevive a la "recarga" (vi.resetModules), la memoria del módulo no
const guardado = new Map<string, string>();
vi.stubGlobal('sessionStorage', {
  getItem: (k: string) => guardado.get(k) ?? null,
  setItem: (k: string, v: string) => { guardado.set(k, v); },
});

const cargar = () => import('@/lib/avisos');

beforeEach(() => { guardado.clear(); vi.resetModules(); });

describe('avisos de la app', () => {
  it('apunta el aviso y deja seguir el código, en orden', async () => {
    const { mostrarAviso, avisosPendientes, cerrarAviso } = await cargar();
    const pasos: string[] = [];
    mostrarAviso('✅ Uno');
    pasos.push('sigue');
    mostrarAviso('⚠️ Dos');
    expect(pasos).toEqual(['sigue']);
    expect(avisosPendientes().map((a) => a.texto)).toEqual(['✅ Uno', '⚠️ Dos']);
    cerrarAviso(avisosPendientes()[0].id);
    expect(avisosPendientes().map((a) => a.texto)).toEqual(['⚠️ Dos']);
  });

  it('sigue ahí si la página se recarga antes de leerlo, y desaparece al cerrarlo', async () => {
    (await cargar()).mostrarAviso('✅ Se reactivaron con éxito');
    vi.resetModules();
    const trasRecarga = await cargar();
    expect(trasRecarga.avisosPendientes().map((a) => a.texto)).toEqual(['✅ Se reactivaron con éxito']);
    trasRecarga.cerrarAviso(trasRecarga.avisosPendientes()[0].id);
    vi.resetModules();
    expect((await cargar()).avisosPendientes()).toEqual([]);
  });

  it('no repite un texto sin leer y avisa a la pantalla solo cuando hay cambios', async () => {
    const { mostrarAviso, avisosPendientes, suscribirAvisos } = await cargar();
    const pintar = vi.fn();
    suscribirAvisos(pintar);
    mostrarAviso('Igual');
    const antes = avisosPendientes();
    mostrarAviso('Igual');
    expect(avisosPendientes()).toBe(antes); // misma referencia: React no vuelve a pintar
    expect(pintar).toHaveBeenCalledTimes(1);
  });

  it('funciona aunque el almacenamiento falle o tenga basura', async () => {
    guardado.set('jaroje_avisos', '{no es json');
    const { mostrarAviso, avisosPendientes } = await cargar();
    expect(avisosPendientes()).toEqual([]);
    const set = vi.spyOn(sessionStorage, 'setItem').mockImplementation(() => { throw new Error('lleno'); });
    mostrarAviso(undefined);
    mostrarAviso(404);
    expect(avisosPendientes().map((a) => a.texto)).toEqual(['', '404']);
    set.mockRestore();
  });

  it('elige el tipo por el emoji inicial y lo quita del texto', async () => {
    const { leerAviso } = await cargar();
    expect(leerAviso('✅ Cambios guardados.')).toEqual({ tipo: 'hecho', cuerpo: 'Cambios guardados.' });
    expect(leerAviso('⚠️ Revisa el monto')).toEqual({ tipo: 'atencion', cuerpo: 'Revisa el monto' });
    expect(leerAviso('❌ Error:\nlínea')).toEqual({ tipo: 'error', cuerpo: 'Error:\nlínea' });
    expect(leerAviso('🔒 Solo administradores')).toEqual({ tipo: 'error', cuerpo: 'Solo administradores' });
    expect(leerAviso('El nombre está vacío')).toEqual({ tipo: 'info', cuerpo: 'El nombre está vacío' });
  });
});
