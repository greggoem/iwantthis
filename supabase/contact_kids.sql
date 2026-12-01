-- Les enfants (listes gérées) de mes proches, à cocher comme n'importe quel proche dans « Inviter ».
-- Seulement les listes que je peux déjà voir, et pas celles d'un parent déjà dans l'événement.
-- Inviter un enfant = une invitation « enfant » à l'adresse du parent : quand le parent accepte,
-- la liste de l'enfant entre dans l'événement (et le parent « seulement pour ses enfants » s'il n'était pas invité lui-même).
drop function if exists public.contact_kids(uuid);
create or replace function public.contact_kids(p_event uuid)
returns table (owner_id uuid, list_id uuid, child_name text, child_color text, parent_name text, status text)
language sql stable security definer set search_path = public as $$
  select w.owner_id, w.id, w.child_name, w.child_color, c.display_name,
         case when exists (select 1 from event_invites i join auth.users u on lower(u.email) = i.email
                            where i.event_id = p_event and i.kid and u.id = w.owner_id and lower(i.name) = lower(w.child_name))
              then 'invited' end
    from public.my_contacts(p_event) c
    join wishlists w on w.owner_id = c.user_id and w.child_name is not null
   where c.status is distinct from 'member'
     and public.can_view_list(w.id)
   order by lower(w.child_name)
$$;
revoke all on function public.contact_kids(uuid) from public, anon;
grant execute on function public.contact_kids(uuid) to authenticated;

create or replace function public.invite_contact_kids(p_event uuid, p_lists uuid[])
returns table (child_name text)
language plpgsql security definer set search_path = public as $$
declare r record; v_ev events%rowtype; v_me text;
begin
  if not (public.is_event_creator(p_event) or public.is_event_member(p_event)) then
    raise exception 'Seuls les invités de l''événement peuvent inviter des personnes';
  end if;
  if coalesce(array_length(p_lists, 1), 0) > 50 then raise exception 'Cinquante enfants au maximum à la fois'; end if;
  select * into v_ev from events where id = p_event;
  select display_name into v_me from profiles where id = auth.uid();
  for r in
    select k.owner_id, k.child_name, lower(u.email) as email
      from public.contact_kids(p_event) k join auth.users u on u.id = k.owner_id
     where k.list_id = any (p_lists) and k.status is null
  loop
    insert into event_invites (event_id, name, email, kid) values (p_event, r.child_name, r.email, true)
      on conflict do nothing;
    insert into notifications (user_id, kind, title, body, link)
    values (r.owner_id, 'event_invite',
            left(coalesce(v_me, 'Un proche') || ' invite ' || r.child_name || ' à « ' || v_ev.name || ' »', 200),
            left('Événement du ' || to_char(v_ev.event_date, 'DD/MM/YYYY') || '. Ouvrez « Événements » pour accepter : la liste de ' || r.child_name || ' n''y sera visible qu''après votre accord.', 500),
            '/evenements');
    -- seulement les enfants choisis : ses autres listes d'enfants restent hors de l'événement
    -- (sauf si le parent est aussi invité lui-même)
    if not exists (select 1 from event_invites i where i.event_id = p_event and i.email = r.email and not i.kid) then
      insert into event_child_lists (event_id, list_id, shown)
      select p_event, w.id, false from wishlists w
       where w.owner_id = r.owner_id and w.child_name is not null and w.id <> all (p_lists)
      on conflict (event_id, list_id) do nothing;
    end if;
    return query select r.child_name;
  end loop;
end $$;
revoke all on function public.invite_contact_kids(uuid, uuid[]) from public, anon;
grant execute on function public.invite_contact_kids(uuid, uuid[]) to authenticated;

-- Mes invitations en attente : avec le drapeau « enfant » (pour afficher « pour Jack et Jude »)
drop function if exists public.my_pending_invites();
create or replace function public.my_pending_invites()
returns table (invite_id uuid, event_id uuid, event_name text, event_date date, organizer text, invited_name text, kid boolean)
language sql stable security definer set search_path = public as $$
  select i.id, e.id, e.name, e.event_date, p.display_name, i.name, i.kid
    from event_invites i
    join events e on e.id = i.event_id
    join profiles p on p.id = e.created_by
    join auth.users u on lower(u.email) = i.email
   where u.id = auth.uid()
     and not exists (select 1 from event_members m where m.event_id = e.id and m.user_id = auth.uid())
   order by e.event_date, i.kid
$$;
revoke all on function public.my_pending_invites() from public, anon;
grant execute on function public.my_pending_invites() to authenticated;

-- has_account aussi pour un enfant (= le parent a un compte) : l'adresse n'est alors plus affichée à l'organisateur
create or replace function public.event_invite_accounts(p_event uuid)
returns table (invite_id uuid, has_account boolean)
language sql stable security definer set search_path = public as $$
  select i.id, exists (select 1 from auth.users u join profiles p on p.id = u.id where lower(u.email) = i.email)
  from event_invites i
  where i.event_id = p_event and public.is_event_creator(p_event)
$$;
