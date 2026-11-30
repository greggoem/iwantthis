-- =====================================================================
--  Tirage express : des invités par e-mail (pas encore inscrits) dans les tirages au sort
--  • l'organisateur ajoute un prénom + e-mail (ou un enfant : e-mail du parent) ; c'est une invitation (event_invites)
--  • l'invitation peut participer à un tirage (draw_participants.invite_id) ; le tirage se fait tout de suite
--  • l'invité reçoit par e-mail le nom de la personne tirée + un lien personnel (l'id de l'invitation)
--  • en s'inscrivant par ce lien, AVEC N'IMPORTE QUELLE ADRESSE, il prend sa place (tirage, exceptions, résultats)
--  • l'organisateur peut aussi relier une invitation à un membre déjà inscrit
-- =====================================================================

-- 1. Invitations : enfant (e-mail du parent), suivi des e-mails de tirage
alter table public.event_invites add column if not exists kid boolean not null default false;
alter table public.event_invites add column if not exists draw_emailed_at timestamptz;
alter table public.event_invites add column if not exists draw_reminders int not null default 0;
alter table public.event_invites add column if not exists draw_reminded_at timestamptz;
-- un parent peut avoir plusieurs enfants invités avec la même adresse
alter table public.event_invites drop constraint if exists event_invites_event_id_email_key;
create unique index if not exists event_invites_adult_uq on public.event_invites(event_id, email) where not kid;
create unique index if not exists event_invites_kid_uq on public.event_invites(event_id, email, lower(name)) where kid;

-- 2. Participants : un invité par e-mail
alter table public.draw_participants add column if not exists invite_id uuid references public.event_invites(id) on delete cascade;
alter table public.draw_participants drop constraint if exists draw_participants_check;
alter table public.draw_participants add constraint draw_participants_check check (
  (user_id is not null and list_id is null and invite_id is null and pid = user_id)
  or (list_id is not null and user_id is null and invite_id is null and pid = list_id)
  or (invite_id is not null and user_id is null and list_id is null and pid = invite_id));
create index if not exists draw_participants_invite_idx on public.draw_participants(invite_id);

-- 3. Candidats d'un tirage : membres, listes d'enfants… et invitations en attente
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
  union all
  select i.id, null::uuid, null::uuid, i.name, case when i.kid then 'corail' end, null::uuid
    from event_invites i where i.event_id = p_event
$$;

create or replace function public.save_draw(p_event uuid, p_draw uuid, p_name text, p_pids uuid[])
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid := p_draw; v_name text := nullif(btrim(p_name), '');
begin
  if v_name is null then raise exception 'Donnez un nom au tirage'; end if;
  if v_id is null then
    if not public.is_event_creator(p_event) then raise exception 'Seul l''organisateur peut gérer les tirages'; end if;
    if (select count(*) from draws where event_id = p_event) >= 10 then raise exception 'Dix tirages au maximum par événement'; end if;
    insert into draws (event_id, name, position)
      values (p_event, left(v_name, 60), coalesce((select max(position) + 1 from draws where event_id = p_event), 0))
      returning id into v_id;
  else
    if public.draw_check_org(v_id) <> p_event then raise exception 'Tirage introuvable'; end if;
    update draws set name = left(v_name, 60) where id = v_id;
  end if;
  delete from draw_participants where draw_id = v_id and not (pid = any (coalesce(p_pids, '{}')));
  insert into draw_participants (draw_id, pid, user_id, list_id, invite_id)
    select v_id, c.pid, c.user_id, c.list_id, case when c.user_id is null and c.list_id is null then c.pid end
      from public.draw_candidates(p_event) c
     where c.pid = any (coalesce(p_pids, '{}'))
    on conflict do nothing;
  return v_id;
end $$;

