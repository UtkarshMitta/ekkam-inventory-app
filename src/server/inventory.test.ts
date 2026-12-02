import { describe, expect, it } from 'vitest';
import { Server } from './core';
import { MemoryStore, memoryEnv } from './memoryStore';
import { demoSeed } from './demoSeed';
import type { Op, PullResponse } from './protocol';
import { computeStock, convert, formatQty, makeLine, scaleRecipe, validateEntry } from '../lib/stock';
import type { StockEntry, StockItem } from '../lib/types';

function setup() {
  const db = new MemoryStore(demoSeed);
  const server = new Server(db, memoryEnv());
  const token = (userId: string) => {
    const r = server.handle({ action: 'login', userId, pin: '1234' });
    if (!r.ok) throw new Error(r.error);
    return (r.data as { token: string }).token;
  };
  const tokens = { admin: token('u1'), sales: token('u2'), senior: token('u3'), godown: token('u4') };
  const push = (t: string, ...ops: Op[]) => {
    const r = server.handle({ action: 'push', token: t, ops });
    if (!r.ok) throw new Error(r.error);
    return r.data as { ok: boolean; error?: string }[];
  };
  const pull = (t: string) => {
    const r = server.handle({ action: 'pull', token: t });
    if (!r.ok) throw new Error(r.error);
    return r.data as PullResponse;
  };
  return { db, push, pull, ...tokens };
}

const item = (id: string, unit: StockItem['unit'] = 'kg'): StockItem => ({ id, name: id, unit, category: '', pendingMaster: false });

const entry = (patch: Partial<StockEntry>): StockEntry => ({
  id: 'x',
  type: 'inward',
  at: '2026-12-02T10:00:00.000Z',
  date: '2026-12-02',
  by: '',
  byName: '',
  warehouseId: 'w1',
  toWarehouseId: '',
  party: 'Supplier',
  outwardType: '',
  dispatchDate: '',
  description: '',
  lines: [],
  inputs: [],
  deletes: '',
  ...patch,
});

describe('stock maths', () => {
  it('converts between compatible units only', () => {
    expect(convert(2500, 'g', 'kg')).toBe(2.5);
    expect(convert(1.5, 'L', 'ml')).toBe(1500);
    expect(() => convert(1, 'kg', 'units')).toThrow();
    expect(formatQty(1, 'units')).toBe('1 unit');
    expect(formatQty(1234.5, 'kg')).toBe('1,234.5 kg');
  });

  it('works out stock from inward, outward, transfer, manufacture and deletion entries', () => {
    const cashew = item('cashew');
    const bottle = item('bottle', 'units');
    const product = item('product', 'units');
    const entries = [
      entry({ id: 'a', lines: [makeLine(cashew, 10, 'kg'), makeLine(bottle, 100, 'units')] }),
      entry({ id: 'b', type: 'transfer', toWarehouseId: 'w2', lines: [makeLine(cashew, 4000, 'g')] }),
      entry({ id: 'c', type: 'manufacture', warehouseId: 'w2', lines: [makeLine(product, 40, 'units')], inputs: [makeLine(cashew, 4, 'kg')] }),
      entry({ id: 'd', type: 'outward', warehouseId: 'w1', lines: [makeLine(bottle, 30, 'units')] }),
      entry({ id: 'e', type: 'deletion', deletes: 'd', lines: [makeLine(bottle, 30, 'units')] }),
    ];
    expect(computeStock(entries)).toEqual({
      w1: { cashew: 6, bottle: 100 },
      w2: { cashew: 0, product: 40 },
    });
  });

  it('scales a recipe to the target output', () => {
    const items = new Map([['cashew', item('cashew')], ['bottle', item('bottle', 'units')]]);
    const lines = scaleRecipe(
      { outputItemId: 'out', makes: 100, inputs: [{ itemId: 'cashew', qty: 10, unit: 'kg' }, { itemId: 'bottle', qty: 100, unit: 'units' }] },
      250,
      items,
    );
    expect(lines.map((l) => [l.itemId, l.qty])).toEqual([['cashew', 25], ['bottle', 250]]);
  });

  it('checks the mandatory fields for each entry type', () => {
    const line = [makeLine(item('a'), 1, 'kg')];
    expect(validateEntry(entry({ party: '', lines: line }))).toMatch(/supplier/);
    expect(validateEntry(entry({ lines: line }))).toBeNull();
    expect(validateEntry(entry({ type: 'outward', lines: line, outwardType: 'sale' }))).toMatch(/dispatch/);
    expect(validateEntry(entry({ type: 'transfer', toWarehouseId: 'w1', lines: line }))).toMatch(/different/);
    expect(validateEntry(entry({ type: 'manufacture', lines: line }))).toMatch(/raw materials/);
  });
});

