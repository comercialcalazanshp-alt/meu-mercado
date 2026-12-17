-- v154 — Correção de 2 vazamentos de segurança (auditoria de 2026-12-17)
--
-- 1) get_hub_orders / get_hub_visits_count eram SECURITY DEFINER, executáveis
--    por visitante sem login e sem checar dono: devolviam pedidos (com telefone
--    do cliente) de qualquer loja. Agora só quem é dono/membro "completo" da
--    loja consultada recebe linhas.
--
-- 2) A tabela stores é de leitura pública (vitrine) e guardava o PIN das
--    Configurações (settings_pin) e o código do link do contador
--    (accountant_token). Os dois passam para store_secrets, que ninguém lê
--    direto (RLS ligado, sem policy, sem grant) — só as funções abaixo.
--    As colunas antigas continuam existindo até a v155 (que as apaga depois
--    que o código novo estiver no ar).

-- ───────────────────────── 1) pedidos do hub ─────────────────────────

create or replace function public.get_hub_orders(p_hub_store_id uuid, p_since timestamptz)
returns table(id uuid, store_id uuid, total numeric, status text, created_at timestamptz, customer_phone text)
language sql
stable
security definer
set search_path to 'public'
as $$
  with hub_stores as (
    select p_hub_store_id as id
    union
    select ap.module_store_id from public.affiliate_partnerships ap
    where ap.hub_store_id = p_hub_store_id and ap.active
  )
  select o.id, o.store_id, o.total, o.status, o.created_at, o.customer_phone
  from public.orders o
  join hub_stores hs on hs.id = o.store_id
  where o.created_at >= p_since
    and p_hub_store_id in (select public.my_store_ids())
  order by o.created_at asc;
$$;

create or replace function public.get_hub_visits_count(p_hub_store_id uuid, p_since timestamptz)
returns integer
language sql
stable
security definer
set search_path to 'public'
as $$
  with hub_stores as (
    select p_hub_store_id as id
    union
    select ap.module_store_id from public.affiliate_partnerships ap
    where ap.hub_store_id = p_hub_store_id and ap.active
  )
  select coalesce(sum(sv.page_views), 0)::int
  from public.site_visits sv
  join hub_stores hs on hs.id = sv.store_id
  where sv.first_seen_at >= p_since
    and p_hub_store_id in (select public.my_store_ids());
$$;

revoke execute on function public.get_hub_orders(uuid, timestamptz) from public, anon;
revoke execute on function public.get_hub_visits_count(uuid, timestamptz) from public, anon;
grant execute on function public.get_hub_orders(uuid, timestamptz) to authenticated;
grant execute on function public.get_hub_visits_count(uuid, timestamptz) to authenticated;

-- ───────────────────────── 2) cofre de segredos da loja ─────────────────────────

create table if not exists public.store_secrets (
  store_id uuid primary key references public.stores(id) on delete cascade,
  settings_pin text,
  accountant_token uuid not null default gen_random_uuid() unique
);

alter table public.store_secrets enable row level security;
revoke all on public.store_secrets from anon, authenticated;

-- copia o que já existe hoje (PIN e código do contador ficam iguais)
insert into public.store_secrets (store_id, settings_pin, accountant_token)
select id, settings_pin, accountant_token from public.stores
on conflict (store_id) do nothing;

-- a tela só precisa saber SE existe PIN (não qual é)
alter table public.stores add column if not exists settings_pin_set boolean not null default false;
update public.stores set settings_pin_set = (settings_pin is not null);

-- toda loja nova já nasce com a linha do cofre
create or replace function public.create_store_secrets()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  insert into public.store_secrets (store_id) values (new.id) on conflict (store_id) do nothing;
  return new;
end;
$$;

drop trigger if exists create_store_secrets_trigger on public.stores;
create trigger create_store_secrets_trigger
  after insert on public.stores
  for each row execute function public.create_store_secrets();

-- link do contador: só o dono / membro completo lê ou troca
create or replace function public.get_accountant_token(p_store_id uuid)
returns uuid
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_token uuid;
begin
  if p_store_id is null or p_store_id not in (select public.my_store_ids()) then
    raise exception 'Sem permissão';
  end if;
  insert into public.store_secrets (store_id) values (p_store_id) on conflict (store_id) do nothing;
  select ss.accountant_token into v_token from public.store_secrets ss where ss.store_id = p_store_id;
  return v_token;
end;
$$;

create or replace function public.regenerate_accountant_token(p_store_id uuid)
returns uuid
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_token uuid := gen_random_uuid();
begin
  if p_store_id is null or p_store_id not in (select public.my_store_ids()) then
    raise exception 'Sem permissão';
  end if;
  insert into public.store_secrets (store_id, accountant_token) values (p_store_id, v_token)
    on conflict (store_id) do update set accountant_token = excluded.accountant_token;
  return v_token;
end;
$$;

-- PIN das Configurações: quem define é o dono / membro completo
create or replace function public.set_settings_pin(p_store_id uuid, p_pin text)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  if p_store_id is null or p_store_id not in (select public.my_store_ids()) then
    raise exception 'Sem permissão';
  end if;
  if p_pin is not null and p_pin !~ '^\d{4}$' then
    raise exception 'O PIN precisa ter exatamente 4 números.';
  end if;
  insert into public.store_secrets (store_id, settings_pin) values (p_store_id, p_pin)
    on conflict (store_id) do update set settings_pin = excluded.settings_pin;
  update public.stores set settings_pin_set = (p_pin is not null) where id = p_store_id;
end;
$$;

-- confere o PIN no servidor (PDV e Configurações): true = pode seguir
-- (inclusive quando a loja não tem PIN). Qualquer pessoa da equipe da loja
-- pode conferir, mas ninguém consegue LER o PIN.
create or replace function public.check_settings_pin(p_store_id uuid, p_pin text)
returns boolean
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_pin text;
begin
  if p_store_id is null or p_store_id not in (select public.my_pdv_store_ids()) then
    raise exception 'Sem permissão';
  end if;
  select ss.settings_pin into v_pin from public.store_secrets ss where ss.store_id = p_store_id;
  if v_pin is null then
    return true;
  end if;
  return coalesce(btrim(p_pin), '') = v_pin;
end;
$$;

revoke execute on function public.get_accountant_token(uuid) from public, anon;
revoke execute on function public.regenerate_accountant_token(uuid) from public, anon;
revoke execute on function public.set_settings_pin(uuid, text) from public, anon;
revoke execute on function public.check_settings_pin(uuid, text) from public, anon;
grant execute on function public.get_accountant_token(uuid) to authenticated;
grant execute on function public.regenerate_accountant_token(uuid) to authenticated;
grant execute on function public.set_settings_pin(uuid, text) to authenticated;
grant execute on function public.check_settings_pin(uuid, text) to authenticated;
