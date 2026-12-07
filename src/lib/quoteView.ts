import { calculateHamper, formatInr, gstFactor, hasContents, quoteTotal, shippingWithGst, unitPrice } from './pricing';
import { skuLabel } from './defaults';
import type { HamperContents, PricingRules, QuoteDraft, QuoteSettings, Section } from './types';

/** What the client sees. Built once and rendered as the preview, the PDF and WhatsApp text. */
export interface QuoteView {
  number: string;
  date: string | null;
  preparedBy: string;
  client: { label: string; value: string }[];
  /** Which price columns appear next to each item. */
  columns: { qty: boolean; rate: boolean; amount: boolean };
  /** One block per hamper type: each set, then whatever is still in the calculator. */
  hampers: ViewHamper[];
  /** Always shown. */
  totals: { label: string; value: string }[];
  footer: string;
}

export interface ViewHamper {
  /** Set name; null for a quote with a single unnamed hamper. */
  title: string | null;
  sections: ViewSection[];
  totals: { label: string; value: string }[];
}

export interface ViewSection {
  key: Section;
  title: string;
  rows: ViewRow[];
}

export interface ViewRow {
  label: string;
  /** Shown only when above 1. */
  qty: number | null;
  /** Price of one. */
  rate: string | null;
  /** rate × qty. */
  amount: string | null;
}

export interface QuoteMeta {
  number: string;
  createdAt: Date;
  preparedBy: string;
  footer?: string;
}

const TITLES: Record<Section, string> = {
  products: 'Products',
  packaging: 'Packaging',
  addOns: 'Add-ons',
  shipping: 'Shipping',
};

export const formatDate = (d: Date) =>
  d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

/** " + GST", " + shipping" or " + GST and shipping" after quoted prices. */
export function priceSuffix(settings: Pick<QuoteSettings, 'plusShippingTag'>, rules: PricingRules, shipping: number): string {
  const parts: string[] = [];
  if (rules.excludeGst) parts.push('GST');
  if (settings.plusShippingTag && !(shipping > 0)) parts.push('shipping');
  return parts.length ? ` + ${parts.join(' and ')}` : '';
}

function hamperSections(h: HamperContents, rules: PricingRules, s: QuoteSettings): ViewSection[] {
  const discount = 1 - Math.min(100, Math.max(0, h.discountPct)) / 100;
  // Item prices follow the same basis as the totals: ex-GST when "Exclude GST" is on.
  const gst = rules.excludeGst ? gstFactor(rules.gstRate) : 1;
  const discounted = s.priceMode === 'discounted';
  const factor = (applies: boolean) => (discounted && applies ? discount : 1) / gst;

  const row = (section: Section, label: string, qty: number, unit: number): ViewRow => {
    const show = s.showPrices && s.priceVisible[section];
    return {
      label,
      qty: qty > 1 ? qty : null,
      rate: show && s.showUnitPrice ? formatInr(unit) : null,
      amount: show && s.showLineTotal ? formatInr(unit * qty) : null,
    };
  };

  const sections: ViewSection[] = [];
  const add = (key: Section, rows: ViewRow[]) => {
    // Products always appear; other sections can be hidden (their cost still counts).
    if ((key === 'products' || s.sectionVisible[key]) && rows.length) sections.push({ key, title: TITLES[key], rows });
  };
  add('products', h.lines.map((l) => row('products', skuLabel(l.name, l.weightG), l.qty, unitPrice(l) * factor(true))));
  add('packaging', h.packaging.map((p) => row('packaging', p.name || 'Packaging', p.qty, p.price * factor(rules.discountPackaging))));
  add('addOns', h.addOns.map((a) => row('addOns', a.name || 'Add-on', a.qty, a.price * factor(rules.discountAddOns))));
  if (h.shipping > 0) add('shipping', [row('shipping', 'Shipping charges (incl. GST)', 1, shippingWithGst(h.shipping))]);
  return sections;
}

