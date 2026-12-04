-- Meu Mercado — v151.
-- Três correções achadas na auditoria de 04/12/2026:
--
-- 1) CAIXA: o "dinheiro esperado" somava só as vendas em dinheiro. Fiado
--    recebido em dinheiro (credit_transactions 'pagamento') entra na mesma
--    gaveta e ficava de fora. Agora entra, aparece separado na tela e fica
--    guardado no fechamento (cash_sessions.credit_cash).
--
-- 2) CANCELAMENTO: cancelar pela tela Pedidos só trocava o status — o fiado
--    continuava cobrado e o estoque não voltava. A tela passa a usar
--    pdv_void_sale(), que agora aceita o motivo digitado.
--
-- 3) Venda de balcão cancelada não pode ser "reaberta" trocando o status: o
--    estoque e o fiado já foram devolvidos e não seriam cobrados de novo.

alter table public.cash_sessions add column if not exists credit_cash numeric;

-- ---------- Caixa ----------
drop function if exists public.cash_session_summary(uuid);

create function public.cash_session_summary(p_session_id uuid)
returns table (orders_count int, revenue_total numeric, expected_cash numeric, revenue_by_payment jsonb, credit_cash numeric)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_session record;
  v_cash_sales numeric := 0;
  v_credit_cash numeric := 0;
  v_all_revenue numeric := 0;
  v_orders_count int := 0;
  v_reforco numeric := 0;
  v_sangria numeric := 0;
  v_revenue_by_payment jsonb;
begin
  select * into v_session from cash_sessions
    where id = p_session_id and store_id in (select public.my_store_ids());

  if not found then
    raise exception 'Sessão de caixa não encontrada';
  end if;

  select coalesce(sum(amt), 0) into v_cash_sales
  from (
    select total as amt from public.orders
    where store_id = v_session.store_id and payment_method = 'dinheiro'
      and created_at >= v_session.opened_at and status <> 'cancelado'
    union all
    select (elem->>'amount')::numeric as amt
    from public.orders o, jsonb_array_elements(o.payment_split) as elem
    where o.store_id = v_session.store_id and o.payment_method = 'dividido'
      and o.created_at >= v_session.opened_at and o.status <> 'cancelado'
      and elem->>'method' = 'dinheiro'
  ) t;

  select coalesce(sum(ct.amount), 0) into v_credit_cash
  from public.credit_transactions ct
  join public.credit_customers cc on cc.id = ct.customer_id
  where cc.store_id = v_session.store_id and ct.type = 'pagamento'
    and ct.payment_method = 'dinheiro' and ct.created_at >= v_session.opened_at;

  select coalesce(sum(o.total), 0), count(*) into v_all_revenue, v_orders_count from orders o
    where o.store_id = v_session.store_id and o.created_at >= v_session.opened_at and o.status <> 'cancelado';

  select coalesce(sum(m.amount), 0) into v_reforco
    from cash_movements m where m.session_id = p_session_id and m.type = 'reforco';
  select coalesce(sum(m.amount), 0) into v_sangria
    from cash_movements m where m.session_id = p_session_id and m.type = 'sangria';

  select jsonb_object_agg(payment_label, total) into v_revenue_by_payment
  from (
    select coalesce(pm, 'site/outro') as payment_label, sum(amt) as total
    from (
      select payment_method as pm, total as amt from public.orders
      where store_id = v_session.store_id and created_at >= v_session.opened_at
        and status <> 'cancelado' and payment_method <> 'dividido'
      union all
      select (elem->>'method') as pm, (elem->>'amount')::numeric as amt
      from public.orders o, jsonb_array_elements(o.payment_split) as elem
      where o.store_id = v_session.store_id and o.payment_method = 'dividido'
        and o.created_at >= v_session.opened_at and o.status <> 'cancelado'
    ) parts
    group by coalesce(pm, 'site/outro')
  ) t;

  return query select
    v_orders_count,
    v_all_revenue,
    v_session.opening_amount + v_cash_sales + v_credit_cash + v_reforco - v_sangria,
    coalesce(v_revenue_by_payment, '{}'::jsonb),
    v_credit_cash;
end;
$$;

revoke all on function public.cash_session_summary(uuid) from public, anon;
grant execute on function public.cash_session_summary(uuid) to authenticated;

create or replace function public.close_cash_session(p_session_id uuid, p_declared numeric)
returns table (expected_cash numeric, cash_difference numeric, revenue_total numeric)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_session record;
  v_summary record;
begin
  select * into v_session from cash_sessions
    where id = p_session_id and status = 'aberto'
      and store_id in (select public.my_store_ids())
    for update;

  if not found then
    raise exception 'Sessão de caixa não encontrada ou já fechada';
  end if;

  -- mesma conta que aparece na tela, pra nunca divergirem
  select * into v_summary from public.cash_session_summary(p_session_id);

  update cash_sessions c set
    closed_at = now(),
    closing_amount_declared = p_declared,
    expected_cash = v_summary.expected_cash,
    cash_difference = p_declared - v_summary.expected_cash,
    revenue_total = v_summary.revenue_total,
    revenue_by_payment = v_summary.revenue_by_payment,
    credit_cash = v_summary.credit_cash,
    status = 'fechado',
    closed_by = auth.email()
  where c.id = p_session_id;

  return query select v_summary.expected_cash, p_declared - v_summary.expected_cash, v_summary.revenue_total;
end;
$$;

revoke all on function public.close_cash_session(uuid, numeric) from public, anon;
grant execute on function public.close_cash_session(uuid, numeric) to authenticated;

-- ---------- Cancelamento ----------
drop function if exists public.pdv_void_sale(uuid);

