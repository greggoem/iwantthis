-- =====================================================================
--  Préférences e-mail de chaque utilisateur (Mon profil › E-mails)
--  Par défaut tout est activé (pas de ligne = tout accepté).
--  Les codes de connexion partent toujours. Les notifications dans le site restent créées.
-- =====================================================================
create table if not exists public.email_prefs (
  user_id        uuid primary key references auth.users(id) on delete cascade,
  invites        boolean not null default true,   -- invitations : événements, cadeaux communs, listes à gérer à deux
  draws          boolean not null default true,   -- tirages au sort
  event_changes  boolean not null default true,   -- changement de date, d'heure ou de lieu d'un événement
  gift_reminders boolean not null default true,   -- rappels 7 et 2 jours avant une remise
  tips           boolean not null default true,   -- conseils pour bien démarrer (relances)
  updated_at     timestamptz not null default now()
);
alter table public.email_prefs enable row level security;
drop policy if exists email_prefs_own on public.email_prefs;
create policy email_prefs_own on public.email_prefs for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, update on public.email_prefs to authenticated;

-- Pour les fonctions d'envoi : parmi ces adresses, lesquelles ont refusé ce type d'e-mail
create or replace function public.email_opt_outs(p_kind text, p_emails text[])
returns setof text language sql stable security definer set search_path = public, auth as $$
  select lower(u.email)::text
    from auth.users u join email_prefs e on e.user_id = u.id
   where lower(u.email) = any (select lower(x) from unnest(p_emails) x)
     and case p_kind
           when 'invites' then not e.invites
           when 'draws' then not e.draws
           when 'event_changes' then not e.event_changes
           when 'gift_reminders' then not e.gift_reminders
           when 'tips' then not e.tips
           else false
         end
$$;
revoke all on function public.email_opt_outs(text, text[]) from public, anon, authenticated;
grant execute on function public.email_opt_outs(text, text[]) to service_role;

-- relances (conseils) : pas pour ceux qui les ont refusées
create or replace function public.reminder_targets(p_kind text)
returns table (user_id uuid, email text, display_name text)
language sql stable security definer set search_path = public, auth as $$
  select u.id, u.email::text, coalesce(p.display_name, u.raw_user_meta_data->>'display_name', u.raw_user_meta_data->>'full_name')
    from auth.users u
    left join profiles p on p.id = u.id
   where u.email is not null
     and u.created_at < now() - case p_kind when 'first_wish' then interval '3 days' when 'share' then interval '2 days' else interval '1 day' end
     and not exists (select 1 from reminder_log r where r.user_id = u.id and r.kind = p_kind)
     and not exists (select 1 from email_prefs e where e.user_id = u.id and not e.tips)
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
