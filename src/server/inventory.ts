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
  mergeAliases,
  parseUnit,
  validateEntry,
  ENTRY_LABELS,
  formatQty,
  type Aliases,
} from '../lib/stock';
import { skuLabel } from '../lib/defaults';
import type { EntryLine, ItemChange, ItemMerge, Recipe, Sku, StockEntry, StockItem, User, Warehouse } from '../lib/types';
import type { InventoryData, Op } from './protocol';
import type { Row, TableStore } from './schema';

const MAX_ENTRIES_PULLED = 1500;
const MAX_HISTORY = 150;
/** Sales products appear in Inventory under this ID prefix. */
export const PRODUCT_PREFIX = 'sku:';

export class InventoryError extends Error {}

const str = (v: unknown) => (v == null ? '' : String(v));
const num = (v: unknown) => {
  const n = typeof v === 'number' ? v : parseFloat(str(v).replace(/[,\s]/g, ''));
  return Number.isFinite(n) ? n : 0;
};
const bool = (v: unknown) => v === true || /^(true|yes|y|1)$/i.test(str(v).trim());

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
  all.map((w) => w.id).filter((id) => user.permissions.viewWarehouses.includes(id) || user.permissions.warehouses.includes(id));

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
  // Rows written before this column existed came from people with edit rights.
  privileged: r.privileged === '' || r.privileged == null ? true : bool(r.privileged),
  status: (str(r.status) || 'pending') as ItemChange['status'],
  reviewedBy: str(r.reviewedBy),
  reviewedAt: str(r.reviewedAt),
});

const toMerge = (r: Row): ItemMerge => ({
  id: str(r.id),
  targetId: str(r.targetId),
  targetName: str(r.targetName),
  sourceIds: str(r.sourceIds).split(',').map((x) => x.trim()).filter(Boolean),
  sourceNames: str(r.sourceNames).split(' | ').filter(Boolean),
  newName: str(r.newName) || undefined,
  at: str(r.at),
  by: str(r.by),
  byName: str(r.byName),
  status: (str(r.status) || 'pending') as ItemMerge['status'],
  reviewedBy: str(r.reviewedBy),
  reviewedAt: str(r.reviewedAt),
});

function sameFamily(a: string, b: string) {
  try {
    convert(1, a as never, b as never);
    return true;
  } catch {
    return false;
  }
}

export class Inventory {
  constructor(
    private db: TableStore,
    /** Sales products, so anything sold can also be stocked. */
    private products: () => Sku[] = () => [],
  ) {}

  private itemChanges() {
    return this.db.all('itemChanges').map(toItemChange);
  }

  merges(): ItemMerge[] {
    return this.db.all('merges').map(toMerge);
  }

  /** Names for admin history. */
  describeChange(id: string) {
    const c = this.itemChanges().find((x) => x.id === id);
    return c ? `${c.type === 'add' ? 'new item' : 'item edit'}: ${c.name} (by ${c.byName})` : id;
  }
  describeMerge(id: string) {
    const m = this.merges().find((x) => x.id === id);
    return m ? `${m.sourceNames.join(', ')} → ${m.newName || m.targetName}` : id;
  }
  itemName(id: string) {
    return this.allItems().find((i) => i.id === id)?.name ?? id;
  }

  categories(): string[] {
    return this.db
      .all('categories')
      .map((r) => str(r.name).trim())
      .filter(Boolean);
  }

  /** Every item, including ones merged away (needed to read old entries). */
  private allItems(): StockItem[] {
    const master = this.db
      .all('items')
      .filter((r) => str(r.id) && str(r.name))
      .map((r): StockItem => ({
        id: str(r.id),
        name: str(r.name).trim(),
        unit: parseUnit(r.unit),
        category: str(r.category).trim(),
        pendingMaster: false,
        unapproved: false,
        fromProduct: false,
      }));
    const stock = buildItems(master, this.itemChanges());
    const names = new Set(stock.map((i) => i.name.toLowerCase()));
    const fromSales = this.products()
      .map((s): StockItem => ({
        id: PRODUCT_PREFIX + s.id,
        name: skuLabel(s.name, s.weightG),
        unit: 'units',
        category: s.category || 'Finished goods',
        pendingMaster: s.pendingMaster,
        unapproved: s.unapproved,
        fromProduct: true,
      }))
      // A stock item with the same name already covers it.
      .filter((i) => !names.has(i.name.toLowerCase()));
    return [...stock, ...fromSales].sort((a, b) => a.name.localeCompare(b.name));
  }

  aliases(all = this.allItems()): Aliases {
    return mergeAliases(this.merges(), new Map(all.map((i) => [i.id, i.unit])));
  }

