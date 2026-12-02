import type { ClientDetails, QuoteDraft, QuoteSettings } from './types';

export const DEFAULT_GST_RATE = 5;

export const defaultSettings = (gstRate = DEFAULT_GST_RATE): QuoteSettings => ({
  mandatoryBudget: false,
  addOnsDiscounted: true,
  gstRate,
  excludeGst: false,
  plusShippingTag: false,
  showPrices: true,
  priceVisible: { products: true, packaging: true, addOns: true, shipping: true },
  priceMode: 'discounted',
  sectionVisible: { products: true, packaging: true, addOns: true, shipping: true },
  showHamperQty: true,
  showDate: true,
});

export const emptyClient = (): ClientDetails => ({
  name: '',
  phone: '',
  company: '',
  address: '',
  email: '',
  notes: '',
});

export const emptyDraft = (gstRate = DEFAULT_GST_RATE): QuoteDraft => ({
  lines: [],
  packaging: null,
  addOns: [],
  discountPct: 0,
  shipping: 0,
  hampers: 1,
  budget: null,
  settings: defaultSettings(gstRate),
  client: emptyClient(),
});

export const uid = (prefix = '') =>
  prefix +
  (typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2) + Date.now().toString(36));

export const formatWeight = (g: number) =>
  !g ? '' : g >= 1000 && g % 1000 === 0 ? `${g / 1000}kg` : `${g}g`;

export const skuLabel = (name: string, weightG: number) =>
  [name, formatWeight(weightG)].filter(Boolean).join(' ');
