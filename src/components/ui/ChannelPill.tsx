import { CHANNEL_STYLES, channelKey, channelLabel } from '@/lib/channels';
import { cx } from './tones';

/** Insignia del canal de una reserva (Booking, Airbnb, Expedia, Directo…) con los colores de marca */
export function ChannelPill({ channel, className }: { channel: string | null | undefined; className?: string }) {
  return (
    <span className={cx('inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-bold whitespace-nowrap', CHANNEL_STYLES[channelKey(channel)].pill, className)}>
      {channelLabel(channel)}
    </span>
  );
}
