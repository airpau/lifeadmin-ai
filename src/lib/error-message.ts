/** Supabase sometimes rejects with a plain object instead of an Error. */
export function errorMessage(error: unknown, fallback = 'Unknown error'): string {
  if (typeof error === 'object' && error !== null && 'message' in error &&
      typeof error.message === 'string') {
    return error.message;
  }
  return fallback;
}
