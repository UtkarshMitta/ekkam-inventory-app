import type {
  AppSettings,
  CatalogChange,
  CustomPriceLog,
  PackagingOption,
  Permissions,
  Quote,
  Sku,
  User,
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
  | { type: 'updateUser'; id: string; at: string; userId: string; patch: Partial<Permissions> & { active?: boolean } };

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
  /** Custom price log (only for users allowed to see it). */
  customPrices: CustomPriceLog[];
  /** All users with permissions (only for user managers). */
  users: User[];
  serverTime: string;
}

export interface OpResult {
  id: string;
  ok: boolean;
  error?: string;
}

export type Response<T> = { ok: true; data: T } | { ok: false; error: string; auth?: boolean };
