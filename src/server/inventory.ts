/**
 * Inventory backend: warehouses, stock items, recipes and the stock-entry ledger.
 * Stock is never stored; it is always worked out from the entries.
 */
import {
  buildItems,
  computeStock,
  convert,
  entryWarehouses,
  markDeleted,
  parseUnit,
  validateEntry,
  ENTRY_LABELS,
  formatQty,
} from '../lib/stock';
import type { EntryLine, ItemChange, Recipe, StockEntry, StockItem, User, Warehouse } from '../lib/types';
import type { InventoryData, Op } from './protocol';
import type { Row, TableStore } from './schema';

const MAX_ENTRIES_PULLED = 1500;

export class InventoryError extends Error {}

const str = (v: unknown) => (v == null ? '' : String(v));
const num = (v: unknown) => {
  const n = typeof v === 'number' ? v : parseFloat(str(v).replace(/[,\s]/g, ''));
  return Number.isFinite(n) ? n : 0;
};

export function warehouses(db: TableStore): Warehouse[] {
  return db
    .all('warehouses')
    .filter((r) => str(r.id) && str(r.name))
    .map((r) => ({ id: str(r.id), name: str(r.name).trim() }));
}

/** "All", or comma-separated warehouse names or IDs, as typed in the Users sheet. */
export function parseWarehouseList(raw: unknown, all: Warehouse[]): string[] {
  const text = str(raw).trim();
  if (!text) return [];
  if (/^all$/i.test(text)) return all.map((w) => w.id);
  const wanted = text.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  return all.filter((w) => wanted.includes(w.id.toLowerCase()) || wanted.includes(w.name.toLowerCase())).map((w) => w.id);
}

export function formatWarehouseList(ids: string[], all: Warehouse[]): string {
  if (all.length && all.every((w) => ids.includes(w.id))) return 'All';
  return all.filter((w) => ids.includes(w.id)).map((w) => w.name).join(', ');
}

/** Warehouses a user can see stock for. */
export const visibleWarehouses = (user: User, all: Warehouse[]) =>
  user.permissions.viewAllWarehouses ? all.map((w) => w.id) : user.permissions.warehouses;

const toItemChange = (r: Row): ItemChange => ({
  id: str(r.id),
  type: str(r.type) === 'add' ? 'add' : 'edit',
  itemId: str(r.itemId),
  name: str(r.name),
  unit: parseUnit(r.unit),
  category: str(r.category),
  oldName: str(r.oldName),
  oldUnit: str(r.oldUnit),
  oldCategory: str(r.oldCategory),
  at: str(r.at),
  by: str(r.by),
  byName: str(r.byName),
  status: (str(r.status) || 'pending') as ItemChange['status'],
  reviewedBy: str(r.reviewedBy),
  reviewedAt: str(r.reviewedAt),
});

export class Inventory {
  constructor(private db: TableStore) {}

  private itemChanges() {
    return this.db.all('itemChanges').map(toItemChange);
  }

  items(): StockItem[] {
    const master = this.db
      .all('items')
      .filter((r) => str(r.id) && str(r.name))
      .map((r): StockItem => ({ id: str(r.id), name: str(r.name).trim(), unit: parseUnit(r.unit), category: str(r.category).trim(), pendingMaster: false }));
    return buildItems(master, this.itemChanges());
  }

  /** Recipes sheet: one row per ingredient, grouped by the product made. Matched to items by name. */
  recipes(items = this.items()): Recipe[] {
    const byName = new Map(items.map((i) => [i.name.toLowerCase(), i]));
    const out = new Map<string, Recipe>();
    for (const r of this.db.all('recipes')) {
      const product = byName.get(str(r.product).trim().toLowerCase());
      const ingredient = byName.get(str(r.ingredient).trim().toLowerCase());
      if (!product || !ingredient || !(num(r.qty) > 0)) continue;
      const recipe = out.get(product.id) ?? { outputItemId: product.id, makes: 0, inputs: [] };
      if (num(r.makes) > 0) recipe.makes = num(r.makes);
      const unit = str(r.unit).trim() ? parseUnit(r.unit) : ingredient.unit;
      recipe.inputs.push({ itemId: ingredient.id, qty: num(r.qty), unit: sameFamily(unit, ingredient.unit) ? unit : ingredient.unit });
      out.set(product.id, recipe);
    }
    return [...out.values()].filter((r) => r.makes > 0 && r.inputs.length);
  }

