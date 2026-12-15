import type {
  Activity,
  AppSettings,
  CatalogChange,
  CustomPriceLog,
  ItemChange,
  ItemMerge,
  PackagingOption,
  Permissions,
  Quote,
  Recipe,
  Sku,
  StockEntry,
  StockItem,
  StockLevels,
  Unit,
  User,
  Warehouse,
} from '../lib/types';

/** Changes made in the app. Queued while offline and sent in order when back online. */
export type Op =
  | { type: 'addProduct'; id: string; at: string; skuId: string; name: string; weightG: number; mrp: number; category: string }
  | { type: 'changePrice'; id: string; at: string; skuId: string; mrp: number }
  | { type: 'removeProduct'; id: string; at: string; skuId: string }
  | {
      type: 'logCustomPrice';
      id: string;
      at: string;
      entry: Pick<CustomPriceLog, 'skuId' | 'name' | 'weightG' | 'mrp' | 'customPrice' | 'quoteNumber' | 'client'>;
    }
  | { type: 'saveQuote'; id: string; at: string; quote: Quote }
  | { type: 'reviewChange'; id: string; at: string; changeId: string; decision: 'approve' | 'reject' }
  | { type: 'editProduct'; id: string; at: string; skuId: string; name: string; weightG: number; mrp: number; category: string }
  | { type: 'editChange'; id: string; at: string; changeId: string; name: string; weightG: number; mrp: number; category: string }
  | { type: 'updateUser'; id: string; at: string; userId: string; patch: Partial<Permissions> & { active?: boolean; name?: string } }
  | { type: 'createUser'; id: string; at: string; userId: string; name: string; password: string; patch: Partial<Permissions> & { active?: boolean } }
  | { type: 'setPassword'; id: string; at: string; userId: string; password: string }
  // Inventory
  | { type: 'addEntry'; id: string; at: string; entry: StockEntry }
  | { type: 'deleteEntry'; id: string; at: string; entryId: string; deletionId: string }
  | { type: 'saveItem'; id: string; at: string; itemId: string; name: string; unit: Unit; category: string; isNew: boolean }
  | { type: 'reviewItemChange'; id: string; at: string; changeId: string; decision: 'approve' | 'reject' }
  | { type: 'saveCategories'; id: string; at: string; names: string[] }
  | { type: 'requestMerge'; id: string; at: string; mergeId: string; targetId: string; sourceIds: string[]; newName?: string }
  | { type: 'reviewMerge'; id: string; at: string; mergeId: string; decision: 'approve' | 'reject' };

export type Request =
  | { action: 'users' }
  | { action: 'login'; userId: string; pin: string }
  | { action: 'pull'; token: string }
  | { action: 'push'; token: string; ops: Op[] };

export interface PublicUser {
  id: string;
  name: string;
}

export interface PullResponse {
  user: User;
  catalog: Sku[];
  packaging: PackagingOption[];
  settings: AppSettings;
  quotes: Quote[];
  /** Changes waiting for review (only for users who can approve). */
  changes: CatalogChange[];
  /** Recently approved or rejected changes (only for users who can approve). */
  changeHistory: CatalogChange[];
  /** Custom price log (only for users allowed to see it). */
  customPrices: CustomPriceLog[];
  /** All users with permissions (only for user managers). */
  users: User[];
  inventory: InventoryData | null;
  /** Admin history for each area, newest first (admins only). */
  activity: Activity[];
  serverTime: string;
}

export interface InventoryData {
  /** All warehouses (for names); stock and entries only cover the ones this user can view. */
  warehouses: Warehouse[];
  items: StockItem[];
  recipes: Recipe[];
  stock: StockLevels;
  /** Newest entries first, deletions included. */
  entries: StockEntry[];
  /** Categories set by admins; the only ones items can use. */
  categories: string[];
  /** Item changes waiting for the master sheet (only for users who can approve). */
  itemChanges: ItemChange[];
  /** Item merges waiting for approval (only for users who can approve). */
  merges: ItemMerge[];
  /** Recently reviewed item changes and merges (only for users who can approve). */
  itemHistory: ItemChange[];
  mergeHistory: ItemMerge[];
}

export interface OpResult {
  id: string;
  ok: boolean;
  error?: string;
}

export type Response<T> = { ok: true; data: T } | { ok: false; error: string; auth?: boolean };
