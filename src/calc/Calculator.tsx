import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ProductEntry } from './ProductEntry';
import { AdvancedSettings } from './AdvancedSettings';
import { calculate, formatInr, priceExtremes, shippingWithGst, unitPrice, violatesMandatoryBudget } from '../lib/pricing';
import { formatWeight, skuLabel, uid } from '../lib/defaults';
import type { PackagingOption, ProductLine, Quote, QuoteDraft, Sku, User } from '../lib/types';
import { Modal, NumberInput, useToast } from '../ui/ui';
import { enqueue } from '../data/sync';
import { saveQuote } from '../data/quotes';

interface Props {
  draft: QuoteDraft;
  setDraft: (d: QuoteDraft) => void;
  editing: Quote | null;
  user: User;
  catalog: Sku[];
  packaging: PackagingOption[];
  defaultGstRate: number;
  onQuote: (q: Quote) => void;
  onNew: () => void;
}

export function Calculator(p: Props) {
  const { draft, user } = p;
  const toast = useToast();
  const [showAs, setShowAs] = useState(false);
  const [newProduct, setNewProduct] = useState<string | null>(null);
  const [priceEdit, setPriceEdit] = useState<ProductLine | null>(null);
  const [clientOpen, setClientOpen] = useState(true);
  const [saving, setSaving] = useState(false);
  const draftRef = useRef(draft);
  draftRef.current = draft;

  const totals = useMemo(() => calculate(draft), [draft]);
  const extremes = useMemo(() => priceExtremes(draft.lines), [draft.lines]);
  const skuById = useMemo(() => new Map(p.catalog.map((s) => [s.id, s])), [p.catalog]);
  const maxDiscount = user.permissions.maxDiscount;

  /** All edits go through here so the budget rules apply. */
  const update = useCallback(
    (fn: (d: QuoteDraft) => QuoteDraft) => {
      const prev = draftRef.current;
      const next = fn(prev);
      if (violatesMandatoryBudget(prev, next)) {
        const after = calculate(next).afterDiscount;
        toast(`Over budget: ${formatInr(after)} is more than ${formatInr(next.budget!)}`, 'warn');
        return false;
      }
      const before = calculate(prev);
      const after = calculate(next);
      if (after.overBudget && !before.overBudget) {
        toast(`Over budget by ${formatInr(-(after.budgetLeft ?? 0))}`, 'warn');
      }
      draftRef.current = next;
      p.setDraft(next);
      return true;
    },
    [p, toast],
  );

  // Keep list prices in step with the catalog (e.g. after a sync or a price change).
  useEffect(() => {
    let changed = false;
    const lines = draft.lines.map((l) => {
      const sku = skuById.get(l.skuId);
      if (sku && sku.mrp !== l.mrp) {
        changed = true;
        return { ...l, mrp: sku.mrp };
      }
      return l;
    });
    if (changed) p.setDraft({ ...draft, lines });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [skuById]);

  const addLine = (line: ProductLine) =>
    update((d) => {
      // Same item at the same price: add to the existing line.
      const same = d.lines.find((l) => l.skuId === line.skuId && l.customPrice === line.customPrice);
      if (same) return { ...d, lines: d.lines.map((l) => (l === same ? { ...l, qty: l.qty + line.qty } : l)) };
      return { ...d, lines: [...d.lines, line] };
    });

  const setLine = (id: string, patch: Partial<ProductLine>) =>
    update((d) => ({ ...d, lines: d.lines.map((l) => (l.id === id ? { ...l, ...patch } : l)) }));

  const create = async () => {
    if (!draft.lines.length && !draft.packaging && !draft.addOns.length) {
      toast('Add at least one product first', 'warn');
      return;
    }
    if (!draft.client.name.trim() && !draft.client.phone.trim()) {
      setClientOpen(true);
      toast('Enter the client’s name or phone number', 'warn');
      requestAnimationFrame(() => document.getElementById('client-name')?.focus());
      return;
    }
    setSaving(true);
    try {
      p.onQuote(await saveQuote(draft, user, p.editing));
    } finally {
      setSaving(false);
    }
  };

  const budgetPct = draft.budget ? Math.min(100, (totals.afterDiscount / draft.budget) * 100) : 0;
  const c = draft.client;

  return (
    <>
      {p.editing && (
        <div className="banner info">
          Editing quote <b>{p.editing.number}</b>. Saving keeps the same quote number and records the edit.
          <span className="spacer" />
          <button className="btn small" onClick={p.onNew}>
            Start new instead
          </button>
        </div>
      )}

      {/* Client */}
      <section className="card">
        <div className="card-head">
          <h2>Client</h2>
          {!clientOpen && (c.name || c.phone) && <span className="muted small">{[c.name, c.company, c.phone].filter(Boolean).join(' · ')}</span>}
          <button className="btn ghost small" onClick={() => setClientOpen(!clientOpen)}>
            {clientOpen ? 'Hide' : 'Edit'}
          </button>
        </div>
        {clientOpen && (
          <div className="grid grid-2 stack-sm">
            {(
              [
                ['name', 'Client name', 'text'],
                ['phone', 'Phone', 'tel'],
                ['company', 'Company', 'text'],
                ['email', 'Email', 'email'],
              ] as const
            ).map(([k, label, type]) => (
              <label className="field" key={k}>
                {label}
                <input
                  id={`client-${k}`}
                  type={type}
                  value={c[k]}
                  onChange={(e) => p.setDraft({ ...draft, client: { ...c, [k]: e.target.value } })}
                />
              </label>
            ))}
            <label className="field">
              Address
              <textarea rows={2} value={c.address} onChange={(e) => p.setDraft({ ...draft, client: { ...c, address: e.target.value } })} />
            </label>
            <label className="field">
              Other details
              <textarea rows={2} value={c.notes} onChange={(e) => p.setDraft({ ...draft, client: { ...c, notes: e.target.value } })} />
            </label>
            <p className="tiny muted" style={{ margin: 0 }}>
              Client name or phone is required. Everything else is optional.
            </p>
          </div>
        )}
      </section>

      {/* Products */}
      <section className="card">
        <div className="card-head">
          <h2>Products</h2>
          <button className="btn small" onClick={() => setShowAs(true)}>
            Advanced settings
          </button>
        </div>
        <ProductEntry catalog={p.catalog} onAdd={addLine} onNewProduct={(n) => setNewProduct(n)} />
        <div className="lines">
          {draft.lines.length === 0 && <div className="empty">No products yet. Type a quantity, press Enter, then type a product name.</div>}
          {draft.lines.map((l) => {
            const sku = skuById.get(l.skuId);
            const flag = extremes.highest.has(l.id) ? 'highest' : extremes.lowest.has(l.id) ? 'lowest' : '';
            return (
              <div key={l.id} className={`line ${sku?.unapproved ? 'unapproved' : ''}`}>
                <div className="qty">
                  <NumberInput
                    value={l.qty}
                    integer
                    min={1}
                    aria-label={`Quantity of ${l.name}`}
                    onChange={(v) => v && setLine(l.id, { qty: v })}
                  />
                </div>
                <div className="name">
                  <div className="title">
                    {skuLabel(l.name, l.weightG)}{' '}
                    {sku?.unapproved && <span className="badge unapproved">unapproved</span>}
                    {l.customPrice != null && <span className="badge custom">custom price</span>}
                    {!sku && <span className="badge pending">removed from list</span>}
                  </div>
                  <div className="sub">
                    <span className={`price-tag unit-inline num ${flag}`}>
                      {flag && <span className="flag">{flag === 'highest' ? '▲' : '▼'}</span>}
                      {formatInr(unitPrice(l))} each
                    </span>
                    <button className="btn ghost small" style={{ padding: '0 4px', marginLeft: -4 }} onClick={() => setPriceEdit(l)}>
                      Edit price
                    </button>
                  </div>
                </div>
                <div className="unit num">
                  <span className={`price-tag ${flag}`} title={flag ? `${flag} unit price` : undefined}>
                    {flag && <span className="flag">{flag === 'highest' ? '▲' : '▼'}</span>}
                    {formatInr(unitPrice(l))}
                  </span>
                  {l.customPrice != null && <div className="tiny muted">MRP {formatInr(l.mrp)}</div>}
                </div>
                <div className="total num">{formatInr(unitPrice(l) * l.qty)}</div>
                <button className="btn ghost icon danger" aria-label={`Remove ${l.name}`} onClick={() => update((d) => ({ ...d, lines: d.lines.filter((x) => x.id !== l.id) }))}>
                  ✕
                </button>
              </div>
            );
          })}
        </div>
        {draft.lines.length > 1 && (
          <p className="tiny muted" style={{ margin: '8px 0 0' }}>
            <span className="price-tag highest">▲</span> highest unit price · <span className="price-tag lowest">▼</span> lowest unit price
          </p>
        )}
      </section>

      {/* Packaging & add-ons */}
      <section className="card">
        <div className="card-head">
          <h2>Packaging</h2>
        </div>
        <PackagingPicker draft={draft} options={p.packaging} update={update} />

        <div className="card-head" style={{ marginTop: 18, marginBottom: 4 }}>
          <h2>Add-ons</h2>
          <button
            className="btn small"
            onClick={() => update((d) => ({ ...d, addOns: [...d.addOns, { id: uid('a-'), name: '', price: 0 }] }))}
          >
            + Add-on
          </button>
        </div>
        {draft.addOns.length === 0 && <p className="tiny muted" style={{ margin: 0 }}>e.g. Branding on box — ₹70</p>}
        {draft.addOns.map((a) => (
          <div className="addon-row" key={a.id}>
            <input
              type="text"
              placeholder="Add-on name"
              value={a.name}
              autoFocus={!a.name}
              onChange={(e) => p.setDraft({ ...draft, addOns: draft.addOns.map((x) => (x.id === a.id ? { ...x, name: e.target.value } : x)) })}
            />
            <NumberInput
              value={a.price || null}
              min={0}
              placeholder="₹"
              aria-label="Add-on price"
              onChange={(v) => update((d) => ({ ...d, addOns: d.addOns.map((x) => (x.id === a.id ? { ...x, price: v ?? 0 } : x)) }))}
            />
            <button className="btn ghost icon danger" aria-label="Remove add-on" onClick={() => update((d) => ({ ...d, addOns: d.addOns.filter((x) => x.id !== a.id) }))}>
              ✕
            </button>
          </div>
        ))}
        {draft.addOns.length > 0 && (
          <p className="tiny muted" style={{ margin: '8px 0 0' }}>
            {draft.settings.addOnsDiscounted ? 'Add-ons are discounted.' : 'Add-ons are not discounted.'} Change this in Advanced settings.
          </p>
        )}
      </section>

      {/* Pricing */}
      <section className="card">
        <div className="card-head">
          <h2>Pricing</h2>
        </div>
        <div className="grid grid-4">
          <label className="field">
            Discount %
            <NumberInput
              value={draft.discountPct || null}
              min={0}
              max={maxDiscount}
              placeholder="0"
              onChange={(v) => {
                if ((v ?? 0) >= maxDiscount && maxDiscount < 100) toast(`Your maximum discount is ${maxDiscount}%`);
                return update((d) => ({ ...d, discountPct: v ?? 0 }));
              }}
            />
            <span className="tiny muted">Max {maxDiscount}%</span>
          </label>
          <label className="field">
            Shipping per hamper
            <NumberInput value={draft.shipping || null} min={0} placeholder="₹0" onChange={(v) => update((d) => ({ ...d, shipping: v ?? 0 }))} />
            <span className="tiny muted">{draft.shipping > 0 ? `${formatInr(shippingWithGst(draft.shipping))} with 5% GST` : '+5% GST added'}</span>
          </label>
          <label className="field">
            Number of hampers
            <NumberInput value={draft.hampers} integer min={1} onChange={(v) => update((d) => ({ ...d, hampers: v ?? 1 }))} />
          </label>
          <label className="field">
            Budget per hamper
            <NumberInput value={draft.budget} min={0} placeholder="None" onChange={(v) => update((d) => ({ ...d, budget: v || null }))} />
            <span className="tiny muted">{draft.settings.mandatoryBudget ? 'Mandatory' : 'After discount'}</span>
          </label>
        </div>

        <table className="table" style={{ marginTop: 14 }}>
          <tbody>
            <Row label="Products" value={totals.products} />
            {draft.packaging && <Row label="Packaging" value={totals.packaging} />}
            {draft.addOns.length > 0 && <Row label={`Add-ons${draft.settings.addOnsDiscounted ? '' : ' (not discounted)'}`} value={totals.addOns} />}
            {totals.discountAmount > 0 && <Row label={`Discount (${draft.discountPct}%)`} value={-totals.discountAmount} />}
            <Row label="After discount" value={totals.afterDiscount} strong />
            {draft.settings.excludeGst && <Row label={`Excluding GST (${draft.settings.gstRate}%)`} value={totals.beforeShipping} />}
            {draft.shipping > 0 && <Row label="Shipping incl. 5% GST" value={totals.shipping} />}
            <Row label="Per hamper" value={totals.perHamper} strong />
            {totals.hampers > 1 && <Row label={`Total for ${totals.hampers} hampers`} value={totals.grandTotal} strong />}
          </tbody>
        </table>
        <p className="tiny muted" style={{ margin: '8px 0 0' }}>The discount is for your reference only and never appears on the quote.</p>
      </section>

      <div className="row" style={{ marginTop: 14, justifyContent: 'flex-end' }}>
        <button className="btn ghost danger" onClick={p.onNew}>
          Clear
        </button>
      </div>

      {/* Sticky summary */}
      <div className="summary">
        <div className="summary-inner">
          <div className="figures">
            <div className="fig big">
              <span className="label">Per hamper</span>
              <span className="value num">{formatInr(totals.perHamper)}</span>
            </div>
            {totals.hampers > 1 && (
              <div className="fig">
                <span className="label">× {totals.hampers} total</span>
                <span className="value num">{formatInr(totals.grandTotal)}</span>
              </div>
            )}
            {draft.budget != null && draft.budget > 0 && (
              <div className="fig">
                <span className="label">Budget {formatInr(draft.budget)}</span>
                <span className={`small num ${totals.overBudget ? 'over-text' : ''}`}>
                  {totals.overBudget ? `Over by ${formatInr(-totals.budgetLeft!)}` : `${formatInr(totals.budgetLeft!)} left`}
                </span>
                <div className={`budget-bar ${totals.overBudget ? 'over' : ''}`}>
                  <div style={{ width: `${budgetPct}%` }} />
                </div>
              </div>
            )}
          </div>
          <button className="btn primary" onClick={create} disabled={saving}>
            {p.editing ? 'Save & share' : 'Create quote'}
          </button>
        </div>
      </div>

      {showAs && (
        <AdvancedSettings
          draft={draft}
          defaultGstRate={p.defaultGstRate}
          onClose={() => setShowAs(false)}
          onSettings={(patch) => update((d) => ({ ...d, settings: { ...d.settings, ...patch } }))}
          onApplyQty={(qty) => {
            if (update((d) => ({ ...d, lines: d.lines.map((l) => ({ ...l, qty })) }))) toast(`Quantity set to ${qty} for all items`);
          }}
        />
      )}
      {newProduct != null && (
        <NewProductModal
          initialName={newProduct}
          catalog={p.catalog}
          user={user}
          onClose={() => setNewProduct(null)}
          onCreated={(sku, qty) => {
            setNewProduct(null);
            addLine({ id: uid('l-'), skuId: sku.id, name: sku.name, weightG: sku.weightG, qty, mrp: sku.mrp, customPrice: null });
          }}
        />
      )}
      {priceEdit && (
        <PriceEditModal
          line={priceEdit}
          sku={skuById.get(priceEdit.skuId) ?? null}
          user={user}
          onClose={() => setPriceEdit(null)}
          onCustom={(price) => {
            setLine(priceEdit.id, { customPrice: price });
            setPriceEdit(null);
          }}
          onListPrice={async (mrp) => {
            const sku = skuById.get(priceEdit.skuId);
            if (!sku) return;
            await enqueue({ type: 'changePrice', id: uid('op-'), at: new Date().toISOString(), skuId: sku.id, mrp });
            setPriceEdit(null);
            toast(user.permissions.editCatalog ? 'List price updated' : 'Price updated — waiting for admin approval');
          }}
        />
      )}
    </>
  );
}

function Row({ label, value, strong }: { label: string; value: number; strong?: boolean }) {
  return (
    <tr>
      <td className={strong ? '' : 'muted'} style={{ fontWeight: strong ? 600 : 400 }}>
        {label}
      </td>
      <td className="right num" style={{ fontWeight: strong ? 600 : 400 }}>
        {value < 0 ? `− ${formatInr(-value)}` : formatInr(value)}
      </td>
    </tr>
  );
}

function PackagingPicker(props: {
  draft: QuoteDraft;
  options: PackagingOption[];
  update: (fn: (d: QuoteDraft) => QuoteDraft) => boolean;
}) {
  const pk = props.draft.packaging;
  const mode = !pk ? 'none' : pk.packagingId ?? 'custom';
  return (
    <div className="grid grid-2 stack-sm">
      <label className="field">
        Option
        <select
          value={mode}
          onChange={(e) => {
            const v = e.target.value;
            props.update((d) => {
              if (v === 'none') return { ...d, packaging: null };
              if (v === 'custom') return { ...d, packaging: { packagingId: null, name: 'Packaging', price: d.packaging?.price ?? 0 } };
              const o = props.options.find((x) => x.id === v)!;
              return { ...d, packaging: { packagingId: o.id, name: o.name, price: o.price } };
            });
          }}
        >
          <option value="none">No packaging</option>
          {props.options.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name} · {formatInr(o.price)}
            </option>
          ))}
          <option value="custom">Other — enter a price</option>
        </select>
      </label>
      {pk && pk.packagingId == null && (
        <div className="grid grid-2">
          <label className="field">
            Name on quote
            <input
              type="text"
              value={pk.name}
              onChange={(e) => props.update((d) => ({ ...d, packaging: { ...pk, name: e.target.value } }))}
            />
          </label>
          <label className="field">
            Price
            <NumberInput value={pk.price || null} min={0} placeholder="₹" onChange={(v) => props.update((d) => ({ ...d, packaging: { ...pk, price: v ?? 0 } }))} />
          </label>
        </div>
      )}
    </div>
  );
}

