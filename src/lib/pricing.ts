import type { HamperContents, HamperSet, Permissions, PricingRules, ProductLine, QuoteDraft } from './types';

/** Shipping always carries 5% GST on top of the amount entered. */
export const SHIPPING_GST_RATE = 5;

export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export const unitPrice = (line: Pick<ProductLine, 'mrp' | 'customPrice'>) => line.customPrice ?? line.mrp;

export const shippingWithGst = (shipping: number) => Math.max(0, shipping) * (1 + SHIPPING_GST_RATE / 100);

export const gstFactor = (gstRate: number) => 1 + Math.max(0, gstRate) / 100;

/** Discount % runs from -100 (double the price) to 100 (free). Negative means a markup above MRP. */
export const clampPct = (p: number) => Math.min(100, Math.max(-100, Number.isFinite(p) ? p : 0));

/** Admins can give any discount (or markup); everyone else is capped at their maximum. */
export const isAdmin = (p: Permissions) => p.approveMaster || p.manageUsers;
export const discountLimits = (p: Permissions) => (isAdmin(p) ? { min: -100, max: 100 } : { min: -100, max: p.maxDiscount });

const qtyOf = (x: { qty?: number }) => Math.max(0, x.qty ?? 1);

export interface Totals {
  products: number;
  packaging: number;
  addOns: number;
  /** Products, plus packaging and add-ons where the discount applies to them. */
  discountable: number;
  /** Negative when it's a markup. */
  discountAmount: number;
  /** After discount, plus anything the discount doesn't apply to. GST-inclusive. The budget is checked against this. */
  afterDiscount: number;
  /** Price of one hamper: afterDiscount, with GST taken out when "Exclude GST" is on. Never includes shipping. */
  perHamper: number;
  hampers: number;
  /** perHamper × hampers. */
  grandTotal: number;
  overBudget: boolean;
  budgetLeft: number | null;
}

/**
 * Price of a hamper:
 * 1. products (+ packaging and add-ons the discount applies to)
 * 2. minus discount (a negative discount adds a markup)
 * 3. plus packaging and add-ons the discount doesn't apply to
 * 4. take GST out if "Exclude GST" is on (MRP already includes GST)
 * 5. times the number of hampers
 * Shipping is not part of a hamper's price; it's added once to the whole quote (see quoteTotal).
 */
export function calculateHamper(h: HamperContents, rules: PricingRules, budget: number | null = null): Totals {
  const products = h.lines.reduce((sum, l) => sum + unitPrice(l) * l.qty, 0);
  const packaging = h.packaging.reduce((sum, p) => sum + p.price * qtyOf(p), 0);
  const addOns = h.addOns.reduce((sum, a) => sum + a.price * qtyOf(a), 0);

  const discountable = products + (rules.discountPackaging ? packaging : 0) + (rules.discountAddOns ? addOns : 0);
  const undiscounted = (rules.discountPackaging ? 0 : packaging) + (rules.discountAddOns ? 0 : addOns);
  const discountAmount = (discountable * clampPct(h.discountPct)) / 100;
  const afterDiscount = discountable - discountAmount + undiscounted;
  // Round the per-hamper price first so "per hamper × hampers" always matches the total shown.
  const perHamper = round2(rules.excludeGst ? afterDiscount / gstFactor(rules.gstRate) : afterDiscount);
  const hampers = Math.max(1, Math.floor(h.hampers || 1));
  const grandTotal = round2(perHamper * hampers);

  const hasBudget = budget != null && budget > 0;
  return {
    products: round2(products),
    packaging: round2(packaging),
    addOns: round2(addOns),
    discountable: round2(discountable),
    discountAmount: round2(discountAmount),
    afterDiscount: round2(afterDiscount),
    perHamper,
    hampers,
    grandTotal,
    overBudget: hasBudget && round2(afterDiscount) > budget!,
    budgetLeft: hasBudget ? round2(budget! - afterDiscount) : null,
  };
}

/** Totals for the hamper currently in the calculator (without shipping). */
export const calculate = (d: QuoteDraft): Totals => calculateHamper(d, d.settings, d.budget);

export const hasContents = (h: HamperContents) => h.lines.length + h.packaging.length + h.addOns.length > 0;

/** Every set plus whatever is still in the calculator, before shipping. */
export function itemsTotal(d: QuoteDraft): number {
  const current = hasContents(d) ? calculate(d).grandTotal : 0;
  return round2(d.sets.reduce((sum, s) => sum + s.total, 0) + current);
}

/** Total of the whole quote: all hampers and sets, then shipping (with its 5% GST) on top. */
export const quoteTotal = (d: QuoteDraft): number => round2(itemsTotal(d) + shippingWithGst(d.shipping));

/** Freezes part of the calculator into a set, keeping its price as it is now. */
export function makeSet(d: QuoteDraft, contents: HamperContents, name: string, id: string): HamperSet {
  const pricing = {
    discountPackaging: d.settings.discountPackaging,
    discountAddOns: d.settings.discountAddOns,
    gstRate: d.settings.gstRate,
    excludeGst: d.settings.excludeGst,
  };
  const t = calculateHamper(contents, pricing);
  return { ...structuredClone(contents), id, name, pricing, perHamper: t.perHamper, total: t.grandTotal };
}

/** Re-totals a set after its number of hampers changes. Its per-hamper price stays fixed. */
export const setTotal = (perHamper: number, hampers: number) => round2(perHamper * Math.max(1, Math.floor(hampers || 1)));

/**
 * The discount % that brings the per-hamper price to `target` (e.g. ₹1,515 → ₹1,500).
 * Negative when the target is above the full price (a markup). null when it can't be reached.
 */
export function discountForTarget(d: QuoteDraft, target: number): number | null {
  const zero = calculateHamper({ ...d, discountPct: 0 }, d.settings);
  if (!(target > 0) || zero.discountable <= 0) return null;
  const undiscounted = zero.afterDiscount - zero.discountable;
  const afterDiscount = d.settings.excludeGst ? target * gstFactor(d.settings.gstRate) : target;
  const pct = (1 - (afterDiscount - undiscounted) / zero.discountable) * 100;
  if (pct < -100 || pct > 100) return null;
  // Four decimals is enough to land on the exact rupee amount.
  let best = Math.round(pct * 10000) / 10000;
  for (const step of [0, 0.0001, -0.0001, 0.0002, -0.0002]) {
    const p = Math.round((pct + step) * 10000) / 10000;
    if (calculateHamper({ ...d, discountPct: p }, d.settings).perHamper === round2(target)) {
      best = p;
      break;
    }
  }
  return best;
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

/** Which product lines to tint: highest and lowest unit price. Nothing when all prices are equal. */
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

const inrWhole = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
const inrPaise = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** ₹1,500 for whole rupees, ₹76.50 otherwise. */
export const formatInr = (n: number) => {
  const r = round2(n);
  return `${r < 0 ? '−' : ''}₹${Number.isInteger(r) ? inrWhole.format(Math.abs(r)) : inrPaise.format(Math.abs(r))}`;
};
