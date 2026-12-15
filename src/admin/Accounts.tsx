import { useState } from 'react';
import { enqueue } from '../data/sync';
import { uid } from '../lib/defaults';
import type { Permissions, User, Warehouse } from '../lib/types';
import { Modal, NumberInput, useToast } from '../ui/ui';
import { timeAgo } from '../ui/ui';

type Flag = { [K in keyof Permissions]: Permissions[K] extends boolean ? K : never }[keyof Permissions];
type Patch = Partial<Permissions> & { active?: boolean; name?: string };

const now = () => new Date().toISOString();

const SALES_FLAGS: [Flag, string, string?][] = [
  ['editCatalog', 'Edit products & prices', 'Changes go live at once; still approved before the master sheet'],
  ['removeItems', 'Remove products'],
  ['viewCustomPrices', 'See custom prices'],
  ['viewAllQuotes', 'See everyone’s quotes'],
];
const INVENTORY_FLAGS: [Flag, string, string?][] = [
  ['editStockItems', 'Add & edit stock items'],
  ['deleteOthersEntries', 'Delete or edit other people’s entries', 'Everyone can change their own'],
];
const ADMIN_FLAGS: [Flag, string, string?][] = [
  ['approveMaster', 'Approve changes (admin)', 'Reviews changes and sees admin history; any discount'],
  ['manageUsers', 'Manage accounts (admin)', 'Creates accounts, sets passwords and permissions'],
];

/** Starting points for common jobs. */
const PRESETS: { name: string; describe: string; patch: (all: string[]) => Patch }[] = [
  {
    name: 'Sales executive',
    describe: 'Quotes only, 10% max discount',
    patch: () => ({ sales: true, inventory: false, maxDiscount: 10, editCatalog: false, removeItems: false, viewCustomPrices: false, viewAllQuotes: false, approveMaster: false, manageUsers: false, editStockItems: false, deleteOthersEntries: false, warehouses: [], viewWarehouses: [] }),
  },
  {
    name: 'Godown staff',
    describe: 'Stock entries for one warehouse',
    patch: (all) => ({ sales: false, inventory: true, warehouses: all.slice(0, 1), viewWarehouses: all.slice(0, 1), editStockItems: false, deleteOthersEntries: false, approveMaster: false, manageUsers: false }),
  },
  {
    name: 'Office manager',
    describe: 'Sees every warehouse, enters stock in one',
    patch: (all) => ({ sales: false, inventory: true, viewWarehouses: all, warehouses: all.slice(-1), editStockItems: false, deleteOthersEntries: false, approveMaster: false, manageUsers: false }),
  },
  {
    name: 'Admin',
    describe: 'Everything',
    patch: (all) => ({ sales: true, inventory: true, maxDiscount: 100, editCatalog: true, removeItems: true, viewCustomPrices: true, viewAllQuotes: true, approveMaster: true, manageUsers: true, editStockItems: true, deleteOthersEntries: true, warehouses: all, viewWarehouses: all }),
  },
];

/** A readable password: easy to read out, hard to guess. */
export function makePassword() {
  const words = ['mango', 'cashew', 'almond', 'saffron', 'pista', 'jaggery', 'cardamom', 'makhana', 'raisin', 'walnut', 'clove', 'fennel'];
  const pick = () => words[Math.floor(Math.random() * words.length)];
  return `${pick()}-${pick()}-${Math.floor(10 + Math.random() * 90)}`;
}

