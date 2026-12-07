import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ProductEntry } from './ProductEntry';
import { AdvancedSettings } from './AdvancedSettings';
import {
  calculate,
  calculateHamper,
  discountForTarget,
  formatInr,
  hasContents,
  makeSet,
  priceExtremes,
  quoteTotal,
  round2,
  setTotal,
  shippingWithGst,
  unitPrice,
  violatesMandatoryBudget,
} from '../lib/pricing';
import { formatWeight, skuLabel, uid } from '../lib/defaults';
import type { ClientDetails, HamperContents, PackagingOption, ProductLine, Quote, QuoteDraft, Sku, User } from '../lib/types';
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
  const [newProduct, setNewProduct] = useState<{ name: string; qty: number } | null>(null);
  const [priceEdit, setPriceEdit] = useState<ProductLine | null>(null);
  const [makingSet, setMakingSet] = useState(false);
  const [clientOpen, setClientOpen] = useState(true);
  const [saving, setSaving] = useState(false);
  const draftRef = useRef(draft);
  draftRef.current = draft;

  const totals = useMemo(() => calculate(draft), [draft]);
  const extremes = useMemo(() => priceExtremes(draft.lines), [draft.lines]);
  const skuById = useMemo(() => new Map(p.catalog.map((s) => [s.id, s])), [p.catalog]);
  const maxDiscount = user.permissions.maxDiscount;
  const s = draft.settings;

  /** All edits go through here so the budget rules apply. */
  const update = useCallback(
    (fn: (d: QuoteDraft) => QuoteDraft) => {
      const prev = draftRef.current;
      const next = fn(prev);
      if (violatesMandatoryBudget(prev, next)) {
        toast(`Over budget: ${formatInr(calculate(next).afterDiscount)} is more than ${formatInr(next.budget!)}`, 'warn');
        return false;
      }
      const before = calculate(prev);
      const after = calculate(next);
      if (after.overBudget && !before.overBudget) toast(`Over budget by ${formatInr(-(after.budgetLeft ?? 0))}`, 'warn');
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
    if (!hasContents(draft) && !draft.sets.length) {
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
  const total = quoteTotal(draft);
  const current = hasContents(draft);

  return (
    <>
      {p.editing && (
        <div className="banner info">
          <span>
            Editing quote <b>{p.editing.number}</b>. Saving keeps the same quote number and records the edit.
          </span>
          <span className="spacer" />
          <button className="btn small" onClick={p.onNew}>
            Start new instead
          </button>
        </div>
      )}

      <ClientCard client={draft.client} open={clientOpen} onToggle={() => setClientOpen(!clientOpen)} onChange={(client) => p.setDraft({ ...draft, client })} />

      {draft.sets.length > 0 && (
        <section className="card">
          <div className="card-head">
            <h2>Sets in this quote</h2>
            <span className="muted small">Prices fixed</span>
          </div>
          {draft.sets.map((set) => (
            <div key={set.id} className="list-item" style={{ alignItems: 'flex-start' }}>
              <div className="main">
                <input
                  type="text"
                  className="set-name"
                  value={set.name}
                  aria-label="Set name"
                  onChange={(e) => p.setDraft({ ...draft, sets: draft.sets.map((x) => (x.id === set.id ? { ...x, name: e.target.value } : x)) })}
                />
                <div className="tiny muted" style={{ marginTop: 2 }}>
                  {[...set.lines.map((l) => `${l.qty > 1 ? l.qty + '× ' : ''}${skuLabel(l.name, l.weightG)}`), ...set.packaging.map((x) => x.name), ...set.addOns.map((x) => x.name)].join(', ')}
                </div>
                <div className="small" style={{ marginTop: 4 }}>
                  <b>{formatInr(set.perHamper)}</b> per hamper
                </div>
              </div>
              <div style={{ width: 84 }}>
                <label className="field">
                  Hampers
                  <NumberInput
                    value={set.hampers}
                    integer
                    min={1}
                    onChange={(v) =>
                      p.setDraft({
                        ...draft,
                        sets: draft.sets.map((x) => (x.id === set.id ? { ...x, hampers: v ?? 1, total: setTotal(x.perHamper, v ?? 1) } : x)),
                      })
                    }
                  />
                </label>
              </div>
              <div className="right" style={{ minWidth: 80 }}>
                <div className="tiny muted">Total</div>
                <div className="num" style={{ fontWeight: 600 }}>
                  {formatInr(set.total)}
                </div>
              </div>
              <button
                className="btn ghost icon danger"
                aria-label={`Remove set ${set.name}`}
                onClick={() => p.setDraft({ ...draft, sets: draft.sets.filter((x) => x.id !== set.id) })}
              >
                ✕
              </button>
            </div>
          ))}
        </section>
      )}

      {/* Products */}
      <section className="card">
        <div className="card-head">
          <h2>{draft.sets.length ? 'Next hamper' : 'Products'}</h2>
          <button className="btn small" onClick={() => setShowAs(true)}>
            Advanced settings
          </button>
        </div>
        <ProductEntry catalog={p.catalog} onAdd={addLine} onNewProduct={(name, qty) => setNewProduct({ name, qty })} />
        <div className="lines">
          {draft.lines.length === 0 && <div className="empty">No products yet. Type a product name and press Enter.</div>}
          {draft.lines.map((l) => {
            const sku = skuById.get(l.skuId);
            const flag = extremes.highest.has(l.id) ? 'highest' : extremes.lowest.has(l.id) ? 'lowest' : '';
            return (
              <div key={l.id} className={`line ${sku?.unapproved ? 'unapproved' : ''}`}>
                <div className="qty">
                  <NumberInput value={l.qty} integer min={1} aria-label={`Quantity of ${l.name}`} onChange={(v) => v && setLine(l.id, { qty: v })} />
                </div>
                <div className="name">
                  <div className="title">
                    {skuLabel(l.name, l.weightG)} {sku?.unapproved && <span className="badge unapproved">unapproved</span>}
                    {l.customPrice != null && <span className="badge custom">price changed</span>}
                    {!sku && <span className="badge pending">removed from list</span>}
                  </div>
                  <div className="sub">
                    <button className={`price-btn num ${flag}`} onClick={() => setPriceEdit(l)} aria-label={`Change price of ${l.name}`}>
                      {formatInr(unitPrice(l))} each ✎
                    </button>
                    {l.customPrice != null && <span className="tiny muted"> MRP {formatInr(l.mrp)}</span>}
                  </div>
                </div>
                <div className="total num">{formatInr(unitPrice(l) * l.qty)}</div>
                <button className="btn ghost icon danger" aria-label={`Remove ${l.name}`} onClick={() => update((d) => ({ ...d, lines: d.lines.filter((x) => x.id !== l.id) }))}>
                  ✕
                </button>
              </div>
            );
          })}
        </div>
      </section>

      {/* Packaging */}
      <section className="card">
        <div className="card-head">
          <h2>Packaging</h2>
          <button
            className="btn small"
            onClick={() => update((d) => ({ ...d, packaging: [...d.packaging, { id: uid('pk-'), packagingId: p.packaging[0]?.id ?? null, name: p.packaging[0]?.name ?? '', price: p.packaging[0]?.price ?? 0, qty: 1 }] }))}
          >
            + Packaging
          </button>
        </div>
        {draft.packaging.length === 0 && <p className="tiny muted" style={{ margin: 0 }}>No packaging. Nothing about packaging appears on the quote.</p>}
        {draft.packaging.map((pk) => (
          <div className="item-row" key={pk.id}>
            <select
              aria-label="Packaging"
              value={pk.packagingId ?? 'custom'}
              onChange={(e) => {
                const o = p.packaging.find((x) => x.id === e.target.value);
                update((d) => ({
                  ...d,
                  packaging: d.packaging.map((x) => (x.id !== pk.id ? x : o ? { ...x, packagingId: o.id, name: o.name, price: o.price } : { ...x, packagingId: null, name: '' })),
                }));
              }}
            >
              {p.packaging.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name} · {formatInr(o.price)}
                </option>
              ))}
              <option value="custom">Other — type name and price</option>
            </select>
            {pk.packagingId == null ? (
              <>
                <input
                  type="text"
                  className="name-input"
                  placeholder="Name on quote"
                  value={pk.name}
                  onChange={(e) => p.setDraft({ ...draft, packaging: draft.packaging.map((x) => (x.id === pk.id ? { ...x, name: e.target.value } : x)) })}
                />
                <NumberInput
                  value={pk.price || null}
                  min={0}
                  placeholder="₹ price"
                  aria-label="Packaging price"
                  onChange={(v) => update((d) => ({ ...d, packaging: d.packaging.map((x) => (x.id === pk.id ? { ...x, price: v ?? 0 } : x)) }))}
                />
              </>
            ) : (
              <span className="muted small">{formatInr(pk.price)} each</span>
            )}
            <QtyField value={pk.qty} label="Packaging quantity" onChange={(v) => update((d) => ({ ...d, packaging: d.packaging.map((x) => (x.id === pk.id ? { ...x, qty: v } : x)) }))} />
            <button className="btn ghost icon danger" aria-label="Remove packaging" onClick={() => update((d) => ({ ...d, packaging: d.packaging.filter((x) => x.id !== pk.id) }))}>
              ✕
            </button>
          </div>
        ))}
      </section>

      {/* Add-ons */}
      <section className="card">
        <div className="card-head">
          <h2>Add-ons</h2>
          <button className="btn small" onClick={() => update((d) => ({ ...d, addOns: [...d.addOns, { id: uid('a-'), name: '', price: 0, qty: 1 }] }))}>
            + Add-on
          </button>
        </div>
        {draft.addOns.length === 0 && <p className="tiny muted" style={{ margin: 0 }}>e.g. Branding on box — ₹70. Add as many as you need.</p>}
        {draft.addOns.map((a) => (
          <div className="item-row" key={a.id}>
            <input
              type="text"
              className="name-input"
              placeholder="Add-on name"
              value={a.name}
              autoFocus={!a.name}
              onChange={(e) => p.setDraft({ ...draft, addOns: draft.addOns.map((x) => (x.id === a.id ? { ...x, name: e.target.value } : x)) })}
            />
            <NumberInput
              value={a.price || null}
              min={0}
              placeholder="₹ price"
              aria-label="Add-on price"
              onChange={(v) => update((d) => ({ ...d, addOns: d.addOns.map((x) => (x.id === a.id ? { ...x, price: v ?? 0 } : x)) }))}
            />
            <QtyField value={a.qty} label="Add-on quantity" onChange={(v) => update((d) => ({ ...d, addOns: d.addOns.map((x) => (x.id === a.id ? { ...x, qty: v } : x)) }))} />
            <button className="btn ghost icon danger" aria-label="Remove add-on" onClick={() => update((d) => ({ ...d, addOns: d.addOns.filter((x) => x.id !== a.id) }))}>
              ✕
            </button>
          </div>
        ))}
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
              value={draft.discountPct ? round2(draft.discountPct) : null}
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
          <TargetPrice draft={draft} maxDiscount={maxDiscount} onDiscount={(pct) => update((d) => ({ ...d, discountPct: pct }))} />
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
            <span className="tiny muted">{s.mandatoryBudget ? 'Mandatory' : 'After discount'}</span>
          </label>
        </div>

        <div className="discount-applies">
          <h3>Discount applies</h3>
          <div className="row" style={{ gap: 18 }}>
            <label className="check">
              <input type="checkbox" checked disabled />
              Products
            </label>
            <label className="check">
              <input type="checkbox" checked={s.discountPackaging} onChange={(e) => update((d) => ({ ...d, settings: { ...d.settings, discountPackaging: e.target.checked } }))} />
              Packaging
            </label>
            <label className="check">
              <input type="checkbox" checked={s.discountAddOns} onChange={(e) => update((d) => ({ ...d, settings: { ...d.settings, discountAddOns: e.target.checked } }))} />
              Add-ons
            </label>
          </div>
        </div>

        <table className="table" style={{ marginTop: 14 }}>
          <tbody>
            <Row label="Products" value={totals.products} />
            {draft.packaging.length > 0 && <Row label={`Packaging${s.discountPackaging ? '' : ' (no discount)'}`} value={totals.packaging} />}
            {draft.addOns.length > 0 && <Row label={`Add-ons${s.discountAddOns ? '' : ' (no discount)'}`} value={totals.addOns} />}
            {totals.discountAmount > 0 && <Row label={`Discount (${round2(draft.discountPct)}%)`} value={-totals.discountAmount} />}
            <Row label="After discount" value={totals.afterDiscount} strong />
            {s.excludeGst && <Row label={`Excluding GST (${s.gstRate}%)`} value={totals.beforeShipping} />}
            {draft.shipping > 0 && <Row label="Shipping incl. 5% GST" value={totals.shipping} />}
            <Row label="Per hamper" value={totals.perHamper} strong />
            {totals.hampers > 1 && <Row label={`Total for ${totals.hampers} hampers`} value={totals.grandTotal} strong />}
            {draft.sets.length > 0 && <Row label="Quote total (sets + this hamper)" value={total} strong />}
          </tbody>
        </table>
        <p className="tiny muted" style={{ margin: '8px 0 0' }}>The discount is for your reference only and never appears on the quote.</p>
      </section>

      <div className="row" style={{ marginTop: 14, justifyContent: 'space-between' }}>
        <button className="btn" disabled={!current} onClick={() => setMakingSet(true)} title="Fix this hamper’s price and set it aside, then build another">
          Make a set
        </button>
        <button className="btn ghost danger" onClick={p.onNew}>
          Clear
        </button>
      </div>
      <p className="tiny muted" style={{ margin: '6px 0 0' }}>
        Quoting several kinds of hamper? Make a set: its price is fixed and set aside, and you can build the next one.
      </p>

      {/* Sticky summary */}
      <div className="summary">
        <div className="summary-inner">
          <div className="figures">
            <div className="fig big">
              <span className="label">{draft.sets.length ? 'Quote total' : 'Per hamper'}</span>
              <span className="value num">{formatInr(draft.sets.length ? total : totals.perHamper)}</span>
            </div>
            {!draft.sets.length && totals.hampers > 1 && (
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
            if (update((d) => ({ ...d, lines: d.lines.map((l) => ({ ...l, qty })) }))) toast(`Quantity set to ${qty} for all products`);
          }}
        />
      )}
      {newProduct && (
        <NewProductModal
          initialName={newProduct.name}
          catalog={p.catalog}
          user={user}
          onClose={() => setNewProduct(null)}
          onCreated={(sku) => {
            const qty = newProduct.qty;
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
            setLine(priceEdit.id, { customPrice: null });
            setPriceEdit(null);
            toast(user.permissions.editCatalog ? 'List price updated' : 'Price updated — waiting for admin approval');
          }}
        />
      )}
      {makingSet && (
        <MakeSetModal
          draft={draft}
          onClose={() => setMakingSet(false)}
          onMake={(contents, name, keep) => {
            const set = makeSet(draft, contents, name, uid('set-'));
            const left = keep
              ? draft
              : {
                  ...draft,
                  lines: draft.lines.filter((l) => !contents.lines.some((x) => x.id === l.id)),
                  packaging: draft.packaging.filter((l) => !contents.packaging.some((x) => x.id === l.id)),
                  addOns: draft.addOns.filter((l) => !contents.addOns.some((x) => x.id === l.id)),
                  discountPct: 0,
                  hampers: 1,
                };
            p.setDraft({ ...left, sets: [...draft.sets, set] });
            setMakingSet(false);
            toast(`Set “${set.name}” made at ${formatInr(set.perHamper)} per hamper`);
          }}
        />
      )}
    </>
  );
}

