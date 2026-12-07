"use client";

import { useState, useEffect } from 'react';
import { createDbClient } from '@/lib/db-client';
import { Package, Search, Plus, Minus, AlertTriangle, Edit2, Trash2, X, History, Settings, Download, ArrowUp, ArrowDown, Eye, Share2 } from 'lucide-react';
import { ProgressBar } from '@/components/ui/ProgressBar';
import { getActiveEmployee, verifyAdminPin, getRole } from '@/lib/auth';
import { hotelToday } from '@/lib/hotel-date';

// Base de datos a través de la pasarela del servidor (/api/db): requiere sesión y no usa la clave pública de Supabase
const supabase = createDbClient();

// Clave para comparar categorías sin importar mayúsculas: la base de datos guarda 'limpieza' y la lista de la pantalla 'Limpieza'.
// 'otro' (valor que permite la restricción actual de la base) y 'Otros' son la misma categoría.
const CATEGORIES_DB_KEY = 'inventory_categories';
const CATEGORIES_LOCAL_KEY = 'jaroje_inventory_categories';
const DEFAULT_CATEGORIES = ['Blancos', 'Amenidades', 'Limpieza', 'Bebidas', 'Alimentos', 'Otros'];

const categoryKey = (c: string | null | undefined) => {
  const k = String(c || '').trim().toLowerCase();
  return k === 'otro' ? 'otros' : k;
};

