import { useEffect, useState } from 'react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let deferred: BeforeInstallPromptEvent | null = null;
const listeners = new Set<() => void>();
if (typeof window !== 'undefined') {
  // Chrome on Android fires this when the app can be installed. Keep it for the Install button.
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferred = e as BeforeInstallPromptEvent;
    listeners.forEach((l) => l());
  });
  window.addEventListener('appinstalled', () => {
    deferred = null;
    listeners.forEach((l) => l());
  });
}

/** "Install app" support: the browser's own prompt where there is one, instructions otherwise. */
export function useInstallPrompt() {
  const [, force] = useState(0);
  useEffect(() => {
    const l = () => force((n) => n + 1);
    listeners.add(l);
    return () => void listeners.delete(l);
  }, []);
  const installed = window.matchMedia?.('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return {
    installed,
    canPrompt: !!deferred,
    ios: /iphone|ipad|ipod/i.test(navigator.userAgent),
    prompt: async () => {
      if (!deferred) return;
      await deferred.prompt();
      deferred = null;
      listeners.forEach((l) => l());
    },
  };
}

const FIELDS = 'input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=search]):not([disabled]), select:not([disabled]), textarea:not([disabled])';

/**
 * Everywhere in the app, Enter in a field moves to the next field in the same card or dialog,
 * so nobody has to tap each box. Fields that handle Enter themselves (product search, quantities) win.
 */
export function useEnterMovesToNextField() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || e.defaultPrevented || e.isComposing || e.shiftKey || e.altKey || e.metaKey || e.ctrlKey) return;
      const el = e.target as HTMLElement;
      if (!(el instanceof HTMLInputElement || el instanceof HTMLSelectElement)) return;
      const scope = el.closest('.modal, .sheet, .card, form') ?? document.body;
      const fields = [...scope.querySelectorAll<HTMLElement>(FIELDS)].filter((f) => f.offsetParent !== null);
      const next = fields[fields.indexOf(el) + 1];
      if (next) {
        e.preventDefault();
        next.focus();
        if (next instanceof HTMLInputElement) next.select();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);
}
