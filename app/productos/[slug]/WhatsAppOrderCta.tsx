'use client';

// DD-CAT-02 §4.5.2 / §9.1: the order CTA stays a plain anchor (no JS required
// to open WhatsApp) and pushes `whatsapp_click` on click without blocking the
// navigation. The event contract lives in `lib/analytics-events.ts`, which is
// a no-op when no dataLayer exists.

import { trackWhatsappClick, type AnalyticsCtaState } from '@/lib/analytics-events';

type WhatsAppOrderCtaProps = {
  href: string;
  label: string;
  itemId: string;
  itemName: string;
  ctaState: AnalyticsCtaState;
};

function WhatsAppIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      focusable="false"
      className={className}
    >
      <path d="M12.04 2c-5.46 0-9.9 4.44-9.9 9.9 0 1.75.46 3.45 1.32 4.95L2 22l5.3-1.38a9.87 9.87 0 0 0 4.74 1.21h.01c5.46 0 9.9-4.44 9.9-9.9 0-2.64-1.03-5.13-2.9-7.01A9.83 9.83 0 0 0 12.04 2zm0 1.8c2.16 0 4.19.84 5.72 2.37a8.06 8.06 0 0 1 2.37 5.72c0 4.47-3.64 8.1-8.1 8.1a8.1 8.1 0 0 1-4.13-1.13l-.3-.18-3.02.79.8-2.94-.19-.31a8.06 8.06 0 0 1-1.25-4.33c0-4.47 3.64-8.1 8.1-8.1zm-3.5 4.04c-.17 0-.44.06-.67.31-.23.25-.88.86-.88 2.1 0 1.24.9 2.43 1.03 2.6.13.17 1.77 2.7 4.28 3.79.6.26 1.07.41 1.44.53.6.19 1.15.16 1.58.1.48-.07 1.47-.6 1.68-1.18.2-.58.2-1.07.14-1.18-.06-.1-.23-.16-.48-.29-.25-.12-1.47-.72-1.7-.8-.23-.09-.39-.13-.56.12-.17.25-.64.8-.78.97-.14.16-.29.18-.54.06a6.6 6.6 0 0 1-1.95-1.21 7.3 7.3 0 0 1-1.36-1.69c-.14-.25-.02-.38.11-.51.11-.11.25-.29.37-.43.12-.14.16-.25.25-.41.08-.17.04-.31-.02-.43-.06-.12-.55-1.33-.76-1.82-.2-.48-.4-.41-.55-.42l-.47-.01z" />
    </svg>
  );
}

export function WhatsAppOrderCta({
  href,
  label,
  itemId,
  itemName,
  ctaState,
}: WhatsAppOrderCtaProps) {
  // Fire-and-forget: the push never throws into the click path, so a missing
  // dataLayer or a rejected payload cannot prevent opening WhatsApp.
  const handleClick = () => {
    trackWhatsappClick({
      item_id: itemId,
      item_name: itemName,
      cta_state: ctaState,
    });
  };

  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      data-testid="whatsapp-cta"
      onClick={handleClick}
      className="inline-flex items-center gap-2 rounded-pill bg-primary px-6 py-3 text-sm font-semibold text-white transition-colors duration-200 hover:bg-primary-hover"
    >
      <WhatsAppIcon className="h-5 w-5" />
      {label}
    </a>
  );
}
