import { OUTWARD_TYPES, formatQty } from '../lib/stock';
import type { EntryLine, StockEntry, StockItem, StockLevels, Warehouse } from '../lib/types';
import { Modal } from '../ui/ui';

const SHORT: Record<StockEntry['type'], string> = { inward: 'Inward', outward: 'Outward', transfer: 'Transfer', manufacture: 'Made', deletion: 'Deletion' };
const fmt = (d?: string) => (d ? new Date(d.length === 10 ? d + 'T00:00:00' : d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: '2-digit' }) : '');

export interface ItemMovement {
  entry: StockEntry;
  /** Positive = came in, negative = went out. In the unit typed. */
  qty: number;
  unit: EntryLine['unit'];
  warehouse: string;
  /** Where it came from or went to. */
  other: string;
}

/** Each time an item moved, newest first (deleted entries left out, their deletions too). */
export function itemMovements(item: StockItem, entries: StockEntry[], warehouses: Warehouse[], ids: string[] = [item.id]): ItemMovement[] {
  const name = (id: string) => warehouses.find((w) => w.id === id)?.name ?? '—';
  const out: ItemMovement[] = [];
  for (const e of entries) {
    if (e.deletedBy || e.type === 'deletion') continue;
    const has = (ls: EntryLine[]) => ls.filter((l) => ids.includes(l.itemId));
    for (const l of has(e.lines)) {
      if (e.type === 'inward') out.push({ entry: e, qty: l.qty, unit: l.unit, warehouse: name(e.warehouseId), other: e.party });
      else if (e.type === 'outward') out.push({ entry: e, qty: -l.qty, unit: l.unit, warehouse: name(e.warehouseId), other: e.party });
      else if (e.type === 'manufacture') out.push({ entry: e, qty: l.qty, unit: l.unit, warehouse: name(e.warehouseId), other: 'Made here' });
      else if (e.type === 'transfer') {
        out.push({ entry: e, qty: -l.qty, unit: l.unit, warehouse: name(e.warehouseId), other: `To ${name(e.toWarehouseId)}` });
        out.push({ entry: e, qty: l.qty, unit: l.unit, warehouse: name(e.toWarehouseId), other: `From ${name(e.warehouseId)}` });
      }
    }
    if (e.type === 'manufacture') {
      for (const l of has(e.inputs)) out.push({ entry: e, qty: -l.qty, unit: l.unit, warehouse: name(e.warehouseId), other: `Used to make ${e.lines.map((x) => x.itemName).join(', ')}` });
    }
  }
  return out;
}

/** A spreadsheet-style table of an item's latest stock movements. */
export function MovementsTable({ rows, limit = 10 }: { rows: ItemMovement[]; limit?: number }) {
  if (!rows.length) return <div className="empty">No entries for this item yet.</div>;
  return (
    <div className="table-wrap">
      <table className="table small sheet-table">
        <thead>
          <tr>
            <th>Recorded</th>
            <th>Type</th>
            <th>Warehouse</th>
            <th className="right">Qty</th>
            <th>From / to</th>
            <th>Arrived / left</th>
            <th>By</th>
            <th>Note</th>
          </tr>
        </thead>
        <tbody>
          {rows.slice(0, limit).map((r, i) => {
            const e = r.entry;
            return (
              <tr key={e.id + i}>
                <td style={{ whiteSpace: 'nowrap' }}>{fmt(e.date)}</td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  {SHORT[e.type]}
                  {e.type === 'outward' && e.outwardType ? ` (${OUTWARD_TYPES.find((t) => t.value === e.outwardType)?.label})` : ''}
                </td>
                <td>{r.warehouse}</td>
                <td className={`right num ${r.qty < 0 ? 'over-text' : ''}`} style={{ whiteSpace: 'nowrap', color: r.qty > 0 ? 'var(--green)' : undefined }}>
                  {r.qty > 0 ? '+' : '−'}
                  {formatQty(Math.abs(r.qty), r.unit)}
                </td>
                <td>{r.other}</td>
                <td style={{ whiteSpace: 'nowrap' }}>{e.type === 'inward' ? fmt(e.arrivalDate) : e.type === 'outward' ? fmt(e.dispatchDate) : ''}</td>
                <td>{e.byName}</td>
                <td>{e.description}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Opened by tapping an item on the Stock screen. */
export function ItemEntriesModal(props: { item: StockItem; entries: StockEntry[]; warehouses: Warehouse[]; stock: StockLevels; visible: Warehouse[]; onClose: () => void }) {
  const rows = itemMovements(props.item, props.entries, props.warehouses);
  const per = props.visible.map((w) => ({ w, n: props.stock[w.id]?.[props.item.id] ?? 0 })).filter((x) => x.n !== 0);
  return (
    <Modal title={props.item.name} onClose={props.onClose}>
      <div className="row small" style={{ gap: 12, marginBottom: 8 }}>
        {per.length ? per.map((x) => (
          <span key={x.w.id}>
            {x.w.name}: <b>{formatQty(x.n, props.item.unit)}</b>
          </span>
        )) : <span className="muted">No stock in your warehouses</span>}
      </div>
      <h3 style={{ marginBottom: 4 }}>
        Latest {Math.min(10, rows.length)} of {rows.length} entries
      </h3>
      <MovementsTable rows={rows} />
      <div className="actions">
        <button className="btn" onClick={props.onClose}>
          Close
        </button>
      </div>
    </Modal>
  );
}
