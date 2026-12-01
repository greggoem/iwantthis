-- Les enfants (listes gérées) de mes proches, pour les montrer sous leur parent dans « Inviter » :
-- ils rejoignent l'événement avec leur parent quand celui-ci accepte.
-- Seulement les listes que je peux déjà voir.
create or replace function public.contact_kids(p_event uuid)
returns table (owner_id uuid, list_id uuid, child_name text, child_color text)
language sql stable security definer set search_path = public as $$
  select w.owner_id, w.id, w.child_name, w.child_color
    from public.my_contacts(p_event) c
    join wishlists w on w.owner_id = c.user_id and w.child_name is not null
   where public.can_view_list(w.id)
     and coalesce((select o.shown from event_child_lists o where o.event_id = p_event and o.list_id = w.id), w.in_events)
   order by lower(w.child_name)
$$;
revoke all on function public.contact_kids(uuid) from public, anon;
grant execute on function public.contact_kids(uuid) to authenticated;
