-- Rappels 7 et 2 jours avant une remise : corrections (04/12/2026)
-- 1. Le nom de l'événement n'est repris que si la remise tombe le jour de l'événement ;
--    sinon le rappel dit « Remise du JJ/MM » (ex. cadeau commun remis le 11/12 mais rattaché à un événement du 17/12).
-- 2. Un cadeau commun déjà acheté (marqué « acheté » par l'organisateur) n'est plus rappelé « à acheter ».
create or replace function public.gift_todo(p_due date)
returns table (uid uuid, kind text, what text, who text, ev text)
language sql stable security definer set search_path = public as $$
  select c.claimed_by, 'buy', i.title, coalesce(w.child_name, p.display_name), case when e.event_date = p_due then e.name end
    from item_claims c join items i on i.id = c.item_id join wishlists w on w.id = i.list_id
    left join profiles p on p.id = w.owner_id left join events e on e.id = c.event_id
   where not c.bought and c.group_gift_id is null and c.reveal_on = p_due
  union all
  select m.user_id, case when g.status = 'open' then 'answer' else 'buy' end, g.title, g.recipient_name, case when e.event_date = p_due then e.name end
    from group_gifts g join group_gift_members m on m.gift_id = g.id left join events e on e.id = g.event_id
   where g.give_on = p_due
     and ((g.status = 'open' and m.answer = 'pending')
       or (g.status = 'closed' and m.organizer and g.bought_at is null
           and not exists (select 1 from item_claims c where c.group_gift_id = g.id and c.bought)))
  union all
  select t.uid, 'choose', null, t.receiver_name, e.name
    from events e cross join lateral public.draw_todo_for(e.id) t
   where e.event_date = p_due and t.uid is not null and t.receiver_uid is distinct from t.uid
     and not (t.receiver_list is not null and public.has_gift_for_list(t.uid, t.receiver_list))
$$;

-- 3. Un cadeau commun relié à un événement est toujours remis le jour de l'événement
create or replace function public.group_gift_event_date()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.event_id is not null then
    select e.event_date into new.give_on from events e where e.id = new.event_id;
    if new.respond_by is not null and new.respond_by > new.give_on then new.respond_by := new.give_on; end if;
  end if;
  return new;
end $$;
drop trigger if exists group_gifts_event_date on public.group_gifts;
create trigger group_gifts_event_date before insert or update of event_id, give_on on public.group_gifts
  for each row execute function public.group_gift_event_date();

-- la date de dévoilement des réservations du cadeau commun suit sa date de remise
create or replace function public.group_gift_sync_claims()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.give_on is distinct from old.give_on then
    update item_claims set reveal_on = new.give_on where group_gift_id = new.id;
  end if;
  return new;
end $$;
drop trigger if exists group_gifts_sync_claims on public.group_gifts;
create trigger group_gifts_sync_claims after update of give_on on public.group_gifts
  for each row execute function public.group_gift_sync_claims();

-- l'événement change de date : ses cadeaux communs suivent
create or replace function public.sync_claim_reveal()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.event_date is distinct from old.event_date then
    update item_claims set reveal_on = new.event_date where event_id = new.id;
    update group_gifts set give_on = new.event_date where event_id = new.id;
  end if;
  return new;
end $$;

-- remise en ordre des cadeaux communs existants (ex. Google Home pour Patricia : 11/12 → 17/12)
update group_gifts g set give_on = e.event_date
  from events e where e.id = g.event_id and g.give_on is distinct from e.event_date;
