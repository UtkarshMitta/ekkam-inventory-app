import { useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { searchNames } from '../lib/catalog';
import { compatibleUnits, convert, formatQty, makeLine, round3, UNITS } from '../lib/stock';
import type { EntryLine, NewItemSpec, StockItem, Unit } from '../lib/types';
import { NumberInput } from '../ui/ui';

const LIST_LIMIT = 200;

/** Typeahead for stock items. Focusing it shows the whole list, which scrolls up and down only. */
export function ItemPicker(props: {
  items: StockItem[];
  value: StockItem | null;
  onChange: (item: StockItem) => void;
  placeholder?: string;
  autoFocus?: boolean;
  inputRef?: React.Ref<HTMLInputElement>;
  onEnterChosen?: () => void;
  'aria-label'?: string;
}) {
  const [query, setQuery] = useState(props.value?.name ?? '');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);
  const byName = useMemo(() => new Map(props.items.map((i) => [i.name, i])), [props.items]);
  const typed = query.trim() && query !== props.value?.name;
  const matches = useMemo(
    () => (typed ? searchNames([...byName.keys()], query, LIST_LIMIT) : [...byName.keys()].slice(0, LIST_LIMIT)),
    [byName, query, typed],
  );
  const exact = props.items.find((i) => i.name.toLowerCase() === query.trim().toLowerCase());

  // Keep the text in step when the parent sets the item (e.g. filled from a recipe, or renamed).
  const valueName = props.value?.name;
  useEffect(() => {
    if (valueName != null) setQuery(valueName);
  }, [valueName]);

  useEffect(() => {
    listRef.current?.querySelector('.active')?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  /** Pick an item and move on to the next field. */
  const choose = (name: string) => {
    const item = byName.get(name);
    if (!item) return;
    setQuery(item.name);
    setOpen(false);
    props.onChange(item);
    // Move on straight away so fast typing lands in the next field.
    props.onEnterChosen?.();
  };

  return (
    <div className="ac">
      <input
        ref={props.inputRef}
        type="text"
        role="combobox"
        aria-label={props['aria-label'] ?? 'Item'}
        aria-expanded={open && matches.length > 0}
        autoComplete="off"
        autoFocus={props.autoFocus}
        enterKeyHint="next"
        placeholder={props.placeholder ?? 'Search or pick an item'}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
          setActive(0);
        }}
        onFocus={(e) => e.target.select()}
        // The full list opens on a tap or when typing, not when focus moves here automatically
        // (it would cover the row's other controls).
        onClick={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setOpen(true);
            setActive((a) => Math.min(a + 1, matches.length - 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActive((a) => Math.max(a - 1, 0));
          } else if (e.key === 'Enter') {
            e.preventDefault();
            if (props.value && query === props.value.name && !open) props.onEnterChosen?.();
            else if (open && typed && matches[active]) choose(matches[active]);
            else if (exact) choose(exact.name);
            else if (matches.length === 1) choose(matches[0]);
            else if (props.value && query === props.value.name) props.onEnterChosen?.();
            else setOpen(true);
          } else if (e.key === 'Escape') setOpen(false);
        }}
      />
      {open && matches.length > 0 && (
        <ul className="ac-list" role="listbox" ref={listRef}>
          {matches.map((n, i) => {
            const item = byName.get(n)!;
            return (
              <li
                key={n}
                role="option"
                aria-selected={i === active}
                className={`${i === active && typed ? 'active' : ''} ${item.unapproved ? 'unapproved-opt' : ''}`}
                onMouseDown={(e) => {
                  e.preventDefault();
                  choose(n);
                }}
              >
                <span>
                  {n} {item.unapproved && <span className="badge unapproved">unapproved</span>}
                </span>
                <span className="muted">
                  {item.unit}
                  {item.category ? ` · ${item.category}` : ''}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export interface DraftLine {
  key: string;
  itemId: string | null;
  qty: number | null;
  unit: Unit;
  /** Set when this row records an item that isn't in the list yet. */
  newItem?: { name: string; category: string };
}

const key = () => Math.random().toString(36).slice(2);
export const newDraftLine = (): DraftLine => ({ key: key(), itemId: null, qty: null, unit: 'units' });

export const toDraftLines = (lines: EntryLine[]): DraftLine[] => lines.map((l) => ({ key: key(), itemId: l.itemId, qty: l.qty, unit: l.unit }));

/** Entry lines and any new items they introduce. Rows in a unit the item isn't counted in are reported, not guessed. */
export function toEntryLines(lines: DraftLine[], items: Map<string, StockItem>): { lines: EntryLine[]; newItems: NewItemSpec[]; problem: string | null } {
  const out: EntryLine[] = [];
  const newItems: NewItemSpec[] = [];
  let problem: string | null = null;
  for (const l of lines) {
    if (l.newItem) {
      if (!l.qty && !l.newItem.name.trim()) continue;
      const name = l.newItem.name.trim();
      if (!name) problem ??= 'Give the new item a name';
      else if (!l.qty) problem ??= `Enter how much ${name} came in`;
      else {
        const itemId = l.itemId ?? `i-${key()}`;
        newItems.push({ itemId, name, unit: l.unit, category: l.newItem.category });
        out.push({ itemId, itemName: name, qty: l.qty, unit: l.unit, baseQty: l.qty });
      }
      continue;
    }
    const item = l.itemId ? items.get(l.itemId) : undefined;
    if (!item || !l.qty) continue;
    if (!compatibleUnits(item.unit).includes(l.unit)) {
      problem ??= `${item.name} is counted in ${item.unit}, so enter it in ${compatibleUnits(item.unit).join(' or ')}`;
      continue;
    }
    out.push(makeLine(item, l.qty, l.unit));
  }
  return { lines: out, newItems, problem };
}

/**
 * Rows of [item] [qty] [unit]. Shows what's in stock where it matters and warns
 * when an entry would take stock below zero. With `allowNew`, a row can record an item
 * that isn't in the list yet.
 */
export function LinesEditor(props: {
  lines: DraftLine[];
  onChange: (lines: DraftLine[]) => void;
  items: StockItem[];
  /** Stock in the warehouse the items come out of, to warn about going below zero. */
  available?: Record<string, number>;
  allowNew?: boolean;
  categories?: string[];
  addLabel?: string;
}) {
  const byId = useMemo(() => new Map(props.items.map((i) => [i.id, i])), [props.items]);
  const qtyRefs = useRef(new Map<string, HTMLInputElement | null>());
  const itemRefs = useRef(new Map<string, HTMLInputElement | null>());
  const set = (k: string, patch: Partial<DraftLine>) => props.onChange(props.lines.map((l) => (l.key === k ? { ...l, ...patch } : l)));

  // Total requested per item across rows, in the item's unit.
  const requested = new Map<string, number>();
  for (const l of props.lines) {
    const item = l.itemId && !l.newItem ? byId.get(l.itemId) : undefined;
    if (item && l.qty && compatibleUnits(item.unit).includes(l.unit)) {
      requested.set(item.id, (requested.get(item.id) ?? 0) + convert(l.qty, l.unit, item.unit));
    }
  }

  const addRow = () => {
    const row = newDraftLine();
    // Render the new row now so focus (and fast typing) goes straight into it.
    flushSync(() => props.onChange([...props.lines, row]));
    itemRefs.current.get(row.key)?.focus();
  };
  const nextFrom = (l: DraftLine) => {
    const i = props.lines.indexOf(l);
    if (i === props.lines.length - 1) addRow();
    else itemRefs.current.get(props.lines[i + 1].key)?.focus();
  };

  return (
    <div className="entry-lines">
      {props.lines.map((l, idx) => {
        const item = l.itemId && !l.newItem ? byId.get(l.itemId) ?? null : null;
        const have = item && props.available ? props.available[item.id] ?? 0 : null;
        const short = item && have != null && (requested.get(item.id) ?? 0) > have + 1e-9;
        const wrongUnit = item && !compatibleUnits(item.unit).includes(l.unit);
        return (
          <div key={l.key} className={`entry-line ${l.newItem ? 'is-new' : ''}`}>
            {l.newItem ? (
              <input
                type="text"
                placeholder="New item name"
                aria-label={`New item name ${idx + 1}`}
                value={l.newItem.name}
                ref={(el) => void itemRefs.current.set(l.key, el)}
                enterKeyHint="next"
                onChange={(e) => set(l.key, { newItem: { ...l.newItem!, name: e.target.value } })}
              />
            ) : (
              <ItemPicker
                items={props.items}
                value={item}
                aria-label={`Item ${idx + 1}`}
                inputRef={(el) => void itemRefs.current.set(l.key, el)}
                onChange={(it) => set(l.key, { itemId: it.id, unit: it.unit })}
                onEnterChosen={() => {
                  const q = qtyRefs.current.get(l.key);
                  q?.focus();
                  q?.select();
                }}
              />
            )}
            <NumberInput
              value={l.qty}
              min={0}
              placeholder="Qty"
              aria-label="Quantity"
              inputRef={(el) => void qtyRefs.current.set(l.key, el)}
              onChange={(v) => set(l.key, { qty: v })}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  nextFrom(l);
                }
              }}
            />
            <select value={l.unit} aria-label="Unit" onChange={(e) => set(l.key, { unit: e.target.value as Unit })} className={wrongUnit ? 'invalid' : ''}>
              {UNITS.map((u) => (
                <option key={u} value={u}>
                  {u}
                </option>
              ))}
            </select>
            <button
              className="btn ghost icon danger"
              aria-label="Remove row"
              onClick={() => props.onChange(props.lines.length > 1 ? props.lines.filter((x) => x.key !== l.key) : [newDraftLine()])}
            >
              ✕
            </button>
            {l.newItem && (
              <select
                className="new-cat"
                aria-label="New item category"
                value={l.newItem.category}
                onChange={(e) => set(l.key, { newItem: { ...l.newItem!, category: e.target.value } })}
              >
                <option value="">Category…</option>
                {(props.categories ?? []).map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            )}
            {props.allowNew && (
              <label className="check tiny new-toggle">
                <input
                  type="checkbox"
                  checked={!!l.newItem}
                  onChange={(e) => {
                    flushSync(() => set(l.key, e.target.checked ? { newItem: { name: '', category: '' }, itemId: null } : { newItem: undefined, itemId: null }));
                    itemRefs.current.get(l.key)?.focus();
                  }}
                />
                New item (not in the list)
              </label>
            )}
            {wrongUnit && (
              <div className="tiny over-text line-note">
                {item!.name} is counted in {item!.unit} — choose {compatibleUnits(item!.unit).join(' or ')}.
              </div>
            )}
            {!wrongUnit && item && have != null && (
              <div className={`tiny line-note ${short ? 'over-text' : 'muted'}`}>
                {short
                  ? `Only ${formatQty(have, item.unit)} in stock — this will take it to ${formatQty(round3(have - (requested.get(item.id) ?? 0)), item.unit)}`
                  : `${formatQty(have, item.unit)} in stock`}
              </div>
            )}
          </div>
        );
      })}
      <button className="btn small" onClick={addRow} style={{ marginTop: 8 }}>
        + {props.addLabel ?? 'Add item'}
      </button>
    </div>
  );
}
