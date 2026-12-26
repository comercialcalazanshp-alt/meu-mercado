-- Meu Mercado — v163.
-- App separado "Despesas de casa" (pasta Desktop\despesas-casa): o dono e a família anotam no
-- celular o que tiram do mercado. Não é venda (não entra no faturamento nem no caixa) e não é
-- despesa da loja. Guarda só o preço de venda do dia (custo não aparece no app). O app não usa o login do sistema: entra com um "código da casa", e tudo passa
-- pelas funções abaixo, que conferem o código. As tabelas não têm acesso direto.

create table if not exists public.casa_config (
  store_id uuid primary key references public.stores(id) on delete cascade,
  codigo text not null unique,
  -- desligado por padrão: o app fica à parte e não mexe em nada do sistema
  baixa_estoque boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.casa_itens (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  product_id uuid references public.products(id) on delete set null,
  name text not null,
  quantity numeric not null check (quantity > 0),
  sold_by_weight boolean not null default false,
  unit_price numeric not null check (unit_price >= 0),
  -- quanto saiu do estoque (0 se a baixa está desligada); é o que volta se apagar
  stock_taken numeric not null default 0,
  quem text not null,
  taken_on date not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_casa_itens_store on public.casa_itens(store_id, taken_on desc);

alter table public.casa_config enable row level security;
alter table public.casa_itens enable row level security;
revoke all on public.casa_config, public.casa_itens from anon, authenticated;

-- 12 letras/números sem os que se confundem (0/O, 1/I): 32^12 combinações
create or replace function public.casa_novo_codigo()
returns text
language sql
volatile
set search_path = public
as $$
  select string_agg(substr('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', get_byte(r.b, i) % 32 + 1, 1), '' order by i)
  from (select sha256(uuid_send(gen_random_uuid()) || uuid_send(gen_random_uuid())) as b) r,
       generate_series(0, 11) as i
$$;

-- qual loja esse código abre (aceita com ou sem traços, maiúsculo ou minúsculo)
create or replace function public.casa_loja(p_codigo text)
returns uuid
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_store uuid;
begin
  select store_id into v_store from public.casa_config
    where codigo = upper(regexp_replace(coalesce(p_codigo, ''), '[^A-Za-z0-9]', '', 'g'));
  if v_store is null then
    raise exception 'CODIGO';
  end if;
  return v_store;
end;
$$;

create or replace function public.casa_produtos(p_codigo text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_store uuid := public.casa_loja(p_codigo);
begin
  return (
    with vendidos as (
      -- quantas vezes cada produto saiu no caixa: na dúvida, o app mostra o mais vendido primeiro
      select i->>'product_id' as id, count(*) as vezes
      from public.orders o
      cross join lateral jsonb_array_elements(case when jsonb_typeof(o.items) = 'array' then o.items else '[]'::jsonb end) i
      where o.store_id = v_store and o.status <> 'cancelado' and o.created_at > now() - interval '180 days'
      group by 1
    )
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', p.id,
      'nome', p.name,
      'preco', case when p.on_offer and p.offer_price is not null and (p.offer_ends_at is null or p.offer_ends_at > now())
                    then p.offer_price else p.price end,
      'codigo', p.barcode,
      'peso', coalesce(p.sold_by_weight, false),
      'vendas', coalesce(v.vezes, 0)
    ) order by p.name), '[]'::jsonb)
    from public.products p
    left join vendidos v on v.id = p.id::text
    where p.store_id = v_store and p.active
  );
end;
$$;

create or replace function public.casa_lista(p_codigo text, p_mes date)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_store uuid := public.casa_loja(p_codigo);
  v_ini date := date_trunc('month', coalesce(p_mes, current_date))::date;
begin
  return jsonb_build_object(
    'baixa_estoque', (select baixa_estoque from public.casa_config where store_id = v_store),
    'itens', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', i.id, 'nome', i.name, 'qtd', i.quantity, 'peso', i.sold_by_weight,
        'preco', i.unit_price, 'quem', i.quem, 'dia', i.taken_on
      ) order by i.taken_on desc, i.created_at desc), '[]'::jsonb)
      from public.casa_itens i
      where i.store_id = v_store and i.taken_on >= v_ini and i.taken_on < (v_ini + interval '1 month')::date
    )
  );
end;
$$;

