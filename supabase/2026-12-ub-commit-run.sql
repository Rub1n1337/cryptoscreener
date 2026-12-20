-- 21.12.2026 (audit 19.12, K-7): a personal bot's ub_commit writes only while the run lock is still its own, as bot_commit
-- does (2026-11-bot-commit-run.sql). A step that outlived the 120 s bot_lock could write after the next run had started,
-- putting back positions it had closed and the old balance. The lock lives in bot_state.lock_run (hardening.sql).
-- p_run defaults to null (no check), so the function code deployed before this file keeps working until it is redeployed.
-- The signature changes: the old one is dropped here, otherwise two overloads would be ambiguous; rights as on the old one.
drop function if exists public.ub_commit(uuid, jsonb, jsonb, float8, text, jsonb, timestamptz, int);
create function public.ub_commit(p_bot uuid, p_closed jsonb, p_keep jsonb, p_balance float8, p_profile text, p_regime jsonb,
  p_checked timestamptz, p_gen int default null, p_run text default null) returns boolean
language plpgsql security definer set search_path = public as $$
declare g int;
begin
  if p_run is not null then
    perform 1 from bot_state where id = 1 and lock_run = p_run for update;
    if not found then return false; end if;
  end if;
  select reset_n into g from user_bots where id = p_bot for update;
  if not found then return false; end if;                         -- the bot was deleted meanwhile
  if p_gen is not null and p_gen <> g then return false; end if;  -- reset after the step read the journal
  insert into user_trades (bot_id, id, tclose, data)
    select p_bot, t->>'id', (t->>'tclose')::bigint, t from jsonb_array_elements(coalesce(p_closed, '[]')) t
    on conflict (bot_id, id) do nothing;
  delete from user_positions where bot_id = p_bot and id in (select t->>'id' from jsonb_array_elements(coalesce(p_closed, '[]')) t);
  insert into user_positions (bot_id, id, data)
    select p_bot, p->>'id', p from jsonb_array_elements(coalesce(p_keep, '[]')) p
    on conflict (bot_id, id) do update set data = excluded.data
      || case when user_positions.data ? 'closeReq' then jsonb_build_object('closeReq', true) else '{}'::jsonb end;
  update user_bots set balance = p_balance, checked_at = p_checked, active_profile = p_profile, regime = p_regime, last_error = null where id = p_bot;
  return true;
end $$;
revoke all on function public.ub_commit(uuid, jsonb, jsonb, float8, text, jsonb, timestamptz, int, text) from public, anon, authenticated;

notify pgrst, 'reload schema';
