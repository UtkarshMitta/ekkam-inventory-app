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

const item = (id: string, unit: StockItem['unit'] = 'kg'): StockItem => ({ id, name: id, unit, category: '', pendingMaster: false, unapproved: false, fromProduct: false });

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
    expect(push(godown, { type: 'saveItem', id: 's0', at: '2026-12-02T10:00:00.000Z', itemId: 'i13', name: 'Thepla Crisps 75g', unit: 'units', category: 'Finished goods', isNew: false })[0].ok).toBe(false);
    push(admin, { type: 'saveItem', id: 's1', at: '2026-12-02T10:00:00.000Z', itemId: 'i13', name: 'Thepla Crisps 75g', unit: 'units', category: 'Finished goods', isNew: false });
    expect(pull(godown).inventory!.items.find((i) => i.id === 'i13')).toMatchObject({ name: 'Thepla Crisps 75g', pendingMaster: true });
    expect(db.all('items').find((r) => r.id === 'i13')!.name).toBe('Thepla Crisps 70g');
    push(admin, { type: 'reviewItemChange', id: 'r1', at: '2026-12-02T11:00:00.000Z', changeId: 's1', decision: 'approve' });
    expect(db.all('items').find((r) => r.id === 'i13')!.name).toBe('Thepla Crisps 75g');
    expect(pull(admin).inventory!.itemChanges).toHaveLength(0);
  });

  it('stores warehouse assignments by name in the Users sheet', () => {
    const { push, pull, admin, db } = setup();
    push(admin, { type: 'updateUser', id: 'x', at: '2026-12-02T10:00:00.000Z', userId: 'u4', patch: { warehouses: ['w1', 'w3'] } });
    expect(db.all('users').find((u) => u.id === 'u4')!.warehouses).toBe('Main Godown, Dispatch Hub');
    expect(pull(admin).users.find((u) => u.id === 'u4')!.permissions.warehouses).toEqual(['w1', 'w3']);
  });
});

describe('inventory corrections', () => {
  const at = '2026-12-07T10:00:00.000Z';

  it('lists Sales products as items that can be stocked', () => {
    const { pull, godown } = setup();
    const items = pull(godown).inventory!.items;
    const almonds = items.find((i) => i.name === 'California Almonds 100g')!;
    expect(almonds).toMatchObject({ id: 'sku:p014', unit: 'units', fromProduct: true });
    // A stock item with the same name isn't listed twice.
    expect(items.filter((i) => i.name === 'Thepla Crisps 70g')).toHaveLength(1);
  });

  it('creates a new item only when its stock-inward entry is saved, flagged until approved', () => {
    const { push, pull, godown, admin } = setup();
    const e = entry({ id: 'n1', warehouseId: 'w1', lines: [{ itemId: 'new-1', itemName: 'Jaggery', qty: 4, unit: 'kg', baseQty: 4 }], newItems: [{ itemId: 'new-1', name: 'Jaggery', unit: 'kg', category: 'Raw materials' }] });
    expect(push(godown, { type: 'addEntry', id: 'o1', at, entry: e })[0].ok).toBe(true);
    const inv = pull(admin).inventory!;
    expect(inv.items.find((i) => i.id === 'new-1')).toMatchObject({ name: 'Jaggery', unapproved: true });
    expect(inv.stock.w1['new-1']).toBe(4);
    expect(inv.itemChanges.find((c) => c.itemId === 'new-1')).toMatchObject({ type: 'add', privileged: false });
    push(admin, { type: 'reviewItemChange', id: 'r1', at, changeId: inv.itemChanges.find((c) => c.itemId === 'new-1')!.id, decision: 'approve' });
    expect(pull(admin).inventory!.items.find((i) => i.id === 'new-1')!.unapproved).toBe(false);
    expect(pull(admin).inventory!.itemHistory[0]).toMatchObject({ itemId: 'new-1', status: 'approved' });
  });

  it('refuses units an item isn’t counted in, and categories admins haven’t set', () => {
    const { push, godown, admin } = setup();
    const bad = entry({ id: 'n2', warehouseId: 'w1', lines: [{ itemId: 'i01', itemName: 'x', qty: 3, unit: 'units', baseQty: 3 }] });
    expect(push(godown, { type: 'addEntry', id: 'o2', at, entry: bad })[0].error).toMatch(/counted in kg/);
    expect(push(admin, { type: 'saveItem', id: 's9', at, itemId: 'i99', name: 'Foil', unit: 'units', category: 'Made up', isNew: true })[0].error).toMatch(/Unknown category/);
  });

  it('edits an entry by deleting the old one on the record and saving the corrected one', () => {
    const { push, pull, godown, admin } = setup();
    const corrected = entry({ id: 'n3', warehouseId: 'w1', party: 'Trade fair samples', type: 'outward', outwardType: 'sampling', dispatchDate: '2026-11-28', lines: [{ itemId: 'i09', itemName: 'Kraft gift box (small)', qty: 20, unit: 'units', baseQty: 20 }], replaces: 'e09' });
    expect(push(godown, { type: 'addEntry', id: 'o3', at, entry: corrected })[0].ok).toBe(true);
    const inv = pull(admin).inventory!;
    expect(inv.stock.w1.i09).toBe(280);
    expect(inv.entries.find((e) => e.id === 'e09')!.deletedBy).toBe('n3-del');
    expect(inv.entries.find((e) => e.id === 'n3')!.replaces).toBe('e09');
    // Only your own entries, unless you can delete other people's.
    const other = { ...corrected, id: 'n4', replaces: 'e03' };
    expect(push(godown, { type: 'addEntry', id: 'o4', at, entry: other })[0].ok).toBe(false);
  });

  it('merges items only after approval, moving their stock into the kept item', () => {
    const { push, pull, admin } = setup();
    // Goan Cashews 100g bottle (i10, units) and the Sales product Goan Cashews 100g (sku:p011, units).
    const line = { itemId: 'sku:p011', itemName: 'Goan Cashews 100g', qty: 10, unit: 'units' as const, baseQty: 10 };
    expect(push(admin, { type: 'addEntry', id: 'o5', at, entry: entry({ id: 'n5', warehouseId: 'w3', lines: [line] }) })[0].ok).toBe(true);
    push(admin, { type: 'requestMerge', id: 'm0', at, mergeId: 'mg1', targetId: 'i10', sourceIds: ['sku:p011'] });
    let inv = pull(admin).inventory!;
    expect(inv.merges).toHaveLength(1);
    expect(inv.stock.w3).toMatchObject({ i10: 90, 'sku:p011': 10 });
    push(admin, { type: 'reviewMerge', id: 'm1', at, mergeId: 'mg1', decision: 'approve' });
    inv = pull(admin).inventory!;
    expect(inv.items.some((i) => i.id === 'sku:p011')).toBe(false);
    expect(inv.stock.w3.i10).toBe(100);
    expect(inv.stock.w3['sku:p011']).toBeUndefined();
    expect(inv.mergeHistory[0]).toMatchObject({ id: 'mg1', status: 'approved' });
    // Items counted in different units can't be merged.
    expect(push(admin, { type: 'requestMerge', id: 'm2', at, mergeId: 'mg2', targetId: 'i01', sourceIds: ['i06'] })[0].error).toMatch(/can’t be merged/);
  });
});

