-- Resumo de vendas por dia calculado DENTRO do Postgres sobre `payments` (23 MB, sem JSONB).
-- Substitui o download de milhares de linhas de `orders` (1,16 GB) no painel "Hoje / Mês até agora".
-- Rodar FORA de transação (CONCURRENTLY não trava o site). Pode rodar mais de uma vez.

create index concurrently if not exists payments_paid_at_idx on public.payments (paid_at);

create or replace function public.vendas_por_dia(p_de timestamptz, p_ate timestamptz)
returns json language sql stable set search_path = public as $$
  with pag as (
    select
      to_char((paid_at at time zone 'America/Sao_Paulo')::date, 'YYYY-MM-DD') as dia,
      order_id,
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
  )
  select coalesce(
    json_agg(
      json_build_object(
        'dia', dia,
        'faturamento', round(faturamento::numeric, 2),
        'vendas', vendas
      )
      order by dia asc
    ),
    '[]'::json
  )
  from (
    select dia, sum(liquido) as faturamento, count(distinct order_id)::int as vendas
    from pag
    group by dia
  ) t;
$$;

revoke all on function public.vendas_por_dia(timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.vendas_por_dia(timestamptz, timestamptz) to service_role;
notify pgrst, 'reload schema';
