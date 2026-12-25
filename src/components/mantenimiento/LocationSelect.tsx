import { MTTO_LOCATIONS } from '@/lib/rooms';

/** Desplegable con los lugares del hotel: habitaciones y zonas comunes */
export function LocationSelect({ value, onChange }: { value: string; onChange: (location: string) => void }) {
  return (
    <select aria-label="Ubicación" value={value} onChange={e => onChange(e.target.value)}
      className="w-full bg-zinc-50 border border-zinc-200 rounded-xl px-4 py-3 outline-none text-[15px] font-bold text-zinc-900 focus:ring-2 focus:ring-zinc-900/10">
      {MTTO_LOCATIONS.map(place => (
        <option key={place} value={place}>{/^\d/.test(place) ? `Habitación ${place}` : place}</option>
      ))}
    </select>
  );
}
