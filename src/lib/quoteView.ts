import { calculate, formatInr, gstFactor, shippingWithGst, unitPrice } from './pricing';
import { skuLabel } from './defaults';
import type { QuoteDraft, Section } from './types';

/** What the client sees. Built once and rendered as HTML preview, PDF and WhatsApp text. */
export interface QuoteView {
  number: string;
  date: string | null;
  preparedBy: string;
  client: { label: string; value: string }[];
  sections: ViewSection[];
  totals: { label: string; value: string }[];
  footer: string;
  companyLine: string;
}

export interface ViewSection {
  key: Section;
  title: string;
  rows: { label: string; qty: number | null; amount: string | null }[];
}

export interface QuoteMeta {
  number: string;
  createdAt: Date;
  preparedBy: string;
  footer?: string;
  companyLine?: string;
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
export function priceSuffix(d: QuoteDraft): string {
  const parts: string[] = [];
  if (d.settings.excludeGst) parts.push('GST');
  if (d.settings.plusShippingTag && !(d.shipping > 0)) parts.push('shipping');
  return parts.length ? ` + ${parts.join(' and ')}` : '';
}

export function buildQuoteView(d: QuoteDraft, meta: QuoteMeta): QuoteView {
  const s = d.settings;
  const t = calculate(d);
  const discount = 1 - Math.min(100, Math.max(0, d.discountPct)) / 100;
  // Line prices follow the same basis as the totals: ex-GST when "Exclude GST" is on.
  const gst = s.excludeGst ? gstFactor(s.gstRate) : 1;
  const useDiscount = s.priceMode === 'discounted';

  const price = (section: Section, amount: number) =>
    s.showPrices && s.priceVisible[section] ? formatInr(amount) : null;

  const sections: ViewSection[] = [];
  const add = (section: ViewSection) => {
    if (s.sectionVisible[section.key] && section.rows.length) sections.push(section);
  };

  add({
    key: 'products',
    title: TITLES.products,
    rows: d.lines.map((l) => ({
      label: skuLabel(l.name, l.weightG),
      // Quantities appear only where they're above 1.
      qty: l.qty > 1 ? l.qty : null,
      amount: price('products', (unitPrice(l) * l.qty * (useDiscount ? discount : 1)) / gst),
    })),
  });

  if (d.packaging) {
    add({
      key: 'packaging',
      title: TITLES.packaging,
      rows: [
        {
          label: d.packaging.name || 'Packaging',
          qty: null,
          amount: price('packaging', (d.packaging.price * (useDiscount ? discount : 1)) / gst),
        },
      ],
    });
  }

  const addOnFactor = useDiscount && s.addOnsDiscounted ? discount : 1;
  add({
    key: 'addOns',
    title: TITLES.addOns,
    rows: d.addOns.map((a) => ({
      label: a.name || 'Add-on',
      qty: null,
      amount: price('addOns', (a.price * addOnFactor) / gst),
    })),
  });

  if (d.shipping > 0) {
    add({
      key: 'shipping',
      title: TITLES.shipping,
      rows: [
        {
          label: 'Shipping charges (incl. GST)',
          qty: null,
          amount: price('shipping', shippingWithGst(d.shipping)),
        },
      ],
    });
  }

  const suffix = priceSuffix(d);
  const totals: QuoteView['totals'] = [];
  if (s.showPrices) {
    if (t.hampers > 1) {
      totals.push({ label: 'Price per hamper', value: formatInr(t.perHamper) + suffix });
      if (s.showHamperQty) totals.push({ label: 'Number of hampers', value: String(t.hampers) });
      totals.push({ label: 'Total', value: formatInr(t.grandTotal) + suffix });
    } else {
      totals.push({ label: 'Total', value: formatInr(t.perHamper) + suffix });
    }
  } else if (t.hampers > 1 && s.showHamperQty) {
    totals.push({ label: 'Number of hampers', value: String(t.hampers) });
  }

  const c = d.client;
  const client = [
    { label: 'Client', value: c.name },
    { label: 'Company', value: c.company },
    { label: 'Phone', value: c.phone },
    { label: 'Email', value: c.email },
    { label: 'Address', value: c.address },
    { label: 'Notes', value: c.notes },
  ].filter((r) => r.value.trim());

  return {
    number: meta.number,
    date: s.showDate ? formatDate(meta.createdAt) : null,
    preparedBy: meta.preparedBy,
    client,
    sections,
    totals,
    footer: meta.footer ?? '',
    companyLine: meta.companyLine ?? '',
  };
}

/** WhatsApp-formatted text (*bold* works in WhatsApp). */
export function quoteToWhatsApp(v: QuoteView): string {
  const out: string[] = ['*Ekkam — Quotation*'];
  if (v.date) out.push(`Date: ${v.date}`);
  for (const c of v.client) out.push(`${c.label}: ${c.value}`);
  out.push(`Prepared by: ${v.preparedBy}`);
  for (const s of v.sections) {
    out.push('', `*${s.title}*`);
    for (const r of s.rows) {
      const qty = r.qty ? ` × ${r.qty}` : '';
      out.push(`• ${r.label}${qty}${r.amount ? ` — ${r.amount}` : ''}`);
    }
  }
  if (v.totals.length) {
    out.push('');
    for (const t of v.totals) out.push(`*${t.label}: ${t.value}*`);
  }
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
