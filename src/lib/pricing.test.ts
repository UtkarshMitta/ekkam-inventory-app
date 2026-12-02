import { describe, expect, it } from 'vitest';
import { calculate, priceExtremes, violatesMandatoryBudget } from './pricing';
import { buildQuoteView, priceSuffix, quoteToWhatsApp, whatsAppLink } from './quoteView';
import { emptyDraft } from './defaults';
import type { ProductLine, QuoteDraft } from './types';

const line = (id: string, mrp: number, qty = 1, customPrice: number | null = null): ProductLine => ({
  id,
  skuId: id,
  name: `Item ${id}`,
  weightG: 100,
  qty,
  mrp,
  customPrice,
});

const draft = (patch: Partial<QuoteDraft> = {}, settings: Partial<QuoteDraft['settings']> = {}): QuoteDraft => {
  const d = emptyDraft();
  return { ...d, ...patch, settings: { ...d.settings, ...settings } };
};

describe('calculate', () => {
  it('follows the spec order: sum, discount, shipping + 5% GST, then hampers', () => {
    const d = draft({
      lines: [line('a', 150, 2)],
      packaging: { packagingId: 'box', name: 'Box', price: 200 },
      addOns: [{ id: 'x', name: 'Branding on box', price: 70 }],
      discountPct: 20,
      shipping: 100,
      hampers: 50,
    });
    const t = calculate(d);
    expect(t.discountable).toBe(570);
    expect(t.afterDiscount).toBe(456);
    expect(t.shipping).toBe(105);
    expect(t.perHamper).toBe(561);
    expect(t.grandTotal).toBe(28050);
  });

  it('adds undiscounted add-ons after the discount', () => {
    const d = draft(
      { lines: [line('a', 1000)], addOns: [{ id: 'x', name: 'Branding', price: 100 }], discountPct: 10 },
      { addOnsDiscounted: false },
    );
    expect(calculate(d).afterDiscount).toBe(1000);
  });

  it('takes GST out of GST-inclusive prices rather than subtracting a percentage', () => {
    const d = draft({ lines: [line('a', 1575)] }, { excludeGst: true, gstRate: 5 });
    expect(calculate(d).perHamper).toBe(1500);
  });

  it('adds shipping after excluding GST, with its own 5% GST', () => {
    const d = draft({ lines: [line('a', 1575)], shipping: 100 }, { excludeGst: true });
    expect(calculate(d).perHamper).toBe(1605);
  });

  it('uses custom prices over MRP', () => {
    expect(calculate(draft({ lines: [line('a', 200, 3, 150)] })).products).toBe(450);
  });

  it('checks the budget after discount (spec example: 1200 at 25% off is 900, within 1000)', () => {
    const d = draft({ lines: [line('a', 1200)], discountPct: 25, budget: 1000 });
    const t = calculate(d);
    expect(t.afterDiscount).toBe(900);
    expect(t.overBudget).toBe(false);
    expect(t.budgetLeft).toBe(100);
    expect(calculate({ ...d, discountPct: 10 }).overBudget).toBe(true);
  });

  it('keeps per-hamper × hampers equal to the grand total after rounding', () => {
    const d = draft({ lines: [line('a', 999)], hampers: 7 }, { excludeGst: true, gstRate: 5 });
    const t = calculate(d);
    expect(t.perHamper).toBe(951.43);
    expect(t.grandTotal).toBe(6660.01);
  });
});

describe('mandatory budget', () => {
  const base = draft({ lines: [line('a', 900)], budget: 1000 }, { mandatoryBudget: true });

  it('refuses changes that push the total over budget', () => {
    expect(violatesMandatoryBudget(base, { ...base, lines: [...base.lines, line('b', 200)] })).toBe(true);
  });

  it('allows changes that stay within budget', () => {
    expect(violatesMandatoryBudget(base, { ...base, lines: [...base.lines, line('b', 100)] })).toBe(false);
  });

  it('allows reducing a total that is already over budget', () => {
    const over = { ...base, lines: [line('a', 1500)] };
    expect(violatesMandatoryBudget(over, { ...over, discountPct: 10 })).toBe(false);
  });

  it('does nothing when switched off', () => {
    const off = { ...base, settings: { ...base.settings, mandatoryBudget: false } };
    expect(violatesMandatoryBudget(off, { ...off, lines: [line('a', 5000)] })).toBe(false);
  });
});

