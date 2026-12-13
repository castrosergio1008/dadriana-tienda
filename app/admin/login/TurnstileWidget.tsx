'use client';

import { useEffect, useRef } from 'react';

// Cloudflare Turnstile explicit-render widget (DD-MEDIA-01 section 4.6.1, C1).
// The site key is public (`NEXT_PUBLIC_TURNSTILE_SITE_KEY`); the server
// re-verifies the token with Siteverify and fails closed in production.
type TurnstileOptions = {
  sitekey: string;
  action?: string;
  callback?: (token: string) => void;
  'expired-callback'?: () => void;
  'error-callback'?: () => void;
};

type TurnstileGlobal = {
  render: (container: HTMLElement, options: TurnstileOptions) => string;
  reset: (widgetId?: string) => void;
  getResponse: (widgetId?: string) => string;
  remove: (widgetId?: string) => void;
};

declare global {
  interface Window {
    turnstile?: TurnstileGlobal;
  }
}

const TURNSTILE_SCRIPT_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js';
const TURNSTILE_SCRIPT_ID = 'cf-turnstile-api';

type TurnstileWidgetProps = {
  siteKey: string | undefined;
  onToken: (token: string) => void;
};

/**
 * Mounts the Turnstile challenge and reports the token through `onToken`.
 * Renders nothing when no site key is configured (local development and the
 * admin E2E runner): the server only enforces Turnstile in production.
 */
export function TurnstileWidget({ siteKey, onToken }: TurnstileWidgetProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const onTokenRef = useRef(onToken);

  useEffect(() => {
    onTokenRef.current = onToken;
  }, [onToken]);

  useEffect(() => {
    if (siteKey === undefined || siteKey.length === 0) return;
    const container = containerRef.current;
    if (container === null) return;

    let cancelled = false;

    const render = () => {
      if (cancelled) return;
      const turnstile = window.turnstile;
      if (turnstile === undefined) return;
      turnstile.render(container, {
        sitekey: siteKey,
        action: 'admin-login',
        callback: (token: string) => onTokenRef.current(token),
        'expired-callback': () => onTokenRef.current(''),
        'error-callback': () => onTokenRef.current(''),
      });
    };

    const existing = document.getElementById(TURNSTILE_SCRIPT_ID);
    if (existing !== null) {
      if (window.turnstile !== undefined) render();
      else existing.addEventListener('load', render, { once: true });
      return () => {
        cancelled = true;
      };
    }

    const script = document.createElement('script');
    script.id = TURNSTILE_SCRIPT_ID;
    script.src = TURNSTILE_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.addEventListener('load', render);
    document.head.appendChild(script);

    return () => {
      cancelled = true;
    };
  }, [siteKey]);

  if (siteKey === undefined || siteKey.length === 0) return null;

  // Plain container: the explicit `turnstile.render` call above owns the
  // challenge, so no `.cf-turnstile` auto-scan attributes are needed.
  return <div ref={containerRef} />;
}
