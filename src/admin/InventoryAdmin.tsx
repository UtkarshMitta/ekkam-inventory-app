import { useMemo, useState } from 'react';
import { enqueue } from '../data/sync';
import { uid } from '../lib/defaults';
import { compatibleUnits, convert, formatQty, round3 } from '../lib/stock';
import type { ItemChange, ItemMerge, Sku, StockEntry, StockItem, StockLevels, User, Warehouse } from '../lib/types';
import { Confirm, Modal, MoreMenu, useToast } from '../ui/ui';
import { ItemModal } from '../inventory/ItemModal';
import { ItemPicker } from '../inventory/LinesEditor';
import { itemMovements, MovementsTable } from '../inventory/ItemEntries';
import { ApprovalHistory, ProductForm, when } from './Admin';
import { PRODUCT_PREFIX } from '../server/inventory';

export interface InventoryAdminProps {
  tab: 'review' | 'items' | 'categories';
  user: User;
  items: StockItem[];
  itemChanges: ItemChange[];
  merges: ItemMerge[];
  itemHistory: ItemChange[];
  mergeHistory: ItemMerge[];
  categories: string[];
  stock: StockLevels;
  warehouses: Warehouse[];
  entries: StockEntry[];
  catalog: Sku[];
}

const now = () => new Date().toISOString();

export function InventoryAdmin(props: InventoryAdminProps) {
  if (props.tab === 'review') return <ItemReview {...props} />;
  if (props.tab === 'items') return <Items {...props} />;
  return <Categories categories={props.categories} />;
}

function ItemReview(props: InventoryAdminProps) {
  const toast = useToast();
  const [editing, setEditing] = useState<StockItem | null>(null);
  const byId = new Map(props.items.map((i) => [i.id, i]));
  const reviewItem = async (c: ItemChange, decision: 'approve' | 'reject') => {
    await enqueue({ type: 'reviewItemChange', id: uid('op-'), at: now(), changeId: c.id, decision });
    toast(decision === 'approve' ? 'Approved — written to the Stock Items sheet on next sync' : 'Rejected');
  };
  const reviewMerge = async (m: ItemMerge, decision: 'approve' | 'reject') => {
    await enqueue({ type: 'reviewMerge', id: uid('op-'), at: now(), mergeId: m.id, decision });
    toast(decision === 'approve' ? 'Merge approved' : 'Merge rejected');
  };
  return (
    <>
      <section className="card">
        <div className="card-head">
          <h2>Stock items waiting for approval</h2>
        </div>
        <p className="small muted" style={{ marginTop: 0 }}>
          Items from people without edit rights show as unapproved until approved. Correct anything before approving.
        </p>
        {props.itemChanges.length === 0 && <div className="empty">Nothing to review.</div>}
        {props.itemChanges.map((c) => (
          <div key={c.id} className="list-item">
            <div className="main">
              <div className="title">
                {c.name} <span className={`badge ${c.privileged ? 'pending' : 'unapproved'}`}>{c.type === 'add' ? 'new item' : 'edited'}</span>
              </div>
              <div className="small">
                {c.type === 'add'
                  ? `Counted in ${c.unit}${c.category ? ` · ${c.category}` : ''}`
                  : [
                      c.oldName !== c.name && `Name: ${c.oldName} → ${c.name}`,
                      c.oldUnit !== c.unit && `Unit: ${c.oldUnit} → ${c.unit}`,
                      c.oldCategory !== c.category && `Category: ${c.oldCategory || '—'} → ${c.category || '—'}`,
                    ]
                      .filter(Boolean)
                      .join(' · ') || 'No changes'}
              </div>
              <div className="tiny muted">
                {c.byName} · {when(c.at)}
              </div>
            </div>
            <MoreMenu
              label={`More for ${c.name}`}
              items={[
                ...(byId.has(c.itemId) ? [{ label: 'Edit before approving', onClick: () => setEditing(byId.get(c.itemId)!) }] : []),
                { label: 'Reject', danger: true, onClick: () => void reviewItem(c, 'reject') },
              ]}
            />
            <button className="btn small primary" onClick={() => reviewItem(c, 'approve')}>
              Approve
            </button>
          </div>
        ))}
      </section>

      {props.merges.length > 0 && (
        <section className="card">
          <div className="card-head">
            <h2>Merges waiting for approval</h2>
          </div>
          {props.merges.map((m) => (
            <div key={m.id} style={{ padding: '10px 0', borderBottom: '1px solid var(--line)' }}>
              <div className="title" style={{ fontWeight: 600 }}>
                {m.sourceNames.join(', ')} → {m.targetName}
              </div>
              <div className="tiny muted">
                Set up by {m.byName} · {when(m.at)}
              </div>
              <MergePreview target={byId.get(m.targetId)} sources={m.sourceIds.map((id) => byId.get(id)).filter((x): x is StockItem => !!x)} stock={props.stock} warehouses={props.warehouses} />
              <div className="row" style={{ justifyContent: 'flex-end', marginTop: 8 }}>
                <button className="btn small danger" onClick={() => reviewMerge(m, 'reject')}>
                  Reject
                </button>
                <button className="btn small primary" onClick={() => reviewMerge(m, 'approve')}>
                  Approve merge
                </button>
              </div>
            </div>
          ))}
        </section>
      )}

      <ApprovalHistory
        rows={[
          ...props.itemHistory.map((c) => ({
            id: c.id,
            title: c.name,
            what: c.type === 'add' ? `new item · ${c.unit}${c.category ? ` · ${c.category}` : ''}` : 'edited',
            status: c.status,
            by: c.byName,
            reviewedBy: c.reviewedBy,
            reviewedAt: c.reviewedAt,
            onEdit: byId.has(c.itemId) ? () => setEditing(byId.get(c.itemId)!) : undefined,
          })),
          ...props.mergeHistory.map((m) => ({
            id: m.id,
            title: `${m.sourceNames.join(', ')} → ${m.targetName}`,
            what: 'merge',
            status: m.status,
            by: m.byName,
            reviewedBy: m.reviewedBy,
            reviewedAt: m.reviewedAt,
            onEdit: byId.has(m.targetId) ? () => setEditing(byId.get(m.targetId)!) : undefined,
          })),
        ].sort((a, b) => b.reviewedAt.localeCompare(a.reviewedAt))}
      />
      {editing && (
        <ItemModal item={editing} items={props.items} categories={props.categories} hasStock={hasStock(props.stock, editing.id)} onClose={() => setEditing(null)} />
      )}
    </>
  );
}

