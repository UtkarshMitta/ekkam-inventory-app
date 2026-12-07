import { useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { productNames, searchNames } from '../lib/catalog';
import { formatWeight, uid } from '../lib/defaults';
import { formatInr } from '../lib/pricing';
import type { ProductLine, Sku } from '../lib/types';
import { NumberInput } from '../ui/ui';

/**
 * Keyboard-first entry: [Qty] → Enter → [Name] → Enter → [Weight] → Enter adds the line
 * and goes back to the product name (the quantity stays, since it's usually the same).
 * Weights are limited to what the chosen product comes in. Prices are changed on the line after adding.
 */
export function ProductEntry(props: {
  catalog: Sku[];
  /** Returns false when the line was refused (e.g. mandatory budget), keeping the entry for editing. */
  onAdd: (line: ProductLine) => boolean;
  /** Name typed so far and the quantity in the entry row. */
  onNewProduct: (name: string, qty: number) => void;
}) {
  const byName = useMemo(() => productNames(props.catalog), [props.catalog]);
  const names = useMemo(() => [...byName.keys()], [byName]);

  const [qty, setQty] = useState<number | null>(1);
  const [query, setQuery] = useState('');
  const [chosen, setChosen] = useState<string | null>(null);
  const [skuId, setSkuId] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);

  const qtyRef = useRef<HTMLInputElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const weightRef = useRef<HTMLSelectElement>(null);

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
      setQuery('');
      setChosen(null);
      setSkuId('');
    });
    nameRef.current?.focus();
  };

  const add = () => {
    if (!sku) {
      nameRef.current?.focus();
      return;
    }
    const accepted = props.onAdd({
      id: uid('l-'),
      skuId: sku.id,
      name: sku.name,
      weightG: sku.weightG,
      qty: Math.max(1, qty ?? 1),
      mrp: sku.mrp,
      customPrice: null,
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
      else if (open && showAddNew && active === matches.length) props.onNewProduct(query.trim(), Math.max(1, qty ?? 1));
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
      <div className="entry">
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
                    props.onNewProduct(query.trim(), Math.max(1, qty ?? 1));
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
                add();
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
        <button className="btn primary add-btn" onClick={add} disabled={!sku}>
          Add
        </button>
      </div>
      <div className="row" style={{ marginTop: 8, justifyContent: 'flex-end' }}>
        <button className="btn ghost small" onClick={() => props.onNewProduct(query.trim(), Math.max(1, qty ?? 1))}>
          + New product
        </button>
      </div>
    </div>
  );
}