function NewProductModal(props: {
  initialName: string;
  catalog: Sku[];
  user: User;
  onClose: () => void;
  onCreated: (sku: Sku, qty: number) => void;
}) {
  const [name, setName] = useState(props.initialName);
  const [weight, setWeight] = useState<number | null>(null);
  const [mrp, setMrp] = useState<number | null>(null);
  const [qty, setQty] = useState<number | null>(1);
  const [error, setError] = useState('');
  const privileged = props.user.permissions.editCatalog;

  const submit = async () => {
    const n = name.trim();
    if (!n) return setError('Enter a product name');
    if (!(mrp && mrp > 0)) return setError('Enter the MRP');
    const w = weight ?? 0;
    if (props.catalog.some((s) => s.name.toLowerCase() === n.toLowerCase() && s.weightG === w)) {
      return setError(`${skuLabel(n, w)} is already in the list`);
    }
    const sku: Sku = { id: uid('p-').slice(0, 14), name: n, weightG: w, mrp, category: '', unapproved: !privileged, pendingMaster: true };
    await enqueue({ type: 'addProduct', id: uid('op-'), at: new Date().toISOString(), skuId: sku.id, name: n, weightG: w, mrp, category: '' });
    props.onCreated(sku, qty ?? 1);
  };

  return (
    <Modal title="New product" onClose={props.onClose}>
      <form
        className="grid"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <label className="field">
          Name
          <input type="text" value={name} autoFocus onChange={(e) => setName(e.target.value)} />
        </label>
        <div className="grid grid-3">
          <label className="field">
            Weight (g)
            <NumberInput value={weight} integer min={0} placeholder="e.g. 100" onChange={setWeight} />
          </label>
          <label className="field">
            MRP (incl. GST)
            <NumberInput value={mrp} min={0} placeholder="₹" onChange={setMrp} />
          </label>
          <label className="field">
            Qty
            <NumberInput value={qty} integer min={1} onChange={setQty} />
          </label>
        </div>
        <p className="tiny muted" style={{ margin: 0 }}>
          {privileged
            ? 'Shows as approved right away. It’s added to the master sheet once approved in Review.'
            : 'Everyone will see it marked “unapproved” until an admin approves it.'}
        </p>
        {error && <p className="error-text" style={{ margin: 0 }}>{error}</p>}
        <div className="actions">
          <button type="button" className="btn" onClick={props.onClose}>
            Cancel
          </button>
          <button type="submit" className="btn primary">
            Add product
          </button>
        </div>
      </form>
    </Modal>
  );
}

