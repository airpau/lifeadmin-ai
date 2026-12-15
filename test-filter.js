import assert from 'node:assert/strict';
import { createClient } from '@supabase/supabase-js';

assert.equal(typeof createClient, 'function');