describe('sales corrections', () => {
  it('lets editors change a product’s details and approvers tidy up a change before approving', () => {
    const db = new MemoryStore(demoSeed);
    const server = new Server(db, memoryEnv());
    const login = (u: string) => (server.handle({ action: 'login', userId: u, pin: '1234' }) as { data: { token: string } }).data.token;
    const admin = login('u1');
    const sales = login('u2');
    const push = (t: string, ...ops: Op[]) => (server.handle({ action: 'push', token: t, ops }) as { data: { ok: boolean; error?: string }[] }).data;
    const pull = (t: string) => (server.handle({ action: 'pull', token: t }) as { data: PullResponse }).data;
    const at = '2026-12-07T10:00:00.000Z';

    expect(push(sales, { type: 'editProduct', id: 'e1', at, skuId: 'p001', name: 'Dal Mix', weightG: 55, mrp: 65, category: 'Snacks' })[0].ok).toBe(false);
    push(admin, { type: 'editProduct', id: 'e2', at, skuId: 'p001', name: 'Roasted Dal Mix Classic', weightG: 60, mrp: 65, category: 'Snacks' });
    expect(pull(sales).catalog.find((s) => s.id === 'p001')).toMatchObject({ name: 'Roasted Dal Mix Classic', weightG: 60, mrp: 65, unapproved: false });

    push(sales, { type: 'addProduct', id: 'a1', at, skuId: 'n1', name: 'ragi chips', weightG: 80, mrp: 99, category: '' });
    push(admin, { type: 'editChange', id: 'x1', at, changeId: 'a1', name: 'Ragi Chips', weightG: 80, mrp: 95, category: 'Snacks' });
    push(admin, { type: 'reviewChange', id: 'r1', at, changeId: 'a1', decision: 'approve' });
    push(admin, { type: 'reviewChange', id: 'r2', at, changeId: 'e2', decision: 'approve' });
    expect(db.all('products').find((r) => r.id === 'n1')).toMatchObject({ name: 'Ragi Chips', mrp: 95, category: 'Snacks' });
    expect(db.all('products').find((r) => r.id === 'p001')).toMatchObject({ name: 'Roasted Dal Mix Classic', weightG: 60 });
    expect(pull(admin).changeHistory.map((c) => c.id).sort()).toEqual(['a1', 'e2']);
  });
});

