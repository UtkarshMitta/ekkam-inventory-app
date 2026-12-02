import { TABLES, type Row, type ServerEnv, type TableName, type TableStore } from './schema';

/** TableStore kept in memory, optionally saved to localStorage. Used for demo mode and tests. */
export class MemoryStore implements TableStore {
  private data: Record<string, Row[]>;

  constructor(seed: Partial<Record<TableName, Row[]>> = {}, private persistKey?: string) {
    const saved = persistKey && typeof localStorage !== 'undefined' ? localStorage.getItem(persistKey) : null;
    this.data = saved ? JSON.parse(saved) : structuredClone(seed);
    for (const t of Object.keys(TABLES)) this.data[t] ??= [];
  }

  all(table: TableName): Row[] {
    return this.data[table].map((r) => ({ ...r }));
  }
  append(table: TableName, row: Row) {
    this.data[table].push({ ...row });
    this.save();
  }
  update(table: TableName, id: string, patch: Row) {
    const r = this.data[table].find((x) => String(x.id) === id);
    if (r) Object.assign(r, patch);
    this.save();
  }
  remove(table: TableName, id: string) {
    this.data[table] = this.data[table].filter((x) => String(x.id) !== id);
    this.save();
  }
  replaceAll(table: TableName, rows: Row[]) {
    this.data[table] = rows.map((r) => ({ ...r }));
    this.save();
  }
  private save() {
    if (this.persistKey) localStorage.setItem(this.persistKey, JSON.stringify(this.data));
  }
}

/** Not cryptographic: the demo only. The Apps Script backend uses SHA-256. */
function demoHash(text: string) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16);
}

export function memoryEnv(sessions = new Map<string, string>()): ServerEnv {
  return {
    now: () => new Date().toISOString(),
    uuid: () => crypto.randomUUID().replace(/-/g, ''),
    hash: demoHash,
    getSession: (t) => sessions.get(t) ?? null,
    setSession: (t, u) => void sessions.set(t, u),
  };
}
