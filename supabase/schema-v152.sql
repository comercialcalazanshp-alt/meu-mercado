-- Meu Mercado — v152.
-- Custo gravado no dia da venda. Até aqui o lucro era calculado com o custo
-- ATUAL do produto: atualizar um custo (nota nova de fornecedor) mudava o lucro
-- de meses passados.
--
-- O custo fica numa tabela separada (order_costs), e não dentro de
-- orders.items, de propósito: os itens do pedido aparecem no recibo que o
-- CLIENTE vê e também pra equipe de entrega/caixa — custo é só do dono.
--
-- As vendas antigas recebem o custo de hoje (não existe histórico de custo pra
-- recuperar o da época), e a partir daí ficam congeladas.
-- Produto sem custo na hora da venda continua usando o custo atual, até alguém
-- cadastrar.

create table if not exists public.order_costs (
  order_id uuid primary key references public.orders(id) on delete cascade,
  store_id uuid not null references public.stores(id) on delete cascade,
  -- {"<id do produto>": custo unitário, "kit:<id do kit>": custo unitário}
  unit_costs jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_order_costs_store on public.order_costs(store_id);

alter table public.order_costs enable row level security;
revoke all on public.order_costs from anon, authenticated;
grant select on public.order_costs to authenticated;

drop policy if exists "dono ve custo das vendas da propria loja" on public.order_costs;
create policy "dono ve custo das vendas da propria loja" on public.order_costs for select
  to authenticated
  using (store_id in (select public.my_store_ids()));

create or replace function public.order_unit_costs(p_items jsonb)
returns jsonb
language sql
stable
set search_path = public
as $$
  with linhas as (
    select e->>'product_id' as product_id, e->>'kit_id' as kit_id
    from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) e
  ),
  custos as (
    select p.id::text as chave, p.cost_price as custo
    from public.products p
    where p.id in (select l.product_id::uuid from linhas l where l.product_id is not null)
    union all
    select 'kit:' || ki.kit_id::text,
           case when bool_and(p.cost_price is not null) then sum(ki.quantity * p.cost_price) end
    from public.kit_items ki
    join public.products p on p.id = ki.product_id
    where ki.kit_id in (select l.kit_id::uuid from linhas l where l.kit_id is not null)
    group by ki.kit_id
  )
  select coalesce(jsonb_object_agg(chave, custo) filter (where custo is not null), '{}'::jsonb)
  from custos;
$$;

revoke all on function public.order_unit_costs(jsonb) from public, anon, authenticated;

create or replace function public.snapshot_order_costs()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- anotar o custo NUNCA pode impedir uma venda
  begin
    insert into public.order_costs as oc (order_id, store_id, unit_costs)
    values (new.id, new.store_id, public.order_unit_costs(new.items))
    -- pedido editado: o que já estava anotado continua valendo (lado direito
    -- do || ganha); só entra custo de item que não existia
    on conflict (order_id) do update set unit_costs = excluded.unit_costs || oc.unit_costs;
  exception when others then
    raise warning 'custo da venda % não anotado: %', new.id, sqlerrm;
  end;
  return new;
end;
$$;

revoke all on function public.snapshot_order_costs() from public, anon, authenticated;

drop trigger if exists trg_snapshot_order_costs on public.orders;
create trigger trg_snapshot_order_costs
  after insert or update of items on public.orders
  for each row execute function public.snapshot_order_costs();

insert into public.order_costs (order_id, store_id, unit_costs)
select o.id, o.store_id, public.order_unit_costs(o.items)
from public.orders o
on conflict (order_id) do nothing;

-- ---------- Lucro (Dashboard, Relatórios, Assistente) ----------
create or replace function public.get_profit_summary(p_store_id uuid, p_since timestamptz, p_until timestamptz)
returns table (revenue numeric, cogs numeric, missing_cost boolean, expenses numeric, profit numeric)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_revenue numeric;
  v_cogs numeric;
  v_missing_cost boolean;
  v_expenses numeric;
begin
  if not exists (select 1 from stores where id = p_store_id and id in (select public.my_store_ids())) then
    raise exception 'Loja não encontrada';
  end if;

  select coalesce(sum(o.total), 0)
    into v_revenue
    from public.orders o
    where o.store_id = p_store_id
      and o.status <> 'cancelado'
      and o.created_at >= p_since
      and o.created_at < p_until;

  with items as (
    select
      elem->>'product_id' as product_id,
      elem->>'kit_id' as kit_id,
      (elem->>'quantity')::numeric as qty,
      coalesce(oc.unit_costs, '{}'::jsonb) as unit_costs
    from public.orders o
    left join public.order_costs oc on oc.order_id = o.id
    cross join lateral jsonb_array_elements(o.items) as elem
    where o.store_id = p_store_id
      and o.status <> 'cancelado'
      and o.created_at >= p_since
      and o.created_at < p_until
  ),
  product_lines as (
    select i.qty, coalesce((i.unit_costs->>i.product_id)::numeric, p.cost_price) as cost_price
    from items i
    left join public.products p on p.id = i.product_id::uuid
    where i.product_id is not null
      and (p.id is not null or i.unit_costs ? i.product_id)
  ),
  kit_unit_cost as (
    select ki.kit_id,
      case when bool_and(p.cost_price is not null) then sum(ki.quantity * p.cost_price) else null end as unit_cost
    from public.kit_items ki
    join public.products p on p.id = ki.product_id
    group by ki.kit_id
  ),
  kit_lines as (
    select i.qty, coalesce((i.unit_costs->>('kit:' || i.kit_id))::numeric, kuc.unit_cost) as cost_price
    from items i
    left join kit_unit_cost kuc on kuc.kit_id = i.kit_id::uuid
    where i.kit_id is not null
  ),
  all_lines as (
    select qty, cost_price from product_lines
    union all
    select qty, cost_price from kit_lines
  )
  select coalesce(sum(qty * cost_price), 0), bool_or(cost_price is null)
    into v_cogs, v_missing_cost
    from all_lines;

  select coalesce(sum(e.amount), 0)
    into v_expenses
    from public.expenses e
    where e.store_id = p_store_id
      and e.expense_date >= p_since::date
      and e.expense_date < p_until::date;

  return query select
    v_revenue,
    v_cogs,
    coalesce(v_missing_cost, false),
    v_expenses,
    v_revenue - v_cogs - v_expenses;
