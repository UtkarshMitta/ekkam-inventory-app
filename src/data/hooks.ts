import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from './db';
import { getSyncState, onSyncState, type Session, type SyncState } from './sync';
import { buildCatalog } from '../lib/catalog';
import { DEFAULT_GST_RATE } from '../lib/defaults';
import type {
  AppSettings,
  CatalogChange,
  CustomPriceLog,
  PackagingOption,
  Sku,
  User,
} from '../lib/types';
import type { OutboxRow } from './db';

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

/**
 * Server data with this device's unsent changes laid on top,
 * so edits made offline show up immediately.
 */
export function useCatalogData(session: Session | null) {
  const baseCatalog = useKv<Sku[]>('catalog', EMPTY);
  const serverChanges = useKv<CatalogChange[]>('changes', EMPTY);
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
    const userPatches = new Map<string, Partial<User['permissions']> & { active?: boolean }>();
    const byId = new Map(baseCatalog.map((s) => [s.id, s]));

    for (const { op } of outbox) {
      const who = { by: user?.id ?? '', byName: user?.name ?? '', privileged: !!user?.permissions.editCatalog };
      const base = { at: op.at, status: 'pending' as const, reviewedBy: '', reviewedAt: '', ...who };
      if (op.type === 'addProduct') {
        local.push({ ...base, id: op.id, type: 'add', skuId: op.skuId, name: op.name, weightG: op.weightG, category: op.category, mrp: op.mrp, oldMrp: 0 });
        byId.set(op.skuId, { id: op.skuId, name: op.name, weightG: op.weightG, mrp: op.mrp, category: op.category, unapproved: false, pendingMaster: true });
      } else if (op.type === 'changePrice') {
        const sku = byId.get(op.skuId);
        local.push({ ...base, id: op.id, type: 'price', skuId: op.skuId, name: sku?.name ?? '', weightG: sku?.weightG ?? 0, category: sku?.category ?? '', mrp: op.mrp, oldMrp: sku?.mrp ?? 0 });
      } else if (op.type === 'removeProduct') {
        removed.add(op.skuId);
      } else if (op.type === 'reviewChange') {
        reviewed.add(op.changeId);
      } else if (op.type === 'logCustomPrice') {
        localCustom.push({ id: op.id, at: op.at, by: who.by, byName: who.byName, ...op.entry });
      } else if (op.type === 'updateUser') {
        userPatches.set(op.userId, { ...userPatches.get(op.userId), ...op.patch });
      }
    }

    const catalog = buildCatalog(baseCatalog, local).filter((s) => !removed.has(s.id));
    const changes = [...serverChanges, ...local]
      .filter((c) => !reviewed.has(c.id) && !removed.has(c.skuId))
      .sort((a, b) => b.at.localeCompare(a.at));
    const customPrices = [...localCustom.reverse(), ...serverCustomPrices];
    const mergedUsers = users.map((u) => {
      const p = userPatches.get(u.id);
      if (!p) return u;
      const { active, ...perms } = p;
      return { ...u, active: active ?? u.active, permissions: { ...u.permissions, ...perms } };
    });
    return { catalog, changes, customPrices, packaging, users: mergedUsers, appSettings, pendingOps: outbox.length };
  }, [session, baseCatalog, serverChanges, serverCustomPrices, packaging, users, appSettings, outbox]);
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
