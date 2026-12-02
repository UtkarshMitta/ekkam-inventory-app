export type Id = string;

/** One sellable item: a product at one weight, e.g. "Roasted Dal Mix 100g". */
export interface Sku {
  id: Id;
  name: string;
  /** Grams. 0 when weight doesn't apply. */
  weightG: number;
  /** MRP, GST-inclusive. */
  mrp: number;
  category: string;
  /** A change by a non-privileged user is waiting for review. Shown highlighted to everyone. */
  unapproved: boolean;
  /** Some change to this item isn't written to the master sheet yet. */
  pendingMaster: boolean;
}

export interface PackagingOption {
  id: Id;
  name: string;
  price: number;
}

export interface Permissions {
  /** Highest discount % this user may give. */
  maxDiscount: number;
  /** Adds and price changes take effect as approved (still reviewed before the master sheet). */
  editCatalog: boolean;
  removeItems: boolean;
  viewCustomPrices: boolean;
  /** Can approve changes into the master sheet. */
  approveMaster: boolean;
  manageUsers: boolean;
  viewAllQuotes: boolean;
}

export interface User {
  id: Id;
  name: string;
  active: boolean;
  permissions: Permissions;
}

export interface ProductLine {
  id: Id;
  skuId: Id;
  name: string;
  weightG: number;
  qty: number;
  /** List price when the line was added (kept in step with the catalog while drafting). */
  mrp: number;
  /** Price for this quote only, set with the "custom price" checkbox. */
  customPrice: number | null;
}

export interface PackagingLine {
  /** null when the price was typed directly rather than picked from the sheet. */
  packagingId: Id | null;
  name: string;
  price: number;
}

export interface AddOn {
  id: Id;
  name: string;
  price: number;
}

export type Section = 'products' | 'packaging' | 'addOns' | 'shipping';
export type SectionFlags = Record<Section, boolean>;

export interface QuoteSettings {
  mandatoryBudget: boolean;
  /** true (default): add-ons are discounted along with products. */
  addOnsDiscounted: boolean;
  /** GST % taken out of the price when excludeGst is on. */
  gstRate: number;
  excludeGst: boolean;
  /** Append "+ shipping" when no shipping charge is entered. */
  plusShippingTag: boolean;
  showPrices: boolean;
  priceVisible: SectionFlags;
  priceMode: 'mrp' | 'discounted';
  sectionVisible: SectionFlags;
  showHamperQty: boolean;
  showDate: boolean;
}

export interface ClientDetails {
  name: string;
  phone: string;
  company: string;
  address: string;
  email: string;
  notes: string;
}

export interface QuoteDraft {
  lines: ProductLine[];
  packaging: PackagingLine | null;
  addOns: AddOn[];
  discountPct: number;
  /** Shipping per hamper, before its 5% GST. */
  shipping: number;
  hampers: number;
  /** Target per-hamper budget, compared after discount. null = none. */
  budget: number | null;
  settings: QuoteSettings;
  client: ClientDetails;
}

export interface QuoteEdit {
  at: string;
  by: Id;
  byName: string;
}

export interface Quote extends QuoteDraft {
  id: Id;
  number: string;
  createdAt: string;
  createdBy: Id;
  createdByName: string;
  updatedAt: string;
  edits: QuoteEdit[];
  perHamper: number;
  grandTotal: number;
}

export type ChangeType = 'add' | 'price';
export type ChangeStatus = 'pending' | 'approved' | 'rejected' | 'superseded' | 'withdrawn';

/** A catalog change waiting to be written to the master sheet. */
export interface CatalogChange {
  id: Id;
  type: ChangeType;
  skuId: Id;
  name: string;
  weightG: number;
  category: string;
  mrp: number;
  /** Price before the change (price changes only). */
  oldMrp: number;
  at: string;
  by: Id;
  byName: string;
  /** Made by someone with editCatalog permission, so it shows as approved in the app. */
  privileged: boolean;
  status: ChangeStatus;
  reviewedBy: string;
  reviewedAt: string;
}

export interface CustomPriceLog {
  id: Id;
  at: string;
  by: Id;
  byName: string;
  skuId: Id;
  name: string;
  weightG: number;
  mrp: number;
  customPrice: number;
  quoteNumber: string;
  client: string;
}

export interface AppSettings {
  gstRate: number;
  companyLine: string;
  quoteFooter: string;
}
