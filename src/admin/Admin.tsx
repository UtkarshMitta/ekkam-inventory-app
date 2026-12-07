import { useMemo, useState } from 'react';
import { enqueue } from '../data/sync';
import { formatInr } from '../lib/pricing';
import { skuLabel, uid } from '../lib/defaults';
import type { CatalogChange, CustomPriceLog, Permissions, Sku, User, Warehouse } from '../lib/types';
import { Confirm, Modal, MoreMenu, NumberInput, useToast } from '../ui/ui';
import { InventoryAdmin, type InventoryAdminProps } from './InventoryAdmin';

export type Segment = 'sales' | 'inventory';
type Tab = 'review' | 'custom' | 'products' | 'items' | 'categories' | 'users';

/** Admin tabs for one part of the app. Sales and Inventory each have their own. */
export function adminTabs(p: Permissions, segment: Segment): Tab[] {
  const tabs: Tab[] = [];
  if (p.approveMaster) tabs.push('review');
  if (segment === 'sales') {
    if (p.viewCustomPrices) tabs.push('custom');
    if (p.removeItems || p.editCatalog) tabs.push('products');
  } else {
    if (p.editStockItems || p.approveMaster) tabs.push('items');
    if (p.approveMaster) tabs.push('categories');
  }
  if (p.manageUsers) tabs.push('users');
  return tabs;
}

const LABELS: Record<Tab, string> = {
  review: 'Review',
  custom: 'Custom prices',
  products: 'Products',
  items: 'Items',
  categories: 'Categories',
  users: 'Users',
};

