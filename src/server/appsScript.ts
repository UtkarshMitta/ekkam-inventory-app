/**
 * Google Apps Script entry point. Built into dist-apps-script/Code.js by
 * `npm run build:apps-script` and pasted into the sheet's Apps Script project.
 * See docs/GOOGLE_SHEETS_SETUP.md.
 */
import { Server } from './core';
import type { Request } from './protocol';
import { TABLES, type Row, type ServerEnv, type TableName, type TableStore } from './schema';
import { demoSeed } from './demoSeed';

const SESSION_PREFIX = 'session:';

export class SheetsStore implements TableStore {
  private cache = new Map<TableName, Row[]>();

  constructor(private ss: GoogleAppsScript.Spreadsheet.Spreadsheet) {}

  private sheet(table: TableName) {
    const def = TABLES[table];
    let sh = this.ss.getSheetByName(def.sheet);
    if (!sh) {
      sh = this.ss.insertSheet(def.sheet);
      sh.getRange(1, 1, 1, def.columns.length).setValues([def.columns.map((c) => c[1])]).setFontWeight('bold');
      sh.setFrozenRows(1);
    }
    return sh;
  }

  /** Column positions by key, matched on header text so the team can reorder or add columns. */
  private layout(table: TableName) {
    const sh = this.sheet(table);
    const def = TABLES[table];
    const lastCol = Math.max(sh.getLastColumn(), 1);
    const headers = sh.getRange(1, 1, 1, lastCol).getValues()[0].map((h) => String(h).trim().toLowerCase());
    const cols = def.columns.map(([key, header, type]) => {
      let idx = headers.indexOf(header.toLowerCase());
      if (idx < 0) {
        // Missing column: add it at the end.
        idx = headers.length;
        headers.push(header.toLowerCase());
        sh.getRange(1, idx + 1).setValue(header).setFontWeight('bold');
      }
      return { key, type, idx };
    });
    return { sh, cols, width: headers.length };
  }

  all(table: TableName): Row[] {
    const hit = this.cache.get(table);
    if (hit) return hit.map((r) => ({ ...r }));
    const { sh, cols, width } = this.layout(table);
    const last = sh.getLastRow();
    const values = last > 1 ? sh.getRange(2, 1, last - 1, width).getValues() : [];
    const rows: Row[] = [];
    const idCol = cols.find((c) => c.key === 'id');
    values.forEach((v, i) => {
      if (v.every((x) => x === '' || x == null)) return;
      const row: Row = {};
      for (const c of cols) {
        const raw = v[c.idx];
        row[c.key] = raw instanceof Date ? raw.toISOString() : (raw as string | number | boolean);
      }
      // Rows typed straight into the sheet get an ID the first time the app reads them.
      if (idCol && !String(row.id ?? '').trim()) {
        row.id = Utilities.getUuid().slice(0, 8);
        sh.getRange(i + 2, idCol.idx + 1).setValue(row.id);
      }
      rows.push(row);
    });
    this.cache.set(table, rows);
    return rows.map((r) => ({ ...r }));
  }

  private toValues(table: TableName, row: Row, base: unknown[] = []) {
    const { cols, width } = this.layout(table);
    const out = Array.from({ length: width }, (_, i) => (base[i] ?? '') as unknown);
    for (const c of cols) if (c.key in row) out[c.idx] = row[c.key];
    return out;
  }

  append(table: TableName, row: Row) {
    this.sheet(table).appendRow(this.toValues(table, row));
    this.cache.delete(table);
  }

  private findRow(table: TableName, id: string) {
    const { sh, cols, width } = this.layout(table);
    const idIdx = cols.find((c) => c.key === 'id')!.idx;
    const last = sh.getLastRow();
    if (last < 2) return null;
    const ids = sh.getRange(2, idIdx + 1, last - 1, 1).getValues();
    const i = ids.findIndex((r) => String(r[0]) === id);
    return i < 0 ? null : { sh, rowNum: i + 2, width };
  }

  update(table: TableName, id: string, patch: Row) {
    const found = this.findRow(table, id);
    if (!found) return;
    const range = found.sh.getRange(found.rowNum, 1, 1, found.width);
    range.setValues([this.toValues(table, patch, range.getValues()[0])]);
    this.cache.delete(table);
  }

  remove(table: TableName, id: string) {
    const found = this.findRow(table, id);
    if (found) found.sh.deleteRow(found.rowNum);
    this.cache.delete(table);
  }

  replaceAll(table: TableName, rows: Row[]) {
    const { sh, width } = this.layout(table);
    const last = sh.getLastRow();
    if (last > 1) sh.getRange(2, 1, last - 1, width).clearContent();
    if (rows.length) sh.getRange(2, 1, rows.length, width).setValues(rows.map((r) => this.toValues(table, r)));
    this.cache.delete(table);
  }
}

const props = () => PropertiesService.getScriptProperties();

const env: ServerEnv = {
  now: () => new Date().toISOString(),
  uuid: () => Utilities.getUuid().replace(/-/g, ''),
  hash: (text) =>
    Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text, Utilities.Charset.UTF_8)
      .map((b) => ((b + 256) % 256).toString(16).padStart(2, '0'))
      .join(''),
  getSession: (token) => props().getProperty(SESSION_PREFIX + token),
  setSession: (token, userId) => props().setProperty(SESSION_PREFIX + token, userId),
};

function json(body: unknown) {
  return ContentService.createTextOutput(JSON.stringify(body)).setMimeType(ContentService.MimeType.JSON);
}

export function doPost(e: GoogleAppsScript.Events.DoPost) {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const req = JSON.parse(e.postData.contents) as Request;
    const server = new Server(new SheetsStore(SpreadsheetApp.getActiveSpreadsheet()), env);
    return json(server.handle(req));
  } catch (err) {
    return json({ ok: false, error: err instanceof Error ? err.message : String(err) });
  } finally {
    lock.releaseLock();
  }
}

export function doGet() {
  return json({ ok: true, data: 'Ekkam backend is running' });
}

/** Run once from the Apps Script editor: creates every tab with its headers. */
export function setup() {
  const store = new SheetsStore(SpreadsheetApp.getActiveSpreadsheet());
  for (const t of Object.keys(TABLES) as TableName[]) store.all(t);
}

/** Run once from the Apps Script editor to fill empty tabs with the sample data. Never overwrites a tab that has rows. */
export function loadDemoData() {
  setup();
  const store = new SheetsStore(SpreadsheetApp.getActiveSpreadsheet());
  for (const [table, rows] of Object.entries(demoSeed) as [TableName, Row[]][]) {
    if (store.all(table).length === 0 && rows.length) store.replaceAll(table, rows);
  }
}
