import { describe, expect, it } from 'vitest';
import { calculate, discountForTarget, discountLimits, formatInr, makeSet, quoteTotal, violatesMandatoryBudget } from './pricing';
import { buildQuoteView, priceSuffix, quoteToWhatsApp, whatsAppAppLink, whatsAppLink } from './quoteView';
import { emptyDraft, normalizeDraft } from './defaults';
import type { AddOn, PackagingLine, ProductLine, QuoteDraft } from './types';

const line = (id: string, mrp: number, qty = 1, customPrice: number | null = null): ProductLine => ({
  id,
  skuId: id,
  name: `Item ${id}`,
  weightG: 100,
  qty,
  mrp,
  customPrice,
});
const pack = (price: number, qty = 1): PackagingLine => ({ id: 'pk' + price, packagingId: null, name: 'Box', price, qty });
const addOn = (price: number, qty = 1): AddOn => ({ id: 'a' + price, name: 'Branding', price, qty });

const draft = (patch: Partial<QuoteDraft> = {}, settings: Partial<QuoteDraft['settings']> = {}): QuoteDraft => {
  const d = emptyDraft();
  return { ...d, ...patch, settings: { ...d.settings, ...settings } };
};

describe('calculate', () => {
  it('prices a hamper without shipping; shipping (+5% GST) is added once after the hampers', () => {
    const d = draft({ lines: [line('a', 150, 2)], packaging: [pack(200)], addOns: [addOn(70)], discountPct: 20, shipping: 100, hampers: 50 });
    const t = calculate(d);
    expect(t.discountable).toBe(570);
    expect(t.afterDiscount).toBe(456);
    expect(t.perHamper).toBe(456);
    expect(t.grandTotal).toBe(22800);
    expect(quoteTotal(d)).toBe(22905);
  });

  it('treats a negative discount as a markup above MRP', () => {
    const t = calculate(draft({ lines: [line('a', 1000)], discountPct: -10 }));
    expect(t.discountAmount).toBe(-100);
    expect(t.perHamper).toBe(1100);
  });

  it('caps discounts for staff but not for admins', () => {
    expect(discountLimits({ maxDiscount: 10, approveMaster: false, manageUsers: false } as never)).toEqual({ min: -100, max: 10 });
    expect(discountLimits({ maxDiscount: 10, approveMaster: true, manageUsers: false } as never)).toEqual({ min: -100, max: 100 });
  });

  it('counts packaging and add-on quantities', () => {
    const t = calculate(draft({ packaging: [pack(100, 2), pack(50)], addOns: [addOn(70, 3)] }));
    expect(t.packaging).toBe(250);
    expect(t.addOns).toBe(210);
    expect(t.perHamper).toBe(460);
  });

  it('applies the discount to packaging and add-ons only when switched on', () => {
    const base = { lines: [line('a', 1000)], packaging: [pack(200)], addOns: [addOn(100)], discountPct: 10 };
    expect(calculate(draft(base)).afterDiscount).toBe(1170);
    expect(calculate(draft(base, { discountPackaging: false })).afterDiscount).toBe(1190);
    expect(calculate(draft(base, { discountAddOns: false })).afterDiscount).toBe(1180);
    expect(calculate(draft(base, { discountPackaging: false, discountAddOns: false })).afterDiscount).toBe(1200);
  });

  it('takes GST out of GST-inclusive prices rather than subtracting a percentage', () => {
    expect(calculate(draft({ lines: [line('a', 1575)] }, { excludeGst: true, gstRate: 5 })).perHamper).toBe(1500);
  });

  it('checks the budget after discount (spec example: 1200 at 25% off is 900, within 1000)', () => {
    const d = draft({ lines: [line('a', 1200)], discountPct: 25, budget: 1000 });
    expect(calculate(d)).toMatchObject({ afterDiscount: 900, overBudget: false, budgetLeft: 100 });
    expect(calculate({ ...d, discountPct: 10 }).overBudget).toBe(true);
  });

  it('keeps per-hamper × hampers equal to the grand total after rounding', () => {
    const t = calculate(draft({ lines: [line('a', 999)], hampers: 7 }, { excludeGst: true, gstRate: 5 }));
    expect(t.perHamper).toBe(951.43);
    expect(t.grandTotal).toBe(6660.01);
  });
});

