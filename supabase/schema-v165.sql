-- Meu Mercado — v165.
-- App Despesas de casa passa a funcionar como o PDV: os itens ficam numa compra aberta no
-- celular e só são gravados ao concluir. casa_concluir grava a compra inteira de uma vez
-- (ou entra tudo, ou nada). Concluir de novo a mesma compra (internet caiu na resposta)
-- substitui, em vez de duplicar. As funções antigas continuam valendo.

alter table public.casa_itens add column if not exists compra uuid;
create index if not exists idx_casa_itens_compra on public.casa_itens(compra) where compra is not null;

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
        'preco', i.unit_price, 'quem', i.quem, 'dia', i.taken_on,
        'compra', i.compra, 'hora', to_char(i.created_at at time zone 'America/Sao_Paulo', 'HH24:MI')
      ) order by i.taken_on desc, i.created_at desc, i.name), '[]'::jsonb)
      from public.casa_itens i
      where i.store_id = v_store and i.taken_on >= v_ini and i.taken_on < (v_ini + interval '1 month')::date
    )
  );
end;
$$;

create or replace function public.casa_concluir(
  p_codigo text,
  p_quem text,
  p_compra uuid,
  p_itens jsonb,
  p_taken_on date default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_store uuid := public.casa_loja(p_codigo);
  v_item jsonb;
  v_id uuid;
  v_antigo uuid;
begin
  if p_compra is null then
    raise exception 'Compra inválida';
  end if;
  if p_itens is null or jsonb_typeof(p_itens) <> 'array' or jsonb_array_length(p_itens) = 0 then
    raise exception 'A compra está vazia';
  end if;
  if jsonb_array_length(p_itens) > 100 then
    raise exception 'Compra grande demais: conclua em duas partes';
  end if;

  -- dois toques ao mesmo tempo: o segundo espera o primeiro terminar
  perform pg_advisory_xact_lock(hashtextextended(p_compra::text, 0));
  for v_antigo in select id from public.casa_itens where store_id = v_store and compra = p_compra loop
    perform public.casa_apagar(p_codigo, v_antigo);
  end loop;

  for v_item in select value from jsonb_array_elements(p_itens) loop
    begin
      v_id := public.casa_anotar(p_codigo, p_quem, (v_item->>'product_id')::uuid, (v_item->>'quantity')::numeric,
        p_taken_on, v_item->>'name', (v_item->>'value')::numeric);
    exception when raise_exception then
      raise exception '%: %', coalesce(v_item->>'name', 'item'), sqlerrm;
    end;
    update public.casa_itens set compra = p_compra where id = v_id;
  end loop;

  return (
    select jsonb_build_object('itens', count(*), 'total', coalesce(sum(round(unit_price * quantity, 2)), 0))
    from public.casa_itens where store_id = v_store and compra = p_compra
  );
end;
$$;

revoke all on function public.casa_concluir(text, text, uuid, jsonb, date) from public;
grant execute on function public.casa_concluir(text, text, uuid, jsonb, date) to anon, authenticated;
