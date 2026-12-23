-- The owner's alerts in words, without emoji (24.12, with the bot's messages: docs/V4-OLD-PARTS.md, Т2). Only the texts of
-- bot_watchdog() change; plain text on purpose: _watch_flip sends no parse_mode, and an error text may hold < and >.
-- NOT applied yet: apply with the release of 4.0 (merge of v4 into main), when the functions with the new messages go out.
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
      then 'Сбой: прогоны общего бота падают ' || idle || ' мин' || coalesce(E'\nПоследняя ошибка: ' || left(last_any.error, 300), '')
      else 'Сбой: общий бот не запускается ' || idle || E' мин\nПроверьте pg_cron (shared-bot-every-minute) и функцию bot в Supabase.' end,
    'Общий бот снова работает.');

  -- the collector: its own /health, and what the bot's runs say about it
  health_bad := _watch_http('collector');
  select count(*), count(*) filter (where error like 'коллектор:%') into total, bad from bot_runs where ok and ts > now() - interval '15 minutes';
  scan_bad := total >= 10 and bad >= 0.8 * total;
  if scan_bad then select error into last_err from bot_runs where ok and error like 'коллектор:%' order by ts desc limit 1; end if;
  perform _watch_flip('collector', health_bad or scan_bad,
    'Сбой: коллектор не отвечает' || case when health_bad then ' (/health)' else '' end ||
      case when scan_bad then E'\nБот считает всё сам: медленнее, и при многих ботах может не успевать за минуту.' ||
        coalesce(E'\nПоследняя ошибка: ' || left(substr(last_err, 12), 200), '') ||
        E'\nПроверьте, что сервис запущен и SCAN_TOKEN совпадает с bot_secret.scan.'
      else E'\nПроверьте сервис и лимит расходов хостинга.' end,
    'Коллектор снова отвечает.');

  -- the site
  site_bad := _watch_http('site');
  perform _watch_flip('site', site_bad, 'Сбой: сайт не открывается' || E'\n' || (select url from watch where name = 'site'), 'Сайт снова открывается.');

  delete from client_errors where at < now() - interval '14 days';
end $function$;
revoke all on function public.bot_watchdog() from public, anon, authenticated;
