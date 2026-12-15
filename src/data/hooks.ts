import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from './db';
import { getSyncState, onSyncState, type Session, type SyncState } from './sync';
import { buildCatalog } from '../lib/catalog';
import { DEFAULT_GST_RATE } from '../lib/defaults';
import type {
  Activity,
  AppSettings,
  CatalogChange,
  CustomPriceLog,
  PackagingOption,
  Sku,
  User,
} from '../lib/types';
import type { OutboxRow } from './db';
import type { InventoryData } from '../server/protocol';
import type { ItemChange, ItemMerge, StockEntry, StockItem, StockLevels } from '../lib/types';
import { applyMovements, buildItems, markDeleted, movements } from '../lib/stock';

function useKv<T>(key: string, fallback: T): T {
  const v = useLiveQuery(() => db.kv.get(key), [key]);
  return (v?.value as T | undefined) ?? fallback;
}

export function useSession(): Session | null | undefined {
  // undefined while loading, null when signed out
  return useLiveQuery(async () => ((await db.kv.get('session'))?.value as Session) ?? null, []);
}

export function useOutbox(): OutboxRow[] {
  return useLiveQuery(() => db.outbox.orderBy('seq').toArray(), []) ?? [];
}

const EMPTY: never[] = [];

const NO_PERMISSIONS: User['permissions'] = {
  maxDiscount: 0, editCatalog: false, removeItems: false, viewCustomPrices: false, approveMaster: false, manageUsers: false,
  viewAllQuotes: false, sales: false, inventory: false, warehouses: [], viewAllWarehouses: false, viewWarehouses: [],
  editStockItems: false, deleteOthersEntries: false,
};

/**
 * Server data with this device's unsent changes laid on top,
 * so edits made offline show up immediately.
 */
export function useCatalogData(session: Session | null) {
  const baseCatalog = useKv<Sku[]>('catalog', EMPTY);
  const serverChanges = useKv<CatalogChange[]>('changes', EMPTY);
  const changeHistory = useKv<CatalogChange[]>('changeHistory', EMPTY);
  const activity = useKv<Activity[]>('activity', EMPTY);
  const serverCustomPrices = useKv<CustomPriceLog[]>('customPrices', EMPTY);
  const packaging = useKv<PackagingOption[]>('packaging', EMPTY);
  const users = useKv<User[]>('users', EMPTY);
  const appSettings = useKv<AppSettings>('appSettings', { gstRate: DEFAULT_GST_RATE, companyLine: '', quoteFooter: '' });
  const outbox = useOutbox();

  return useMemo(() => {
    const user = session?.user;
    const local: CatalogChange[] = [];
    const removed = new Set<string>();
    const reviewed = new Set<string>();
    const localCustom: CustomPriceLog[] = [];
    const userPatches = new Map<string, Partial<User['permissions']> & { active?: boolean; name?: string }>();
    const newUsers: User[] = [];
    const byId = new Map(baseCatalog.map((s) => [s.id, s]));
    const changeEdits = new Map<string, Pick<CatalogChange, 'name' | 'weightG' | 'mrp' | 'category'>>();

    for (const { op } of outbox) {
      const who = { by: user?.id ?? '', byName: user?.name ?? '', privileged: !!user?.permissions.editCatalog };
      const base = { at: op.at, status: 'pending' as const, reviewedBy: '', reviewedAt: '', ...who };
      if (op.type === 'addProduct') {
        local.push({ ...base, id: op.id, type: 'add', skuId: op.skuId, name: op.name, weightG: op.weightG, category: op.category, mrp: op.mrp, oldMrp: 0 });
        byId.set(op.skuId, { id: op.skuId, name: op.name, weightG: op.weightG, mrp: op.mrp, category: op.category, unapproved: false, pendingMaster: true });
      } else if (op.type === 'changePrice') {
        const sku = byId.get(op.skuId);
        local.push({ ...base, id: op.id, type: 'price', skuId: op.skuId, name: sku?.name ?? '', weightG: sku?.weightG ?? 0, category: sku?.category ?? '', mrp: op.mrp, oldMrp: sku?.mrp ?? 0 });
      } else if (op.type === 'editProduct') {
        const sku = byId.get(op.skuId);
        local.push({ ...base, id: op.id, type: 'edit', skuId: op.skuId, name: op.name, weightG: op.weightG, category: op.category, mrp: op.mrp, oldMrp: sku?.mrp ?? 0 });
      } else if (op.type === 'editChange') {
        changeEdits.set(op.changeId, { name: op.name, weightG: op.weightG, mrp: op.mrp, category: op.category });
      } else if (op.type === 'removeProduct') {
        removed.add(op.skuId);
      } else if (op.type === 'reviewChange') {
        reviewed.add(op.changeId);
      } else if (op.type === 'logCustomPrice') {
        localCustom.push({ id: op.id, at: op.at, by: who.by, byName: who.byName, ...op.entry });
      } else if (op.type === 'updateUser') {
        userPatches.set(op.userId, { ...userPatches.get(op.userId), ...op.patch });
      } else if (op.type === 'createUser') {
        newUsers.push({ id: op.userId, name: op.name, active: true, permissions: { ...NO_PERMISSIONS, ...op.patch } });
      }
    }

    const catalog = buildCatalog(baseCatalog, local).filter((s) => !removed.has(s.id));
    const changes = [...serverChanges, ...local]
      .filter((c) => !reviewed.has(c.id) && !removed.has(c.skuId))
      .map((c) => (changeEdits.has(c.id) ? { ...c, ...changeEdits.get(c.id) } : c))
      .sort((a, b) => b.at.localeCompare(a.at));
    const customPrices = [...localCustom.reverse(), ...serverCustomPrices];
    const mergedUsers = [...users, ...newUsers.filter((n) => !users.some((u) => u.id === n.id))].map((u) => {
      const p = userPatches.get(u.id);
      if (!p) return u;
      const { active, name, ...perms } = p;
      return { ...u, name: name ?? u.name, active: active ?? u.active, permissions: { ...u.permissions, ...perms } };
    });
    return { catalog, changes, changeHistory, activity, customPrices, packaging, users: mergedUsers, appSettings, pendingOps: outbox.length };
  }, [session, baseCatalog, serverChanges, changeHistory, activity, serverCustomPrices, packaging, users, appSettings, outbox]);
}

