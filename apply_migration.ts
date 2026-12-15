// Local preview only. Applying DDL requires the normal Supabase migration workflow.
import fs from 'node:fs';
import path from 'node:path';

const migration = path.join('supabase', 'migrations', '20260415000000_automatic_pro_trials.sql');
const sql = fs.readFileSync(migration, 'utf8');
if (!sql.trim()) throw new Error('Migration file is empty');
console.log(`Preview only. Read ${sql.length} characters from ${migration}. No SQL was executed.`);
