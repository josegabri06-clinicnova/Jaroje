"use client";

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { checkPinAsync, setRole, clearAllActiveEmployees, type Role } from '@/lib/auth';
import { safeFilesNext } from '@/lib/safe-next';
import { ChevronRight, Delete, Fingerprint, KeyRound, Package, Shield, Sparkles, Wrench, type LucideIcon } from 'lucide-react';
import { startAuthentication } from '@simplewebauthn/browser';
import { sendJson } from '@/lib/send-json';

type Access = Exclude<Role, null>;
type Mode = 'select' | Access;

const ACCESSES: { id: Access; label: string; sub: string; color: string; Icon: LucideIcon; home: string }[] = [
  { id: 'admin', label: 'Administrador', sub: 'Acceso completo', color: 'bg-zinc-900', Icon: Shield, home: '/calendario' },
  { id: 'recepcion', label: 'Recepción', sub: 'Llegadas, salidas y pagos', color: 'bg-blue-600', Icon: KeyRound, home: '/calendario' },
  { id: 'staff_limpieza', label: 'Limpieza', sub: 'Habitaciones por limpiar', color: 'bg-amber-600', Icon: Sparkles, home: '/staff' },
  { id: 'staff_mantenimiento', label: 'Mantenimiento', sub: 'Reparaciones y desperfectos', color: 'bg-rose-600', Icon: Wrench, home: '/staff' },
  { id: 'staff_inventario', label: 'Inventario', sub: 'Almacén y existencias', color: 'bg-emerald-600', Icon: Package, home: '/inventario' },
];

const BUTTON = 'rounded-full px-5 py-4 text-[15px] font-bold flex items-center justify-center gap-2 cursor-pointer active:scale-[0.98] transition-transform disabled:opacity-45';
const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', 'borrar'];

/** Miniatura borrosa de la fachada, para que no haya un hueco mientras llega la foto */
const FACADE_BLUR = 'data:image/webp;base64,UklGRmIAAABXRUJQVlA4IFYAAABQAgCdASoQAAwABABoJbACdAEWZha+WVWxXXAA/u8oY+reh5sFDMgW8GeU97XKzU4zom/lSCS8ImLjlcqDP53A/62mtkSV1yhaMBIBL+TSAtKkwmgAAA==';