  entries(): StockEntry[] {
    const list: StockEntry[] = [];
    for (const r of this.db.all('entries')) {
      try {
        list.push(JSON.parse(str(r.data)) as StockEntry);
      } catch {
        // a hand-edited row; skip it
      }
    }
    return list.sort((a, b) => a.at.localeCompare(b.at));
  }

  pull(user: User): InventoryData {
    const all = warehouses(this.db);
    const visible = new Set(visibleWarehouses(user, all));
    const items = this.items();
    const entries = this.entries();
    const stock = computeStock(entries);
    for (const w of Object.keys(stock)) if (!visible.has(w)) delete stock[w];
    const shown = markDeleted(entries)
      .filter((e) => entryWarehouses(e).some((w) => visible.has(w)))
      .reverse()
      .slice(0, MAX_ENTRIES_PULLED);
    return {
      warehouses: all,
      items,
      recipes: this.recipes(items),
      stock,
      entries: shown,
      itemChanges: user.permissions.approveMaster ? this.itemChanges().filter((c) => c.status === 'pending') : [],
    };
  }

  apply(user: User, op: Op, now: string) {
    const p = user.permissions;
    const require = (ok: boolean, what: string) => {
      if (!ok) throw new InventoryError(`You don't have permission to ${what}`);
    };
    switch (op.type) {
      case 'addEntry': {
        require(p.inventory, 'use inventory');
        const raw = op.entry;
        if (this.db.all('entries').some((r) => str(r.id) === raw.id)) return; // already received
        if (raw.type === 'deletion') throw new InventoryError('Use delete for that');
        const all = warehouses(this.db);
        const allowed = new Set(p.warehouses);
        const whs = entryWarehouses(raw);
        if (!whs.every((w) => all.some((x) => x.id === w))) throw new InventoryError('Unknown warehouse');
        // Transfers: you need to be assigned to the warehouse it leaves from or the one it arrives at.
        const ok = raw.type === 'transfer' ? whs.some((w) => allowed.has(w)) : allowed.has(raw.warehouseId);
        require(ok, 'make entries for that warehouse');
        const items = new Map(this.items().map((i) => [i.id, i]));
        const fix = (lines: EntryLine[]) =>
          (lines ?? []).map((l) => {
            const item = items.get(l.itemId);
            if (!item) throw new InventoryError(`Unknown item: ${l.itemName || l.itemId}`);
            const qty = num(l.qty);
            const unit = sameFamily(parseUnit(l.unit), item.unit) ? parseUnit(l.unit) : item.unit;
            return { itemId: item.id, itemName: item.name, qty, unit, baseQty: convert(qty, unit, item.unit) };
          });
        const entry: StockEntry = {
          ...raw,
          by: user.id,
          byName: user.name,
          lines: fix(raw.lines),
          inputs: raw.type === 'manufacture' ? fix(raw.inputs) : [],
          deletes: '',
        };
        delete entry.deletedBy;
        const problem = validateEntry(entry);
        if (problem) throw new InventoryError(problem);
        this.db.append('entries', this.entryRow(entry, all));
        return;
      }
      case 'deleteEntry': {
        require(p.inventory, 'use inventory');
        const entries = this.entries();
        if (entries.some((e) => e.id === op.deletionId)) return; // already received
        const original = entries.find((e) => e.id === op.entryId);
        if (!original) throw new InventoryError('Entry not found');
        if (original.type === 'deletion') throw new InventoryError('A deletion can’t be deleted');
        if (entries.some((e) => e.type === 'deletion' && e.deletes === original.id)) return; // already deleted
        require(original.by === user.id || p.deleteOthersEntries, "delete other people's entries");
        const deletion: StockEntry = {
          ...original,
          id: op.deletionId,
          type: 'deletion',
          at: op.at,
          date: op.at.slice(0, 10),
          by: user.id,
          byName: user.name,
          description: '',
          deletes: original.id,
        };
        this.db.append('entries', this.entryRow(deletion, warehouses(this.db)));
        return;
      }
      case 'saveItem': {
        require(p.editStockItems, 'edit stock items');
        if (this.itemChanges().some((c) => c.id === op.id)) return;
        const name = str(op.name).trim();
        if (!name) throw new InventoryError('Item name is required');
        const items = this.items();
        const clash = items.find((i) => i.name.toLowerCase() === name.toLowerCase() && i.id !== op.itemId);
        if (clash) throw new InventoryError(`${name} already exists`);
        const current = items.find((i) => i.id === op.itemId);
        if (!op.isNew && !current) throw new InventoryError('Item not found');
        if (op.isNew && current) return;
        this.db.append('itemChanges', {
          id: op.id,
          type: op.isNew ? 'add' : 'edit',
          itemId: op.itemId,
          name,
          unit: parseUnit(op.unit),
          category: str(op.category).trim(),
          oldName: current?.name ?? '',
          oldUnit: current?.unit ?? '',
          oldCategory: current?.category ?? '',
          at: op.at,
          by: user.id,
          byName: user.name,
          status: 'pending',
          reviewedBy: '',
          reviewedAt: '',
        });
        return;
      }
      case 'reviewItemChange': {
        require(p.approveMaster, 'approve changes');
        const change = this.itemChanges().find((c) => c.id === op.changeId);
        if (!change) throw new InventoryError('Change not found');
        if (change.status !== 'pending') return;
        const reviewed = { reviewedBy: user.name, reviewedAt: now };
        if (op.decision === 'reject') {
          if (change.type === 'add' && this.entries().some((e) => [...e.lines, ...e.inputs].some((l) => l.itemId === change.itemId))) {
            throw new InventoryError(`${change.name} already has stock entries, so it can’t be rejected. Edit it instead.`);
          }
          this.db.update('itemChanges', change.id, { status: 'rejected', ...reviewed });
          return;
        }
        const inMaster = this.db.all('items').some((r) => str(r.id) === change.itemId);
        const row = { id: change.itemId, name: change.name, unit: change.unit, category: change.category };
        if (inMaster) this.db.update('items', change.itemId, row);
        else this.db.append('items', row);
        // Older pending edits to the same item are now out of date.
        for (const c of this.itemChanges()) {
          if (c.status === 'pending' && c.itemId === change.itemId && c.at <= change.at) {
            this.db.update('itemChanges', c.id, { status: 'approved', ...reviewed });
          }
        }
        return;
      }
    }
  }

