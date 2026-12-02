import { useEffect, useMemo, useState } from 'react';
import { enqueue } from '../data/sync';
import { uid } from '../lib/defaults';
import { compatibleUnits, formatQty, makeLine, OUTWARD_TYPES, scaleRecipe, today, validateEntry } from '../lib/stock';
import type { EntryType, OutwardType, Recipe, StockEntry, StockItem, StockLevels, Unit, User, Warehouse } from '../lib/types';
import { NumberInput, useToast } from '../ui/ui';
import { ItemModal } from './ItemModal';
import { warehouseScope } from './StockView';
import { ItemPicker, LinesEditor, newDraftLine, toDraftLines, toEntryLines, type DraftLine } from './LinesEditor';

type FormType = Exclude<EntryType, 'deletion'>;

const TYPES: { type: FormType; title: string; desc: string }[] = [
  { type: 'inward', title: 'Stock inward', desc: 'Purchases and goods received' },
  { type: 'manufacture', title: 'Manufacturing', desc: 'Raw materials → finished goods' },
  { type: 'outward', title: 'Stock outward', desc: 'Sales, expiry, sampling' },
  { type: 'transfer', title: 'Transfer', desc: 'Between warehouses' },
];

interface Form {
  type: FormType;
  warehouseId: string;
  toWarehouseId: string;
  date: string;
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
  date: today(),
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

export function EntryForm(props: {
  user: User;
  warehouses: Warehouse[];
  items: StockItem[];
  recipes: Recipe[];
  stock: StockLevels;
  /** Warehouse picked on the Stock screen, used as the default when it's one of theirs. */
  preferredWarehouse: string;
  onSaved: () => void;
}) {
  const toast = useToast();
  const own = props.warehouses.filter((w) => props.user.permissions.warehouses.includes(w.id));
  const defaultWh = own.some((w) => w.id === props.preferredWarehouse) ? props.preferredWarehouse : own[0]?.id ?? '';
  const [form, setForm] = useState<Form>(() => blank('inward', defaultWh));
  const [error, setError] = useState('');
  const [newItem, setNewItem] = useState<{ name: string; target: 'lines' | 'inputs' | 'output' } | null>(null);
  const byId = useMemo(() => new Map(props.items.map((i) => [i.id, i])), [props.items]);
  const recipe = form.outputItemId ? props.recipes.find((r) => r.outputItemId === form.outputItemId) ?? null : null;
  const output = form.outputItemId ? byId.get(form.outputItemId) ?? null : null;
  const canAddItems = props.user.permissions.editStockItems;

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

  const build = (): StockEntry => {
    const lines =
      form.type === 'manufacture'
        ? output && form.outputQty
          ? [makeLine(output, form.outputQty, compatibleUnits(output.unit).includes(form.outputUnit) ? form.outputUnit : output.unit)]
          : []
        : toEntryLines(form.lines, byId);
    return {
      id: uid('e-'),
      type: form.type,
      at: new Date().toISOString(),
      date: form.date,
      by: props.user.id,
      byName: props.user.name,
      warehouseId: form.warehouseId,
      toWarehouseId: form.type === 'transfer' ? form.toWarehouseId : '',
      party: form.type === 'inward' || form.type === 'outward' ? form.party.trim() : '',
      outwardType: form.type === 'outward' ? form.outwardType : '',
      dispatchDate: form.type === 'outward' ? form.dispatchDate : '',
      description: form.description.trim(),
      lines,
      inputs: form.type === 'manufacture' ? toEntryLines(form.inputs, byId) : [],
      deletes: '',
    };
  };

  const save = async () => {
    const entry = build();
    const problem = validateEntry(entry);
    if (problem) return setError(problem);
    if (form.type === 'transfer' && !own.some((w) => w.id === entry.warehouseId || w.id === entry.toWarehouseId)) {
      return setError('One of the two warehouses has to be yours');
    }
    await enqueue({ type: 'addEntry', id: uid('op-'), at: entry.at, entry });
    toast(`${TYPES.find((t) => t.type === form.type)!.title} saved`);
    setForm(blank(form.type, form.warehouseId));
    props.onSaved();
  };

  const half = 'grid grid-2 stack-sm';

  return (
    <>
      <section className="card">
        <div className="type-cards">
          {TYPES.map((t) => (
            <button key={t.type} className={`type-card ${form.type === t.type ? 'on' : ''}`} onClick={() => setForm(blank(t.type, form.warehouseId && own.some((w) => w.id === form.warehouseId) ? form.warehouseId : defaultWh))}>
              <span className="t">{t.title}</span>
              <span className="d">{t.desc}</span>
            </button>
          ))}
        </div>
      </section>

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
            <label className="field">
              {form.type === 'outward' ? 'Date of entry' : 'Date'}
              <input type="date" value={form.date} max={today()} onChange={(e) => set({ date: e.target.value || today() })} />
            </label>
          )}
        </div>

