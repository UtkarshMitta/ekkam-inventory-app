import { useState } from 'react';
import type { QuoteDraft, QuoteSettings, Section } from '../lib/types';
import { NumberInput, Sheet, Switch } from '../ui/ui';
import { DEFAULT_GST_RATE } from '../lib/defaults';

const SECTIONS: [Section, string][] = [
  ['products', 'Products'],
  ['packaging', 'Packaging'],
  ['addOns', 'Add-ons'],
  ['shipping', 'Shipping charges'],
];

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

  return (
    <Sheet title="Advanced settings" onClose={props.onClose}>
      <div className="group">
        <h3>Budget</h3>
        <Switch
          label="Mandatory budget"
          hint={
            props.draft.budget
              ? 'The total after discount can’t go over the budget.'
              : 'Set a budget on the calculator first.'
          }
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
          <button
            className="btn"
            disabled={!bulkQty || !props.draft.lines.length}
            onClick={() => bulkQty && props.onApplyQty(bulkQty)}
          >
            Apply to all {props.draft.lines.length} items
          </button>
        </div>
      </div>

      <div className="group">
        <h3>Discount, GST & shipping</h3>
        <Switch
          label="Discount add-ons"
          hint={s.addOnsDiscounted ? 'Add-ons get the same discount as products.' : 'Add-ons are added at full price after the discount.'}
          checked={s.addOnsDiscounted}
          onChange={(v) => set({ addOnsDiscounted: v })}
        />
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
        <Switch label="Show prices" hint="Off hides every price, including totals." checked={s.showPrices} onChange={(v) => set({ showPrices: v })} />
        {SECTIONS.map(([k, label]) => (
          <Switch
            key={k}
            label={`${label} prices`}
            checked={s.priceVisible[k]}
            disabled={!s.showPrices}
            onChange={(v) => set({ priceVisible: { ...s.priceVisible, [k]: v } })}
          />
        ))}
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
      </div>

      <div className="group">
        <h3>Sections on the quote</h3>
        <p className="tiny muted" style={{ margin: '2px 0 4px' }}>
          Hidden sections still count in the total.
        </p>
        {SECTIONS.map(([k, label]) => (
          <Switch
            key={k}
            label={label}
            checked={s.sectionVisible[k]}
            onChange={(v) => set({ sectionVisible: { ...s.sectionVisible, [k]: v } })}
          />
        ))}
        <Switch
          label="Number of hampers"
          hint="Shown only when there’s more than one hamper."
          checked={s.showHamperQty}
          onChange={(v) => set({ showHamperQty: v })}
        />
        <Switch
          label="Quotation date"
          hint="History always records the date."
          checked={s.showDate}
          onChange={(v) => set({ showDate: v })}
        />
      </div>
    </Sheet>
  );
}
