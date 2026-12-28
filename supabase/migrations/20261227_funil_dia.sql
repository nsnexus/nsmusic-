-- Funil do dia para o widget e o Dashboard: música pronta -> ouviu a prévia -> gerou o Pix -> copiou
-- -> pagou, contando pelos pedidos CRIADOS no período. Bônus (grátis) sai separada: ela não pode
-- virar venda e, somada às outras, fazia a taxa de conversão parecer menor do que é (27/12/2026).
-- Mesma regra de isBonusOrder e hasMusicaGerada. Só leitura; pode rodar mais de uma vez.
create or replace function public.funil_dia(p_de timestamptz, p_ate timestamptz)
returns json language sql stable set search_path = public as $$
with base as (
  select o.payment_status in ('PAGO', 'PAGAMENTO_APROVADO') as pago,
    coalesce(o.suno_generation_count, 0) as geracoes,
    (o.payment_status in ('PAGO', 'PAGAMENTO_APROVADO') or o.production_status in ('AUDIO_GERADO', 'FINALIZADO', 'ENTREGUE')
      or coalesce(o.audio_url, '') <> '' or coalesce(cardinality(o.audio_files), 0) > 0) as musica,
    o.preview_listened_at is not null as ouviu,
    (x."isSecondGeneration" = 'true' or x.origem in ('segunda_geracao', 'segunda_musica') or x."paidSku" = 'segunda_geracao_bonus'
      or (coalesce(x."parentOrderId", '') <> '' and coalesce(x."paidAmount", '0') in ('', '0', '0.0', '0.00'))) is true as bonus,
    coalesce(nullif(x."pixGeneratedAt", ''), nullif(x."pixRequestedAt", ''), nullif(x."pixCopiedAt", ''), nullif(x."paymentIntentId", '')) is not null as pix,
    coalesce(x."pixCopiedAt", '') <> '' as copiou
  from orders o
  cross join lateral jsonb_to_record(case when jsonb_typeof(o.extras) = 'object' then o.extras else '{}'::jsonb end)
    as x("isSecondGeneration" text, origem text, "paidSku" text, "parentOrderId" text, "paidAmount" text,
         "pixGeneratedAt" text, "pixRequestedAt" text, "pixCopiedAt" text, "paymentIntentId" text)
  where o.deleted_at is null and o.production_status <> 'CONFIG'
    and o.id not like 'session\_%' and o.id not like 'config\_%'
    and o.created_at >= p_de and o.created_at < p_ate
)
select json_build_object(
  'geracoes', coalesce(sum(geracoes), 0),
  'musicas', count(*) filter (where musica),
  'principais', count(*) filter (where musica and not bonus),
  'bonus', count(*) filter (where musica and bonus),
  'ouviram', count(*) filter (where musica and not bonus and (ouviu or pix or pago)),
  'pix', count(*) filter (where musica and not bonus and (pix or pago)),
  'copiaram', count(*) filter (where musica and not bonus and (copiou or pago)),
  'pagas', count(*) filter (where musica and not bonus and pago)
) from base;
$$;
revoke all on function public.funil_dia(timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.funil_dia(timestamptz, timestamptz) to service_role;
notify pgrst, 'reload schema';
