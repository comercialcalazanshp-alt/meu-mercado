-- v160 — Animação de "Pix recebido" no PDV (só no Pix 1, que confirma sozinho).
-- Liga/desliga em Configurações → Pix automático; ligado por padrão.
alter table public.stores
  add column if not exists pdv_pix_animation_enabled boolean not null default true;
