import { useEffect, useMemo, useState } from 'react';
import { enqueue } from '../data/sync';
import { uid } from '../lib/defaults';
import { compatibleUnits, formatQty, makeLine, OUTWARD_TYPES, scaleRecipe, today, validateEntry } from '../lib/stock';
import type { EntryType, OutwardType, Recipe, StockEntry, StockItem, StockLevels, Unit, User, Warehouse } from '../lib/types';
import { NumberInput, useToast } from '../ui/ui';
import { warehouseScope } from './StockView';
import { ItemPicker, LinesEditor, newDraftLine, toDraftLines, toEntryLines, type DraftLine } from './LinesEditor';

type FormType = Exclude<EntryType, 'deletion'>;

export const ENTRY_TYPES: { type: FormType; title: string; desc: string }[] = [
  { type: 'inward', title: 'Stock inward', desc: 'Purchases and goods received' },
  { type: 'manufacture', title: 'Manufacturing', desc: 'Raw materials → finished goods' },
  { type: 'outward', title: 'Stock outward', desc: 'Sales, expiry, sampling' },
  { type: 'transfer', title: 'Transfer', desc: 'Between warehouses' },
];

interface Form {
  type: FormType;
  warehouseId: string;
  toWarehouseId: string;
  /** Inward: when the goods arrived. */
  arrivalDate: string;
  /** Outward: when the goods left. */
  dispatchDate: string;
  party: string;
  outwardType: OutwardType | '';
  description: string;
  lines: DraftLine[];
  // manufacturing
  outputItemId: string | null;
  outputQty: number | null;
  outputUnit: Unit;
  inputs: DraftLine[];
  /** Inputs were filled from a recipe and haven't been touched since. */
  fromRecipe: boolean;
}

const blank = (type: FormType, warehouseId: string): Form => ({
  type,
  warehouseId,
  toWarehouseId: '',
  arrivalDate: today(),
  dispatchDate: today(),
  party: '',
  outwardType: '',
  description: '',
  lines: [newDraftLine()],
  outputItemId: null,
  outputQty: null,
  outputUnit: 'units',
  inputs: [newDraftLine()],
  fromRecipe: false,
});

/** An existing entry loaded into the form for correcting. */
const fromEntry = (e: StockEntry): Form => ({
  ...blank(e.type as FormType, e.warehouseId),
  toWarehouseId: e.toWarehouseId,
  arrivalDate: e.arrivalDate || e.date,
  dispatchDate: e.dispatchDate || today(),
  party: e.party,
  outwardType: e.outwardType,
  description: e.description,
  lines: e.type === 'manufacture' ? [newDraftLine()] : toDraftLines(e.lines),
  outputItemId: e.type === 'manufacture' ? e.lines[0]?.itemId ?? null : null,
  outputQty: e.type === 'manufacture' ? e.lines[0]?.qty ?? null : null,
  outputUnit: e.type === 'manufacture' ? e.lines[0]?.unit ?? 'units' : 'units',
  inputs: e.type === 'manufacture' ? toDraftLines(e.inputs) : [newDraftLine()],
});

