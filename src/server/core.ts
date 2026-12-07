/**
 * Backend logic, shared by the Google Apps Script backend and the in-browser demo.
 * Everything here is synchronous and only talks to a TableStore.
 */
import { buildCatalog } from '../lib/catalog';
import { DEFAULT_GST_RATE } from '../lib/defaults';
import type { AppSettings, CatalogChange, CustomPriceLog, Quote, Sku, User } from '../lib/types';
import type { Op, OpResult, PublicUser, PullResponse, Request, Response } from './protocol';
import type { Row, ServerEnv, TableStore } from './schema';
import { formatWarehouseList, Inventory, InventoryError, parseWarehouseList, warehouses } from './inventory';
import type { Warehouse } from '../lib/types';

const PIN_PREFIX = 'h:';
const MAX_QUOTES_PULLED = 1000;

class ApiError extends Error {
  constructor(message: string, readonly auth = false) {
    super(message);
  }
}

const str = (v: unknown) => (v == null ? '' : String(v));
const num = (v: unknown) => {
  const n = typeof v === 'number' ? v : parseFloat(str(v).replace(/[₹,\s]/g, ''));
  return Number.isFinite(n) ? n : 0;
};
const bool = (v: unknown) => v === true || /^(true|yes|y|1)$/i.test(str(v).trim());

const blankOr = (v: unknown, fallback: boolean) => (v === '' || v == null ? fallback : bool(v));

function toUser(r: Row, allWarehouses: Warehouse[]): User {
  return {
    id: str(r.id),
    name: str(r.name),
    active: r.active === '' || r.active == null ? true : bool(r.active),
    permissions: {
      maxDiscount: num(r.maxDiscount),
      editCatalog: bool(r.editCatalog),
      removeItems: bool(r.removeItems),
      viewCustomPrices: bool(r.viewCustomPrices),
      approveMaster: bool(r.approveMaster),
      manageUsers: bool(r.manageUsers),
      viewAllQuotes: bool(r.viewAllQuotes),
      // Existing users without these columns filled in keep Sales and don't get Inventory.
      sales: blankOr(r.sales, true),
      inventory: blankOr(r.inventory, false),
      warehouses: parseWarehouseList(r.warehouses, allWarehouses),
      viewAllWarehouses: bool(r.viewAllWarehouses),
      editStockItems: bool(r.editStockItems),
      deleteOthersEntries: bool(r.deleteOthersEntries),
    },
  };
}

const toChange = (r: Row): CatalogChange => ({
  id: str(r.id),
  type: (['add', 'edit'].includes(str(r.type)) ? str(r.type) : 'price') as CatalogChange['type'],
  skuId: str(r.skuId),
  name: str(r.name),
  weightG: num(r.weightG),
  category: str(r.category),
  mrp: num(r.mrp),
  oldMrp: num(r.oldMrp),
  at: str(r.at),
  by: str(r.by),
  byName: str(r.byName),
  privileged: bool(r.privileged),
  status: (str(r.status) || 'pending') as CatalogChange['status'],
  reviewedBy: str(r.reviewedBy),
  reviewedAt: str(r.reviewedAt),
});

const masterSku = (r: Row): Sku => ({
  id: str(r.id),
  name: str(r.name).trim(),
  weightG: num(r.weightG),
  mrp: num(r.mrp),
  category: str(r.category),
  unapproved: false,
  pendingMaster: false,
});

export class Server {
  constructor(private db: TableStore, private env: ServerEnv) {}

