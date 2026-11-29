begin;

-- Isolado das cobranças Efí normais. Não altera reserve_order_payment.
create table if not exists public.caixa_pix_attempts (
  id uuid primary key default gen_random_uuid(),
  order_id text not null references public.orders(id),
  sku text not null check (sku in ('audio_only','combo','combo_carta','combo_retrospectiva','combo_voz','combo_familia')),
  amount numeric(10,2) not null check (amount > 0),
  reference text not null unique check (reference ~ '^[A-Za-z0-9]{25}$'),
  created_at timestamptz not null default now(),
  status text not null default 'open' check (status in ('open','review','claimed','approved')),
  submitted_e2e text,
  confirmed_e2e text unique,
  bank_result text,
  receipt_mime text,
  receipt_base64 text check (receipt_base64 is null or length(receipt_base64) <= 6000000),
  last_check_at timestamptz,
  checks integer not null default 0,
  updated_at timestamptz not null default now(),
  unique(order_id,sku)
);
alter table public.caixa_pix_attempts enable row level security;
revoke all on public.caixa_pix_attempts from public, anon, authenticated;
grant select, insert, update on public.caixa_pix_attempts to service_role;
create unique index if not exists caixa_pix_one_claim_per_order on public.caixa_pix_attempts(order_id) where confirmed_e2e is not null;

create or replace function public.start_caixa_pix(p_order_id text,p_sku text,p_amount numeric)
returns jsonb language plpgsql security definer set search_path=public as $$
declare a caixa_pix_attempts%rowtype; o orders%rowtype;
begin
  select * into o from orders where id=p_order_id and deleted_at is null for update;
  if not found or o.payment_status in ('PAGO','PAGAMENTO_APROVADO') then return null; end if;
  insert into caixa_pix_attempts(order_id,sku,amount,reference)
  values(p_order_id,p_sku,p_amount,'CX'||substr(replace(gen_random_uuid()::text,'-',''),1,23))
  on conflict(order_id,sku) do nothing;
  select * into a from caixa_pix_attempts where order_id=p_order_id and sku=p_sku;
  return jsonb_build_object('id',a.id,'reference',a.reference,'amount',a.amount,'status',a.status,'created_at',a.created_at);
end $$;

create or replace function public.begin_caixa_pix_check(p_attempt_id uuid,p_order_id text)
returns jsonb language plpgsql security definer set search_path=public as $$
declare a caixa_pix_attempts%rowtype;
begin
  select * into a from caixa_pix_attempts where id=p_attempt_id and order_id=p_order_id for update;
  if not found or a.status='approved' or a.checks>=12 or (a.last_check_at is not null and a.last_check_at>now()-interval '20 seconds') then return null; end if;
  update caixa_pix_attempts set checks=checks+1,last_check_at=now() where id=a.id;
  return jsonb_build_object('id',a.id,'order_id',a.order_id,'sku',a.sku,'amount',a.amount,'reference',a.reference,'created_at',a.created_at,'status',a.status,'confirmed_e2e',a.confirmed_e2e);
end $$;

-- Invocado exclusivamente pelo servidor depois da reconsulta bancária.
-- Serializa por pedido, registra E2E globalmente único e vincula SKU na mesma transação.
create or replace function public.claim_caixa_pix(p_attempt_id uuid,p_e2e text,p_bank_ref text,p_amount numeric,p_manual boolean)
returns boolean language plpgsql security definer set search_path=public as $$
declare a caixa_pix_attempts%rowtype; o orders%rowtype; target_order text;
begin
  if p_e2e !~ '^E[0-9]{20}[A-Za-z0-9]{11}$' then return false; end if;
  select order_id into target_order from caixa_pix_attempts where id=p_attempt_id;
  if not found then return false; end if;
  select * into o from orders where id=target_order and deleted_at is null for update;
  if not found then return false; end if;
  select * into a from caixa_pix_attempts where id=p_attempt_id for update;
  if a.amount<>p_amount or not (p_bank_ref=a.reference or (p_manual and coalesce(p_bank_ref,'') in ('','***'))) then return false; end if;
  if a.confirmed_e2e is not null then return a.confirmed_e2e=p_e2e; end if;
  if o.payment_status in ('PAGO','PAGAMENTO_APROVADO') then return false; end if;
  if exists(select 1 from order_payment_intents where txid=p_e2e)
    or exists(select 1 from orders where extras->>'paymentId'=p_e2e or extras->>'videoPaymentId'=p_e2e or extras->>'paymentIntentId'=p_e2e)
    then return false; end if;
  begin
    update caixa_pix_attempts set confirmed_e2e=p_e2e,submitted_e2e=p_e2e,status='claimed',updated_at=now() where id=a.id;
    if not record_order_payment_intent(a.order_id,p_e2e,a.sku,a.amount) then raise exception 'order registration failed'; end if;
  exception when unique_violation then return false;
  end;
  return true;
end $$;
revoke all on function public.start_caixa_pix(text,text,numeric) from public,anon,authenticated;
revoke all on function public.begin_caixa_pix_check(uuid,text) from public,anon,authenticated;
revoke all on function public.claim_caixa_pix(uuid,text,text,numeric,boolean) from public,anon,authenticated;
grant execute on function public.start_caixa_pix(text,text,numeric) to service_role;
grant execute on function public.begin_caixa_pix_check(uuid,text) to service_role;
grant execute on function public.claim_caixa_pix(uuid,text,text,numeric,boolean) to service_role;
commit;