  /** Items people can pick: merged-away items are left out. */
  items(all = this.allItems(), aliases = this.aliases(all)): StockItem[] {
    return all.filter((i) => !aliases.has(i.id));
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
    const everyItem = this.allItems();
    const aliases = this.aliases(everyItem);
    const items = this.items(everyItem, aliases);
    const entries = this.entries();
    const stock = computeStock(entries, aliases);
    for (const w of Object.keys(stock)) if (!visible.has(w)) delete stock[w];
    const shown = markDeleted(entries)
      .filter((e) => entryWarehouses(e).some((w) => visible.has(w)))
      .reverse()
      .slice(0, MAX_ENTRIES_PULLED);
    const approver = user.permissions.approveMaster;
    const changes = approver ? this.itemChanges() : [];
    const merges = approver ? this.merges() : [];
    return {
      warehouses: all,
      items,
      recipes: this.recipes(items),
      stock,
      entries: shown,
      categories: this.categories(),
      itemChanges: changes.filter((c) => c.status === 'pending'),
      merges: merges.filter((m) => m.status === 'pending'),
      itemHistory: changes.filter((c) => c.status !== 'pending').sort((a, b) => b.reviewedAt.localeCompare(a.reviewedAt)).slice(0, MAX_HISTORY),
      mergeHistory: merges.filter((m) => m.status !== 'pending').sort((a, b) => b.reviewedAt.localeCompare(a.reviewedAt)).slice(0, MAX_HISTORY),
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
        const existing = this.entries();
        if (existing.some((e) => e.id === raw.id)) return; // already received
        if (raw.type === 'deletion') throw new InventoryError('Use delete for that');
        const all = warehouses(this.db);
        const allowed = new Set(p.warehouses);
        const whs = entryWarehouses(raw);
        if (!whs.every((w) => all.some((x) => x.id === w))) throw new InventoryError('Unknown warehouse');
        // Transfers: you need to be assigned to the warehouse it leaves from or the one it arrives at.
        const ok = raw.type === 'transfer' ? whs.some((w) => allowed.has(w)) : allowed.has(raw.warehouseId);
        require(ok, 'make entries for that warehouse');

        // Correcting an earlier entry: it's deleted (on the record) and replaced by this one.
        let original: StockEntry | undefined;
        if (raw.replaces) {
          original = existing.find((e) => e.id === raw.replaces);
          if (!original || original.type === 'deletion') throw new InventoryError('The entry being edited no longer exists');
          if (existing.some((e) => e.type === 'deletion' && e.deletes === original!.id)) throw new InventoryError('That entry was already deleted or edited');
          require(original.by === user.id || p.deleteOthersEntries, "edit other people's entries");
        }

        // New items typed in with this entry. They only come into being now that the entry is saved.
        const known = this.allItems();
        const newItems = raw.type === 'inward' ? raw.newItems ?? [] : [];
        const categories = this.categories();
        const created: StockItem[] = [];
        for (const spec of newItems) {
          const name = str(spec.name).trim();
          if (!name) throw new InventoryError('New items need a name');
          if ([...known, ...created].some((i) => i.name.toLowerCase() === name.toLowerCase())) throw new InventoryError(`${name} already exists — pick it from the list`);
          if (categories.length && spec.category && !categories.includes(spec.category)) throw new InventoryError(`Unknown category: ${spec.category}`);
          created.push({ id: spec.itemId, name, unit: parseUnit(spec.unit), category: str(spec.category), pendingMaster: true, unapproved: !p.editStockItems, fromProduct: false });
        }

        const items = new Map([...this.items(known), ...created].map((i) => [i.id, i]));
        const fix = (lines: EntryLine[]) =>
          (lines ?? []).map((l) => {
            const item = items.get(l.itemId);
            if (!item) throw new InventoryError(`Unknown item: ${l.itemName || l.itemId}`);
            const qty = num(l.qty);
            const unit = parseUnit(l.unit);
            if (!sameFamily(unit, item.unit)) throw new InventoryError(`${item.name} is counted in ${item.unit}, so it can’t be entered in ${unit}`);
            return { itemId: item.id, itemName: item.name, qty, unit, baseQty: convert(qty, unit, item.unit) };
          });
        const entry: StockEntry = {
          ...raw,
          by: user.id,
          byName: user.name,
          lines: fix(raw.lines),
          inputs: raw.type === 'manufacture' ? fix(raw.inputs) : [],
          deletes: '',
          newItems: created.length ? newItems : undefined,
        };
        delete entry.deletedBy;
        const problem = validateEntry(entry);
        if (problem) throw new InventoryError(problem);

        created.forEach((item, i) =>
          this.db.append('itemChanges', this.itemChangeRow(user, `${raw.id}-item${i}`, op.at, 'add', item, undefined)),
        );
        if (original) {
          this.db.append('entries', this.entryRow({ ...original, id: `${raw.id}-del`, type: 'deletion', at: op.at, date: op.at.slice(0, 10), by: user.id, byName: user.name, description: 'Edited', deletes: original.id }, all));
        }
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
        if (op.itemId.startsWith(PRODUCT_PREFIX)) throw new InventoryError('Sales products are edited in Sales → Admin → Products');
        const items = this.allItems();
        const clash = items.find((i) => i.name.toLowerCase() === name.toLowerCase() && i.id !== op.itemId);
        if (clash) throw new InventoryError(`${name} already exists`);
        const categories = this.categories();
        if (categories.length && op.category && !categories.includes(op.category)) throw new InventoryError(`Unknown category: ${op.category}`);
        const current = items.find((i) => i.id === op.itemId);
        if (!op.isNew && !current) throw new InventoryError('Item not found');
        if (op.isNew && current) return;
        const item: StockItem = { id: op.itemId, name, unit: parseUnit(op.unit), category: str(op.category).trim(), pendingMaster: true, unapproved: false, fromProduct: false };
        this.db.append('itemChanges', this.itemChangeRow(user, op.id, op.at, op.isNew ? 'add' : 'edit', item, current));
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
            throw new InventoryError(`${change.name} already has stock entries, so it can’t be rejected. Edit it, or merge it into the right item.`);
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
      case 'saveCategories': {
        require(p.approveMaster, 'manage categories');
        const names = [...new Set(op.names.map((n) => str(n).trim()).filter(Boolean))];
        this.db.replaceAll('categories', names.map((name, i) => ({ id: `c${i + 1}`, name })));
        return;
      }
      case 'requestMerge': {
        require(p.approveMaster, 'merge items');
        if (this.merges().some((m) => m.id === op.mergeId)) return;
        const items = this.items();
        const target = items.find((i) => i.id === op.targetId);
        const sources = op.sourceIds.filter((id) => id !== op.targetId).map((id) => items.find((i) => i.id === id));
        if (!target) throw new InventoryError('Choose the item to keep');
        if (!sources.length || sources.some((s) => !s)) throw new InventoryError('Choose at least one other item to merge into it');
        const newName = str(op.newName).trim();
        if (newName && newName !== target.name) {
          if (target.fromProduct) throw new InventoryError('Sales products are renamed in Sales → Admin → Products');
          if (items.some((i) => i.id !== target.id && !op.sourceIds.includes(i.id) && i.name.toLowerCase() === newName.toLowerCase())) throw new InventoryError(`${newName} already exists`);
        }
        for (const s of sources) {
          if (!sameFamily(s!.unit, target.unit)) throw new InventoryError(`${s!.name} is counted in ${s!.unit} and ${target.name} in ${target.unit}, so they can’t be merged`);
        }
        this.db.append('merges', {
          id: op.mergeId,
          targetId: target.id,
          targetName: target.name,
          sourceIds: sources.map((s) => s!.id).join(','),
          sourceNames: sources.map((s) => s!.name).join(' | '),
          newName: str(op.newName).trim() && str(op.newName).trim() !== target.name ? str(op.newName).trim() : '',
          at: op.at,
          by: user.id,
          byName: user.name,
          status: 'pending',
          reviewedBy: '',
          reviewedAt: '',
        });
        return;
      }
      case 'reviewMerge': {
        require(p.approveMaster, 'approve merges');
        const merge = this.merges().find((m) => m.id === op.mergeId);
        if (!merge) throw new InventoryError('Merge not found');
        if (merge.status !== 'pending') return;
        if (op.decision === 'approve') {
          const live = new Set(this.items().map((i) => i.id));
          if (!live.has(merge.targetId) || merge.sourceIds.some((id) => !live.has(id))) {
            throw new InventoryError('One of these items has changed since the merge was set up. Reject it and set it up again.');
          }
        }
        if (op.decision === 'approve' && merge.newName && !merge.targetId.startsWith(PRODUCT_PREFIX)) {
          // The kept item takes the name chosen for the merged item.
          if (this.db.all('items').some((r) => str(r.id) === merge.targetId)) this.db.update('items', merge.targetId, { name: merge.newName });
          const pendingAdd = this.itemChanges().find((c) => c.itemId === merge.targetId && c.status === 'pending');
          if (pendingAdd) this.db.update('itemChanges', pendingAdd.id, { name: merge.newName });
        }
        this.db.update('merges', merge.id, { status: op.decision === 'approve' ? 'approved' : 'rejected', reviewedBy: user.name, reviewedAt: now });
        return;
      }
    }
  }

  private itemChangeRow(user: User, id: string, at: string, type: 'add' | 'edit', item: StockItem, current: StockItem | undefined): Row {
    return {
      id,
      type,
      itemId: item.id,
      name: item.name,
      unit: item.unit,
      category: item.category,
      oldName: current?.name ?? '',
      oldUnit: current?.unit ?? '',
      oldCategory: current?.category ?? '',
      at,
      by: user.id,
      byName: user.name,
      privileged: user.permissions.editStockItems,
      status: 'pending',
      reviewedBy: '',
      reviewedAt: '',
    };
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
            ? `${e.description === 'Edited' ? 'Edited' : 'Cancels'} entry ${e.deletes}: ${lines(e.lines)}`
            : `${ENTRY_LABELS[e.type]}: ${lines(e.lines)}`;
    return {
      id: e.id,
      type: e.type === 'outward' && e.outwardType ? `outward (${e.outwardType})` : e.type,
      date: e.arrivalDate || e.date,
      warehouse: name(e.warehouseId),
      summary: e.description && e.type !== 'deletion' ? `${summary} — ${e.description}` : summary,
      party: e.party,
      byName: e.byName,
      at: e.at,
      deletes: e.deletes,
      data: JSON.stringify(e),
    };
  }
}
