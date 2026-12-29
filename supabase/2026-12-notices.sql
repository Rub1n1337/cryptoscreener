-- Applied 29.12.2026 (migration notices).
-- The owner's messages on the site (app/notice.js): one short note every signed-in visitor sees once, in the window at the
-- bottom of the page. Written from the owner's profile window, no release needed.
-- Read: signed in only, and only while the message is up (RLS). Write: only through notice_put / notice_end, which ask
-- profiles.is_owner; no table rights beyond select. One message is up at a time: a new one ends the one before it.
-- The id grows, and the site remembers the last id a person closed (sr_notice in the profile): an edit keeps the id, so those
-- who closed the message don't see it again; a new message has a new id.
create table if not exists public.notices (
  id bigint generated always as identity primary key,
  title text not null check (title = btrim(title) and char_length(title) between 1 and 60),
  body text not null default '' check (char_length(body) <= 300),
  btn text not null default '' check (char_length(btn) <= 24),
  link text not null default '' check (link = '' or (link ~ '^https://[^[:space:]]+$' and char_length(link) <= 300)),
  important boolean not null default false,
  days int not null default 3 check (days in (0, 1, 3, 7)),   -- how long it stays up; 0 — until taken down
  created_at timestamptz not null default now(),
  ends_at timestamptz                                          -- null — until taken down
);
alter table public.notices enable row level security;
revoke all on public.notices from anon, authenticated;
grant select on public.notices to authenticated;
drop policy if exists notices_up on public.notices;
create policy notices_up on public.notices for select to authenticated using (ends_at is null or ends_at > now());

-- p_id null — a new message (the one that was up ends); else an edit of the one that is up: its end moves only with another p_days
create or replace function public.notice_put(p_title text, p_body text, p_btn text, p_link text, p_important boolean, p_days int, p_id bigint default null)
returns bigint language plpgsql security definer set search_path to 'public' as $$
declare v bigint; e timestamptz := case when p_days = 0 then null else now() + make_interval(days => p_days) end;
begin
  if not exists (select 1 from profiles where id = auth.uid() and is_owner) then raise exception 'forbidden'; end if;
  if p_id is not null then
    update notices set title = btrim(p_title), body = btrim(p_body), btn = btrim(p_btn), link = btrim(p_link), important = p_important,
      ends_at = case when days = p_days then ends_at else e end, days = p_days
    where id = p_id and (ends_at is null or ends_at > now()) returning id into v;
    if v is null then raise exception 'ended'; end if;
    return v;
  end if;
  perform pg_advisory_xact_lock(hashtext('notices'));   -- two tabs at once: still one message up
  update notices set ends_at = now() where ends_at is null or ends_at > now();
  insert into notices (title, body, btn, link, important, days, ends_at)
    values (btrim(p_title), btrim(p_body), btrim(p_btn), btrim(p_link), p_important, p_days, e) returning id into v;
  return v;
end $$;

create or replace function public.notice_end(p_id bigint)
returns void language plpgsql security definer set search_path to 'public' as $$
begin
  if not exists (select 1 from profiles where id = auth.uid() and is_owner) then raise exception 'forbidden'; end if;
  update notices set ends_at = now() where id = p_id and (ends_at is null or ends_at > now());
end $$;
revoke all on function public.notice_put(text, text, text, text, boolean, int, bigint), public.notice_end(bigint) from public, anon;
grant execute on function public.notice_put(text, text, text, text, boolean, int, bigint), public.notice_end(bigint) to authenticated;
