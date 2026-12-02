import Dexie, { type Table } from 'dexie';
import type { Op } from '../server/protocol';
import type { Quote } from '../lib/types';

export interface KvRow {
  key: string;
  value: unknown;
}

export interface OutboxRow {
  seq?: number;
  id: string;
  op: Op;
}

/** Everything the app needs offline lives in IndexedDB on the device. */
class EkkamDb extends Dexie {
  kv!: Table<KvRow, string>;
  quotes!: Table<Quote, string>;
  outbox!: Table<OutboxRow, number>;

  constructor() {
    super('ekkam');
    this.version(1).stores({
      kv: 'key',
      quotes: 'id, updatedAt, createdBy',
      outbox: '++seq, &id',
    });
  }
}

export const db = new EkkamDb();

export async function getKv<T>(key: string): Promise<T | undefined> {
  return (await db.kv.get(key))?.value as T | undefined;
}

export function setKv(key: string, value: unknown) {
  return db.kv.put({ key, value });
}
