import type { QuoteDraft, ProductLine } from './types';

/** Shipping always carries 5% GST on top of the amount entered. */
export const SHIPPING_GST_RATE = 5;

export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export const unitPrice = (line: Pick<ProductLine, 'mrp' | 'customPrice'>) =>
  line.customPrice ?? line.mrp;

export const shippingWithGst = (shipping: number) => shipping * (1 + SHIPPING_GST_RATE / 100);

export interface Totals {
  products: number;
  packaging: number;
  addOns: number;
  /** Products + packaging (+ add-ons when they're discounted). */
  discountable: number;
  discountAmount: number;
  /** After discount, plus any undiscounted add-ons. GST-inclusive, before shipping. This is what the budget is checked against. */
  afterDiscount: number;
  /** afterDiscount with GST taken out when "Exclude GST" is on; otherwise the same. */
  beforeShipping: number;
  shipping: number;
  perHamper: number;
  hampers: number;
  grandTotal: number;
  overBudget: boolean;
  budgetLeft: number | null;
}

/**
 * Per-hamper and bulk totals, in the order the spec sets:
 * 1. products + packaging (+ add-ons if discounted)
 * 2. minus discount
 * 3. plus add-ons that aren't discounted
 * 4. take GST out if "Exclude GST" is on (MRP already includes GST)
 * 5. plus shipping with 5% GST
 * 6. times the number of hampers
 */
export function calculate(d: QuoteDraft): Totals {
  const s = d.settings;
  const products = d.lines.reduce((sum, l) => sum + unitPrice(l) * l.qty, 0);
  const packaging = d.packaging?.price ?? 0;
  const addOns = d.addOns.reduce((sum, a) => sum + a.price, 0);

  const discountable = products + packaging + (s.addOnsDiscounted ? addOns : 0);
  const discountAmount = (discountable * clampPct(d.discountPct)) / 100;
  const afterDiscount = discountable - discountAmount + (s.addOnsDiscounted ? 0 : addOns);
  const beforeShipping = s.excludeGst ? afterDiscount / gstFactor(s.gstRate) : afterDiscount;
  const shipping = shippingWithGst(d.shipping);
  // Round the per-hamper price first so "per hamper × hampers" always matches the total shown.
  const perHamper = round2(beforeShipping + shipping);
  const hampers = Math.max(1, Math.floor(d.hampers || 1));
  const grandTotal = round2(perHamper * hampers);

  const hasBudget = d.budget != null && d.budget > 0;
  return {
    products: round2(products),
    packaging: round2(packaging),
    addOns: round2(addOns),
    discountable: round2(discountable),
    discountAmount: round2(discountAmount),
    afterDiscount: round2(afterDiscount),
    beforeShipping: round2(beforeShipping),
    shipping: round2(shipping),
    perHamper,
    hampers,
    grandTotal,
    overBudget: hasBudget && round2(afterDiscount) > d.budget!,
    budgetLeft: hasBudget ? round2(d.budget! - afterDiscount) : null,
  };
}

export const gstFactor = (gstRate: number) => 1 + Math.max(0, gstRate) / 100;

export const clampPct = (p: number) => Math.min(100, Math.max(0, Number.isFinite(p) ? p : 0));

/** Which product lines to highlight: highest and lowest unit price. Nothing when all prices are equal. */
export function priceExtremes(lines: ProductLine[]): { highest: Set<string>; lowest: Set<string> } {
  const highest = new Set<string>();
  const lowest = new Set<string>();
  if (lines.length < 2) return { highest, lowest };
  const prices = lines.map(unitPrice);
  const max = Math.max(...prices);
  const min = Math.min(...prices);
  if (max === min) return { highest, lowest };
  lines.forEach((l, i) => {
    if (prices[i] === max) highest.add(l.id);
    if (prices[i] === min) lowest.add(l.id);
  });
  return { highest, lowest };
}

/**
 * With "Mandatory budget" on, a change is refused if it pushes the post-discount
 * total over the budget. Changes that bring an over-budget total down are allowed.
 */
export function violatesMandatoryBudget(prev: QuoteDraft, next: QuoteDraft): boolean {
  if (!next.settings.mandatoryBudget || next.budget == null || next.budget <= 0) return false;
  const after = calculate(next).afterDiscount;
  if (after <= next.budget) return false;
  return after > calculate(prev).afterDiscount;
}

const inr = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2, minimumFractionDigits: 0 });
export const formatInr = (n: number) => `₹${inr.format(round2(n))}`;
