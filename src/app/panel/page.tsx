"use client";

import { useEffect, useState, useMemo, useRef, type ReactNode } from 'react';
import {
  BedDouble, BarChart3,
  MessageCircle, RefreshCw, AlertCircle,
  Wallet, Package, Plus, Clock, CheckCircle2, Wrench, Home, PieChart, AlertTriangle, Check, LogIn, LogOut,
  History, Tag, Users, type LucideIcon
} from 'lucide-react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { format } from 'date-fns';
import { es } from 'date-fns/locale';
import { createDbClient } from '@/lib/db-client';
import { CHANNEL_COLLECT_OTAS } from '@/lib/channels';
import { ChannelPill } from '@/components/ui/ChannelPill';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { Pill } from '@/components/ui/Pill';
import { StatTile } from '@/components/ui/StatTile';
import { AlertCard } from '@/components/ui/AlertCard';
import { Avatar } from '@/components/ui/Avatar';
import { Card } from '@/components/ui/Card';
import { RoomBoard } from '@/components/rooms/RoomBoard';
import { RoomStatusSheet } from '@/components/rooms/RoomStatusSheet';
import { KpiSheet, type KpiType } from '@/components/rooms/KpiSheet';
import { useRoomsToday } from '@/components/rooms/useRoomsToday';
import { RECEPTION_WA_GROUP_URL, copyToClipboard, openWhatsAppUrl } from '@/lib/checkin-summary';
import { buildDailyReport } from '@/lib/daily-report';
import { getLocalDateStr } from '@/lib/hotel-date';
import { getDayMovements } from '@/lib/llegadas-pendientes';
import { getUnitDisplay } from '@/lib/rooms';
import { ROOM_KPIS, matchesRoomNumber } from '@/lib/rooms-today';
import { keepIfEqual } from '@/lib/keep-if-equal';
import { saveRoomStatus } from '@/lib/room-status-client';

// Base de datos a través de la pasarela del servidor (/api/db): requiere sesión y no usa la clave pública de Supabase
const supabase = createDbClient();


/** Acceso a una sección desde el panel */
function ToolCard({ href, icon: Icon, title, detail }: { href: string; icon: LucideIcon; title: string; detail: ReactNode }) {
  return (
    <Link href={href} className="bg-white border border-zinc-200/80 p-3.5 rounded-2xl shadow-sm flex flex-col gap-3 hover:border-zinc-300 active:scale-[0.98] transition-transform">
      <span className="w-9 h-9 rounded-xl bg-indigo-50 text-brand flex items-center justify-center"><Icon size={18} strokeWidth={2.2} /></span>
      <span>
        <span className="block text-[14px] font-bold text-zinc-900 leading-tight">{title}</span>
        <span className="block text-[11px] font-medium text-zinc-500 mt-0.5">{detail}</span>
      </span>
    </Link>
  );
}

