import { useMemo, useState } from 'react';
import { formatQty, totalFor } from '../lib/stock';
import type { StockItem, StockLevels, User, Warehouse } from '../lib/types';
import { ItemModal } from './ItemModal';

export const ALL = '__all__';

/** Warehouses a user can view, their default choice, and whether "All warehouses" is offered. */
export function warehouseScope(user: User, all: Warehouse[]) {
  const p = user.permissions;
  const visible = p.viewAllWarehouses ? all : all.filter((w) => p.warehouses.includes(w.id));
  const own = all.filter((w) => p.warehouses.includes(w.id));
  return { visible, own, showAll: visible.length > 1 };
}

export function WarehouseSelect(props: {
  user: User;
  warehouses: Warehouse[];
  value: string;
  onChange: (v: string) => void;
}) {
  const { visible, showAll } = warehouseScope(props.user, props.warehouses);
  const own = new Set(props.user.permissions.warehouses);
  // When someone can see every warehouse, point out the ones they're assigned to.
  const markOwn = props.user.permissions.viewAllWarehouses && own.size > 0 && own.size < visible.length;
  return (
    <select value={props.value} onChange={(e) => props.onChange(e.target.value)} aria-label="Warehouse" style={{ fontWeight: 600 }}>
      {visible.map((w) => (
        <option key={w.id} value={w.id}>
          {w.name}
          {markOwn && own.has(w.id) ? ' (yours)' : ''}
        </option>
      ))}
      {showAll && <option value={ALL}>All warehouses (combined)</option>}
    </select>
  );
}

export function StockView(props: {
  user: User;
  warehouses: Warehouse[];
  items: StockItem[];
  stock: StockLevels;
  warehouse: string;
  onWarehouse: (w: string) => void;
}) {
  const { visible } = warehouseScope(props.user, props.warehouses);
  const [q, setQ] = useState('');
  const [unit, setUnit] = useState('all');
  const [category, setCategory] = useState('all');
  const [showZero, setShowZero] = useState(false);
  const [editing, setEditing] = useState<StockItem | 'new' | null>(null);
  const canEdit = props.user.permissions.editStockItems;

  const scope = props.warehouse === ALL ? visible.map((w) => w.id) : [props.warehouse];
  const units = useMemo(() => [...new Set(props.items.map((i) => i.unit))].sort(), [props.items]);
  const categories = useMemo(() => [...new Set(props.items.map((i) => i.category).filter(Boolean))].sort(), [props.items]);

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return props.items
      .map((item) => ({ item, qty: totalFor(props.stock, item.id, scope) }))
      .filter(({ item, qty }) => {
        if (unit !== 'all' && item.unit !== unit) return false;
        if (category !== 'all' && item.category !== category) return false;
        if (needle && !`${item.name} ${item.category}`.toLowerCase().includes(needle)) return false;
        return showZero || needle || qty !== 0;
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.items, props.stock, scope.join(), q, unit, category, showZero]);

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

  const whName = props.warehouse === ALL ? 'All warehouses' : props.warehouses.find((w) => w.id === props.warehouse)?.name;
  const negatives = rows.filter((r) => r.qty < 0).length;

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
        <div className="grid grid-2 stack-sm">
          <WarehouseSelect user={props.user} warehouses={props.warehouses} value={props.warehouse} onChange={props.onWarehouse} />
          <input type="search" placeholder="Search items" value={q} onChange={(e) => setQ(e.target.value)} />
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
          <select value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Category" style={{ width: 'auto', padding: '5px 10px', fontSize: 13 }}>
            <option value="all">All categories</option>
            {categories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <label className="check small">
            <input type="checkbox" checked={showZero} onChange={(e) => setShowZero(e.target.checked)} />
            Show zero stock
          </label>
        </div>
      </section>

      <section className="card">
        <div className="card-head">
          <h2>{whName}</h2>
          <span className="muted small">{rows.length} items</span>
        </div>
        {negatives > 0 && (
          <div className="banner" style={{ marginTop: 0, marginBottom: 8 }}>
            {negatives} item{negatives > 1 ? 's are' : ' is'} below zero. An entry is probably missing or wrong — check the history.
          </div>
        )}
        {rows.length === 0 && <div className="empty">{props.items.length ? 'Nothing in stock matches.' : 'No stock items yet.'}</div>}
        {grouped.map(([cat, list]) => (
          <div key={cat} style={{ marginTop: 6 }}>
            <h3 style={{ margin: '10px 0 2px' }}>{cat}</h3>
            {list.map(({ item, qty }) => (
              <div
                key={item.id}
                className={`stock-row ${canEdit ? 'clickable' : ''}`}
                onClick={canEdit ? () => setEditing(item) : undefined}
                title={canEdit ? 'Edit item' : undefined}
              >
                <div>
                  <div style={{ fontWeight: 600 }}>
                    {item.name} {item.pendingMaster && canEdit && <span className="badge pending">pending master</span>}
                  </div>
                  {props.warehouse === ALL && visible.length > 1 && (
                    <div className="split">
                      {visible
                        .map((w) => ({ w, n: props.stock[w.id]?.[item.id] ?? 0 }))
                        .filter((x) => x.n !== 0)
                        .map((x) => `${x.w.name} ${formatQty(x.n, item.unit)}`)
                        .join(' · ') || 'None anywhere'}
                    </div>
                  )}
                </div>
                <div className={`qty num ${qty < 0 ? 'neg' : qty === 0 ? 'zero' : ''}`}>{formatQty(qty, item.unit)}</div>
              </div>
            ))}
          </div>
        ))}
      </section>

      {editing && (
        <ItemModal
          item={editing === 'new' ? null : editing}
          items={props.items}
          hasStock={editing !== 'new' && Object.values(props.stock).some((w) => (w[editing.id] ?? 0) !== 0)}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  );
}
