-- Notas fiscais de serviço (NFS-e Padrão Nacional) emitidas automaticamente para cada pagamento.
--
-- Fluxo: todo pagamento aprovado já é espelhado na tabela `payments` (src/lib/supabaseSync.js).
-- O emissor da VPS (workers/nfse-emissor) roda em ciclo e:
--   1. nfse_enfileirar(): cria uma linha em notas_fiscais para cada pagamento novo (a partir de
--      nfse_config.emitir_desde — nada de emitir nota para vendas antigas);
--   2. nfse_reservar(n): pega até n notas prontas (cliente já respondeu sobre o CPF, ou passou o
--      atraso) e
--      marca EMITINDO, com FOR UPDATE SKIP LOCKED;
--   3. nfse_proximo_numero(): numera a DPS (série/número) de forma atômica;
--   4. envia à Sefin Nacional e grava EMITIDA (chave de acesso, número, XML) ou ERRO.
--
-- Nenhuma alteração no fluxo de pagamento: o emissor só LÊ payments.

begin;

-- Configuração fiscal (uma linha só). Editável pelo painel em /admin/notas.
create table if not exists public.nfse_config (
  id integer primary key default 1 check (id = 1),
  ativo boolean not null default false,
  cnpj text check (cnpj is null or cnpj ~ '^[0-9]{14}$'),
  inscricao_municipal text,
  razao_social text,
  -- IBGE do município do prestador. Padrão: Parauapebas-PA.
  codigo_municipio text not null default '1505536' check (codigo_municipio ~ '^[0-9]{7}$'),
  -- opSimpNac: 1 = não optante, 2 = MEI, 3 = ME/EPP. regApTribSN só vale para 3.
  op_simp_nac integer not null default 3 check (op_simp_nac in (1, 2, 3)),
  reg_ap_trib_sn integer default 1 check (reg_ap_trib_sn is null or reg_ap_trib_sn in (1, 2, 3)),
  reg_esp_trib integer not null default 0,
  -- Códigos definidos com o contador: cTribNac (6 dígitos), cTribMun (3), NBS (9).
  codigo_tributacao_nacional text check (codigo_tributacao_nacional is null or codigo_tributacao_nacional ~ '^[0-9]{6}$'),
  codigo_tributacao_municipal text check (codigo_tributacao_municipal is null or codigo_tributacao_municipal ~ '^[0-9]{3}$'),
  codigo_nbs text check (codigo_nbs is null or codigo_nbs ~ '^[0-9]{9}$'),
  descricao_servico text not null default 'Criação de música personalizada com inteligência artificial.',
  -- pTotTribSN (Lei 12.741). Nulo = indTotTrib 0 (não informar o total aproximado).
  percentual_tributos_sn numeric(5, 2),
  serie integer not null default 1 check (serie between 1 and 49999),
  ultimo_numero bigint not null default 0,
  -- Espera depois do pagamento para o cliente poder informar CPF na página de entrega.
  atraso_minutos integer not null default 60 check (atraso_minutos between 0 and 1440),
  -- Só pagamentos a partir deste instante recebem nota. Preenchido ao ativar pelo painel.
  emitir_desde timestamptz,
  -- Preenchido pelo emissor a cada ciclo (o painel mostra se ele está vivo).
  emissor_ambiente text,
  emissor_visto_em timestamptz,
  emissor_versao text,
  emissor_mensagem text,
  updated_at timestamptz not null default now()
);
insert into public.nfse_config (id) values (1) on conflict (id) do nothing;