describe('priceExtremes', () => {
  it('marks the highest and lowest unit price', () => {
    const { highest, lowest } = priceExtremes([line('a', 100), line('b', 300, 1), line('c', 50, 10)]);
    expect([...highest]).toEqual(['b']);
    expect([...lowest]).toEqual(['c']);
  });

  it('marks nothing when all prices match', () => {
    const { highest, lowest } = priceExtremes([line('a', 100), line('b', 100)]);
    expect(highest.size + lowest.size).toBe(0);
  });
});

describe('quote view', () => {
  const meta = { number: 'Q-1', createdAt: new Date('2026-12-02'), preparedBy: 'Asha' };

  it('builds price suffixes', () => {
    expect(priceSuffix(draft({}, { excludeGst: true }))).toBe(' + GST');
    expect(priceSuffix(draft({}, { plusShippingTag: true }))).toBe(' + shipping');
    expect(priceSuffix(draft({}, { excludeGst: true, plusShippingTag: true }))).toBe(' + GST and shipping');
    expect(priceSuffix(draft({ shipping: 50 }, { excludeGst: true, plusShippingTag: true }))).toBe(' + GST');
  });

  it('shows quantities only above 1, and omits packaging when none is chosen', () => {
    const v = buildQuoteView(draft({ lines: [line('a', 100), line('b', 50, 3)] }), meta);
    expect(v.sections.map((s) => s.key)).toEqual(['products']);
    expect(v.sections[0].rows.map((r) => r.qty)).toEqual([null, 3]);
  });

  it('never shows the discount percentage, and shows discounted or MRP prices by mode', () => {
    const d = draft({ lines: [line('a', 1000)], discountPct: 20 });
    const discounted = buildQuoteView(d, meta);
    expect(discounted.sections[0].rows[0].amount).toBe('₹800');
    const mrp = buildQuoteView({ ...d, settings: { ...d.settings, priceMode: 'mrp' } }, meta);
    expect(mrp.sections[0].rows[0].amount).toBe('₹1,000');
    expect(mrp.totals).toEqual([{ label: 'Total', value: '₹800' }]);
    expect(quoteToWhatsApp(discounted)).not.toMatch(/%/);
  });

  it('hides sections but keeps their cost in the total', () => {
    const d = draft(
      { lines: [line('a', 1000)], packaging: { packagingId: null, name: 'Box', price: 200 } },
      { sectionVisible: { products: true, packaging: false, addOns: true, shipping: true } },
    );
    const v = buildQuoteView(d, meta);
    expect(v.sections.map((s) => s.key)).toEqual(['products']);
    expect(v.totals[0].value).toBe('₹1,200');
  });

  it('hides all prices with the master switch', () => {
    const v = buildQuoteView(draft({ lines: [line('a', 1000)], hampers: 5 }, { showPrices: false }), meta);
    expect(v.sections[0].rows[0].amount).toBeNull();
    expect(v.totals).toEqual([{ label: 'Number of hampers', value: '5' }]);
  });

  it('shows per-hamper price and total for bulk orders, hamper count by toggle', () => {
    const d = draft({ lines: [line('a', 1000)], hampers: 10 });
    expect(buildQuoteView(d, meta).totals.map((t) => t.label)).toEqual([
      'Price per hamper',
      'Number of hampers',
      'Total',
    ]);
    const hidden = buildQuoteView({ ...d, settings: { ...d.settings, showHamperQty: false } }, meta);
    expect(hidden.totals.map((t) => t.label)).toEqual(['Price per hamper', 'Total']);
  });

  it('hides the date when switched off', () => {
    expect(buildQuoteView(draft({}, { showDate: false }), meta).date).toBeNull();
  });

  it('adds the Indian country code to WhatsApp links', () => {
    expect(whatsAppLink('hi', '98765 43210')).toBe('https://wa.me/919876543210?text=hi');
    expect(whatsAppLink('hi')).toBe('https://wa.me/?text=hi');
  });
});
