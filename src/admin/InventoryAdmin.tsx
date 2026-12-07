import { useMemo, useState } from 'react';
import { enqueue } from '../data/sync';
import { uid } from '../lib/defaults';
import { compatibleUnits, convert, formatQty, round3 } from '../lib/stock';
import type { ItemChange, ItemMerge, StockItem, StockLevels, User, Warehouse } from '../lib/types';
import { Confirm, Modal, MoreMenu, useToast } from '../ui/ui';
import { ItemModal } from '../inventory/ItemModal';
import { ItemPicker } from '../inventory/LinesEditor';
import { ApprovalHistory, when } from './Admin';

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
  const [merging, setMerging] = useState(false);
  const p = props.user.permissions;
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
                    items={p.editStockItems && !i.fromProduct ? [{ label: 'Edit', onClick: () => setEditing(i) }] : []}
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

function MergeModal(props: InventoryAdminProps & { onClose: () => void }) {
  const toast = useToast();
  const [target, setTarget] = useState<StockItem | null>(null);
  const [sources, setSources] = useState<string[]>([]);
  const [confirming, setConfirming] = useState(false);
  const candidates = target ? props.items.filter((i) => i.id !== target.id && compatibleUnits(target.unit).includes(i.unit)) : [];
  const chosen = candidates.filter((i) => sources.includes(i.id));
  return (
    <Modal title="Merge items" onClose={props.onClose}>
      <div className="grid">
        <label className="field">
          Item to keep
          <ItemPicker
            items={props.items}
            value={target}
            aria-label="Item to keep"
            placeholder="Search items"
            onChange={(it) => {
              setTarget(it);
              setSources([]);
            }}
          />
        </label>
        {target && (
          <div>
            <h3 style={{ marginBottom: 4 }}>Merge into it</h3>
            <div style={{ maxHeight: '28vh', overflowY: 'auto' }}>
              {candidates.map((i) => (
                <label key={i.id} className="check" style={{ display: 'flex', padding: '3px 0' }}>
                  <input type="checkbox" checked={sources.includes(i.id)} onChange={(e) => setSources(e.target.checked ? [...sources, i.id] : sources.filter((x) => x !== i.id))} />
                  {i.name} <span className="tiny muted">({i.unit})</span>
                </label>
              ))}
            </div>
            <p className="tiny muted" style={{ margin: '4px 0 0' }}>
              Only items counted in {compatibleUnits(target.unit).join(' or ')} can be merged into {target.name}.
            </p>
          </div>
        )}
        {target && chosen.length > 0 && (
          <div>
            <h3 style={{ marginBottom: 2 }}>Preview</h3>
            <MergePreview target={target} sources={chosen} stock={props.stock} warehouses={props.warehouses} />
          </div>
        )}
      </div>
      <div className="actions">
        <button className="btn" onClick={props.onClose}>
          Cancel
        </button>
        <button className="btn primary" disabled={!target || !chosen.length} onClick={() => setConfirming(true)}>
          Review & send for approval
        </button>
      </div>
      {confirming && target && (
        <Confirm
          title="Send this merge for approval?"
          confirmLabel="Yes, send"
          onClose={() => setConfirming(false)}
          onConfirm={async () => {
            await enqueue({ type: 'requestMerge', id: uid('op-'), at: now(), mergeId: uid('mg-'), targetId: target.id, sourceIds: chosen.map((c) => c.id) });
            toast('Merge sent — approve it in Review to apply it');
            props.onClose();
          }}
        >
          <p>
            {chosen.map((c) => c.name).join(', ')} will be merged into <b>{target.name}</b> once the merge is approved in Review.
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
