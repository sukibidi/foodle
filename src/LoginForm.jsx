// Login form used by every operator entry.
import { useState } from 'react';
import { api } from './lib.js';
import { Message } from './ui.jsx';

const TITLES = {
  staff: 'Staff sign in',
  admin: 'Cafe admin sign in',
  platform: 'Platform owner sign in',
};

export default function LoginForm({ view, onSignedIn }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (event) => {
    if (event) event.preventDefault();
    setError('');
    setBusy(true);
    try {
      const result = await api('/api/auth/login', { method: 'POST', body: { email: email.trim(), password } });
      onSignedIn(result);
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  };

  const demo = async () => {
    setError('');
    setBusy(true);
    try {
      const result = await api('/api/demo/role', { method: 'POST', body: { role: view } });
      onSignedIn(result);
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  };

  return (
    <div className="card login-card">
      <h2>{TITLES[view] || 'Sign in'}</h2>
      <div className="sub">Customer ordering needs no account. Staff and admins sign in here.</div>
      <form onSubmit={submit} style={{ display: 'grid', gap: 10 }}>
        <div>
          <label htmlFor="em">Email</label>
          <input id="em" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </div>
        <div>
          <label htmlFor="pwd">Password</label>
          <input id="pwd" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        </div>
        <button className="btn" type="submit" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
        {['staff', 'admin'].includes(view) ? (
          <button className="btn ghost" type="button" onClick={demo} disabled={busy}>Continue as demo {view}</button>
        ) : null}
      </form>
      <Message text={error} />
    </div>
  );
}