create or replace function public.casa_anotar(
  p_codigo text,
  p_quem text,
  p_product_id uuid default null,
  p_quantity numeric default 1,
  p_taken_on date default null,
  p_name text default null,
  p_value numeric default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_store uuid := public.casa_loja(p_codigo);
  v_quem text := left(trim(coalesce(p_quem, '')), 30);
  v_today date := (now() at time zone 'America/Sao_Paulo')::date;
  v_date date := coalesce(p_taken_on, (now() at time zone 'America/Sao_Paulo')::date);
  v_product record;
  v_baixa boolean;
  v_taken numeric := 0;
  v_id uuid;
begin
  if v_quem = '' then
    raise exception 'Diga quem você é';
  end if;
  if v_date > v_today then
    raise exception 'A data não pode ser no futuro';
  end if;

  if p_product_id is not null then
    if p_quantity is null or p_quantity <= 0 or p_quantity > 1000 then
      raise exception 'Quantidade inválida';
    end if;

    select id, name, stock, sold_by_weight,
           case when on_offer and offer_price is not null and (offer_ends_at is null or offer_ends_at > now())
                then offer_price else price end as preco
      into v_product
      from public.products
      where id = p_product_id and store_id = v_store
      for update;

    if not found then
      raise exception 'Produto não encontrado';
    end if;

    select baixa_estoque into v_baixa from public.casa_config where store_id = v_store;
    if v_baixa then
      v_taken := least(p_quantity, greatest(coalesce(v_product.stock, 0), 0));
      update public.products set stock = stock - v_taken where id = v_product.id;
    end if;

    insert into public.casa_itens
      (store_id, product_id, name, quantity, sold_by_weight, unit_price, stock_taken, quem, taken_on)
    values
      (v_store, v_product.id, v_product.name, p_quantity, coalesce(v_product.sold_by_weight, false),
       v_product.preco, v_taken, v_quem, v_date)
    returning id into v_id;
  else
    -- item que não está cadastrado: só nome e valor
    if coalesce(trim(p_name), '') = '' then
      raise exception 'Escreva o que foi';
    end if;
    if p_value is null or p_value <= 0 or p_value > 100000 then
      raise exception 'Valor inválido';
    end if;

    insert into public.casa_itens (store_id, name, quantity, unit_price, quem, taken_on)
    values (v_store, left(trim(p_name), 120), 1, p_value, v_quem, v_date)
    returning id into v_id;
  end if;

  return v_id;
end;
$$;

create or replace function public.casa_apagar(p_codigo text, p_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_store uuid := public.casa_loja(p_codigo);
  v_row record;
begin
  -- "for update": dois toques ao mesmo tempo não devolvem o estoque duas vezes
  select id, product_id, stock_taken into v_row
    from public.casa_itens
    where id = p_id and store_id = v_store
    for update;

  if not found then
    raise exception 'Anotação não encontrada';
  end if;

  if v_row.product_id is not null and v_row.stock_taken > 0 then
    update public.products set stock = stock + v_row.stock_taken where id = v_row.product_id;
  end if;

  delete from public.casa_itens where id = p_id;
end;
$$;

create or replace function public.casa_estoque(p_codigo text, p_ligado boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_store uuid := public.casa_loja(p_codigo);
begin
  update public.casa_config set baixa_estoque = coalesce(p_ligado, false) where store_id = v_store;
end;
$$;

-- celular perdido: troca o código, e os outros aparelhos pedem o novo
create or replace function public.casa_trocar_codigo(p_codigo text)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_store uuid := public.casa_loja(p_codigo);
  v_novo text := public.casa_novo_codigo();
begin
  update public.casa_config set codigo = v_novo where store_id = v_store;
  return v_novo;
end;
$$;

revoke all on function public.casa_novo_codigo() from public, anon, authenticated;
revoke all on function public.casa_loja(text) from public, anon, authenticated;

revoke all on function public.casa_produtos(text) from public;
revoke all on function public.casa_lista(text, date) from public;
revoke all on function public.casa_anotar(text, text, uuid, numeric, date, text, numeric) from public;
revoke all on function public.casa_apagar(text, uuid) from public;
revoke all on function public.casa_estoque(text, boolean) from public;
revoke all on function public.casa_trocar_codigo(text) from public;
grant execute on function public.casa_produtos(text) to anon, authenticated;
grant execute on function public.casa_lista(text, date) to anon, authenticated;
grant execute on function public.casa_anotar(text, text, uuid, numeric, date, text, numeric) to anon, authenticated;
grant execute on function public.casa_apagar(text, uuid) to anon, authenticated;
grant execute on function public.casa_estoque(text, boolean) to anon, authenticated;
grant execute on function public.casa_trocar_codigo(text) to anon, authenticated;

insert into public.casa_config (store_id, codigo)
  select id, public.casa_novo_codigo() from public.stores where slug = 'seu-mercadinho'
  on conflict (store_id) do nothing;
