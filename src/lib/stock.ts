import type { EntryLine, ItemChange, ItemMerge, Recipe, StockEntry, StockItem, StockLevels, Unit } from './types';

// ---------- units ----------

export const UNITS: Unit[] = ['units', 'kg', 'g', 'L', 'ml'];

const FAMILY: Record<Unit, { family: string; factor: number }> = {
  units: { family: 'count', factor: 1 },
  kg: { family: 'mass', factor: 1000 },
  g: { family: 'mass', factor: 1 },
  L: { family: 'volume', factor: 1000 },
  ml: { family: 'volume', factor: 1 },
};

export const parseUnit = (raw: unknown): Unit => {
  const s = String(raw ?? '').trim().toLowerCase();
  if (['kg', 'kgs', 'kilo', 'kilos', 'kilogram', 'kilograms'].includes(s)) return 'kg';
  if (['g', 'gm', 'gms', 'gram', 'grams'].includes(s)) return 'g';
  if (['l', 'ltr', 'litre', 'litres', 'liter', 'liters'].includes(s)) return 'L';
  if (['ml', 'millilitre', 'millilitres'].includes(s)) return 'ml';
  return 'units';
};

/** Units an item counted in `unit` can be entered in (kg ↔ g, L ↔ ml). */
export const compatibleUnits = (unit: Unit): Unit[] => UNITS.filter((u) => FAMILY[u].family === FAMILY[unit].family);

export function convert(qty: number, from: Unit, to: Unit): number {
  if (FAMILY[from].family !== FAMILY[to].family) throw new Error(`Can't convert ${from} to ${to}`);
  return round3((qty * FAMILY[from].factor) / FAMILY[to].factor);
}

export const round3 = (n: number) => Math.round((n + Number.EPSILON) * 1000) / 1000;

const qtyFmt = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 3 });
export const formatQty = (qty: number, unit: Unit) => `${qtyFmt.format(round3(qty))} ${unit === 'units' ? (Math.abs(qty) === 1 ? 'unit' : 'units') : unit}`;

export function makeLine(item: StockItem, qty: number, unit: Unit): EntryLine {
  return { itemId: item.id, itemName: item.name, qty, unit, baseQty: convert(qty, unit, item.unit) };
}

// ---------- stock maths ----------

export interface Movement {
  warehouseId: string;
  itemId: string;
  /** Positive adds stock, negative removes it. In the item's own unit. */
  delta: number;
}

/** What an entry does to stock. A deletion undoes the entry it cancels. */
export function movements(entry: StockEntry, byId?: Map<string, StockEntry>): Movement[] {
  const mv = (wh: string, lines: EntryLine[], sign: 1 | -1) =>
    lines.map((l) => ({ warehouseId: wh, itemId: l.itemId, delta: sign * l.baseQty }));
  switch (entry.type) {
    case 'inward':
      return mv(entry.warehouseId, entry.lines, 1);
    case 'outward':
      return mv(entry.warehouseId, entry.lines, -1);
    case 'transfer':
      return [...mv(entry.warehouseId, entry.lines, -1), ...mv(entry.toWarehouseId, entry.lines, 1)];
    case 'manufacture':
      return [...mv(entry.warehouseId, entry.inputs, -1), ...mv(entry.warehouseId, entry.lines, 1)];
    case 'deletion': {
      const original = byId?.get(entry.deletes);
      if (!original || original.type === 'deletion') return [];
      return movements(original).map((m) => ({ ...m, delta: -m.delta }));
    }
  }
}

export function applyMovements(levels: StockLevels, list: Movement[]): StockLevels {
  for (const m of list) {
    const wh = (levels[m.warehouseId] ??= {});
    wh[m.itemId] = round3((wh[m.itemId] ?? 0) + m.delta);
  }
  return levels;
}

/** Where merged items now live: old item → new item, with the factor to convert quantities. */
export type Aliases = Map<string, { targetId: string; factor: number }>;

/** Builds the alias map from approved merges (following chains, e.g. A → B → C). */
export function mergeAliases(merges: ItemMerge[], units: Map<string, Unit>): Aliases {
  const direct = new Map<string, string>();
  for (const m of merges.filter((x) => x.status === 'approved').sort((a, b) => a.at.localeCompare(b.at))) {
    for (const src of m.sourceIds) if (src !== m.targetId) direct.set(src, m.targetId);
  }
  const out: Aliases = new Map();
  for (const src of direct.keys()) {
    let target = direct.get(src)!;
    for (let i = 0; i < 20 && direct.has(target); i++) target = direct.get(target)!;
    const from = units.get(src);
    const to = units.get(target);
    let factor = 1;
    if (from && to) {
      try {
        factor = convert(1, from, to);
      } catch {
        factor = 1;
      }
    }
    out.set(src, { targetId: target, factor });
  }
  return out;
}

/** Moves quantities of merged-away items onto the item they were merged into. */
export function applyAliases(list: Movement[], aliases?: Aliases): Movement[] {
  if (!aliases?.size) return list;
  return list.map((m) => {
    const a = aliases.get(m.itemId);
    return a ? { ...m, itemId: a.targetId, delta: round3(m.delta * a.factor) } : m;
  });
}