export function useSyncState(): SyncState {
  const [s, setS] = useState(getSyncState);
  useEffect(() => onSyncState(setS), []);
  return s;
}

export function useOnline(): boolean {
  const [online, setOnline] = useState(() => navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return online;
}

const EMPTY_INVENTORY: InventoryData = {
  warehouses: [],
  items: [],
  recipes: [],
  stock: {},
  entries: [],
  categories: [],
  itemChanges: [],
  merges: [],
  itemHistory: [],
  mergeHistory: [],
};

/** Inventory from the last sync with this device's unsent entries and edits laid on top. */
export function useInventoryData(session: Session | null) {
  const stored = useKv<InventoryData | null>('inventory', null);
  const outbox = useOutbox();
  return useMemo(() => {
    // Older saved data may lack the newer lists.
    const base: InventoryData = { ...EMPTY_INVENTORY, ...(stored ?? {}) };
    const user = session?.user;
    const who = { by: user?.id ?? '', byName: user?.name ?? '' };
    const privileged = !!user?.permissions.editStockItems;
    const localEntries: StockEntry[] = [];
    const localChanges: ItemChange[] = [];
    const reviewed = new Set<string>();
    const known = new Map(base.entries.map((e) => [e.id, e]));
    let categories = base.categories;
    const localMerges: ItemMerge[] = [];
    const reviewedMerges = new Set<string>();
    const change = (id: string, at: string, type: 'add' | 'edit', item: { itemId: string; name: string; unit: StockItem['unit']; category: string }): ItemChange => {
      const current = base.items.find((i) => i.id === item.itemId);
      return {
        id, type, ...item, oldName: current?.name ?? '', oldUnit: current?.unit ?? '', oldCategory: current?.category ?? '',
        at, ...who, privileged, status: 'pending', reviewedBy: '', reviewedAt: '',
      };
    };
    const deletion = (original: StockEntry, id: string, at: string, description = ''): StockEntry => {
      const del: StockEntry = { ...original, id, type: 'deletion', at, date: at.slice(0, 10), ...who, description, deletes: original.id };
      delete del.deletedBy;
      return del;
    };

    for (const { op } of outbox) {
      if (op.type === 'addEntry') {
        const e = { ...op.entry, ...who };
        if (e.replaces && known.has(e.replaces)) {
          const del = deletion(known.get(e.replaces)!, `${e.id}-del`, op.at, 'Edited');
          localEntries.push(del);
          known.set(del.id, del);
        }
        (e.newItems ?? []).forEach((n, i) => localChanges.push(change(`${e.id}-item${i}`, op.at, 'add', n)));
        localEntries.push(e);
        known.set(e.id, e);
      } else if (op.type === 'deleteEntry') {
        const original = known.get(op.entryId);
        if (!original) continue;
        const del = deletion(original, op.deletionId, op.at);
        localEntries.push(del);
        known.set(del.id, del);
      } else if (op.type === 'saveItem') {
        localChanges.push(change(op.id, op.at, op.isNew ? 'add' : 'edit', op));
      } else if (op.type === 'reviewItemChange') {
        reviewed.add(op.changeId);
      } else if (op.type === 'saveCategories') {
        categories = op.names;
      } else if (op.type === 'requestMerge') {
        const name = (id: string) => base.items.find((i) => i.id === id)?.name ?? id;
        const sourceIds = op.sourceIds.filter((x) => x !== op.targetId);
        localMerges.push({
          id: op.mergeId, targetId: op.targetId, targetName: name(op.targetId), sourceIds, sourceNames: sourceIds.map(name),
          at: op.at, ...who, status: 'pending', reviewedBy: '', reviewedAt: '',
        });
      } else if (op.type === 'reviewMerge') {
        reviewedMerges.add(op.mergeId);
      }
    }

    // Stock: last synced levels plus what unsent entries do.
    const stock: StockLevels = structuredClone(base.stock);
    for (const e of localEntries) applyMovements(stock, movements(e, known));

    const entries = markDeleted([...localEntries.reverse(), ...base.entries]);
    const items = buildItems(base.items, localChanges);
    const itemChanges = [...localChanges, ...base.itemChanges].filter((c) => !reviewed.has(c.id));
    const merges = [...localMerges, ...base.merges].filter((m) => !reviewedMerges.has(m.id));
    const pendingEntryIds = new Set(localEntries.map((e) => e.id));
    return { ...base, stock, entries, items, itemChanges, merges, categories, pendingEntryIds };
  }, [stored, outbox, session]);
}
