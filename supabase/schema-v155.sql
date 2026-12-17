-- v155 — fecha de vez o vazamento do PIN e do código do contador.
-- O código que usa o cofre (store_secrets, v154) já está no ar, então as
-- colunas públicas antigas podem sair da tabela stores (que a vitrine lê sem
-- login). Os valores já foram copiados para store_secrets na v154.

do $$
begin
  if exists (
    select 1 from public.stores s
    left join public.store_secrets ss on ss.store_id = s.id
    where ss.store_id is null
       or ss.accountant_token is distinct from s.accountant_token
       or ss.settings_pin is distinct from s.settings_pin
  ) then
    raise exception 'O cofre (store_secrets) não está igual à tabela stores — não apago as colunas.';
  end if;
end $$;

alter table public.stores drop column settings_pin;
alter table public.stores drop column accountant_token;
