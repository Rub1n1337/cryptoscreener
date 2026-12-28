-- 29.12.2026 (docs/PLAN-UNTANGLE-accounts.md, no. 11): a server bot answers only to its own profile. Applied 29.12.2026 (bot_owner_only).
-- Until now a bot without a profile (made before 2.75) opened to whoever knew its secret, and ub_claim handed it to a profile.
-- The signatures stay (p_secret is ignored), so tabs opened before the release keep working. Nothing is deleted here:
-- cleanup_abandoned_bots() removes such bots by itself 90 days after they were last opened.
create or replace function public.ub_auth(p_id uuid, p_secret text) returns boolean
language sql security definer set search_path = public, extensions as $$
  select exists (select 1 from user_bots where id = p_id and user_id = auth.uid());
$$;
revoke all on function public.ub_auth(uuid, text) from public, anon, authenticated;

-- still called by old tabs: the profile's own bot, or a refusal (the tab then forgets the old one)
create or replace function public.ub_claim(p_id uuid, p_secret text) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare v_uid uuid := (select id from profiles where id = auth.uid()); b uuid;
begin
  if v_uid is null then raise exception 'not signed in'; end if;
  select id into b from user_bots where user_id = v_uid;
  if b is null then raise exception 'forbidden'; end if;
  return json_build_object('id', b);
end $$;
revoke all on function public.ub_claim(uuid, text) from public, anon, authenticated;
grant execute on function public.ub_claim(uuid, text) to authenticated;