describe('target price', () => {
  it('works out the discount that lands exactly on the target (₹1,515 → ₹1,500)', () => {
    const d = draft({ lines: [line('a', 1515)] });
    const pct = discountForTarget(d, 1500)!;
    expect(calculate({ ...d, discountPct: pct }).perHamper).toBe(1500);
  });

  it('accounts for GST exclusion and undiscounted add-ons, and ignores shipping', () => {
    const d = draft({ lines: [line('a', 2000)], addOns: [addOn(100)], shipping: 100 }, { excludeGst: true, discountAddOns: false });
    const pct = discountForTarget(d, 1800)!;
    expect(calculate({ ...d, discountPct: pct }).perHamper).toBe(1800);
  });

  it('works out a markup for targets above the full price', () => {
    const d = draft({ lines: [line('a', 1000)] });
    const pct = discountForTarget(d, 1200)!;
    expect(pct).toBe(-20);
    expect(calculate({ ...d, discountPct: pct }).perHamper).toBe(1200);
  });
});

describe('sets', () => {
  it('freezes a set’s price and adds it to the quote total', () => {
    const d = draft({ lines: [line('a', 500)], discountPct: 10, hampers: 4 });
    const set = makeSet(d, d, 'Diwali A', 's1');
    expect(set).toMatchObject({ perHamper: 450, total: 1800, name: 'Diwali A' });
    const next = { ...d, lines: [line('b', 300)], discountPct: 0, hampers: 2, sets: [set] };
    expect(quoteTotal(next)).toBe(1800 + 600);
    // Changing the calculator's settings doesn't touch the set.
    expect(quoteTotal({ ...next, settings: { ...next.settings, excludeGst: true } })).toBe(1800 + 571.42);
  });
});

describe('mandatory budget', () => {
  const base = draft({ lines: [line('a', 900)], budget: 1000 }, { mandatoryBudget: true });
  it('refuses changes that push the total over budget', () => {
    expect(violatesMandatoryBudget(base, { ...base, lines: [...base.lines, line('b', 200)] })).toBe(true);
  });
  it('allows changes that stay within budget or bring it down', () => {
    expect(violatesMandatoryBudget(base, { ...base, lines: [...base.lines, line('b', 100)] })).toBe(false);
    const over = { ...base, lines: [line('a', 1500)] };
    expect(violatesMandatoryBudget(over, { ...over, discountPct: 10 })).toBe(false);
  });
});