  handle(req: Request): Response<unknown> {
    try {
      switch (req.action) {
        case 'users':
          return { ok: true, data: this.publicUsers() };
        case 'login':
          return { ok: true, data: this.login(req.userId, req.pin) };
        case 'pull':
          return { ok: true, data: this.pull(this.auth(req.token)) };
        case 'push':
          return { ok: true, data: this.push(this.auth(req.token), req.ops) };
        default:
          throw new ApiError('Unknown request');
      }
    } catch (e) {
      if (e instanceof ApiError) return { ok: false, error: e.message, auth: e.auth };
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  }

  // ---- auth ----

  private users(): { user: User; pin: string }[] {
    const all = warehouses(this.db);
    return this.db
      .all('users')
      .filter((r) => str(r.id) && str(r.name))
      .map((r) => ({ user: toUser(r, all), pin: str(r.pin) }));
  }

  private publicUsers(): PublicUser[] {
    return this.users()
      .filter((u) => u.user.active)
      .map(({ user }) => ({ id: user.id, name: user.name }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  login(userId: string, pin: string): { token: string; user: User } {
    const found = this.users().find((u) => u.user.id === userId);
    if (!found || !found.user.active) throw new ApiError('Unknown user', true);
    let stored = found.pin;
    // PINs typed into the sheet are hashed the first time they're used.
    if (stored && !stored.startsWith(PIN_PREFIX)) {
      stored = PIN_PREFIX + this.env.hash(userId + ':' + stored);
      this.db.update('users', userId, { pin: stored });
    }
    if (!stored || stored !== PIN_PREFIX + this.env.hash(userId + ':' + str(pin).trim())) {
      throw new ApiError('Wrong PIN', true);
    }
    const token = this.env.uuid() + this.env.uuid();
    this.env.setSession(token, userId);
    return { token, user: found.user };
  }

  private auth(token: string): User {
    const userId = token ? this.env.getSession(token) : null;
    const found = userId ? this.users().find((u) => u.user.id === userId) : undefined;
    if (!found || !found.user.active) throw new ApiError('Please sign in again', true);
    return found.user;
  }

  // ---- reads ----

  private inventory() {
    return new Inventory(this.db, () => this.catalog());
  }

  private changes(): CatalogChange[] {
    return this.db.all('changes').map(toChange);
  }

  catalog(): Sku[] {
    const master = this.db.all('products').filter((r) => str(r.id) && str(r.name)).map(masterSku);
    return buildCatalog(master, this.changes());
  }

  settings(): AppSettings {
    const kv = new Map(this.db.all('settings').map((r) => [str(r.key), str(r.value)]));
    const gst = parseFloat(kv.get('gstRate') ?? '');
    return {
      gstRate: Number.isFinite(gst) ? gst : DEFAULT_GST_RATE,
      companyLine: kv.get('companyLine') ?? '',
      quoteFooter: kv.get('quoteFooter') ?? '',
    };
  }

  pull(user: User): PullResponse {
    const p = user.permissions;
    const quotes = this.db
      .all('quotes')
      .filter((r) => p.viewAllQuotes || str(r.createdBy) === user.id)
      .sort((a, b) => str(b.updatedAt).localeCompare(str(a.updatedAt)))
      .slice(0, MAX_QUOTES_PULLED)
      .map((r) => {
        try {
          return JSON.parse(str(r.data)) as Quote;
        } catch {
          return null;
        }
      })
      .filter((q): q is Quote => q !== null);

    return {
      user,
      catalog: this.catalog(),
      packaging: this.db
        .all('packaging')
        .filter((r) => str(r.id) && str(r.name))
        .map((r) => ({ id: str(r.id), name: str(r.name), price: num(r.price) })),
      settings: this.settings(),
      quotes,
      changes: p.approveMaster ? this.changes().filter((c) => c.status === 'pending') : [],
      changeHistory: p.approveMaster
        ? this.changes()
            .filter((c) => c.status === 'approved' || c.status === 'rejected')
            .sort((a, b) => b.reviewedAt.localeCompare(a.reviewedAt))
            .slice(0, 150)
        : [],
      customPrices: p.viewCustomPrices
        ? this.db
            .all('customPrices')
            .map(
              (r): CustomPriceLog => ({
                id: str(r.id),
                at: str(r.at),
                by: str(r.by),
                byName: str(r.byName),
                skuId: str(r.skuId),
                name: str(r.name),
                weightG: num(r.weightG),
                mrp: num(r.mrp),
                customPrice: num(r.customPrice),
                quoteNumber: str(r.quoteNumber),
                client: str(r.client),
              }),
            )
            .sort((a, b) => b.at.localeCompare(a.at))
        : [],
      users: p.manageUsers ? this.users().map((u) => u.user) : [],
      inventory: p.inventory || p.manageUsers ? this.inventory().pull(user) : null,
      serverTime: this.env.now(),
    };
  }

  // ---- writes ----

  push(user: User, ops: Op[]): OpResult[] {
    return ops.map((op) => {
      try {
        this.apply(user, op);
        return { id: op.id, ok: true };
      } catch (e) {
        if (e instanceof InventoryError) return { id: op.id, ok: false, error: e.message };
        return { id: op.id, ok: false, error: e instanceof Error ? e.message : String(e) };
      }
    });
  }

  private has(table: 'changes' | 'customPrices', id: string) {
    return this.db.all(table).some((r) => str(r.id) === id);
  }

  private require(ok: boolean, what: string) {
    if (!ok) throw new ApiError(`You don't have permission to ${what}`);
  }

  private apply(user: User, op: Op) {
    const p = user.permissions;
    const salesOps: Op['type'][] = ['addProduct', 'changePrice', 'removeProduct', 'logCustomPrice', 'saveQuote'];
    if (salesOps.includes(op.type)) this.require(p.sales, 'use sales');
    switch (op.type) {
      case 'addEntry':
      case 'deleteEntry':
      case 'saveItem':
      case 'reviewItemChange':
      case 'saveCategories':
      case 'requestMerge':
      case 'reviewMerge':
        this.inventory().apply(user, op, this.env.now());
        return;
      case 'addProduct': {
        if (this.has('changes', op.id)) return; // already received
        const name = str(op.name).trim();
        if (!name) throw new ApiError('Product name is required');
        if (!(num(op.mrp) > 0)) throw new ApiError('MRP must be more than 0');
        const dup = this.catalog().find(
          (s) => s.name.toLowerCase() === name.toLowerCase() && s.weightG === num(op.weightG),
        );
        if (dup) throw new ApiError(`${name} ${op.weightG}g already exists`);
        this.db.append('changes', this.changeRow(user, op.id, op.at, {
          type: 'add',
          skuId: op.skuId,
          name,
          weightG: num(op.weightG),
          category: str(op.category),
          mrp: num(op.mrp),
          oldMrp: 0,
        }));
        return;
      }
      case 'changePrice': {
        if (this.has('changes', op.id)) return;
        if (!(num(op.mrp) > 0)) throw new ApiError('MRP must be more than 0');
        const sku = this.catalog().find((s) => s.id === op.skuId);
        if (!sku) throw new ApiError('That product no longer exists');
        this.db.append('changes', this.changeRow(user, op.id, op.at, {
          type: 'price',
          skuId: sku.id,
          name: sku.name,
          weightG: sku.weightG,
          category: sku.category,
          mrp: num(op.mrp),
          oldMrp: sku.mrp,
        }));
        return;
      }
      case 'removeProduct': {
        this.require(p.removeItems, 'remove items');
        const sku = this.catalog().find((s) => s.id === op.skuId);
        if (!sku) return; // already removed
        const inMaster = this.db.all('products').some((r) => str(r.id) === op.skuId);
        if (inMaster) this.db.remove('products', op.skuId);
        this.closeChanges(op.skuId, 'withdrawn', user, op.at);
        const removed = [
          ...this.db.all('removed'),
          {
            id: sku.id,
            status: inMaster ? 'Approved' : 'Unapproved',
            name: sku.name,
            weightG: sku.weightG,
            mrp: sku.mrp,
            category: sku.category,
            removedBy: user.name,
            removedAt: op.at,
          },
        ];
        // Keep the Removed sheet grouped: approved items first, then unapproved, newest first in each.
        removed.sort(
          (a, b) =>
            str(a.status).localeCompare(str(b.status)) || str(b.removedAt).localeCompare(str(a.removedAt)),
        );
        this.db.replaceAll('removed', removed);
        return;
      }
      case 'logCustomPrice': {
        if (this.has('customPrices', op.id)) return;
        const e = op.entry;
        this.db.append('customPrices', {
          id: op.id,
          at: op.at,
          by: user.id,
          byName: user.name,
          skuId: str(e.skuId),
          name: str(e.name),
          weightG: num(e.weightG),
          mrp: num(e.mrp),
          customPrice: num(e.customPrice),
          quoteNumber: str(e.quoteNumber),
          client: str(e.client),
        });
        return;
      }
      case 'saveQuote': {
        const q = op.quote;
        const existing = this.db.all('quotes').find((r) => str(r.id) === q.id);
        if (existing) {
          this.require(str(existing.createdBy) === user.id || p.viewAllQuotes, "edit someone else's quote");
          if (str(existing.updatedAt) > q.updatedAt) return; // a newer edit already arrived
          this.db.update('quotes', q.id, this.quoteRow(q));
        } else {
          this.db.append('quotes', this.quoteRow(q));
        }
        return;
      }
      case 'editProduct': {
        this.require(p.editCatalog, 'edit products');
        if (this.has('changes', op.id)) return;
        const sku = this.catalog().find((x) => x.id === op.skuId);
        if (!sku) throw new ApiError('That product no longer exists');
        const name = str(op.name).trim();
        if (!name) throw new ApiError('Product name is required');
        if (!(num(op.mrp) > 0)) throw new ApiError('MRP must be more than 0');
        const dup = this.catalog().find((x) => x.id !== sku.id && x.name.toLowerCase() === name.toLowerCase() && x.weightG === num(op.weightG));
        if (dup) throw new ApiError(`${name} ${op.weightG}g already exists`);
        this.db.append('changes', this.changeRow(user, op.id, op.at, {
          type: 'edit',
          skuId: sku.id,
          name,
          weightG: num(op.weightG),
          category: str(op.category).trim(),
          mrp: num(op.mrp),
          oldMrp: sku.mrp,
        }));
        return;
      }
      case 'editChange': {
        // An approver tidies up someone's new product or price before approving it.
        this.require(p.approveMaster, 'edit changes');
        const change = this.changes().find((c) => c.id === op.changeId);
        if (!change) throw new ApiError('Change not found');
        if (change.status !== 'pending') throw new ApiError('That change has already been reviewed');
        const name = str(op.name).trim();
        if (!name) throw new ApiError('Product name is required');
        if (!(num(op.mrp) > 0)) throw new ApiError('MRP must be more than 0');
        this.db.update('changes', change.id, { name, weightG: num(op.weightG), mrp: num(op.mrp), category: str(op.category).trim() });
        return;
      }
      case 'reviewChange': {
        this.require(p.approveMaster, 'approve changes');
        const change = this.changes().find((c) => c.id === op.changeId);
        if (!change) throw new ApiError('Change not found');
        if (change.status !== 'pending') return;
        const reviewed = { reviewedBy: user.name, reviewedAt: op.at };
        if (op.decision === 'reject') {
          this.db.update('changes', change.id, { status: 'rejected', ...reviewed });
          // Rejecting a new product also drops later price changes to it.
          if (change.type === 'add') this.closeChanges(change.skuId, 'rejected', user, op.at);
          return;
        }
        const inMaster = this.db.all('products').some((r) => str(r.id) === change.skuId);
        if (change.type === 'add') {
          if (!inMaster) {
            this.db.append('products', {
              id: change.skuId,
              name: change.name,
              weightG: change.weightG,
              mrp: change.mrp,
              category: change.category,
            });
          }
        } else {
          if (!inMaster) throw new ApiError('Approve the new product itself first');
          this.db.update(
            'products',
            change.skuId,
            change.type === 'edit' ? { name: change.name, weightG: change.weightG, mrp: change.mrp, category: change.category } : { mrp: change.mrp },
          );
          // Older pending changes to the same item are now out of date.
          for (const c of this.changes()) {
            if (c.status === 'pending' && c.type !== 'add' && c.skuId === change.skuId && c.at < change.at) {
              this.db.update('changes', c.id, { status: 'superseded', ...reviewed });
            }
          }
        }
        this.db.update('changes', change.id, { status: 'approved', ...reviewed });
        return;
      }
      case 'updateUser': {
        this.require(p.manageUsers, 'manage users');
        const target = this.users().find((u) => u.user.id === op.userId);
        if (!target) throw new ApiError('User not found');
        if (op.userId === user.id && (op.patch.manageUsers === false || op.patch.active === false)) {
          throw new ApiError("You can't remove your own user-management access");
        }
        const patch: Row = {};
        for (const [k, v] of Object.entries(op.patch)) {
          if (v === undefined) continue;
          if (k === 'maxDiscount') patch[k] = Math.min(100, Math.max(0, num(v)));
          else if (k === 'warehouses') patch[k] = formatWarehouseList(Array.isArray(v) ? v.map(String) : [], warehouses(this.db));
          else patch[k] = Boolean(v);
        }
        this.db.update('users', op.userId, patch);
        return;
      }
    }
  }

  private changeRow(
    user: User,
    id: string,
    at: string,
    c: Pick<CatalogChange, 'type' | 'skuId' | 'name' | 'weightG' | 'category' | 'mrp' | 'oldMrp'>,
  ): Row {
    return {
      id,
      ...c,
      at,
      by: user.id,
      byName: user.name,
      privileged: user.permissions.editCatalog,
      status: 'pending',
      reviewedBy: '',
      reviewedAt: '',
    };
  }

  private closeChanges(skuId: string, status: CatalogChange['status'], user: User, at: string) {
    for (const c of this.changes()) {
      if (c.skuId === skuId && c.status === 'pending') {
        this.db.update('changes', c.id, { status, reviewedBy: user.name, reviewedAt: at });
      }
    }
  }

  private quoteRow(q: Quote): Row {
    return {
      id: q.id,
      number: q.number,
      createdAt: q.createdAt,
      createdBy: q.createdBy,
      createdByName: q.createdByName,
      updatedAt: q.updatedAt,
      client: [q.client.name, q.client.company, q.client.phone].filter(Boolean).join(' · '),
      grandTotal: q.grandTotal,
      data: JSON.stringify(q),
    };
  }
}

