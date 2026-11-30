-- =====================================================================
--  « Je participe seulement pour mes enfants » (par événement)
--  Le parent reste membre (pour organiser, gérer la liste de ses enfants et voir leur tirage),
--  mais sa propre liste n'est pas montrée dans cet événement et il ne fait pas partie des tirages.
-- =====================================================================
alter table public.event_members add column if not exists kids_only boolean not null default false;

create or replace function public.can_view_list(p_list uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from wishlists w
    where w.id = p_list
      and (
        w.owner_id = auth.uid()
        or exists (select 1 from list_managers lm where lm.list_id = w.id and lm.user_id = auth.uid())
        or exists (select 1 from list_access a where a.list_id = w.id and a.user_id = auth.uid())
        or exists (
          select 1 from event_members m1
          join event_members m2 on m2.event_id = m1.event_id
          where m1.user_id = auth.uid()
            and ((m2.user_id = w.owner_id and (w.child_name is not null or not m2.kids_only))   -- sa propre liste : pas si « seulement pour mes enfants »
                 or (w.child_name is not null and exists (select 1 from list_managers lm where lm.list_id = w.id and lm.user_id = m2.user_id)))
            and (w.child_name is null
                 or coalesce((select c.shown from event_child_lists c where c.event_id = m1.event_id and c.list_id = w.id), w.in_events))
        )
      )
  )
$$;

create or replace function public.draw_candidates(p_event uuid)
returns table(pid uuid, user_id uuid, list_id uuid, name text, color text, owner_id uuid)
language sql stable security definer set search_path = public as $$
  select m.user_id, m.user_id, null::uuid, p.display_name, null::text, m.user_id
    from event_members m join profiles p on p.id = m.user_id
   where m.event_id = p_event and not m.kids_only
  union all
  select w.id, null::uuid, w.id, w.child_name, w.child_color, w.owner_id
    from wishlists w
    left join event_child_lists o on o.event_id = p_event and o.list_id = w.id
   where w.child_name is not null and coalesce(o.shown, w.in_events)
     and public.event_has_list_person(p_event, w.id)
$$;

create or replace function public.set_event_kids_only(p_event uuid, p_on boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  update event_members set kids_only = p_on, in_draw = case when p_on then false else in_draw end
   where event_id = p_event and user_id = auth.uid();
  if not found then raise exception 'Vous ne faites pas partie de cet événement'; end if;
  if p_on then
    -- retiré des tirages pas encore faits (ceux déjà faits restent tels quels)
    delete from draw_participants dp using draws d
     where d.id = dp.draw_id and d.event_id = p_event and d.done_at is null and dp.user_id = auth.uid();
  end if;
end $$;
revoke all on function public.set_event_kids_only(uuid, boolean) from public, anon;
grant execute on function public.set_event_kids_only(uuid, boolean) to authenticated;
