import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useCatalogData, useInventoryData, useOutbox, useSession, useSyncState } from './data/hooks';
import { getKv, setKv } from './data/db';
import { logout, onSyncError, startAutoSync, sync } from './data/sync';
import { isDemo, setSimulateOffline, simulateOffline } from './data/backend';
import { Login } from './Login';
import { Calculator } from './calc/Calculator';
import { QuoteScreen } from './quote/QuoteScreen';
import { History } from './history/History';
import { Admin, adminTabs } from './admin/Admin';
import { emptyDraft, normalizeDraft, uid } from './lib/defaults';
import type { Quote, QuoteDraft } from './lib/types';
import { Modal, timeAgo, useToast } from './ui/ui';
import type { Session } from './data/sync';
import { StockView, warehouseScope } from './inventory/StockView';
import { EntryForm } from './inventory/EntryForm';
import { InventoryHistory } from './inventory/InventoryHistory';
import type { Permissions, StockEntry } from './lib/types';
import { useEnterMovesToNextField, useInstallPrompt } from './ui/appHooks';

type Tab = 'calc' | 'history' | 'salesAdmin' | 'stock' | 'entry' | 'invHistory' | 'invAdmin';
type Segment = 'sales' | 'inventory';
const SEGMENT_OF: Record<Tab, Segment> = {
  calc: 'sales',
  history: 'sales',
  salesAdmin: 'sales',
  stock: 'inventory',
  entry: 'inventory',
  invHistory: 'inventory',
  invAdmin: 'inventory',
};
const SEGMENT_KEY = 'ekkam.segment';
const WAREHOUSES_KEY = 'ekkam.warehouses';

function startTab(p: Permissions): Tab {
  const last = localStorage.getItem(SEGMENT_KEY);
  if (p.inventory && (last === 'inventory' || !p.sales)) return 'stock';
  if (p.sales) return 'calc';
  return adminTabs(p, 'sales').length ? 'salesAdmin' : 'invAdmin';
}
type View = { tab: Tab; quote: Quote | null };

const STALE_DAYS = 3;

export function App() {
  const session = useSession();
  if (session === undefined) return null;
  if (!session) return <Login />;
  return <Main session={session} />;
}

/** The quote fields that make up a draft. */
const toDraft = (q: Quote): QuoteDraft => {
  const d = normalizeDraft(structuredClone(q));
  return {
    lines: d.lines,
    packaging: d.packaging,
    addOns: d.addOns,
    discountPct: d.discountPct,
    shipping: d.shipping,
    hampers: d.hampers,
    budget: d.budget,
    settings: d.settings,
    client: d.client,
    sets: d.sets,
  };
};