-- 4. Tirages d'un événement : un participant peut être « guest » (invité par e-mail)
create or replace function public.event_draws(p_event uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_org boolean;
begin
  if not (public.is_event_member(p_event) or public.is_event_creator(p_event)) then
    raise exception 'Accès refusé';
  end if;
  v_org := public.is_event_creator(p_event);
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', d.id, 'name', d.name, 'position', d.position,
      'done_at', d.done_at, 'done_count', d.done_count,
      'participants', coalesce((
          select jsonb_agg(jsonb_build_object('pid', c.pid,
                   'kind', case when c.list_id is not null then 'kid' when c.user_id is null then 'guest' else 'user' end,
                   'name', c.name, 'color', c.color, 'owner_id', case when c.list_id is not null and public.manages_list_user(c.list_id, v_uid) then v_uid else c.owner_id end) order by lower(c.name))
            from draw_participants dp join public.draw_candidates(p_event) c on c.pid = dp.pid
           where dp.draw_id = d.id), '[]'::jsonb),
      'blocks', case when v_org then coalesce((
          select jsonb_agg(jsonb_build_object('giver', b.giver, 'receiver', b.receiver))
            from draw_blocks b where b.draw_id = d.id), '[]'::jsonb) else '[]'::jsonb end,
      'mine', coalesce((
          select jsonb_agg(jsonb_build_object(
                   'giver', r.giver, 'giver_kind', case when r.giver = v_uid then 'me' else 'kid' end,
                   'giver_name', g.name, 'receiver', r.receiver, 'receiver_name', rc.name,
                   'receiver_kind', case when rc.list_id is null then 'user' else 'kid' end,
                   'receiver_color', rc.color,
                   'receiver_list', coalesce(rc.list_id, (select w.id from wishlists w where w.owner_id = rc.user_id and w.child_name is null limit 1)))
                 order by (r.giver <> v_uid), lower(g.name))
            from draw_results r
            join public.draw_candidates(p_event) g on g.pid = r.giver
            left join public.draw_candidates(p_event) rc on rc.pid = r.receiver
           where r.draw_id = d.id and (r.giver = v_uid or (g.list_id is not null and public.manages_list_user(g.list_id, v_uid)))), '[]'::jsonb)
    ) order by d.position, d.created_at)
    from draws d where d.event_id = p_event), '[]'::jsonb);
end $$;

-- 5. Ajouter un invité au tirage (organisateur) : prénom + e-mail, ou un enfant (e-mail du parent)
create or replace function public.add_draw_guest(p_event uuid, p_name text, p_email text, p_kid boolean default false)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_email text := lower(trim(coalesce(p_email, ''))); v_name text := trim(coalesce(p_name, '')); v_id uuid;
begin
  if not public.is_event_creator(p_event) then raise exception 'Seul l''organisateur peut ajouter des participants au tirage'; end if;
  if v_name = '' then raise exception 'Indiquez le prénom de la personne'; end if;
  if char_length(v_name) > 80 then raise exception 'Prénom trop long (80 caractères maximum)'; end if;
  if v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' or char_length(v_email) > 200 then raise exception 'Adresse e-mail invalide : %', p_email; end if;
  if not coalesce(p_kid, false) and exists (select 1 from event_members m join auth.users u on u.id = m.user_id where m.event_id = p_event and lower(u.email) = v_email) then
    raise exception '% fait déjà partie de l''événement : cochez-le dans la liste', v_name;
  end if;
  if (select count(*) from event_invites where event_id = p_event) >= 100 then raise exception 'Maximum 100 invitations en attente par événement'; end if;
  if coalesce(p_kid, false) then
    select id into v_id from event_invites where event_id = p_event and kid and email = v_email and lower(name) = lower(v_name);
    if v_id is null then
      insert into event_invites (event_id, name, email, invited_by, kid) values (p_event, v_name, v_email, auth.uid(), true) returning id into v_id;
    end if;
  else
    select id into v_id from event_invites where event_id = p_event and not kid and email = v_email;
    if v_id is null then
      insert into event_invites (event_id, name, email, invited_by) values (p_event, v_name, v_email, auth.uid()) returning id into v_id;
    else
      update event_invites set name = v_name where id = v_id;
    end if;
  end if;
  return v_id;
end $$;

