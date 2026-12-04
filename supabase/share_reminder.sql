-- =====================================================================
--  Relance « Partagez votre liste » (kind 'share') : 2 jours après l'inscription,
--  la personne a au moins une envie mais personne avec qui la partager
--  (aucun proche dans un événement, aucune liste partagée, aucune invitation envoyée ou reçue).
--  + Administration : nombre d'événements rejoints et d'invitations en attente par inscrit.
-- =====================================================================

alter table public.reminder_log drop constraint if exists reminder_log_kind_check;
alter table public.reminder_log add constraint reminder_log_kind_check check (kind in ('activation', 'first_wish', 'share'));

create or replace function public.reminder_targets(p_kind text)
returns table (user_id uuid, email text, display_name text)
language sql stable security definer set search_path = public, auth as $$
  select u.id, u.email::text, coalesce(p.display_name, u.raw_user_meta_data->>'display_name', u.raw_user_meta_data->>'full_name')
    from auth.users u
    left join profiles p on p.id = u.id
   where u.email is not null
     and u.created_at < now() - case p_kind when 'first_wish' then interval '3 days' when 'share' then interval '2 days' else interval '1 day' end
     and not exists (select 1 from reminder_log r where r.user_id = u.id and r.kind = p_kind)
     and case p_kind
       when 'activation' then
            u.last_sign_in_at is null
         or not exists (select 1 from wishlists w where w.owner_id = u.id)
       when 'first_wish' then
            u.last_sign_in_at is not null
        and exists (select 1 from wishlists w where w.owner_id = u.id and w.child_name is null)
        and not exists (select 1 from items i join wishlists w on w.id = i.list_id
                         where w.owner_id = u.id and not coalesce(i.is_group, false))
       when 'share' then
            u.last_sign_in_at is not null
        and exists (select 1 from items i join wishlists w on w.id = i.list_id
                     where w.owner_id = u.id and not coalesce(i.is_group, false))
        -- personne avec qui partager : même définition que « mes proches »
        and not exists (select 1 from event_members m1 join event_members m2 on m2.event_id = m1.event_id and m2.user_id <> u.id
                         where m1.user_id = u.id)
        and not exists (select 1 from event_members m join events e on e.id = m.event_id
                         where m.user_id = u.id and e.created_by <> u.id)
        and not exists (select 1 from list_access a join wishlists w on w.id = a.list_id
                         where (w.owner_id = u.id and a.user_id <> u.id) or (a.user_id = u.id and w.owner_id <> u.id))
        -- déjà en route : invitations envoyées ou reçues
        and not exists (select 1 from events e join event_invites i on i.event_id = e.id where e.created_by = u.id)
        and not exists (select 1 from event_invites i where i.email = lower(u.email))
       else false
     end
$$;
revoke all on function public.reminder_targets(text) from public, anon, authenticated;

create or replace function public.admin_reminders()
returns table (kind text, pending bigint, sent bigint, last_sent timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Accès refusé'; end if;
  return query
    select k.kind,
           (select count(*) from public.reminder_targets(k.kind)),
           (select count(*) from reminder_log r where r.kind = k.kind),
           (select max(sent_at) from reminder_log r where r.kind = k.kind)
      from (values ('activation'), ('first_wish'), ('share')) as k(kind);
end $$;
revoke all on function public.admin_reminders() from public, anon;
grant execute on function public.admin_reminders() to authenticated;

create or replace function public.request_reminder_emails(p_kind text, p_admin uuid)
returns table (user_id uuid, email text, display_name text)
language plpgsql security definer set search_path = public as $$
begin
  if p_admin is not null and not exists (select 1 from admins where admins.user_id = p_admin) then raise exception 'Accès refusé'; end if;
  if p_kind not in ('activation', 'first_wish', 'share') then raise exception 'Relance inconnue'; end if;
  return query
    with t as (select * from public.reminder_targets(p_kind) limit 300),
         ins as (insert into reminder_log (user_id, kind) select t.user_id, p_kind from t on conflict do nothing returning reminder_log.user_id)
    select t.user_id, t.email, t.display_name from t join ins on ins.user_id = t.user_id;
end $$;
revoke all on function public.request_reminder_emails(text, uuid) from public, anon, authenticated;
grant execute on function public.request_reminder_emails(text, uuid) to service_role;

-- Inscrits : + événements rejoints et invitations en attente
drop function if exists public.admin_users();
create or replace function public.admin_users()
returns table (id uuid, email text, display_name text, provider text, created_at timestamptz, last_sign_in_at timestamptz,
               wishes bigint, kids bigint, gifts bigint, events bigint, invites bigint)
language plpgsql stable security definer set search_path = public, auth as $$
begin
  if not public.is_admin() then raise exception 'Accès refusé'; end if;
  return query
    select u.id, u.email::text, p.display_name, coalesce(u.raw_app_meta_data->>'provider', 'email'),
           u.created_at, u.last_sign_in_at,
           (select count(*) from items i join wishlists w on w.id = i.list_id
              where w.owner_id = u.id and not coalesce(i.is_group, false)),
           (select count(*) from wishlists w where w.owner_id = u.id and w.child_name is not null),
           (select count(*) from item_claims c where c.claimed_by = u.id),
           (select count(*) from event_members m where m.user_id = u.id),
           (select count(distinct i.event_id) from event_invites i
              where i.email = lower(u.email)
                and not exists (select 1 from event_members m where m.event_id = i.event_id and m.user_id = u.id))
    from auth.users u
    left join profiles p on p.id = u.id
    order by u.created_at desc;
end $$;
revoke all on function public.admin_users() from public, anon;
grant execute on function public.admin_users() to authenticated;