describe('quote view', () => {
  const meta = { number: 'Q-1', createdAt: new Date('2026-12-02'), preparedBy: 'Asha' };

  it('formats rupees with paise only when needed', () => {
    expect(formatInr(76.5)).toBe('₹76.50');
    expect(formatInr(20400)).toBe('₹20,400');
  });

  it('shows items quoted next to a set as "Additional items", and shipping after the hampers', () => {
    const d = draft({ lines: [line('a', 500)], hampers: 2 });
    const set = makeSet(d, d, 'Corporate', 's1');
    const v = buildQuoteView({ ...d, lines: [line('b', 200)], hampers: 1, shipping: 100, sets: [set] }, meta);
    expect(v.hampers.map((h) => h.title)).toEqual(['Corporate', 'Additional items']);
    expect(v.hampers[1].totals).toEqual([{ label: 'Subtotal', value: '₹200' }]);
    expect(v.totals).toEqual([
      { label: 'Hampers total', value: '₹1,200' },
      { label: 'Shipping (incl. 5% GST)', value: '₹105' },
      { label: 'Grand total', value: '₹1,305' },
    ]);
  });

  it('builds price suffixes', () => {
    const s = emptyDraft().settings;
    expect(priceSuffix(s, { ...s, excludeGst: true }, 0)).toBe(' + GST');
    expect(priceSuffix({ plusShippingTag: true }, s, 0)).toBe(' + shipping');
    expect(priceSuffix({ plusShippingTag: true }, { ...s, excludeGst: true }, 0)).toBe(' + GST and shipping');
    expect(priceSuffix({ plusShippingTag: true }, { ...s, excludeGst: true }, 50)).toBe(' + GST');
  });

  it('shows the price of one item and the line total in separate columns', () => {
    const v = buildQuoteView(draft({ lines: [line('a', 204, 100)], packaging: [pack(90)], discountPct: 15 }), meta);
    expect(v.hampers[0].sections[0].rows[0]).toEqual({ label: 'Item a 100g', qty: 100, rate: '₹173.40', amount: '₹17,340' });
    expect(v.columns).toEqual({ qty: true, rate: true, amount: true });
    expect(v.totals).toEqual([{ label: 'Total', value: '₹17,416.50' }]);
  });

  it('lets the unit price and line total columns be switched off', () => {
    const v = buildQuoteView(draft({ lines: [line('a', 100, 2)] }, { showLineTotal: false }), meta);
    expect(v.hampers[0].sections[0].rows[0]).toMatchObject({ rate: '₹100', amount: null });
  });

  it('never hides the total, even with all item prices off', () => {
    const v = buildQuoteView(draft({ lines: [line('a', 1000)], hampers: 5 }, { showPrices: false }), meta);
    expect(v.hampers[0].sections[0].rows[0]).toMatchObject({ rate: null, amount: null });
    expect(v.totals).toEqual([{ label: 'Total', value: '₹5,000' }]);
    expect(v.hampers[0].totals.map((t) => t.label)).toEqual(['Price per hamper', 'Number of hampers']);
  });

  it('never hides products, but can hide other sections while keeping their cost', () => {
    const d = draft(
      { lines: [line('a', 1000)], packaging: [pack(200)] },
      { sectionVisible: { products: false, packaging: false, addOns: true, shipping: true } },
    );
    const v = buildQuoteView(d, meta);
    expect(v.hampers[0].sections.map((s) => s.key)).toEqual(['products']);
    expect(v.totals[0].value).toBe('₹1,200');
  });

  it('never shows the discount percentage', () => {
    const v = buildQuoteView(draft({ lines: [line('a', 1000)], discountPct: 20 }), meta);
    expect(quoteToWhatsApp(v)).not.toMatch(/%/);
  });

  it('shows each set with its own price, then the grand total', () => {
    const d = draft({ lines: [line('a', 500)], hampers: 3 });
    const set = makeSet(d, d, 'Corporate', 's1');
    const v = buildQuoteView({ ...d, lines: [line('b', 200)], hampers: 1, sets: [set] }, meta);
    expect(v.hampers.map((h) => h.title)).toEqual(['Corporate', 'Additional items']);
    expect(v.hampers[0].totals).toEqual([
      { label: 'Price per hamper', value: '₹500' },
      { label: 'Number of hampers', value: '3' },
      { label: 'Set total', value: '₹1,500' },
    ]);
    expect(v.totals).toEqual([{ label: 'Grand total', value: '₹1,700' }]);
    const hidden = buildQuoteView({ ...d, lines: [], sets: [set], settings: { ...d.settings, showSetPrices: false } }, meta);
    expect(hidden.hampers[0].totals).toEqual([{ label: 'Number of hampers', value: '3' }]);
    expect(hidden.totals[0].value).toBe('₹1,500');
  });

  it('upgrades quotes saved by the previous version', () => {
    const old = { ...emptyDraft(), packaging: { packagingId: 'pk1', name: 'Jute bag', price: 90 }, addOns: [{ id: 'x', name: 'B', price: 70 }], settings: { addOnsDiscounted: false } };
    const d = normalizeDraft(old);
    expect(d.packaging).toMatchObject([{ name: 'Jute bag', price: 90, qty: 1 }]);
    expect(d.addOns[0].qty).toBe(1);
    expect(d.settings.discountAddOns).toBe(false);
    expect(d.sets).toEqual([]);
  });

  it('opens the client’s chat in WhatsApp or WhatsApp Business on Android', () => {
    expect(whatsAppAppLink('business', 'hi', '98765 43210', true)).toMatch(/^intent:\/\/send\/\?phone=919876543210&text=hi#Intent;scheme=whatsapp;package=com\.whatsapp\.w4b;/);
    expect(whatsAppAppLink('whatsapp', 'hi', '98765 43210', true)).toContain('package=com.whatsapp;');
    expect(whatsAppAppLink('business', 'hi', '98765 43210', false)).toBe('https://wa.me/919876543210?text=hi');
  });

  it('adds the Indian country code to WhatsApp links', () => {
    expect(whatsAppLink('hi', '98765 43210')).toBe('https://wa.me/919876543210?text=hi');
  });
});