const normalizeText = (text: string) => 
  (text || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();


type InventoryItem = {
  id: string;
  item_name: string;
  category: string;
  stock: number;
  min_stock: number;
};

export default function InventarioPage() {
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [updatingId, setUpdatingId] = useState<string | null>(null);

  // CRUD States
  const [isAdding, setIsAdding] = useState(false);
  const [editingItem, setEditingItem] = useState<InventoryItem | null>(null);
  
  // Form States
  const [formName, setFormName] = useState('');
  const [formCategory, setFormCategory] = useState('');
  const [formStock, setFormStock] = useState('0');
  const [formMinStock, setFormMinStock] = useState('10');
  const [isSubmitting, setIsSubmitting] = useState(false);

  // New SaaS Custom states
  const [onlyLowStock, setOnlyLowStock] = useState(false);
  const [categoriesOrder, setCategoriesOrder] = useState<string[]>([]);
  const [showCategoryModal, setShowCategoryModal] = useState(false);
  const [showExportChoiceModal, setShowExportChoiceModal] = useState(false);
  const [showPreviewReportModal, setShowPreviewReportModal] = useState(false);
  const [showLogsModal, setShowLogsModal] = useState(false);
  const [logs, setLogs] = useState<any[]>([]);
  const [isLoadingLogs, setIsLoadingLogs] = useState(false);

  // Modal Category creation/rename state
  const [showAddCategory, setShowAddCategory] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState('');
  const [renamingCategory, setRenamingCategory] = useState<string | null>(null);
  const [renamingNewName, setRenamingNewName] = useState('');

  const fetchInventory = async () => {
    setIsLoading(true);
    const { data, error } = await supabase
      .from('inventory')
      .select('*')
      .order('category', { ascending: true })
      .order('item_name', { ascending: true });
    
    if (error) console.error("Error fetching inventory:", error);
    else setItems(data || []);
    setIsLoading(false);
  };

  useEffect(() => {
    fetchInventory();
  }, []);

  // La lista de categorías es COMÚN para todos los perfiles (se guarda en la base de datos, en `settings`), igual que los artículos.
  // El navegador solo conserva una copia para pintar al instante y como último recurso si la base no responde.
  const saveCategories = (list: string[]) => {
    setCategoriesOrder(list);
    try { localStorage.setItem(CATEGORIES_LOCAL_KEY, JSON.stringify(list)); } catch { /* almacenamiento no disponible */ }
    supabase.from('settings')
      .upsert({ key: CATEGORIES_DB_KEY, value: JSON.stringify(list) }, { onConflict: 'key' })
      .then(({ error }) => { if (error) console.error('No se pudo guardar la lista de categorías compartida:', error.message); });
  };

  // Cargar la lista compartida; si todavía no existe (primera vez), se parte de la copia de este navegador o de las categorías base
  // y se publica para todos. Si la base no responde, NO se escribe nada (no se pisa la lista compartida con una copia local).
  useEffect(() => {
    let cancelled = false;
    const parseList = (raw: unknown): string[] | null => {
      try {
        const v = typeof raw === 'string' ? JSON.parse(raw) : raw;
        return Array.isArray(v) && v.length > 0 ? v.filter((c): c is string => typeof c === 'string' && c.trim() !== '') : null;
      } catch { return null; }
    };
    (async () => {
      let shared: string[] | null = null;
      let readOk = false;
      try {
        const { data, error } = await supabase.from('settings').select('value').eq('key', CATEGORIES_DB_KEY).maybeSingle();
        if (!error) { readOk = true; shared = parseList(data?.value); }
      } catch { /* sin conexión: se usa la copia local */ }
      if (cancelled) return;
      if (shared) {
        setCategoriesOrder(shared);
        try { localStorage.setItem(CATEGORIES_LOCAL_KEY, JSON.stringify(shared)); } catch { /* ignorar */ }
        return;
      }
      let local: string[] | null = null;
      try { local = parseList(localStorage.getItem(CATEGORIES_LOCAL_KEY)); } catch { /* ignorar */ }
      const initial = local || DEFAULT_CATEGORIES;
      if (readOk) saveCategories(initial); // la base respondió y no había lista: se publica la inicial
      else setCategoriesOrder(initial);
    })();
    return () => { cancelled = true; };
  }, []);

  // Auto-sync missing database categories into custom categories
  useEffect(() => {
    if (items.length > 0 && categoriesOrder.length > 0) {
      const dbCategories = [...new Set(items.map(item => item.category))];
      const known = new Set(categoriesOrder.map(categoryKey));
      const missing = dbCategories.filter(cat => cat && !known.has(categoryKey(cat)));
      if (missing.length > 0) {
        saveCategories([...categoriesOrder, ...missing]);
      }
    }
  }, [items, categoriesOrder]);

  const fetchLogs = async () => {
    setIsLoadingLogs(true);
    try {
      const res = await fetch('/api/employee-logs?module=inventario');
      if (res.ok) {
        const json = await res.json();
        if (json.success) {
          setLogs(json.data || []);
        } else {
          console.error("Error fetching logs:", json.error);
        }
      } else {
        console.error("Failed to fetch logs API:", res.statusText);
      }
    } catch (err) {
      console.error("Error fetching inventory audit logs:", err);
    }
    setIsLoadingLogs(false);
  };

  useEffect(() => {
    if (showLogsModal) {
      fetchLogs();
    }
  }, [showLogsModal]);

  // Category helper actions
  const moveCategory = (catName: string, direction: 'up' | 'down') => {
    const idx = categoriesOrder.indexOf(catName);
    if (idx === -1) return;
    const nextIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (nextIdx < 0 || nextIdx >= categoriesOrder.length) return;
    
    const updated = [...categoriesOrder];
    updated[idx] = updated[nextIdx];
    updated[nextIdx] = catName;
    
    saveCategories(updated);
  };

  const handleClearAllInventory = async () => {
    const pin = prompt("⚠️ ATENCIÓN: Esta acción eliminará permanentemente TODOS los artículos del inventario. Para confirmar, ingresa el PIN de Administrador:");
    if (!pin) return;
    
    try {
      setIsLoading(true);
      // Validar PIN en el servidor
      if (!(await verifyAdminPin(pin))) {
        alert("❌ PIN incorrecto. Operación cancelada.");
        setIsLoading(false);
        return;
      }

      const { error: deleteErr } = await supabase
        .from('inventory')
        .delete()
        .neq('id', '00000000-0000-0000-0000-000000000000'); // Borrar todo
        
      if (deleteErr) throw deleteErr;
      
      // Registrar log de auditoría
      const activeEmp = getActiveEmployee('recepcion');
      await fetch('/api/employee-logs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          employee_num: activeEmp?.employee_num || '000',
          employee_name: activeEmp?.full_name || 'Admin',
          department: 'recepcion',
          module: 'inventario',
          action: 'vaciar_inventario_completo',
          room: 'General',
          details: 'El administrador vació por completo el catálogo de artículos de inventario de Jaroje OS.'
        })
      });
      
      alert("✅ El inventario ha sido vaciado por completo.");
      fetchInventory();
      setShowCategoryModal(false);
    } catch (e) {
      console.error(e);
      alert("Error al vaciar el inventario.");
    } finally {
      setIsLoading(false);
    }
  };

  const handleAddCategory = (name: string) => {
    const clean = name.trim();
    if (!clean) return;
    if (categoriesOrder.some(c => categoryKey(c) === categoryKey(clean))) {
      alert("La categoría ya existe.");
      return;
    }
    saveCategories([...categoriesOrder, clean]);
  };

  const handleDeleteCategory = async (catName: string) => {
    if (confirm(`¿Estás seguro de que deseas eliminar la categoría "${catName}"?\nTodos los artículos de esta categoría pasarán a "Otros".`)) {
      setIsSubmitting(true);
      const { error } = await supabase
        .from('inventory')
        .update({ category: 'Otros' })
        .eq('category', catName);
        
      if (error) {
        console.error(error);
        alert("Error al actualizar artículos en Supabase");
      } else {
        const updated = categoriesOrder.filter(cat => cat !== catName);
        if (!updated.includes('Otros')) {
          updated.push('Otros');
        }
        saveCategories(updated);
        
        try {
          await fetch('/api/employee-logs', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              employee_num: getRole() === 'staff_inventario' ? '000' : '999',
              employee_name: getRole() === 'staff_inventario' ? 'Inventario' : 'Administrador',
              department: getRole() === 'staff_inventario' ? 'Inventario' : 'Administración',
              module: 'inventario',
              action: 'eliminar_categoria',
              details: `Eliminó la categoría de inventario "${catName}" y movilizó sus artículos a "Otros"`
            })
          });
        } catch (e) {}
        
        fetchInventory();
        alert("Categoría eliminada con éxito.");
      }
      setIsSubmitting(false);
    }
  };

  const handleRenameCategory = async (oldName: string, newName: string) => {
    const cleanNew = newName.trim();
    if (!cleanNew || cleanNew === oldName) return;
    if (categoriesOrder.includes(cleanNew)) {
      alert("La categoría destino ya existe.");
      return;
    }
    
    setIsSubmitting(true);
    
    const { error } = await supabase
      .from('inventory')
      .update({ category: cleanNew })
      .eq('category', oldName);
      
    if (error) {
      console.error("Error renaming category in Supabase:", error);
      alert("Error al renombrar la categoría en el servidor de base de datos.");
    } else {
      const updated = categoriesOrder.map(cat => cat === oldName ? cleanNew : cat);
      saveCategories(updated);
      
      try {
        await fetch('/api/employee-logs', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            employee_num: getRole() === 'staff_inventario' ? '000' : '999',
            employee_name: getRole() === 'staff_inventario' ? 'Inventario' : 'Administrador',
            department: getRole() === 'staff_inventario' ? 'Inventario' : 'Administración',
            module: 'inventario',
            action: 'renombrar_categoria',
            details: `Renombró la categoría de inventario: "${oldName}" ➔ "${cleanNew}"`
          })
        });
      } catch (e) {
        console.error(e);
      }
      
      fetchInventory();
      alert("Categoría renombrada con éxito.");
    }
    setIsSubmitting(false);
  };

  // Los botones − y + abren un cuadro que pregunta la CANTIDAD de piezas y registran UNA sola entrada (+) o salida (−) con ese número.
  // El stock ya no se modifica a mano desde la edición del artículo: todo movimiento queda como entrada o salida en el historial.
  const [stockDialog, setStockDialog] = useState<{ item: InventoryItem; direction: 'add' | 'remove' } | null>(null);
  const [stockQty, setStockQty] = useState('1');

  const handleAdjustStock = (item: InventoryItem, direction: 'add' | 'remove') => {
    setStockQty('1');
    setStockDialog({ item, direction });
  };

  // Solo piezas enteras, de 1 a 1.000.000 por movimiento (así un error de tecleo no desborda la columna de la base); una salida no puede superar el stock
  const MAX_MOVEMENT = 1_000_000;
  const stockQtyNumber = Number(stockQty);
  const stockQtyValid = stockQty.trim() !== '' && Number.isInteger(stockQtyNumber) && stockQtyNumber >= 1 && stockQtyNumber <= MAX_MOVEMENT
    && (stockDialog?.direction !== 'remove' || stockQtyNumber <= (stockDialog?.item.stock ?? 0));

  const confirmStockMovement = async () => {
    if (!stockDialog || !stockQtyValid) return;
    const { item, direction } = stockDialog;
    setStockDialog(null);
    await updateStock(item.id, item.stock, direction === 'add' ? stockQtyNumber : -stockQtyNumber);
  };

  const isMobileOrPWA = () => {
    if (typeof window === 'undefined') return false;
    const userAgent = navigator.userAgent || navigator.vendor || (window as any).opera;
    const isMobile = /android|iphone|ipad|ipod/i.test(userAgent);
    const isStandalone = (window.navigator as any).standalone || window.matchMedia('(display-mode: standalone)').matches;
    return isMobile || isStandalone;
  };

  const exportInventoryToCSV = () => {
    if (filteredItems.length === 0) return alert("No hay datos para exportar.");
    setShowExportChoiceModal(true);
  };

  const executeShareInventoryReport = async () => {
    const url = `/api/inventory/export?search=${encodeURIComponent(searchTerm)}&onlyLowStock=${onlyLowStock}`;
    try {
      const response = await fetch(url);
      if (!response.ok) throw new Error("Error al obtener los datos");
      const csvText = await response.text();
      
      const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8;' });
      const filename = `Inventario_Jaroje_${hotelToday()}.csv`;
      const file = new File([blob], filename, { type: 'text/csv' });
      
      if (navigator.share && navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({
          files: [file],
          title: 'Reporte de Inventario',
          text: 'Reporte de inventario exportado desde StaySync'
        });
      } else {
        const blobUrl = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = blobUrl;
        link.setAttribute('download', filename);
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(blobUrl);
      }
    } catch (err) {
      console.error(err);
      window.open(url, '_blank');
    }
  };

  const executeDownloadInventoryReport = () => {
    setShowExportChoiceModal(false);
    
    // Si es móvil o modo PWA standalone, delegamos al Web Share API para abrir el modal nativo "Guardar en Archivos"
    // Esto evita que iOS PWA navegue dentro del contenedor y secuestre la pantalla con una vista de archivo estática.
    if (isMobileOrPWA()) {
      executeShareInventoryReport();
      return;
    }

    const url = `/api/inventory/export?search=${encodeURIComponent(searchTerm)}&onlyLowStock=${onlyLowStock}`;
    
    // Force opening in external browser window/tab to prevent PWA container lock-out
    const link = document.createElement('a');
    link.href = url;
    link.target = '_blank';
    link.setAttribute('download', `Inventario_Jaroje_${hotelToday()}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const updateStock = async (id: string, currentStock: number, change: number) => {
    if (currentStock + change < 0) return;
    setUpdatingId(id);
    
    // Optimistic UI update
    setItems(prev => prev.map(item => item.id === id ? { ...item, stock: item.stock + change } : item));

    // Quien entra con el rol de Inventario queda registrado como tal (no como "Administrador")
    const isInventoryRole = getRole() === 'staff_inventario';
    let empName = isInventoryRole ? 'Inventario' : 'Administrador';
    let empNum = isInventoryRole ? '000' : '999';
    let empDept = isInventoryRole ? 'Inventario' : 'Administración';
    
    const activeEmp = ['recepcion', 'limpieza', 'mantenimiento']
      .map(dept => getActiveEmployee(dept as any))
      .find(emp => emp !== null);
      
    if (activeEmp) {
      empName = activeEmp.full_name;
      empNum = activeEmp.employee_num;
      empDept = activeEmp.department;
    }

    const newStock = currentStock + change;
    let { error } = await supabase
      .from('inventory')
      .update({ stock: newStock, last_updated_by: empName })
      .eq('id', id);
    // Si el esquema no tiene la columna last_updated_by, se reintenta solo con el stock (igual que al crear o editar un artículo)
    if (error) {
      ({ error } = await supabase.from('inventory').update({ stock: newStock }).eq('id', id));
    }

    if (error) {
      console.error(error);
      alert("Error al actualizar inventario");
      fetchInventory(); // Revert
    } else {
      // Registrar log de auditoría real
      const targetItem = items.find(i => i.id === id);
      if (targetItem) {
        try {
          await fetch('/api/employee-logs', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              employee_num: empNum,
              employee_name: empName,
              department: empDept,
              module: 'inventario',
              action: change > 0 ? 'entrada_stock' : 'salida_stock',
              details: `${change > 0 ? 'Entrada' : 'Salida'} de ${Math.abs(change)} ${Math.abs(change) === 1 ? 'pieza' : 'piezas'} de ${targetItem.item_name} (${targetItem.category}): ${currentStock} ➔ ${currentStock + change}`
            })
          });
        } catch (logErr) {
          console.error("Error al registrar log de stock en Supabase:", logErr);
        }
      }
    }
    setUpdatingId(null);
  };

  const isCategoryCheckViolation = (e: any) => Boolean(e) && (e.code === '23514' || String(e.message || '').includes('inventory_category_check'));

  // Guarda el artículo EXACTAMENTE en la categoría elegida. Antes, si la base de datos rechazaba la categoría (restricción
  // inventory_category_check), el código probaba otras categorías en silencio ('Otros', 'Blancos'…) y el artículo acababa en
  // "Blancos" sin avisar. Ahora, si la categoría no está permitida, se devuelve un error que la nombra y no se guarda nada.
  const executeInventoryDbAction = async (
    action: 'insert' | 'update',
    payload: { item_name: string; category: string; stock?: number; min_stock: number },
    empName: string,
    itemId?: string
  ) => {
    const category = (payload.category || '').trim();
    const run = (data: Record<string, unknown>) => action === 'insert'
      ? supabase.from('inventory').insert([data])
      : supabase.from('inventory').update(data).eq('id', itemId);

    // Formas de ESTA misma categoría que la base puede aceptar: tal cual, en minúsculas (la restricción actual es
    // blancos / amenidades / limpieza / bebidas / otro) y, para "Otros", su valor singular 'otro'.
    const forms = [...new Set([category, category.toLowerCase(), categoryKey(category) === 'otros' ? 'otro' : ''].filter(Boolean))];
    let lastError: any = null;
    for (const form of forms) {
      // Al editar un artículo no se envía el stock (solo cambia con entradas y salidas); al crearlo va el stock inicial
      const itemData: Record<string, unknown> = { item_name: payload.item_name, category: form, min_stock: payload.min_stock };
      if (payload.stock !== undefined) itemData.stock = payload.stock;
      let res = await run({ ...itemData, last_updated_by: empName });
      // Si el esquema no tiene la columna last_updated_by, se reintenta sin ella (la categoría no cambia)
      if (res.error && !isCategoryCheckViolation(res.error)) res = await run(itemData);
      if (!res.error) return { error: null, categoryUsed: form };
      lastError = res.error;
      if (!isCategoryCheckViolation(res.error)) break; // otro tipo de error: se muestra tal cual
    }

    if (isCategoryCheckViolation(lastError)) {
      return {
        error: { ...lastError, message: `La categoría "${category}" no está permitida por la base de datos (restricción inventory_category_check). El artículo NO se guardó. Avisa al administrador para habilitarla.` },
        categoryUsed: category
      };
    }
    return { error: lastError, categoryUsed: category };
  };

  const handleAddItem = async () => {
    if (!formName.trim()) return;
    setIsSubmitting(true);
    
    // Quien entra con el rol de Inventario queda registrado como tal (no como "Administrador")
    const isInventoryRole = getRole() === 'staff_inventario';
    let empName = isInventoryRole ? 'Inventario' : 'Administrador';
    let empNum = isInventoryRole ? '000' : '999';
    let empDept = isInventoryRole ? 'Inventario' : 'Administración';
    
    const activeEmp = ['recepcion', 'limpieza', 'mantenimiento']
      .map(dept => getActiveEmployee(dept as any))
      .find(emp => emp !== null);
      
    if (activeEmp) {
      empName = activeEmp.full_name;
      empNum = activeEmp.employee_num;
      empDept = activeEmp.department;
    }

    const basePayload = {
      item_name: formName.trim(),
      category: formCategory || 'Blancos',
      stock: Math.max(0, parseInt(formStock) || 0),
      min_stock: Math.max(0, parseInt(formMinStock) || 0)
    };
    
    const { error } = await executeInventoryDbAction('insert', basePayload, empName);
    setIsSubmitting(false);
    
    if (error) {
      console.error("Error al añadir artículo:", error);
      alert(`Error al añadir artículo: ${error.message || 'Error desconocido'}`);
    } else {
      // Registrar log de auditoría real
      try {
        await fetch('/api/employee-logs', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            employee_num: empNum,
            employee_name: empName,
            department: empDept,
            module: 'inventario',
            action: 'nuevo_articulo',
            details: `Creó nuevo artículo de almacén: ${basePayload.item_name} | Stock inicial: ${basePayload.stock} (Min: ${basePayload.min_stock})`
          })
        });
      } catch (logErr) {
        console.error("Error al registrar log de nuevo artículo en Supabase:", logErr);
      }
      setIsAdding(false);
      fetchInventory();
    }
  };

  const handleUpdateItem = async () => {
    if (!editingItem || !formName.trim()) return;
    setIsSubmitting(true);
    
    // Quien entra con el rol de Inventario queda registrado como tal (no como "Administrador")
    const isInventoryRole = getRole() === 'staff_inventario';
    let empName = isInventoryRole ? 'Inventario' : 'Administrador';
    let empNum = isInventoryRole ? '000' : '999';
    let empDept = isInventoryRole ? 'Inventario' : 'Administración';
    
    const activeEmp = ['recepcion', 'limpieza', 'mantenimiento']
      .map(dept => getActiveEmployee(dept as any))
      .find(emp => emp !== null);
      
    if (activeEmp) {
      empName = activeEmp.full_name;
      empNum = activeEmp.employee_num;
      empDept = activeEmp.department;
    }

    const updated = {
      item_name: formName.trim(),
      category: formCategory || editingItem.category || 'Blancos',
      min_stock: Math.max(0, parseInt(formMinStock) || 0)
    };

    const { error } = await executeInventoryDbAction('update', updated, empName, editingItem.id);
    setIsSubmitting(false);

    setIsSubmitting(false);

    if (error) {
      console.error("Error al actualizar artículo:", error);
      alert(`Error al actualizar artículo: ${error.message || 'Error desconocido'}`);
    } else {
      // Registrar log de auditoría real
      try {
        await fetch('/api/employee-logs', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            employee_num: empNum,
            employee_name: empName,
            department: empDept,
            module: 'inventario',
            action: 'actualizacion_articulo',
            details: `Modificó parámetros de ${editingItem.item_name} ➔ ${updated.item_name} | Mínimo: ${updated.min_stock} | Categoría: ${updated.category}`
          })
        });
      } catch (logErr) {
        console.error("Error al registrar log de edición en Supabase:", logErr);
      }
      setEditingItem(null);
      fetchInventory();
    }
  };

  const handleDeleteItem = async (id: string) => {
    if (!confirm("¿Seguro que quieres eliminar este artículo?")) return;
    setIsSubmitting(true);
    
    // Quien entra con el rol de Inventario queda registrado como tal (no como "Administrador")
    const isInventoryRole = getRole() === 'staff_inventario';
    let empName = isInventoryRole ? 'Inventario' : 'Administrador';
    let empNum = isInventoryRole ? '000' : '999';
    let empDept = isInventoryRole ? 'Inventario' : 'Administración';
    
    const activeEmp = ['recepcion', 'limpieza', 'mantenimiento']
      .map(dept => getActiveEmployee(dept as any))
      .find(emp => emp !== null);
      
    if (activeEmp) {
      empName = activeEmp.full_name;
      empNum = activeEmp.employee_num;
      empDept = activeEmp.department;
    }

    const targetItem = items.find(i => i.id === id);

    const { error } = await supabase.from('inventory').delete().eq('id', id);
    setIsSubmitting(false);
    
    if (error) {
      alert("Error al eliminar artículo");
    } else {
      // Registrar log de auditoría real
      if (targetItem) {
        try {
          await fetch('/api/employee-logs', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              employee_num: empNum,
              employee_name: empName,
              department: empDept,
              module: 'inventario',
              action: 'eliminar_articulo',
              details: `Eliminó artículo de almacén permanentemente: ${targetItem.item_name} (${targetItem.category})`
            })
          });
        } catch (logErr) {
          console.error("Error al registrar log de borrado en Supabase:", logErr);
        }
      }
      setEditingItem(null);
      fetchInventory();
    }
  };

  const openEditModal = (item: InventoryItem) => {
    setEditingItem(item);
    setFormName(item.item_name);
    setFormCategory(categoriesOrder.find(c => categoryKey(c) === categoryKey(item.category)) || item.category);
    setFormStock(item.stock.toString());
    setFormMinStock(item.min_stock.toString());
  };

  const filteredItems = items.filter(item => {
    const q = normalizeText(searchTerm);
    const matchesSearch = normalizeText(item.item_name).includes(q) || 
                          normalizeText(item.category).includes(q);
    const matchesLowStock = onlyLowStock ? item.stock <= item.min_stock : true;
    return matchesSearch && matchesLowStock;
  });

  // Categories for grouping
  // (sin duplicar por mayúsculas: 'limpieza' de la base y 'Limpieza' de la lista son el mismo grupo)
  const categories = [...new Map(filteredItems.map(i => [
    categoryKey(i.category),
    categoriesOrder.find(c => categoryKey(c) === categoryKey(i.category)) || i.category
  ] as [string, string])).values()];

  // Sort categories by custom categoriesOrder
  const sortedCategories = categories.sort((a, b) => {
    const indexA = categoriesOrder.indexOf(a);
    const indexB = categoriesOrder.indexOf(b);
    if (indexA === -1 && indexB === -1) return a.localeCompare(b);
    if (indexA === -1) return 1;
    if (indexB === -1) return -1;
    return indexA - indexB;
  });

  return (
    <div className="space-y-6 flex flex-col min-h-screen bg-[#fafafa] pb-24">
      {/* Header */}
      <div className="flex items-center justify-between mb-2">
        <div>
          <h2 className="text-[22px] font-extrabold text-zinc-900 tracking-tight">Inventario</h2>
          <p className="text-[11px] font-black text-zinc-400 uppercase tracking-widest mt-0.5">Control de Almacén</p>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            onClick={exportInventoryToCSV}
            className="h-10 px-3 bg-white border border-zinc-200 text-zinc-700 rounded-full flex items-center gap-1 shadow-sm active:scale-95 hover:bg-zinc-50 transition-all text-xs font-bold shrink-0 cursor-pointer"
            title="Descargar Reporte en Excel"
          >
            <Download size={13} className="text-zinc-550" />
            <span className="hidden sm:inline">Reporte</span>
          </button>
          <button
            onClick={() => setShowLogsModal(true)}
            className="h-10 px-3 bg-white border border-zinc-200 text-zinc-700 rounded-full flex items-center gap-1 shadow-sm active:scale-95 hover:bg-zinc-50 transition-all text-xs font-bold shrink-0 cursor-pointer"
            title="Ver Historial de Movimientos"
          >
            <History size={13} className="text-zinc-550" />
            <span className="hidden sm:inline">Historial</span>
          </button>
          <button
            onClick={() => setShowCategoryModal(true)}
            className="h-10 px-3 bg-white border border-zinc-200 text-zinc-700 rounded-full flex items-center gap-1 shadow-sm active:scale-95 hover:bg-zinc-50 transition-all text-xs font-bold shrink-0 cursor-pointer"
            title="Gestionar Categorías"
          >
            <Settings size={13} className="text-zinc-550" />
            <span className="hidden sm:inline">Categorías</span>
          </button>
        </div>
      </div>

      {/* Alertas de Stock */}
      {items.some(i => i.stock <= i.min_stock) && (
        <div className="bg-rose-50 border border-rose-200 p-4 rounded-2xl shadow-sm flex items-start gap-3">
          <AlertTriangle size={18} className="text-rose-600 mt-0.5 shrink-0" strokeWidth={2.5} />
          <div>
            <p className="text-[13px] font-bold text-rose-900 leading-tight">Stock bajo detectado</p>
            <p className="text-[12px] text-rose-700 font-medium mt-0.5">Algunos artículos necesitan reabastecimiento urgente.</p>
          </div>
        </div>
      )}

      {/* Buscador y Switch de Stock Bajo */}
      <div className="flex gap-2 w-full">
        <div className="relative flex-1">
          <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-zinc-400" size={18} />
          <input 
            type="text" 
            placeholder="Buscar artículos por nombre o categoría..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full bg-white border border-zinc-200/80 rounded-2xl py-3.5 pl-11 pr-11 text-[16px] font-medium text-zinc-900 focus:outline-none focus:border-zinc-400 focus:ring-4 focus:ring-zinc-900/5 transition-all shadow-[0_2px_8px_rgba(0,0,0,0.02)]"
          />
          {searchTerm && (
            <button 
              type="button"
              onClick={() => setSearchTerm('')}
              className="absolute right-4 top-1/2 -translate-y-1/2 w-6 h-6 flex items-center justify-center bg-zinc-100 rounded-full text-zinc-400 hover:text-zinc-600 active:scale-95 transition-transform cursor-pointer"
            >
              <X size={12} strokeWidth={3} />
            </button>
          )}
        </div>
        <button
          type="button"
          onClick={() => setOnlyLowStock(!onlyLowStock)}
          className={`px-4 rounded-2xl border font-black text-[11px] uppercase tracking-wider transition-all flex items-center gap-1.5 active:scale-95 shadow-sm shrink-0 select-none cursor-pointer ${
            onlyLowStock
              ? 'bg-rose-50 border-rose-200 text-rose-600 ring-2 ring-rose-500/10'
              : 'bg-white border-zinc-200 text-zinc-500 hover:text-zinc-700 hover:border-zinc-300'
          }`}
        >
          <AlertTriangle size={14} strokeWidth={2.5} />
          <span>⚠️ Stock Bajo</span>
        </button>
      </div>

      {/* Botón Nuevo Artículo */}
      <button 
        onClick={() => {
          setFormName(''); 
          setFormCategory(categoriesOrder[0] || 'Blancos'); 
          setFormStock('0'); 
          setFormMinStock('10'); 
          setIsAdding(true);
        }}
        className="w-full bg-zinc-900 text-white rounded-2xl py-3.5 text-[14px] font-bold shadow-md hover:bg-black transition-colors active:scale-[0.98] flex items-center justify-center gap-2"
      >
        <Plus size={18} strokeWidth={2.5} />
        Nuevo Artículo
      </button>

      {/* Lista por categorías */}
      {isLoading ? (
        <div className="p-12 text-center"><div className="w-6 h-6 border-2 border-zinc-200 border-t-zinc-900 rounded-full animate-spin mx-auto" /></div>
      ) : categories.length === 0 ? (
        <div className="text-center p-8 text-zinc-400 text-[13px] font-medium bg-white rounded-2xl border border-zinc-200 border-dashed">No se encontraron artículos.</div>
      ) : (
        <div className="space-y-6">
          {sortedCategories.map(cat => (
            <div key={cat}>
              <h3 className="text-[15px] font-bold text-zinc-900 mb-2.5 px-1">{cat}</h3>
              <div className="bg-white border border-zinc-200/80 rounded-2xl shadow-[0_2px_8px_rgba(0,0,0,0.03)] flex flex-col divide-y divide-zinc-100 overflow-hidden">
                {filteredItems.filter(i => categoryKey(i.category) === categoryKey(cat)).map(item => {
                  const isLowStock = item.stock <= item.min_stock;
                  // Barra de stock: llena al triple del mínimo. Roja en el mínimo o por debajo, ámbar cerca de él, verde con margen.
                  const nearMin = !isLowStock && item.stock <= item.min_stock * 1.5;
                  const stockScale = Math.max(item.min_stock * 3, 1);
                  const stockTone = isLowStock ? 'text-rose-600' : nearMin ? 'text-amber-600' : 'text-emerald-600';
                  const stockBar = isLowStock ? 'bg-rose-500' : nearMin ? 'bg-amber-400' : 'bg-emerald-500';
                  return (
                    <div key={item.id} className="p-4 flex items-center justify-between gap-3 hover:bg-zinc-50 transition-colors">
                      <div className="flex-1 min-w-0 cursor-pointer" onClick={() => openEditModal(item)}>
                        <p className="text-[14px] font-bold text-zinc-900 flex items-center gap-2">
                          {item.item_name}
                          <Edit2 size={12} className="text-zinc-300" />
                        </p>
                        <div className="flex items-center gap-2 mt-1">
                          <span className={`text-[12px] font-bold ${stockTone}`}>
                            {item.stock} uds
                          </span>
                          <span className="text-[11px] font-medium text-zinc-400">Min: {item.min_stock}</span>
                        </div>
                        <ProgressBar value={item.stock} max={stockScale} barClassName={stockBar} className="mt-2 max-w-[240px]" />
                      </div>
                      
                      <div className="flex items-center gap-1 bg-zinc-100 p-1 rounded-xl">
                        <button 
                          disabled={item.stock === 0 || updatingId === item.id}
                          onClick={() => handleAdjustStock(item, 'remove')}
                          className="w-10 h-10 rounded-lg bg-white shadow-sm flex items-center justify-center text-zinc-700 active:scale-95 transition-transform disabled:opacity-50"
                        >
                          <Minus size={18} strokeWidth={2.5} />
                        </button>
                        <div className="w-8 text-center font-bold text-[15px] text-zinc-900">{item.stock}</div>
                        <button 
                          disabled={updatingId === item.id}
                          onClick={() => handleAdjustStock(item, 'add')}
                          className="w-10 h-10 rounded-lg bg-zinc-900 shadow-sm flex items-center justify-center text-white active:scale-95 transition-transform disabled:opacity-50"
                        >
                          <Plus size={18} strokeWidth={2.5} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Modal CRUD (Add/Edit) */}
      {(isAdding || editingItem) && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/40 backdrop-blur-sm p-4">
          <div className="bg-white w-full max-w-md rounded-3xl p-6 shadow-2xl animate-in zoom-in-95 fade-in-20 duration-300 max-h-[85vh] overflow-y-auto">
            <div className="flex justify-between items-center mb-5">
              <h3 className="text-lg font-bold text-zinc-900">
                {isAdding ? 'Nuevo Artículo' : 'Editar Artículo'}
              </h3>
              <button onClick={() => { setIsAdding(false); setEditingItem(null); }} className="p-2 bg-zinc-100 rounded-full text-zinc-500">
                <X size={18} />
              </button>
            </div>

            <div className="space-y-4">
              <div>
                <label className="text-[12px] font-bold text-zinc-500 uppercase tracking-wider mb-1.5 block">Nombre del Artículo</label>
                <input 
                  type="text" 
                  value={formName} onChange={e => setFormName(e.target.value)}
                  className="w-full bg-zinc-50 border border-zinc-200 rounded-xl px-4 py-3 text-base font-semibold text-zinc-900 focus:outline-none focus:ring-2 focus:ring-zinc-900/20"
                />
              </div>

              <div>
                <label className="text-[12px] font-bold text-zinc-500 uppercase tracking-wider mb-1.5 block">Categoría</label>
                <select 
                  value={formCategory} onChange={e => setFormCategory(e.target.value)}
                  className="w-full bg-zinc-50 border border-zinc-200 rounded-xl px-4 py-3 text-base font-semibold text-zinc-900 focus:outline-none focus:ring-2 focus:ring-zinc-900/20"
                >
                  {categoriesOrder.map(cat => (
                    <option key={cat} value={cat}>{cat}</option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                {isAdding ? (
                  <div>
                    <label className="text-[12px] font-bold text-zinc-500 uppercase tracking-wider mb-1.5 block">Stock Inicial</label>
                    <input
                      type="number"
                      value={formStock} onChange={e => setFormStock(e.target.value)}
                      className="w-full bg-zinc-50 border border-zinc-200 rounded-xl px-4 py-3 text-base font-semibold text-zinc-900 focus:outline-none focus:ring-2 focus:ring-zinc-900/20"
                    />
                  </div>
                ) : (
                  <div>
                    <label className="text-[12px] font-bold text-zinc-500 uppercase tracking-wider mb-1.5 block">Stock Actual</label>
                    <div className="w-full bg-zinc-100 border border-zinc-200 rounded-xl px-4 py-3 text-base font-semibold text-zinc-900">{editingItem?.stock ?? 0}</div>
                    <p className="text-[11px] text-zinc-400 mt-1 leading-snug">Para cambiarlo usa + o − en la lista: queda registrado como entrada o salida.</p>
                  </div>
                )}
                <div>
                  <label className="text-[12px] font-bold text-zinc-500 uppercase tracking-wider mb-1.5 block">Mínimo Alerta</label>
                  <input 
                    type="number" 
                    value={formMinStock} onChange={e => setFormMinStock(e.target.value)}
                    className="w-full bg-zinc-50 border border-zinc-200 rounded-xl px-4 py-3 text-base font-semibold text-zinc-900 focus:outline-none focus:ring-2 focus:ring-zinc-900/20"
                  />
                </div>
              </div>

              <div className="pt-3 flex gap-2">
                {editingItem && (
                  <button 
                    disabled={isSubmitting}
                    onClick={() => handleDeleteItem(editingItem.id)}
                    className="w-12 h-[52px] bg-rose-50 border border-rose-200 text-rose-600 rounded-xl flex items-center justify-center shrink-0 hover:bg-rose-100 transition-colors"
                  >
                    <Trash2 size={20} strokeWidth={2.5} />
                  </button>
                )}
                <button 
                  disabled={isSubmitting || !formName.trim()}
                  onClick={isAdding ? handleAddItem : handleUpdateItem}
                  className="flex-1 bg-zinc-900 text-white rounded-xl h-[52px] font-bold text-[15px] shadow-lg hover:bg-black transition-colors disabled:opacity-50"
                >
                  {isSubmitting ? 'Guardando...' : 'Guardar Artículo'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal de entrada / salida de piezas (botones + y −) */}
      {stockDialog && (
        <div className="fixed inset-0 z-[110] flex items-center justify-center bg-black/40 backdrop-blur-sm p-4">
          <div className="bg-white w-full max-w-sm rounded-3xl p-6 shadow-2xl animate-in zoom-in-95 fade-in-20 duration-300">
            <div className="flex justify-between items-center mb-4">
              <h3 className="text-lg font-bold text-zinc-900">
                {stockDialog.direction === 'add' ? 'Entrada de piezas' : 'Salida de piezas'}
              </h3>
              <button onClick={() => setStockDialog(null)} className="p-2 bg-zinc-100 rounded-full text-zinc-500">
                <X size={18} />
              </button>
            </div>
            <p className="text-[14px] font-bold text-zinc-900">{stockDialog.item.item_name}</p>
            <p className="text-[12px] text-zinc-500 mb-4">Stock actual: {stockDialog.item.stock}</p>

            <label className="text-[12px] font-bold text-zinc-500 uppercase tracking-wider mb-1.5 block">
              {stockDialog.direction === 'add' ? '¿Cuántas piezas entran?' : '¿Cuántas piezas salen?'}
            </label>
            <input
              type="number"
              inputMode="numeric"
              min={1}
              max={stockDialog.direction === 'remove' ? stockDialog.item.stock : undefined}
              autoFocus
              value={stockQty}
              onChange={e => setStockQty(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') confirmStockMovement(); }}
              className="w-full bg-zinc-50 border border-zinc-200 rounded-xl px-4 py-3 text-base font-semibold text-zinc-900 focus:outline-none focus:ring-2 focus:ring-zinc-900/20"
            />
            {stockQtyValid ? (
              <p className="text-[12px] text-zinc-500 mt-2">
                Quedará en <strong className="text-zinc-900">{stockDialog.item.stock + (stockDialog.direction === 'add' ? stockQtyNumber : -stockQtyNumber)}</strong>
              </p>
            ) : (
              <p className="text-[12px] text-rose-600 mt-2">
                {stockDialog.direction === 'remove' && stockQtyNumber > stockDialog.item.stock
                  ? `No hay tantas piezas: solo hay ${stockDialog.item.stock}.`
                  : 'Escribe un número entero de piezas, de 1 a 1.000.000.'}
              </p>
            )}

            <button
              disabled={!stockQtyValid}
              onClick={confirmStockMovement}
              className={`mt-5 w-full rounded-xl h-[52px] font-bold text-[15px] shadow-lg transition-colors disabled:opacity-50 text-white ${stockDialog.direction === 'add' ? 'bg-zinc-900 hover:bg-black' : 'bg-rose-600 hover:bg-rose-700'}`}
            >
              {stockDialog.direction === 'add' ? 'Registrar entrada' : 'Registrar salida'}
            </button>
          </div>
        </div>
      )}

      {/* Modal de Opciones de Exportación */}
      {showExportChoiceModal && (
        <div className="fixed inset-0 z-[120] flex items-center justify-center bg-zinc-950/60 backdrop-blur-md p-4 transition-all duration-300 animate-in fade-in">
          <div className="bg-white w-full max-w-sm rounded-[32px] p-6 shadow-[0_24px_50px_-12px_rgba(0,0,0,0.25)] border border-zinc-150 animate-in zoom-in-95 duration-300 flex flex-col text-zinc-900">
            <div className="flex justify-between items-center mb-5 shrink-0">
              <div className="flex items-center gap-2">
                <div className="w-10 h-10 bg-zinc-100 rounded-xl flex items-center justify-center text-zinc-900 border border-zinc-200">
                  <Download size={18} strokeWidth={2.5} className="text-zinc-850" />
                </div>
                <div>
                  <h3 className="text-[17px] font-black text-zinc-900 tracking-tight leading-tight">
                    Exportar Inventario
                  </h3>
                  <span className="text-[10px] font-extrabold text-zinc-400 uppercase tracking-widest block mt-0.5">Escoge una opción</span>
                </div>
              </div>
              <button 
                onClick={() => setShowExportChoiceModal(false)}
                className="p-2 bg-zinc-100 hover:bg-zinc-200 rounded-full text-zinc-500 transition-all cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <div className="space-y-2.5">
              <button
                onClick={() => {
                  setShowExportChoiceModal(false);
                  setShowPreviewReportModal(true);
                }}
                className="w-full p-3.5 bg-zinc-50 hover:bg-zinc-100 border border-zinc-200 hover:border-zinc-300 rounded-2xl transition-all active:scale-[0.98] flex items-center gap-3.5 text-left group cursor-pointer"
              >
                <div className="w-10 h-10 bg-blue-50 text-blue-600 rounded-xl flex items-center justify-center group-hover:scale-105 transition-transform shrink-0">
                  <Eye size={18} strokeWidth={2.5} />
                </div>
                <div>
                  <span className="font-extrabold text-zinc-900 text-[12.5px] block leading-tight">Visualizar en Pantalla</span>
                  <span className="text-[9.5px] text-zinc-400 font-bold block mt-0.5">Ver almacén actual directamente aquí</span>
                </div>
              </button>

              {isMobileOrPWA() ? (
                <button
                  onClick={() => {
                    setShowExportChoiceModal(false);
                    executeShareInventoryReport();
                  }}
                  className="w-full p-3.5 bg-zinc-50 hover:bg-zinc-100 border border-zinc-200 hover:border-zinc-300 rounded-2xl transition-all active:scale-[0.98] flex items-center gap-3.5 text-left group cursor-pointer"
                >
                  <div className="w-10 h-10 bg-emerald-50 text-emerald-650 rounded-xl flex items-center justify-center group-hover:scale-105 transition-transform shrink-0">
                    <Download size={18} strokeWidth={2.5} />
                  </div>
                  <div>
                    <span className="font-extrabold text-zinc-900 text-[12.5px] block leading-tight">Descargar o Compartir</span>
                    <span className="text-[9.5px] text-zinc-400 font-bold block mt-0.5">Guardar en Archivos o mandar por WhatsApp</span>
                  </div>
                </button>
              ) : (
                <button
                  onClick={executeDownloadInventoryReport}
                  className="w-full p-3.5 bg-zinc-50 hover:bg-zinc-100 border border-zinc-200 hover:border-zinc-300 rounded-2xl transition-all active:scale-[0.98] flex items-center gap-3.5 text-left group cursor-pointer"
                >
                  <div className="w-10 h-10 bg-emerald-50 text-emerald-600 rounded-xl flex items-center justify-center group-hover:scale-105 transition-transform shrink-0">
                    <Download size={18} strokeWidth={2.5} />
                  </div>
                  <div>
                    <span className="font-extrabold text-zinc-900 text-[12.5px] block leading-tight">Descargar Archivo</span>
                    <span className="text-[9.5px] text-zinc-400 font-bold block mt-0.5">Descargar y guardar Excel directamente</span>
                  </div>
                </button>
              )}
            </div>

            {/* PWA / iOS Safe Tip badge */}
            <div className="mt-3.5 p-3 bg-zinc-50 border border-zinc-150 rounded-2xl text-[9px] text-zinc-450 leading-relaxed font-bold">
              💡 **Tip de Pantalla Completa (PWA)**: Para tu comodidad en móvil y PWA, la opción **Descargar** utiliza el sistema de guardado nativo para que puedas seleccionar **"Guardar en Archivos"** sin salir de la aplicación ni bloquear la pantalla.
            </div>

            <button
              onClick={() => setShowExportChoiceModal(false)}
              className="w-full mt-4 py-3 bg-zinc-900 hover:bg-zinc-800 text-white font-bold rounded-xl transition-all duration-300 text-[13px] active:scale-[0.96] cursor-pointer text-center"
            >
              Cancelar
            </button>
          </div>
        </div>
      )}

      {/* Modal de Vista Previa del Inventario */}
      {showPreviewReportModal && (
        <div className="fixed inset-0 z-[130] flex items-center justify-center bg-zinc-950/70 backdrop-blur-md p-4 transition-all duration-300 animate-in fade-in">
          <div className="bg-white w-full max-w-xl rounded-[32px] p-6 shadow-[0_24px_50px_-12px_rgba(0,0,0,0.25)] border border-zinc-150 animate-in zoom-in-95 duration-300 flex flex-col max-h-[90vh]">
            <div className="flex justify-between items-center mb-4 shrink-0">
              <div className="flex items-center gap-2">
                <div className="w-10 h-10 bg-blue-50 text-blue-600 rounded-xl flex items-center justify-center border border-blue-100">
                  <Eye size={18} strokeWidth={2.5} />
                </div>
                <div>
                  <h3 className="text-[17px] font-black text-zinc-900 tracking-tight leading-tight">
                    Visualizador de Almacén
                  </h3>
                  <span className="text-[10px] font-extrabold text-zinc-400 uppercase tracking-widest block mt-0.5">
                    {filteredItems.length} artículos encontrados
                  </span>
                </div>
              </div>
              <button 
                onClick={() => setShowPreviewReportModal(false)}
                className="p-2 bg-zinc-100 hover:bg-zinc-200 rounded-full text-zinc-505 transition-all cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            {/* CONTENIDO DE LA TABLA SCROLLABLE */}
            <div className="flex-1 overflow-auto border border-zinc-200/60 rounded-2xl bg-zinc-50/50">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-zinc-100 border-b border-zinc-200 text-[10px] font-extrabold text-zinc-450 uppercase tracking-wider sticky top-0 z-10">
                    <th className="p-3">Artículo</th>
                    <th className="p-3">Categoría</th>
                    <th className="p-3 text-right">Stock</th>
                    <th className="p-3 text-right">Mínimo</th>
                    <th className="p-3 text-center">Estado</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-150 text-[11px] font-medium text-zinc-700">
                  {filteredItems.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="p-8 text-center text-zinc-400 italic">No hay artículos para mostrar.</td>
                    </tr>
                  ) : (
                    filteredItems.map(item => {
                      const isLowStock = item.stock <= item.min_stock;
                      return (
                        <tr key={item.id} className="hover:bg-zinc-100/50 transition-colors">
                          <td className="p-3 whitespace-nowrap font-black text-zinc-900">{item.item_name}</td>
                          <td className="p-3 whitespace-nowrap font-bold text-zinc-505 capitalize">{item.category}</td>
                          <td className={`p-3 whitespace-nowrap text-right font-black text-[12px] ${
                            isLowStock ? 'text-rose-600' : 'text-zinc-800'
                          }`}>
                            {item.stock}
                          </td>
                          <td className="p-3 whitespace-nowrap text-right font-bold text-zinc-400">
                            {item.min_stock}
                          </td>
                          <td className="p-3 whitespace-nowrap text-center">
                            <span className={`inline-block px-2.5 py-0.5 rounded-full text-[9px] font-extrabold border uppercase tracking-wider ${
                              isLowStock 
                                ? 'bg-rose-50 text-rose-700 border-rose-250/30' 
                                : 'bg-emerald-50 text-emerald-700 border-emerald-250/30'
                            }`}>
                              {isLowStock ? 'Bajo Stock' : 'Normal'}
                            </span>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            <div className="mt-5 pt-3 border-t border-zinc-150 shrink-0 flex gap-3">
              <button
                onClick={() => {
                  setShowPreviewReportModal(false);
                  executeShareInventoryReport();
                }}
                className="flex-1 py-3 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-xl transition-all duration-300 text-[13px] active:scale-[0.96] shadow-sm flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Share2 size={14} />
                Compartir Reporte
              </button>
              <button
                onClick={() => setShowPreviewReportModal(false)}
                className="flex-1 py-3 bg-zinc-900 hover:bg-zinc-800 text-white font-bold rounded-xl transition-all duration-300 text-[13px] active:scale-[0.96] cursor-pointer text-center"
              >
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal de Gestión de Categorías */}
      {showCategoryModal && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-zinc-950/60 backdrop-blur-md p-4 transition-all duration-300">
          <div className="bg-white w-full max-w-md rounded-[32px] p-6 shadow-[0_24px_50px_-12px_rgba(0,0,0,0.2)] border border-zinc-150 animate-in zoom-in-95 duration-300 flex flex-col max-h-[90vh]">
            <div className="flex justify-between items-center mb-5 shrink-0">
              <div className="flex items-center gap-2">
                <div className="w-10 h-10 bg-zinc-100 rounded-xl flex items-center justify-center text-zinc-900 border border-zinc-200">
                  <Settings size={18} strokeWidth={2.5} className="text-zinc-850" />
                </div>
                <div>
                  <h3 className="text-[17px] font-black text-zinc-900 tracking-tight leading-tight">
                    Gestionar Categorías
                  </h3>
                  <span className="text-[10px] font-extrabold text-zinc-400 uppercase tracking-widest block mt-0.5">Catálogo y Ordenamiento</span>
                </div>
              </div>
              <button 
                onClick={() => setShowCategoryModal(false)}
                className="p-2 bg-zinc-100 hover:bg-zinc-200 rounded-full text-zinc-500 transition-all cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            {/* Añadir nueva categoría */}
            <div className="mb-4 shrink-0">
              <div className="flex gap-2">
                <input
                  type="text"
                  placeholder="Nueva categoría..."
                  value={newCategoryName}
                  onChange={(e) => setNewCategoryName(e.target.value)}
                  className="flex-1 bg-zinc-50 border border-zinc-200 rounded-xl px-3.5 py-2.5 text-xs font-bold text-zinc-855 focus:outline-none focus:ring-2 focus:ring-zinc-900/10 placeholder:text-zinc-400"
                />
                <button
                  onClick={() => {
                    handleAddCategory(newCategoryName);
                    setNewCategoryName('');
                  }}
                  className="h-10 px-4 bg-zinc-900 hover:bg-zinc-800 text-white rounded-xl text-xs font-bold flex items-center gap-1 active:scale-95 transition-transform cursor-pointer"
                >
                  <Plus size={14} strokeWidth={3} />
                  <span>Añadir</span>
                </button>
              </div>
            </div>

            {/* List of categories for reordering and renaming */}
            <div className="flex-1 overflow-y-auto pr-1 space-y-2 mb-4">
              {categoriesOrder.map((cat, index) => (
                <div key={cat} className="flex justify-between items-center bg-zinc-50 hover:bg-zinc-100/50 p-3 rounded-2xl border border-zinc-200/55 transition-all duration-200">
                  <div className="flex-1 truncate mr-2">
                    {renamingCategory === cat ? (
                      <div className="flex items-center gap-1">
                        <input
                          type="text"
                          value={renamingNewName}
                          onChange={(e) => setRenamingNewName(e.target.value)}
                          className="w-full bg-white border border-zinc-350 rounded-lg px-2 py-1 text-xs font-bold text-zinc-900 focus:outline-none focus:ring-1 focus:ring-zinc-900"
                        />
                        <button
                          onClick={() => {
                            handleRenameCategory(cat, renamingNewName);
                            setRenamingCategory(null);
                          }}
                          className="px-2 py-1 bg-emerald-500 text-white rounded-lg text-[10px] font-bold cursor-pointer"
                        >
                          Ok
                        </button>
                        <button
                          onClick={() => setRenamingCategory(null)}
                          className="px-2 py-1 bg-zinc-200 text-zinc-700 rounded-lg text-[10px] font-bold cursor-pointer"
                        >
                          No
                        </button>
                      </div>
                    ) : (
                      <span className="font-extrabold text-zinc-900 text-[13px] block truncate leading-tight select-none">
                        {cat}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1 shrink-0 select-none">
                    <button
                      disabled={index === 0}
                      onClick={() => moveCategory(cat, 'up')}
                      className="p-1.5 bg-zinc-100 hover:bg-zinc-200 disabled:opacity-40 rounded-lg text-zinc-650 cursor-pointer active:scale-90 transition-transform"
                      title="Mover arriba"
                    >
                      <ArrowUp size={12} strokeWidth={2.5} />
                    </button>
                    <button
                      disabled={index === categoriesOrder.length - 1}
                      onClick={() => moveCategory(cat, 'down')}
                      className="p-1.5 bg-zinc-100 hover:bg-zinc-200 disabled:opacity-40 rounded-lg text-zinc-650 cursor-pointer active:scale-90 transition-transform"
                      title="Mover abajo"
                    >
                      <ArrowDown size={12} strokeWidth={2.5} />
                    </button>
                    {renamingCategory !== cat && (
                      <>
                        <button
                          onClick={() => {
                            setRenamingCategory(cat);
                            setRenamingNewName(cat);
                          }}
                          className="p-1.5 hover:bg-zinc-100 text-zinc-400 hover:text-zinc-700 rounded-lg transition-all cursor-pointer"
                          title="Renombrar categoría"
                        >
                          <Edit2 size={12} />
                        </button>
                        <button
                          onClick={() => handleDeleteCategory(cat)}
                          className="p-1.5 hover:bg-rose-50 text-zinc-400 hover:text-rose-600 rounded-lg transition-all cursor-pointer"
                          title="Eliminar categoría"
                        >
                          <Trash2 size={12} />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>

            <div className="pt-2 shrink-0 space-y-2 select-none">
              <button 
                onClick={() => setShowCategoryModal(false)}
                className="w-full py-3 bg-zinc-900 hover:bg-zinc-800 text-white font-bold rounded-xl transition-all duration-300 text-[13px] active:scale-[0.96] cursor-pointer text-center"
              >
                Listo
              </button>
              
              <button
                onClick={handleClearAllInventory}
                className="w-full py-2.5 bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200 font-extrabold rounded-xl transition-all text-xs active:scale-[0.96] cursor-pointer text-center flex items-center justify-center gap-1.5"
              >
                <Trash2 size={13} />
                <span>Vaciar Todo el Inventario</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal de Historial de Auditoría */}
      {showLogsModal && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-zinc-950/60 backdrop-blur-md p-4 transition-all duration-300">
          <div className="bg-white w-full max-w-lg rounded-[32px] p-6 shadow-[0_24px_50px_-12px_rgba(0,0,0,0.2)] border border-zinc-150 animate-in zoom-in-95 duration-300 flex flex-col max-h-[90vh]">
            <div className="flex justify-between items-center mb-4 shrink-0">
              <div className="flex items-center gap-2">
                <div className="w-10 h-10 bg-zinc-100 rounded-xl flex items-center justify-center text-zinc-900 border border-zinc-200">
                  <History size={18} strokeWidth={2.5} className="text-zinc-850" />
                </div>
                <div>
                  <h3 className="text-[17px] font-black text-zinc-900 tracking-tight leading-tight">
                    Historial de Movimientos
                  </h3>
                  <span className="text-[10px] font-extrabold text-zinc-400 uppercase tracking-widest block mt-0.5">Auditoría en Tiempo Real</span>
                </div>
              </div>
              <button 
                onClick={() => setShowLogsModal(false)}
                className="p-2 bg-zinc-100 hover:bg-zinc-200 rounded-full text-zinc-500 transition-all cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            {/* List of audit logs */}
            <div className="flex-1 overflow-y-auto pr-1 mb-4 space-y-4">
              {isLoadingLogs ? (
                <div className="py-12 text-center"><div className="w-6 h-6 border-2 border-zinc-200 border-t-zinc-900 rounded-full animate-spin mx-auto" /></div>
              ) : logs.length === 0 ? (
                <div className="text-center p-8 text-zinc-400 text-[12px] font-medium bg-zinc-50 rounded-2xl border border-zinc-100 border-dashed">No se encontraron movimientos registrados en la auditoría.</div>
              ) : (
                <div className="relative border-l border-zinc-200 ml-3 pl-5 space-y-5 py-2">
                  {logs.map((log) => {
                    const formattedDate = log.created_at ? new Date(log.created_at).toLocaleString('es-MX', {
                      day: '2-digit',
                      month: '2-digit',
                      year: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit'
                    }) : '';
                    
                    return (
                      <div key={log.id} className="relative group">
                        {/* Bullet point on line */}
                        <div className="absolute -left-[26px] top-1 w-3.5 h-3.5 rounded-full bg-zinc-900 border-2 border-white ring-2 ring-zinc-200 group-hover:bg-emerald-500 group-hover:ring-emerald-100 transition-all" />
                        <div>
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                            <span className="text-[12px] font-black text-zinc-900 leading-tight">
                              {log.employee_name} ({log.department})
                            </span>
                            <span className="text-[9.5px] font-bold text-zinc-400 leading-none">
                              {formattedDate}
                            </span>
                          </div>
                          <p className="text-[11.5px] font-bold text-zinc-500 mt-1 leading-snug">
                            {log.details}
                          </p>
                          <span className="inline-block text-[8px] font-black uppercase tracking-wider bg-zinc-100 border border-zinc-200 px-1.5 py-0.5 rounded-md text-zinc-500 mt-1.5">
                            {log.action}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="pt-2 shrink-0">
              <button 
                onClick={() => setShowLogsModal(false)}
                className="w-full py-3 bg-zinc-900 hover:bg-zinc-800 text-white font-bold rounded-xl transition-all duration-300 text-[13px] active:scale-[0.96] cursor-pointer text-center"
              >
                Cerrar Historial
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
