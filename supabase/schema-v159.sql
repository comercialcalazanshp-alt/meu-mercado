-- v159 — Tela de descanso do PDV (aparece depois de um tempo sem mexer no caixa).
-- Liga/desliga, tempo em minutos e estilo ajustáveis em Configurações.
-- Estilos: 'a' rede de pontos, 'b' radar, 'c' grade neon, 'todos' alterna entre os 3.
alter table public.stores
  add column if not exists pdv_idle_enabled boolean not null default true,
  add column if not exists pdv_idle_minutes integer not null default 1,
  add column if not exists pdv_idle_style text not null default 'todos';

alter table public.stores
  drop constraint if exists stores_pdv_idle_minutes_check,
  add constraint stores_pdv_idle_minutes_check check (pdv_idle_minutes between 1 and 30);

alter table public.stores
  drop constraint if exists stores_pdv_idle_style_check,
  add constraint stores_pdv_idle_style_check check (pdv_idle_style in ('a', 'b', 'c', 'todos'));
