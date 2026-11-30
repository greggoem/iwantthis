-- Pour l'organisateur : parmi les invitations en attente, lesquelles correspondent déjà à un compte
-- (il a lui-même saisi ces adresses, et add_event_invite le lui dit déjà à l'ajout).
create or replace function public.event_invite_accounts(p_event uuid)
returns table (invite_id uuid, has_account boolean)
language sql stable security definer set search_path = public as $$
  select i.id, (not i.kid and exists (
           select 1 from auth.users u join profiles p on p.id = u.id where lower(u.email) = i.email))
  from event_invites i
  where i.event_id = p_event and public.is_event_creator(p_event)
$$;
revoke all on function public.event_invite_accounts(uuid) from public, anon;
grant execute on function public.event_invite_accounts(uuid) to authenticated;