function Main({ session }: { session: Session }) {
  const user = session.user;
  const data = useCatalogData(session);
  const inv = useInventoryData(session);
  const sync$ = useSyncState();
  const outbox = useOutbox();
  const toast = useToast();
  const p = user.permissions;
  const [view, setView] = useState<View>(() => ({ tab: startTab(p), quote: null }));
  const segment: Segment = SEGMENT_OF[view.tab];
  const go = (tab: Tab) => {
    localStorage.setItem(SEGMENT_KEY, SEGMENT_OF[tab]);
    setView({ tab, quote: null });
    window.scrollTo(0, 0);
  };
  const install = useInstallPrompt();
  useEnterMovesToNextField();

  // Warehouses shown on the Stock screen: last choice if still allowed, else their own, else all they can see.
  const scope = warehouseScope(user, inv.warehouses);
  const [warehousePick, setWarehousePick] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(WAREHOUSES_KEY) ?? '[]');
    } catch {
      return [];
    }
  });
  const allowedPick = warehousePick.filter((id) => scope.visible.some((w) => w.id === id));
  const ownVisible = scope.own.filter((w) => scope.visible.includes(w)).map((w) => w.id);
  const selectedWarehouses = allowedPick.length ? allowedPick : ownVisible.length ? ownVisible : scope.visible.map((w) => w.id);
  const pickWarehouses = (ids: string[]) => {
    localStorage.setItem(WAREHOUSES_KEY, JSON.stringify(ids));
    setWarehousePick(ids);
  };
  const [editingEntry, setEditingEntry] = useState<StockEntry | null>(null);

  // If permissions change on sync, don't leave them on a screen they can no longer use.
  useEffect(() => {
    const t = view.tab;
    const blocked =
      (t === 'salesAdmin' && !adminTabs(p, 'sales').length) ||
      (t === 'invAdmin' && !adminTabs(p, 'inventory').length) ||
      (t !== 'salesAdmin' && t !== 'invAdmin' && ((SEGMENT_OF[t] === 'sales' && !p.sales) || (SEGMENT_OF[t] === 'inventory' && !p.inventory)));
    if (blocked) setView({ tab: startTab(p), quote: null });
  }, [p, view.tab]);
  const [draft, setDraftState] = useState<QuoteDraft | null>(null);
  const [editing, setEditing] = useState<Quote | null>(null);
  const [menu, setMenu] = useState(false);
  const saveTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => startAutoSync(), []);
  useEffect(() => () => clearTimeout(saveTimer.current), []);
  useEffect(() => onSyncError((m) => toast(`Not saved on server: ${m}`, 'warn')), [toast]);

  // Restore the draft in progress (survives closing the app).
  useEffect(() => {
    void (async () => {
      const saved = await getKv<{ draft: QuoteDraft; editing: Quote | null }>('draft');
      setDraftState(saved?.draft ? normalizeDraft(saved.draft) : emptyDraft(data.appSettings.gstRate));
      setEditing(saved?.editing ?? null);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const persist = useCallback((d: QuoteDraft, e: Quote | null) => {
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => void setKv('draft', { draft: d, editing: e }), 300);
  }, []);

  const setDraft = useCallback(
    (d: QuoteDraft) => {
      setDraftState(d);
      persist(d, editing);
    },
    [editing, persist],
  );

  const load = (d: QuoteDraft, e: Quote | null) => {
    setDraftState(d);
    setEditing(e);
    persist(d, e);
    setView({ tab: 'calc', quote: null });
    window.scrollTo(0, 0);
  };

  const newQuote = () => load(emptyDraft(data.appSettings.gstRate), null);
  const [confirmClear, setConfirmClear] = useState(false);

  const pendingQuoteIds = useMemo(
    () => new Set(outbox.flatMap((o) => (o.op.type === 'saveQuote' ? [o.op.quote.id] : []))),
    [outbox],
  );

  const salesAdmin = adminTabs(p, 'sales').length > 0;
  const invAdmin = adminTabs(p, 'inventory').length > 0;
  const salesReview = p.approveMaster ? data.changes.length : 0;
  const invReview = p.approveMaster ? inv.itemChanges.length + inv.merges.length : 0;
  const bothSegments = (p.sales || salesAdmin) && (p.inventory || invAdmin);
  const stale = sync$.lastSync && Date.now() - new Date(sync$.lastSync).getTime() > STALE_DAYS * 86400_000;
  const offline = sync$.status === 'offline';

  if (!draft) return null;

  return (
    <div className="has-bottom-nav">
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand">
            <img className="mark" src={`${import.meta.env.BASE_URL}brand/logo-mark.png`} alt="Ekkam" />
            {isDemo() && <span className="badge custom">demo</span>}
          </div>
          {bothSegments && (
            <div className="seg segment-top" role="tablist" aria-label="Sales or Inventory">
              <button role="tab" aria-selected={segment === 'sales'} className={segment === 'sales' ? 'on' : ''} onClick={() => go(p.sales ? 'calc' : 'salesAdmin')}>
                Sales
              </button>
              <button role="tab" aria-selected={segment === 'inventory'} className={segment === 'inventory' ? 'on' : ''} onClick={() => go(p.inventory ? 'stock' : 'invAdmin')}>
                Inventory
              </button>
            </div>
          )}
          <span className="spacer" />
          <button className="sync-pill" onClick={() => void sync()} title="Sync now">
            <span className={`dot ${sync$.status === 'idle' ? '' : sync$.status}`} />
            {sync$.status === 'syncing'
              ? 'Syncing…'
              : offline
                ? 'Offline'
                : sync$.status === 'error'
                  ? 'Sync problem'
                  : `Synced ${timeAgo(sync$.lastSync)}`}
            {data.pendingOps > 0 && <b> · {data.pendingOps} to send</b>}
          </button>
          <button className="btn small ghost" onClick={() => setMenu(true)}>
            {user.name.split(' ')[0]}
          </button>
        </div>

      </header>

      <main className="shell">
        {(offline || stale) && (
          <div className="banner">
            {offline ? 'You’re offline. ' : ''}
            {segment === 'inventory' ? 'Stock' : 'Prices'} last updated {timeAgo(sync$.lastSync)}.{' '}
            {offline ? 'Everything you do is saved and will sync when you’re back online.' : 'Connect to the internet to refresh them.'}
          </div>
        )}
        {sync$.status === 'error' && sync$.message && <div className="banner">Sync problem: {sync$.message}</div>}

        {view.quote ? (
          <QuoteScreen
            quote={view.quote}
            appSettings={data.appSettings}
            backLabel={view.tab === 'history' ? 'History' : 'Back to calculator'}
            onBack={() => setView({ tab: view.tab, quote: null })}
            actions={
              view.tab === 'history'
                ? [
                    ...(view.quote.createdBy === user.id || user.permissions.viewAllQuotes
                      ? [{ label: 'Edit', onClick: () => load(toDraft(view.quote!), view.quote) }]
                      : []),
                    {
                      label: 'Duplicate',
                      onClick: () => {
                        const d = toDraft(view.quote!);
                        d.lines = d.lines.map((l) => ({ ...l, id: uid('l-') }));
                        d.discountPct = Math.min(d.discountPct, user.permissions.maxDiscount);
                        load(d, null);
                        toast('Copied into a new quote');
                      },
                    },
                  ]
                : [{ label: 'New quote', onClick: () => newQuote() }]
            }
          />
        ) : view.tab === 'calc' ? (
          <Calculator
            draft={draft}
            setDraft={setDraft}
            editing={editing}
            user={user}
            catalog={data.catalog}
            packaging={data.packaging}
            defaultGstRate={data.appSettings.gstRate}
            onQuote={(q) => {
              setEditing(q);
              persist(draft, q);
              setView({ tab: 'calc', quote: q });
              window.scrollTo(0, 0);
            }}
            onNew={() => (draft.lines.length || draft.client.name ? setConfirmClear(true) : newQuote())}
          />
        ) : view.tab === 'history' ? (
          <History user={user} pendingQuoteIds={pendingQuoteIds} onOpen={(q) => setView({ tab: 'history', quote: q })} />
        ) : view.tab === 'stock' ? (
          <StockView
            user={user}
            warehouses={inv.warehouses}
            items={inv.items}
            categories={inv.categories}
            stock={inv.stock}
            entries={inv.entries}
            catalog={data.catalog}
            selected={selectedWarehouses}
            onSelect={pickWarehouses}
          />
        ) : view.tab === 'entry' ? (
          <EntryForm
            user={user}
            warehouses={inv.warehouses}
            items={inv.items}
            recipes={inv.recipes}
            categories={inv.categories}
            stock={inv.stock}
            preferredWarehouse={selectedWarehouses.find((id) => p.warehouses.includes(id)) ?? ''}
            editing={editingEntry}
            onCancelEdit={() => {
              setEditingEntry(null);
              go('invHistory');
            }}
            onSaved={() => {
              if (editingEntry) {
                setEditingEntry(null);
                go('invHistory');
              } else window.scrollTo(0, 0);
            }}
          />
        ) : view.tab === 'invHistory' ? (
          <InventoryHistory
            user={user}
            warehouses={inv.warehouses}
            entries={inv.entries}
            pendingIds={inv.pendingEntryIds}
            onEdit={(e) => {
              setEditingEntry(e);
              go('entry');
            }}
          />
        ) : (view.tab === 'salesAdmin' && salesAdmin) || (view.tab === 'invAdmin' && invAdmin) ? (
          <Admin
            segment={segment}
            user={user}
            changes={data.changes}
            changeHistory={data.changeHistory}
            activity={data.activity}
            customPrices={data.customPrices}
            catalog={data.catalog}
            users={data.users}
            warehouses={inv.warehouses}
            items={inv.items}
            itemChanges={inv.itemChanges}
            merges={inv.merges}
            itemHistory={inv.itemHistory}
            mergeHistory={inv.mergeHistory}
            categories={inv.categories}
            stock={inv.stock}
            entries={inv.entries}
          />
        ) : (
          <section className="card">
            <div className="empty">Your account doesn’t have access to anything yet. Ask an admin to turn on Sales or Inventory for you.</div>
          </section>
        )}
      </main>

      {confirmClear && (
        <Modal title="Start a new quote?" onClose={() => setConfirmClear(false)}>
          <p>This clears the calculator. {editing ? `Quote ${editing.number} stays in History.` : 'Anything not saved as a quote will be lost.'}</p>
          <div className="actions">
            <button className="btn" onClick={() => setConfirmClear(false)}>
              Cancel
            </button>
            <button
              className="btn primary"
              onClick={() => {
                setConfirmClear(false);
                newQuote();
              }}
            >
              Start new
            </button>
          </div>
        </Modal>
      )}


      <nav className="bottom-nav" aria-label="Sections">
        {segment === 'sales' ? (
          <>
            {p.sales && (
              <>
                <button className={`tab ${view.tab === 'calc' && !view.quote ? 'active' : ''}`} onClick={() => go('calc')}>
                  <span className="ico">₹</span>
                  Calculator
                </button>
                <button className={`tab ${view.tab === 'history' ? 'active' : ''}`} onClick={() => go('history')}>
                  <span className="ico">◷</span>
                  History
                </button>
              </>
            )}
            {salesAdmin && (
              <button className={`tab ${view.tab === 'salesAdmin' ? 'active' : ''}`} onClick={() => go('salesAdmin')}>
                <span className="ico">⚙</span>
                Admin
                {salesReview > 0 && <span className="count">{salesReview}</span>}
              </button>
            )}
          </>
        ) : (
          <>
            {p.inventory && (
              <>
                <button className={`tab ${view.tab === 'stock' ? 'active' : ''}`} onClick={() => go('stock')}>
                  <span className="ico">▦</span>
                  Stock
                </button>
                <button
                  className={`tab ${view.tab === 'entry' ? 'active' : ''}`}
                  onClick={() => {
                    setEditingEntry(null);
                    go('entry');
                  }}
                >
                  <span className="ico">＋</span>
                  New entry
                </button>
                <button className={`tab ${view.tab === 'invHistory' ? 'active' : ''}`} onClick={() => go('invHistory')}>
                  <span className="ico">◷</span>
                  History
                </button>
              </>
            )}
            {invAdmin && (
              <button className={`tab ${view.tab === 'invAdmin' ? 'active' : ''}`} onClick={() => go('invAdmin')}>
                <span className="ico">⚙</span>
                Admin
                {invReview > 0 && <span className="count">{invReview}</span>}
              </button>
            )}
          </>
        )}
      </nav>

      {menu && <AccountMenu session={session} pending={outbox.length} install={install} onClose={() => setMenu(false)} />}
    </div>
  );
}

function AccountMenu({ session, pending, install, onClose }: { session: Session; pending: number; install: ReturnType<typeof useInstallPrompt>; onClose: () => void }) {
  const [offline, setOffline] = useState(simulateOffline());
  const [signingOut, setSigningOut] = useState(false);
  const p = session.user.permissions;
  return (
    <Modal title={session.user.name} onClose={onClose}>
      <p className="small muted" style={{ marginTop: 0 }}>
        Max discount {p.maxDiscount}%
        {p.editCatalog && ' · edits products'}
        {p.approveMaster && ' · approves to master'}
        {p.manageUsers && ' · manages users'}
      </p>
      {!install.installed && (
        <div className="switch" style={{ cursor: 'default' }}>
          <span className="text">
            Install the app
            <span className="hint">
              {install.canPrompt
                ? 'Opens like an app from your home screen, in its own window, and works offline.'
                : install.ios
                  ? 'In Safari, tap Share, then “Add to Home Screen”.'
                  : 'In Chrome, open the ⋮ menu and choose “Install app” or “Add to Home screen”.'}
            </span>
          </span>
          {install.canPrompt && (
            <button className="btn small primary" onClick={() => void install.prompt()}>
              Install
            </button>
          )}
        </div>
      )}
      {isDemo() && (
        <label className="switch">
          <span className="text">
            Pretend to be offline
            <span className="hint">Demo only: try the app as if there were no internet.</span>
          </span>
          <input
            type="checkbox"
            role="switch"
            checked={offline}
            onChange={(e) => {
              setSimulateOffline(e.target.checked);
              setOffline(e.target.checked);
              void sync();
            }}
          />
        </label>
      )}
      {pending > 0 && (
        <p className="small" style={{ color: 'var(--amber)' }}>
          {pending} change{pending > 1 ? 's' : ''} not sent yet. Signing out keeps them on this device until you sign in again.
        </p>
      )}
      <div className="actions">
        <button className="btn" onClick={onClose}>
          Close
        </button>
        <button
          className="btn primary"
          disabled={signingOut}
          onClick={() => {
            setSigningOut(true);
            void logout();
          }}
        >
          {signingOut ? 'Signing out…' : 'Sign out'}
        </button>
      </div>
    </Modal>
  );
}
