'use client';

import { useEffect, useState } from 'react';

import {
  apiErrorMessage,
  jsonAdminRequest,
  parseApiResponse,
  type HomeContactConfigResponse,
} from '@/lib/admin-api';

function normalizePreview(value: string): string {
  return value.replace(/[\s\-()+]/g, '').trim();
}

export function HomeContactConfig() {
  const [whatsappNumber, setWhatsappNumber] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch('/api/v1/home/contact');
      const payload = await parseApiResponse<HomeContactConfigResponse>(response);
      if (!payload.ok) {
        setError(apiErrorMessage(payload, 'No se pudo cargar la configuración de WhatsApp.'));
        return;
      }
      setWhatsappNumber(payload.data.whatsappNumber ?? '');
    } catch {
      setError('No se pudo cargar la configuración de WhatsApp.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const save = async () => {
    setSaving(true);
    setError(null);
    setStatus(null);
    try {
      const response = await fetch(
        '/api/v1/home/contact',
        jsonAdminRequest('PUT', { whatsappNumber }),
      );
      const payload = await parseApiResponse<HomeContactConfigResponse>(response);
      if (!payload.ok) {
        setError(apiErrorMessage(payload, 'No se pudo guardar el número de WhatsApp.'));
        return;
      }
      const saved = payload.data.whatsappNumber ?? '';
      setWhatsappNumber(saved);
      setStatus(
        saved
          ? 'Número de WhatsApp guardado. La tienda usará este número al recargar.'
          : 'Número de WhatsApp eliminado. Los botones de WhatsApp quedarán ocultos.',
      );
    } catch {
      setError('No se pudo guardar el número de WhatsApp.');
    } finally {
      setSaving(false);
    }
  };

  const previewDigits = normalizePreview(whatsappNumber);
  const previewHref = /^57\d{10}$/.test(previewDigits) ? `https://wa.me/${previewDigits}` : null;

  if (loading) {
    return <p className="text-sm text-ink/75">Cargando configuración de WhatsApp…</p>;
  }

  return (
    <section
      aria-labelledby="home-contact-title"
      className="grid gap-5 rounded-card border border-surface-alt bg-white p-6 shadow-soft"
    >
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2
            id="home-contact-title"
            className="font-[family-name:var(--font-serif)] text-2xl text-ink"
          >
            WhatsApp de la tienda
          </h2>
          <p className="mt-2 max-w-2xl text-sm text-ink/75">
            Este número se usa en los botones de WhatsApp y en el pedido de la bolsa.
            El pago y la coordinación del pedido se gestionan por WhatsApp.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void save()}
          disabled={saving}
          className="rounded-pill bg-primary px-6 py-3 text-sm font-semibold text-white transition-colors duration-200 hover:bg-primary-hover disabled:opacity-60"
        >
          {saving ? 'Guardando…' : 'Guardar número'}
        </button>
      </div>

      <div aria-live="polite" className="sr-only">
        {status ?? ''}
      </div>
      {error !== null ? (
        <p role="alert" className="rounded-small bg-surface-alt px-3 py-2 text-sm text-ink">
          {error}
        </p>
      ) : null}
      {status !== null ? (
        <p className="rounded-small bg-accent/10 px-3 py-2 text-sm text-ink">{status}</p>
      ) : null}

      <div className="grid max-w-xl gap-2">
        <label htmlFor="whatsapp-number" className="text-sm font-medium text-ink">
          Número de WhatsApp
        </label>
        <input
          id="whatsapp-number"
          name="whatsappNumber"
          type="text"
          inputMode="numeric"
          autoComplete="tel"
          placeholder="573001234567"
          value={whatsappNumber}
          onChange={(event) => setWhatsappNumber(event.target.value)}
          className="rounded-small border border-surface-alt bg-white px-3 py-2 text-ink"
        />
        <p className="text-xs text-ink/70">
          Formato: <span className="font-mono">57</span> + 10 dígitos (solo números). Ejemplo:{' '}
          <span className="font-mono">573001234567</span>. Déjalo vacío para ocultar WhatsApp.
        </p>
        {previewHref ? (
          <p className="text-xs text-ink/70">
            Enlace:{' '}
            <a
              href={previewHref}
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium text-primary underline underline-offset-2"
            >
              {previewHref}
            </a>
          </p>
        ) : previewDigits.length > 0 ? (
          <p className="text-xs text-ink/70">
            El número aún no tiene un formato válido.
          </p>
        ) : null}
      </div>
    </section>
  );
}
