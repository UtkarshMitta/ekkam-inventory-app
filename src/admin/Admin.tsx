import { useMemo, useState } from 'react';
import { enqueue } from '../data/sync';
import { formatInr } from '../lib/pricing';
import { skuLabel, uid } from '../lib/defaults';
import type { CatalogChange, CustomPriceLog, ItemChange, Permissions, Sku, User, Warehouse } from '../lib/types';
import { Modal, NumberInput, useToast } from '../ui/ui';

type Tab = 'review' | 'custom' | 'products' | 'users';

export function adminTabs(p: Permissions): Tab[] {
  const tabs: Tab[] = [];
  if (p.approveMaster) tabs.push('review');
  if (p.viewCustomPrices) tabs.push('custom');
  if (p.removeItems) tabs.push('products');
  if (p.manageUsers) tabs.push('users');
  return tabs;
}

const LABELS: Record<Tab, string> = { review: 'Review', custom: 'Custom prices', products: 'Products', users: 'Users' };

export function Admin(props: {
  user: User;
  changes: CatalogChange[];
  itemChanges: ItemChange[];
  customPrices: CustomPriceLog[];
  catalog: Sku[];
  users: User[];
  warehouses: Warehouse[];
}) {
  const tabs = adminTabs(props.user.permissions);
  const reviewCount = props.changes.length + props.itemChanges.length;
  const [tab, setTab] = useState<Tab>(tabs[0]);
  return (
    <>
      <div className="row" style={{ marginTop: 14 }}>
        <div className="seg">
          {tabs.map((t) => (
            <button key={t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>
              {LABELS[t]}
              {t === 'review' && reviewCount > 0 && ` (${reviewCount})`}
            </button>
          ))}
        </div>
      </div>
      {tab === 'review' && <Review changes={props.changes} />}
      {tab === 'review' && props.itemChanges.length > 0 && <ItemReview changes={props.itemChanges} />}
      {tab === 'custom' && <CustomPrices log={props.customPrices} />}
      {tab === 'products' && <Products catalog={props.catalog} />}
      {tab === 'users' && <Users users={props.users} me={props.user} warehouses={props.warehouses} />}
    </>
  );
}

const now = () => new Date().toISOString();
const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

function Review({ changes }: { changes: CatalogChange[] }) {
  const toast = useToast();
  const review = async (c: CatalogChange, decision: 'approve' | 'reject') => {
    await enqueue({ type: 'reviewChange', id: uid('op-'), at: now(), changeId: c.id, decision });
    toast(decision === 'approve' ? 'Approved — written to the master sheet on next sync' : 'Rejected');
  };
  return (
    <section className="card">
      <div className="card-head">
        <h2>Waiting for the master sheet</h2>
      </div>
      <p className="small muted" style={{ marginTop: 0 }}>
        Approving writes the change into the master Products sheet. Rejecting a price change puts the old price back; rejecting a new product hides it.
      </p>
      {changes.length === 0 && <div className="empty">Nothing to review.</div>}
      {changes.map((c) => (
        <div key={c.id} className="list-item">
          <div className="main">
            <div className="title">
              {skuLabel(c.name, c.weightG)}{' '}
              <span className={`badge ${c.privileged ? 'pending' : 'unapproved'}`}>{c.type === 'add' ? 'new product' : 'price change'}</span>
            </div>
            <div className="small">
              {c.type === 'add' ? (
                <>MRP {formatInr(c.mrp)}</>
              ) : (
                <>
                  {formatInr(c.oldMrp)} → <b>{formatInr(c.mrp)}</b>
                  {c.oldMrp > 0 && <span className="muted"> ({c.mrp > c.oldMrp ? '+' : ''}{(((c.mrp - c.oldMrp) / c.oldMrp) * 100).toFixed(0)}%)</span>}
                </>
              )}
            </div>
            <div className="tiny muted">
              {c.byName} · {when(c.at)} {c.privileged ? '· already live in the app' : '· shown as unapproved'}
            </div>
          </div>
          <button className="btn small danger" onClick={() => review(c, 'reject')}>
            Reject
          </button>
          <button className="btn small primary" onClick={() => review(c, 'approve')}>
            Approve
          </button>
        </div>
      ))}
    </section>
  );
}

function ItemReview({ changes }: { changes: ItemChange[] }) {
  const toast = useToast();
  const review = async (c: ItemChange, decision: 'approve' | 'reject') => {
    await enqueue({ type: 'reviewItemChange', id: uid('op-'), at: now(), changeId: c.id, decision });
    toast(decision === 'approve' ? 'Approved — written to the Stock Items sheet on next sync' : 'Rejected');
  };
  return (
    <section className="card">
      <div className="card-head">
        <h2>Stock items</h2>
      </div>
      <p className="small muted" style={{ marginTop: 0 }}>
        These are already live in the app. Approving writes them into the master Stock Items sheet.
      </p>
      {changes.map((c) => (
        <div key={c.id} className="list-item">
          <div className="main">
            <div className="title">
              {c.name} <span className="badge pending">{c.type === 'add' ? 'new item' : 'edited'}</span>
            </div>
            <div className="small">
              {c.type === 'add' ? (
                <>
                  Counted in {c.unit}
                  {c.category && ` · ${c.category}`}
                </>
              ) : (
                [
                  c.oldName !== c.name && `Name: ${c.oldName} → ${c.name}`,
                  c.oldUnit !== c.unit && `Unit: ${c.oldUnit} → ${c.unit}`,
                  c.oldCategory !== c.category && `Category: ${c.oldCategory || '—'} → ${c.category || '—'}`,
                ]
                  .filter(Boolean)
                  .join(' · ') || 'No changes'
              )}
            </div>
            <div className="tiny muted">
              {c.byName} · {when(c.at)}
            </div>
          </div>
          <button className="btn small danger" onClick={() => review(c, 'reject')}>
            Reject
          </button>
          <button className="btn small primary" onClick={() => review(c, 'approve')}>
            Approve
          </button>
        </div>
      ))}
    </section>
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

function Products({ catalog }: { catalog: Sku[] }) {
  const toast = useToast();
  const [q, setQ] = useState('');
  const [confirm, setConfirm] = useState<Sku | null>(null);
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
                <td className="right">
                  <button className="btn small danger" onClick={() => setConfirm(s)}>
                    Remove
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {confirm && (
        <Modal title="Remove product?" onClose={() => setConfirm(null)}>
          <p>
            <b>{skuLabel(confirm.name, confirm.weightG)}</b> will be removed from the app and moved to the “Removed Items” sheet, grouped by approved and unapproved items.
          </p>
          <div className="actions">
            <button className="btn" onClick={() => setConfirm(null)}>
              Cancel
            </button>
            <button
              className="btn primary"
              onClick={async () => {
                await enqueue({ type: 'removeProduct', id: uid('op-'), at: now(), skuId: confirm.id });
                setConfirm(null);
                toast('Removed');
              }}
            >
              Remove
            </button>
          </div>
        </Modal>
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
