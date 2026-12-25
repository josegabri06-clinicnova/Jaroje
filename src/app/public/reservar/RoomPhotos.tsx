'use client';

import { useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { CatalogRoom } from '@/lib/room-catalog';

const ARROW = 'absolute top-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-black/45 text-white flex items-center justify-center cursor-pointer active:scale-95 transition-transform';

/**
 * Fotos de una habitación: se pasan con el dedo o con las flechas. La portada es ligera y se pide enseguida; las demás solo cuando se
 * empieza a mirar el carrusel, siempre con la siguiente ya en camino. Debajo está la miniatura borrosa: nunca se ve un hueco en blanco.
 */
export function RoomPhotos({ room, alt, first }: { room: CatalogRoom; alt: string; first?: boolean }) {
  const track = useRef<HTMLDivElement>(null);
  const [current, setCurrent] = useState(0);
  // Hasta qué foto se ha pedido ya
  const [loaded, setLoaded] = useState(0);
  const total = room.photos.length;

  const load = (upTo: number) => setLoaded(prev => Math.max(prev, Math.min(total - 1, upTo)));
  const onScroll = () => {
    const el = track.current;
    if (!el) return;
    const index = Math.round(el.scrollLeft / el.clientWidth);
    setCurrent(index);
    load(index + 1);
  };
  const go = (step: number) => {
    const next = (current + step + total) % total;
    load(next + 1);
    const el = track.current;
    // De la última a la primera se salta sin recorrerlas todas
    el?.scrollTo({ left: next * el.clientWidth, behavior: Math.abs(next - current) === 1 ? 'smooth' : 'auto' });
  };

  return (
    <div className="relative h-56 overflow-hidden bg-cover bg-center" style={{ backgroundImage: `url(${room.blur})` }}>
      <div ref={track} onScroll={onScroll} onPointerDown={() => load(current + 1)}
        className="flex h-full overflow-x-auto overscroll-x-contain snap-x snap-mandatory no-scrollbar">
        {room.photos.map((photo, i) => (
          <div key={photo} className="h-full w-full shrink-0 snap-center">
            {i <= loaded && (
              <img
                src={i === 0 ? room.cover : photo}
                alt={i === 0 ? alt : `${alt} (${i + 1})`}
                fetchPriority={first && i === 0 ? 'high' : 'auto'}
                decoding="async"
                className="h-full w-full object-cover"
              />
            )}
          </div>
        ))}
      </div>
      <button type="button" onClick={() => go(-1)} aria-label="Foto anterior" className={`${ARROW} left-2.5`}><ChevronLeft size={20} /></button>
      <button type="button" onClick={() => go(1)} aria-label="Foto siguiente" className={`${ARROW} right-2.5`}><ChevronRight size={20} /></button>
      <span className="absolute bottom-3 left-3 rounded-full bg-black/55 px-2.5 py-0.5 text-[11px] font-semibold tabular-nums text-white pointer-events-none">
        {current + 1} / {total}
      </span>
    </div>
  );
}