export function Accounts({ users, me, warehouses }: { users: User[]; me: User; warehouses: Warehouse[] }) {
  const [creating, setCreating] = useState(false);
  const [shared, setShared] = useState<{ name: string; password: string } | null>(null);
  const active = users.filter((u) => u.active);
  const inactive = users.filter((u) => !u.active);
  return (
    <section className="card">
      <div className="card-head">
        <h2>Accounts</h2>
        <button className="btn small primary" onClick={() => setCreating(true)}>
          + New account
        </button>
      </div>
      <p className="small muted" style={{ marginTop: 0 }}>
        Open an account to change what it can see and do, reset its password, or turn its access off. Changes reach their device on its next sync.
      </p>
      {active.map((u) => (
        <AccountRow key={u.id} user={u} me={me} warehouses={warehouses} onPassword={(password) => setShared({ name: u.name, password })} />
      ))}
      {inactive.length > 0 && (
        <>
          <h3 style={{ marginTop: 16 }}>No access</h3>
          {inactive.map((u) => (
            <AccountRow key={u.id} user={u} me={me} warehouses={warehouses} onPassword={(password) => setShared({ name: u.name, password })} />
          ))}
        </>
      )}
      {creating && (
        <NewAccount
          warehouses={warehouses}
          users={users}
          onClose={() => setCreating(false)}
          onCreated={(name, password) => {
            setCreating(false);
            setShared({ name, password });
          }}
        />
      )}
      {shared && <ShareLogin {...shared} onClose={() => setShared(null)} />}
    </section>
  );
}

function summary(u: User, warehouses: Warehouse[]) {
  const p = u.permissions;
  const names = (ids: string[]) => (ids.length === warehouses.length && ids.length > 1 ? 'all warehouses' : warehouses.filter((w) => ids.includes(w.id)).map((w) => w.name).join(', ') || 'none');
  return [
    p.approveMaster || p.manageUsers ? 'admin' : '',
    p.sales ? `sales (max ${p.maxDiscount}%)` : '',
    p.inventory ? `stock: sees ${names(p.viewWarehouses)}, enters ${names(p.warehouses)}` : '',
  ]
    .filter(Boolean)
    .join(' · ') || 'no access';
}

function AccountRow(props: { user: User; me: User; warehouses: Warehouse[]; onPassword: (pw: string) => void }) {
  const toast = useToast();
  const u = props.user;
  const p = u.permissions;
  const self = u.id === props.me.id;
  const [name, setName] = useState(u.name);
  const set = async (patch: Patch) => {
    await enqueue({ type: 'updateUser', id: uid('op-'), at: now(), userId: u.id, patch });
  };
  const resetPassword = async () => {
    const password = makePassword();
    await enqueue({ type: 'setPassword', id: uid('op-'), at: now(), userId: u.id, password });
    props.onPassword(password);
  };
  return (
    <details className="list-item account" style={{ display: 'block' }}>
      <summary>
        <span className="acc-name" style={{ opacity: u.active ? 1 : 0.55 }}>
          {u.name} {self && <span className="badge custom">you</span>} {!u.active && <span className="badge pending">no access</span>}
        </span>
        <span className="tiny muted acc-sum">{summary(u, props.warehouses)}</span>
        <span className="tiny muted acc-seen">
          {u.lastSeen ? `Active ${timeAgo(u.lastSeen)}` : 'Not signed in yet'} <span className="badge beta">beta</span>
        </span>
      </summary>
      <div style={{ padding: '8px 0 4px' }}>
        <div className="grid grid-2 stack-sm">
          <label className="field">
            Name (shown at sign-in)
            <div className="row" style={{ flexWrap: 'nowrap' }}>
              <input type="text" value={name} onChange={(e) => setName(e.target.value)} />
              <button className="btn small" disabled={name.trim() === u.name || !name.trim()} onClick={() => set({ name: name.trim() }).then(() => toast('Name changed'))}>
                Save
              </button>
            </div>
          </label>
          <div className="field">
            Password
            <div className="row" style={{ flexWrap: 'nowrap' }}>
              <span className="fixed-date" style={{ flex: 1 }}>••••••••</span>
              <button className="btn small" onClick={() => void resetPassword()}>
                Reset & share
              </button>
            </div>
            <span className="tiny muted">Passwords are stored scrambled, so they can’t be shown later. Resetting signs this account out on its other devices.</span>
          </div>
        </div>
        <PresetPicker warehouses={props.warehouses} onPick={(patch) => set(patch).then(() => toast('Preset applied'))} />
        <PermissionEditor p={p} self={self} warehouses={props.warehouses} onChange={(patch) => void set(patch)} />
        <label className="switch" style={{ marginTop: 8 }}>
          <span className="text">
            Access
            <span className="hint">Off removes all access: they can’t sign in or sync.</span>
          </span>
          <input type="checkbox" role="switch" aria-label="Access" checked={u.active} disabled={self} onChange={(e) => void set({ active: e.target.checked })} />
        </label>
      </div>
    </details>
  );
}