describe('accounts and admin history', () => {
  const at = '2026-12-15T10:00:00.000Z';
  function server() {
    const db = new MemoryStore(demoSeed);
    const srv = new Server(db, memoryEnv());
    const login = (u: string, pw = '1234') => srv.handle({ action: 'login', userId: u, pin: pw });
    const token = (u: string, pw = '1234') => (login(u, pw) as { data: { token: string } }).data.token;
    const push = (t: string, ...ops: Op[]) => (srv.handle({ action: 'push', token: t, ops }) as { data: { ok: boolean; error?: string }[] }).data;
    const pull = (t: string) => srv.handle({ action: 'pull', token: t });
    return { db, login, token, push, pull };
  }

  it('lets admins create accounts with a password and per-warehouse view and entry rights', () => {
    const { token, push, login, pull } = server();
    const admin = token('u1');
    push(admin, {
      type: 'createUser', id: 'c1', at, userId: 'u9', name: 'Office Manager', password: 'office-22',
      patch: { inventory: true, sales: false, viewWarehouses: ['w1', 'w3'], warehouses: ['w3'] },
    });
    expect(login('u9', 'wrong')).toMatchObject({ ok: false });
    const om = token('u9', 'office-22');
    const data = (pull(om) as { data: PullResponse }).data;
    // Sees the factory (Main Godown) and office (Dispatch Hub) stock, but can only make entries for the office.
    expect(Object.keys(data.inventory!.stock).sort()).toEqual(['w1', 'w3']);
    expect(data.user.permissions.warehouses).toEqual(['w3']);
    const e = { id: 'n1', type: 'inward' as const, at, date: '2026-12-15', by: '', byName: '', warehouseId: 'w1', toWarehouseId: '', party: 'x', outwardType: '' as const, dispatchDate: '', description: '', lines: [{ itemId: 'i01', itemName: 'c', qty: 1, unit: 'kg' as const, baseQty: 1 }], inputs: [], deletes: '' };
    expect(push(om, { type: 'addEntry', id: 'o1', at, entry: e })[0].ok).toBe(false);
    expect(push(om, { type: 'addEntry', id: 'o2', at, entry: { ...e, id: 'n2', warehouseId: 'w3' } })[0].ok).toBe(true);
  });

  it('signs an account out everywhere when its password changes', () => {
    const { token, push, pull, login } = server();
    const admin = token('u1');
    const old = token('u2');
    push(admin, { type: 'setPassword', id: 'p1', at, userId: 'u2', password: 'new-pass' });
    expect(pull(old)).toMatchObject({ ok: false, auth: true });
    expect(login('u2', '1234')).toMatchObject({ ok: false });
    expect(login('u2', 'new-pass')).toMatchObject({ ok: true });
  });

  it('keeps an admin history per area, visible to admins only', () => {
    const { token, push, pull } = server();
    const admin = token('u1');
    const sales = token('u2');
    push(sales, { type: 'changePrice', id: 'p1', at, skuId: 'p001', mrp: 70 });
    push(admin, {
      type: 'saveQuote', id: 'q1', at,
      quote: { id: 'q1', number: 'EK-1', createdBy: 'u1', updatedAt: at, client: { name: 'Acme' }, discountPct: -5, sets: [], grandTotal: 1050 } as never,
    });
    push(admin, { type: 'saveCategories', id: 'c1', at, names: ['Raw materials', 'Packaging'] });
    const log = (pull(admin) as { data: PullResponse }).data.activity;
    expect(log.find((a) => a.action === 'Changed list price')).toMatchObject({ segment: 'sales', byName: 'Sales Executive (demo)', details: 'Roasted Dal Mix 55g: ₹60 → ₹70' });
    expect(log.find((a) => a.action.startsWith('Made quote'))!.details).toMatch(/5% above MRP/);
    expect(log.find((a) => a.action === 'Updated categories')!.segment).toBe('inventory');
    expect((pull(sales) as { data: PullResponse }).data.activity).toEqual([]);
  });

  it('renames the kept item when a merge with a new name is approved', () => {
    const { token, push, pull } = server();
    const admin = token('u1');
    push(admin, { type: 'requestMerge', id: 'm1', at, mergeId: 'mg1', targetId: 'i10', sourceIds: ['sku:p011'], newName: 'Goan Cashews 100g' });
    // Taken by the Sales product being merged, so allowed.
    push(admin, { type: 'reviewMerge', id: 'm2', at, mergeId: 'mg1', decision: 'approve' });
    const items = (pull(admin) as { data: PullResponse }).data.inventory!.items;
    expect(items.find((i) => i.id === 'i10')!.name).toBe('Goan Cashews 100g');
  });
});
