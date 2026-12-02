-- Revenus : gains par mois et par compte, pour le total global et depuis le 1er janvier.
-- Mois M d'un compte = le plus grand de :
--   - ses « gains du mois » relevés pendant M ;
--   - les 3 premiers jours de M+1 : gains des 30 derniers jours moins gains du mois en cours
--     (rattrape la fin de mois et les ventes validées en retard, ex. Awin).
create or replace function public.admin_partner_earnings()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Accès refusé'; end if;
  return jsonb_build_object(
    'latest', coalesce((select jsonb_agg(to_jsonb(x) order by x.network, x.account) from (
        select distinct on (account) * from partner_earnings order by account, checked_on desc) x), '[]'::jsonb),
    'months', coalesce((select jsonb_agg(jsonb_build_object('month', m, 'account', account, 'network', network, 'earnings', e) order by m, account) from (
        select account, max(network) network, m, max(v) e from (
          select account, network, date_trunc('month', checked_on)::date m, month_earnings v from partner_earnings
          union all
          select account, network, (date_trunc('month', checked_on) - interval '1 month')::date, last30_earnings - coalesce(month_earnings, 0)
            from partner_earnings where extract(day from checked_on) <= 3 and last30_earnings is not null
        ) s where v is not null group by account, m) t), '[]'::jsonb));
end $$;
revoke all on function public.admin_partner_earnings() from public, anon;
grant execute on function public.admin_partner_earnings() to authenticated;