-- add_event_invite / update_event_invite : l'unicité porte maintenant sur les adultes (index partiel)
create or replace function public.add_event_invite(p_event uuid, p_name text, p_email text)
returns text language plpgsql security definer set search_path = public as $$
declare
  v_email text := lower(trim(coalesce(p_email, ''))); v_name text := trim(coalesce(p_name, ''));
  v_n int; v_user uuid; v_ev events%rowtype; v_org text; v_new boolean;
begin
  if not (public.is_event_creator(p_event) or public.is_event_member(p_event)) then
    raise exception 'Seuls les invités de l''événement peuvent inviter des personnes';
  end if;
  if v_name = '' then raise exception 'Indiquez le nom de la personne'; end if;
  if char_length(v_name) > 80 then raise exception 'Nom trop long (80 caractères maximum)'; end if;
  if v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' or char_length(v_email) > 200 then raise exception 'Adresse e-mail invalide'; end if;
  if exists (select 1 from event_members m join auth.users u on u.id = m.user_id where m.event_id = p_event and lower(u.email) = v_email) then
    raise exception 'Cette personne participe déjà à l''événement';
  end if;
  select count(*) into v_n from event_invites where event_id = p_event;
  if v_n >= 100 and not exists (select 1 from event_invites where event_id = p_event and email = v_email and not kid) then
    raise exception 'Maximum 100 invitations en attente par événement';
  end if;

  insert into event_invites (event_id, name, email, invited_by) values (p_event, v_name, v_email, auth.uid())
  on conflict (event_id, email) where not kid do update set name = case when public.can_manage_invite(event_invites.event_id, event_invites.invited_by) then excluded.name else event_invites.name end
  returning (xmax = 0) into v_new;

  select u.id into v_user from auth.users u where lower(u.email) = v_email limit 1;
  if v_user is not null and exists (select 1 from profiles where id = v_user) then
    if v_new then
      select * into v_ev from events where id = p_event;
      select display_name into v_org from profiles where id = auth.uid();
      insert into notifications (user_id, kind, title, body, link)
      values (v_user, 'event_invite',
              coalesce(v_org, 'Un proche') || ' vous invite à « ' || v_ev.name || ' »',
              'Événement du ' || to_char(v_ev.event_date, 'DD/MM/YYYY') || '. Ouvrez « Événements » pour rejoindre ou refuser : vos listes ne seront visibles qu''après votre accord.',
              '/evenements');
    end if;
    return 'invited_notified';
  end if;
  return 'invited';
end $$;

create or replace function public.update_event_invite(p_invite uuid, p_name text, p_email text)
returns void language plpgsql security definer set search_path = public as $$
declare v_event uuid; v_by uuid; v_kid boolean; v_email text := lower(trim(coalesce(p_email, ''))); v_name text := trim(coalesce(p_name, ''));
begin
  select event_id, invited_by, kid into v_event, v_by, v_kid from event_invites where id = p_invite;
  if v_event is null then raise exception 'Invitation introuvable'; end if;
  if not public.can_manage_invite(v_event, v_by) then raise exception 'Seul l''organisateur ou la personne qui a invité peut modifier cette invitation'; end if;
  if v_name = '' then raise exception 'Indiquez le nom de la personne'; end if;
  if char_length(v_name) > 80 then raise exception 'Nom trop long (80 caractères maximum)'; end if;
  if v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$' or char_length(v_email) > 200 then raise exception 'Adresse e-mail invalide'; end if;
  if exists (select 1 from event_invites where event_id = v_event and email = v_email and id <> p_invite and kid = v_kid and (not v_kid or lower(name) = lower(v_name))) then
    raise exception 'Cette adresse est déjà invitée à l''événement';
  end if;
  if not v_kid and exists (select 1 from event_members m join auth.users u on u.id = m.user_id where m.event_id = v_event and lower(u.email) = v_email) then
    raise exception 'Cette personne participe déjà à l''événement';
  end if;
  -- nouvelle adresse : l'e-mail du tirage pourra être renvoyé
  update event_invites set name = v_name, email = v_email,
         draw_emailed_at = case when email <> v_email then null else draw_emailed_at end
   where id = p_invite;
