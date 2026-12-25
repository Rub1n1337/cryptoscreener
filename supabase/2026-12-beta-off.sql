-- The closed «Beta» has been open to everyone since v4: the site no longer calls its access-code functions, but the database still let
-- anyone call two of them and a signed-in person four more. Nobody but the service role may now. Nothing is deleted: the tables
-- beta_keys / beta_admin / beta_fails and the functions stay (undo: grant execute … to the role that had it, the list below).
-- Applied 25.12.2026 (migration beta_off), just before the release of 4.1.
-- Before: beta_owner, beta_redeem — anon and authenticated; beta_issue, beta_list, beta_me, beta_revoke — authenticated.
revoke execute on function public.beta_owner(text), public.beta_redeem(text), public.beta_issue(text, integer, text),
  public.beta_list(text), public.beta_me(), public.beta_revoke(text, uuid) from public, anon, authenticated;
