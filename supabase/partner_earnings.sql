-- =====================================================================
--  Revenus des partenaires d'affiliation (Amazon, Awin, bol…)
--  Un relevé par compte et par jour (relevé quotidien fait par Claude dans le navigateur de Greg), affiché dans l'admin.
-- =====================================================================
create table if not exists public.partner_earnings (
  id          uuid primary key default gen_random_uuid(),
  network     text not null,                  -- « Amazon Partenaires », « Awin », « Bol.com Partner »
  account     text not null,                  -- « Amazon France », « Amazon Belgique »…
  checked_on  date not null default current_date,
  month_earnings numeric(10,2),               -- gains du mois en cours
  last30_earnings numeric(10,2),              -- gains des 30 derniers jours
  pending     numeric(10,2),                  -- en attente de validation (Awin, bol)
  approved    numeric(10,2),                  -- validés / à payer
  clicks      int,                            -- clics du mois
  orders      int,                            -- articles / ventes commandés du mois
  shipped     int,                            -- articles livrés du mois
  notes       text,
  created_at  timestamptz not null default now(),
  unique (account, checked_on)
);
alter table public.partner_earnings enable row level security;
revoke all on public.partner_earnings from anon, authenticated;

-- Admin : dernier relevé de chaque compte + historique (90 jours) des gains du mois
create or replace function public.admin_partner_earnings()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Accès refusé'; end if;
  return jsonb_build_object(
    'latest', coalesce((select jsonb_agg(to_jsonb(x) order by x.network, x.account) from (
        select distinct on (account) * from partner_earnings order by account, checked_on desc) x), '[]'::jsonb),
    'history', coalesce((select jsonb_agg(jsonb_build_object('day', d, 'total', t) order by d) from (
        select checked_on d, sum(coalesce(month_earnings, 0)) t from partner_earnings
         where checked_on >= current_date - 90 group by checked_on) h), '[]'::jsonb));
end $$;
revoke all on function public.admin_partner_earnings() from public, anon;
grant execute on function public.admin_partner_earnings() to authenticated;
