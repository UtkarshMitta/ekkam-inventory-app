import type { ClientDetails, QuoteDraft, QuoteSettings } from './types';

export const DEFAULT_GST_RATE = 5;

export const defaultSettings = (gstRate = DEFAULT_GST_RATE): QuoteSettings => ({
  mandatoryBudget: false,
  discountPackaging: true,
  discountAddOns: true,
  gstRate,
  excludeGst: false,
  plusShippingTag: false,
  showPrices: true,
  priceVisible: { products: true, packaging: true, addOns: true, shipping: true },
  showUnitPrice: true,
  showLineTotal: true,
  priceMode: 'discounted',
  sectionVisible: { products: true, packaging: true, addOns: true, shipping: true },
  showHamperQty: true,
  showSetPrices: true,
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
  packaging: [],
  addOns: [],
  discountPct: 0,
  shipping: 0,
  hampers: 1,
  budget: null,
  settings: defaultSettings(gstRate),
  client: emptyClient(),
  sets: [],
});

/**
 * Brings a draft or quote saved by an older version of the app up to date
 * (single packaging item, add-ons without quantities, one add-on discount switch).
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function normalizeDraft<T extends QuoteDraft>(raw: T | any): T {
  const d = { ...raw };
  const old = (d.settings ?? {}) as Record<string, unknown>;
  const base = defaultSettings(typeof old.gstRate === 'number' ? old.gstRate : DEFAULT_GST_RATE);
  d.settings = {
    ...base,
    ...old,
    discountAddOns: old.discountAddOns ?? old.addOnsDiscounted ?? true,
    discountPackaging: old.discountPackaging ?? true,
    priceVisible: { ...base.priceVisible, ...(old.priceVisible as object) },
    sectionVisible: { ...base.sectionVisible, ...(old.sectionVisible as object), products: true },
  };
  delete (d.settings as Record<string, unknown>).addOnsDiscounted;
  const pk = d.packaging;
  d.packaging = Array.isArray(pk) ? pk.map((p) => ({ qty: 1, id: uid('pk-'), ...p })) : pk ? [{ id: uid('pk-'), qty: 1, ...pk }] : [];
  d.addOns = (d.addOns ?? []).map((a: object) => ({ qty: 1, ...a }));
  d.lines = d.lines ?? [];
  d.sets = d.sets ?? [];
  d.client = { ...emptyClient(), ...d.client };
  return d as T;
}

export const uid = (prefix = '') =>
  prefix +
  (typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2) + Date.now().toString(36));

export const formatWeight = (g: number) =>
  !g ? '' : g >= 1000 && g % 1000 === 0 ? `${g / 1000}kg` : `${g}g`;

export const skuLabel = (name: string, weightG: number) =>
  [name, formatWeight(weightG)].filter(Boolean).join(' ');
