// Accessible star rating display shared by the storefront PDP and the admin
// moderation screen. Server-safe: it only renders SVG, no client state.

type ReviewStarsProps = {
  rating: number;
  /** Accessible description, e.g. "4 de 5 estrellas". */
  label: string;
  className?: string;
};

export function ReviewStars({ rating, label, className }: ReviewStarsProps) {
  return (
    <span
      role="img"
      aria-label={label}
      className={`inline-flex items-center gap-0.5 text-accent ${className ?? ''}`}
    >
      {([1, 2, 3, 4, 5] as const).map((star) => (
        <svg
          key={star}
          viewBox="0 0 24 24"
          aria-hidden="true"
          focusable="false"
          className={`h-4 w-4 ${star <= rating ? 'fill-current' : 'fill-ink/20'}`}
        >
          <path d="M12 2.5l2.9 5.9 6.5.95-4.7 4.58 1.11 6.47L12 17.35l-5.81 3.05 1.11-6.47L2.6 9.35l6.5-.95L12 2.5z" />
        </svg>
      ))}
    </span>
  );
}
