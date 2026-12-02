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
import { emptyDraft, uid } from './lib/defaults';
import type { Quote, QuoteDraft } from './lib/types';
import { Modal, timeAgo, useToast } from './ui/ui';
import type { Session } from './data/sync';
import { ALL, StockView, warehouseScope } from './inventory/StockView';
import { EntryForm } from './inventory/EntryForm';
import { InventoryHistory } from './inventory/InventoryHistory';
import type { Permissions } from './lib/types';

type Tab = 'calc' | 'history' | 'stock' | 'entry' | 'invHistory' | 'admin';
type Segment = 'sales' | 'inventory';
const SEGMENT_OF: Partial<Record<Tab, Segment>> = { calc: 'sales', history: 'sales', stock: 'inventory', entry: 'inventory', invHistory: 'inventory' };
const SEGMENT_KEY = 'ekkam.segment';
const WAREHOUSE_KEY = 'ekkam.warehouse';

function startTab(p: Permissions): Tab {
  const last = localStorage.getItem(SEGMENT_KEY);
  if (p.inventory && (last === 'inventory' || !p.sales)) return 'stock';
  if (p.sales) return 'calc';
  return 'admin';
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
const toDraft = (q: Quote): QuoteDraft => ({
  lines: q.lines,
  packaging: q.packaging,
  addOns: q.addOns,
  discountPct: q.discountPct,
  shipping: q.shipping,
  hampers: q.hampers,
  budget: q.budget,
  settings: q.settings,
  client: q.client,
});

function Main({ session }: { session: Session }) {
  const user = session.user;
  const data = useCatalogData(session);
  const inv = useInventoryData(session);
  const sync$ = useSyncState();
  const outbox = useOutbox();
  const toast = useToast();
  const p = user.permissions;
  const [view, setView] = useState<View>(() => ({ tab: startTab(p), quote: null }));
  const segment: Segment = SEGMENT_OF[view.tab] ?? (localStorage.getItem(SEGMENT_KEY) === 'inventory' ? 'inventory' : 'sales');
  const go = (tab: Tab) => {
    const seg = SEGMENT_OF[tab];
    if (seg) localStorage.setItem(SEGMENT_KEY, seg);
    setView({ tab, quote: null });
    window.scrollTo(0, 0);
  };

  // Warehouse shown on the Stock screen: last choice if still allowed, else their own, else all.
  const scope = warehouseScope(user, inv.warehouses);
  const [warehousePick, setWarehousePick] = useState(() => localStorage.getItem(WAREHOUSE_KEY) ?? '');
  const warehouse =
    (warehousePick === ALL && scope.showAll) || scope.visible.some((w) => w.id === warehousePick)
      ? warehousePick
      : scope.own.find((w) => scope.visible.includes(w))?.id ?? (scope.showAll ? ALL : scope.visible[0]?.id ?? '');
  const pickWarehouse = (w: string) => {
    localStorage.setItem(WAREHOUSE_KEY, w);
    setWarehousePick(w);
  };

  // If permissions change on sync, don't leave them on a screen they can no longer use.
  useEffect(() => {
    const seg = SEGMENT_OF[view.tab];
    if ((seg === 'sales' && !p.sales) || (seg === 'inventory' && !p.inventory)) setView({ tab: startTab(p), quote: null });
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
      setDraftState(saved?.draft ?? emptyDraft(data.appSettings.gstRate));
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

  const tabs = adminTabs(user.permissions);
  const reviewCount = p.approveMaster ? data.changes.length + inv.itemChanges.length : 0;
  const stale = sync$.lastSync && Date.now() - new Date(sync$.lastSync).getTime() > STALE_DAYS * 86400_000;
  const offline = sync$.status === 'offline';

  if (!draft) return null;

  return (
    <>
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand">
            <img src={`${import.meta.env.BASE_URL}brand/logo-square.png`} alt="" />
            <span className="brand-name">EKKAM</span>
            {isDemo() && <span className="badge custom">demo</span>}
          </div>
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
        <nav className="tabs">
          {p.sales && p.inventory && (
            <div className="seg segment-switch">
              <button className={segment === 'sales' ? 'on' : ''} onClick={() => go('calc')}>
                Sales
              </button>
              <button className={segment === 'inventory' ? 'on' : ''} onClick={() => go('stock')}>
                Inventory
              </button>
            </div>
          )}
          {segment === 'sales' && p.sales && (
            <>
              <button className={`tab ${view.tab === 'calc' && !view.quote ? 'active' : ''}`} onClick={() => go('calc')}>
                Calculator
              </button>
              <button className={`tab ${view.tab === 'history' ? 'active' : ''}`} onClick={() => go('history')}>
                History
              </button>
            </>
          )}
          {segment === 'inventory' && p.inventory && (
            <>
              <button className={`tab ${view.tab === 'stock' ? 'active' : ''}`} onClick={() => go('stock')}>
                Stock
              </button>
              <button className={`tab ${view.tab === 'entry' ? 'active' : ''}`} onClick={() => go('entry')}>
                New entry
              </button>
              <button className={`tab ${view.tab === 'invHistory' ? 'active' : ''}`} onClick={() => go('invHistory')}>
                History
              </button>
            </>
          )}
          {tabs.length > 0 && (
            <button className={`tab ${view.tab === 'admin' ? 'active' : ''}`} onClick={() => go('admin')}>
              Admin
              {reviewCount > 0 && <span className="count">{reviewCount}</span>}
            </button>
          )}
        </nav>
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
            onEdit={
              view.quote.createdBy === user.id || user.permissions.viewAllQuotes
                ? () => load(structuredClone(toDraft(view.quote!)), view.quote)
                : undefined
            }
            onDuplicate={() => {
              const d = structuredClone(toDraft(view.quote!));
              d.lines = d.lines.map((l) => ({ ...l, id: uid('l-') }));
              d.discountPct = Math.min(d.discountPct, user.permissions.maxDiscount);
              load(d, null);
              toast('Copied into a new quote');
            }}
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
          <StockView user={user} warehouses={inv.warehouses} items={inv.items} stock={inv.stock} warehouse={warehouse} onWarehouse={pickWarehouse} />
        ) : view.tab === 'entry' ? (
          <EntryForm
            user={user}
            warehouses={inv.warehouses}
            items={inv.items}
            recipes={inv.recipes}
            stock={inv.stock}
            preferredWarehouse={warehouse}
            onSaved={() => window.scrollTo(0, 0)}
          />
        ) : view.tab === 'invHistory' ? (
          <InventoryHistory user={user} warehouses={inv.warehouses} entries={inv.entries} pendingIds={inv.pendingEntryIds} />
        ) : tabs.length > 0 ? (
          <Admin
            user={user}
            changes={data.changes}
            itemChanges={inv.itemChanges}
            customPrices={data.customPrices}
            catalog={data.catalog}
            users={data.users}
            warehouses={inv.warehouses}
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

      {menu && <AccountMenu session={session} pending={outbox.length} onClose={() => setMenu(false)} />}
    </>
  );
}

function AccountMenu({ session, pending, onClose }: { session: Session; pending: number; onClose: () => void }) {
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