end $$;

-- 6. Une invitation devient un compte : il prend sa place partout (participants, exceptions, résultats)
create or replace function public.convert_invite(p_invite uuid, p_user uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_inv event_invites%rowtype; v_pid uuid; v_list uuid; v_d record;
begin
  select * into v_inv from event_invites where id = p_invite for update;
  if not found then raise exception 'Invitation introuvable ou déjà utilisée'; end if;
  if v_inv.kid then
    -- enfant : sa liste chez ce parent (celle qui existe déjà à ce prénom, sinon une nouvelle)
    select w.id into v_list from wishlists w
     where w.child_name is not null and lower(btrim(w.child_name)) = lower(btrim(v_inv.name))
       and (w.owner_id = p_user or exists (select 1 from list_managers lm where lm.list_id = w.id and lm.user_id = p_user))
     limit 1;
    if v_list is null then
      insert into wishlists (owner_id, title, child_name, child_color, in_events, managed_kind)
        values (p_user, 'Ma liste d''envies', btrim(v_inv.name), 'corail', false, 'enfant') returning id into v_list;
    end if;
    insert into event_child_lists (event_id, list_id, shown) values (v_inv.event_id, v_list, true)
      on conflict (event_id, list_id) do update set shown = true;
    v_pid := v_list;
  else
    v_pid := p_user;
  end if;
  for v_d in select draw_id from draw_participants where invite_id = p_invite loop
    if exists (select 1 from draw_participants where draw_id = v_d.draw_id and pid = v_pid) then
      raise exception '% participe déjà à ce tirage sous son compte', v_inv.name;
    end if;
    update draw_participants
       set pid = v_pid, invite_id = null,
           user_id = case when v_inv.kid then null else v_pid end,
           list_id = case when v_inv.kid then v_pid else null end
     where draw_id = v_d.draw_id and invite_id = p_invite;
    update draw_results set giver = v_pid where draw_id = v_d.draw_id and giver = p_invite;
    update draw_results set receiver = v_pid where draw_id = v_d.draw_id and receiver = p_invite;
    update draw_blocks set giver = v_pid where draw_id = v_d.draw_id and giver = p_invite;
    update draw_blocks set receiver = v_pid where draw_id = v_d.draw_id and receiver = p_invite;
  end loop;
  delete from event_invites where id = p_invite;
  insert into event_members (event_id, user_id, kids_only) values (v_inv.event_id, p_user, v_inv.kid)
    on conflict do nothing;
  return v_inv.event_id;
end $$;
revoke all on function public.convert_invite(uuid, uuid) from public, anon, authenticated;

-- Lien personnel de l'e-mail : le compte connecté (quelle que soit son adresse) prend la place de l'invité,
-- et des autres invitations à la même adresse dans cet événement (ex. un parent et ses enfants)
create or replace function public.claim_invite(p_invite uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_inv event_invites%rowtype; r record;
begin
  if auth.uid() is null then raise exception 'Non connecté'; end if;
  select * into v_inv from event_invites where id = p_invite;
  if not found then
    raise exception 'Cette invitation a déjà été utilisée. Si c''est vous, retrouvez l''événement dans « Événements » ; sinon demandez à l''organisateur de vous renvoyer l''e-mail.';
  end if;
  for r in select id from event_invites where event_id = v_inv.event_id and email = v_inv.email order by kid loop
    if exists (select 1 from event_invites where id = r.id) then perform public.convert_invite(r.id, auth.uid()); end if;
  end loop;
  return v_inv.event_id;
end $$;

-- Invitation par l'adresse de mon compte (« Événements » → Rejoindre) : même conversion
create or replace function public.accept_invite(p_invite uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_event uuid; v_email text; r record;
begin
  if auth.uid() is null then raise exception 'Non connecté'; end if;
  select i.event_id, i.email into v_event, v_email from event_invites i join auth.users u on lower(u.email) = i.email
   where i.id = p_invite and u.id = auth.uid();
  if v_event is null then raise exception 'Invitation introuvable'; end if;
  for r in select id from event_invites where event_id = v_event and email = v_email order by kid loop
    if exists (select 1 from event_invites where id = r.id) then perform public.convert_invite(r.id, auth.uid()); end if;
  end loop;
  insert into event_members (event_id, user_id) values (v_event, auth.uid()) on conflict do nothing;
  return v_event;
end $$;

-- Quelqu'un rejoint l'événement (par le lien de l'événement) avec l'adresse invitée : il prend la place de ses invitations
create or replace function public.clear_invite_on_join()
returns trigger language plpgsql security definer set search_path = public as $$
declare r record;
begin
  for r in select i.id from event_invites i join auth.users u on u.id = new.user_id
            where i.event_id = new.event_id and i.email = lower(u.email) loop
    begin
      perform public.convert_invite(r.id, new.user_id);
    exception when others then
      raise warning 'invitation % non reliée : %', r.id, sqlerrm;   -- on n'empêche jamais quelqu'un de rejoindre
    end;
  end loop;
  return new;
end $$;

-- L'organisateur relie une invitation à quelqu'un qui s'est inscrit autrement (autre adresse)
create or replace function public.link_invite_to_member(p_invite uuid, p_user uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_event uuid;
begin
  select event_id into v_event from event_invites where id = p_invite;
  if v_event is null then raise exception 'Invitation introuvable'; end if;
  if not public.is_event_creator(v_event) then raise exception 'Seul l''organisateur peut relier une invitation'; end if;
  if not public.is_event_member_user(v_event, p_user) then raise exception 'Cette personne ne fait pas partie de l''événement'; end if;
  perform public.convert_invite(p_invite, p_user);
end $$;

-- Page du lien personnel : qui invite, à quoi (sans l'adresse)
create or replace function public.invite_public_info(p_invite uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('event_id', e.id, 'event', e.name, 'date', e.event_date, 'image', e.image_url,
           'name', i.name, 'kid', i.kid, 'by', p.display_name,
           'in_draw', exists (select 1 from draw_participants dp where dp.invite_id = i.id),
           'member', auth.uid() is not null and (public.is_event_member_user(e.id, auth.uid()) or e.created_by = auth.uid()))
    from event_invites i join events e on e.id = i.event_id left join profiles p on p.id = e.created_by
   where i.id = p_invite
$$;

-- 7. E-mails du tirage aux invités (réservé au serveur) : le nom tiré + le lien personnel
create or replace function public.guest_draw_rows(p_invite uuid)
returns table (invite_id uuid, email text, guest_name text, kid boolean, receiver_name text, draw_name text,
               event_id uuid, event_name text, event_date date, organizer text)
language sql stable security definer set search_path = public as $$
  select i.id, i.email, i.name, i.kid, rc.name, d.name, e.id, e.name, e.event_date, p.display_name
    from event_invites i
    join draw_participants dp on dp.invite_id = i.id
    join draws d on d.id = dp.draw_id and d.done_at is not null
    join draw_results r on r.draw_id = d.id and r.giver = i.id
    join events e on e.id = i.event_id
    left join profiles p on p.id = e.created_by
    left join lateral (select c.name from public.draw_candidates(e.id) c where c.pid = r.receiver) rc on true
   where i.id = p_invite
$$;
revoke all on function public.guest_draw_rows(uuid) from public, anon, authenticated;

-- après un tirage : les invités de ce tirage qui n'ont pas encore reçu ce résultat
create or replace function public.request_draw_guest_emails(p_draw uuid, p_user uuid)
returns table (invite_id uuid, email text, guest_name text, kid boolean, receiver_name text, draw_name text,
               event_id uuid, event_name text, event_date date, organizer text)
language plpgsql security definer set search_path = public as $$
declare v_d draws%rowtype; v_ids uuid[];
begin
  select d.* into v_d from draws d join events e on e.id = d.event_id where d.id = p_draw and e.created_by = p_user;
  if not found then raise exception 'Seul l''organisateur peut envoyer ces e-mails'; end if;
  if v_d.done_at is null then return; end if;
  select array_agg(i.id) into v_ids from draw_participants dp join event_invites i on i.id = dp.invite_id
   where dp.draw_id = p_draw and (i.draw_emailed_at is null or i.draw_emailed_at < v_d.done_at);
  if v_ids is null then return; end if;
  update event_invites set draw_emailed_at = now() where id = any (v_ids);
  return query select g.* from unnest(v_ids) x cross join lateral public.guest_draw_rows(x) g;
end $$;
revoke all on function public.request_draw_guest_emails(uuid, uuid) from public, anon, authenticated;
grant execute on function public.request_draw_guest_emails(uuid, uuid) to service_role;

-- renvoyer (organisateur) : tous les résultats de cet invité
create or replace function public.request_guest_draw_email(p_invite uuid, p_user uuid)
returns table (invite_id uuid, email text, guest_name text, kid boolean, receiver_name text, draw_name text,
               event_id uuid, event_name text, event_date date, organizer text)
language plpgsql security definer set search_path = public as $$
declare v_inv event_invites%rowtype;
begin
  select i.* into v_inv from event_invites i join events e on e.id = i.event_id where i.id = p_invite and e.created_by = p_user;
  if not found then raise exception 'Seul l''organisateur peut renvoyer cet e-mail'; end if;
  if v_inv.draw_emailed_at is not null and v_inv.draw_emailed_at > now() - interval '2 minutes' then
    raise exception 'Un e-mail vient d''être envoyé à cette adresse : réessayez dans quelques minutes';
  end if;
  update event_invites set draw_emailed_at = now() where id = p_invite;
  return query select * from public.guest_draw_rows(p_invite);
end $$;
revoke all on function public.request_guest_draw_email(uuid, uuid) from public, anon, authenticated;
grant execute on function public.request_guest_draw_email(uuid, uuid) to service_role;

-- relances automatiques : 3 jours après l'e-mail, puis 7 jours avant l'événement (au plus 2)
create or replace function public.request_guest_draw_reminders()
returns table (invite_id uuid, email text, guest_name text, kid boolean, receiver_name text, draw_name text,
               event_id uuid, event_name text, event_date date, organizer text)
language plpgsql security definer set search_path = public as $$
declare v_ids uuid[];
begin
  select array_agg(i.id) into v_ids from event_invites i join events e on e.id = i.event_id
   where i.draw_emailed_at is not null and e.event_date >= current_date
     and exists (select 1 from draw_participants dp join draws d on d.id = dp.draw_id where dp.invite_id = i.id and d.done_at is not null)
     and coalesce(i.draw_reminded_at, i.draw_emailed_at) < now() - interval '2 days'
     and ((i.draw_reminders = 0 and i.draw_emailed_at < now() - interval '3 days')
       or (i.draw_reminders < 2 and e.event_date <= current_date + 7));
  if v_ids is null then return; end if;
  update event_invites set draw_reminders = draw_reminders + 1, draw_reminded_at = now() where id = any (v_ids);
  return query select g.* from unnest(v_ids) x cross join lateral public.guest_draw_rows(x) g;
end $$;
revoke all on function public.request_guest_draw_reminders() from public, anon, authenticated;
grant execute on function public.request_guest_draw_reminders() to service_role;

-- droits
revoke all on function public.add_draw_guest(uuid, text, text, boolean) from public, anon;
grant execute on function public.add_draw_guest(uuid, text, text, boolean) to authenticated;
revoke all on function public.claim_invite(uuid) from public, anon;
grant execute on function public.claim_invite(uuid) to authenticated;
revoke all on function public.link_invite_to_member(uuid, uuid) from public, anon;
grant execute on function public.link_invite_to_member(uuid, uuid) to authenticated;
revoke all on function public.invite_public_info(uuid) from public;
grant execute on function public.invite_public_info(uuid) to anon, authenticated;