export function buildQuoteView(d: QuoteDraft, meta: QuoteMeta): QuoteView {
  const s = d.settings;
  const hampers: ViewHamper[] = [];

  for (const set of d.sets) {
    const suffix = priceSuffix(s, set.pricing, set.shipping);
    const totals: ViewHamper['totals'] = [];
    if (s.showSetPrices) {
      totals.push({ label: 'Price per hamper', value: formatInr(set.perHamper) + suffix });
      if (set.hampers > 1) {
        if (s.showHamperQty) totals.push({ label: 'Number of hampers', value: String(set.hampers) });
        totals.push({ label: 'Set total', value: formatInr(set.total) + suffix });
      }
    } else if (set.hampers > 1 && s.showHamperQty) {
      totals.push({ label: 'Number of hampers', value: String(set.hampers) });
    }
    hampers.push({ title: set.name || 'Set', sections: hamperSections(set, set.pricing, s), totals });
  }

  const current = hasContents(d);
  if (current) {
    const t = calculateHamper(d, s);
    const suffix = priceSuffix(s, s, d.shipping);
    const totals: ViewHamper['totals'] = [];
    const multi = d.sets.length > 0;
    if (multi || t.hampers > 1) totals.push({ label: 'Price per hamper', value: formatInr(t.perHamper) + suffix });
    if (t.hampers > 1 && s.showHamperQty) totals.push({ label: 'Number of hampers', value: String(t.hampers) });
    if (multi && t.hampers > 1) totals.push({ label: 'Total', value: formatInr(t.grandTotal) + suffix });
    hampers.push({ title: multi ? 'Hamper' : null, sections: hamperSections(d, s, s), totals });
  }

  // The grand total is always shown.
  const rules = d.sets.length ? [...d.sets.map((x) => x.pricing), ...(current ? [s] : [])] : [s];
  const allShipping = d.sets.length ? [...d.sets.map((x) => x.shipping), ...(current ? [d.shipping] : [])] : [d.shipping];
  const suffix = priceSuffix(s, { ...s, excludeGst: rules.some((r) => r.excludeGst) }, allShipping.some((x) => x > 0) ? 1 : 0);
  const grandLabel = d.sets.length ? 'Grand total' : 'Total';
  const totals = [{ label: grandLabel, value: formatInr(quoteTotal(d)) + suffix }];

  const rows = hampers.flatMap((h) => h.sections.flatMap((x) => x.rows));
  const c = d.client;
  return {
    number: meta.number,
    date: s.showDate ? formatDate(meta.createdAt) : null,
    preparedBy: meta.preparedBy,
    client: [
      { label: 'Client', value: c.name },
      { label: 'Company', value: c.company },
      { label: 'Phone', value: c.phone },
      { label: 'Email', value: c.email },
      { label: 'Address', value: c.address },
      { label: 'Notes', value: c.notes },
    ].filter((r) => r.value.trim()),
    columns: {
      qty: rows.some((r) => r.qty),
      rate: rows.some((r) => r.rate),
      amount: rows.some((r) => r.amount),
    },
    hampers,
    totals,
    footer: meta.footer ?? '',
  };
}

/** WhatsApp-formatted text (*bold* works in WhatsApp). */
export function quoteToWhatsApp(v: QuoteView): string {
  const out: string[] = ['*Ekkam — Quotation*'];
  if (v.date) out.push(`Date: ${v.date}`);
  for (const c of v.client) out.push(`${c.label}: ${c.value}`);
  out.push(`Prepared by: ${v.preparedBy}`);
  for (const h of v.hampers) {
    if (h.title) out.push('', `*━━ ${h.title} ━━*`);
    for (const s of h.sections) {
      out.push('', `*${s.title}*`);
      for (const r of s.rows) {
        const qty = r.qty ? ` × ${r.qty}` : '';
        const price = r.rate && r.amount && r.qty ? ` — ${r.rate} each, ${r.amount}` : r.rate ? ` — ${r.rate}` : r.amount ? ` — ${r.amount}` : '';
        out.push(`• ${r.label}${qty}${price}`);
      }
    }
    if (h.totals.length) {
      out.push('');
      for (const t of h.totals) out.push(`${t.label}: ${t.value}`);
    }
  }
  out.push('');
  for (const t of v.totals) out.push(`*${t.label}: ${t.value}*`);
  if (v.footer) out.push('', v.footer);
  return out.join('\n');
}

/** wa.me link. Indian 10-digit numbers get the 91 country code. */
export function whatsAppLink(text: string, phone?: string): string {
  let digits = (phone ?? '').replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  if (digits.length === 10) digits = '91' + digits;
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}
