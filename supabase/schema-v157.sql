-- v157 — Pix automático no PDV passa a usar o Mercado Pago (o Inter não libera
-- API para conta MEI). Troca as colunas do Inter pelas do Mercado Pago.
--
-- O token de acesso do Mercado Pago é segredo: fica no cofre store_secrets
-- (ninguém lê pelo navegador). A tela de Configurações só grava (set_mp_access_token)
-- e vê se existe (stores.mp_token_set). Só o servidor lê o token de verdade.

alter table public.store_secrets
  add column if not exists mp_access_token text;

alter table public.stores
  add column if not exists mp_pix_enabled boolean not null default false,
  add column if not exists mp_token_set boolean not null default false;

-- o Inter nunca chegou a ser usado (desligado por padrão, sem credenciais)
alter table public.stores
  drop column if exists inter_pix_enabled,
  drop column if exists inter_pix_key;

alter table public.pix_charges
  add column if not exists provider_id text;
alter table public.pix_charges
  alter column provider set default 'mercadopago';

create or replace function public.set_mp_access_token(p_store_id uuid, p_token text)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  clean text := nullif(btrim(coalesce(p_token, '')), '');
begin
  if p_store_id is null or p_store_id not in (select public.my_store_ids()) then
    raise exception 'Sem permissão';
  end if;
  if clean is not null and (length(clean) < 20 or clean ~ '\s') then
    raise exception 'Esse token não parece certo. Copie de novo, inteiro, sem espaços.';
  end if;
  insert into public.store_secrets (store_id, mp_access_token) values (p_store_id, clean)
    on conflict (store_id) do update set mp_access_token = excluded.mp_access_token;
  update public.stores
    set mp_token_set = (clean is not null),
        mp_pix_enabled = case when clean is null then false else mp_pix_enabled end
    where id = p_store_id;
end;
$$;

revoke execute on function public.set_mp_access_token(uuid, text) from public, anon;
grant execute on function public.set_mp_access_token(uuid, text) to authenticated;
