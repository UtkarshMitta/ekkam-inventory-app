import { useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { productNames, searchNames } from '../lib/catalog';
import { formatWeight, uid } from '../lib/defaults';
import { formatInr } from '../lib/pricing';
import type { ProductLine, Sku } from '../lib/types';
import { NumberInput } from '../ui/ui';

/**
 * Keyboard-first entry: [Qty] → Enter → [Name] → Enter → [Weight] → Enter adds the line
 * and goes back to Qty. Weights are limited to what the chosen product comes in.
 */
export function ProductEntry(props: {
  catalog: Sku[];
  /** Returns false when the line was refused (e.g. mandatory budget), keeping the entry for editing. */
  onAdd: (line: ProductLine) => boolean;
  onNewProduct: (name: string) => void;
}) {
  const byName = useMemo(() => productNames(props.catalog), [props.catalog]);
  const names = useMemo(() => [...byName.keys()], [byName]);

  const [qty, setQty] = useState<number | null>(1);
  const [query, setQuery] = useState('');
  const [chosen, setChosen] = useState<string | null>(null);
  const [skuId, setSkuId] = useState('');
  const [custom, setCustom] = useState(false);
  const [customPrice, setCustomPrice] = useState<number | null>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);

  /** Focus after React has rendered, and select the text so typing replaces it. */
  const focusSoon = (el: () => HTMLInputElement | HTMLSelectElement | null) =>
    setTimeout(() => {
      const target = el();
      target?.focus();
      if (target instanceof HTMLInputElement) target.select();
    }, 0);

  const qtyRef = useRef<HTMLInputElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const weightRef = useRef<HTMLSelectElement>(null);
  const customRef = useRef<HTMLInputElement>(null);

  const matches = useMemo(() => searchNames(names, query), [names, query]);
  const weights = chosen ? byName.get(chosen) ?? [] : [];
  const sku = weights.find((w) => w.id === skuId) ?? null;
  const exact = names.find((n) => n.toLowerCase() === query.trim().toLowerCase());
  // Options: matches, plus "add new" when the typed name isn't in the list.
  const showAddNew = query.trim().length > 1 && !exact;
  const optionCount = matches.length + (showAddNew ? 1 : 0);

  const choose = (name: string) => {
    const list = byName.get(name) ?? [];
    // Render now so the weight field is enabled, then move focus straight away —
    // fast typists shouldn't have keys land in the wrong field.
    flushSync(() => {
      setChosen(name);
      setQuery(name);
      setSkuId(list[0]?.id ?? '');
      setOpen(false);
    });
    weightRef.current?.focus();
  };

  const reset = () => {
    flushSync(() => {
      setQty(1);
      setQuery('');
      setChosen(null);
      setSkuId('');
      setCustomPrice(null);
      setCustom(false);
    });
    qtyRef.current?.focus();
    qtyRef.current?.select();
  };

  const add = () => {
    if (!sku) {
      nameRef.current?.focus();
      return;
    }
    if (custom && !(customPrice != null && customPrice > 0)) {
      customRef.current?.focus();
      return;
    }
    const accepted = props.onAdd({
      id: uid('l-'),
      skuId: sku.id,
      name: sku.name,
      weightG: sku.weightG,
      qty: Math.max(1, qty ?? 1),
      mrp: sku.mrp,
      customPrice: custom ? customPrice : null,
    });
    if (accepted) reset();
  };

  const onNameKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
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
      else if (open && showAddNew && active === matches.length) props.onNewProduct(query.trim());
      else if (exact) choose(exact);
      else if (matches.length === 1) choose(matches[0]);
      else if (chosen) weightRef.current?.focus();
      else setOpen(true);
    } else if (e.key === 'Escape') {
      setOpen(false);
    }
  };

  return (
    <div>
      <div className={`entry ${custom ? 'with-custom' : ''}`}>
        <label className="field">
          Qty
          <NumberInput
            inputRef={qtyRef}
            value={qty}
            integer
            min={1}
            onChange={setQty}
            aria-label="Quantity"
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                nameRef.current?.focus();
              }
            }}
          />
        </label>
        <label className="field ac">
          Product
          <input
            ref={nameRef}
            type="text"
            value={query}
            placeholder="Start typing a product…"
            autoComplete="off"
            role="combobox"
            aria-expanded={open && optionCount > 0}
            onChange={(e) => {
              setQuery(e.target.value);
              setOpen(true);
              setActive(0);
              if (chosen && e.target.value !== chosen) {
                setChosen(null);
                setSkuId('');
              }
            }}
            onFocus={() => query && !chosen && setOpen(true)}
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
                    props.onNewProduct(query.trim());
                  }}
                >
                  + Add “{query.trim()}” as a new product
                </li>
              )}
            </ul>
          )}
        </label>
        <label className="field">
          Weight
          <select
            ref={weightRef}
            value={skuId}
            disabled={!chosen}
            onChange={(e) => setSkuId(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                if (custom) customRef.current?.focus();
                else add();
              }
            }}
          >
            {!chosen && <option value="">—</option>}
            {weights.map((w) => (
              <option key={w.id} value={w.id}>
                {formatWeight(w.weightG) || 'Standard'} · {formatInr(w.mrp)}
              </option>
            ))}
          </select>
        </label>
        {custom && (
          <label className="field custom-field">
            Custom price
            <NumberInput
              inputRef={customRef}
              value={customPrice}
              min={0}
              placeholder={sku ? String(sku.mrp) : '₹'}
              onChange={setCustomPrice}
              aria-label="Custom price"
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  add();
                }
              }}
            />
          </label>
        )}
        <button className="btn primary add-btn" onClick={add} disabled={!sku}>
          Add
        </button>
      </div>
      <div className="row" style={{ marginTop: 10, justifyContent: 'space-between' }}>
        <label className="check">
          <input
            type="checkbox"
            checked={custom}
            onChange={(e) => {
              setCustom(e.target.checked);
              if (e.target.checked) focusSoon(() => (sku ? customRef.current : nameRef.current));
            }}
          />
          Use a custom price for this item
        </label>
        <button className="btn ghost small" onClick={() => props.onNewProduct(query.trim())}>
          + New product
        </button>
      </div>
      {custom && <p className="tiny muted" style={{ margin: '6px 0 0' }}>Custom prices apply to this quote only and are logged for admins.</p>}
    </div>
  );
}
