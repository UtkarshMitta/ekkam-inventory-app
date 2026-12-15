import { calculateHamper, clampPct, formatInr, gstFactor, hasContents, itemsTotal, quoteTotal, shippingWithGst, unitPrice } from './pricing';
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
  const discount = 1 - clampPct(h.discountPct) / 100;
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
  return sections;
}

export function buildQuoteView(d: QuoteDraft, meta: QuoteMeta): QuoteView {
  const s = d.settings;
  const hampers: ViewHamper[] = [];
  const shipping = shippingWithGst(d.shipping);
  // Prices of hampers never include shipping; "+ shipping" only appears when none was entered.
  const suffixFor = (rules: PricingRules) => priceSuffix(s, rules, d.shipping);

  for (const set of d.sets) {
    const suffix = suffixFor(set.pricing);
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
    const suffix = suffixFor(s);
    const totals: ViewHamper['totals'] = [];
    if (d.sets.length) {
      // Items quoted alongside sets aren't a hamper of their own.
      if (t.hampers > 1) {
        totals.push({ label: 'Price each', value: formatInr(t.perHamper) + suffix });
        if (s.showHamperQty) totals.push({ label: 'Quantity', value: String(t.hampers) });
      }
      totals.push({ label: 'Subtotal', value: formatInr(t.grandTotal) + suffix });
    } else if (t.hampers > 1) {
      totals.push({ label: 'Price per hamper', value: formatInr(t.perHamper) + suffix });
      if (s.showHamperQty) totals.push({ label: 'Number of hampers', value: String(t.hampers) });
    }
    hampers.push({ title: d.sets.length ? 'Additional items' : null, sections: hamperSections(d, s, s), totals });
  }

  // Shipping is added once, after the hampers; the grand total is always shown.
  const anyExcl = d.sets.some((x) => x.pricing.excludeGst) || (current && s.excludeGst);
  const suffix = priceSuffix(s, { ...s, excludeGst: anyExcl }, d.shipping);
  const totals: QuoteView['totals'] = [];
  if (d.shipping > 0) {
    totals.push({ label: d.sets.length || calculateHamper(d, s).hampers > 1 ? 'Hampers total' : 'Hamper price', value: formatInr(itemsTotal(d)) + suffix });
    if (s.sectionVisible.shipping) totals.push({ label: 'Shipping (incl. 5% GST)', value: formatInr(shipping) });
  }
  totals.push({ label: d.sets.length ? 'Grand total' : 'Total', value: formatInr(quoteTotal(d)) + suffix });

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

/** Phone number as WhatsApp wants it: digits with country code. Indian 10-digit numbers get 91. */
export function whatsAppNumber(phone?: string): string {
  let digits = (phone ?? '').replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  if (digits.length === 10) digits = '91' + digits;
  return digits;
}

/** wa.me link: opens WhatsApp (whichever one the phone picks) at the client's chat. */
export function whatsAppLink(text: string, phone?: string): string {
  return `https://wa.me/${whatsAppNumber(phone)}?text=${encodeURIComponent(text)}`;
}

/**
 * Link that opens the client's chat in a specific app on Android: regular WhatsApp or WhatsApp Business.
 * Other phones and computers fall back to wa.me, where the phone chooses the app.
 */
export function whatsAppAppLink(app: 'whatsapp' | 'business', text: string, phone: string, android: boolean): string {
  if (!android) return whatsAppLink(text, phone);
  const pkg = app === 'business' ? 'com.whatsapp.w4b' : 'com.whatsapp';
  const fallback = encodeURIComponent(whatsAppLink(text, phone));
  return `intent://send/?phone=${whatsAppNumber(phone)}&text=${encodeURIComponent(text)}#Intent;scheme=whatsapp;package=${pkg};S.browser_fallback_url=${fallback};end`;
}