  private entryRow(e: StockEntry, all: Warehouse[]): Row {
    const name = (id: string) => all.find((w) => w.id === id)?.name ?? id;
    const lines = (ls: EntryLine[]) => ls.map((l) => `${l.itemName} ${formatQty(l.qty, l.unit)}`).join(', ');
    const summary =
      e.type === 'manufacture'
        ? `Made ${lines(e.lines)} from ${lines(e.inputs)}`
        : e.type === 'transfer'
          ? `${lines(e.lines)} → ${name(e.toWarehouseId)}`
          : e.type === 'deletion'
            ? `Cancels entry ${e.deletes}: ${lines(e.lines)}`
            : `${ENTRY_LABELS[e.type]}: ${lines(e.lines)}`;
    return {
      id: e.id,
      type: e.type === 'outward' && e.outwardType ? `outward (${e.outwardType})` : e.type,
      date: e.date,
      warehouse: name(e.warehouseId),
      summary: e.description ? `${summary} — ${e.description}` : summary,
      party: e.party,
      byName: e.byName,
      at: e.at,
      deletes: e.deletes,
      data: JSON.stringify(e),
    };
  }
}

function sameFamily(a: string, b: string) {
  try {
    convert(1, a as never, b as never);
    return true;
  } catch {
    return false;
  }
}

