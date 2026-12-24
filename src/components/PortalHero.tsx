import type { ReactNode } from 'react';

const POOL_BLUR = 'data:image/webp;base64,UklGRlgAAABXRUJQVlA4IEwAAAAQAgCdASoQAAsABABoJaACdAD6GQ3yon4AAP5HNVO4jhyJdmHTxmUCSKL+gbALBAj1stix+WHPxV2R4e8mFHWERFVbGjDXWdehSSgA';

/** Cabecera del portal de venta y del portal del huésped: logo y foto de la alberca del hotel */
export function PortalHero({ title, subtitle, right }: { title: string; subtitle: string; right?: ReactNode }) {
  return (
    <header>
      <div className="mx-auto flex max-w-xl items-center justify-between px-4 py-3">
        <img src="/logo-jaroje.png" alt="Condominios Jaroje" width={71} height={48} className="h-12 w-auto" />
        {right}
      </div>
      <div className="relative mx-auto h-52 max-w-xl overflow-hidden bg-cover bg-center sm:rounded-3xl" style={{ backgroundImage: `url(${POOL_BLUR})` }}>
        <img src="/fotos/alberca.webp" alt="" fetchPriority="high" className="h-full w-full object-cover" />
        <div className="absolute inset-0 bg-gradient-to-t from-zinc-950/80 via-zinc-950/15 to-transparent" />
        <div className="absolute inset-x-0 bottom-0 p-5 text-white">
          <h1 className="font-display text-[32px] leading-none">{title}</h1>
          <p className="mt-1.5 text-[14px] font-medium">{subtitle}</p>
        </div>
      </div>
    </header>
  );
}
