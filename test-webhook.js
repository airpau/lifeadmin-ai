import assert from 'node:assert/strict';
import { POST } from './src/app/api/telegram/user-webhook/route.ts';

assert.equal(typeof POST, 'function');