create function public.pdv_void_sale(p_order_id uuid, p_reason text default null)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_order record;
  v_item jsonb;
  v_component record;
  v_split jsonb;
  v_quantity numeric;
  v_fiado_amount numeric := 0;
  v_customer_id uuid;
begin
  -- "for update": dois cliques ao mesmo tempo não devolvem duas vezes
  select id, store_id, status, channel, items, total, payment_method, payment_split, customer_phone
    into v_order
    from public.orders
    where id = p_order_id
    for update;

  if v_order.id is null then
    raise exception 'Venda não encontrada';
  end if;

  if v_order.store_id not in (select public.my_pdv_store_ids()) then
    raise exception 'Sem permissão pra essa loja';
  end if;

  if public.get_my_role(v_order.store_id) <> 'completo' then
    raise exception 'Só o dono da loja pode estornar uma venda';
  end if;

  if v_order.channel <> 'balcao' then
    raise exception 'Só dá pra estornar vendas feitas no balcão (PDV)';
  end if;

  if v_order.status = 'cancelado' then
    raise exception 'Essa venda já foi estornada';
  end if;

  for v_item in select * from jsonb_array_elements(v_order.items)
  loop
    v_quantity := (v_item->>'quantity')::numeric;
    if v_item ? 'kit_id' then
      for v_component in
        select product_id, quantity from public.kit_items where kit_id = (v_item->>'kit_id')::uuid
      loop
        update public.products
          set stock = stock + v_component.quantity * v_quantity
          where id = v_component.product_id;
      end loop;
    elsif v_item ? 'product_id' then
      update public.products set stock = stock + v_quantity where id = (v_item->>'product_id')::uuid;
    end if;
  end loop;

  if v_order.payment_method = 'fiado' then
    v_fiado_amount := v_order.total;
  elsif v_order.payment_method = 'dividido' and v_order.payment_split is not null then
    for v_split in select * from jsonb_array_elements(v_order.payment_split)
    loop
      if v_split->>'method' = 'fiado' then
        v_fiado_amount := v_fiado_amount + (v_split->>'amount')::numeric;
      end if;
    end loop;
  end if;

  if v_fiado_amount > 0 then
    select id into v_customer_id
      from public.credit_customers
      where store_id = v_order.store_id and phone = v_order.customer_phone;

    -- antes a venda era cancelada mesmo sem achar a conta, e a dívida ficava
    if v_customer_id is null then
      raise exception 'Não achei a conta de fiado desse cliente. A venda não foi cancelada.';
    end if;

    insert into public.credit_transactions (customer_id, type, amount, note)
    values (v_customer_id, 'baixa', v_fiado_amount, 'Estorno de venda cancelada');
  end if;

  update public.orders
    set status = 'cancelado',
        cancel_reason = coalesce(nullif(left(trim(p_reason), 200), ''), 'Estornada pelo dono no PDV')
    where id = p_order_id;
end;
$$;

revoke all on function public.pdv_void_sale(uuid, text) from public, anon;
grant execute on function public.pdv_void_sale(uuid, text) to authenticated;

-- ---------- Venda de balcão cancelada não reabre ----------
create or replace function public.guard_order_delivery_fields()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_caller_is_owner boolean;
  v_my_member_id uuid;
  v_editing_customer boolean := coalesce(current_setting('mm.editing_customer', true), '') = 'on';
begin
  if auth.uid() is null then
    return new;
  end if;

  if old.channel = 'balcao' and old.status = 'cancelado' and new.status is distinct from old.status then
    raise exception 'Venda cancelada não pode ser reaberta. Faça uma venda nova no PDV.';
  end if;

  new.total := old.total;
  new.discount_amount := old.discount_amount;
  new.coupon_code := old.coupon_code;
  new.delivery_fee := old.delivery_fee;
  new.scratch_discount := old.scratch_discount;
  new.items := old.items;
  new.payment_method := old.payment_method;
  new.payment_split := old.payment_split;
  new.channel := old.channel;
  if not v_editing_customer then
    new.customer_name := old.customer_name;
    new.customer_phone := old.customer_phone;
  end if;
  new.delivery_address := old.delivery_address;
  new.pix_qr_code_text := old.pix_qr_code_text;
  new.pix_qr_code_image := old.pix_qr_code_image;
  new.pagbank_order_id := old.pagbank_order_id;
  new.pix_paid_at := old.pix_paid_at;
  new.pix_end_to_end_id := old.pix_end_to_end_id;
  new.pix_refunded_at := old.pix_refunded_at;
  new.card_paid_at := old.card_paid_at;
  new.card_last_digits := old.card_last_digits;
  new.card_brand := old.card_brand;
  new.card_charging_at := old.card_charging_at;
  new.cashback_earned := old.cashback_earned;
  new.cashback_used := old.cashback_used;
  new.cashback_credited_at := old.cashback_credited_at;
  new.cashback_reversed_at := old.cashback_reversed_at;
  new.referral_bonus_earned := old.referral_bonus_earned;
  new.referrer_customer_id := old.referrer_customer_id;

  select (owner_id = auth.uid()) into v_caller_is_owner from public.stores where id = new.store_id;

  if not coalesce(v_caller_is_owner, false) then
    new.delivery_payout_settled := old.delivery_payout_settled;
  end if;

  if new.status = 'entregue' and old.status is distinct from 'entregue' then
    select sm.id into v_my_member_id
    from public.store_members sm
    where sm.store_id = new.store_id
      and sm.role = 'entregador'
      and lower(sm.email) = lower(coalesce(auth.email(), ''))
    limit 1;
    new.delivered_by := v_my_member_id;
  else
    new.delivered_by := old.delivered_by;
  end if;

  return new;
end;
$$;
