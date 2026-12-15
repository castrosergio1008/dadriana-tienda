import { defineConfig, devices } from '@playwright/test';

// Admin UI E2E (DD-MEDIA-01 F2.6/F2.7). This suite is separate from the
// storefront E2E because it needs the admin flags enabled and a real local
// PostgreSQL database for sessions, media rows and assignments. It never runs
// against a deployed environment: the baseURL is always the local webServer.
const localBaseURL = 'http://127.0.0.1:3000';

// Throwaway local-only admin credentials. The hash is bcrypt cost 12 for the
// password `test-admin-password`; it is a test fixture, never a real secret.
const adminPasswordHash = '$2b$12$yfYpgpoYifgiIbDlB4D7T.g0znTIGTkc/HP583kEUqe1xsE4k2adi';

export default defineConfig({
  testDir: './tests/admin-e2e',
  fullyParallel: false,
  // One worker: the specs share the local database and mutate the same rows, so
  // files must run sequentially.
  workers: 1,
  // A flaky test is never retried into a green result (project policy).
  retries: 0,
  // `.only` must never reach a CI run through this suite (L1), even locally.
  forbidOnly: true,
  reporter: 'list',
  timeout: 60_000,
  // Dev-mode routes compile on first hit; assertions get a generous budget.
  expect: { timeout: 15_000 },
  use: {
    baseURL: localBaseURL,
    trace: 'on-first-retry',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'npm run dev -- --hostname 127.0.0.1 --port 3000',
    url: localBaseURL,
    reuseExistingServer: false,
    timeout: 180_000,
    env: {
      DATABASE_URL: 'postgresql://mvp:mvp@127.0.0.1:5432/mvp_test',
      NEXT_PUBLIC_SITE_URL: 'http://127.0.0.1:3000',
      NEXT_PUBLIC_MEDIA_CDN_HOST: 'pub-example.r2.dev',
      MEDIA_ADMIN_ENABLED: 'true',
      MEDIA_UPLOAD_ENABLED: 'true',
      ADMIN_USERNAME: 'admin',
      ADMIN_PASSWORD_HASH: adminPasswordHash,
      ADMIN_SESSION_SECRET: 'admin-e2e-session-secret-32-bytes-min',
      ADMIN_IP_HASH_SALT: 'admin-e2e-ip-salt-32-bytes-min',
      ADMIN_DEV_BYPASS: 'false',
      // DD-CAT-02: the admin E2E suite covers the review queue and the public
      // submission form, so reviews are enabled here (they stay off by
      // default in every other environment).
      REVIEWS_ENABLED: 'true',
      NEXT_TELEMETRY_DISABLED: '1',
    },
  },
});
