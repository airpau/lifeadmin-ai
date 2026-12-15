import assert from 'node:assert/strict';
import { test } from 'node:test';
import { errorMessage } from '../lib/error-message';

test('errorMessage reads Error and plain Supabase error messages', () => {
  assert.equal(errorMessage(new Error('timeout')), 'timeout');
  assert.equal(errorMessage({ message: 'missing row', code: 'PGRST116' }), 'missing row');
  assert.equal(errorMessage({ message: '' }, 'failed'), '');
});

test('errorMessage does not expose arbitrary thrown values', () => {
  for (const value of [null, undefined, 42, 'raw value', { message: 42 }, { details: 'internal' }]) {
    assert.equal(errorMessage(value), 'Unknown error');
    assert.equal(errorMessage(value, 'Try again'), 'Try again');
  }
});
