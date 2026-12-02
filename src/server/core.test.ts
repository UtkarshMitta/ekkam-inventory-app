import { describe, expect, it } from 'vitest';
import { Server } from './core';
import { MemoryStore, memoryEnv } from './memoryStore';
import { demoSeed } from './demoSeed';
import type { Op, PullResponse } from './protocol';

function setup() {
  const db = new MemoryStore(demoSeed);
  const server = new Server(db, memoryEnv());
  const login = (userId: string) => {
    const r = server.handle({ action: 'login', userId, pin: '1234' });
    if (!r.ok) throw new Error(r.error);
    return (r.data as { token: string }).token;
  };
  const admin = login('u1');
  const sales = login('u2');
  const push = (token: string, ...ops: Op[]) => {
    const r = server.handle({ action: 'push', token, ops });
    if (!r.ok) throw new Error(r.error);
    return r.data as { ok: boolean; error?: string }[];
  };
  const pull = (token: string) => {
    const r = server.handle({ action: 'pull', token });
    if (!r.ok) throw new Error(r.error);
    return r.data as PullResponse;
  };
  return { db, server, admin, sales, push, pull };
}

const at = (n: number) => new Date(Date.UTC(2026, 11, 2, 10, n)).toISOString();

describe('server', () => {
  it('rejects a wrong PIN and hashes PINs stored in plain text', () => {
    const { server, db } = setup();
    expect(server.handle({ action: 'login', userId: 'u1', pin: '0000' }).ok).toBe(false);
    expect(String(db.all('users').find((u) => u.id === 'u1')!.pin)).toMatch(/^h:/);
  });

  it('shows a sales exec price change to everyone as unapproved, then approval writes it to the master', () => {
    const { push, pull, sales, admin, db } = setup();
    push(sales, { type: 'changePrice', id: 'c1', at: at(1), skuId: 'p001', mrp: 65 });
    const sku = pull(admin).catalog.find((s) => s.id === 'p001')!;
    expect(sku).toMatchObject({ mrp: 65, unapproved: true, pendingMaster: true });
    expect(db.all('products').find((r) => r.id === 'p001')!.mrp).toBe(60);

    const change = pull(admin).changes[0];
    expect(change).toMatchObject({ oldMrp: 60, mrp: 65 });
    push(admin, { type: 'reviewChange', id: 'r1', at: at(2), changeId: change.id, decision: 'approve' });
    expect(db.all('products').find((r) => r.id === 'p001')!.mrp).toBe(65);
    expect(pull(sales).catalog.find((s) => s.id === 'p001')).toMatchObject({ unapproved: false, pendingMaster: false });
  });

  it('shows admin changes as approved straight away but keeps them pending for the master sheet', () => {
    const { push, pull, admin } = setup();
    push(admin, { type: 'addProduct', id: 'a1', at: at(1), skuId: 'new1', name: 'Ragi Chips', weightG: 80, mrp: 99, category: '' });
    expect(pull(admin).catalog.find((s) => s.id === 'new1')).toMatchObject({ unapproved: false, pendingMaster: true });
    expect(pull(admin).changes).toHaveLength(1);
  });

  it('rejecting a price change puts the old price back', () => {
    const { push, pull, sales, admin } = setup();
    push(sales, { type: 'changePrice', id: 'c1', at: at(1), skuId: 'p002', mrp: 500 });
    push(admin, { type: 'reviewChange', id: 'r1', at: at(2), changeId: 'c1', decision: 'reject' });
    expect(pull(sales).catalog.find((s) => s.id === 'p002')).toMatchObject({ mrp: 110, unapproved: false });
  });

  it('ignores an op it has already received (retries after a dropped connection)', () => {
    const { push, pull, sales, admin } = setup();
    const op: Op = { type: 'addProduct', id: 'a1', at: at(1), skuId: 'n1', name: 'Ragi Chips', weightG: 80, mrp: 99, category: '' };
    push(sales, op);
    expect(push(sales, op)[0].ok).toBe(true);
    expect(pull(admin).changes).toHaveLength(1);
  });

  it('refuses duplicates and permission-less actions', () => {
    const { push, sales } = setup();
    expect(
      push(sales, { type: 'addProduct', id: 'a1', at: at(1), skuId: 'x', name: 'roasted dal mix', weightG: 55, mrp: 1, category: '' })[0],
    ).toMatchObject({ ok: false });
    expect(push(sales, { type: 'removeProduct', id: 'd1', at: at(1), skuId: 'p001' })[0]).toMatchObject({ ok: false });
    expect(push(sales, { type: 'reviewChange', id: 'r1', at: at(1), changeId: 'x', decision: 'approve' })[0].ok).toBe(false);
  });

  it('moves removed items to the Removed sheet, approved before unapproved', () => {
    const { push, db, sales, admin, pull } = setup();
    push(sales, { type: 'addProduct', id: 'a1', at: at(1), skuId: 'n1', name: 'Ragi Chips', weightG: 80, mrp: 99, category: '' });
    push(admin, { type: 'removeProduct', id: 'd1', at: at(2), skuId: 'n1' });
    push(admin, { type: 'removeProduct', id: 'd2', at: at(3), skuId: 'p001' });
    expect(db.all('removed').map((r) => [r.id, r.status])).toEqual([
      ['p001', 'Approved'],
      ['n1', 'Unapproved'],
    ]);
    expect(pull(admin).catalog.some((s) => s.id === 'p001' || s.id === 'n1')).toBe(false);
    expect(pull(admin).changes).toHaveLength(0);
  });

  it('shows sales execs only their own quotes, admins everyone’s', () => {
    const { push, pull, sales, admin } = setup();
    const quote = { id: 'q1', number: 'Q1', createdBy: 'u2', updatedAt: at(1), client: { name: 'A', phone: '', company: '' } };
    push(sales, { type: 'saveQuote', id: 's1', at: at(1), quote: quote as never });
    expect(pull(sales).quotes).toHaveLength(1);
    expect(pull(admin).quotes).toHaveLength(1);
    const own = { ...quote, id: 'q2', createdBy: 'u1' };
    push(admin, { type: 'saveQuote', id: 's2', at: at(2), quote: own as never });
    expect(pull(sales).quotes.map((q) => q.id)).toEqual(['q1']);
  });

  it('lets user managers change permissions but not lock themselves out', () => {
    const { push, pull, admin } = setup();
    push(admin, { type: 'updateUser', id: 'x1', at: at(1), userId: 'u2', patch: { maxDiscount: 15 } });
    expect(pull(admin).users.find((u) => u.id === 'u2')!.permissions.maxDiscount).toBe(15);
    expect(push(admin, { type: 'updateUser', id: 'x2', at: at(1), userId: 'u1', patch: { manageUsers: false } })[0].ok).toBe(false);
  });
});
