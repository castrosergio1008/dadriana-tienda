'use client';

import { useRef, useState, type FormEvent } from 'react';

import { publicReviewMessage } from '@/lib/review-contract';

// Public review form (DD-CAT-02 section 4.5.3). The server always creates the
// row as PENDING; this component only shows the Spanish copy and the
// "pending moderation" confirmation. No client-side trust: validation repeats
// in `lib/reviews.ts`.

// Displayed 1..5 left to right: a rating of 4 fills the first four stars.
const RATING_VALUES = [1, 2, 3, 4, 5] as const;
const TITLE_MIN = 3;
const TITLE_MAX = 120;
const BODY_MIN = 10;
const BODY_MAX = 1000;
const NAME_MIN = 2;
const NAME_MAX = 80;
const EMAIL_MAX = 200;

const inputClass =
  'rounded-small border border-surface-alt bg-white px-3 py-2 text-ink';
const labelClass = 'text-sm font-medium text-ink';

function StarIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      focusable="false"
      className={className}
    >
      <path d="M12 2.5l2.9 5.9 6.5.95-4.7 4.58 1.11 6.47L12 17.35l-5.81 3.05 1.11-6.47L2.6 9.35l6.5-.95L12 2.5z" />
    </svg>
  );
}

type ReviewFormProps = {
  slug: string;
};

type FormState = {
  rating: number | null;
  title: string;
  body: string;
  authorName: string;
  authorEmail: string;
  consent: boolean;
  website: string;
};

const EMPTY_FORM: FormState = {
  rating: null,
  title: '',
  body: '',
  authorName: '',
  authorEmail: '',
  consent: false,
  website: '',
};

