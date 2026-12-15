import fs from 'node:fs';
import dotenv from 'dotenv';

if (!process.env.SUPABASE_URL && fs.existsSync('.env')) {
  dotenv.config();
}
console.log('Supabase URL configured:', Boolean(process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL));