export default function AdminDashboard() {
  const router = useRouter();
  const [reservas, setReservas] = useState<any[]>([]);
  const [roomStatuses, setRoomStatuses] = useState<any[]>([]);
  const [tasks, setTasks] = useState<any[]>([]);
  // Artículos del almacén en el mínimo o por debajo (aviso de "Stock bajo")
  const [lowStock, setLowStock] = useState<{ item_name: string; stock: number }[]>([]);
  const [seasonRanges, setSeasonRanges] = useState<any[]>([]);
  const [tempDiscounts, setTempDiscounts] = useState<any[]>([]);
  const [beds24Prices, setBeds24Prices] = useState<any>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [tokenError, setTokenError] = useState<false | 'TOKEN_EXPIRED' | 'REFRESH_TOKEN_EXPIRED'>(false);
  const [newRefreshToken, setNewRefreshToken] = useState('');
  const [savingToken, setSavingToken] = useState(false);
  const [hoy, setHoy] = useState('');
  const [todayStr, setTodayStr] = useState('');

  const [selectedRoomNum, setSelectedRoomNum] = useState<string | null>(null);
  const [statusUpdating, setStatusUpdating] = useState(false);
  const [kpiModalType, setKpiModalType] = useState<KpiType | null>(null);
  const [toastMsg, setToastMsg] = useState('');

  const fetchAll = async (silent = false, bypassCache = false) => {
    window.dispatchEvent(new Event('refresh-start'));
    if (!silent) {
      setIsLoading(true);
      setTokenError(false);
    }
    try {
      const [resRes, roomsRes, tasksRes, chkRes, seasonRes, discountsRes, pricesRes, stockRes] = await Promise.all([
        fetch(`/api/reservas?bypassCache=${bypassCache ? 'true' : 'false'}&t=` + Date.now()).catch(() => null),
        fetch('/api/room-status?t=' + Date.now()).catch(() => null),
        fetch('/api/tasks?t=' + Date.now()).catch(() => null),
        // La base entrega como mucho 1000 filas: las más recientes primero
        supabase.from('checkins').select('*').order('created_at', { ascending: false }),
        supabase.from('settings').select('value').eq('key', 'season_ranges').maybeSingle(),
        supabase.from('settings').select('value').eq('key', 'temp_discounts').maybeSingle(),
        fetch('/api/beds24-prices?t=' + Date.now()).catch(() => null),
        supabase.from('inventory').select('item_name, stock, min_stock')
      ]);

      if (Array.isArray(stockRes?.data)) {
        setLowStock(keepIfEqual(stockRes.data
          .filter((i: { stock: unknown; min_stock: unknown }) => Number(i.stock) <= Number(i.min_stock))
          .map((i: { item_name: unknown; stock: unknown }) => ({ item_name: String(i.item_name), stock: Number(i.stock) || 0 }))
          .sort((a: { stock: number }, b: { stock: number }) => a.stock - b.stock)));
      }

      if (seasonRes?.data?.value) {
        setSeasonRanges(keepIfEqual(typeof seasonRes.data.value === 'string' ? JSON.parse(seasonRes.data.value) : seasonRes.data.value));
      }
      if (discountsRes?.data?.value) {
        setTempDiscounts(keepIfEqual(typeof discountsRes.data.value === 'string' ? JSON.parse(discountsRes.data.value) : discountsRes.data.value));
      }
      if (pricesRes) {
        try {
          const jsonPrices = await pricesRes.json();
          setBeds24Prices(keepIfEqual(jsonPrices));
        } catch (e) {
          console.warn("Error parsing beds24-prices:", e);
        }
      }

      let checkinMap: Record<string, any> = {};
      if (chkRes && chkRes.data) {
        chkRes.data.forEach((c: any) => {
          if (c.reservation_id) {
            checkinMap[String(c.reservation_id).toLowerCase().trim()] = c;
          }
        });
      }

      if (resRes) {
        const resJson = await resRes.json();
        if (resJson.error === 'REFRESH_TOKEN_EXPIRED') {
          setTokenError('REFRESH_TOKEN_EXPIRED');
        } else if (resJson.error === 'TOKEN_EXPIRED') {
          setTokenError('TOKEN_EXPIRED');
        } else if (resJson.success) {
          const sorted = resJson.data.sort((a: any, b: any) =>
            new Date(a.check_in).getTime() - new Date(b.check_in).getTime()
          );
          setTokenError(false);
          setReservas(keepIfEqual(
            sorted.map((res: any) => {
              const resIdStr = String(res.id).toLowerCase().trim();
              return {
                ...res,
                room: res.room_name || res.room || 'Sin asignar',
                checked_in: checkinMap[resIdStr]?.status === 'checked_in',
                checked_out: checkinMap[resIdStr]?.status === 'checked_out',
                dni_image: checkinMap[resIdStr]?.document_url
              };
            })
          ));
        }
      }

      if (roomsRes) {
        const roomsJson = await roomsRes.json();
        if (roomsJson.success) setRoomStatuses(keepIfEqual(roomsJson.data || []));
      }

      if (tasksRes) {
        const tasksJson = await tasksRes.json();
        if (tasksJson.success) {
          const rawTasks = tasksJson.data || [];
          const maintenanceTasks = rawTasks.filter((t: any) => {
            const desc = (t.description || '').toLowerCase();
            const isClean = t.type === 'limpieza' ||
              desc.includes('check-out completado') ||
              desc.includes('lista para limpieza') ||
              desc.includes('servicio de limpieza') ||
              desc.includes('limpieza programada');
            return !isClean;
          });
          setTasks(keepIfEqual(maintenanceTasks));
        }
      }
    } catch (e) {
      console.error(e);
    } finally {
      if (!silent) setIsLoading(false);
      window.dispatchEvent(new Event('refresh-end'));
    }
  };

  const handleUpdateRoomStatus = async (status: string) => {
    if (!selectedRoom) return;
    const { room, dbStatus: previous } = selectedRoom;
    setStatusUpdating(true);
    try {
      await saveRoomStatus({
        room, status, previous, by: 'Administrador', module: 'recepcion',
        employee: { employee_num: 'ADMIN', full_name: 'Administrador', department: 'recepcion' },
        detail: `Habitación ${room} - Cambió el estado a '${status}' desde el Dashboard de Administración.`
      });
      const roomsJson = await fetch('/api/room-status?t=' + Date.now()).then(res => res.json());
      if (roomsJson.success) setRoomStatuses(keepIfEqual(roomsJson.data || []));
      setSelectedRoomNum(null);
    } catch (err) {
      console.error(err);
      alert('No se pudo cambiar el estado de la habitación: ' + (err as Error).message);
    } finally {
      setStatusUpdating(false);
    }
  };

  const handleCopyDailyReport = async () => {
    if (reservas.length === 0) {
      alert("No hay datos de reservaciones cargados para generar el reporte.");
      return;
    }
    await copyToClipboard(buildDailyReport({ reservas, todayStr, seasonRanges, tempDiscounts, beds24Prices }));
    setToastMsg('Reporte copiado. Abriendo WhatsApp…');
    setTimeout(() => setToastMsg(''), 4000);
    openWhatsAppUrl(RECEPTION_WA_GROUP_URL);
  };

  const fetchAllRef = useRef(fetchAll);
  fetchAllRef.current = fetchAll;

  useEffect(() => {
    const today = getLocalDateStr();
    setTodayStr(today);
    setHoy(format(new Date(), "EEEE, d MMM", { locale: es }));
    fetchAll(false);
    const interval = setInterval(() => {
      if (document.visibilityState === 'visible') {
        fetchAll(true);
      }
    }, 45000);

    const handleRefresh = () => {
      fetchAllRef.current(false, true);
    };
    window.addEventListener('refresh-data', handleRefresh);

    return () => {
      clearInterval(interval);
      window.removeEventListener('refresh-data', handleRefresh);
    };
  }, []);

  const { arrivals, departures, inHouse, pendingArrivals, pendingDepartures } = useMemo(
    () => getDayMovements(reservas, todayStr), [reservas, todayStr]);
  const rooms = useRoomsToday(reservas, roomStatuses, todayStr);
  const selectedRoom = rooms.find(r => r.room === selectedRoomNum);

  // Unidades de Beds24 (las locales 500-507 y 601-607 no cuentan para disponibles ni ocupación)
  const sellableRooms = rooms.filter(r => r.sellable);
  const occupiedTonight = sellableRooms.filter(r => r.takenTonight).length;
  const occupancyPct = Math.round((occupiedTonight / Math.max(1, sellableRooms.length)) * 100);

  const cleaningTotal = rooms.filter(r => !['disponible', 'ocupada'].includes(r.operStatus)).length;
  const cleaningReady = rooms.filter(ROOM_KPIS.terminada).length;
  const activeIncidents = tasks.filter(t => t.status === 'pendiente' || t.status === 'nuevo' || t.status === 'en_proceso');
  const solvedToday = tasks.filter(t => t.status === 'resuelta' && t.resolved_at && getLocalDateStr(new Date(t.resolved_at)) === todayStr).length;

  return (
    <div className="space-y-6 pb-28 bg-app min-h-screen">

      {/* ── CABECERA ── */}
      <SectionHeader
        title="Resumen Diario"
        subtitle={<span className="capitalize">{hoy}</span>}
        right={<Pill tone="blue" icon={<RefreshCw size={11} strokeWidth={2.5} />}>Beds24 en vivo</Pill>}
      />

      {/* Token error banner */}
      {tokenError && (
        <div className={`border rounded-2xl p-4 space-y-3 ${tokenError === 'REFRESH_TOKEN_EXPIRED'
          ? 'bg-rose-50 border-rose-200'
          : 'bg-amber-50 border-amber-200'
          }`}>
          <div className="flex items-start gap-3">
            <AlertCircle size={16} className={`shrink-0 mt-0.5 ${tokenError === 'REFRESH_TOKEN_EXPIRED' ? 'text-rose-600' : 'text-amber-600'}`} />
            <div className="flex-1">
              {tokenError === 'REFRESH_TOKEN_EXPIRED' ? (
                <>
                  <p className="text-[13px] font-bold text-rose-800">Refresh token de Beds24 caducado</p>
                  <p className="text-[11px] text-rose-700 mt-1">
                    El token de renovación automática ha expirado. Necesitas generar uno nuevo en Beds24:
                  </p>
                  <ol className="text-[11px] text-rose-700 mt-1.5 space-y-0.5 list-decimal list-inside">
                    <li>Ve a <strong>Beds24 → Marketplace → API</strong></li>
                    <li>Genera un nuevo <strong>Refresh Token</strong></li>
                    <li>Pégalo aquí abajo y guarda</li>
                  </ol>
                </>
              ) : (
                <>
                  <p className="text-[13px] font-bold text-amber-800">Token Beds24 caducado</p>
                  <p className="text-[11px] text-amber-700 mt-0.5">Intentando renovar automáticamente...</p>
                </>
              )}
            </div>
            {tokenError === 'TOKEN_EXPIRED' && (
              <button
                onClick={async () => {
                  try {
                    const res = await fetch('/api/beds24-auth/refresh', { method: 'POST' });
                    const json = await res.json();
                    if (json.success) {
                      setTokenError(false);
                      fetchAll();
                    } else if (json.error === 'REFRESH_TOKEN_EXPIRED' || json.error?.includes('REFRESH')) {
                      setTokenError('REFRESH_TOKEN_EXPIRED');
                    } else {
                      alert('Error al intentar renovar el token: ' + (json.error || 'Error desconocido') + '\n\nPor favor intenta de nuevo.');
                    }
                  } catch (e: any) {
                    alert('Error de red al intentar renovar el token:\n' + (e.message || 'Error de conexión') + '\n\nPor favor intenta de nuevo.');
                  }
                }}
                className="px-3 py-1.5 bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-extrabold rounded-xl shrink-0 cursor-pointer transition-colors"
              >
                Reintentar
              </button>
            )}
          </div>

          {/* Campo para pegar nuevo refresh token */}
          {tokenError === 'REFRESH_TOKEN_EXPIRED' && (
            <div className="space-y-2">
              <input
                type="text"
                placeholder="Pega aquí el nuevo Refresh Token de Beds24..."
                value={newRefreshToken}
                onChange={e => setNewRefreshToken(e.target.value)}
                className="w-full px-3 py-2.5 text-[12px] font-mono border border-rose-200 bg-white rounded-xl outline-none focus:border-rose-400 focus:ring-2 focus:ring-rose-100 placeholder:text-zinc-300"
              />
              <button
                disabled={!newRefreshToken.trim() || savingToken}
                onClick={async () => {
                  let pin = (typeof window !== 'undefined' ? sessionStorage.getItem('jaroje_session_pin') : '') || '';
                  if (!pin) {
                    const entered = prompt('Por seguridad, ingresa el PIN de Administrador para actualizar el token de Beds24:');
                    if (!entered) return;
                    pin = entered.trim();
                  }

                  setSavingToken(true);
                  try {
                    const res = await fetch('/api/beds24-auth/update-token', {
                      method: 'POST',
                      headers: {
                        'Content-Type': 'application/json',
                        'x-admin-pin': pin
                      },
                      body: JSON.stringify({
                        refreshToken: newRefreshToken.trim(),
                        admin_pin: pin
                      }),
                    });
                    const json = await res.json();
                    if (json.success) {
                      setTokenError(false);
                      setNewRefreshToken('');
                      fetchAll();
                    } else {
                      alert('Error al guardar el token:\n' + json.error);
                    }
                  } catch (e) {
                    alert('Error de red al guardar el token.');
                  } finally {
                    setSavingToken(false);
                  }
                }}
                className="w-full py-2.5 bg-rose-600 hover:bg-rose-700 disabled:opacity-40 text-white text-[12px] font-extrabold rounded-xl cursor-pointer disabled:cursor-not-allowed transition-colors"
              >
                {savingToken ? 'Guardando...' : 'Guardar nuevo token y reconectar'}
              </button>
            </div>
          )}
        </div>
      )}

      {/* ── CIFRAS DEL DÍA ── */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5">
        <StatTile label="Llegan hoy" value={arrivals.length} tone="blue" icon={<BedDouble size={14} />} onClick={() => setKpiModalType('llegan')} />
        <StatTile label="Salen hoy" value={departures.length} tone="amber" icon={<Clock size={14} />} onClick={() => setKpiModalType('salen')} />
        <StatTile label="En casa" value={inHouse.length} tone="teal" icon={<Home size={14} />} onClick={() => setKpiModalType('encasa')} />
        <StatTile label="Ocupación" value={`${occupancyPct}%`} tone="violet" icon={<PieChart size={14} />} hint={`${occupiedTonight} de ${sellableRooms.length} esta noche`} onClick={() => setKpiModalType('disponibles')} />
      </div>

      {/* ── AVISOS: stock bajo, incidencias y limpieza ── */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
        <AlertCard
          tone={lowStock.length > 0 ? 'rose' : 'emerald'}
          icon={lowStock.length > 0 ? <AlertTriangle size={15} /> : <Check size={15} strokeWidth={3} />}
          title={lowStock.length > 0 ? 'Stock bajo' : 'Stock en orden'}
          onClick={() => router.push('/inventario')}
        >
          {lowStock.length > 0
            ? lowStock.slice(0, 2).map(i => `${i.item_name} · ${i.stock} uds`).join(' · ') + (lowStock.length > 2 ? ` · +${lowStock.length - 2}` : '')
            : 'Ningún artículo bajo el mínimo'}
        </AlertCard>
        <AlertCard
          tone={activeIncidents.length > 0 ? 'amber' : 'emerald'}
          icon={activeIncidents.length > 0 ? <Wrench size={15} /> : <Check size={15} strokeWidth={3} />}
          title={activeIncidents.length > 0 ? `${activeIncidents.length} incidencia${activeIncidents.length !== 1 ? 's' : ''}` : 'Sin incidencias'}
          onClick={() => router.push('/mantenimiento')}
        >
          {activeIncidents.length > 0
            ? activeIncidents.slice(0, 2).map(t => `${t.room ? t.room + ' ' : ''}${String(t.description || '').replace(/^\[PROGRAMADO\]\s*/, '').slice(0, 28)}`).join(' · ')
            : 'Mantenimiento al día'}
        </AlertCard>
        <AlertCard tone="emerald" icon={<Check size={15} strokeWidth={3} />} title="Limpieza" onClick={() => setKpiModalType('terminada')}>
          {cleaningTotal > 0 ? `${cleaningReady} de ${cleaningTotal} listas` : 'Sin limpiezas pendientes'}
        </AlertCard>
      </div>

      {/* ── 2. LLEGADAS PENDIENTES DE CHECK-IN ── */}
      <Card padded={false} className="overflow-hidden">
        <div className="flex items-center justify-between px-4 pt-4 pb-2">
          <h3 className="text-[15px] font-bold text-zinc-900">Llegan hoy</h3>
          <Pill tone="blue">{pendingArrivals.length} pendiente{pendingArrivals.length !== 1 ? 's' : ''}</Pill>
        </div>
        {isLoading ? (
          <div className="p-8 flex justify-center">
            <div className="w-5 h-5 border-2 border-zinc-200 border-t-zinc-600 rounded-full animate-spin" />
          </div>
        ) : pendingArrivals.length === 0 ? (
          <div className="px-4 pb-6 pt-2 text-center text-zinc-400 text-[13px] font-medium">No hay check-ins pendientes.</div>
        ) : (
          <div className="divide-y divide-zinc-100 px-4 pb-1">
            {pendingArrivals.map(r => {
              const paxTotal = (r.num_adult || 1) + (r.num_child || 0);
              const unit = getUnitDisplay(r.room || r.room_name || '');
              const isOTA = CHANNEL_COLLECT_OTAS.some(c => (r.channel || '').toLowerCase().includes(c));
              const balanceVal = isOTA ? 0 : Math.max(0, Number(r.price_estimate || r.price || 0) - Number(r.deposit || 0));
              return (
                <div key={r.id} onClick={() => router.push(`/reservas?id=${r.id}`)} className="flex items-center gap-3 py-3 cursor-pointer">
                  <Avatar name={r.guest_name} />
                  <div className="min-w-0 flex-1">
                    <p className="text-[14px] font-bold text-zinc-900 leading-snug break-words">{r.guest_name}</p>
                    <p className="text-[12px] text-zinc-500 font-medium">
                      Unidad {unit} · {r.nights || 1} noche{(r.nights || 1) !== 1 ? 's' : ''} · {paxTotal} pax
                    </p>
                    {/* En su propia línea: en el móvil nunca debe quedar cortado */}
                    {balanceVal > 0 && <p className="text-[12.5px] text-rose-600 font-bold">Debe ${balanceVal.toLocaleString('es-MX')}</p>}
                  </div>
                  <div className="flex flex-col items-end gap-1.5 shrink-0">
                    <ChannelPill channel={r.channel} />
                    {r.checked_in ? (
                      <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700"><CheckCircle2 size={12} /> En casa</span>
                    ) : (
                      <button
                        onClick={(e) => { e.stopPropagation(); router.push(`/recepcion?checkin=${r.id}`); }}
                        className="inline-flex items-center gap-1 bg-blue-600 hover:bg-blue-700 text-white font-bold text-[11px] py-1 px-2.5 rounded-lg active:scale-95 transition cursor-pointer"
                      >
                        <LogIn size={11} strokeWidth={2.5} /> Check-in
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {/* ── 3. SALIDAS PENDIENTES ── */}
      <Card padded={false} className="overflow-hidden">
        <div className="flex items-center justify-between px-4 pt-4 pb-2">
          <h3 className="text-[15px] font-bold text-zinc-900">Salen hoy</h3>
          <Pill tone="amber">{pendingDepartures.length} pendiente{pendingDepartures.length !== 1 ? 's' : ''}</Pill>
        </div>
        {isLoading ? (
          <div className="p-8 flex justify-center">
            <div className="w-5 h-5 border-2 border-zinc-200 border-t-zinc-600 rounded-full animate-spin" />
          </div>
        ) : pendingDepartures.length === 0 ? (
          <div className="px-4 pb-6 pt-2 text-center text-zinc-400 text-[13px] font-medium">No hay salidas pendientes para hoy.</div>
        ) : (
          <div className="divide-y divide-zinc-100 px-4 pb-1">
            {pendingDepartures.map(r => {
              const unit = getUnitDisplay(r.room || r.room_name || '');
              const lateDays = r.check_out < todayStr;
              return (
                <div key={r.id} onClick={() => router.push(`/reservas?id=${r.id}`)} className="flex items-center gap-3 py-3 cursor-pointer">
                  <Avatar name={r.guest_name} />
                  <div className="min-w-0 flex-1">
                    <p className="text-[14px] font-bold text-zinc-900 leading-snug break-words">{r.guest_name}</p>
                    <p className="text-[12px] text-zinc-500 font-medium">
                      Unidad {unit} · {r.nights || 1} noche{(r.nights || 1) !== 1 ? 's' : ''}
                    </p>
                    {lateDays && <p className="text-[12.5px] text-rose-600 font-bold">Salida del {r.check_out}</p>}
                  </div>
                  <div className="flex flex-col items-end gap-1.5 shrink-0">
                    <ChannelPill channel={r.channel} />
                    {r.checked_out ? (
                      <span className="text-[11px] font-bold text-zinc-400">Completado ✓</span>
                    ) : (
                      <button
                        onClick={(e) => { e.stopPropagation(); router.push(`/recepcion?checkout=${r.id}`); }}
                        className="inline-flex items-center gap-1 bg-amber-500 hover:bg-amber-600 text-white font-bold text-[11px] py-1 px-2.5 rounded-lg active:scale-95 transition cursor-pointer"
                      >
                        <LogOut size={11} strokeWidth={2.5} /> Dar salida
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {/* ── 4. ACCIONES RÁPIDAS ───────────────────────────────────────── */}
      <div>
        <h3 className="text-[15px] font-bold text-zinc-900 mb-2.5">Acciones rápidas</h3>
        <div className="grid grid-cols-3 gap-2">
          <Link href="/nueva"
            className="bg-zinc-900 hover:bg-black text-white rounded-2xl p-4 flex flex-col items-center gap-2 text-center active:scale-[0.97] transition-all shadow-sm">
            <Plus size={20} strokeWidth={2.5} />
            <span className="text-[12px] font-bold leading-tight">Nueva reserva</span>
          </Link>
          <button
            onClick={handleCopyDailyReport}
            className="bg-white border border-zinc-200 rounded-2xl p-4 flex flex-col items-center gap-2 text-center hover:bg-zinc-50 hover:border-emerald-200 active:scale-[0.97] transition-all shadow-sm group cursor-pointer outline-none"
          >
            <MessageCircle size={20} className="text-emerald-600 group-hover:scale-110 transition-transform" strokeWidth={2.5} />
            <span className="text-[12px] font-bold text-zinc-800 leading-tight">Resumen diario</span>
          </button>
          <Link href="/mantenimiento?action=new_task"
            className="bg-white border border-zinc-200 rounded-2xl p-4 flex flex-col items-center gap-2 text-center hover:bg-rose-50/50 active:scale-[0.97] transition-all shadow-sm group">
            <Wrench size={20} className="text-rose-500 group-hover:scale-110 transition-transform" strokeWidth={2.5} />
            <span className="text-[12px] font-bold text-zinc-800 leading-tight">Reportar incidencia</span>
          </Link>
        </div>
      </div>

      {/* ── 5. HERRAMIENTAS ───────────────────────────────────────────── */}
      <div>
        <h3 className="text-[15px] font-bold text-zinc-900 mb-2.5">Herramientas</h3>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <ToolCard href="/finanzas" icon={Wallet} title="Finanzas" detail="Saldos y contabilidad" />
          <ToolCard href="/mantenimiento" icon={Wrench} title="Mantenimiento" detail={<><b className="text-rose-600">{activeIncidents.length} activas</b> · {solvedToday} hechas hoy</>} />
          <ToolCard href="/inventario" icon={Package} title="Inventario" detail="Almacén y existencias" />
          <ToolCard href="/asistencia" icon={Clock} title="Asistencia" detail="Entradas y horas" />
          <ToolCard href="/analytics" icon={BarChart3} title="Analytics" detail="Ingresos y ocupación" />
          <ToolCard href="/precios" icon={Tag} title="Tarifas" detail="Precios y descuentos" />
          <ToolCard href="/equipo" icon={Users} title="Equipo" detail="Nóminas" />
          <ToolCard href="/historial" icon={History} title="Historial" detail="Qué hizo cada empleado" />
        </div>
      </div>

      {/* ── 6. HABITACIONES DISPONIBLES / LIMPIAS ──────────────────────── */}
      <div>
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-[15px] font-bold text-zinc-900 flex items-center gap-2">
            <BedDouble size={16} className="text-blue-500" />
            Habitaciones
          </h3>
          <Link href="/recepcion" className="text-[11px] font-bold text-blue-600 hover:underline">Ir a Recepción →</Link>
        </div>

        <Card>
          <RoomBoard rooms={rooms} onKpi={setKpiModalType} onRoom={r => setSelectedRoomNum(r.room)} />
        </Card>
      </div>


      {selectedRoom && (
        <RoomStatusSheet
          room={selectedRoom}
          viewer="admin"
          busy={statusUpdating}
          stay={reservas.find(r => r.check_in <= todayStr && r.check_out > todayStr && !r.checked_out && r.status !== 'cancelled' && matchesRoomNumber(r, selectedRoom.room))}
          onSetStatus={handleUpdateRoomStatus}
          onReport={() => router.push(`/mantenimiento?action=new_task&room=${selectedRoom.room}`)}
          onClose={() => setSelectedRoomNum(null)}
        />
      )}

      {kpiModalType && (
        <KpiSheet
          type={kpiModalType}
          rooms={rooms}
          guests={{ encasa: inHouse, llegan: arrivals, salen: departures }}
          todayStr={todayStr}
          showWhatsApp
          onClose={() => setKpiModalType(null)}
          onRoom={r => { setKpiModalType(null); setSelectedRoomNum(r.room); }}
          onGuest={r => router.push(`/reservas?id=${r.id}`)}
        />
      )}

      {/* Floating Toast Notification */}
      {toastMsg && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-[10000] bg-zinc-900/95 text-white text-[13px] font-bold py-3.5 px-6 rounded-2xl shadow-2xl border border-zinc-800 flex items-center gap-2.5 animate-in fade-in slide-in-from-bottom-4 duration-300">
          <CheckCircle2 size={16} className="text-emerald-500 shrink-0" />
          <span>{toastMsg}</span>
        </div>
      )}

    </div>
  );
}