function QtyField({ value, label, onChange }: { value: number; label: string; onChange: (v: number) => boolean | void }) {
  return (
    <div className="qty-field">
      <span className="tiny muted">×</span>
      <NumberInput value={value} integer min={1} aria-label={label} onChange={(v) => (v ? onChange(v) : undefined)} />
    </div>
  );
}

const OPTIONAL = <span className="optional">(optional)</span>;

type ContactsManager = { select: (props: string[], opts?: { multiple?: boolean }) => Promise<{ name?: string[]; tel?: string[] }[]> };

function ClientCard(props: { client: ClientDetails; open: boolean; onToggle: () => void; onChange: (c: ClientDetails) => void }) {
  const toast = useToast();
  const c = props.client;
  const set = (k: keyof ClientDetails, v: string) => props.onChange({ ...c, [k]: v });
  // The Contact Picker works in Chrome on Android; elsewhere the button is hidden.
  const contacts = (navigator as Navigator & { contacts?: ContactsManager }).contacts;
  const pickContact = async () => {
    try {
      const [picked] = await contacts!.select(['name', 'tel'], { multiple: false });
      if (!picked) return;
      props.onChange({ ...c, name: picked.name?.[0] ?? c.name, phone: picked.tel?.[0]?.replace(/\s+/g, ' ') ?? c.phone });
    } catch {
      toast('Couldn’t open your contacts', 'warn');
    }
  };
  return (
    <section className="card">
      <div className="card-head">
        <h2>Client</h2>
        {!props.open && (c.name || c.phone) && <span className="muted small">{[c.name, c.company, c.phone].filter(Boolean).join(' · ')}</span>}
        {contacts && (
          <button className="btn small" onClick={pickContact}>
            From contacts
          </button>
        )}
        <button className="btn ghost small" onClick={props.onToggle}>
          {props.open ? 'Hide' : 'Edit'}
        </button>
      </div>
      {props.open && (
        <div className="grid grid-2 stack-sm">
          <label className="field">
            Client name
            <input id="client-name" type="text" autoComplete="off" value={c.name} onChange={(e) => set('name', e.target.value)} />
          </label>
          <label className="field">
            Phone
            <input id="client-phone" type="tel" autoComplete="off" value={c.phone} onChange={(e) => set('phone', e.target.value)} />
          </label>
          <label className="field">
            <span>Company {OPTIONAL}</span>
            <input type="text" value={c.company} onChange={(e) => set('company', e.target.value)} />
          </label>
          <label className="field">
            <span>Email {OPTIONAL}</span>
            <input type="email" value={c.email} onChange={(e) => set('email', e.target.value)} />
          </label>
          <label className="field">
            <span>Address {OPTIONAL}</span>
            <textarea rows={2} value={c.address} onChange={(e) => set('address', e.target.value)} />
          </label>
          <label className="field">
            <span>Other details {OPTIONAL}</span>
            <textarea rows={2} value={c.notes} onChange={(e) => set('notes', e.target.value)} />
          </label>
          <p className="tiny muted" style={{ margin: 0 }}>
            Enter the client’s name or phone number (at least one).
          </p>
        </div>
      )}
    </section>
  );
}

