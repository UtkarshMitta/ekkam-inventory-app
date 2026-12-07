import type { CatalogChange, Sku } from './types';

/**
 * The catalog everyone sees: master sheet rows with pending changes laid on top.
 * New products and price changes show up straight away; ones made by users without
 * edit rights are flagged "unapproved" until someone approves them.
 */
export function buildCatalog(base: Sku[], changes: CatalogChange[]): Sku[] {
  const map = new Map(base.map((s) => [s.id, { ...s }]));
  const pending = changes.filter((c) => c.status === 'pending').sort((a, b) => a.at.localeCompare(b.at));
  for (const c of pending) {
    if (c.type === 'add') {
      map.set(c.skuId, {
        id: c.skuId,
        name: c.name,
        weightG: c.weightG,
        mrp: c.mrp,
        category: c.category,
        unapproved: !c.privileged,
        pendingMaster: true,
      });
    } else {
      const sku = map.get(c.skuId);
      if (!sku) continue;
      if (c.type === 'edit') {
        sku.name = c.name;
        sku.weightG = c.weightG;
        sku.category = c.category;
      }
      sku.mrp = c.mrp;
      sku.pendingMaster = true;
      // Latest change decides: an admin re-pricing an item clears the flag.
      sku.unapproved = !c.privileged;
    }
  }
  return [...map.values()].sort(
    (a, b) => a.name.localeCompare(b.name) || a.weightG - b.weightG,
  );
}

/** Distinct product names with their available weights, for autocomplete. */
export function productNames(catalog: Sku[]): Map<string, Sku[]> {
  const byName = new Map<string, Sku[]>();
  for (const s of catalog) {
    const key = s.name.trim();
    const list = byName.get(key) ?? [];
    list.push(s);
    byName.set(key, list);
  }
  for (const list of byName.values()) list.sort((a, b) => a.weightG - b.weightG);
  return byName;
}

/** Autocomplete matches: names starting with the query first, then names containing it. */
export function searchNames(names: string[], query: string, limit = 8): string[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const starts: string[] = [];
  const contains: string[] = [];
  for (const n of names) {
    const l = n.toLowerCase();
    if (l.startsWith(q)) starts.push(n);
    else if (l.split(/\s+/).some((w) => w.startsWith(q)) || l.includes(q)) contains.push(n);
  }
  return [...starts.sort(), ...contains.sort()].slice(0, limit);
}
