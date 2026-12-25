import Link from 'next/link';
import { MessageScreen, messageActionClass } from '@/components/MessageScreen';

export default function NotFound() {
  return (
    <MessageScreen title="Esta página no existe" action={<Link href="/" className={messageActionClass}>Ir al inicio</Link>}>
      Puede que el enlace esté incompleto o que la página haya cambiado de sitio.
    </MessageScreen>
  );
}
