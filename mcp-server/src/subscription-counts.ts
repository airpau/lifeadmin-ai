// Shared by the local and hosted finance tools. This module deliberately has
// no SDK dependencies. These requests return counts only, never customer rows.
export async function subscriptionCounts(
  { url, key }: { url: string; key: string },
  now: number,
  testUserIds: string[],
) {
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/London",
    year: "numeric", month: "2-digit", day: "2-digit",
  }).format(now);
  // Add calendar days after finding today's UK date, even across a clock change.
  const end = new Date(today + "T00:00:00Z");
  end.setUTCDate(end.getUTCDate() + 7);
  const endExclusive = end.toISOString().slice(0, 10);

  async function count(table: "subscriptions" | "subscriptions_expiring_soon", params: URLSearchParams) {
    if (testUserIds.length) params.set("user_id", `not.in.(${testUserIds.join(",")})`);
    try {
      const response = await fetch(`${url}/rest/v1/${table}?${params}`, {
        method: "HEAD",
        headers: { apikey: key, Authorization: `Bearer ${key}`, Prefer: "count=exact" },
        cache: "no-store",
      });
      if (response.ok) {
        const total = response.headers.get("content-range")?.match(/\/(\d+)$/)?.[1];
        if (total !== undefined) return Number(total);
      }
    } catch {
      // An unavailable optional aggregate should not hide the revenue summary.
    }
    return "unavailable";
  }

  const due = new URLSearchParams({
    select: "id",
    status: "eq.active",
    amount: "gt.0",
    dismissed_at: "is.null",
    archived_at: "is.null",
    or: "(detection_status.is.null,detection_status.neq.dismissed_by_system)",
  });
  due.append("next_billing_date", `gte.${today}`);
  due.append("next_billing_date", `lt.${endExclusive}`);
  const [expiring, upcoming] = await Promise.all([
    count("subscriptions_expiring_soon", new URLSearchParams({ select: "subscription_id" })),
    count("subscriptions", due),
  ]);

  return { subscriptions_expiring_soon: expiring, upcoming_payments_next_7d: upcoming };
}