/** Type the per-hamper price you want; the discount is worked out to match. */
function TargetPrice(props: { draft: QuoteDraft; maxDiscount: number; onDiscount: (pct: number) => boolean }) {
  const toast = useToast();
  const [value, setValue] = useState<number | null>(null);
  const apply = () => {
    if (!value) return;
    const pct = discountForTarget(props.draft, value);
    if (pct == null) {
      toast(`${formatInr(value)} is more than the full price — a discount can’t get there`, 'warn');
      return;
    }
    if (pct > props.maxDiscount + 1e-9) {
      toast(`That needs a ${round2(pct)}% discount — your maximum is ${props.maxDiscount}%`, 'warn');
      return;
    }
    if (props.onDiscount(pct)) {
      toast(`Discount set to ${round2(pct)}%`);
      setValue(null);
    }
  };
  return (
    <label className="field">
      Price you want
      <div className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
        <NumberInput
          value={value}
          min={0}
          placeholder={`₹${round2(calculate(props.draft).perHamper)}`}
          aria-label="Target price per hamper"
          onChange={setValue}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              apply();
            }
          }}
        />
        <button type="button" className="btn small" disabled={!value} onClick={apply}>
          Set
        </button>
      </div>
      <span className="tiny muted">Per hamper; sets the discount</span>
    </label>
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

