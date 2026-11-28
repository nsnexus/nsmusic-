begin;
-- Preserva cobranças antigas: sem calendário da Efí, reserva por 55 minutos como antes.
alter table public.order_payment_intents add column if not exists efi_expires_at timestamptz;

create or replace function reserve_order_payment(p_order_id text,p_sku text,p_amount numeric,p_txid text)
returns jsonb language plpgsql security definer set search_path=public as $$
declare v_intent order_payment_intents%rowtype; begin
  perform pg_advisory_xact_lock(hashtext('pix:'||p_order_id));
  if not exists(select 1 from orders where id=p_order_id and deleted_at is null) then raise exception 'order_not_found'; end if;
  select * into v_intent from order_payment_intents where order_id=p_order_id and sku=p_sku
    and abs(expected_amount-p_amount)<0.01 and coalesce(efi_expires_at - interval '5 minutes', created_at + interval '55 minutes') > now() order by created_at desc limit 1;
  if found then return to_jsonb(v_intent); end if;
  insert into order_payment_intents(order_id,sku,expected_amount,txid) values(p_order_id,p_sku,p_amount,p_txid) returning * into v_intent;
  return to_jsonb(v_intent);
end $$;

revoke all on function reserve_order_payment(text,text,numeric,text) from public,anon,authenticated;
grant execute on function reserve_order_payment(text,text,numeric,text) to service_role;
commit;