create table if not exists public.notas_fiscais (
  id bigint generated always as identity primary key,
  payment_id bigint not null unique references public.payments(id) on delete restrict,
  order_id text not null,
  valor numeric(10, 2) not null check (valor > 0),
  status text not null default 'PENDENTE'
    check (status in ('PENDENTE', 'EMITINDO', 'EMITIDA', 'ERRO', 'IGNORADA', 'CANCELADA')),
  ambiente text,
  serie integer,
  numero_dps bigint,
  id_dps text unique,
  chave_acesso text unique,
  numero_nfse text,
  tomador_cpf text,
  tomador_nome text,
  xml_nfse text,
  erro text,
  tentativas integer not null default 0,
  proxima_tentativa_em timestamptz,
  emitindo_desde timestamptz,
  emitida_em timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists notas_fiscais_status_idx on public.notas_fiscais (status, proxima_tentativa_em);
create index if not exists notas_fiscais_order_idx on public.notas_fiscais (order_id);
create index if not exists notas_fiscais_created_idx on public.notas_fiscais (created_at desc);

-- Resposta do cliente ao pop-up "Quer CPF na nota fiscal?" da página de entrega (uma por pedido).
-- cpf nulo = respondeu que não precisa de CPF. Qualquer resposta libera a emissão NA HORA (sem
-- esperar atraso_minutos); quem não responde recebe a nota sem CPF depois do atraso.
create table if not exists public.nfse_tomadores (
  order_id text primary key references public.orders(id) on delete cascade,
  cpf text check (cpf is null or cpf ~ '^[0-9]{11}$'),
  nome text check (nome is null or length(nome) between 2 and 150),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (cpf is null or nome is not null)
);

alter table public.nfse_config enable row level security;
alter table public.notas_fiscais enable row level security;
alter table public.nfse_tomadores enable row level security;
revoke all on public.nfse_config, public.notas_fiscais, public.nfse_tomadores from public, anon, authenticated;
grant select, insert, update on public.nfse_config, public.notas_fiscais, public.nfse_tomadores to service_role;

-- 1. Cria a nota pendente de cada pagamento novo. Idempotente (payment_id é único).
create or replace function public.nfse_enfileirar()
returns integer language plpgsql security definer set search_path = public as $$
declare c nfse_config%rowtype; n integer;
begin
  select * into c from nfse_config where id = 1;
  if not found or not c.ativo or c.emitir_desde is null then return 0; end if;
  insert into notas_fiscais (payment_id, order_id, valor)
  select p.id, p.order_id, p.amount
  from payments p
  where p.paid_at >= c.emitir_desde
    and p.amount > 0
    and not exists (select 1 from notas_fiscais nf where nf.payment_id = p.id)
  order by p.paid_at
  limit 500
  on conflict (payment_id) do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

-- 2. Reserva um lote pronto para emitir. Também devolve ao fim da fila notas presas em EMITINDO
--    há mais de 10 min (emissor caiu no meio) — o emissor confere na Sefin antes de reenviar.
create or replace function public.nfse_reservar(p_limite integer default 5)
returns setof jsonb language plpgsql security definer set search_path = public as $$
declare c nfse_config%rowtype;
begin
  select * into c from nfse_config where id = 1;
  if not found or not c.ativo then return; end if;

  update notas_fiscais set status = 'PENDENTE', updated_at = now()
  where status = 'EMITINDO' and emitindo_desde < now() - interval '10 minutes';

  return query
  with prontas as (
    select nf.id from notas_fiscais nf
    join payments p on p.id = nf.payment_id
    join orders o on o.id = nf.order_id
    where nf.status = 'PENDENTE'
      -- Compra estornada antes da emissão: o pedido volta para AGUARDANDO_PAGAMENTO e a nota
      -- fica parada na fila (o painel mostra; dá para marcar "Sem nota").
      and o.payment_status in ('PAGO', 'PAGAMENTO_APROVADO')
      and o.deleted_at is null
      and (nf.proxima_tentativa_em is null or nf.proxima_tentativa_em <= now())
      -- Espera o cliente responder sobre o CPF; se ele já respondeu, emite agora.
      and (p.paid_at <= now() - make_interval(mins => c.atraso_minutos)
           or exists (select 1 from nfse_tomadores tr where tr.order_id = nf.order_id))
    order by nf.id
    limit greatest(1, least(p_limite, 20))
    for update of nf skip locked
  ), marcadas as (
    update notas_fiscais nf set status = 'EMITINDO', emitindo_desde = now(), updated_at = now()
    from prontas where nf.id = prontas.id
    returning nf.*
  )
  select jsonb_build_object(
    'id', m.id, 'payment_id', m.payment_id, 'order_id', m.order_id, 'valor', m.valor,
    'serie', m.serie, 'numero_dps', m.numero_dps, 'id_dps', m.id_dps, 'tentativas', m.tentativas,
    'paid_at', p.paid_at, 'sku', p.sku,
    'order_number', o.order_number, 'customer_name', o.customer_name,
    'tomador_cpf', t.cpf, 'tomador_nome', t.nome
  )
  from marcadas m
  join payments p on p.id = m.payment_id
  left join orders o on o.id = m.order_id
  left join nfse_tomadores t on t.order_id = m.order_id;
end $$;

-- 3. Próximo número de DPS da série configurada (atômico).
create or replace function public.nfse_proximo_numero()
returns jsonb language plpgsql security definer set search_path = public as $$
declare s integer; n bigint;
begin
  update nfse_config set ultimo_numero = ultimo_numero + 1, updated_at = now()
  where id = 1 returning serie, ultimo_numero into s, n;
  return jsonb_build_object('serie', s, 'numero', n);
end $$;

revoke all on function public.nfse_enfileirar() from public, anon, authenticated;
revoke all on function public.nfse_reservar(integer) from public, anon, authenticated;
revoke all on function public.nfse_proximo_numero() from public, anon, authenticated;
grant execute on function public.nfse_enfileirar() to service_role;
grant execute on function public.nfse_reservar(integer) to service_role;
grant execute on function public.nfse_proximo_numero() to service_role;

commit;
