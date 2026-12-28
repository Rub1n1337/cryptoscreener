-- «Тренд BTC и ETH» on paper (docs/PLAN-BOT-RULES.md, section 11). Applied 28.12.2026 (migration trend_paper), the owner's «Да, запускай».
-- Adds three tables, one function and one cron job; touches nothing of the shared bot. Apply first, then deploy the function `trend`.
-- To pause: update public.trend_state set enabled = false; to remove the job: select cron.unschedule('trend-paper');

create table if not exists public.trend_state (
  id int primary key default 1 check (id = 1),
  enabled boolean not null default true,
  start_balance double precision not null default 10000,
  start_day date not null,            -- the first purchase, at this day's 00:00 UTC open
  last_day date,                      -- the last day traded; null before the first purchase
  cash double precision not null default 10000,
  btc_qty double precision not null default 0,
  eth_qty double precision not null default 0,
  checked_at timestamptz,
  last_error text
);
create table if not exists public.trend_days (   -- one row for each closed day
  day date primary key,
  equity double precision not null,
  cash double precision not null,
  btc_qty double precision not null,
  eth_qty double precision not null,
  btc_close double precision not null,
  eth_close double precision not null
);
create table if not exists public.trend_trades (
  day date not null,
  sym text not null check (sym in ('BTCUSDT', 'ETHUSDT')),
  side text not null check (side in ('buy', 'sell')),
  qty double precision not null,
  price double precision not null,    -- slippage included
  fee double precision not null,
  windows int not null,               -- how many of the nine windows are on
  target double precision not null,   -- the coin's wanted share of the account
  primary key (day, sym)
);

-- closed to the site until a screen for it is agreed: no policies, no grants
alter table public.trend_state enable row level security;
alter table public.trend_days enable row level security;
alter table public.trend_trades enable row level security;
revoke all on public.trend_state, public.trend_days, public.trend_trades from anon, authenticated;

-- tomorrow, never today: buying at an open that is already hours old would be hindsight
insert into public.trend_state (id, start_day) values (1, (now() at time zone 'utc')::date + 1) on conflict (id) do nothing;

create or replace function public.trend_commit(p_prev date, p_last date, p_cash double precision, p_btc double precision, p_eth double precision, p_days jsonb, p_trades jsonb)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  perform 1 from trend_state where id = 1 and enabled and last_day is not distinct from p_prev for update;
  if not found then return false; end if;   -- another run did this day, or it was paused
  insert into trend_days (day, equity, cash, btc_qty, eth_qty, btc_close, eth_close)
    select day, equity, cash, btc_qty, eth_qty, btc_close, eth_close from jsonb_populate_recordset(null::trend_days, p_days);
  insert into trend_trades (day, sym, side, qty, price, fee, windows, target)
    select day, sym, side, qty, price, fee, windows, target from jsonb_populate_recordset(null::trend_trades, p_trades);
  update trend_state set last_day = p_last, cash = p_cash, btc_qty = p_btc, eth_qty = p_eth, checked_at = now(), last_error = null where id = 1;
  return true;
end $$;
revoke all on function public.trend_commit(date, date, double precision, double precision, double precision, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.trend_commit(date, date, double precision, double precision, double precision, jsonb, jsonb) to service_role;

-- hourly: a failed night is made up an hour later at the same prices
select cron.schedule(
  'trend-paper',
  '7 * * * *',
  $$
  select net.http_post(
    url := 'https://aumldylzccbmddavtrqe.supabase.co/functions/v1/trend',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-bot-token', (select token from public.bot_secret where id = 1)),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000
  );
  $$
);
