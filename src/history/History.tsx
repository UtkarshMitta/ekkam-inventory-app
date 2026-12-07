import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../data/db';
import { formatInr } from '../lib/pricing';
import type { Quote, User } from '../lib/types';

/** Sales History: every quote, newest first, with search and filters. */
export function History(props: { user: User; pendingQuoteIds: Set<string>; onOpen: (q: Quote) => void }) {
  const loaded = useLiveQuery(() => db.quotes.orderBy('updatedAt').reverse().toArray(), []);
  const quotes = useMemo(() => loaded ?? [], [loaded]);
  const [q, setQ] = useState('');
  const [by, setBy] = useState('all');
  const [range, setRange] = useState<'all' | '7' | '30' | '90' | 'custom'>('all');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const seeAll = props.user.permissions.viewAllQuotes;

  const creators = useMemo(() => {
    const m = new Map<string, string>();
    quotes.forEach((x) => m.set(x.createdBy, x.createdByName));
    return [...m].sort((a, b) => a[1].localeCompare(b[1]));
  }, [quotes]);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const since = range === 'all' ? 0 : range === 'custom' ? (from ? new Date(from + 'T00:00:00').getTime() : 0) : Date.now() - Number(range) * 86400_000;
    const until = range === 'custom' && to ? new Date(to + 'T23:59:59.999').getTime() : Infinity;
    return quotes.filter((x) => {
      if (!seeAll && x.createdBy !== props.user.id) return false;
      if (by !== 'all' && x.createdBy !== by) return false;
      const created = new Date(x.createdAt).getTime();
      if (since && created < since) return false;
      if (created > until) return false;
      if (!needle) return true;
      const c = x.client;
      return [x.number, c.name, c.company, c.phone, c.email, x.createdByName, ...x.lines.map((l) => l.name)]
        .join(' ')
        .toLowerCase()
        .includes(needle);
    });
  }, [quotes, q, by, range, from, to, seeAll, props.user.id]);

  return (
    <section className="card">
      <div className="card-head">
        <h2>Sales history</h2>
        <span className="muted small">{filtered.length} quote{filtered.length === 1 ? '' : 's'}</span>
      </div>
      <div className="grid grid-3" style={{ marginBottom: 6 }}>
        <input type="search" placeholder="Search client, phone, product, quote no." value={q} onChange={(e) => setQ(e.target.value)} style={{ gridColumn: seeAll ? undefined : 'span 2' }} />
        {seeAll && (
          <select value={by} onChange={(e) => setBy(e.target.value)} aria-label="Created by">
            <option value="all">Everyone</option>
            {creators.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        )}
        <select value={range} onChange={(e) => setRange(e.target.value as typeof range)} aria-label="Date range">
          <option value="all">Any date</option>
          <option value="7">Last 7 days</option>
          <option value="30">Last 30 days</option>
          <option value="90">Last 90 days</option>
          <option value="custom">Custom dates…</option>
        </select>
      </div>
      {range === 'custom' && (
        <div className="grid grid-2" style={{ marginBottom: 6 }}>
          <label className="field">
            From
            <input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} />
          </label>
          <label className="field">
            To
            <input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} />
          </label>
        </div>
      )}
      {loaded && filtered.length === 0 && <div className="empty">{quotes.length ? 'No quotes match.' : 'No quotes yet.'}</div>}
      {filtered.map((x) => {
        const c = x.client;
        return (
          <button key={x.id} className="list-item" style={{ width: '100%', border: 0, borderBottom: '1px solid var(--line)', background: 'none', textAlign: 'left', cursor: 'pointer' }} onClick={() => props.onOpen(x)}>
            <div className="main">
              <div className="title">
                {c.name || c.phone || 'Client'}
                {c.company && <span className="muted"> · {c.company}</span>}
              </div>
              <div className="tiny muted">
                {x.number} · {new Date(x.createdAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })} · {x.createdByName}
                {x.edits.length > 0 && ` · edited by ${x.edits.at(-1)!.byName}`}
                {props.pendingQuoteIds.has(x.id) && <span className="badge pending" style={{ marginLeft: 6 }}>not synced</span>}
              </div>
            </div>
            <div className="right">
              <div className="num" style={{ fontWeight: 600 }}>{formatInr(x.grandTotal)}</div>
              <div className="tiny muted">
                {x.hampers > 1 ? `${x.hampers} × ${formatInr(x.perHamper)}` : `${x.lines.length} item${x.lines.length === 1 ? '' : 's'}`}
              </div>
            </div>
          </button>
        );
      })}
    </section>
  );
}