describe('inventory backend', () => {
  it('serves demo stock worked out from the entries', () => {
    const { pull, admin } = setup();
    const inv = pull(admin).inventory!;
    expect(inv.stock.w1.i01).toBe(30);
    expect(inv.stock.w2.i03).toBe(5.5);
    expect(inv.stock.w3.i11).toBe(280);
    expect(inv.recipes.find((r) => r.outputItemId === 'i10')).toMatchObject({ makes: 100, inputs: [{ itemId: 'i01', qty: 10 }, { itemId: 'i06', qty: 100 }] });
  });

  it('limits what people see to their warehouses, and hides inventory from sales-only users', () => {
    const { pull, godown, sales, senior } = setup();
    const inv = pull(godown).inventory!;
    expect(Object.keys(inv.stock)).toEqual(['w1']);
    expect(inv.entries.every((e) => e.warehouseId === 'w1' || e.toWarehouseId === 'w1')).toBe(true);
    expect(pull(sales).inventory).toBeNull();
    expect(Object.keys(pull(senior).inventory!.stock).sort()).toEqual(['w1', 'w2', 'w3']);
  });

  it('only lets people make entries for their assigned warehouses', () => {
    const { push, pull, godown } = setup();
    const items = new Map(pull(godown).inventory!.items.map((i) => [i.id, i]));
    const ok = entry({ id: 'n1', warehouseId: 'w1', lines: [makeLine(items.get('i01')!, 5, 'kg')] });
    expect(push(godown, { type: 'addEntry', id: 'o1', at: ok.at, entry: ok })[0].ok).toBe(true);
    const other = { ...ok, id: 'n2', warehouseId: 'w2' };
    expect(push(godown, { type: 'addEntry', id: 'o2', at: ok.at, entry: other })[0]).toMatchObject({ ok: false });
    // A transfer from their own warehouse is fine.
    const transfer = { ...ok, id: 'n3', type: 'transfer' as const, toWarehouseId: 'w2', party: '' };
    expect(push(godown, { type: 'addEntry', id: 'o3', at: ok.at, entry: transfer })[0].ok).toBe(true);
    expect(pull(godown).inventory!.stock.w1.i01).toBe(30);
  });

  it('records deletions as their own entry and reverses the stock', () => {
    const { push, pull, godown, admin } = setup();
    // Godown staff can delete their own entry but not someone else's.
    expect(push(godown, { type: 'deleteEntry', id: 'd0', at: '2026-12-02T11:00:00.000Z', entryId: 'e03', deletionId: 'del0' })[0]).toMatchObject({ ok: false });
    expect(push(godown, { type: 'deleteEntry', id: 'd1', at: '2026-12-02T11:00:00.000Z', entryId: 'e09', deletionId: 'del1' })[0].ok).toBe(true);
    const inv = pull(admin).inventory!;
    expect(inv.stock.w1.i09).toBe(300);
    expect(inv.entries.find((e) => e.id === 'e09')!.deletedBy).toBe('del1');
    expect(inv.entries.find((e) => e.id === 'del1')).toMatchObject({ type: 'deletion', deletes: 'e09', byName: 'Godown Staff (demo)' });
    // Deleting again does nothing; deleting a deletion is refused.
    expect(push(admin, { type: 'deleteEntry', id: 'd2', at: '2026-12-02T12:00:00.000Z', entryId: 'e09', deletionId: 'del2' })[0].ok).toBe(true);
    expect(push(admin, { type: 'deleteEntry', id: 'd3', at: '2026-12-02T12:00:00.000Z', entryId: 'del1', deletionId: 'del3' })[0].ok).toBe(false);
    expect(pull(admin).inventory!.stock.w1.i09).toBe(300);
  });

  it('shows item edits straight away and writes them to the master on approval', () => {
    const { push, pull, admin, godown, db } = setup();
    expect(push(godown, { type: 'saveItem', id: 's0', at: '2026-12-02T10:00:00.000Z', itemId: 'i13', name: 'Thepla Crisps 160g', unit: 'units', category: 'Finished goods', isNew: false })[0].ok).toBe(false);
    push(admin, { type: 'saveItem', id: 's1', at: '2026-12-02T10:00:00.000Z', itemId: 'i13', name: 'Thepla Crisps 160g', unit: 'units', category: 'Finished goods', isNew: false });
    expect(pull(godown).inventory!.items.find((i) => i.id === 'i13')).toMatchObject({ name: 'Thepla Crisps 160g', pendingMaster: true });
    expect(db.all('items').find((r) => r.id === 'i13')!.name).toBe('Thepla Crisps 70g');
    push(admin, { type: 'reviewItemChange', id: 'r1', at: '2026-12-02T11:00:00.000Z', changeId: 's1', decision: 'approve' });
    expect(db.all('items').find((r) => r.id === 'i13')!.name).toBe('Thepla Crisps 160g');
    expect(pull(admin).inventory!.itemChanges).toHaveLength(0);
  });

  it('stores warehouse assignments by name in the Users sheet', () => {
    const { push, pull, admin, db } = setup();
    push(admin, { type: 'updateUser', id: 'x', at: '2026-12-02T10:00:00.000Z', userId: 'u4', patch: { warehouses: ['w1', 'w3'] } });
    expect(db.all('users').find((u) => u.id === 'u4')!.warehouses).toBe('Main Godown, Dispatch Hub');
    expect(pull(admin).users.find((u) => u.id === 'u4')!.permissions.warehouses).toEqual(['w1', 'w3']);
  });
});
