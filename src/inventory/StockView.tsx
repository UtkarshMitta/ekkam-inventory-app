import { useMemo, useState } from 'react';
import { formatQty, totalFor } from '../lib/stock';
import type { Sku, StockEntry, StockItem, StockLevels, User, Warehouse } from '../lib/types';
import { MoreMenu } from '../ui/ui';
import { ItemModal } from './ItemModal';
import { ItemEntriesModal } from './ItemEntries';
import { ProductForm } from '../admin/Admin';
import { PRODUCT_PREFIX } from '../server/inventory';

/** Warehouses a user can view, and the ones they're assigned to. */
export function warehouseScope(user: User, all: Warehouse[]) {
  const p = user.permissions;
  // Older saved sessions may not have the per-warehouse list yet.
  const view = p.viewWarehouses ?? (p.viewAllWarehouses ? all.map((w) => w.id) : []);
  const visible = all.filter((w) => view.includes(w.id) || p.warehouses.includes(w.id));
  const own = all.filter((w) => p.warehouses.includes(w.id));
  return { visible, own };
}

/** Pick one or more warehouses. More than one shows combined stock with a per-warehouse breakdown. */
function WarehouseChips(props: { user: User; visible: Warehouse[]; value: string[]; onChange: (ids: string[]) => void }) {
  const own = new Set(props.user.permissions.warehouses);
  const all = props.visible.length > 1 && props.value.length === props.visible.length;
  if (props.visible.length < 2) return <div className="fixed-date">{props.visible[0]?.name}</div>;
  return (
    <div className="chips" role="group" aria-label="Warehouses">
      <button className={`chip ${all ? 'on' : ''}`} onClick={() => props.onChange(props.visible.map((w) => w.id))}>
        All warehouses
      </button>
      {props.visible.map((w) => {
        const on = props.value.includes(w.id) && !all;
        return (
          <button
            key={w.id}
            className={`chip ${on ? 'on' : ''}`}
            onClick={() => {
              if (all) return props.onChange([w.id]);
              const next = on ? props.value.filter((x) => x !== w.id) : [...props.value, w.id];
              props.onChange(next.length ? next : [w.id]);
            }}
          >
            {on ? '✓ ' : ''}
            {w.name}
            {own.has(w.id) && props.user.permissions.viewAllWarehouses && own.size < props.visible.length ? ' (yours)' : ''}
          </button>
        );
      })}
    </div>
  );
}

