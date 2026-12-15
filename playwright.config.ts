import { defineConfig } from '@playwright/test';

const port = 3567;
const baseURL = 'http://127.0.0.1:' + port;

export default defineConfig({
  testDir: './e2e',
  timeout: 45_000,
  workers: 2,
  use: {
    baseURL,
    channel: process.env.PLAYWRIGHT_CHANNEL,
    reducedMotion: 'reduce',
    trace: 'retain-on-failure',
  },
  webServer: [{
    command: 'node e2e/supabase-stub.mjs',
    url: 'http://127.0.0.1:54329/health',
    reuseExistingServer: false,
  }, {
    timeout: 180_000,
    command: 'npm run build && npm run start -- --port ' + port + ' --hostname 127.0.0.1',
    url: baseURL,
    reuseExistingServer: process.env.PLAYWRIGHT_REUSE_SERVER === '1',
    env: {
      NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54329',
      NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon-placeholder',
      SUPABASE_SERVICE_ROLE_KEY: 'server-placeholder',
      NEXT_PUBLIC_APP_URL: baseURL,
      RESEND_API_KEY: 're_test_placeholder',
      STRIPE_SECRET_KEY: 'sk_test_placeholder',
      ANTHROPIC_API_KEY: 'test-placeholder',
      NEXT_TELEMETRY_DISABLED: '1',
      POSTHOG_API_KEY: '',
    },
  }],
});
