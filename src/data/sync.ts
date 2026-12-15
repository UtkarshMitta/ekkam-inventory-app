import { call, OfflineError } from './backend';
import { db, getKv, setKv } from './db';
import type { Op, OpResult, PublicUser, PullResponse } from '../server/protocol';
import type { User } from '../lib/types';

export interface Session {
  token: string;
  user: User;
}

export interface SyncState {
  status: 'idle' | 'syncing' | 'offline' | 'error';
  lastSync: string | null;
  message: string | null;
}

type Listener = (s: SyncState) => void;
let state: SyncState = { status: 'idle', lastSync: null, message: null };
const listeners = new Set<Listener>();
const errorListeners = new Set<(msg: string) => void>();

function setState(patch: Partial<SyncState>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l(state));
}

export const getSyncState = () => state;
export function onSyncState(l: Listener) {
  listeners.add(l);
  return () => void listeners.delete(l);
}
/** Ops the server refused (e.g. permission removed while offline). */
export function onSyncError(l: (msg: string) => void) {
  errorListeners.add(l);
  return () => void errorListeners.delete(l);
}

export async function loadLastSync() {
  setState({ lastSync: (await getKv<string>('lastSync')) ?? null });
}

export async function fetchUsers(): Promise<PublicUser[]> {
  try {
    const r = await call<PublicUser[]>({ action: 'users' });
    if (r.ok) {
      await setKv('publicUsers', r.data);
      return r.data;
    }
  } catch (e) {
    if (!(e instanceof OfflineError)) throw e;
  }
  return (await getKv<PublicUser[]>('publicUsers')) ?? [];
}

export async function login(userId: string, pin: string): Promise<Session> {
  const lastUserId = (await getKv<Session>('session'))?.user.id ?? (await getKv<string>('lastUserId'));
  const switching = lastUserId != null && lastUserId !== userId;
  // Don't lose someone else's unsent work by signing in as a different person.
  if (switching && (await db.outbox.count()) > 0) {
    throw new Error('The last person on this device has changes that haven’t synced yet. They need to sign in while online first.');
  }
  const r = await call<Session>({ action: 'login', userId, pin });
  if (!r.ok) throw new Error(r.error);
  // A different person on this device: don't show them the last person's data.
  if (switching) await clearLocalData();
  await setKv('session', r.data);
  await setKv('lastUserId', r.data.user.id);
  void sync();
  return r.data;
}

export async function logout() {
  // Let a sync that's already running finish first, so it can't sign them back in afterwards.
  if (running) await running.catch(() => {});
  const pending = await db.outbox.count();
  if (pending > 0) await sync();
  await db.kv.delete('session');
}

export async function clearLocalData() {
  await db.transaction('rw', db.kv, db.quotes, db.outbox, async () => {
    await db.quotes.clear();
    await db.outbox.clear();
    const keep = new Set(['publicUsers']);
    const keys = (await db.kv.toCollection().primaryKeys()).filter((k) => !keep.has(k));
    await db.kv.bulkDelete(keys);
  });
}

export async function enqueue(op: Op) {
  await db.outbox.add({ id: op.id, op });
  scheduleSync();
}

let timer: ReturnType<typeof setTimeout> | null = null;
export function scheduleSync(delay = 400) {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => void sync(), delay);
}

let running: Promise<void> | null = null;

/** Sends queued changes, then fetches the latest prices, quotes and permissions. */
export function sync(): Promise<void> {
  if (!running) running = doSync().finally(() => (running = null));
  return running;
}

async function doSync() {
  const session = await getKv<Session>('session');
  if (!session) return;
  setState({ status: 'syncing', message: null });
  try {
    const queued = await db.outbox.orderBy('seq').toArray();
    if (queued.length) {
      const r = await call<OpResult[]>({ action: 'push', token: session.token, ops: queued.map((q) => q.op) });
      if (!r.ok) return await handleError(r.error, r.auth);
      const results = new Map(r.data.map((x) => [x.id, x]));
      const done = queued.filter((q) => results.has(q.id)).map((q) => q.seq!);
      await db.outbox.bulkDelete(done);
      for (const res of r.data) if (!res.ok && res.error) errorListeners.forEach((l) => l(res.error!));
    }

    const r = await call<PullResponse>({ action: 'pull', token: session.token });
    if (!r.ok) return await handleError(r.error, r.auth);
    const p = r.data;
    await db.transaction('rw', db.kv, db.quotes, async () => {
      // Signed out (or someone else signed in) while this was waiting on the server: drop the result.
      const current = await getKv<Session>('session');
      if (!current || current.token !== session.token) return;
      await setKv('session', { ...session, user: p.user });
      await setKv('catalog', p.catalog);
      await setKv('packaging', p.packaging);
      await setKv('appSettings', p.settings);
      await setKv('changes', p.changes);
      await setKv('changeHistory', p.changeHistory);
      await setKv('customPrices', p.customPrices);
      await setKv('users', p.users);
      await setKv('inventory', p.inventory);
      await setKv('activity', p.activity ?? []);
      await setKv('lastSync', p.serverTime);
      // Keep local edits that are newer than the server copy (still waiting in the outbox).
      const local = new Map((await db.quotes.bulkGet(p.quotes.map((q) => q.id))).filter(Boolean).map((q) => [q!.id, q!]));
      await db.quotes.bulkPut(p.quotes.filter((q) => !local.has(q.id) || local.get(q.id)!.updatedAt <= q.updatedAt));
    });
    setState({ status: 'idle', lastSync: p.serverTime, message: null });
  } catch (e) {
    if (e instanceof OfflineError) setState({ status: 'offline', message: null });
    else setState({ status: 'error', message: e instanceof Error ? e.message : String(e) });
  }
}

async function handleError(error: string, auth?: boolean) {
  if (auth) {
    await db.kv.delete('session');
    setState({ status: 'error', message: 'Please sign in again' });
  } else {
    setState({ status: 'error', message: error });
  }
}

/** Sync when the app opens, regains connection, or every two minutes while open. */
export function startAutoSync() {
  void loadLastSync().then(() => sync());
  const online = () => void sync();
  window.addEventListener('online', online);
  const visible = () => document.visibilityState === 'visible' && void sync();
  document.addEventListener('visibilitychange', visible);
  const interval = setInterval(() => void sync(), 120_000);
  return () => {
    window.removeEventListener('online', online);
    document.removeEventListener('visibilitychange', visible);
    clearInterval(interval);
  };
}
