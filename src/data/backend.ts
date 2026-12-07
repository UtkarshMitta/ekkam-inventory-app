import { Server } from '../server/core';
import { demoSeed } from '../server/demoSeed';
import { MemoryStore, memoryEnv } from '../server/memoryStore';
import type { Request, Response } from '../server/protocol';

const URL_KEY = 'ekkam.backendUrl';
const OFFLINE_KEY = 'ekkam.simulateOffline';

/** Thrown when the backend can't be reached. Work stays queued on the device. */
export class OfflineError extends Error {}

/** Apps Script web app URL. Empty means demo mode (sample data kept in this browser). */
export function backendUrl(): string {
  return localStorage.getItem(URL_KEY) ?? import.meta.env.VITE_BACKEND_URL ?? '';
}

export function setBackendUrl(url: string) {
  localStorage.setItem(URL_KEY, url.trim());
}

export const isDemo = () => !backendUrl();

export const simulateOffline = () => localStorage.getItem(OFFLINE_KEY) === '1';
export const setSimulateOffline = (on: boolean) => localStorage.setItem(OFFLINE_KEY, on ? '1' : '0');

let demoServer: Server | null = null;
/** Bump when the demo data changes shape, so old demo data in the browser is replaced. */
const DEMO_VERSION = '3';

function demo(): Server {
  if (!demoServer) {
    if (localStorage.getItem('ekkam.demo.version') !== DEMO_VERSION) {
      resetDemo();
      localStorage.setItem('ekkam.demo.version', DEMO_VERSION);
    }
    const sessions = new Map<string, string>(JSON.parse(localStorage.getItem('ekkam.demo.sessions') ?? '[]'));
    const env = memoryEnv(sessions);
    const setSession = env.setSession;
    env.setSession = (t, u) => {
      setSession(t, u);
      localStorage.setItem('ekkam.demo.sessions', JSON.stringify([...sessions]));
    };
    demoServer = new Server(new MemoryStore(demoSeed, 'ekkam.demo.db'), env);
  }
  return demoServer;
}

export function resetDemo() {
  localStorage.removeItem('ekkam.demo.db');
  localStorage.removeItem('ekkam.demo.sessions');
  demoServer = null;
}

export async function call<T>(req: Request): Promise<Response<T>> {
  if (simulateOffline() || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
    throw new OfflineError('Offline');
  }
  const url = backendUrl();
  if (!url) {
    await new Promise((r) => setTimeout(r, 150)); // feel like a network call
    return structuredClone(demo().handle(req)) as Response<T>;
  }
  let res: globalThis.Response;
  try {
    // text/plain avoids a CORS preflight, which Apps Script doesn't answer.
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(req),
      redirect: 'follow',
    });
  } catch {
    throw new OfflineError('Could not reach the server');
  }
  if (!res.ok) throw new OfflineError(`Server error ${res.status}`);
  return (await res.json()) as Response<T>;
}