function PresetPicker({ warehouses, onPick }: { warehouses: Warehouse[]; onPick: (p: Patch) => void }) {
  const ids = warehouses.map((w) => w.id);
  return (
    <div className="group" style={{ marginTop: 12 }}>
      <h3>
        Quick presets <span className="badge beta">beta</span>
      </h3>
      <div className="chips" style={{ marginTop: 4 }}>
        {PRESETS.map((x) => (
          <button key={x.name} className="chip" title={x.describe} onClick={() => onPick(x.patch(ids))}>
            {x.name}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Every permission, grouped. Used for new and existing accounts. */
function PermissionEditor(props: { p: Permissions; self: boolean; warehouses: Warehouse[]; onChange: (patch: Patch) => void }) {
  const { p } = props;
  const toggle = (list: string[], id: string, on: boolean) => (on ? [...new Set([...list, id])] : list.filter((x) => x !== id));
  const flag = ([k, label, hint]: [Flag, string, string?]) => (
    <label className="switch" key={k}>
      <span className="text">
        {label}
        {hint && <span className="hint">{hint}</span>}
      </span>
      <input type="checkbox" role="switch" aria-label={label} checked={p[k]} disabled={props.self && k === 'manageUsers'} onChange={(e) => props.onChange({ [k]: e.target.checked })} />
    </label>
  );
  return (
    <>
      <div className="group" style={{ marginTop: 12 }}>
        <h3>Access</h3>
        {flag(['sales', 'Sales', 'Calculator, quotes and sales history'])}
        {flag(['inventory', 'Inventory', 'Stock, entries and inventory history'])}
      </div>
      {p.sales && (
        <div className="group" style={{ marginTop: 12 }}>
          <h3>Sales</h3>
          <div className="switch" style={{ cursor: 'default' }}>
            <span className="text">
              Maximum discount
              <span className="hint">Admins can give any discount.</span>
            </span>
            <div style={{ width: 80 }}>
              <NumberInput value={p.maxDiscount} min={0} max={100} aria-label="Maximum discount" onChange={(v) => v != null && props.onChange({ maxDiscount: v })} />
            </div>
            <span>%</span>
          </div>
          {SALES_FLAGS.map(flag)}
        </div>
      )}
      {p.inventory && (
        <div className="group" style={{ marginTop: 12 }}>
          <h3>Warehouses</h3>
          {props.warehouses.length === 0 && <p className="tiny muted">Add warehouses in the Warehouses sheet.</p>}
          <div className="table-wrap">
            <table className="table small">
              <thead>
                <tr>
                  <th>Warehouse</th>
                  <th className="right">Can see stock</th>
                  <th className="right">Can make entries</th>
                </tr>
              </thead>
              <tbody>
                {props.warehouses.map((w) => {
                  const enters = p.warehouses.includes(w.id);
                  const sees = enters || p.viewWarehouses.includes(w.id);
                  return (
                    <tr key={w.id}>
                      <td>{w.name}</td>
                      <td className="right">
                        <input
                          type="checkbox"
                          aria-label={`See ${w.name}`}
                          checked={sees}
                          disabled={enters}
                          onChange={(e) => props.onChange({ viewWarehouses: toggle(p.viewWarehouses, w.id, e.target.checked) })}
                        />
                      </td>
                      <td className="right">
                        <input
                          type="checkbox"
                          aria-label={`Make entries for ${w.name}`}
                          checked={enters}
                          onChange={(e) =>
                            props.onChange({
                              warehouses: toggle(p.warehouses, w.id, e.target.checked),
                              viewWarehouses: toggle(p.viewWarehouses, w.id, e.target.checked || sees),
                            })
                          }
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="tiny muted" style={{ margin: '4px 0 0' }}>
            Making entries includes seeing. Seeing only means they can look but not change anything there.
          </p>
          {INVENTORY_FLAGS.map(flag)}
        </div>
      )}
      <div className="group" style={{ marginTop: 12 }}>
        <h3>Admin</h3>
        {ADMIN_FLAGS.map(flag)}
      </div>
    </>
  );
}

const BLANK: Permissions = {
  maxDiscount: 10,
  editCatalog: false,
  removeItems: false,
  viewCustomPrices: false,
  approveMaster: false,
  manageUsers: false,
  viewAllQuotes: false,
  sales: true,
  inventory: false,
  warehouses: [],
  viewAllWarehouses: false,
  viewWarehouses: [],
  editStockItems: false,
  deleteOthersEntries: false,
};

function NewAccount(props: { warehouses: Warehouse[]; users: User[]; onClose: () => void; onCreated: (name: string, password: string) => void }) {
  const [name, setName] = useState('');
  const [password, setPassword] = useState(makePassword);
  const [perms, setPerms] = useState<Permissions>(BLANK);
  const [error, setError] = useState('');
  const create = async () => {
    const n = name.trim();
    if (!n) return setError('Enter a name');
    if (props.users.some((u) => u.name.toLowerCase() === n.toLowerCase())) return setError(`There’s already an account called ${n}`);
    if (password.trim().length < 4) return setError('Passwords need at least 4 characters');
    const { viewAllWarehouses: _ignored, ...patch } = perms;
    void _ignored;
    await enqueue({ type: 'createUser', id: uid('op-'), at: now(), userId: uid('u-').slice(0, 10), name: n, password: password.trim(), patch: { ...patch, active: true } });
    props.onCreated(n, password.trim());
  };
  return (
    <Modal title="New account" onClose={props.onClose}>
      <div className="grid">
        <label className="field">
          Name (shown at sign-in)
          <input type="text" value={name} autoFocus onChange={(e) => setName(e.target.value)} placeholder="e.g. Office Manager" />
        </label>
        <label className="field">
          Password
          <div className="row" style={{ flexWrap: 'nowrap' }}>
            <input type="text" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="off" />
            <button type="button" className="btn small" onClick={() => setPassword(makePassword())}>
              New one
            </button>
          </div>
        </label>
        <PresetPicker warehouses={props.warehouses} onPick={(patch) => setPerms({ ...perms, ...patch })} />
        <PermissionEditor p={perms} self={false} warehouses={props.warehouses} onChange={(patch) => setPerms({ ...perms, ...patch })} />
        {error && <p className="error-text" style={{ margin: 0 }}>{error}</p>}
      </div>
      <div className="actions">
        <button className="btn" onClick={props.onClose}>
          Cancel
        </button>
        <button className="btn primary" onClick={() => void create()}>
          Create account
        </button>
      </div>
    </Modal>
  );
}

/** Shown once, right after a password is set: copy it or share it with the person. */
function ShareLogin(props: { name: string; password: string; onClose: () => void }) {
  const toast = useToast();
  const url = window.location.origin + import.meta.env.BASE_URL;
  const text = `Your Ekkam app login\n\nOpen: ${url}\nName: ${props.name}\nPassword: ${props.password}\n\nOn your phone, open the link and use “Add to Home Screen” to install it.`;
  const share = async () => {
    try {
      if (navigator.share) await navigator.share({ title: 'Ekkam app login', text });
      else {
        await navigator.clipboard.writeText(text);
        toast('Login copied');
      }
    } catch {
      // cancelled
    }
  };
  return (
    <Modal title={`Login for ${props.name}`} onClose={props.onClose}>
      <div className="login-card">
        <div>
          <span className="muted small">Name</span> <b>{props.name}</b>
        </div>
        <div>
          <span className="muted small">Password</span> <b className="num">{props.password}</b>
        </div>
      </div>
      <p className="tiny muted">This is the only time the password is shown. Share it with them now, or reset it again later.</p>
      <div className="actions">
        <button
          className="btn"
          onClick={async () => {
            await navigator.clipboard.writeText(text);
            toast('Login copied');
          }}
        >
          Copy
        </button>
        <a className="btn" href={`https://wa.me/?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer">
          WhatsApp
        </a>
        <button className="btn primary" onClick={() => void share()}>
          Share…
        </button>
      </div>
    </Modal>
  );
}
