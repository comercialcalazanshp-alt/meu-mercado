-- v158 — Pix automático: finalizar a venda sozinho quando o Pix for confirmado.
-- Tem liga/desliga (ligado por padrão, pedido do dono); desligado, o PDV só mostra
-- "Pix recebido" e o caixa clica em Finalizar venda.
alter table public.stores
  add column if not exists mp_pix_auto_finalize boolean not null default true;
