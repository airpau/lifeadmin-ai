-- Match the existing server RPC contract, including on clean installations.
-- Concurrent requests for a given route must increment a single counter.
alter table public.api_rate_limits enable row level security;
revoke all on table public.api_rate_limits from public, anon, authenticated;
grant select, insert, update, delete on public.api_rate_limits to service_role;

create or replace function public.increment_rate_limit(
  p_ip_hash text, p_route text, p_window_start timestamptz
) returns integer language sql security invoker set search_path = '' as $$
  insert into public.api_rate_limits (ip_hash, route, window_start, request_count)
  values (p_ip_hash, p_route, p_window_start, 1)
  on conflict (ip_hash, route, window_start) do update
    set request_count = api_rate_limits.request_count + 1
  returning request_count;
$$;

revoke execute on function public.increment_rate_limit(text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.increment_rate_limit(text, text, timestamptz) to service_role;

-- Older installations may have this maintenance function. It should never be
-- invoked directly from a browser, even after the import jobs are retired.
do $$ begin
  if to_regprocedure('public.deduplicate_bank_transactions(uuid)') is not null then
    revoke execute on function public.deduplicate_bank_transactions(uuid) from public, anon, authenticated;
    grant execute on function public.deduplicate_bank_transactions(uuid) to service_role;
  end if;
end $$;
