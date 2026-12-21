'use client';

// Focuses the review form from the empty state. Kept as a tiny client
// component so the server-rendered empty message needs no JavaScript.

export function ReviewEmptyCta() {
  const focusForm = () => {
    const form = document.getElementById('opinar');
    if (form === null) return;
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    form.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' });
    const target = form.querySelector<HTMLElement>('input, textarea, button');
    target?.focus({ preventScroll: true });
  };

  return (
    <button
      type="button"
      onClick={focusForm}
      className="rounded-pill bg-primary px-5 py-2.5 text-sm font-semibold text-white transition-colors duration-200 hover:bg-primary-hover"
    >
      Escribir mi opinión
    </button>
  );
}
