-- v161: cores personalizadas do PDV (Configurações → Cores do PDV)
-- pdv_theme: só as cores que o dono mudou (chaves ausentes = cor padrão de hoje).
-- pdv_theme_enabled: liga/desliga geral; desligado = PDV volta ao visual de sempre.
alter table public.stores
  add column if not exists pdv_theme jsonb,
  add column if not exists pdv_theme_enabled boolean not null default false;

alter table public.stores
  drop constraint if exists stores_pdv_theme_is_object;
alter table public.stores
  add constraint stores_pdv_theme_is_object
  check (pdv_theme is null or (jsonb_typeof(pdv_theme) = 'object' and pg_column_size(pdv_theme) < 2000));
