'use client';

import { startTransition, useEffect, useRef, useState, type ReactNode } from 'react';

/** Marca al final de una lista: avisa cuando está cerca de verse */
function EndMark({ onNear }: { onNear: () => void }) {
  const mark = useRef<HTMLDivElement>(null);
  const near = useRef(onNear);
  useEffect(() => { near.current = onNear; });
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => { if (entry.isIntersecting) near.current(); }, { rootMargin: '2500px 0px' });
    if (mark.current) observer.observe(mark.current);
    return () => observer.disconnect();
  }, []);
  return <div ref={mark} aria-hidden="true" />;
}

/** Cuántos elementos dibujar ahora y la marca que va al final. Ver `useListInParts` */
function useShownCount(total: number, resetKey: string, step: number): [number, ReactNode] {
  const [shown, setShown] = useState({ key: resetKey, count: step });
  const count = shown.key === resetKey ? shown.count : step;
  const more = () => startTransition(() => setShown({ key: resetKey, count: count + step }));
  // La clave incluye la cantidad para que la marca vuelva a observarse después de cada tramo
  return [count, count < total ? <EndMark key={`${resetKey}-${count}`} onNear={more} /> : null];
}

/**
 * Dibuja una lista larga por tramos: al principio los primeros elementos y, según se baja, los siguientes (bastante antes de llegar, para
 * que no se note). Los filtros y las cifras deben calcularse con la lista completa; esto solo limita lo que se dibuja.
 * `resetKey`: al cambiar (otra pestaña, otra búsqueda) se vuelve a empezar por el principio.
 */
export function useListInParts<T>(items: T[], resetKey = '', step = 30): [T[], ReactNode] {
  const [count, endMark] = useShownCount(items.length, resetKey, step);
  return [count >= items.length ? items : items.slice(0, count), endMark];
}

export type ShownGroup<T> = { name: string; items: T[]; /** Elementos del grupo, también los que aún no se dibujan */ total: number };

/** Igual que `useListInParts`, para una lista repartida en grupos con título */
export function useGroupsInParts<T>(groups: Record<string, T[]>, resetKey = '', step = 30): [ShownGroup<T>[], ReactNode] {
  const entries = Object.entries(groups);
  const [count, endMark] = useShownCount(entries.reduce((sum, [, items]) => sum + items.length, 0), resetKey, step);
  const shown: ShownGroup<T>[] = [];
  let left = count;
  for (const [name, items] of entries) {
    if (left <= 0) break;
    shown.push({ name, items: items.slice(0, left), total: items.length });
    left -= items.length;
  }
  return [shown, endMark];
}
