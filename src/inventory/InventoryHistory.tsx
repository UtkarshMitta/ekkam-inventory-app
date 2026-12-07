import { useMemo, useState } from 'react';
import { enqueue } from '../data/sync';
import { uid } from '../lib/defaults';
import { ENTRY_LABELS, OUTWARD_TYPES, entryWarehouses, formatQty } from '../lib/stock';
import type { EntryLine, StockEntry, User, Warehouse } from '../lib/types';
import { Confirm, MoreMenu, useToast } from '../ui/ui';
import { warehouseScope } from './StockView';

const fmtDate = (d: string) =>
  d ? new Date(d.length === 10 ? d + 'T00:00:00' : d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
const lines = (ls: EntryLine[]) => ls.map((l) => `${l.itemName} ${formatQty(l.qty, l.unit)}`).join(', ');

/** Inventory History: every stock entry, with deletions shown as their own entries. */
export function InventoryHistory(props: { user: User; warehouses: Warehouse[]; entries: StockEntry[]; pendingIds: Set<string>; onEdit: (e: StockEntry) => void }) {
  const toast = useToast();
  const { visible } = warehouseScope(props.user, props.warehouses);
  const [type, setType] = useState<'all' | StockEntry['type']>('all');
  const [wh, setWh] = useState('all');
  const [by, setBy] = useState('all');
  const [range, setRange] = useState<'all' | '7' | '30' | '90'>('all');
  const [q, setQ] = useState('');
  const [confirm, setConfirm] = useState<StockEntry | null>(null);
  const name = (id: string) => props.warehouses.find((w) => w.id === id)?.name ?? 'Unknown warehouse';
  const byId = useMemo(() => new Map(props.entries.map((e) => [e.id, e])), [props.entries]);

  const people = useMemo(() => {
    const m = new Map<string, string>();
    props.entries.forEach((e) => m.set(e.by, e.byName));
    return [...m].sort((a, b) => a[1].localeCompare(b[1]));
  }, [props.entries]);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const since = range === 'all' ? '' : new Date(Date.now() - Number(range) * 86400_000).toISOString().slice(0, 10);
    return props.entries.filter((e) => {
      if (type !== 'all' && e.type !== type) return false;
      if (wh !== 'all' && !entryWarehouses(e).includes(wh)) return false;
      if (by !== 'all' && e.by !== by) return false;
      if (since && e.date < since) return false;
      if (!needle) return true;
      return [e.party, e.description, e.byName, ...e.lines.map((l) => l.itemName), ...e.inputs.map((l) => l.itemName)].join(' ').toLowerCase().includes(needle);
    });
  }, [props.entries, type, wh, by, range, q]);

  const canChange = (e: StockEntry) =>
    e.type !== 'deletion' && !e.deletedBy && (e.by === props.user.id || props.user.permissions.deleteOthersEntries);

  return (
    <section className="card">
      <div className="card-head">
        <h2>Inventory history</h2>
        <span className="muted small">
          {filtered.length} entr{filtered.length === 1 ? 'y' : 'ies'}
        </span>
      </div>
      <div className="chips" style={{ marginBottom: 10 }}>
        {(['all', 'inward', 'manufacture', 'outward', 'transfer', 'deletion'] as const).map((t) => (
          <button key={t} className={`chip ${type === t ? 'on' : ''}`} onClick={() => setType(t)}>
            {t === 'all' ? 'All types' : ENTRY_LABELS[t]}
          </button>
        ))}
      </div>
      <div className="grid grid-4" style={{ marginBottom: 6 }}>
        <input type="search" placeholder="Search item, party, note" value={q} onChange={(e) => setQ(e.target.value)} />
        <select value={wh} onChange={(e) => setWh(e.target.value)} aria-label="Warehouse">
          <option value="all">All warehouses</option>
          {visible.map((w) => (
            <option key={w.id} value={w.id}>
              {w.name}
            </option>
          ))}
        </select>
        <select value={by} onChange={(e) => setBy(e.target.value)} aria-label="Person">
          <option value="all">Everyone</option>
          {people.map(([id, n]) => (
            <option key={id} value={id}>
              {n}
            </option>
          ))}
        </select>
        <select value={range} onChange={(e) => setRange(e.target.value as typeof range)} aria-label="Date range">
          <option value="all">Any date</option>
          <option value="7">Last 7 days</option>
          <option value="30">Last 30 days</option>
          <option value="90">Last 90 days</option>
        </select>
      </div>

      {filtered.length === 0 && <div className="empty">No entries match.</div>}
      {filtered.map((e) => {
        const deleted = e.deletedBy ? byId.get(e.deletedBy) : undefined;
        const original = e.type === 'deletion' ? byId.get(e.deletes) : undefined;
        return (
          <div key={e.id} className={`entry-card ${e.deletedBy ? 'deleted' : ''}`}>
            <div className="row" style={{ gap: 6 }}>
              <span className={`etype ${e.type}`}>
                {ENTRY_LABELS[e.type]}
                {e.type === 'outward' && e.outwardType ? ` · ${OUTWARD_TYPES.find((t) => t.value === e.outwardType)?.label}` : ''}
              </span>
              <span className="small" style={{ fontWeight: 600 }}>
                {e.type === 'transfer' ? `${name(e.warehouseId)} → ${name(e.toWarehouseId)}` : name(e.warehouseId)}
              </span>
              <span className="tiny muted">{fmtDate(e.date)}</span>
              {props.pendingIds.has(e.id) && <span className="badge pending">not synced</span>}
              <span className="spacer" />
              {canChange(e) && (
                <MoreMenu
                  label="More for this entry"
                  items={[
                    { label: 'Edit', onClick: () => props.onEdit(e) },
                    { label: 'Delete…', danger: true, onClick: () => setConfirm(e) },
                  ]}
                />
              )}
            </div>
            <div className="body">
              {e.type === 'deletion' ? (
                <>
                  {e.description === 'Edited' ? 'Edited' : 'Cancelled'} {original ? ENTRY_LABELS[original.type].toLowerCase() : 'an entry'} from {fmtDate(original?.date ?? '')}: {lines(e.lines)}
                  {e.inputs.length > 0 && ` (made from ${lines(e.inputs)})`}
                </>
              ) : e.type === 'manufacture' ? (
                <>
                  Made <b>{lines(e.lines)}</b> using {lines(e.inputs)}
                </>
              ) : (
                <>
                  {e.party && (
                    <>
                      {e.type === 'inward' ? 'From' : 'To'} <b>{e.party}</b>:{' '}
                    </>
                  )}
                  {lines(e.lines)}
                </>
              )}
            </div>
            {e.description && e.type !== 'deletion' && <div className="small muted">{e.description}</div>}
            <div className="tiny muted" style={{ marginTop: 2 }}>
              By {e.byName} · recorded {new Date(e.at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}
              {e.type === 'outward' && e.dispatchDate && ` · left ${fmtDate(e.dispatchDate)}`}
              {e.type === 'inward' && e.arrivalDate && e.arrivalDate !== e.date && ` · arrived ${fmtDate(e.arrivalDate)}`}
              {e.replaces && ' · corrected version'}
              {deleted && ` · ${deleted.description === 'Edited' ? 'edited' : 'deleted'} by ${deleted.byName} on ${fmtDate(deleted.date)}`}
            </div>
          </div>
        );
      })}

      {confirm && (
        <Confirm
          title="Delete this entry?"
          confirmLabel="Yes, delete"
          onClose={() => setConfirm(null)}
          onConfirm={async () => {
            await enqueue({ type: 'deleteEntry', id: uid('op-'), at: new Date().toISOString(), entryId: confirm.id, deletionId: uid('e-') });
            setConfirm(null);
            toast('Entry deleted');
          }}
        >
          <p>
            {ENTRY_LABELS[confirm.type]} on {fmtDate(confirm.arrivalDate || confirm.date)}: {lines(confirm.lines)}
          </p>
          <p className="muted">Its stock change is reversed. The entry stays in History marked as deleted. Are you sure?</p>
        </Confirm>
      )}
    </section>
  );
}
