import { useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { searchNames } from '../lib/catalog';
import { compatibleUnits, convert, formatQty, makeLine, round3 } from '../lib/stock';
import type { EntryLine, StockItem, Unit } from '../lib/types';
import { NumberInput } from '../ui/ui';

/** Typeahead for stock items. */
export function ItemPicker(props: {
  items: StockItem[];
  value: StockItem | null;
  onChange: (item: StockItem) => void;
  onNewItem?: (name: string) => void;
  placeholder?: string;
  autoFocus?: boolean;
  inputRef?: React.Ref<HTMLInputElement>;
  onEnterChosen?: () => void;
  'aria-label'?: string;
}) {
  const [query, setQuery] = useState(props.value?.name ?? '');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const byName = useMemo(() => new Map(props.items.map((i) => [i.name, i])), [props.items]);
  const matches = useMemo(() => searchNames([...byName.keys()], query, 10), [byName, query]);
  const exact = props.items.find((i) => i.name.toLowerCase() === query.trim().toLowerCase());
  const canAdd = !!props.onNewItem && query.trim().length > 1 && !exact;
  const count = matches.length + (canAdd ? 1 : 0);

  // Keep the text in step when the parent sets the item (e.g. filled from a recipe, or renamed).
  const valueName = props.value?.name;
  useEffect(() => {
    if (valueName != null) setQuery(valueName);
  }, [valueName]);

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
        aria-expanded={open && count > 0}
        autoComplete="off"
        autoFocus={props.autoFocus}
        placeholder={props.placeholder ?? 'Item'}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
          setActive(0);
        }}
        onFocus={(e) => {
          e.target.select();
          if (query && !props.value) setOpen(true);
        }}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setOpen(true);
            setActive((a) => Math.min(a + 1, count - 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActive((a) => Math.max(a - 1, 0));
          } else if (e.key === 'Enter') {
            e.preventDefault();
            if (open && active < matches.length && matches[active]) choose(matches[active]);
            else if (open && canAdd && active === matches.length) props.onNewItem!(query.trim());
            else if (exact) choose(exact.name);
            else if (matches.length === 1) choose(matches[0]);
            else setOpen(true);
          } else if (e.key === 'Escape') setOpen(false);
        }}
      />
      {open && count > 0 && (
        <ul className="ac-list" role="listbox">
          {matches.map((n, i) => {
            const item = byName.get(n)!;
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
                <span>{n}</span>
                <span className="muted">
                  {item.unit}
                  {item.category ? ` · ${item.category}` : ''}
                </span>
              </li>
            );
          })}
          {canAdd && (
            <li
              role="option"
              aria-selected={active === matches.length}
              className={`add-new ${active === matches.length ? 'active' : ''}`}
              onMouseDown={(e) => {
                e.preventDefault();
                props.onNewItem!(query.trim());
              }}
            >
              + Add “{query.trim()}” as a new item
            </li>
          )}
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
}

export const newDraftLine = (): DraftLine => ({ key: Math.random().toString(36).slice(2), itemId: null, qty: null, unit: 'units' });

export const toDraftLines = (lines: EntryLine[]): DraftLine[] =>
  lines.map((l) => ({ key: Math.random().toString(36).slice(2), itemId: l.itemId, qty: l.qty, unit: l.unit }));

export function toEntryLines(lines: DraftLine[], items: Map<string, StockItem>): EntryLine[] {
  return lines.flatMap((l) => {
    const item = l.itemId ? items.get(l.itemId) : undefined;
    if (!item || !l.qty) return [];
    return [makeLine(item, l.qty, compatibleUnits(item.unit).includes(l.unit) ? l.unit : item.unit)];
  });
}

/**
 * Rows of [item] [qty] [unit]. Shows what's in stock where it matters and warns
 * when an entry would take stock below zero.
 */
export function LinesEditor(props: {
  lines: DraftLine[];
  onChange: (lines: DraftLine[]) => void;
  items: StockItem[];
  /** Stock in the warehouse the items come out of, to warn about going below zero. */
  available?: Record<string, number>;
  onNewItem?: (name: string) => void;
  addLabel?: string;
}) {
  const byId = useMemo(() => new Map(props.items.map((i) => [i.id, i])), [props.items]);
  const qtyRefs = useRef(new Map<string, HTMLInputElement | null>());
  const itemRefs = useRef(new Map<string, HTMLInputElement | null>());
  const set = (key: string, patch: Partial<DraftLine>) =>
    props.onChange(props.lines.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  // Total requested per item across rows, in the item's unit.
  const requested = new Map<string, number>();
  for (const l of props.lines) {
    const item = l.itemId ? byId.get(l.itemId) : undefined;
    if (item && l.qty) requested.set(item.id, (requested.get(item.id) ?? 0) + convert(l.qty, compatibleUnits(item.unit).includes(l.unit) ? l.unit : item.unit, item.unit));
  }

  const addRow = () => {
    const row = newDraftLine();
    // Render the new row now so focus (and fast typing) goes straight into it.
    flushSync(() => props.onChange([...props.lines, row]));
    itemRefs.current.get(row.key)?.focus();
  };

  return (
    <div className="entry-lines">
      {props.lines.map((l) => {
        const item = l.itemId ? byId.get(l.itemId) ?? null : null;
        const have = item && props.available ? props.available[item.id] ?? 0 : null;
        const short = item && have != null && (requested.get(item.id) ?? 0) > have + 1e-9;
        return (
          <div key={l.key} className="entry-line">
            <ItemPicker
              items={props.items}
              value={item}
              aria-label={`Item ${props.lines.indexOf(l) + 1}`}
              inputRef={(el) => void itemRefs.current.set(l.key, el)}
              onNewItem={props.onNewItem}
              onChange={(it) => set(l.key, { itemId: it.id, unit: it.unit })}
              onEnterChosen={() => {
                const q = qtyRefs.current.get(l.key);
                q?.focus();
                q?.select();
              }}
            />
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
                  const last = props.lines[props.lines.length - 1];
                  if (last.key === l.key) addRow();
                  else itemRefs.current.get(props.lines[props.lines.indexOf(l) + 1].key)?.focus();
                }
              }}
            />
            <select
              value={l.unit}
              aria-label="Unit"
              disabled={!item}
              onChange={(e) => set(l.key, { unit: e.target.value as Unit })}
            >
              {(item ? compatibleUnits(item.unit) : (['units'] as Unit[])).map((u) => (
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
            {item && have != null && (
              <div className={`tiny ${short ? 'over-text' : 'muted'}`} style={{ gridColumn: '1 / -1', marginTop: -4 }}>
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
