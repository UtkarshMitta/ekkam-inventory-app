import { useEffect, useState } from 'react';
import { backendUrl, isDemo, resetDemo, setBackendUrl } from './data/backend';
import { clearLocalData, fetchUsers, login } from './data/sync';
import type { PublicUser } from './server/protocol';

export function Login() {
  const [users, setUsers] = useState<PublicUser[] | null>(null);
  const [userId, setUserId] = useState('');
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [url, setUrl] = useState(backendUrl());
  const [reload, setReload] = useState(0);

  useEffect(() => {
    setUsers(null);
    fetchUsers()
      .then((u) => {
        setUsers(u);
        setUserId((prev) => prev || u[0]?.id || '');
      })
      .catch((e) => {
        setUsers([]);
        setError(e instanceof Error ? e.message : String(e));
      });
  }, [reload]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await login(userId, pin);
    } catch (err) {
      setError(
        err instanceof Error && err.message !== 'Offline'
          ? err.message
          : 'You need to be online the first time you sign in on this device.',
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login">
      <img src={`${import.meta.env.BASE_URL}brand/logo-tall.png`} alt="Ekkam" />
      <p className="muted" style={{ marginTop: 0 }}>Sales & Inventory</p>
      <form className="card grid" onSubmit={submit}>
        {users === null ? (
          <p className="muted">Loading…</p>
        ) : users.length === 0 ? (
          <p className="error-text">No users found. Connect to the internet, or check the backend URL below.</p>
        ) : (
          <label className="field">
            Your name
            <select value={userId} onChange={(e) => setUserId(e.target.value)}>
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="field">
          PIN
          <input className="pin" type="password" inputMode="numeric" autoComplete="current-password" value={pin} onChange={(e) => setPin(e.target.value)} />
        </label>
        {isDemo() && <p className="tiny muted" style={{ margin: 0 }}>Demo mode with sample data. Every demo user’s PIN is 1234.</p>}
        {error && <p className="error-text" style={{ margin: 0 }}>{error}</p>}
        <button className="btn primary" disabled={busy || !userId || !pin}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
      <details style={{ marginTop: 18, textAlign: 'left' }}>
        <summary>Connection settings</summary>
        <div className="card grid">
          <label className="field">
            Google Sheets backend URL
            <input type="text" placeholder="https://script.google.com/macros/s/…/exec" value={url} onChange={(e) => setUrl(e.target.value)} />
          </label>
          <p className="tiny muted" style={{ margin: 0 }}>Leave empty for demo mode.</p>
          <div className="row">
            <button
              type="button"
              className="btn"
              onClick={async () => {
                // Different backend: don't mix its data with what's on this device.
                if (url.trim() !== backendUrl()) await clearLocalData();
                setBackendUrl(url);
                setUserId('');
                setReload((r) => r + 1);
              }}
            >
              Save
            </button>
            {isDemo() && (
              <button
                type="button"
                className="btn ghost"
                onClick={async () => {
                  await clearLocalData();
                  resetDemo();
                  setReload((r) => r + 1);
                }}
              >
                Reset demo data
              </button>
            )}
          </div>
        </div>
      </details>
    </div>
  );
}
