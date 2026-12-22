-- v162: preço de custo e dados internos da loja deixam de ser públicos.
-- Visitante (sem login) só lê as colunas que a loja online usa. Conta logada que não é da equipe
-- não lê os produtos da loja. Dono e equipe continuam como antes.
-- ATENÇÃO: coluna nova em products/stores que a loja online precise mostrar tem que entrar no "grant" abaixo.

revoke select on public.products from anon;
grant select (id, store_id, name, category, price, image_url, stock, active, created_at, promo_buy_qty, promo_pay_qty,
  barcode, price_wholesale, wholesale_min_qty, on_offer, offer_price, sold_by_weight, offer_ends_at, blocked_by_hub)
  on public.products to anon;

alter policy "produto ativo e publico" on public.products to anon;
create policy "equipe ve produtos ativos da loja" on public.products for select to authenticated
  using (active and not blocked_by_hub and store_id in (select public.my_pdv_store_ids()));

revoke select on public.stores from anon;
grant select (id, slug, name, whatsapp, active, brand_color, accent_color, logo_url, address, cashback_percent,
  business_hours_enabled, opens_at, closes_at, open_days, manually_closed, scratch_enabled,
  min_order_for_delivery_enabled, min_order_for_delivery, card_installment_interest_enabled, card_installment_interest_percent,
  free_delivery_threshold_enabled, free_delivery_threshold, hide_out_of_stock)
  on public.stores to anon;