export function Admin(
  props: {
    segment: Segment;
    user: User;
    changes: CatalogChange[];
    changeHistory: CatalogChange[];
    customPrices: CustomPriceLog[];
    catalog: Sku[];
    users: User[];
    warehouses: Warehouse[];
  } & Omit<InventoryAdminProps, 'tab' | 'user'>,
) {
  const tabs = adminTabs(props.user.permissions, props.segment);
  const [picked, setTab] = useState<Tab>(tabs[0]);
  const tab = tabs.includes(picked) ? picked : tabs[0];
  const reviewCount = props.segment === 'sales' ? props.changes.length : props.itemChanges.length + props.merges.length;
  return (
    <>
      <div className="row" style={{ marginTop: 14 }}>
        <div className="seg seg-scroll">
          {tabs.map((t) => (
            <button key={t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>
              {LABELS[t]}
              {t === 'review' && reviewCount > 0 && ` (${reviewCount})`}
            </button>
          ))}
        </div>
      </div>
      {props.segment === 'sales' ? (
        <>
          {tab === 'review' && <Review changes={props.changes} history={props.changeHistory} catalog={props.catalog} />}
          {tab === 'custom' && <CustomPrices log={props.customPrices} />}
          {tab === 'products' && <Products catalog={props.catalog} user={props.user} />}
        </>
      ) : (
        (tab === 'review' || tab === 'items' || tab === 'categories') && <InventoryAdmin {...props} tab={tab} />
      )}
      {tab === 'users' && <Users users={props.users} me={props.user} warehouses={props.warehouses} />}
    </>
  );
}

const now = () => new Date().toISOString();
export const when = (iso: string) => (iso ? new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '');

const CHANGE_LABEL: Record<CatalogChange['type'], string> = { add: 'new product', price: 'price change', edit: 'details edited' };

function Review({ changes, history, catalog }: { changes: CatalogChange[]; history: CatalogChange[]; catalog: Sku[] }) {
  const toast = useToast();
  const [editing, setEditing] = useState<{ change?: CatalogChange; sku?: Sku } | null>(null);
  const review = async (c: CatalogChange, decision: 'approve' | 'reject') => {
    await enqueue({ type: 'reviewChange', id: uid('op-'), at: now(), changeId: c.id, decision });
    toast(decision === 'approve' ? 'Approved — written to the master sheet on next sync' : 'Rejected');
  };
  const skuById = new Map(catalog.map((s) => [s.id, s]));
  return (
    <>
      <section className="card">
        <div className="card-head">
          <h2>Waiting for the master sheet</h2>
        </div>
        <p className="small muted" style={{ marginTop: 0 }}>
          Approving writes the change into the master Products sheet. You can correct a change before approving it.
        </p>
        {changes.length === 0 && <div className="empty">Nothing to review.</div>}
        {changes.map((c) => (
          <div key={c.id} className="list-item">
            <div className="main">
              <div className="title">
                {skuLabel(c.name, c.weightG)} <span className={`badge ${c.privileged ? 'pending' : 'unapproved'}`}>{CHANGE_LABEL[c.type]}</span>
              </div>
              <div className="small">
                {c.type === 'add' ? (
                  <>MRP {formatInr(c.mrp)}{c.category && ` · ${c.category}`}</>
                ) : (
                  <>
                    {formatInr(c.oldMrp)} → <b>{formatInr(c.mrp)}</b>
                    {c.oldMrp > 0 && c.mrp !== c.oldMrp && <span className="muted"> ({c.mrp > c.oldMrp ? '+' : ''}{(((c.mrp - c.oldMrp) / c.oldMrp) * 100).toFixed(0)}%)</span>}
                  </>
                )}
              </div>
              <div className="tiny muted">
                {c.byName} · {when(c.at)} {c.privileged ? '· already live in the app' : '· shown as unapproved'}
              </div>
            </div>
            <MoreMenu label={`More for ${c.name}`} items={[{ label: 'Edit before approving', onClick: () => setEditing({ change: c }) }, { label: 'Reject', danger: true, onClick: () => void review(c, 'reject') }]} />
            <button className="btn small primary" onClick={() => review(c, 'approve')}>
              Approve
            </button>
          </div>
        ))}
      </section>
      <ApprovalHistory
        rows={history.map((c) => ({
          id: c.id,
          title: skuLabel(c.name, c.weightG),
          what: `${CHANGE_LABEL[c.type]}${c.type !== 'add' ? ` · ${formatInr(c.oldMrp)} → ${formatInr(c.mrp)}` : ` · MRP ${formatInr(c.mrp)}`}`,
          status: c.status,
          by: c.byName,
          reviewedBy: c.reviewedBy,
          reviewedAt: c.reviewedAt,
          onEdit: skuById.has(c.skuId) ? () => setEditing({ sku: skuById.get(c.skuId) }) : undefined,
        }))}
      />
      {editing && <ProductForm change={editing.change} sku={editing.sku} catalog={catalog} onClose={() => setEditing(null)} />}
    </>
  );
}

export interface HistoryRow {
  id: string;
  title: string;
  what: string;
  status: string;
  by: string;
  reviewedBy: string;
  reviewedAt: string;
  onEdit?: () => void;
}

/** Everything approved or rejected recently, with a way to edit the item now. */
export function ApprovalHistory({ rows }: { rows: HistoryRow[] }) {
  const [q, setQ] = useState('');
  const shown = rows.filter((r) => !q.trim() || `${r.title} ${r.what} ${r.by} ${r.reviewedBy}`.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <section className="card">
      <div className="card-head">
        <h2>Approval history</h2>
        <span className="muted small">{rows.length} recent</span>
      </div>
      {rows.length > 0 && <input type="search" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} />}
      {rows.length === 0 && <div className="empty">Nothing reviewed yet.</div>}
      {shown.map((r) => (
        <div key={r.id} className="list-item">
          <div className="main">
            <div className="title">
              {r.title} <span className={`badge ${r.status === 'approved' ? 'pending' : 'unapproved'}`}>{r.status}</span>
            </div>
            <div className="small">{r.what}</div>
            <div className="tiny muted">
              By {r.by} · {r.status} by {r.reviewedBy} {when(r.reviewedAt)}
            </div>
          </div>
          {r.onEdit && (
            <button className="btn small" onClick={r.onEdit}>
              Edit
            </button>
          )}
        </div>
      ))}
    </section>
  );
}