/** Stock on hand from the full ledger of entries. */
export function computeStock(entries: StockEntry[], aliases?: Aliases): StockLevels {
  const byId = new Map(entries.map((e) => [e.id, e]));
  const levels: StockLevels = {};
  for (const e of entries) applyMovements(levels, applyAliases(movements(e, byId), aliases));
  return levels;
}

/** Combined stock for an item across the given warehouses. */
export const totalFor = (levels: StockLevels, itemId: string, warehouseIds: string[]) =>
  round3(warehouseIds.reduce((sum, w) => sum + (levels[w]?.[itemId] ?? 0), 0));

/** Marks entries that a deletion entry has cancelled. */
export function markDeleted(entries: StockEntry[]): StockEntry[] {
  const deletedBy = new Map(entries.filter((e) => e.type === 'deletion').map((e) => [e.deletes, e.id]));
  return entries.map((e) => (deletedBy.has(e.id) ? { ...e, deletedBy: deletedBy.get(e.id) } : e));
}

/** Warehouses an entry touches (for permission checks and filtering). */
export const entryWarehouses = (e: StockEntry) => (e.type === 'transfer' ? [e.warehouseId, e.toWarehouseId] : [e.warehouseId]);

// ---------- recipes ----------

/**
 * Inputs needed to make `target` of the recipe's output, scaled from one batch.
 * e.g. recipe makes 100 bottles from 10 kg cashews → 250 bottles needs 25 kg.
 */
export function scaleRecipe(recipe: Recipe, target: number, items: Map<string, StockItem>): EntryLine[] {
  const factor = recipe.makes > 0 ? target / recipe.makes : 0;
  return recipe.inputs.flatMap((input) => {
    const item = items.get(input.itemId);
    if (!item) return [];
    return [makeLine(item, round3(input.qty * factor), input.unit)];
  });
}

// ---------- validation (shared by app and backend) ----------

export const OUTWARD_TYPES: { value: StockEntry['outwardType'] & string; label: string }[] = [
  { value: 'sale', label: 'Sale' },
  { value: 'expiry', label: 'Expiry' },
  { value: 'sampling', label: 'Sampling' },
  { value: 'other', label: 'Other' },
];

export const ENTRY_LABELS: Record<StockEntry['type'], string> = {
  inward: 'Stock inward',
  manufacture: 'Manufacturing',
  outward: 'Stock outward',
  transfer: 'Transfer',
  deletion: 'Deletion',
};

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Returns a problem to show the user, or null if the entry is complete. */
export function validateEntry(e: StockEntry): string | null {
  const linesOk = (lines: EntryLine[]) => lines.length > 0 && lines.every((l) => l.itemId && l.qty > 0);
  if (!e.warehouseId) return 'Choose a warehouse';
  if (!DATE.test(e.date)) return 'Enter the date';
  switch (e.type) {
    case 'inward':
      if (!e.party.trim()) return 'Enter the supplier or source';
      if (e.arrivalDate && !DATE.test(e.arrivalDate)) return 'Enter the date the goods arrived';
      if (!linesOk(e.lines)) return 'Add at least one item with a quantity';
      return null;
    case 'outward':
      if (!e.party.trim()) return 'Enter who it’s going to';
      if (!e.outwardType) return 'Choose the outward type';
      if (!DATE.test(e.dispatchDate)) return 'Enter the dispatch date';
      if (!linesOk(e.lines)) return 'Add at least one item with a quantity';
      return null;
    case 'transfer':
      if (!e.toWarehouseId) return 'Choose where it’s going';
      if (e.toWarehouseId === e.warehouseId) return 'Choose two different warehouses';
      if (!linesOk(e.lines)) return 'Add at least one item with a quantity';
      return null;
    case 'manufacture':
      if (!linesOk(e.lines)) return 'Choose what was made and how much';
      if (!linesOk(e.inputs)) return 'Add the raw materials and packaging used';
      return null;
    case 'deletion':
      return e.deletes ? null : 'Nothing to delete';
  }
}

// ---------- items ----------

/** Master items with pending app changes laid on top. */
export function buildItems(master: StockItem[], changes: ItemChange[]): StockItem[] {
  const map = new Map(master.map((i) => [i.id, { ...i }]));
  for (const c of changes.filter((x) => x.status === 'pending').sort((a, b) => a.at.localeCompare(b.at))) {
    const was = map.get(c.itemId);
    map.set(c.itemId, {
      id: c.itemId,
      name: c.name,
      unit: c.unit,
      category: c.category,
      pendingMaster: true,
      // A new item from someone without edit rights stays flagged until approved; an admin's edit clears it.
      unapproved: c.type === 'add' ? !c.privileged : (was?.unapproved ?? false) && !c.privileged,
      fromProduct: false,
    });
  }
  return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** Marks entries that were later corrected (edited) or deleted. */
export function markEdited(entries: StockEntry[]): Map<string, StockEntry> {
  const out = new Map<string, StockEntry>();
  for (const e of entries) if (e.replaces) out.set(e.replaces, e);
  return out;
}

export const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