export default function LoginPage() {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>('select');
  const access = ACCESSES.find(a => a.id === mode);
  const [pin, setPin] = useState('');
  const [error, setError] = useState(false);
  const [locked, setLocked] = useState(false);
  const [shake, setShake] = useState(false);
  const [loading, setLoading] = useState(false);

  // Estados de recuperación para Admin
  const [showRecoveryInput, setShowRecoveryInput] = useState(false);
  const [recoveryKeyInput, setRecoveryKeyInput] = useState('');
  const [recoveryError, setRecoveryError] = useState('');

  const handleBiometricLogin = async () => {
    setLoading(true);
    setError(false);
    try {
      const resOptions = await fetch('/api/auth/webauthn/login/options');
      const options = await resOptions.json();
      if (!resOptions.ok) {
        throw new Error(options.error || 'Error al obtener opciones de inicio de sesión');
      }

      const assertion = await startAuthentication(options);

      const resVerify = await sendJson('/api/auth/webauthn/login/verify', { authenticationResponse: assertion });
      const verifyResult = await resVerify.json();
      if (!resVerify.ok) {
        throw new Error(verifyResult.error || 'Verificación fallida');
      }

      setRole('admin');
      sessionStorage.removeItem('jaroje_session_pin');
      router.replace('/');
    } catch (err: any) {
      console.error(err);
      alert(`❌ Error al ingresar con biometría: ${err.message}`);
      setLoading(false);
    }
  };

  const handleRecoverySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!recoveryKeyInput.trim()) {
      setRecoveryError('Por favor ingresa la llave de recuperación.');
      return;
    }
    setLoading(true);
    setRecoveryError('');
    try {
      const res = await sendJson('/api/auth/verify-recovery-key', { recoveryKey: recoveryKeyInput.trim() });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Llave incorrecta');
      }

      setRole('admin');
      sessionStorage.removeItem('jaroje_session_pin');
      router.replace('/ajustes?section=seguridad');
    } catch (err: any) {
      console.error(err);
      setRecoveryError(err.message || 'La llave de recuperación es inválida.');
      setLoading(false);
    }
  };

  // Disparar biometría automáticamente cuando se selecciona Administrador
  useEffect(() => {
    if (mode === 'admin' && !showRecoveryInput && !loading) {
      handleBiometricLogin();
    }
  }, [mode, showRecoveryInput]);

  // La redirección "si ya hay sesión" la decide AuthGuard con la cookie del servidor (no con localStorage, que puede ser antigua)

  // El reset de emergencia de PINs (5 toques en el logo) se eliminó: escribía en `settings` desde el navegador
  // sin autenticación. La recuperación del administrador se hace con la llave de recuperación.

  const rejectPin = () => {
    setShake(true);
    setError(true);
    setTimeout(() => { setPin(''); setShake(false); setLoading(false); }, 600);
  };

  const handleDigit = (d: string) => {
    if (!access || pin.length >= 4 || loading) return;
    const next = pin + d;
    setPin(next);
    setError(false);
    setLocked(false);

    if (next.length === 4) {
      setLoading(true);
      setTimeout(async () => {
        try {
          const check = await checkPinAsync(next, access.id);
          if (check !== 'ok') {
            rejectPin();
            setLocked(check === 'locked');
          } else {
            // Quien entra firma de nuevo: no hereda la firma de la persona anterior
            clearAllActiveEmployees();
            setRole(access.id);
            sessionStorage.setItem('jaroje_session_pin', next);
            // Si se llegó desde un enlace a un archivo (DNI, comprobante), se vuelve a él; solo para administrador y recepción
            const fileNext = access.id === 'admin' || access.id === 'recepcion'
              ? safeFilesNext(new URLSearchParams(window.location.search).get('next'))
              : null;
            if (fileNext) window.location.assign(fileNext);
            else router.replace(access.home);
          }
        } catch {
          rejectPin();
        }
      }, 100);
    }
  };

  const handleDelete = () => {
    setPin(p => p.slice(0, -1));
    setError(false);
  };

  const hint = mode === 'admin'
    ? showRecoveryInput ? 'Ingresa tu llave de recuperación' : loading ? 'Comprobando tu identidad…' : 'Entra con tu huella o tu cara'
    : loading ? 'Comprobando PIN…' : 'Introduce tu PIN de acceso';

  return (
    <div className="fixed inset-0 z-[100] flex flex-col overflow-y-auto overscroll-none bg-app select-none">
      {/* La entrada del hotel */}
      <div className={`relative shrink-0 bg-cover bg-center ${access ? 'h-[17dvh] min-h-24' : 'h-[31dvh] min-h-40'}`} style={{ backgroundImage: `url(${FACADE_BLUR})` }}>
        <img src="/fotos/fachada.webp" alt="" fetchPriority="high" className="h-full w-full object-cover" />
        <div className="absolute inset-0 bg-gradient-to-t from-zinc-950/75 via-zinc-950/10 to-zinc-950/20" />
        {!access && (
          <div className="absolute inset-x-0 bottom-9 text-center text-white">
            <p className="font-display text-[33px] leading-none">Condominios Jaroje</p>
            <p className="mt-1.5 text-[13px] font-medium">Santa Cruz Huatulco</p>
          </div>
        )}
      </div>

      <div className="relative -mt-6 flex w-full flex-1 flex-col items-center rounded-t-[28px] bg-app px-6 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
        {!access ? (
          <div className="w-full max-w-sm">
            <p className="py-5 text-center text-[14px] font-medium text-zinc-600">¿Cómo quieres entrar?</p>
            <div className="space-y-2.5">
              {ACCESSES.map(({ id, label, sub, color, Icon }) => (
                <button key={id} type="button" onClick={() => setMode(id)}
                  className="flex w-full items-center gap-4 rounded-2xl border border-zinc-200 bg-white p-3.5 text-left cursor-pointer active:scale-[0.98] transition-transform">
                  <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-white ${color}`}><Icon size={20} /></span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[15px] font-bold text-zinc-900">{label}</span>
                    <span className="block text-[13px] text-zinc-600">{sub}</span>
                  </span>
                  <ChevronRight size={18} className="shrink-0 text-zinc-400" />
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="flex w-full max-w-xs flex-1 flex-col items-center">
            <span className={`-mt-7 flex h-14 w-14 items-center justify-center rounded-full border-4 border-app text-white ${access.color}`}><access.Icon size={22} /></span>
            <h1 className="mt-2 font-display text-[28px] leading-none text-zinc-900">{access.label}</h1>
            <p className="mt-2 text-[14px] font-medium text-zinc-600">{hint}</p>

            {mode === 'admin' ? (
              !showRecoveryInput ? (
                <div className="my-auto flex w-full flex-col items-center gap-5 py-6">
                  <Fingerprint size={76} strokeWidth={1.1} className={`text-brand ${loading ? 'animate-pulse' : ''}`} />
                  <button type="button" onClick={handleBiometricLogin} disabled={loading} className={`${BUTTON} w-full bg-zinc-900 text-white`}>
                    <Fingerprint size={18} /> Entrar
                  </button>
                  <button type="button" onClick={() => { setShowRecoveryInput(true); setRecoveryError(''); }} disabled={loading}
                    className="p-2 text-[13px] font-semibold text-zinc-600 underline underline-offset-4 cursor-pointer">
                    ¿Dispositivo nuevo? Registrar con la llave maestra
                  </button>
                </div>
              ) : (
                <form onSubmit={handleRecoverySubmit} className="my-auto w-full space-y-4 py-6">
                  <label className="block text-[13px] font-semibold text-zinc-600">
                    Llave de recuperación maestra
                    <input
                      type="text"
                      value={recoveryKeyInput}
                      onChange={(e) => {
                        setRecoveryKeyInput(e.target.value.toUpperCase());
                        setRecoveryError('');
                      }}
                      placeholder="JRJ-SEC-XXXX-XXXX-XXXX"
                      className="mt-1.5 w-full rounded-xl border border-zinc-300 bg-white px-3 py-3.5 text-center font-mono text-[15px] font-bold text-zinc-900 outline-none placeholder:text-zinc-400 focus:border-brand focus:ring-2 focus:ring-brand/15"
                      disabled={loading}
                      autoFocus
                    />
                  </label>
                  {recoveryError && <p role="alert" className="text-center text-[13px] font-semibold text-rose-600">{recoveryError}</p>}
                  <div className="flex gap-3">
                    <button type="button" onClick={() => { setShowRecoveryInput(false); setRecoveryError(''); }} disabled={loading} className={`${BUTTON} flex-1 border border-zinc-300 bg-white text-zinc-800`}>
                      Volver
                    </button>
                    <button type="submit" disabled={loading} className={`${BUTTON} flex-1 bg-zinc-900 text-white`}>
                      {loading ? 'Verificando…' : 'Verificar'}
                    </button>
                  </div>
                </form>
              )
            ) : (
              <div className="my-auto flex w-full flex-col items-center py-5">
                <div className={`flex gap-4 ${shake ? 'animate-[shake_400ms_ease-in-out]' : ''}`}>
                  {[0, 1, 2, 3].map(i => (
                    <span key={i} className={`h-4 w-4 rounded-full ${i >= pin.length ? 'border-2 border-zinc-300' : error ? 'bg-rose-600' : access.color}`} />
                  ))}
                </div>
                <p role="alert" className="flex h-9 items-center text-[13px] font-semibold text-rose-600">
                  {error && (locked ? 'Demasiados intentos. Acceso bloqueado temporalmente.' : 'PIN incorrecto')}
                </p>
                <div className="grid w-full grid-cols-3 gap-3">
                  {KEYS.map(key => key === '' ? <span key="hueco" /> : (
                    <button key={key} type="button" disabled={loading} onClick={() => key === 'borrar' ? handleDelete() : handleDigit(key)}
                      aria-label={key === 'borrar' ? 'Borrar' : undefined}
                      className={`flex h-[clamp(48px,8.5dvh,64px)] items-center justify-center rounded-2xl text-[23px] font-semibold text-zinc-900 cursor-pointer active:scale-95 transition-transform disabled:opacity-50 ${
                        key === 'borrar' ? '' : 'border border-zinc-200 bg-white'
                      }`}>
                      {key === 'borrar' ? <Delete size={24} className="text-zinc-600" /> : key}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <button type="button" onClick={() => { setMode('select'); setPin(''); setError(false); setLoading(false); setShowRecoveryInput(false); }}
              className="p-2 text-[14px] font-semibold text-zinc-600 cursor-pointer">
              ← Cambiar de acceso
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