export function StockView(props: {
  user: User;
  warehouses: Warehouse[];
  items: StockItem[];
  categories: string[];
  stock: StockLevels;
  entries: StockEntry[];
  catalog: Sku[];
  selected: string[];
  onSelect: (ids: string[]) => void;
}) {
  const { visible } = warehouseScope(props.user, props.warehouses);
  const [q, setQ] = useState('');
  const [unit, setUnit] = useState('all');
  const [cats, setCats] = useState<string[]>([]);
  const [hideZero, setHideZero] = useState(false);
  const [editing, setEditing] = useState<StockItem | 'new' | null>(null);
  const [editingProduct, setEditingProduct] = useState<Sku | null>(null);
  const [viewing, setViewing] = useState<StockItem | null>(null);
  const canEdit = props.user.permissions.editStockItems;
  const canEditProducts = props.user.permissions.editCatalog;
  const productOf = (item: StockItem) => props.catalog.find((s) => PRODUCT_PREFIX + s.id === item.id);
  const editAction = (item: StockItem) =>
    item.fromProduct
      ? canEditProducts && productOf(item)
        ? [{ label: 'Edit product', onClick: () => setEditingProduct(productOf(item)!) }]
        : []
      : canEdit
        ? [{ label: 'Edit item', onClick: () => setEditing(item) }]
        : [];

  const scope = props.selected.filter((id) => visible.some((w) => w.id === id));
  const units = useMemo(() => [...new Set(props.items.map((i) => i.unit))].sort(), [props.items]);
  const categories = useMemo(() => [...new Set([...props.categories, ...props.items.map((i) => i.category).filter(Boolean)])].sort(), [props.items, props.categories]);

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return props.items
      .map((item) => ({ item, qty: totalFor(props.stock, item.id, scope) }))
      .filter(({ item, qty }) => {
        if (unit !== 'all' && item.unit !== unit) return false;
        if (cats.length && !cats.includes(item.category)) return false;
        if (needle && !`${item.name} ${item.category}`.toLowerCase().includes(needle)) return false;
        return !(hideZero && qty === 0);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.items, props.stock, scope.join(), q, unit, cats, hideZero]);

  const grouped = useMemo(() => {
    const m = new Map<string, typeof rows>();
    for (const r of rows) {
      const k = r.item.category || 'Other';
      m.set(k, [...(m.get(k) ?? []), r]);
    }
    return [...m].sort((a, b) => a[0].localeCompare(b[0]));
  }, [rows]);

  if (!visible.length) {
    return (
      <section className="card">
        <div className="empty">You haven’t been given access to any warehouse yet. Ask an admin to assign you one.</div>
      </section>
    );
  }

  const title =
    scope.length === visible.length && visible.length > 1
      ? 'All warehouses'
      : props.warehouses
          .filter((w) => scope.includes(w.id))
          .map((w) => w.name)
          .join(' + ');
  const negatives = rows.filter((r) => r.qty < 0).length;
  const toggleCat = (c: string) => setCats(cats.includes(c) ? cats.filter((x) => x !== c) : [...cats, c]);

  return (
    <>
      <section className="card">
        <div className="card-head">
          <h2>Live stock</h2>
          {canEdit && (
            <button className="btn small" onClick={() => setEditing('new')}>
              + New item
            </button>
          )}
        </div>
        <WarehouseChips user={props.user} visible={visible} value={scope} onChange={props.onSelect} />
        <input type="search" placeholder="Search items" value={q} onChange={(e) => setQ(e.target.value)} style={{ marginTop: 10 }} />
        <div className="chips" style={{ marginTop: 10 }} role="group" aria-label="Categories">
          <button className={`chip ${cats.length === 0 ? 'on' : ''}`} onClick={() => setCats([])}>
            All categories
          </button>
          {categories.map((c) => (
            <button key={c} className={`chip ${cats.includes(c) ? 'on' : ''}`} onClick={() => toggleCat(c)}>
              {cats.includes(c) ? '✓ ' : ''}
              {c}
            </button>
          ))}
        </div>
        <div className="row" style={{ marginTop: 10, gap: 6 }}>
          <div className="chips">
            <button className={`chip ${unit === 'all' ? 'on' : ''}`} onClick={() => setUnit('all')}>
              All units
            </button>
            {units.map((u) => (
              <button key={u} className={`chip ${unit === u ? 'on' : ''}`} onClick={() => setUnit(unit === u ? 'all' : u)}>
                {u}
              </button>
            ))}
          </div>
          <label className="check small">
            <input type="checkbox" checked={hideZero} onChange={(e) => setHideZero(e.target.checked)} />
            Hide zero stock
          </label>
        </div>
      </section>

      <section className="card">
        <div className="card-head">
          <h2>{title}</h2>
          <span className="muted small">{rows.length} items</span>
        </div>
        {negatives > 0 && (
          <div className="banner" style={{ marginTop: 0, marginBottom: 8 }}>
            {negatives} item{negatives > 1 ? 's are' : ' is'} below zero. An entry is probably missing or wrong — check the history.
          </div>
        )}
        {rows.length === 0 && <div className="empty">{props.items.length ? 'No items match.' : 'No stock items yet.'}</div>}
        {grouped.map(([cat, list]) => (
          <div key={cat} style={{ marginTop: 6 }}>
            <h3 style={{ margin: '10px 0 2px' }}>{cat}</h3>
            {list.map(({ item, qty }) => (
              <div key={item.id} className={`stock-row clickable ${item.unapproved ? 'unapproved' : ''}`} onClick={() => setViewing(item)} title="See this item’s latest entries">
                <div>
                  <div style={{ fontWeight: 600 }}>
                    {item.name} {item.unapproved && <span className="badge unapproved">unapproved</span>}
                    {!item.unapproved && item.pendingMaster && canEdit && <span className="badge pending">pending master</span>}
                  </div>
                  {scope.length > 1 && (
                    <div className="split">
                      {visible
                        .filter((w) => scope.includes(w.id))
                        .map((w) => ({ w, n: props.stock[w.id]?.[item.id] ?? 0 }))
                        .filter((x) => x.n !== 0)
                        .map((x) => `${x.w.name} ${formatQty(x.n, item.unit)}`)
                        .join(' · ') || 'None in these warehouses'}
                    </div>
                  )}
                </div>
                <div className="row" style={{ gap: 2, flexWrap: 'nowrap' }}>
                  <div className={`qty num ${qty < 0 ? 'neg' : qty === 0 ? 'zero' : ''}`}>{formatQty(qty, item.unit)}</div>
                  <span onClick={(e) => e.stopPropagation()}>
                    <MoreMenu label={`More for ${item.name}`} items={[{ label: 'See latest entries', onClick: () => setViewing(item) }, ...editAction(item)]} />
                  </span>
                </div>
              </div>
            ))}
          </div>
        ))}
      </section>

      {viewing && <ItemEntriesModal item={viewing} entries={props.entries} warehouses={props.warehouses} stock={props.stock} visible={visible} onClose={() => setViewing(null)} />}
      {editingProduct && <ProductForm sku={editingProduct} catalog={props.catalog} onClose={() => setEditingProduct(null)} />}
      {editing && (
        <ItemModal
          item={editing === 'new' ? null : editing}
          items={props.items}
          categories={props.categories}
          hasStock={editing !== 'new' && Object.values(props.stock).some((w) => (w[editing.id] ?? 0) !== 0)}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  );
}