export function ReviewForm({ slug }: ReviewFormProps) {
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const mountedAt = useRef<number>(Date.now());

  const update = <K extends keyof FormState>(field: K, value: FormState[K]) => {
    setForm((current) => ({ ...current, [field]: value }));
  };

  const validate = (): string | null => {
    if (form.rating === null) return 'Selecciona una puntuación.';
    if (form.title.trim().length < TITLE_MIN) {
      return `El título debe tener al menos ${TITLE_MIN} caracteres.`;
    }
    if (form.body.trim().length < BODY_MIN) {
      return `El comentario debe tener al menos ${BODY_MIN} caracteres.`;
    }
    if (form.authorName.trim().length < NAME_MIN) {
      return `El nombre debe tener al menos ${NAME_MIN} caracteres.`;
    }
    if (!form.consent) {
      return 'Debes aceptar el consentimiento para enviar tu opinión.';
    }
    return null;
  };

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const validationError = validate();
    if (validationError !== null) {
      setError(validationError);
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const response = await fetch(
        `/api/v1/products/${encodeURIComponent(slug)}/reviews`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            rating: form.rating,
            title: form.title.trim(),
            body: form.body.trim(),
            authorName: form.authorName.trim(),
            authorEmail:
              form.authorEmail.trim().length === 0 ? null : form.authorEmail.trim(),
            consent: true,
            website: form.website,
            elapsedMs: Math.max(0, Math.round(Date.now() - mountedAt.current)),
          }),
        },
      );
      const payload = (await response.json().catch(() => null)) as {
        status?: string;
        error?: { code?: string };
      } | null;
      if (response.ok && payload?.status === 'PENDING') {
        setSuccess(true);
        setForm(EMPTY_FORM);
        return;
      }
      setError(
        publicReviewMessage(payload?.error?.code ?? '', 'No se pudo enviar la opinión.'),
      );
    } catch {
      setError('No se pudo enviar la opinión. Inténtalo de nuevo.');
    } finally {
      setSubmitting(false);
    }
  };

  const reset = () => {
    setSuccess(false);
    setError(null);
    mountedAt.current = Date.now();
  };

  if (success) {
    return (
      <div
        role="status"
        className="rounded-card border border-surface-alt bg-white p-5 shadow-soft"
      >
        <p className="font-[family-name:var(--font-serif)] text-xl text-ink">
          Gracias, tu opinión está en revisión.
        </p>
        <p className="mt-2 text-sm text-ink">
          Se publicará si la tienda la aprueba.
        </p>
        <button
          type="button"
          onClick={reset}
          className="mt-4 rounded-pill border border-primary px-5 py-2.5 text-sm font-semibold text-primary transition-colors duration-200 hover:bg-surface-alt"
        >
          Enviar otra opinión
        </button>
      </div>
    );
  }

  return (
    <form
      id="opinar"
      onSubmit={onSubmit}
      aria-labelledby="review-form-title"
      className="grid gap-4 rounded-card border border-surface-alt bg-white p-5 shadow-soft"
    >
      <div>
        <h3
          id="review-form-title"
          className="font-[family-name:var(--font-serif)] text-xl text-ink"
        >
          Cuéntanos tu experiencia
        </h3>
        <p className="mt-1 text-sm text-ink/75">
          Tu opinión se revisa antes de publicarse. Los campos con * son
          obligatorios.
        </p>
      </div>

      <div aria-live="polite">
        {error !== null ? (
          <p
            role="alert"
            className="rounded-small bg-surface-alt px-3 py-2 text-sm text-ink"
          >
            {error}
          </p>
        ) : null}
      </div>

      <fieldset className="grid gap-1.5">
        <legend className={labelClass}>Puntuación *</legend>
        <div className="flex items-center gap-1">
          {RATING_VALUES.map((value) => (
            <label
              key={value}
              className="relative cursor-pointer rounded-small p-0.5 transition-colors duration-200 hover:bg-surface-alt"
            >
              {/*
                The radio covers the star (transparent, not `sr-only`) so it has
                a real hit target for mouse and keyboard; the star is purely
                visual and gets its selected/focus state from `peer-*`.
              */}
              <input
                type="radio"
                name="rating"
                value={value}
                checked={form.rating === value}
                onChange={() => update('rating', value)}
                aria-label={`${value} de 5 estrellas`}
                className="peer absolute inset-0 h-7 w-7 cursor-pointer opacity-0"
              />
              <StarIcon
                className={`h-7 w-7 text-ink/30 transition-colors duration-200 peer-checked:text-accent peer-focus-visible:text-accent ${
                  form.rating !== null && value <= form.rating ? 'text-accent' : ''
                }`}
              />
            </label>
          ))}
        </div>
      </fieldset>

      <div className="grid gap-1.5">
        <label htmlFor="review-title" className={labelClass}>
          Título *
        </label>
        <input
          id="review-title"
          type="text"
          required
          minLength={TITLE_MIN}
          maxLength={TITLE_MAX}
          value={form.title}
          onChange={(event) => update('title', event.target.value)}
          className={inputClass}
        />
      </div>

      <div className="grid gap-1.5">
        <label htmlFor="review-body" className={labelClass}>
          Comentario *
        </label>
        <textarea
          id="review-body"
          required
          minLength={BODY_MIN}
          maxLength={BODY_MAX}
          rows={4}
          value={form.body}
          onChange={(event) => update('body', event.target.value)}
          aria-describedby="review-body-counter"
          className={inputClass}
        />
        <p id="review-body-counter" className="text-xs text-ink/70">
          {form.body.length} / {BODY_MAX} caracteres
        </p>
      </div>

      <div className="grid gap-1.5">
        <label htmlFor="review-name" className={labelClass}>
          Nombre *
        </label>
        <input
          id="review-name"
          type="text"
          required
          minLength={NAME_MIN}
          maxLength={NAME_MAX}
          value={form.authorName}
          onChange={(event) => update('authorName', event.target.value)}
          className={inputClass}
        />
      </div>

      <div className="grid gap-1.5">
        <label htmlFor="review-email" className={labelClass}>
          Correo electrónico (opcional)
        </label>
        <input
          id="review-email"
          type="email"
          maxLength={EMAIL_MAX}
          value={form.authorEmail}
          onChange={(event) => update('authorEmail', event.target.value)}
          aria-describedby="review-email-hint"
          className={inputClass}
        />
        <p id="review-email-hint" className="text-xs text-ink/70">
          No se publica; es opcional y solo se usa para avisarte sobre tu reseña.
        </p>
      </div>

      <div className="grid gap-1.5">
        <label className="flex items-start gap-2 text-sm text-ink">
          <input
            id="review-consent"
            type="checkbox"
            checked={form.consent}
            onChange={(event) => update('consent', event.target.checked)}
            className="mt-0.5 h-4 w-4 rounded-[0.2rem] border-surface-alt"
          />
          <span>
            Acepto que mi opinión se publique y el tratamiento de mis datos
            conforme a la{' '}
            <a
              href="/privacidad"
              className="font-medium text-primary underline underline-offset-4"
            >
              política de privacidad
            </a>
            . *
          </span>
        </label>
      </div>

      {/*
        Honeypot: real users never see or fill this field. A non-empty value is
        discarded silently by the server. `display:none` keeps it out of the
        accessibility tree and out of the tab order.
      */}
      <input
        type="text"
        name="website"
        value={form.website}
        onChange={(event) => update('website', event.target.value)}
        tabIndex={-1}
        autoComplete="off"
        aria-hidden="true"
        className="hidden"
      />

      <div>
        <button
          type="submit"
          disabled={submitting}
          className="rounded-pill bg-primary px-5 py-2.5 text-sm font-semibold text-white transition-colors duration-200 hover:bg-primary-hover disabled:opacity-60"
        >
          {submitting ? 'Enviando…' : 'Enviar opinión'}
        </button>
      </div>
    </form>
  );
}