        {form.type === 'transfer' && (
          <label className="field">
            Date
            <input type="date" value={form.date} max={today()} onChange={(e) => set({ date: e.target.value || today() })} />
          </label>
        )}

        {form.type === 'inward' && (
          <label className="field">
            Supplier / source *
            <input type="text" value={form.party} placeholder="Who it came from" onChange={(e) => set({ party: e.target.value })} />
          </label>
        )}

        {form.type === 'outward' && (
          <>
            <div className={half}>
              <label className="field">
                Going to *
                <input type="text" value={form.party} placeholder="Client name from the invoice" onChange={(e) => set({ party: e.target.value })} />
              </label>
              <label className="field">
                Date of dispatch *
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
                  onNewItem={canAddItems ? (name) => setNewItem({ name, target: 'output' }) : undefined}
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
                  {recipe
                    ? `Recipe: one batch makes ${formatQty(recipe.makes, output.unit)}.`
                    : 'No fixed recipe for this product — add the materials used below.'}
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
              <LinesEditor
                lines={form.inputs}
                items={props.items}
                available={fromStock}
                addLabel="Add material"
                onNewItem={canAddItems ? (name) => setNewItem({ name, target: 'inputs' }) : undefined}
                onChange={(inputs) => set({ inputs, fromRecipe: false })}
              />
            </div>
          </>
        ) : (
          <div>
            <h3 style={{ marginBottom: 2 }}>Items</h3>
            <LinesEditor
              lines={form.lines}
              items={props.items}
              available={form.type === 'inward' ? undefined : fromStock}
              onNewItem={canAddItems ? (name) => setNewItem({ name, target: 'lines' }) : undefined}
              onChange={(lines) => set({ lines })}
            />
          </div>
        )}

        <label className="field">
          Description (optional)
          <textarea
            rows={2}
            value={form.description}
            placeholder={form.type === 'outward' ? 'e.g. invoice number' : form.type === 'inward' ? 'e.g. bill number, batch, condition' : 'Anything else worth noting'}
            onChange={(e) => set({ description: e.target.value })}
          />
        </label>

        {error && <p className="error-text" style={{ margin: 0 }}>{error}</p>}
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button className="btn ghost" onClick={() => setForm(blank(form.type, form.warehouseId))}>
            Clear
          </button>
          <button className="btn primary" onClick={save}>
            Save entry
          </button>
        </div>
      </section>

      {newItem && (
        <ItemModal
          item={null}
          initialName={newItem.name}
          items={props.items}
          hasStock={false}
          onClose={() => setNewItem(null)}
          onSaved={(item) => {
            if (newItem.target === 'output') set({ outputItemId: item.id, outputUnit: item.unit });
            else {
              const key = newItem.target;
              const rows = form[key];
              const empty = rows.find((r) => !r.itemId);
              const row = { ...(empty ?? newDraftLine()), itemId: item.id, unit: item.unit };
              set({ [key]: empty ? rows.map((r) => (r === empty ? row : r)) : [...rows, row] } as Partial<Form>);
            }
          }}
        />
      )}
    </>
  );
}