/** Edit a product's details: either a pending change (before approving) or a live product. */
function ProductForm(props: { change?: CatalogChange; sku?: Sku; catalog: Sku[]; onClose: () => void }) {
  const toast = useToast();
  const src = props.change ?? props.sku!;
  const [name, setName] = useState(src.name);
  const [weight, setWeight] = useState<number | null>(src.weightG || null);
  const [mrp, setMrp] = useState<number | null>(src.mrp);
  const [category, setCategory] = useState(src.category);
  const [error, setError] = useState('');
  const categories = [...new Set(props.catalog.map((s) => s.category).filter(Boolean))].sort();
  const save = async () => {
    const n = name.trim();
    if (!n) return setError('Enter a name');
    if (!(mrp && mrp > 0)) return setError('Enter the MRP');
    const base = { id: uid('op-'), at: now(), name: n, weightG: weight ?? 0, mrp, category: category.trim() };
    if (props.change) await enqueue({ type: 'editChange', changeId: props.change.id, ...base });
    else await enqueue({ type: 'editProduct', skuId: props.sku!.id, ...base });
    toast(props.change ? 'Change updated' : 'Product updated — pending the master sheet');
    props.onClose();
  };
  return (
    <Modal title={props.change ? 'Edit before approving' : 'Edit product'} onClose={props.onClose}>
      <form
        className="grid"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <label className="field">
          Name
          <input type="text" value={name} autoFocus onChange={(e) => setName(e.target.value)} />
        </label>
        <div className="grid grid-3">
          <label className="field">
            Weight (g)
            <NumberInput value={weight} integer min={0} onChange={setWeight} />
          </label>
          <label className="field">
            MRP
            <NumberInput value={mrp} min={0} onChange={setMrp} />
          </label>
          <label className="field">
            Category
            <input type="text" list="product-categories" value={category} onChange={(e) => setCategory(e.target.value)} />
            <datalist id="product-categories">
              {categories.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
          </label>
        </div>
        {error && <p className="error-text" style={{ margin: 0 }}>{error}</p>}
        <div className="actions">
          <button type="button" className="btn" onClick={props.onClose}>
            Cancel
          </button>
          <button type="submit" className="btn primary">
            Save
          </button>
        </div>
      </form>
    </Modal>
  );
}

function CustomPrices({ log }: { log: CustomPriceLog[] }) {
  const [q, setQ] = useState('');
  const rows = useMemo(() => {
    const n = q.trim().toLowerCase();
    return n ? log.filter((r) => [r.name, r.byName, r.client, r.quoteNumber].join(' ').toLowerCase().includes(n)) : log;
  }, [log, q]);
  return (
    <section className="card">
      <div className="card-head">
        <h2>Custom prices</h2>
        <span className="muted small">{rows.length} {rows.length === 1 ? 'entry' : 'entries'}</span>
      </div>
      <input type="search" placeholder="Search product, person, client" value={q} onChange={(e) => setQ(e.target.value)} />
      {rows.length === 0 ? (
        <div className="empty">No custom prices yet.</div>
      ) : (
        <div className="table-wrap">
          <table className="table" style={{ marginTop: 8 }}>
            <thead>
              <tr>
                <th>Date</th>
                <th>Product</th>
                <th className="right">MRP</th>
                <th className="right">Custom</th>
                <th>By</th>
                <th>Quote</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className="tiny">{when(r.at)}</td>
                  <td>{skuLabel(r.name, r.weightG)}</td>
                  <td className="right num muted">{formatInr(r.mrp)}</td>
                  <td className="right num" style={{ color: r.customPrice < r.mrp ? 'var(--red)' : 'var(--green)', fontWeight: 600 }}>
                    {formatInr(r.customPrice)}
                  </td>
                  <td>{r.byName}</td>
                  <td className="tiny">
                    {r.quoteNumber}
                    {r.client && <div className="muted">{r.client}</div>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function Products({ catalog, user }: { catalog: Sku[]; user: User }) {
  const toast = useToast();
  const [q, setQ] = useState('');
  const [confirm, setConfirm] = useState<Sku | null>(null);
  const [editing, setEditing] = useState<Sku | null>(null);
  const p = user.permissions;
  const rows = useMemo(() => {
    const n = q.trim().toLowerCase();
    return n ? catalog.filter((s) => `${s.name} ${s.category}`.toLowerCase().includes(n)) : catalog;
  }, [catalog, q]);
  return (
    <section className="card">
      <div className="card-head">
        <h2>Products</h2>
        <span className="muted small">{catalog.length} items</span>
      </div>
      <input type="search" placeholder="Search products" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="table-wrap">
        <table className="table" style={{ marginTop: 8 }}>
          <tbody>
            {rows.map((s) => (
              <tr key={s.id}>
                <td>
                  {skuLabel(s.name, s.weightG)} {s.unapproved && <span className="badge unapproved">unapproved</span>}
                  {!s.unapproved && s.pendingMaster && <span className="badge pending">pending master</span>}
                  {s.category && <div className="tiny muted">{s.category}</div>}
                </td>
                <td className="right num">{formatInr(s.mrp)}</td>
                <td className="right" style={{ width: 44 }}>
                  <MoreMenu
                    label={`More for ${s.name}`}
                    items={[
                      ...(p.editCatalog ? [{ label: 'Edit', onClick: () => setEditing(s) }] : []),
                      ...(p.removeItems ? [{ label: 'Remove…', danger: true, onClick: () => setConfirm(s) }] : []),
                    ]}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {editing && <ProductForm sku={editing} catalog={catalog} onClose={() => setEditing(null)} />}
      {confirm && (
        <Confirm
          title="Remove this product?"
          confirmLabel="Yes, remove"
          onClose={() => setConfirm(null)}
          onConfirm={async () => {
            await enqueue({ type: 'removeProduct', id: uid('op-'), at: now(), skuId: confirm.id });
            setConfirm(null);
            toast('Removed');
          }}
        >
          <p>
            <b>{skuLabel(confirm.name, confirm.weightG)}</b> will be removed from the app and moved to the “Removed Items” sheet. Are you sure?
          </p>
        </Confirm>
      )}
    </section>
  );
}

type Flag = { [K in keyof Permissions]: Permissions[K] extends boolean ? K : never }[keyof Permissions];

const GROUPS: { title: string; segment?: 'sales' | 'inventory'; perms: [Flag, string, string?][] }[] = [
  {
    title: 'Access',
    perms: [
      ['sales', 'Sales', 'Calculator, quotes and sales history'],
      ['inventory', 'Inventory', 'Stock, stock entries and inventory history'],
    ],
  },
  {
    title: 'Sales',
    segment: 'sales',
    perms: [
      ['editCatalog', 'Edit products & prices (live)'],
      ['removeItems', 'Remove products'],
      ['viewCustomPrices', 'See custom prices'],
      ['viewAllQuotes', 'See everyone’s quotes'],
    ],
  },
  {
    title: 'Inventory',
    segment: 'inventory',
    perms: [
      ['viewAllWarehouses', 'View stock in all warehouses', 'Off: they only see their own warehouses'],
      ['editStockItems', 'Add & edit stock items'],
      ['deleteOthersEntries', 'Delete other people’s entries', 'Everyone can delete their own'],
    ],
  },
  {
    title: 'Admin',
    perms: [
      ['approveMaster', 'Approve changes to the master sheet'],
      ['manageUsers', 'Manage users'],
    ],
  },
];

function Users({ users, me, warehouses }: { users: User[]; me: User; warehouses: Warehouse[] }) {
  const toast = useToast();
  const set = async (u: User, patch: Partial<Permissions> & { active?: boolean }) => {
    await enqueue({ type: 'updateUser', id: uid('op-'), at: now(), userId: u.id, patch });
  };
  const summary = (u: User) => {
    const p = u.permissions;
    const parts = [p.sales && `sales (max ${p.maxDiscount}%)`, p.inventory && 'inventory'].filter(Boolean);
    return parts.join(' · ') || 'no access';
  };
  return (
    <section className="card">
      <div className="card-head">
        <h2>Users & permissions</h2>
      </div>
      <p className="small muted" style={{ marginTop: 0 }}>
        To add someone, add a row to the Users sheet with a name and PIN. Changes here reach their device on its next sync.
      </p>
      {users.map((u) => (
        <details key={u.id} className="list-item" style={{ display: 'block' }}>
          <summary style={{ display: 'flex', gap: 8, alignItems: 'center', color: 'var(--ink)', fontSize: 15 }}>
            <span style={{ flex: 1, fontWeight: 600, opacity: u.active ? 1 : 0.5 }}>
              {u.name} {!u.active && <span className="badge pending">inactive</span>}
            </span>
            <span className="small muted">{summary(u)}</span>
          </summary>
          <div style={{ padding: '4px 0 4px' }}>
            {GROUPS.map((g) =>
              g.segment && !u.permissions[g.segment] ? null : (
                <div key={g.title} className="group" style={{ marginTop: 12 }}>
                  <h3>{g.title}</h3>
                  {g.segment === 'sales' && (
                    <div className="switch" style={{ cursor: 'default' }}>
                      <span className="text">Maximum discount</span>
                      <div style={{ width: 80 }}>
                        <MaxDiscount value={u.permissions.maxDiscount} onSave={(v) => set(u, { maxDiscount: v }).then(() => toast(`${u.name}: max discount ${v}%`))} />
                      </div>
                      <span>%</span>
                    </div>
                  )}
                  {g.segment === 'inventory' && (
                    <div className="switch" style={{ cursor: 'default', alignItems: 'flex-start' }}>
                      <span className="text">
                        Makes entries for
                        <span className="hint">They can only add stock entries for these warehouses.</span>
                      </span>
                      <div className="chips" style={{ justifyContent: 'flex-end', maxWidth: 260 }}>
                        {warehouses.map((w) => {
                          const on = u.permissions.warehouses.includes(w.id);
                          return (
                            <button
                              key={w.id}
                              className={`chip ${on ? 'on' : ''}`}
                              onClick={() =>
                                set(u, { warehouses: on ? u.permissions.warehouses.filter((x) => x !== w.id) : [...u.permissions.warehouses, w.id] })
                              }
                            >
                              {on ? '✓ ' : ''}
                              {w.name}
                            </button>
                          );
                        })}
                        {warehouses.length === 0 && <span className="tiny muted">Add warehouses in the Warehouses sheet.</span>}
                      </div>
                    </div>
                  )}
                  {g.perms.map(([k, label, hint]) => (
                    <label className="switch" key={k}>
                      <span className="text">
                        {label}
                        {hint && <span className="hint">{hint}</span>}
                      </span>
                      <input
                        type="checkbox"
                        role="switch"
                        aria-label={label}
                        checked={u.permissions[k]}
                        disabled={u.id === me.id && k === 'manageUsers'}
                        onChange={(e) => set(u, { [k]: e.target.checked })}
                      />
                    </label>
                  ))}
                </div>
              ),
            )}
            <label className="switch" style={{ marginTop: 8 }}>
              <span className="text">
                Active
                <span className="hint">Inactive users can’t sign in or sync.</span>
              </span>
              <input type="checkbox" role="switch" aria-label="Active" checked={u.active} disabled={u.id === me.id} onChange={(e) => set(u, { active: e.target.checked })} />
            </label>
          </div>
        </details>
      ))}
    </section>
  );
}

function MaxDiscount({ value, onSave }: { value: number; onSave: (v: number) => void }) {
  const [v, setV] = useState<number | null>(value);
  return (
    <NumberInput
      value={v}
      min={0}
      max={100}
      onChange={setV}
      aria-label="Maximum discount"
      onKeyDown={(e) => e.key === 'Enter' && v != null && v !== value && onSave(v)}
      inputRef={(el) => {
        if (el) el.onblur = () => v != null && v !== value && onSave(v);
      }}
    />
  );
}
