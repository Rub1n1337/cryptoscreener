-- Production monitoring (docs/PLAN-DEV-QUALITY.md, item 4). Applied 11.12.2026 (migration prod_monitor).
-- 1. bot_watchdog() (cron 'bot-watchdog', every 5 minutes — unchanged) now watches four things, one incident each:
--      bot        — no successful run of the shared bot for 10 minutes (the function doesn't start, or every run fails);
--      collector  — its /health failed twice in a row, or 80% of the bot's runs in 15 minutes said «коллектор: …»;
--      site       — the site's page failed twice in a row (not 200, or the page lacks its main script);
--    and tells tg_config.alert_chat once when an incident starts and once when it ends: no hourly repeats as before.
--    The collector was down 06.11–09.11 while the old check only looked at what the bot said about it.
--    The addresses live in public.watch, one row each: to move the collector (Hetzner) or the site (sigmaradar.app) —
--      update public.watch set url = 'https://…/health' where name = 'collector';
--    An empty url switches that check off. The answers come through pg_net: a request is sent in one run and read in the
--    next (5 minutes later), so a check that answers late counts as failed.
-- 2. client_errors: browser JavaScript errors from the site (app/errlog.js). Written only through log_client_error():
--    no personal data (no account, no address, no full browser string), the same error within an hour adds to its count,
--    20 reports an hour per address (the address itself is not stored: rl keeps its hash for an hour), 300 new rows an hour
--    overall, kept 14 days (cleared by bot_watchdog).

create table if not exists public.watch (
  name text primary key,
  url text not null default '',
  must text,                         -- text the answer has to contain
  req bigint,                        -- pg_net request sent by the last run
  fails int not null default 0,      -- failed answers in a row
  down boolean not null default false,
  since timestamptz                  -- when the current incident (or the last recovery) began
);
alter table public.watch enable row level security;
revoke all on public.watch from anon, authenticated;
insert into public.watch (name, url, must) values
  ('collector', 'https://cryptoscreener-production-f6ba.up.railway.app/health', '"ok":true'),
  ('site', 'https://cryptoscreener-topaz.vercel.app/', 'app/main.js'),
  ('bot', '', null)
on conflict (name) do nothing;
-- the incidents the old function had open carry over, so the switch doesn't send a second «down» or a lone «back»
update public.watch w set down = true, since = coalesce(c.alert_at, now()) from public.tg_config c where c.id = 1 and c.alert_down and w.name = 'bot';
update public.watch w set down = true, since = coalesce(c.coll_at, now()) from public.tg_config c where c.id = 1 and c.coll_down and w.name = 'collector';

create table if not exists public.client_errors (
  id bigserial primary key,
  at timestamptz not null default now(),
  last_at timestamptz not null default now(),
  n int not null default 1,
  fp text not null,                  -- md5 of message, file and line: the same error is counted, not stored again
  msg text not null,
  src text,                          -- file path on the site, no query
  line int,
  col int,
  stack text,
  ver text,                          -- the site's version (#ver)
  page text,                         -- the section (#market), nothing after it
  ua text                            -- browser family and platform only, e.g. «Safari iOS»
);
create index if not exists client_errors_fp on public.client_errors (fp, last_at desc);
create index if not exists client_errors_at on public.client_errors (at);
alter table public.client_errors enable row level security;
revoke all on public.client_errors from anon, authenticated;

create or replace function public.log_client_error(p_msg text, p_src text default null, p_line int default null, p_col int default null,
  p_stack text default null, p_ver text default null, p_page text default null, p_ua text default null)
returns void language plpgsql security definer set search_path = public, extensions as $$
declare m text := left(coalesce(p_msg, ''), 300); s text := left(split_part(split_part(coalesce(p_src, ''), '?', 1), '#', 1), 200);
  f text; hit bigint;
begin
  if m = '' then return; end if;
  if not _rl('ce:' || md5(_client_ip()), 20, interval '1 hour') then return; end if;
  f := md5(m || '|' || s || '|' || coalesce(p_line, 0));
  update client_errors set n = n + 1, last_at = now() where id = (select id from client_errors where fp = f and last_at > now() - interval '1 hour' order by last_at desc limit 1) returning id into hit;
  if hit is not null then return; end if;
  if (select count(*) from client_errors where at > now() - interval '1 hour') >= 300 then return; end if;
  insert into client_errors (fp, msg, src, line, col, stack, ver, page, ua) values (f, m, nullif(s, ''), p_line, p_col,
    left(regexp_replace(coalesce(p_stack, ''), '\?[^\s):]*', '', 'g'), 1500), left(p_ver, 20), left(split_part(coalesce(p_page, ''), '?', 1), 30), left(p_ua, 40));
end $$;
revoke all on function public.log_client_error(text, text, int, int, text, text, text, text) from public;
grant execute on function public.log_client_error(text, text, int, int, text, text, text, text) to anon, authenticated;

-- one incident: says «down» once when it starts and «back» once when it ends
create or replace function public._watch_flip(p_name text, p_bad boolean, p_down text, p_up text) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare c record; w record; txt text;
begin
  select * into w from watch where name = p_name for update;
  if w is null or p_bad = w.down then return; end if;
  update watch set down = p_bad, since = now() where name = p_name;
  select * into c from tg_config where id = 1;
  if c is null or not c.enabled or c.bot_token is null or c.alert_chat is null then return; end if;
  txt := case when p_bad then p_down else p_up || coalesce(' Перерыв ' || case when now() - w.since >= interval '2 hours'
    then floor(extract(epoch from now() - w.since) / 3600) || ' ч.' else floor(extract(epoch from now() - w.since) / 60) || ' мин.' end, '') end;
  perform net.http_post(url := 'https://api.telegram.org/bot' || c.bot_token || '/sendMessage',
    body := jsonb_build_object('chat_id', c.alert_chat, 'text', txt), headers := '{"Content-Type": "application/json"}'::jsonb,
    timeout_milliseconds := 10000);
end $$;
revoke all on function public._watch_flip(text, boolean, text, text) from public, anon, authenticated;

-- reads the answer to the last request of a watch row and sends the next one; true when the check is failing (2 in a row)
create or replace function public._watch_http(p_name text) returns boolean
language plpgsql security definer set search_path = public, extensions as $$
declare w record; r record; good boolean; nf int;
begin
  select * into w from watch where name = p_name for update;
  if w is null or coalesce(w.url, '') = '' then
    if w is not null then update watch set req = null, fails = 0 where name = p_name; end if;
    return false;
  end if;
  if w.req is not null then
    select status_code, content, timed_out, error_msg into r from net._http_response where id = w.req;
    good := r.status_code = 200 and (w.must is null or position(w.must in coalesce(r.content, '')) > 0);
    nf := case when coalesce(good, false) then 0 else w.fails + 1 end;
  else nf := w.fails; end if;
  update watch set fails = nf, req = net.http_get(url := w.url, timeout_milliseconds := 15000) where name = p_name;
  return nf >= 2;
end $$;
revoke all on function public._watch_http(text) from public, anon, authenticated;

create or replace function public.bot_watchdog() returns void language plpgsql security definer set search_path = public, extensions as $function$
declare last_ok timestamptz; last_any record; idle int; total int; bad int; scan_bad boolean; health_bad boolean; last_err text;
  site_bad boolean;
begin
  -- the shared bot: a successful run in the last 10 minutes
  select max(ts) into last_ok from bot_runs where ok and ts > now() - interval '1 day';
  select ts, error into last_any from bot_runs order by ts desc limit 1;
  idle := floor(extract(epoch from now() - coalesce(last_ok, now() - interval '1 day')) / 60);
  perform _watch_flip('bot', idle >= 10,
    case when last_any.ts > now() - interval '5 minutes'
      then '⚠️ Прогоны общего бота падают уже ' || idle || ' мин.' || coalesce(E'\nПоследняя ошибка: ' || left(last_any.error, 300), '')
      else '⚠️ Общий бот не запускается уже ' || idle || E' мин.\nПроверьте pg_cron (shared-bot-every-minute) и функцию bot в Supabase.' end,
    '✅ Общий бот снова работает.');

  -- the collector: its own /health, and what the bot's runs say about it
  health_bad := _watch_http('collector');
  select count(*), count(*) filter (where error like 'коллектор:%') into total, bad from bot_runs where ok and ts > now() - interval '15 minutes';
  scan_bad := total >= 10 and bad >= 0.8 * total;
  if scan_bad then select error into last_err from bot_runs where ok and error like 'коллектор:%' order by ts desc limit 1; end if;
  perform _watch_flip('collector', health_bad or scan_bad,
    '⚠️ Коллектор не отвечает' || case when health_bad then ' (/health)' else '' end || '.' ||
      case when scan_bad then E'\nБот считает всё сам: медленнее, и при многих ботах может не успевать за минуту.' ||
        coalesce(E'\nПоследняя ошибка: ' || left(substr(last_err, 12), 200), '') ||
        E'\nПроверьте, что сервис запущен и SCAN_TOKEN совпадает с bot_secret.scan.'
      else E'\nПроверьте сервис и лимит расходов хостинга.' end,
    '✅ Коллектор снова отвечает.');

  -- the site
  site_bad := _watch_http('site');
  perform _watch_flip('site', site_bad, '⚠️ Сайт не открывается: ' || (select url from watch where name = 'site'), '✅ Сайт снова открывается.');

  delete from client_errors where at < now() - interval '14 days';
end $function$;
revoke all on function public.bot_watchdog() from public, anon, authenticated;
