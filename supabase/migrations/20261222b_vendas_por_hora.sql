-- Receita líquida por hora (0..23, horário de Brasília) sobre `payments` (23 MB, sem JSONB).
-- Usada pelo card "ROAS geral" (/api/admin/roas) para não baixar milhares de pedidos de `orders`.

create or replace function public.vendas_por_hora(p_de timestamptz, p_ate timestamptz)
returns json language sql stable set search_path = public as $$
  with horas as (
    select generate_series(0, 23) as h
  ),
  pag as (
    select
      extract(hour from (paid_at at time zone 'America/Sao_Paulo'))::int as h,
      case
        when txid like 'cs\_%' or txid like 'pi\_%'
          then greatest(0, amount - round(amount * 0.0399 + 0.39, 2))
        else amount
      end as liquido
    from public.payments
    where paid_at >= p_de
      and paid_at < p_ate
      and amount > 0
      and sku is distinct from 'ajuste_musica'
  ),
  agg as (
    select h, round(sum(liquido)::numeric, 2) as total
    from pag
    group by h
  )
  select json_agg(coalesce(agg.total, 0) order by horas.h)
  from horas
  left join agg on agg.h = horas.h;
$$;

revoke all on function public.vendas_por_hora(timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.vendas_por_hora(timestamptz, timestamptz) to service_role;
notify pgrst, 'reload schema';
