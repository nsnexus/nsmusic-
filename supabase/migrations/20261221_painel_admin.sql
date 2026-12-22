-- Painel administrativo: busca rápida e contas feitas DENTRO do banco (21/12/2026).
-- Rodar FORA de transação (CONCURRENTLY não trava o site enquanto cria). Pode rodar mais de uma vez.
-- Sem este arquivo o painel continua funcionando, do jeito antigo e mais lento.

-- 1) Busca por nome, telefone, e-mail e número: "%texto%" lia a tabela inteira a cada busca.
create extension if not exists pg_trgm;
create index concurrently if not exists idx_orders_busca_trgm on public.orders using gin (
  customer_name gin_trgm_ops, customer_phone gin_trgm_ops, customer_phone_digits gin_trgm_ops,
  customer_email gin_trgm_ops, honoree_name gin_trgm_ops, order_number gin_trgm_ops
);

-- 2) Números do topo, do funil e das abas do painel, numa consulta só.
-- Mesmas regras do código: isBonusOrder, isUSOrder, hasOrderGeneratedPix, hasMusicaGerada,
-- calculateStripeFee e o status mostrado por mapSupabaseOrderToFirestore.
create or replace function public.painel_resumo(p_de timestamptz default null, p_ate timestamptz default null)
returns json language sql stable set search_path = public as $$
with pag as (
  select order_id, amount, paid_at,
    (txid like 'cs\_%' or txid like 'pi\_%') as cartao,
    greatest(0, amount - round(amount * 0.0399 + 0.39, 2)) as liquido
  from payments
  where (p_de is null or paid_at >= p_de) and (p_ate is null or paid_at <= p_ate)
), fat as (
  select coalesce(sum(amount), 0) as total, count(distinct order_id) as vendas,
    count(*) filter (where not cartao) as pix_n, coalesce(sum(amount) filter (where not cartao), 0) as pix,
    count(*) filter (where cartao) as cartao_n, coalesce(sum(amount) filter (where cartao), 0) as cartao,
    coalesce(sum(liquido) filter (where cartao), 0) as cartao_liquido,
    coalesce(sum(liquido) filter (where cartao and paid_at + interval '30 days' <= now()), 0) as cartao_liberado
  from pag
), base as (
  select o.payment_status in ('PAGO', 'PAGAMENTO_APROVADO') as pago, o.payment_status, o.suno_provider,
    coalesce(o.suno_generation_count, 0) as geracoes, o.extras as x,
    coalesce(length(btrim(o.lyrics)), 0) > 10 as tem_letra,
    (coalesce(o.audio_url, '') <> '' or coalesce(cardinality(o.audio_files), 0) > 0) as tem_audio,
    o.production_status as st, o.order_number
  from orders o
  where o.deleted_at is null and o.production_status <> 'CONFIG'
    and o.id not like 'session\_%' and o.id not like 'config\_%'
    and (p_de is null or o.created_at >= p_de) and (p_ate is null or o.created_at <= p_ate)
), ger as (
  select coalesce(sum(geracoes) filter (where suno_provider = 'suno_local'), 0) as bot,
    coalesce(sum(geracoes) filter (where suno_provider is distinct from 'suno_local'), 0) as kie
  from base
), ped as (
  select pago, payment_status, tem_letra, tem_audio,
    case when tem_audio and (st in ('LETRA_GERADA', 'LETRA_CRIADA', 'LETRA_APROVADA', 'EM_PRODUCAO', 'GERANDO_AUDIO', 'RASCUNHO') or st like 'ETAPA\_%')
      then 'AUDIO_GERADO' else st end as st,
    (x->>'country' = 'US' or lower(x->>'currency') = 'usd' or x->'us'->>'market' = 'US'
      or coalesce(x->>'usPackageSku', '') <> '' or upper(order_number) like 'US-%') is true as us,
    coalesce(nullif(x->>'pixGeneratedAt', ''), nullif(x->>'pixRequestedAt', ''), nullif(x->>'pixCopiedAt', ''),
      nullif(x->>'paymentIntentId', ''), nullif(x->>'pixTxid', ''), nullif(x->>'txid', '')) is not null as tem_pix
  from base
  where (x->>'isSecondGeneration' = 'true' or x->>'origem' in ('segunda_geracao', 'segunda_musica')
    or x->>'paidSku' = 'segunda_geracao_bonus'
    or (coalesce(x->>'parentOrderId', '') <> '' and coalesce(x->>'paidAmount', '0') in ('', '0', '0.0', '0.00'))) is not true
), marcado as (
  select *, not (st in ('ETAPA_1', 'ETAPA_2', 'ETAPA_3', 'ETAPA_4', 'RASCUNHO') and not tem_letra and not pago and not tem_pix) as visivel
  from ped
), mercado as (
  select us, count(*) as todos, count(*) filter (where visivel) as visiveis,
    count(*) filter (where payment_status = 'PAGAMENTO_APROVADO' and st = 'LETRA_APROVADA') as novos,
    count(*) filter (where st in ('EM_PRODUCAO', 'VERSOES_EM_PRODUCAO')) as producao,
    count(*) filter (where st in ('FINALIZADO', 'ENTREGUE')) as finalizados
  from marcado group by us
), funil as (
  select count(*) as total,
    count(*) filter (where pago or tem_audio or st in ('AUDIO_GERADO', 'FINALIZADO', 'ENTREGUE')) as com_musica,
    count(*) filter (where pago) as pagos,
    count(*) filter (where not pago and st = 'ETAPA_2') as etapa2,
    count(*) filter (where not pago and st = 'ETAPA_3') as etapa3,
    count(*) filter (where not pago and st = 'ETAPA_4') as etapa4,
    count(*) filter (where not pago and st = 'LETRA_GERADA') as letra,
    count(*) filter (where not pago and st in ('EM_PRODUCAO', 'LETRA_APROVADA', 'VERSOES_EM_PRODUCAO')) as producao,
    count(*) filter (where not pago and st = 'AUDIO_GERADO') as audio
  from marcado
)
select json_build_object(
  'faturamento', (select row_to_json(fat) from fat),
  'geracoes', (select row_to_json(ger) from ger),
  'funil', (select row_to_json(funil) from funil),
  'mercados', (select coalesce(json_agg(row_to_json(mercado)), '[]'::json) from mercado)
);
$$;
revoke all on function public.painel_resumo(timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.painel_resumo(timestamptz, timestamptz) to service_role;
notify pgrst, 'reload schema';
