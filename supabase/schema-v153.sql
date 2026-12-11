-- Meu Mercado — v153.
-- "Editar itens" (tela Pedidos) não gravava: a trava guard_order_delivery_fields
-- (v74) desfazia items/total depois que adjust_order_items já tinha mexido no
-- estoque. Resultado: estoque mudava e o pedido ficava igual.
--
-- Agora a função avisa a trava (mm.editing_items, mesmo esquema do
-- mm.editing_customer) e só aceita editar o que pode mudar sem bagunçar o
-- dinheiro: pedido do site/assinatura, pendente ou confirmado, sem pagamento
-- nem cobrança Pix gerada. Venda do PDV se corrige estornando e refazendo.

create or replace function public.adjust_order_items(p_order_id uuid, p_items jsonb)
returns table (total numeric)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order record;
  v_item jsonb;
  v_component record;
  v_qty numeric;
  v_line numeric;
  v_product record;
  v_items jsonb := '[]'::jsonb;
  v_subtotal numeric := 0;
  v_new_total numeric;
begin
  select o.store_id, o.items, o.channel, o.status, o.delivery_fee, o.discount_amount, o.cashback_used,
         o.pix_paid_at, o.card_paid_at, o.card_charging_at, o.pix_qr_code_text, o.pagbank_order_id
    into v_order
    from public.orders o
    where o.id = p_order_id
    for update;

  if not found then
    raise exception 'Pedido não encontrado';
  end if;

  if v_order.store_id not in (select public.my_store_ids()) then
    raise exception 'Não autorizado';
  end if;

  -- todas as recusas vêm ANTES de qualquer mexida no estoque
  if v_order.channel = 'balcao' then
    raise exception 'Venda do PDV não pode ser editada. Cancele a venda e faça outra no PDV.';
  end if;
  if v_order.status not in ('pendente', 'confirmado') then
    raise exception 'Só dá pra editar pedido pendente ou confirmado.';
  end if;
  if v_order.pix_paid_at is not null or v_order.card_paid_at is not null or v_order.card_charging_at is not null
     or v_order.pix_qr_code_text is not null or v_order.pagbank_order_id is not null then
    raise exception 'Esse pedido já tem pagamento ou cobrança gerada. Não dá pra mudar os itens.';
  end if;
  if not exists (
    select 1 from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) e
    where coalesce((e->>'quantity')::numeric, 0) > 0
  ) then
    raise exception 'O pedido precisa ter pelo menos um item. Pra desistir de tudo, cancele o pedido.';
  end if;

  -- devolve o estoque de tudo que estava no pedido antes da edição
  for v_item in select * from jsonb_array_elements(v_order.items)
  loop
    v_qty := coalesce((v_item->>'quantity')::numeric, 0);
    if v_item ? 'product_id' then
      update public.products set stock = stock + v_qty where id = (v_item->>'product_id')::uuid;
    elsif v_item ? 'kit_id' then
      for v_component in
        select product_id, quantity from public.kit_items where kit_id = (v_item->>'kit_id')::uuid
      loop
        update public.products set stock = stock + v_component.quantity * v_qty
          where id = v_component.product_id;
      end loop;
    end if;
  end loop;

  -- desconta o estoque da lista nova (rejeita em vez de deixar negativo)
  for v_item in select * from jsonb_array_elements(p_items)
  loop
    v_qty := coalesce((v_item->>'quantity')::numeric, 0);
    if v_qty <= 0 then
      continue;
    end if;

    if v_item ? 'product_id' then
      select id, name, stock into v_product from public.products
        where id = (v_item->>'product_id')::uuid and store_id = v_order.store_id for update;
      if not found or v_product.stock < v_qty then
        raise exception 'Estoque insuficiente para "%"', coalesce(v_product.name, 'produto removido');
      end if;
      update public.products set stock = stock - v_qty where id = v_product.id;
    elsif v_item ? 'kit_id' then
      for v_component in
        select product_id, quantity from public.kit_items where kit_id = (v_item->>'kit_id')::uuid
      loop
        select id, name, stock into v_product from public.products
          where id = v_component.product_id for update;
        if not found or v_product.stock < v_component.quantity * v_qty then
          raise exception 'Estoque insuficiente pro componente "%" do kit', coalesce(v_product.name, 'produto removido');
        end if;
        update public.products set stock = stock - v_component.quantity * v_qty where id = v_product.id;
      end loop;
    end if;

    -- linha que não mudou de quantidade nem de preço mantém o valor original
    -- (preço de atacado ou "leve 3 pague 2" não se perde por editar outro item)
    select (e->>'line_total')::numeric into v_line
      from jsonb_array_elements(v_order.items) e
      where e->>'name' = v_item->>'name'
        and (e->>'quantity')::numeric = v_qty
        and (e->>'price')::numeric = (v_item->>'price')::numeric
        and e ? 'line_total'
      limit 1;
    v_line := coalesce(v_line, v_qty * coalesce((v_item->>'price')::numeric, 0));

    v_items := v_items || jsonb_set(v_item, '{line_total}', to_jsonb(v_line));
    v_subtotal := v_subtotal + v_line;
  end loop;

  -- mesma conta do checkout: itens - desconto - cashback usado + entrega
  v_new_total := greatest(v_subtotal - coalesce(v_order.discount_amount, 0) - coalesce(v_order.cashback_used, 0), 0)
                 + coalesce(v_order.delivery_fee, 0);

  perform set_config('mm.editing_items', 'on', true);
  update public.orders o set items = v_items, total = v_new_total where o.id = p_order_id;
  perform set_config('mm.editing_items', 'off', true);

  return query select v_new_total;
end;
$$;

revoke all on function public.adjust_order_items(uuid, jsonb) from public, anon;
grant execute on function public.adjust_order_items(uuid, jsonb) to authenticated;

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
  v_editing_items boolean := coalesce(current_setting('mm.editing_items', true), '') = 'on';
begin
  if auth.uid() is null then
    return new;
  end if;

  if old.channel = 'balcao' and old.status = 'cancelado' and new.status is distinct from old.status then
    raise exception 'Venda cancelada não pode ser reaberta. Faça uma venda nova no PDV.';
  end if;

  if not v_editing_items then
    new.total := old.total;
    new.items := old.items;
  end if;
  new.discount_amount := old.discount_amount;
  new.coupon_code := old.coupon_code;
  new.delivery_fee := old.delivery_fee;
  new.scratch_discount := old.scratch_discount;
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
