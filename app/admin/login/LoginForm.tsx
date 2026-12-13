'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';

import { apiErrorMessage, jsonAdminRequest } from '@/lib/admin-api';

import { TurnstileWidget } from './TurnstileWidget';

type LoginFormProps = {
  returnTo: string;
};

const turnstileSiteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;

export function LoginForm({ returnTo }: LoginFormProps) {
  const router = useRouter();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [turnstileToken, setTurnstileToken] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const response = await fetch(
        '/api/v1/admin/login',
        jsonAdminRequest('POST', { username, password, returnTo, turnstileToken }),
      );
      const payload = (await response.json()) as {
        ok?: boolean;
        data?: { returnTo?: string };
        error?: { code?: string; message?: string };
      };
      if (!response.ok || payload.ok !== true) {
        setError(
          apiErrorMessage(payload, 'No se pudo iniciar sesión. Inténtalo de nuevo.'),
        );
        setSubmitting(false);
        return;
      }
      router.push(payload.data?.returnTo ?? returnTo);
      router.refresh();
    } catch {
      setError('No se pudo iniciar sesión. Inténtalo de nuevo.');
      setSubmitting(false);
    }
  };

  return (
    <form
      onSubmit={onSubmit}
      className="mx-auto w-full max-w-sm rounded-card border border-surface-alt bg-white p-6 shadow-soft"
      aria-describedby={error !== null ? 'login-error' : undefined}
    >
      <h1 className="font-[family-name:var(--font-serif)] text-2xl text-ink">Acceso admin</h1>
      <p className="mt-2 text-sm text-ink/75">
        Ingresa con el usuario y la contraseña del panel.
      </p>

      {error !== null ? (
        <p
          id="login-error"
          role="alert"
          className="mt-4 rounded-small bg-surface-alt px-3 py-2 text-sm text-ink"
        >
          {error}
        </p>
      ) : null}

      <div className="mt-5 grid gap-4">
        <div className="grid gap-1.5">
          <label htmlFor="username" className="text-sm font-medium text-ink">
            Usuario
          </label>
          <input
            id="username"
            name="username"
            type="text"
            autoComplete="username"
            required
            value={username}
            onChange={(event) => setUsername(event.target.value)}
            className="rounded-small border border-surface-alt bg-white px-3 py-2 text-ink"
          />
        </div>
        <div className="grid gap-1.5">
          <label htmlFor="password" className="text-sm font-medium text-ink">
            Contraseña
          </label>
          <input
            id="password"
            name="password"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            className="rounded-small border border-surface-alt bg-white px-3 py-2 text-ink"
          />
        </div>
      </div>

      <TurnstileWidget siteKey={turnstileSiteKey} onToken={setTurnstileToken} />

      <button
        type="submit"
        disabled={submitting}
        className="mt-6 w-full rounded-pill bg-primary px-6 py-3 text-sm font-semibold text-white transition-colors duration-200 hover:bg-primary-hover disabled:opacity-60"
      >
        {submitting ? 'Entrando…' : 'Entrar'}
      </button>
    </form>
  );
}