const hasStock = (stock: StockLevels, id: string) => Object.values(stock).some((w) => (w[id] ?? 0) !== 0);

function Items(props: InventoryAdminProps) {
  const [q, setQ] = useState('');
  const [editing, setEditing] = useState<StockItem | 'new' | null>(null);
  const [editingProduct, setEditingProduct] = useState<Sku | null>(null);
  const [merging, setMerging] = useState(false);
  const p = props.user.permissions;
  const productOf = (i: StockItem) => props.catalog.find((s) => PRODUCT_PREFIX + s.id === i.id);
  const rows = useMemo(() => {
    const n = q.trim().toLowerCase();
    return n ? props.items.filter((i) => `${i.name} ${i.category}`.toLowerCase().includes(n)) : props.items;
  }, [props.items, q]);
  return (
    <section className="card">
      <div className="card-head">
        <h2>Stock items</h2>
        {p.approveMaster && (
          <button className="btn small" onClick={() => setMerging(true)}>
            Merge items
          </button>
        )}
        {p.editStockItems && (
          <button className="btn small" onClick={() => setEditing('new')}>
            + New item
          </button>
        )}
      </div>
      <input type="search" placeholder="Search items" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="table-wrap">
        <table className="table" style={{ marginTop: 8 }}>
          <tbody>
            {rows.map((i) => (
              <tr key={i.id}>
                <td>
                  {i.name} {i.unapproved && <span className="badge unapproved">unapproved</span>}
                  {!i.unapproved && i.pendingMaster && <span className="badge pending">pending master</span>}
                  {i.fromProduct && <span className="badge custom">sales product</span>}
                  <div className="tiny muted">
                    {i.unit}
                    {i.category && ` · ${i.category}`}
                  </div>
                </td>
                <td className="right" style={{ width: 44 }}>
                  <MoreMenu
                    label={`More for ${i.name}`}
                    items={
                      i.fromProduct
                        ? p.editCatalog && productOf(i)
                          ? [{ label: 'Edit product', onClick: () => setEditingProduct(productOf(i)!) }]
                          : []
                        : p.editStockItems || p.approveMaster
                          ? [{ label: 'Edit', onClick: () => setEditing(i) }]
                          : []
                    }
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {editing && (
        <ItemModal
          item={editing === 'new' ? null : editing}
          items={props.items}
          categories={props.categories}
          hasStock={editing !== 'new' && hasStock(props.stock, editing.id)}
          onClose={() => setEditing(null)}
        />
      )}
      {editingProduct && <ProductForm sku={editingProduct} catalog={props.catalog} onClose={() => setEditingProduct(null)} />}
      {merging && <MergeModal {...props} onClose={() => setMerging(false)} />}
    </section>
  );
}

/** Per-warehouse stock before and after a merge. */
function MergePreview(props: { target?: StockItem; sources: StockItem[]; stock: StockLevels; warehouses: Warehouse[] }) {
  const { target, sources } = props;
  if (!target || !sources.length) return null;
  const rows = props.warehouses
    .map((w) => {
      const keep = props.stock[w.id]?.[target.id] ?? 0;
      const moved = sources.map((s) => {
        const n = props.stock[w.id]?.[s.id] ?? 0;
        let inTarget = n;
        try {
          inTarget = convert(n, s.unit, target.unit);
        } catch {
          // different units are refused when the merge is set up
        }
        return { s, n, inTarget };
      });
      return { w, keep, moved, after: round3(keep + moved.reduce((sum, m) => sum + m.inTarget, 0)) };
    })
    .filter((r) => r.keep !== 0 || r.moved.some((m) => m.n !== 0));
  return (
    <div className="table-wrap" style={{ marginTop: 8 }}>
      <table className="table small">
        <thead>
          <tr>
            <th>Warehouse</th>
            <th className="right">{target.name} now</th>
            {sources.map((s) => (
              <th key={s.id} className="right">
                + {s.name}
              </th>
            ))}
            <th className="right">After merge</th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && (
            <tr>
              <td colSpan={sources.length + 3} className="muted">
                None of these items has any stock yet.
              </td>
            </tr>
          )}
          {rows.map((r) => (
            <tr key={r.w.id}>
              <td>{r.w.name}</td>
              <td className="right num">{formatQty(r.keep, target.unit)}</td>
              {r.moved.map((m) => (
                <td key={m.s.id} className="right num">
                  {formatQty(m.n, m.s.unit)}
                </td>
              ))}
              <td className="right num" style={{ fontWeight: 600 }}>
                {formatQty(r.after, target.unit)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="tiny muted" style={{ margin: '6px 0 0' }}>
        The merged items disappear from lists; their past entries stay in History under their old names.
      </p>
    </div>
  );
}

/** Pick two items, see their stock and latest entries side by side, name the result, then send it for approval. */
function MergeModal(props: InventoryAdminProps & { onClose: () => void }) {
  const toast = useToast();
  const [first, setFirst] = useState<StockItem | null>(null);
  const [second, setSecond] = useState<StockItem | null>(null);
  const [name, setName] = useState('');
  const [confirming, setConfirming] = useState(false);
  const compatible = first && second ? compatibleUnits(first.unit).includes(second.unit) : true;
  const stockOf = (item: StockItem) =>
    props.warehouses.map((w) => ({ w, n: props.stock[w.id]?.[item.id] ?? 0 })).filter((x) => x.n !== 0);
  const total = (item: StockItem) => round3(stockOf(item).reduce((s, x) => s + x.n, 0));
  // The merged item keeps the first item's unit; the second item's stock is converted into it.
  const after = first && second && compatible
    ? props.warehouses
        .map((w) => {
          const a = props.stock[w.id]?.[first.id] ?? 0;
          const b = props.stock[w.id]?.[second.id] ?? 0;
          return { w, n: round3(a + convert(b, second.unit, first.unit)) };
        })
        .filter((x) => x.n !== 0)
    : [];
  const pickFirst = (it: StockItem) => {
    setFirst(it);
    setName(it.name);
  };
  const others = (exclude: StockItem | null) => props.items.filter((i) => i.id !== exclude?.id);
  const card = (label: string, item: StockItem | null, pick: (i: StockItem) => void, exclude: StockItem | null) => (
    <div className="merge-col">
      <label className="field">
        {label}
        <ItemPicker items={others(exclude)} value={item} aria-label={label} placeholder="Search the inventory" onChange={pick} />
      </label>
      {item && (
        <>
          <div className="small" style={{ margin: '6px 0' }}>
            {item.unit}
            {item.category && ` · ${item.category}`}
            {item.fromProduct && <span className="badge custom" style={{ marginLeft: 6 }}>sales product</span>}
          </div>
          <div className="small">
            Total <b>{formatQty(total(item), item.unit)}</b>
            {stockOf(item).map((x) => (
              <span key={x.w.id} className="muted">
                {' '}
                · {x.w.name} {formatQty(x.n, item.unit)}
              </span>
            ))}
          </div>
          <h3 style={{ margin: '8px 0 4px' }}>Latest entries</h3>
          <MovementsTable rows={itemMovements(item, props.entries, props.warehouses)} limit={5} />
        </>
      )}
    </div>
  );
  return (
    <Modal title="Merge two items" onClose={props.onClose}>
      <div className="merge-grid">
        {card('First item (kept)', first, pickFirst, second)}
        {card('Second item (merged into it)', second, setSecond, first)}
      </div>
      {first && second && !compatible && (
        <p className="error-text">
          {first.name} is counted in {first.unit} and {second.name} in {second.unit}, so they can’t be merged.
        </p>
      )}
      {first && second && compatible && (
        <div className="merge-result">
          <h3>After the merge</h3>
          <label className="field" style={{ marginTop: 6 }}>
            Name of the merged item
            <input type="text" value={name} disabled={first.fromProduct} onChange={(e) => setName(e.target.value)} />
            {first.fromProduct && <span className="tiny muted">Sales products are renamed in Sales → Admin → Products.</span>}
          </label>
          <div className="small" style={{ marginTop: 6 }}>
            {first.unit}
            {first.category && ` · ${first.category}`} · total{' '}
            <b>{formatQty(round3(after.reduce((s, x) => s + x.n, 0)), first.unit)}</b>
            {after.map((x) => (
              <span key={x.w.id} className="muted">
                {' '}
                · {x.w.name} {formatQty(x.n, first.unit)}
              </span>
            ))}
          </div>
          <p className="tiny muted" style={{ margin: '6px 0 0' }}>
            {second.name} disappears from lists; its past entries stay in History under its old name and count toward the merged item.
          </p>
        </div>
      )}
      <div className="actions">
        <button className="btn" onClick={props.onClose}>
          Cancel
        </button>
        <button className="btn primary" disabled={!first || !second || !compatible || !name.trim()} onClick={() => setConfirming(true)}>
          Merge…
        </button>
      </div>
      {confirming && first && second && (
        <Confirm
          title="Merge these items?"
          confirmLabel="Yes, send for approval"
          onClose={() => setConfirming(false)}
          onConfirm={async () => {
            await enqueue({ type: 'requestMerge', id: uid('op-'), at: now(), mergeId: uid('mg-'), targetId: first.id, sourceIds: [second.id], newName: name.trim() });
            toast('Merge sent — approve it in Review to apply it');
            props.onClose();
          }}
        >
          <p>
            <b>{second.name}</b> will be merged into <b>{first.name}</b>
            {name.trim() !== first.name ? (
              <>
                , renamed <b>{name.trim()}</b>
              </>
            ) : null}
            . It takes effect once approved in Review.
          </p>
        </Confirm>
      )}
    </Modal>
  );
}

function Categories({ categories }: { categories: string[] }) {
  const toast = useToast();
  const [list, setList] = useState(categories);
  const [draft, setDraft] = useState('');
  const [removing, setRemoving] = useState<string | null>(null);
  const changed = list.join('|') !== categories.join('|');
  const add = () => {
    const n = draft.trim();
    if (!n) return;
    if (list.some((c) => c.toLowerCase() === n.toLowerCase())) return toast(`${n} is already there`, 'warn');
    setList([...list, n]);
    setDraft('');
  };
  return (
    <section className="card">
      <div className="card-head">
        <h2>Categories</h2>
      </div>
      <p className="small muted" style={{ marginTop: 0 }}>
        Stock items can only use these categories.
      </p>
      {list.map((c, i) => (
        <div key={c + i} className="list-item" style={{ padding: '6px 0' }}>
          <input type="text" value={c} aria-label="Category name" onChange={(e) => setList(list.map((x, j) => (j === i ? e.target.value : x)))} />
          <MoreMenu label={`More for ${c}`} items={[{ label: 'Remove…', danger: true, onClick: () => setRemoving(c) }]} />
        </div>
      ))}
      <div className="row" style={{ marginTop: 10, flexWrap: 'nowrap' }}>
        <input
          type="text"
          placeholder="New category"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              add();
            }
          }}
        />
        <button className="btn" onClick={add} disabled={!draft.trim()}>
          Add
        </button>
      </div>
      <div className="row" style={{ justifyContent: 'flex-end', marginTop: 12 }}>
        <button className="btn ghost" disabled={!changed} onClick={() => setList(categories)}>
          Undo changes
        </button>
        <button
          className="btn primary"
          disabled={!changed}
          onClick={async () => {
            await enqueue({ type: 'saveCategories', id: uid('op-'), at: now(), names: list.map((c) => c.trim()).filter(Boolean) });
            toast('Categories saved');
          }}
        >
          Save categories
        </button>
      </div>
      {removing && (
        <Confirm
          title="Remove this category?"
          confirmLabel="Yes, remove"
          onClose={() => setRemoving(null)}
          onConfirm={() => {
            setList(list.filter((c) => c !== removing));
            setRemoving(null);
          }}
        >
          <p>
            <b>{removing}</b> won’t be available for new or edited items. Items already in it keep it until edited. Remember to save.
          </p>
        </Confirm>
      )}
    </section>
  );
}
