import { connection } from 'next/server';

// Calculate all reporting windows against one request-time snapshot.
export async function reportTime() {
  await connection();
  return Date.now();
}
