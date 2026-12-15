/** Process serially so requests updating the same profile cannot overlap. */
export async function applySubscriptionChanges(
  ids: string[],
  save: (id: string) => Promise<{ ok: boolean }>,
) {
  const failed = new Set<string>();
  for (const id of ids) {
    try {
      const result = await save(id);
      if (!result.ok) failed.add(id);
    } catch {
      failed.add(id);
    }
  }
  return failed;
}
