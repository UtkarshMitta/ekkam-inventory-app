import { useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { productNames, searchNames } from '../lib/catalog';
import { formatWeight, skuLabel, uid } from '../lib/defaults';
import { formatInr } from '../lib/pricing';
import type { ProductLine, Sku, User } from '../lib/types';
import { NumberInput, useToast } from '../ui/ui';
import { enqueue } from '../data/sync';

/** How a price typed when adding a product is used. */
export type PriceUse = 'quote' | 'everywhere';

/**
 * Keyboard-first entry: [Qty] → [Name] → [Weight] → [Price] → Enter adds the line and goes back to the
 * product name (the quantity stays, since it's usually the same). Weights are limited to what the product
 * comes in. If the price is changed, it asks: this quote only, or update the price everywhere.
 * "New product" turns the row into name / weight / MRP for something not in the list yet.
 */
export function ProductEntry(props: {
  catalog: Sku[];
  user: User;
  /** Returns false when the line was refused (e.g. mandatory budget), keeping the entry for editing. */
  onAdd: (line: ProductLine) => boolean;
}) {
  const toast = useToast();
  const byName = useMemo(() => productNames(props.catalog), [props.catalog]);
  const names = useMemo(() => [...byName.keys()], [byName]);

  const [qty, setQty] = useState<number | null>(1);
  const [query, setQuery] = useState('');
  const [chosen, setChosen] = useState<string | null>(null);
  const [skuId, setSkuId] = useState('');
  const [price, setPrice] = useState<number | null>(null);
  const [asking, setAsking] = useState(false);
  const [isNew, setIsNew] = useState(false);
  const [newWeight, setNewWeight] = useState<number | null>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);

  const qtyRef = useRef<HTMLInputElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const weightRef = useRef<HTMLSelectElement>(null);
  const newWeightRef = useRef<HTMLInputElement>(null);
  const priceRef = useRef<HTMLInputElement>(null);
  const quoteBtnRef = useRef<HTMLButtonElement>(null);

  const matches = useMemo(() => searchNames(names, query), [names, query]);
  const weights = chosen ? byName.get(chosen) ?? [] : [];
  const sku = weights.find((w) => w.id === skuId) ?? null;
  const exact = names.find((n) => n.toLowerCase() === query.trim().toLowerCase());
  const showAddNew = !isNew && query.trim().length > 1 && !exact;
  const optionCount = matches.length + (showAddNew ? 1 : 0);
  const privileged = props.user.permissions.editCatalog;

  const focus = (el: HTMLInputElement | HTMLSelectElement | HTMLButtonElement | null) => {
    el?.focus();
    if (el instanceof HTMLInputElement) el.select();
  };

  const choose = (name: string) => {
    const list = byName.get(name) ?? [];
    // Render now so the weight field is enabled, then move focus straight away —
    // fast typists shouldn't have keys land in the wrong field.
    flushSync(() => {
      setChosen(name);
      setQuery(name);
      setSkuId(list[0]?.id ?? '');
      setPrice(list[0]?.mrp ?? null);
      setOpen(false);
    });
    focus(weightRef.current);
  };

  const startNew = (name: string) => {
    flushSync(() => {
      setIsNew(true);
      setQuery(name);
      setChosen(null);
      setSkuId('');
      setPrice(null);
      setOpen(false);
    });
    focus(name ? newWeightRef.current : nameRef.current);
  };

  const reset = () => {
    flushSync(() => {
      setQuery('');
      setChosen(null);
      setSkuId('');
      setPrice(null);
      setAsking(false);
      setIsNew(false);
      setNewWeight(null);
    });
    nameRef.current?.focus();
  };

  const finish = (line: ProductLine) => {
    if (props.onAdd(line)) reset();
  };

  /** Add the line; if the price was changed, ask how it should be used first. */
  const add = async (use?: PriceUse) => {
    const q = Math.max(1, qty ?? 1);
    if (isNew) {
      const name = query.trim();
      if (!name) return focus(nameRef.current);
      if (!(price && price > 0)) return focus(priceRef.current);
      const w = newWeight ?? 0;
      if (props.catalog.some((s) => s.name.toLowerCase() === name.toLowerCase() && s.weightG === w)) {
        toast(`${skuLabel(name, w)} is already in the list`, 'warn');
        return;
      }
      const id = uid('p-').slice(0, 14);
      await enqueue({ type: 'addProduct', id: uid('op-'), at: new Date().toISOString(), skuId: id, name, weightG: w, mrp: price, category: '' });
      toast(privileged ? `${skuLabel(name, w)} added to the product list` : `${skuLabel(name, w)} added — unapproved until an admin approves it`);
      return finish({ id: uid('l-'), skuId: id, name, weightG: w, qty: q, mrp: price, customPrice: null });
    }
    if (!sku) return focus(nameRef.current);
    const p = price && price > 0 ? price : sku.mrp;
    if (p !== sku.mrp && !use) {
      flushSync(() => setAsking(true));
      return focus(quoteBtnRef.current);
    }
    if (use === 'everywhere') {
      await enqueue({ type: 'changePrice', id: uid('op-'), at: new Date().toISOString(), skuId: sku.id, mrp: p });
      toast(privileged ? `${sku.name} is now ${formatInr(p)} everywhere` : `${sku.name} updated to ${formatInr(p)} — waiting for admin approval`);
      return finish({ id: uid('l-'), skuId: sku.id, name: sku.name, weightG: sku.weightG, qty: q, mrp: p, customPrice: null });
    }
    finish({ id: uid('l-'), skuId: sku.id, name: sku.name, weightG: sku.weightG, qty: q, mrp: sku.mrp, customPrice: p !== sku.mrp ? p : null });
  };

  const onNameKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (isNew) {
      if (e.key === 'Enter') {
        e.preventDefault();
        focus(newWeightRef.current);
      }
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setOpen(true);
      setActive((a) => Math.min(a + 1, optionCount - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (open && active < matches.length && matches[active]) choose(matches[active]);
      else if (open && showAddNew && active === matches.length) startNew(query.trim());
      else if (exact) choose(exact);
      else if (matches.length === 1) choose(matches[0]);
      else if (chosen) focus(weightRef.current);
      else setOpen(true);
    } else if (e.key === 'Escape') {
      setOpen(false);
    }
  };

  const enterTo = (next: () => void) => (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      next();
    }
  };

  return (
    <div>
      <div className={`entry ${isNew ? 'is-new' : ''}`}>
        <label className="field">
          Qty
          <NumberInput inputRef={qtyRef} value={qty} integer min={1} onChange={setQty} aria-label="Quantity" onKeyDown={enterTo(() => focus(nameRef.current))} />
        </label>
        <label className="field ac">
          {isNew ? 'New product name' : 'Product'}
          <input
            ref={nameRef}
            type="text"
            value={query}
            placeholder={isNew ? 'e.g. Ragi Chips' : 'Start typing a product…'}
            autoComplete="off"
            role="combobox"
            aria-label={isNew ? 'New product name' : 'Product'}
            aria-expanded={open && optionCount > 0}
            onChange={(e) => {
              setQuery(e.target.value);
              setAsking(false);
              if (isNew) return;
              setOpen(true);
              setActive(0);
              if (chosen && e.target.value !== chosen) {
                setChosen(null);
                setSkuId('');
                setPrice(null);
              }
            }}
            onFocus={() => query && !chosen && !isNew && setOpen(true)}
            onBlur={() => setTimeout(() => setOpen(false), 150)}
            onKeyDown={onNameKey}
          />
          {open && optionCount > 0 && (
            <ul className="ac-list" role="listbox">
              {matches.map((n, i) => {
                const list = byName.get(n)!;
                return (
                  <li
                    key={n}
                    role="option"
                    aria-selected={i === active}
                    className={i === active ? 'active' : ''}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      choose(n);
                    }}
                  >
                    <span>
                      {n} {list.some((s) => s.unapproved) && <span className="badge unapproved">unapproved</span>}
                    </span>
                    <span className="muted">{list.map((s) => formatWeight(s.weightG) || formatInr(s.mrp)).join(' · ')}</span>
                  </li>
                );
              })}
              {showAddNew && (
                <li
                  role="option"
                  aria-selected={active === matches.length}
                  className={`add-new ${active === matches.length ? 'active' : ''}`}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    startNew(query.trim());
                  }}
                >
                  + Add “{query.trim()}” as a new product
                </li>
              )}
            </ul>
          )}
        </label>
        <label className="field">
          {isNew ? 'Weight (g)' : 'Weight'}
          {isNew ? (
            <NumberInput inputRef={newWeightRef} value={newWeight} integer min={0} placeholder="Optional" aria-label="New product weight" onChange={setNewWeight} onKeyDown={enterTo(() => focus(priceRef.current))} />
          ) : (
            <select
              ref={weightRef}
              value={skuId}
              disabled={!chosen}
              aria-label="Weight"
              onChange={(e) => {
                setSkuId(e.target.value);
                setPrice(weights.find((w) => w.id === e.target.value)?.mrp ?? null);
                setAsking(false);
              }}
              onKeyDown={enterTo(() => focus(priceRef.current))}
            >
              {!chosen && <option value="">—</option>}
              {weights.map((w) => (
                <option key={w.id} value={w.id}>
                  {formatWeight(w.weightG) || 'Standard'}
                </option>
              ))}
            </select>
          )}
        </label>
        <label className="field">
          {isNew ? 'MRP' : 'Price'}
          <NumberInput
            inputRef={priceRef}
            value={price}
            min={0}
            placeholder="₹"
            aria-label={isNew ? 'New product MRP' : 'Price'}
            onChange={(v) => {
              setPrice(v);
              setAsking(false);
            }}
            onKeyDown={enterTo(() => void add())}
          />
        </label>
        <button className="btn primary add-btn" onClick={() => void add()} disabled={isNew ? !query.trim() : !sku}>
          Add
        </button>
      </div>

      {asking && sku && price != null && (
        <div className="price-choice" role="group" aria-label="How to use this price">
          <span className="small">
            {formatInr(price)} instead of the list price {formatInr(sku.mrp)}:
          </span>
          <button ref={quoteBtnRef} className="btn small primary" onClick={() => void add('quote')}>
            Use for this quote only
          </button>
          <button className="btn small" onClick={() => void add('everywhere')}>
            Update price everywhere
          </button>
          <button className="btn ghost small" onClick={() => setAsking(false)}>
            Cancel
          </button>
          <span className="tiny muted" style={{ flexBasis: '100%' }}>
            Both are recorded in Admin history.{!privileged && ' A new list price shows as unapproved until an admin approves it.'}
          </span>
        </div>
      )}

      <div className="row" style={{ marginTop: 10, justifyContent: 'space-between' }}>
        <label className="check">
          <input type="checkbox" checked={isNew} onChange={(e) => (e.target.checked ? startNew(query.trim()) : reset())} />
          New product (not in the list)
        </label>
        {isNew && <span className="tiny muted">Added to the product list and this quote. Stock isn’t changed.</span>}
      </div>
    </div>
  );
}
