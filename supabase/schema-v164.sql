-- Meu Mercado — v164.
-- App Despesas de casa: a busca digitada passa a mostrar o estoque, como no PDV
-- (estoque já é público na loja online; nada novo fica exposto). Permissões não mudam.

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
      'vendas', coalesce(v.vezes, 0),
      'estoque', p.stock
    ) order by p.name), '[]'::jsonb)
    from public.products p
    left join vendidos v on v.id = p.id::text
    where p.store_id = v_store and p.active
  );
end;
$$;

