import { useState, type FormEvent, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, Edit2, Plus, Trash2 } from 'lucide-react';
import { BottomSheet } from '@/components/ui/BottomSheet';
import { createDbClient } from '@/lib/db-client';
import { hotelToday } from '@/lib/hotel-date';
import { sendJson } from '@/lib/send-json';
import { sortAccounts, type Account } from '@/lib/accounts';

const supabase = createDbClient();

const GROUPS: { value: Account['group_type']; label: string }[] = [
  { value: 'EFECTIVO', label: 'EFECTIVO (Cajas físicas)' },
  { value: 'BANCOS', label: 'BANCOS (Cuentas corrientes)' },
  { value: 'AHORROS', label: 'AHORROS (Fondos guardados)' },
  { value: 'EXTRANJERO', label: 'EXTRANJERO (DLL/EUR)' },
  { value: 'CUENTAS X COBRAR', label: 'CUENTAS X COBRAR (Saldos a favor / Booking)' },
  { value: 'CUENTAS X PAGAR', label: 'CUENTAS X PAGAR (Obligaciones a pagar / Proveedores)' },
  { value: 'COMISIONES', label: 'COMISIONES (Comisiones de OTAs)' },
];

const FIELD = 'w-full bg-zinc-50 border border-zinc-200 rounded-xl px-4 py-3 text-[16px] text-zinc-900 focus:outline-none focus:ring-2 focus:ring-zinc-900/15';
const PRIMARY = 'flex-1 py-3.5 bg-zinc-900 text-white font-bold rounded-xl text-[14px] cursor-pointer flex items-center justify-center gap-1.5 active:scale-[0.98] transition-transform disabled:opacity-45';
const SECONDARY = 'flex-1 py-3.5 bg-zinc-100 text-zinc-700 font-bold rounded-xl text-[14px] cursor-pointer flex items-center justify-center gap-1.5 active:scale-[0.98] transition-transform';
const SMALL = 'w-9 h-9 rounded-lg flex items-center justify-center text-zinc-600 cursor-pointer active:scale-90 transition-transform disabled:opacity-35';

const Field = ({ label, children }: { label: string; children: ReactNode }) => (
  <label className="block">
    <span className="text-[12px] font-semibold text-zinc-500 mb-1.5 block">{label}</span>
    {children}
  </label>
);

/** Alta de una cuenta o caja, con su saldo inicial anotado en Finanzas */
export function NewAccountSheet({ group = 'EFECTIVO', onCreated, onClose }: { group?: Account['group_type']; onCreated: () => void; onClose: () => void }) {
  const [name, setName] = useState('');
  const [groupType, setGroupType] = useState(group);
  const [balance, setBalance] = useState('');
  const [currency, setCurrency] = useState('MXN');
  const [saving, setSaving] = useState(false);

  const create = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    const opening = Number(balance) || 0;
    try {
      const { error } = await supabase.from('accounts').insert([{ name, group_type: groupType, balance: opening, currency }]);
      if (error) throw error;

      if (opening > 0) {
        const { data: created } = await supabase.from('accounts').select('id').eq('name', name).single();
        if (created) {
          await supabase.from('finances').insert([{
            type: 'ingreso',
            amount: opening,
            category: 'Ajuste',
            description: 'Saldo inicial de apertura de la cuenta',
            account_id: created.id,
            payment_method: 'efectivo',
            date: hotelToday()
          }]);
        }
      }
      alert('✅ Cuenta creada con éxito.');
      onCreated();
      onClose();
    } catch (err) {
      console.error(err);
      alert('❌ Error al crear la cuenta: ' + (err as Error).message);
      setSaving(false);
    }
  };

  return (
    <BottomSheet title="Nueva cuenta" subtitle="Caja, banco o cuenta contable" onClose={onClose}>
      <form onSubmit={create} className="space-y-4">
        <Field label="Nombre">
          <input type="text" required placeholder="Ej. Caja Recepción, Dólares…" value={name} onChange={e => setName(e.target.value)} className={FIELD} />
        </Field>
        <Field label="Grupo contable">
          <select value={groupType} onChange={e => setGroupType(e.target.value as Account['group_type'])} className={FIELD}>
            {GROUPS.map(g => <option key={g.value} value={g.value}>{g.label}</option>)}
          </select>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Saldo inicial">
            <input type="number" step="0.01" inputMode="decimal" placeholder="0.00" value={balance} onChange={e => setBalance(e.target.value)} className={FIELD} />
          </Field>
          <Field label="Moneda">
            <select value={currency} onChange={e => setCurrency(e.target.value)} className={FIELD}>
              <option value="MXN">MXN (Pesos)</option>
              <option value="USD">USD (Dólares)</option>
              <option value="EUR">EUR (Euros)</option>
            </select>
          </Field>
        </div>
        <div className="flex gap-3 pt-1">
          <button type="button" onClick={onClose} className={SECONDARY}>Cancelar</button>
          <button type="submit" disabled={saving || !name.trim()} className={PRIMARY}>{saving ? 'Creando…' : 'Crear cuenta'}</button>
        </div>
      </form>
    </BottomSheet>
  );
}