end;
$$;

-- ---------- Lucro por produto e por kit (telas Produtos e Kits) ----------
create or replace function public.product_sales_stats(p_store_id uuid, p_days integer default 30)
returns table (product_id uuid, units_sold_recent numeric, revenue_recent numeric, profit_recent numeric, avg_daily_sales numeric, last_sold_at timestamptz)
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (select 1 from stores where id = p_store_id and id in (select public.my_store_ids())) then
    raise exception 'Loja não encontrada';
  end if;

  return query
  with items as (
    select
      (elem->>'product_id')::uuid as pid,
      (elem->>'quantity')::numeric as qty,
      coalesce(
        (elem->>'line_total')::numeric,
        (elem->>'price')::numeric * (elem->>'quantity')::numeric
      ) as line_revenue,
      (oc.unit_costs->>(elem->>'product_id'))::numeric as sold_cost,
      o.created_at
    from public.orders o
    left join public.order_costs oc on oc.order_id = o.id
    cross join lateral jsonb_array_elements(o.items) as elem
    where o.store_id = p_store_id
      and o.status <> 'cancelado'
      and elem ? 'product_id'
  ),
  recent as (
    select i.pid, sum(i.qty) as units, sum(i.line_revenue) as revenue,
      sum(i.qty * coalesce(i.sold_cost, pr.cost_price)) as cost,
      bool_or(coalesce(i.sold_cost, pr.cost_price) is null) as sem_custo
    from items i
    join public.products pr on pr.id = i.pid
    where i.created_at >= now() - (greatest(p_days, 1) || ' days')::interval
    group by i.pid
  ),
  last_sale as (
    select i.pid, max(i.created_at) as last_at
    from items i
    group by i.pid
  )
  select
    p.id,
    coalesce(recent.units, 0),
    coalesce(recent.revenue, 0),
    case
      when recent.pid is null then (case when p.cost_price is not null then 0::numeric end)
      when recent.sem_custo then null
      else recent.revenue - recent.cost
    end,
    round(coalesce(recent.units, 0) / greatest(p_days, 1), 3),
    last_sale.last_at
  from public.products p
  left join recent on recent.pid = p.id
  left join last_sale on last_sale.pid = p.id
  where p.store_id = p_store_id;
end;
$$;

create or replace function public.kit_sales_stats(p_store_id uuid, p_days integer default 30)
returns table (kit_id uuid, units_sold_recent numeric, revenue_recent numeric, profit_recent numeric, avg_daily_sales numeric, last_sold_at timestamptz)
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (select 1 from stores where id = p_store_id and id in (select public.my_store_ids())) then
    raise exception 'Loja não encontrada';
  end if;

  return query
  with items as (
    select
      (elem->>'kit_id')::uuid as kid,
      (elem->>'quantity')::numeric as qty,
      coalesce(
        (elem->>'line_total')::numeric,
        (elem->>'price')::numeric * (elem->>'quantity')::numeric
      ) as line_revenue,
      (oc.unit_costs->>('kit:' || (elem->>'kit_id')))::numeric as sold_cost,
      o.created_at
    from public.orders o
    left join public.order_costs oc on oc.order_id = o.id
    cross join lateral jsonb_array_elements(o.items) as elem
    where o.store_id = p_store_id
      and o.status <> 'cancelado'
      and elem ? 'kit_id'
  ),
  kit_cost as (
    select
      ki.kit_id as kid,
      case when bool_and(p.cost_price is not null) then sum(ki.quantity * p.cost_price) else null end as cost
    from public.kit_items ki
    join public.products p on p.id = ki.product_id
    group by ki.kit_id
  ),
  recent as (
    select i.kid, sum(i.qty) as units, sum(i.line_revenue) as revenue,
      sum(i.qty * coalesce(i.sold_cost, kc.cost)) as cost,
      bool_or(coalesce(i.sold_cost, kc.cost) is null) as sem_custo
    from items i
    left join kit_cost kc on kc.kid = i.kid
    where i.created_at >= now() - (greatest(p_days, 1) || ' days')::interval
    group by i.kid
  ),
  last_sale as (
    select i.kid, max(i.created_at) as last_at
    from items i
    group by i.kid
  )
  select
    k.id,
    coalesce(recent.units, 0),
    coalesce(recent.revenue, 0),
    case
      when recent.kid is null then (case when kit_cost.cost is not null then 0::numeric end)
      when recent.sem_custo then null
      else recent.revenue - recent.cost
    end,
    round(coalesce(recent.units, 0) / greatest(p_days, 1), 3),
    last_sale.last_at
  from public.kits k
  left join recent on recent.kid = k.id
  left join last_sale on last_sale.kid = k.id
  left join kit_cost on kit_cost.kid = k.id
  where k.store_id = p_store_id;
end;
$$;