function PriceEditModal(props: {
  line: ProductLine;
  sku: Sku | null;
  user: User;
  onClose: () => void;
  onCustom: (price: number | null) => void;
  onListPrice: (mrp: number) => void;
}) {
  const [mode, setMode] = useState<'custom' | 'list'>(props.line.customPrice != null || !props.sku ? 'custom' : 'list');
  const [value, setValue] = useState<number | null>(props.line.customPrice ?? props.line.mrp);
  const privileged = props.user.permissions.editCatalog;
  return (
    <Modal title={`Price · ${skuLabel(props.line.name, props.line.weightG) || props.line.name}`} onClose={props.onClose}>
      <div className="seg" style={{ marginBottom: 12 }}>
        <button className={mode === 'list' ? 'on' : ''} disabled={!props.sku} onClick={() => setMode('list')}>
          List price (everyone)
        </button>
        <button className={mode === 'custom' ? 'on' : ''} onClick={() => setMode('custom')}>
          This quote only
        </button>
      </div>
      <label className="field">
        {mode === 'list' ? 'New MRP (incl. GST)' : 'Custom price'}
        <NumberInput value={value} min={0} autoFocus onChange={setValue} />
      </label>
      <p className="tiny muted">
        {mode === 'list'
          ? privileged
            ? `Current MRP ${formatInr(props.line.mrp)}. Applies to everyone now; written to the master sheet once approved.`
            : `Current MRP ${formatInr(props.line.mrp)}. Everyone will see the new price marked “unapproved” until an admin approves it.`
          : `MRP ${formatInr(props.line.mrp)}${props.line.weightG ? ` for ${formatWeight(props.line.weightG)}` : ''}. Custom prices are logged for admins.`}
      </p>
      <div className="actions">
        {mode === 'custom' && props.line.customPrice != null && (
          <button className="btn ghost" onClick={() => props.onCustom(null)}>
            Use MRP
          </button>
        )}
        <button className="btn" onClick={props.onClose}>
          Cancel
        </button>
        <button
          className="btn primary"
          disabled={!(value && value > 0)}
          onClick={() => value && (mode === 'list' ? props.onListPrice(value) : props.onCustom(value))}
        >
          Save
        </button>
      </div>
    </Modal>
  );
}
