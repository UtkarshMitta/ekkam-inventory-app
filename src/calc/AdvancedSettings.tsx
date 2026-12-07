import { useState } from 'react';
import type { QuoteDraft, QuoteSettings, Section } from '../lib/types';
import { NumberInput, Sheet, Switch } from '../ui/ui';
import { DEFAULT_GST_RATE } from '../lib/defaults';

const PRICE_SECTIONS: [Section, string][] = [
  ['products', 'Products'],
  ['packaging', 'Packaging'],
  ['addOns', 'Add-ons'],
  ['shipping', 'Shipping charges'],
];
// Products always appear on the quote.
const HIDEABLE: [Section, string][] = PRICE_SECTIONS.filter(([k]) => k !== 'products');

export function AdvancedSettings(props: {
  draft: QuoteDraft;
  defaultGstRate: number;
  onSettings: (patch: Partial<QuoteSettings>) => void;
  onApplyQty: (qty: number) => void;
  onClose: () => void;
}) {
  const s = props.draft.settings;
  const [bulkQty, setBulkQty] = useState<number | null>(null);
  const set = props.onSettings;
  const defaultGst = props.defaultGstRate || DEFAULT_GST_RATE;
  const allOn = (v: boolean) => ({ products: v, packaging: v, addOns: v, shipping: v });

  return (
    <Sheet title="Advanced settings" onClose={props.onClose}>
      <div className="group">
        <h3>Budget</h3>
        <Switch
          label="Mandatory budget"
          hint={props.draft.budget ? 'The total after discount can’t go over the budget.' : 'Set a budget on the calculator first.'}
          checked={s.mandatoryBudget}
          onChange={(v) => set({ mandatoryBudget: v })}
        />
      </div>

      <div className="group">
        <h3>Quantity for every item</h3>
        <div className="row" style={{ padding: '8px 0' }}>
          <div style={{ width: 90 }}>
            <NumberInput value={bulkQty} integer min={1} placeholder="Qty" onChange={setBulkQty} aria-label="Quantity for all items" />
          </div>
          <button className="btn" disabled={!bulkQty || !props.draft.lines.length} onClick={() => bulkQty && props.onApplyQty(bulkQty)}>
            Apply to all {props.draft.lines.length} products
          </button>
        </div>
      </div>

      <div className="group">
        <h3>GST & shipping</h3>
        <Switch
          label="Exclude GST (+ GST)"
          hint="Takes GST out of the price and quotes it as “₹1,500 + GST”."
          checked={s.excludeGst}
          onChange={(v) => set({ excludeGst: v })}
        />
        <div className="switch" style={{ cursor: 'default' }}>
          <span className="text">
            GST rate
            <span className="hint">Used when GST is excluded. Resets to {defaultGst}% for each new quote.</span>
          </span>
          <div style={{ width: 80 }} className="row">
            <NumberInput value={s.gstRate} min={0} max={28} onChange={(v) => set({ gstRate: v ?? 0 })} aria-label="GST rate" />
          </div>
          <span>%</span>
        </div>
        <Switch
          label="“+ shipping” tag"
          hint="When no shipping is entered, quotes the price as “₹1,000 + shipping”."
          checked={s.plusShippingTag}
          onChange={(v) => set({ plusShippingTag: v })}
        />
      </div>

      <div className="group">
        <h3>Prices on the quote</h3>
        <p className="tiny muted" style={{ margin: '2px 0 4px' }}>
          The total is always shown.
        </p>
        <Switch
          label="Item prices"
          hint="Turns every item price below on or off together."
          checked={s.showPrices}
          onChange={(v) => set({ showPrices: v, priceVisible: allOn(v) })}
        />
        {PRICE_SECTIONS.map(([k, label]) => (
          <Switch
            key={k}
            label={`${label} prices`}
            checked={s.showPrices && s.priceVisible[k]}
            onChange={(v) => {
              const priceVisible = { ...s.priceVisible, [k]: v };
              set({ priceVisible, showPrices: Object.values(priceVisible).some(Boolean) });
            }}
          />
        ))}
        <Switch label="Price of one item (rate)" hint="A column with each item’s single price." checked={s.showUnitPrice} onChange={(v) => set({ showUnitPrice: v })} />
        <Switch label="Item total (rate × qty)" hint="A column on the right with each item’s total." checked={s.showLineTotal} onChange={(v) => set({ showLineTotal: v })} />
        <div className="switch" style={{ cursor: 'default' }}>
          <span className="text">
            Item prices shown at
            <span className="hint">The discount % itself is never shown.</span>
          </span>
          <div className="seg">
            <button className={s.priceMode === 'mrp' ? 'on' : ''} onClick={() => set({ priceMode: 'mrp' })}>
              MRP
            </button>
            <button className={s.priceMode === 'discounted' ? 'on' : ''} onClick={() => set({ priceMode: 'discounted' })}>
              Discounted
            </button>
          </div>
        </div>
        <Switch label="Set prices" hint="Each set’s price per hamper and set total." checked={s.showSetPrices} onChange={(v) => set({ showSetPrices: v })} />
      </div>

      <div className="group">
        <h3>Sections on the quote</h3>
        <p className="tiny muted" style={{ margin: '2px 0 4px' }}>
          Products are always shown. Hidden sections still count in the total.
        </p>
        {HIDEABLE.map(([k, label]) => (
          <Switch key={k} label={label} checked={s.sectionVisible[k]} onChange={(v) => set({ sectionVisible: { ...s.sectionVisible, [k]: v } })} />
        ))}
        <Switch label="Number of hampers" hint="Shown only when there’s more than one hamper." checked={s.showHamperQty} onChange={(v) => set({ showHamperQty: v })} />
        <Switch label="Quotation date" hint="History always records the date." checked={s.showDate} onChange={(v) => set({ showDate: v })} />
      </div>
    </Sheet>
  );
}
