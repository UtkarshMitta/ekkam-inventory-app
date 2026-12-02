/**
 * Runs the Sheets adapter against a small fake of the Apps Script spreadsheet API,
 * to check row/column bookkeeping without a Google account.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { Server } from './core';
import { memoryEnv } from './memoryStore';
import type { PullResponse } from './protocol';

type Cell = string | number | boolean | Date;

class FakeRange {
  constructor(private sh: FakeSheet, private r: number, private c: number, private nr: number, private nc: number) {}
  getValues(): Cell[][] {
    return Array.from({ length: this.nr }, (_, i) =>
      Array.from({ length: this.nc }, (_, j) => this.sh.rows[this.r - 1 + i]?.[this.c - 1 + j] ?? ''),
    );
  }
  setValues(v: Cell[][]) {
    v.forEach((row, i) => row.forEach((x, j) => this.sh.set(this.r + i, this.c + j, x)));
    return this;
  }
  setValue(x: Cell) {
    this.sh.set(this.r, this.c, x);
    return this;
  }
  clearContent() {
    for (let i = 0; i < this.nr; i++) for (let j = 0; j < this.nc; j++) this.sh.set(this.r + i, this.c + j, '');
    return this;
  }
  setFontWeight() {
    return this;
  }
}

class FakeSheet {
  rows: Cell[][] = [];
  set(r: number, c: number, x: Cell) {
    while (this.rows.length < r) this.rows.push([]);
    this.rows[r - 1][c - 1] = x;
  }
  getRange(r: number, c: number, nr = 1, nc = 1) {
    return new FakeRange(this, r, c, nr, nc);
  }
  getLastRow() {
    let last = 0;
    this.rows.forEach((row, i) => row.some((x) => x !== '' && x != null) && (last = i + 1));
    return last;
  }
  getLastColumn() {
    return Math.max(0, ...this.rows.map((r) => r.length));
  }
  appendRow(v: Cell[]) {
    this.rows.splice(this.getLastRow(), 0, [...v]);
  }
  deleteRow(r: number) {
    this.rows.splice(r - 1, 1);
  }
  setFrozenRows() {}
}

class FakeSpreadsheet {
  sheets = new Map<string, FakeSheet>();
  getSheetByName(n: string) {
    return this.sheets.get(n) ?? null;
  }
  insertSheet(n: string) {
    const s = new FakeSheet();
    this.sheets.set(n, s);
    return s;
  }
}

let SheetsStore: typeof import('./appsScript').SheetsStore;

beforeAll(async () => {
  let n = 0;
  Object.assign(globalThis, { Utilities: { getUuid: () => `uuid-${++n}-xxxxxxxx` } });
  ({ SheetsStore } = await import('./appsScript'));
});

function seeded() {
  const ss = new FakeSpreadsheet();
  // The team's own sheet: columns in a different order, an extra column, and a row with no ID.
  const products = ss.insertSheet('Products');
  products.rows = [
    ['Name', 'Notes', 'MRP (incl. GST)', 'Weight (g)', 'ID', 'Category'],
    ['Roasted Dal Mix', 'bestseller', 60, 55, 'p1', 'Snacks'],
    ['Roasted Dal Mix', '', 110, 100, 'p2', 'Snacks'],
    ['Thepla Crisps', '', '₹90', 70, '', 'Snacks'],
  ];
  const users = ss.insertSheet('Users');
  users.rows = [
    ['ID', 'Name', 'PIN', 'Active', 'Max discount %', 'Edit products & prices', 'Remove items', 'View custom prices', 'Approve to master', 'Manage users', 'View all quotes'],
    ['u1', 'Admin', 4321, 'TRUE', 30, true, true, true, true, true, true],
    ['u2', 'Sales', '1111', '', 10, false, false, false, false, false, false],
  ];
  const store = new SheetsStore(ss as never);
  const server = new Server(store, memoryEnv());
  return { ss, server };
}

describe('Google Sheets adapter', () => {
  it('reads columns by header, fills missing IDs, parses ₹ prices and adds missing columns', () => {
    const { ss, server } = seeded();
    const login = server.handle({ action: 'login', userId: 'u1', pin: '4321' });
    expect(login.ok).toBe(true);
    const token = (login as { data: { token: string } }).data.token;
    const pulled = server.handle({ action: 'pull', token }) as { data: PullResponse };
    const thepla = pulled.data.catalog.find((s) => s.name === 'Thepla Crisps')!;
    expect(thepla.mrp).toBe(90);
    expect(ss.sheets.get('Products')!.rows[3][4]).toBe(thepla.id);
    // Users with a blank "Active" cell count as active.
    expect(server.handle({ action: 'users' })).toMatchObject({ data: [{ name: 'Admin' }, { name: 'Sales' }] });
    // Notes column is left alone.
    expect(ss.sheets.get('Products')!.rows[1][1]).toBe('bestseller');
  });

  it('writes approvals into the right cells and moves removed rows', () => {
    const { ss, server } = seeded();
    const token = (server.handle({ action: 'login', userId: 'u1', pin: '4321' }) as { data: { token: string } }).data.token;
    const at = '2026-12-02T10:00:00.000Z';
    server.handle({
      action: 'push',
      token,
      ops: [
        { type: 'changePrice', id: 'c1', at, skuId: 'p2', mrp: 120 },
        { type: 'reviewChange', id: 'r1', at, changeId: 'c1', decision: 'approve' },
        { type: 'removeProduct', id: 'd1', at, skuId: 'p1' },
      ],
    });
    const products = ss.sheets.get('Products')!.rows;
    expect(products.map((r) => r[4])).toEqual(['ID', 'p2', products[2][4]]);
    expect(products[1][2]).toBe(120);
    expect(products[1][1]).toBe('');
    const removed = ss.sheets.get('Removed Items')!.rows;
    expect(removed[0][0]).toBe('ID');
    expect(removed[1].slice(0, 3)).toEqual(['p1', 'Approved', 'Roasted Dal Mix']);
    const changes = ss.sheets.get('Pending Changes')!.rows;
    expect(changes[1][12]).toBe('approved');
  });
});

describe('demo data loaded into a real-looking sheet', () => {
  it('lets every demo user sign in after loadDemoData', async () => {
    const ss = new FakeSpreadsheet();
    // Real Sheets turns "1234" into the number 1234 when it's written.
    const set = FakeSheet.prototype.set;
    FakeSheet.prototype.set = function (r, c, x) {
      set.call(this, r, c, typeof x === 'string' && /^\d+(\.\d+)?$/.test(x) ? Number(x) : x);
    };
    Object.assign(globalThis, { SpreadsheetApp: { getActiveSpreadsheet: () => ss } });
    const { loadDemoData } = await import('./appsScript');
    loadDemoData();
    const server = new Server(new SheetsStore(ss as never), memoryEnv());
    for (const id of ['u1', 'u2', 'u3', 'u4']) {
      const r = server.handle({ action: 'login', userId: id, pin: '1234' });
      expect(r, id).toMatchObject({ ok: true });
      const token = (r as { data: { token: string } }).data.token;
      // A fresh store, as each Apps Script request gets.
      const again = new Server(new SheetsStore(ss as never), memoryEnv());
      expect(again.handle({ action: 'login', userId: id, pin: '1234' }), `${id} second sign-in`).toMatchObject({ ok: true });
      expect(server.handle({ action: 'pull', token }), `${id} pull`).toMatchObject({ ok: true });
    }
    FakeSheet.prototype.set = set;
  });
});
