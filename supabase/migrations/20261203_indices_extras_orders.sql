-- Índices nos campos do JSON `extras` de orders que o código usa para BUSCAR pedidos.
-- Sem eles, cada busca lia a tabela inteira: em 03/12/2026 a consulta do bônus (parentOrderId,
-- feita a cada abertura de /api/orders/[id]) somava 1,35 milhão de chamadas com média de 3,3 s e
-- deixava o Postgres em ~600% de CPU (tudo no site ficando lento ou dando erro de 10 s).
-- Rodar fora de transação (CONCURRENTLY não trava o site enquanto cria):
--   docker exec supabase-db psql -U postgres -c "<cada comando abaixo>"
create index concurrently if not exists idx_orders_extras_parent    on public.orders ((extras->>'parentOrderId'));
create index concurrently if not exists idx_orders_extras_payintent on public.orders ((extras->>'paymentIntentId'));
create index concurrently if not exists idx_orders_extras_paymentid on public.orders ((extras->>'paymentId'));
create index concurrently if not exists idx_orders_extras_videopay  on public.orders ((extras->>'videoPaymentId'));
create index concurrently if not exists idx_orders_extras_clientip  on public.orders ((extras->>'clientIp'));
