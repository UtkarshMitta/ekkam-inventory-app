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
  /** Can use the Sales segment. */
  sales: boolean;
  /** Can use the Inventory segment. */
  inventory: boolean;
  /** Warehouse IDs this user can make stock entries for. */
  warehouses: string[];
  /** Can view stock in every warehouse (shorthand kept for older sheets). */
  viewAllWarehouses: boolean;
  /** Warehouse IDs this user can view. Always includes the ones they make entries for. */
  viewWarehouses: string[];
  /** Can add and edit stock items (names, units, categories). */
  editStockItems: boolean;
  /** Can delete stock entries made by other people. */
  deleteOthersEntries: boolean;
}

// ---------- Inventory ----------

export type Unit = 'units' | 'kg' | 'g' | 'L' | 'ml';

export interface Warehouse {
  id: Id;
  name: string;
}

export interface StockItem {
  id: Id;
  name: string;
  /** Unit stock is counted in. */
  unit: Unit;
  category: string;
  /** Added or edited in the app and not yet approved into the master sheet. */
  pendingMaster: boolean;
  /** Added by someone without "edit stock items" rights: shown highlighted until approved. */
  unapproved: boolean;
  /** A Sales product listed in Inventory (edited from Sales, not here). */
  fromProduct: boolean;
}

/** A new stock item recorded with a stock-inward entry; created only when the entry is saved. */
export interface NewItemSpec {
  itemId: Id;
  name: string;
  unit: Unit;
  category: string;
}

/** Two or more items combined into one. Applied only once approved. */
export interface ItemMerge {
  id: Id;
  targetId: Id;
  targetName: string;
  sourceIds: Id[];
  sourceNames: string[];
  /** Name for the merged item, if it's not the kept item's current name. */
  newName?: string;
  at: string;
  by: Id;
  byName: string;
  status: 'pending' | 'approved' | 'rejected';
  reviewedBy: string;
  reviewedAt: string;
}

export interface RecipeInput {
  itemId: Id;
  qty: number;
  unit: Unit;
}

/** A fixed recipe: one batch makes `makes` of the output item from these inputs. */
export interface Recipe {
  outputItemId: Id;
  makes: number;
  inputs: RecipeInput[];
}

export interface EntryLine {
  itemId: Id;
  /** Name when the entry was made, so history reads correctly after renames. */
  itemName: string;
  qty: number;
  unit: Unit;
  /** qty converted to the item's own unit. */
  baseQty: number;
}

export type EntryType = 'inward' | 'manufacture' | 'outward' | 'transfer' | 'deletion';
export type OutwardType = 'sale' | 'expiry' | 'sampling' | 'other';

export interface StockEntry {
  id: Id;
  type: EntryType;
  /** When it was recorded. */
  at: string;
  /** Date of the entry (YYYY-MM-DD). */
  date: string;
  by: Id;
  byName: string;
  warehouseId: Id;
  /** Transfers only. */
  toWarehouseId: Id;
  /** Supplier/source (inward) or recipient (outward). */
  party: string;
  outwardType: OutwardType | '';
  /** Outward only (YYYY-MM-DD). */
  dispatchDate: string;
  /** Inward only: when the goods actually arrived (YYYY-MM-DD). The entry date is always the day it was recorded. */
  arrivalDate?: string;
  /** This entry corrects an earlier one, which is deleted when this is saved. */
  replaces?: Id;
  /** Items first recorded with this entry. */
  newItems?: NewItemSpec[];
  description: string;
  /** Items received, sent, moved, or produced (manufacture). */
  lines: EntryLine[];
  /** Manufacture only: raw materials and packaging used up. */
  inputs: EntryLine[];
  /** Deletion entries: the entry this cancels. */
  deletes: Id;
  /** Set on an entry that has been deleted: the deletion entry's ID. */
  deletedBy?: Id;
}

/** Stock on hand: warehouse → item → quantity (in the item's unit). */
export type StockLevels = Record<Id, Record<Id, number>>;

export interface ItemChange {
  id: Id;
  type: 'add' | 'edit';
  itemId: Id;
  name: string;
  unit: Unit;
  category: string;
  oldName: string;
  oldUnit: string;
  oldCategory: string;
  at: string;
  by: Id;
  byName: string;
  /** Made by someone with "edit stock items" rights. */
  privileged: boolean;
  status: 'pending' | 'approved' | 'rejected';
  reviewedBy: string;
  reviewedAt: string;
}

export interface User {
  id: Id;
  name: string;
  active: boolean;
  permissions: Permissions;
  /** Last time the app synced for this account (shown to account managers). */
  lastSeen?: string;
}

/** One line of admin history. */
export interface Activity {
  id: Id;
  at: string;
  segment: 'sales' | 'inventory' | 'accounts';
  by: Id;
  byName: string;
  action: string;
  details: string;
}

export interface ProductLine {
  id: Id;
  skuId: Id;
  name: string;
  weightG: number;
  qty: number;
  /** List price when the line was added (kept in step with the catalog while drafting). */
  mrp: number;
  /** Price for this quote only, set with "Edit price". */
  customPrice: number | null;
}

export interface PackagingLine {
  id: Id;
  /** null when the price was typed directly rather than picked from the sheet. */
  packagingId: Id | null;
  name: string;
  price: number;
  qty: number;
}

export interface AddOn {
  id: Id;
  name: string;
  price: number;
  qty: number;
}

export type Section = 'products' | 'packaging' | 'addOns' | 'shipping';
export type SectionFlags = Record<Section, boolean>;

/** Settings that change the price itself. Frozen into a set when it's made. */
export interface PricingRules {
  /** Discount applies to packaging too (default on). */
  discountPackaging: boolean;
  /** Discount applies to add-ons too (default on). */
  discountAddOns: boolean;
  /** GST % taken out of the price when excludeGst is on. */
  gstRate: number;
  excludeGst: boolean;
}

export interface QuoteSettings extends PricingRules {
  mandatoryBudget: boolean;
  /** Append "+ shipping" when no shipping charge is entered. */
  plusShippingTag: boolean;
  /** Master switch for item prices. Totals are always shown. */
  showPrices: boolean;
  priceVisible: SectionFlags;
  /** Show each item's single-unit price column. */
  showUnitPrice: boolean;
  /** Show each item's total (rate × qty) column. */
  showLineTotal: boolean;
  priceMode: 'mrp' | 'discounted';
  /** Products are always shown; the rest can be hidden. */
  sectionVisible: SectionFlags;
  showHamperQty: boolean;
  /** Show each set's own price and total. */
  showSetPrices: boolean;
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

/** What goes into one hamper and how it's priced. */
export interface HamperContents {
  lines: ProductLine[];
  packaging: PackagingLine[];
  addOns: AddOn[];
  /** Can be negative: a markup above MRP. */
  discountPct: number;
  hampers: number;
}

/** A hamper that's been finished and set aside, with its price fixed. */
export interface HamperSet extends HamperContents {
  id: Id;
  name: string;
  pricing: PricingRules;
  perHamper: number;
  total: number;
}

export interface QuoteDraft extends HamperContents {
  /** Shipping for the whole order, before its 5% GST. Added after the hamper totals, never inside a hamper's price. */
  shipping: number;
  /** Target per-hamper budget, compared after discount. null = none. */
  budget: number | null;
  settings: QuoteSettings;
  client: ClientDetails;
  sets: HamperSet[];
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

export type ChangeType = 'add' | 'price' | 'edit';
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
