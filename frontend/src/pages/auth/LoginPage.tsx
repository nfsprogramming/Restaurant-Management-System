import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { isApiError } from '../../api/client';
import type { Role } from '../../api/types';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { Button } from '../../components/ui/Button';
import { TextField } from '../../components/ui/Fields';

function homeFor(role: Role): string {
  return role === 'CUSTOMER' ? '/customer/menu' : '/dashboard';
}

export default function LoginPage() {
  const { login, status, user, expiredNotice, dismissExpiredNotice } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const toast = useToast();

  const from = (location.state as { from?: string } | null)?.from;
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (status === 'authenticated' && user) {
      navigate(from ?? homeFor(user.role), { replace: true });
    }
  }, [status, user, from, navigate]);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setError(null);

    if (!username.trim() || !password) {
      setError('Enter both username and password.');
      return;
    }

    setBusy(true);
    try {
      const signedIn = await login(username.trim(), password);
      toast.success(`Welcome back, ${signedIn.username}`);
      navigate(from ?? homeFor(signedIn.role), { replace: true });
    } catch (err) {
      if (isApiError(err) && err.status === 401) {
        setError('Invalid username or password.');
      } else if (isApiError(err) && err.status === 0) {
        setError('Cannot reach the API. Make sure the server is running on port 5000.');
      } else {
        setError(err instanceof Error ? err.message : 'Sign-in failed. Please try again.');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-layout">
      <section className="auth-brand" aria-hidden="true">
        <div className="auth-brand__top">
          <div className="brand-mark">R</div>
          <div className="brand-text">
            <strong>Restaurant OS</strong>
            <span>Front of house · Kitchen · Billing</span>
          </div>
        </div>

        <div>
          <h1 className="auth-brand__headline">
            Run service on <em>one screen</em>.
          </h1>
          <p className="auth-brand__sub">
            Orders, tables, kitchen tickets and billing — live from the API, role-aware for admins,
            staff and guests.
          </p>
        </div>

        <div className="auth-brand__facts">
          <div className="auth-fact">
            <strong>25</strong>
            <span>API paths</span>
          </div>
          <div className="auth-fact">
            <strong>3</strong>
            <span>Roles</span>
          </div>
          <div className="auth-fact">
            <strong>6</strong>
            <span>Order states</span>
          </div>
        </div>
      </section>

      <section className="auth-form-wrap">
        <div className="auth-card">
          <div>
            <h2 className="auth-card__title">Sign in</h2>
            <p className="auth-card__sub">Use your operations account to continue.</p>
          </div>

          {expiredNotice && (
            <div className="auth-notice" role="status">
              <span>Your session expired or the server restarted. Please sign in again.</span>
              <button type="button" className="toast__close" aria-label="Dismiss notice" onClick={dismissExpiredNotice}>
                ×
              </button>
            </div>
          )}

          {error && (
            <div className="auth-error" role="alert">
              {error}
            </div>
          )}

          <form className="auth-form" onSubmit={handleSubmit} noValidate>
            <TextField
              label="Username"
              name="username"
              autoComplete="username"
              placeholder="e.g. admin"
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              disabled={busy}
            />
            <TextField
              label="Password"
              name="password"
              type="password"
              autoComplete="current-password"
              placeholder="Your password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              disabled={busy}
            />
            <Button type="submit" variant="primary" size="lg" block loading={busy}>
              Sign in
            </Button>
          </form>

          <p className="auth-hint">
            Seeded accounts: <code>admin / admin123</code>, <code>staff / staff123</code>,{' '}
            <code>customer / customer123</code>.
          </p>
        </div>
      </section>
    </div>
  );
}