/** Ordenar, renombrar, eliminar y crear cuentas. Lo abren Ajustes y Finanzas. */
export function AccountsManager({ accounts, onChange, onReload, onClose }: {
  accounts: Account[];
  /** La lista ya cambiada, para verla al momento */
  onChange: (accounts: Account[]) => void;
  onReload: () => void;
  onClose: () => void;
}) {
  const [renaming, setRenaming] = useState<string | null>(null);
  const [newName, setNewName] = useState('');
  const [saving, setSaving] = useState(false);
  const [adding, setAdding] = useState(false);
  const sorted = sortAccounts(accounts);

  const move = async (index: number, step: 1 | -1) => {
    const order = [...sorted];
    [order[index], order[index + step]] = [order[index + step], order[index]];
    const updated = accounts.map(a => ({ ...a, sort_index: order.findIndex(item => item.id === a.id) }));
    onChange(updated);
    const results = await Promise.all(updated.map(a => supabase.from('accounts').update({ sort_index: a.sort_index }).eq('id', a.id)));
    const failed = results.find(r => r.error);
    if (failed) console.error('Error al guardar el nuevo orden de las cuentas:', failed.error);
  };

  const rename = async (acc: Account) => {
    const clean = newName.trim();
    if (!clean) return alert('El nombre no puede estar vacío.');
    if (accounts.some(a => a.id !== acc.id && a.name.trim().toUpperCase() === clean.toUpperCase())) return alert(`Ya existe una cuenta con el nombre "${clean}".`);

    setSaving(true);
    const { error } = await supabase.from('accounts').update({ name: clean }).eq('id', acc.id);
    setSaving(false);
    if (error) {
      console.error(error);
      return alert('No se pudo renombrar la cuenta. Inténtalo de nuevo.');
    }
    onChange(accounts.map(a => (a.id === acc.id ? { ...a, name: clean } : a)));
    setRenaming(null);
    sendJson('/api/employee-logs', {
      employee_num: '999',
      employee_name: 'Administrador',
      department: 'recepcion',
      module: 'finanzas',
      action: 'renombrar_cuenta',
      details: JSON.stringify({
        text: `Cuenta "${acc.name}" - Renombró cuenta a "${clean}".`,
        account: { oldName: acc.name, newName: clean }
      })
    }).catch(e => console.error('Error al registrar auditoría:', e));
  };

  const remove = async (acc: Account) => {
    const question = acc.balance !== 0
      ? `⚠️ Esta cuenta tiene un saldo activo de $${Math.round(acc.balance).toLocaleString('es-MX')} ${acc.currency}. Si la eliminas, perderás este saldo en el total general. ¿Deseas continuar?`
      : `¿Seguro que deseas eliminar la cuenta "${acc.name}"?`;
    if (!confirm(question)) return;
    try {
      // Los movimientos se conservan, sin cuenta, para que los reportes globales sigan cuadrando
      await supabase.from('finances').update({ account_id: null }).eq('account_id', acc.id);
      const { error } = await supabase.from('accounts').delete().eq('id', acc.id);
      if (error) throw error;
      alert('✅ Cuenta eliminada con éxito.');
      onReload();
    } catch (err) {
      console.error(err);
      alert('❌ Error al eliminar la cuenta: ' + (err as Error).message);
    }
  };

  if (adding) return <NewAccountSheet onCreated={onReload} onClose={() => setAdding(false)} />;

  return (
    <BottomSheet title="Cuentas" subtitle="Ordena, renombra o elimina" onClose={onClose} className="space-y-4">
      <ul className="divide-y divide-zinc-100">
        {sorted.map((acc, index) => (
          <li key={acc.id} className="flex items-center gap-2 py-2">
            {renaming === acc.id ? (
              <form onSubmit={e => { e.preventDefault(); rename(acc); }} className="flex flex-1 items-center gap-2 min-w-0">
                <input autoFocus aria-label="Nuevo nombre" value={newName} onChange={e => setNewName(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Escape') setRenaming(null); }}
                  className="flex-1 min-w-0 bg-zinc-50 border border-zinc-300 rounded-lg px-3 py-2 text-[16px] font-semibold text-zinc-900 outline-none focus:border-zinc-900" />
                <button type="submit" disabled={saving} className="px-3 py-2.5 bg-zinc-900 text-white rounded-lg text-[12.5px] font-bold cursor-pointer disabled:opacity-45">Guardar</button>
                <button type="button" onClick={() => setRenaming(null)} className="px-2 py-2.5 text-zinc-500 text-[12.5px] font-bold cursor-pointer">Cancelar</button>
              </form>
            ) : (
              <>
                <div className="flex-1 min-w-0">
                  <p className="font-bold text-zinc-900 text-[14px] truncate">{acc.name}</p>
                  <p className="text-[11px] font-medium text-zinc-500">{acc.group_type}</p>
                </div>
                <button type="button" aria-label={`Subir ${acc.name}`} disabled={index === 0} onClick={() => move(index, -1)} className={SMALL}><ArrowUp size={15} /></button>
                <button type="button" aria-label={`Bajar ${acc.name}`} disabled={index === sorted.length - 1} onClick={() => move(index, 1)} className={SMALL}><ArrowDown size={15} /></button>
                <button type="button" aria-label={`Renombrar ${acc.name}`} onClick={() => { setRenaming(acc.id); setNewName(acc.name); }} className={SMALL}><Edit2 size={14} /></button>
                <button type="button" aria-label={`Eliminar ${acc.name}`} onClick={() => remove(acc)} className={`${SMALL} hover:text-rose-600`}><Trash2 size={14} /></button>
              </>
            )}
          </li>
        ))}
      </ul>
      <div className="flex gap-3">
        <button type="button" onClick={() => setAdding(true)} className={SECONDARY}><Plus size={15} /> Nueva cuenta</button>
        <button type="button" onClick={onClose} className={PRIMARY}>Listo</button>
      </div>
    </BottomSheet>
  );
}