const prettyDate = (d: string) => new Date(d + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

export function EntryForm(props: {
  user: User;
  warehouses: Warehouse[];
  items: StockItem[];
  recipes: Recipe[];
  categories: string[];
  stock: StockLevels;
  /** Warehouse picked on the Stock screen, used as the default when it's one of theirs. */
  preferredWarehouse: string;
  /** An entry being corrected. Saving deletes it on the record and saves this version. */
  editing?: StockEntry | null;
  onSaved: () => void;
  onCancelEdit?: () => void;
}) {
  const toast = useToast();
  const own = props.warehouses.filter((w) => props.user.permissions.warehouses.includes(w.id));
  const defaultWh = own.some((w) => w.id === props.preferredWarehouse) ? props.preferredWarehouse : own[0]?.id ?? '';
  const [form, setForm] = useState<Form>(() => (props.editing ? fromEntry(props.editing) : blank('inward', defaultWh)));
  const [error, setError] = useState('');
  const byId = useMemo(() => new Map(props.items.map((i) => [i.id, i])), [props.items]);
  const recipe = form.outputItemId ? props.recipes.find((r) => r.outputItemId === form.outputItemId) ?? null : null;
  const output = form.outputItemId ? byId.get(form.outputItemId) ?? null : null;

  useEffect(() => {
    if (props.editing) setForm(fromEntry(props.editing));
  }, [props.editing]);

  const set = (patch: Partial<Form>) => {
    setError('');
    setForm((f) => ({ ...f, ...patch }));
  };

  // Recipe: fill the raw materials for the target quantity. The rows stay editable until saved.
  useEffect(() => {
    if (form.type !== 'manufacture' || !recipe || !output || !form.outputQty) return;
    if (!form.fromRecipe && form.inputs.some((l) => l.itemId)) return; // they've entered their own
    const target = compatibleUnits(output.unit).includes(form.outputUnit) ? makeLine(output, form.outputQty, form.outputUnit).baseQty : form.outputQty;
    setForm((f) => ({ ...f, inputs: toDraftLines(scaleRecipe(recipe, target, byId)), fromRecipe: true }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.type, recipe, output, form.outputQty, form.outputUnit]);

  if (!own.length) {
    return (
      <section className="card">
        <div className="empty">You aren’t assigned to a warehouse, so you can’t make stock entries. Ask an admin to assign you one.</div>
      </section>
    );
  }

  // Only show stock levels for warehouses this person can see.
  const canSee = warehouseScope(props.user, props.warehouses).visible.some((w) => w.id === form.warehouseId);
  const fromStock = canSee ? props.stock[form.warehouseId] ?? {} : undefined;
  const destinations = props.warehouses.filter((w) => w.id !== form.warehouseId);
  // Transfers: you can send from your warehouse, or record goods arriving into it from another.
  const sources = form.type === 'transfer' ? props.warehouses : own;

  const build = (): { entry: StockEntry; problem: string | null } => {
    const main = toEntryLines(form.lines, byId);
    const inputs = toEntryLines(form.inputs, byId);
    let problem = form.type === 'manufacture' ? inputs.problem : main.problem;
    let lines = main.lines;
    if (form.type === 'manufacture') {
      lines = [];
      if (output && form.outputQty) {
        if (!compatibleUnits(output.unit).includes(form.outputUnit)) problem ??= `${output.name} is counted in ${output.unit}`;
        else lines = [makeLine(output, form.outputQty, form.outputUnit)];
      }
    }
    const at = new Date().toISOString();
    const entry: StockEntry = {
      id: uid('e-'),
      type: form.type,
      at,
      // The entry date is always the day it's recorded.
      date: today(),
      by: props.user.id,
      byName: props.user.name,
      warehouseId: form.warehouseId,
      toWarehouseId: form.type === 'transfer' ? form.toWarehouseId : '',
      party: form.type === 'inward' || form.type === 'outward' ? form.party.trim() : '',
      outwardType: form.type === 'outward' ? form.outwardType : '',
      dispatchDate: form.type === 'outward' ? form.dispatchDate : '',
      arrivalDate: form.type === 'inward' ? form.arrivalDate : undefined,
      description: form.description.trim(),
      lines,
      inputs: form.type === 'manufacture' ? inputs.lines : [],
      deletes: '',
      newItems: form.type === 'inward' && main.newItems.length ? main.newItems : undefined,
      replaces: props.editing?.id,
    };
    return { entry, problem };
  };

  const save = async () => {
    const { entry, problem } = build();
    const issue = problem ?? validateEntry(entry);
    if (issue) return setError(issue);
    if (form.type === 'inward' && entry.newItems?.some((n) => props.categories.length && !n.category)) return setError('Choose a category for each new item');
    if (form.type === 'transfer' && !own.some((w) => w.id === entry.warehouseId || w.id === entry.toWarehouseId)) {
      return setError('One of the two warehouses has to be yours');
    }
    await enqueue({ type: 'addEntry', id: uid('op-'), at: entry.at, entry });
    toast(props.editing ? 'Entry corrected' : `${ENTRY_TYPES.find((t) => t.type === form.type)!.title} saved`);
    setForm(blank(form.type, form.warehouseId));
    props.onSaved();
  };

  const half = 'grid grid-2 stack-sm';

  return (
    <>
      {props.editing ? (
        <div className="banner info">
          Correcting an entry from {prettyDate(props.editing.date)}. Saving keeps the old one in History, marked as edited.
          <span className="spacer" />
          <button className="btn small" onClick={props.onCancelEdit}>
            Cancel
          </button>
        </div>
      ) : (
        <section className="card">
          <div className="type-cards">
            {ENTRY_TYPES.map((t) => (
              <button
                key={t.type}
                className={`type-card ${form.type === t.type ? 'on' : ''}`}
                onClick={() => setForm(blank(t.type, form.warehouseId && own.some((w) => w.id === form.warehouseId) ? form.warehouseId : defaultWh))}
              >
                <span className="t">{t.title}</span>
                <span className="d">{t.desc}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      <section className="card grid">
        <div className={half}>
          <label className="field">
            {form.type === 'transfer' ? 'From warehouse' : 'Warehouse'}
            <select value={form.warehouseId} onChange={(e) => set({ warehouseId: e.target.value, toWarehouseId: form.toWarehouseId === e.target.value ? '' : form.toWarehouseId })}>
              {sources.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
          </label>
          {form.type === 'transfer' ? (
            <label className="field">
              To warehouse
              <select value={form.toWarehouseId} onChange={(e) => set({ toWarehouseId: e.target.value })}>
                <option value="">Choose…</option>
                {destinations.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <div className="field">
              Date of entry
              <div className="fixed-date">{prettyDate(today())}</div>
            </div>
          )}
        </div>

        {form.type === 'inward' && (
          <div className={half}>
            <label className="field">
              Supplier / source *
              <input type="text" value={form.party} placeholder="Who it came from" onChange={(e) => set({ party: e.target.value })} />
            </label>
            <label className="field">
              Date goods arrived
              <input type="date" value={form.arrivalDate} max={today()} onChange={(e) => set({ arrivalDate: e.target.value || today() })} />
            </label>
          </div>
        )}

        {form.type === 'outward' && (
          <>
            <div className={half}>
              <label className="field">
                Going to *
                <input type="text" value={form.party} placeholder="Client name from the invoice" onChange={(e) => set({ party: e.target.value })} />
              </label>
              <label className="field">
                Date goods left *
                <input type="date" value={form.dispatchDate} onChange={(e) => set({ dispatchDate: e.target.value })} />
              </label>
            </div>
            <div className="field" style={{ fontSize: 12, color: 'var(--muted)', fontWeight: 600 }}>
              Type *
              <div className="chips" style={{ marginTop: 4 }}>
                {OUTWARD_TYPES.map((t) => (
                  <button key={t.value} className={`chip ${form.outwardType === t.value ? 'on' : ''}`} onClick={() => set({ outwardType: t.value })}>
                    {t.label}
                  </button>
                ))}
              </div>
            </div>
          </>
        )}

        {form.type === 'manufacture' ? (
          <>
            <div>
              <h3 style={{ marginBottom: 6 }}>Made</h3>
              <div className="entry-line" style={{ marginTop: 0 }}>
                <ItemPicker
                  items={props.items}
                  value={output}
                  aria-label="Product made"
                  placeholder="Finished product"
                  onChange={(it) => set({ outputItemId: it.id, outputUnit: it.unit, fromRecipe: false, inputs: [newDraftLine()] })}
                  onEnterChosen={() => {
                    const el = document.querySelector<HTMLInputElement>('input[aria-label="Quantity made"]');
                    el?.focus();
                    el?.select();
                  }}
                />
                <NumberInput value={form.outputQty} min={0} placeholder="Qty" aria-label="Quantity made" onChange={(v) => set({ outputQty: v })} />
                <select value={form.outputUnit} aria-label="Unit made" disabled={!output} onChange={(e) => set({ outputUnit: e.target.value as Unit })}>
                  {(output ? compatibleUnits(output.unit) : (['units'] as Unit[])).map((u) => (
                    <option key={u}>{u}</option>
                  ))}
                </select>
                <span />
              </div>
              {output && (
                <p className="tiny muted" style={{ margin: '6px 0 0' }}>
                  {recipe ? `Recipe: one batch makes ${formatQty(recipe.makes, output.unit)}.` : 'No fixed recipe for this product — add the materials used below.'}
                </p>
              )}
            </div>
            <div>
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <h3>Used</h3>
                {recipe && form.outputQty ? (
                  <button
                    className="btn ghost small"
                    onClick={() => output && form.outputQty && set({ inputs: toDraftLines(scaleRecipe(recipe, makeLine(output, form.outputQty, form.outputUnit).baseQty, byId)), fromRecipe: true })}
                  >
                    Refill from recipe
                  </button>
                ) : null}
              </div>
              {form.fromRecipe && (
                <div className="banner info" style={{ marginTop: 6 }}>
                  Filled from the recipe. Check the items and quantities and change anything that was different before saving.
                </div>
              )}
              <LinesEditor lines={form.inputs} items={props.items} available={fromStock} addLabel="Add material" onChange={(inputs) => set({ inputs, fromRecipe: false })} />
            </div>
          </>
        ) : (
          <div>
            <h3 style={{ marginBottom: 2 }}>Items</h3>
            <LinesEditor
              lines={form.lines}
              items={props.items}
              available={form.type === 'inward' ? undefined : fromStock}
              allowNew={form.type === 'inward'}
              categories={props.categories}
              onChange={(lines) => set({ lines })}
            />
            {form.type === 'inward' && (
              <p className="tiny muted" style={{ margin: '6px 0 0' }}>
                New items are created when this entry is saved.{' '}
                {props.user.permissions.editStockItems ? 'They go to the master sheet once approved.' : 'They show as unapproved until an admin approves them.'}
              </p>
            )}
          </div>
        )}

        <label className="field">
          <span>
            Description <span className="optional">(optional)</span>
          </span>
          <textarea
            rows={2}
            value={form.description}
            placeholder={form.type === 'outward' ? 'e.g. invoice number' : form.type === 'inward' ? 'e.g. bill number, batch, condition' : 'Anything else worth noting'}
            onChange={(e) => set({ description: e.target.value })}
          />
        </label>

        {error && <p className="error-text" style={{ margin: 0 }}>{error}</p>}
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          {!props.editing && (
            <button className="btn ghost" onClick={() => setForm(blank(form.type, form.warehouseId))}>
              Clear
            </button>
          )}
          <button className="btn primary" onClick={save}>
            {props.editing ? 'Save correction' : 'Save entry'}
          </button>
        </div>
      </section>
    </>
  );
}
