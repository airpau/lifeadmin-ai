import assert from 'node:assert/strict';
import { test } from 'node:test';
import { exportRecord } from '../src/lib/account-export';

test('a personal archive retains dates and amounts without reusable credentials', () => {
  const data = { id: 'example', amount: 32, consent_expires_at: '2026-05-01', consent_status: 'expired' };
  const row = { ...data, access_token: 'never', consent_token: 'never', refresh_token: 'never',
    token_expires_at: 'never', yapily_consent_request_id: 'never', google_purchase_token: 'never',
    hosted_consent_id: 'never', revoke_last_error: 'never', client_secret: 'never' };
  assert.deepEqual(exportRecord(row), data);
  assert.equal(row.consent_token, 'never');
});