function MakeSetModal(props: {
  draft: QuoteDraft;
  onClose: () => void;
  onMake: (contents: HamperContents, name: string, keep: boolean) => void;
}) {
  const d = props.draft;
  const [name, setName] = useState(`Set ${d.sets.length + 1}`);
  const [picked, setPicked] = useState(() => new Set([...d.lines, ...d.packaging, ...d.addOns].map((x) => x.id)));
  const [keep, setKeep] = useState(false);
  const toggle = (id: string) =>
    setPicked((p) => {
      const n = new Set(p);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const contents: HamperContents = {
    lines: d.lines.filter((l) => picked.has(l.id)),
    packaging: d.packaging.filter((l) => picked.has(l.id)),
    addOns: d.addOns.filter((l) => picked.has(l.id)),
    discountPct: d.discountPct,
    shipping: d.shipping,
    hampers: d.hampers,
  };
  const price = calculateHamper(contents, d.settings).perHamper;
  const group = (title: string, items: { id: string; label: string }[]) =>
    items.length > 0 && (
      <div style={{ marginTop: 10 }}>
        <h3 style={{ marginBottom: 4 }}>{title}</h3>
        {items.map((x) => (
          <label key={x.id} className="check" style={{ display: 'flex', padding: '3px 0' }}>
            <input type="checkbox" checked={picked.has(x.id)} onChange={() => toggle(x.id)} />
            {x.label}
          </label>
        ))}
      </div>
    );
  return (
    <Modal title="Make a set" onClose={props.onClose}>
      <label className="field">
        <span>Set name {OPTIONAL}</span>
        <input type="text" value={name} autoFocus onFocus={(e) => e.target.select()} onChange={(e) => setName(e.target.value)} />
      </label>
      <div style={{ maxHeight: '42vh', overflowY: 'auto', marginTop: 6 }}>
        {group('Products', d.lines.map((l) => ({ id: l.id, label: `${l.qty > 1 ? l.qty + ' × ' : ''}${skuLabel(l.name, l.weightG)}` })))}
        {group('Packaging', d.packaging.map((x) => ({ id: x.id, label: `${x.qty > 1 ? x.qty + ' × ' : ''}${x.name || 'Packaging'}` })))}
        {group('Add-ons', d.addOns.map((x) => ({ id: x.id, label: `${x.qty > 1 ? x.qty + ' × ' : ''}${x.name || 'Add-on'}` })))}
      </div>
      <label className="check" style={{ marginTop: 10 }}>
        <input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} />
        Keep these in the calculator too
      </label>
      <p className="small" style={{ marginBottom: 0 }}>
        {d.hampers} hamper{d.hampers > 1 ? 's' : ''} at <b>{formatInr(price)}</b> each, with today’s discount, shipping and GST settings. The price is then fixed.
      </p>
      <div className="actions">
        <button className="btn" onClick={props.onClose}>
          Cancel
        </button>
        <button className="btn primary" disabled={!contents.lines.length && !contents.packaging.length && !contents.addOns.length} onClick={() => props.onMake(contents, name.trim() || `Set ${d.sets.length + 1}`, keep)}>
          Make set
        </button>
      </div>
    </Modal>
  );
}

function NewProductModal(props: { initialName: string; catalog: Sku[]; user: User; onClose: () => void; onCreated: (sku: Sku) => void }) {
  const [name, setName] = useState(props.initialName);
  const [weight, setWeight] = useState<number | null>(null);
  const [mrp, setMrp] = useState<number | null>(null);
  const [error, setError] = useState('');
  const privileged = props.user.permissions.editCatalog;

  const submit = async () => {
    const n = name.trim();
    if (!n) return setError('Enter a product name');
    if (!(mrp && mrp > 0)) return setError('Enter the MRP');
    const w = weight ?? 0;
    if (props.catalog.some((s) => s.name.toLowerCase() === n.toLowerCase() && s.weightG === w)) return setError(`${skuLabel(n, w)} is already in the list`);
    const sku: Sku = { id: uid('p-').slice(0, 14), name: n, weightG: w, mrp, category: '', unapproved: !privileged, pendingMaster: true };
    await enqueue({ type: 'addProduct', id: uid('op-'), at: new Date().toISOString(), skuId: sku.id, name: n, weightG: w, mrp, category: '' });
    props.onCreated(sku);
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
        <div className="grid grid-2">
          <label className="field">
            <span>Weight (g) {OPTIONAL}</span>
            <NumberInput value={weight} integer min={0} placeholder="e.g. 100" onChange={setWeight} />
          </label>
          <label className="field">
            MRP (incl. GST)
            <NumberInput value={mrp} min={0} placeholder="₹" onChange={setMrp} />
          </label>
        </div>
        <p className="tiny muted" style={{ margin: 0 }}>
          Adds it to the product list and to this quote. It doesn’t change stock.{' '}
          {privileged ? 'It reaches the master sheet once approved in Admin.' : 'Everyone will see it marked “unapproved” until an admin approves it.'}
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
  // Most price changes are for the quote in hand, so that's the default.
  const [mode, setMode] = useState<'custom' | 'list'>('custom');
  const [value, setValue] = useState<number | null>(props.line.customPrice ?? props.line.mrp);
  const privileged = props.user.permissions.editCatalog;
  const save = () => value && value > 0 && (mode === 'list' ? props.onListPrice(value) : props.onCustom(value));
  return (
    <Modal title={`Price · ${skuLabel(props.line.name, props.line.weightG) || props.line.name}`} onClose={props.onClose}>
      <div className="seg" style={{ marginBottom: 12 }}>
        <button className={mode === 'custom' ? 'on' : ''} onClick={() => setMode('custom')}>
          This quote only
        </button>
        <button className={mode === 'list' ? 'on' : ''} disabled={!props.sku} onClick={() => setMode('list')}>
          Update list price
        </button>
      </div>
      <label className="field">
        {mode === 'list' ? 'New MRP (incl. GST)' : 'Price for this quote'}
        <NumberInput
          value={value}
          min={0}
          autoFocus
          onChange={setValue}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              save();
            }
          }}
        />
      </label>
      <p className="tiny muted">
        {mode === 'list'
          ? privileged
            ? `Current MRP ${formatInr(props.line.mrp)}. Applies to everyone now; written to the master sheet once approved.`
            : `Current MRP ${formatInr(props.line.mrp)}. Everyone will see the new price marked “unapproved” until an admin approves it.`
          : `MRP ${formatInr(props.line.mrp)}${props.line.weightG ? ` for ${formatWeight(props.line.weightG)}` : ''}. Logged for admins.`}
      </p>
      <div className="actions">
        {mode === 'custom' && props.line.customPrice != null && (
          <button className="btn ghost" onClick={() => props.onCustom(null)}>
            Back to MRP
          </button>
        )}
        <button className="btn" onClick={props.onClose}>
          Cancel
        </button>
        <button className="btn primary" disabled={!(value && value > 0)} onClick={save}>
          Save
        </button>
      </div>
    </Modal>
  );
}
